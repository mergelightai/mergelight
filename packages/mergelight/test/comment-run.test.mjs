import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Stands in for gh: pull request 1 comes from a fork, and everyone can push.
const FAKE_GH = `#!/usr/bin/env node
const args = process.argv.slice(2);
require("node:fs").appendFileSync(process.env.FAKE_GH_CALLS, args.join(" ") + "\\n");
const answer = (value) => console.log(JSON.stringify(value));
if (args.some((a) => a.endsWith("/pulls/1"))) {
  answer({
    number: 1, title: "t", body: "", html_url: "u", user: { login: "stranger" }, state: "open",
    base: { ref: "main", sha: "b", repo: { id: 1, default_branch: "main" } },
    head: { ref: "x", sha: "abcdef1234", repo: { id: 2, full_name: "stranger/r" } },
  });
} else if (args.some((a) => a.includes("/permission"))) answer({ permission: "write" });
else answer({ id: 1 });
`;

function runCli(t, env) {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "gh"), FAKE_GH);
  chmodSync(join(dir, "gh"), 0o755);
  const calls = join(dir, "calls");
  writeFileSync(calls, "");
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("../dist/cli.js", import.meta.url)), "review", "o/r#1", "--post"], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_GH_CALLS: calls, MERGELIGHT_COMMENT_BODY: "", ...env },
  });
  return { ...result, calls: readFileSync(calls, "utf8") };
}

// The review prompt tells reviewers that a comment on a fork's pull request starts no review, so it must hold
// for every run a comment started, also one whose text can't be the team's answer.
test("a comment on a fork's pull request starts no review, whatever the comment says", (t) => {
  for (const body of ["@mergelight-ai Fixed it.", ""]) {
    const run = runCli(t, { MERGELIGHT_COMMENT_BY: "maintainer", MERGELIGHT_COMMENT_BODY: body });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout + run.stderr, /comes from the fork stranger\/r, so a comment on it starts no review/, JSON.stringify(body));
    assert.doesNotMatch(run.calls, /check-runs|git\/|contents/, "nothing was started or read past the pull request");
  }
});
