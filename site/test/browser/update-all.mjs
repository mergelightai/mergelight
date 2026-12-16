// "Update all repos" on the real built setup page, in headless Chrome, against a fake GitHub. It checks every repo
// first and writes nothing while it does. One press then opens an update PR in each repo that's pinned to an older
// release, and in no other, and it stops once GitHub says the sign-in's limit is used up. No real login or repo is
// involved.
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import puppeteer from 'puppeteer-core';

const dist = process.env.DIST ?? new URL('../../dist', import.meta.url).pathname;
const base = 'https://mergelight.dev';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--no-sandbox'] });
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'x-ratelimit-remaining, x-ratelimit-reset, retry-after' };
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const RELEASE = { tag: 'v0.2.0', sha: 'a'.repeat(40) };
const OLD_SHA = 'b'.repeat(40);
const b64 = (s) => Buffer.from(s).toString('base64');
const workflow = (use) => `name: Mergelight\non:\n  pull_request:\njobs:\n  review:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: mergelightai/mergelight@${use}\n        with:\n          codex-auth-json: \${{ secrets.CODEX_AUTH_JSON }}\n`;
const OLD = workflow(`${OLD_SHA} # v0.1.0`);
const ROLES_TITLE = 'Set who reviews and who checks in Mergelight';

let failures = 0;
const expect = (ok, what) => {
  console.log(`  ${ok ? 'ok ' : 'FAIL'} ${what}`);
  if (!ok) failures++;
};

// ONLY=name,name runs just those, to try one while changing it.
const only = process.env.ONLY?.split(',');

/**
 * `repos` maps each repo's name in acme to how it is: `file` is its review workflow, or null; `base` the branch most
 * PRs go into; `openPr` the title of an open PR that changes the workflow; `refuse` makes GitHub refuse its writes;
 * `limit` makes GitHub's limit run out at its first request ('check') or its first write ('write'); `readOnly` means the
 * person can't push to it.
 */
