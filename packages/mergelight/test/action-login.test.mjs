import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const action = readFileSync(join(root, "action.yml"), "utf8");

/** The shell script of one step in action.yml, so the tests run what really ships. */
function stepScript(name) {
  const start = action.indexOf(`- name: ${name}\n`);
  assert.notEqual(start, -1, name);
  const lines = action.slice(start).split("\n");
  const from = lines.findIndex((l) => l.trim() === "run: |") + 1;
  const indent = lines[from].match(/^ */)[0].length;
  const body = [];
  for (const line of lines.slice(from)) {
    if (line.trim() && line.match(/^ */)[0].length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
}

/** Runs the login step. A stand-in for gh records any call, because the step should need none. */
function login({ event, authJson = "", apiKey = "", headRepo = "", actor = "someone", run }) {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-action-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const asked = join(dir, "gh-asked");
  const stub = (name, body) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  stub("gh", `echo "$*" >> "${asked}"`);
  stub("codex", "cat > /dev/null");
  const envFile = join(dir, "env");
  writeFileSync(envFile, "");
  const r = spawnSync("bash", ["-c", stepScript("Log in to Codex")], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      RUNNER_TEMP: dir,
      GITHUB_ENV: envFile,
      GITHUB_EVENT_NAME: event,
      GITHUB_REPOSITORY: "acme/widgets",
      GITHUB_ACTOR: actor,
      HEAD_REPO: headRepo,
      AUTH_JSON: authJson,
      API_KEY: apiKey,
      ...(run ? { RUN: run } : {}),
    },
  });
  const env = Object.fromEntries(readFileSync(envFile, "utf8").trim().split("\n").filter(Boolean).map((l) => l.split("=")));
  return { code: r.status, out: r.stdout, env, askedGh: existsSync(asked), saved: existsSync(join(dir, "codex-home", "auth.json")) };
}

