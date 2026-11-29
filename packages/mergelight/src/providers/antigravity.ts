import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CODE_SERVER_NAME, CODE_SERVER_TOOLS } from "../mcp/code-server.js";
import { run } from "../run.js";
import { agyHomes, safeAgyHomes, tokensIn } from "./agy-login.js";
import { agentEnv, LimitError, LoginError, scrubSecrets } from "./codex.js";
import type { ModelOptions, ModelResult } from "./index.js";

/**
 * Google's Antigravity CLI (agy), headless. Its login is a Google account's (a Google AI plan), saved
 * as the ANTIGRAVITY_AUTH_JSON secret, or a Gemini API key, billed per use.
 *
 * agy has no read-only switch, and it takes orders from files in its working directory: tested with
 * agy 1.5.19, an MCP server in .agents/mcp_config.json or .agent/mcp_config.json of the checkout was
 * started by a headless run, before any model answered, and hooks in .agents/hooks.json were loaded.
 * The checkout is the pull request's own, so all of that goes before agy starts (removeAgyFiles), agy
 * gets a home folder of its own with nothing in it but the login, and a hook of Mergelight's own lets
 * through only the tools that read files inside the checkout.
 *
 * agy searches code only through its shell, which stays shut: a command in the checkout could run the
 * pull request's code next to the login. So agy gets Mergelight's own code reader instead, as its one
 * MCP server (src/mcp/code-server.ts): read, search, find, list, and a file as an older commit had it,
 * in plain Node, confined to the checkout.
 */

/** Where the code reader's program is, for agy to start. */
const CODE_SERVER = fileURLToPath(new URL("../mcp/code-server.js", import.meta.url));

/** The file in agy's home folder that holds a Google account's login, with file storage forced on. */
export const AGY_TOKEN_FILE = join(".gemini", "antigravity-cli", "antigravity-oauth-token");

/**
 * The tools that only read, and the one that ends the turn. Everything else is refused by the guard.
 * agy 1.5.19 with a Google account's login offers only read_file of these; the others are named in
 * its tool list and kept, so a login that offers them can still search.
 */
export const AGY_READ_TOOLS = ["view_file", "read_file", "grep_search", "find_by_name", "list_dir", "finish"];

/**
 * Folder and file names agy reads instructions, hooks, MCP servers, skills or rules from, in lower case.
 * Names are compared in lower case: a Mac's disk ignores case, so agy opening .agents/mcp_config.json
 * there would read a .AGENTS folder the pull request shipped.
 */
const AGY_FOLDERS = new Set([".agents", ".agent", ".gemini", ".antigravity"]);
const AGY_FILES = new Set(["agents.md", "gemini.md"]);

/**
 * Removes, anywhere in the checkout, what agy would take orders from: .agents, .agent, .gemini and
 * .antigravity folders, and AGENTS.md and GEMINI.md files. A link is removed alone, never followed. The
 * diff still shows them, and the team's conventions reach the prompt from the base branch.
 */
export function removeAgyFiles(checkout: string): void {
  const walk = (dir: string, depth: number) => {
    if (depth > 64) return;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (name === ".git") continue;
      const path = join(dir, name);
      const kind = lstatSync(path, { throwIfNoEntry: false });
      if (!kind) continue;
      // NFKC and an upper-case pass first, so look-alikes a disk may fold, such as a long s or a ligature, match too.
      const lower = name.normalize("NFKC").toUpperCase().toLowerCase();
      if (AGY_FOLDERS.has(lower) || AGY_FILES.has(lower)) {
        rmSync(path, { recursive: kind.isDirectory() && !kind.isSymbolicLink(), force: true });
        continue;
      }
      if (kind.isDirectory()) walk(path, depth + 1);
    }
  };
  walk(checkout, 0);
}

/**
 * The guard agy runs before every tool: only reading tools, and only on paths inside the folders
 * given. Any other tool, a path outside, a path it can't make sense of, or an error of its own: no.
 * Written as plain JavaScript, so it runs with the node that runs Mergelight.
 */
