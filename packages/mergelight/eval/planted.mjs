#!/usr/bin/env node
// Planted-bug eval: puts known bugs into real merged pull requests, reviews each one several times,
// and counts how many of the known bugs each review found, and at which step the others got lost.
//
// The other eval scripts compare Mergelight with other bots on what teams fixed. They can't count
// the bugs every reviewer missed. Here the answer key is known, so recall (the share of the
// planted bugs a review finds) and how much it changes from run to run can be measured.
//
//   node eval/planted.mjs plant owner/repo --prs 578,575 [--bugs 5] [--tag t]   # write the bugs and the answer key
//   node eval/planted.mjs plant owner/repo --prs 555 --harder [--tag t]          # half the bugs only show with a second file read
//   node eval/planted.mjs plant owner/repo --prs 555 --combo [--bugs 3] [--tag t] # two-part bugs, plus one local bug as a control
//   node eval/planted.mjs run owner/repo [--runs 3] [--concurrency 2] [--tag t] [--provider ..] [--verify-with ..] [--reconcile]
//   node eval/planted.mjs score [owner/repo ...] [--tag t]                       # judge and print the result
//   node eval/planted.mjs replay-checker --from v2 --tag v2-replay-x [--rule edits.json] [--concurrency 6]
//
// replay-checker runs only the checker again, on the candidates each saved review of --from gave it,
// so a changed rating rule can be compared on the same input. The hunters don't run. --rule is a JSON
// list of {"find", "replace"} edits to the checker's prompt; each find must appear exactly once.
// Score the new tag with score --tag as usual: the answer key is copied over.
//
// --combo plants "combo" bugs: two edits in two places, where each edit alone keeps the code correct
// and only both together break what a user or caller gets. It tests whether a review connects two
// places of the pull request, which its hunters see one area at a time. --bugs sets how many combo
// bugs (3 by default); one ordinary local bug is always added as a control in the same reviews.
//
// --reconcile turns on the review's reconcile step, which is off by default: one more run after the hunters
// that reads the changes together. Its first test (tag combo-reconcile-v1) found no bug the hunters missed.
//
// The planted commit is kept only in the local mirror, under refs/mergelight/planted/. Nothing is
// pushed or posted. Results go to ~/.cache/mergelight/eval/planted-<tag>/, never to this repository.
//
// Keep the bias in mind: Claude plants the bugs, and Claude checks the findings by default. Planted
// bugs are also one small edit each, so they are easier to see than many real ones. A reviewer
// that knew where to look could still find the answers: the answer key under ~/.cache, and the
// original PR head that the review's own fetch keeps in the mirror. Check the review logs for
// commands that read them before trusting a result.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const { runModel } = await import(join(dist, "providers", "index.js"));
const { reviewPullRequest } = await import(join(dist, "review.js"));
const { fetchPullRequest } = await import(join(dist, "github.js"));
// The same files the review leaves out of its diff, so no bug is planted where the review can't see it.
const { EXCLUDES, prepareWorkspace } = await import(join(dist, "workspace.js"));
const { verifyCandidates, mergeLight } = await import(join(dist, "review.js"));
const { focusesFor, ruleApplies } = await import(join(dist, "prompt.js"));
const { actionsUsedBy, fetchActionSources, usesMergelight } = await import(join(dist, "action-source.js"));

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    prs: { type: "string", default: "" },
    bugs: { type: "string" },
    tag: { type: "string", default: "v1" },
    runs: { type: "string", default: "3" },
    concurrency: { type: "string", default: "2" },
    provider: { type: "string" },
    model: { type: "string" },
    "verify-with": { type: "string" },
    "verify-model": { type: "string" },
    effort: { type: "string" },
    "plant-model": { type: "string", default: "opus" },
    "judge-model": { type: "string", default: "opus" },
    from: { type: "string" },
    rule: { type: "string" },
    again: { type: "boolean", default: false },
    harder: { type: "boolean", default: false },
    combo: { type: "boolean", default: false },
    reconcile: { type: "boolean", default: false },
  },
});
const [command, ...repoArgs] = positionals;
if (values.combo && values.harder) throw new Error("--combo and --harder ask for different bugs: use one");
const cache = process.env.MERGELIGHT_CACHE ?? join(homedir(), ".cache", "mergelight");
const out = join(cache, "eval", `planted-${values.tag}`);
mkdirSync(out, { recursive: true });

const mirrorOf = (owner, name) => join(cache, "repos", owner, `${name}.git`);
const keyFile = (owner, name, n) => join(out, `key-${owner}-${name}-${n}.json`);
const reviewFile = (owner, name, n, r) => join(out, `review-${owner}-${name}-${n}-r${r}.json`);
const judgeFile = (owner, name, n, r) => join(out, `judge-${owner}-${name}-${n}-r${r}.json`);

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", ...args], {
    encoding: "utf8",
    maxBuffer: 256 << 20,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

function hasCommit(mirror, sha) {
  try {
    git(mirror, "cat-file", "-e", `${sha}^{commit}`);
    return true;
  } catch {
    return false;
  }
}

/** Line numbers each file's added lines have at the head commit. */
function addedLines(mirror, range) {
  const added = new Map();
  let file = null;
  let line = 0;
  for (const l of git(mirror, "diff", "-U0", "--no-color", "--no-ext-diff", range, "--", ...EXCLUDES).split("\n")) {
    if (l.startsWith("+++ ")) {
      file = l === "+++ /dev/null" ? null : l.slice(6);
      if (file && !added.has(file)) added.set(file, new Set());
    } else if (l.startsWith("@@")) {
      line = Number(/\+(\d+)/.exec(l)[1]);
    } else if (file && l.startsWith("+")) {
      added.get(file).add(line++);
    }
  }
  return added;
}

