// The edit the setup page makes to a repo's workflow when someone chooses who reviews and who checks.
// Plain Node: roles.ts has no imports and only erasable types, so Node loads it as it is.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkerFor, connectsAfterMerge, defaultPicksChecker, defaultReviewer, reviewsPullRequests, isStandard, readsPlanLogin, runsOnBase, waitsForBase, stepInScalar, loginsFrom, loginsIn, passesLogin, readRoles, reviewerFixedBy, rolesFor, withInputs, withoutInputs, withRoles } from '../../src/setup/roles.ts';

const template = readFileSync(new URL('../../../examples/mergelight.yml', import.meta.url), 'utf8');
const both = { claude: true, codex: true, antigravity: false };
const claudeOnly = { claude: true, codex: false, antigravity: false };
const codexOnly = { claude: false, codex: true, antigravity: false };
const none = { claude: false, codex: false, antigravity: false };
const antigravityOnly = { claude: false, codex: false, antigravity: true };

/** The lines `after` has that `before` doesn't, when the rest is the same in the same order. */
function added(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  const extra = [];
  let i = 0;
  for (const line of b) {
    if (i < a.length && line === a[i]) i++;
    else extra.push(line);
  }
  assert.equal(i, a.length, 'every old line is still there, in order');
  return extra;
}

test('the real template gets two lines after its last input, and nothing else changes', () => {
  const out = withRoles(template, { reviewer: 'claude', checker: 'codex' });
  assert.deepEqual(added(template, out), ['          provider: claude', '          verify-with: codex']);
  assert.match(out, /gemini-api-key: \$\{\{ secrets\.GEMINI_API_KEY \}\}\n {10}provider: claude\n {10}verify-with: codex\n$/);
});

test('editing twice is the same as editing once', () => {
  const once = withRoles(template, { reviewer: 'codex', checker: 'claude' });
  assert.equal(withRoles(once, { reviewer: 'codex', checker: 'claude' }), once);
  const changed = withRoles(once, { reviewer: 'claude', checker: 'claude' });
  assert.deepEqual(added(template, changed), ['          provider: claude', '          verify-with: claude']);
});

test('lines that are there get their values replaced in place, with their comments and indentation', () => {
  const file = [
    'jobs:',
    '    review:',
    '        steps:',
    '            -   uses: mergelightai/mergelight@v0',
    '                with:',
    '                    provider: codex # who reviews',
    '                    effort: high',
    '                    verify-with: "codex"',
    '                    model: x',
    '',
  ].join('\n');
  const out = withRoles(file, { reviewer: 'claude', checker: 'codex' });
  assert.equal(out, file.replace('provider: codex # who reviews', 'provider: claude # who reviews').replace('verify-with: "codex"', 'verify-with: codex'));
});

