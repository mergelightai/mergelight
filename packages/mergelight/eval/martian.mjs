#!/usr/bin/env node
// Martian's offline code review benchmark: reviews its 50 pull requests with Mergelight and writes the
// reviews in the benchmark's own format, so Martian's judge can score Mergelight next to the 50+ tools
// whose results it already stores. Benchmark: https://github.com/withmartian/code-review-benchmark (MIT).
//
// Martian made one snapshot of each pull request per tool, a repository in the code-review-benchmark
// organisation with the change as pull request #1. Mergelight reviews one of those snapshots, as the
// other tools did. Nothing is ever written to GitHub: no comment, review, check, fork or push.
//
//   node eval/martian.mjs prep <benchmark_data.json> [--tag t]
//       Reads Martian's results/benchmark_data.json (never changed) and, for each of its 50 pull requests,
//       the base and head commits of every tool's snapshot. Checks that they all match, picks the
//       majority, and saves the list to ~/.cache/mergelight/eval/martian-<tag>/prs.json, numbered 1 to 50.
//   node eval/martian.mjs run [--only 3,17] [--runs 1] [--concurrency 2] [--model m] [--tag t] [--again]
//       Reviews each one with the production defaults (Codex hunts, Claude checks), from the saved
//       pull request data, so the review reads no comment on it: not the other tools', not a person's.
//       --model picks the hunters' Codex model. Left out, Codex's own setting applies: here the one in
//       ~/.codex/config.toml, in the Action Codex's default. Saves review-<n>-r<run>.json and its log
//       next to prs.json. Each pull request clones its snapshot repository, without file contents, into
//       ~/.cache/mergelight/repos/code-review-benchmark/.
//   node eval/martian.mjs export <benchmark_data.json> [--run 1] [--tool mergelight] [--mode actionable|fix|top|raw] [--out file] [--tag t]
//       Exports saved reviews in Martian's benchmark_data.json format: <out folder>/benchmark_data.json by default.
//       --mode actionable (default): exports the findings Mergelight asks the team to act on (post, list, decision),
//         omitting the collapsed "Left alone" (hardening) section where Mergelight explicitly says not to fix,
//         and listing each finding once without repeating inline findings in summary prose.
//       --mode fix: exports only findings Mergelight tells the team to fix (post, list).
//       --mode top: exports only the verifier's top picks (post, at most 3 per PR).
//       --mode raw (or --raw): builds the exact full GitHub summary and inline comments verbatim (including "Left alone").
//
// Then score it with Martian's pipeline, in a clone of their repository that nothing else uses. The
// stored results of the other tools come with it; each step below only works on the reviews of
// --tool mergelight and keeps the rest. Use the judge the stored results used, here Claude Opus 4.5,
// through any OpenAI-compatible endpoint:
//
//   git clone https://github.com/withmartian/code-review-benchmark ~/martian-bench && cd ~/martian-bench/offline && uv sync
//   cp ~/.cache/mergelight/eval/martian-<tag>/benchmark_data.json results/benchmark_data.json
//   export MARTIAN_BASE_URL=<endpoint> MARTIAN_API_KEY=<key> MARTIAN_MODEL=anthropic/claude-opus-4-5-20251101
//   uv run python -m code_review_benchmark.step2_extract_comments --tool mergelight
//   uv run python -m code_review_benchmark.step2_5_dedup_candidates --tool mergelight
//   uv run python -m code_review_benchmark.step3_judge_comments --tool mergelight \
//     --dedup-groups results/anthropic_claude-opus-4-5-20251101/dedup_groups.json
//
// Compare, under the same judge, with every tool's stored evaluations:
//
//   uv run python -m analysis.score_profiles --model anthropic_claude-opus-4-5-20251101 --all-profiles
//   uv run python analysis/benchmark_dashboard.py && open analysis/benchmark_dashboard.html
//
// The comparison is only fair over the same pull requests: run all 50 first. The judge, the extraction
// and the dedup are LLM calls on Martian's side, so their model has to be the one named above.
//
// Mergelight's reviewers skip style, naming, documentation, missing tests and speed tweaks on purpose.
// Martian's Strict profile (bug, security, concurrency, data, api) holds only what it looks for; Core
// and All also count categories it leaves out.
//
// Keep in mind: Codex's commands can read the whole disk, though not the network. A clone of Martian's
// repository on this computer holds the golden comments and the other tools' reviews. prs.json holds
// neither, and run checks each review's logs for a command that names them, and warns.

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const { reviewPullRequest } = await import(join(dist, "review.js"));
const { fetchPullRequest } = await import(join(dist, "github.js"));
const { LimitError, LoginError } = await import(join(dist, "providers", "codex.js"));
const { parsePatch, place } = await import(join(dist, "publish", "diff-lines.js"));
const { inlineBody, summaryBody } = await import(join(dist, "publish", "markdown.js"));
const { nextState } = await import(join(dist, "publish", "state.js"));

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    tag: { type: "string", default: "v1" },
    only: { type: "string", default: "" },
    runs: { type: "string", default: "1" },
    run: { type: "string", default: "1" },
    concurrency: { type: "string", default: "2" },
    tool: { type: "string", default: "mergelight" },
    mode: { type: "string", default: "actionable" },
    raw: { type: "boolean", default: false },
    model: { type: "string" },
    out: { type: "string" },
    again: { type: "boolean", default: false },
  },
});
const [command, ...args] = positionals;
const cache = process.env.MERGELIGHT_CACHE ?? join(homedir(), ".cache", "mergelight");
const out = join(cache, "eval", `martian-${values.tag}`);
mkdirSync(out, { recursive: true });
const prsFile = join(out, "prs.json");
const reviewFile = (n, r) => join(out, `review-${n}-r${r}.json`);