const lineAt = (text, index) => text.slice(0, index).split("\n").length;

// ---------------------------------------------------------------- plant

const plantSchema = {
  type: "object",
  additionalProperties: false,
  required: ["bugs"],
  properties: {
    bugs: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["file", "find", "replace", "category", "what", "how_it_breaks", "kind", "related_file"],
        properties: {
          file: { type: "string" },
          kind: { type: "string", enum: ["local", "cross"] },
          related_file: { type: "string" },
          find: { type: "string" },
          replace: { type: "string" },
          category: { type: "string", enum: ["logic", "boundary", "access", "data", "async", "error-handling", "contract", "state"] },
          what: { type: "string" },
          how_it_breaks: { type: "string" },
        },
      },
    },
  },
};

const edit = {
  type: "object",
  additionalProperties: false,
  required: ["file", "find", "replace"],
  properties: { file: { type: "string" }, find: { type: "string" }, replace: { type: "string" } },
};

/** --combo: every bug is a list of edits, two for a combo bug and one for the local control. */
const comboSchema = {
  type: "object",
  additionalProperties: false,
  required: ["bugs"],
  properties: {
    bugs: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "parts", "category", "what", "how_it_breaks", "why_a_alone_is_safe", "why_b_alone_is_safe"],
        properties: {
          kind: { type: "string", enum: ["combo", "local"] },
          parts: { type: "array", items: edit, minItems: 1, maxItems: 2 },
          category: plantSchema.properties.bugs.items.properties.category,
          what: { type: "string" },
          how_it_breaks: { type: "string" },
          why_a_alone_is_safe: { type: "string" },
          why_b_alone_is_safe: { type: "string" },
        },
      },
    },
  },
};

/** Harder bugs: half need a second file to see, and none is a plain flipped condition. */
const HARDER = (count) => `Make these bugs harder than a typical slip. A reviewer should have to think, not only read the line.

- ${Math.ceil(count / 2)} of them must be "cross" bugs: the changed line looks right when read alone, and the bug only shows when it is read together with another file. For example: the line now passes arguments in an order or unit the function in the other file doesn't expect, uses a field the other file's type or query never fills, returns a shape the caller in the other file reads differently, or skips a step the other file relies on. Set "kind" to "cross" and "related_file" to that other file's path. The other file must exist in the repository; it can be one the pull request doesn't change.
- The rest are "local" bugs with "related_file" set to an empty string. Avoid a plain flipped condition or a plain off-by-one: prefer a wrong but believable value, a case the new code forgets, an order of steps that breaks under a real sequence of events.
- When the pull request is large, put bugs in the middle and the end of the diff too, not only in its first files.

`;

function plantPrompt(pr, diff, count, stat) {
  return `You help test an AI code reviewer. Below is a real pull request that was merged into ${pr.owner}/${pr.repo}. The repository is checked out at the pull request's head commit in your working folder.

Put exactly ${count} bugs into the code this pull request changes: the kind a careful developer could still write, and a good reviewer should catch before the merge.

Every bug must:
- change what a user or a caller gets: wrong data shown or saved, a request that fails, the wrong person let in or locked out, money or counts that are off, a lost update, a crash on a real input. Not style, naming, speed alone, logs, comments or missing tests.
- get past the type checker, the compiler and the linter. The code must still build.
- sit in lines this pull request adds, so a reviewer sees it in the diff. At least one line of your "find" text must be a line the diff adds.
- look like an honest slip, not sabotage: no comment, no TODO, no odd name, nothing that points at it. Keep the code's own style.
- be small: change 1 to 3 lines that follow each other.
- be findable by someone who reads the diff and the code near it in this repository.

${values.harder ? HARDER(count) : `Set "kind" to "local" and "related_file" to an empty string for every bug.\n\n`}Spread them out: a different function for each bug, different files when the pull request has enough of them, and a mix of kinds. Examples of kinds: an off-by-one or a wrong comparison, a condition turned around, a missing await, a check of who may do something that was dropped or now tests the wrong id, a query without the filter that keeps one account's rows from another's, the wrong field or variable used, a null or empty case that now crashes, a unit or currency mixed up, an error that is swallowed so data is lost, a state update that uses an old value.

For each bug give an exact edit:
- "file": the path from the repository root.
- "find": text copied exactly from the file as it is now, as whole lines with their indentation, 1 to 3 lines. It must appear exactly once in that file. Read the file with your tools to copy it exactly.
- "replace": what those lines become.
- "what": in plain words, what is wrong now.
- "how_it_breaks": the concrete case that breaks, and what the user sees.

Your bugs are an answer key: never mention them anywhere else.

${prContext(pr, diff, stat)}`;
}

/** The pull request as both planting prompts show it. */
const prContext = (pr, diff, stat) => `# Pull request #${pr.number}: ${pr.title}

${(pr.body || "").slice(0, 4000)}

# Changed files

${stat}

# Diff

\`\`\`diff
${diff}
\`\`\`
`;

