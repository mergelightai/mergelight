import { RESOLVED_ONLY, type PriorFinding } from "./prompt.js";
import { STILL_HOLDS_MARKER } from "./publish/closed.js";
import { encodeMark, MAX_NOTE, trustedComment, type PrComment } from "./publish/handled.js";
import { withoutHidden } from "./skills.js";
import type { Finding, Review } from "./types.js";

/**
 * A comment on a pull request that answers the findings, in plain words: one that mentions Mergelight
 * and starts a review, or one written since the latest review, which the next review reads. What the
 * verifier takes from it is kept as the team's decisions.
 */
export interface TeamAnswer {
  by: string;
  /** When it was written, from GitHub. */
  at: string;
  url: string;
  text: string;
  /** The comment's id on GitHub, for a reaction. Absent when it isn't known. */
  commentId?: number;
  /** How the verifier names it, like A1. Set once the review's answers are known. */
  ref?: string;
}

/** Enough for a long answer to every finding of a round, and no wall that crowds out the code. */
export const MAX_ANSWER = 8_000;

/** A comment's id, from its address on GitHub. */
function commentIdOf(url: string): number | undefined {
  const id = /#issuecomment-(\d{1,20})$/.exec(url)?.[1];
  return id ? Number(id) : undefined;
}

/** The comment that started this run, as the Action passes it on. Null when no comment did. */
export function teamAnswerFromEnv(env: NodeJS.ProcessEnv = process.env): TeamAnswer | null {
  const by = env.MERGELIGHT_COMMENT_BY?.trim();
  const text = withoutHidden(env.MERGELIGHT_COMMENT_BODY ?? "").trim();
  if (!by || !text || !/^[\w.-]{1,100}$/.test(by)) return null;
  const url = env.MERGELIGHT_COMMENT_URL ?? "";
  const commentId = commentIdOf(url);
  return { by, at: env.MERGELIGHT_COMMENT_AT ?? new Date().toISOString(), url, text: text.slice(0, MAX_ANSWER), ...(commentId ? { commentId } : {}) };
}

/** Quoted lines (a "Quote reply" of a finding, say) aren't what the person said. */
function ownWords(body: string): string {
  return withoutHidden(body)
    .split("\n")
    .filter((l) => !/^\s*>/.test(l))
    .join("\n")
    .trim();
}

/**
 * Comments on the pull request, written or edited since the latest review, by people who can push: the
 * team's answers that the next review reads, without anyone naming Mergelight. Left out: bots, Mergelight's
 * own comments, and a comment that starts by naming someone else, which is meant for them. Newest first
 * within MAX_ANSWER in all, then oldest first, so the later of two answers reads last.
 * since: when the latest review started. Without one there is nothing to answer.
 */
export async function teamComments(comments: (PrComment & { updated_at?: string })[], canWrite: (login: string) => Promise<boolean | null>, since: string | undefined): Promise<TeamAnswer[]> {
  if (!since || !Number.isFinite(Date.parse(since))) return [];
  const fresh = comments
    .filter((c) => c.user?.type === "User" && /^[\w.-]{1,100}$/.test(c.user.login ?? ""))
    .filter((c) => Date.parse(c.updated_at ?? c.created_at ?? "") > Date.parse(since))
    .filter((c) => !(c.body ?? "").includes("<!-- mergelight:"))
    .map((c) => ({ c, text: ownWords(c.body ?? "") }))
    .filter(({ text }) => text && !/^@(?!mergelight)[A-Za-z0-9-]/i.test(text))
    .sort((a, b) => Date.parse(b.c.created_at ?? "") - Date.parse(a.c.created_at ?? ""));
  const out: TeamAnswer[] = [];
  let room = MAX_ANSWER;
  for (const { c, text } of fresh) {
    if (room <= 0) break;
    const can = await canWrite(c.user!.login!);
    // As for marks: when GitHub can't be asked, the association is all there is.
    if (can === false || (can === null && !trustedComment(c))) continue;
    const kept = text.slice(0, room);
    room -= kept.length;
    out.push({ by: c.user!.login!, at: c.created_at ?? "", url: c.html_url, text: kept, commentId: c.id });
  }
  return out.reverse();
}

