// Runs the real built dashboard on its real origin in headless Chrome, from sign-in to the reviews,
// against a fake GitHub, a fake token server and a fake Mergelight server. No real login is involved.
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import puppeteer from 'puppeteer-core';

const dist = process.env.DIST ?? new URL('../../dist', import.meta.url).pathname;
const out = `${mkdtempSync(join(tmpdir(), 'mergelight-dashboard-'))}/`;
const base = 'https://mergelight.dev';
const SERVER = 'https://cloud.mergelight.dev';
const GITHUB_TOKEN = `ghu_${'g'.repeat(36)}`;
const SESSION_TOKEN = 'session-token-of-the-server';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--no-sandbox'] });
const cors = { 'access-control-allow-origin': base, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, DELETE' };
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };

const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const SESSION = {
  token: SESSION_TOKEN,
  expires_at: new Date(Date.now() + 3600_000).toISOString(),
  user: { id: 11, login: 'ada' },
  orgs: [
    { id: 1001, login: 'acme', connected: true, repos: 2 },
    { id: 3003, login: 'quiet', connected: false, repos: 1 },
    { id: 4004, login: 'fresh', connected: true, repos: 1 },
  ],
};
const review = (over) => ({ repo_id: 501, repo: 'acme/widgets', pr: 42, sha: 'a'.repeat(40), light: 'yellow', bugs: 2, risks: 1, hardening: 3, major: 1, provider: 'claude', model: 'opus', duration_ms: 412_000, created_at: hoursAgo(1), ...over });
const DECISIONS = {
  1001: [
    { id: 12, repo_id: 501, repo: 'acme/widgets', title: 'Cart total is rounded before tax', file: 'src/cart.ts', line: 40, end_line: 44, reason: 'The payment provider needs whole cents.', by: 'ada', pr: 37, created_at: hoursAgo(50), last_used_at: hoursAgo(2), uses: 3, can_forget: true },
    { id: 13, repo_id: 502, repo: 'acme/api', title: 'Retry has no upper bound', file: 'src/retry.ts', line: 8, end_line: null, reason: 'The queue caps it.', by: 'bo', pr: 5, created_at: hoursAgo(80), last_used_at: null, uses: 0, can_forget: false },
  ],
};
const RULES = {
  1001: {
    can_set_org_rules: true,
    repos: [{ id: 501, name: 'acme/widgets', can_set_rules: true }, { id: 502, name: 'acme/api', can_set_rules: false }],
    rules: [
      { id: 3, kind: 'rule', text: 'Ignore style and naming.', paths: [], by: 'ada', created_at: hoursAgo(200), repo_id: null, repo: null, can_remove: true },
      { id: 4, kind: 'needs_human', text: 'Billing changes need a second pair of eyes.', paths: ['src/billing/**', '*.sql'], by: 'bo', created_at: hoursAgo(30), repo_id: 502, repo: 'acme/api', can_remove: false },
    ],
  },
  4004: { can_set_org_rules: false, repos: [{ id: 801, name: 'fresh/app', can_set_rules: false }], rules: [] },
};
const SKILLS = {
  1001: {
    repos: [{ id: 501, name: 'acme/widgets', can_pick_skills: true }, { id: 502, name: 'acme/api', can_pick_skills: false }],
    skills: [
      { id: 7, repo_id: 501, repo: 'acme/widgets', path: '.claude/skills/migrations', by: 'ada', created_at: hoursAgo(90), can_remove: true },
      { id: 8, repo_id: 502, repo: 'acme/api', path: '.agents/skills/payments', by: 'bo', created_at: hoursAgo(20), can_remove: false },
    ],
  },
  4004: { repos: [{ id: 801, name: 'fresh/app', can_pick_skills: false }], skills: [] },
};
const CHECKS = {
  1001: {
    repos: [{ id: 501, name: 'acme/widgets', can_set_checks: true }, { id: 502, name: 'acme/api', can_set_checks: false }],
    checks: [
      { id: 21, repo_id: 501, repo: 'acme/widgets', name: 'Translations', text: 'Every new text in en.json has a translation in da.json.', paths: ['src/i18n/**'], by: 'ada', created_at: hoursAgo(70), can_remove: true },
      { id: 22, repo_id: 502, repo: 'acme/api', name: 'Refunds', text: 'A refund is never larger than its invoice.', paths: ['src/billing/**', '*.sql'], by: 'bo', created_at: hoursAgo(10), can_remove: false },
    ],
  },
  4004: { repos: [{ id: 801, name: 'fresh/app', can_set_checks: false }], checks: [] },
};
const WRITTEN = {
  1001: {
    repos: [{ id: 501, name: 'acme/widgets', can_write_skills: true }, { id: 502, name: 'acme/api', can_write_skills: false }],
    skills: [
      { id: 31, repo_id: 501, repo: 'acme/widgets', name: 'Payments', description: 'Use when a pull request changes src/billing.', text: '# Payments\n\nAmounts are whole cents, never fractions.', by: 'ada', created_at: hoursAgo(60), can_remove: true },
      { id: 32, repo_id: 502, repo: 'acme/api', name: 'Queues', description: 'Use for retry and queue code.', text: 'Each retry has an upper bound.', by: 'bo', created_at: hoursAgo(5), can_remove: false },
    ],
  },
  4004: { repos: [{ id: 801, name: 'fresh/app', can_write_skills: false }], skills: [] },
};
const AI_SETTINGS = {
  1001: {
    can_set_org: true,
    org: null,
    repos: [{ id: 501, name: 'acme/widgets', can_set: true }, { id: 502, name: 'acme/api', can_set: false }],
    overrides: [],
  },
  4004: {
    can_set_org: false,
    org: null,
    repos: [{ id: 801, name: 'fresh/app', can_set: false }],
    overrides: [],
  },
};
const OVERVIEWS = {
  1001: {
    org: { id: 1001, login: 'acme' },
    can_delete: true,
    repos: [{ id: 501, name: 'acme/widgets', last_review_at: hoursAgo(1), reviews: 2 }, { id: 502, name: 'acme/api', last_review_at: hoursAgo(30), reviews: 1 }],
    reviews: [review({}), review({ pr: 41, light: 'green', bugs: 0, risks: 0, hardening: 0, major: 0, provider: 'codex', model: null, duration_ms: 95_000, created_at: hoursAgo(5) }), review({ repo_id: 502, repo: 'acme/api', pr: 7, light: 'red', bugs: 1, risks: 0, hardening: 0, created_at: hoursAgo(30) })],
  },
  4004: { org: { id: 4004, login: 'fresh' }, can_delete: false, repos: [], reviews: [] },
};

/** What each org pays for, as the server's billing page says it, for the tests that sell plans. */
const PADDLE = { env: 'sandbox', client_token: 'test_0123456789abcdef', prices: { light: `pri_01${'l'.repeat(24)}`, pro: `pri_01${'p'.repeat(24)}` } };
const SIGNED = (org, login) => ({ org_id: String(org), org_login: login, expires: '1900000000', sig: 'a'.repeat(64) });
const billingOf = (org, login, over = {}) => ({ org: { id: org, login }, can_manage: true, dashboard: false, covers: 'none', ended: false, jobs: false, free: false, subscription: null, paddle: PADDLE, checkout: SIGNED(org, login), ...over });
/** An org that turned on, by paying or for free: the server has its lists now, all empty. */
const turnOn = (id, login) => {
  const repos = [{ id: 950, name: `${login}/site` }];
  OVERVIEWS[id] ??= { org: { id: Number(id), login }, can_delete: true, repos: [], reviews: [] };
  RULES[id] ??= { can_set_org_rules: true, repos: repos.map((r) => ({ ...r, can_set_rules: true })), rules: [] };
  SKILLS[id] ??= { repos: repos.map((r) => ({ ...r, can_pick_skills: true })), skills: [] };
  CHECKS[id] ??= { repos: repos.map((r) => ({ ...r, can_set_checks: true })), checks: [] };
  WRITTEN[id] ??= { repos: repos.map((r) => ({ ...r, can_write_skills: true })), skills: [] };
  AI_SETTINGS[id] ??= { can_set_org: true, org: null, repos: repos.map((r) => ({ ...r, can_set: true })), overrides: [] };
};
/** Takes an org that a test turned on off again, so the next test finds it as it was. */
const turnOff = (id) => {
  for (const lists of [OVERVIEWS, RULES, SKILLS, CHECKS, WRITTEN, AI_SETTINGS]) delete lists[id];
};
/** Paddle.js as the tests fake it: it keeps what the page asked for, and the payment goes through at once. */
const FAKE_PADDLE = `window.__paddle = {};
window.Paddle = {
  Environment: { set: (env) => { window.__paddle.env = env; } },
  Initialize: (o) => { window.__paddle.token = o.token; window.__paddle.events = o.eventCallback; },
  Checkout: { open: (o) => { window.__paddle.opened = o; setTimeout(() => window.__paddle.events({ name: 'checkout.completed' }), 300); } },
};`;

const PADDLE_TOKEN = PADDLE.client_token;
const PRO_PRICE = PADDLE.prices.pro;

let failures = 0;
const expect = (ok, what) => { console.log(`  ${ok ? 'ok ' : 'FAIL'} ${what}`); if (!ok) failures++; };