/** Martian's step0 makes these snapshots. Some stored tools reviewed the upstream pull request or another copy instead. */
const SNAPSHOT_ORG = "code-review-benchmark";

function gh(...a) {
  return execFileSync("gh", a, { encoding: "utf8", maxBuffer: 256 << 20 });
}

/** A GraphQL answer, also when GitHub could only answer part of it, as for a snapshot deleted since. */
function graphql(query) {
  try {
    return JSON.parse(gh("api", "graphql", "-f", `query=${query}`)).data;
  } catch (err) {
    const partial = err.stdout && JSON.parse(err.stdout);
    if (partial?.data) return partial.data;
    throw err;
  }
}

const readBenchmark = (file) => {
  if (!file || !existsSync(file)) throw new Error("Name Martian's results/benchmark_data.json");
  return JSON.parse(readFileSync(file, "utf8"));
};

const loadPrs = () => {
  if (!existsSync(prsFile)) throw new Error(`No ${prsFile}: run prep first`);
  return JSON.parse(readFileSync(prsFile, "utf8"));
};

const pick = (prs) => {
  if (!values.only) return prs;
  const want = new Set(values.only.split(",").map((s) => Number(s.trim())));
  return prs.filter((p) => want.has(p.n));
};

// ---------------------------------------------------------------- prep

