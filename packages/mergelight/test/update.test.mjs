import assert from "node:assert/strict";
import { test } from "node:test";
import { summaryBody } from "../dist/publish/markdown.js";
import { isNewer, newerVersion, parseUpdateBanner, releaseNews, rolledOut } from "../dist/update.js";

test("compares versions as numbers", () => {
  assert.equal(isNewer("v0.2.0", "0.1.0"), true);
  assert.equal(isNewer("v0.10.0", "0.9.0"), true, "not as text");
  assert.equal(isNewer("v1.0.0", "0.9.9"), true);
  assert.equal(isNewer("v0.1.0", "0.1.0"), false);
  assert.equal(isNewer("v0.1.0", "0.2.0"), false);
});

const notes = (...titles) => titles.map((title, i) => `* ${title} by @steelzeh in https://github.com/mergelightai/mergelight/pull/${i}`).join("\n");
const release = (tag, body = "", over = {}) => ({ tag_name: tag, body, draft: false, prerelease: false, ...over });
// @v0 points to the given release, as once its canary passed.
const tagsAt = (tag) => [{ name: "v0", commit: { sha: `c-${tag}` } }, { name: tag, commit: { sha: `c-${tag}` } }];
const latest = (tag, body) => ({ get: async () => [release(tag, body)], list: async () => tagsAt(tag) });

const PINNED = "a".repeat(40);

test("a moving tag gets each release by itself, so only a pinned commit hears about one", async () => {
  assert.equal(await newerVersion(latest("v0.2.0"), "0.1.0", "v0"), null);
  assert.equal(await newerVersion(latest("v0.2.0"), "0.1.0", "my-branch"), null);
  assert.equal(await newerVersion(latest("v0.2.0"), "0.1.0", ""), null);
});

test("only speaks up when there's something newer", async () => {
  assert.deepEqual(await newerVersion(latest("v0.2.0"), "0.1.0", PINNED), { tag: "v0.2.0", current: "v0.1.0", behind: 1, news: [] });
  assert.equal(await newerVersion(latest("v0.1.0"), "0.1.0", PINNED), null);
});

test("a failed lookup never gets in the way of a review", async () => {
  assert.equal(await newerVersion({ get: async () => { throw new Error("rate limited"); }, list: async () => [] }, "0.1.0", PINNED), null);
});

const review = {
  pr: { head_sha: "abcdef1234" },
  summary: "Looks fine.",
  light: "green",
  findings: [],
  provider: { name: "codex", model: null },
  verifier: null,
  stats: { duration_ms: 1000 },
};
const input = { review, state: { v: 1, round: 1, findings: [] }, urls: new Map() };

test("collects the news from every release since this one, newest first, without version bumps or drafts", async () => {
  const api = { list: async () => tagsAt("v0.3.0"), get: async () => [
    release("v0.3.0", notes("Newest thing", "Release v0.3.0")),
    release("v0.4.0", "", { draft: true }),
    release("v0.5.0-rc", notes("Not out yet"), { prerelease: true }),
    release("v0.2.0", notes("Older thing")),
    release("v0.1.0", notes("Already have this")),
  ] };
  assert.deepEqual(await newerVersion(api, "0.1.0", PINNED), { tag: "v0.3.0", current: "v0.1.0", behind: 2, news: ["Newest thing", "Older thing"] });
});

test("reads only the change lines of release notes", () => {
  assert.deepEqual(releaseNews("To pin:\n\n## What's Changed\n" + notes("A change", "Release v1.0.0") + "\n\n**Full Changelog**: https://x"), ["A change"]);
});

test("the update banner is the first thing in the comment, and says what's new", () => {
  assert.doesNotMatch(summaryBody(input), /missing out/);
  const body = summaryBody({ ...input, update: { tag: "v0.2.0", current: "v0.1.0", news: ["Approves green reviews"] } }, false);
  assert.ok(body.indexOf("[!IMPORTANT]") < body.indexOf("### "), body);
  assert.match(body, /You're missing out: Mergelight v0\.2\.0 is out, and this repo is on v0\.1\.0\./);
  assert.match(body, /> - Approves green reviews/);
  assert.match(body, /\[Update now\]\(https:\/\/mergelight\.dev\/setup\/\)/);
});

test("a long list is cut short, and no news still shows the banner", () => {
  const body = summaryBody({ ...input, update: { tag: "v0.2.0", current: "v0.1.0", news: ["1", "2", "3", "4", "5", "6"] } }, false);
  assert.match(body, /> - 4\n> - and 2 more/);
  const plain = summaryBody({ ...input, update: { tag: "v0.2.0", current: "v0.1.0", news: [] } }, false);
  assert.match(plain, /missing out/);
  assert.doesNotMatch(plain, /> - /);
});

test("a release still in its canary isn't offered: only up to the version @v0 points to", async () => {
  const releases = [release("v0.3.0", notes("Still being tried")), release("v0.2.0", notes("Cleared"))];
  const tags = [{ name: "v0.3.0", commit: { sha: "c3" } }, { name: "v0", commit: { sha: "c2" } }, { name: "v0.2.0", commit: { sha: "c2" } }];
  const api = { get: async () => releases, list: async () => tags };
  assert.deepEqual(await newerVersion(api, "0.1.0", PINNED), { tag: "v0.2.0", current: "v0.1.0", behind: 1, news: ["Cleared"] });
  assert.equal(await newerVersion(api, "0.2.0", PINNED), null, "on the cleared one: nothing to offer yet");
  // Without @v0, or with nothing at its commit, it can't be told: no hint.
  assert.equal(rolledOut([{ name: "v0.2.0", commit: { sha: "c2" } }]), null);
  assert.equal(rolledOut([{ name: "v0", commit: { sha: "c9" } }, { name: "v0.2.0", commit: { sha: "c2" } }]), null);
  // Two versions at one commit: the newer one.
  assert.equal(rolledOut([{ name: "v0", commit: { sha: "c" } }, { name: "v0.1.9", commit: { sha: "c" } }, { name: "v0.1.10", commit: { sha: "c" } }]), "v0.1.10");
});

test("parseUpdateBanner reads the update notice from older summary comments", () => {
  const body = summaryBody({ ...input, update: { tag: "v0.2.0", current: "v0.1.0", behind: 1, news: ["A change"] } }, false);
  assert.deepEqual(parseUpdateBanner(body), { current: "v0.1.0", latest: "v0.2.0" });
  assert.equal(parseUpdateBanner(summaryBody(input, false)), null);
});