test('a missing verify-with goes right after provider', () => {
  const file = 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      provider: codex\n      effort: medium\n';
  assert.equal(withRoles(file, { reviewer: 'claude', checker: 'codex' }), 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      provider: claude\n      verify-with: codex\n      effort: medium\n');
});

test('a missing provider goes right before verify-with', () => {
  const file = 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      effort: medium\n      verify-with: claude\n';
  assert.equal(withRoles(file, { reviewer: 'codex', checker: 'codex' }), 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      effort: medium\n      provider: codex\n      verify-with: codex\n');
});

test('a step without with: gets one, right under uses', () => {
  const file = 'steps:\n  - uses: mergelightai/mergelight@v0\n    env:\n      A: b\n  - run: echo done\n';
  assert.equal(withRoles(file, { reviewer: 'claude', checker: 'codex' }), 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      provider: claude\n      verify-with: codex\n    env:\n      A: b\n  - run: echo done\n');
});

test('an empty with: gets the lines under it', () => {
  const file = 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n  - run: echo done\n';
  assert.equal(withRoles(file, { reviewer: 'claude', checker: 'claude' }), 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      provider: claude\n      verify-with: claude\n  - run: echo done\n');
});

test("uses doesn't have to be the step's first key, and with: can come before it", () => {
  const file = 'steps:\n  - name: Review\n    with:\n      effort: low\n    uses: "mergelightai/mergelight@abc123" # v0.2.0\n  - run: echo\n';
  assert.equal(withRoles(file, { reviewer: 'codex', checker: 'claude' }), 'steps:\n  - name: Review\n    with:\n      effort: low\n      provider: codex\n      verify-with: claude\n    uses: "mergelightai/mergelight@abc123" # v0.2.0\n  - run: echo\n');
});

test("another step's inputs are never touched", () => {
  const file = [
    'steps:',
    '  - uses: someone/else@v1',
    '    with:',
    '      provider: codex',
    '  - uses: mergelightai/mergelight@v0',
    '    with:',
    '      effort: low',
    '  - uses: someone/third@v1',
    '    with:',
    '      verify-with: codex',
    '',
  ].join('\n');
  const out = withRoles(file, { reviewer: 'claude', checker: 'claude' });
  assert.deepEqual(added(file, out), ['      provider: claude', '      verify-with: claude']);
  assert.match(out, /effort: low\n {6}provider: claude\n {6}verify-with: claude\n {2}- uses: someone\/third@v1/);
});

test('comments and blank lines after the last input stay where they are', () => {
  const file = 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      effort: low\n      # a note about effort\n\n  # next comes the summary\n  - run: echo\n';
  assert.equal(withRoles(file, { reviewer: 'claude', checker: 'codex' }), 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      effort: low\n      provider: claude\n      verify-with: codex\n      # a note about effort\n\n  # next comes the summary\n  - run: echo\n');
});

test('a value over several lines is replaced as a whole', () => {
  const file = 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      provider: >-\n        codex\n      effort: low\n';
  assert.equal(withRoles(file, { reviewer: 'claude', checker: 'claude' }), 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      provider: claude\n      verify-with: claude\n      effort: low\n');
});

test('Windows line endings stay Windows line endings', () => {
  const file = template.replace(/\n/g, '\r\n');
  const out = withRoles(file, { reviewer: 'claude', checker: 'codex' });
  assert.equal(out, withRoles(template, { reviewer: 'claude', checker: 'codex' }).replace(/\n/g, '\r\n'));
});

test('a file without a last line ending still comes out whole', () => {
  const file = 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      effort: low';
  assert.equal(withRoles(file, { reviewer: 'claude', checker: 'codex' }), 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      effort: low\n      provider: claude\n      verify-with: codex\n');
});

test("anything it can't place for sure is left alone, so the page can say so", () => {
  const roles = { reviewer: 'claude', checker: 'codex' };
  assert.equal(withRoles('name: x\njobs: {}\n', roles), null, 'no Mergelight step');
  assert.equal(withRoles('steps:\n  # - uses: mergelightai/mergelight@v0\n  - run: echo\n', roles), null, 'only a comment');
  assert.equal(withRoles(`${template}\n  again:\n    steps:\n      - uses: mergelightai/mergelight@v0\n`, roles), null, 'two Mergelight steps');
  assert.equal(withRoles('steps:\n  - uses: mergelightai/mergelight@v0\n    with: { effort: low }\n', roles), null, 'with: on one line');
  assert.equal(withRoles('steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      provider: codex\n      provider: claude\n', roles), null, 'the same input twice');
  assert.equal(withRoles('steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      - provider\n', roles), null, 'a list where inputs should be');
});

test('withInputs can set provider alone, which is what a new repo gets', () => {
  assert.deepEqual(added(template, withInputs(template, [['provider', 'claude']])), ['          provider: claude']);
});

test('readRoles reads what the Action would read', () => {
  assert.deepEqual(readRoles(template), { provider: null, verifyWith: null });
  assert.deepEqual(readRoles(withRoles(template, { reviewer: 'claude', checker: 'codex' })), { provider: 'claude', verifyWith: 'codex' });
  const quoted = 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      provider: "codex" # here\n      verify-with: \'claude\'\n';
  assert.deepEqual(readRoles(quoted), { provider: 'codex', verifyWith: 'claude' });
  // The Action compares the value as it is, so Codex is no AI to it, and neither is a value over more lines.
  const odd = 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      provider: Codex\n      verify-with: |\n        claude\n';
  assert.deepEqual(readRoles(odd), { provider: null, verifyWith: null });
  const expression = 'steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n      provider: ${{ vars.WHO }}\n      verify-with:\n';
  assert.deepEqual(readRoles(expression), { provider: null, verifyWith: null });
  assert.equal(readRoles('name: x\n'), null);
});

test("rolesFor uses the Action's defaults for anything the workflow leaves out", () => {
  const unset = { provider: null, verifyWith: null };
  assert.deepEqual(rolesFor(unset, claudeOnly), { reviewer: 'claude', checker: 'claude' });
  assert.deepEqual(rolesFor(unset, codexOnly), { reviewer: 'codex', checker: 'codex' });
  assert.deepEqual(rolesFor(unset, none), { reviewer: 'codex', checker: 'codex' });
  assert.deepEqual(rolesFor(unset, both), { reviewer: 'codex', checker: 'claude' }, 'with both, the other AI checks');
  assert.deepEqual(rolesFor({ provider: 'claude', verifyWith: null }, both), { reviewer: 'claude', checker: 'codex' });
  assert.deepEqual(rolesFor({ provider: 'claude', verifyWith: null }, codexOnly), { reviewer: 'claude', checker: 'claude' }, 'without both, the reviewer checks');
  assert.deepEqual(rolesFor({ provider: 'codex', verifyWith: 'codex' }, both), { reviewer: 'codex', checker: 'codex' }, 'a value in the file always wins');
});

test('loginsFrom knows which secret belongs to which AI', () => {
  assert.deepEqual(loginsFrom(['CLAUDE_CODE_OAUTH_TOKEN']), claudeOnly);
  assert.deepEqual(loginsFrom(['ANTHROPIC_API_KEY', 'OTHER']), claudeOnly);
  assert.deepEqual(loginsFrom(['CODEX_AUTH_JSON']), codexOnly);
  assert.deepEqual(loginsFrom(['OPENAI_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']), both);
  assert.deepEqual(loginsFrom([]), none);
});

const step = (lines) => `steps:\n  - uses: mergelightai/mergelight@v0\n    with:\n${lines.map((l) => `      ${l}\n`).join('')}`;

test('isStandard: only a step written the way setup writes it can be read and changed for sure', () => {
  assert.equal(isStandard(template), true, 'the template');
  assert.equal(isStandard(withRoles(template, { reviewer: 'claude', checker: 'codex' })), true, 'with roles set');
  assert.equal(isStandard(step(['claude-code-oauth-token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }} # ours', 'model: opus'])), true, 'some inputs left out, others added, a comment');
  assert.equal(isStandard(step(['codex-auth-json: ${{ secrets.TEAM_CODEX }}'])), false, 'a login from another secret');
  assert.equal(isStandard(step(['codex-auth-json: ${{ secrets.CODEX_AUTH_JSON }}', 'auth-secret-name: CODEX_AUTH_JSON'])), false, 'auth-secret-name');
  assert.equal(isStandard(step(['claude-code-oauth-token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN || secrets.OLD }}'])), false, 'a fallback');
  assert.equal(isStandard(step(['anthropic-api-key: ""'])), false, 'an empty login');
  assert.equal(isStandard(step(['provider: ${{ vars.WHO }}'])), false, 'an expression');
  assert.equal(isStandard(step(['provider: &who claude'])), false, 'a YAML anchor');
  assert.equal(isStandard(step(['antigravity-auth-json: ${{ secrets.ANTIGRAVITY_AUTH_JSON }}', 'provider: antigravity'])), true, 'an Antigravity login from its own secret');
  assert.equal(isStandard(step(['gemini-api-key: ${{ secrets.GEMINI_API_KEY }}', 'verify-with: antigravity'])), true, 'a Gemini API key from its own secret');
  assert.equal(isStandard(step(['antigravity-auth-json: ${{ secrets.TEAM_GOOGLE }}'])), false, 'an Antigravity login from another secret');
  assert.equal(isStandard(step(['provider: *who'])), false, 'an alias');
  assert.equal(isStandard('name: x\n'), false, 'no step');
});

test('loginsIn counts a login only where the step reads its secret', () => {
  const claudeStep = step(['claude-code-oauth-token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}']);
  // An API key the repo keeps for its own app isn't a login when the step never reads it.
  assert.deepEqual(loginsIn(claudeStep, ['CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY']), claudeOnly);
  assert.deepEqual(loginsIn(template, ['CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY']), both);
  assert.deepEqual(loginsIn(null, ['CODEX_AUTH_JSON']), codexOnly, 'without a workflow, the secrets tell');
});

test('a login waits for the merge only when it would move reviews the person chose to keep', () => {
  const unset = { provider: null, verifyWith: null };
  const keepClaude = { reviewer: 'claude', checker: 'codex' };
  assert.equal(connectsAfterMerge(unset, claudeOnly, keepClaude, 'codex'), true, 'Claude reviews only as the one login, so ChatGPT would take over');
  assert.equal(connectsAfterMerge({ provider: 'claude', verifyWith: null }, claudeOnly, keepClaude, 'codex'), false, 'a file that names Claude keeps Claude');
  assert.equal(connectsAfterMerge(unset, claudeOnly, { reviewer: 'codex', checker: 'claude' }, 'codex'), true, 'moving reviews to ChatGPT waits for the merge too, since nobody approved it yet');
  assert.equal(connectsAfterMerge(unset, codexOnly, { reviewer: 'codex', checker: 'claude' }, 'claude'), false, 'a Claude login never moves reviews away from ChatGPT');
  assert.equal(connectsAfterMerge(unset, claudeOnly, keepClaude, null), false, 'nothing to connect');
  assert.equal(connectsAfterMerge(unset, none, { reviewer: 'claude', checker: 'claude' }, 'claude'), false, 'a first login moves no live review');
  assert.equal(connectsAfterMerge(unset, antigravityOnly, { reviewer: 'antigravity', checker: 'codex' }, 'codex'), true, 'Antigravity reviews only as the one login, so ChatGPT would take over');
  assert.equal(connectsAfterMerge(unset, claudeOnly, { reviewer: 'claude', checker: 'antigravity' }, 'antigravity'), false, 'an Antigravity login never moves reviews away from Claude');
  assert.equal(connectsAfterMerge(unset, codexOnly, { reviewer: 'codex', checker: 'antigravity' }, 'antigravity'), false, 'nor away from ChatGPT');
});

test("Antigravity reviews and checks by the Action's own order", () => {
  const unset = { provider: null, verifyWith: null };
  assert.equal(defaultReviewer(antigravityOnly), 'antigravity', 'the only login');
  assert.equal(defaultReviewer({ ...claudeOnly, antigravity: true }), 'claude', 'Claude before Antigravity');
  assert.equal(defaultReviewer({ ...codexOnly, antigravity: true }), 'codex', 'ChatGPT before Antigravity');
  assert.equal(defaultReviewer(none), 'codex');
  assert.deepEqual(rolesFor(unset, antigravityOnly), { reviewer: 'antigravity', checker: 'antigravity' });
  assert.deepEqual(rolesFor(unset, { ...codexOnly, antigravity: true }), { reviewer: 'codex', checker: 'antigravity' }, 'the other AI with a login checks');
  assert.deepEqual(rolesFor(unset, { claude: true, codex: true, antigravity: true }), { reviewer: 'codex', checker: 'claude' }, 'Claude first, then Codex, then Antigravity');
  assert.deepEqual(rolesFor({ provider: 'antigravity', verifyWith: null }, { ...claudeOnly, antigravity: true }), { reviewer: 'antigravity', checker: 'claude' });
  assert.deepEqual(rolesFor({ provider: 'antigravity', verifyWith: null }, claudeOnly), { reviewer: 'antigravity', checker: 'antigravity' }, 'a reviewer without a login checks itself');
  assert.deepEqual(readRoles(step(['provider: antigravity', 'verify-with: antigravity'])), { provider: 'antigravity', verifyWith: 'antigravity' });
});

test("a checker is left to the Action's default only where the default picks it", () => {
  assert.equal(defaultPicksChecker({ reviewer: 'claude', checker: 'codex' }, claudeOnly), true, 'two AIs: the other one checks');
  assert.equal(defaultPicksChecker({ reviewer: 'codex', checker: 'claude' }, claudeOnly), true);
  assert.equal(defaultPicksChecker({ reviewer: 'codex', checker: 'antigravity' }, claudeOnly), false, 'Claude has a login, and the default takes it first');
  assert.equal(defaultPicksChecker({ reviewer: 'antigravity', checker: 'codex' }, claudeOnly), false, 'so with Antigravity reviewing');
  assert.equal(defaultPicksChecker({ reviewer: 'codex', checker: 'antigravity' }, none), true, 'no other login');
});

test('the page suggests a connected checker first, and else the other of Claude and ChatGPT', () => {
  assert.equal(checkerFor('codex', both), 'claude');
  assert.equal(checkerFor('claude', claudeOnly), 'codex');
  assert.equal(checkerFor('codex', { ...codexOnly, antigravity: true }), 'antigravity', 'Antigravity is connected, Claude is not');
  assert.equal(checkerFor('antigravity', antigravityOnly), 'claude');
  assert.equal(checkerFor('antigravity', { ...antigravityOnly, codex: true }), 'codex');
});

test('loginsFrom and loginsIn count an Antigravity login or a Gemini key, also an organization\'s', () => {
  assert.deepEqual(loginsFrom(['ANTIGRAVITY_AUTH_JSON']), antigravityOnly);
  assert.deepEqual(loginsFrom(['GEMINI_API_KEY']), antigravityOnly);
  assert.deepEqual(loginsFrom(['ANTIGRAVITY_AUTH_JSON'], ['ANTIGRAVITY_AUTH_JSON']), antigravityOnly, 'it is never saved back, so a shared one works');
  assert.deepEqual(loginsIn(template, ['GEMINI_API_KEY']), antigravityOnly);
  assert.deepEqual(loginsIn(step(['claude-code-oauth-token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}']), ['ANTIGRAVITY_AUTH_JSON']), none, 'a step that never reads it');
});

test('choosing Antigravity adds the lines that pass its login, once, and only when the step has none', () => {
  // A workflow from before the page knew Antigravity.
  const old = template.replace('          antigravity-auth-json: ${{ secrets.ANTIGRAVITY_AUTH_JSON }}\n          gemini-api-key: ${{ secrets.GEMINI_API_KEY }}\n', '');
  assert.notEqual(old, template);
  assert.equal(passesLogin(old, 'antigravity'), false);
  const out = withRoles(old, { reviewer: 'codex', checker: 'antigravity' });
  assert.deepEqual(added(old, out), ['          provider: codex', '          verify-with: antigravity', '          antigravity-auth-json: ${{ secrets.ANTIGRAVITY_AUTH_JSON }}', '          gemini-api-key: ${{ secrets.GEMINI_API_KEY }}']);
  assert.equal(isStandard(out), true);
  assert.equal(withRoles(out, { reviewer: 'codex', checker: 'antigravity' }), out, 'editing twice is the same as once');
  assert.deepEqual(added(old, withRoles(old, { reviewer: 'claude', checker: 'codex' })), ['          provider: claude', '          verify-with: codex'], 'no Antigravity, no lines for it');
  assert.deepEqual(added(template, withRoles(template, { reviewer: 'antigravity', checker: 'claude' })), ['          provider: antigravity', '          verify-with: claude'], 'the template passes it already');
  const keyOnly = step(['gemini-api-key: ${{ secrets.GEMINI_API_KEY }}']);
  assert.deepEqual(added(keyOnly, withRoles(keyOnly, { reviewer: 'antigravity', checker: 'antigravity' })), ['      provider: antigravity', '      verify-with: antigravity'], 'a Gemini key is a way in');
});

test('passesLogin tells whether the Mergelight step has any login input for an AI', () => {
  assert.equal(passesLogin(template, 'codex'), true);
  assert.equal(passesLogin(template, 'claude'), true);
  const keyOnly = step(['claude-code-oauth-token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}', 'openai-api-key: ${{ secrets.OPENAI_API_KEY }}']);
  assert.equal(passesLogin(keyOnly, 'codex'), true, 'an API key is a way in');
  assert.equal(passesLogin(step(['claude-code-oauth-token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}']), 'codex'), false);
  assert.equal(passesLogin('steps:\n  - uses: mergelightai/mergelight@v0\n', 'claude'), false, 'a step without with: passes nothing');
  assert.equal(passesLogin('name: x\n', 'claude'), false, 'without the step, nothing');
});

test('reviewerFixedBy: a model, or an effort only one AI takes, ties the review to its AI', () => {
  assert.equal(reviewerFixedBy(template), null);
  assert.equal(reviewerFixedBy(step(['model: opus'])), 'model');
  assert.equal(reviewerFixedBy(step(['effort: high'])), null, 'both AIs take low, medium and high');
  assert.equal(reviewerFixedBy(step(['effort: xhigh'])), 'effort');
  assert.equal(reviewerFixedBy(step(['effort: ${{ vars.EFFORT }}'])), 'effort', "an effort that can't be read counts too");
});

test("an organization's ChatGPT plan login isn't the repo's own, but its API key counts", () => {
  assert.deepEqual(loginsFrom(['CLAUDE_CODE_OAUTH_TOKEN', 'CODEX_AUTH_JSON'], ['CODEX_AUTH_JSON']), claudeOnly);
  assert.deepEqual(loginsFrom(['CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY'], ['OPENAI_API_KEY']), both);
  assert.deepEqual(loginsIn(template, ['CODEX_AUTH_JSON'], ['CODEX_AUTH_JSON']), none);
  assert.deepEqual(loginsIn(template, ['CODEX_AUTH_JSON']), codexOnly, 'without saying which are shared, every secret counts');
});

test('a job with an environment, or a step that runs the jobs, is set up its own way', () => {
  const withEnvironment = template.replace('    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    environment: ai\n');
  assert.notEqual(withEnvironment, template);
  assert.equal(isStandard(withEnvironment), false, 'its secrets are out of sight');
  assert.equal(isStandard(step(['run: jobs'])), false);
  assert.equal(isStandard(step(['run: review'])), true);
});

test("an OpenAI key doesn't stand in for the organization's ChatGPT login, which the Action uses first", () => {
  assert.deepEqual(loginsFrom(['CODEX_AUTH_JSON', 'OPENAI_API_KEY'], ['CODEX_AUTH_JSON']), none);
  assert.deepEqual(loginsIn(template, ['CODEX_AUTH_JSON', 'OPENAI_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'], ['CODEX_AUTH_JSON']), claudeOnly);
  const keyOnly = template.replace('          codex-auth-json: ${{ secrets.CODEX_AUTH_JSON }}\n', '');
  assert.deepEqual(loginsIn(keyOnly, ['CODEX_AUTH_JSON', 'OPENAI_API_KEY'], ['CODEX_AUTH_JSON']), codexOnly, "a workflow that never reads it uses the key");
});

test('only the review job environment makes a workflow customized', () => {
  const deploy = `${template}  deploy:\n    runs-on: ubuntu-latest\n    environment: production\n    steps:\n      - run: echo hi\n`;
  assert.equal(isStandard(deploy), true, "another job's environment doesn't touch the review's secrets");
  const review = template.replace('    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    environment:\n      name: ai\n');
  assert.equal(isStandard(review), false);
});

test('withoutInputs takes a line out, and leaves every other byte', () => {
  const set = withRoles(template, { reviewer: 'claude', checker: 'codex' });
  assert.equal(withoutInputs(set, ['verify-with']), withInputs(template, [['provider', 'claude']]));
  assert.equal(withoutInputs(template, ['verify-with']), template, 'nothing to take out');
  assert.equal(withoutInputs('name: x\n', ['verify-with']), null);
});

test("the development mock's workflow passes both logins, so its repos can try every flow", () => {
  const source = readFileSync(new URL('../../src/setup/github.ts', import.meta.url), 'utf8');
  const body = source.match(/const workflowWith = \(use: string, inputs = ''\) => `(.*)`;/)?.[1];
  assert.ok(body, 'the mock builds its workflow here');
  const yaml = body.replace('${use}', 'v0').replace('${inputs}', '').replaceAll('\\${{', '${{').replaceAll('\\n', '\n');
  assert.equal(isStandard(yaml), true);
  assert.equal(passesLogin(yaml, 'codex') && passesLogin(yaml, 'claude'), true);
});

test('a quoted with or environment key is read as set up its own way, never as a step without inputs', () => {
  const quotedWith = 'steps:\n  - uses: mergelightai/mergelight@v0\n    "with":\n      provider: claude\n';
  assert.equal(readRoles(quotedWith), null);
  assert.equal(isStandard(quotedWith), false);
  const quotedEnvironment = template.replace('    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    "environment": ai\n');
  assert.equal(isStandard(quotedEnvironment), false);
});

test('a step in a run script is an example: never edited, and its workflow is customized', () => {
  const example = `      - run: |\n          cat > fixture.yml <<'EOF'\n          steps:\n            - uses: mergelightai/mergelight@v0\n              with:\n                provider: codex\n          EOF\n`;
  const both = template.replace('      - uses: mergelightai/mergelight@v0\n', `${example}      - uses: mergelightai/mergelight@v0\n`);
  assert.notEqual(both, template);
  assert.equal(stepInScalar(both), true);
  assert.deepEqual(readRoles(both), { provider: null, verifyWith: null }, 'the real step is the one read');
  assert.equal(isStandard(both), false, 'and the page leaves the file to them');
  const only = 'jobs:\n  test:\n    steps:\n' + example;
  assert.equal(readRoles(only), null, 'an example alone is no step');
  assert.equal(withRoles(only, { reviewer: 'claude', checker: 'codex' }), null, 'and is never edited');
  assert.equal(stepInScalar(template), false);
});

test('an empty model or effort is left out, so the reviewer can change', () => {
  assert.equal(reviewerFixedBy(step(['model: ""'])), null);
  assert.equal(reviewerFixedBy(step(['model:'])), null);
  assert.equal(reviewerFixedBy(step(["effort: ''"])), null);
  assert.equal(reviewerFixedBy(step(['model: opus'])), 'model');
});

test('a review on a branch of the Action is set up its own way', () => {
  for (const ref of ['v0', 'v1', 'v0.1.19', 'a'.repeat(40)]) assert.equal(isStandard(template.replace('mergelight@v0', `mergelight@${ref}`)), true, ref);
  for (const ref of ['main', 'feature/x', 'v0.1']) assert.equal(isStandard(template.replace('mergelight@v0', `mergelight@${ref}`)), false, ref);
});

test('input names are read without regard to case, as GitHub reads them', () => {
  assert.deepEqual(readRoles(step(['PROVIDER: codex', 'Verify-With: claude'])), { provider: 'codex', verifyWith: 'claude' });
  assert.equal(reviewerFixedBy(step(['MODEL: opus'])), 'model');
  assert.equal(isStandard(step(['CODEX-AUTH-JSON: ${{ secrets.CODEX_AUTH_JSON }}'])), true);
  assert.equal(passesLogin(step(['Codex-Auth-Json: ${{ secrets.CODEX_AUTH_JSON }}']), 'codex'), true);
  assert.equal(readRoles(step(['provider: codex', 'PROVIDER: claude'])), null, 'the same input twice is not read');
});

test('a step that starts with a multiline if has its uses as a sibling, not inside the if', () => {
  const withIf = template.replace('      - uses: mergelightai/mergelight@v0\n', '      - if: >-\n          github.event.pull_request.draft == false\n        uses: mergelightai/mergelight@v0\n');
  assert.notEqual(withIf, template);
  assert.equal(stepInScalar(withIf), false);
  assert.deepEqual(readRoles(withIf), { provider: null, verifyWith: null });
  assert.equal(isStandard(withIf), true);
});

test('an effort only one AI takes ties the checker too, also beside a model', () => {
  assert.equal(reviewerFixedBy(step(['model: o3', 'effort: xhigh'])), 'effort');
  assert.equal(reviewerFixedBy(step(['model: o3', 'effort: high'])), 'model');
});

test('a step in an anchored run script is an example too', () => {
  const example = `      - run: &fixture |\n          steps:\n            - uses: mergelightai/mergelight@v0\n`;
  const both = template.replace('      - uses: mergelightai/mergelight@v0\n', `${example}      - uses: mergelightai/mergelight@v0\n`);
  assert.equal(stepInScalar(both), true);
  assert.equal(isStandard(both), false);
  assert.deepEqual(readRoles(both), { provider: null, verifyWith: null }, 'and the real step is still the one read');
});

test('a login counts only through the input that reads it, also in a workflow set up its own way', () => {
  // auth-secret-name makes it customized. Its ChatGPT input reads CODEX_AUTH_JSON, which isn't there, and no input reads
  // the app's own OpenAI key.
  const custom = step(['codex-auth-json: ${{ secrets.CODEX_AUTH_JSON }}', 'auth-secret-name: CODEX_AUTH_JSON', 'claude-code-oauth-token: ${{ secrets.TEAM_CLAUDE }}']);
  assert.equal(isStandard(custom), false);
  assert.deepEqual(loginsIn(custom, ['OPENAI_API_KEY', 'TEAM_CLAUDE']), claudeOnly, "an input's own secret counts, an unread key doesn't");
  assert.deepEqual(loginsIn(step(['codex-auth-json: ${{ secrets.A || secrets.B }}']), ['A', 'B']), none, "a fallback can't be told");
  assert.deepEqual(loginsIn('name: x\n', ['CODEX_AUTH_JSON']), none, 'no step reads nothing');
});

test('a workflow on pull_request_target runs the base branch workflow', () => {
  assert.equal(runsOnBase(template), false, 'the template runs on pull_request');
  assert.equal(runsOnBase(template.replace('on:\n  pull_request:\n', 'on:\n  pull_request_target:\n')), true);
  assert.equal(runsOnBase('on: [pull_request_target]\njobs: {}\n'), true);
  assert.equal(runsOnBase('on: [pull_request, pull_request_target]\n'), false, 'with both, a PR run reads its own');
  assert.equal(runsOnBase(null), false);
  // A comment at the start of a line doesn't end the block.
  assert.equal(runsOnBase('on:\n# The PR runs from its base.\n  pull_request_target:\njobs: {}\n'), true);
  assert.equal(runsOnBase('on:\n  pull_request_target:\n# And its own.\n  pull_request:\njobs: {}\n'), false);
});

test("an event is only an event's name: a path or a branch it filters on isn't one", () => {
  assert.equal(runsOnBase('on:\n  pull_request_target:\n    paths-ignore:\n      - src/pull_request.ts\n    branches: [pull_request]\njobs: {}\n'), true, 'filters under the event');
  assert.equal(runsOnBase('on:\n  pull_request_target:\n    paths:\n    - src/pull_request.ts\njobs: {}\n'), true, 'a list set in line with its key');
  assert.equal(runsOnBase('on: { pull_request_target: { paths: [pull_request.ts] } }\n'), true, 'a map on one line');
  assert.equal(runsOnBase('on: pull_request_target # not pull_request\n'), true, 'one event, and a comment');
  assert.equal(runsOnBase('on:\n- pull_request_target\n- push\njobs: {}\n'), true, 'a list right under on');
  assert.equal(runsOnBase('on:\n  - pull_request_target\n  - "pull_request"\n'), false, 'both, in a list');
  assert.equal(runsOnBase('on: { pull_request: {}, pull_request_target: {} }\n'), false, 'both, in a map on one line');
  assert.equal(runsOnBase('on:\n  push:\n    branches: [pull_request_target]\n'), false, 'a branch named like the event');
});

test('events are read in a workflow set in as a whole, and from a list over more lines', () => {
  assert.equal(runsOnBase('  name: x\n  on:\n    pull_request_target:\n      paths: [pull_request.ts]\n  jobs: {}\n'), true, 'the whole root set in');
  assert.equal(runsOnBase('  # x\n  on: [pull_request_target]\n  jobs: {}\n'), true, 'and a list on one line there');
  assert.equal(runsOnBase('on: [\n  pull_request_target, # the base runs\n  push\n]\njobs: {}\n'), true, 'a list over more lines');
  assert.equal(runsOnBase('on: [\n  pull_request,\n  pull_request_target\n]\n'), false, 'both, over more lines');
  assert.equal(runsOnBase('on: {\n  pull_request_target: { branches: [main] }\n}\n'), true, 'a map over more lines');
});

test('a line in a | value that looks like a comment is its text, so new inputs go after it', () => {
  const file = step(['effort: low', 'jobs-why: |', '  #123 is why', '  # and this too', '', '  the end']);
  const out = withRoles(file, { reviewer: 'claude', checker: 'codex' });
  assert.equal(out, `${file}      provider: claude\n      verify-with: codex\n`);
  assert.equal(withoutInputs(file, ['jobs-why']), step(['effort: low']), 'and goes with its input');
  // After a plain value, a deeper comment is still a comment, and stays when that input is replaced.
  const note = step(['provider: codex', '  # the old one', 'effort: low']);
  assert.equal(withRoles(note, { reviewer: 'claude', checker: 'codex' }), step(['provider: claude', 'verify-with: codex', '  # the old one', 'effort: low']));
});

test('readsPlanLogin: the refresh job is only for a review that reads CODEX_AUTH_JSON and saves it back there', () => {
  assert.equal(readsPlanLogin(template), true);
  assert.equal(readsPlanLogin(step(['codex-auth-json: ${{ secrets.TEAM_CODEX }}'])), false, 'another secret');
  assert.equal(readsPlanLogin(step(['codex-auth-json: ${{ secrets.CODEX_AUTH_JSON }}', 'auth-secret-name: TEAM_CODEX'])), false, 'saved to another one');
  assert.equal(readsPlanLogin(step(['codex-auth-json: ${{ secrets.codex_auth_json }}', 'auth-secret-name: CODEX_AUTH_JSON'])), true, 'the same secret, in either case');
  assert.equal(readsPlanLogin(step(['openai-api-key: ${{ secrets.OPENAI_API_KEY }}'])), false, 'no plan login');
});

test("waitsForBase: on pull_request_target, a PR's run asks only for the AIs the branch's workflow uses now", () => {
  const onBase = template.replace('on:\n  pull_request:\n', 'on:\n  pull_request_target:\n');
  const claude = withInputs(onBase, [['provider', 'claude']]);
  assert.equal(waitsForBase(claude, claudeOnly, 'codex'), true, 'Claude reviews and checks there now, so no run asks for ChatGPT');
  assert.equal(waitsForBase(withInputs(onBase, [['provider', 'codex']]), claudeOnly, 'codex'), false, 'ChatGPT reviews there now, so its run asks');
  assert.equal(waitsForBase(withRoles(onBase, { reviewer: 'claude', checker: 'codex' }), claudeOnly, 'codex'), false, 'or checks');
  assert.equal(waitsForBase(withInputs(template, [['provider', 'claude']]), claudeOnly, 'codex'), false, "on pull_request, the PR's run reads its own");
});

test('with both events, the PR runs its own workflow only where pull_request surely runs on its new commits', () => {
  const on = (pr) => `on:\n  pull_request_target:\n  pull_request:${pr}\njobs: {}\n`;
  assert.equal(runsOnBase(on('\n    types: [closed]')), true, 'pull_request only when closed');
  assert.equal(runsOnBase(on('\n    branches: [main]')), true, 'a filter may keep it from running');
  assert.equal(runsOnBase(on(' { types: [opened, synchronize] }')), true, "settings on its own line aren't read");
  assert.equal(runsOnBase(on('\n    types: [opened, synchronize]')), false, 'it runs on new commits');
  assert.equal(runsOnBase(on('\n    types:\n      - opened\n      - synchronize # a commit')), false, 'and with the types in a list');
  assert.equal(runsOnBase(on('')), false, 'and with nothing set');
});

test('a Mergelight step with an anchor is set up its own way, as an alias can use it in another job', () => {
  const anchored = 'jobs:\n  review:\n    steps:\n      - &review\n        uses: mergelightai/mergelight@v0\n        with:\n          codex-auth-json: ${{ secrets.CODEX_AUTH_JSON }}\n  prod:\n    environment: prod\n    steps:\n      - *review\n';
  assert.equal(isStandard(anchored), false);
  assert.equal(isStandard(anchored.replace('- &review\n        uses', '- uses').replace('      - *review\n', '      - run: echo\n').replace('    environment: prod\n', '')), true, 'the same step without one is standard');
});

test('only a workflow that runs on pull requests counts as a review', () => {
  assert.equal(reviewsPullRequests('on:\n  pull_request_review:\n    types: [submitted]\njobs: {}\n'), false, 'the approval workflow never reviews');
  assert.equal(reviewsPullRequests('on:\n  pull_request:\njobs: {}\n'), true);
  assert.equal(reviewsPullRequests('on: [pull_request_target]\njobs: {}\n'), true);
  assert.equal(reviewsPullRequests('on:\n  workflow_call:\njobs: {}\n'), true, 'a reusable workflow another PR run can call');
  assert.equal(reviewsPullRequests('jobs: {}\n'), true, 'events it cannot read count as a review');
});
