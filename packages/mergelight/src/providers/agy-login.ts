import { realpathSync } from "node:fs";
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
  return join(env.RUNNER_TEMP || tmpdir(), "mergelight-agy");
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
