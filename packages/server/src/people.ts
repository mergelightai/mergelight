// What a signed-in person can ask of the Mergelight server: the dashboard's side of the API.
//
// A person signs in with GitHub on the dashboard page and shows the server their GitHub token once.
// The server asks GitHub who they are and which repositories they can see, keeps that answer for 15
// minutes under a session token of its own, and drops the GitHub token. From then on the page uses the
// session token. A person only ever sees reviews of repositories GitHub shows them.
//
// Sessions live in this process's memory. Nothing about a sign-in is written to the database, and a
// restart signs everyone out.

import { createHash, randomBytes } from "node:crypto";
import { HttpError } from "../../token-server/dist/token.js";
import { checkoutData, paddleCall, readSubscription, type PaddleConfig } from "./billing.js";
import { isId, MEMORY_DAYS, withAdmin, withOrg, type Db, type Pool } from "./db.js";
import { DEFAULT_SIGN_IN_APP, lookUp, looksLikePersonToken, type Person, type Reach } from "./github.js";
import { computePlan, NO_GRANTS, planOf, WORKING, type Grants, type PlanName } from "./plan.js";
import { hiddenCharacter, isCheckName, isLineOfText, isModelName, isPathPattern, isSkillPath, isSkillText, plainEmoji, SKILL_TEXT_MAX } from "./validate.js";

/**
 * How long what GitHub said at sign-in is trusted. Someone who loses access on GitHub stops seeing
 * the dashboard within this long. The page signs in again by itself when it runs out.
 */
const SESSION_MS = 15 * 60_000;
const MAX_SESSIONS = 20_000;
/** One person's sessions at a time: enough for a few tabs and devices. A newer one replaces the oldest. */
const MAX_SESSIONS_PER_PERSON = 5;
/** Sign-ins a minute, over everyone. Each one costs calls to GitHub, so a flood must not turn into one there. */
const SIGN_INS_PER_MINUTE = 120;
/** Sign-ins that may be asking GitHub at the same moment. */
const MAX_LOOKUPS = 8;
/** One GitHub token signs in once in this long. The page does it once per visit. */
const SAME_TOKEN_EVERY_MS = 20_000;
/** How long a GitHub token waits after GitHub said it is being limited. */
const LIMITED_TOKEN_WAITS_MS = 60_000;
/** Requests a minute for one person, over all their sessions. */
const REQUESTS_PER_MINUTE = 240;
const RECENT_REVIEWS = 50;
/** How many decisions the dashboard lists at once, most recent first. */
const DECISIONS_PER_PAGE = 500;
/** Rules for a whole org, and for one repository. Enough for any team, and a bound on every prompt. */
const MAX_RULES = 50;
const MAX_RULE_BODY = 4096;
/** Skill folders one repository can have picked. Each one is more for every reviewer to read. */
const MAX_SKILLS = 10;
/** Refuses a text a person wrote, or pasted, that holds a character they can't see. It says which field and which character. */
function refuseHidden(fields: Record<string, unknown>): void {
  for (const [field, text] of Object.entries(fields)) {
    const hidden = typeof text === "string" ? hiddenCharacter(text) : null;
    if (hidden) {
      throw new HttpError(400, "bad_request", `${field} holds an invisible character (${hidden}), which a reviewer would read and you can't see. This happens with text copied from somewhere else. Remove it, or paste the text as plain text.`);
    }
  }
}
/** What an add says when the org's plan ended or is paused. Removing and deleting still work. */
const planEnded = () =>
  new HttpError(403, "plan_ended", "The Mergelight plan for this org ended or is paused, so nothing new can be added. What is stored stays until an owner deletes it, and can still be removed.");
/** Skills written on the dashboard that one repository can have, and the largest request that can carry one. */
const MAX_WRITTEN_SKILLS = 10;
const MAX_SKILL_BODY = 48_000;
/** The most developers one plan is for. Paddle's prices take this as their largest quantity. */
const MAX_SEATS = 1000;
const AI_PROVIDERS = new Set(["codex", "claude", "antigravity"]);
const AI_EFFORTS = new Set(["low", "medium", "high"]);

/** Checks one optional field against a fixed list; empty string and null both mean "leave default". */
function optionalChoice<T extends string>(value: unknown, allowed: ReadonlySet<string>, label: string): T | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !allowed.has(value)) throw new HttpError(400, "bad_request", `${label} isn't valid.`);
  return value as T;
}

/** Checks one optional model name; empty string and null both mean "use the AI's default". */
function optionalModel(value: unknown, label: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new HttpError(400, "bad_request", `${label} isn't valid.`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  refuseHidden({ [label]: trimmed });
  if (!isModelName(trimmed)) throw new HttpError(400, "bad_request", `${label} isn't valid. Use letters, digits and . : / @ [ ] _ - only.`);
  return trimmed;
}

/** Checks one repository can have. Each one that applies is one more AI run in every review, on the team's own plan. */
const MAX_CHECKS = 5;

interface Session {
  person: Person;
  reach: Map<number, Reach>;
  isAdmin: boolean;
  expiresAt: number;
}

export interface ServerInfo {
  publicUrls: string[];
  paddleEnv: string | null;
  envConnectOrgs: readonly { id: number; login: string }[];
  envJobsOrgs: readonly number[];
}

/** What is counted per person, however many sessions they hold. */
interface PersonState {
  /** Session keys, oldest first. */
  keys: string[];
  window: { start: number; n: number };
}

export interface PeopleOptions {
  pool: Pool;
  /** Sites whose pages may call this API from a browser, like "https://mergelight.dev". */
  origins: string[];
  /** The GitHub App people sign in with. Only its tokens count as a sign-in. */
  signInApp?: string;
  /**
   * What the operator gives for free. The dashboard grant is CONNECT_ORGS: the server turns those orgs on at each start, so
   * deleting their data here would only last until the next start.
   */
  grants?: Grants;
  /** Permanent numeric GitHub user IDs allowed to access operator admin routes (ADMIN_IDS). */
  adminIds?: ReadonlySet<number>;
  /** Server configuration metadata shown in the operator Admin view. */
  serverInfo?: ServerInfo;
  /** Payments through Paddle, or null when this server sells nothing. */
  paddle?: PaddleConfig | null;
  /** Latest canary-cleared Mergelight release tag (what @v0 points to), for flagging outdated pinned repos. */
  latestVersion?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/** A site's address as a browser sends it in Origin: scheme and host, nothing after. */
export function parseOrigins(value: string | undefined): string[] {
  return (value ?? "https://mergelight.dev")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const url = new URL(entry);
      const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
      if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Error(`DASHBOARD_ORIGINS must hold https:// addresses: ${entry.slice(0, 80)}`);
      return url.origin;
    });
}

const bearer = (request: Request): string => {
  const auth = request.headers.get("authorization") ?? "";
  return auth.startsWith("Bearer ") ? auth.slice("Bearer ".length) : "";
};

/** Sessions are kept under a hash, so the list in memory holds nothing that could be used as a token. */
const keyOf = (token: string) => createHash("sha256").update(token).digest("hex");

const DEFAULT_SERVER_INFO: ServerInfo = { publicUrls: [], paddleEnv: null, envConnectOrgs: [], envJobsOrgs: [] };

