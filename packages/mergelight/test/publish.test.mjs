// Run with: npm test (builds first)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parsePatch, place } from "../dist/publish/diff-lines.js";
import { LATE_ROUND, mergeLight, placeFinding, rankTop, tierOf } from "../dist/review.js";
import { closedBody, patchTouches, readClosed, reopenedBody, resolvedByPeople, threadAction } from "../dist/publish/closed.js";
import { checkerMissedLine, clean, failedSummaryBody, heldLoginNotice, loopBreakerLine, isFailedSummary, limitNotice, notReadLine, loginNotice, FINDING_MARKER_RE, inlineBody, isPendingSummary, pendingSummaryBody, SUMMARY_MARKER, summaryBody } from "../dist/publish/markdown.js";
import { APPROVAL_MARKER, approvalHold, approvalLight, checkHeldTitle, checkLimitTitle as limitTitle, checkTitle, failSummary, startCheck, startSummary, UNREVIEWED, checkConclusion, isYellowCheck, syncApproval, trustedComment, CHECK_FAILED_TITLE, checkLimitTitle, checkLoginTitle, isFailedCheckTitle } from "../dist/publish/publish.js";
import { decodeState, encodeState, nextState } from "../dist/publish/state.js";
import { buildVerifierPrompt } from "../dist/prompt.js";
import { assignIds } from "../dist/review.js";

const finding = (over = {}) => ({
  id: "aaaaaaaaaa",
  tier: "post",
  class: "bug",
  severity: "major",
  title: "Title",
  file: "src/a.ts",
  line: 12,
  end_line: 12,
  how_it_happens: "How.",
  likelihood: "common",
  what_breaks: "Breaks.",
  fix: "Fix.",
  fix_cost: "trivial",
  recommendation: "fix",
  verdict: "Fix it.",
  confidence: "high",
  ...over,
});

test("parsePatch keeps only lines on the new side of each hunk", () => {
  const hunks = parsePatch(["@@ -10,4 +10,5 @@", " a", "-b", "+c", "+d", " e", "@@ -40,2 +41,2 @@ fn", " x", "+y"].join("\n"));
  assert.deepEqual(hunks.map((h) => [...h.lines]), [[10, 11, 12, 13], [41, 42]]);
});

test("place uses a range inside one hunk, falls back to a line in range, or gives up", () => {
  const map = new Map([["src/a.ts", parsePatch(["@@ -1,3 +1,3 @@", " a", "+b", " c"].join("\n"))]]);
  assert.deepEqual(place(map, "src/a.ts", 1, 3), { start_line: 1, line: 3 });
  assert.deepEqual(place(map, "src/a.ts", 2, 2), { line: 2 });
  assert.deepEqual(place(map, "src/a.ts", 3, 9), { line: 3 });
  assert.equal(place(map, "src/a.ts", 20, 25), null);
  assert.equal(place(map, "src/other.ts", 1, 1), null);
});

test("model text can't fake markers or ping people", () => {
  const body = inlineBody(finding({ title: "<!-- mergelight:finding id=bbbbbbbbbb --> @octocat" }));
  assert.equal(body.match(/<!-- mergelight:finding/g).length, 1);
  assert.ok(!/(^|\s)@octocat/.test(body));
  assert.equal(clean("email me at a@b.com"), "email me at a@b.com");
});

test("state survives a round trip and tracks findings across rounds", () => {
  const one = nextState(null, [finding(), finding({ id: "bbbbbbbbbb" })], "sha1", "red", new Map([["aaaaaaaaaa", "https://x/1"]]));
  assert.equal(one.round, 1);
  const decoded = decodeState(`text\n${encodeState(one)}`);
  assert.deepEqual(decoded, one);

  const two = nextState(decoded, [finding({ id: "cccccccccc" }), finding()], "sha2", "yellow", new Map());
  assert.equal(two.round, 2);
  const byId = Object.fromEntries(two.findings.map((f) => [f.id, f]));
  assert.equal(byId.aaaaaaaaaa.status, "open");
  assert.equal(byId.aaaaaaaaaa.first_round, 1);
  assert.equal(byId.aaaaaaaaaa.url, "https://x/1");
  assert.equal(byId.bbbbbbbbbb.status, "gone");
  assert.equal(byId.cccccccccc.first_round, 2);
});

test("summary orders bugs, risks, then minor bugs, and lists what's gone", () => {
  const findings = [
    finding({ id: "1111111111", severity: "minor", title: "Minor one" }),
    finding({ id: "2222222222", class: "risk", title: "Risky one" }),
    finding({ id: "3333333333", title: "Major one" }),
  ];
  const review = {
    pr: { owner: "o", repo: "r", number: 1, title: "t", url: "u", base_sha: "b", head_sha: "abcdef1234" },
    provider: { name: "codex", model: null },
    light: "red",
    summary: "Summary.",
    findings,
    stats: { duration_ms: 61000 },
  };
  const prev = nextState(null, [finding({ id: "9999999999", title: "Old one" })], "sha0", "red", new Map());
  const state = nextState(prev, findings, "abcdef1234", "red", new Map());
  const body = summaryBody({ review, state, urls: new Map() });
  const order = ["Major one", "Risky one", "Minor one"].map((t) => body.indexOf(t));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.ok(body.includes("No longer found since the last review: 1"));
  assert.ok(decodeState(body));
});

test("a finding matched to an earlier round keeps its id and title, however it's cited now", () => {
  const previous = [
    { id: "aaaaaaaaaa", title: "Refund has no team check", file: "src/a.ts", line: 15 },
    { id: "bbbbbbbbbb", title: "Export has no team check", file: "src/b.ts", line: 20 },
  ];
  const out = assignIds(
    [
      { ...finding({ title: "Users can refund other teams' invoices", line: 13 }), same_as: "aaaaaaaaaa" },
      { ...finding({ title: "A new problem", line: 40 }), same_as: null },
      { ...finding({ title: "Made-up match", line: 50 }), same_as: "ffffffffff" },
      { ...finding({ title: "Second claim on the same id", line: 60 }), same_as: "aaaaaaaaaa" },
    ],
    previous,
    (f) => `fp${f.line}`,
  );
  assert.deepEqual(out.map((f) => f.id), ["aaaaaaaaaa", "fp40", "fp50", "fp60"]);
  assert.equal(out[0].title, "Refund has no team check");
  assert.equal(out[1].title, "A new problem");
  assert.ok(out.every((f) => !("same_as" in f)));
});

test("two findings on the same code get their own ids, without taking an earlier round's", () => {
  const out = assignIds(
    [
      { ...finding({ title: "One" }), same_as: null },
      { ...finding({ title: "Two" }), same_as: null },
      { ...finding({ title: "Three" }), same_as: "samefinger" },
    ],
    [{ id: "samefinger", title: "Three", file: "src/a.ts", line: 12 }],
    () => "samefinger",
  );
  assert.equal(new Set(out.map((f) => f.id)).size, 3);
  assert.equal(out[2].id, "samefinger");
});

test("the verifier only hears about earlier rounds when there are any", () => {
  const input = { pr: { owner: "o", repo: "r", number: 1, title: "t", body: "", baseRef: "main" }, mergeBase: "m", headSha: "h", diffStat: "", diff: "", diffTruncated: false };
  assert.ok(!buildVerifierPrompt(input, []).includes("Problems from earlier reviews"));
  const prompt = buildVerifierPrompt({ ...input, previous: [{ id: "aaaaaaaaaa", title: "Old one", file: "a.ts", line: 3, end_line: 5, how: "Like this." }] }, []);
  assert.ok(prompt.includes("[aaaaaaaaaa] Old one\n  at a.ts:3-5\n  how: Like this."));
});