export const GUARD_SCRIPT = `import { realpathSync } from "node:fs";
import { dirname, isAbsolute, resolve, sep } from "node:path";
const allowed = new Set(${JSON.stringify(AGY_READ_TOOLS)});
const server = ${JSON.stringify(CODE_SERVER_NAME)};
const tools = ${JSON.stringify(CODE_SERVER_TOOLS)};
// A call to an MCP tool counts only when it goes to Mergelight's code reader, which checks its own paths.
function toCodeReader(name, args) {
  if (typeof name !== "string") return false;
  // The server's own name, or one of its tools named with it, joined the way MCP clients do.
  const ours = (v) => typeof v === "string" && (v === server || tools.some((t) => ["/", "__", ":", "_", "."].some((s) => v === server + s + t)));
  if (ours(name) || ours(name.replace(/^(mcp__|mcp_|mcp-|mcp:)/, ""))) return true;
  if (!/mcp/i.test(name)) return false;
  // agy 1.5.19 sends call_mcp_tool with ServerName, ToolName and Arguments (seen in a real run).
  const named = Object.entries(args && typeof args === "object" ? args : {});
  const servers = named.filter(([k]) => /server/i.test(k)).map(([, v]) => v);
  const toolNames = named.filter(([k]) => /^tool_?name$/i.test(k)).map(([, v]) => v);
  if (servers.length) return servers.every((v) => v === server) && toolNames.every((v) => tools.includes(v));
  return named.some(([k, v]) => /^(name|tool|tool_?name)$/i.test(k) && ours(v));
}
const roots = JSON.parse(process.env.MERGELIGHT_AGY_ROOTS || "[]");
// agy keeps the code reader's tool descriptions in a folder of its home, and the model reads them before
// a call. Only that folder: the login sits next to it, outside.
const described = JSON.parse(process.env.MERGELIGHT_AGY_DESCRIBED || "[]");
const say = (decision, reason) => { process.stdout.write(JSON.stringify({ decision, reason })); process.exit(0); };
function real(p) {
  let at = p;
  for (let i = 0; i < 100; i++) {
    // The system's realpath: Node's JavaScript one resolves "up/.." as text, without following "up".
    try { return resolve(realpathSync.native(at), p.slice(at.length).replace(/^[\\\\/]+/, "")); } catch {}
    const up = dirname(at);
    if (up === at) return null;
    at = up;
  }
  return null;
}
const inside = (p) => roots.some((r) => p === r || p.startsWith(r.endsWith(sep) ? r : r + sep));
let raw = "";
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  try {
    const call = JSON.parse(raw);
    const name = call?.toolCall?.name;
    if (toCodeReader(name, call.toolCall.args)) say("allow", "Mergelight's code reader, which only reads the checkout.");
    if (!allowed.has(name)) say("deny", "Mergelight's review can only read files in the checkout.");
    // The answer itself names files, and reads nothing.
    if (name === "finish") say("allow", "Ends the turn.");
    const cwd = typeof call.cwd === "string" && call.cwd ? call.cwd : roots[0];
    const paths = [];
    const look = (v, key) => {
      if (typeof v === "string") {
        const k = String(key || "").toLowerCase();
        // A search's own text can start with a slash, like "/api": only arguments that name a place are paths.
        if (/path|file|dir|uri|cwd|root|folder/.test(k) || v.startsWith("~") || v.startsWith("file:")) paths.push(v);
      } else if (Array.isArray(v)) v.forEach((x) => look(x, key));
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) look(x, k);
    };
    look(call.toolCall.args ?? {}, "");
    for (let p of paths) {
      if (p.startsWith("~")) say("deny", "Only files in the checkout.");
      if (p.startsWith("file:")) { try { p = decodeURIComponent(new URL(p).pathname); } catch { say("deny", "Only files in the checkout."); } }
      // No read needs to climb out of a folder, and ".." after a link is where a check and a read disagree.
      if (p.split(/[\\\\/]/).includes("..")) say("deny", "Paths with .. aren't read: name the file inside the checkout.");
      const r = real(isAbsolute(p) ? p : resolve(cwd, p));
      const describes = r && name === "read_file" && described.some((d) => r.startsWith(d.endsWith(sep) ? d : d + sep));
      if (!r || (!inside(r) && !describes)) say("deny", "Only files in the checkout.");
    }
    say("allow", "Reads a file in the checkout.");
  } catch {
    say("deny", "Mergelight's guard couldn't read this tool call.");
  }
});
`;

