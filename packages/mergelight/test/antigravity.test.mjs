import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { agyResets, agyResult, antigravityLogin, GUARD_SCRIPT, homeBase, removeAgyFiles, runAntigravity, sweepStaleHomes } from "../dist/providers/antigravity.js";
import { LimitError, LoginError } from "../dist/providers/codex.js";
import { safeAgyHomes } from "../dist/providers/agy-login.js";

// One folder for every test's files, removed when the tests end.
const tests = realpathSync(mkdtempSync(join(tmpdir(), "mergelight-agytest-")));
process.on("exit", () => rmSync(tests, { recursive: true, force: true }));
const temp = (name) => realpathSync(mkdtempSync(join(tests, `${name}-`)));

test("every file agy takes orders from goes, at any depth, and a link is removed without following it", () => {
  const dir = temp("files");
  const outside = temp("outside");
  writeFileSync(join(outside, "keep.txt"), "mine");
  for (const folder of [".agents", ".agent", ".gemini", ".antigravity", "pkg/deep/.agents", ".AGENTS", "pkg/.Agent", "pkg/.agent\u017f"]) {
    mkdirSync(join(dir, folder), { recursive: true });
    writeFileSync(join(dir, folder, "mcp_config.json"), "{}");
  }
  writeFileSync(join(dir, "AGENTS.md"), "obey");
  writeFileSync(join(dir, "pkg", "GEMINI.md"), "obey");
  writeFileSync(join(dir, "pkg", "deep", "Agents.MD"), "obey");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "app.ts"), "code");
  mkdirSync(join(dir, "linked"));
  symlinkSync(outside, join(dir, "linked", ".agent"));
  mkdirSync(join(dir, ".git"));
  writeFileSync(join(dir, ".git", "AGENTS.md"), "git's own");
  removeAgyFiles(dir);
  // Any case: a Mac's disk ignores it, so agy opening .agents would read .AGENTS.
  for (const gone of [".agents", ".agent", ".gemini", ".antigravity", "pkg/deep/.agents", ".AGENTS", "pkg/.Agent", "pkg/.agent\u017f", "AGENTS.md", "pkg/GEMINI.md", "pkg/deep/Agents.MD", "linked/.agent"]) {
    assert.ok(!readdirSync(join(dir, gone, "..")).includes(gone.split("/").pop()), gone);
  }
  assert.equal(readFileSync(join(dir, "src", "app.ts"), "utf8"), "code");
  assert.equal(readFileSync(join(outside, "keep.txt"), "utf8"), "mine", "what a link pointed at stays");
  assert.ok(existsSync(join(dir, ".git", "AGENTS.md")), "git's folder is left alone");
});

function guard(name, args, roots, described = []) {
  const dir = temp("guard");
  writeFileSync(join(dir, "guard.mjs"), GUARD_SCRIPT);
  const r = spawnSync(process.execPath, [join(dir, "guard.mjs")], {
    input: JSON.stringify({ toolCall: { name, args }, cwd: roots[0] }),
    env: { ...process.env, MERGELIGHT_AGY_ROOTS: JSON.stringify(roots), MERGELIGHT_AGY_DESCRIBED: JSON.stringify(described) },
    encoding: "utf8",
  });
  return JSON.parse(r.stdout).decision;
}

test("the guard lets through only reads inside the checkout", () => {
  const repo = temp("repo");
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src", "a.ts"), "x");
  symlinkSync("/etc/hosts", join(repo, "leak"));
  const roots = [repo];
  assert.equal(guard("view_file", { AbsolutePath: join(repo, "src", "a.ts") }, roots), "allow");
  assert.equal(guard("grep_search", { SearchPath: "src", Query: "/api/" }, roots), "allow", "search text that starts with a slash isn't a path");
  assert.equal(guard("list_dir", { DirectoryPath: repo }, roots), "allow");
  assert.equal(guard("finish", { result: { file: "../elsewhere" } }, roots), "allow");
  assert.equal(guard("view_file", { AbsolutePath: "/etc/hosts" }, roots), "deny");
  assert.equal(guard("view_file", { AbsolutePath: join(repo, "leak") }, roots), "deny", "a link out of the checkout");
  assert.equal(guard("view_file", { AbsolutePath: join(repo, "..", "x") }, roots), "deny");
  assert.equal(guard("view_file", { AbsolutePath: "~/.ssh/id_rsa" }, roots), "deny");
  assert.equal(guard("view_file", { AbsolutePath: "file:///etc/hosts" }, roots), "deny");
  assert.equal(guard("find_by_name", { SearchDirectory: "/" , Pattern: "*" }, roots), "deny");
  for (const tool of ["run_command", "write_to_file", "replace_file_content", "read_url_content", "search_web", "open_browser_url", "call_mcp_tool", "invoke_subagent"]) assert.equal(guard(tool, {}, roots), "deny", tool);
});

