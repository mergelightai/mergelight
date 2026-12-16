import { gunzipSync, gzipSync } from "node:zlib";
import type { Finding, Light, Tier } from "../types.js";

/**
 * Review state lives in a hidden comment inside the summary comment, so the
 * open source version needs no database. Later rounds read it to tell new
 * findings from old ones, and the MCP server reads it to hand findings to agents.
 */

export interface StateFinding {
  id: string;
  tier: Tier;
  class: Finding["class"];
  severity: Finding["severity"];
  title: string;
  file: string;
  line: number;
  end_line?: number;
  /** How it happens, so later rounds can check it again. */
  how?: string;
  /** The rest of the finding, for the MCP server. Only while it's open, and older state doesn't have it. */
  likelihood?: Finding["likelihood"];
  /** Whether it is a security problem, which the loop breaker never leaves alone when major. Older state doesn't say. */
  security?: boolean;
  what_breaks?: string;
  fix?: string;
  fix_cost?: Finding["fix_cost"];
  /** What the checker said to do, and how sure it was. A later round that doesn't check the finding again carries it over with them. Older state doesn't have them. */
  recommendation?: Finding["recommendation"];
  confidence?: Finding["confidence"];
  verdict?: string;
  rank?: number | null;
  first_round: number;
  /** open: in the latest review. gone: in an earlier review, not in the latest. */
  status: "open" | "gone";
  /** Inline comment URL, when the finding was posted as one. */
  url?: string;
}

export interface ReviewState {
  v: 1;
  round: number;
  /**
   * One per review. base: the merge base it read the diff from. partial: a reviewer failed, so part of the
   * pull request went unread. whole: this round, with the rounds it followed up on, read all of the pull
   * request. A later round reviews only what changed since a whole round, and reads everything when the base
   * moved to another line, as when the pull request moved to another base branch. Rounds saved before v0.1.27
   * have no whole: a v0.1.26 round could follow up on one from v0.1.25, which kept no record of what it read.
   */
  rounds: { sha: string; at: string; light: Light; posted: number; base?: string; partial?: true; whole?: true }[];
  findings: StateFinding[];
  /**
   * Reasons given in a thread that are to be kept for later pull requests, until Mergelight has said
   * in the thread that the server kept them. at: when the reason was written, so a newer reply is a
   * new reason. Older state doesn't have it.
   */
  remember?: { id: string; at: string; tries?: number }[];
  /**
   * Decisions not to fix that the team wrote in comments that didn't name Mergelight, read once by the
   * review after them. Kept here so later rounds read them like marks. Older state doesn't have it.
   */
  decided?: StateDecision[];
  /** Action version that wrote the latest round, like "v0.1.30". Older state doesn't have it. */
  action_version?: string;
  /** Whether the workflow was pinned to a commit SHA when the latest round ran. Older state doesn't have it. */
  pinned?: boolean;
  /** Present when a pinned run is behind @v0, so MCP agents can mention it without opening the PR comment. */
  update?: StateUpdate;
}

/** Update notice stored in the hidden review state for coding agents. */
export interface StateUpdate {
  current: string;
  latest: string;
  behind?: number;
  news?: string[];
}

/** One decision from a team's comment: whose it is, their reason, and the comment it came from. */
export interface StateDecision {
  id: string;
  note: string;
  by: string;
  sha: string;
  at: string;
  url: string;
}

/** Enough for every decision on a long pull request, and no more than a comment can carry. */
const MAX_DECIDED = 200;

const MARKER = "mergelight:state:v1";

/** State shares a comment with the summary, and GitHub caps a comment at 65,536 characters. */
const MAX_STATE = 40_000;

const pack = (state: ReviewState) => `<!-- ${MARKER} ${gzipSync(JSON.stringify(state)).toString("base64")} -->`;

function withoutDetails(f: StateFinding): StateFinding {
  const { likelihood: _l, what_breaks: _w, fix: _f, fix_cost: _c, recommendation: _d, confidence: _n, verdict: _v, rank: _r, security: _s, ...rest } = f;
  return rest;
}

function withoutHow(f: StateFinding): StateFinding {
  const { how: _, ...rest } = withoutDetails(f);
  return rest;
}