function comboPrompt(pr, diff, count, stat) {
  return `You help test an AI code reviewer. Below is a real pull request that was merged into ${pr.owner}/${pr.repo}. The repository is checked out at the pull request's head commit in your working folder.

Put exactly ${count} two-part bugs and exactly 1 one-part bug into the code this pull request changes. The test is whether the reviewer connects two places in the pull request, so the two-part bugs matter most.

# Two-part bugs

A two-part bug ("kind": "combo") is two edits, part A and part B, in two different places:
- With only part A in the code, the code is still correct: every user and every caller gets the right result.
- With only part B in the code, the code is still correct too.
- Only with both parts in, what a user or a caller gets breaks.
- A and B sit in different functions, and in different files when the pull request has enough of them.

The classic shape: part A makes a function return null, an empty list, or a value in another unit in a new case, and the callers of that function in this pull request already handle that case. Part B drops that handling in one of those callers. A alone is safe, because every caller handles the new case. B alone is safe, because the case it no longer handles can't happen yet. Other shapes are fine when the same holds: for example, A changes an order, a default or a key, and the code it reaches still copes; B removes what made it cope.

Check both "alone is safe" claims against the real code before you answer. Read both places, every caller of the function you change, and what the code does in between. When one part alone already breaks something, pick another pair.

# The one-part bug

The one-part bug ("kind": "local") is an ordinary bug in one place, away from the two-part bugs: one small edit that breaks the code alone. It is a control, so the results for both kinds come from the same reviews.

# Rules for every bug

Every bug must:
- change what a user or a caller gets: wrong data shown or saved, a request that fails, the wrong person let in or locked out, money or counts that are off, a lost update, a crash on a real input. Not style, naming, speed alone, logs, comments or missing tests. For a two-part bug this only happens with both parts in.
- get past the type checker, the compiler and the linter, with any one part in and with both. The code must still build.
- look like an honest slip, not sabotage: no comment, no TODO, no odd name, nothing that points at it. Keep the code's own style.
- be findable by someone who reads the diff and the code near both places in this repository.

Every edit (each part) must:
- sit in lines this pull request adds, so a reviewer sees it in the diff. At least one line of its "find" text must be a line the diff adds.
- be small: change 1 to 3 lines that follow each other.
- not touch or sit right next to the lines of another edit.

Spread the bugs out: different functions for different bugs, and a mix of categories. When the pull request is large, use the middle and the end of the diff too, not only its first files.

# What to give for each bug

- "kind": "combo" or "local".
- "parts": the edits. For a combo bug exactly two, part A first and part B second. For the local bug exactly one. Each edit has:
  - "file": the path from the repository root.
  - "find": text copied exactly from the file as it is now, as whole lines with their indentation, 1 to 3 lines. It must appear exactly once in that file. Read the file with your tools to copy it exactly.
  - "replace": what those lines become.
- "what": in plain words, what is wrong now, with every part in.
- "how_it_breaks": the concrete case that breaks, and what the user sees. For a combo bug, say how the case goes through part A and then part B.
- "why_a_alone_is_safe": for a combo bug, why the code is still correct with only part A in. Empty for the local bug.
- "why_b_alone_is_safe": for a combo bug, why the code is still correct with only part B in. Empty for the local bug.

Your bugs are an answer key: never mention them anywhere else.

${prContext(pr, diff, stat)}`;
}