async function scenario(name, repos, body) {
  if (only && !only.includes(name)) return;
  console.log(`\n== ${name}`);
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const writes = [];
  const reads = {};
  const concurrency = { checkNow: 0, checkMax: 0, openNow: 0, openMax: 0 };
  // `listLimited` makes GitHub's limit run out for the repo list too, as it would after a bulk check used it up.
  const world = { listLimited: false, signedOut: false };
  const json = (req, data, status = 200, headers = {}) => req.respond({ status, contentType: 'application/json', headers: { ...cors, ...headers }, body: JSON.stringify(data) });
  const limited = (req) => json(req, { message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1800) });
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    const u = new URL(req.url());
    const m = req.method();
    if (u.origin === 'https://api.mergelight.dev') {
      if (m === 'OPTIONS') return req.respond({ status: 204, headers: cors });
      if (u.pathname === '/sign-in') return json(req, { token: 'fake-token' });
      if (u.pathname === '/review-app') return json(req, { installed: true });
      return req.respond({ status: 200, headers: cors, body: 'ok' });
    }
    if (u.origin === 'https://api.github.com') {
      if (m === 'OPTIONS') return req.respond({ status: 204, headers: cors });
      if (u.pathname === '/repos/mergelightai/mergelight/commits/v0') return json(req, { sha: RELEASE.sha });
      if (u.pathname === '/repos/mergelightai/mergelight/tags') return json(req, [{ name: RELEASE.tag, commit: { sha: RELEASE.sha } }, { name: 'v0', commit: { sha: RELEASE.sha } }, { name: 'v0.1.0', commit: { sha: OLD_SHA } }]);
      if (u.pathname === '/user/installations' && world.listLimited) return limited(req);
      if (u.pathname === '/user/installations' && world.signedOut) return json(req, { message: 'Bad credentials' }, 401);
      if (u.pathname === '/user/installations') return json(req, { installations: [{ id: 1, html_url: 'https://github.com/settings/installations/1', account: { id: 1, login: 'acme', avatar_url: `${base}/logo.png` } }] });
      // A hundred a page, as GitHub gives them.
      const from = (Number(u.searchParams.get('page') ?? 1) - 1) * 100;
      if (u.pathname === '/user/installations/1/repositories') return json(req, { repositories: Object.keys(repos).slice(from, from + 100).map((n) => ({ id: Object.keys(repos).indexOf(n) + 1, full_name: `acme/${n}`, private: true, default_branch: 'main', archived: false, permissions: { pull: true, push: !repos[n].readOnly } })) });
      const hit = u.pathname.match(/^\/repos\/acme\/([\w-]+)(\/.*)$/);
      if (!hit || !repos[hit[1]]) return json(req, {}, 404);
      const [, repo, p] = hit;
      const r = repos[repo];
      const into = r.base ?? 'main';
      reads[repo] = (reads[repo] ?? 0) + 1;
      if (r.limit === 'check') return limited(req);
      if (m !== 'GET') {
        const data = req.postData() ? JSON.parse(req.postData()) : null;
        writes.push({ repo, m, p, body: data });
        if (r.limit === 'write') return limited(req);
        if (r.refuse) return json(req, { message: 'Resource not accessible by integration' }, 403);
        if (m === 'POST' && p === '/pulls' && r.delayMs) {
          concurrency.openNow++;
          concurrency.openMax = Math.max(concurrency.openMax, concurrency.openNow);
          await wait(r.delayMs);
          concurrency.openNow--;
        } else if (r.delayMs) {
          await wait(r.delayMs);
        }
        if (m === 'POST' && p === '/git/refs') return json(req, { ref: data.ref }, 201);
        if (m === 'PUT' && p.startsWith('/contents/')) return json(req, { content: {}, commit: { sha: 'newsha' } }, 201);
        if (m === 'POST' && p === '/pulls') return json(req, { number: 7, html_url: `https://github.com/acme/${repo}/pull/7`, head: { sha: 'headsha' } }, 201);
        if (m === 'DELETE') return req.respond({ status: 204, headers: cors });
        return json(req, {}, 404);
      }
      if (p === '/contents/.github/workflows/mergelight.yml' && r.delayMs) {
        concurrency.checkNow++;
        concurrency.checkMax = Math.max(concurrency.checkMax, concurrency.checkNow);
        await wait(r.delayMs);
        concurrency.checkNow--;
      } else if (r.delayMs && p === '/pulls' && u.searchParams.get('state') === 'all') {
        await wait(r.delayMs);
      }
      if (p === '/branches') return json(req, [{ name: 'main' }, ...(into === 'main' ? [] : [{ name: into }])]);
      if (p === '/pulls' && u.searchParams.get('state') === 'all') return json(req, into === 'main' ? [] : [{ base: { ref: into }, head: { ref: 'feat/x' } }]);
      if (p === '/pulls') return json(req, r.openPr ? [{ number: 5, html_url: `https://github.com/acme/${repo}/pull/5`, title: r.openPr, base: { ref: into }, head: { sha: 'prsha', ref: 'mergelight-roles', repo: { full_name: `acme/${repo}` } } }] : []);
      if (p === '/pulls/5/files') return json(req, [{ filename: '.github/workflows/mergelight.yml' }]);
      if (p === '/actions/secrets') return json(req, { secrets: [{ name: 'CODEX_AUTH_JSON' }] });
      if (p === '/actions/organization-secrets') return json(req, { secrets: [] });
      if (p === '/contents/.github/workflows') return json(req, {}, 404);
      if (p === '/contents/.github/workflows/mergelight.yml') {
        const ref = u.searchParams.get('ref');
        // A new branch starts from the base branch's commit, and holds what it does.
        const onBase = ref === into || ref === 'basesha' || ref?.startsWith('mergelight-setup-');
        return onBase && r.file ? json(req, { sha: 'blob', content: b64(r.file) }) : json(req, {}, 404);
      }
      if (p.startsWith('/contents/')) return json(req, {}, 404);
      if (p === `/git/ref/heads/${into}`) return json(req, { object: { sha: 'basesha' } });
      return json(req, {}, 404);
    }
    if (u.origin === base) {
      const file = join(dist, u.pathname.endsWith('/') ? `${u.pathname}index.html` : u.pathname);
      if (existsSync(file)) return req.respond({ status: 200, contentType: types[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
    }
    return req.continue();
  });

  const text = () => page.evaluate(() => document.querySelector('main').innerText.replace(/\s+/g, ' '));
  const until = async (ok, what, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (ok(await text())) return true;
      await wait(150);
    }
    expect(false, `${what} (page says: ${await text()})`);
    return false;
  };
  const click = (label) =>
    page.evaluate((t) => {
      const el = [...document.querySelectorAll('button')].find((b) => b.textContent.includes(t));
      el?.click();
      return Boolean(el);
    }, label);
  const row = (repo) => page.evaluate((n) => document.querySelector(`ul[aria-label="Your repos"] li[data-repo="acme/${n}"]`)?.innerText.replace(/\s+/g, ' ') ?? '', repo);
  const link = (repo) => page.evaluate((n) => document.querySelector(`ul[aria-label="Your repos"] li[data-repo="acme/${n}"]`)?.querySelector('a')?.href ?? null, repo);

  await page.goto(`${base}/setup/`, { waitUntil: 'networkidle2' });
  await page.evaluate(() => sessionStorage.setItem('mergelight.setup.state', 's'));
  await page.goto(`${base}/setup/?code=c&state=s`, { waitUntil: 'networkidle2' });
  await wait(600);
  await body({ page, text, until, click, row, link, writes, reads, world, concurrency, of: (repo) => writes.filter((w) => w.repo === repo) });
  if (errors.length) {
    console.log('  page errors', errors.slice(0, 3));
    failures++;
  }
  await page.close();
}

