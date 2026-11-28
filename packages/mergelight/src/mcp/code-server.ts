import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../run.js";
import { serve, SERVER_VERSION, type ServerSpec } from "./server.js";

/**
 * Mergelight's own read-only code tools, as an MCP server, for an agent that has no safe way to search
 * code by itself. Antigravity's agy only searches through its shell, and a shell in a pull request's
 * checkout could run the pull request's code next to the AI's login. These tools are plain Node: they
 * read files and never run anything from the checkout. The one program they start is git, with fixed
 * arguments, to show a file as an older commit had it.
 *
 * Every path is followed through links first and must end inside one of the folders the server was
 * started with, so a link the pull request planted can't lead out of the checkout. Links are followed by
 * the operating system (realpath.native), never by Node's JavaScript realpath, which resolves "up/.."
 * as text: a link "evil -> up/../passwd" next to "up -> /etc" and a decoy "passwd" would pass that check
 * while opening the link reads /etc/passwd. What is read is the real path the check saw, never the link.
 */

const real = (p: string) => realpathSync.native(p);

export const CODE_SERVER_NAME = "mergelight_code";
export const CODE_SERVER_TOOLS = ["read_code", "search_code", "find_files", "list_folder", "read_file_at_commit"];

const MAX_FILES = 100_000;
const MAX_READ_BYTES = 5_000_000;
/** read_code reads in pages, so a big file such as a huge pull request's saved diff can still be read. */
const MAX_PAGED_BYTES = 50_000_000;
const MAX_SEARCH_BYTES = 1_000_000;
const MAX_LINE = 2_000;
const READ_LINES = 400;
const MAX_READ_LINES = 2_000;
const SEARCH_RESULTS = 100;
const MAX_SEARCH_RESULTS = 400;
const SEARCH_MS = 20_000;
const LIST_MAX = 1_000;
const FIND_MAX = 500;

class ToolError extends Error {}

/** The folders the server reads, as they really are on disk. The first is the checkout. */
function realRoots(roots: string[]): string[] {
  const out = roots.map((r) => {
    try {
      return real(r);
    } catch {
      return resolve(r);
    }
  });
  if (!out.length) throw new Error("The code server needs a folder to read.");
  return out;
}

const insideOf = (roots: string[], p: string) => roots.some((r) => p === r || p.startsWith(r.endsWith(sep) ? r : r + sep));

/** A path the model gave, as a real path inside the folders, or an error that says why not. */
function place(roots: string[], given: unknown): string {
  const p = typeof given === "string" && given.trim() ? given.trim() : ".";
  if (p.startsWith("~") || /^[a-z]+:/i.test(p)) throw new ToolError(`${p}: only paths inside the checkout can be read.`);
  const abs = isAbsolute(p) ? p : resolve(roots[0]!, p);
  let found: string;
  try {
    found = real(abs);
  } catch {
    throw new ToolError(`${p}: no such file or folder.`);
  }
  if (!insideOf(roots, found)) throw new ToolError(`${p}: only paths inside the checkout can be read.`);
  return found;
}

/** How a path is shown: relative to the checkout when it's in it. */
const shown = (roots: string[], p: string) => {
  const rel = relative(roots[0]!, p);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel.split(sep).join("/") : p;
};

/** True when the start of a file has a NUL byte, as binaries do and text doesn't. */
function looksBinary(file: string): boolean {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(8_192);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).includes(0);
  } finally {
    closeSync(fd);
  }
}

