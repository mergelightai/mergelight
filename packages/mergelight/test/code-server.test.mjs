import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { codeServer, globRegex } from "../dist/mcp/code-server.js";

/** A small repository with one commit, then a change on top, a link out and a binary file. */
// One folder for every test's files, removed when the tests end.
const tests = realpathSync(mkdtempSync(join(tmpdir(), "mergelight-codetest-")));
process.on("exit", () => rmSync(tests, { recursive: true, force: true }));

function repo() {
  const dir = realpathSync(mkdtempSync(join(tests, "repo-")));
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8" }).trim();
  git("init", "-q");
  mkdirSync(join(dir, "src", "billing"), { recursive: true });
  writeFileSync(join(dir, "src", "billing", "refund.ts"), "export function refund(total: number, amount: number) {\n  return total - amount;\n}\n");
  writeFileSync(join(dir, "src", "app.ts"), 'import { refund } from "./billing/refund";\nconsole.log(refund(10, 2));\n');
  git("add", ".");
  git("commit", "-q", "-m", "base");
  const base = git("rev-parse", "HEAD");
  writeFileSync(join(dir, "src", "billing", "refund.ts"), "export function refund(total: number, amount: number) {\n  if (amount > total) throw new Error('too much');\n  return total - amount;\n}\n");
  symlinkSync("/etc/hosts", join(dir, "leak"));
  writeFileSync(join(dir, "logo.png"), Buffer.from([0x89, 0x50, 0x00, 0x01]));
  writeFileSync(join(dir, "src", "long.ts"), Array.from({ length: 900 }, (_, i) => `const line${i + 1} = ${i + 1};`).join("\n"));
  return { dir, base, tools: Object.fromEntries(codeServer([dir]).tools.map((t) => [t.name, t.run])) };
}

test("read_code reads with line numbers, in pages, and says where to read on", async () => {
  const { tools } = repo();
  const out = await tools.read_code({ path: "src/billing/refund.ts" });
  assert.match(out, /^1\texport function refund/);
  assert.match(out, /^2\t {2}if \(amount > total\)/m);
  const page = await tools.read_code({ path: "src/long.ts", offset: 400, limit: 2 });
  assert.equal(page.split("\n")[0], "400\tconst line400 = 400;");
  assert.match(page, /read on with offset 402/);
  assert.match(await tools.read_code({ path: "logo.png" }), /binary/);
  await assert.rejects(tools.read_code({ path: "src" }), /is a folder/);
});

