// A later review round reads only what changed since the latest review. Run with: npm test (builds first)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildHunterPrompt, buildSweepPrompt, buildVerifierPrompt } from "../dist/prompt.js";
import { summaryBody } from "../dist/publish/markdown.js";
import { nextState } from "../dist/publish/state.js";
import { changedSince, followUpFor, movedForward, planFollowUp, undoneSince, withCarried } from "../dist/review.js";

const finding = (over = {}) => ({
  id: "aaaaaaaaaa",
  tier: "list",
  class: "risk",
  severity: "major",
  title: "Title",
  file: "src/a.ts",
  line: 12,
  end_line: 14,
  how_it_happens: "How.",
  likelihood: "plausible",
  security: false,
  what_breaks: "Breaks.",
  fix: "Fix.",
  fix_cost: "small",
  recommendation: "fix",
  verdict: "Fix it.",
  confidence: "high",
  rank: null,
  ...over,
});

/** The open findings of a state written by a review with these findings. */
const openOf = (findings) => nextState(null, findings, "a".repeat(40), "yellow", new Map()).findings;
/** A finding the checker said to leave: it doesn't hold the merge, so a later round can carry it over. */
const minor = (over = {}) => finding({ tier: "hardening", recommendation: "leave", ...over });
const prior = (f, over = {}) => ({ id: f.id, title: f.title, file: f.file, line: f.line, end_line: f.end_line, how: f.how_it_happens, ...over });

test("a finding that doesn't hold the merge, in a file that didn't change, is carried over exactly as it was", () => {
  const kept = minor();
  const { focus, carried, recheck } = planFollowUp(new Set(["src/b.ts"]), ["src/a.ts", "src/b.ts"], [prior(kept)], openOf([kept]), 2, false);
  assert.deepEqual(focus, ["src/b.ts"]);
  assert.deepEqual(recheck, []);
  assert.equal(carried.length, 1);
  assert.deepEqual(carried[0], kept, "the same finding as the round that found it, field for field");
});

test("a finding that holds the merge is checked again in every round, since it may have been fixed in another file", () => {
  const holds = finding({ class: "bug" });
  const { carried, recheck } = planFollowUp(new Set(["src/b.ts"]), ["src/a.ts", "src/b.ts"], [prior(holds)], openOf([holds]), 2, false);
  assert.deepEqual(carried, []);
  assert.deepEqual(recheck.map((p) => p.id), [holds.id]);
});

test("a finding that holds the merge, past the earlier findings the checker is given, is kept as it was rather than dropped", () => {
  const holds = finding({ class: "bug" });
  const { carried, recheck } = planFollowUp(new Set(), ["src/a.ts"], [], openOf([holds]), 2, false);
  assert.deepEqual([carried.map((f) => f.id), recheck], [[holds.id], []]);
});

test("a finding in a changed file, or one the team said something about, is checked again", () => {
  const inChanged = minor({ id: "1111111111", file: "src/b.ts" });
  const marked = minor({ id: "2222222222" });
  const replied = minor({ id: "3333333333", file: "./src/c.ts" });
  const previous = [prior(inChanged), prior(marked, { handled: { as: "fixed", note: null, by: "ada", sha: null, from: "mark" } }), prior(replied, { handled: { as: "wont_fix", note: "On purpose.", by: "ada", sha: null, from: "reply" } })];
  const { carried, recheck } = planFollowUp(new Set(["src/b.ts"]), ["src/a.ts", "src/b.ts", "src/c.ts"], previous, openOf([inChanged, marked, replied]), 2, false);
  assert.deepEqual(carried, []);
  assert.deepEqual(recheck.map((p) => p.id), ["1111111111", "2222222222", "3333333333"]);
});

test("a path written as ./src/b.ts counts as the changed file src/b.ts", () => {
  const f = minor({ file: "./src/b.ts" });
  const { carried, recheck } = planFollowUp(new Set(["src/b.ts"]), ["src/b.ts"], [prior(f)], openOf([f]), 2, false);
  assert.deepEqual(carried, []);
  assert.equal(recheck.length, 1);
});