test("hidden markers only count in comments from the bot or the team", () => {
  assert.equal(trustedComment({ user: { type: "Bot" }, author_association: "NONE" }), true);
  assert.equal(trustedComment({ user: { type: "User" }, author_association: "MEMBER" }), true);
  assert.equal(trustedComment({ user: { type: "User" }, author_association: "CONTRIBUTOR" }), false);
  assert.equal(trustedComment({ user: { type: "User" }, author_association: "NONE" }), false);
  assert.equal(trustedComment({}), false);
});

test("top picks and other findings worth fixing get their own sections, with details when there's no comment", () => {
  const findings = [
    finding({ id: "1111111111", tier: "list", rank: null, title: "Listed one" }),
    finding({ id: "2222222222", rank: 2, title: "Second pick" }),
    finding({ id: "3333333333", rank: 1, title: "First pick" }),
  ];
  const review = {
    pr: { owner: "o", repo: "r", number: 1, title: "t", url: "u", base_sha: "b", head_sha: "abcdef1234" },
    provider: { name: "codex", model: null },
    verifier: { name: "claude", model: "opus" },
    light: "red",
    summary: "Summary.",
    findings,
    stats: { duration_ms: 1000 },
  };
  const state = nextState(null, findings, "abcdef1234", "red", new Map());
  const urls = new Map([["2222222222", "https://x/2"], ["3333333333", "https://x/3"]]);
  const body = summaryBody({ review, state, urls });
  assert.ok(body.includes("**3 bugs to fix**"));
  const order = ["First pick", "Second pick", "#### Also worth fixing", "Listed one"].map((t) => body.indexOf(t));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.equal(body.match(/<details><summary>🔴 Bug: <b>Listed one<\/b> <code>[^<]+<\/code><\/summary>/g)?.length, 1, body);
  assert.ok(!body.includes("<summary>Details</summary>"), body);
  assert.ok(body.includes("checked by Claude Opus"));
  assert.equal(state.findings[0].how, "How.");
});

const FINDING = "<!-- mergelight:finding id=aaaaaaaaaa -->";
const ORIGINAL = `${FINDING}\n🔴 **Bug** · **Refunds <b>break</b>**\n\nHow it happens.\n\n**→ Fix it.**`;
const bot = { author: { __typename: "Bot" }, authorAssociation: "NONE" };
const thread = (over = {}, body = ORIGINAL, replies = []) => ({
  id: "T1",
  isResolved: false,
  isOutdated: true,
  resolvedBy: null,
  comments: { nodes: [{ databaseId: 7, body, ...bot }, ...replies] },
  ...over,
});
const none = new Set();
const stillFound = new Set(["aaaaaaaaaa"]);

test("a thread counts as fixed only when its code changed and its finding is gone", () => {
  assert.deepEqual(threadAction(thread(), none), { kind: "fixed", resolve: true });
  assert.equal(threadAction(thread(), stillFound), null, "still found");
  assert.equal(threadAction(thread({ isOutdated: false }), none), null, "code unchanged");
});

const writers = async (login) => login === "tommy";

test("a thread someone resolved is handled once the review drops it, never while it still reports it", async () => {
  const resolved = thread({ isResolved: true, isOutdated: false, resolvedBy: { login: "tommy" } });
  assert.deepEqual(threadAction(resolved, none), { kind: "resolved" });
  assert.equal(threadAction(resolved, stillFound), null, "a major bug the verifier keeps stays reported");
  assert.deepEqual([...(await resolvedByPeople([resolved], writers))], [["aaaaaaaaaa", "tommy"]]);
});

test("only people with write access can tell the verifier the team decided", async () => {
  const author = thread({ isResolved: true, resolvedBy: { login: "pr-author" } });
  assert.equal((await resolvedByPeople([author], writers)).size, 0);
  assert.equal((await resolvedByPeople([thread({ isResolved: true, resolvedBy: null })], writers)).size, 0, "no name, no trust");
});

test("only Mergelight's own comments count, not a stranger's copy of the marker", async () => {
  const stranger = { databaseId: 9, body: ORIGINAL, authorAssociation: "NONE", author: { __typename: "User" } };
  const t = { ...thread({ isResolved: true }), comments: { nodes: [stranger] } };
  assert.equal(threadAction(t, none), null);
  assert.equal((await resolvedByPeople([t], writers)).size, 0);
});

test("closing a comment keeps the original behind a dropdown, and reopening restores it", () => {
  const closed = closedBody(ORIGINAL, { how: "fixed", resolved: true, sha: "abc1234" });
  assert.ok(closed.includes("✅ **Handled.**"));
  assert.ok(closed.includes("`abc1234`"));
  assert.ok(closed.includes("<details><summary>🔴 Bug · Refunds &lt;b>break&lt;/b></summary>"), "the dropdown names the finding, safely");
  assert.equal(closed.match(FINDING_MARKER_RE)[1], "aaaaaaaaaa", "still recognised as this finding");
  assert.deepEqual(readClosed(closed), { how: "fixed", resolved: true, sha: "abc1234" });
  assert.equal(reopenedBody(closed, false), ORIGINAL);
  assert.ok(closedBody(ORIGINAL, { how: "resolved", resolved: true, by: "tommy" }).includes("Resolved by tommy."));
});

test("a closed thread stays closed until someone reopens it or the finding comes back", async () => {
  const fixed = closedBody(ORIGINAL, { how: "fixed", resolved: true, sha: "abc1234" });
  assert.equal(threadAction(thread({ isResolved: true }, fixed), none), null);
  assert.deepEqual(threadAction(thread({}, fixed), none), { kind: "reopened" });
  assert.deepEqual(threadAction(thread({ isResolved: true }, fixed), stillFound), { kind: "regressed", unresolve: true });
  assert.equal((await resolvedByPeople([thread({ isResolved: true, resolvedBy: { login: "tommy" } }, fixed)], writers)).size, 0, "a fix isn't a person's decision");

  const resolved = closedBody(ORIGINAL, { how: "resolved", resolved: true, by: "tommy" });
  assert.equal(threadAction(thread({ isResolved: true }, resolved), none), null);
  assert.deepEqual(threadAction(thread({ isResolved: true }, resolved), stillFound), { kind: "regressed", unresolve: false }, "reported again: not handled, but the person's resolve stays");
  assert.deepEqual(threadAction(thread({}, resolved), none), { kind: "reopened" });
});

test("a thread the workflow couldn't resolve isn't mistaken for one someone reopened", () => {
  const closed = closedBody(ORIGINAL, { how: "fixed", resolved: false, sha: "abc1234" });
  assert.equal(threadAction(thread({}, closed), none), null);
  assert.deepEqual(threadAction(thread({}, closed), stillFound), { kind: "regressed", unresolve: false });
});

test("Mergelight doesn't close a thread someone reopened", () => {
  const reopened = reopenedBody(closedBody(ORIGINAL, { how: "fixed", resolved: true }), true);
  assert.equal(reopened.match(FINDING_MARKER_RE)[1], "aaaaaaaaaa");
  assert.equal(threadAction(thread({}, reopened), none), null);
  assert.deepEqual(threadAction(thread({ isResolved: true }, reopened), none), { kind: "resolved" }, "a person can still resolve it");
  assert.ok(!closedBody(reopened, { how: "resolved", resolved: true }).includes("mergelight:reopened"));
});

test("threads an older version answered with a reply aren't answered again", async () => {
  const reply = { databaseId: 8, body: "<!-- mergelight:gone -->\nThe code here changed.", ...bot };
  assert.equal(threadAction(thread({}, ORIGINAL, [reply]), none), null, "someone reopened it");
  assert.deepEqual(threadAction(thread({ isResolved: true }, ORIGINAL, [reply]), none), { kind: "fixed", resolve: false });
  assert.equal((await resolvedByPeople([thread({ isResolved: true, resolvedBy: { login: "tommy" } }, ORIGINAL, [reply])], writers)).size, 0);
});