const cut = (line: string) => (line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)} [line cut at ${MAX_LINE} characters]` : line);

function numbered(text: string, offset: unknown, limit: unknown, label: string): string {
  const lines = text.split("\n");
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  const start = Math.max(1, Math.floor(Number(offset) || 1));
  const count = Math.min(MAX_READ_LINES, Math.max(1, Math.floor(Number(limit) || READ_LINES)));
  const end = Math.min(lines.length, start + count - 1);
  if (start > lines.length) return `${label} has ${lines.length} lines; line ${start} is past the end.`;
  const body = lines.slice(start - 1, end).map((l, i) => `${start + i}\t${cut(l)}`).join("\n");
  const more = end < lines.length ? `\n[lines ${start}-${end} of ${lines.length}: read on with offset ${end + 1}]` : "";
  return `${body}${more}`;
}

/** Every file under a folder, as real paths inside the folders. Links to folders aren't followed; .git is skipped. */
function filesUnder(roots: string[], dir: string): { files: string[]; cut: boolean } {
  const files: string[] = [];
  const todo = [dir];
  while (todo.length) {
    const at = todo.pop()!;
    let names: string[];
    try {
      names = readdirSync(at);
    } catch {
      continue;
    }
    for (const name of names.sort()) {
      if (name === ".git") continue;
      const path = join(at, name);
      const kind = lstatSync(path, { throwIfNoEntry: false });
      if (!kind) continue;
      if (kind.isDirectory()) todo.push(path);
      else if (kind.isFile()) files.push(path);
      else if (kind.isSymbolicLink()) {
        // The file the link really leads to, as the system follows it, is the one listed and read.
        try {
          const target = real(path);
          if (insideOf(roots, target) && statSync(target).isFile()) files.push(target);
        } catch {
          // A broken link has nothing to read.
        }
      }
      if (files.length >= MAX_FILES) return { files, cut: true };
    }
  }
  return { files: files.sort(), cut: false };
}

/** A glob as a regular expression: ** for any folders, * and ? inside one name, {a,b} for either. */
export function globRegex(glob: string): RegExp {
  let out = "";
  let depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        const slash = glob[i + 2] === "/";
        out += slash ? "(?:.*/)?" : ".*";
        i += slash ? 2 : 1;
      } else out += "[^/]*";
    } else if (ch === "?") out += "[^/]";
    else if (ch === "{") {
      depth++;
      out += "(?:";
    } else if (ch === "}" && depth > 0) {
      depth--;
      out += ")";
    } else if (ch === "," && depth > 0) out += "|";
    else out += ch.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

/** Whether a path matches a glob. A glob without a slash matches a file's name in any folder. */
function globMatch(glob: string, rel: string): boolean {
  const re = globRegex(glob.replace(/^\.\//, ""));
  return glob.includes("/") ? re.test(rel) : re.test(rel.split("/").pop() ?? rel);
}

function readCode(roots: string[], args: Record<string, unknown>): string {
  const file = place(roots, args.path);
  const info = statSync(file);
  if (info.isDirectory()) throw new ToolError(`${shown(roots, file)} is a folder: use list_folder.`);
  if (info.size > MAX_PAGED_BYTES) throw new ToolError(`${shown(roots, file)} is larger than ${MAX_PAGED_BYTES / 1_000_000} MB.`);
  if (looksBinary(file)) return `${shown(roots, file)} is a binary file.`;
  return numbered(readFileSync(file, "utf8"), args.offset, args.limit, shown(roots, file));
}

function searchCode(roots: string[], args: Record<string, unknown>): string {
  // Models also call the pattern "query" or "regex": either works.
  if (typeof args.pattern !== "string" || !args.pattern) args = { ...args, pattern: typeof args.query === "string" ? args.query : args.regex };
  if (typeof args.pattern !== "string" || !args.pattern) throw new ToolError("pattern is required: a regular expression, as JavaScript writes them.");
  let re: RegExp;
  try {
    re = new RegExp(args.pattern, args.ignore_case === true ? "i" : "");
  } catch (err) {
    throw new ToolError(`pattern isn't a valid regular expression: ${(err as Error).message}`);
  }
  const where = place(roots, args.path);
  const glob = typeof args.glob === "string" && args.glob.trim() ? args.glob.trim() : null;
  const context = Math.min(5, Math.max(0, Math.floor(Number(args.context) || 0)));
  const max = Math.min(MAX_SEARCH_RESULTS, Math.max(1, Math.floor(Number(args.max_results) || SEARCH_RESULTS)));
  const listing = statSync(where).isDirectory() ? filesUnder(roots, where) : { files: [where], cut: false };
  const started = Date.now();
  const out: string[] = [];
  let found = 0;
  let large = 0;
  let stopped: string | null = null;
  for (const file of listing.files) {
    const rel = shown(roots, file);
    if (glob && !globMatch(glob, rel)) continue;
    if (Date.now() - started > SEARCH_MS) {
      stopped = "the search took too long";
      break;
    }
    let text: string;
    try {
      if (statSync(file).size > MAX_SEARCH_BYTES) {
        large++;
        continue;
      }
      if (looksBinary(file)) continue;
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const lines = text.split("\n");
    const line = (j: number, hit: boolean) => `${rel}${hit ? ":" : "-"}${j + 1}${hit ? ":" : "-"}${cut(lines[j]!)}`;
    // Where each line of this file went in the output, so a line first shown as context can become a match.
    const at = new Map<number, number>();
    let last = -1;
    for (let i = 0; i < lines.length; i++) {
      // Very long lines, like minified code, are searched in part, so one can't hold the search up.
      if (!re.test(lines[i]!.slice(0, 4 * MAX_LINE))) continue;
      const from = Math.max(0, i - context, last + 1);
      if (context && out.length && from > last + 1) out.push("--");
      const shownBefore = at.get(i);
      if (shownBefore !== undefined) out[shownBefore] = line(i, true);
      for (let j = from; j <= Math.min(lines.length - 1, i + context); j++) {
        at.set(j, out.length);
        out.push(line(j, j === i));
        last = j;
      }
      found++;
      if (found >= max) {
        stopped = `it reached ${max} matches: narrow it with path or glob`;
        break;
      }
    }
    if (stopped) break;
  }
  const notes = [
    stopped ? `[stopped early: ${stopped}]` : "",
    listing.cut ? `[only the first ${MAX_FILES} files were searched]` : "",
    large ? `[${large} file${large === 1 ? "" : "s"} over ${MAX_SEARCH_BYTES / 1_000_000} MB not searched: read ${large === 1 ? "it" : "them"} with read_code]` : "",
  ].filter(Boolean);
  // A search that stopped early found nothing in what it read: it says so, not that nothing is there.
  if (!found) return [`No matches for /${args.pattern}/${glob ? ` in files matching ${glob}` : ""}${notes.length ? " in the files searched" : ""}.`, ...notes].join("\n");
  return [...out, ...notes].join("\n");
}

