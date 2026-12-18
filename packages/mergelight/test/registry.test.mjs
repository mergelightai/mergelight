// Run with: npm test
// The repository's server.json lists the MCP server in the Official MCP Registry. The registry only accepts it when
// it names a published @mergelight/cli version whose package.json carries the same mcpName, so a release that bumps
// package.json must bump server.json too.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(here, "../package.json"), "utf8"));
const server = JSON.parse(readFileSync(join(here, "../../../server.json"), "utf8"));

test("server.json names the same server and version as the npm package", () => {
  assert.equal(server.name, pkg.mcpName);
  assert.equal(server.version, pkg.version);
  const [npm] = server.packages;
  assert.equal(npm.registryType, "npm");
  assert.equal(npm.identifier, pkg.name);
  assert.equal(npm.version, pkg.version);
});

test("server.json starts the stdio MCP server the CLI ships", () => {
  const [npm] = server.packages;
  assert.deepEqual(npm.packageArguments, [{ type: "positional", value: "mcp" }]);
  assert.deepEqual(npm.transport, { type: "stdio" });
  // The registry caps the description at 100 characters.
  assert.ok(server.description.length <= 100, `description is ${server.description.length} characters`);
});