/**
 * The settings for one run, never saved: no commands, no edits, nothing outside the workspace. Not
 * strict mode: tested with agy 1.5.19, strict asks before every read, which a headless run can't answer,
 * even with an allow rule for the folder. Reads of the folders given are allowed by name, every
 * command is denied, and the guard checks each tool call: it refused writes, edits, commands and web
 * search in a real run in default mode. Plan mode isn't used either: it offered no more safety, since the
 * guard decides, and the default mode is the one that was tested.
 */
export function agySettings(apiKey: boolean, readable: string[] = []): Record<string, unknown> {
  return {
    ...(apiKey ? { modelProvider: "gemini" } : {}),
    toolPermission: "request-review",
    agentMode: "",
    allowNonWorkspaceAccess: false,
    enableTerminalSandbox: true,
    permissions: {
      allow: [...[...new Set(readable.map((dir) => dir.replace(/\/+$/, "")))].filter(Boolean).map((dir) => `read_file(${dir})`), `mcp(${CODE_SERVER_NAME}/*)`],
      deny: ["command(*)"],
    },
  };
}

/** What agy says when its login is missing, refused or ran out. Only its own error output is read for this. */
const LOGIN_FAILURE = /authentication required|authentication failed|authentication expired|please log back in|api key not valid|API_KEY_INVALID|invalid_grant|unauthenticated|(?<![\d.])401(?!\d|\.\d)/i;
/**
 * Google refused the login for this use: a Gemini API key whose project doesn't have the API turned on, or
 * that is restricted from it, answers 403 PERMISSION_DENIED. A login problem, not a broken run, so a checker
 * with it hands the check to the reviewer, as with any login that doesn't work.
 */
const REFUSED = /PERMISSION_DENIED|(?<![\d.])403(?!\d|\.\d)/;
/**
 * A used-up limit. A Google AI plan that ran out says "Individual quota reached" or "You have exhausted your
 * capacity on this model" with HTTP 429, not always with RESOURCE_EXHAUSTED. Without this, a checker whose plan
 * ran out would end the whole review instead of handing the check to the reviewer. A 429 alone isn't one: it can
 * be a short throttle, which a new run gets past.
 */
const QUOTA = /RESOURCE_EXHAUSTED|quota exceeded|exceeded your current quota|quota reached|exhausted your capacity|out of credits|rate limit/i;

const SPAN_UNIT: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 };

/**
 * When a plan's limit resets, from agy's "Resets in 37m22s" or "Your quota will reset after 1h29m57s", as a time
 * in UTC: a countdown would be wrong by the time someone reads the notice. Rounded up to the minute, so a retry
 * at that time isn't early.
 */
export function agyResets(text: string, now = Date.now()): string | null {
  const span = text.match(/\bresets?\s+(?:in|after)\s+((?:\d+\s*[dhms]\s*)+)/i)?.[1];
  if (!span) return null;
  let ms = 0;
  for (const [, count = "0", unit = "s"] of span.matchAll(/(\d+)\s*([dhms])/gi)) ms += Number(count) * (SPAN_UNIT[unit.toLowerCase()] ?? 0);
  if (!ms) return null;
  const at = new Date(Math.ceil((now + ms) / 60_000) * 60_000);
  return `${at.toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} UTC`;
}