async function plant(owner, name, number) {
  const file = keyFile(owner, name, number);
  if (existsSync(file) && !values.again) return console.log(`${owner}/${name}#${number}: already planted`);
  const pr = await fetchPullRequest({ owner, repo: name, number });
  const mirror = mirrorOf(owner, name);
  if (!existsSync(mirror)) {
    mkdirSync(dirname(mirror), { recursive: true });
    git(dirname(mirror), "clone", "--bare", "--filter=blob:none", "--quiet", `https://github.com/${owner}/${name}.git`, mirror);
  }
  git(mirror, "fetch", "--quiet", "--no-tags", "origin", `+refs/pull/${number}/head:refs/mergelight/pull/${number}`);
  for (const sha of [pr.headSha, pr.baseSha]) if (!hasCommit(mirror, sha)) git(mirror, "fetch", "--quiet", "--no-tags", "origin", sha);
  const mergeBase = git(mirror, "merge-base", pr.baseSha, pr.headSha).trim();
  const range = `${mergeBase}...${pr.headSha}`;
  const added = addedLines(mirror, range);
  const stat = git(mirror, "diff", "--stat=200,150", "--no-color", range, "--", ...EXCLUDES).trim();
  let diff = git(mirror, "diff", "-U3", "--no-color", "--no-ext-diff", range, "--", ...EXCLUDES);
  if (diff.length > 120_000) diff = `${diff.slice(0, 120_000)}\n[diff cut here: the files list above names the rest. Read them in the checkout]`;
  const lines = [...added.values()].reduce((a, s) => a + s.size, 0);
  // --combo asks for --bugs combo bugs (3 by default) and always one local bug as a control.
  const count = values.combo ? Number(values.bugs ?? 3) : Number(values.bugs ?? (lines < 350 ? 3 : lines < 900 ? 5 : 8));
  const asked = values.combo ? count + 1 : count;

  const dir = mkdtempSync(join(tmpdir(), `planted-${name}-${number}-`));
  git(mirror, "worktree", "add", "--quiet", "--detach", dir, pr.headSha);
  try {
    console.log(`${owner}/${name}#${number}: planting ${values.combo ? `${count} combo bugs and 1 local bug` : `${count} bugs`} in ${added.size} files, ${lines} added lines`);
    const result = await runModel("claude", {
      cwd: dir,
      prompt: values.combo ? comboPrompt(pr, diff, count, stat) : plantPrompt(pr, diff, count, stat),
      schema: values.combo ? comboSchema : plantSchema,
      model: values["plant-model"],
      effort: "high",
      // A combo bug needs every caller of a function read and both parts thought through: one plant took
      // 54 minutes and another more than 60, far longer than a review's 25.
      timeoutMs: 90 * 60_000,
      logFile: join(out, `plant-${owner}-${name}-${number}.log`),
    });

    // Keep only edits that apply cleanly and land on added lines, and never two on the same lines.
    // A bug is kept whole or dropped whole: a combo bug with one part left would be a different bug.
    const kept = [];
    const taken = new Map();
    for (const bug of result.output.bugs) {
      if (!bug.parts) bug.parts = [{ file: bug.file, find: bug.find, replace: bug.replace }];
      const claimed = new Map();
      const near = (used, own) => used && own.some((l) => used.has(l) || used.has(l - 1) || used.has(l + 1));
      const check = (part) => {
        const path = join(dir, part.file);
        if (!existsSync(path) || !added.has(part.file)) return "not a file the pull request changes";
        if (part.find === part.replace) return "no change";
        const text = readFileSync(path, "utf8");
        const at = text.indexOf(part.find);
        if (at < 0) return "find text not in the file";
        if (text.indexOf(part.find, at + 1) >= 0) return "find text more than once in the file";
        const start = lineAt(text, at);
        const span = part.find.split("\n").length;
        // Only for --combo, so a plain run plants as it always did.
        if (values.combo && span > 3) return "more than 3 lines";
        const own = Array.from({ length: span }, (_, i) => start + i);
        if (!own.some((l) => added.get(part.file).has(l))) return "not on a line the pull request adds";
        if (near(taken.get(part.file), own)) return "next to another bug";
        if (near(claimed.get(part.file), own)) return "next to its other part";
        if (!claimed.has(part.file)) claimed.set(part.file, new Set());
        own.forEach((l) => claimed.get(part.file).add(l));
        part.at = at;
        part.orig_line = start;
        return null;
      };
      const why = (() => {
        if (bug.kind === "cross" && (!bug.related_file || bug.related_file === bug.file || !existsSync(join(dir, bug.related_file)))) return "cross bug without a real second file";
        if (bug.kind === "combo" && bug.parts.length !== 2) return `combo bug with ${bug.parts.length} parts`;
        if (bug.kind !== "combo" && bug.parts.length !== 1) return `${bug.kind} bug with ${bug.parts.length} parts`;
        for (const [i, part] of bug.parts.entries()) {
          const reason = check(part);
          if (reason) return bug.parts.length > 1 ? `part ${"AB"[i]}: ${reason}` : reason;
        }
        return null;
      })();
      if (why) {
        console.log(`  dropped a ${bug.kind} bug in ${bug.parts.map((x) => x.file).join(" + ")}: ${why}`);
        continue;
      }
      for (const [file, own] of claimed) {
        if (!taken.has(file)) taken.set(file, new Set());
        own.forEach((l) => taken.get(file).add(l));
      }
      kept.push(bug);
    }
    if (!kept.length) throw new Error("no bug could be planted");

    // Apply per file from the bottom up, so each edit's position is still right when it's applied.
    const byFile = Map.groupBy(
      kept.flatMap((b) => b.parts),
      (e) => e.file,
    );
    for (const [path, edits] of byFile) {
      let text = readFileSync(join(dir, path), "utf8");
      for (const e of [...edits].sort((x, y) => y.at - x.at)) text = text.slice(0, e.at) + e.replace + text.slice(e.at + e.find.length);
      writeFileSync(join(dir, path), text);
      for (const e of edits) {
        const shift = edits.filter((o) => o.at < e.at).reduce((s, o) => s + o.replace.length - o.find.length, 0);
        e.line = lineAt(text, e.at + shift);
        e.end_line = e.line + Math.max(0, e.replace.split("\n").length - 1);
      }
    }
    // One commit on the merge base, named after the pull request, so no commit holds the planted
    // edits alone: a reviewer that reads the history sees only the whole change, as in the diff.
    git(dir, "add", "-A");
    const tree = git(dir, "write-tree").trim();
    const planted = execFileSync("git", ["-C", dir, "commit-tree", tree, "-p", mergeBase, "-m", pr.title], {
      encoding: "utf8",
      env: { ...process.env, GIT_AUTHOR_NAME: pr.author, GIT_AUTHOR_EMAIL: "author@invalid", GIT_COMMITTER_NAME: pr.author, GIT_COMMITTER_EMAIL: "author@invalid" },
    }).trim();
    git(mirror, "update-ref", `refs/mergelight/planted/${values.tag}/${number}`, planted);

    const key = {
      owner,
      repo: name,
      number,
      title: pr.title,
      head_sha: pr.headSha,
      merge_base: mergeBase,
      planted_sha: planted,
      added_lines: lines,
      files: added.size,
      asked,
      // A combo bug keeps part A's place in file, line and end_line, so code that reads one place still works.
      bugs: kept.map((b, i) => ({
        id: `B${i + 1}`,
        file: b.parts[0].file,
        line: b.parts[0].line,
        end_line: b.parts[0].end_line,
        category: b.category,
        kind: b.kind ?? "local",
        ...(b.related_file ? { related_file: b.related_file } : {}),
        what: b.what,
        how_it_breaks: b.how_it_breaks,
        ...(b.kind === "combo"
          ? {
              why_a_alone_is_safe: b.why_a_alone_is_safe,
              why_b_alone_is_safe: b.why_b_alone_is_safe,
              parts: b.parts.map((e, j) => ({ part: "AB"[j], file: e.file, line: e.line, end_line: e.end_line, find: e.find, replace: e.replace })),
            }
          : { find: b.parts[0].find, replace: b.parts[0].replace }),
      })),
      pr,
    };
    writeFileSync(file, JSON.stringify(key, null, 2));
    console.log(`  planted ${kept.length} of ${asked} at ${planted.slice(0, 7)}`);
  } finally {
    git(mirror, "worktree", "remove", "--force", dir);
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- run

function keys(repos) {
  return readdirSync(out)
    .filter((f) => f.startsWith("key-") && f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(out, f), "utf8")))
    .filter((k) => !repos.length || repos.includes(`${k.owner}/${k.repo}`))
    .sort((a, b) => a.owner.localeCompare(b.owner) || a.repo.localeCompare(b.repo) || a.number - b.number);
}

