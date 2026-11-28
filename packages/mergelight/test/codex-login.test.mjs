import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { claudeEnv, runClaude } from "../dist/providers/claude.js";
import { codexEnv, HeldLoginError, LimitError, limitFrom, LoginError, loginFailureMessage, reviewHidden, runCodex, SandboxError, sandboxArgs, scrubSecrets } from "../dist/providers/codex.js";

/** Puts a stand-in codex first on the PATH that fails with this message, on a run with this login. */
async function failingCodex(stderr, { stdout = "", chatgpt = "1" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-fake-codex-"));
  writeFileSync(join(dir, "out"), stdout);
  writeFileSync(join(dir, "err"), stderr);
  writeFileSync(join(dir, "codex"), `#!/usr/bin/env bash\ncat > /dev/null\ncat "${dir}/out"\ncat "${dir}/err" >&2\nexit 1\n`);
  chmodSync(join(dir, "codex"), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${dir}${delimiter}${path}`;
  process.env.MERGELIGHT_CHATGPT = chatgpt;
  try {
    return await runCodex({ cwd: dir, prompt: "p", schema: {} }).catch((e) => e);
  } finally {
    process.env.PATH = path;
    delete process.env.MERGELIGHT_CHATGPT;
  }
}

test("a login Codex can't use becomes a clear message", async () => {
  for (const said of ["Your access token could not be refreshed because your refresh token was already used. Please log out and sign in again.", "unexpected status 401 Unauthorized: token expired"]) {
    const err = await failingCodex(said);
    assert.ok(err instanceof LoginError, said);
    assert.match(err.message, /Re-run the Mergelight job from the Actions tab/);
    assert.match(err.message, /delete the CODEX_AUTH_JSON secret/);
  }
});

test("Codex's own error events count", async () => {
  for (const event of [{ type: "error", message: "unexpected status 401 Unauthorized" }, { type: "turn.failed", error: { message: "unexpected status 401 Unauthorized" } }]) {
    assert.ok((await failingCodex("", { stdout: `${JSON.stringify(event)}\n` })) instanceof LoginError, event.type);
  }
});

test("code that mentions a 401 isn't a login problem", async () => {
  const read = { type: "item.completed", item: { type: "command_execution", exit_code: 0, aggregated_output: 'throw new Error("401 Unauthorized")' } };
  const err = await failingCodex("", { stdout: `${JSON.stringify(read)}\n` });
  assert.ok(!(err instanceof LoginError));
});

test("a refused API key is a login problem with its own fix, not a ChatGPT one", async () => {
  // A login error either way, so a checker's lets the reviewer check instead.
  const err = await failingCodex("unexpected status 401 Unauthorized: Incorrect API key", { chatgpt: "0" });
  assert.ok(err instanceof LoginError);
  assert.match(err.message, /OPENAI_API_KEY|codex login/);
  assert.doesNotMatch(err.message, /CODEX_AUTH_JSON/);
  // In the Action, the title names the API key's kind of login.
  const saved = process.env.MERGELIGHT_PROVIDER;
  process.env.MERGELIGHT_PROVIDER = "claude";
  try {
    const inAction = await failingCodex("unexpected status 401 Unauthorized: Incorrect API key", { chatgpt: "0" });
    assert.equal(inAction.plan, "OpenAI");
    assert.match(inAction.message, /OPENAI_API_KEY/);
    // A ChatGPT login says so in its own words, flag or not.
    const chatgpt = await failingCodex("Your access token could not be refreshed", { chatgpt: "0" });
    assert.equal(chatgpt.plan, "ChatGPT");
  } finally {
    if (saved === undefined) delete process.env.MERGELIGHT_PROVIDER;
    else process.env.MERGELIGHT_PROVIDER = saved;
  }
  // An API key's used-up balance is a limit, so a checker's lets the reviewer check.
  const quota = await failingCodex("unexpected status 429: insufficient_quota", { chatgpt: "0" });
  assert.ok(quota instanceof LimitError);
  assert.equal(quota.plan, "OpenAI");
});

test("other failures keep their own message", async () => {
  const err = await failingCodex("stream disconnected");
  assert.ok(!(err instanceof LoginError));
  assert.ok(!(err instanceof SandboxError));
  assert.match(err.message, /stream disconnected/);
});

test("the message names the secret this repository uses", () => {
  assert.match(loginFailureMessage("MY_LOGIN"), /delete the MY_LOGIN secret/);
  // A login held back on purpose is still a login problem for the review, but has its own headings.
  assert.ok(new HeldLoginError("why") instanceof LoginError);
});

test("the sandbox can read everything except the login folder", () => {
  const args = sandboxArgs('/tmp/co"dex');
  assert.deepEqual(args.slice(0, 2), ["-c", 'default_permissions="mergelight_review"']);
  assert.equal(args[3], 'permissions.mergelight_review.filesystem={":root"="read","/tmp/co\\"dex"="none"}');
});

test("commands Codex runs don't get the runner's tokens, and keep everything else", () => {
  const env = codexEnv({ GH_TOKEN: "x", GITHUB_TOKEN: "x", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "x", ACTIONS_ID_TOKEN_REQUEST_URL: "x", SECRETS_TOKEN: "x", PATH: "/bin", CODEX_HOME: "/h", MY_PROXY_URL: "u" });
  assert.deepEqual(env, { PATH: "/bin", CODEX_HOME: "/h", MY_PROXY_URL: "u" });
});

test("login tokens are removed from anything about to be posted", () => {
  const home = mkdtempSync(join(tmpdir(), "mergelight-scrub-"));
  const secret = "rt_abcdefghijklmnopqrstuvwxyz";
  writeFileSync(join(home, "auth.json"), JSON.stringify({ OPENAI_API_KEY: null, tokens: { refresh_token: secret, account_id: "short" } }));
  const jwt = "eyJhbGciOiJSUzI1NiIs.eyJzdWIiOiIxMjM0NTY3.abcDEF_123-xyz";
  const out = scrubSecrets(`see ${secret} and ${jwt} and short`, home);
  assert.equal(out, "see [removed] and [removed] and short");
  assert.equal(scrubSecrets(`only ${jwt}`, join(home, "missing")), "only [removed]");
});

test("Codex never gets a Claude login", () => {
  assert.deepEqual(codexEnv({ PATH: "/bin", CLAUDE_CODE_OAUTH_TOKEN: "t", ANTHROPIC_API_KEY: "k", GH_TOKEN: "g" }), { PATH: "/bin" });
});

test("Claude gets its login and no runner tokens, and a plan comes before a paid key", () => {
  assert.deepEqual(claudeEnv({ PATH: "/bin", GH_TOKEN: "g", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "x", CLAUDE_CODE_OAUTH_TOKEN: "t", ANTHROPIC_API_KEY: "k" }), { PATH: "/bin", CLAUDE_CODE_OAUTH_TOKEN: "t" });
  assert.deepEqual(claudeEnv({ PATH: "/bin", CLAUDE_CODE_OAUTH_TOKEN: "", ANTHROPIC_API_KEY: "k" }), { PATH: "/bin", ANTHROPIC_API_KEY: "k" });
  assert.deepEqual(claudeEnv({ PATH: "/bin", CLAUDE_CODE_OAUTH_TOKEN: "", ANTHROPIC_API_KEY: "" }), { PATH: "/bin" });
});

test("Claude logins are removed from anything about to be posted", () => {
  const token = "abcdefghijklmnopqrstuvwxyz0123";
  assert.equal(scrubSecrets(`a ${token} b`, "/nonexistent", { CLAUDE_CODE_OAUTH_TOKEN: token }), "a [removed] b");
  assert.equal(scrubSecrets("x sk-ant-oat01-abcdefghijklmnopqrstuvwxyz y", "/nonexistent", {}), "x [removed] y");
});

/** Puts a stand-in claude first on the PATH that prints this and records its arguments and environment. */
async function fakeClaude(stdout, extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-fake-claude-"));
  writeFileSync(join(dir, "out"), stdout);
  writeFileSync(join(dir, "claude"), `#!/usr/bin/env bash\ncat > /dev/null\nprintf '%s\\n' "$@" > "${dir}/args"\nenv > "${dir}/env"\ncat "${dir}/out"\nexit 1\n`);
  chmodSync(join(dir, "claude"), 0o755);
  const saved = { ...process.env };
  process.env.PATH = `${dir}${delimiter}${saved.PATH}`;
  Object.assign(process.env, extraEnv);
  try {
    const result = await runClaude({ cwd: dir, prompt: "p", schema: {} }).catch((e) => e);
    return { result, args: readFileSync(join(dir, "args"), "utf8").split("\n"), env: readFileSync(join(dir, "env"), "utf8") };
  } finally {
    process.env = saved;
  }
}

const refused = JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Invalid API key. Please run /login" });

test("a Claude login that doesn't work becomes a clear message, whether Claude reviews or checks", async () => {
  const { result } = await fakeClaude(refused, { MERGELIGHT_PROVIDER: "claude", GITHUB_ACTIONS: "true" });
  assert.ok(result instanceof LoginError);
  assert.match(result.message, /claude setup-token/);
  assert.match(result.message, /CLAUDE_CODE_OAUTH_TOKEN/);
  const checking = await fakeClaude(refused, { MERGELIGHT_PROVIDER: "codex", GITHUB_ACTIONS: "true" });
  assert.ok(checking.result instanceof LoginError, "Claude checking a Codex review");
  const local = await fakeClaude(refused, { GITHUB_ACTIONS: "" });
  assert.ok(local.result instanceof LoginError);
  assert.match(local.result.message, /Run claude and log in again/);
});

test("a Claude plan that hit its limit says so, and when it comes back", async () => {
  const { result } = await fakeClaude(JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "You've hit your weekly limit \u00b7 resets 9am (UTC)" }), { MERGELIGHT_PROVIDER: "claude" });
  assert.ok(result instanceof LimitError);
  assert.equal(result.plan, "Claude");
  assert.equal(result.resets, "9am (UTC)");
  assert.equal(result.message, "Your Claude plan hit its usage limit. Resets: 9am (UTC).");
});