async function prep(file) {
  const data = readBenchmark(file);
  const urls = Object.keys(data).sort((a, b) => data[a].source_repo.localeCompare(data[b].source_repo) || a.localeCompare(b));

  // Every tool's snapshot of every pull request, read 50 at a time.
  const snapshots = [];
  const elsewhere = [];
  for (const url of urls) {
    for (const r of data[url].reviews) {
      const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/.exec(r.pr_url ?? "");
      if (m && m[1] === SNAPSHOT_ORG) snapshots.push({ url, tool: r.tool, repo_name: r.repo_name, pr_url: r.pr_url, owner: m[1], repo: m[2], number: Number(m[3]) });
      else elsewhere.push({ url, tool: r.tool, pr_url: r.pr_url ?? null });
    }
  }
  console.log(`${snapshots.length} snapshots in ${SNAPSHOT_ORG}; ${elsewhere.length} stored reviews point elsewhere and are left out of the check (${[...new Set(elsewhere.map((e) => e.tool))].sort().join(", ")})`);
  for (let i = 0; i < snapshots.length; i += 50) {
    const chunk = snapshots.slice(i, i + 50);
    const fields = chunk
      .map((s, j) => `r${j}: repository(owner: ${JSON.stringify(s.owner)}, name: ${JSON.stringify(s.repo)}) { isPrivate pullRequest(number: ${s.number}) { baseRefOid headRefOid } }`)
      .join("\n");
    const answer = graphql(`query {\n${fields}\n}`);
    chunk.forEach((s, j) => {
      const pr = answer?.[`r${j}`]?.pullRequest;
      s.base = pr?.baseRefOid ?? null;
      s.head = pr?.headRefOid ?? null;
    });
    process.stdout.write(`\rRead ${Math.min(i + 50, snapshots.length)} of ${snapshots.length}`);
  }
  console.log();

  const prs = [];
  const report = [];
  for (const [i, url] of urls.entries()) {
    const own = snapshots.filter((s) => s.url === url);
    const readable = own.filter((s) => s.base && s.head);
    const groups = Map.groupBy(readable, (s) => `${s.base} ${s.head}`);
    const [majority, members] = [...groups].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
    if (!majority) {
      report.push(`${url}: no readable snapshot, left out`);
      continue;
    }
    const [base, head] = majority.split(" ");
    const differ = readable.filter((s) => !members.includes(s));
    const gone = own.filter((s) => !s.base || !s.head);
    if (differ.length) report.push(`${url}: ${differ.length} of ${readable.length} snapshots differ from the majority (${base.slice(0, 7)}..${head.slice(0, 7)}): ${differ.map((s) => `${s.tool} ${s.base?.slice(0, 7)}..${s.head?.slice(0, 7)}`).join(", ")}`);
    if (gone.length) report.push(`${url}: ${gone.length} snapshots couldn't be read: ${gone.map((s) => s.tool).join(", ")}`);

    // The engine's own reading of the pull request, the same as a review without saved data would make.
    const chosen = [...members].sort((a, b) => a.repo_name.localeCompare(b.repo_name))[0];
    const pr = await fetchPullRequest({ owner: chosen.owner, repo: chosen.repo, number: chosen.number });
    if (pr.headSha !== head || pr.baseSha !== base) report.push(`${url}: ${chosen.repo_name} reads ${pr.baseSha.slice(0, 7)}..${pr.headSha.slice(0, 7)} through the REST API, not the majority's ${base.slice(0, 7)}..${head.slice(0, 7)}`);
    prs.push({
      n: i + 1,
      golden_url: url,
      source_repo: data[url].source_repo,
      repo_name: chosen.repo_name,
      pr_url: chosen.pr_url,
      base_sha: base,
      head_sha: head,
      snapshots: own.length,
      agree: members.length,
      pr,
    });
  }
  writeFileSync(prsFile, JSON.stringify(prs, null, 2));
  writeFileSync(join(out, "prep-check.txt"), `${report.join("\n")}\n`);
  for (const line of report) console.log(line);
  if (!report.length) console.log("Every snapshot of each pull request has the same base and head commits");
  console.log(`\n${"n".padStart(3)}  ${"repo".padEnd(18)} ${"lines".padStart(6)} ${"files".padStart(5)}  snapshot`);
  for (const p of prs) console.log(`${String(p.n).padStart(3)}  ${p.source_repo.padEnd(18)} ${String(p.pr.additions + p.pr.deletions).padStart(6)} ${String(p.pr.changedFiles).padStart(5)}  ${p.pr_url}`);
  console.log(`\nSaved ${prs.length} pull requests to ${prsFile}`);
}

// ---------------------------------------------------------------- run

/** Words in a reviewer's command that would point at the answers: Martian's data, or this folder. */
const LOOKED_AT_ANSWERS = /benchmark_data|golden_comments|code-review-benchmark\/offline|withmartian|martian-src|eval\/martian-|candidates\.json|evaluations\.json/i;

/** Lines in this review's own logs (one per hunter, sweep and checker) that name the answers. */
function answerReads(pr, since) {
  const dir = join(cache, "logs");
  if (!existsSync(dir)) return [];
  const prefix = `${pr.owner}-${pr.repo}-${pr.number}-`;
  const hits = [];
  for (const f of readdirSync(dir).filter((f) => f.startsWith(prefix))) {
    const stamp = f.slice(prefix.length, prefix.length + 24);
    if (stamp.replace(/-/g, "") < since.replace(/[-:.]/g, "")) continue;
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      // The prompt names Martian's organisation, so only a path into their data counts.
      if (LOOKED_AT_ANSWERS.test(line)) hits.push(`${f}: ${line.trim().slice(0, 200)}`);
    }
  }
  return hits;
}