test("the summary starts as a placeholder, and that placeholder has no state to trip over", () => {
  const body = pendingSummaryBody();
  assert.ok(body.includes(SUMMARY_MARKER));
  assert.ok(isPendingSummary(body));
  assert.equal(decodeState(body), null);
  assert.ok(!isPendingSummary(failedSummaryBody()));
  assert.ok(failedSummaryBody().includes(SUMMARY_MARKER), "the next round still finds it");
});

test("handled findings get their own dropdown, and aren't also listed as no longer found", () => {
  const review = {
    pr: { head_sha: "abcdef1234" },
    provider: { name: "codex", model: "m" },
    light: "green",
    summary: "All good.",
    findings: [],
    stats: { duration_ms: 1000 },
  };
  const one = (id, title) => ({ id, title, file: "src/a.ts", line: 3, tier: "post", class: "bug", severity: "major", first_round: 1, status: "gone", url: `https://x/${id}` });
  const state = { v: 1, round: 2, rounds: [], findings: [one("aaaaaaaaaa", "Fixed one"), one("bbbbbbbbbb", "Resolved one"), one("cccccccccc", "Vanished one"), one("dddddddddd", "Left one")] };
  const handled = new Map([["aaaaaaaaaa", { how: "fixed", sha: "abc1234" }], ["bbbbbbbbbb", { how: "resolved", by: "tommy" }]]);
  const marks = new Map([["dddddddddd", { id: "dddddddddd", as: "wont_fix", note: "Only admins can do this.", sha: null, by: "teammate", at: "", url: "" }]]);
  const body = summaryBody({ review, state, urls: new Map(), handled, marks });
  assert.ok(body.includes("<details><summary>✅ Handled: 3</summary>"), "one list, including decisions not to fix");
  assert.ok(body.includes("- ✅ [Left one](https://x/dddddddddd) `src/a.ts:3`: not fixing. Only admins can do this. (teammate)"));
  assert.ok(body.includes("- ✅ [Fixed one](https://x/aaaaaaaaaa) `src/a.ts:3`: fixed in `abc1234`"));
  assert.ok(body.includes("- ✅ [Resolved one](https://x/bbbbbbbbbb) `src/a.ts:3`: resolved by tommy"));
  assert.ok(body.includes("No longer found since the last review: 1"));
  assert.ok(body.includes("**Nothing left to fix**"));
  assert.ok(!summaryBody({ review, state: { ...state, findings: [] }, urls: new Map() }).includes("Handled"));
});

test("yellow doesn't block unless a team asks, and red always does", () => {
  assert.equal(checkConclusion("green"), "success");
  assert.equal(checkConclusion("yellow"), "neutral");
  assert.equal(checkConclusion("red"), "neutral", "a review is a judgment, not a failed build: no red cross unless the team asks for it");
  assert.equal(checkConclusion("yellow", true), "action_required");
  assert.equal(checkConclusion("red", true), "failure");
  assert.equal(checkConclusion("green", true), "success");
});

test("an approval turns only a yellow check green, not a review that couldn't run", () => {
  const check = (conclusion, title) => ({ conclusion, output: { title } });
  assert.equal(isYellowCheck(check("neutral", "🟡 Needs a human: 1 risk to fix")), true);
  assert.equal(isYellowCheck(check("action_required", "🟡 Needs a human: 1 risk to fix")), true);
  assert.equal(isYellowCheck(check("neutral", "Couldn't review this pull request")), false);
  assert.equal(isYellowCheck(check("failure", "🔴 Blocked: 1 bug to fix")), false);
  assert.equal(isYellowCheck(check("success", "🟢 Safe to merge: Nothing worth fixing")), false);
  assert.equal(isYellowCheck(check(null, "Reviewing")), false);
});

// Stands in for gh. Check writes fail with the error under test, and the PR itself can't be fetched, so a review stops right there.
const FAKE_GH = `#!/usr/bin/env node
const args = process.argv.slice(2);
require("node:fs").appendFileSync(process.env.FAKE_GH_CALLS, args.join(" ") + "\\n");
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const answer = (value) => console.log(JSON.stringify(value));
// "none": a GitHub App that may write checks.
if (args.some((a) => a.endsWith("/check-runs")) && process.env.FAKE_GH_CHECK_ERROR === "none") {
  answer({ id: 42 });
  process.exit(0);
}
if (args.some((a) => a.endsWith("/check-runs"))) fail(process.env.FAKE_GH_CHECK_ERROR);
if (args.some((a) => a.endsWith("/pulls/1"))) fail("gh: Not Found (HTTP 404)");
if (args.includes("--slurp")) answer(process.env.FAKE_GH_REVIEWS && args.some((a) => a.includes("/pulls/1/reviews?")) ? [JSON.parse(process.env.FAKE_GH_REVIEWS)] : [[]]);
else if (args.includes("graphql")) answer({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } } });
// Mergelight's app posts: an approval names it.
else if (args.some((a) => a.endsWith("/pulls/1/reviews"))) answer({ id: 1, user: { login: "mergelight-ai[bot]" } });
else answer({ id: 1, html_url: "https://github.com/o/r/pull/1#issuecomment-1" });
`;

const APP_ONLY = "gh: You must authenticate via a GitHub App. (HTTP 403)";
const SKIPPED = "Skipped the Mergelight check";

function runCli(t, args, checkError, reviews, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "gh"), FAKE_GH);
  chmodSync(join(dir, "gh"), 0o755);
  const calls = join(dir, "calls");
  writeFileSync(calls, "");
  writeFileSync(
    join(dir, "review.json"),
    JSON.stringify({
      pr: { owner: "o", repo: "r", number: 1, title: "t", url: "u", base_sha: "b", head_sha: "abcdef1234" },
      provider: { name: "codex", model: null },
      light: "green",
      summary: "Summary.",
      findings: [],
      stats: { duration_ms: 1000 },
    }),
  );
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("../dist/cli.js", import.meta.url)), ...args(dir)], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_GH_CALLS: calls, FAKE_GH_CHECK_ERROR: checkError, ...(reviews ? { FAKE_GH_REVIEWS: JSON.stringify(reviews) } : {}), ...(typeof env === "function" ? env(dir) : env) },
  });
  return { ...result, calls: readFileSync(calls, "utf8") };
}

const count = (text, needle) => text.split(needle).length - 1;

test("with --no-approve, Mergelight posts no approval and takes back its own, also when the review couldn't run", (t) => {
  // Mergelight approved this very commit before.
  const approved = [{ id: 55, state: "APPROVED", commit_id: "abcdef1234", body: `${APPROVAL_MARKER}\nfine`, user: { login: "mergelight-ai[bot]" } }];
  const approvals = (calls) => calls.split("\n").filter((c) => / repos\/o\/r\/pulls\/1\/reviews/.test(c) && c.includes("-X"));

  // A green review, posted with the switch on, would approve. Off, it doesn't, and the standing approval goes.
  const on = runCli(t, (dir) => ["post", join(dir, "review.json")], APP_ONLY, []);
  assert.deepEqual(approvals(on.calls), ["api -X POST repos/o/r/pulls/1/reviews --input -"]);
  const off = runCli(t, (dir) => ["post", join(dir, "review.json"), "--no-approve"], APP_ONLY, approved);
  assert.deepEqual(approvals(off.calls), ["api -X PUT repos/o/r/pulls/1/reviews/55/dismissals --input -"]);

  // A review that couldn't run keeps Mergelight's approval of this same commit, as before. With the switch off it goes too.
  const failedOn = runCli(t, () => ["review", "o/r#1", "--post", "--at", "abcdef1234"], APP_ONLY, approved);
  assert.equal(failedOn.status, 1);
  assert.deepEqual(approvals(failedOn.calls), []);
  const failedOff = runCli(t, () => ["review", "o/r#1", "--post", "--at", "abcdef1234", "--no-approve"], APP_ONLY, approved);
  assert.equal(failedOff.status, 1);
  assert.deepEqual(approvals(failedOff.calls), ["api -X PUT repos/o/r/pulls/1/reviews/55/dismissals --input -"]);
});