test("the jobs step never starts a sign-in: with no login it skips, and the review connects one", () => {
  const r = login({ event: "pull_request", headRepo: "acme/widgets", run: "jobs" });
  assert.equal(r.code, 0);
  assert.equal(r.env.MERGELIGHT_NO_LOGIN, "1");
  assert.notEqual(r.env.MERGELIGHT_CONNECT, "1");
  assert.match(r.out, /Skipping the jobs: there's no AI login yet/);
  assert.equal(login({ event: "pull_request", headRepo: "acme/widgets", run: "review" }).env.MERGELIGHT_CONNECT, "1", "the review still connects");
});

test("the refresh job with no login has nothing to do, and doesn't fail", () => {
  for (const event of ["schedule", "workflow_dispatch"]) {
    const r = login({ event });
    assert.equal(r.code, 0, event);
    assert.equal(r.env.MERGELIGHT_NO_LOGIN, "1");
    assert.match(r.out, /nothing to keep fresh/);
  }
});

test("a pull request with no login connects, on any repository, without asking GitHub what kind it is", () => {
  const r = login({ event: "pull_request", headRepo: "acme/widgets" });
  assert.equal(r.code, 0);
  assert.equal(r.env.MERGELIGHT_CONNECT, "1");
  assert.equal(r.askedGh, false);
  assert.doesNotMatch(action, /REPO_PRIVATE|private repositories only/);
});

test("a ChatGPT login is used on every event", () => {
  for (const event of ["pull_request", "schedule", "workflow_dispatch"]) {
    const r = login({ event, authJson: "{}" });
    assert.equal(r.code, 0, event);
    assert.equal(r.env.MERGELIGHT_CHATGPT, "1");
    assert.equal(r.saved, true);
  }
});

test("a pull request from a fork or from Dependabot never starts a sign-in", () => {
  for (const event of ["pull_request", "pull_request_target"]) {
    const fork = login({ event, headRepo: "stranger/widgets" });
    assert.equal(fork.code, 0);
    assert.equal(fork.env.MERGELIGHT_CONNECT, "0");
    assert.equal(fork.env.MERGELIGHT_NO_LOGIN, "1");
    assert.match(fork.out, /forks no secrets/);
  }
  const bot = login({ event: "pull_request", headRepo: "acme/widgets", actor: "dependabot[bot]" });
  assert.equal(bot.env.MERGELIGHT_CONNECT, "0");
  assert.equal(bot.env.MERGELIGHT_NO_LOGIN, "1");
});

test("a fork's pull request is still reviewed when the workflow gives it a login", () => {
  const r = login({ event: "pull_request_target", headRepo: "stranger/widgets", authJson: "{}" });
  assert.equal(r.env.MERGELIGHT_CHATGPT, "1");
  assert.notEqual(r.env.MERGELIGHT_NO_LOGIN, "1");
});

test("the Codex login never clears the choice step's skip, which a Claude reviewer with no login sets", () => {
  // A fork's pull request with Claude to review and Codex to check, and no secrets: the choice step skips.
  const skip = choose({ wanted: "claude", checker: "codex", headRepo: "stranger/widgets" });
  assert.equal(skip.env.MERGELIGHT_NO_LOGIN, "1");
  assert.doesNotMatch(stepScript("Log in to Codex"), /MERGELIGHT_NO_LOGIN=0/);
});

test("the refresh and its save come before the review", () => {
  assert.ok(action.indexOf("- name: Refresh the Codex login if it's due") < action.indexOf("- name: Review\n"));
  assert.match(stepScript("Log in to Codex"), /MERGELIGHT_LOGIN_LOST=0/, "nothing carries over from an earlier run in the job");
  assert.match(stepScript("Log in to Codex"), /MERGELIGHT_LOGIN_NOTE=\n|MERGELIGHT_LOGIN_NOTE="/);
  // When the run got the login, ten minutes early: a secret saved after that isn't the one this run has.
  assert.match(stepScript("Log in to Codex"), /MERGELIGHT_LOGIN_READ_AT=\$\(\( \$\(date -u \+%s\) - 600 \)\)/);
  assert.match(stepScript("Choose who reviews and who checks"), /MERGELIGHT_LOGIN_NOTE="/);
  assert.doesNotMatch(action, /Reply with the single word OK/, "the job no longer spends plan quota on a model call");
});

function choose({ wanted = "", checker = "", model = "", verifyModel = "", effort = "", dashProvider = "", dashChecker = "", dashModel = "", dashVerifyModel = "", dashEffort = "", claude = "", codex = "", codexChatgpt = "", antigravity = "", jobsResult = "", run = "", event = "pull_request", headRepo = "acme/widgets", actor = "someone", visibility = "private", permission = null }) {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-choose-"));
  const envFile = join(dir, "env");
  writeFileSync(envFile, "");
  // GitHub's answer about the person who commented, when a test gives one.
  const bin = join(dir, "bin");
  mkdirSync(bin);
  if (permission !== null) writeFileSync(join(bin, "gh"), `#!/usr/bin/env bash\necho "$*" > "${dir}/asked"\necho ${permission}\n`);
  else writeFileSync(join(bin, "gh"), "#!/usr/bin/env bash\nexit 1\n");
  chmodSync(join(bin, "gh"), 0o755);
  const r = spawnSync("bash", ["-c", stepScript("Choose who reviews and who checks")], {
    encoding: "utf8",
    env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_ENV: envFile, WANTED: wanted, WANTED_CHECKER: checker, WANTED_MODEL: model, WANTED_VERIFY_MODEL: verifyModel, WANTED_EFFORT: effort, DASHBOARD_PROVIDER: dashProvider, DASHBOARD_CHECKER: dashChecker, DASHBOARD_MODEL: dashModel, DASHBOARD_VERIFY_MODEL: dashVerifyModel, DASHBOARD_EFFORT: dashEffort, HAS_CLAUDE: claude, HAS_CODEX: codex, HAS_CODEX_CHATGPT: codexChatgpt, HAS_ANTIGRAVITY: antigravity, JOBS_RESULT: jobsResult, RUN: run, GITHUB_EVENT_NAME: event, GITHUB_REPOSITORY: "acme/widgets", GITHUB_ACTOR: actor, HEAD_REPO: headRepo, VISIBILITY: visibility, COMMENT_BY: event === "issue_comment" ? "reader" : "" },
  });
  const env = Object.fromEntries(readFileSync(envFile, "utf8").trim().split("\n").filter(Boolean).map((l) => l.split("=")));
  return { code: r.status, out: r.stdout, env };
}

test("a repository with only a Claude login reviews with Claude, and nothing from an earlier run carries over", () => {
  const r = choose({ claude: "1" });
  assert.equal(r.code, 0);
  assert.equal(r.env.MERGELIGHT_PROVIDER, "claude");
  assert.equal(r.env.MERGELIGHT_CONNECT, "0");
  assert.equal(r.env.MERGELIGHT_NO_LOGIN, "0");
});

test("Codex stays the choice when it has a login, or when there's no login at all", () => {
  assert.equal(choose({ codex: "1" }).env.MERGELIGHT_PROVIDER, "codex");
  assert.equal(choose({ claude: "1", codex: "1" }).env.MERGELIGHT_PROVIDER, "codex", "a repository that had Codex doesn't switch by itself");
  assert.equal(choose({}).env.MERGELIGHT_PROVIDER, "codex", "no login still leads to the ChatGPT connect flow");
});

test("the provider input wins, and a wrong one says what's wrong", () => {
  assert.equal(choose({ wanted: "claude", claude: "1", codex: "1" }).env.MERGELIGHT_PROVIDER, "claude");
  // provider: claude with no Claude login: the pull request asks to connect Claude, as a missing ChatGPT
  // login does for Codex. Forks, Dependabot and other events skip the review instead of failing.
  const none = choose({ wanted: "claude", codex: "1" });
  assert.equal(none.code, 0);
  assert.equal(none.env.MERGELIGHT_PROVIDER, "claude");
  assert.equal(none.env.MERGELIGHT_CONNECT_CLAUDE, "1");
  assert.equal(none.env.MERGELIGHT_NO_LOGIN, "0");
  assert.equal(none.env.MERGELIGHT_CONNECT_CHECK, "", "one sign-in a run");
  assert.equal(none.env.MERGELIGHT_USES_CLAUDE, "1", "Claude Code is installed for the sign-in");
  for (const other of [{ headRepo: "stranger/widgets" }, { actor: "dependabot[bot]" }, { event: "schedule" }]) {
    const skip = choose({ wanted: "claude", codex: "1", ...other });
    assert.equal(skip.code, 0, JSON.stringify(other));
    assert.equal(skip.env.MERGELIGHT_CONNECT_CLAUDE, "0", JSON.stringify(other));
    assert.equal(skip.env.MERGELIGHT_NO_LOGIN, "1", JSON.stringify(other));
    assert.match(skip.out, /Skipping the review/);
  }
  const typo = choose({ wanted: "gemini" });
  assert.equal(typo.code, 1);
  assert.match(typo.out, /provider must be claude, codex or antigravity/);
});


test("with a login for both AIs, the one that doesn't review checks, and a value set always wins", () => {
  const both = choose({ claude: "1", codex: "1" });
  assert.equal(both.env.MERGELIGHT_PROVIDER, "codex", "adding a login never moves the reviewer");
  assert.equal(both.env.MERGELIGHT_VERIFY, "claude");
  assert.equal(both.env.MERGELIGHT_USES_CODEX, "1");
  assert.equal(both.env.MERGELIGHT_USES_CLAUDE, "1");
  const claudeReviews = choose({ wanted: "claude", claude: "1", codex: "1" });
  assert.equal(claudeReviews.env.MERGELIGHT_VERIFY, "codex", "Codex can check a Claude review");
  assert.equal(choose({ wanted: "claude", checker: "claude", claude: "1", codex: "1" }).env.MERGELIGHT_VERIFY, "claude");
  assert.equal(choose({ checker: "codex", claude: "1", codex: "1" }).env.MERGELIGHT_VERIFY, "codex");
  // One login: the reviewer checks its own findings, and only that AI is installed.
  const one = choose({ claude: "1" });
  assert.equal(one.env.MERGELIGHT_VERIFY, "claude");
  assert.equal(one.env.MERGELIGHT_VERIFY_FOLLOWS, "1");
  assert.equal(one.env.MERGELIGHT_USES_CODEX, "0");
  assert.equal(one.env.MERGELIGHT_CONNECT_CHECK, "");
  const typo = choose({ checker: "gemini", codex: "1" });
  assert.equal(typo.code, 1);
  assert.match(typo.out, /verify-with must be claude, codex or antigravity/);
});

test("a repository with only an Antigravity login reviews with Antigravity, and adding one never moves the reviewer", () => {
  const only = choose({ antigravity: "1" });
  assert.equal(only.code, 0);
  assert.equal(only.env.MERGELIGHT_PROVIDER, "antigravity");
  assert.equal(only.env.MERGELIGHT_VERIFY, "antigravity");
  assert.equal(only.env.MERGELIGHT_USES_ANTIGRAVITY, "1");
  assert.equal(only.env.MERGELIGHT_USES_CODEX, "0");
  assert.equal(only.env.MERGELIGHT_USES_CLAUDE, "0");
  assert.equal(only.env.MERGELIGHT_NO_LOGIN, "0");
  assert.equal(choose({ codex: "1", antigravity: "1" }).env.MERGELIGHT_PROVIDER, "codex");
  assert.equal(choose({ claude: "1", antigravity: "1" }).env.MERGELIGHT_PROVIDER, "claude");
  // Another AI with a login checks: Claude first, then Codex, then Antigravity.
  assert.equal(choose({ codex: "1", antigravity: "1" }).env.MERGELIGHT_VERIFY, "antigravity");
  assert.equal(choose({ claude: "1", codex: "1", antigravity: "1" }).env.MERGELIGHT_VERIFY, "claude");
  assert.equal(choose({ wanted: "antigravity", claude: "1", codex: "1", antigravity: "1" }).env.MERGELIGHT_VERIFY, "claude");
  assert.equal(choose({ wanted: "antigravity", codex: "1", antigravity: "1" }).env.MERGELIGHT_VERIFY, "codex");
});

test("Antigravity with no login skips with what to do, never asks for a sign-in, and never runs jobs", () => {
  const none = choose({ wanted: "antigravity", codex: "1" });
  assert.equal(none.code, 0);
  assert.equal(none.env.MERGELIGHT_NO_LOGIN, "1");
  assert.equal(none.env.MERGELIGHT_USES_ANTIGRAVITY, "0");
  assert.equal(none.env.MERGELIGHT_CONNECT_CLAUDE, "0");
  assert.equal(none.env.MERGELIGHT_CONNECT_CHECK, "");
  assert.match(none.out, /ANTIGRAVITY_AUTH_JSON/);
  // A checker with no login can't be connected: the reviewer checks, and the notice says how to add one.
  const checker = choose({ wanted: "codex", codex: "1", checker: "antigravity" });
  assert.equal(checker.env.MERGELIGHT_CONNECT_CHECK, "");
  assert.equal(checker.env.MERGELIGHT_USES_ANTIGRAVITY, "0");
  assert.match(checker.out, /no pull request can connect one/);
  // Antigravity reviews only because it has the one login: connecting another AI would move the reviewer.
  const moving = choose({ antigravity: "1", checker: "claude" });
  assert.equal(moving.env.MERGELIGHT_CONNECT_CHECK, "");
  assert.match(moving.out, /Set provider: antigravity/);
  assert.equal(choose({ wanted: "antigravity", antigravity: "1", checker: "claude" }).env.MERGELIGHT_CONNECT_CHECK, "claude");
  const jobs = choose({ antigravity: "1", run: "jobs" });
  assert.equal(jobs.code, 0);
  assert.equal(jobs.env.MERGELIGHT_NO_LOGIN, "1");
  assert.equal(jobs.env.MERGELIGHT_USES_ANTIGRAVITY, "0", "nothing is installed for jobs it can't run");
  assert.match(jobs.out, /Skipping the jobs: they run on Codex or Claude/);
});

test("a checker with no login is connected from the repository's own pull request, and nowhere else", () => {
  const ask = choose({ wanted: "claude", claude: "1", checker: "codex" });
  assert.equal(ask.env.MERGELIGHT_PROVIDER, "claude");
  assert.equal(ask.env.MERGELIGHT_CONNECT_CHECK, "codex");
  assert.equal(ask.env.MERGELIGHT_USES_CODEX, "1", "Codex is installed, its sandbox opened and its login asked for");
  assert.equal(ask.env.MERGELIGHT_VERIFY_FOLLOWS, "0");
  assert.equal(choose({ codex: "1", checker: "claude" }).env.MERGELIGHT_CONNECT_CHECK, "claude");
  assert.equal(choose({ wanted: "claude", claude: "1", checker: "codex", headRepo: "stranger/widgets" }).env.MERGELIGHT_CONNECT_CHECK, "", "a fork");
  assert.equal(choose({ wanted: "claude", claude: "1", checker: "codex", actor: "dependabot[bot]" }).env.MERGELIGHT_CONNECT_CHECK, "", "Dependabot");
  assert.equal(choose({ wanted: "claude", claude: "1", checker: "codex", event: "schedule" }).env.MERGELIGHT_CONNECT_CHECK, "", "not a pull request");
  // One sign-in a run: a Codex reviewer with no login connects first.
  assert.equal(choose({ checker: "claude" }).env.MERGELIGHT_CONNECT_CHECK, "");
});

test("Codex that only checks, with no login, holds nothing up", () => {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-action-check-"));
  const envFile = join(dir, "env");
  writeFileSync(envFile, "");
  for (const connectCheck of ["codex", ""]) {
    const r = spawnSync("bash", ["-c", stepScript("Log in to Codex")], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, RUNNER_TEMP: dir, GITHUB_ENV: envFile, GITHUB_EVENT_NAME: "pull_request", GITHUB_REPOSITORY: "acme/widgets", GITHUB_ACTOR: "someone", HEAD_REPO: "acme/widgets", AUTH_JSON: "", API_KEY: "", MERGELIGHT_PROVIDER: "claude", MERGELIGHT_CONNECT_CHECK: connectCheck },
    });
    assert.equal(r.status, 0, r.stderr);
    const env = Object.fromEntries(readFileSync(envFile, "utf8").trim().split("\n").filter(Boolean).map((l) => l.split("=")));
    assert.notEqual(env.MERGELIGHT_NO_LOGIN, "1", "the Claude review still runs");
    assert.equal(env.MERGELIGHT_CONNECT, "0", "no reviewer's sign-in");
    assert.equal(existsSync(join(dir, "codex-home", "config.toml")), connectCheck === "codex", connectCheck);
    rmSync(join(dir, "codex-home"), { recursive: true, force: true });
  }
});

