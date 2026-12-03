// The review knows that an update of Mergelight runs on its own pull request, and which Mergelight versions are releases. Run with: npm test (builds first)
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { mergelightPins } from "../dist/action-source.js";
import { buildHunterPrompt, buildSweepPrompt, buildVerifierPrompt } from "../dist/prompt.js";

const RELEASE = "07c87e3ddb1c748f1675f1f07feba5c61b83cc5a";
const releases = new Map([
  ["v0", "v0"],
  ["v0.1.27", "v0.1.27"],
  [RELEASE, "v0.1.27"],
]);

function checkout(workflow) {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-pins-"));
  mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
  writeFileSync(join(dir, ".github", "workflows", "mergelight.yml"), workflow);
  return dir;
}

test("each Mergelight version a changed workflow runs is checked against its release tags", () => {
  const fake = "a".repeat(40);
  const dir = checkout(`jobs:
  review:
    steps:
      - uses: mergelightai/mergelight@${RELEASE} # v0.1.27
      - uses: mergelightai/mergelight@v0
      - uses: mergelightai/mergelight@${fake} # v0.1.27
      - uses: acme/tool@v1
`);
  const path = [".github/workflows/mergelight.yml"];
  assert.deepEqual(mergelightPins(dir, path, releases), [
    { uses: `mergelightai/mergelight@${RELEASE}`, release: "v0.1.27" },
    { uses: "mergelightai/mergelight@v0", release: "v0" },
    { uses: `mergelightai/mergelight@${fake}`, release: null },
  ]);
  assert.deepEqual(mergelightPins(dir, path, null), [], "without the tags, the review says nothing about the version");
  assert.deepEqual(mergelightPins(dir, ["src/app.ts"], releases), [], "only changed workflow files count");
});

const input = {
  pr: { owner: "acme", repo: "widgets", number: 1, title: "t", author: "a", baseRef: "main", body: "" },
  mergeBase: "base",
  headSha: "head",
  diffStat: "",
  diff: "",
  diffTruncated: false,
  mergelightAction: true,
};
const everyPrompt = (i) => ["access", "data", "behavior", "supply"].map((f) => buildHunterPrompt(i, f)).concat(buildSweepPrompt(i, ["a.ts"]), buildVerifierPrompt(i, []));

test("every reviewer and the checker learn that a Mergelight update runs on its own pull request, and why no step can stop that", () => {
  for (const prompt of everyPrompt(input)) {
    assert.match(prompt, /A pull request that changes a workflow runs its own version of it/);
    assert.match(prompt, /the same pull request could remove that line/);
    assert.match(prompt, /once merged, the same version gets the same logins on every pull request/);
  }
  assert.doesNotMatch(buildHunterPrompt({ ...input, mergelightAction: false }, "supply"), /runs its own version of it/);
});

test("every reviewer and the checker learn which version is a release, and to report one that isn't", () => {
  const pins = [
    { uses: `mergelightai/mergelight@${RELEASE}`, release: "v0.1.27" },
    { uses: `mergelightai/mergelight@${"b".repeat(40)}`, release: null },
  ];
  for (const prompt of everyPrompt({ ...input, mergelightPins: pins })) {
    assert.match(prompt, /# The Mergelight versions this pull request runs/);
    assert.ok(prompt.includes(`\`mergelightai/mergelight@${RELEASE}\` is Mergelight's release v0.1.27, checked against Mergelight's release tags.`));
    assert.ok(prompt.includes(`\`mergelightai/mergelight@${"b".repeat(40)}\` is not one of Mergelight's release tags. Report it`));
  }
  assert.doesNotMatch(buildHunterPrompt(input, "supply"), /The Mergelight versions this pull request runs/);
});

test("the facts don't say fork pull requests never get secrets: a repository can turn that on", () => {
  const prompt = buildVerifierPrompt(input, []);
  assert.match(prompt, /By default GitHub gives pull requests from forks no secrets, but a repository can change that/);
  assert.doesNotMatch(prompt, /pull requests from forks get no secrets/);
});