test("once the review finished its check, the Action's last step is told to leave it alone", (t) => {
  // A lost login stops the review before any AI runs, and the check is finished as couldn't review.
  let envFile;
  const r = runCli(t, () => ["review", "o/r#1", "--post", "--at", "abcdef1234"], "none", [], (dir) => {
    envFile = join(dir, "github-env");
    writeFileSync(envFile, "");
    return { GITHUB_ENV: envFile, MERGELIGHT_PROVIDER: "codex", MERGELIGHT_LOGIN_LOST: "1", MERGELIGHT_CHECK_RUN: "" };
  });
  assert.equal(r.status, 1, r.stderr);
  const lines = readFileSync(envFile, "utf8").split("\n").filter((l) => l.startsWith("MERGELIGHT_CHECK_RUN="));
  assert.ok(lines.length >= 2 && lines[0] !== "MERGELIGHT_CHECK_RUN=", lines.join(" | "));
  assert.equal(lines.at(-1), "MERGELIGHT_CHECK_RUN=", "the last word: nothing left running");
});

test("post on a personal login leaves the comment, skips the check once and exits 0", (t) => {
  const { status, stderr, calls } = runCli(t, (dir) => ["post", join(dir, "review.json")], APP_ONLY);
  assert.equal(status, 0, stderr);
  assert.ok(calls.includes("-X POST repos/o/r/issues/1/comments"));
  assert.equal(count(stderr, SKIPPED), 1);
  assert.ok(stderr.includes("Posted:"));
});

test("review --post on a personal login gets past the check and still skips it only once", (t) => {
  const { status, stderr, calls } = runCli(t, () => ["review", "o/r#1", "--post", "--at", "abcdef1234"], APP_ONLY);
  assert.ok(calls.includes("api repos/o/r/pulls/1"), "the review started");
  assert.equal(status, 1, "the fake PR can't be fetched, so the review itself fails");
  assert.ok(stderr.includes("mergelight: gh api repos/o/r/pulls/1"));
  assert.equal(count(stderr, SKIPPED), 1);
});

test("any other check error still fails post", (t) => {
  const { status, stderr } = runCli(t, (dir) => ["post", join(dir, "review.json")], "gh: Resource not accessible by integration (HTTP 403)");
  assert.notEqual(status, 0);
  assert.ok(stderr.includes("Resource not accessible by integration"));
  assert.ok(!stderr.includes(SKIPPED));
});

test("any other check error still stops review --post before it reviews", (t) => {
  const { status, stderr, calls } = runCli(t, () => ["review", "o/r#1", "--post", "--at", "abcdef1234"], "gh: Resource not accessible by integration (HTTP 403)");
  assert.notEqual(status, 0);
  assert.ok(!calls.includes("api repos/o/r/pulls/1"));
  assert.ok(!stderr.includes(SKIPPED));
});