test("Claude's own answer talking about a limit isn't a used-up plan", async () => {
  const { result } = await fakeClaude(JSON.stringify({ type: "result", subtype: "success", result: "This code says: You've hit your usage limit" }), { MERGELIGHT_PROVIDER: "claude" });
  assert.ok(!(result instanceof LimitError));
  assert.match(result.message, /no structured answer/);
});

test("a ChatGPT plan that hit its limit says so, from Codex's own error events", async () => {
  for (const event of [{ type: "error", message: "You've hit your usage limit. Upgrade to Pro, or try again at 3:14 PM." }, { type: "turn.failed", error: { message: "You've hit your usage limit. Upgrade to Pro, or try again at 3:14 PM." } }]) {
    const err = await failingCodex("", { stdout: `${JSON.stringify(event)}\n` });
    assert.ok(err instanceof LimitError, event.type);
    assert.equal(err.plan, "ChatGPT");
    assert.match(err.resets, /^3:14 PM/);
  }
});

test("Codex reading code that mentions a limit isn't a used-up plan", async () => {
  const read = { type: "item.completed", item: { type: "command_execution", exit_code: 0, aggregated_output: "throw new Error(\"You've hit your usage limit.\")" } };
  assert.ok(!(await failingCodex("", { stdout: `${JSON.stringify(read)}\n` }) instanceof LimitError));
});

