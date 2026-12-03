#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { currentRepo, fetchPullRequest, parsePrRef } from "./github.js";
import { serve } from "./mcp/server.js";
import { declinesOf, fetchContext, MAX_REASON, reportReview } from "./cloud.js";
import { GitHub } from "./publish/api.js";
import { askWriteAccess, writeAccess } from "./publish/handled.js";
import { answerReplyBody, decisionsFromAnswer, reviewAnswers, teamAnswerFromEnv, withDecisions } from "./answer.js";
import { acknowledgeAnswers } from "./publish/acknowledge.js";
import { publishTeamChecks } from "./publish/team-checks.js";
import { answerRemembered, confirmReasons, approveCheck, checkHeldTitle, checkLimitTitle, checkLoginTitle, failCheck, failSummary, previousReview, publishReview, startCheck, startSummary, syncApproval, UNREVIEWED, APPROVALS_OFF, updatePendingSummary } from "./publish/publish.js";
import { configuredModel, HeldLoginError, LimitError, LoginError, loginFailureMessage } from "./providers/codex.js";
import { isProvider, type ProviderName } from "./providers/index.js";
import { heldLoginNotice, limitNotice, loginNotice } from "./publish/markdown.js";
import { renderRejected, renderTerminal } from "./render.js";
import { reviewPullRequest } from "./review.js";
import { jobsCommand } from "./jobs-command.js";
import { pushJobs } from "./push-jobs.js";
import { CURRENT } from "./update.js";
import { jobsReport } from "./run-jobs.js";
import { askForApp, connect, githubConnect } from "./connect.js";
import { init, realInitDeps } from "./init.js";
import { realDeps, setup } from "./setup.js";
import type { JobsReport, Review, TeamCheckResult } from "./types.js";

const HELP = `Mergelight: AI code review on the plan you already pay for.

Usage
  mergelight review <pr> [options]       Review a pull request
  mergelight post <review.json>          Post a saved review to its pull request
  mergelight approve <pr> --by <login>   Turn a "needs a human" check green after approval
  mergelight init                        Add Mergelight to your coding agents: Claude Code, Codex, Cursor and Antigravity
  mergelight mcp                         Run the MCP server, so your coding agent can read findings
  mergelight setup <owner/repo>          Set up the GitHub Action on a repository
  mergelight connect <pr>                In the Action: connect ChatGPT from the pull request
  mergelight jobs <pr> [--out <file>]    Run the team's jobs from .mergelight/jobs on a pull request, and
                                         write what they changed to a file. Nothing is pushed or posted
  mergelight push-jobs <pr> --from <file>
                                         Check a jobs file again against the base branch, and push it as
                                         one commit to the pull request's branch. Runs no AI

  <pr> is a pull request URL, owner/repo#123, or a number inside a clone.

Options
  --repo <owner/name>   Repository for a bare PR number
  --at <sha>            Review this commit of the PR instead of the latest
  --post                Post the review to the PR: summary comment, inline findings, check
                        (the check needs a GitHub App, a personal gh login skips it)
  --dry-run             With --post, post or approve: print what would be posted, change nothing
  --yellow-blocks       With --post or post: a "needs a human" check waits for an approval and a "blocked" one fails
  --no-approve          With --post or post: never approve the pull request, and take back an approval Mergelight gave
  --full                With --post: review every file again, also in a later round (by default a later
                        round reviews only the files that changed since the latest review)
  --json                Print the review as JSON
  --out <file>          Also write the JSON review to a file
  --provider <name>     Who hunts for problems: codex, claude or antigravity (default: codex)
  --model <name>        Model for the hunters (default: your Codex config, or opus on Claude)
  --effort <level>      Reasoning effort: low, medium, high (default: high)
  --verify-with <name>  Who checks the findings: claude, codex or antigravity
                        (default: claude when Claude Code is installed; with
                        --provider antigravity, Antigravity checks its own)
  --verify-missed <name>
                        The AI that was meant to check but had no login: the summary says so
  --verify-model <name> Model for the checker (default for claude: opus)
  --jobs <file>         With --post: the file mergelight jobs wrote, for the Jobs part of the summary
  --jobs-commit <sha>   With --jobs: the commit the push step made. It is the one reviewed
  --jobs-why <text>     With --jobs: why the push step pushed nothing
  --keep                Keep the temporary checkout
  --by <login>          Who approved, for approve
                        With approve, --at is the commit they approved: an older one doesn't count
  --base <branch>       For setup: add the workflows to this branch (default: the default branch)
  --skip-branches <a,b> For setup: don't review pull requests from these branches
  --relogin             For setup: log in to Codex again
  --no-pin              For setup: follow @v0 and get each release by itself, instead of pinning to the latest
  --with-jobs           For setup: also run the team's jobs from .mergelight/jobs (see docs/jobs.md)
  --yes                 For setup: don't stop to ask whether the app is installed
  --no-save             For connect: there's nowhere to save a login, so ask for the app instead
  --for check --ai <name> --reviewer <name>
                        For connect: connect the AI that checks another AI's review. Nobody
                        connecting it holds nothing up: the reviewer checks instead
  -h, --help            Show this help
  -v, --version         Show the version

Reviews run on your own logged-in Codex CLI, and Claude Code if you check with it.
Antigravity logs in with ANTIGRAVITY_AUTH_JSON (a Google AI plan's login) or GEMINI_API_KEY.
Your code and your AI login are never sent to Mergelight.
`;