function findFiles(roots: string[], args: Record<string, unknown>): string {
  // Models also call the glob "glob", as search_code names it: either works.
  const pattern = typeof args.pattern === "string" && args.pattern.trim() ? args.pattern.trim() : typeof args.glob === "string" ? args.glob.trim() : "";
  if (!pattern) throw new ToolError('pattern is required: a glob such as "**/*.test.ts" or "*.sql".');
  const listing = filesUnder(roots, place(roots, args.path));
  const hits = listing.files.map((f) => shown(roots, f)).filter((rel) => globMatch(pattern, rel));
  const partial = listing.cut ? [`[only the first ${MAX_FILES} files were looked at: narrow it with path]`] : [];
  if (!hits.length) return [`No files match ${pattern}.`, ...partial].join("\n");
  return [...hits.slice(0, FIND_MAX), ...(hits.length > FIND_MAX ? [`[${hits.length - FIND_MAX} more: narrow the pattern]`] : []), ...partial].join("\n");
}

function listFolder(roots: string[], args: Record<string, unknown>): string {
  const dir = place(roots, args.path);
  if (!statSync(dir).isDirectory()) throw new ToolError(`${shown(roots, dir)} is a file: use read_code.`);
  const names = readdirSync(dir).filter((n) => n !== ".git").sort();
  const lines = names.slice(0, LIST_MAX).map((name) => {
    const kind = lstatSync(join(dir, name), { throwIfNoEntry: false });
    return kind?.isDirectory() ? `${name}/` : kind?.isSymbolicLink() ? `${name} (link)` : name;
  });
  if (!lines.length) return `${shown(roots, dir)} is empty.`;
  return [...lines, ...(names.length > LIST_MAX ? [`[${names.length - LIST_MAX} more]`] : [])].join("\n");
}