test("reads every limit message the two programs write", () => {
  assert.equal(limitFrom("You've hit your limit", "Claude").resets, null);
  assert.equal(limitFrom("You\u2019ve hit your session limit \u00b7 resets Nov 12, 9am (UTC)", "Claude").resets, "Nov 12, 9am (UTC)");
  assert.equal(limitFrom("You've hit your usage limit. To get more access now, send a request to your admin", "ChatGPT").resets, null);
  assert.equal(limitFrom("rate limit exceeded", "Claude"), null);
  assert.equal(limitFrom("the limit is 5", "ChatGPT"), null);
  assert.doesNotMatch(limitFrom("You've hit your limit \u00b7 resets <b>@all</b>", "Claude").message, /[<@]/, "nothing that could be markup reaches the comment");
});

test("Claude runs with file tools only and without the runner's tokens", async () => {
  const { args, env } = await fakeClaude(refused, { GH_TOKEN: "FAKE_GH", CLAUDE_CODE_OAUTH_TOKEN: "FAKE_LOGIN" });
  assert.equal(args[args.indexOf("--tools") + 1], "Read,Grep,Glob");
  assert.ok(args.includes("--restricted") && args.includes("--safe-mode") && args.includes("--strict-mcp-config"));
  assert.ok(!env.includes("FAKE_GH"));
  assert.ok(env.includes("FAKE_LOGIN"));
});