/** Past any real review the details go first: a comment GitHub refuses would lose the whole round. */
export function encodeState(state: ReviewState): string {
  const packed = pack(state);
  if (packed.length <= MAX_STATE) return packed;
  const slimmer = pack({ ...state, findings: state.findings.map(withoutDetails) });
  return slimmer.length <= MAX_STATE ? slimmer : pack({ ...state, findings: state.findings.map(withoutHow) });
}

/** The encoded state exactly as it sits in a comment, to carry over into a new body. */
export function stateBlock(body: string | undefined): string | null {
  return body?.match(new RegExp(`<!-- ${MARKER} [A-Za-z0-9+/=]+ -->`))?.[0] ?? null;
}

export function decodeState(body: string | undefined): ReviewState | null {
  const m = body?.match(new RegExp(`<!-- ${MARKER} ([A-Za-z0-9+/=]+) -->`));
  if (!m) return null;
  try {
    const raw = Buffer.from(m[1]!, "base64");
    // Reviews from before the state was gzipped are plain base64 JSON.
    const json = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw, { maxOutputLength: 5_000_000 }) : raw;
    const state = JSON.parse(json.toString("utf8")) as ReviewState;
    return state.v === 1 ? state : null;
  } catch {
    return null;
  }
}

/**
 * Merge this review into the previous state. at: when the review started, so whatever people wrote
 * while it ran counts as newer than it.
 */
export function nextState(
  prev: ReviewState | null,
  findings: Finding[],
  sha: string,
  light: Light,
  urls: Map<string, string>,
  at = new Date(),
  remember: { id: string; at: string; tries?: number }[] = [],
  decided: StateDecision[] = [],
  read: { base?: string; partial?: boolean; whole?: boolean; actionVersion?: string; pinned?: boolean; update?: StateUpdate | null } = {},
): ReviewState {
  const round = (prev?.round ?? 0) + 1;
  const current = new Set(findings.map((f) => f.id));
  const before = new Map((prev?.findings ?? []).map((f) => [f.id, f]));
  const merged: StateFinding[] = findings.map((f) => {
    const url = urls.get(f.id) ?? before.get(f.id)?.url;
    return {
      id: f.id,
      tier: f.tier,
      class: f.class,
      severity: f.severity,
      title: f.title,
      file: f.file,
      line: f.line,
      end_line: f.end_line,
      how: f.how_it_happens,
      likelihood: f.likelihood,
      ...(f.security !== undefined ? { security: f.security } : {}),
      what_breaks: f.what_breaks,
      fix: f.fix,
      fix_cost: f.fix_cost,
      recommendation: f.recommendation,
      confidence: f.confidence,
      verdict: f.verdict,
      rank: f.rank ?? null,
      first_round: before.get(f.id)?.first_round ?? round,
      status: "open",
      ...(url ? { url } : {}),
    };
  });
  for (const old of prev?.findings ?? []) {
    if (!current.has(old.id)) merged.push({ ...withoutDetails(old), status: "gone" });
  }
  return {
    v: 1,
    round,
    rounds: [
      ...(prev?.rounds ?? []).slice(-19),
      { sha, at: at.toISOString(), light, posted: findings.filter((f) => f.tier === "post").length, ...(read.base ? { base: read.base } : {}), ...(read.partial ? { partial: true as const } : {}), ...(read.whole ? { whole: true as const } : {}) },
    ],
    findings: merged,
    ...(remember.length ? { remember: remember.slice(0, 100) } : {}),
    ...withDecided(prev?.decided, decided),
    ...(read.actionVersion ? { action_version: read.actionVersion } : {}),
    ...(read.pinned !== undefined ? { pinned: read.pinned } : {}),
    ...(read.update ? { update: read.update } : {}),
  };
}

/** The earlier decisions and this round's, one per finding: a newer one replaces an older. */
function withDecided(before: StateDecision[] | undefined, now: StateDecision[]): { decided?: StateDecision[] } {
  const byId = new Map<string, StateDecision>();
  for (const d of [...(before ?? []), ...now]) {
    const old = byId.get(d.id);
    if (!old || Date.parse(d.at) >= Date.parse(old.at)) byId.set(d.id, d);
  }
  const all = [...byId.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-MAX_DECIDED);
  return all.length ? { decided: all } : {};
}