function progressPrinter() {
  const tty = Boolean(process.stderr.isTTY);
  const started = Date.now();
  let last = "";
  const draw = () => {
    if (!tty || !last) return;
    const s = Math.round((Date.now() - started) / 1000);
    const line = `${last} (${s}s)`;
    process.stderr.write(`\r\x1b[2K${line.slice(0, (process.stderr.columns ?? 100) - 1)}`);
  };
  const ticker = tty ? setInterval(draw, 1000) : undefined;
  return {
    onProgress(message: string, transient?: boolean) {
      if (tty) {
        last = message;
        draw();
      } else if (!transient) {
        process.stderr.write(`${message}\n`);
      }
    },
    stop() {
      if (ticker) clearInterval(ticker);
      if (tty) process.stderr.write("\r\x1b[2K");
    },
  };
}

const log = (line: string) => process.stderr.write(`${line}\n`);

/** parseArgs throws on an option it doesn't know, like a typo. That gets one line, not a stack trace. */
function argsOrError<T>(read: () => T): T | Error {
  try {
    return read();
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err));
  }
}

async function main(): Promise<number> {
  const parsed = argsOrError(() => parseArgs({
    allowPositionals: true,
    options: {
      repo: { type: "string" },
      at: { type: "string" },
      post: { type: "boolean" },
      "dry-run": { type: "boolean" },
      "yellow-blocks": { type: "boolean" },
      "no-approve": { type: "boolean" },
      full: { type: "boolean" },
      json: { type: "boolean" },
      out: { type: "string" },
      model: { type: "string" },
      effort: { type: "string" },
      "verify-with": { type: "string" },
      provider: { type: "string" },
      "verify-model": { type: "string" },
      keep: { type: "boolean" },
      by: { type: "string" },
      base: { type: "string" },
      "skip-branches": { type: "string" },
      relogin: { type: "boolean" },
      pin: { type: "boolean" },
      "no-pin": { type: "boolean" },
      "with-jobs": { type: "boolean" },
      yes: { type: "boolean" },
      "no-save": { type: "boolean" },
      for: { type: "string" },
      ai: { type: "string" },
      reviewer: { type: "string" },
      "verify-missed": { type: "string" },
      "verify-missed-why": { type: "string" },
      from: { type: "string" },
      jobs: { type: "string" },
      "jobs-commit": { type: "string" },
      "jobs-why": { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  }));
  if (parsed instanceof Error) {
    // Node's message goes on to explain "--" for positionals, which helps nobody here: the first sentence says it.
    log(`mergelight: ${(parsed.message.split(/\.\s/)[0] ?? parsed.message).replace(/\.$/, "")}. Run mergelight --help to see the options.`);
    return 1;
  }
  const { values, positionals } = parsed;

  const [command, target] = positionals;
  if (values.version) {
    process.stdout.write(`${CURRENT}\n`);
    return 0;
  }
  if (values.help || !command) {
    process.stdout.write(HELP);
    return values.help ? 0 : 1;
  }
  if (command === "setup") {
    if (!target || !/^[\w.-]+\/[\w.-]+$/.test(target)) {
      log("mergelight: name the repository, like: mergelight setup owner/repo");
      return 1;
    }
    try {
      return await setup(
        {
          repo: target,
          base: values.base,
          skipBranches: values["skip-branches"]?.split(",").map((b) => b.trim()).filter(Boolean),
          relogin: values.relogin,
          pin: !values["no-pin"],
          jobs: values["with-jobs"],
          yes: values.yes,
        },
        realDeps(),
      );
    } catch (err) {
      log(`mergelight: ${err instanceof Error ? err.message : String(err)}`);
      return 1;
    }
  }

  if (command === "init") {
    try {
      return await init(realInitDeps());
    } catch (err) {
      log(`mergelight: ${err instanceof Error ? err.message : String(err)}`);
      return 1;
    }
  }

  if (command === "mcp") {
    await serve();
    return 0;
  }
  if (!["review", "post", "approve", "connect", "jobs", "push-jobs"].includes(command) || !target) {
    process.stderr.write(HELP);
    return 1;
  }
  const dryRun = Boolean(values["dry-run"]);

  const provider = values.provider;
  if (provider !== undefined && !isProvider(provider)) {
    log(`mergelight: --provider must be codex, claude or antigravity, not "${provider}"`);
    return 1;
  }
  const verifyWith = values["verify-with"];
  if (verifyWith !== undefined && !isProvider(verifyWith)) {
    log(`mergelight: --verify-with must be codex, claude or antigravity, not "${verifyWith}"`);
    return 1;
  }
  // The AI the team asked to check, which had no login, so the reviewer's own AI checked instead.
  const verifyMissed = values["verify-missed"];
  if (verifyMissed !== undefined && !isProvider(verifyMissed)) {
    log(`mergelight: --verify-missed must be codex, claude or antigravity, not "${verifyMissed}"`);
    return 1;
  }

  if (command === "post") {
    const review = JSON.parse(readFileSync(target, "utf8")) as Review;
    const result = await publishReview(review, { dryRun, log, yellowBlocks: values["yellow-blocks"], approve: !values["no-approve"] });
    log(`Posted: ${result.inline} inline, ${result.outside} in the summary only, ${result.resolved} resolved. ${result.summaryUrl ?? ""}`);
    return 0;
  }

  const ref = parsePrRef(target, values.repo ?? (await currentRepo()));

  if (command === "jobs") {
    // A job changes files, and agy has no way to keep its hands inside one folder: jobs stay on Codex and Claude.
    if (provider === "antigravity") {
      log("mergelight: jobs run on Codex or Claude. Antigravity can review and check, but not run jobs.");
      return 1;
    }
    const progress = progressPrinter();
    try {
      // A log line clears the progress line first, so the two never run together in a terminal.
      const clearing = (line: string) => log(process.stderr.isTTY ? `\r\x1b[2K${line}` : line);
      return await jobsCommand(ref, { provider, model: values.model, effort: values.effort, out: values.out, at: values.at, keep: values.keep, log: clearing, onProgress: progress.onProgress });
    } catch (err) {
      progress.stop();
      log(`mergelight: ${err instanceof Error ? err.message : String(err)}`);
      return 1;
    } finally {
      progress.stop();
    }
  }

  if (command === "push-jobs") {
    if (!values.from) {
      log("push-jobs needs --from <file>, the file mergelight jobs wrote");
      return 1;
    }
    try {
      return await pushJobs(ref, { from: values.from, dryRun, log });
    } catch (err) {
      log(`mergelight: ${err instanceof Error ? err.message : String(err)}`);
      return 1;
    }
  }

  if (command === "connect") {
    // --for check: connect the AI that checks another AI's review. It never stops the review: when nobody
    // connects it, or it can't be saved, the reviewer's own AI checks, and the review's summary says so.
    const check = values.for === "check";
    const ai = values.ai;
    const reviewer = values.reviewer;
    if (values.for !== undefined && values.for !== "check" && values.for !== "review") {
      log(`mergelight: --for must be review or check, not "${values.for}"`);
      return 1;
    }
    // The checker to connect is Codex or Claude; the reviewer can be any AI, Antigravity too.
    if (check && ((ai !== "codex" && ai !== "claude") || !isProvider(reviewer) || ai === reviewer)) {
      log("mergelight: connect --for check needs --ai, codex or claude, and --reviewer, codex, claude or antigravity, and not the same.");
      return 1;
    }
    // For a review, --ai claude offers only Claude's link: the workflow says Claude reviews, and it has no login yet.
    if (!check && ai !== undefined && ai !== "claude") {
      log(`mergelight: for a review, --ai can only be claude, not "${ai}"`);
      return 1;
    }
    try {
      const api = new GitHub(ref.owner, ref.repo, { log });
      const { headSha } = await fetchPullRequest(ref);
      if (check) {
        if (values["no-save"]) {
          log(`There's nowhere to save a ${ai === "codex" ? "ChatGPT" : "Claude"} login without the Mergelight AI app, so the reviewer's own AI checks this time.`);
          return 0;
        }
        await connect(githubConnect(api, ref.number, headSha, log, process.env, { purpose: "check", ai: ai as "codex" | "claude", reviewer: reviewer as ProviderName }));
        return 0;
      }
      const login = ai === "claude" ? "Claude" : "ChatGPT";
      if (values["no-save"]) {
        await askForApp(api, ref.number, headSha, login);
        log(`Install the Mergelight AI app: without it there's nowhere to save the ${login} login.`);
        return 1;
      }
      return await connect(githubConnect(api, ref.number, headSha, log, process.env, ai === "claude" ? { purpose: "review", ai: "claude" } : { purpose: "review" }));
    } catch (err) {
      log(`mergelight: ${err instanceof Error ? err.message : String(err)}`);
      return 1;
    }
  }

  if (command === "approve") {
    if (!values.by) {
      log("approve needs --by <login>");
      return 1;
    }
    log(await approveCheck(new GitHub(ref.owner, ref.repo, { dryRun, log }), ref.number, values.by, values.at || undefined));
    return 0;
  }

  // review
  const api = new GitHub(ref.owner, ref.repo, { dryRun, log });
  // What the team's jobs did just before: shown in the summary, and their commit is the one reviewed.
  let jobs: JobsReport | null = null;
  if (values.jobs) {
    try {
      jobs = jobsReport(JSON.parse(readFileSync(values.jobs, "utf8")), { commit: values["jobs-commit"], why: values["jobs-why"] });
    } catch (err) {
      log(`Couldn't read the jobs file, so the summary leaves the jobs out: ${(err as Error).message}`);
    }
  }
  const jobCommit = jobs?.commit ? { sha: jobs.commit, jobs: jobs.outcomes.filter((o) => o.status === "changed").map((o) => o.name) } : undefined;
  // The commit the push step names is the one to review, also when the jobs file can't be read.
  values.at ??= jobCommit?.sha ?? (/^[0-9a-f]{40}$/.test(values["jobs-commit"] ?? "") ? values["jobs-commit"] : undefined);
  let checkRunId: number | null = null;
  /** Says the review's check is finished. Does nothing until a check was started in the Action. */
  let checkFinished = (): void => {};
  let summaryComment: Awaited<ReturnType<typeof startSummary>> = null;
  /** The edit that names the models, so a result or a failure notice is always written after it. */
  let naming: Promise<void> = Promise.resolve();
  // The jobs' commit is reviewed only while it is still the pull request's newest: a review started again
  // later, after more pushes, reads the newest commit instead, never older code over a newer result.
  if (values.post && values["jobs-commit"] && values.at?.toLowerCase() === values["jobs-commit"].toLowerCase()) {
    // Read from the branch itself, which moves at once: the pull request's head can still name the
    // commit before the jobs' for a few seconds after their push.
    const pr = await fetchPullRequest(ref);
    const branch = pr.headRef
      ? await api.get<{ object: { sha: string } }>(`git/ref/heads/${pr.headRef.split("/").map(encodeURIComponent).join("/")}`).catch(() => null)
      : null;
    // Not told: no review, rather than one that may read older code than the newest.
    if (!branch) throw new Error(`Couldn't read ${pr.headRef ?? "the branch"} to tell whether the jobs' commit is still the newest. Run the review again.`);
    const newest = branch.object.sha;
    if (newest.toLowerCase() !== values.at.toLowerCase()) {
      log(`The jobs' commit ${values.at.slice(0, 7)} isn't the newest any more, so this review reads ${newest.slice(0, 7)}.`);
      values.at = newest;
    }
  }
  // A comment that mentioned Mergelight started this run: the team's answer to the findings, for this review.
  const answer = values.post ? teamAnswerFromEnv() : null;
  // Also a comment whose text can't be the team's answer, such as one with only hidden text: the checks
  // below hold for every run a comment started, and the review prompt tells reviewers they do.
  const commentBy = values.post ? (answer?.by ?? process.env.MERGELIGHT_COMMENT_BY?.trim()) : undefined;
  if (commentBy) {
    const pr = await fetchPullRequest(ref);
    // A fork's pull request gets no review on a push, and a comment on one starts none either.
    if (pr.headRepo && pr.headRepo.toLowerCase() !== `${ref.owner}/${ref.repo}`.toLowerCase()) {
      log(`This pull request comes from the fork ${pr.headRepo}, so a comment on it starts no review.`);
      return 0;
    }
    // Only someone who can push answers for the team. Not when GitHub can't say either.
    if ((await askWriteAccess(api)(commentBy)) !== true) {
      log(`${commentBy} can't push to this repository, or GitHub couldn't say, so their comment isn't the team's answer and starts no review.`);
      return 0;
    }
    if (answer) log(`Reading the answer ${answer.by} wrote${answer.url ? ` (${answer.url})` : ""}.`);
  }
  let headSha = values.at ?? null;
  if (values.post) {
    headSha ??= (await fetchPullRequest(ref)).headSha;
    // A connect earlier in this run left its check going: the review carries it on, so no check stands
    // finished in between, which a branch rule could take for a review that passed.
    const handedOver = process.env.MERGELIGHT_PROVIDER ? Number(process.env.MERGELIGHT_CHECK_RUN) || undefined : undefined;
    // The review's own check, as soon as it exists: the Action's last step finishes it if the review is
    // cancelled first. Only in the Action, so another review later in a workflow never takes it for its
    // own. The connect's check stays on the list too: the last step leaves it alone once it is finished,
    // and finishes it when closing it here failed.
    // The review finished its check: the Action's last step must leave it alone. Asked right after, GitHub
    // can still say the check is running, and that step would then mark a finished review as cancelled.
    checkFinished = () => {
      if (process.env.MERGELIGHT_PROVIDER && process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, "MERGELIGHT_CHECK_RUN=\n");
    };
    const record = (id: number) => {
      if (process.env.MERGELIGHT_PROVIDER && process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `MERGELIGHT_CHECK_RUN=${[id, handedOver].filter(Boolean).join(" ")}\n`);
    };
    checkRunId = await startCheck(api, headSha, provider ?? "codex", handedOver, record);
    // Says which AI reviews from the start. The models' exact names follow once the first reviewer answers.
    // Without --provider the review runs on Codex, as reviewPullRequest decides.
    const firstGuess = values.model ?? (provider === "claude" ? "opus" : provider === "antigravity" ? null : configuredModel());
    summaryComment = await startSummary(api, ref.number, { reviewer: { name: provider ?? "codex", model: firstGuess ?? null } }, process.env.MERGELIGHT_PROMPT || undefined).catch((e) => {
      log(`Couldn't post the summary yet: ${(e as Error).message}`);
      return null;
    });
  }

  // Teams that use the dashboard: ask the server first, so nothing is sent for anyone else.
  const cloud = values.post && !dryRun ? await fetchContext({ log }) : { connected: false, memories: [], rules: [], skills: [], checks: [], writtenSkills: [] };

  const progress = progressPrinter();
  /** The team's checks that have an answer which isn't on GitHub yet. */
  let answered: TeamCheckResult[] | undefined;
  let checksPosted = false;
  try {
    // The login step already found this login can't be refreshed, so don't send every reviewer to find out.
    // Only when Codex is in this review: a Claude review whose Codex checker lost its login is checked by Claude.
    const usesCodex = (provider ?? "codex") === "codex" || verifyWith === "codex";
    if (usesCodex && process.env.MERGELIGHT_LOGIN_LOST === "1") {
      const secret = process.env.SECRET_NAME || undefined;
      // The login step says why when it held the login back on purpose, as for one other repositories share.
      const note = process.env.MERGELIGHT_LOGIN_NOTE;
      throw note ? new HeldLoginError(note) : new LoginError(loginFailureMessage(secret));
    }
    // Before the threads are read: a reply written after this counts as newer than this review.
    const startedAt = new Date();
    const earlier = values.post ? await previousReview(api, ref.number, headSha ?? undefined) : undefined;
    let previous = earlier?.findings;
    // The team's answers: the comment that started this run, and comments written since the latest review.
    const answers = reviewAnswers(answer, earlier?.comments ?? []);
    if (earlier?.reviewed?.partial && !values.full) log("A reviewer failed in the latest review, so part of the pull request went unread: this round reviews all of it.");
    if (earlier?.comments.length) log(`Reading ${earlier.comments.length} comment${earlier.comments.length === 1 ? "" : "s"} written since the latest review.`);
    const review = await reviewPullRequest(ref, {
      previous,
      // A later round reviews only what changed since the latest review, unless asked to read everything again,
      // or a reviewer failed in the latest one, so part of the pull request went unread.
      ...(earlier?.reviewed && !earlier.reviewed.partial && !values.full
        ? { followUp: { since: earlier.reviewed.sha, ...(earlier.reviewed.base ? { base: earlier.reviewed.base } : {}), open: earlier.open } }
        : {}),
      // The round this review becomes: from LATE_ROUND on, the loop breaker lets fewer findings hold the merge.
      ...(earlier ? { round: earlier.round + 1 } : {}),
      ...(answers.length ? { teamAnswers: answers.map((a) => ({ id: a.ref!, by: a.by, text: a.text })) } : {}),
      memories: cloud.memories,
      rules: cloud.rules,
      rulesUnread: cloud.failed === true,
      planEnded: cloud.planEnded === true,
      skills: cloud.skills,
      writtenSkills: cloud.writtenSkills,
      checks: cloud.checks,
      onTeamChecks: (results) => (answered = results),
      jobCommit,
      onModels: (models) => {
        // One after the other: a later name never lands before an earlier one, nor after the result.
        naming = naming.then(() => updatePendingSummary(api, summaryComment, models)).catch((e) => {
          log(`Couldn't name the models yet: ${(e as Error).message}`);
        });
      },
      // The commit the check and the earlier findings were read for, so a push in between doesn't mix two.
      at: values.at ?? headSha ?? undefined,
      provider,
      model: values.model,
      effort: values.effort,
      verifyWith,
      verifyModel: values["verify-model"],
      keep: values.keep,
      onProgress: progress.onProgress,
    });
    progress.stop();
    if (verifyMissed && verifyMissed !== review.verifier?.name && !review.checker_missed) {
      review.checker_missed = verifyMissed;
      const why = values["verify-missed-why"];
      if (why === "not-installed" || why === "login-failed") review.checker_missed_why = why;
      // Held back on purpose, as a login other repositories share: the login step's own words say why.
      if (why === "held" && process.env.MERGELIGHT_LOGIN_NOTE) {
        review.checker_missed_why = why;
        review.checker_missed_note = process.env.MERGELIGHT_LOGIN_NOTE;
      }
    }
    if (jobs) review.jobs = { ...jobs, ...(jobs.commit ? { reviewed: review.pr.head_sha.toLowerCase() === jobs.commit.toLowerCase() } : {}) };

    const json = JSON.stringify(review, null, 2);
    if (values.out) writeFileSync(values.out, `${json}\n`);
    process.stdout.write(values.json ? `${json}\n` : `${renderTerminal(review)}\n`);
    // GitHub sets RUNNER_DEBUG when someone re-runs a job with debug logging on.
    if (process.env.RUNNER_DEBUG === "1" || process.env.MERGELIGHT_DEBUG === "1") for (const line of renderRejected(review)) log(line);

    if (values.post) {
      previous = confirmReasons(previous, review.trace.rejected);
      const before = previous;
      // Only answers in comments make decisions here: a thread's reply is the person's own already.
      const decided = answers.length ? decisionsFromAnswer(previous, review.trace.rejected, answers) : [];
      const started = answers.find((a) => answer && a.url === answer.url);
      if (answer && started) {
        // Mergelight answers the comment, and keeps each decision it took from it as a mark with the team's
        // reason: the summary below counts them as handled, and later rounds and the agent tools read them.
        const own = decided.filter((d) => d.ref === started.ref);
        await api.write("POST", `issues/${ref.number}/comments`, { body: answerReplyBody(started, own, review, review.pr.head_sha) }).catch((e) => log(`Couldn't answer the comment: ${(e as Error).message}`));
      }
      // Kept as the person's own decisions, so the server can remember their reasons for later pull requests.
      previous = withDecisions(previous, decided, answers, review.pr.head_sha);
      if (answers.length) log(`Took ${decided.length} decision${decided.length === 1 ? "" : "s"} from the team's answers.`);
      // Decisions from comments that didn't name Mergelight get no comment of their own: the state keeps them.
      const keep = decided.flatMap((d) => {
        const from = answers.find((a) => a.ref === d.ref);
        return from && from !== started ? [{ id: d.id, note: d.note, by: from.by, sha: review.pr.head_sha, at: from.at, url: from.url }] : [];
      });
      // Reasons given in threads that this review sends to keep: the state holds them until the server confirms.
      // Also when the server couldn't be asked this time, so a waiting reason isn't dropped from the state.
      const remember = cloud.connected || cloud.failed ? (previous ?? []).filter((p) => p.handled?.from === "reply" && p.handled.remember && p.handled.at).map((p) => ({ id: p.id, at: p.handled!.at!, tries: (p.handled!.tries ?? 0) + (cloud.connected ? 1 : 0) })) : [];
      await naming;
      const result = await publishReview(review, { dryRun, log, checkRunId, yellowBlocks: values["yellow-blocks"], approve: !values["no-approve"], teamUnread: cloud.failed === true, startedAt, remember, decided: keep });
      checkFinished();
      log(`Posted: ${result.inline} inline, ${result.outside} in the summary only, ${result.resolved} resolved. ${result.summaryUrl ?? ""}`);
      // Once the review is up: a reaction on each reply and answer it read, and a reply where it disagrees.
      await acknowledgeAnswers(api, ref.number, { review, previous: before, heard: earlier?.heard ?? [], answers, started, decided }, log).catch((e) => log(`Couldn't react to the team's replies: ${(e as Error).message}`));
      if (review.team_checks?.length) {
        checksPosted = true;
        const posted = await publishTeamChecks(api, review.pr.head_sha, review.team_checks, log, Boolean(values["yellow-blocks"])).catch((e) => (log(`Couldn't post your team's checks: ${(e as Error).message}`), 0));
        if (posted) log(`Posted ${posted} of your team's check${posted === 1 ? "" : "s"}.`);
      }
      if (cloud.connected) {
        // A decision is only remembered when GitHub says its author can push to this repository. Being a
        // member of the org is not enough: this outlives the pull request it was made on.
        const canWrite = writeAccess(api);
        const declines = [];
        for (const d of declinesOf(previous)) if (await canWrite(d.by)) declines.push(d);
        const { remembered } = await reportReview(review, { log }, declines);
        // A reason given in a thread gets an answer there, once the server says it kept it. A mark was
        // written through the agent tools, which say so themselves.
        const fromThreads = (previous ?? []).filter((p) => p.handled?.from === "reply" && p.handled.remember);
        const cut = new Set(fromThreads.filter((p) => p.handled?.cut || (p.handled?.note?.length ?? 0) > MAX_REASON).map((p) => p.id));
        const answer = (remembered ?? []).filter((id) => fromThreads.some((p) => p.id === id));
        const answered = await answerRemembered(api, ref.number, answer, cut, log);
        if (answered) log(`Remembered ${answered} reason${answered === 1 ? "" : "s"} given in a thread, and said so there.`);
      }
      // The check carries the verdict; the job itself only fails on errors.
      return 0;
    }
    return review.light === "red" ? 2 : 0;
  } catch (err) {
    progress.stop();
    const message = err instanceof Error ? err.message : String(err);
    log(`mergelight: ${message}`);
    if (values.post && headSha) {
      const login = err instanceof LoginError ? err : null;
      const limit = err instanceof LimitError ? err : null;
      // Held back on purpose is no login that failed: its own words say why.
      const held = err instanceof HeldLoginError;
      const title = limit ? checkLimitTitle(limit.plan) : held ? checkHeldTitle : login ? checkLoginTitle(login.plan) : undefined;
      const notice = limit ? limitNotice(limit.plan, limit.resets, limit.modelOnly) : held ? heldLoginNotice(message) : login ? loginNotice(login.plan, message) : undefined;
      await failCheck(api, checkRunId, headSha, message, log, title, jobs)
        .then(checkFinished)
        .catch((e) => log(`Couldn't update the check: ${(e as Error).message}`));
      await naming;
      await failSummary(api, ref.number, notice, jobs).catch((e) => log(`Couldn't update the summary: ${(e as Error).message}`));
      // The newest commit wasn't reviewed. An approval Mergelight gave to an earlier commit must not count for this one.
      // With approvals turned off, none of Mergelight's approvals stands, this commit's included.
      await syncApproval(api, ref.number, "yellow", headSha, log, values["no-approve"] ? { why: APPROVALS_OFF } : { why: UNREVIEWED, otherCommitsOnly: true });
      // Each of the team's checks still gets an answer on GitHub, so a required one says why it holds the merge:
      // the answer it already has, or that it wasn't asked.
      const unasked = cloud.checks.map((c) => ({ id: c.id, name: c.name, text: c.text, outcome: "error" as const, summary: "The review couldn't run, so this check wasn't asked.", problems: [] }));
      const owed = checksPosted ? [] : (answered ?? unasked);
      if (owed.length) await publishTeamChecks(api, headSha, owed, log, Boolean(values["yellow-blocks"])).catch((e) => log(`Couldn't post your team's checks: ${(e as Error).message}`));
    }
    return 1;
  }
}

main().then((code) => process.exit(code));