test("after the team's comments every earlier finding is checked again, since a comment can be about any of them", () => {
  const f = minor();
  const { carried, recheck } = planFollowUp(new Set(), ["src/a.ts"], [prior(f)], openOf([f]), 2, true);
  assert.deepEqual(carried, []);
  assert.equal(recheck.length, 1);
  // One past the earlier findings the checker is given can't be checked: it is kept, not dropped.
  const past = finding({ class: "bug", id: "7777777777" });
  assert.deepEqual(planFollowUp(new Set(), ["src/a.ts"], [prior(f)], openOf([f, past]), 2, true).carried.map((c) => c.id), ["7777777777"]);
});

test("after a comment, a gone finding is checked again too, since the comment may ask for it back", () => {
  const gone = prior(finding({ id: "4444444444" }));
  assert.deepEqual(planFollowUp(new Set(), ["src/a.ts"], [gone], [], 2, true).recheck.map((p) => p.id), ["4444444444"]);
});

test("a finding that was gone stays gone while its file doesn't change, and is checked again when it does", () => {
  const gone = prior(finding({ id: "4444444444", file: "src/a.ts" }));
  const goneInChanged = prior(finding({ id: "5555555555", file: "src/b.ts" }));
  const { recheck } = planFollowUp(new Set(["src/b.ts"]), ["src/a.ts", "src/b.ts"], [gone, goneInChanged], [], 2, false);
  assert.deepEqual(recheck.map((p) => p.id), ["5555555555"]);
});

test("a finding the state doesn't hold in full, as from before this change, is checked again rather than guessed", () => {
  const f = minor();
  const [old] = openOf([f]);
  delete old.recommendation;
  delete old.confidence;
  const { carried, recheck } = planFollowUp(new Set(), ["src/a.ts"], [prior(f)], [old], 2, false);
  assert.deepEqual(carried, []);
  assert.equal(recheck.length, 1);
});

test("a carried finding is placed for this round, so the loop breaker leaves it alone from round 4 on like any other", () => {
  const f = finding({ likelihood: "plausible", class: "risk" });
  const { carried } = planFollowUp(new Set(), ["src/a.ts"], [prior(f)], openOf([f]), 4, false);
  assert.equal(carried[0].tier, "hardening");
  assert.equal(carried[0].left_alone, "late");
  const bug = finding({ class: "bug", id: "6666666666" });
  const late = planFollowUp(new Set(), ["src/a.ts"], [prior(bug)], openOf([bug]), 4, false);
  assert.deepEqual([late.carried.length, late.recheck.map((p) => p.id)], [0, ["6666666666"]], "a major bug still holds the merge, so it is checked again");
});

test("only the pull request's own files are reviewed: a file main changed, merged into the branch, is not", () => {
  const { focus } = planFollowUp(new Set(["src/b.ts", "other/from-main.ts"]), ["src/a.ts", "src/b.ts"], [], [], 2, false);
  assert.deepEqual(focus, ["src/b.ts"]);
});

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-follow-up-"));
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  return { dir, git, commit(files, message) {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  } };
}