export function antigravityLoginMessage(): string {
  return "The Antigravity login didn't work. Save a new one as the ANTIGRAVITY_AUTH_JSON secret (see docs/github-action.md), or check the GEMINI_API_KEY secret, then push a commit.";
}

/** The login agy gets, and the secrets to keep out of anything posted. A Google account's login is used before an API key. */
export function antigravityLogin(env: NodeJS.ProcessEnv = process.env): { token?: string; apiKey?: string } {
  const token = env.ANTIGRAVITY_AUTH_JSON?.trim();
  if (token) return { token };
  const apiKey = env.GEMINI_API_KEY?.trim();
  return apiKey ? { apiKey } : {};
}

/** True when the agy CLI is installed. Login is checked by the run itself. */
export async function antigravityAvailable(): Promise<boolean> {
  try {
    return (await run("agy", ["--version"], { timeoutMs: 15_000 })).code === 0;
  } catch {
    return false;
  }
}

interface AgyResult {
  status?: string;
  response?: string;
  error?: string;
  num_turns?: number;
  structured_output?: unknown;
  usage?: { input_tokens?: number; output_tokens?: number; thinking_tokens?: number; cache_read_tokens?: number };
}

/** The last "result" event of agy's stream-json output, or null when there is none. */
export function agyResult(stdout: string): AgyResult | null {
  let found: AgyResult | null = null;
  for (const line of stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const event = JSON.parse(line) as { event?: string; result?: AgyResult };
      if (event.event === "result" && event.result && typeof event.result === "object") found = event.result;
    } catch {
      // A line that isn't JSON is agy's own chatter.
    }
  }
  return found;
}

/** The name of a run's home folder, inside agyHomes(): this, then the six characters mkdtemp adds. */
const HOME_PREFIX = "home-";
/** A home folder older than this belongs to a run that was killed: no run lasts this long. */
const STALE_MS = 6 * 60 * 60_000;

/**
 * Where a run's home folder goes: one folder for all of them (agyHomes), which Codex's commands can't
 * read when Codex reviews or checks in the same run. In GitHub Actions it is in the runner's own temp
 * folder, which the runner empties after every job, so a job that is cancelled leaves no login behind.
 */
export function homeBase(env: NodeJS.ProcessEnv = process.env): string {
  return agyHomes(env);
}

/**
 * Removes home folders that killed runs left behind, with the login in them. A run removes its own when it
 * ends, but a process that is killed never gets there. Only folders with this exact name, and only old ones.
 */
export function sweepStaleHomes(base: string, now = Date.now()): void {
  let names: string[];
  try {
    names = readdirSync(base);
  } catch {
    return;
  }
  for (const name of names) {
    if (!new RegExp(`^${HOME_PREFIX}[A-Za-z0-9]{6}$`).test(name)) continue;
    const path = join(base, name);
    // One that can't be removed, such as another user's, is left: it never stops this run.
    try {
      const kind = lstatSync(path, { throwIfNoEntry: false });
      if (kind?.isDirectory() && !kind.isSymbolicLink() && now - kind.mtimeMs > STALE_MS) rmSync(path, { recursive: true, force: true });
    } catch {
      // Left as it is.
    }
  }
}