/**
 * The answers one review reads, each with the id the verifier names it by: the comment that started the
 * run, if any, and the ones written since the latest review, without the same comment twice.
 */
export function reviewAnswers(started: TeamAnswer | null, since: TeamAnswer[]): TeamAnswer[] {
  const all = [...since.filter((a) => !started || a.url !== started.url), ...(started ? [started] : [])];
  return all.map((a, i) => ({ ...a, ref: `A${i + 1}` }));
}

/**
 * How the verifier names a finding an answer decided to leave: "the team decided not to fix this (A1): <their
 * reason>". The bare form is for a decision made before, so it is no new one. Older prompts left out the id.
 */
const DECIDED = /^\s*the team decided not to fix this\s*(?:\((A\d{1,3})\))?\s*:\s*(\S.*)$/is;
/** Any reason that names an answer, such as "the team fixed this (A2)": that answer was heard. */
const NAMES_ANSWER = /^\s*the team [^()]*\((A\d{1,3})\)/i;

export interface AnsweredDecision {
  id: string;
  title: string;
  note: string;
  /** The answer it came from, like A1. */
  ref?: string;
}

/**
 * The earlier findings the verifier left because the team's answer decided so, each with the team's
 * reason as the verifier put it. Only earlier findings: a candidate isn't the team's to decide on.
 * answers: the review's answers, to tell whose decision it is. One that names none is the latest answer's.
 */
export function decisionsFromAnswer(previous: PriorFinding[] | undefined, rejected: { candidate: string; reason: string }[], answers: Pick<TeamAnswer, "ref">[] = []): AnsweredDecision[] {
  const earlier = new Map((previous ?? []).map((p) => [p.id, p]));
  const refs = new Set(answers.map((a) => a.ref));
  const decided = new Map<string, AnsweredDecision>();
  for (const r of rejected) {
    const p = earlier.get(r.candidate);
    const m = DECIDED.exec(r.reason);
    // A finding someone decided on before, with a reason, keeps their decision and their name. A thread
    // resolved without a word gets its reason from the answer.
    const reasoned = p?.handled?.as === "wont_fix" && Boolean(p.handled.note) && p.handled.note !== RESOLVED_ONLY;
    if (!p || !m || decided.has(p.id) || reasoned) continue;
    const ref = m[1] && refs.has(m[1].toUpperCase()) ? m[1].toUpperCase() : answers.at(-1)?.ref;
    decided.set(p.id, { id: p.id, title: p.title, note: m[2]!.replace(/\s+/g, " ").trim(), ...(ref ? { ref } : {}) });
  }
  return [...decided.values()];
}

/** The answers the verifier named in a reason for leaving an earlier finding: those it read and agreed with. */
export function heardAnswers(previous: PriorFinding[] | undefined, rejected: { candidate: string; reason: string }[]): Set<string> {
  const earlier = new Set((previous ?? []).map((p) => p.id));
  const heard = new Set<string>();
  for (const r of rejected) {
    const ref = NAMES_ANSWER.exec(r.reason)?.[1];
    if (ref && earlier.has(r.candidate)) heard.add(ref.toUpperCase());
  }
  return heard;
}

/**
 * The decisions as the team's own: the next steps read them like a mark the person wrote, so the
 * server can keep their reasons for later pull requests. Each is the decision of whoever wrote its answer.
 */
export function withDecisions(previous: PriorFinding[] | undefined, decided: AnsweredDecision[], answers: TeamAnswer | TeamAnswer[], sha: string): PriorFinding[] | undefined {
  if (!decided.length) return previous;
  const list = Array.isArray(answers) ? answers : [answers];
  const whose = (d: AnsweredDecision) => list.find((a) => a.ref === d.ref) ?? list.at(-1);
  const byId = new Map(decided.map((d) => [d.id, d]));
  return previous?.map((p) => {
    const d = byId.get(p.id);
    const answer = d && whose(d);
    return d && answer ? { ...p, handled: { as: "wont_fix" as const, note: d.note, by: answer.by, sha, from: "mark" as const, at: answer.at } } : p;
  });
}

