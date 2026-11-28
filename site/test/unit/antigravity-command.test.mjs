// The line the setup page shows for saving a repo's own Antigravity login, run for real in bash and zsh with stand-ins
// for agy and gh. It must be the line the Action's docs give, save the login agy made in its own folder, and remove
// only that folder, also when its path has a space or a step fails.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const source = readFileSync(new URL('../../src/setup/Setup.tsx', import.meta.url), 'utf8');
const docs = readFileSync(new URL('../../../docs/github-action.md', import.meta.url), 'utf8');
const line = source.match(/const antigravityCommand = \(repo: string\) =>\n\s*`(.*)`;/)?.[1];
const commandFor = (repo) => line.replace('${LOGIN_SECRET[LOGIN_INPUTS.antigravity[0]]}', 'ANTIGRAVITY_AUTH_JSON').replaceAll('${repo}', repo);
const shells = ['bash', 'zsh'].filter((sh) => {
  try {
    execFileSync('sh', ['-c', `command -v ${sh}`], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
});

function run(shell, command, options) {
  try {
    return { status: 0, out: execFileSync(shell, ['-c', command], { ...options, stdio: ['ignore', 'pipe', 'pipe'] }).toString() };
  } catch (err) {
    return { status: err.status, out: String(err.stdout ?? '') };
  }
}

function sandbox(tools) {
  const root = mkdtempSync(join(tmpdir(), 'ml-agy-login-'));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  for (const [name, script] of Object.entries(tools(root))) {
    writeFileSync(join(bin, name), `#!/bin/bash\n${script}`);
    chmodSync(join(bin, name), 0o755);
  }
  return { root, bin };
}

/**
 * Writes a login where agy keeps it with file storage on, under the HOME the line gives it, and notes the folder it ran
 * in: agy loads the agent settings of that folder, so it must be the line's own.
 */
const AGY = 'mkdir -p "$HOME/.gemini/antigravity-cli" && printf \'{"token":"t"}\' > "$HOME/.gemini/antigravity-cli/antigravity-oauth-token" && [ "$(pwd -P)" = "$(cd "$HOME" && pwd -P)" ] && pwd > "$HOME/../../ran-in"\n';

test('the line is the one the docs give', () => {
  assert.ok(line, 'the page builds the line here');
  const fromDocs = docs.match(/^d="\$\(mktemp -d\)" && \(cd "\$d" && HOME="\$d" AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 agy .*$/m)?.[0];
  assert.ok(fromDocs, 'the docs give a line');
  assert.equal(commandFor('<owner/repo>'), fromDocs);
});

for (const shell of shells) {
  test(`${shell}: with a temp folder whose path has a space, it saves agy's login, says so, and removes only its own folder`, () => {
    const { root, bin } = sandbox((r) => ({
      mktemp: `d="${r}/victim folder/tmp.test"\nmkdir -p "$d"\nprintf '%s\\n' "$d"\n`,
      agy: AGY,
      gh: `cat > "${r}/saved.json"\n`,
    }));
    try {
      mkdirSync(join(root, 'victim'));
      writeFileSync(join(root, 'victim', 'keep.txt'), 'keep');
      const { status, out } = run(shell, commandFor('acme/api'), { cwd: root, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
      assert.equal(status, 0, 'the line succeeds');
      assert.equal(readFileSync(join(root, 'saved.json'), 'utf8'), '{"token":"t"}', 'gh got the new login');
      assert.match(out, /Saved the Antigravity login in acme\/api\./, 'and it says so');
      assert.ok(existsSync(join(root, 'victim', 'keep.txt')), 'the folder beside it is untouched');
      assert.equal(execFileSync('ls', ['-A', join(root, 'victim folder')]).toString(), '', 'and its own folder is gone');
      assert.ok(existsSync(join(root, 'ran-in')), "agy ran in the line's own folder, not the one the person is in");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell}: when gh can't save the login, the line fails with gh's result, never says it saved, and removes its folder`, () => {
    const { root, bin } = sandbox((r) => ({
      mktemp: `d="${r}/temp/tmp.test"\nmkdir -p "$d"\nprintf '%s\\n' "$d"\n`,
      agy: AGY,
      gh: 'echo "HTTP 403: Resource not accessible" >&2\nexit 4\n',
    }));
    try {
      const { status, out } = run(shell, commandFor('acme/api'), { cwd: root, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
      assert.equal(status, 4, "the line's result is gh's");
      assert.doesNotMatch(out, /Saved the Antigravity login/, 'no success line');
      assert.equal(execFileSync('ls', ['-A', join(root, 'temp')]).toString(), '', 'and the login it made is removed');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell}: when mktemp fails, it signs in to nothing, saves nothing and removes nothing`, () => {
    const { root, bin } = sandbox((r) => ({
      mktemp: 'echo "mktemp: failed" >&2\nexit 1\n',
      agy: `echo agy >> "${r}/ran"\n`,
      gh: `echo gh >> "${r}/ran"\n`,
      rm: `echo rm >> "${r}/ran"\n`,
    }));
    try {
      const keep = join(root, 'keep');
      mkdirSync(keep);
      writeFileSync(join(keep, 'keep.txt'), 'keep');
      const { status } = run(shell, commandFor('acme/api'), { cwd: keep, env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` } });
      assert.notEqual(status, 0, 'the line fails');
      assert.equal(existsSync(join(root, 'ran')), false, 'agy, gh and rm never ran');
      assert.equal(execFileSync('ls', ['-A', keep]).toString().trim(), 'keep.txt', 'and nothing was written or removed');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}