test("Codex never reads AGENTS.md from the checkout unless a run asks for it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mergelight-fake-codex-"));
  writeFileSync(join(dir, "codex"), `#!/usr/bin/env bash\ncat > /dev/null\n[ "$1" = features ] && exit 1\nprintf '%s\\n' "$@" >> "${dir}/args"\nprintf -- '---\\n' >> "${dir}/args"\nexit 1\n`);
  chmodSync(join(dir, "codex"), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${dir}${delimiter}${path}`;
  try {
    await runCodex({ cwd: dir, prompt: "p", schema: {} }).catch(() => {});
    await runCodex({ cwd: dir, prompt: "p", schema: {}, projectDocs: true }).catch(() => {});
  } finally {
    process.env.PATH = path;
  }
  const [plain, allowed] = readFileSync(join(dir, "args"), "utf8").split("---\n");
  assert.match(plain, /^project_doc_max_bytes=0$/m);
  assert.doesNotMatch(allowed, /project_doc_max_bytes/);
});


test("a review's commands can't read the runner's command files, where a step can leave a new login", async () => {
  const { runnerCommandFiles, sandboxArgs: rules } = await import("../dist/providers/codex.js");
  const dirs = runnerCommandFiles({ GITHUB_ENV: "/rt/_runner_file_commands/set_env_1", GITHUB_OUTPUT: "/rt/_runner_file_commands/set_output_1" });
  assert.deepEqual(dirs, ["/rt/_runner_file_commands"]);
  assert.equal(rules("/h/.codex", undefined, dirs)[3], 'permissions.mergelight_review.filesystem={":root"="read","/h/.codex"="none","/rt/_runner_file_commands"="none"}');
  assert.deepEqual(runnerCommandFiles({}), []);
});

test("a review's commands can't read where credentials live, but can read its own checkout", () => {
  const env = { KUBECONFIG: "/etc/kube/a:/etc/kube/b", AWS_SHARED_CREDENTIALS_FILE: "/secrets/aws" };
  const hidden = reviewHidden(env, "/opt/actions-runner", "/home/runner");
  // The runner's own registration files, which would let someone act as the runner.
  for (const f of [".credentials", ".credentials_rsaparams", ".runner", ".env", ".path"]) assert.ok(hidden.includes(`/opt/actions-runner/${f}`), f);
  assert.ok(!hidden.includes("/opt/actions-runner"), "the rest of the runner's folder, such as its tools, stays readable");
  // Files other tools are pointed at, mounted secrets, and the usual credential folders.
  for (const p of ["/etc/kube/a", "/etc/kube/b", "/secrets/aws", "/run/secrets", "/var/run/secrets", "/root", "/home/runner/.ssh", "/home/runner/.config/gh", "/home/runner/.aws", "/home/runner/.docker", "/home/runner/.git-credentials"]) assert.ok(hidden.includes(p), p);
  assert.ok(!hidden.includes("/home/runner"), "the home folder holds the review's own checkout");
  // A runner running as root keeps the review's checkout under /root: then /root stays readable.
  assert.ok(!reviewHidden({}, null, "/root").includes("/root"));
  assert.ok(reviewHidden({}, null, "/root").includes("/root/.ssh"));
  assert.ok(!reviewHidden({ MERGELIGHT_CACHE: "/run/secrets/cache" }, null, "/home/x").includes("/run/secrets"), "nor a folder that holds a cache set elsewhere");
  // Antigravity's home folders, with its Google login, when it reviews or checks in the same run.
  assert.ok(reviewHidden({ RUNNER_TEMP: "/home/runner/work/_temp" }, null, "/home/runner").includes(`/home/runner/work/_temp/mergelight-agy-${process.getuid()}`));
  // They reach Codex as places its commands can't read.
  const args = sandboxArgs("/codex-home", undefined, hidden).join(" ");
  assert.match(args, /"\/opt\/actions-runner\/\.credentials"="none"/);
  assert.match(args, /"\/home\/runner\/\.ssh"="none"/);
  assert.match(args, /":root"="read"/);
});

test("each token inside an Antigravity login is taken out of posted text, not only the whole login", () => {
  const env = { ANTIGRAVITY_AUTH_JSON: JSON.stringify({ token: { access_token: "ya29.a-google-access-token", refresh_token: "1//a-google-refresh-token" } }) };
  assert.equal(scrubSecrets("saw 1//a-google-refresh-token and ya29.a-google-access-token", "/nowhere", env), "saw [removed] and [removed]");
});
