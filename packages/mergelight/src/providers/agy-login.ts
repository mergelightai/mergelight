import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Where Antigravity's logins live during a run, and how to find the tokens in one. Its own file, so the
 * Codex provider can hide that place from Codex's commands and take the tokens out of what it posts,
 * without loading the whole Antigravity provider.
 */

/**
 * The folder that holds every Antigravity run's home folder, with the login in it. In GitHub Actions it is
 * in the runner's own temp folder, which the runner empties after every job, also on a self-hosted runner.
 */
export function agyHomes(env: NodeJS.ProcessEnv = process.env): string {
  // The user's id in the name: on a shared machine every user has their own, and none can block another's.
  const uid = typeof process.getuid === "function" ? `-${process.getuid()}` : "";
  return join(env.RUNNER_TEMP || tmpdir(), `mergelight-agy${uid}`);
}

/**
 * Makes the folder above, or checks the one that is there: a real folder, not a link, that this user owns
 * and nobody else can open. Otherwise another user on the machine could read or swap a login put in it.
 */
export function safeAgyHomes(env: NodeJS.ProcessEnv = process.env): string {
  const path = agyHomes(env);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const kind = lstatSync(path);
  const mine = typeof process.getuid !== "function" || kind.uid === process.getuid();
  if (!kind.isDirectory() || kind.isSymbolicLink() || !mine || (process.platform !== "win32" && (kind.mode & 0o077) !== 0)) {
    throw new Error(`${path} isn't a private folder of this user's, so Antigravity's login isn't put in it. Remove it, and run again.`);
  }
  return path;
}

/** The folder above, as written and where it really is, for a sandbox that must hide it. */
export function agyHomesHidden(env: NodeJS.ProcessEnv = process.env): string[] {
  const path = agyHomes(env);
  try {
    return [...new Set([path, realpathSync(path)])];
  } catch {
    return [path];
  }
}

/** Every string inside a login file, such as its access and refresh tokens. Nothing when it isn't JSON. */
export function tokensIn(login: string | undefined): string[] {
  if (!login) return [];
  const found: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") found.push(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  try {
    walk(JSON.parse(login));
  } catch {
    return [];
  }
  return found;
}
