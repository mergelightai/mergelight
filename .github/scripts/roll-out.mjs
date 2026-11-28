#!/usr/bin/env node
// Decides where the major tag people follow, like v0, goes next. Used by .github/workflows/roll-out.yml.
//
// A release reaches @v0 only once its canary passed. canary.yml opens a pull request in the sandbox
// repository that runs the review with that release on one planted, obvious bug, and the sandbox
// reviews it for real. The canary passed when that review finished and found something: a review
// that can't run, or that calls the planted bug safe, means the release is broken.

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const CANARY_REPO = "mergelightai/action-sandbox";
export const canaryBranch = (tag) => `canary/${tag}`;

// The planted bug sits in a route the app really serves. In a file nothing called, the review rightly
// rated it "Your call" (Nov 28 2026: v0.1.21's canary twice). Canaries before that used the old file.
export const PLANTED_FILE = "src/routes/projects.ts";
export const PLANTED_FILES = [PLANTED_FILE, "canary/delete-project.js"];
export const CANARY_TIMEOUT_MS = 3 * 60 * 60 * 1000;
/** The apps that post Mergelight's review: the Mergelight AI app, or the workflow's own token. */
export const REVIEW_APPS = ["mergelight-ai", "github-actions"];

/**
 * Whether a review summary lists a finding on a planted file. Only the findings to fix count: the
 * summary's opening text, the "Left alone" list and "Your call" can name the file without flagging
 * the bug. So the search starts at "#### To fix" or "#### Also worth fixing", or, in a summary with
 * only one list and no heading, at its bold headline. It stops at either of the others, and a
 * finding shows as `file:line`.
 */
export function summaryFlags(summary, files = PLANTED_FILES) {
  const text = summary ?? "";
  const starts = ["#### To fix", "#### Also worth fixing"].map((m) => text.indexOf(m)).filter((i) => i >= 0);
  if (starts.length === 0) {
    const headline = /^\*\*[^\n]+\*\*[ \t]*$/m.exec(text);
    if (!headline) return false;
    starts.push(headline.index + headline[0].length);
  }
  const from = Math.min(...starts);
  const ends = ["<details><summary>Left alone", "#### Your call"].map((m) => text.indexOf(m, from)).filter((i) => i >= 0);
  const findings = text.slice(from, ends.length ? Math.min(...ends) : undefined);
  const escape = (file) => file.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return new RegExp(`(${files.map(escape).join("|")}):\\d`).test(findings);
}

/**
 * "passed", "failed" or "waiting" for one canary pull request, with the reason. ("missing" comes from
 * readCanary, for a newest release whose canary never opened.)
 * Passed: the newest "Mergelight" check finished as a review that holds the merge (🔴 or 🟡, or 🟢
 * only because someone approved it), and the review commented on the planted file. A review that
 * can't run, that calls the bug safe, or that flags only other things means the release is broken.
 * A canary with no finished review after 3 hours failed too, so a release that hangs still says so.
 */
export function canaryVerdict({ check, flaggedPlantedFile, openedAt, now = Date.now() }) {
  if (check?.status !== "completed") {
    // From the start of the running review, so a review someone runs again later gets its own 3 hours.
    const since = Date.parse(check?.started_at ?? openedAt);
    if (now - since > CANARY_TIMEOUT_MS) return { verdict: "failed", why: "no finished review after 3 hours" };
    return { verdict: "waiting", why: check ? "the review is running" : "no review yet" };
  }
  const title = check.output?.title ?? "";
  if (!/^(🔴|🟡) |^🟢 Approved by /u.test(title)) return { verdict: "failed", why: title || "the review ended without a result" };
  if (!flaggedPlantedFile) return { verdict: "failed", why: `the review didn't flag the planted bug in ${PLANTED_FILE}` };
  return { verdict: "passed", why: title };
}

/** Version order, newest first: v0.1.10 comes after v0.1.9. A tag that isn't a plain version sorts last. */
export function byVersion(a, b) {
  const parts = (tag) => (/^v\d+\.\d+\.\d+$/.test(tag) ? tag.slice(1).split(".").map(Number) : [-1, -1, -1]);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
  return 0;
}

/**
 * Walks the releases newest first and takes the first whose canary passed.
 * Never back: if the tag already points at a release before one passes, it stays, because that
 * release is newer than every release that could still be picked. A pulled release (made a
 * pre-release, or deleted) isn't in the list, so the tag moves off it. When nothing passed, `stuck`
 * says the tag is still on a pulled release, so the run can say so instead of staying quiet.
 * `now` rolls out the newest release without waiting for its canary.
 */
export function pickRelease(releases, verdictOf, current, now = false) {
  const failed = [];
  const missing = [];
  const waiting = [];
  for (const release of releases) {
    if (current && release.sha === current) return { stay: release.tag, failed, missing, waiting };
    const verdict = now ? "passed" : verdictOf(release.tag);
    if (verdict === "passed") return { move: release, failed, missing, waiting };
    ({ failed, missing }[verdict] ?? waiting).push(release.tag);
  }
  return { failed, missing, waiting, stuck: Boolean(current) };
}