test("a login failure says what happened and what to do, instead of just failing", () => {
  const reason = "The ChatGPT login didn't work. Re-run this check.";
  const body = failedSummaryBody(loginNotice("ChatGPT", reason));
  assert.ok(body.includes(SUMMARY_MARKER));
  assert.ok(body.includes(reason));
  assert.doesNotMatch(body, /couldn't review/);
  assert.match(failedSummaryBody(), /couldn't review/);
  assert.match(failedSummaryBody(loginNotice("Claude", "r")), /the Claude login didn't work/);
});

test("a used-up plan says so and when it comes back, instead of the general failure", () => {
  const body = failedSummaryBody(limitNotice("Claude", "9am (UTC)"));
  assert.ok(body.includes(SUMMARY_MARKER), "the next round still finds it");
  assert.ok(!isPendingSummary(body));
  assert.match(body, /### ⏳ Mergelight: your Claude plan hit its limit/);
  assert.match(body, /\*\*Resets:\*\* 9am \(UTC\)/);
  assert.doesNotMatch(body, /couldn't review/);
  const unknown = failedSummaryBody(limitNotice("ChatGPT", null));
  assert.match(unknown, /your ChatGPT plan hit its limit/);
  assert.match(unknown, /once your plan has usage again/);
  assert.doesNotMatch(unknown, /Resets/);
  assert.doesNotMatch(unknown, /model/, "a plan-wide limit names no model");
  // Only the model it reviews with is used up: another one may run now, so the team needn't wait.
  const model = failedSummaryBody(limitNotice("Antigravity", "Nov 30, 1:00 AM UTC", true));
  assert.match(model, /no usage left for the model it reviews with/);
  assert.match(model, /\*\*Resets:\*\* Nov 30, 1:00 AM UTC/);
  assert.match(model, /another model in the workflow's `model` input/);
});

test("a newer failure can replace an older one, but never real results", () => {
  assert.ok(isFailedSummary(failedSummaryBody()));
  assert.ok(isFailedSummary(failedSummaryBody(limitNotice("Claude", null))));
  assert.ok(isFailedSummary(`${SUMMARY_MARKER}\n### ⚠️ Mergelight couldn't review this pull request\n\nThe Mergelight check has the reason. The next push tries again.`), "a failure written by an earlier release");
  assert.ok(!isFailedSummary(pendingSummaryBody()));
  assert.ok(!isFailedSummary(undefined));
  assert.ok(!isFailedSummary(`${SUMMARY_MARKER}\nSafe to merge\n<!-- mergelight:failed -->\n`), "results that quote the marker stay");
});

test("every way a review can end early counts as failed", () => {
  for (const title of [CHECK_FAILED_TITLE, checkLimitTitle("Claude"), checkLimitTitle("ChatGPT"), checkLoginTitle("ChatGPT"), checkLoginTitle("Claude")]) assert.ok(isFailedCheckTitle(title), title);
  assert.ok(!isFailedCheckTitle("Safe to merge"));
  assert.ok(!isFailedCheckTitle(undefined));
  assert.match(checkLimitTitle("Claude"), /^Couldn't review/, "the setup page reads this start");
});

test("with no top picks the list sits right under the count, and the footer has no link", () => {
  const findings = [finding({ id: "4444444444", tier: "list", title: "Only one" })];
  const review = {
    pr: { owner: "o", repo: "r", number: 1, title: "t", url: "u", base_sha: "b", head_sha: "abcdef1234" },
    provider: { name: "codex", model: null },
    verifier: null,
    light: "yellow",
    summary: "Summary.",
    findings,
    stats: { duration_ms: 1000 },
  };
  const body = summaryBody({ review, state: nextState(null, findings, "abcdef1234", "yellow", new Map()), urls: new Map() });
  assert.ok(body.includes("Only one"), body);
  assert.ok(!body.includes("#### Also worth fixing"), body);
  assert.ok(!body.includes("#### To fix"), body);
  assert.ok(!body.includes('href="https://mergelight.dev"'), body);
});

function reviewsApi(reviews) {
  const writes = [];
  return { writes, list: async () => reviews, write: async (method, path, body) => (writes.push({ method, path, body }), { id: 1 }) };
}
const ours = (over) => ({ id: 7, state: "APPROVED", commit_id: "old", body: `${APPROVAL_MARKER}\nok`, user: { login: "mergelight-ai[bot]" }, ...over });

test("green approves the commit, once", async () => {
  const fresh = reviewsApi([]);
  assert.equal(await syncApproval(fresh, 3, "green", "head"), "approved");
  assert.equal(fresh.writes[0].path, "pulls/3/reviews");
  assert.equal(fresh.writes[0].body.event, "APPROVE");
  assert.equal(fresh.writes[0].body.commit_id, "head");
  const again = reviewsApi([ours({ commit_id: "head" })]);
  assert.equal(await syncApproval(again, 3, "green", "head"), "already");
  assert.equal(again.writes.length, 0);
  // Its app's approval, even one with no marker, is Mergelight's own: it isn't given twice, and it is taken back.
  const plain = reviewsApi([ours({ commit_id: "head", body: "" })]);
  assert.equal(await syncApproval(plain, 3, "green", "head"), "already");
  assert.equal(await syncApproval(plain, 3, "yellow", "next"), "dismissed");
});

test("as its app, Mergelight approves with no message, like a person; as the workflow's own bot, it marks the approval as its own", async () => {
  const as = (login, failPut = false) => {
    const writes = [];
    return {
      writes,
      list: async () => [],
      write: async (method, path, body) => {
        writes.push({ method, path, body });
        if (failPut && method === "PUT" && !path.endsWith("/dismissals")) throw new Error("HTTP 502");
        return method === "POST" ? { id: 41, user: { login } } : {};
      },
    };
  };
  const app = as("mergelight-ai[bot]");
  assert.equal(await syncApproval(app, 3, "green", "head"), "approved");
  assert.deepEqual(app.writes, [{ method: "POST", path: "pulls/3/reviews", body: { commit_id: "head", event: "APPROVE" } }]);
  // github-actions[bot] approves for other workflows too: without the marker, a later review couldn't take this one back.
  const shared = as("github-actions[bot]");
  assert.equal(await syncApproval(shared, 3, "green", "head"), "approved");
  assert.deepEqual(shared.writes[1], { method: "PUT", path: "pulls/3/reviews/41", body: { body: `${APPROVAL_MARKER}\n🟢 Mergelight found nothing that needs fixing in this commit.` } });
  // One that can't be marked is taken back at once, never left where a later review can't find it.
  const unmarked = as("github-actions[bot]", true);
  assert.equal(await syncApproval(unmarked, 3, "green", "head"), "none");
  assert.equal(unmarked.writes.at(-1).path, "pulls/3/reviews/41/dismissals");
  // A person's approval that quotes the marker is never Mergelight's.
  const person = reviewsApi([ours({ user: { login: "alice" } })]);
  assert.equal(await syncApproval(person, 3, "yellow", "head"), "none");
});

test("Mergelight doesn't approve a pull request while one of the team's own checks hasn't passed", () => {
  const check = (outcome) => ({ id: "K1", name: "Translations", text: "t", outcome, summary: "s", problems: [] });
  assert.equal(approvalLight({ light: "green" }), "green");
  assert.equal(approvalLight({ light: "green", team_checks: [] }), "green");
  assert.equal(approvalLight({ light: "green", team_checks: [check("pass"), check("skipped")] }), "green");
  // A failed check, one that couldn't tell and one that couldn't run each hold the approval back, and take an earlier one away.
  for (const outcome of ["fail", "unsure", "error"]) assert.equal(approvalLight({ light: "green", team_checks: [check("pass"), check(outcome)] }), "yellow", outcome);
  // The review's own light is never made better or worse than it is.
  assert.equal(approvalLight({ light: "yellow", team_checks: [check("pass")] }), "yellow");
  assert.equal(approvalLight({ light: "red", team_checks: [check("fail")] }), "red");
  // The dismissal names the check that held the approval, not a finding the review never had.
  assert.equal(approvalHold({ team_checks: [check("pass"), check("fail")] }), `Your team's check "Translations" hasn't passed.`);
  assert.equal(approvalHold({ team_checks: [check("fail"), { ...check("error"), name: "Refunds" }] }), `Your team's checks "Translations", "Refunds" haven't passed.`);
  assert.equal(approvalHold({ team_checks: [check("pass")] }), null);
});

test("Mergelight doesn't approve when the team's server couldn't be asked for its rules and checks", () => {
  // No checks ran, so none failed. But nobody knows what the team's rules and checks would have said.
  assert.equal(approvalLight({ light: "green" }, true), "yellow");
  assert.match(approvalHold({}, true), /couldn't reach your team's server/);
  assert.equal(approvalLight({ light: "green" }, false), "green");
  assert.equal(approvalLight({ light: "red" }, true), "red");
});

test("a dismissal says why, and a review that couldn't run takes an earlier approval back", async () => {
  const sent = [];
  const api = {
    list: async () => [{ id: 9, state: "APPROVED", commit_id: "older", body: `${APPROVAL_MARKER}\nfine`, user: { login: "mergelight-ai[bot]" } }],
    write: async (method, path, body) => (sent.push([method, path, body]), {}),
  };
  assert.equal(await syncApproval(api, 3, "yellow", "head", () => {}, { why: UNREVIEWED, otherCommitsOnly: true }), "dismissed");
  assert.deepEqual(sent, [["PUT", "pulls/3/reviews/9/dismissals", { message: UNREVIEWED, event: "DISMISS" }]]);
  sent.length = 0;
  assert.equal(await syncApproval(api, 3, "yellow", "head"), "dismissed");
  assert.equal(sent[0][2].message, "A newer Mergelight review found something to look at.");
  // A second run on a commit Mergelight already approved fails: what the first run said about that commit still stands.
  sent.length = 0;
  assert.equal(await syncApproval(api, 3, "yellow", "older", () => {}, { why: UNREVIEWED, otherCommitsOnly: true }), "none");
  assert.deepEqual(sent, []);
});

test("yellow and red take back Mergelight's approval, and never request changes", async () => {
  for (const light of ["yellow", "red"]) {
    const api = reviewsApi([ours(), ours({ id: 8, state: "DISMISSED" })]);
    assert.equal(await syncApproval(api, 3, light, "head"), "dismissed");
    assert.deepEqual(api.writes.map((w) => w.path), ["pulls/3/reviews/7/dismissals"]);
    assert.ok(!api.writes.some((w) => w.body.event === "REQUEST_CHANGES"));
  }
});

test("a person's approval is never touched, even if it quotes the marker", async () => {
  const api = reviewsApi([ours({ user: { login: "someone" } }), { id: 9, state: "APPROVED", commit_id: "x", body: "lgtm", user: { login: "someone" } }]);
  assert.equal(await syncApproval(api, 3, "red", "head"), "none");
  assert.equal(api.writes.length, 0);
});

test("a refused approval only logs, because the check already has the result", async () => {
  const logs = [];
  const api = { list: async () => [], write: async () => { throw new Error("HTTP 422"); } };
  assert.equal(await syncApproval(api, 3, "green", "head", (l) => logs.push(l)), "none");
  assert.match(logs[0], /Couldn't update Mergelight's approval/);
});

test("a fold-out title is safe HTML, keeps code, and mentions nobody", () => {
  const findings = [finding({ id: "5555555555", tier: "list", title: "<img src=x> breaks `foo` for @alice & co" })];
  const review = {
    pr: { owner: "o", repo: "r", number: 1, title: "t", url: "u", base_sha: "b", head_sha: "abcdef1234" },
    provider: { name: "codex", model: null }, verifier: null, light: "yellow", summary: "Summary.", findings, stats: { duration_ms: 1000 },
  };
  const body = summaryBody({ review, state: nextState(null, findings, "abcdef1234", "yellow", new Map()), urls: new Map() }, false);
  const summary = body.match(/<summary>.*<\/summary>/)[0];
  assert.ok(summary.includes("&lt;img src=x&gt;"), summary);
  assert.ok(summary.includes("<code>foo</code>"), summary);
  assert.ok(summary.includes("&amp; co"), summary);
  assert.ok(!/(^|[^\w`])@alice/.test(summary), summary);
});

test("minor risks and most rare findings are left alone, but a major bug never is", () => {
  const f = (over) => ({ class: "risk", severity: "major", likelihood: "plausible", recommendation: "fix", rank: null, ...over });
  assert.equal(tierOf(f({})), "list", "a major risk stays");
  assert.equal(tierOf(f({ severity: "minor" })), "hardening");
  assert.equal(tierOf(f({ severity: "minor", rank: 1 })), "hardening", "even as a top pick");
  assert.equal(tierOf(f({ severity: "minor", recommendation: "decide" })), "hardening");
  assert.equal(tierOf(f({ likelihood: "rare" })), "list", "a rare major risk the checker says to fix stays");
  assert.equal(tierOf(f({ likelihood: "rare", recommendation: "decide" })), "hardening");
  assert.equal(tierOf(f({ likelihood: "theoretical" })), "hardening");
  assert.equal(tierOf(f({ class: "bug", severity: "minor", likelihood: "rare" })), "hardening");
  assert.equal(tierOf(f({ class: "bug", severity: "minor" })), "list", "a minor bug that really happens stays");
  assert.equal(tierOf(f({ class: "bug", likelihood: "rare" })), "list", "a rare major bug stays, because it turns the check red");
  assert.equal(tierOf(f({ class: "bug", likelihood: "rare", rank: 1 })), "post");
});

test("the loop breaker: rare cases hold the merge only when major and worth fixing, and from round 4 on only likely problems, major bugs and major security problems do", () => {
  const f = (over) => ({ class: "risk", severity: "major", likelihood: "plausible", recommendation: "fix", rank: null, ...over });
  assert.equal(LATE_ROUND, 4);
  // Theoretical, or rare and not a major problem to fix, in any round.
  assert.deepEqual(placeFinding(f({ class: "bug", severity: "minor", likelihood: "rare" })), { tier: "hardening", left_alone: "rare" });
  assert.deepEqual(placeFinding(f({ likelihood: "theoretical", rank: 1 })), { tier: "hardening", left_alone: "rare" });
  assert.deepEqual(placeFinding(f({ likelihood: "rare", recommendation: "decide" })), { tier: "hardening", left_alone: "rare" });
  // A rare major problem the checker says to fix holds before the late rounds, and is left alone from then on.
  assert.deepEqual(placeFinding(f({ likelihood: "rare" }), 3), { tier: "list" });
  assert.deepEqual(placeFinding(f({ likelihood: "rare" }), 4), { tier: "hardening", left_alone: "late" });
  // A major bug, or a major security problem, holds the merge in every round, however unlikely.
  for (const round of [1, 4, 17]) {
    assert.deepEqual(placeFinding(f({ class: "bug", likelihood: "rare" }), round), { tier: "list" }, `major bug, round ${round}`);
    assert.deepEqual(placeFinding(f({ class: "bug", rank: 1 }), round), { tier: "post" });
    assert.deepEqual(placeFinding(f({ security: true, likelihood: "rare" }), round), { tier: "list" }, `major security risk, round ${round}`);
  }
  // Before round 4, a plausible finding still holds it.
  assert.deepEqual(placeFinding(f({}), 3), { tier: "list" });
  assert.deepEqual(placeFinding(f({ class: "bug", severity: "minor" }), 3), { tier: "list" });
  // From round 4 on, only a likely one does.
  assert.deepEqual(placeFinding(f({}), 4), { tier: "hardening", left_alone: "late" });
  assert.deepEqual(placeFinding(f({ class: "bug", severity: "minor", rank: 2 }), 9), { tier: "hardening", left_alone: "late" });
  assert.deepEqual(placeFinding(f({ recommendation: "decide" }), 4), { tier: "hardening", left_alone: "late" });
  assert.deepEqual(placeFinding(f({ class: "bug", severity: "minor", likelihood: "common" }), 9), { tier: "list" });
  // A major bug or security problem the verifier said to leave, as for a costly fix, still holds it: a person decides.
  assert.deepEqual(placeFinding(f({ security: true, recommendation: "leave" }), 9), { tier: "decision" });
  assert.deepEqual(placeFinding(f({ class: "bug", recommendation: "leave" }), 1), { tier: "decision" });
  // One left alone anyway isn't counted as one the loop breaker left alone.
  assert.deepEqual(placeFinding(f({ recommendation: "leave" }), 9), { tier: "hardening" });
  assert.deepEqual(placeFinding(f({ severity: "minor" }), 9), { tier: "hardening" });
  // With everything left alone, the light goes green; a major bug still turns it red.
  const late = [f({ class: "bug", severity: "minor" }), f({})].map((x) => ({ ...x, ...placeFinding(x, 5) }));
  assert.equal(mergeLight(late), "green");
  const bug = { ...f({ class: "bug" }), ...placeFinding(f({ class: "bug" }), 5) };
  assert.equal(mergeLight([...late, bug]), "red");
});

test("rankTop never lets a minor bug take a top slot ahead of an unpicked major fix", () => {
  const mk = (over) => ({ class: "bug", severity: "major", likelihood: "plausible", recommendation: "fix", ...over });
  const findings = [
    mk({ severity: "minor" }), // 1: minor bug
    mk({ severity: "minor" }), // 2: minor bug
    mk({ severity: "major" }), // 3: major bug worth fixing
    mk({ class: "risk", severity: "major", likelihood: "rare" }), // 4: rare major risk worth fixing
  ];
  assert.deepEqual(rankTop(findings, [1, 2]), [3, 4], "replaces minor picks with unpicked major fixes without adding extra slots");
  assert.deepEqual(rankTop(findings, [1, 3, 2]), [3, 4, 1], "keeps picked major first, promotes other major fix ahead of minor");
  assert.deepEqual(rankTop(findings, [3]), [3], "leaves all-major picks untouched");
  assert.deepEqual(rankTop([mk({ severity: "minor" }), mk({ severity: "minor" })], [2, 1]), [2, 1], "keeps minor picks when no major fix exists");
  assert.deepEqual(rankTop([mk({ class: "risk", severity: "minor" }), mk({ severity: "major" })], [1, 2]), [2], "drops picks that placeFinding leaves in hardening");
  // Major decision findings picked by the verifier stay in their slots and are not treated as minor.
  const withDecide = [mk({ recommendation: "decide" }), mk({ severity: "major" })];
  assert.deepEqual(rankTop(withDecide, [1]), [1], "keeps picked major decide finding instead of swapping it out");
  // Earlier-round major findings (matched via same_as) aren't promoted into inline slots because follow-ups don't post inline comments for them.
  const followUp = [mk({ severity: "minor" }), mk({ severity: "major", same_as: "old1234567" }), mk({ severity: "major" })];
  assert.deepEqual(rankTop(followUp, [1], 2, new Set(["old1234567"])), [3], "skips earlier-round major finding and promotes new major fix instead");
  assert.deepEqual(rankTop([mk({ severity: "minor" }), mk({ severity: "major", same_as: "old1234567" })], [1], 2, new Set(["old1234567"])), [1], "keeps new minor pick when the only unpicked major finding is from an earlier round");
});

test("the summary says when the loop breaker leaves the rest alone, and why each one is left", () => {
  const left = { tier: "hardening", left_alone: "late" };
  assert.equal(loopBreakerLine({ findings: [left, left] }, 17), "Round 17: only unlikely cases are left, so they don't hold the merge. Merge it.");
  assert.equal(loopBreakerLine({ findings: [left, { tier: "list" }] }, 5), "Round 5: 1 unlikely finding is left alone. From round 4 on, only likely problems, major bugs and security problems hold the merge.");
  assert.doesNotMatch(loopBreakerLine({ findings: [left], needs_human: ["billing.ts"] }, 5), /Merge it/, "a file the team guards still needs a person");
  assert.equal(loopBreakerLine({ findings: [{ tier: "hardening", left_alone: "rare" }] }, 9), null, "a rare case alone needs no line");
  assert.doesNotMatch(loopBreakerLine({ findings: [left], team_checks: [{ outcome: "fail" }] }, 5), /Merge it/, "one of the team's own checks still holds it");
  assert.match(loopBreakerLine({ findings: [left], team_checks: [{ outcome: "pass" }, { outcome: "skipped" }] }, 5), /Merge it/);
  // In the summary: the line under the AI's own, and each one's reason in place of a verdict that may still say fix it.
  const findings = [finding({ id: "6666666666", tier: "hardening", left_alone: "late", verdict: "Fix it." }), finding({ id: "7777777777", tier: "hardening", left_alone: "rare", verdict: "Fix it." })];
  const review = {
    pr: { owner: "o", repo: "r", number: 1, title: "t", url: "u", base_sha: "b", head_sha: "abcdef1234" },
    provider: { name: "codex", model: null }, verifier: null, light: "green", summary: "Summary.", findings, stats: { duration_ms: 1000 },
  };
  let state = null;
  for (let i = 0; i < 6; i++) state = nextState(state, findings, "abcdef1234", "green", new Map());
  const body = summaryBody({ review, state, urls: new Map() });
  assert.match(body, /Summary\.\n\nRound 6: only unlikely cases are left, so they don't hold the merge\. Merge it\./);
  assert.match(body, /: Unlikely, so from round 4 on it doesn't hold the merge\./);
  assert.match(body, /: Rare, so it doesn't hold the merge\./);
  assert.doesNotMatch(body, /Fix it\./);
});

test("a pull request with only minor risks can go green", () => {
  const only = [{ class: "risk", severity: "minor", recommendation: "fix", tier: tierOf({ class: "risk", severity: "minor", likelihood: "plausible", recommendation: "fix", rank: null }) }];
  assert.equal(mergeLight(only), "green");
});


test("the comment says which actions' code wasn't read", () => {
  assert.equal(notReadLine(undefined), null);
  assert.equal(notReadLine([]), null);
  assert.equal(notReadLine([{ uses: "acme/tool@v1", why: "program" }]), "<sub>Not read: the code that `acme/tool@v1` runs (a Node or Docker action, so only its definition was read).</sub>");
  const both = notReadLine([{ uses: "a/b@v1", why: "program" }, { uses: "c/d@v2", why: "program" }, { uses: "x/y@v3", why: "unreadable" }]);
  assert.match(both, /`a\/b@v1`, `c\/d@v2` run \(a Node or Docker action, so only their definitions were read\), and `x\/y@v3` \(couldn't be read\)\./);
  const many = notReadLine(Array.from({ length: 6 }, (_, i) => ({ uses: `a/t${i}@v1`, why: "unreadable" })));
  assert.match(many, /`a\/t3@v1` and 2 more/);
  assert.doesNotMatch(notReadLine([{ uses: "a/b@v1`<img>", why: "unreadable" }]), /<img>/);
});

test("a patch touches a finding when a hunk's old lines reach it, context included", () => {
  const patch = "@@ -10,3 +10,4 @@ fn\n a\n+b\n@@ -40 +41 @@\n-c\n+d\n@@ -60,0 +62,2 @@\n+e";
  assert.equal(patchTouches(patch, 12, 12), true);
  assert.equal(patchTouches(patch, 13, 20), false);
  assert.equal(patchTouches(patch, 40, 40), true);
  assert.equal(patchTouches(patch, 60, 60), true, "an insertion after line 60 counts for line 60");
  assert.equal(patchTouches(patch, 1, 9), false);
});

test("a round is dated by when its review started, so a reply written while it ran counts as newer", () => {
  const state = nextState(null, [], "a".repeat(40), "green", new Map(), new Date("2030-01-01T10:00:00Z"));
  assert.equal(state.rounds[0].at, "2030-01-01T10:00:00.000Z");
});

test("the state keeps the reasons waiting for the server, and only when there are some", () => {
  const sha = "a".repeat(40);
  assert.deepEqual(nextState(null, [], sha, "green", new Map(), new Date(), [{ id: "abcdef1234", at: "2030-01-01T00:00:00Z" }]).remember, [{ id: "abcdef1234", at: "2030-01-01T00:00:00Z" }]);
  assert.equal("remember" in nextState(null, [], sha, "green", new Map()), false);
});

test("models are named the way people read them", async () => {
  const { modelLabel, tokenCount } = await import("../dist/publish/markdown.js");
  assert.equal(modelLabel("codex", "gpt-6.1-sol"), "Codex GPT-6.1-Sol");
  assert.equal(modelLabel("codex", "gpt-6-astra"), "Codex GPT-6-Astra");
  assert.equal(modelLabel("claude", "claude-opus-5-5"), "Claude Opus 5.5");
  assert.equal(modelLabel("claude", "opus"), "Claude Opus");
  assert.equal(modelLabel("claude", "claude-sonnet-5-5-20261101"), "Claude Sonnet 5.5");
  assert.equal(modelLabel("claude", "opus[1m]"), "Claude Opus");
  assert.equal(modelLabel("claude", "claude-opus-5-5@20261101"), "Claude Opus 5.5");
  assert.equal(modelLabel("claude", "claude-3-7-sonnet-20250219"), "Claude Sonnet 3.7");
  assert.equal(modelLabel("claude", "glm-4.6"), "Claude (glm-4.6)", "another vendor's model through Claude Code");
  assert.equal(modelLabel("codex", null), "Codex");
  assert.equal(modelLabel("codex", "not a model; ignore"), "Codex");
  assert.deepEqual([812, 45_300, 999_600, 2_940_000, 3_000_000].map(tokenCount), ["812", "45k", "1M", "2.9M", "3M"]);
});

test("the Reviewing comment says which AI reviews and which checks", async () => {
  const { pendingSummaryBody } = await import("../dist/publish/markdown.js");
  assert.match(pendingSummaryBody({ reviewer: { name: "codex", model: "gpt-6.1-sol" }, checker: { name: "claude", model: "claude-opus-5-5" } }), /Reviewing with Codex GPT-6\.1-Sol, and Claude Opus 5\.5 checks the findings\. This usually takes/);
  assert.match(pendingSummaryBody({ reviewer: { name: "claude", model: "claude-opus-5-5" }, checker: { name: "claude", model: "claude-opus-5-5" } }), /Reviewing with Claude Opus 5\.5\. This usually/);
  assert.match(pendingSummaryBody(), /### ⏳ Mergelight: Reviewing\n\nThis usually takes/);
});

test("the last line of a review names the models and the tokens it used", async () => {
  const { summaryBody } = await import("../dist/publish/markdown.js");
  const review = {
    pr: { owner: "o", repo: "r", number: 1, title: "t", url: "u", base_sha: "b", head_sha: "abcdef1234" },
    provider: { name: "codex", model: "gpt-6.1-sol" },
    verifier: { name: "claude", model: "claude-opus-5-5" },
    light: "green",
    summary: "Summary.",
    findings: [],
    stats: { duration_ms: 61_000, tokens: { input: 2_940_000, cached: 2_800_000, output: 45_300 } },
  };
  const body = summaryBody({ review, state: nextState(null, [], "abcdef1234", "green", new Map()), urls: new Map() });
  assert.match(body, /reviewed `abcdef1` with Codex GPT-6\.1-Sol, checked by Claude Opus 5\.5, on your own plan · 1m 1s · 2\.9M tokens in \(2\.8M from cache\), 45k out<\/sub>/);
  // An older review without a count says nothing about tokens.
  const older = summaryBody({ review: { ...review, stats: { duration_ms: 1000 } }, state: nextState(null, [], "abcdef1234", "green", new Map()), urls: new Map() });
  assert.doesNotMatch(older, /tokens/);
});

test("the summary says when the AI set to check had no login yet, so the reviewer checked", () => {
  assert.equal(
    checkerMissedLine({ checker_missed: "codex", provider: { name: "claude", model: "claude-opus-5-5", effort: "high" } }),
    "⚠️ Codex was set to check this review, but it has no ChatGPT login yet, so Claude checked it.",
  );
  assert.equal(checkerMissedLine({ checker_missed: "claude", provider: { name: "codex", model: null, effort: "high" } }), "⚠️ Claude was set to check this review, but it has no Claude login yet, so Codex checked it.");
  assert.equal(checkerMissedLine({ provider: { name: "codex", model: null, effort: "high" } }), null);
  const claudeReviews = { name: "claude", model: null, effort: "high" };
  assert.match(checkerMissedLine({ checker_missed: "codex", checker_missed_why: "not-installed", provider: claudeReviews }), /but Codex couldn't be installed on this run, so Claude checked it/);
  assert.match(checkerMissedLine({ checker_missed: "codex", checker_missed_why: "login-failed", provider: claudeReviews }), /but its login didn't work, so Claude checked it/);
  assert.match(checkerMissedLine({ checker_missed: "codex", checker_missed_why: "limit", provider: claudeReviews }), /but it hit its usage limit, so Claude checked it/);
  assert.match(checkerMissedLine({ checker_missed: "codex", checker_missed_why: "sandbox", provider: claudeReviews }), /but Codex's sandbox couldn't start on this runner/);
  assert.equal(checkerMissedLine({ checker_missed: "codex", checker_missed_why: "held", checker_missed_note: "GitHub couldn't say whose it is. Run the Mergelight job again.", provider: claudeReviews }), "⚠️ Codex was set to check this review, but Mergelight held its ChatGPT login back, so Claude checked it. GitHub couldn't say whose it is. Run the Mergelight job again.");
});

test("a summary too long for GitHub still says the AI set to check didn't", () => {
  const review = {
    pr: { owner: "o", repo: "r", number: 1, title: "t", head_sha: "abcdef1234", base_sha: "b", diff_files: 1 },
    provider: { name: "claude", model: null, effort: "high" },
    checker_missed: "codex",
    light: "green",
    summary: "Long. ".repeat(20_000),
    findings: [],
    stats: { duration_ms: 1000 },
  };
  const body = summaryBody({ review, state: nextState(null, [], "abcdef1234", "green", new Map()), urls: new Map() });
  assert.match(body, /Summary cut short/);
  assert.match(body, /Codex was set to check this review/);
});

test("a failed review keeps what earlier rounds found, when it replaces a pending summary", async () => {
  const state = encodeState({ v: 1, round: 3, findings: [] });
  const writes = [];
  const api = {
    list: async (path) => (path.startsWith("issues/") ? [{ id: 5, user: { login: "mergelight-ai[bot]", type: "Bot" }, author_association: "NONE", body: `${pendingSummaryBody()}\n${state}` }] : []),
    viewer: async () => null,
    write: async (method, path, body) => writes.push({ method, path, body }),
  };
  await failSummary(api, 7);
  assert.equal(writes.length, 1);
  assert.ok(isFailedSummary(writes[0].body.body));
  assert.ok(writes[0].body.body.endsWith(state), "the state block is still there");
  assert.equal(decodeState(writes[0].body.body)?.round, 3);
});

test("the review starts a check of its own, and closes a connect's check only once its own is going", async () => {
  const writes = [];
  const api = (old) => ({ get: async () => old, write: async (method, path, body) => (writes.push({ path, body }), { id: path === "check-runs" ? 10 : 9 }) });
  const known = [];
  assert.equal(await startCheck(api({ status: "in_progress", head_sha: "new" }), "new", "codex", 9, (id) => known.push([id, writes.length])), 10);
  // Its own first, then the connect's closed: there is no moment with neither, and none with both.
  assert.deepEqual(writes.map((w) => [w.path, w.body.conclusion ?? w.body.status]), [["check-runs", "in_progress"], ["check-runs/9", "neutral"]]);
  // Its own is known before the connect's is asked about, so a run cancelled in between still finishes it.
  assert.deepEqual(known, [[10, 1]]);
  writes.length = 0;
  assert.equal(await startCheck(api(null), "new", "codex"), 10);
  assert.equal(writes.length, 1);
  // A finished verdict is never touched, nor a check that can't be read: the Action's last step finishes that one.
  for (const old of [{ status: "completed", head_sha: "new" }, null]) {
    writes.length = 0;
    await startCheck(api(old), "new", "codex", 9);
    assert.ok(!writes.some((w) => w.path === "check-runs/9"), JSON.stringify(old));
  }
  // The connect's check on the commit it waited on, after a push moved the review to a newer one: closed, and it says why.
  writes.length = 0;
  await startCheck(api({ status: "in_progress", head_sha: "older" }), "newer00", "codex", 9);
  const closed = writes.find((w) => w.path === "check-runs/9");
  assert.equal(closed?.body.conclusion, "neutral");
  assert.match(closed.body.output.summary, /newer commit was pushed.*newer00/);
});


test("an API key with no credit is said to have no credit, not a plan with no usage", () => {
  const notice = limitNotice("Anthropic", null);
  assert.match(notice.heading, /the Anthropic API key has no credit left/);
  assert.match(notice.body, /Add credit to its account/);
  // OpenAI says the same for credit run out and a spending limit reached: both are named.
  assert.match(limitNotice("OpenAI", null).body, /credit ran out, or its account reached its spending limit/);
  assert.match(limitTitle("OpenAI"), /the OpenAI API key has no usage left/);
  assert.match(limitNotice("Claude", "9am").heading, /your Claude plan hit its limit/);
});

test("a dead prompt to connect the checking AI gives way to the review when it starts", async () => {
  const { connectCheckBody } = await import("../dist/connect.js");
  const prompt = connectCheckBody("codex", "claude", { url: "https://auth.openai.com/d", code: "AAAA-BBBB" });
  const writes = [];
  const api = {
    list: async (path) => (path.startsWith("issues/") ? [{ id: 5, user: { login: "mergelight-ai[bot]", type: "Bot" }, author_association: "NONE", body: prompt }] : []),
    viewer: async () => null,
    write: async (method, path, body) => writes.push({ method, path, body }),
  };
  // Another run's prompt may still be waiting: it stays.
  await startSummary(api, 7, { reviewer: { name: "claude", model: "opus" } }, "ZZZZ-ZZZZ");
  assert.equal(writes.length, 0);
  await startSummary(api, 7, { reviewer: { name: "claude", model: "opus" } }, "AAAA-BBBB");
  assert.equal(writes.length, 1);
  assert.match(writes[0].body.body, /Mergelight: Reviewing/);
  assert.doesNotMatch(writes[0].body.body, /AAAA-BBBB/);
});

test("a login held back on purpose isn't called one that didn't work", () => {
  const notice = heldLoginNotice("GitHub couldn't say whose it is. Nothing is wrong with the login: run the Mergelight job again.");
  assert.equal(notice.heading, "⚠️ Mergelight: the ChatGPT login was held back");
  assert.doesNotMatch(notice.heading, /didn't work/);
  assert.match(notice.body, /Nothing is wrong with the login/);
  assert.equal(checkHeldTitle, "Couldn't review this pull request: the ChatGPT login was held back");
  assert.ok(isFailedCheckTitle(checkHeldTitle), "a later run still knows this check as one that couldn't review");
});

test("checkTitle adds a subtle update suffix only when a pinned repo is at least two releases behind", () => {
  const green = { light: "green", findings: [] };
  assert.equal(checkTitle(green, 0, null), "🟢 Safe to merge: Nothing worth fixing");
  assert.equal(checkTitle(green, 0, { tag: "v0.1.30", behind: 1 }), "🟢 Safe to merge: Nothing worth fixing");
  assert.equal(checkTitle(green, 0, { tag: "v0.1.31", behind: 2 }), "🟢 Safe to merge: Nothing worth fixing · v0.1.31 available");
  const yellow = { light: "yellow", findings: [{ class: "risk", severity: "minor", tier: "decision" }] };
  const yTitle = checkTitle(yellow, 0, { tag: "v0.1.31", behind: 3 });
  assert.equal(yTitle, "🟡 Needs a human: 1 for you to decide · v0.1.31 available");
  assert.ok(isYellowCheck({ conclusion: "neutral", output: { title: yTitle } }));
  assert.ok(!isFailedCheckTitle(yTitle));
});