export function createPeopleApi({ pool, origins, signInApp = DEFAULT_SIGN_IN_APP, grants = NO_GRANTS, adminIds = new Set(), serverInfo = DEFAULT_SERVER_INFO, paddle = null, latestVersion, fetchImpl = fetch, now = () => Date.now() }: PeopleOptions) {
  const sessions = new Map<string, Session>();
  const persons = new Map<number, PersonState>();
  /** GitHub tokens that signed in a moment ago, by hash, with when each may sign in again. */
  const waits = new Map<string, number>();
  let signIns = { start: 0, n: 0 };
  let lookups = 0;

  function json(status: number, body: unknown, cors: Record<string, string>): Response {
    return new Response(body === null ? null : JSON.stringify(body), {
      status,
      headers: { ...(body === null ? {} : { "content-type": "application/json" }), "cache-control": "no-store", ...cors },
    });
  }

  function drop(key: string): void {
    const session = sessions.get(key);
    if (!session) return;
    sessions.delete(key);
    const state = persons.get(session.person.id);
    if (!state) return;
    state.keys = state.keys.filter((k) => k !== key);
    if (!state.keys.length) persons.delete(session.person.id);
  }

  /** The session a request carries. counted: whether it uses up some of the person's requests for this minute. */
  function sessionOf(request: Request, at: number, counted = true): { key: string; session: Session } {
    const token = bearer(request);
    const key = token ? keyOf(token) : "";
    const session = key ? sessions.get(key) : undefined;
    if (!session || session.expiresAt <= at) {
      if (session) drop(key);
      throw new HttpError(401, "signed_out", "Sign in again.");
    }
    const state = persons.get(session.person.id);
    if (counted && state) {
      if (at - state.window.start >= 60_000) state.window = { start: at, n: 0 };
      if (++state.window.n > REQUESTS_PER_MINUTE) throw new HttpError(429, "too_many_requests", "Too many requests. Try again in a minute.");
    }
    return { key, session };
  }

  /** Swaps a GitHub sign-in for a session. The GitHub token isn't kept past this function. */
  async function signIn(request: Request, at: number): Promise<{ status: number; body: unknown }> {
    const githubToken = bearer(request);
    // Anything that isn't shaped like a GitHub sign-in is turned away before it costs anyone anything.
    if (!looksLikePersonToken(githubToken)) throw new HttpError(401, "sign_in_failed", "That isn't a GitHub sign-in.");

    if (at - signIns.start >= 60_000) {
      signIns = { start: at, n: 0 };
      // Once a minute, what ran out is dropped.
      for (const [key, s] of sessions) if (s.expiresAt <= at) drop(key);
      for (const [hash, until] of waits) if (until <= at) waits.delete(hash);
    }
    const hash = keyOf(githubToken);
    if (at < (waits.get(hash) ?? 0)) throw new HttpError(429, "too_many_requests", "This sign-in was just used. Try again in a moment.");
    if (++signIns.n > SIGN_INS_PER_MINUTE || lookups >= MAX_LOOKUPS) throw new HttpError(429, "too_many_requests", "Too many sign-ins right now. Try again in a minute.");
    waits.set(hash, at + SAME_TOKEN_EVERY_MS);

    let found: Awaited<ReturnType<typeof lookUp>>;
    lookups++;
    try {
      found = await lookUp(githubToken, fetchImpl, signInApp);
    } catch (err) {
      // GitHub limits per person, so only this token waits longer. Everyone else signs in as usual.
      if (err instanceof HttpError && err.code === "github_limited") waits.set(hash, at + LIMITED_TOKEN_WAITS_MS);
      throw err;
    } finally {
      lookups--;
    }
    const { person, reach } = found;

    // Which of the person's accounts use the dashboard. Each is asked inside that org's own rows.
    // This comes before the session exists, so a failure here leaves nothing behind.
    const orgs = [];
    for (const r of reach) {
      const plan = await withOrg(pool, r.id, (db) => planOf(db, r.id, grants));
      // An org whose plan ended still shows its data, so it counts as connected, and says that its plan ended.
      orgs.push({ id: r.id, login: r.login, connected: plan.connected, ...(plan.ended ? { plan_ended: true } : {}), repos: r.repos.size });
    }

    // Nothing to show means nothing to hold a session for. This also keeps a token that another app
    // got for someone with no Mergelight installs from ever holding a session (including operator access),
    // because visible installations are what prove the GitHub token came from an approved sign-in app.
    if (!reach.length) return { status: 200, body: { token: null, expires_at: null, user: person, orgs: [] } };

    const isAdmin = adminIds.has(person.id);

    if (sessions.size >= MAX_SESSIONS) throw new HttpError(503, "busy", "The server is busy. Try again in a minute.");
    const state = persons.get(person.id) ?? { keys: [], window: { start: at, n: 0 } };
    persons.set(person.id, state);
    while (state.keys.length >= MAX_SESSIONS_PER_PERSON) drop(state.keys[0]!);
    // Dropping a person's last session forgets them, so the entry is put back for the new one.
    persons.set(person.id, state);

    const token = randomBytes(32).toString("base64url");
    const key = keyOf(token);
    const expiresAt = at + SESSION_MS;
    sessions.set(key, { person, reach: new Map(reach.map((r) => [r.id, r])), isAdmin, expiresAt });
    state.keys.push(key);
    return { status: 201, body: { token, expires_at: new Date(expiresAt).toISOString(), user: person, orgs, ...(isAdmin ? { is_admin: true } : {}) } };
  }

  /** The first page: the person's repositories in one org, and the latest reviews of them. */
  async function overview(session: Session, orgId: number): Promise<{ status: number; body: unknown }> {
    // An org the person can't reach looks the same as one that doesn't exist.
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const repoIds = [...reach.repos.keys()];

    const [found, latest] = await Promise.all([
      withOrg(pool, orgId, async (db) => {
        const plan = await planOf(db, orgId, grants);
        if (!plan.connected) return null;
        // The database limits the rows to this org. The list of repositories limits them to what GitHub shows this person.
        const repos = await db.query(
          `select r.id, r.name, r.last_review_at, r.action_version, r.action_pinned, count(v.id)::int as reviews
             from repos r left join reviews v on v.org_id = r.org_id and v.repo_id = r.id
            where r.id = any($1::bigint[])
            group by r.id, r.name, r.last_review_at, r.action_version, r.action_pinned
            order by r.last_review_at desc nulls last`,
          [repoIds],
        );
        const reviews = await db.query(
          `select v.repo_id, r.name as repo, v.pr, v.sha, v.light, v.bugs, v.risks, v.hardening, v.major,
                  v.provider, v.model, v.duration_ms, v.action_version, v.action_pinned, v.created_at
             from reviews v join repos r on r.org_id = v.org_id and r.id = v.repo_id
            where v.repo_id = any($1::bigint[])
            order by v.created_at desc
            limit ${RECENT_REVIEWS}`,
          [repoIds],
        );
        return { repos: repos.rows, reviews: reviews.rows, ended: plan.ended };
      }),
      latestVersion ? latestVersion().catch(() => null) : Promise.resolve(null),
    ]);
    if (!found) throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    return {
      status: 200,
      body: {
        org: { id: orgId, login: reach.login },
        // Deleting everything stored takes the person who runs the account: an owner of the org, or the account's own person.
        can_delete: reach.admin,
        // The plan ended or is paused: reviews don't use or store anything, and nothing new can be added. What is kept still shows.
        plan_ended: found.ended,
        ...(latest ? { latest_version: latest } : {}),
        repos: found.repos.map((r) => ({ id: Number(r.id), name: r.name, last_review_at: r.last_review_at, reviews: r.reviews, ...(r.action_version ? { action_version: r.action_version } : {}), ...(r.action_pinned != null ? { action_pinned: r.action_pinned } : {}) })),
        reviews: found.reviews.map((v) => ({ ...v, repo_id: Number(v.repo_id) })),
      },
    };
  }

  /** What the team decided not to fix, in the repositories this person can see. */
  async function memories(session: Session, orgId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const rows = await withOrg(pool, orgId, async (db) => {
      if (!(await planOf(db, orgId, grants)).connected) return null;
      const live = "m.repo_id = any($1::bigint[]) and m.forgotten_at is null and coalesce(m.last_used_at, m.updated_at) > now() - make_interval(days => $2)";
      const args = [[...reach.repos.keys()], MEMORY_DAYS];
      const found = await db.query(
        `select m.id, m.repo_id, m.title, m.file, m.line, m.end_line, m.reason, m.by_login, m.pr, m.decided_at, m.last_used_at, m.uses
           from memories m where ${live} order by m.updated_at desc limit ${DECISIONS_PER_PAGE}`,
        args,
      );
      const total = await db.query(`select count(*)::int as n from memories m where ${live}`, args);
      return { list: found.rows, total: total.rows[0]?.n ?? found.rows.length };
    });
    if (!rows) throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    return {
      status: 200,
      body: {
        // How many there are in all, so the page can say when it shows only the most recent ones.
        total: rows.total,
        memories: rows.list.map((m) => {
          const repo = reach.repos.get(Number(m.repo_id));
          return {
            id: Number(m.id), repo_id: Number(m.repo_id), repo: repo?.name ?? "", title: m.title, file: m.file, line: m.line, end_line: m.end_line,
            reason: m.reason, by: m.by_login, pr: m.pr, created_at: m.decided_at, last_used_at: m.last_used_at, uses: m.uses,
            // Only someone who can push to the repository can make Mergelight forget a decision made there.
            can_forget: repo?.write === true,
          };
        }),
      },
    };
  }

  /** Makes Mergelight forget one decision. For people who can push to that repository, the ones who could have made it. */
  async function forget(session: Session, orgId: number, memoryId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const outcome = await withOrg(pool, orgId, async (db) => {
      const { rows } = await db.query("select repo_id from memories where id = $1 and forgotten_at is null", [memoryId]);
      const repo = rows[0] ? reach.repos.get(Number(rows[0].repo_id)) : undefined;
      // A decision in a repository this person can't see looks the same as one that doesn't exist.
      if (!repo) return "missing";
      if (!repo.write) return "read_only";
      // The text is wiped and the row stays. The pull request the decision came from still holds it, and
      // without this its next review would bring the decision straight back.
      // The marker carries the moment of forgetting, so only a decision someone writes after it counts
      // again, whichever pull request an older one turns up from.
      const { rows: was } = await db.query("select title from memories where id = $1", [memoryId]);
      await db.query("update memories set forgotten_at = now(), decided_at = now(), title = '', file = '', reason = '', by_login = '' where id = $1", [memoryId]);
      // The log keeps which decision it was by its number and repository. Its text is gone with it.
      await record(db, orgId, session.person, "decision_forgotten", { id: memoryId, repo_id: Number(rows[0]!.repo_id), had_text: Boolean(was[0]?.title) });
      return "gone";
    });
    if (outcome === "missing") throw new HttpError(404, "not_found", "No such decision.");
    if (outcome === "read_only") throw new HttpError(403, "read_only", "Only people who can push to this repository can remove a decision.");
    return { status: 204, body: null };
  }

  /**
   * Deletes everything stored for an org, and so turns the dashboard off for it: reviews, rules, skills, checks, decisions
   * and the log. It takes the person who runs the account, and the account's name typed again, so a stray request can't.
   * Nothing is kept about it afterwards, not even that it happened: the log goes with the rest.
   */
  async function deleteAll(session: Session, orgId: number, request: Request): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    if (!reach.admin) throw new HttpError(403, "read_only", `Only an owner of ${reach.login} can delete its data.`);
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 1024) throw new HttpError(413, "too_large", "The request is too large.");
    let confirm: unknown;
    try {
      confirm = (JSON.parse(raw) as { confirm?: unknown } | null)?.confirm;
    } catch {
      throw new HttpError(400, "bad_request", "The request isn't JSON.");
    }
    // GitHub's names don't care about case, so neither does this.
    if (typeof confirm !== "string" || confirm.trim().toLowerCase() !== reach.login.toLowerCase()) {
      throw new HttpError(400, "bad_request", `Type ${reach.login} to confirm.`);
    }
    if (grants.dashboard.has(orgId)) {
      throw new HttpError(409, "kept_on", `This server turns the dashboard on for ${reach.login} each time it starts, so its data would come back. Write to hello@mergelight.dev, and we delete it.`);
    }
    const deleted = await withOrg(pool, orgId, async (db) => {
      // Lock the org row first so a concurrent grant or subscription update serializes cleanly against delete and recreation.
      const plan = await planOf(db, orgId, grants, { lock: true });
      if (!plan.connected) return false;
      const orgRow = (await db.query<{ public_only: boolean; grant_only: boolean }>("delete from orgs where id = $1 returning public_only, grant_only", [orgId])).rows[0];
      if (!orgRow) return false;
      // An org that pays or holds an operator grant keeps its dashboard, empty: a paid plan runs until canceled at Paddle,
      // and an operator grant stays active until revoked. The time of the delete stays with it, so earlier decisions can't come back.
      if (plan.paid || plan.dbGranted) {
        // Paid plans include free public coverage; unpaid granted orgs only keep free public coverage if they had opted into it earlier.
        const hadPublicOptIn = orgRow.public_only && !orgRow.grant_only;
        const keepGrantOnly = !plan.paid && !hadPublicOptIn;
        await db.query(
          "insert into orgs (id, login, public_only, grant_only, data_deleted_at) values ($1, $2, true, $3, now())",
          [orgId, reach.login, keepGrantOnly],
        );
      }
      return true;
    });
    if (!deleted) throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    return { status: 204, body: null };
  }

  /** What the org pays for, and what this person may do about it. Everyone who can see the org sees its plan. Only an owner changes it. */
  async function billingState(session: Session, orgId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const { plan, bill } = await withOrg(pool, orgId, async (db) => ({
      plan: await planOf(db, orgId, grants),
      bill: (await db.query("select plan, seats, status, current_period_end from billing where org_id = $1", [orgId])).rows[0] ?? null,
    }));
    return {
      status: 200,
      body: {
        org: { id: orgId, login: reach.login },
        can_manage: reach.admin,
        dashboard: plan.dashboard,
        // Which repositories' reviews use the dashboard: all, only the public ones (free), or none.
        covers: plan.covers,
        ended: plan.ended,
        jobs: plan.jobs,
        // On for every repository without paying: whoever runs this server gave it.
        free: plan.covers === "all" && plan.paid === null,
        ...(plan.dbGranted ? { db_granted: true } : {}),
        subscription: bill ? { plan: bill.plan, seats: bill.seats, status: bill.status, working: WORKING.has(bill.status), current_period_end: bill.current_period_end } : null,
        // What the page needs to open Paddle's checkout. The client token and the prices are public by Paddle's design.
        paddle: paddle ? { env: paddle.env, client_token: paddle.clientToken, prices: paddle.prices } : null,
        // Signed custom data for a checkout, for an owner of an org with no working plan. Paddle copies it onto the subscription.
        checkout: paddle && reach.admin && plan.paid === null ? checkoutData(paddle, { id: orgId, login: reach.login }, now()) : null,
      },
    };
  }

  /**
   * Turns on Light for the org's public repositories, for free. It takes an owner, as buying does, and a server
   * that sells plans: one that sells nothing is the operator's to turn on.
   */
  async function freeForPublic(session: Session, orgId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    if (!reach.admin) throw new HttpError(403, "read_only", `Only an owner of ${reach.login} can turn the dashboard on.`);
    if (!paddle) throw new HttpError(503, "billing_not_set_up", "This server doesn't sell plans. Ask whoever runs it to turn the dashboard on.");
    const covers = await withOrg(pool, orgId, async (db) => {
      const before = await planOf(db, orgId, grants, { lock: true });
      if (before.covers !== "none") return before.covers;
      // A new org, or one whose plan ended: its data stays, and now its public repositories use it again.
      await db.query("insert into orgs (id, login, public_only, grant_only) values ($1, $2, true, false) on conflict (id) do update set public_only = true, grant_only = false", [orgId, reach.login]);
      await record(db, orgId, session.person, "free_for_public_on", {});
      return (await planOf(db, orgId, grants)).covers;
    });
    return { status: 200, body: { covers } };
  }

  /** The billing row of an org whose plan works, for an owner, or why not. */
  async function workingBill(session: Session, orgId: number): Promise<{ reach: Reach; config: PaddleConfig; bill: { subscription_id: string; customer_id: string | null; plan: PlanName; seats: number } }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    if (!reach.admin) throw new HttpError(403, "read_only", `Only an owner of ${reach.login} can change its plan.`);
    if (!paddle) throw new HttpError(503, "billing_not_set_up", "Payments aren't set up on this server.");
    const bill = await withOrg(pool, orgId, async (db) => (await db.query("select subscription_id, customer_id, plan, seats, status from billing where org_id = $1", [orgId])).rows[0]);
    if (!bill?.subscription_id || !WORKING.has(bill.status)) throw new HttpError(409, "no_plan", `${reach.login} has no plan that works right now.`);
    return { reach, config: paddle, bill };
  }

  /** Changes the plan or the number of developers. Paddle charges or credits the difference for the rest of the month. */
  async function changePlan(session: Session, orgId: number, request: Request): Promise<{ status: number; body: unknown }> {
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 1024) throw new HttpError(413, "too_large", "The request is too large.");
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "bad_request", "The request isn't JSON.");
    }
    const { plan: wanted, seats } = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
    if (wanted !== "light" && wanted !== "pro") throw new HttpError(400, "bad_request", "Pick Light or Pro.");
    if (typeof seats !== "number" || !Number.isInteger(seats) || seats < 1 || seats > MAX_SEATS) throw new HttpError(400, "bad_request", `Pick 1 to ${MAX_SEATS} developers.`);
    const { reach, config, bill } = await workingBill(session, orgId);
    if (bill.plan === wanted && bill.seats === seats) return { status: 200, body: { plan: wanted, seats } };
    const data = await paddleCall(config, fetchImpl, "PATCH", `/subscriptions/${bill.subscription_id}`, {
      items: [{ price_id: config.prices[wanted], quantity: seats }],
      proration_billing_mode: "prorated_immediately",
    });
    const sub = readSubscription(config, data);
    if (typeof sub === "string" || !sub.plan) throw new HttpError(502, "paddle_error", "Paddle's answer didn't name a Mergelight plan.");
    // Paddle's answer is the subscription as it is now. Its message about the change comes too, and changes nothing more.
    await withOrg(pool, orgId, async (db) => {
      await db.query(
        "update billing set plan = $2, seats = $3, status = $4, current_period_end = $5, event_at = now(), updated_at = now() where org_id = $1 and subscription_id = $6",
        [orgId, sub.plan, sub.seats, sub.status, sub.periodEnd, sub.id],
      );
      if ((await planOf(db, orgId, grants)).connected) await record(db, orgId, session.person, "plan_changed", { from: { plan: bill.plan, seats: bill.seats }, to: { plan: sub.plan, seats: sub.seats } });
    });
    console.log("billing: plan changed", reach.id, sub.plan, sub.seats);
    return { status: 200, body: { plan: sub.plan, seats: sub.seats } };
  }

  /** A link to Paddle's customer portal for the org's subscription: invoices, card, address and cancel. It works for a short while. */
  async function portal(session: Session, orgId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    if (!reach.admin) throw new HttpError(403, "read_only", `Only an owner of ${reach.login} can see its billing.`);
    if (!paddle) throw new HttpError(503, "billing_not_set_up", "Payments aren't set up on this server.");
    // Any subscription on file, working or not: the portal shows old invoices too.
    const bill = await withOrg(pool, orgId, async (db) => (await db.query("select subscription_id, customer_id from billing where org_id = $1", [orgId])).rows[0]);
    if (!bill?.customer_id) throw new HttpError(409, "no_plan", `${reach.login} has never paid for a plan.`);
    const data = await paddleCall(paddle, fetchImpl, "POST", `/customers/${bill.customer_id}/portal-sessions`, bill.subscription_id ? { subscription_ids: [bill.subscription_id] } : {});
    const url = (data.urls as { general?: { overview?: unknown } } | undefined)?.general?.overview;
    if (typeof url !== "string" || !url.startsWith("https://")) throw new HttpError(502, "paddle_error", "Paddle's answer had no link.");
    return { status: 200, body: { url } };
  }

  /** Writes down who changed what. It runs in the same transaction as the change, so there is no change without its line. */
  const record = (db: Db, orgId: number, person: Person, action: string, detail: Record<string, unknown>) =>
    db.query("insert into audit_log (org_id, actor, actor_id, action, detail) values ($1, $2, $3, $4, $5)", [orgId, person.login, person.id, action, JSON.stringify(detail)]);

  /** The team's rules this person can see: those of the whole org, and those of repositories GitHub shows them. */
  async function rules(session: Session, orgId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const rows = await withOrg(pool, orgId, async (db) => {
      if (!(await planOf(db, orgId, grants)).connected) return null;
      const found = await db.query(
        "select id, repo_id, kind, text, paths, created_by, created_at from rules where repo_id is null or repo_id = any($1::bigint[]) order by repo_id nulls first, id",
        [[...reach.repos.keys()]],
      );
      return found.rows;
    });
    if (!rows) throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    return {
      status: 200,
      body: {
        // Who may change what: a rule tells every review what to report, so it takes the person who runs the org or the repository.
        can_set_org_rules: reach.admin,
        repos: [...reach.repos].map(([id, r]) => ({ id, name: r.name, can_set_rules: r.admin })),
        rules: rows.map((r) => {
          const repo = r.repo_id === null ? null : reach.repos.get(Number(r.repo_id));
          return {
            id: Number(r.id), kind: r.kind, text: r.text, paths: r.paths, by: r.created_by, created_at: r.created_at,
            repo_id: r.repo_id === null ? null : Number(r.repo_id), repo: repo?.name ?? null,
            can_remove: r.repo_id === null ? reach.admin : repo?.admin === true,
          };
        }),
      },
    };
  }

  /** Adds a rule. For the whole org it takes someone who runs the org, for one repository someone who administers it. */
  async function addRule(session: Session, orgId: number, request: Request): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const raw = await request.text();
    if (Buffer.byteLength(raw) > MAX_RULE_BODY) throw new HttpError(413, "too_large", "The rule is too large.");
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "bad_request", "The rule isn't JSON.");
    }
    const bad = (what: string) => new HttpError(400, "bad_request", `The rule's ${what} isn't valid.`);
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw bad("body");
    const { kind, text: givenText, paths = [], repo_id = null } = body as Record<string, unknown>;
    const text = typeof givenText === "string" ? plainEmoji(givenText) : givenText;
    refuseHidden({ "The rule": text });
    if (kind !== "rule" && kind !== "needs_human") throw bad("kind");
    if (!isLineOfText(text, 300)) throw bad("text");
    if (!Array.isArray(paths) || paths.length > 10 || !paths.every(isPathPattern)) {
      throw new HttpError(400, "bad_request", "The file patterns aren't valid. Use up to 10, each made of letters, digits, / . - _ @ + and the wildcards * and ?.");
    }
    // "Always needs a human" is about files, so it has to name some.
    if (kind === "needs_human" && !paths.length) throw new HttpError(400, "bad_request", "Name the files that always need a human.");
    if (repo_id !== null && !isId(repo_id)) throw bad("repository");

    const repo = repo_id === null ? null : reach.repos.get(repo_id);
    // A repository this person can't see looks the same as one that doesn't exist.
    if (repo_id !== null && !repo) throw new HttpError(404, "not_found", "No such repository.");
    if (repo_id === null ? !reach.admin : !repo!.admin) {
      throw new HttpError(403, "read_only", repo_id === null ? "Only an owner of the org can set rules for the whole org." : "Only an admin of this repository can set its rules.");
    }

    const created = await withOrg(pool, orgId, async (db) => {
      // The org's row is held until the rule is in, so two people adding at once can't both slip past the limit.
      const plan = await planOf(db, orgId, grants, { lock: true });
      if (!plan.connected) return null;
      if (!plan.dashboard) return "ended";
      const scope = repo_id === null ? "repo_id is null" : "repo_id = $1";
      const count = await db.query(`select count(*)::int as n from rules where ${scope}`, repo_id === null ? [] : [repo_id]);
      if ((count.rows[0]?.n ?? 0) >= MAX_RULES) return "full";
      // A rule can be set for a repository before its first review reaches the server.
      if (repo_id !== null) await db.query("insert into repos (org_id, id, name) values ($1, $2, $3) on conflict (org_id, id) do nothing", [orgId, repo_id, repo!.name]);
      const { rows } = await db.query(
        "insert into rules (org_id, repo_id, kind, text, paths, created_by, created_by_id) values ($1, $2, $3, $4, $5, $6, $7) returning id",
        [orgId, repo_id, kind, text, paths, session.person.login, session.person.id],
      );
      const id = Number(rows[0]!.id);
      await record(db, orgId, session.person, "rule_added", { id, kind, text, paths, repo_id });
      return id;
    });
    if (created === null) throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    if (created === "ended") throw planEnded();
    if (created === "full") throw new HttpError(409, "too_many", `There can be ${MAX_RULES} rules here at most. Remove one first.`);
    return { status: 201, body: { id: created } };
  }

  /** Removes a rule. The same people who can add one there can remove it. */
  async function removeRule(session: Session, orgId: number, ruleId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const outcome = await withOrg(pool, orgId, async (db) => {
      const { rows } = await db.query("select repo_id, kind, text from rules where id = $1 for update", [ruleId]);
      const rule = rows[0];
      if (!rule) return "missing";
      const repo = rule.repo_id === null ? null : reach.repos.get(Number(rule.repo_id));
      if (rule.repo_id !== null && !repo) return "missing";
      if (rule.repo_id === null ? !reach.admin : !repo!.admin) return "read_only";
      await db.query("delete from rules where id = $1", [ruleId]);
      await record(db, orgId, session.person, "rule_removed", { id: ruleId, kind: rule.kind, text: rule.text, repo_id: rule.repo_id === null ? null : Number(rule.repo_id) });
      return "gone";
    });
    if (outcome === "missing") throw new HttpError(404, "not_found", "No such rule.");
    if (outcome === "read_only") throw new HttpError(403, "read_only", "Only the people who can set rules here can remove one.");
    return { status: 204, body: null };
  }

  /** The skill folders picked for reviews, in the repositories this person can see. */
  async function skills(session: Session, orgId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const rows = await withOrg(pool, orgId, async (db) => {
      if (!(await planOf(db, orgId, grants)).connected) return null;
      return (await db.query("select id, repo_id, path, added_by, created_at from skills where repo_id = any($1::bigint[]) order by repo_id, id", [[...reach.repos.keys()]])).rows;
    });
    if (!rows) throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    return {
      status: 200,
      body: {
        repos: [...reach.repos].map(([id, r]) => ({ id, name: r.name, can_pick_skills: r.admin })),
        skills: rows.map((s) => {
          const repo = reach.repos.get(Number(s.repo_id));
          return { id: Number(s.id), repo_id: Number(s.repo_id), repo: repo?.name ?? "", path: s.path, by: s.added_by, created_at: s.created_at, can_remove: repo?.admin === true };
        }),
      },
    };
  }

  /** Picks a skill folder for a repository's reviews. It takes an admin of that repository: a skill steers every review of it. */
  async function addSkill(session: Session, orgId: number, request: Request): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const raw = await request.text();
    if (Buffer.byteLength(raw) > MAX_RULE_BODY) throw new HttpError(413, "too_large", "That is too large.");
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "bad_request", "That isn't JSON.");
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new HttpError(400, "bad_request", "That isn't a skill.");
    const { repo_id, path: given } = body as Record<string, unknown>;
    // People paste a folder with a slash at either end, or the path of its SKILL.md. It is the same folder.
    const path = typeof given === "string" ? given.trim().replace(/^\/+|\/+$/g, "").replace(/\/+SKILL\.md$/i, "") : given;
    if (typeof path === "string" && /^SKILL\.md$/i.test(path)) throw new HttpError(400, "bad_request", "A skill lives in a folder of its own, like .claude/skills/migrations. Name that folder.");
    if (!isSkillPath(path)) throw new HttpError(400, "bad_request", "Name the skill's folder in the repository, like .claude/skills/migrations. Letters, digits, / . - _ @ + only.");
    if (!isId(repo_id)) throw new HttpError(400, "bad_request", "Pick the repository the skill is in.");
    const repo = reach.repos.get(repo_id);
    if (!repo) throw new HttpError(404, "not_found", "No such repository.");
    if (!repo.admin) throw new HttpError(403, "read_only", "Only an admin of this repository can pick its skills.");

    const created = await withOrg(pool, orgId, async (db) => {
      const plan = await planOf(db, orgId, grants, { lock: true });
      if (!plan.connected) return null;
      if (!plan.dashboard) return "ended";
      if (((await db.query("select count(*)::int as n from skills where repo_id = $1", [repo_id])).rows[0]?.n ?? 0) >= MAX_SKILLS) return "full";
      await db.query("insert into repos (org_id, id, name) values ($1, $2, $3) on conflict (org_id, id) do nothing", [orgId, repo_id, repo.name]);
      const { rows } = await db.query(
        "insert into skills (org_id, repo_id, path, added_by, added_by_id) values ($1, $2, $3, $4, $5) on conflict (org_id, repo_id, path) do nothing returning id",
        [orgId, repo_id, path, session.person.login, session.person.id],
      );
      if (!rows[0]) return "exists";
      const id = Number(rows[0].id);
      await record(db, orgId, session.person, "skill_added", { id, repo_id, path });
      return id;
    });
    if (created === null) throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    if (created === "ended") throw planEnded();
    if (created === "full") throw new HttpError(409, "too_many", `A repository can have ${MAX_SKILLS} skills at most. Remove one first.`);
    if (created === "exists") throw new HttpError(409, "exists", "That skill is already picked.");
    return { status: 201, body: { id: created } };
  }

  async function removeSkill(session: Session, orgId: number, skillId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const outcome = await withOrg(pool, orgId, async (db) => {
      const { rows } = await db.query("select repo_id, path from skills where id = $1 for update", [skillId]);
      const repo = rows[0] ? reach.repos.get(Number(rows[0].repo_id)) : undefined;
      if (!repo) return "missing";
      if (!repo.admin) return "read_only";
      await db.query("delete from skills where id = $1", [skillId]);
      await record(db, orgId, session.person, "skill_removed", { id: skillId, repo_id: Number(rows[0]!.repo_id), path: rows[0]!.path });
      return "gone";
    });
    if (outcome === "missing") throw new HttpError(404, "not_found", "No such skill.");
    if (outcome === "read_only") throw new HttpError(403, "read_only", "Only an admin of this repository can remove its skills.");
    return { status: 204, body: null };
  }

  /** The skills a team wrote on the dashboard, in the repositories this person can see. */
  async function writtenSkills(session: Session, orgId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const rows = await withOrg(pool, orgId, async (db) => {
      if (!(await planOf(db, orgId, grants)).connected) return null;
      return (await db.query("select id, repo_id, name, description, body, added_by, created_at from written_skills where repo_id = any($1::bigint[]) order by repo_id, id", [[...reach.repos.keys()]])).rows;
    });
    if (!rows) throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    return {
      status: 200,
      body: {
        repos: [...reach.repos].map(([id, r]) => ({ id, name: r.name, can_write_skills: r.admin })),
        skills: rows.map((s) => {
          const repo = reach.repos.get(Number(s.repo_id));
          return { id: Number(s.id), repo_id: Number(s.repo_id), repo: repo?.name ?? "", name: s.name, description: s.description, text: s.body, by: s.added_by, created_at: s.created_at, can_remove: repo?.admin === true };
        }),
      },
    };
  }

  /**
   * Adds a skill written on the dashboard to a repository. It takes an admin of that repository:
   * every review of it may read the skill and follow it.
   */
  async function addWrittenSkill(session: Session, orgId: number, request: Request): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const raw = await request.text();
    if (Buffer.byteLength(raw) > MAX_SKILL_BODY) throw new HttpError(413, "too_large", `A skill can hold ${SKILL_TEXT_MAX} characters at most.`);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "bad_request", "That isn't JSON.");
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new HttpError(400, "bad_request", "That isn't a skill.");
    const { repo_id, name: givenName, description: givenDescription, text: givenText } = body as Record<string, unknown>;
    const name = typeof givenName === "string" ? givenName.trim() : givenName;
    const description = typeof givenDescription === "string" ? plainEmoji(givenDescription).trim() : givenDescription;
    // Line ends as Windows writes them are the same line ends.
    const text = typeof givenText === "string" ? plainEmoji(givenText).replace(/\r\n?/g, "\n").trim() : givenText;
    refuseHidden({ "The line on when to use it": description, "The skill's text": text });
    if (!isCheckName(name)) throw new HttpError(400, "bad_request", "Give the skill a short name: up to 40 letters, digits and single spaces, with . _ - inside.");
    if (!isLineOfText(description, 300)) throw new HttpError(400, "bad_request", "Say in one line when a reviewer should use this skill, up to 300 characters.");
    if (!isSkillText(text)) throw new HttpError(400, "bad_request", `Write the skill as plain text, up to ${SKILL_TEXT_MAX} characters.`);
    if (!isId(repo_id)) throw new HttpError(400, "bad_request", "Pick the repository the skill is for.");
    const repo = reach.repos.get(repo_id);
    if (!repo) throw new HttpError(404, "not_found", "No such repository.");
    if (!repo.admin) throw new HttpError(403, "read_only", "Only an admin of this repository can write its skills.");

    const created = await withOrg(pool, orgId, async (db) => {
      const plan = await planOf(db, orgId, grants, { lock: true });
      if (!plan.connected) return null;
      if (!plan.dashboard) return "ended";
      if (((await db.query("select count(*)::int as n from written_skills where repo_id = $1", [repo_id])).rows[0]?.n ?? 0) >= MAX_WRITTEN_SKILLS) return "full";
      await db.query("insert into repos (org_id, id, name) values ($1, $2, $3) on conflict (org_id, id) do nothing", [orgId, repo_id, repo.name]);
      const { rows } = await db.query(
        "insert into written_skills (org_id, repo_id, name, description, body, added_by, added_by_id) values ($1, $2, $3, $4, $5, $6, $7) on conflict (org_id, repo_id, lower(name)) do nothing returning id",
        [orgId, repo_id, name, description, text, session.person.login, session.person.id],
      );
      if (!rows[0]) return "exists";
      const id = Number(rows[0].id);
      // The log says that a skill was written and how long it is. The text itself is in the skill.
      await record(db, orgId, session.person, "skill_written", { id, repo_id, name, description, characters: text.length });
      return id;
    });
    if (created === null) throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    if (created === "ended") throw planEnded();
    if (created === "full") throw new HttpError(409, "too_many", `A repository can have ${MAX_WRITTEN_SKILLS} written skills at most. Remove one first.`);
    if (created === "exists") throw new HttpError(409, "exists", "This repository already has a skill of that name.");
    return { status: 201, body: { id: created } };
  }

  async function removeWrittenSkill(session: Session, orgId: number, skillId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const outcome = await withOrg(pool, orgId, async (db) => {
      const { rows } = await db.query("select repo_id, name, description from written_skills where id = $1 for update", [skillId]);
      const repo = rows[0] ? reach.repos.get(Number(rows[0].repo_id)) : undefined;
      if (!repo) return "missing";
      if (!repo.admin) return "read_only";
      await db.query("delete from written_skills where id = $1", [skillId]);
      await record(db, orgId, session.person, "written_skill_removed", { id: skillId, repo_id: Number(rows[0]!.repo_id), name: rows[0]!.name, description: rows[0]!.description });
      return "gone";
    });
    if (outcome === "missing") throw new HttpError(404, "not_found", "No such skill.");
    if (outcome === "read_only") throw new HttpError(403, "read_only", "Only an admin of this repository can remove its skills.");
    return { status: 204, body: null };
  }

  /** The team's own checks, in the repositories this person can see. */
  async function checks(session: Session, orgId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const rows = await withOrg(pool, orgId, async (db) => {
      if (!(await planOf(db, orgId, grants)).connected) return null;
      return (await db.query("select id, repo_id, name, text, paths, added_by, created_at from checks where repo_id = any($1::bigint[]) order by repo_id, id", [[...reach.repos.keys()]])).rows;
    });
    if (!rows) throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    return {
      status: 200,
      body: {
        repos: [...reach.repos].map(([id, r]) => ({ id, name: r.name, can_set_checks: r.admin })),
        checks: rows.map((c) => {
          const repo = reach.repos.get(Number(c.repo_id));
          return { id: Number(c.id), repo_id: Number(c.repo_id), repo: repo?.name ?? "", name: c.name, text: c.text, paths: c.paths, by: c.added_by, created_at: c.created_at, can_remove: repo?.admin === true };
        }),
      },
    };
  }

  /**
   * Adds a check to a repository. It takes an admin of that repository: a check is an instruction to
   * the AI, it costs the team an AI run in every review it applies to, and its result can stop a merge.
   */
  async function addCheck(session: Session, orgId: number, request: Request): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const raw = await request.text();
    if (Buffer.byteLength(raw) > MAX_RULE_BODY) throw new HttpError(413, "too_large", "That is too large.");
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "bad_request", "That isn't JSON.");
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new HttpError(400, "bad_request", "That isn't a check.");
    const { repo_id, name: givenName, text: givenText, paths } = body as Record<string, unknown>;
    const text = typeof givenText === "string" ? plainEmoji(givenText) : givenText;
    refuseHidden({ "The check": text });
    const name = typeof givenName === "string" ? givenName.trim() : givenName;
    if (!isCheckName(name)) throw new HttpError(400, "bad_request", "Give the check a short name: up to 40 letters, digits and single spaces, with . _ - inside.");
    if (!isLineOfText(text, 500)) throw new HttpError(400, "bad_request", "Write the check as one line, up to 500 characters.");
    if (!Array.isArray(paths) || paths.length < 1 || paths.length > 10 || !paths.every(isPathPattern)) {
      throw new HttpError(400, "bad_request", "Name the files the check is about. Use 1 to 10 patterns, each made of letters, digits, / . - _ @ + and the wildcards * and ?.");
    }
    if (!isId(repo_id)) throw new HttpError(400, "bad_request", "Pick the repository the check is for.");
    const repo = reach.repos.get(repo_id);
    if (!repo) throw new HttpError(404, "not_found", "No such repository.");
    if (!repo.admin) throw new HttpError(403, "read_only", "Only an admin of this repository can set its checks.");

    const created = await withOrg(pool, orgId, async (db) => {
      const plan = await planOf(db, orgId, grants, { lock: true });
      if (!plan.connected) return null;
      if (!plan.dashboard) return "ended";
      if (((await db.query("select count(*)::int as n from checks where repo_id = $1", [repo_id])).rows[0]?.n ?? 0) >= MAX_CHECKS) return "full";
      await db.query("insert into repos (org_id, id, name) values ($1, $2, $3) on conflict (org_id, id) do nothing", [orgId, repo_id, repo.name]);
      const { rows } = await db.query(
        "insert into checks (org_id, repo_id, name, text, paths, added_by, added_by_id) values ($1, $2, $3, $4, $5, $6, $7) on conflict (org_id, repo_id, lower(name)) do nothing returning id",
        [orgId, repo_id, name, text.trim(), paths, session.person.login, session.person.id],
      );
      if (!rows[0]) return "exists";
      const id = Number(rows[0].id);
      await record(db, orgId, session.person, "check_added", { id, repo_id, name, text: text.trim(), paths });
      return id;
    });
    if (created === null) throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    if (created === "ended") throw planEnded();
    if (created === "full") throw new HttpError(409, "too_many", `A repository can have ${MAX_CHECKS} checks at most. Remove one first.`);
    if (created === "exists") throw new HttpError(409, "exists", "This repository already has a check of that name.");
    return { status: 201, body: { id: created } };
  }

  async function removeCheck(session: Session, orgId: number, checkId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const outcome = await withOrg(pool, orgId, async (db) => {
      const { rows } = await db.query("select repo_id, name, text from checks where id = $1 for update", [checkId]);
      const repo = rows[0] ? reach.repos.get(Number(rows[0].repo_id)) : undefined;
      if (!repo) return "missing";
      if (!repo.admin) return "read_only";
      await db.query("delete from checks where id = $1", [checkId]);
      await record(db, orgId, session.person, "check_removed", { id: checkId, repo_id: Number(rows[0]!.repo_id), name: rows[0]!.name, text: rows[0]!.text });
      return "gone";
    });
    if (outcome === "missing") throw new HttpError(404, "not_found", "No such check.");
    if (outcome === "read_only") throw new HttpError(403, "read_only", "Only an admin of this repository can remove its checks.");
    return { status: 204, body: null };
  }

  /** Which AI reviews and which checks findings: org default and per-repository overrides visible to this person. */
  async function aiSettings(session: Session, orgId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const rows = await withOrg(pool, orgId, async (db) => {
      if (!(await planOf(db, orgId, grants)).connected) return null;
      return (
        await db.query(
          "select repo_id, provider, model, verify_with, verify_model, effort, updated_by, updated_at from ai_settings where repo_id is null or repo_id = any($1::bigint[]) order by repo_id nulls first",
          [[...reach.repos.keys()]],
        )
      ).rows;
    });
    if (!rows) throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    const orgRow = rows.find((r) => r.repo_id === null) ?? null;
    const overrides = rows
      .filter((r) => r.repo_id !== null)
      .map((r) => {
        const repoId = Number(r.repo_id);
        const repo = reach.repos.get(repoId);
        return {
          repo_id: repoId,
          repo: repo?.name ?? "",
          provider: r.provider,
          model: r.model,
          verify_with: r.verify_with,
          verify_model: r.verify_model,
          effort: r.effort,
          by: r.updated_by,
          updated_at: r.updated_at,
          can_edit: repo?.admin === true,
        };
      });
    return {
      status: 200,
      body: {
        can_set_org: reach.admin,
        org: orgRow
          ? {
              provider: orgRow.provider,
              model: orgRow.model,
              verify_with: orgRow.verify_with,
              verify_model: orgRow.verify_model,
              effort: orgRow.effort,
              by: orgRow.updated_by,
              updated_at: orgRow.updated_at,
            }
          : null,
        repos: [...reach.repos].map(([id, r]) => ({ id, name: r.name, can_set: r.admin })),
        overrides,
      },
    };
  }

  /** Saves or clears the org default or a repository override for who reviews and who checks findings. */
  async function saveAiSettings(session: Session, orgId: number, request: Request): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const raw = await request.text();
    if (Buffer.byteLength(raw) > MAX_RULE_BODY) throw new HttpError(413, "too_large", "That is too large.");
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "bad_request", "That isn't JSON.");
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new HttpError(400, "bad_request", "That isn't a valid AI setting.");
    const { repo_id = null, provider: rawProvider, model: rawModel, verify_with: rawVerify, verify_model: rawVerifyModel, effort: rawEffort } = body as Record<string, unknown>;
    if (repo_id !== null && !isId(repo_id)) throw new HttpError(400, "bad_request", "The repository isn't valid.");
    const repo = repo_id === null ? null : reach.repos.get(repo_id);
    if (repo_id !== null && !repo) throw new HttpError(404, "not_found", "No such repository.");
    if (repo_id === null ? !reach.admin : !repo!.admin) {
      throw new HttpError(403, "read_only", repo_id === null ? "Only an owner of the org can change the org default." : "Only an admin of this repository can change its AI settings.");
    }
    const provider = optionalChoice<"codex" | "claude" | "antigravity">(rawProvider, AI_PROVIDERS, "The reviewer AI");
    const model = optionalModel(rawModel, "The reviewer model");
    const verify_with = optionalChoice<"codex" | "claude" | "antigravity">(rawVerify, AI_PROVIDERS, "The checker AI");
    const verify_model = optionalModel(rawVerifyModel, "The checker model");
    const effort = optionalChoice<"low" | "medium" | "high">(rawEffort, AI_EFFORTS, "The reasoning effort");
    if (model && !provider) throw new HttpError(400, "bad_request", "Pick which AI reviews before naming a specific reviewer model.");
    if (verify_model && !verify_with) throw new HttpError(400, "bad_request", "Pick which AI checks findings before naming a specific checker model.");

    const empty = !provider && !verify_with && !effort;
    const outcome = await withOrg(pool, orgId, async (db) => {
      const plan = await planOf(db, orgId, grants, { lock: true });
      if (!plan.connected) return null;
      if (empty) {
        const deleted = repo_id === null
          ? await db.query("delete from ai_settings where repo_id is null returning id")
          : await db.query("delete from ai_settings where repo_id = $1 returning id", [repo_id]);
        if ((deleted.rowCount ?? 0) > 0) await record(db, orgId, session.person, "ai_settings_cleared", { repo_id });
        return "cleared";
      }
      if (!plan.dashboard) return "ended";
      if (repo_id !== null) {
        await db.query("insert into repos (org_id, id, name) values ($1, $2, $3) on conflict (org_id, id) do nothing", [orgId, repo_id, repo!.name]);
        await db.query(
          `insert into ai_settings (org_id, repo_id, provider, model, verify_with, verify_model, effort, updated_by, updated_by_id, updated_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
           on conflict (org_id, repo_id) where repo_id is not null do update set
             provider = excluded.provider,
             model = excluded.model,
             verify_with = excluded.verify_with,
             verify_model = excluded.verify_model,
             effort = excluded.effort,
             updated_by = excluded.updated_by,
             updated_by_id = excluded.updated_by_id,
             updated_at = now()`,
          [orgId, repo_id, provider, model, verify_with, verify_model, effort, session.person.login, session.person.id],
        );
      } else {
        await db.query(
          `insert into ai_settings (org_id, repo_id, provider, model, verify_with, verify_model, effort, updated_by, updated_by_id, updated_at)
           values ($1, null, $2, $3, $4, $5, $6, $7, $8, now())
           on conflict (org_id) where repo_id is null do update set
             provider = excluded.provider,
             model = excluded.model,
             verify_with = excluded.verify_with,
             verify_model = excluded.verify_model,
             effort = excluded.effort,
             updated_by = excluded.updated_by,
             updated_by_id = excluded.updated_by_id,
             updated_at = now()`,
          [orgId, provider, model, verify_with, verify_model, effort, session.person.login, session.person.id],
        );
      }
      await record(db, orgId, session.person, "ai_settings_updated", { repo_id, provider, model, verify_with, verify_model, effort });
      return "saved";
    });
    if (outcome === null) throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    if (outcome === "ended") throw planEnded();
    return { status: 200, body: { ok: true, cleared: outcome === "cleared" } };
  }

  /** Removes a repository's AI override so it falls back to the org default. */
  async function removeAiOverride(session: Session, orgId: number, repoId: number): Promise<{ status: number; body: unknown }> {
    const reach = session.reach.get(orgId);
    if (!reach) throw new HttpError(404, "not_found", "No such org.");
    const repo = reach.repos.get(repoId);
    if (!repo) throw new HttpError(404, "not_found", "No such repository.");
    if (!repo.admin) throw new HttpError(403, "read_only", "Only an admin of this repository can change its AI settings.");
    const outcome = await withOrg(pool, orgId, async (db) => {
      if (!(await planOf(db, orgId, grants)).connected) return "not_connected";
      const deleted = await db.query("delete from ai_settings where repo_id = $1 returning id", [repoId]);
      if ((deleted.rowCount ?? 0) === 0) return "missing";
      await record(db, orgId, session.person, "ai_settings_cleared", { repo_id: repoId });
      return "gone";
    });
    if (outcome === "not_connected") throw new HttpError(404, "not_connected", "This org hasn't turned the Mergelight dashboard on.");
    if (outcome === "missing") throw new HttpError(404, "not_found", "No AI override for this repository.");
    return { status: 204, body: null };
  }

  /** Operator overview across all orgs on this server: high-level plan, repo, review, and AI summary only (never customer text). */
  async function adminOverview(session: Session): Promise<{ status: number; body: unknown }> {
    if (!session.isAdmin) throw new HttpError(403, "forbidden", "Operator access is required.");
    const data = await withAdmin(pool, async (db) => {
      const orgRows = await db.query<{ id: string; login: string; public_only: boolean; grant_only: boolean; connected_at: string }>("select id, login, public_only, grant_only, connected_at from orgs");
      const billRows = await db.query<{ org_id: string; plan: PlanName; seats: number; status: string; current_period_end: string | null }>("select org_id, plan, seats, status, current_period_end from billing");
      const grantRows = await db.query<{ org_id: string; org_login: string; plan: PlanName; note: string | null; granted_by: string; updated_at: string }>("select org_id, org_login, plan, note, granted_by, updated_at from operator_grants");
      const repoRows = await db.query<{ org_id: string; repos: number }>("select org_id, count(*)::int as repos from repos group by org_id");
      const reviewRows = await db.query<{ org_id: string; reviews: number; last_review_at: string | null }>("select org_id, count(*)::int as reviews, max(created_at) as last_review_at from reviews group by org_id");
      const aiRows = await db.query<{ org_id: string; provider: string | null; verify_with: string | null; effort: string | null }>("select org_id, provider, verify_with, effort from ai_settings where repo_id is null");
      return {
        orgs: orgRows.rows,
        bills: billRows.rows,
        grants: grantRows.rows,
        repos: repoRows.rows,
        reviews: reviewRows.rows,
        ai: aiRows.rows,
      };
    });

    const orgById = new Map(data.orgs.map((o) => [Number(o.id), o]));
    const billById = new Map(data.bills.map((b) => [Number(b.org_id), b]));
    const grantById = new Map(data.grants.map((g) => [Number(g.org_id), g]));
    const repoCountById = new Map(data.repos.map((r) => [Number(r.org_id), r.repos]));
    const reviewById = new Map(data.reviews.map((r) => [Number(r.org_id), r]));
    const aiById = new Map(data.ai.map((a) => [Number(a.org_id), a]));
    const envConnectById = new Map(serverInfo.envConnectOrgs.map((o) => [o.id, o.login]));

    const allIds = new Set<number>([
      ...orgById.keys(),
      ...billById.keys(),
      ...grantById.keys(),
      ...session.reach.keys(),
      ...envConnectById.keys(),
      ...serverInfo.envJobsOrgs,
    ]);

    const orgs = [...allIds].map((id) => {
      const orgRow = orgById.get(id);
      const billRow = billById.get(id);
      const grantRow = grantById.get(id);
      const reach = session.reach.get(id);
      const reviewRow = reviewById.get(id);
      const aiRow = aiById.get(id);
      const plan = computePlan({
        org: orgRow ? { public_only: orgRow.public_only, grant_only: orgRow.grant_only } : undefined,
        bill: billRow ? { plan: billRow.plan, status: billRow.status } : undefined,
        dbGranted: grantRow?.plan ?? null,
        orgId: id,
        grants,
      });
      // Only return authoritative logins; never fabricate a placeholder like org-<id> as a real login.
      const login = reach?.login ?? orgRow?.login ?? grantRow?.org_login ?? envConnectById.get(id) ?? null;
      return {
        id,
        login,
        connected: plan.connected,
        public_only: orgRow?.public_only ?? false,
        connected_at: orgRow?.connected_at ?? null,
        covers: plan.covers,
        jobs: plan.jobs,
        paid_plan: plan.paid,
        billing: billRow
          ? { plan: billRow.plan, seats: billRow.seats, status: billRow.status, current_period_end: billRow.current_period_end }
          : null,
        grant: grantRow
          ? { plan: grantRow.plan, note: grantRow.note, granted_by: grantRow.granted_by, updated_at: grantRow.updated_at }
          : null,
        env_dashboard: grants.dashboard.has(id),
        env_jobs: grants.jobs.has(id),
        repos: repoCountById.get(id) ?? 0,
        reviews: reviewRow?.reviews ?? 0,
        last_review_at: reviewRow?.last_review_at ?? null,
        ai: aiRow ? { provider: aiRow.provider, verify_with: aiRow.verify_with, effort: aiRow.effort } : null,
      };
    });

    orgs.sort((a, b) => {
      if (a.covers === "all" && b.covers !== "all") return -1;
      if (b.covers === "all" && a.covers !== "all") return 1;
      const aTime = a.last_review_at ? Date.parse(a.last_review_at) : 0;
      const bTime = b.last_review_at ? Date.parse(b.last_review_at) : 0;
      if (bTime !== aTime) return bTime - aTime;
      return (a.login ?? `org-${a.id}`).localeCompare(b.login ?? `org-${b.id}`);
    });

    return {
      status: 200,
      body: {
        server: {
          public_urls: serverInfo.publicUrls,
          paddle_env: serverInfo.paddleEnv,
          env_connect_orgs: serverInfo.envConnectOrgs,
          env_jobs_orgs: serverInfo.envJobsOrgs,
        },
        orgs,
      },
    };
  }

  /** Grants or revokes an operator plan (Light, Pro, or None) for any GitHub org on this server. */
  async function setAdminGrant(session: Session, orgId: number, request: Request): Promise<{ status: number; body: unknown }> {
    if (!session.isAdmin) throw new HttpError(403, "forbidden", "Operator access is required.");
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 1024) throw new HttpError(413, "too_large", "The request is too large.");
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "bad_request", "The request isn't JSON.");
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new HttpError(400, "bad_request", "That isn't a valid grant.");
    const { login: rawLogin, plan: rawPlan, note: rawNote } = body as Record<string, unknown>;
    if (rawPlan !== "light" && rawPlan !== "pro" && rawPlan !== null) {
      throw new HttpError(400, "bad_request", "Pick Light, Pro, or None.");
    }
    let givenLogin: string | null = null;
    if (rawLogin !== undefined && rawLogin !== null) {
      if (typeof rawLogin !== "string" || !/^[\w.-]{1,100}$/.test(rawLogin.trim())) {
        throw new HttpError(400, "bad_request", "Enter a valid GitHub org or user login.");
      }
      givenLogin = rawLogin.trim();
    }
    let note: string | null = null;
    if (rawNote !== undefined && rawNote !== null) {
      if (typeof rawNote !== "string") throw new HttpError(400, "bad_request", "The note isn't valid.");
      const trimmed = rawNote.trim();
      if (trimmed) {
        refuseHidden({ Note: trimmed });
        if (!isLineOfText(trimmed, 200)) throw new HttpError(400, "bad_request", "Keep the note to one line, up to 200 characters.");
        note = trimmed;
      }
    }

    await withAdmin(pool, async (db) => {
      if (rawPlan === null) {
        await db.query("delete from operator_grants where org_id = $1", [orgId]);
        return;
      }
      // Preserve authoritative logins from GitHub sign-in reach or existing orgs rows instead of accepting mismatched or placeholder names.
      const existingOrg = (await db.query<{ login: string }>("select login from orgs where id = $1", [orgId])).rows[0];
      const reachLogin = session.reach.get(orgId)?.login ?? null;
      const authoritative = reachLogin ?? existingOrg?.login ?? null;
      let resolvedLogin: string;
      if (authoritative) {
        if (givenLogin && givenLogin.toLowerCase() !== authoritative.toLowerCase()) {
          throw new HttpError(400, "bad_request", `Org ${orgId} is already known as ${authoritative}.`);
        }
        resolvedLogin = authoritative;
      } else {
        if (!givenLogin || givenLogin.toLowerCase() === `org-${orgId}`) {
          throw new HttpError(400, "bad_request", "Name the GitHub org login for this grant.");
        }
        resolvedLogin = givenLogin;
      }
      await db.query(
        `insert into operator_grants (org_id, org_login, plan, note, granted_by, updated_at)
         values ($1, $2, $3, $4, $5, now())
         on conflict (org_id) do update set
           org_login = excluded.org_login,
           plan = excluded.plan,
           note = excluded.note,
           granted_by = excluded.granted_by,
           updated_at = now()`,
        [orgId, resolvedLogin, rawPlan, note, session.person.login],
      );
      // Scope orgs write strictly to this orgId through the existing own_org RLS policy.
      // Brand-new rows get grant_only = true so revoking the grant later stops storage without enrolling public repos.
      await db.query("select set_config('mergelight.org_id', $1, true)", [String(orgId)]);
      await db.query(
        "insert into orgs (id, login, public_only, grant_only) values ($1, $2, true, true) on conflict (id) do update set login = excluded.login",
        [orgId, resolvedLogin],
      );
    });

    console.log("admin: grant updated", orgId, rawPlan ?? "none");
    return { status: 200, body: { ok: true, org_id: orgId, plan: rawPlan } };
  }

  /**
   * Answers a dashboard request, or returns null when the path isn't the dashboard's.
   * pathname has the server's mount path already taken off.
   */
  return async function handle(request: Request, pathname: string): Promise<Response | null> {
    const org = /^\/v1\/orgs\/(\d{1,18})\/(overview|memories|rules|skills|checks|written-skills|ai-settings)(?:\/(\d{1,18}))?$/.exec(pathname);
    // The org itself: deleting it deletes everything stored for it.
    const whole = /^\/v1\/orgs\/(\d{1,18})$/.exec(pathname);
    // What the org pays for: GET it, POST change to change the plan or seats, POST portal for a link to Paddle's portal,
    // POST free to turn on Light for the org's public repositories.
    const billing = /^\/v1\/orgs\/(\d{1,18})\/billing(?:\/(change|portal|free))?$/.exec(pathname);
    // Operator admin endpoints (only active when ADMIN_IDS is configured).
    const adminOverviewRoute = adminIds.size > 0 && pathname === "/v1/admin/overview";
    const adminGrantRoute = adminIds.size > 0 ? /^\/v1\/admin\/orgs\/(\d{1,18})\/grant$/.exec(pathname) : null;
    if (pathname !== "/v1/session" && !org && !whole && !billing && !adminOverviewRoute && !adminGrantRoute) return null;
    // Only one decision or one rule at a time has an address of its own.
    if (org && org[3] && org[2] === "overview") return null;

    // A browser only lets a page read the answer when its site is named here. Other callers send no Origin.
    const origin = request.headers.get("origin");
    if (origin && !origins.includes(origin)) return json(403, { error: "origin_not_allowed" }, {});
    const cors: Record<string, string> = origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {};
    const writable = org ? ["rules", "skills", "checks", "written-skills", "ai-settings"].includes(org[2]!) : false;
    const methods = adminOverviewRoute
      ? "GET"
      : adminGrantRoute
        ? "POST"
        : billing
          ? (billing[2] ? "POST" : "GET")
          : whole
            ? "DELETE"
            : !org
              ? "POST, DELETE"
              : org[3]
                ? "DELETE"
                : writable
                  ? "GET, POST"
                  : "GET";
    if (request.method === "OPTIONS") {
      return json(204, null, { ...cors, "access-control-allow-methods": methods, "access-control-allow-headers": "authorization, content-type", "access-control-max-age": "600" });
    }

    try {
      const at = now();
      let result: { status: number; body: unknown };
      if (adminOverviewRoute) {
        if (request.method !== "GET") return json(405, { error: "method_not_allowed" }, cors);
        result = await adminOverview(sessionOf(request, at).session);
      } else if (adminGrantRoute) {
        const orgId = Number(adminGrantRoute[1]);
        if (request.method !== "POST") return json(405, { error: "method_not_allowed" }, cors);
        if (!isId(orgId)) throw new HttpError(404, "not_found", "No such org.");
        result = await setAdminGrant(sessionOf(request, at).session, orgId, request);
      } else if (billing) {
        const orgId = Number(billing[1]);
        if (request.method !== (billing[2] ? "POST" : "GET")) return json(405, { error: "method_not_allowed" }, cors);
        if (!isId(orgId)) throw new HttpError(404, "not_found", "No such org.");
        const { session } = sessionOf(request, at);
        result = billing[2] === "change" ? await changePlan(session, orgId, request) : billing[2] === "portal" ? await portal(session, orgId) : billing[2] === "free" ? await freeForPublic(session, orgId) : await billingState(session, orgId);
      } else if (whole) {
        const orgId = Number(whole[1]);
        if (request.method !== "DELETE") return json(405, { error: "method_not_allowed" }, cors);
        if (!isId(orgId)) throw new HttpError(404, "not_found", "No such org.");
        result = await deleteAll(sessionOf(request, at).session, orgId, request);
      } else if (org) {
        const orgId = Number(org[1]);
        const what = org[2];
        const itemId = org[3] ? Number(org[3]) : null;
        const allowed = itemId !== null ? ["DELETE"] : writable ? ["GET", "POST"] : ["GET"];
        if (!allowed.includes(request.method)) return json(405, { error: "method_not_allowed" }, cors);
        if (!isId(orgId) || (itemId !== null && !isId(itemId))) throw new HttpError(404, "not_found", "No such org.");
        const { session } = sessionOf(request, at);
        if (itemId !== null) result = what === "rules" ? await removeRule(session, orgId, itemId) : what === "skills" ? await removeSkill(session, orgId, itemId) : what === "checks" ? await removeCheck(session, orgId, itemId) : what === "written-skills" ? await removeWrittenSkill(session, orgId, itemId) : what === "ai-settings" ? await removeAiOverride(session, orgId, itemId) : await forget(session, orgId, itemId);
        else if (what === "rules") result = request.method === "POST" ? await addRule(session, orgId, request) : await rules(session, orgId);
        else if (what === "skills") result = request.method === "POST" ? await addSkill(session, orgId, request) : await skills(session, orgId);
        else if (what === "checks") result = request.method === "POST" ? await addCheck(session, orgId, request) : await checks(session, orgId);
        else if (what === "written-skills") result = request.method === "POST" ? await addWrittenSkill(session, orgId, request) : await writtenSkills(session, orgId);
        else if (what === "ai-settings") result = request.method === "POST" ? await saveAiSettings(session, orgId, request) : await aiSettings(session, orgId);
        else result = what === "memories" ? await memories(session, orgId) : await overview(session, orgId);
      } else if (request.method === "POST") {
        result = await signIn(request, at);
      } else if (request.method === "DELETE") {
        // Signing out is never slowed down: a person must always be able to end their session.
        drop(sessionOf(request, at, false).key);
        result = { status: 204, body: null };
      } else {
        return json(405, { error: "method_not_allowed" }, cors);
      }
      return json(result.status, result.body, cors);
    } catch (err) {
      if (err instanceof HttpError) return json(err.status, { error: err.code, message: err.message }, cors);
      // Never echo unexpected errors: a database error can carry a row's contents.
      const e = err as { code?: unknown; name?: unknown } | null;
      console.error("server error", e?.code ?? e?.name);
      return json(500, { error: "server_error", message: "The server hit an error." }, cors);
    }
  };
}