async function github(path, token) {
  const res = await fetch(`https://api.github.com/${path}`, {
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28" },
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path.split("?")[0]}`);
  return res.json();
}

async function readCanary(tag, sha, publishedAt, isNewest, token) {
  const [owner] = CANARY_REPO.split("/");
  const pulls = await github(`repos/${CANARY_REPO}/pulls?state=all&per_page=10&head=${owner}:${encodeURIComponent(canaryBranch(tag))}`, token);
  // Only a canary of this exact commit counts: canary.yml writes the commit into the pull request.
  const pull = pulls.filter((p) => (p.body ?? "").includes(sha)).sort((a, b) => b.number - a.number)[0];
  // The newest release's canary opens right after it. If it never did, it would wait forever without a
  // word, so it gets the same 3 hours. An older release without one is just passed over: it may be from
  // before canaries existed, and a newer release has its own.
  if (!pull) {
    const late = isNewest && Date.now() - Date.parse(publishedAt) > CANARY_TIMEOUT_MS;
    return late ? { verdict: "missing", note: "no canary was opened within 3 hours of the release" } : { verdict: "waiting", note: "no canary" };
  }
  const { check_runs } = await github(`repos/${CANARY_REPO}/commits/${pull.head.sha}/check-runs?check_name=Mergelight&per_page=20`, token);
  // Only Mergelight's own check counts, not another app's check with the same name.
  const check = check_runs.filter((c) => REVIEW_APPS.includes(c.app?.slug)).sort((a, b) => b.id - a.id)[0];
  // The planted bug counts as flagged when the review put a comment on its file, or listed a finding on
  // it in the check's summary, where a finding without an inline comment shows.
  let flaggedPlantedFile = summaryFlags(check?.output?.summary);
  if (check?.status === "completed" && !flaggedPlantedFile) {
    const comments = await github(`repos/${CANARY_REPO}/pulls/${pull.number}/comments?per_page=100`, token);
    flaggedPlantedFile = comments.some((c) => PLANTED_FILES.includes(c.path) && REVIEW_APPS.some((app) => c.user?.login === `${app}[bot]`));
  }
  const { verdict, why } = canaryVerdict({ check, flaggedPlantedFile, openedAt: pull.created_at });
  return { verdict, note: `${pull.html_url}: ${why}` };
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const now = process.env.NOW === "true";
  const sandboxToken = process.env.SANDBOX_TOKEN ?? "";
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const commitOf = (tag) => {
    try {
      return git("rev-parse", "-q", "--verify", `refs/tags/${tag}^{commit}`);
    } catch {
      return "";
    }
  };

  // Every release people can get: not a draft, not a pre-release.
  const published = new Map(
    (await github(`repos/${repo}/releases?per_page=100`, process.env.GH_TOKEN))
      .filter((r) => !r.draft && !r.prerelease && /^v\d+\.\d+\.\d+$/.test(r.tag_name))
      .map((r) => [r.tag_name, r.published_at]),
  );
  const all = [...published.keys()].sort(byVersion);
  if (all.length === 0) return console.log("There is no release yet.");
  const major = all[0].split(".")[0];
  // A release whose tag isn't in this checkout can't be moved to, so it is left out.
  const releases = all.filter((tag) => tag.startsWith(`${major}.`)).map((tag) => ({ tag, sha: commitOf(tag) })).filter((r) => r.sha);
  const current = commitOf(major);

  if (!sandboxToken && !now) console.log("::warning::No release app token, so no canary can be read and the tag can't move.");
  const verdicts = new Map();
  for (const release of releases) {
    if ((current && release.sha === current) || now) break;
    const canary = sandboxToken ? await readCanary(release.tag, release.sha, published.get(release.tag), release === releases[0], sandboxToken) : { verdict: "waiting", note: "no release app" };
    verdicts.set(release.tag, canary.verdict);
    console.log(`${release.tag}: canary ${canary.verdict} (${canary.note})`);
  }

  const out = (line) => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
  const pick = pickRelease(releases, (tag) => verdicts.get(tag) ?? "waiting", current, now);
  // After a roll-out by hand with "now", the tag sits on a release before its canary ran. Read that
  // canary too, also once newer releases are out, so a failure keeps the run red until it is pulled.
  const staying = pick.stay && releases.find((r) => r.tag === pick.stay);
  if (staying && sandboxToken && !now) {
    const canary = await readCanary(staying.tag, staying.sha, published.get(staying.tag), staying === releases[0], sandboxToken);
    console.log(`${pick.stay}: canary ${canary.verdict} (${canary.note})`);
    if (canary.verdict === "failed") out(`current_failed=${pick.stay}`);
    if (canary.verdict === "missing") out(`current_missing=${pick.stay}`);
  }
  out(`major=${major}`);
  out(`failed=${pick.failed.join(" ")}`);
  out(`missing=${pick.missing.join(" ")}`);
  if (pick.move) {
    out(`tag=${pick.move.tag}`);
    out(`sha=${pick.move.sha}`);
    console.log(`${major} goes to ${pick.move.tag}${now ? ", by hand without its canary" : ", whose canary passed"}.`);
  } else if (pick.stay) {
    console.log(`${major} stays on ${pick.stay}.`);
  } else if (pick.stuck) {
    console.log(`::error::${major} is on ${current.slice(0, 7)}, which is no longer a release (it was pulled), and no release has a canary that passed. Run the Canary workflow for an older release, or run Roll out with "now".`);
    process.exitCode = 1;
  } else {
    console.log(`No ${major} release has a canary that passed yet.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`::error::${err.message}`);
    process.exit(1);
  });
}