async function open(name, { signedOutAfter = Infinity, serverDown = false, forgetFails = false, signedOutOnAdd = false, signedOutOnWrite = false, signedOutOnAiSave = false, noOrgs = false, isAdmin = false, skillsFail = false, aiRefreshFailsOnce = false, aiInitialFails = 0, aiFailAfterRenew = 0, keptOn = false, billing = null } = {}) {
  /** Operator admin state for admin-panel tests. */
  const adminGrants = [];
  const adminOrgs = [
    {
      id: 1001,
      login: 'acme',
      connected: true,
      public_only: false,
      connected_at: hoursAgo(400),
      covers: 'all',
      jobs: true,
      paid_plan: null,
      billing: null,
      grant: null,
      env_dashboard: true,
      env_jobs: true,
      repos: 2,
      reviews: 3,
      last_review_at: hoursAgo(1),
      ai: { provider: 'claude', verify_with: 'codex', effort: 'high' },
    },
    {
      id: 3003,
      login: 'quiet',
      connected: true,
      public_only: true,
      connected_at: hoursAgo(200),
      covers: 'public',
      jobs: false,
      paid_plan: null,
      billing: { plan: 'light', seats: 2, status: 'canceled', current_period_end: null },
      grant: null,
      env_dashboard: false,
      env_jobs: false,
      repos: 0,
      reviews: 0,
      last_review_at: null,
      ai: null,
    },
  ];
  /** For the tests that sell plans: each org's billing page, the orgs that paid since, and the plan changes asked for. */
  const plans = { billing: billing ?? {}, paid: new Set(), free: new Set(), changes: [], portals: 0 };
  /** Orgs the page asked the server to delete everything of, with what was typed. A deleted one is off from then on. */
  const deletes = [];
  const deleted = new Set();
  /** Whether the one Add that finds the session ran out has happened. */
  let addSignedOut = false;
  /** Decisions the page asked the server to forget. */
  const forgotten = [];
  /** Rules the page asked the server to add and to remove. */
  const added = [];
  const removed = [];
  /** Skill folders the page asked the server to add and to remove. */
  const skillsAdded = [];
  const skillsRemoved = [];
  /** Skills the page asked the server to save and to delete. */
  const written = [];
  const writtenRemoved = [];
  /** Checks the page asked the server to add and to remove. */
  const checksAdded = [];
  const checksRemoved = [];
  /** Review AI settings state for this test run. */
  const aiState = Object.fromEntries(Object.entries(AI_SETTINGS).map(([k, v]) => [k, structuredClone(v)]));
  const aiSaves = [];
  const aiRemovals = [];
  let aiRefreshFailed = false;
  let aiInitialFailCount = 0;
  let aiRenewFailCount = 0;
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  /** Every request to the Mergelight server, with the token it carried. */
  const calls = [];
  /** How many sign-in codes were sent to the token server to be swapped for a GitHub token. */
  const exchanges = [];
  /** Trips to GitHub's sign-in that the page started. */
  const renewals = [];
  const json = (req, body, code = 200) => req.respond({ status: code, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = new URL(req.url());
    const m = req.method();
    if (u.origin === 'https://api.mergelight.dev') {
      if (m === 'OPTIONS') return req.respond({ status: 204, headers: cors });
      if (u.pathname === '/sign-in') {
        exchanges.push(req.postData());
        return json(req, { token: GITHUB_TOKEN });
      }
      return req.respond({ status: 200, headers: cors, body: 'ok' });
    }
    if (u.origin === SERVER) {
      if (m === 'OPTIONS') return req.respond({ status: 204, headers: cors });
      calls.push({ m, path: u.pathname, auth: req.headers().authorization ?? '' });
      if (serverDown) return json(req, { error: 'server_error' }, 500);
      // Like the real server: a sign-in with nothing to show gets no session token (unless operator).
      if (u.pathname === '/v1/session' && m === 'POST') {
        const baseSession = noOrgs
          ? isAdmin
            ? { ...SESSION, orgs: [], is_admin: true }
            : { ...SESSION, token: null, expires_at: null, orgs: [] }
          : isAdmin
            ? { ...SESSION, is_admin: true }
            : SESSION;
        return json(req, baseSession, 201);
      }
      if (u.pathname === '/v1/session' && m === 'DELETE') return req.respond({ status: 204, headers: cors });
      if (u.pathname === '/v1/admin/overview' && m === 'GET') {
        if (!isAdmin) return json(req, { error: 'forbidden' }, 403);
        return json(req, {
          server: {
            public_urls: [SERVER, 'https://mergelight-server.onrender.com'],
            paddle_env: 'live',
            env_connect_orgs: [{ id: 1001, login: 'acme' }],
            env_jobs_orgs: [1001],
          },
          orgs: adminOrgs,
        });
      }
      const adminGrant = /^\/v1\/admin\/orgs\/(\d+)\/grant$/.exec(u.pathname);
      if (adminGrant && m === 'POST') {
        if (!isAdmin) return json(req, { error: 'forbidden' }, 403);
        const orgId = Number(adminGrant[1]);
        const body = JSON.parse(req.postData() ?? '{}');
        adminGrants.push({ orgId, ...body });
        let target = adminOrgs.find((o) => o.id === orgId);
        if (!target && body.plan) {
          target = {
            id: orgId,
            login: body.login,
            connected: true,
            public_only: true,
            connected_at: new Date().toISOString(),
            covers: 'all',
            jobs: body.plan === 'pro',
            paid_plan: null,
            billing: null,
            grant: null,
            env_dashboard: false,
            env_jobs: false,
            repos: 0,
            reviews: 0,
            last_review_at: null,
            ai: null,
          };
          adminOrgs.push(target);
        }
        if (target) {
          target.grant = body.plan ? { plan: body.plan, note: body.note ?? null, granted_by: 'ada', updated_at: new Date().toISOString() } : null;
          target.covers = body.plan ? 'all' : target.public_only ? 'public' : 'none';
          target.jobs = body.plan === 'pro' || target.env_jobs;
        }
        return json(req, { ok: true, org_id: orgId, plan: body.plan });
      }
      const whole = /^\/v1\/orgs\/(\d+)$/.exec(u.pathname)?.[1];
      if (whole && m === 'DELETE') {
        const { confirm } = JSON.parse(req.postData() ?? '{}');
        deletes.push({ org: Number(whole), confirm });
        if (keptOn) return json(req, { error: 'kept_on', message: 'This server turns the dashboard on for acme each time it starts, so its data would come back. Write to hello@mergelight.dev, and we delete it.' }, 409);
        if (confirm?.toLowerCase() !== OVERVIEWS[whole]?.org.login) return json(req, { error: 'bad_request', message: 'Type acme to confirm.' }, 400);
        deleted.add(whole);
        return req.respond({ status: 204, headers: cors });
      }
      const bill = /^\/v1\/orgs\/(\d+)\/billing(?:\/(change|portal|free))?$/.exec(u.pathname);
      if (bill) {
        const [, id, action] = bill;
        const page = plans.billing[id];
        if (!page) return json(req, { error: 'not_found' }, 404);
        if (action === 'change') {
          const { plan, seats } = JSON.parse(req.postData() ?? '{}');
          plans.changes.push({ org: Number(id), plan, seats });
          page.subscription = { ...page.subscription, plan, seats };
          return json(req, { plan, seats });
        }
        if (action === 'free') {
          plans.free.add(id);
          turnOn(id, page.org.login);
          return json(req, { covers: 'public' });
        }
        if (action === 'portal') {
          plans.portals++;
          return json(req, { url: 'https://sandbox-customer-portal.paddle.com/cpl_01?action=overview&token=pga_x' });
        }
        if (plans.free.has(id)) {
          return json(req, { ...page, dashboard: true, covers: 'public' });
        }
        // Paid: Paddle told the server, so the dashboard is on, with nothing stored yet.
        if (plans.paid.has(id)) {
          turnOn(id, page.org.login);
          return json(req, { ...page, dashboard: true, covers: 'all', checkout: null, subscription: { plan: 'pro', seats: 3, status: 'active', working: true, current_period_end: hoursAgo(-24 * 30) } });
        }
        return json(req, page);
      }
      if (/^\/v1\/orgs\/(\d+)\//.test(u.pathname) && deleted.has(/^\/v1\/orgs\/(\d+)\//.exec(u.pathname)[1])) return json(req, { error: 'not_connected' }, 404);
      const rules = /^\/v1\/orgs\/(\d+)\/rules(?:\/(\d+))?$/.exec(u.pathname);
      if (rules && !RULES[rules[1]]) return json(req, { error: 'not_connected' }, 404);
      if (rules && m === 'POST') {
        if (signedOutOnAdd && !addSignedOut) {
          addSignedOut = true;
          return json(req, { error: 'signed_out' }, 401);
        }
        const body = JSON.parse(req.postData());
        if (body.text.includes('refuse me')) return json(req, { error: 'read_only', message: 'Only an owner of the org can set rules for the whole org.' }, 403);
        added.push(body);
        return json(req, { id: 100 + added.length }, 201);
      }
      if (rules && m === 'DELETE') {
        removed.push(Number(rules[2]));
        return req.respond({ status: 204, headers: cors });
      }
      if (rules) {
        const own = RULES[rules[1]];
        const fresh = added.map((r, i) => ({ id: 101 + i, ...r, by: 'ada', created_at: new Date().toISOString(), repo: r.repo_id ? 'acme/widgets' : null, can_remove: true }));
        return json(req, { ...own, rules: [...own.rules, ...(rules[1] === '1001' ? fresh : [])].filter((r) => !removed.includes(r.id)) });
      }
      const skills = /^\/v1\/orgs\/(\d+)\/skills(?:\/(\d+))?$/.exec(u.pathname);
      if (skills && !SKILLS[skills[1]]) return json(req, { error: 'not_connected' }, 404);
      if (skills && skillsFail && m === 'GET') return json(req, { error: 'server_error' }, 500);
      if (skills && m === 'POST') {
        const body = JSON.parse(req.postData());
        if (body.path.includes('..')) return json(req, { error: 'bad_request', message: "Name the skill's folder in the repository, like .claude/skills/migrations." }, 400);
        skillsAdded.push(body);
        return json(req, { id: 200 + skillsAdded.length }, 201);
      }
      if (skills && m === 'DELETE') {
        skillsRemoved.push(Number(skills[2]));
        return req.respond({ status: 204, headers: cors });
      }
      if (skills) {
        const own = SKILLS[skills[1]];
        const fresh = skillsAdded.map((s, i) => ({ id: 201 + i, ...s, repo: 'acme/widgets', by: 'ada', created_at: new Date().toISOString(), can_remove: true }));
        return json(req, { ...own, skills: [...own.skills, ...(skills[1] === '1001' ? fresh : [])].filter((s) => !skillsRemoved.includes(s.id)) });
      }
      const ownSkills = /^\/v1\/orgs\/(\d+)\/written-skills(?:\/(\d+))?$/.exec(u.pathname);
      if (ownSkills && !WRITTEN[ownSkills[1]]) return json(req, { error: 'not_connected' }, 404);
      if (ownSkills && m === 'POST') {
        if (signedOutOnWrite && !addSignedOut) {
          addSignedOut = true;
          return json(req, { error: 'signed_out' }, 401);
        }
        const body = JSON.parse(req.postData());
        if (body.name === 'Payments') return json(req, { error: 'exists', message: 'This repository already has a skill of that name.' }, 409);
        written.push(body);
        return json(req, { id: 400 + written.length }, 201);
      }
      if (ownSkills && m === 'DELETE') {
        writtenRemoved.push(Number(ownSkills[2]));
        return req.respond({ status: 204, headers: cors });
      }
      if (ownSkills) {
        const own = WRITTEN[ownSkills[1]];
        const fresh = written.map((s, i) => ({ id: 401 + i, ...s, repo: 'acme/widgets', by: 'ada', created_at: new Date().toISOString(), can_remove: true }));
        return json(req, { ...own, skills: [...own.skills, ...(ownSkills[1] === '1001' ? fresh : [])].filter((s) => !writtenRemoved.includes(s.id)) });
      }
      const checks = /^\/v1\/orgs\/(\d+)\/checks(?:\/(\d+))?$/.exec(u.pathname);
      if (checks && !CHECKS[checks[1]]) return json(req, { error: 'not_connected' }, 404);
      if (checks && m === 'POST') {
        const body = JSON.parse(req.postData());
        if (body.name === 'Translations') return json(req, { error: 'exists', message: 'This repository already has a check of that name.' }, 409);
        checksAdded.push(body);
        return json(req, { id: 300 + checksAdded.length }, 201);
      }
      if (checks && m === 'DELETE') {
        checksRemoved.push(Number(checks[2]));
        return req.respond({ status: 204, headers: cors });
      }
      if (checks) {
        const own = CHECKS[checks[1]];
        const fresh = checksAdded.map((c, i) => ({ id: 301 + i, ...c, repo: 'acme/widgets', by: 'ada', created_at: new Date().toISOString(), can_remove: true }));
        return json(req, { ...own, checks: [...own.checks, ...(checks[1] === '1001' ? fresh : [])].filter((c) => !checksRemoved.includes(c.id)) });
      }
      const ai = /^\/v1\/orgs\/(\d+)\/ai-settings(?:\/(\d+))?$/.exec(u.pathname);
      if (ai) {
        if (!aiState[ai[1]] && AI_SETTINGS[ai[1]]) aiState[ai[1]] = structuredClone(AI_SETTINGS[ai[1]]);
        if (!aiState[ai[1]]) return json(req, { error: 'not_connected' }, 404);
      }
      if (ai && m === 'POST') {
        if (signedOutOnAiSave && !addSignedOut) {
          addSignedOut = true;
          return json(req, { error: 'signed_out' }, 401);
        }
        const body = JSON.parse(req.postData());
        aiSaves.push(body);
        const state = aiState[ai[1]];
        const empty = !body.provider && !body.verify_with && !body.effort;
        const entry = { provider: body.provider ?? null, model: body.model ?? null, verify_with: body.verify_with ?? null, verify_model: body.verify_model ?? null, effort: body.effort ?? null, by: 'ada', updated_at: new Date().toISOString() };
        if (body.repo_id === null) {
          state.org = empty ? null : entry;
        } else {
          state.overrides = state.overrides.filter((o) => o.repo_id !== body.repo_id);
          if (!empty) {
            const repo = state.repos.find((r) => r.id === body.repo_id);
            state.overrides.push({ ...entry, repo_id: body.repo_id, repo: repo?.name ?? 'acme/widgets', can_edit: true });
          }
        }
        return json(req, { ok: true, cleared: empty });
      }
      if (ai && m === 'DELETE') {
        const repoId = Number(ai[2]);
        aiRemovals.push(repoId);
        const state = aiState[ai[1]];
        state.overrides = state.overrides.filter((o) => o.repo_id !== repoId);
        return req.respond({ status: 204, headers: cors });
      }
      if (ai && m === 'GET' && aiInitialFailCount < aiInitialFails) {
        aiInitialFailCount++;
        return json(req, { error: 'server_error' }, 500);
      }
      if (ai && m === 'GET' && addSignedOut && aiRenewFailCount < aiFailAfterRenew) {
        aiRenewFailCount++;
        return json(req, { error: 'server_error' }, 500);
      }
      if (ai && m === 'GET' && aiRefreshFailsOnce && aiSaves.length > 0 && !aiRefreshFailed) {
        aiRefreshFailed = true;
        return json(req, { error: 'server_error' }, 500);
      }
      if (ai) return json(req, aiState[ai[1]]);
      const memories = /^\/v1\/orgs\/(\d+)\/memories(?:\/(\d+))?$/.exec(u.pathname);
      if (memories && m === 'DELETE') {
        if (forgetFails) return json(req, { error: 'server_error' }, 500);
        forgotten.push(Number(memories[2]));
        return req.respond({ status: 204, headers: cors });
      }
      // Like the real server: an org that hasn't turned the dashboard on has no list at all.
      if (memories && !OVERVIEWS[memories[1]]) return json(req, { error: 'not_connected' }, 404);
      if (memories) return json(req, { memories: (DECISIONS[memories[1]] ?? []).filter((d) => !forgotten.includes(d.id)) });
      const org = /^\/v1\/orgs\/(\d+)\/overview$/.exec(u.pathname)?.[1];
      if (org) {
        if (calls.filter((c) => c.path.endsWith('/overview')).length > signedOutAfter) return json(req, { error: 'signed_out' }, 401);
        return OVERVIEWS[org] ? json(req, OVERVIEWS[org]) : json(req, { error: 'not_connected' }, 404);
      }
      return json(req, { error: 'not_found' }, 404);
    }
    // GitHub, for a person who is signed in and has authorized the app before: straight back, with a new code.
    if (u.origin === 'https://github.com' && u.pathname === '/login/oauth/authorize') {
      renewals.push(u.searchParams.get('state'));
      return req.respond({ status: 302, headers: { location: `${base}/setup/?code=again&state=${encodeURIComponent(u.searchParams.get('state'))}` } });
    }
    if (u.href === 'https://cdn.paddle.com/paddle/v2/paddle.js') return req.respond({ status: 200, contentType: 'text/javascript', body: FAKE_PADDLE });
    if (u.hostname === 'github.com' || u.hostname === 'avatars.githubusercontent.com') return req.respond({ status: 404, headers: cors, body: '' });
    if (u.origin === base) {
      const file = join(dist, u.pathname.endsWith('/') ? `${u.pathname}index.html` : u.pathname);
      if (existsSync(file)) return req.respond({ status: 200, contentType: types[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
    }
    return req.continue();
  });
  const text = () => page.evaluate(() => `${document.querySelector('main')?.innerText ?? ''} ${document.querySelector('[data-sonner-toaster]')?.innerText ?? ''}`.replace(/\s+/g, ' ').trim());
  const click = async (selector, label) => {
    const at = await page.evaluate((s, t) => {
      // Only what is on screen: a phone and a wide screen each hide one copy of the menu.
      const el = [...document.querySelectorAll(s)].find((e) => e.textContent.trim() === t && e.getClientRects().length > 0);
      if (!el) return null;
      // A real mouse can only click what is on screen.
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      const b = el.getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }, selector, label);
    if (!at) throw new Error(`no ${selector} "${label}": ${await text()}`);
    await page.mouse.click(at.x, at.y);
  };
  /** Clicks the item of a menu whose text ends with the label: an org's picture letter may come first. */
  const menu = async (trigger, item) => {
    await page.click(`[aria-label="${trigger}"]`);
    await wait(350);
    const at = await page.evaluate((t) => {
      const el = [...document.querySelectorAll('[role=menuitem]')].find((e) => e.textContent.trim().endsWith(t));
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }, item);
    if (!at) throw new Error(`no menu item "${item}" under "${trigger}"`);
    await page.mouse.click(at.x, at.y);
    await wait(500);
  };
  /** Clicks the menu button that is on screen: the menu's own, or the page's when the menu is small. */
  const toggleMenu = async () => {
    const at = await page.evaluate(() => {
      const el = [...document.querySelectorAll('[data-sidebar=trigger]')].find((e) => e.getClientRects().length > 0);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    });
    if (!at) throw new Error('no menu button on screen');
    await page.mouse.click(at.x, at.y);
  };
  /** Opens a view from the menu on the left. */
  const view = async (label) => {
    await click('[data-sidebar=menu-button]', label);
    await wait(400);
  };
  /** The choices a list offers, and picking one. */
  const options = async (label) => {
    await page.click(`[aria-label="${label}"]`);
    await wait(350);
    const found = await page.evaluate(() => [...document.querySelectorAll('[data-slot=select-content][data-open] [role=option]')].map((o) => ({ text: o.textContent.trim(), disabled: o.getAttribute('aria-disabled') === 'true' || o.hasAttribute('data-disabled') })));
    await page.keyboard.press('Escape');
    await wait(250);
    return found;
  };
  const choose = async (label, option) => {
    await page.click(`[aria-label="${label}"]`);
    await wait(350);
    await click('[data-slot=select-content][data-open] [role=option]', option);
    await wait(300);
  };
  /** The text of the open form window, which sits outside the page's main region. */
  const dialog = () => page.evaluate(() => document.querySelector('[role=dialog]')?.innerText.replace(/\s+/g, ' ') ?? '');
  /** What GitHub does after "Continue with GitHub": it sends the person to the setup page with a code and the state. */
  const comeBackFromGitHub = async (state) => {
    await page.goto(`${base}/setup/?code=c&state=${encodeURIComponent(state)}`, { waitUntil: 'networkidle2' });
    await wait(700);
  };
  const signIn = async () => {
    await page.goto(`${base}/dashboard/`, { waitUntil: 'networkidle2' });
    const href = await page.evaluate(() => [...document.querySelectorAll('a')].find((a) => a.textContent.includes('Continue with GitHub'))?.href);
    const state = new URL(href).searchParams.get('state');
    await comeBackFromGitHub(state);
    return { href, state };
  };
  console.log(`\n== ${name}`);
  return { page, plans, calls, deletes, exchanges, renewals, forgotten, added, removed, skillsAdded, skillsRemoved, written, writtenRemoved, checksAdded, checksRemoved, aiState, aiSaves, aiRemovals, adminGrants, errors, text, click, toggleMenu, menu, view, options, choose, dialog, signIn, comeBackFromGitHub, shot: (file) => page.screenshot({ path: `${out}${file}.png`, fullPage: true }).catch(() => {}) };
}
/** Opens a model menu inside `scope`, picks the entry with exactly this label, and says what the menu offered. */
const pickModel = async (t, scope, field, label) => {
  await t.page.click(`${scope}[aria-label="${field}"]`);
  await wait(300);
  const offered = await t.page.evaluate((want) => {
    const options = [...document.querySelectorAll('[data-slot=select-content][data-open] [role=option]')];
    const texts = options.map((o) => o.textContent);
    options.find((o) => [...o.querySelectorAll('span')].some((s) => !s.children.length && s.textContent === want))?.click();
    return texts;
  }, label);
  await wait(250);
  return offered;
};
const modelLocked = (t, scope, field) => t.page.evaluate((s) => document.querySelector(s)?.hasAttribute('data-disabled'), `${scope}[aria-label="${field}"]`);

const done = async (t) => {
  if (t.errors.length) { console.log('  page errors', t.errors.slice(0, 3)); failures++; }
  await t.page.close();
};

{
  const t = await open('sign-in');
  await t.page.goto(`${base}/dashboard/`, { waitUntil: 'networkidle2' });
  expect(/Your reviews, in one place/.test(await t.text()), 'a signed-out visitor sees the sign-in screen');
  expect(/numbers about each review, and the findings your team declined, with who declined each one and why/.test(await t.text()) && /Never your code/.test(await t.text()), 'it says what the dashboard holds');
  expect(t.calls.length === 0, 'nothing is asked of the server before a sign-in');
  await t.shot('1-signed-out');
  const { href, state } = await t.signIn();
  expect(href.startsWith('https://github.com/login/oauth/authorize?client_id=Iv23liM8BL5MwWeDmXHV&') && state.startsWith('dash.'), 'the sign-in goes to GitHub through Mergelight AI, marked as the dashboard\'s');
  expect(new URL(t.page.url()).pathname === '/dashboard/', `the setup page passes the sign-in on to the dashboard (${t.page.url()})`);
  expect(!/code=|state=/.test(t.page.url()), 'the code is taken out of the address bar');
  const after = await t.text();
  expect(/acme/.test(after) && /acme\/widgets #42/.test(after), 'the org and its latest reviews show');
  expect(/2 bugs, 1 risk, 3 hardening/.test(after) && /Nothing worth fixing/.test(after), 'each review says what was found');
  expect(/#42 a{7} Needs a human 2 bugs, 1 risk, 3 hardening 6m 52s opus/.test(after) && /#41 a{7} Safe to merge Nothing worth fixing 1m 35s codex/.test(after), `and which AI ran it and how long it took (${after.match(/#42.{0,90}/)?.[0]})`);
  expect(/Reviews 3 since 1 day ago Safe to merge 1 33% Needs a human 1 33% Blocked 1 33%/i.test(after), `the counts add up, and say over which time (${after.slice(0, 260)})`);
  expect(/Duration · 3 reviews · since 1 day ago/i.test(after) && (await t.page.$$('svg[role=img] circle')).length > 100, 'the dotted chart shows how long the reviews took');
  expect(/acme\/widgets last: needs a human 2 1 hour ago/.test(after) && /acme\/api last: blocked 1 1 day ago/.test(after), `the repositories are listed, with their number of reviews (${after.match(/Repositories.{0,160}/)?.[0]})`);
  await t.page.click('[aria-label=More]');
  await wait(350);
  const addLink = await t.page.evaluate(() => { const a = [...document.querySelectorAll('a')].find((x) => x.textContent.includes('Add it on GitHub')); return a && { href: a.href, target: a.target }; });
  expect(addLink?.href === 'https://github.com/apps/mergelight-ai/installations/new', 'the way to add a missing org or repository is in the page menu, and it adds Mergelight AI');
  expect(addLink?.target === '_blank', 'and it opens in a new tab, so the dashboard stays where it is');
  await t.page.keyboard.press('Escape');
  await wait(300);
  const link = await t.page.evaluate(() => [...document.querySelectorAll('a')].find((a) => a.textContent.includes('#42'))?.href);
  expect(link === 'https://github.com/acme/widgets/pull/42', 'a review links to its pull request on GitHub');
  const cursors = await t.page.evaluate(() => [...document.querySelectorAll('button:not(:disabled), a[href], tbody tr[data-href]')].filter((e) => getComputedStyle(e).cursor !== 'pointer').map((e) => e.outerHTML.slice(0, 80)));
  expect(cursors.length === 0, `everything that can be clicked shows the hand (${cursors.join(' | ')})`);
  await t.shot('2-reviews');

  // The filters stay set when the view is left and opened again.
  await t.click('[role=group][aria-label=Show] button', 'Blocked1');
  await wait(300);
  expect(/Latest reviews 1/.test(await t.text()) && !/#42/.test(await t.text()), 'the Blocked tab shows only blocked reviews');
  await t.view('Rules');
  await t.view('Reviews');
  expect((await t.page.evaluate(() => document.querySelector('[role=group][aria-label=Show] [aria-pressed=true]')?.textContent)) === 'Blocked1', 'and it stays picked after visiting another view');
  await t.click('[role=group][aria-label=Show] button', 'All3');
  await wait(300);

  expect(t.calls[0].m === 'POST' && t.calls[0].path === '/v1/session' && t.calls[0].auth === `Bearer ${GITHUB_TOKEN}`, 'the GitHub token goes to the server once, to sign in');
  expect(t.calls.slice(1).every((c) => c.auth === `Bearer ${SESSION_TOKEN}`), 'every later call carries only the server\'s own session');
  const stored = await t.page.evaluate(() => JSON.stringify([Object.entries(sessionStorage), Object.entries(localStorage), document.cookie]));
  expect(!stored.includes(GITHUB_TOKEN), 'the page keeps no GitHub token, in no kind of storage');
  expect(t.exchanges.length === 1, 'the sign-in code is used once');
  expect(JSON.parse(t.exchanges[0]).app === 'review', `the code is swapped for Mergelight AI, the app it was made for (${t.exchanges[0]})`);

  // Decisions.
  await t.view('Decisions');
  const decided = await t.text();
  expect(/ada declined Cart total is rounded before tax in acme\/widgets #37/.test(decided) && /The payment provider needs whole cents\./.test(decided), `what the team decided shows, with who said why (${decided.match(/Who decided what.{0,120}/)?.[0]})`);
  expect(/src\/cart\.ts:40/.test(decided) && /Left out of 3 reviews since/.test(decided) && /Not needed since/.test(decided), 'and where it is and how often it was used');
  expect(/A decision nobody needed for 90 days is dropped/.test(decided), 'it says when a decision is dropped');
  const forgetButtons = await t.page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Forget').length);
  expect(forgetButtons === 1, 'only a decision in a repository the person can push to has a Forget button');
  await t.click('button', 'Forget');
  await wait(400);
  expect(t.forgotten.length === 0, 'Forget asks first, and does nothing yet');
  const asked = await t.page.evaluate(() => document.querySelector('[data-slot=popover-content]')?.innerText ?? '');
  expect(/can't be undone/.test(asked) && /may raise this finding again/.test(asked), 'and says it cannot be undone');
  await t.click('button', 'Yes, forget');
  await wait(600);
  expect(t.forgotten.join() === '12' && !/Cart total is rounded/.test(await t.text()) && /Retry has no upper bound/.test(await t.text()), 'Forget removes that one decision, on the server and on the page');
  expect(/Decision forgotten/.test(await t.text()), 'and says it is done');

  // Rules.
  await t.view('Rules');
  const withRules = await t.text();
  expect(/Ignore style and naming\. set by ada, 8 days ago Every repository All files/.test(withRules), `a rule of the whole org shows, with who set it (${withRules.match(/Rule Where.{0,80}/)?.[0]})`);
  expect(/Billing changes need a second pair of eyes\. Always needs a human set by bo, 1 day ago acme\/api src\/billing\/\*\*, \*\.sql/.test(withRules), 'files that always need a human show with their repository and patterns');
  expect(/stops a merge only where the Mergelight check is required and the workflow sets yellow-blocks: true\. Without that it is a warning/.test(withRules), 'the view says when "needs a human" stops a merge');
  const removeButtons = await t.page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Remove').length);
  expect(removeButtons === 1, 'only a rule this person may remove has a Remove button');
  await t.click('button', 'New rule');
  await wait(500);
  const places = await t.options('Where it applies');
  expect(places.map((o) => o.text).join() === 'Every repository,acme/widgets' && places.every((o) => !o.disabled), `a new rule can go where this person may set rules, and nowhere else (${JSON.stringify(places)})`);
  const placeShown = await t.page.evaluate(() => document.querySelector('[aria-label="Where it applies"]').textContent);
  expect(/Pick a repository/.test(placeShown), 'with more than one place to pick, the form does not pick one for the person');

  const fill = async (label, value) => {
    await t.page.evaluate((l) => document.querySelector(`[aria-label="${l}"]`).scrollIntoView({ block: 'center', behavior: 'instant' }), label);
    await t.page.click(`[aria-label="${label}"]`, { clickCount: 3 });
    await t.page.keyboard.type(value);
  };
  const submitOff = (label) => t.page.evaluate((l) => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === l).disabled, label);
  await t.choose('What it is', 'Files that always need a human');
  await fill('The rule', 'Migrations are reviewed by the data team.');
  await t.choose('Where it applies', 'acme/widgets');
  expect(await submitOff('Add'), 'files that always need a human can\'t be added without naming files');
  await fill('Files', 'db/migrations/**, *.sql');
  await t.click('[role=dialog] button', 'Add');
  await wait(800);
  expect(JSON.stringify(t.added) === JSON.stringify([{ kind: 'needs_human', text: 'Migrations are reviewed by the data team.', paths: ['db/migrations/**', '*.sql'], repo_id: 501 }]), `the new rule is sent as typed (${JSON.stringify(t.added)})`);
  expect(/Migrations are reviewed by the data team\. Always needs a human set by ada, just now acme\/widgets db\/migrations\/\*\*, \*\.sql/.test(await t.text()), 'and shows in the list');
  expect(!(await t.page.$('[role=dialog]')) && /Files added/.test(await t.text()), 'the form closes and says it is done');
  await t.click('button', 'New rule');
  await wait(500);
  const cleared = await t.page.evaluate(() => document.querySelector('[aria-label="The rule"]').value + document.querySelector('[aria-label="Files"]').value);
  expect(cleared === '', 'the form is empty again');
  const remembered = await t.page.evaluate(() => document.querySelector('[aria-label="Where it applies"]').textContent);
  expect(/acme\/widgets/.test(remembered), 'and starts on the repository picked last time');

  await t.page.click('[aria-label="The rule"]');
  await t.page.keyboard.down('Meta');
  await t.page.keyboard.press('b');
  await t.page.keyboard.up('Meta');
  await wait(300);
  expect(await t.page.evaluate(() => document.querySelector('[data-slot=sidebar][data-state]')?.getAttribute('data-state')) === 'expanded', 'Cmd+B while typing in a form does not fold the menu');
  await fill('The rule', 'refuse me');
  await fill('Files', 'src/**');
  await t.click('[role=dialog] button', 'Add');
  await wait(700);
  expect(/Only an owner of the org can set rules for the whole org\./.test(await t.dialog()), 'when the server says no, the form shows why');
  await t.page.keyboard.press('Escape');
  await wait(400);

  expect(!(await t.page.$('[role=dialog]')), `Escape closes the form (${await t.dialog()})`);
  await t.click('button', 'Remove');
  await wait(400);
  expect(t.removed.length === 0, 'Remove asks first');
  await t.shot('4-remove-asks');
  await t.click('button', 'Yes, remove');
  await wait(600);
  expect(t.removed.join() === '3' && !/Ignore style and naming\. set by/.test(await t.text()), `Remove takes the rule off the server and the page (${t.removed} | ${(await t.text()).slice(0, 300)})`);

  // Skills.
  await t.view('Skills');
  const withSkills = await t.text();
  expect(/\.claude\/skills\/migrations picked by ada, 3 days ago acme\/widgets/.test(withSkills) && /\.agents\/skills\/payments picked by bo, 20 hours ago acme\/api/.test(withSkills), `the picked skill folders show, with their repository and who picked them (${withSkills.match(/Skill folder.{0,80}/)?.[0]})`);
  expect(/a pull request can't change the skill that reviews it/.test(withSkills) && /The skill's text stays in your repository/.test(withSkills) && /Only the folder's path is stored here/.test(withSkills) && /Name the real folder, not a link to it/.test(withSkills), 'the view says where a skill is read from, and that its text is not stored');
  const skillRemoves = await t.page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Remove skill').length);
  expect(skillRemoves === 1, 'only a skill in a repository this person is an admin of has a Remove button');
  await t.click('button', 'New skill');
  await wait(500);
  const skillPlaces = await t.options('Skill repository');
  expect(skillPlaces.map((o) => o.text).join() === 'acme/widgets', `a skill can be picked for repositories this person is an admin of, and no other (${JSON.stringify(skillPlaces)})`);
  expect(/acme\/widgets/.test(await t.page.evaluate(() => document.querySelector('[aria-label="Skill repository"]').textContent)), 'with one repository to pick, the form starts on it');
  expect(await submitOff('Add skill'), 'a skill can\'t be added without a folder');
  await fill('Skill folder', '  .agents/skills/billing ');
  await t.click('[role=dialog] button', 'Add skill');
  await wait(800);
  expect(JSON.stringify(t.skillsAdded) === JSON.stringify([{ repo_id: 501, path: '.agents/skills/billing' }]), `the new skill is sent with its repository and its folder (${JSON.stringify(t.skillsAdded)})`);
  expect(/\.agents\/skills\/billing picked by ada, just now acme\/widgets/.test(await t.text()) && /Skill added/.test(await t.text()), 'and shows in the list, and the page says it is done');
  await t.click('button', 'New skill');
  await wait(500);
  expect((await t.page.evaluate(() => document.querySelector('[aria-label="Skill folder"]').value)) === '', 'the form is empty again');
  await fill('Skill folder', '../other/skills');
  await t.click('[role=dialog] button', 'Add skill');
  await wait(700);
  expect(/Name the skill's folder in the repository/.test(await t.dialog()), 'when the server refuses a folder, the form shows why');
  await t.page.keyboard.press('Escape');
  await wait(400);
  await t.click('button', 'Remove skill');
  await wait(400);
  await t.click('button', 'Yes, remove');
  await wait(600);
  expect(t.skillsRemoved.join() === '7' && !/\.claude\/skills\/migrations picked by/.test(await t.text()), 'Remove takes the skill off the server and the page');

  // Skills written on the dashboard.
  const withWritten = await t.text();
  expect(/Payments Use when a pull request changes src\/billing\. written by ada, 2 days ago acme\/widgets/.test(withWritten) && /Queues Use for retry and queue code\. written by bo, 5 hours ago acme\/api/.test(withWritten), `a written skill shows with its name, when to use it, its repository and who wrote it (${withWritten.match(/Written here.{0,120}/)?.[0]})`);
  expect(/The text of a skill written here is stored on the Mergelight server/.test(withWritten) && /It can't change how a review treats the code in a pull request/.test(withWritten), 'the view says that the text of a written skill is stored on the server, and what a skill can\'t do');
  expect(!/Amounts are whole cents/.test(withWritten), 'the text of a skill is closed until someone opens it');
  await t.click('button', 'Show text');
  await wait(300);
  expect(/Amounts are whole cents, never fractions\./.test(await t.text()), 'Show text opens the skill\'s text');
  await t.click('button', 'Hide text');
  await wait(300);
  const writtenDeletes = await t.page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Delete skill').length);
  expect(writtenDeletes === 1, 'only a skill in a repository this person is an admin of has a Delete button');
  await t.click('button', 'Write a skill');
  await wait(500);
  const writtenPlaces = await t.options('Written skill repository');
  expect(writtenPlaces.map((o) => o.text).join() === 'acme/widgets', `a skill can be written for repositories this person is an admin of, and no other (${JSON.stringify(writtenPlaces)})`);
  await fill('Written skill name', 'Migrations');
  await fill('Written skill description', 'Use when a pull request changes db/migrations.');
  expect(await submitOff('Save skill'), 'a skill can\'t be saved without its text');
  await t.page.click('[aria-label="Written skill text"]');
  await t.page.keyboard.type('Every migration has a down step.');
  await t.page.keyboard.press('Enter');
  await t.page.keyboard.type('Never drop a column in the same release.');
  expect(/73 of 8000 characters/.test(await t.dialog()), 'the form counts the characters of the text');
  await t.click('[role=dialog] button', 'Save skill');
  await wait(800);
  expect(JSON.stringify(t.written) === JSON.stringify([{ repo_id: 501, name: 'Migrations', description: 'Use when a pull request changes db/migrations.', text: 'Every migration has a down step.\nNever drop a column in the same release.' }]), `the new skill is sent as typed, line break included (${JSON.stringify(t.written)})`);
  expect(/Migrations Use when a pull request changes db\/migrations\. written by ada, just now acme\/widgets/.test(await t.text()) && /Skill saved/.test(await t.text()), 'and shows in the list, and the page says it is done');
  await t.click('button', 'Write a skill');
  await wait(500);
  const writtenCleared = await t.page.evaluate(() => ['Written skill name', 'Written skill description', 'Written skill text'].map((l) => document.querySelector(`[aria-label="${l}"]`).value).join(''));
  expect(writtenCleared === '', 'the form is empty again');
  await fill('Written skill name', 'Payments');
  await fill('Written skill description', 'Again.');
  await t.page.click('[aria-label="Written skill text"]');
  await t.page.keyboard.type('Text.');
  await t.click('[role=dialog] button', 'Save skill');
  await wait(700);
  expect(/This repository already has a skill of that name\./.test(await t.dialog()), 'when the server refuses a skill, the form shows why');
  // A session lasts 15 minutes and a new sign-in reloads the page. What is being written must still be there.
  await t.page.reload({ waitUntil: 'networkidle2' });
  await wait(700);
  await t.view('Skills');
  await t.click('button', 'Write a skill');
  await wait(500);
  const draftKept = await t.page.evaluate(() => ['Written skill name', 'Written skill description', 'Written skill text'].map((l) => document.querySelector(`[aria-label="${l}"]`).value).join(' | '));
  expect(draftKept === 'Payments | Again. | Text.', `a skill that is being written is still in the form after the page loads again (${draftKept})`);
  await t.page.keyboard.press('Escape');
  await wait(400);
  await t.click('button', 'Delete skill');
  await wait(400);
  expect(t.writtenRemoved.length === 0, 'Delete asks first');
  await t.click('button', 'Yes, delete');
  await wait(600);
  expect(t.writtenRemoved.join() === '31' && !/Payments Use when a pull request changes src\/billing/.test(await t.text()), 'Delete takes the skill off the server and the page');

  // Checks.
  await t.view('Checks');
  const withChecks = await t.text();
  expect(/Translations Every new text in en\.json has a translation in da\.json\. set by ada, 2 days ago acme\/widgets src\/i18n\/\*\*/.test(withChecks), `a check shows with its name, its text, its repository and its files (${withChecks.match(/Check Repository.{0,80}/)?.[0]})`);
  expect(/Refunds A refund is never larger than its invoice\. set by bo, 10 hours ago acme\/api src\/billing\/\*\*, \*\.sql/.test(withChecks), 'and so does one in a repository this person only reads');
  expect(/runs only when a pull request changes its files/.test(withChecks) && /one more AI run on your own plan/.test(withChecks) && /never changes code/.test(withChecks) && /require that check in your branch rules/.test(withChecks) && /A check that failed, couldn't tell or couldn't run then holds the merge/.test(withChecks) && /so does one that was skipped because none of its files changed/.test(withChecks), 'the view says when a check runs, what it costs, that it only reports, and how to make it stop a merge');
  expect(/set yellow-blocks: true in the workflow and require that check in your branch rules/.test(withChecks) && /Without yellow-blocks, a check that didn't pass is a warning on the pull request/.test(withChecks), 'the view says that a check holds a merge only with yellow-blocks');
  const checkRemoves = await t.page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Remove check').length);
  expect(checkRemoves === 1, 'only a check in a repository this person is an admin of has a Remove button');
  await t.click('button', 'New check');
  await wait(500);
  const checkPlaces = await t.options('Check repository');
  expect(checkPlaces.map((o) => o.text).join() === 'acme/widgets', `a check can be set for repositories this person is an admin of, and no other (${JSON.stringify(checkPlaces)})`);
  await fill('Check name', 'Migrations');
  await fill('The check', 'Every migration has a down step.');
  expect(await submitOff('Add check'), 'a check can\'t be added without the files it is about');
  expect(/Mergelight: Migrations/.test(await t.dialog()), 'the form shows the name the check will have on the pull request');
  await fill('Check files', 'db/migrations/**, *.sql');
  await t.click('[role=dialog] button', 'Add check');
  await wait(800);
  expect(JSON.stringify(t.checksAdded) === JSON.stringify([{ repo_id: 501, name: 'Migrations', text: 'Every migration has a down step.', paths: ['db/migrations/**', '*.sql'] }]), `the new check is sent as typed (${JSON.stringify(t.checksAdded)})`);
  expect(/Migrations Every migration has a down step\. set by ada, just now acme\/widgets db\/migrations\/\*\*, \*\.sql/.test(await t.text()) && /Check added/.test(await t.text()), 'and shows in the list, and the page says it is done');
  await t.click('button', 'New check');
  await wait(500);
  const checkFormCleared = await t.page.evaluate(() => ['Check name', 'The check', 'Check files'].map((l) => document.querySelector(`[aria-label="${l}"]`).value).join(''));
  expect(checkFormCleared === '', 'the form is empty again');
  await fill('Check name', 'Translations');
  await fill('The check', 'Another one.');
  await fill('Check files', 'src/**');
  await t.click('[role=dialog] button', 'Add check');
  await wait(700);
  expect(/This repository already has a check of that name\./.test(await t.dialog()), 'when the server refuses a check, the form shows why');
  await t.page.keyboard.press('Escape');
  await wait(400);
  await t.click('button', 'Remove check');
  await wait(400);
  await t.click('button', 'Yes, remove');
  await wait(600);
  expect(t.checksRemoved.join() === '21' && !/Translations Every new text/.test(await t.text()), 'Remove takes the check off the server and the page');

  await t.menu('Switch org', 'quiet');
  expect(/The dashboard isn't on for quiet/.test(await t.text()), 'an org that hasn\'t turned it on says so');
  await t.menu('Switch org', 'fresh');
  expect(/Only an admin of a repository can set its checks\./.test(await t.text()) && !(await t.page.$('[aria-label="The check"]')) && !/New check/.test(await t.text()), 'someone who is no admin sees no check form, and is told who can');
  await t.view('Rules');
  expect(/Only an owner of the org or an admin of a repository can change the rules\./.test(await t.text()) && !/New rule/.test(await t.text()), 'someone who may not set rules sees no form, and is told who can');
  await t.view('Skills');
  expect(/Only an admin of a repository can pick its skills\./.test(await t.text()) && !/New skill/.test(await t.text()), 'someone who is no admin sees no skill form, and is told who can');
  expect(/Only an admin of a repository can write its skills\./.test(await t.text()) && !/Write a skill/.test(await t.text()), `and no form to write a skill (${(await t.text()).slice(-400)})`);
  await t.view('Reviews');
  expect(/No reviews to show yet/.test(await t.text()) && /contents: read/.test(await t.text()) && /pull-requests: write/.test(await t.text()) && /checks: write/.test(await t.text()) && /id-token: write/.test(await t.text()) && /repositories this sign-in can't see/.test(await t.text()) && (await t.text()).includes(`server: ${SERVER}`) && /It never sends code/.test(await t.text()), 'an org with no reviews yet shows the full workflow permissions, the server line, and what a review sends');
  await t.shot('3-nothing-yet');

  await t.page.evaluate(() => { window.location.hash = 'checks'; });
  await wait(400);
  expect(/Only an admin of a repository can set its checks\./.test(await t.text()), 'typing another #view in the address goes to that view');
  await t.page.goBack();
  await wait(400);
  expect(/Latest 3 reviews|No reviews to show yet/.test(await t.text()) && !/Only an admin of a repository can set its checks/.test(await t.text()), 'Back after a typed #view returns to Reviews');
  await t.view('Reviews');
  const tripsBefore = t.renewals.length;
  await t.page.reload({ waitUntil: 'networkidle2' });
  await wait(500);
  expect(/No reviews to show yet/.test(await t.text()) && /fresh/.test(await t.page.evaluate(() => document.querySelector('[aria-label="Switch org"]').textContent)) && t.renewals.length === tripsBefore, 'a reload keeps the session and the org, with no trip to GitHub');
  await t.menu('Switch org', 'acme');
  expect(/acme\/widgets #42/.test(await t.text()), 'and switching back shows that org again');

  await t.toggleMenu();
  await wait(400);
  await t.page.reload({ waitUntil: 'networkidle2' });
  await wait(500);
  expect(await t.page.evaluate(() => document.querySelector('[data-slot=sidebar][data-state]')?.getAttribute('data-state')) === 'collapsed', 'a menu shrunk to icons stays shrunk after a reload');
  await t.toggleMenu();
  await wait(400);

  // On a phone the menu is a sheet over the page. Picking a view closes it.
  await t.page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await wait(400);
  await t.toggleMenu();
  await wait(500);
  expect(await t.page.evaluate(() => !!document.querySelector('[data-mobile=true]')), 'on a phone, the menu button opens the menu');
  await t.view('Checks');
  await wait(400);
  const sheetOpen = await t.page.evaluate(() => !!document.querySelector('[data-mobile=true]'));
  expect(!sheetOpen && /A check that failed, couldn't tell or couldn't run then holds the merge/.test(await t.text()), 'on a phone, picking a view closes the menu and shows the view');
  await t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });
  await wait(400);
  await t.view('Reviews');

  const keptBefore = await t.page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.includes('draft') || k.includes('written-skill') || k.endsWith('.org') || k.endsWith('.view')));
  expect(keptBefore.length > 0, `before signing out, the tab keeps drafts, the org and the view (${keptBefore})`);
  await t.menu('Your account', 'Sign out');
  const keptAfter = await t.page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.includes('draft') || k.includes('written-skill') || k.endsWith('.org') || k.endsWith('.view') || k.endsWith('.resume')));
  expect(keptAfter.length === 0, `signing out forgets the drafts, the org and the view, so the next person starts clean (${keptAfter})`);
  const picksAfter = await t.page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) => k.startsWith('mergelight.dashboard.repo')));
  expect(picksAfter.length === 0, `and the remembered repository picks (${picksAfter})`);
  expect(new URL(t.page.url()).hash === '', `and the view in the address (${t.page.url()})`);
  expect(/Continue with GitHub/.test(await t.text()), 'signing out goes back to the sign-in screen');
  expect(t.calls.at(-1).m === 'DELETE' && t.calls.at(-1).path === '/v1/session', 'and ends the session on the server');
  await t.page.reload({ waitUntil: 'networkidle2' });
  expect(/Continue with GitHub/.test(await t.text()), 'and a reload stays signed out');
  await done(t);
}

{
  const t = await open('forget-fails', { forgetFails: true });
  await t.signIn();
  await t.view('Decisions');
  await t.click('button', 'Forget');
  await wait(400);
  await t.click('button', 'Yes, forget');
  await wait(600);
  expect(/Cart total is rounded before tax/.test(await t.text()) && /That didn't work/.test(await t.text()), 'a Forget that fails leaves the decision on the page, and says so');
  await done(t);
}

{
  const t = await open('wrong-state');
  await t.page.goto(`${base}/dashboard/`, { waitUntil: 'networkidle2' });
  await t.comeBackFromGitHub('dash.someone-elses-state');
  expect(/Continue with GitHub/.test(await t.text()), 'a code with a state this tab never sent is not used');
  expect(t.exchanges.length === 0, 'the code is not even swapped for a GitHub token');
  expect(t.calls.length === 0, 'and nothing is sent to the server');
  await done(t);
}

{
  const t = await open('cancelled');
  await t.page.goto(`${base}/dashboard/`, { waitUntil: 'networkidle2' });
  const state = await t.page.evaluate(() => new URL([...document.querySelectorAll('a')].find((a) => a.textContent.includes('Continue with GitHub')).href).searchParams.get('state'));
  // What GitHub does when the person presses Cancel: an error, the state, and no code.
  await t.page.goto(`${base}/setup/?error=access_denied&error_description=The+user+has+denied+your+application+access.&state=${encodeURIComponent(state)}`, { waitUntil: 'networkidle2' });
  await wait(500);
  expect(new URL(t.page.url()).pathname === '/dashboard/', 'a cancelled sign-in comes back to the dashboard, not the setup page');
  expect(/Sign-in was cancelled/.test(await t.text()) && /Continue with GitHub/.test(await t.text()), 'and says so, with the way to try again');
  expect(!/error=/.test(t.page.url()), 'the error is taken out of the address bar');
  expect(t.exchanges.length === 0 && t.calls.length === 0, 'nothing is sent anywhere');
  await done(t);
}

{
  const t = await open('setup-untouched');
  await t.page.goto(`${base}/setup/`, { waitUntil: 'networkidle2' });
  await t.page.evaluate(() => sessionStorage.setItem('mergelight.setup.state', 's'));
  await t.page.goto(`${base}/setup/?code=c&state=s`, { waitUntil: 'networkidle2' });
  expect(new URL(t.page.url()).pathname === '/setup/', 'a sign-in the setup page started stays on the setup page');
  await done(t);
}

{
  const t = await open('session-ran-out', { signedOutAfter: 1 });
  await t.signIn();
  expect(/acme\/widgets #42/.test(await t.text()), 'signed in');
  await t.menu('Switch org', 'fresh');
  await wait(1300);
  expect(t.renewals.length === 1 && t.renewals[0].startsWith('dash.'), 'when the session runs out, the page goes to GitHub by itself to sign in again');
  expect(t.exchanges.length === 2 && t.calls.filter((c) => c.path === '/v1/session' && c.m === 'POST').length === 2, 'and comes back with a new session');
  expect(/Continue with GitHub/.test(await t.text()), 'a session that fails again straight after is not renewed in a loop: the page asks for a sign-in');
  expect(t.renewals.length === 1, 'so GitHub is visited once');
  await done(t);
}

{
  const t = await open('add-after-session-ran-out', { signedOutOnAdd: true });
  await t.signIn();
  await t.view('Rules');
  await t.click('button', 'New rule');
  await wait(500);
  await t.page.click('[aria-label="The rule"]');
  await t.page.keyboard.type('Keep this text.');
  await t.page.click('[aria-label="Where it applies"]');
  await wait(350);
  await t.click('[data-slot=select-content][data-open] [role=option]', 'acme/widgets');
  await wait(300);
  await t.click('[role=dialog] button', 'Add');
  await wait(2500);
  expect(t.renewals.length === 1 && t.exchanges.length === 2, 'when the session ran out during an Add, the page signs in again by itself');
  expect(t.added.length === 0, 'the rule that hit the old session was not added');
  const kept = await t.page.evaluate(() => document.querySelector('[aria-label="The rule"]')?.value);
  expect(kept === 'Keep this text.', `after the new sign-in the form is open again, with the text (${kept})`);
  expect(/You were signed in again/.test(await t.text()), 'and the page says what happened');
  expect(new URL(t.page.url()).hash === '#rules', `and the address shows the view on screen (${t.page.url()})`);
  await t.click('[role=dialog] button', 'Add');
  await wait(800);
  expect(t.added.length === 1 && t.added[0].text === 'Keep this text.', 'one more click adds it');
  await done(t);
}

{
  const t = await open('write-after-session-ran-out', { signedOutOnWrite: true });
  await t.signIn();
  await t.view('Skills');
  await t.click('button', 'Write a skill');
  await wait(500);
  await t.page.click('[aria-label="Written skill name"]');
  await t.page.keyboard.type('Migrations');
  await t.page.click('[aria-label="Written skill description"]');
  await t.page.keyboard.type('Use for db/migrations.');
  await t.page.click('[aria-label="Written skill text"]');
  await t.page.keyboard.type('Every migration has a down step.');
  await t.click('[role=dialog] button', 'Save skill');
  await wait(2500);
  expect(t.renewals.length === 1 && t.written.length === 0, 'when the session ran out while saving a written skill, the page signs in again and nothing was saved');
  const keptText = await t.page.evaluate(() => document.querySelector('[aria-label="Written skill text"]')?.value);
  expect(keptText === 'Every migration has a down step.', `after the new sign-in the written skill's form is open again, with its text (${keptText})`);
  await t.click('[role=dialog] button', 'Save skill');
  await wait(800);
  expect(t.written.length === 1 && t.written[0].name === 'Migrations', 'one more click saves it');
  await done(t);
}

{
  const t = await open('delete-all-data');
  await t.signIn();
  await t.view('Settings');
  let page = await t.text();
  expect(/Delete all data/.test(page) && /It happens at once, and it can't be undone\./.test(page), 'Settings says what deleting all data does');
  const button = () => t.page.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Delete the data')?.disabled);
  expect((await button()) === true, 'the delete button waits for the org name');
  await t.shot('settings');
  await t.page.type('#confirm-delete', 'acm');
  expect((await button()) === true, 'a name that is only close is not enough');
  await t.page.type('#confirm-delete', 'E');
  expect((await button()) === false, "the org's name, in any case, opens the button");
  await t.click('main button', 'Delete the data');
  await new Promise((r) => setTimeout(r, 900));
  page = await t.text();
  expect(t.deletes.length === 1 && t.deletes[0].org === 1001 && t.deletes[0].confirm === 'acmE', 'it asks the server once, with what was typed');
  expect(/The data stored for acme is deleted\./.test(page) && /The dashboard isn't on for acme/.test(page), 'it says the data is gone, and the dashboard is off for the org');
  await t.view('Rules');
  expect(/The dashboard isn't on for acme/.test(await t.text()), 'and the other views say so too');
  await done(t);
}

{
  const t = await open('delete-refused', { keptOn: true });
  await t.signIn();
  await t.view('Settings');
  await t.page.type('#confirm-delete', 'acme');
  await t.click('main button', 'Delete the data');
  await new Promise((r) => setTimeout(r, 900));
  const page = await t.text();
  expect(/Write to hello@mergelight\.dev, and we delete it\./.test(page) && /Delete the data/.test(page), "when the server says no, the page shows the server's words and keeps the form");
  await done(t);
}

{
  const t = await open('delete-not-owner');
  await t.signIn();
  await t.menu('Switch org', 'fresh');
  await t.view('Settings');
  const page = await t.text();
  expect(/Only an owner of fresh can delete its data\./.test(page) && !/Delete the data/.test(page), 'someone who is not an owner sees who can delete, and no button');
  await done(t);
}

{
  const t = await open('skill-folders-fail', { skillsFail: true });
  await t.signIn();
  await t.view('Skills');
  await wait(500);
  const page = await t.text();
  expect(/Your skill folders couldn't load/.test(page) && !/The dashboard couldn't load/.test(page), 'when only the skill folders fail to load, that list says so, not the whole dashboard');
  expect(/Payments Use when a pull request changes src\/billing\./.test(page), 'and the skills written here still show');
  await t.view('Rules');
  expect(/Ignore style and naming\. set by/.test(await t.text()), 'and the other views work');
  await done(t);
}

{
  const t = await open('buy-a-plan', { billing: { 3003: billingOf(3003, 'quiet') } });
  await t.signIn();
  await t.menu('Switch org', 'quiet');
  await wait(500);
  let page = await t.text();
  expect(/The dashboard isn't on for quiet/.test(page) && /Pick a plan to turn the dashboard on/.test(page) && /Buy Light/.test(page), `an org with nothing stored offers its owner a plan (${page.slice(0, 160)})`);
  expect(/\$10 a month, plus tax where it applies/.test(page), 'one developer on Light is $10 a month');
  await t.shot('plan-picker');
  await t.page.evaluate(() => [...document.querySelectorAll('[role=radio]')].find((b) => b.textContent.startsWith('Pro'))?.click());
  await t.page.evaluate(() => {
    const input = document.querySelector('main input[inputmode=numeric]');
    input.focus();
    input.select();
  });
  await t.page.keyboard.type('3');
  await wait(200);
  expect(/\$60 a month/.test(await t.text()) && /Buy Pro/.test(await t.text()), 'Pro for 3 developers is $60 a month');
  await t.click('main button', 'Buy Pro');
  await t.page.waitForFunction(() => window.__paddle?.opened, { timeout: 5000 }).catch(() => null);
  const opened = await t.page.evaluate(() => window.__paddle);
  expect(opened?.env === 'sandbox' && opened.token === PADDLE_TOKEN && JSON.stringify(opened.opened?.items) === JSON.stringify([{ priceId: PRO_PRICE, quantity: 3 }]), `Paddle's checkout opens in the sandbox, for Pro and 3 developers (${JSON.stringify(opened)})`);
  expect(opened?.opened?.customData?.org_id === '3003' && opened.opened.customData.sig === 'a'.repeat(64), "with the custom data the server signed, as it is");
  await wait(700);
  page = await t.text();
  expect(/Payment done\. Turning the dashboard on for quiet\./.test(page), 'after the payment the page says it is turning the dashboard on');
  // Paddle tells the server a moment later.
  t.plans.paid.add('3003');
  await t.page.waitForFunction(() => /The dashboard is on for quiet\. Repositories on @v0/.test(document.querySelector('main')?.innerText ?? ''), { timeout: 10000 }).catch(() => null);
  expect(/The dashboard is on for quiet\. Repositories on @v0/.test(await t.text()), 'once the server has heard from Paddle, the dashboard is on, with no reload by hand');
  turnOff('3003');
  await done(t);
}

{
  const t = await open('free-for-public', { billing: { 4005: billingOf(4005, 'opensrc') } });
  SESSION.orgs.push({ id: 4005, login: 'opensrc', connected: false, repos: 1 });
  await t.signIn();
  await t.menu('Switch org', 'opensrc');
  await wait(500);
  expect(/Only public repositories\? Light is free for them\./.test(await t.text()), 'an org with nothing stored is offered Light for free for its public repositories');
  await t.click('main button', 'Turn on for free');
  await t.page.waitForFunction(() => /The dashboard is on for opensrc\. Repositories on @v0/.test(document.querySelector('main')?.innerText ?? ''), { timeout: 10000 }).catch(() => null);
  const page = await t.text();
  expect(t.plans.free.has('4005') && /The dashboard is on for opensrc\. Repositories on @v0/.test(page), 'one click turns it on, and the page shows the dashboard');
  expect(/Light is free for opensrc's public repositories\. Reviews of its private and internal repositories don't use the dashboard/.test(page), 'and says that private repositories need a plan');
  await t.shot('free-for-public');
  SESSION.orgs.pop();
  turnOff('4005');
  await done(t);
}

{
  const t = await open('buy-not-owner', { billing: { 3003: billingOf(3003, 'quiet', { can_manage: false, checkout: null }) } });
  await t.signIn();
  await t.menu('Switch org', 'quiet');
  await wait(500);
  const page = await t.text();
  expect(/Only an owner of quiet can pick a plan\./.test(page) && !/Buy Light/.test(page), 'someone who is not an owner is told who can pick a plan, and gets no button');
  await done(t);
}

{
  const pro = { plan: 'pro', seats: 3, status: 'active', working: true, current_period_end: '2026-12-11T08:00:00Z' };
  const t = await open('billing-settings', { billing: { 1001: billingOf(1001, 'acme', { dashboard: true, covers: 'all', jobs: true, subscription: pro, checkout: null }) } });
  await t.signIn();
  await t.view('Settings');
  let page = await t.text();
  expect(/Pro for 3 developers, \$60 a month plus tax where it applies\. Paid until December 11, 2026, and it renews then unless an owner cancels\./.test(page), `Settings shows the plan, the developers and the price (${page.slice(0, 200)})`);
  expect(/What acme pays for stays on file, so the plan keeps running/.test(page), 'and says that deleting the data keeps the plan running');
  await t.shot('billing-settings');
  await t.click('button', 'Change plan');
  await wait(400);
  // Each choice shows what the plan holds under its name, so it is picked by how it starts.
  await t.page.click('[aria-label="Plan"]');
  await wait(350);
  await t.page.evaluate(() => [...document.querySelectorAll('[data-slot=select-content][data-open] [role=option]')].find((o) => o.textContent.startsWith('Light, $10 per developer a month'))?.click());
  await wait(300);
  await t.page.evaluate(() => {
    const input = document.querySelector('[role=dialog] input[inputmode=numeric]');
    input.focus();
    input.select();
  });
  await t.page.keyboard.type('5');
  await wait(200);
  expect(/\$50 a month/.test(await t.dialog()), 'the form says what the new plan costs');
  await t.click('[role=dialog] button', 'Change');
  await wait(900);
  expect(JSON.stringify(t.plans.changes) === JSON.stringify([{ org: 1001, plan: 'light', seats: 5 }]), `the change goes to the server once (${JSON.stringify(t.plans.changes)})`);
  expect(/Light, 5 developers/.test(await t.text()), 'and the page says it is done');
  // Paddle's portal opens in a new tab: the test keeps the address instead of leaving the page.
  await t.page.evaluate(() => {
    window.open = () => ({ location: { set href(url) { window.__portal = url; } }, close() {} });
  });
  await t.click('main button', 'Invoices, card and cancel');
  await wait(700);
  expect(t.plans.portals === 1 && (await t.page.evaluate(() => window.__portal)) === 'https://sandbox-customer-portal.paddle.com/cpl_01?action=overview&token=pga_x', "Invoices, card and cancel opens Paddle's portal with a fresh link");
  await done(t);
}

{
  const ended = { plan: 'light', seats: 2, status: 'canceled', working: false, current_period_end: null };
  OVERVIEWS[1001].plan_ended = true;
  const t = await open('plan-ended', { billing: { 1001: billingOf(1001, 'acme', { dashboard: false, ended: true, subscription: ended }) } });
  await t.signIn();
  await wait(400);
  let page = await t.text();
  expect(/The Mergelight plan for acme ended or is paused\./.test(page) && /acme\/widgets/.test(page), 'a plan that ended says so above the reviews, which still show');
  await t.click('main button', 'Pick a plan');
  await wait(500);
  page = await t.text();
  expect(/The Light plan for acme ended\./.test(page) && /Buy Light/.test(page), 'Pick a plan goes to Settings, where an owner can buy again');
  expect(/Reporting paused · 2 of 2 repositories with past reviews/.test(page) && /Paused/.test(page) && !/2 of 2 repositories reporting/.test(page) && /2 reviews/.test(page), 'Connected repositories shows reporting as paused while keeping past review counts when the plan ended');
  delete OVERVIEWS[1001].plan_ended;
  await done(t);
}

{
  const savedRepos = OVERVIEWS[1001].repos;
  OVERVIEWS[1001].latest_version = 'v0.2.0';
  OVERVIEWS[1001].repos = [
    { id: 501, name: 'acme/widgets', last_review_at: hoursAgo(1), reviews: 2, action_version: 'v0.1.26', action_pinned: true },
    { id: 502, name: 'acme/api', last_review_at: hoursAgo(30), reviews: 1, action_version: 'v0.1.26', action_pinned: false },
  ];
  const t = await open('outdated-pinned-repos');
  await t.signIn();
  await wait(400);
  const page = await t.text();
  expect(/acme\/widgets is pinned to v0\.1\.26, and v0\.2\.0 is out\./.test(page), 'warns when a pinned repo is behind @v0');
  expect(/v0\.1\.26 \(v0\.2\.0 out\)/.test(page) && /v0\.1\.26 \(@v0\)/.test(page), 'shows each repo version and distinguishes pinned vs @v0');
  const setupHref = await t.page.evaluate(() => [...document.querySelectorAll('main a')].find((a) => a.textContent.includes('Update repo'))?.getAttribute('href'));
  expect(setupHref === '/setup/', `banner links to /setup/ (${setupHref})`);
  delete OVERVIEWS[1001].latest_version;
  OVERVIEWS[1001].repos = savedRepos;
  await done(t);
}

{
  const t = await open('review-ai-settings');
  await t.signIn();
  await wait(400);
  await t.view('Settings');
  await wait(300);
  expect(/Review AI/.test(await t.text()) && /Connected repositories/.test(await t.text()) && /2 of 2 repositories reporting/.test(await t.text()), 'Settings shows the Review AI and Connected repositories cards');

  // Org owner picks Claude (opus) reviewing, Codex checking, and medium effort, then saves.
  await t.page.click('[aria-label="Who reviews"]');
  await wait(300);
  await t.page.evaluate(() => [...document.querySelectorAll('[data-slot=select-content][data-open] [role=option]')].find((o) => o.textContent.startsWith('Claude'))?.click());
  await wait(250);
  await t.page.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim().startsWith('Models'))?.click());
  await wait(200);
  expect(await modelLocked(t, '', 'Checker model'), 'a model cannot be picked before its AI is');
  await pickModel(t, '', 'Reviewer model', 'Opus');
  await t.page.click('[aria-label="Who checks findings"]');
  await wait(300);
  await t.page.evaluate(() => [...document.querySelectorAll('[data-slot=select-content][data-open] [role=option]')].find((o) => o.textContent.startsWith('Codex'))?.click());
  await wait(250);
  await t.page.click('[aria-label="Reasoning effort"]');
  await wait(300);
  await t.page.evaluate(() => [...document.querySelectorAll('[data-slot=select-content][data-open] [role=option]')].find((o) => o.textContent.startsWith('Medium'))?.click());
  await wait(250);
  await t.click('main button', 'Save');
  await wait(600);
  expect(
    t.aiSaves.length === 1 && t.aiSaves[0].repo_id === null && t.aiSaves[0].provider === 'claude' && t.aiSaves[0].model === 'opus' && t.aiSaves[0].verify_with === 'codex' && t.aiSaves[0].effort === 'medium',
    `saves org Review AI settings (${JSON.stringify(t.aiSaves[0])})`,
  );
  expect(/Reset to automatic/.test(await t.text()) && /Updated by ada/.test(await t.text()), 'shows reset control and audit attribution after saving');

  // "Other model" keeps the saved name to start from. An emptied one holds the save, and closing the section
  // over it keeps the saved model instead of quietly going back to the default.
  const toggleModels = () => t.page.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim().startsWith('Models'))?.click());
  await pickModel(t, '', 'Reviewer model', 'Other model');
  const startsFrom = await t.page.evaluate(() => document.querySelector('[aria-label="Reviewer model name"]')?.value);
  expect(startsFrom === 'opus', `Other model starts from the saved name (${startsFrom})`);
  await pickModel(t, '', 'Reasoning effort', 'High');
  for (const blank of ['', '  ']) {
    await t.page.focus('[aria-label="Reviewer model name"]');
    await t.page.evaluate(() => document.querySelector('[aria-label="Reviewer model name"]').select());
    await t.page.keyboard.press('Backspace');
    if (blank) await t.page.keyboard.type(blank);
    const left = await t.page.evaluate(() => document.querySelector('[aria-label="Reviewer model name"]')?.value);
    await t.click('main button', 'Save');
    await wait(400);
    expect(left === blank && t.aiSaves.length === 1, `an emptied model name holds the save (${JSON.stringify(left)}, saved ${JSON.stringify(t.aiSaves.slice(1).map((s) => s.model))})`);
  }
  await toggleModels();
  await wait(200);
  await t.click('main button', 'Save');
  await wait(600);
  expect(t.aiSaves.length === 2 && t.aiSaves[1].model === 'opus' && t.aiSaves[1].effort === 'high', `closing Models over an emptied name keeps the saved model (${JSON.stringify(t.aiSaves[1])})`);
  await toggleModels();
  await wait(200);

  // Unsaved org edits survive saving a repository override.
  await t.page.click('[aria-label="Who reviews"]');
  await wait(300);
  await t.page.evaluate(() => [...document.querySelectorAll('[data-slot=select-content][data-open] [role=option]')].find((o) => o.textContent.startsWith('Codex'))?.click());
  await wait(250);
  const cleared = await t.page.evaluate(() => document.querySelector('[aria-label="Reviewer model"]')?.textContent ?? '');
  expect(/^Default/.test(cleared), `picking another AI clears the model (${cleared})`);
  const offered = await pickModel(t, '', 'Reviewer model', 'GPT-6.2 Sol');
  expect(offered.some((o) => o.includes('gpt-6.2-sol')) && !offered.some((o) => /opus/i.test(o)) && /^Other model/.test(offered.at(-1)), `lists Codex's models with their exact names (${offered.join(' | ')})`);
  // Same non-Claude reviewer + checker with a reviewer model explains that the default checker model reuses it.
  expect(/Default reuses the reviewer model\./.test(await t.text()), 'checker model hint reflects inheriting reviewer model on same non-Claude AI');

  // Two long names in the Models row are cut off on a phone, and don't make the page wider.
  await pickModel(t, '', 'Checker model', 'GPT-6.1 Terra');
  const desktop = t.page.viewport();
  await t.page.setViewport({ width: 390, height: 844 });
  await wait(400);
  const phoneWidth = await t.page.evaluate(() => document.documentElement.scrollWidth);
  expect(phoneWidth <= 390, `the page fits a phone with two models picked (${phoneWidth})`);
  await t.page.setViewport(desktop);
  await wait(400);
  await pickModel(t, '', 'Checker model', 'Default');

  // Repo admin adds a per-repository override for acme/widgets, sees it listed, then removes it.
  await t.click('main button', 'Add override');
  await wait(400);
  await t.page.click('[role=dialog] [aria-label="Who reviews"]');
  await wait(300);
  await t.page.evaluate(() => [...document.querySelectorAll('[data-slot=select-content][data-open] [role=option]')].find((o) => o.textContent.startsWith('Codex'))?.click());
  await wait(250);
  await t.page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim().startsWith('Models'))?.click());
  await wait(200);
  // A model that isn't listed can still be typed, and a listed name typed by hand keeps its text field.
  await pickModel(t, '[role=dialog] ', 'Reviewer model', 'Other model');
  await t.page.type('[role=dialog] [aria-label="Reviewer model name"]', 'gpt-5.4');
  expect(/run codex and type \/model/.test(await t.dialog()), 'Other model says where to find the exact name');
  await t.page.screenshot({ path: `${out}review-ai-other-model.png` });
  await t.click('[role=dialog] button', 'Save override');
  await wait(600);
  const withOverride = await t.text();
  expect(/acme\/widgets/.test(withOverride) && /Reviews with Codex \(gpt-5\.4\)/.test(withOverride), 'lists the saved repository override');
  const keptModel = await t.page.evaluate(() => document.querySelector('[aria-label="Reviewer model"]')?.textContent ?? '');
  expect(/GPT-6\.2 Sol/.test(keptModel), `saving a repo override preserves unsaved org edits (${keptModel})`);
  await t.page.click('[aria-label="Edit AI override for acme/widgets"]');
  await wait(400);
  const typedModel = await t.page.evaluate(() => document.querySelector('[role=dialog] [aria-label="Reviewer model name"]')?.value);
  expect(typedModel === 'gpt-5.4', `a saved model that isn't listed opens as Other model with its name (${typedModel})`);
  // A name typed and then cancelled never comes back: not even when the next edit empties the field and closes Models.
  const nameField = '[role=dialog] [aria-label="Reviewer model name"]';
  const emptyName = async () => {
    await t.page.focus(nameField);
    await t.page.evaluate((s) => document.querySelector(s).select(), nameField);
    await t.page.keyboard.press('Backspace');
  };
  await emptyName();
  await t.page.keyboard.type('gpt-cancelled');
  await t.click('[role=dialog] button', 'Cancel');
  await wait(400);
  await t.page.click('[aria-label="Edit AI override for acme/widgets"]');
  await wait(400);
  await emptyName();
  await t.page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim().startsWith('Models'))?.click());
  await wait(200);
  await t.click('[role=dialog] button', 'Save override');
  await wait(600);
  expect(t.aiSaves.length === 4 && t.aiSaves[3].model === 'gpt-5.4', `a cancelled model name is not saved later (${t.aiSaves.at(-1)?.model})`);
  await t.page.click('[aria-label="Remove AI override for acme/widgets"]');
  await wait(300);
  await t.click('[data-slot=popover-content] button', 'Remove');
  await wait(600);
  expect(t.aiRemovals.length === 1 && t.aiRemovals[0] === 501, 'removes the repository override via DELETE');
  expect(/No repository overrides/.test(await t.text()), 'returns to empty overrides state');

  // Org owner resets the org default back to automatic.
  await t.click('main button', 'Reset to automatic');
  await wait(600);
  expect(t.aiSaves.length === 5 && t.aiSaves[4].provider === null && t.aiSaves[4].verify_with === null && t.aiSaves[4].effort === null, 'resets org default to automatic');

  // Non-owner org shows read-only notice.
  await t.menu('Switch org', 'fresh');
  await wait(400);
  expect(/Only an owner of fresh can change the org default/.test(await t.text()), 'non-owner sees read-only notice on org default');
  await done(t);
}

{
  // Saving a repository override after session expiry renews sign-in and keeps recovery alive across failed loads.
  const t = await open('review-ai-session-ran-out', { signedOutOnAiSave: true, aiFailAfterRenew: 2 });
  await t.signIn();
  await wait(400);
  await t.view('Settings');
  await wait(300);
  await t.click('main button', 'Add override');
  await wait(400);
  await t.page.click('[role=dialog] [aria-label="Who reviews"]');
  await wait(300);
  await t.page.evaluate(() => [...document.querySelectorAll('[data-slot=select-content][data-open] [role=option]')].find((o) => o.textContent.startsWith('Claude'))?.click());
  await wait(250);
  await t.page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim().startsWith('Models'))?.click());
  await wait(200);
  await pickModel(t, '[role=dialog] ', 'Reviewer model', 'Sonnet');
  await t.click('[role=dialog] button', 'Save override');
  await t.page.waitForFunction(() => /Your review AI settings couldn't load/.test(document.querySelector('main')?.innerText ?? ''), { timeout: 10000 }).catch(() => null);
  expect(t.renewals.length === 1 && t.aiSaves.length === 0, 'expired session on AI save renews sign-in without saving');
  expect(/Your review AI settings couldn't load/.test(await t.text()), 'failed load after sign-in shows LoadError instead of dropping recovery');
  await t.click('main button', 'Try again');
  await t.page.waitForFunction(() => /Still could not load review AI settings/.test(document.querySelector('main')?.innerText ?? ''), { timeout: 5000 }).catch(() => null);
  expect(/Still could not load review AI settings/.test(await t.text()), 'a second failed AI settings load shows explicit retry failure feedback');
  await t.click('main button', 'Try again');
  await t.page.waitForFunction(() => /^Sonnet/.test(document.querySelector('[role=dialog] [aria-label="Reviewer model"]')?.textContent ?? ''), { timeout: 5000 }).catch(() => null);
  const restoredModel = await t.page.evaluate(() => document.querySelector('[role=dialog] [aria-label="Reviewer model"]')?.textContent ?? '');
  expect(/^Sonnet/.test(restoredModel), `after retry succeeds, the override dialog still re-opens with the draft intact (${restoredModel})`);
  await t.click('[role=dialog] button', 'Save override');
  await wait(600);
  expect(t.aiSaves.length === 1 && t.aiSaves[0].repo_id === 501 && t.aiSaves[0].provider === 'claude' && t.aiSaves[0].model === 'sonnet', 'one more click saves the restored override');
  await done(t);
}

{
  // An old org draft must not silently overwrite newer org settings, and switching orgs must not erase a draft.
  const t = await open('review-ai-stale-draft');
  await t.signIn();
  await wait(400);
  await t.view('Settings');
  await wait(300);
  // Make an unsaved Claude draft on acme, switch to fresh (whose saved reviewer is Claude) and back.
  t.aiState['4004'].org = { provider: 'claude', model: null, verify_with: null, verify_model: null, effort: null, by: 'bob', updated_at: new Date().toISOString() };
  await t.page.click('[aria-label="Who reviews"]');
  await wait(300);
  await t.page.evaluate(() => [...document.querySelectorAll('[data-slot=select-content][data-open] [role=option]')].find((o) => o.textContent.startsWith('Claude'))?.click());
  await wait(250);
  await t.menu('Switch org', 'fresh');
  await t.page.waitForFunction(() => /Only an owner of fresh/.test(document.querySelector('main')?.innerText ?? ''), { timeout: 5000 }).catch(() => null);
  await t.menu('Switch org', 'acme');
  await t.page.waitForFunction(() => /Choose which AI reviews pull requests.*acme/.test(document.querySelector('main')?.innerText ?? ''), { timeout: 5000 }).catch(() => null);
  const keptAfterSwitch = await t.page.evaluate(() => document.querySelector('[aria-label="Who reviews"]')?.textContent ?? '');
  expect(/Claude/.test(keptAfterSwitch), `switching orgs and returning preserves unsaved org AI draft (${keptAfterSwitch})`);
  // Another owner updates org AI settings to Codex (gpt-5.4) while this owner holds an unsaved draft.
  t.aiState['1001'].org = { provider: 'codex', model: 'gpt-5.4', verify_with: 'claude', verify_model: null, effort: null, by: 'bob', updated_at: new Date().toISOString() };
  await t.page.reload({ waitUntil: 'networkidle2' });
  await t.page.waitForFunction(() => /Organization AI settings changed since you started this draft/.test(document.querySelector('main')?.innerText ?? ''), { timeout: 5000 }).catch(() => null);
  const conflictText = await t.text();
  expect(/Organization AI settings changed since you started this draft/.test(conflictText) && /Reviews with Codex \(gpt-5\.4\)/.test(conflictText), 'warns when an older org draft conflicts with newer saved settings');
  const saveDisabled = await t.page.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Save')?.disabled);
  expect(saveDisabled === true, 'Save is disabled until the owner reconciles the conflicting draft');
  await t.click('main button', 'Load latest settings');
  await wait(300);
  expect(!/changed since you started this draft/.test(await t.text()), 'Load latest settings clears the stale draft conflict');
  // Inheriting org Codex (gpt-5.4) in a repo override and picking Codex to check shows the inherited model hint.
  await t.click('main button', 'Add override');
  await wait(400);
  await t.page.click('[role=dialog] [aria-label="Who checks findings"]');
  await wait(300);
  await t.page.evaluate(() => [...document.querySelectorAll('[data-slot=select-content][data-open] [role=option]')].find((o) => o.textContent.startsWith('Codex'))?.click());
  await wait(250);
  await t.page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim().startsWith('Models'))?.click());
  await wait(200);
  expect(/Default reuses the inherited org reviewer model\./.test(await t.dialog()), 'checker model hint accounts for inherited org reviewer model');
  await done(t);
}