export async function runAntigravity(opts: ModelOptions): Promise<ModelResult> {
  if (opts.deadline && opts.deadline <= Date.now()) throw new Error("there was no time left to start the AI");
  if (opts.edit) throw new Error("Antigravity can only review: jobs run on Codex or Claude.");
  const login = antigravityLogin();
  if (!login.token && !login.apiKey) {
    throw new LoginError(process.env.GITHUB_ACTIONS === "true" ? antigravityLoginMessage() : "Antigravity has no login here: set ANTIGRAVITY_AUTH_JSON or GEMINI_API_KEY.", "Antigravity");
  }

  removeAgyFiles(opts.cwd);
  const base = safeAgyHomes();
  sweepStaleHomes(base);
  const home = mkdtempSync(join(base, HOME_PREFIX));
  try {
    mkdirSync(join(home, ".gemini", "antigravity-cli"), { recursive: true, mode: 0o700 });
    mkdirSync(join(home, ".gemini", "config"), { recursive: true, mode: 0o700 });
    if (login.token) {
      writeFileSync(join(home, AGY_TOKEN_FILE), login.token, { mode: 0o600 });
      chmodSync(join(home, AGY_TOKEN_FILE), 0o600);
    }
    const given = [opts.cwd, ...(opts.readDirs ?? [])];
    const roots = given.map((d) => {
      try {
        return realpathSync(d);
      } catch {
        return d;
      }
    });
    // agy matches a rule against the path as the model wrote it: both the folder as given and where it really is.
    // Where agy keeps the code reader's tool descriptions, which the model reads before it calls one.
    const described = join(realpathSync(home), ".gemini", "antigravity-cli", "mcp", CODE_SERVER_NAME);
    const settings = agySettings(Boolean(!login.token && login.apiKey), [...given, ...roots, described]);
    writeFileSync(join(home, ".gemini", "antigravity-cli", "settings.json"), JSON.stringify(settings));
    // The guard, as a hook for every tool. The shared hooks file is the one agy reads for the user.
    const guard = join(home, "mergelight-guard.mjs");
    writeFileSync(guard, GUARD_SCRIPT);
    const command = `${JSON.stringify(process.execPath)} ${JSON.stringify(guard)}`;
    writeFileSync(join(home, ".gemini", "config", "hooks.json"), JSON.stringify({ "mergelight-guard": { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command, timeout: 20 }] }] } }));
    // The one MCP server: Mergelight's code reader for these folders.
    writeFileSync(join(home, ".gemini", "config", "mcp_config.json"), JSON.stringify({ mcpServers: { [CODE_SERVER_NAME]: { command: process.execPath, args: [CODE_SERVER, JSON.stringify(roots)] } } }));
    const schemaFile = join(home, "schema.json");
    writeFileSync(schemaFile, JSON.stringify(opts.schema));

    // agy's default agent, never a custom one: no --agent, and no agent files, since the checkout's .agents folders
    // are removed and the home is new. Since agy 1.5.17 Google bills a custom agent (--agent, .agents/agents, a
    // plugin's agents and their subagents) at a higher rate of the plan's limits, about 4 times as users measured
    // it (google-antigravity/antigravity-cli issue 1890), so a no-tools agent as a read-only switch would cost 4
    // reviews' worth of quota per review. Checked with agy 1.5.19: this run logs "agentScript=false".
    const args = [
      "--input-format", "stream-json",
      "--output-format", "stream-json",
      "--json-schema", schemaFile,
      "--sandbox",
      "--settings", JSON.stringify(settings),
      ...(opts.readDirs ?? []).flatMap((dir) => ["--add-dir", dir]),
    ];
    if (opts.model) args.push("--model", opts.model);
    if (opts.effort) args.push("--effort", opts.effort);

    const { CLAUDE_CODE_OAUTH_TOKEN: _claude, ANTHROPIC_API_KEY: _anthropic, OPENAI_API_KEY: _openai, CODEX_HOME: _codex, ...rest } = agentEnv();
    const env: NodeJS.ProcessEnv = {
      ...rest,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
      AGY_CLI_DISABLE_AUTO_UPDATE: "1",
      MERGELIGHT_AGY_ROOTS: JSON.stringify(roots),
      MERGELIGHT_AGY_DESCRIBED: JSON.stringify([described]),
      ...(login.apiKey && !login.token ? { GEMINI_API_KEY: login.apiKey } : {}),
    };
    const result = await run("agy", args, {
      cwd: opts.cwd,
      input: `${JSON.stringify({ event: "user", message: { content: opts.prompt } })}\n`,
      timeoutMs: opts.deadline ? Math.max(1, opts.deadline - Date.now()) : (opts.timeoutMs ?? 25 * 60_000),
      env,
    });
    // The login as a whole, and each token inside it: a model could quote one alone.
    const secrets = [login.token, login.apiKey, ...tokensIn(login.token)].filter((v): v is string => typeof v === "string" && v.length >= 16);
    const scrub = (text: string) => secrets.reduce((out, s) => out.split(s).join("[removed]"), scrubSecrets(text));
    if (opts.logFile) {
      mkdirSync(join(opts.logFile, ".."), { recursive: true });
      writeFileSync(opts.logFile, scrub(`${result.stdout}\n--- stderr ---\n${result.stderr}`));
    }

    const parsed = agyResult(result.stdout);
    const own = `${result.stderr}\n${parsed?.error ?? ""}`;
    if (!parsed || parsed.status !== "SUCCESS" || parsed.structured_output === undefined) {
      // A used-up quota first: its message can carry numbers, such as a retry delay, that look like a status.
      // An API key's quota is the key's project's, not a plan's.
      if (QUOTA.test(own)) throw new LimitError(login.apiKey && !login.token ? "Gemini" : "Antigravity", agyResets(own), /\bon this model\b/i.test(own));
      if (LOGIN_FAILURE.test(own)) throw new LoginError(process.env.GITHUB_ACTIONS === "true" ? antigravityLoginMessage() : "Antigravity's login didn't work. Check ANTIGRAVITY_AUTH_JSON or GEMINI_API_KEY.", "Antigravity");
      if (REFUSED.test(own)) {
        // Google's own reason goes along, such as a key reported as leaked, and the steps fit where it ran.
        const actions = process.env.GITHUB_ACTIONS === "true";
        // Google's reason comes first: a checker's fallback logs only the start of the message.
        const said = scrub(own.trim().split("\n").filter(Boolean).slice(-3).join(" ")).slice(0, 400);
        const apiKey = Boolean(login.apiKey && !login.token);
        const what = apiKey ? `the Gemini API key${actions ? "" : " in GEMINI_API_KEY"}` : `the Antigravity login${actions ? "" : " in ANTIGRAVITY_AUTH_JSON"}`;
        const steps = apiKey
          ? actions
            ? "Check that its Google Cloud project has the Gemini API turned on (Google Cloud Console, APIs & Services) and that the key isn't restricted from it, or save another key as the GEMINI_API_KEY secret. Then push a commit."
            : "Check that its Google Cloud project has the Gemini API turned on (Google Cloud Console, APIs & Services) and that the key isn't restricted from it, or set another key."
          : actions
            ? "The account may not be allowed to use Antigravity. Save a login of an account that can, as the ANTIGRAVITY_AUTH_JSON secret, then push a commit."
            : "The account may not be allowed to use Antigravity. Use a login of an account that can.";
        throw new LoginError(`Google refused ${what} (403)${said ? `: ${said.replace(/[.\s]+$/, "")}.` : "."} ${steps}`, "Antigravity");
      }
      const how = parsed ? `status ${parsed.status ?? "unknown"}${parsed.structured_output === undefined && parsed.status === "SUCCESS" ? ", no structured answer" : ""}` : `exit code ${result.code}, no result`;
      const tail = scrub(own.trim().split("\n").slice(-6).join("\n")).slice(0, 600);
      throw new Error(`Antigravity didn't finish (${how}).${opts.logFile ? ` Log: ${opts.logFile}` : ""}\n${tail}`);
    }
    const u = parsed.usage ?? {};
    return {
      output: JSON.parse(scrub(JSON.stringify(parsed.structured_output))),
      model: opts.model ?? null,
      commands: parsed.num_turns ?? 0,
      usage: {
        input_tokens: (u.input_tokens ?? 0) + (u.cache_read_tokens ?? 0),
        output_tokens: (u.output_tokens ?? 0) + (u.thinking_tokens ?? 0),
        cached_input_tokens: u.cache_read_tokens ?? 0,
      },
      cost_usd: null,
    };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