/** A path as git names it in a commit: relative, with no way to be read as an option or to climb out. */
function repoPath(given: unknown): string {
  const p = typeof given === "string" ? given.trim().replace(/^\.\//, "").replace(/\\/g, "/") : "";
  if (!p || p.startsWith("/") || p.startsWith("-") || p.split("/").some((part) => part === ".." || part === "") || /[\0\n\r]/.test(p)) {
    throw new ToolError("path must be the file's path in the repository, such as src/app.ts.");
  }
  return p;
}

async function readAtCommit(roots: string[], args: Record<string, unknown>): Promise<string> {
  const commit = typeof args.commit === "string" ? args.commit.trim() : "";
  if (!/^[0-9a-f]{7,64}$/i.test(commit)) throw new ToolError("commit must be a commit's hash, such as the merge base the prompt names.");
  const path = repoPath(args.path);
  // Fixed arguments, and no settings but the checkout's own, which Mergelight wrote: no pager, no textconv, no fsmonitor.
  const r = await run("git", ["-c", "core.fsmonitor=false", "-c", "core.pager=cat", "--no-pager", "show", "--no-textconv", `${commit}:${path}`], {
    cwd: roots[0],
    timeoutMs: 15_000,
    // HOME is never the checkout: a .gitconfig the pull request put there must not count, whatever git version reads it.
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", HOME: tmpdir() },
  });
  if (r.code !== 0) throw new ToolError(`${path} at ${commit.slice(0, 12)}: ${(r.stderr.trim().split("\n").pop() ?? "not found").slice(0, 200)}`);
  if (r.stdout.length > MAX_READ_BYTES) throw new ToolError(`${path} at ${commit.slice(0, 12)} is larger than ${MAX_READ_BYTES / 1_000_000} MB.`);
  if (r.stdout.includes("\0")) return `${path} at ${commit.slice(0, 12)} is a binary file.`;
  return numbered(r.stdout, args.offset, args.limit, `${path} at ${commit.slice(0, 12)}`);
}

const PATH_ARG = { type: "string", description: "A path inside the checkout, relative to it or absolute." };
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** The server for these folders. The first one is the checkout, which relative paths start from. */
export function codeServer(folders: string[]): ServerSpec {
  const roots = realRoots(folders);
  const tool = (fn: (roots: string[], args: Record<string, unknown>) => string | Promise<string>) => async (args: Record<string, unknown>) => fn(roots, args);
  return {
    info: { name: CODE_SERVER_NAME, title: "Mergelight code reader", version: SERVER_VERSION },
    instructions:
      "Read-only tools for the checkout under review: read_code reads a file with line numbers, search_code searches file contents with a regular expression, " +
      "find_files finds files by a glob, list_folder lists a folder, and read_file_at_commit shows a file as an older commit had it. Nothing here can write or run code.",
    text: (result) => (typeof result === "string" ? result : JSON.stringify(result)),
    tools: [
      {
        name: "read_code",
        title: "Read a file",
        description: `Read a text file in the checkout, with line numbers. ${READ_LINES} lines at a time unless limit says more (at most ${MAX_READ_LINES}); offset is the first line, from 1.`,
        inputSchema: { type: "object", properties: { path: PATH_ARG, offset: { type: "integer", minimum: 1 }, limit: { type: "integer", minimum: 1, maximum: MAX_READ_LINES } }, required: ["path"], additionalProperties: false },
        annotations: { title: "Read a file", ...READ_ONLY },
        run: tool(readCode),
      },
      {
        name: "search_code",
        title: "Search the code",
        description:
          'Search file contents in the checkout with a regular expression (JavaScript syntax), like grep -n. Each match is "path:line:text"; with context, the lines around it are "path-line-text". ' +
          'path limits it to a folder or one file; glob limits it to files such as "*.ts" or "src/**/*.sql".',
        inputSchema: {
          type: "object",
          properties: {
            pattern: { type: "string" },
            path: PATH_ARG,
            glob: { type: "string" },
            ignore_case: { type: "boolean" },
            context: { type: "integer", minimum: 0, maximum: 5 },
            max_results: { type: "integer", minimum: 1, maximum: MAX_SEARCH_RESULTS },
          },
          required: ["pattern"],
          additionalProperties: false,
        },
        annotations: { title: "Search the code", ...READ_ONLY },
        run: tool(searchCode),
      },
      {
        name: "find_files",
        title: "Find files",
        description: 'Find files in the checkout whose path matches a glob: ** for any folders, * inside a name, {a,b} for either. A glob without a slash matches file names in every folder, such as "*.test.ts".',
        inputSchema: { type: "object", properties: { pattern: { type: "string" }, path: PATH_ARG }, required: ["pattern"], additionalProperties: false },
        annotations: { title: "Find files", ...READ_ONLY },
        run: tool(findFiles),
      },
      {
        name: "list_folder",
        title: "List a folder",
        description: "List what a folder in the checkout holds. Folders end with a slash. Without path, the checkout's top folder.",
        inputSchema: { type: "object", properties: { path: PATH_ARG }, additionalProperties: false },
        annotations: { title: "List a folder", ...READ_ONLY },
        run: tool(listFolder),
      },
      {
        name: "read_file_at_commit",
        title: "Read a file at a commit",
        description: "Read a file as a commit had it, with line numbers: give the commit's hash, such as the merge base, and the file's path in the repository. Use it to see code the pull request removed or changed.",
        inputSchema: {
          type: "object",
          properties: { commit: { type: "string" }, path: { type: "string" }, offset: { type: "integer", minimum: 1 }, limit: { type: "integer", minimum: 1, maximum: MAX_READ_LINES } },
          required: ["commit", "path"],
          additionalProperties: false,
        },
        annotations: { title: "Read a file at a commit", ...READ_ONLY },
        run: tool(readAtCommit),
      },
    ],
  };
}

/** Started as its own program by the agent: the folders to read come as a JSON list. */
if (process.argv[1] && (() => {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})()) {
  const folders = JSON.parse(process.argv[2] ?? "[]") as unknown;
  if (!Array.isArray(folders) || !folders.every((f) => typeof f === "string")) {
    process.stderr.write("mergelight code server: pass the folders to read as a JSON list\n");
    process.exit(2);
  }
  await serve(process.stdin, process.stdout, codeServer(folders as string[]));
}