test("search_code finds matches with context, and can be limited to a folder or a glob", async () => {
  const { tools } = repo();
  const out = await tools.search_code({ pattern: "refund\\(", context: 1 });
  assert.match(out, /^src\/app\.ts:2:console\.log\(refund\(10, 2\)\);$/m);
  assert.match(out, /^src\/billing\/refund\.ts:1:export function refund/m);
  assert.match(out, /^src\/billing\/refund\.ts-2-/m, "a line of context");
  assert.doesNotMatch(await tools.search_code({ pattern: "refund", path: "src/billing" }), /app\.ts/);
  assert.doesNotMatch(await tools.search_code({ pattern: "refund", glob: "refund.*" }), /app\.ts/);
  assert.match(await tools.search_code({ pattern: "REFUND", ignore_case: true, max_results: 1 }), /stopped early/);
  assert.match(await tools.search_code({ pattern: "nowhere-to-be-found" }), /No matches/);
  assert.match(await tools.search_code({ query: "too much" }), /refund\.ts:2:/, "the pattern under another name");
  await assert.rejects(tools.search_code({ pattern: "(" }), /isn't a valid regular expression/);
  // Lines 2 and 3 of refund.ts both match: line 3 is a match, not context for line 2.
  const both = await tools.search_code({ pattern: "amount", path: "src/billing", context: 1 });
  assert.match(both, /^src\/billing\/refund\.ts:2:/m);
  assert.match(both, /^src\/billing\/refund\.ts:3:/m);
  assert.doesNotMatch(both, /^src\/billing\/refund\.ts-3-/m);
  assert.doesNotMatch(await tools.search_code({ pattern: "localhost" }), /leak/, "a link out of the checkout isn't searched");
});

test("find_files and list_folder show what is there, and nothing behind a link out", async () => {
  const { tools } = repo();
  assert.equal(await tools.find_files({ pattern: "**/*.ts" }), ["src/app.ts", "src/billing/refund.ts", "src/long.ts"].join("\n"));
  assert.equal(await tools.find_files({ pattern: "refund.ts" }), "src/billing/refund.ts");
  assert.equal(await tools.find_files({ glob: "refund.ts" }), "src/billing/refund.ts", "the glob under the name search_code uses");
  assert.doesNotMatch(await tools.find_files({ pattern: "*" }), /leak|\.git\//);
  const top = await tools.list_folder({});
  assert.match(top, /^src\/$/m);
  assert.match(top, /^leak \(link\)$/m);
  assert.doesNotMatch(top, /^\.git/m);
});

test("read_file_at_commit shows the base version, and takes only a hash and a plain path", async () => {
  const { tools, base } = repo();
  const old = await tools.read_file_at_commit({ commit: base, path: "src/billing/refund.ts" });
  assert.doesNotMatch(old, /too much/);
  assert.match(old, /^2\t {2}return total - amount;$/m);
  await assert.rejects(tools.read_file_at_commit({ commit: "--output=/tmp/x", path: "a" }), /commit must be/);
  await assert.rejects(tools.read_file_at_commit({ commit: "HEAD", path: "a" }), /commit must be/);
  for (const path of ["../x", "/etc/hosts", "-x", "a//b"]) await assert.rejects(tools.read_file_at_commit({ commit: base, path }), /path must be/, path);
  await assert.rejects(tools.read_file_at_commit({ commit: base, path: "src/nope.ts" }), /nope/);
});

test("nothing outside the checkout can be read, through any path or link", async () => {
  const { tools } = repo();
  for (const path of ["/etc/hosts", "leak", "~/.ssh/id_rsa", "file:///etc/hosts", "../../etc/hosts"]) {
    await assert.rejects(tools.read_code({ path }), /only paths inside the checkout|no such file/, path);
  }
  await assert.rejects(tools.list_folder({ path: "/" }), /only paths inside the checkout/);
  await assert.rejects(tools.search_code({ pattern: "root", path: "/etc" }), /only paths inside the checkout/);
});

test("globs match folders with **, a name with *, and either of {a,b}", () => {
  assert.ok(globRegex("src/**/*.ts").test("src/a/b/c.ts"));
  assert.ok(globRegex("src/**/*.ts").test("src/c.ts"));
  assert.ok(!globRegex("src/*.ts").test("src/a/c.ts"));
  assert.ok(globRegex("*.{ts,tsx}").test("a.tsx"));
  assert.ok(!globRegex("*.ts").test("a.tsx"));
});

test("it speaks MCP over stdio as its own program", async () => {
  const { dir } = repo();
  const program = fileURLToPath(new URL("../dist/mcp/code-server.js", import.meta.url));
  const child = spawn(process.execPath, [program, JSON.stringify([dir])], { stdio: ["pipe", "pipe", "inherit"] });
  const replies = [];
  let buffer = "";
  child.stdout.on("data", (c) => {
    buffer += c;
    let at;
    while ((at = buffer.indexOf("\n")) >= 0) {
      replies.push(JSON.parse(buffer.slice(0, at)));
      buffer = buffer.slice(at + 1);
    }
  });
  const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read_code", arguments: { path: "leak" } } });
  send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "search_code", arguments: { pattern: "too much" } } });
  child.stdin.end();
  await new Promise((resolve) => child.on("close", resolve));
  const byId = Object.fromEntries(replies.map((r) => [r.id, r]));
  assert.equal(byId[1].result.serverInfo.name, "mergelight_code");
  assert.deepEqual(byId[2].result.tools.map((t) => t.name), ["read_code", "search_code", "find_files", "list_folder", "read_file_at_commit"]);
  assert.ok(byId[2].result.tools.every((t) => t.annotations.readOnlyHint === true));
  assert.equal(byId[3].result.isError, true);
  assert.match(byId[3].result.content[0].text, /only paths inside the checkout/);
  assert.match(byId[4].result.content[0].text, /src\/billing\/refund\.ts:2:/);
});

test("a link trick that fools Node's JavaScript realpath can't read outside the checkout", async () => {
  const { dir, tools } = repo();
  const outside = realpathSync(mkdtempSync(join(tests, "outside-")));
  mkdirSync(join(outside, "inner"));
  writeFileSync(join(outside, "secret.txt"), "TOP-SECRET-VALUE");
  // "up" leads out; "evil" goes through it and back up, to a name a decoy file has inside the checkout.
  symlinkSync(join(outside, "inner"), join(dir, "up"));
  symlinkSync("up/../secret.txt", join(dir, "evil"));
  writeFileSync(join(dir, "secret.txt"), "decoy");
  await assert.rejects(tools.read_code({ path: "evil" }), /only paths inside the checkout/);
  assert.doesNotMatch(await tools.search_code({ pattern: "TOP-SECRET" }), /TOP-SECRET-VALUE/);
  assert.doesNotMatch(await tools.find_files({ pattern: "*" }), /^evil$/m);
});

test("search says which large files it skipped", async () => {
  const { dir, tools } = repo();
  writeFileSync(join(dir, "big.txt"), `${"x".repeat(1_100_000)}\nneedle\n`);
  assert.match(await tools.search_code({ pattern: "needle" }), /1 file over 1 MB not searched/);
});