/** Runs the review step with stand-ins for node, which prints what it was asked, and codex. */
function reviewArgs({ provider, verify, follows = "0", claudeToken = "", codexLoggedIn = false, lost = "0", usesCodex = "1", usesClaude = "1", notInstalled = "0", note = "", allFiles = "false", model = "", modelProvider = "", verifyModel = "", verifyModelProvider = "", effort = "" }) {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-review-step-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "node"), '#!/usr/bin/env bash\nshift\necho "$*"\n');
  writeFileSync(join(bin, "codex"), `#!/usr/bin/env bash\nexit ${codexLoggedIn ? 0 : 1}\n`);
  chmodSync(join(bin, "node"), 0o755);
  chmodSync(join(bin, "codex"), 0o755);
  const r = spawnSync("bash", ["-c", stepScript("Review")], {
    encoding: "utf8",
    env: { PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: dir, GITHUB_ACTION_PATH: dir, GITHUB_REPOSITORY: "acme/widgets", PR: "7", MODEL: model, VERIFY_MODEL: verifyModel, EFFORT: effort, MERGELIGHT_MODEL_PROVIDER: modelProvider, MERGELIGHT_VERIFY_MODEL_PROVIDER: verifyModelProvider, YELLOW_BLOCKS: "false", REVIEW_ALL_FILES: allFiles, AUTO_APPROVE: "true", CLAUDE_CODE_OAUTH_TOKEN: claudeToken, ANTHROPIC_API_KEY: "", MERGELIGHT_PROVIDER: provider, MERGELIGHT_VERIFY: verify, MERGELIGHT_VERIFY_FOLLOWS: follows, MERGELIGHT_LOGIN_LOST: lost, MERGELIGHT_USES_CODEX: usesCodex, MERGELIGHT_USES_CLAUDE: usesClaude, MERGELIGHT_CHECKER_NOT_INSTALLED: notInstalled, MERGELIGHT_LOGIN_NOTE: note, COMMIT: "", JOBS_RESULT: "", JOBS_COMMIT: "", JOBS_WHY: "" },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test("the review checks with the other AI when it has a login, and with the reviewer when it hasn't, saying so", () => {
  assert.match(reviewArgs({ provider: "claude", verify: "codex", claudeToken: "t", codexLoggedIn: true }), /--provider claude --verify-with codex --out/);
  const missed = reviewArgs({ provider: "claude", verify: "codex", claudeToken: "t" });
  assert.match(missed, /--provider claude --verify-with claude --out .* --verify-missed codex/);
  assert.match(reviewArgs({ provider: "claude", verify: "codex", claudeToken: "t", codexLoggedIn: true, lost: "1" }), /--verify-with claude .*--verify-missed codex/, "a lost ChatGPT login");
  assert.match(reviewArgs({ provider: "codex", verify: "claude", codexLoggedIn: true }), /--verify-with codex .*--verify-missed claude/);
  assert.match(reviewArgs({ provider: "codex", verify: "claude", claudeToken: "t", codexLoggedIn: true }), /--verify-with claude --out/);
  // A checker left to follow the reviewer follows it, also when connecting Claude made Claude the reviewer.
  const follows = reviewArgs({ provider: "claude", verify: "codex", follows: "1", claudeToken: "t" });
  assert.match(follows, /--verify-with claude --out/);
  assert.doesNotMatch(follows, /verify-missed/);
  assert.doesNotMatch(action, /VERIFY_WITH=claude/, "a Claude review is no longer always checked by Claude");
  // A Codex login the runner itself has never counts: only one this Action set up.
  assert.match(reviewArgs({ provider: "claude", verify: "codex", claudeToken: "t", codexLoggedIn: true, usesCodex: "0" }), /--verify-with claude .*--verify-missed codex/);
  assert.match(reviewArgs({ provider: "codex", verify: "claude", claudeToken: "t", codexLoggedIn: true, usesClaude: "0" }), /--verify-with codex .*--verify-missed claude/);
  assert.match(reviewArgs({ provider: "claude", verify: "codex", claudeToken: "t", usesCodex: "0", notInstalled: "1" }), /--verify-missed codex --verify-missed-why not-installed/);
  assert.match(reviewArgs({ provider: "claude", verify: "codex", claudeToken: "t", codexLoggedIn: true, lost: "1" }), /--verify-missed codex --verify-missed-why login-failed/);
  // A login the login step held back on purpose: the summary gives its reason, not that it stopped working.
  const held = reviewArgs({ provider: "claude", verify: "codex", claudeToken: "t", codexLoggedIn: true, lost: "1", note: "Why it was held back." });
  assert.match(held, /--verify-missed codex --verify-missed-why held/);
  assert.doesNotMatch(held, /login-failed/);
});

test("action.yml is valid YAML, so GitHub can load the action at all", (t) => {
  // GitHub reads action.yml only when a workflow uses the action: a broken one fails in every customer's
  // run, and in no test of this repository. Ruby's YAML parser is on GitHub's runners and on macOS.
  for (const file of ["action.yml", "push-jobs/action.yml"]) {
    const ruby = spawnSync("ruby", ["-ryaml", "-e", "YAML.load_file(ARGV[0])", join(root, file)], { encoding: "utf8" });
    if (ruby.error) return t.skip("ruby isn't installed here; the tests on GitHub check this too");
    assert.equal(ruby.status, 0, `${file}: ${ruby.stderr.split("\n")[0]}`);
  }
});

test("the push step for jobs installs no AI and is given no AI login", () => {
  const push = readFileSync(join(root, "push-jobs/action.yml"), "utf8");
  assert.doesNotMatch(push, /codex|claude|anthropic|openai|auth-json|oauth/i);
  assert.match(push, /push-jobs "\$GITHUB_REPOSITORY#\$PR" --from "\$RESULT"/);
});

test("only the Codex login this Action set up is ever saved", () => {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-save-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const asked = join(dir, "gh-asked");
  writeFileSync(join(bin, "gh"), `#!/usr/bin/env bash\necho "$*" >> "${asked}"\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const other = join(dir, "runner-own-codex");
  mkdirSync(other);
  writeFileSync(join(other, "auth.json"), "{}");
  const r = spawnSync("bash", [join(root, "packages/mergelight/scripts/save-login.sh")], {
    encoding: "utf8",
    env: { PATH: `${bin}:${process.env.PATH}`, CODEX_HOME: other, RUNNER_TEMP: dir, SECRET_NAME: "CODEX_AUTH_JSON", SECRETS_TOKEN: "t", GITHUB_REPOSITORY: "acme/widgets" },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(asked), false, "nothing was saved");
});

test("a checker is set up only when it can check, and connecting ChatGPT never moves an automatic Claude reviewer", () => {
  // Claude reviews only because it has the one login: asking for ChatGPT would make Codex review next time.
  const auto = choose({ claude: "1", checker: "codex" });
  assert.equal(auto.env.MERGELIGHT_CONNECT_CHECK, "");
  assert.match(auto.out, /Set provider: claude in the workflow/);
  assert.equal(auto.env.MERGELIGHT_USES_CODEX, "0", "nothing is installed for a checker that can't check");
  // Said in the workflow, Claude stays the reviewer, so ChatGPT is asked for.
  const said = choose({ wanted: "claude", claude: "1", checker: "codex" });
  assert.equal(said.env.MERGELIGHT_CONNECT_CHECK, "codex");
  assert.equal(said.env.MERGELIGHT_USES_CODEX, "1");
  // A fork can't ask, so the checker isn't set up either.
  assert.equal(choose({ wanted: "claude", claude: "1", checker: "codex", headRepo: "stranger/widgets" }).env.MERGELIGHT_USES_CODEX, "0");
  assert.ok(action.indexOf("- name: Refresh the Codex login again after the sign-in") > action.indexOf("- name: Connect the checker"));
});

test("a checker that can't be installed lets the reviewer check, and a reviewer that can't be installed fails", () => {
  for (const [step, provider, flag] of [["Install Codex", "claude", "MERGELIGHT_USES_CODEX"], ["Install Claude Code", "codex", "MERGELIGHT_USES_CLAUDE"]]) {
    const dir = mkdtempSync(join(tmpdir(), "mergelight-install-"));
    const bin = join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "npm"), "#!/usr/bin/env bash\nexit 1\n");
    chmodSync(join(bin, "npm"), 0o755);
    const envFile = join(dir, "env");
    writeFileSync(envFile, "");
    const script = stepScript(step).replace(/\$\{\{[^}]*\}\}/g, "1.0.0");
    const checker = spawnSync("bash", ["-c", script], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_ENV: envFile, MERGELIGHT_PROVIDER: provider, MERGELIGHT_CONNECT_CHECK: provider === "claude" ? "codex" : "claude" } });
    assert.equal(checker.status, 0, step);
    assert.match(readFileSync(envFile, "utf8"), new RegExp(`${flag}=0\\nMERGELIGHT_CHECKER_NOT_INSTALLED=1\\nMERGELIGHT_CONNECT_CHECK=\\n`), step);
    const reviewer = spawnSync("bash", ["-c", script], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_ENV: envFile, MERGELIGHT_PROVIDER: provider === "claude" ? "codex" : "claude" } });
    assert.equal(reviewer.status, 1, `${step} for the reviewer`);
  }
});

test("on a public repository no ChatGPT code is shown for a checker, and Claude's link still is", () => {
  const open = choose({ wanted: "claude", claude: "1", checker: "codex", visibility: "public" });
  assert.equal(open.env.MERGELIGHT_CONNECT_CHECK, "");
  assert.match(open.out, /anyone who can see the pull request could enter it/);
  // Only a private repository shows one: an internal one, or one that can't be told, doesn't.
  for (const visibility of ["internal", ""]) assert.equal(choose({ wanted: "claude", claude: "1", checker: "codex", visibility }).env.MERGELIGHT_CONNECT_CHECK, "", visibility);
  assert.equal(open.env.MERGELIGHT_USES_CODEX, "0");
  assert.equal(choose({ wanted: "codex", codex: "1", checker: "claude", visibility: "public" }).env.MERGELIGHT_CONNECT_CHECK, "claude", "Claude's link goes through mergelight.dev, where you sign in");
});

test("a check left running when the run ends is cancelled, so an older approval can't pass it", () => {
  const step = action.slice(action.indexOf("- name: Finish a check left running"), action.indexOf("- name: Save the refreshed Codex login"));
  assert.match(step, /conclusion=cancelled/);
  assert.match(step, /"\$status" != in_progress \] && \[ "\$status" != queued/, "only a check known to be running");
});

test("the last step finishes the connect's check too, when the review couldn't close it", () => {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-finish-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const calls = join(dir, "calls");
  // The review's own check 10 has its verdict; the connect's check 9 still runs.
  writeFileSync(join(bin, "gh"), `#!/usr/bin/env bash\necho "$*" >> "${calls}"\ncase "$*" in *check-runs/10\\ --jq*) echo completed ;; *check-runs/9\\ --jq*) echo in_progress ;; esac\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const r = spawnSync("bash", ["-c", stepScript("Finish a check left running")], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "acme/widgets", MERGELIGHT_CHECK_RUN: "10 9" } });
  assert.equal(r.status, 0, r.stderr);
  const patched = readFileSync(calls, "utf8").split("\n").filter((l) => l.includes("PATCH"));
  assert.equal(patched.length, 1);
  assert.match(patched[0], /check-runs\/9 .*conclusion=cancelled/);
});

test("a reviewer's ChatGPT login that couldn't be refreshed isn't spent waiting for the checker's sign-in", () => {
  const r = spawnSync("bash", ["-c", stepScript("Connect the checker")], { encoding: "utf8", env: { PATH: process.env.PATH, MERGELIGHT_LOGIN_SHORT: "1", MERGELIGHT_CONNECT_CHECK: "claude", MERGELIGHT_PROVIDER: "codex", GITHUB_ACTION_PATH: "/nowhere" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /::warning::.*too little time left/);
  // Nor is its used refresh token tried a second time, with no sign-in in between.
  const again = action.slice(action.indexOf("- name: Refresh the Codex login again after the sign-in"));
  assert.match(again.slice(0, again.indexOf("shell:")), /env\.MERGELIGHT_LOGIN_SHORT != '1'/);
});

test("the notice for saving a checker's login names the secret this workflow reads", () => {
  const r = spawnSync("bash", ["-c", stepScript("Choose who reviews and who checks")], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, GITHUB_ENV: join(mkdtempSync(join(tmpdir(), "mergelight-secret-")), "env"), WANTED: "claude", WANTED_CHECKER: "codex", HAS_CLAUDE: "1", HAS_CODEX: "", GITHUB_EVENT_NAME: "pull_request", GITHUB_REPOSITORY: "acme/widgets", GITHUB_ACTOR: "someone", HEAD_REPO: "acme/widgets", VISIBILITY: "public", SECRET_NAME: "TEAM_CHATGPT" },
  });
  assert.match(r.stdout, /gh secret set TEAM_CHATGPT --repo acme\/widgets < "\$d\/auth\.json"/);
  // The command as printed, run with stand-ins: a login of its own, kept in a file even where Codex would
  // use the keychain, saved, and then deleted. The person's own shell keeps its CODEX_HOME.
  const command = r.stdout.match(/never the one your own Codex uses: (.*)\. This review/)[1];
  const dir = mkdtempSync(join(tmpdir(), "mergelight-notice-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const saved = join(dir, "saved");
  const homes = join(dir, "homes");
  writeFileSync(join(bin, "codex"), `#!/usr/bin/env bash\necho "$CODEX_HOME" > "${homes}"\ngrep -q 'cli_auth_credentials_store = "file"' "$CODEX_HOME/config.toml" && echo '{"tokens":{}}' > "$CODEX_HOME/auth.json"\n`);
  writeFileSync(join(bin, "gh"), `#!/usr/bin/env bash\necho "$*" > "${saved}.args"\ncat > "${saved}"\n`);
  chmodSync(join(bin, "codex"), 0o755);
  chmodSync(join(bin, "gh"), 0o755);
  const ran = spawnSync("bash", ["-c", `${command}; echo "after=$CODEX_HOME"`], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, CODEX_HOME: "/home/me/.codex" } });
  assert.equal(readFileSync(saved, "utf8"), '{"tokens":{}}\n', "the file the login wrote is what is saved");
  assert.match(readFileSync(`${saved}.args`, "utf8"), /^secret set TEAM_CHATGPT --repo acme\/widgets/);
  const home = readFileSync(homes, "utf8").trim();
  assert.notEqual(home, "/home/me/.codex", "never the person's own Codex login");
  assert.ok(!existsSync(home), "the login's folder is deleted once it is saved");
  assert.match(ran.stdout, /after=\/home\/me\/\.codex/);
  // It says it saved the login only when the save worked, and ends with the save's status, not the cleanup's.
  assert.match(ran.stdout, /^Saved the ChatGPT login in acme\/widgets\.$/m);
  assert.equal(spawnSync("bash", ["-c", command], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}` } }).status, 0);
  writeFileSync(join(bin, "gh"), "#!/usr/bin/env bash\ncat > /dev/null\nexit 1\n");
  const refused = spawnSync("bash", ["-c", command], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}` } });
  assert.doesNotMatch(refused.stdout, /Saved the ChatGPT login/);
  assert.equal(refused.status, 1, "a refused save fails the line");
  // When no temporary folder can be made, nothing signs in, saves or removes anything.
  rmSync(homes, { force: true });
  rmSync(saved, { force: true });
  writeFileSync(join(bin, "mktemp"), "#!/usr/bin/env bash\nexit 1\n");
  writeFileSync(join(bin, "rm"), `#!/usr/bin/env bash\necho "$*" > "${dir}/removed"\n`);
  chmodSync(join(bin, "mktemp"), 0o755);
  chmodSync(join(bin, "rm"), 0o755);
  spawnSync("bash", ["-c", command], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}` } });
  assert.ok(!existsSync(homes), "codex didn't run");
  assert.ok(!existsSync(saved), "nothing was saved");
  assert.ok(!existsSync(join(dir, "removed")), "rm didn't run");
});

test("the jobs never get the Mergelight AI app's token, only the workflow's own, which can only read", () => {
  const step = action.slice(action.indexOf("- name: Get the Mergelight AI app token"), action.indexOf("shell:", action.indexOf("- name: Get the Mergelight AI app token")));
  assert.match(step, /inputs\.run != 'jobs'/);
});

test("jobs mode never turns a check green on an approval, nor refreshes the login before the jobs", () => {
  const condition = (name) => action.slice(action.indexOf(`- name: ${name}`), action.indexOf("shell:", action.indexOf(`- name: ${name}`)));
  assert.match(condition("Approve the check"), /inputs\.run != 'jobs'/);
  assert.match(condition("Refresh the Codex login if it's due"), /inputs\.run != 'jobs'/);
});

test("the jobs wait for a ChatGPT login that lasts through them and the review", () => {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-lasts-"));
  const script = stepScript("Check the login lasts through the jobs");
  const run = (hours) => {
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + hours * 3600 })).toString("base64url");
    writeFileSync(join(dir, "auth.json"), JSON.stringify({ tokens: { access_token: `h.${payload}.s` } }));
    const out = join(dir, `out-${hours}`);
    writeFileSync(out, "");
    const r = spawnSync("bash", ["-c", script], { encoding: "utf8", env: { PATH: process.env.PATH, CODEX_HOME: dir, GITHUB_ACTION_PATH: root, GITHUB_OUTPUT: out } });
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(out, "utf8");
  };
  assert.equal(run(1), "skip=true\n", "runs out within the jobs and the review");
  assert.equal(run(24), "");
  assert.ok(action.includes("steps.lasts.outputs.skip != 'true'"));
});

test("in jobs mode no second AI is set up, and a Claude reviewer with no login skips the jobs without a sign-in", () => {
  const jobs = (o) => {
    const dir = mkdtempSync(join(tmpdir(), "mergelight-choose-jobs-"));
    const envFile = join(dir, "env");
    writeFileSync(envFile, "");
    const r = spawnSync("bash", ["-c", stepScript("Choose who reviews and who checks")], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, GITHUB_ENV: envFile, RUN: "jobs", WANTED: o.wanted ?? "", WANTED_CHECKER: o.checker ?? "", HAS_CLAUDE: o.claude ?? "", HAS_CODEX: o.codex ?? "", GITHUB_EVENT_NAME: "pull_request", GITHUB_REPOSITORY: "acme/widgets", GITHUB_ACTOR: "someone", HEAD_REPO: "acme/widgets", VISIBILITY: "private" },
    });
    return { out: r.stdout, env: Object.fromEntries(readFileSync(envFile, "utf8").trim().split("\n").filter(Boolean).map((l) => l.split("="))) };
  };
  const both = jobs({ wanted: "claude", claude: "1", codex: "1" });
  assert.equal(both.env.MERGELIGHT_VERIFY, "claude");
  assert.equal(both.env.MERGELIGHT_USES_CODEX, "0");
  const none = jobs({ wanted: "claude", codex: "1" });
  assert.equal(none.env.MERGELIGHT_CONNECT_CLAUDE, "0");
  assert.equal(none.env.MERGELIGHT_NO_LOGIN, "1");
  assert.match(none.out, /Skipping the jobs: there's no Claude login yet/);
});

test("a comment that mentions Mergelight reviews again, in a group of its own, and never for a bot", () => {
  for (const name of ["mergelight.yml", "mergelight-jobs.yml"]) {
    const workflow = readFileSync(join(root, "examples", name), "utf8");
    assert.equal(readFileSync(join(root, "packages", "mergelight", "templates", name), "utf8"), workflow, `setup writes the same ${name}`);
    assert.match(workflow, /\n  issue_comment:\n    types: \[created\]\n/, name);
    assert.match(workflow, /github\.event\.issue\.pull_request &&\n\s+contains\(github\.event\.comment\.body, '@mergelight-ai'\) &&\n\s+github\.event\.comment\.user\.type != 'Bot'/, name);
    // Every comment gets a concurrency group of its own: one that doesn't mention Mergelight cancels nothing.
    assert.match(workflow, /github\.event_name == 'issue_comment' && format\('-comment-\{0\}', github\.event\.comment\.id\)/, name);
  }
  // The jobs never run for a comment.
  assert.match(readFileSync(join(root, "examples", "mergelight-jobs.yml"), "utf8"), /run-jobs:[\s\S]*?if: >\n\s+github\.event_name == 'pull_request' &&/);
  // The Action passes the comment on only for a comment, and a comment never connects a login.
  const review = action.slice(action.indexOf("    - name: Review\n"), action.indexOf("      run: |", action.indexOf("    - name: Review\n")));
  assert.match(review, /github\.event_name == 'issue_comment'\) && env\.MERGELIGHT_NO_LOGIN != '1'/);
  assert.match(review, /MERGELIGHT_COMMENT_BODY: \$\{\{ github\.event_name == 'issue_comment' && github\.event\.comment\.body \|\| '' \}\}/);
  assert.match(stepScript("Log in to Codex"), /elif \[ "\$GITHUB_EVENT_NAME" = issue_comment \]; then[\s\S]*?MERGELIGHT_NO_LOGIN=1/);
  assert.doesNotMatch(action, /github\.event\.pull_request\.number \}\}/, "the pull request's number also comes from a comment's issue");
});

test("a comment from someone who can't push starts nothing: no install, no login refresh, no review", () => {
  for (const permission of ["read", "none", ""]) {
    const r = choose({ codex: "1", claude: "1", event: "issue_comment", permission });
    assert.equal(r.code, 0);
    assert.equal(r.env.MERGELIGHT_NO_LOGIN, "1", permission);
    assert.equal(r.env.MERGELIGHT_USES_CODEX, "0");
    assert.equal(r.env.MERGELIGHT_USES_CLAUDE, "0");
    assert.match(r.out, /reader can't push to this repository/);
  }
  // GitHub not answering counts as no.
  assert.equal(choose({ codex: "1", event: "issue_comment" }).env.MERGELIGHT_NO_LOGIN, "1");
  // Someone who can push: the review goes on as for a push.
  for (const permission of ["write", "admin"]) {
    const ok = choose({ codex: "1", event: "issue_comment", permission });
    assert.equal(ok.env.MERGELIGHT_NO_LOGIN, "0", permission);
    assert.equal(ok.env.MERGELIGHT_USES_CODEX, "1");
  }
  // A push never asks.
  assert.equal(choose({ codex: "1" }).env.MERGELIGHT_NO_LOGIN, "0");
});

test("review-all-files makes every round review the whole pull request, and is off by default", () => {
  assert.doesNotMatch(reviewArgs({ provider: "codex", verify: "codex" }), /--full/);
  assert.match(reviewArgs({ provider: "codex", verify: "codex", allFiles: "true" }), /--full/);
});

test("dashboard AI settings steer who reviews, who checks, models and effort, while explicit workflow inputs win", () => {
  // Dashboard chooses Claude + opus reviewing, Codex + gpt-5.4 checking, medium effort.
  const dash = choose({ dashProvider: "claude", dashModel: "opus", dashChecker: "codex", dashVerifyModel: "gpt-5.4", dashEffort: "medium", claude: "1", codex: "1" });
  assert.equal(dash.code, 0);
  assert.equal(dash.env.MERGELIGHT_PROVIDER, "claude");
  assert.equal(dash.env.MERGELIGHT_VERIFY, "codex");
  assert.equal(dash.env.MERGELIGHT_MODEL, "opus");
  assert.equal(dash.env.MERGELIGHT_MODEL_PROVIDER, "claude");
  assert.equal(dash.env.MERGELIGHT_VERIFY_MODEL, "gpt-5.4");
  assert.equal(dash.env.MERGELIGHT_VERIFY_MODEL_PROVIDER, "codex");
  assert.equal(dash.env.MERGELIGHT_EFFORT, "medium");
  assert.equal(dash.env.MERGELIGHT_USES_CLAUDE, "1");
  assert.equal(dash.env.MERGELIGHT_USES_CODEX, "1");

  // Explicit workflow provider overrides dashboard provider and drops the incompatible dashboard model.
  const override = choose({ wanted: "codex", dashProvider: "claude", dashModel: "opus", dashChecker: "claude", dashVerifyModel: "sonnet", dashEffort: "low", claude: "1", codex: "1" });
  assert.equal(override.env.MERGELIGHT_PROVIDER, "codex");
  assert.equal(override.env.MERGELIGHT_MODEL, "");
  assert.equal(override.env.MERGELIGHT_VERIFY, "claude");
  assert.equal(override.env.MERGELIGHT_VERIFY_MODEL, "sonnet");
  assert.equal(override.env.MERGELIGHT_EFFORT, "low");

  // Same provider in workflow keeps dashboard model; workflow model wins when set.
  assert.equal(choose({ wanted: "claude", dashProvider: "claude", dashModel: "opus", claude: "1" }).env.MERGELIGHT_MODEL, "opus");
  assert.equal(choose({ wanted: "claude", model: "sonnet", dashProvider: "claude", dashModel: "opus", claude: "1" }).env.MERGELIGHT_MODEL, "sonnet");

  // Workflow sets model without provider (implicit Codex); dashboard switching provider to Claude drops the Codex model.
  const implicitSwitch = choose({ model: "gpt-5.4", dashProvider: "claude", claude: "1", codex: "1" });
  assert.equal(implicitSwitch.env.MERGELIGHT_PROVIDER, "claude");
  assert.equal(implicitSwitch.env.MERGELIGHT_MODEL, "");
  assert.equal(implicitSwitch.env.MERGELIGHT_MODEL_PROVIDER, "");
  assert.match(implicitSwitch.out, /Ignoring workflow model "gpt-5\.4" \(for codex\) because dashboard settings selected claude/);
  // And when dashboard also sets a Claude model, that Claude model is used instead of the dropped Codex model.
  const implicitWithDashModel = choose({ model: "gpt-5.4", dashProvider: "claude", dashModel: "opus", claude: "1", codex: "1" });
  assert.equal(implicitWithDashModel.env.MERGELIGHT_MODEL, "opus");
  assert.equal(implicitWithDashModel.env.MERGELIGHT_MODEL_PROVIDER, "claude");
  // Same for verify-model: workflow verify-model for implicit Claude checker is dropped when dashboard switches checker to Codex.
  const implicitChecker = choose({ verifyModel: "sonnet", dashChecker: "codex", dashVerifyModel: "gpt-5.4", claude: "1", codex: "1" });
  assert.equal(implicitChecker.env.MERGELIGHT_VERIFY, "codex");
  assert.equal(implicitChecker.env.MERGELIGHT_VERIFY_MODEL, "gpt-5.4");
  assert.equal(implicitChecker.env.MERGELIGHT_VERIFY_MODEL_PROVIDER, "codex");
  assert.match(implicitChecker.out, /Ignoring workflow verify-model "sonnet" \(for claude\) because codex was selected to check instead/);
  const implicitCheckerNoDashModel = choose({ verifyModel: "sonnet", dashChecker: "codex", claude: "1", codex: "1" });
  assert.equal(implicitCheckerNoDashModel.env.MERGELIGHT_VERIFY_MODEL, "");
  // When dashboard picks the same provider the workflow already auto-selected, the workflow model still wins.
  assert.equal(choose({ model: "gpt-5.4", dashProvider: "codex", dashModel: "o3", codex: "1" }).env.MERGELIGHT_MODEL, "gpt-5.4");

  // Review passes --model, --verify-model, --effort, and drops a model if its provider switched or checker fell back.
  assert.match(
    reviewArgs({ provider: "claude", verify: "codex", claudeToken: "t", codexLoggedIn: true, model: "opus", modelProvider: "claude", verifyModel: "gpt-5.4", verifyModelProvider: "codex", effort: "medium" }),
    /--model opus --verify-model gpt-5\.4 --effort medium/,
  );
  const fellBack = reviewArgs({ provider: "claude", verify: "codex", claudeToken: "t", codexLoggedIn: false, model: "opus", modelProvider: "claude", verifyModel: "gpt-5.4", verifyModelProvider: "codex" });
  assert.match(fellBack, /--model opus/);
  assert.doesNotMatch(fellBack, /--verify-model/);
  const switched = reviewArgs({ provider: "claude", verify: "claude", claudeToken: "t", model: "gpt-5.4", modelProvider: "codex" });
  assert.doesNotMatch(switched, /--model/);

  // Jobs runs skip the dashboard Review AI lookup so picking Antigravity for reviews never disables Jobs.
  const readAi = action.slice(action.indexOf("- name: Read dashboard AI settings\n"), action.indexOf("- name: Choose who reviews and who checks\n"));
  assert.match(readAi, /inputs\.run != 'jobs'/);
  for (const optOut of ["off", "false", "none", "disabled", "0"]) {
    assert.match(readAi, new RegExp(`inputs\\.server != '${optOut}'`), optOut);
  }
  const serverInput = action.slice(action.indexOf("  server:\n"), action.indexOf("\noutputs:\n"));
  assert.match(serverInput, /default: https:\/\/cloud\.mergelight\.dev/);

  // A review following Codex Jobs keeps Codex login and refresh active even if the dashboard moves both review roles away.
  const afterJobs = choose({ dashProvider: "claude", dashChecker: "claude", claude: "1", codex: "1", codexChatgpt: "1", jobsResult: "/tmp/mergelight-jobs.json" });
  assert.equal(afterJobs.env.MERGELIGHT_PROVIDER, "claude");
  assert.equal(afterJobs.env.MERGELIGHT_VERIFY, "claude");
  assert.equal(afterJobs.env.MERGELIGHT_USES_CODEX, "1");
  // Without a ChatGPT login (API key only), without Jobs, or when workflow Jobs use Claude, Codex isn't set up.
  assert.equal(choose({ dashProvider: "claude", dashChecker: "claude", claude: "1", codex: "1", jobsResult: "/tmp/mergelight-jobs.json" }).env.MERGELIGHT_USES_CODEX, "0");
  assert.equal(choose({ dashProvider: "claude", dashChecker: "claude", claude: "1", codex: "1", codexChatgpt: "1" }).env.MERGELIGHT_USES_CODEX, "0");
  assert.equal(choose({ wanted: "claude", dashProvider: "claude", dashChecker: "claude", claude: "1", codex: "1", codexChatgpt: "1", jobsResult: "/tmp/mergelight-jobs.json" }).env.MERGELIGHT_USES_CODEX, "0");
  // An untrusted issue_comment still blocks Codex install and refresh even when Jobs is configured.
  assert.equal(choose({ dashProvider: "claude", dashChecker: "claude", claude: "1", codex: "1", codexChatgpt: "1", jobsResult: "/tmp/mergelight-jobs.json", event: "issue_comment", permission: "read" }).env.MERGELIGHT_USES_CODEX, "0");
});
