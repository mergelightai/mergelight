import type { UpdateNotice } from "../update.js";
import { LATE_ROUND, type Finding, type Light, type Review, type JobsReport } from "../types.js";
import type { Handled } from "./closed.js";
import type { Mark } from "./handled.js";
import { encodeState, type ReviewState } from "./state.js";

export const SUMMARY_MARKER = "<!-- mergelight:summary -->";
export const PENDING_MARKER = "<!-- mergelight:pending -->";
export const findingMarker = (id: string) => `<!-- mergelight:finding id=${id} -->`;
export const FINDING_MARKER_RE = /<!-- mergelight:finding id=([a-f0-9]+) -->/;

/** GitHub's limit for a comment body and a check run summary. */
const MAX_BODY = 65_000;

/**
 * Model text goes into comments, so it must not be able to fake our hidden
 * markers or ping people.
 */
/** Says when the AI the team asked to check had no login yet, so the reviewer's own AI checked instead. */
export function checkerMissedLine(r: Pick<Review, "checker_missed" | "checker_missed_why" | "checker_missed_note" | "provider">): string | null {
  if (!r.checker_missed || r.checker_missed === r.provider.name) return null;
  const name = (ai: "codex" | "claude" | "antigravity") => ({ codex: "Codex", claude: "Claude", antigravity: "Antigravity" })[ai];
  const login = { codex: "ChatGPT", claude: "Claude", antigravity: "Antigravity" }[r.checker_missed];
  const why = {
    "no-login": `it has no ${login} login yet`,
    "not-installed": `${name(r.checker_missed)} couldn't be installed on this run`,
    // Codex's could be a ChatGPT login or an OpenAI API key: the run log says which.
    "login-failed": r.checker_missed !== "claude" ? "its login didn't work" : `its ${login} login didn't work`,
    // A plan's usage or an API key's credit: it can be either.
    limit: "it hit its usage limit",
    sandbox: `${name(r.checker_missed)}'s sandbox couldn't start on this runner`,
    // Held back on purpose, as one other repositories share: the note says why, and what to do.
    held: "Mergelight held its ChatGPT login back",
  }[r.checker_missed_why ?? "no-login"];
  const then = r.checker_missed_why === "held" && r.checker_missed_note ? ` ${clean(r.checker_missed_note)}` : "";
  return `⚠️ ${name(r.checker_missed)} was set to check this review, but ${why}, so ${name(r.provider.name)} checked it.${then}`;
}