/** A finding's title as one plain line, safe inside a list. */
function line(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/<!--/g, "&lt;!--")
    .replace(/(^|[^\w`])@(?=[A-Za-z0-9-])/g, "$1@​")
    .trim();
}

/**
 * Mergelight's answer to the comment: what it took from it, and what still holds the merge. Each
 * decision is kept as a mark of its own, with the team's reason, so later rounds and the agent tools
 * read it like any other. Never names Mergelight with an @, so it can't start another run.
 */
export function answerReplyBody(answer: TeamAnswer, decided: AnsweredDecision[], review: Pick<Review, "findings">, sha: string): string {
  const holding = review.findings.filter((f) => f.tier !== "hardening");
  const out = [`Read the answer from ${line(answer.by)}${answer.url ? ` ([comment](${answer.url}))` : ""}.`];
  if (decided.length) {
    out.push("", `**Left as the team decided (${decided.length}):** these don't come back.`);
    for (const d of decided) out.push(`- ${line(d.title)}: ${line(d.note)}`);
  } else {
    out.push("", "Nothing in it decided to leave a finding as it is.");
  }
  if (holding.length) {
    out.push("", `**Still holds the merge (${holding.length}):**`);
    for (const f of holding) out.push(`- ${line(f.title)}: ${line(f.verdict)}`);
  } else {
    // A team check, or a guarded file, can still hold it: the summary and the checks say.
    out.push("", "No finding holds the merge now. The summary and the checks show anything else that does.");
  }
  out.push("", "The summary is up to date.");
  for (const d of decided) out.push(encodeMark([d.id], "wont_fix", `${answer.by}: ${d.note}`.slice(0, MAX_NOTE), sha));
  return out.join("\n");
}

/** Mergelight's reply to a comment it read and disagrees with in part: the comment is answered once. */
export const DISAGREE_MARKER = "<!-- mergelight:answer-checked -->";

/**
 * Mergelight's reply to a comment that didn't name it, when the review kept some of the findings it
 * answered: what it took from the comment, and for each finding it kept, why. Decisions are kept as
 * marks too. Never names Mergelight with an @.
 */
export function disagreeReplyBody(answer: TeamAnswer, decided: AnsweredDecision[], kept: Pick<Finding, "title" | "verdict" | "tier">[], sha: string): string {
  const out = [DISAGREE_MARKER, `Read the answer from ${line(answer.by)}${answer.url ? ` ([comment](${answer.url}))` : ""}.`];
  if (decided.length) {
    out.push("", `**Left as you decided (${decided.length}):** these don't come back.`);
    for (const d of decided) out.push(`- ${line(d.title)}: ${line(d.note)}`);
  }
  out.push("", `**Checked against the code, and still there (${kept.length}):**`);
  for (const f of kept) out.push(`- ${line(f.title)}: ${line(f.verdict)}${f.tier === "hardening" ? " (doesn't hold the merge)" : ""}`);
  out.push("", "If this is wrong too, say why in a new comment. The next review reads it.");
  for (const d of decided) out.push(encodeMark([d.id], "wont_fix", `${answer.by}: ${d.note}`.slice(0, MAX_NOTE), sha));
  return out.join("\n");
}


export function stillHoldsBody(f: Pick<Finding, "verdict" | "tier">): string {
  const head = f.tier === "hardening" ? "Read your reply. This is still there, but it doesn't hold the merge:" : "Read your reply, but this still holds:";
  return [STILL_HOLDS_MARKER, `👀 **${head}** ${line(f.verdict)}`, "", "If this is wrong too, reply again with why. The next review reads it."].join("\n");
}