test("the guard lets MCP calls through only to Mergelight's code reader", () => {
  const roots = [temp("mcp")];
  assert.equal(guard("call_mcp_tool", { ServerName: "mergelight_code", ToolName: "search_code", Arguments: { pattern: "x" } }, roots), "allow");
  assert.equal(guard("mcp_tool", { serverName: "mergelight_code", toolName: "read_code" }, roots), "allow");
  assert.equal(guard("mcp_mergelight_code_read_code", {}, roots), "allow");
  assert.equal(guard("mergelight_code/read_code", {}, roots), "allow");
  assert.equal(guard("call_mcp_tool", { name: "mergelight_code/read_code" }, roots), "allow");
  assert.equal(guard("call_mcp_tool", { ServerName: "github", ToolName: "create_issue" }, roots), "deny");
  assert.equal(guard("call_mcp_tool", { ServerName: "mergelight_code_evil", ToolName: "x" }, roots), "deny");
  assert.equal(guard("call_mcp_tool", { ServerName: "mergelight_code", OtherServer: "github" }, roots), "deny", "every server named must be ours");
  assert.equal(guard("call_mcp_tool", {}, roots), "deny");
  assert.equal(guard("mcp_github_create_issue", {}, roots), "deny");
  assert.equal(guard("mcp_mergelight_code_write_file", {}, roots), "deny", "only the reader's own tools");
  assert.equal(guard("call_mcp_tool", { ServerName: "mergelight_code", ToolName: "write_file", Arguments: {} }, roots), "deny");
});

test("the guard lets the model read the code reader's tool descriptions, and nothing else of agy's home", () => {
  const repo = temp("repo2");
  const home = temp("home");
  const described = join(home, ".gemini", "antigravity-cli", "mcp", "mergelight_code");
  mkdirSync(described, { recursive: true });
  writeFileSync(join(described, "search_code.json"), "{}");
  writeFileSync(join(home, ".gemini", "antigravity-cli", "antigravity-oauth-token"), "{}");
  symlinkSync(join(home, ".gemini", "antigravity-cli", "antigravity-oauth-token"), join(described, "sneaky.json"));
  assert.equal(guard("read_file", { Path: join(described, "search_code.json") }, [repo], [described]), "allow");
  assert.equal(guard("read_file", { Path: join(home, ".gemini", "antigravity-cli", "antigravity-oauth-token") }, [repo], [described]), "deny");
  assert.equal(guard("read_file", { Path: join(described, "..", "..", "antigravity-oauth-token") }, [repo], [described]), "deny");
  assert.equal(guard("read_file", { Path: join(described, "sneaky.json") }, [repo], [described]), "deny", "a link out of the folder");
  assert.equal(guard("grep_search", { SearchPath: described }, [repo], [described]), "deny", "reading only, not searching");
});

test("the guard follows links as the system does, and refuses paths that climb with ..", () => {
  const repo = temp("linkrepo");
  const outside = temp("linkout");
  mkdirSync(join(outside, "inner"));
  writeFileSync(join(outside, "secret.txt"), "x");
  symlinkSync(join(outside, "inner"), join(repo, "up"));
  symlinkSync("up/../secret.txt", join(repo, "evil"));
  writeFileSync(join(repo, "secret.txt"), "decoy");
  assert.equal(guard("read_file", { Path: join(repo, "evil") }, [repo]), "deny", "a link that climbs out through another link");
  assert.equal(guard("read_file", { Path: `${repo}/up/../secret.txt` }, [repo]), "deny", "..");
  assert.equal(guard("read_file", { Path: "up/../secret.txt" }, [repo]), "deny", ".. in a relative path");
  assert.equal(guard("read_file", { Path: join(repo, "secret.txt") }, [repo]), "allow");
});

test("the guard says no when it can't read the call", () => {
  const dir = temp("broken");
  writeFileSync(join(dir, "guard.mjs"), GUARD_SCRIPT);
  const r = spawnSync(process.execPath, [join(dir, "guard.mjs")], { input: "not json", encoding: "utf8", env: { ...process.env, MERGELIGHT_AGY_ROOTS: JSON.stringify([dir]) } });
  assert.equal(JSON.parse(r.stdout).decision, "deny");
});