async function runAll() {
  const runs = Number(values.runs);
  const jobs = [];
  for (let r = 1; r <= runs; r++) for (const p of pick(loadPrs())) if (values.again || !existsSync(reviewFile(p.n, r))) jobs.push({ p, r });
  console.log(`${jobs.length} reviews to run`);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { p, r } = jobs[next++];
      const label = `#${p.n} ${p.repo_name} run ${r}`;
      const log = join(out, `review-${p.n}-r${r}.log`);
      const since = new Date().toISOString();
      const started = Date.now();
      console.log(`${label}: started`);
      try {
        // The saved pull request: the engine reads no comment, earlier review or team answer from GitHub.
        const review = await reviewPullRequest(
          { owner: p.pr.owner, repo: p.pr.repo, number: p.pr.number },
          {
            pullRequest: p.pr,
            model: values.model,
            onProgress: (m, transient) => transient || appendFileSync(log, `${new Date().toISOString()} ${m}\n`),
          },
        );
        const reads = answerReads(p.pr, since);
        if (reads.length) review.martian_warning = reads;
        writeFileSync(reviewFile(p.n, r), JSON.stringify(review, null, 2));
        const tiers = Object.entries(Object.groupBy(review.findings, (f) => f.tier)).map(([t, l]) => `${l.length} ${t}`).join(", ");
        console.log(`${label}: ${review.light}, ${review.findings.length} findings (${tiers || "none"}) in ${(review.stats.duration_ms / 60000).toFixed(1)} min`);
        for (const line of reads) console.log(`  WARNING, a reviewer may have read the answers: ${line}`);
      } catch (err) {
        appendFileSync(log, `${new Date().toISOString()} failed after ${Math.round((Date.now() - started) / 1000)}s: ${err.stack ?? err}\n`);
        console.log(`${label}: failed: ${err.message?.slice(0, 300)}`);
        // A used-up plan or a login that doesn't work fails every review after it too: stop instead.
        if (err instanceof LimitError || err instanceof LoginError || /usage limit|rate limit/i.test(err.message ?? "")) {
          console.log(`Stopping: ${err instanceof LoginError ? "a login didn't work" : "a usage limit was hit"}`);
          next = jobs.length;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
}

// ---------------------------------------------------------------- export

/** GitHub's time format, as Martian's step1 copies it: seconds, then Z. */
const githubTime = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** The lines GitHub takes an inline comment on, from the pull request's file list, as the Action reads it. */
function commentable(p) {
  const file = join(out, `files-${p.n}.json`);
  if (!existsSync(file)) {
    const pages = JSON.parse(gh("api", "--paginate", "--slurp", `repos/${p.pr.owner}/${p.pr.repo}/pulls/${p.pr.number}/files?per_page=100`));
    writeFileSync(file, JSON.stringify(pages.flat().map((f) => ({ filename: f.filename, patch: f.patch })), null, 2));
  }
  const map = new Map();
  for (const f of JSON.parse(readFileSync(file, "utf8"))) if (f.patch) map.set(f.filename, parsePatch(f.patch));
  return map;
}

const EXPORT_MODES = new Set(["actionable", "fix", "top", "raw"]);

function exportMode() {
  const mode = values.raw ? "raw" : values.mode;
  if (!EXPORT_MODES.has(mode)) throw new Error(`Unknown --mode ${mode}: use actionable, fix, top or raw`);
  return mode;
}

/**
 * Formats one review into Martian's review_comments list.
 *
 * In "raw" mode, reproduces publishReview's exact GitHub comments verbatim (inline "post" comments plus the
 * full summaryBody including the collapsed "Left alone" hardening section and hidden state).
 *
 * In "actionable" (default), "fix", and "top" modes, keeps Mergelight's real GitHub UI unchanged while
 * exporting only the findings Mergelight actually flags for action (excluding "Left alone" items it tells
 * developers to leave alone, and emitting each finding once so Martian's extractor doesn't split a single
 * finding across summary prose, bullet list and inline comment).
 */
function posted(p, review, mode = exportMode()) {
  const lines = commentable(p);
  const finished = Date.parse(review.created_at);
  const started = finished - review.stats.duration_ms;

  if (mode === "raw") {
    const urls = new Map();
    const inline = [];
    let at = 0;
    for (const f of review.findings.filter((f) => f.tier === "post")) {
      const spot = place(lines, f.file, f.line, f.end_line);
      if (!spot) continue;
      // GitHub gives each comment its own address. Any one does here: only the summary links to it.
      urls.set(f.id, `${p.pr_url}#discussion_r${++at}`);
      inline.push({ path: f.file, line: spot.line, body: inlineBody(f) });
    }
    const partial = (review.trace?.failed_hunters?.length ?? 0) > 0;
    const state = nextState(null, review.findings, review.pr.head_sha, review.light, urls, new Date(started), [], [], { base: review.pr.base_sha, partial, whole: !partial });
    const summary = summaryBody({ review, state, urls, marks: new Map(), handled: new Map(), update: null });
    return [
      // In step1's order: inline comments, then review bodies (none here), then the pull request's comments.
      ...inline.map((c) => ({ ...c, created_at: githubTime(finished) })),
      // The summary comment was created when the review started; later it was only edited.
      { path: null, line: null, body: summary, created_at: githubTime(started) },
    ];
  }

  const allowedTiers = mode === "top" ? new Set(["post"]) : mode === "fix" ? new Set(["post", "list"]) : new Set(["post", "list", "decision"]);
  const selected = review.findings.filter((f) => allowedTiers.has(f.tier) && (mode !== "fix" || f.recommendation === "fix"));
  const comments = [];
  const offDiff = [];
  for (const f of selected) {
    const spot = place(lines, f.file, f.line, f.end_line);
    if (spot) {
      comments.push({ path: f.file, line: spot.line, body: inlineBody(f), created_at: githubTime(finished) });
    } else {
      offDiff.push(f);
    }
  }
  if (offDiff.length) {
    const body = offDiff.map((f) => `#### \`${f.file}:${f.end_line > f.line ? `${f.line}-${f.end_line}` : f.line}\`\n\n${inlineBody(f)}`).join("\n\n---\n\n");
    comments.push({ path: null, line: null, body, created_at: githubTime(started) });
  }
  return comments;
}

function exportAll(file) {
  const mode = exportMode();
  const target = resolve(values.out ?? join(out, "benchmark_data.json"));
  if (target === resolve(file)) throw new Error("--out must not be Martian's own file: export writes a copy");
  const data = readBenchmark(file);
  const run = Number(values.run);
  const entries = [];
  const missing = [];
  for (const p of loadPrs()) {
    if (!existsSync(reviewFile(p.n, run))) {
      missing.push(p.n);
      continue;
    }
    const review = JSON.parse(readFileSync(reviewFile(p.n, run), "utf8"));
    if (review.pr.head_sha !== p.head_sha) throw new Error(`review-${p.n}-r${run}.json reviewed ${review.pr.head_sha.slice(0, 7)}, not the snapshot's ${p.head_sha.slice(0, 7)}`);
    if (!data[p.golden_url]) throw new Error(`${p.golden_url} isn't in ${file}`);
    const entry = { tool: values.tool, repo_name: p.repo_name, pr_url: p.pr_url, review_comments: posted(p, review, mode) };
    data[p.golden_url].reviews = [...data[p.golden_url].reviews.filter((r) => r.tool !== values.tool), entry];
    entries.push({ n: p.n, golden_url: p.golden_url, ...entry });
    const inlineCount = entry.review_comments.filter((c) => c.path).length;
    const summaryCount = entry.review_comments.length - inlineCount;
    console.log(`#${p.n} ${p.repo_name}: ${review.light} (${mode}), ${inlineCount} inline and ${summaryCount} summary comments`);
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(data, null, 2));
  writeFileSync(join(dirname(target), `${values.tool}-entries.json`), JSON.stringify(entries, null, 2));
  console.log(`\nAdded ${entries.length} reviews by "${values.tool}" (${mode}) to ${target}`);
  if (missing.length) console.log(`No run ${run} review yet for ${missing.length} pull requests: ${missing.join(",")}. Score them all before comparing with the other tools.`);
}

// ---------------------------------------------------------------- main

try {
  if (command === "prep") await prep(args[0]);
  else if (command === "run") await runAll();
  else if (command === "export") exportAll(args[0]);
  else {
    console.error("Usage: node eval/martian.mjs prep|run|export ... (see the top of this file)");
    process.exit(1);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
