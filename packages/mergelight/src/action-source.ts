import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./run.js";

/** The source of an action a changed workflow uses. Reviewers have no network, so it has to reach them in the prompt. */
export interface ActionSource {
  uses: string;
  files: { path: string; text: string }[];
}

/** What a review couldn't see of an action, so its comment can say so. */
export interface NotRead {
  uses: string;
  /** "program": only the definition was read, not the Node program or Docker image it runs. "unreadable": nothing was. */
  why: "program" | "unreadable";
}

/** A Node or Docker action's definition only names what it runs. */
const RUNS_A_PROGRAM = /^[ \t]*using:[ \t]*["']?(?:node\d*|docker)\b/m;

export function notRead(sources: ActionSource[]): NotRead[] {
  return sources.flatMap((s): NotRead[] => {
    if (!s.files.length) return [{ uses: s.uses, why: "unreadable" }];
    return RUNS_A_PROGRAM.test(s.files[0]!.text) ? [{ uses: s.uses, why: "program" }] : [];
  });
}

/** The only places GitHub runs these from. */
const WORKFLOW_FILE = /^\.github\/workflows\/[^/]+\.ya?ml$|^\.github\/actions\/(.+\/)?action\.ya?ml$/;
const USES = /^[ \t]*(?:-[ \t]+)?uses:[ \t]*["']?([^"'\s#]+)/gm;
const REMOTE = /^([\w.-]+)\/([\w.-]+)((?:\/[\w.-]+)*)@([\w./-]+)$/;
/** Scripts a composite action runs from its own folder. */
const OWN_SCRIPT = /(?:GITHUB_ACTION_PATH|github\.action_path)(?:\s*\}\}|\})?["']?\/([\w./-]+)/g;
/** GitHub's own actions are widely read, and reading them would crowd out the rest. */
const WELL_KNOWN = new Set(["actions", "github"]);
/** The action running this review. A customer can't fix its code, so a finding about it would only be noise on their pull request. */
const OURS = /^mergelightai\/mergelight(?:\/|@)/i;

const MAX_ACTIONS = 6;
const MAX_SCRIPTS = 6;
const MAX_FILE = 30_000;
/** All of it goes in the verifier's prompt, whose failure ends the review, so a pull request mustn't be able to overfill it. */
const MAX_TOTAL = 90_000;

/** Every remote action and reusable workflow these changed files use, in the order they appear. */
function remoteUses(dir: string, changedPaths: string[]): string[] {
  const used = new Set<string>();
  for (const path of changedPaths.filter((p) => WORKFLOW_FILE.test(p))) {
    let text: string;
    try {
      // A pull request can make this a symlink to anywhere, and a regular file is all a workflow can be.
      if (!lstatSync(join(dir, path)).isFile()) continue;
      text = readFileSync(join(dir, path), "utf8");
    } catch {
      continue;
    }
    for (const [, uses] of text.matchAll(USES)) {
      if (REMOTE.test(uses!) && !uses!.includes("..")) used.add(uses!);
    }
  }
  return [...used];
}

/** The other people's actions and reusable workflows these changed files use, in the order they appear. */
export function actionsUsedBy(dir: string, changedPaths: string[]): string[] {
  return remoteUses(dir, changedPaths).filter((uses) => !WELL_KNOWN.has(uses.split("/")[0]!.toLowerCase()) && !OURS.test(uses));
}

/**
 * Whether a changed workflow runs this Action. Its code never reaches the review, so without being told
 * what it checks, a reviewer guesses that the workflow around it has to.
 */
export function usesMergelight(dir: string, changedPaths: string[]): boolean {
  return remoteUses(dir, changedPaths).some((uses) => OURS.test(uses));
}

/**
 * Mergelight's own releases: each tag name, and the commit each tag points to, mapped to the release's
 * name. From git, which needs no token and has no rate limit. Null when git can't reach GitHub, so the
 * review reads the workflow files like any others.
 */
export async function mergelightReleases(): Promise<Map<string, string> | null> {
  try {
    const out = await run("git", ["ls-remote", "--tags", "https://github.com/mergelightai/mergelight.git"], { timeoutMs: 20_000 });
    if (out.code !== 0) return null;
    const releases = new Map<string, string>();
    for (const line of out.stdout.split("\n")) {
      const m = /^([0-9a-f]{40})\trefs\/tags\/(v[\w.-]+?)(\^\{\})?$/i.exec(line.trim());
      if (!m) continue;
      const [, sha, name] = m;
      releases.set(name!, name!);
      // A commit with several tags, such as v0 and v0.1.27, goes by the longest: the exact release.
      const known = releases.get(sha!.toLowerCase());
      if (!known || name!.length > known.length) releases.set(sha!.toLowerCase(), name!);
    }
    return releases.size ? releases : null;
  } catch {
    return null;
  }
}

/** Keys that run code of their own in a job: a step's script, or a container image that the steps run in. */
const RUNS_CODE = /(?:^|[\s{,"'[])(?:run|container|services)["']?[ \t]*:/m;
/**
 * YAML that can spell a key without writing it plainly: a {flow: mapping}, an escape such as "\x72un", or
 * an explicit "? key". Mergelight's files need none of these, so a file with one is read like any other.
 */
const HIDDEN_KEY = /[{}\\]|(?:^|\s)\?(?:\s|$)/m;
/** Every uses: key, also in YAML's {flow: style}, which the line-based USES above doesn't see. */
const ANY_USES = /(?:^|[\s{,"'])uses["']?[ \t]*:[ \t]*["']?([^"'\s,}\]]*)/gm;
const OURS_PINNED = /^mergelightai\/mergelight@([\w.-]+)$/i;

/**
 * The changed workflow files that are Mergelight's own setup: every step in them is a published
 * Mergelight release, checked against its tags, and nothing in them runs other code. Mapped to the
 * release they run. A pull request can't make one of these do anything but run Mergelight, so a finding
 * in one is about Mergelight itself, which the team can't change. Any doubt leaves a file out, and the
 * review reads it like any other: a pin to a commit that isn't a release, as a lookalike commit from a
 * fork would be, another action, or a script.
 */
export function ownWorkflowFiles(dir: string, changedPaths: string[], releases: Map<string, string>): Map<string, string> {
  const own = new Map<string, string>();
  for (const path of changedPaths) {
    if (!/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) continue;
    let text: string;
    try {
      if (!lstatSync(join(dir, path)).isFile()) continue;
      text = readFileSync(join(dir, path), "utf8");
    } catch {
      continue;
    }
    // Comments count too: telling one apart from a string takes a YAML parser, and Mergelight's own comments
    // never use these words. A team's comment that does only means the file is read like any other.
    if (RUNS_CODE.test(text) || HIDDEN_KEY.test(text.replace(/\$\{\{[\s\S]*?\}\}/g, ""))) continue;
    const used = [...text.matchAll(ANY_USES)].map((m) => m[1]!);
    const names = used.map((uses) => {
      const ref = OURS_PINNED.exec(uses)?.[1];
      return ref ? releases.get(/^[0-9a-f]{40}$/i.test(ref) ? ref.toLowerCase() : ref) : undefined;
    });
    if (names.length && names.every(Boolean)) own.set(path, names[0]!);
  }
  return own;
}

/**
 * What the summary says of a pull request that only sets up or updates Mergelight: every path it
 * touches is one of Mergelight's own workflow files. Null for any other pull request.
 */
export function ownSetupSummary(own: Map<string, string>, touchedPaths: string[]): string | null {
  if (!own.size || !touchedPaths.length || !touchedPaths.every((p) => own.has(p))) return null;
  const versions = [...new Set(touchedPaths.map((p) => own.get(p)!))];
  const what = versions.length === 1 ? "a published release" : "published releases";
  return `This pull request only sets up or updates Mergelight. Each workflow file it changes runs nothing but Mergelight ${versions.join(" and ")}, ${what}, which Mergelight checked against its own release tags.`;
}

/**
 * Reads without a token, so public code is all this can reach. A pull request chooses these names,
 * and must not be able to pull someone's private repository into a prompt with the reader's access.
 */
async function readFile(owner: string, repo: string, ref: string, path: string, fetchImpl: typeof fetch): Promise<string | null> {
  try {
    const res = await fetchImpl(`https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path}`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const text = await res.text();
    return text.length > MAX_FILE ? `${text.slice(0, MAX_FILE)}\n(cut off here, the file is longer)` : text;
  } catch {
    return null;
  }
}

/**
 * Fetches each action's definition and the scripts it runs from its own folder. Anything that can't be
 * read, or is past the limits, comes back with no files, so a review never fails over it and reviewers
 * know what they didn't see.
 */
export async function fetchActionSources(uses: string[], fetchImpl: typeof fetch = fetch): Promise<ActionSource[]> {
  const sources = await Promise.all(
    uses.map(async (use, i): Promise<ActionSource> => {
      if (i >= MAX_ACTIONS) return { uses: use, files: [] };
      const [, owner, repo, sub, ref] = REMOTE.exec(use)!;
      const folder = sub!.replace(/^\//, "");
      const prefix = folder && `${folder}/`;
      const reusable = /\.ya?ml$/.test(folder);
      let main: { path: string; text: string } | null = null;
      for (const path of reusable ? [folder] : [`${prefix}action.yml`, `${prefix}action.yaml`]) {
        const text = await readFile(owner!, repo!, ref!, path, fetchImpl);
        if (text !== null) {
          main = { path, text };
          break;
        }
      }
      if (!main) return { uses: use, files: [] };
      const scripts = [...new Set([...main.text.matchAll(OWN_SCRIPT)].map((m) => m[1]!))].filter((p) => !p.includes("..")).slice(0, MAX_SCRIPTS);
      const read = await Promise.all(
        scripts.map(async (script) => {
          const path = `${prefix}${script}`;
          const text = await readFile(owner!, repo!, ref!, path, fetchImpl);
          return text === null ? null : { path, text };
        }),
      );
      return { uses: use, files: [main, ...read.filter((f) => f !== null)] };
    }),
  );
  let room = MAX_TOTAL;
  return sources.map((source) => {
    const files = source.files.filter((f) => {
      if (f.text.length > room) return false;
      room -= f.text.length;
      return true;
    });
    // Without its definition, the scripts left over say little.
    return { ...source, files: files[0] === source.files[0] ? files : [] };
  });
}