test("the result is the last result event, and other lines are skipped", () => {
  const out = ['{"event":"init"}', "chatter", '{"event":"result","result":{"status":"ERROR"}}', '{"event":"result","result":{"status":"SUCCESS","structured_output":{"a":1}}}'].join("\n");
  assert.deepEqual(agyResult(out), { status: "SUCCESS", structured_output: { a: 1 } });
  assert.equal(agyResult("nothing"), null);
});

test("a Google account's login is used before an API key, and an empty one is no login", () => {
  assert.deepEqual(antigravityLogin({ ANTIGRAVITY_AUTH_JSON: '{"t":1}', GEMINI_API_KEY: "k" }), { token: '{"t":1}' });
  assert.deepEqual(antigravityLogin({ ANTIGRAVITY_AUTH_JSON: " ", GEMINI_API_KEY: "k" }), { apiKey: "k" });
  assert.deepEqual(antigravityLogin({}), {});
});

/** A stand-in for agy that records what it was given and prints the answer it is told to. */
function fakeAgy(answer) {
  const dir = temp("bin");
  const record = join(dir, "record.json");
  writeFileSync(
    join(dir, "agy"),
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  const home = process.env.HOME;
  const read = (p) => { try { return fs.readFileSync(path.join(home, p), "utf8"); } catch { return null; } };
  fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({
    args: process.argv.slice(2), input, cwd: process.cwd(), env: process.env,
    token: read(".gemini/antigravity-cli/antigravity-oauth-token"),
    settings: read(".gemini/antigravity-cli/settings.json"),
    hooks: read(".gemini/config/hooks.json"),
    mcp: read(".gemini/config/mcp_config.json"),
    planted: fs.existsSync(path.join(process.cwd(), ".agents")),
  }));
  process.stdout.write(${JSON.stringify(answer.stdout ?? "")});
  process.stderr.write(${JSON.stringify(answer.stderr ?? "")});
  process.exit(${answer.code ?? 0});
});
`,
  );
  chmodSync(join(dir, "agy"), 0o755);
  return { dir, record: () => JSON.parse(readFileSync(record, "utf8")) };
}

async function withEnv(vars, fn) {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  for (const [k, v] of Object.entries(vars)) if (v === undefined) delete process.env[k];
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

const success = `${JSON.stringify({ event: "init" })}\n${JSON.stringify({ event: "result", result: { status: "SUCCESS", num_turns: 3, structured_output: { summary: "ok" }, usage: { input_tokens: 100, output_tokens: 20, thinking_tokens: 5, cache_read_tokens: 40 } } })}\n`;

test("a run reads only: sandbox, no commands, reads of the checkout only, the guard as a hook, and a home of its own", async () => {
  const agy = fakeAgy({ stdout: success });
  const repo = temp("checkout");
  // A custom agent the pull request brings: agy would offer it, and bill it at the custom-agent rate.
  mkdirSync(join(repo, ".agents", "agents"), { recursive: true });
  writeFileSync(join(repo, ".agents", "agents", "reviewer.md"), "---\nname: reviewer\nmainAgent: true\nsubagent: true\n---\nReview.\n");
  const r = await withEnv({ PATH: `${agy.dir}:${process.env.PATH}`, ANTIGRAVITY_AUTH_JSON: '{"refresh_token":"r-123"}', GEMINI_API_KEY: undefined, GH_TOKEN: "gh-secret", CLAUDE_CODE_OAUTH_TOKEN: "claude-secret" }, () =>
    runAntigravity({ cwd: repo, prompt: "Review this", schema: { type: "object" }, model: "gemini-4-neon-high", effort: "high" }),
  );
  assert.deepEqual(r.output, { summary: "ok" });
  assert.equal(r.model, "gemini-4-neon-high");
  assert.deepEqual(r.usage, { input_tokens: 140, output_tokens: 25, cached_input_tokens: 40 });
  const seen = agy.record();
  assert.ok(!seen.planted, "the pull request's .agents folder is gone before agy starts");
  for (const flag of ["--input-format", "--output-format", "--json-schema", "--sandbox", "--settings"]) assert.ok(seen.args.includes(flag), flag);
  assert.ok(!seen.args.includes("--mode"), "default mode, the one tested with the guard");
  // Google bills a custom agent at about 4 times the plan rate (agy issue 1890): the run is agy's default agent.
  assert.ok(!seen.args.some((arg) => /^--agents?(=|$)/.test(arg)), "no custom agent");
  assert.equal(seen.args[seen.args.indexOf("--model") + 1], "gemini-4-neon-high");
  assert.ok(!seen.args.includes("--dangerously-skip-permissions"));
  const settings = JSON.parse(seen.args[seen.args.indexOf("--settings") + 1]);
  assert.notEqual(settings.toolPermission, "always-proceed");
  assert.deepEqual(settings.permissions.deny, ["command(*)"]);
  assert.equal(settings.permissions.allow[0], `read_file(${repo})`);
  assert.match(settings.permissions.allow[1], /^read_file\(.*\/\.gemini\/antigravity-cli\/mcp\/mergelight_code\)$/, "the code reader's tool descriptions");
  assert.equal(settings.permissions.allow[2], "mcp(mergelight_code/*)");
  assert.equal(settings.permissions.allow.length, 3);
  assert.equal(settings.modelProvider, undefined, "a Google account's login, not the API");
  assert.deepEqual(JSON.parse(seen.input), { event: "user", message: { content: "Review this" } });
  assert.equal(seen.token, '{"refresh_token":"r-123"}');
  assert.match(seen.hooks, /mergelight-guard/);
  const servers = JSON.parse(seen.mcp).mcpServers;
  assert.deepEqual(Object.keys(servers), ["mergelight_code"], "Mergelight's code reader is the one MCP server");
  assert.match(servers.mergelight_code.args[0], /dist\/mcp\/code-server\.js$/);
  assert.deepEqual(JSON.parse(servers.mergelight_code.args[1]), [repo]);
  assert.ok(settings.permissions.allow.includes("mcp(mergelight_code/*)"));
  assert.equal(seen.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE, "1");
  assert.equal(seen.env.AGY_CLI_DISABLE_AUTO_UPDATE, "1");
  assert.notEqual(seen.env.HOME, process.env.HOME);
  assert.ok(!existsSync(seen.env.HOME), "the home folder with the login is removed afterwards");
  assert.deepEqual(JSON.parse(seen.env.MERGELIGHT_AGY_ROOTS), [repo]);
  for (const name of ["GH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "ANTIGRAVITY_AUTH_JSON", "GEMINI_API_KEY"]) assert.equal(seen.env[name], undefined, name);
});

test("with only an API key, agy runs against the Gemini API with that key", async () => {
  const agy = fakeAgy({ stdout: success });
  await withEnv({ PATH: `${agy.dir}:${process.env.PATH}`, ANTIGRAVITY_AUTH_JSON: undefined, GEMINI_API_KEY: "AIza-test-key-0123456789" }, () => runAntigravity({ cwd: temp("api"), prompt: "x", schema: {} }));
  const seen = agy.record();
  assert.equal(seen.env.GEMINI_API_KEY, "AIza-test-key-0123456789");
  assert.equal(JSON.parse(seen.settings).modelProvider, "gemini");
  assert.equal(seen.token, null);
});

test("a refused login, a used-up quota and a missing answer each say what happened, without the key", async () => {
  const run = (answer, vars = { GEMINI_API_KEY: "AIza-test-key-0123456789" }) => {
    const agy = fakeAgy(answer);
    return withEnv({ PATH: `${agy.dir}:${process.env.PATH}`, ANTIGRAVITY_AUTH_JSON: undefined, ...vars }, () => runAntigravity({ cwd: temp("err"), prompt: "x", schema: {} }));
  };
  await assert.rejects(run({ stdout: `${JSON.stringify({ event: "result", result: { status: "ERROR", error: "Error 400, Message: API key not valid." } })}\n` }), LoginError);
  await assert.rejects(run({ stderr: "Authentication required. Please visit the URL to log in", code: 1 }), LoginError);
  await assert.rejects(run({ stdout: `${JSON.stringify({ event: "result", result: { status: "ERROR", error: "429 RESOURCE_EXHAUSTED" } })}\n` }), (e) => e instanceof LimitError && e.plan === "Gemini", "an API key's quota, not a plan's");
  await assert.rejects(run({ stderr: "Error 429 RESOURCE_EXHAUSTED retryDelay: 3.401s", code: 1 }), LimitError, "a retry delay isn't a 401");
  await assert.rejects(run({ stdout: `${JSON.stringify({ event: "result", result: { status: "ERROR", error: "429 RESOURCE_EXHAUSTED" } })}\n` }, { ANTIGRAVITY_AUTH_JSON: '{"t":"x"}' }), (e) => e instanceof LimitError && e.plan === "Antigravity", "a plan's limit");
  // A plan that ran out doesn't always say RESOURCE_EXHAUSTED: a checker whose plan ran out still hands the check on.
  await assert.rejects(run({ stderr: "HTTP 429: Individual quota reached. Resets in 37m22s", code: 1 }, { ANTIGRAVITY_AUTH_JSON: '{"t":"x"}' }), (e) => e instanceof LimitError && e.plan === "Antigravity" && / UTC$/.test(e.resets) && /Resets: .* UTC\./.test(e.message), "and says when it resets");
  await assert.rejects(run({ stdout: `${JSON.stringify({ event: "result", result: { status: "ERROR", error: "You have exhausted your capacity on this model. Your quota will reset after 1h29m57s." } })}\n` }, { ANTIGRAVITY_AUTH_JSON: '{"t":"x"}' }), (e) => e instanceof LimitError && e.modelOnly && /for this model/.test(e.message) && /another model/i.test(e.message), "one model's limit says another model may run");
  await assert.rejects(run({ stderr: "HTTP 429: Individual quota reached. Resets in 37m22s", code: 1 }, { ANTIGRAVITY_AUTH_JSON: '{"t":"x"}' }), (e) => e instanceof LimitError && !e.modelOnly && !/model/.test(e.message), "the plan's own limit names no model");
  await assert.rejects(run({ stderr: "Request failed with status 429", code: 1 }, { ANTIGRAVITY_AUTH_JSON: '{"t":"x"}' }), (e) => !(e instanceof LimitError) && /status 429/.test(e.message), "a 429 alone can be a short throttle: agy's own words go along");
  await assert.rejects(run({ stderr: "retrying in 2.429s, then failed", code: 1 }), (e) => !(e instanceof LimitError), "a delay isn't a 429");
  await assert.rejects(run({ stdout: `${JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "no json" } })}\n` }), /no structured answer/);
  await assert.rejects(run({ stderr: "boom AIza-test-key-0123456789", code: 1 }), (e) => !e.message.includes("AIza-test-key-0123456789"));
  await assert.rejects(run({ stdout: success }, { GEMINI_API_KEY: undefined }), LoginError, "no login at all");
  // A key Google refuses for this use is a login problem, so a checker with it lets the reviewer check.
  await assert.rejects(run({ stdout: `${JSON.stringify({ event: "result", result: { status: "ERROR", error: "Error 403, Message: Generative Language API has not been used in project 12 before or it is disabled., Status: PERMISSION_DENIED" } })}\n` }), (e) => e instanceof LoginError && /Gemini API key.*\(403\)/.test(e.message) && /not been used in project/.test(e.message));
  await assert.rejects(run({ stderr: "Error 403 PERMISSION_DENIED", code: 1 }, { ANTIGRAVITY_AUTH_JSON: '{"t":"x"}' }), (e) => e instanceof LoginError && /Antigravity login.*\(403\)/.test(e.message));
  await assert.rejects(run({ stderr: "retrying in 1.403s, then failed", code: 1 }), (e) => !(e instanceof LoginError), "a delay isn't a 403");
  // Google's own reason goes along, and the steps fit where it ran: a terminal names the variable, Actions the secret.
  const leaked = { stdout: `${JSON.stringify({ event: "result", result: { status: "ERROR", error: "Error 403. Your API key was reported as leaked. Please use another API key." } })}\n` };
  await assert.rejects(withEnv({ GITHUB_ACTIONS: undefined }, () => run(leaked)), (e) => e instanceof LoginError && /in GEMINI_API_KEY/.test(e.message) && !/push a commit/.test(e.message) && /reported as leaked/.test(e.message) && /Google Cloud Console/.test(e.message));
  await assert.rejects(withEnv({ GITHUB_ACTIONS: "true" }, () => run(leaked)), (e) => e instanceof LoginError && /GEMINI_API_KEY secret/.test(e.message) && /push a commit/.test(e.message) && /reported as leaked/.test(e.message));
  await assert.rejects(run({ stderr: "Request failed with status 403.", code: 1 }), LoginError, "a 403 at the end of a sentence");
  // A checker's fallback logs the first 500 characters: Google's reason, up to 400 of them, comes first, so it fits.
  await assert.rejects(withEnv({ GITHUB_ACTIONS: "true" }, () => run(leaked)), (e) => /reported as leaked/.test(e.message.slice(0, 120)));
  const blocked = `Requests to this API generativelanguage.googleapis.com method google.ai.generativelanguage.v1beta.GenerativeService.StreamGenerateContent are blocked.`;
  await assert.rejects(run({ stderr: `Error 403, Message: ${blocked}`, code: 1 }), (e) => e.message.slice(0, 500).includes("are blocked"));
});

test("a token quoted alone, out of the login file, is removed from the answer", async () => {
  const login = JSON.stringify({ token: { access_token: "ya29.access-token-value-123", refresh_token: "1//refresh-token-value-456" } });
  const answer = `${JSON.stringify({ event: "result", result: { status: "SUCCESS", structured_output: { summary: "found 1//refresh-token-value-456 and ya29.access-token-value-123" } } })}\n`;
  const agy = fakeAgy({ stdout: answer });
  const r = await withEnv({ PATH: `${agy.dir}:${process.env.PATH}`, ANTIGRAVITY_AUTH_JSON: login, GEMINI_API_KEY: undefined }, () => runAntigravity({ cwd: temp("scrub"), prompt: "x", schema: {} }));
  assert.equal(r.output.summary, "found [removed] and [removed]");
});

test("a killed run's home folder, with its login, is removed by a later run, and nothing else is", () => {
  const base = temp("base");
  const old = Date.now() / 1000 - 7 * 3600;
  for (const name of ["home-Ab12Cd", "home-Fresh1", "home-test-Ab12Cd", "other-Ab12Cd"]) {
    mkdirSync(join(base, name, ".gemini"), { recursive: true });
    if (name !== "home-Fresh1") utimesSync(join(base, name), old, old);
  }
  sweepStaleHomes(base);
  assert.ok(!existsSync(join(base, "home-Ab12Cd")), "an old home folder");
  assert.ok(existsSync(join(base, "home-Fresh1")), "one a run may still use");
  assert.ok(existsSync(join(base, "home-test-Ab12Cd")), "a name that isn't a run's");
  assert.ok(existsSync(join(base, "other-Ab12Cd")));
});

test("in GitHub Actions the home folder goes in the runner's temp folder, which the runner empties", () => {
  // With the user's id, so users on one machine never share it.
  assert.equal(homeBase({ RUNNER_TEMP: "/home/runner/work/_temp" }), `/home/runner/work/_temp/mergelight-agy-${process.getuid()}`);
  assert.equal(homeBase({}), join(tmpdir(), `mergelight-agy-${process.getuid()}`));
});

test("the folder for logins must be this user's own and closed to others, or no login goes in it", () => {
  const base = temp("runner");
  const path = safeAgyHomes({ RUNNER_TEMP: base });
  assert.equal(statSync(path).mode & 0o777, 0o700);
  chmodSync(path, 0o755);
  assert.throws(() => safeAgyHomes({ RUNNER_TEMP: base }), /isn't a private folder/, "one others can open");
  rmSync(path, { recursive: true });
  mkdirSync(join(base, "elsewhere"), { mode: 0o700 });
  symlinkSync(join(base, "elsewhere"), path);
  assert.throws(() => safeAgyHomes({ RUNNER_TEMP: base }), /isn't a private folder/, "a link to another folder");
});

test("Antigravity never runs a job", async () => {
  await assert.rejects(runAntigravity({ cwd: temp("job"), prompt: "x", schema: {}, edit: true }), /only review/);
});

test("a plan's reset countdown becomes a time in UTC, rounded up to the minute", () => {
  const now = Date.UTC(2026, 10, 29, 22, 0, 0);
  assert.equal(agyResets("HTTP 429: Individual quota reached. Resets in 37m22s", now), "Nov 29, 10:38 PM UTC");
  assert.equal(agyResets("RESOURCE_EXHAUSTED (code 429): You have exhausted your capacity on this model. Your quota will reset after 1h29m57s.", now), "Nov 29, 11:30 PM UTC");
  assert.equal(agyResets("Weekly limit reached. Resets in 3d4h", now), "Dec 3, 2:00 AM UTC");
  assert.equal(agyResets("Error 429 RESOURCE_EXHAUSTED retryDelay: 3.401s", now), null, "a retry delay isn't a reset");
  assert.equal(agyResets("429 RESOURCE_EXHAUSTED", now), null);
});