{
  // A failed refresh after save warns the user instead of silently displaying stale settings, and Retry recovers.
  const t = await open('review-ai-refresh-retry', { aiInitialFails: 1, aiRefreshFailsOnce: true });
  await t.signIn();
  await wait(400);
  await t.view('Settings');
  await wait(300);
  expect(/Your review AI settings couldn't load/.test(await t.text()), 'failed initial load shows an explicit error instead of hiding Review AI');
  await t.click('main button', 'Try again');
  await t.page.waitForFunction(() => /Review AI/.test(document.querySelector('main')?.innerText ?? ''), { timeout: 5000 }).catch(() => null);
  expect(/Review AI/.test(await t.text()), 'retrying initial load shows the Review AI card');
  await t.page.click('[aria-label="Who reviews"]');
  await wait(300);
  await t.page.evaluate(() => [...document.querySelectorAll('[data-slot=select-content][data-open] [role=option]')].find((o) => o.textContent.startsWith('Claude'))?.click());
  await wait(250);
  await t.click('main button', 'Save');
  await t.page.waitForFunction(() => /Your changes were saved, but the displayed settings could not be refreshed/.test(document.querySelector('main')?.innerText ?? ''), { timeout: 5000 }).catch(() => null);
  expect(/Your changes were saved, but the displayed settings could not be refreshed/.test(await t.text()), 'failed post-save refresh shows explicit stale warning');
  await t.click('main button', 'Retry');
  await t.page.waitForFunction(() => /Reset to automatic/.test(document.querySelector('main')?.innerText ?? ''), { timeout: 5000 }).catch(() => null);
  const recovered = await t.text();
  expect(!/could not be refreshed/.test(recovered) && /Reset to automatic/.test(recovered), 'retrying refresh loads the saved settings and clears the warning');
  await done(t);
}

{
  const t = await open('no-orgs', { noOrgs: true });
  await t.signIn();
  expect(/No repositories to show/.test(await t.text()), 'a sign-in with no org to show says so');
  await t.click('button', 'Sign out');
  await wait(400);
  expect(/Continue with GitHub/.test(await t.text()), 'and can sign out from there');
  await done(t);
}

{
  // Non-admin user never sees the Operator Admin nav item.
  const plain = await open('admin-hidden-for-non-admin');
  await plain.signIn();
  await wait(400);
  const sidebarText = await plain.page.evaluate(() => document.querySelector('[data-sidebar=sidebar]')?.innerText ?? '');
  expect(!/\bAdmin\b/.test(sidebarText), 'non-admin user does not see Admin in sidebar');
  await done(plain);

  // Operator user sees Admin, toggles an org's grant inline, and can grant a brand-new org by ID.
  const t = await open('admin-panel', { isAdmin: true });
  await t.signIn();
  await wait(400);
  await t.view('Admin');
  await wait(400);
  const initial = await t.text();
  expect(/Operator admin/.test(initial) && /quiet/.test(initial) && /https:\/\/cloud\.mergelight\.dev/.test(initial), 'Admin view shows orgs and accepted OIDC URLs');

  // Grant quiet Pro via the inline segmented control.
  await t.page.evaluate(() => {
    const group = document.querySelector('[aria-label="Operator grant for quiet"]');
    [...(group?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Pro')?.click();
  });
  await wait(500);
  expect(
    t.adminGrants.length === 1 && t.adminGrants[0].orgId === 3003 && t.adminGrants[0].plan === 'pro',
    `toggling Pro sends operator grant (${JSON.stringify(t.adminGrants[0])})`,
  );
  expect(/Pro · Granted/.test(await t.text()), 'updated org immediately shows Pro · Granted');

  // Grant a brand-new org by numeric ID through the Grant org dialog.
  await t.click('main button', 'Grant org');
  await wait(350);
  await t.page.type('[role=dialog] [aria-label="GitHub org ID"]', '9009');
  await t.page.type('[role=dialog] [aria-label="GitHub login"]', 'partner-org');
  await t.page.type('[role=dialog] [aria-label="Grant note"]', 'Design partner');
  await t.click('[role=dialog] button', 'Grant plan');
  await wait(500);
  expect(
    t.adminGrants.length === 2 && t.adminGrants[1].orgId === 9009 && t.adminGrants[1].login === 'partner-org' && t.adminGrants[1].note === 'Design partner',
    `Grant org dialog saves new org grant (${JSON.stringify(t.adminGrants[1])})`,
  );
  const afterNew = await t.text();
  expect(/partner-org/.test(afterNew) && /Design partner/.test(afterNew), 'newly granted org appears in Admin table');
  await done(t);
}

{
  // An org with a DB Pro grant and an older canceled subscription warns accurately before deleting data and does not offer to buy Pro.
  const canceled = { plan: 'light', seats: 2, status: 'canceled', working: false, current_period_end: null };
  const t = await open('granted-pro-settings', {
    billing: { 1001: billingOf(1001, 'acme', { dashboard: true, covers: 'all', jobs: true, free: true, db_granted: true, subscription: canceled }) },
  });
  await t.signIn();
  await t.view('Settings');
  await wait(300);
  const page = await t.text();
  expect(/Pro · Granted/.test(page) && !/Buy Pro/.test(page) && /Invoices, card and cancel/.test(page), 'granted Pro with canceled old sub hides checkout but keeps portal link');
  expect(/active operator grant, so the dashboard stays on, empty, and future reviews will be stored again/.test(page), 'Delete all data accurately warns that an active operator grant resumes storage');
  await done(t);
}

{
  const t = await open('server-down', { serverDown: true });
  await t.signIn();
  expect(/Sign-in didn't work/.test(await t.text()), 'a server that is down fails the sign-in, and says so');
  await done(t);
}

console.log(failures ? `\n${failures} FAILED` : `\nall good (screenshots in ${out})`);
await browser.close();
process.exitCode = failures ? 1 : 0;