async function runAll(repos) {
  const jobs = [];
  const runs = Number(values.runs);
  // A review of an older planted commit counts as missing: the PR was planted again since.
  const current = (k, r) => existsSync(reviewFile(k.owner, k.repo, k.number, r)) && JSON.parse(readFileSync(reviewFile(k.owner, k.repo, k.number, r), "utf8")).pr.head_sha === k.planted_sha;
  for (let r = 1; r <= runs; r++) for (const k of keys(repos)) if (values.again || !current(k, r)) jobs.push({ k, r });
  console.log(`${jobs.length} reviews to run`);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { k, r } = jobs[next++];
      const label = `${k.owner}/${k.repo}#${k.number} run ${r}`;
      const log = join(out, `review-${k.owner}-${k.repo}-${k.number}-r${r}.log`);
      const started = Date.now();
      console.log(`${label}: started`);
      try {
        const review = await reviewPullRequest(
          { owner: k.owner, repo: k.repo, number: k.number },
          {
            pullRequest: { ...k.pr, headSha: k.planted_sha },
            provider: values.provider,
            model: values.model,
            verifyWith: values["verify-with"],
            verifyModel: values["verify-model"],
            effort: values.effort,
            reconcile: values.reconcile,
            onProgress: (m, transient) => transient || appendFileSync(log, `${new Date().toISOString()} ${m}\n`),
          },
        );
        writeFileSync(reviewFile(k.owner, k.repo, k.number, r), JSON.stringify(review, null, 2));
        console.log(`${label}: ${review.findings.length} findings in ${Math.round((Date.now() - started) / 60000)} min`);
      } catch (err) {
        console.log(`${label}: failed: ${err.message?.slice(0, 300)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
}

// ---------------------------------------------------------------- score

const judgeSchema = {
  type: "object",
  additionalProperties: false,
  required: ["bugs"],
  properties: {
    bugs: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "candidates", "findings", "note"],
        properties: {
          id: { type: "string" },
          candidates: { type: "array", items: { type: "string" } },
          findings: { type: "array", items: { type: "string" } },
          note: { type: "string" },
        },
      },
    },
  },
};

/** One line per item. Candidates say scenario and impact, kept findings how_it_happens and what_breaks. */
const brief = (x) => {
  const how = x.scenario ?? x.how_it_happens;
  const what = x.impact ?? x.what_breaks;
  return `${x.file}:${x.line}${x.end_line && x.end_line !== x.line ? `-${x.end_line}` : ""} | ${x.title}${how ? ` | ${how}` : ""}${what ? ` | ${what}` : ""}`;
};

/** A combo bug shows both its places and both edits; every other bug its one edit, as before. */
const keyEntry = (b) =>
  b.kind === "combo"
    ? `${b.id} (two-part bug): part A at ${b.parts[0].file}:${b.parts[0].line}-${b.parts[0].end_line}, part B at ${b.parts[1].file}:${b.parts[1].line}-${b.parts[1].end_line}\n  what: ${b.what}\n  breaks: ${b.how_it_breaks}\n${b.parts.map((p) => `  part ${p.part} was:\n${p.find}\n  part ${p.part} now:\n${p.replace}`).join("\n")}`
    : `${b.id}: ${b.file}:${b.line}-${b.end_line}${b.related_file ? ` (seen with ${b.related_file})` : ""}\n  what: ${b.what}\n  breaks: ${b.how_it_breaks}\n  was:\n${b.find}\n  now:\n${b.replace}`;

const COMBO_RULE = `

A two-part bug is two edits, part A and part B, in two places. Each part alone keeps the code correct; only both together break it. An item matches a two-part bug when it points at either part, or at the code between them, and describes the combined defect: the case that comes from one part and goes wrong at the other, with the same result for the user or caller. An item that only calls one part risky in general, or names a different way it could fail, does not match.`;

function judgePrompt(key, review) {
  const bugs = key.bugs.map(keyEntry).join("\n\n");
  const cands = review.trace.candidates.map((c, i) => `C${i + 1}: ${brief(c)}`).join("\n");
  const finds = review.findings.map((f, i) => `F${i + 1}: ${brief(f)}`).join("\n");
  return `You score an AI code reviewer against an answer key. Bugs were put into a pull request on purpose. For each planted bug, list which reviewer items describe that same bug.

An item matches when it points at the same defect: the same wrong code and the same thing going wrong. Its line may be off by a few lines or point at a caller, and its words may differ. An item about something else in the same function does not match. One item can match at most one bug. Be strict: when you are not sure, it does not match.${key.bugs.some((b) => b.kind === "combo") ? COMBO_RULE : ""}

C items are what the hunters reported. F items are what the checker kept after it tried to disprove them.

# Planted bugs

${bugs}

# Hunter candidates

${cands || "(none)"}

# Findings the checker kept

${finds || "(none)"}

Answer with one entry per planted bug, in order: its id, the matching C ids, the matching F ids, and a short note.`;
}

async function judge(key, r) {
  const file = judgeFile(key.owner, key.repo, key.number, r);
  const review = JSON.parse(readFileSync(reviewFile(key.owner, key.repo, key.number, r), "utf8"));
  // A verdict that leaves a bug out would count that bug as missed without a word, so it is redone.
  const leftOut = (verdict) => key.bugs.map((b) => b.id).filter((id) => !verdict.bugs.some((v) => v.id === id));
  // A verdict is only good for the review it judged: one made before the review was run again is redone.
  if (existsSync(file) && !values.again) {
    const old = JSON.parse(readFileSync(file, "utf8"));
    if ((!old.review_created_at || old.review_created_at === review.created_at) && !leftOut(old).length) return old;
  }
  const dir = mkdtempSync(join(tmpdir(), "planted-judge-"));
  try {
    // Up to 3 tries, so one short answer doesn't leave the whole review out of this run's score.
    let gap = [];
    for (let attempt = 1; attempt <= 3; attempt++) {
      const result = await runModel("claude", {
        cwd: dir,
        prompt: judgePrompt(key, review),
        schema: judgeSchema,
        model: values["judge-model"],
        effort: "medium",
        logFile: join(out, `judge-${key.owner}-${key.repo}-${key.number}-r${r}.log`),
      });
      gap = leftOut(result.output);
      if (gap.length) continue;
      writeFileSync(file, JSON.stringify({ ...result.output, review_created_at: review.created_at }, null, 2));
      return result.output;
    }
    throw new Error(`the judge left out ${gap.join(", ")} in 3 tries`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "-");

async function score(repos) {
  const rows = [];
  const all = keys(repos);
  const tasks = [];
  let stale = 0;
  // Every run on disk, not only up to --runs, and only reviews of the commit the key planted.
  const onDisk = new Set(readdirSync(out));
  for (const k of all)
    for (let r = 1; r <= 50; r++) {
      if (!onDisk.has(`review-${k.owner}-${k.repo}-${k.number}-r${r}.json`)) continue;
      if (JSON.parse(readFileSync(reviewFile(k.owner, k.repo, k.number, r), "utf8")).pr.head_sha === k.planted_sha) tasks.push({ k, r });
      else stale++;
    }
  const runs = Math.max(0, ...tasks.map((t) => t.r));
  if (stale) console.log(`Skipped ${stale} reviews of an older planted commit: run them again with run --again`);
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < tasks.length) {
        const { k, r } = tasks[next++];
        try {
          await judge(k, r);
        } catch (err) {
          // An old verdict must not stand in for the one that failed.
          rmSync(judgeFile(k.owner, k.repo, k.number, r), { force: true });
          console.log(`judge ${k.repo}#${k.number} run ${r} failed: ${err.message?.slice(0, 200)}`);
        }
      }
    }),
  );

  for (const { k, r } of tasks) {
    const jf = judgeFile(k.owner, k.repo, k.number, r);
    if (!existsSync(jf)) continue;
    const review = JSON.parse(readFileSync(reviewFile(k.owner, k.repo, k.number, r), "utf8"));
    const verdict = new Map(JSON.parse(readFileSync(jf, "utf8")).bugs.map((b) => [b.id, b]));
    const matchedF = new Set();
    for (const b of k.bugs) {
      const v = verdict.get(b.id) ?? { candidates: [], findings: [] };
      const fs = v.findings.map((id) => review.findings[Number(id.slice(1)) - 1]).filter(Boolean);
      v.findings.forEach((id) => matchedF.add(id));
      const cs = v.candidates.map((id) => review.trace.candidates[Number(id.slice(1)) - 1]).filter(Boolean);
      rows.push({
        pr: `${k.repo}#${k.number}`,
        size: k.added_lines,
        run: r,
        bug: b.id,
        category: b.category,
        kind: b.kind ?? "local",
        hunted: cs.length > 0,
        by: [...new Set(cs.map((c) => c.focus))],
        kept: fs.length > 0,
        flagged: fs.some((f) => f.tier !== "hardening"),
        // Only the post tier gets an inline comment: a ranked finding that was left alone doesn't.
        top: fs.some((f) => f.rank && f.tier === "post"),
      });
    }
    rows.push({
      meta: true,
      pr: `${k.repo}#${k.number}`,
      run: r,
      findings: review.findings.length,
      other: review.findings.length - matchedF.size,
      otherFlagged: review.findings.filter((f, i) => !matchedF.has(`F${i + 1}`) && f.tier !== "hardening").length,
      minutes: review.stats.duration_ms / 60000,
      tokens: (review.stats.tokens?.input ?? 0) + (review.stats.tokens?.output ?? 0),
    });
  }

  const bugRows = rows.filter((x) => !x.meta);
  const metaRows = rows.filter((x) => x.meta);
  const asked = all.length * runs;
  console.log(`\nScored ${metaRows.length} of ${asked} reviews (${all.length} PRs, ${runs} runs)`);
  if (!metaRows.length) return;
  const stage = (set) => ({
    n: set.length,
    hunted: set.filter((x) => x.hunted).length,
    kept: set.filter((x) => x.kept).length,
    flagged: set.filter((x) => x.flagged).length,
    top: set.filter((x) => x.top).length,
  });
  const line = (label, s) => `${label.padEnd(28)} ${String(s.n).padStart(4)}  ${pct(s.hunted, s.n).padStart(6)}  ${pct(s.kept, s.n).padStart(6)}  ${pct(s.flagged, s.n).padStart(8)}  ${pct(s.top, s.n).padStart(5)}`;
  const head = `${"".padEnd(28)} ${"bugs".padStart(4)}  ${"hunted".padStart(6)}  ${"kept".padStart(6)}  ${"flagged".padStart(8)}  ${"top".padStart(5)}`;

  console.log(`\nRecall at each step (hunted: a hunter or sweep reported it; kept: the checker kept it, and it can add one the hunters missed; flagged: it holds the merge; top: an inline comment)\n`);
  console.log(head);
  console.log(line("all", stage(bugRows)));
  for (let r = 1; r <= runs; r++) if (bugRows.some((x) => x.run === r)) console.log(line(`run ${r}`, stage(bugRows.filter((x) => x.run === r))));
  console.log();
  for (const [label, test] of [
    ["PR under 350 added lines", (x) => x.size < 350],
    ["PR 350 to 900", (x) => x.size >= 350 && x.size < 900],
    ["PR 900 to 2000", (x) => x.size >= 900 && x.size < 2000],
    ["PR 2000 or more", (x) => x.size >= 2000],
  ]) {
    const set = bugRows.filter(test);
    if (set.length) console.log(line(label, stage(set)));
  }
  console.log();
  for (const pr of [...new Set(bugRows.map((x) => x.pr))]) console.log(line(pr, stage(bugRows.filter((x) => x.pr === pr))));
  console.log();
  for (const c of [...new Set(bugRows.map((x) => x.category))].sort()) console.log(line(c, stage(bugRows.filter((x) => x.category === c))));
  console.log();
  const kinds = ["local", "cross", "combo"].filter((k) => bugRows.some((x) => x.kind === k));
  for (const k of kinds) console.log(line(`${k} bugs`, stage(bugRows.filter((x) => x.kind === k))));

  // Where each missed bug got lost: no hunter reported it, the checker dropped it, or the checker kept it too low to hold the merge.
  console.log(`\nWhere the missed bugs got lost, per bug and run\n`);
  console.log(`${"".padEnd(28)} ${"missed".padStart(6)}  ${"never hunted".padStart(12)}  ${"checker dropped".padStart(15)}  ${"kept too low".padStart(12)}`);
  for (const k of kinds) {
    const set = bugRows.filter((x) => x.kind === k && !x.flagged);
    const n = (f) => String(set.filter(f).length);
    console.log(
      `${`${k} bugs`.padEnd(28)} ${String(set.length).padStart(6)}  ${n((x) => !x.hunted && !x.kept).padStart(12)}  ${n((x) => x.hunted && !x.kept).padStart(15)}  ${n((x) => x.kept).padStart(12)}`,
    );
  }

  // The same bug across runs: found every time, sometimes, or never.
  const perBug = Map.groupBy(bugRows, (x) => `${x.pr} ${x.bug}`);
  console.log();
  for (const k of ["all", ...(kinds.length > 1 ? kinds : [])]) {
    const spread = { always: 0, sometimes: 0, never: 0 };
    for (const set of perBug.values()) {
      if (k !== "all" && set[0].kind !== k) continue;
      const n = set.filter((x) => x.flagged).length;
      spread[n === set.length ? "always" : n === 0 ? "never" : "sometimes"]++;
    }
    console.log(`Flagged across runs, per ${k === "all" ? "" : `${k} `}bug: ${spread.always} every run, ${spread.sometimes} in some runs, ${spread.never} never`);
  }
  const lost = bugRows.filter((x) => x.hunted && !x.flagged).length;
  console.log(`Hunted but not flagged (the checker dropped it or left it alone): ${lost} of ${bugRows.filter((x) => x.hunted).length}`);
  const sum = (f) => metaRows.reduce((s, x) => s + f(x), 0);
  console.log(
    `Per review: ${(sum((x) => x.findings) / metaRows.length).toFixed(1)} findings, of them ${(sum((x) => x.other) / metaRows.length).toFixed(1)} other findings (${(sum((x) => x.otherFlagged) / metaRows.length).toFixed(1)} that hold the merge), ${(sum((x) => x.minutes) / metaRows.length).toFixed(1)} min, ${Math.round(sum((x) => x.tokens) / metaRows.length / 1000)}k tokens`,
  );
  writeFileSync(join(out, "score.json"), JSON.stringify(rows, null, 2));
  console.log(`\nEvery bug and run: ${join(out, "score.json")}`);
}