export function clean(text: string): string {
  return text
    .replace(/<!--/g, "&lt;!--")
    .replace(/(^|[^\w`])@(?=[A-Za-z0-9-])/g, "$1@​")
    .trim();
}

export function label(f: Finding): { dot: string; name: string } {
  if (f.class === "bug") return f.severity === "minor" ? { dot: "🟠", name: "Minor bug" } : { dot: "🔴", name: "Bug" };
  if (f.class === "risk") return { dot: "🟡", name: "Risk" };
  return { dot: "⚪", name: "Small fix" };
}

/** Display order: bugs, then risks, then minor bugs, then small fixes. */
export function rank(f: Finding): number {
  if (f.class === "bug") return f.severity === "minor" ? 2 : 0;
  return f.class === "risk" ? 1 : 3;
}

const where = (f: Finding) => `\`${f.file}:${f.end_line > f.line ? `${f.line}-${f.end_line}` : f.line}\``;

export function inlineBody(f: Finding): string {
  const { dot, name } = label(f);
  return [
    findingMarker(f.id),
    `${dot} **${name}** · **${clean(f.title)}**`,
    "",
    clean(f.how_it_happens),
    "",
    `**What breaks:** ${clean(f.what_breaks)}`,
    "",
    `**Smallest fix** (${f.fix_cost}): ${clean(f.fix)}`,
    "",
    `**→ ${clean(f.verdict)}**`,
    "",
    `<sub>${f.likelihood} · ${f.severity} · fix ${f.fix_cost}</sub>`,
  ].join("\n");
}

/** Posted when a review starts, so the summary is the first thing on the pull request. */
/**
 * A model as people read it: "Codex GPT-6.1-Sol", "Claude Opus 5.5". Just the tool's name when the model
 * isn't known, and the model's own name when it isn't one these rules know.
 */
export function modelLabel(name: string, model: string | null | undefined): string {
  const brand = name === "codex" ? "Codex" : name === "antigravity" ? "Antigravity" : "Claude";
  // "opus[1m]" asks for the long context, and "claude-opus-5-5@20261101" names a dated build: the
  // model is the part before them.
  const m = model?.trim().replace(/\[[^\]]*\]$/, "").replace(/@[\w.-]*$/, "");
  if (!m || !/^[\w.-]{1,60}$/.test(m)) return brand;
  const cap = (w: string) => (/^gpt$/i.test(w) ? "GPT" : w.charAt(0).toUpperCase() + w.slice(1));
  if (name === "codex") return `${brand} ${m.split("-").map(cap).join("-")}`;
  // Antigravity's own slugs, such as "gemini-4-neon-high": shown as they are.
  if (name === "antigravity") return `${brand} (${m})`;
  // "claude-opus-5-5" and the older "claude-3-7-sonnet" both have a family name and version numbers.
  const parts = m.replace(/^claude-/, "").replace(/-\d{8}$/, "").split("-");
  const family = parts.find((p) => !/^\d+$/.test(p)) ?? "";
  // Claude Code can run another vendor's model: then its own id is the honest name.
  if (family && !/^(?:opus|sonnet|haiku|fable)$/i.test(family)) return `${brand} (${m})`;
  const version = parts.filter((p) => /^\d+$/.test(p));
  return `${brand}${family ? ` ${cap(family)}` : ""}${version.length ? ` ${version.join(".")}` : ""}`;
}

/** A token count as people read it: 812, 45k, 2.9M. */
export function tokenCount(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** Who reviews and who checks, for the line under "Reviewing". */
export interface ReviewPlan {
  reviewer: { name: string; model: string | null };
  checker?: { name: string; model: string | null };
}

export function pendingSummaryBody(plan?: ReviewPlan): string {
  const reviewer = plan ? modelLabel(plan.reviewer.name, plan.reviewer.model) : null;
  const checker = plan?.checker ? modelLabel(plan.checker.name, plan.checker.model) : null;
  const who = reviewer ? `Reviewing with ${reviewer}${checker && checker !== reviewer ? `, and ${checker} checks the findings` : ""}. ` : "";
  return [SUMMARY_MARKER, PENDING_MARKER, "### ⏳ Mergelight: Reviewing", "", `${who}This usually takes 2 to 15 minutes. This comment updates when the review is done.`].join("\n");
}

export const isPendingSummary = (body: string | undefined) => Boolean(body?.includes(PENDING_MARKER));

/** A "Reviewing" comment, not a "Connect your AI" or "install the app" one, which carry the same mark. */
export const isReviewingSummary = (body: string | undefined) => isPendingSummary(body) && Boolean(body?.includes("### ⏳ Mergelight: Reviewing"));

/** A failure with a known cause and a clear next step, instead of the general message. */
export interface FailureNotice {
  heading: string;
  body: string;
}

export const loginNotice = (plan: string, reason: string): FailureNotice => ({ heading: `⚠️ Mergelight: the ${plan} login didn't work`, body: reason });
/** For a login held back on purpose: the reason says why and what to do, and nothing is wrong with the login. */
export const heldLoginNotice = (reason: string): FailureNotice => ({ heading: "⚠️ Mergelight: the ChatGPT login was held back", body: reason });

export function limitNotice(plan: string, resets: string | null, modelOnly = false): FailureNotice {
  // An API key's credit, not a plan: the fix is adding credit.
  if (plan === "OpenAI") {
    return { heading: "⏳ Mergelight: the OpenAI API key has no usage left", body: "This pull request wasn't reviewed, because the OpenAI API key has no usage left: its credit ran out, or its account reached its spending limit. Check both in the OpenAI account, then push a new commit, and the review runs again." };
  }
  if (plan === "Gemini") {
    return { heading: "⏳ Mergelight: the Gemini API key has no usage left", body: "This pull request wasn't reviewed, because the Gemini API key has no usage left: its Google project ran out of quota, or reached its spending limit. Check the project's quota and billing in Google AI Studio, then push a new commit, and the review runs again." };
  }
  if (plan === "Anthropic") {
    return { heading: "⏳ Mergelight: the Anthropic API key has no credit left", body: "This pull request wasn't reviewed, because the Anthropic API key has no credit left. Add credit to its account, then push a new commit, and the review runs again." };
  }
  const reason = modelOnly ? `This pull request wasn't reviewed, because your ${plan} plan has no usage left for the model it reviews with.` : `This pull request wasn't reviewed, because your ${plan} plan has no usage left.`;
  // Another model may still have usage, so the team needn't wait.
  const other = modelOnly ? " Or name another model in the workflow's `model` input now, and push a new commit." : "";
  return {
    heading: `⏳ Mergelight: your ${plan} plan hit its limit`,
    body: resets ? `${reason}\n\n**Resets:** ${resets}\n\nPush a new commit after that, and the review runs again.${other}` : `${reason}\n\nPush a new commit once your plan has usage again, and the review runs again.${other}`,
  };
}

/** Marks a summary that only says a run failed, so the next failure can say what's true now. */
export const FAILED_MARKER = "<!-- mergelight:failed -->";
const GENERAL_FAILURE = ["### ⚠️ Mergelight couldn't review this pull request", "", "The Mergelight check has the reason. The next push tries again."].join("\n");

export function failedSummaryBody(notice?: FailureNotice, jobs?: JobsReport | null): string {
  // What the jobs did stays on the pull request when the review fails: the branch changed all the same.
  const after = jobs ? ["", ...jobsLines(jobs)] : [];
  if (notice) return [SUMMARY_MARKER, FAILED_MARKER, `### ${notice.heading}`, "", notice.body, ...after].join("\n");
  return [SUMMARY_MARKER, FAILED_MARKER, GENERAL_FAILURE, ...after].join("\n");
}

/** Only at the very start, because a summary with results can quote text from the pull request. Earlier releases wrote no marker. */
export const isFailedSummary = (body: string | undefined) => Boolean(body?.startsWith(`${SUMMARY_MARKER}\n${FAILED_MARKER}\n`) || body?.trim() === `${SUMMARY_MARKER}\n${GENERAL_FAILURE}`);

export const LIGHT: Record<Light, { dot: string; label: string }> = {
  red: { dot: "🔴", label: "Blocked" },
  yellow: { dot: "🟡", label: "Needs a human" },
  green: { dot: "🟢", label: "Safe to merge" },
};

function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

/** Why the loop breaker left a finding alone, in place of the verdict, which may still say to fix it. */
const LEFT_ALONE_WHY = {
  rare: "Rare, so it doesn't hold the merge.",
  late: `Unlikely, so from round ${LATE_ROUND} on it doesn't hold the merge.`,
};

/**
 * From LATE_ROUND on: what the loop breaker left alone, and whether anything still holds the merge. Only
 * likely problems, major bugs and major security problems hold it by then.
 */
export function loopBreakerLine(r: Pick<Review, "findings" | "needs_human" | "team_checks">, round: number): string | null {
  const late = r.findings.filter((f) => f.left_alone === "late").length;
  if (!late) return null;
  // A guarded file, or one of the team's own checks that didn't pass, still holds it.
  const teamHolds = r.team_checks?.some((c) => c.outcome !== "pass" && c.outcome !== "skipped");
  if (r.findings.some((f) => f.tier !== "hardening") || r.needs_human?.length || teamHolds) {
    return `Round ${round}: ${late === 1 ? "1 unlikely finding is" : `${late} unlikely findings are`} left alone. From round ${LATE_ROUND} on, only likely problems, major bugs and security problems hold the merge.`;
  }
  return `Round ${round}: only unlikely cases are left, so they don't hold the merge. Merge it.`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** One line on what the review found, for the summary and the check title. */
export function headline(r: Pick<Review, "findings" | "needs_human">, handled = 0): string {
  const toFix = r.findings.filter((f) => f.tier === "post" || f.tier === "list");
  const bugs = toFix.filter((f) => f.class === "bug" && f.severity !== "minor").length;
  const minor = toFix.filter((f) => f.class === "bug" && f.severity === "minor").length;
  const risks = toFix.filter((f) => f.class !== "bug").length;
  const decisions = r.findings.filter((f) => f.tier === "decision").length;
  const parts: string[] = [];
  if (bugs) parts.push(plural(bugs, "bug"));
  if (risks) parts.push(plural(risks, "risk"));
  if (minor) parts.push(plural(minor, "minor bug"));
  const fix = parts.length ? `${parts.join(", ")} to fix` : "";
  const call = decisions ? `${decisions} for you to decide` : "";
  // A guarded file is why this one needs a human, when nothing else is: "Nothing worth fixing" would contradict the light.
  const guarded = r.needs_human?.length ? "Changes a file that always needs a human" : "";
  return [fix, call].filter(Boolean).join(", ") || guarded || (handled ? "Nothing left to fix" : "Nothing worth fixing");
}

export interface SummaryInput {
  review: Review;
  state: ReviewState;
  /** Inline comment URL per finding id, for findings posted inline. */
  urls: Map<string, string>;
  /** What the team marked as handled, by finding id. */
  marks?: Map<string, Mark>;
  /** Inline findings that got fixed or whose thread someone resolved, by finding id. */
  handled?: Map<string, Handled>;
  /** A newer release of Mergelight, if this run isn't on the latest. */
  update?: UpdateNotice | null;
}

/** A finding this review still reports, though someone marked it handled before the review finished. */
function markTag(mark: Mark | undefined): string {
  if (!mark) return "";
  return mark.as === "fixed" ? " _(marked fixed, still found)_" : " _(marked won't fix, still reported)_";
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** A title as HTML: escaped, with its `code` kept, and no one mentioned by accident. */
const inlineHtml = (text: string) => clean(escapeHtml(text)).replace(/`([^`]+)`/g, "<code>$1</code>");

/** A line for a finding worth fixing. Without an inline comment to link to, the details go here. */
function fixLine(f: Finding, urls: Map<string, string>, mark?: Mark): string[] {
  const { dot, name } = label(f);
  const url = urls.get(f.id);
  const tag = markTag(mark);
  if (url) return [`- ${dot} ${name}: [${clean(f.title)}](${url}) ${where(f)}${tag}`];
  // Markdown doesn't work inside <summary>, so this line is HTML.
  const markNote = mark ? ` <i>(${mark.as === "fixed" ? "marked fixed, still found" : "marked won't fix, still reported"})</i>` : "";
  return [
    "",
    `<details><summary>${dot} ${name}: <b>${inlineHtml(f.title)}</b> <code>${escapeHtml(where(f).replaceAll("`", ""))}</code>${markNote}</summary>`,
    "",
    clean(f.how_it_happens),
    "",
    `**What breaks:** ${clean(f.what_breaks)}`,
    "",
    `**Smallest fix** (${f.fix_cost}): ${clean(f.fix)}`,
    "",
    `**→ ${clean(f.verdict)}**`,
    "",
    "</details>",
  ];
}

const NEWS_SHOWN = 4;

/** At the top of the comment, because a pinned repo only gets new versions if someone notices and acts. */
function updateBanner({ tag, current, news }: UpdateNotice): string[] {
  const more = news.length - NEWS_SHOWN;
  return [
    "> [!IMPORTANT]",
    `> **You're missing out: Mergelight ${tag} is out, and this repo is on ${current}.**`,
    ...(news.length ? [">", ...news.slice(0, NEWS_SHOWN).map((n) => `> - ${clean(n)}`), ...(more > 0 ? [`> - and ${more} more`] : [])] : []),
    ">",
    "> **[Update now](https://mergelight.dev/setup/)**. It's one click, and you see every change in a pull request before you merge.",
    "",
  ];
}

/** Says what the review couldn't see, so a quiet result isn't taken to cover it. The names are checked against a strict pattern before they get here. */
export function notReadLine(list: Review["not_read"]): string | null {
  if (!list?.length) return null;
  const names = (items: NonNullable<Review["not_read"]>) => {
    const shown = items.slice(0, 4).map((i) => `\`${i.uses.replace(/[^\w./@-]/g, "")}\``);
    return items.length > 4 ? `${shown.join(", ")} and ${items.length - 4} more` : shown.join(", ");
  };
  const programs = list.filter((i) => i.why === "program");
  const missing = list.filter((i) => i.why === "unreadable");
  const parts = [
    programs.length ? `the code that ${names(programs)} ${programs.length === 1 ? "runs" : "run"} (a Node or Docker action, so only ${programs.length === 1 ? "its definition was" : "their definitions were"} read)` : "",
    missing.length ? `${names(missing)} (couldn't be read)` : "",
  ].filter(Boolean);
  return `<sub>Not read: ${parts.join(", and ")}.</sub>`;
}

/** What the team's jobs did before this review: each job, and anything that kept their changes off the branch. */
export function jobsLines(j: JobsReport): string[] {
  const out = ["#### Jobs"];
  const files = (n: number) => `${n} file${n === 1 ? "" : "s"}`;
  for (const o of j.outcomes) {
    const name = `**${clean(o.name)}**`;
    const said = clean(o.summary);
    // What the job changed while it ran: a later job can undo some of it, so only the pushed commit is the result.
    if (o.status === "changed") out.push(`- ✅ ${name}: ${said} (changed ${files(o.files)} while it ran${j.commit ? "" : ", not pushed"})`);
    else if (o.status === "nothing") out.push(`- ${name} changed nothing: ${said}`);
    else if (o.status === "refused") out.push(`- ⚠️ ${name} was dropped: ${said}`);
    else out.push(`- ⚠️ ${name} couldn't finish: ${said}`);
  }
  if (j.skipped) out.push(`- ⚠️ No job ran: ${clean(j.skipped)}`);
  if (j.notRun) out.push(`- ⚠️ No job ran: ${clean(j.notRun)}`);
  if (j.notPushed) out.push(`- ⚠️ Nothing was pushed: ${clean(j.notPushed)}`);
  for (const p of j.problems) out.push(`- ⚠️ \`${clean(p.source).replace(/`/g, "")}\` is left out: ${clean(p.problem)}.`);
  if (j.moreProblems) out.push(`- ⚠️ ${j.moreProblems} more job file${j.moreProblems === 1 ? " is" : "s are"} left out. The jobs step's log lists ${j.moreProblems === 1 ? "it" : "them"}.`);
  if (j.commit) {
    out.push(
      "",
      // Said to be reviewed only when this review read it; a failed review read nothing.
      j.reviewed === true
        ? `The jobs wrote \`${j.commit.slice(0, 7)}\` with AI, and this review read it like the rest. Pull before you push again.`
        : j.reviewed === false
          ? `The jobs wrote \`${j.commit.slice(0, 7)}\` with AI. This review read another commit, so that one isn't reviewed here. Pull before you push again.`
          : `The jobs wrote \`${j.commit.slice(0, 7)}\` with AI. Pull before you push again.`,
    );
  }
  return out;
}

export function summaryBody({ review: r, state, urls, marks = new Map(), handled = new Map(), update }: SummaryInput, withState = true): string {
  const light = LIGHT[r.light];
  const top = r.findings.filter((f) => f.tier === "post").sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9) || rank(a) - rank(b));
  const listed = r.findings.filter((f) => f.tier === "list").sort((a, b) => rank(a) - rank(b));
  const decisions = r.findings.filter((f) => f.tier === "decision");
  const leftAlone = r.findings.filter((f) => f.tier === "hardening");
  const dropped = state.findings.filter((f) => f.status === "gone" && marks.get(f.id)?.as === "wont_fix");
  const done = state.findings.filter((f) => dropped.includes(f) || (f.status === "gone" && handled.has(f.id)));
  const gone = state.round > 1 ? state.findings.filter((f) => f.status === "gone" && f.tier !== "hardening" && !done.includes(f)) : [];

  // The other AI not checking is said first, above the AI's own summary, so a cut never takes it.
  const missed = checkerMissedLine(r);
  const loop = loopBreakerLine(r, state.round);
  const out: string[] = [SUMMARY_MARKER, ...(update ? updateBanner(update) : []), `### ${light.dot} Mergelight: ${light.label}`, "", ...(missed ? [missed, ""] : []), clean(r.summary), ...(loop ? ["", loop] : []), "", `**${headline(r, done.length)}**`];

  if (top.length) {
    out.push("", "#### To fix");
    for (const f of top) out.push(...fixLine(f, urls, marks.get(f.id)));
  }

  if (listed.length) {
    // With nothing above it, the count is the heading already, and "also" would point at an empty section.
    out.push("", ...(top.length ? ["#### Also worth fixing"] : []));
    for (const f of listed) out.push(...fixLine(f, urls, marks.get(f.id)));
  }

  if (decisions.length) {
    out.push("", "#### Your call", "Real, but whether to fix it is a trade-off for you to make.", "");
    for (const f of decisions) {
      out.push(`- **${clean(f.title)}** ${where(f)}: ${clean(f.verdict)}${markTag(marks.get(f.id))}`);
      out.push(`  <details><summary>How it happens</summary>`, "", `  ${clean(f.how_it_happens)} ${clean(f.what_breaks)}`, "", `  Fix (${f.fix_cost}): ${clean(f.fix)}`, "  </details>");
    }
  }

  if (done.length) {
    out.push("", `<details><summary>✅ Handled: ${done.length}</summary>`, "");
    for (const f of done) {
      const mark = marks.get(f.id);
      const h = handled.get(f.id);
      const how =
        mark?.as === "wont_fix"
          ? `not fixing. ${clean(mark.note ?? "No reason given.")} (${mark.by})`
          : h?.how === "fixed"
            ? `fixed${h.sha ? ` in \`${h.sha}\`` : ""}`
            : `resolved${h?.by ? ` by ${h.by}` : ""}`;
      const url = urls.get(f.id) ?? f.url;
      out.push(`- ✅ ${url ? `[${clean(f.title)}](${url})` : clean(f.title)} \`${f.file}:${f.line}\`: ${how}`);
    }
    out.push("", "</details>");
  }

  if (leftAlone.length) {
    out.push("", `<details><summary>Left alone: ${plural(leftAlone.length, "smaller finding")}</summary>`, "");
    for (const f of leftAlone) out.push(`- ${clean(f.title)} ${where(f)}: ${f.left_alone ? LEFT_ALONE_WHY[f.left_alone] : clean(f.verdict)}`);
    out.push("", "</details>");
  }

  if (gone.length) {
    out.push("", `<details><summary>No longer found since the last review: ${gone.length}</summary>`, "");
    for (const f of gone) out.push(`- ${clean(f.title)} \`${f.file}:${f.line}\``);
    out.push("", "</details>");
  }

  const unread = notReadLine(r.not_read);
  if (unread) out.push("", unread);

  if (r.jobs) out.push("", ...jobsLines(r.jobs));

  const reviewer = modelLabel(r.provider.name, r.provider.model);
  const checker = r.verifier ? modelLabel(r.verifier.name, r.verifier.model) : reviewer;
  const checkedBy = checker !== reviewer ? `, checked by ${checker},` : "";
  const t = r.stats.tokens;
  const used = t && t.input + t.output > 0 ? ` · ${tokenCount(t.input)} tokens in${t.cached ? ` (${tokenCount(t.cached)} from cache)` : ""}, ${tokenCount(t.output)} out` : "";
  // A later round that read only what changed says so, so nobody takes it for a review of everything.
  const f = r.follow_up;
  const what = f
    ? `reviewed ${f.files ? `the ${f.files} file${f.files === 1 ? "" : "s"}` : "no file"} changed since \`${f.since.slice(0, 7)}\` in \`${r.pr.head_sha.slice(0, 7)}\`${f.carried ? `, kept ${f.carried} earlier finding${f.carried === 1 ? "" : "s"} in the other files as they were,` : ""}`
    : `reviewed \`${r.pr.head_sha.slice(0, 7)}\``;
  // With nothing changed, no reviewer ran: only the checker read the earlier findings again.
  const by = f && !f.files ? checker : `${reviewer}${checkedBy}`;
  out.push("", `<sub>Round ${state.round} · ${what} with ${by} on your own plan · ${duration(r.stats.duration_ms)}${used}</sub>`);

  const tail = withState ? `\n${encodeState(state)}` : "";
  const room = MAX_BODY - tail.length;
  let body = out.join("\n");
  if (body.length > room) body = `${body.slice(0, room - 200)}\n\n_Summary cut short: too many findings to list._`;
  return `${body}${tail}`;
}