const fileIn = (w) => Buffer.from(w.body.content, 'base64').toString();

await scenario(
  'opens-a-pr-only-where-a-pinned-repo-is-behind',
  {
    api: { file: OLD, base: 'staging' },
    current: { file: workflow(`${RELEASE.sha} # ${RELEASE.tag}`) },
    deny: { file: OLD, refuse: true },
    fresh: { file: null },
    roles: { file: OLD, openPr: ROLES_TITLE },
    tagged: { file: workflow('v0') },
    viewer: { file: OLD, readOnly: true },
    web: { file: OLD },
  },
  async ({ text, until, click, row, link, writes, reads, of }) => {
    await until((t) => /Which repo should we review\?/.test(t), 'shows the list');
    expect(await click('Update all repos'), 'the list has the button');
    await until((t) => /Update four repos to v0\.2\.0/.test(t), 'finds the four pinned repos that are behind');
    expect(writes.length === 0, 'checking every repo writes nothing');
    expect((await row('api')).includes('v0.1.0 → v0.2.0'), 'says which version each one moves from and to');
    expect((await row('current')).includes('Up to date'), 'a repo on the release is up to date');
    expect((await row('tagged')).includes('Updates by itself'), 'a repo on @v0 gets releases by itself');
    expect((await row('fresh')).includes('Not set up'), 'a repo without the workflow is not set up');
    expect(reads.current === 2 && reads.fresh === 2 && reads.tagged === 2, 'skips refresh and secret lookups for repos that need no update');
    expect((await row('viewer')).includes('No write access') && !reads.viewer, "a repo the person can't push to is left out, without reading it");
    expect((await row('api')).startsWith('api acme'), 'each row names the owner, as two orgs can have a repo of the same name');
    expect(/The PR reviews itself with the new version, and the repo moves to it only once you merge/.test(await text()), 'says the PR runs the new version on itself, and the repo moves only on a merge');

    expect(await click('Open four PRs'), 'one button opens them all');
    await until((t) => /Two PRs are open/.test(t), 'two PRs open, as two repos could not take one', 60000);

    const pull = (repo) => of(repo).find((w) => w.m === 'POST' && w.p === '/pulls');
    const review = (repo) => of(repo).find((w) => w.m === 'PUT' && w.p.endsWith('/mergelight.yml'));
    expect(pull('api')?.body.title === 'Update Mergelight to v0.2.0' && pull('web')?.body.title === 'Update Mergelight to v0.2.0', 'each PR is the same update PR a single repo gets');
    expect(fileIn(review('api')).includes(`uses: mergelightai/mergelight@${RELEASE.sha} # v0.2.0\n`) && !fileIn(review('api')).includes(OLD_SHA), "each moves the pin to the release's commit");
    expect(pull('api')?.body.base === 'staging' && pull('web')?.body.base === 'main', 'each goes into the branch most of its PRs go into');
    expect(/reviews itself with the new version/.test(pull('api')?.body.body ?? ''), 'the PR says it reviews itself with the new version');
    expect(/use the workflow on main/.test(pull('api')?.body.body ?? '') && !/use the workflow on main/.test(pull('web')?.body.body ?? ''), 'only the PR into another branch says comment reviews get it later');
    expect(['current', 'fresh', 'tagged', 'roles', 'viewer'].every((r) => of(r).length === 0), 'writes nothing to a repo that is up to date, on @v0, not set up, read-only, or has a roles PR open');
    expect(of('deny').length === 1, 'stops at the first write GitHub refuses');

    expect((await link('api')) === 'https://github.com/acme/api/pull/7', 'links each new PR');
    expect((await row('roles')).includes('Waits for PR #5') && (await link('roles')) === 'https://github.com/acme/roles/pull/5', 'links the open PR that an update waits for');
    expect((await row('deny')).includes('Approve access') && (await link('deny')) === 'https://github.com/settings/installations/1', 'offers to approve the access GitHub refused');
    const t = await text();
    expect(/GitHub didn't let us open some PRs/.test(t) && /Some repos have a PR open that changes their Mergelight workflow/.test(t), 'says why the other two have no PR');
  },
);

await scenario(
  'checks-and-opens-in-parallel',
  {
    a: { file: OLD, delayMs: 120 },
    b: { file: OLD, delayMs: 120 },
    c: { file: OLD, delayMs: 120 },
    d: { file: OLD, delayMs: 120 },
  },
  async ({ until, click, concurrency, of }) => {
    await until((t) => /Which repo should we review\?/.test(t), 'shows the list');
    await click('Update all repos');
    await until((t) => /Update four repos to v0\.2\.0/.test(t), 'checks all four repos');
    expect(concurrency.checkMax >= 2, `checks repos in parallel (max in-flight=${concurrency.checkMax})`);
    await click('Open four PRs');
    await until((t) => /Four PRs are open/.test(t), 'opens all four PRs', 30000);
    expect(concurrency.openMax >= 2, `opens PRs in parallel (max in-flight=${concurrency.openMax})`);
    expect(['a', 'b', 'c', 'd'].every((r) => of(r).some((w) => w.m === 'POST' && w.p === '/pulls')), 'every repo gets its PR');
  },
);

await scenario(
  'switches-pinned-repos-to-v0',
  { a: { file: OLD }, b: { file: OLD } },
  async ({ page, until, click, of }) => {
    await until((t) => /Which repo should we review\?/.test(t), 'shows the list');
    await click('Update all repos');
    await until((t) => /Update two repos to v0\.2\.0/.test(t), 'finds both behind repos');
    await page.evaluate(() => [...document.querySelectorAll('label')].find((l) => l.textContent.includes('Automatic (@v0)'))?.click());
    await until((t) => /Switch two repos to @v0/.test(t), 'switches mode to @v0');
    await click('Switch two repos to @v0');
    await until((t) => /Two PRs are open/.test(t), 'opens both @v0 PRs', 30000);
    for (const r of ['a', 'b']) {
      const pull = of(r).find((w) => w.m === 'POST' && w.p === '/pulls');
      const review = of(r).find((w) => w.m === 'PUT' && w.p.endsWith('/mergelight.yml'));
      expect(pull?.body.title === 'Switch Mergelight to @v0' && fileIn(review).includes('uses: mergelightai/mergelight@v0\n'), `${r} switches to @v0`);
    }
  },
);

await scenario(
  'stops-checking-once-githubs-limit-is-used-up',
  {
    api: { file: OLD, delayMs: 80 },
    busy: { file: OLD, limit: 'check' },
    c: { file: OLD, delayMs: 80 },
    d: { file: OLD, delayMs: 80 },
    e: { file: OLD },
    web: { file: OLD },
  },
  async ({ page, text, until, click, row, writes, reads, world }) => {
    await until((t) => /Which repo should we review\?/.test(t), 'shows the list');
    await click('Update all repos');
    await until((t) => /GitHub's limit is used up/.test(t), 'says the limit is used up');
    expect(/used up until \d/.test(await text()), 'says until when');
    expect(!(await click('Open')), 'offers no PRs to open');
    expect((await row('e')).includes('Not checked') && !reads.e && (await row('web')).includes('Not checked') && !reads.web, 'checks no queued repo after the limit hits');
    expect(writes.length === 0, 'and writes nothing');
    world.listLimited = true;
    await click('Back to your repos');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await wait(800);
    expect(/Which repo should we review\?/.test(await text()) && !/Couldn't reach GitHub/.test(await text()), 'a list that fails to refresh keeps the one on screen, with no call to sign in again');
    world.listLimited = false;
    world.signedOut = true;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await until((t) => /Couldn't reach GitHub/.test(t), 'but a sign-in that ended asks for a new one');
  },
);

await scenario(
  'stops-opening-once-githubs-limit-is-used-up',
  {
    api: { file: OLD, delayMs: 80 },
    busy: { file: OLD, limit: 'write' },
    c: { file: OLD, delayMs: 80 },
    d: { file: OLD },
    web: { file: OLD },
  },
  async ({ text, until, click, row, of }) => {
    await until((t) => /Which repo should we review\?/.test(t), 'shows the list');
    await click('Update all repos');
    await until((t) => /Update 5 repos/.test(t), 'finds five to update');
    await click('Open 5 PRs');
    await until((t) => /Two PRs are open/.test(t), 'in-flight PRs finish before stopping', 30000);
    expect((await row('busy')).includes('Not tried') && (await row('d')).includes('Not tried') && (await row('web')).includes('Not tried'), 'queued repos are not tried');
    expect(of('busy').length === 1 && of('d').length === 0 && of('web').length === 0, 'and queued repos get no writes');
    expect(/so the rest weren't tried/.test(await text()), 'says why');
  },
);

// A hundred repos the person can only read fill GitHub's first page, so the one to update is on the second.
await scenario(
  'checks-repos-past-githubs-first-page',
  { ...Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`read-${String(i).padStart(3, '0')}`, { file: OLD, readOnly: true }])), 'zz-last': { file: OLD } },
  async ({ until, click, row, of }) => {
    await until((t) => /Which repo should we review\?/.test(t), 'shows the list');
    await click('Update all repos');
    await until((t) => /Update one repo to v0\.2\.0/.test(t), 'finds the one on the second page');
    expect((await row('zz-last')).includes('v0.1.0 → v0.2.0'), 'and lists it');
    await click('Open the PR');
    await until((t) => /Your PR is open/.test(t), 'opens its PR', 30000);
    expect(of('zz-last').some((w) => w.m === 'POST' && w.p === '/pulls'), 'in that repo');
  },
);

await scenario('nothing-to-update-says-what-it-looked-at', { current: { file: workflow(`${RELEASE.sha} # ${RELEASE.tag}`) }, viewer: { file: OLD, readOnly: true } }, async ({ until, click, text }) => {
  await until((t) => /Which repo should we review\?/.test(t), 'shows the list');
  await click('Update all repos');
  await until((t) => /Nothing to update/.test(t), 'finds nothing to update');
  expect(/No repo you can push to is pinned to an older Mergelight version/.test(await text()), "says only repos it could push to were looked at");
});

await scenario('one-repo-goes-straight-to-it', { api: { file: OLD } }, async ({ until, text }) => {
  await until((t) => /Update Mergelight on api/.test(t), 'opens the only repo');
  expect(!/Update all repos/.test(await text()), 'with no button to update all');
});

console.log(failures ? `\n${failures} FAILED` : '\nall good');
await browser.close();
process.exitCode = failures ? 1 : 0;