test("what changed since the latest review comes from git, and a force-push that drops that commit means a full review", async () => {
  const { dir, git, commit } = repo();
  try {
    const first = commit({ "a.ts": "1\n", "b.ts": "1\n" }, "one");
    const second = commit({ "b.ts": "2\n", "c.ts": "new\n" }, "two");
    assert.deepEqual(await changedSince(dir, first, first), new Set(), "the same commit, as for a comment: nothing changed");
    assert.deepEqual(await changedSince(dir, first, second), new Set(["b.ts", "c.ts"]));
    git("mv", "a.ts", "renamed.ts");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "rename");
    const third = git("rev-parse", "HEAD");
    assert.deepEqual(await changedSince(dir, second, third), new Set(["a.ts", "renamed.ts"]), "a rename counts under both names");
    // A force-push: the reviewed commit is no longer part of the branch.
    git("checkout", "-q", "--detach", first);
    const rewritten = commit({ "a.ts": "rewritten\n" }, "rewritten");
    assert.equal(await changedSince(dir, second, rewritten), null);
    assert.equal(await changedSince(dir, "0".repeat(40), rewritten), null, "a commit git doesn't have");
    assert.equal(await changedSince(dir, "--output=/tmp/x", rewritten), null, "only ever a commit id");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a push that puts a file back to its base version, or deletes a file the pull request added, counts as undone", async () => {
  const { dir, git, commit } = repo();
  try {
    const base = commit({ "a.ts": "base\n", "keep.ts": "1\n" }, "base");
    const reviewed = commit({ "a.ts": "changed\n", "added.ts": "new\n", "keep.ts": "2\n" }, "pr");
    const touchedAt = (head) => git("diff", "--name-only", `${base}...${head}`).split("\n").filter(Boolean);
    const check = async (head) => undoneSince(dir, base, reviewed, await changedSince(dir, reviewed, head), touchedAt(head));
    const normal = commit({ "keep.ts": "3\n" }, "normal push");
    assert.equal(await check(normal), false);
    const reverted = commit({ "a.ts": "base\n" }, "revert a.ts");
    assert.equal(await check(reverted), true);
    git("checkout", "-q", "--detach", normal);
    git("rm", "-q", "added.ts");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "delete added.ts");
    assert.equal(await check(git("rev-parse", "HEAD")), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("each round saves the merge base it read and whether a reviewer failed, so the next round knows when to read everything", () => {
  const one = nextState(null, [], "a".repeat(40), "green", new Map(), new Date(), [], [], { base: "b".repeat(40), partial: true });
  assert.deepEqual({ base: one.rounds[0].base, partial: one.rounds[0].partial }, { base: "b".repeat(40), partial: true });
  const two = nextState(one, [], "c".repeat(40), "green", new Map(), new Date(), [], [], { base: "b".repeat(40), partial: false });
  assert.equal(two.rounds[1].partial, undefined);
});

test("merging the base branch in moves the merge base forward; moving to another base branch doesn't", async () => {
  const { dir, git, commit } = repo();
  try {
    const root = commit({ "a.ts": "1\n" }, "root");
    const later = commit({ "b.ts": "1\n" }, "main moves on");
    git("checkout", "-q", "--detach", root);
    const otherLine = commit({ "c.ts": "1\n" }, "develop");
    assert.equal(await movedForward(dir, root, root), true);
    assert.equal(await movedForward(dir, root, later), true, "main merged into the branch");
    assert.equal(await movedForward(dir, otherLine, later), false, "moved from develop to main");
    assert.equal(await movedForward(dir, "not a commit", later), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const input = {
  pr: { owner: "acme", repo: "widgets", number: 1, title: "t", author: "a", baseRef: "main", body: "" },
  mergeBase: "base",
  headSha: "head",
  diffStat: "",
  diff: "",
  diffTruncated: false,
};
const followUp = {
  since: "f".repeat(40),
  files: ["src/b.ts"],
  carried: [
    { title: "Old problem", file: "src/a.ts", line: 3, class: "bug", severity: "major", holds: true },
    { title: "Old edge case", file: "src/c.ts", line: 9, class: "risk", severity: "minor", holds: false },
  ],
};

test("the hunters are told what changed since the latest review, and to follow it into code it affects", () => {
  for (const prompt of [buildHunterPrompt({ ...input, followUp }, "access"), buildSweepPrompt({ ...input, followUp }, ["src/b.ts"])]) {
    assert.match(prompt, /# What changed since the latest review/);
    assert.match(prompt, /- src\/b\.ts/);
    assert.match(prompt, /their callers/);
    assert.ok(prompt.includes(`git diff ${followUp.since} head -- <path>`));
  }
  assert.ok(!buildHunterPrompt({ ...input, followUp, tooling: "files" }, "access").includes("git diff"), "Claude has no shell to run it");
  assert.ok(!buildHunterPrompt(input, "access").includes("What changed since the latest review"));
});

test("the checker knows which earlier findings stay as they are, so it doesn't report them again and its summary counts them", () => {
  const prompt = buildVerifierPrompt({ ...input, followUp }, []);
  assert.match(prompt, /# This round/);
  assert.match(prompt, /- Old problem \(src\/a\.ts:3\): major bug, holds the merge/);
  assert.match(prompt, /- Old edge case \(src\/c\.ts:9\): minor risk, left alone, doesn't hold the merge/);
  assert.match(prompt, /count them in your summary/);
  assert.ok(!buildVerifierPrompt(input, []).includes("# This round"));
});

test("the summary's last line says when a round read only what changed", () => {
  const review = {
    pr: { owner: "o", repo: "r", number: 1, title: "t", url: "u", base_sha: "b", head_sha: "abcdef1234" },
    provider: { name: "codex", model: null },
    light: "yellow",
    summary: "Summary.",
    findings: [finding()],
    stats: { duration_ms: 61000 },
    follow_up: { since: "1234567aaaa", files: 2, carried: 1 },
  };
  const state = nextState(nextState(null, [], "sha0", "green", new Map()), review.findings, "abcdef1234", "yellow", new Map());
  const body = summaryBody({ review, state, urls: new Map() });
  assert.ok(body.includes("Round 2 · reviewed the 2 files changed since `1234567` in `abcdef1`, kept 1 earlier finding in the other files as they were, with Codex"), body.split("\n").find((l) => l.includes("Round")));
  const full = summaryBody({ review: { ...review, follow_up: undefined }, state, urls: new Map() });
  assert.ok(full.includes("Round 2 · reviewed `abcdef1` with Codex"));
  // Nothing changed, as for a comment: no reviewer ran, only the checker.
  const checked = { ...review, verifier: { name: "claude", model: "claude-opus-5-5" }, follow_up: { since: "1234567aaaa", files: 0, carried: 0 } };
  const line = summaryBody({ review: checked, state, urls: new Map() }).split("\n").find((l) => l.includes("Round 2"));
  assert.ok(line.includes("reviewed no file changed since `1234567` in `abcdef1` with Claude Opus"), line);
  assert.ok(!line.includes("Codex"), line);
});

test("once the checker picks top findings, carried findings stop being top picks, so there are never more than three", () => {
  const top = (id, rank) => finding({ id, class: "bug", rank, tier: "post" });
  const carried = [top("cccccccccc", 1), top("dddddddddd", 2)];
  const both = withCarried([top("1111111111", 1)], carried, 2);
  assert.deepEqual(both.filter((f) => f.rank).map((f) => f.id), ["1111111111"]);
  assert.ok(both.filter((f) => f.id !== "1111111111").every((f) => f.tier === "list"), "still listed as worth fixing");
  assert.deepEqual(withCarried([finding({ id: "1111111111" })], carried, 2).filter((f) => f.rank).length, 2, "no new picks: the old ones stay");
  assert.equal(withCarried([finding({ id: "cccccccccc", title: "New words" })], carried, 2).find((f) => f.id === "cccccccccc").title, "New words");
});

test("a later round follows up only on a round that read all of the pull request", () => {
  const sha = "a".repeat(40);
  const base = "b".repeat(40);
  const open = [{ id: "aaaaaaaaaa" }];
  assert.deepEqual(followUpFor({ sha, base, whole: true }, open, false), { followUp: { since: sha, base, open } });
  // v0.1.25 kept no base, and a v0.1.26 round kept one but may have followed up on a v0.1.25 round that
  // left files unread: neither is marked whole, so the next round reads everything once.
  for (const older of [{ sha }, { sha, base }]) {
    const plan = followUpFor(older, open, false);
    assert.equal(plan.followUp, undefined);
    assert.match(plan.why, /older Mergelight/);
  }
  const partial = followUpFor({ sha, base, partial: true }, open, false);
  assert.equal(partial.followUp, undefined);
  assert.match(partial.why, /reviewer failed/);
  assert.deepEqual(followUpFor({ sha, base, whole: true }, open, true), {});
  assert.deepEqual(followUpFor(undefined, [], false), {});
});

test("a round with no failed reviewer is saved as whole, so the next one can follow up on it", () => {
  const read = (partial) => ({ base: "b".repeat(40), partial, whole: !partial });
  const one = nextState(null, [], "a".repeat(40), "green", new Map(), new Date(), [], [], read(false));
  assert.equal(one.rounds[0].whole, true);
  const two = nextState(one, [], "c".repeat(40), "green", new Map(), new Date(), [], [], read(true));
  assert.deepEqual({ partial: two.rounds[1].partial, whole: two.rounds[1].whole }, { partial: true, whole: undefined });
});