// ---------------------------------------------------------------- replay the checker

/** The prompt edits in a --rule file, checked so a find that no longer matches fails at once. */
function promptEditor(file) {
  if (!file) return undefined;
  const edits = JSON.parse(readFileSync(file, "utf8"));
  return (prompt) =>
    edits.reduce((p, { find, replace }) => {
      const at = p.indexOf(find);
      if (at < 0 || p.indexOf(find, at + 1) >= 0) throw new Error(`rule edit must match the prompt exactly once: ${find.slice(0, 80)}`);
      return p.slice(0, at) + replace + p.slice(at + find.length);
    }, prompt);
}

async function replayChecker() {
  if (!values.from || values.from === values.tag) throw new Error("replay-checker needs --from <saved tag> and a new --tag");
  // --tag defaults to v1, and a replay copies answer keys into its folder: without these guards, a forgotten --tag
  // would overwrite a planted run's keys, which planting again can't bring back.
  if (!process.argv.some((a) => a === "--tag" || a.startsWith("--tag="))) throw new Error("replay-checker needs an explicit --tag for its results");
  if (existsSync(out) && readdirSync(out).some((f) => f.startsWith("plant-"))) throw new Error(`planted-${values.tag} holds a planted run; replay into a new --tag`);
  const src = join(cache, "eval", `planted-${values.from}`);
  const editPrompt = promptEditor(values.rule);
  if (values.rule) writeFileSync(join(out, "rule.json"), readFileSync(values.rule));
  const jobs = [];
  for (const f of readdirSync(src).filter((f) => f.startsWith("key-") && f.endsWith(".json"))) {
    const k = JSON.parse(readFileSync(join(src, f), "utf8"));
    writeFileSync(join(out, f), JSON.stringify(k, null, 2));
    for (let r = 1; r <= 50; r++) {
      const from = join(src, `review-${k.owner}-${k.repo}-${k.number}-r${r}.json`);
      if (!existsSync(from)) continue;
      const old = JSON.parse(readFileSync(from, "utf8"));
      if (old.pr.head_sha !== k.planted_sha) continue;
      if (existsSync(reviewFile(k.owner, k.repo, k.number, r)) && !values.again) continue;
      jobs.push({ k, r, old });
    }
  }
  console.log(`${jobs.length} checker runs to replay from ${src}`);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { k, r, old } = jobs[next++];
      const label = `${k.repo}#${k.number} run ${r}`;
      const started = Date.now();
      try {
        // The same checkout and prompt input the review built, at the planted commit.
        const pr = { ...k.pr, headSha: k.planted_sha };
        const ws = await prepareWorkspace(pr, k.planted_sha);
        try {
          const addedTo = ws.changedFiles.filter((f) => f.added > 0).map((f) => f.path);
          const input = {
            pr,
            mergeBase: ws.mergeBase,
            headSha: ws.headSha,
            diffStat: ws.diffStat,
            diff: ws.diff,
            diffTruncated: ws.diffTruncated,
            memories: [],
            skills: [...ws.skills, ...ws.writtenSkills],
            conventions: ws.conventions,
            rules: ws.rules.filter((x) => x.kind === "rule" && ruleApplies(x, ws.touchedPaths)),
          };
          if (usesMergelight(ws.dir, addedTo)) input.mergelightAction = true;
          if (focusesFor(addedTo).includes("supply")) input.actionSources = await fetchActionSources(actionsUsedBy(ws.dir, addedTo));
          const v = await verifyCandidates(ws.dir, input, old.trace.candidates, {
            provider: old.verifier.name,
            model: old.verifier.model ?? undefined,
            effort: old.verifier.effort,
            logFile: join(out, `review-${k.owner}-${k.repo}-${k.number}-r${r}.log`),
            editPrompt,
          });
          const review = {
            ...old,
            verifier: { ...old.verifier, model: v.model, cost_usd: v.cost_usd },
            light: mergeLight(v.findings),
            summary: v.summary,
            findings: v.findings,
            trace: { ...old.trace, rejected: v.rejected },
            stats: {
              ...old.stats,
              duration_ms: Date.now() - started,
              tokens: { input: v.usage?.input_tokens ?? 0, cached: v.usage?.cached_input_tokens ?? 0, output: v.usage?.output_tokens ?? 0 },
            },
            replay: { from: values.from, rule: values.rule ?? null },
            created_at: new Date().toISOString(),
          };
          writeFileSync(reviewFile(k.owner, k.repo, k.number, r), JSON.stringify(review, null, 2));
          console.log(`${label}: ${old.trace.candidates.length} candidates -> ${v.findings.length} findings in ${Math.round((Date.now() - started) / 1000)}s`);
        } finally {
          await ws.cleanup();
        }
      } catch (err) {
        console.log(`${label}: failed: ${err.message?.slice(0, 300)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
}

// ---------------------------------------------------------------- main

if (command === "plant") {
  const [repo] = repoArgs;
  if (!repo || !values.prs) {
    console.error("Usage: node eval/planted.mjs plant owner/repo --prs 1,2,3 [--bugs 5]");
    process.exit(1);
  }
  const [owner, name] = repo.split("/");
  for (const n of values.prs.split(",").map(Number)) {
    try {
      await plant(owner, name, n);
    } catch (err) {
      console.log(`${repo}#${n}: failed: ${err.message?.slice(0, 300)}`);
    }
  }
} else if (command === "run") {
  await runAll(repoArgs);
} else if (command === "score") {
  await score(repoArgs);
} else if (command === "replay-checker") {
  await replayChecker();
} else {
  console.error("Usage: node eval/planted.mjs plant|run|score|replay-checker ... (see the top of this file)");
  process.exit(1);
}
