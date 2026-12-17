import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { actionsUsedBy, fetchActionSources, mergelightPins, mergelightReleases, notRead, usesMergelight, type NotRead } from "./action-source.js";
import { fetchPullRequest, type PrRef } from "./github.js";
import {
  buildCheckPrompt,
  buildHunterPrompt,
  buildReconcilePrompt,
  buildSweepPrompt,
  buildVerifierPrompt,
  focusesFor,
  type Candidate,
  type PriorFinding,
  type PromptInput,
  ruleApplies,
  type TeamCheck,
  type TeamMemory,
  type TeamRule,
  usedMemories,
} from "./prompt.js";
import { LimitError, LoginError, SandboxError } from "./providers/codex.js";
import { MAX_REPO_RULES } from "./repo-rules.js";
import { claudeAvailable, FILE_TOOLS, PROVIDER_LABEL, runModel as runOneModel, TOOLING, type ModelOptions, type ModelResult, type ProviderName } from "./providers/index.js";
import { candidateSchema, checkSchema, verifierSchema } from "./schema.js";
import { CHECK_TIMEOUT_MS, startTeamChecks, type ChecksRun } from "./checks.js";
import { run } from "./run.js";
import { LATE_ROUND, type Finding, type Light, type ModelFinding, type ModelReview, type PullRequest, type Review, type TeamCheckResult, type Tier } from "./types.js";
export { LATE_ROUND } from "./types.js";
import { cacheDir, MAX_INLINE_DIFF, prepareWorkspace } from "./workspace.js";
import type { WrittenSkill } from "./skills.js";
import type { StateFinding } from "./publish/state.js";

export interface ReviewOptions {
  /** Review this commit of the PR instead of its latest one. */
  at?: string;
  /**
   * The pull request as already read from GitHub. The planted-bug eval passes one whose head is a
   * commit that exists only in the local mirror, with bugs put in on purpose.
   */
  pullRequest?: PullRequest;
  /** The commit the team's jobs wrote just before this review, and which jobs, so the reviewers know. */
  jobCommit?: { sha: string; jobs: string[] };
  /** Who hunts for problems: codex, the default, claude or antigravity. */
  provider?: ProviderName;
  model?: string;
  /** Reasoning effort for every Codex run. Defaults to high, whatever the user's Codex config says. */
  effort?: string;
  /** Who checks and sorts the candidates. Defaults to Claude when the hunters are Claude or Claude Code is installed, else Codex. */
  verifyWith?: ProviderName;
  /** Model for the verifier. Defaults to the latest Opus on Claude, and to the hunters' model on Codex. */
  verifyModel?: string;
  /** What earlier review rounds of this pull request found. The verifier checks each one again. */
  previous?: PriorFinding[];
  /**
   * A later round: the commit the latest review read, and that review's open findings in full. When that
   * commit is part of this branch, the round reviews only the files that changed since then, and carries
   * earlier findings in the other files over without a new check. Otherwise it reviews everything.
   */
  followUp?: { since: string; base?: string; open: StateFinding[] };
  /** Mergelight's release tags, for tests. By default, read with git from GitHub. */
  mergelightReleases?: () => Promise<Map<string, string> | null>;
  /** This review's round on the pull request, counting from 1. From LATE_ROUND on, fewer findings hold the merge. */
  round?: number;
  /** A comment that mentioned Mergelight, by someone who can push: the team's answer to the earlier findings. */
  teamAnswers?: { id: string; by: string; text: string }[];
  /** Findings the team declined in earlier pull requests. Only those in files this one changes reach the verifier. */
  memories?: TeamMemory[];
  /** The team's rules. Only those about files this pull request changes are used. */
  rules?: TeamRule[];
  /** True when the team's server couldn't be asked for its rules and decisions. The summary then says so. */
  rulesUnread?: boolean;
  /** True when the server said the org's plan ended or is paused, so it sent none of the team's rules. The summary then says so. */
  planEnded?: boolean;
  /** Skill folders in the repository that the team picked for reviews. They are read from the base branch. */
  skills?: string[];
  /** Skills the team wrote on its dashboard. Their text comes from the team's server, not from the repository. */
  writtenSkills?: WrittenSkill[];
  /** The team's own checks. Each one that is about a changed file is asked in an AI run of its own. */
  checks?: TeamCheck[];
  /**
   * Called with the checks' answers when the review ends, also when it ends in an error. The answers
   * a failed review already has are then still worth posting.
   */
  onTeamChecks?: (results: TeamCheckResult[]) => void;
  /**
   * Whether one more AI run reads the changes together, after the hunters and before the checker, for
   * problems that only show when two changes of the pull request meet. Off by default: in the planted-bug
   * eval it found no bug the hunters and the sweep missed, and each review cost about a quarter more tokens.
   * Evals turn it on to test a better version.
   */
  reconcile?: boolean;
  /** Tests only: runs each AI call in place of the real AI. */
  runModel?: (provider: ProviderName, opts: ModelOptions) => Promise<ModelResult>;
  /** Keep the temporary checkout for inspection. */
  keep?: boolean;
  /** Progress messages. transient ones (the command the agent is running) are only worth showing live. */
  onProgress?: (message: string, transient?: boolean) => void;
  /** Called once the models are known: after the first reviewer answers, and before the checker starts. */
  onModels?: (models: { reviewer: { name: ProviderName; model: string | null }; checker: { name: ProviderName; model: string | null } }) => void;
  /** Called once the base branch workflows are inspected: whether approval-based clearance is enabled. */
  onApprovalWorkflow?: (enabled: boolean) => void;
}

/**
 * Stable id for a finding: the file plus the code it points at, ignoring
 * whitespace. It survives line shifts, so later review rounds can tell an old
 * finding from a new one.
 */
function fingerprint(dir: string, f: ModelFinding): string {
  let code = "";
  try {
    const lines = readFileSync(join(dir, f.file), "utf8").split("\n");
    const start = Math.max(1, Math.min(f.line, f.end_line));
    const end = Math.min(lines.length, Math.max(f.line, f.end_line), start + 30);
    code = lines.slice(start - 1, end).join("\n").replace(/\s+/g, " ").trim();
  } catch {
    code = f.title.toLowerCase();
  }
  return createHash("sha1").update(`${f.file}\n${f.class}\n${code}`).digest("hex").slice(0, 10);
}

/**
 * Gives each finding its id. One the verifier matched to an earlier round keeps
 * that round's id and title, so it stays one comment however the model words or
 * locates it this time: a fingerprint alone changes whenever the model cites
 * slightly different lines.
 */
export function assignIds(
  findings: ModelReview["findings"],
  previous: PriorFinding[],
  fingerprintOf: (f: ModelFinding) => string,
): (ModelFinding & { id: string })[] {
  const known = new Map(previous.map((p) => [p.id, p]));
  const used = new Set<string>();
  const matched = findings.map((f) => {
    const prior = f.same_as && !used.has(f.same_as) ? known.get(f.same_as) : undefined;
    if (prior) used.add(prior.id);
    return prior;
  });
  return findings.map(({ same_as: _, ...f }, i) => {
    const prior = matched[i];
    if (prior) return { ...f, id: prior.id, title: prior.title };
    let id = fingerprintOf(f);
    // Two findings on the same code still need their own ids.
    for (let n = 1; used.has(id); n++) id = createHash("sha1").update(`${id}${n}`).digest("hex").slice(0, 10);
    used.add(id);
    return { ...f, id };
  });
}

/**
 * Only the verifier's top picks (at most 3 per PR) get their own comment. Other
 * findings it says to fix are listed in the summary, decide becomes a "your
 * call" line and leave is collapsed. In the eval, among problems only Mergelight
 * raised, teams fixed 38% of Opus's top picks and 14% of its other findings.
 * Posting everything it would fix meant about 4.5 comments per PR, and all of
 * Codex's about 6.
 */
export function tierOf(f: ModelFinding & { rank?: number | null }, round = 1): Tier {
  return placeFinding(f, round).tier;
}

/** A major bug, or a major problem that exposes secrets, data or actions: it holds the merge in every round. */
export function mustHold(f: Pick<ModelFinding, "class" | "severity" | "security">): boolean {
  return f.severity === "major" && (f.class === "bug" || f.security === true);
}

/**
 * Where a finding goes in this round, and why the loop breaker left it alone when it would otherwise
 * hold the merge. Teams fixed few rare findings (10%, against 45% of minor bugs), and only a problem
 * known to break for real users is worth another round.
 */
export function placeFinding(f: ModelFinding & { rank?: number | null }, round = 1): { tier: Tier; left_alone?: "rare" | "late" } {
  // Teams fixed few minor risks (19%). They stay readable in the collapsed section.
  const majorBug = f.class === "bug" && f.severity !== "minor";
  const tier: Tier =
    !majorBug && f.class === "risk" && f.severity === "minor" ? "hardening" : f.rank ? "post" : f.recommendation === "fix" ? "list" : f.recommendation === "decide" ? "decision" : "hardening";
  // A major bug or a major security problem holds the merge even when the verifier said to leave it,
  // as for a costly fix: a person decides.
  if (mustHold(f)) return { tier: tier === "hardening" ? "decision" : tier };
  if (tier === "hardening") return { tier };
  // A rare problem the checker rates major and says to fix still holds the merge before the late rounds.
  // The checker often calls a real bug that only some users hit a rare risk rather than a bug: in the
  // planted-bug replay, holding these took held bugs from 77% to 82% with about the same other findings.
  const rareButMajor = f.likelihood === "rare" && f.severity === "major" && f.recommendation === "fix";
  if ((f.likelihood === "rare" && !rareButMajor) || f.likelihood === "theoretical") return { tier: "hardening", left_alone: "rare" };
  if (round >= LATE_ROUND && f.likelihood !== "common") return { tier: "hardening", left_alone: "late" };
  return { tier };
}

/** Red if a major bug must be fixed, yellow if anything else is posted or needs a decision, green otherwise. */
export function mergeLight(findings: Finding[]): Light {
  if (findings.some((f) => f.class === "bug" && f.severity !== "minor" && f.recommendation === "fix")) return "red";
  if (findings.some((f) => f.tier !== "hardening")) return "yellow";
  return "green";
}

/** Tests and docs aren't swept: missing tests are never reported, and docs rarely hold real problems. */
const SKIP_SWEEP = /(^|\/)(test|tests|__tests__|e2e|docs?)\/|\.(spec|test)\.[cm]?[jt]sx?$|\.(md|mdx|txt)$/i;
const SWEEP_CHUNK = 12;
const SWEEP_MAX_RUNS = 3;

function normalizePath(p: string): string {
  return p.replace(/^\.\//, "").replace(/^\/+/, "");
}

const ORDER = { bug: 0, risk: 1, hardening: 2 } as const;

/**
 * High, not the Codex default. In the eval, gpt-6.1-sol (whose own default is
 * low) found 41 of 51 fixed problems at high, 32 at medium and 29 at low.
 */
export const DEFAULT_EFFORT = "high";

export interface VerifyOptions {
  provider: ProviderName;
  /** This review's round on the pull request, counting from 1. From LATE_ROUND on, fewer findings hold the merge. */
  round?: number;
  model?: string;
  effort: string;
  logFile?: string;
  onCommand?: (command: string) => void;
  /** Eval only: changes the checker's prompt before it is sent, so a changed rating rule can be replayed on saved candidates. */
  editPrompt?: (prompt: string) => string;
  /** Tests only: runs the AI call in place of the real AI. */
  runModel?: (provider: ProviderName, opts: ModelOptions) => Promise<ModelResult>;
}

/** Every token a review's model calls used: hunters, sweeps, the team's checks and the verifier. */
export interface TokenTally {
  input: number;
  cached: number;
  output: number;
}

function counting(tally: TokenTally, runner: typeof runOneModel = runOneModel) {
  return (provider: ProviderName, opts: ModelOptions): Promise<ModelResult> =>
    runner(provider, opts).then((r) => {
      tally.input += r.usage?.input_tokens ?? 0;
      tally.cached += r.usage?.cached_input_tokens ?? 0;
      tally.output += r.usage?.output_tokens ?? 0;
      return r;
    });
}

export interface Verified {
  usage: ModelResult["usage"];
  summary: string;
  findings: Finding[];
  rejected: ModelReview["rejected"];
  model: string | null;
  cost_usd: number | null;
}

/** Tells the prompts which tools the agent has. Without a shell it can't run git diff, so a big diff goes into the checkout. */
function forProvider(dir: string, input: PromptInput, provider: ProviderName): PromptInput {
  const tooling = TOOLING[provider];
  const fileTools = tooling === "files" ? FILE_TOOLS[provider] : undefined;
  if (tooling !== "files" || !input.diffTruncated) return { ...input, tooling, fileTools };
  const diffFile = ".mergelight/pr.diff";
  mkdirSync(join(dir, ".mergelight"), { recursive: true });
  writeFileSync(join(dir, diffFile), input.diff);
  return { ...input, tooling, fileTools, diffFile };
}

/** The diff one of the team's checks reads: at most this much of it goes into the question. */
const MAX_CHECK_DIFF = 150_000;

/**
 * The whole change to the files a check is about. Unlike the reviewers' diff it leaves nothing out:
 * a check that names a lockfile or a generated file must see what changed in it, removed lines included.
 */
async function checkDiff(dir: string, base: string, head: string, files: string[]): Promise<{ text: string; cut: boolean; missing?: boolean }> {
  // The names come from git itself and go back to it as they are: never as options, never as patterns.
  const r = await run("git", ["--literal-pathspecs", "-C", dir, "diff", "-U5", "--no-color", "--no-ext-diff", "--no-renames", `${base}...${head}`, "--", ...files.slice(0, 50)], { timeoutMs: 60_000 });
  if (r.code !== 0) return { text: "", cut: true, missing: true };
  return r.stdout.length > MAX_CHECK_DIFF ? { text: r.stdout.slice(0, MAX_CHECK_DIFF), cut: true } : { text: r.stdout, cut: files.length > 50 };
}

/**
 * Picks up to 3 top finding indices (1-based) from the verifier's `top` list.
 * Keeps the verifier's own order, but prevents a minor finding from taking a top inline slot
 * while a new major bug or major risk worth fixing sits in the summary list.
 * Findings matched to an earlier round (`same_as` in `priorIds`) are never promoted as extra
 * major picks because publishing doesn't post new inline comments for findings from earlier rounds.
 */
export function rankTop(findings: ModelReview["findings"], rawTop: number[] | undefined, round = 1, priorIds: ReadonlySet<string> = new Set()): number[] {
  const picked = [...new Set((rawTop ?? []).filter((n) => Number.isInteger(n) && n >= 1 && n <= findings.length))];
  const staysUp = (f: ModelFinding) => placeFinding({ ...f, rank: 1 }, round).tier !== "hardening";
  const isMajorFix = (f: ModelFinding) => f.severity === "major" && f.recommendation === "fix" && staysUp(f);
  const kept = picked.filter((n) => staysUp(findings[n - 1]!));
  const pickedMajor = kept.filter((n) => findings[n - 1]!.severity !== "minor");
  const pickedMinor = kept.filter((n) => findings[n - 1]!.severity === "minor");
  if (!pickedMinor.length) return kept.slice(0, 3);
  const pickedSet = new Set(pickedMajor);
  const extraMajor = findings
    .map((f, i) => (isMajorFix(f) && !pickedSet.has(i + 1) && !(f.same_as && priorIds.has(f.same_as)) ? i + 1 : 0))
    .filter(Boolean);
  return [...pickedMajor, ...extraMajor, ...pickedMinor].slice(0, Math.min(3, kept.length));
}

/**
 * The verifier: tries to disprove every candidate, merges duplicates, rates the
 * rest and picks the few that matter most. Exported so the eval can replay the
 * same candidates through another model.
 */
export async function verifyCandidates(dir: string, input: PromptInput, found: Candidate[], opts: VerifyOptions): Promise<Verified> {
  const prompt = buildVerifierPrompt(forProvider(dir, input, opts.provider), found);
  const result = await (opts.runModel ?? runOneModel)(opts.provider, {
    cwd: dir,
    prompt: opts.editPrompt ? opts.editPrompt(prompt) : prompt,
    // Only a verifier that was given the team's earlier decisions is asked which one it used, and only one
    // given their answers in comments is asked which answer a finding it kept went against.
    schema: verifierSchema({ decisions: Boolean(input.memories?.length), answers: Boolean(input.teamAnswers?.length && input.previous?.length) }),
    model: opts.model,
    effort: opts.effort,
    logFile: opts.logFile,
    onCommand: opts.onCommand,
  });
  const review = result.output as ModelReview;
  const priorIds = new Set((input.previous ?? []).map((p) => p.id));
  const top = rankTop(review.findings, review.top, opts.round, priorIds);
  const findings: Finding[] = assignIds(review.findings, input.previous ?? [], (f) => fingerprint(dir, f))
    .map((f, i) => {
      const rank = top.includes(i + 1) ? top.indexOf(i + 1) + 1 : null;
      const { tier, left_alone } = placeFinding({ ...f, rank }, opts.round);
      return { ...f, tier, rank, ...(left_alone ? { left_alone } : {}) };
    })
    .sort(byClassFileLine);
  return { summary: review.summary, findings, rejected: review.rejected, model: result.model, cost_usd: result.cost_usd ?? null, usage: result.usage };
}

/** Every rule a team can have for one repository: 50 for the org and 50 of its own on the dashboard, and those in its rule files. None is dropped. */
const MAX_RULES = 100 + MAX_REPO_RULES;

/** The summary, with what the reader must know about the team's rules: a guarded file was changed, the rules couldn't be read, or the org's plan ended. */
export function summaryWith(summary: string, needsHuman: string[], rulesUnread: boolean, planEnded = false): string {
  // As code, so a name like __init__.py shows as it is and not as bold text.
  const code = (path: string) => `\`${path.replace(/`/g, "'").replace(/[\u0000-\u001f\u007f]/g, "?")}\``;
  const guarded = needsHuman.length
    ? ` It changes ${needsHuman.slice(0, 3).map(code).join(", ")}${needsHuman.length > 3 ? ` and ${needsHuman.length - 3} more` : ""}, which your team marked as always needing a human.`
    : "";
  // A team may have rules that would have changed this review. Running without them must never be silent.
  const unread = rulesUnread ? " Mergelight couldn't get your team's rules, skills, checks and earlier decisions from its server, so this review ran without them." : "";
  // Said, not held: a team that stopped paying still gets its reviews, and must know they ran without its rules.
  const ended = planEnded && !rulesUnread ? " Your org's Mergelight plan ended or is paused, so this review ran without the rules, skills, checks and saved decisions on your Mergelight dashboard." : "";
  return `${summary}${guarded}${unread}${ended}`;
}

/**
 * The light, with the team's "always needs a human" files taken into account. Such a file keeps a
 * pull request from going green by itself. It never makes a light better: red stays red.
 */
export function lightWith(findings: Finding[], needsHuman: string[]): Light {
  const light = mergeLight(findings);
  return light === "green" && needsHuman.length ? "yellow" : light;
}

/** The changed files that match a "needs a human" rule of the team. */
export function filesNeedingHuman(rules: TeamRule[] | undefined, changedFiles: string[]): string[] {
  const guards = (rules ?? []).filter((r) => r.kind === "needs_human" && r.paths?.length);
  return changedFiles.filter((file) => guards.some((r) => ruleApplies(r, [file])));
}

/** Most recent first, as the server sends them. Enough for the files of one pull request, and not a wall of old decisions. */
const MAX_MEMORIES = 30;

/**
 * A decision is about one problem in one file, so only those in files this pull request changes are
 * passed on. One made on this very pull request is left out: the verifier already gets it with the
 * earlier rounds, and reviewing its own pull request again must not count as a use that keeps it alive.
 */
export function memoriesFor(memories: TeamMemory[] | undefined, changedFiles: string[], pullRequest?: number): TeamMemory[] {
  // The same file, however its path was written down: src/a.ts, ./src/a.ts or /src/a.ts.
  const plain = (path: string) => path.replace(/^(\.\/|\/)+/, "");
  const changed = new Set(changedFiles.map(plain));
  return (memories ?? []).filter((m) => changed.has(plain(m.file)) && m.pr !== pullRequest).slice(0, MAX_MEMORIES);
}

/**
 * The files that changed between the commit the latest review read and the one under review, or null
 * when that can't be told: a force-push left the reviewed commit off this branch, or git can't find it.
 * Both names of a renamed file count.
 */
export async function changedSince(dir: string, since: string, head: string): Promise<Set<string> | null> {
  // It comes from the review state in a comment: only ever a full commit id, never an option for git.
  if (!/^[0-9a-f]{40}$/i.test(since)) return null;
  if (since.toLowerCase() === head.toLowerCase()) return new Set();
  try {
    const ancestor = await run("git", ["-C", dir, "merge-base", "--is-ancestor", since, head], { timeoutMs: 60_000 });
    if (ancestor.code !== 0) return null;
    const r = await run("git", ["-C", dir, "diff", "--name-only", "-z", "--no-renames", "--no-color", "--no-ext-diff", since, head], { timeoutMs: 60_000 });
    return r.code === 0 ? new Set(r.stdout.split("\0").filter(Boolean)) : null;
  } catch {
    return null;
  }
}

/**
 * Whether a push since the latest review undid a file of the pull request: put it back to its base version,
 * or deleted a file the pull request had added. Such a file is no longer in the diff, so a round that reads
 * only the diff's changed files would read nothing of it, while other files can still depend on it. True
 * when git can't tell.
 */
export async function undoneSince(dir: string, mergeBase: string, since: string, changed: Set<string>, touched: string[]): Promise<boolean> {
  try {
    const r = await run("git", ["-C", dir, "diff", "--name-only", "-z", "--no-renames", "--no-color", "--no-ext-diff", `${mergeBase}...${since}`], { timeoutMs: 60_000 });
    if (r.code !== 0) return true;
    const before = new Set(r.stdout.split("\0").filter(Boolean));
    const now = new Set(touched);
    return [...changed].some((f) => before.has(f) && !now.has(f));
  } catch {
    return true;
  }
}

/** Whether the merge base the latest review read is the one now, or an older commit on the same line. */
export async function movedForward(dir: string, before: string, now: string): Promise<boolean> {
  if (!/^[0-9a-f]{40}$/i.test(before)) return false;
  if (before.toLowerCase() === now.toLowerCase()) return true;
  try {
    return (await run("git", ["-C", dir, "merge-base", "--is-ancestor", before, now], { timeoutMs: 60_000 })).code === 0;
  } catch {
    return false;
  }
}

/** The pull request's whole change to some of its files, for a round that reviews only those. Null when git fails. */
async function focusedDiff(dir: string, base: string, head: string, files: string[]): Promise<{ diff: string; stat: string } | null> {
  if (!files.length) return { diff: "", stat: "(none of the pull request's files changed since the latest review)" };
  // The names come from git itself and go back to it as they are: never as options, never as patterns.
  const args = (format: string) => ["--literal-pathspecs", "-C", dir, "diff", format, "--no-color", "--no-ext-diff", "--find-renames", `${base}...${head}`, "--", ...files];
  try {
    const [diff, stat] = await Promise.all([run("git", args("-U5"), { timeoutMs: 60_000 }), run("git", args("--stat=200,150"), { timeoutMs: 60_000 })]);
    return diff.code === 0 && stat.code === 0 ? { diff: diff.stdout, stat: stat.stdout.trim() } : null;
  } catch {
    // Such as too many file names for one command: the round then reads everything.
    return null;
  }
}

/**
 * The follow-up a later round may do, or why it reviews the whole pull request instead. It follows up only
 * on a round marked whole. A round saved before v0.1.27 isn't: v0.1.25 kept neither the base it read
 * against nor whether a reviewer failed, and a v0.1.26 round may have followed up on such a round. So the
 * first round after an upgrade reads everything once, and later rounds follow up on it.
 */
export function followUpFor(
  reviewed: { sha: string; base?: string; partial?: true; whole?: true } | undefined,
  open: StateFinding[],
  full: boolean,
): { followUp?: NonNullable<ReviewOptions["followUp"]>; why?: string } {
  if (!reviewed || full) return {};
  if (reviewed.partial) return { why: "A reviewer failed in the latest review, so part of the pull request went unread: this round reviews all of it." };
  if (!reviewed.whole || !reviewed.base) return { why: "An older Mergelight made the latest review, so part of the pull request may have gone unread: this round reviews all of it." };
  return { followUp: { since: reviewed.sha, base: reviewed.base, open } };
}

/** An earlier finding the state holds in full, so a later round can keep it without the checker. Older state, or state cut to fit its comment, doesn't. */
function carriable(f: StateFinding): boolean {
  return Boolean(f.how && f.likelihood && f.what_breaks && f.fix && f.fix_cost && f.recommendation && f.confidence);
}

/**
 * What a later round reviews, given the files that changed since the latest review. focus: the pull
 * request's files among them, which are all the hunters look at. carried: earlier findings kept as they
 * are, because they don't hold the merge, their file didn't change and nobody said anything about them
 * since; placed again for this round, as the loop breaker leaves more alone in later rounds. recheck: the
 * earlier findings the checker still checks. A finding that was gone stays gone while its file doesn't change.
 * answered: the team wrote comments since the latest review. They can be about any finding, a gone one
 * included, so then every earlier finding is checked again.
 */
export function planFollowUp(
  changed: Set<string>,
  prFiles: string[],
  previous: PriorFinding[],
  open: StateFinding[],
  round: number,
  answered: boolean,
): { focus: string[]; carried: Finding[]; recheck: PriorFinding[] } {
  // Hunters sometimes write a path as ./src/a.ts or /src/a.ts. It is the same file.
  const plain = (path: string) => path.replace(/^(\.\/|\/)+/, "");
  const touched = (file: string) => changed.has(plain(file));
  const focus = prFiles.filter((p) => changed.has(p));
  const handled = new Set(previous.filter((p) => p.handled).map((p) => p.id));
  const placed: Finding[] = open
        .filter((f) => carriable(f) && !touched(f.file) && !handled.has(f.id))
        .map((f) => {
          const model: ModelFinding = {
            class: f.class,
            title: f.title,
            file: f.file,
            line: f.line,
            end_line: f.end_line ?? f.line,
            how_it_happens: f.how!,
            likelihood: f.likelihood!,
            severity: f.severity,
            ...(f.security !== undefined ? { security: f.security } : {}),
            what_breaks: f.what_breaks!,
            fix: f.fix!,
            fix_cost: f.fix_cost!,
            recommendation: f.recommendation!,
            verdict: f.verdict ?? "",
            confidence: f.confidence!,
          };
          const rank = f.rank ?? null;
          const { tier, left_alone } = placeFinding({ ...model, rank }, round);
          return { ...model, id: f.id, tier, rank, ...(left_alone ? { left_alone } : {}) };
        });
  // One that holds the merge is checked again in every round: it may have been fixed in another file, and a
  // fixed problem must not keep holding the merge. They are few, so this costs little. Only one the checker
  // gets can be checked: past the earlier findings it is given, it is kept as it was, never dropped.
  // After the team's comments, every finding the checker is given is checked again.
  const given = new Set(previous.map((p) => p.id));
  const carried = placed.filter((f) => !given.has(f.id) || (!answered && f.tier === "hardening"));
  const kept = new Set(carried.map((f) => f.id));
  const stillOpen = new Set(open.map((f) => f.id));
  const recheck = previous.filter((p) => !kept.has(p.id) && (answered || stillOpen.has(p.id) || touched(p.file) || Boolean(p.handled)));
  return { focus, carried, recheck };
}

/**
 * This round's findings and the earlier ones carried over. One the checker reported again keeps its new words.
 * Once the checker picked any top findings, only its picks stay top picks, so there are never more than three.
 */
export function withCarried(checked: Finding[], carried: Finding[], round = 1): Finding[] {
  const fresh = new Set(checked.map((f) => f.id));
  const picked = checked.some((f) => f.rank);
  const kept = carried
    .filter((f) => !fresh.has(f.id))
    .map((f) => {
      if (!picked || !f.rank) return f;
      const { left_alone: _, ...rest } = f;
      const { tier, left_alone } = placeFinding({ ...rest, rank: null }, round);
      return { ...rest, rank: null, tier, ...(left_alone ? { left_alone } : {}) };
    });
  return [...checked, ...kept].sort(byClassFileLine);
}

const byClassFileLine = (a: Finding, b: Finding) => ORDER[a.class] - ORDER[b.class] || a.file.localeCompare(b.file) || a.line - b.line;

export async function reviewPullRequest(ref: PrRef, opts: ReviewOptions = {}): Promise<Review> {
  const started = Date.now();
  const progress = opts.onProgress ?? (() => {});
  const tokens: TokenTally = { input: 0, cached: 0, output: 0 };
  const runModel = counting(tokens, opts.runModel);
  const effort = opts.effort ?? DEFAULT_EFFORT;
  const provider = opts.provider ?? "codex";
  const hunterModel = provider === "claude" ? (opts.model ?? "opus") : opts.model;

  progress(`Reading ${ref.owner}/${ref.repo}#${ref.number}`);
  const pr = opts.pullRequest ?? (await fetchPullRequest(ref));

  progress("Checking out the code");
  const ws = await prepareWorkspace(pr, opts.at, opts.skills, opts.writtenSkills);
  opts.onApprovalWorkflow?.(ws.approvalWorkflow);
  const skillsMissing = (opts.skills?.length ?? 0) - ws.skills.length;
  if (skillsMissing > 0) progress(`${skillsMissing} of the skill folders your team picked ${skillsMissing === 1 ? "has" : "have"} no SKILL.md on the base branch, or couldn't be read: left out. Name the real folder, not a link to it`);
  const teamSkills = [...ws.skills, ...ws.writtenSkills];
  if (teamSkills.length) progress(`Using your team's skill${teamSkills.length === 1 ? "" : "s"}: ${teamSkills.map((s) => s.name).join(", ")}`);
  if (ws.conventions.length) progress(`Using ${ws.conventions.map((c) => c.path).join(", ")} from ${pr.baseRef}`);
  const ruleFiles = [...new Set(ws.rules.filter((r) => ruleApplies(r, ws.touchedPaths)).map((r) => r.source))];
  if (ruleFiles.length) progress(`Using the rules in ${ruleFiles.join(", ")} from ${pr.baseRef}`);
  if (ws.teamFilesLate) progress(`Couldn't read the repository's instruction and rule files from ${pr.baseRef} in time, so this review runs without them`);
  if (ws.droppedRules) progress(`Left out ${ws.droppedRules} of the repository's rules for this change: over the limit of ${MAX_REPO_RULES} rules or 30,000 characters`);
  if (ws.unreadRules.length) progress(`Found no rules to use in ${ws.unreadRules.slice(0, 10).join(", ")}${ws.unreadRules.length > 10 ? ` and ${ws.unreadRules.length - 10} more` : ""}: empty, too large, a link out of the repository, a Copilot file without applyTo or kept out of code review, past the limit of 100 rule files, or unreadable`);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const log = (step: string) => join(cacheDir(), "logs", `${pr.owner}-${pr.repo}-${pr.number}-${stamp}-${step}.log`);
  let checksRun: ChecksRun | null = null;

  try {
    const input: PromptInput = {
      pr,
      mergeBase: ws.mergeBase,
      headSha: ws.headSha,
      diffStat: ws.diffStat,
      diff: ws.diff,
      diffTruncated: ws.diffTruncated,
      previous: opts.previous,
      ...(opts.round ? { round: opts.round } : {}),
      ...(opts.teamAnswers?.length ? { teamAnswers: opts.teamAnswers } : {}),
      memories: memoriesFor(opts.memories, ws.changedFiles.map((f) => f.path), pr.number),
      // Matched against every path the pull request touches, exactly as git has it.
      skills: teamSkills,
      conventions: ws.conventions,
      // Only when it is the commit under review: an older job commit is part of the diff like any other.
      ...(opts.jobCommit && opts.jobCommit.sha === ws.headSha ? { jobCommit: opts.jobCommit } : {}),
      // The dashboard's rules, then the ones written in the repository.
      rules: [...(opts.rules ?? []), ...ws.rules].filter((r) => r.kind === "rule" && ruleApplies(r, ws.touchedPaths)).slice(0, MAX_RULES),
    };

    // A later round reviews only what changed since the latest review, when that review's commit is still
    // part of this branch. Earlier rounds read the rest: reading it all again took a large pull request 25
    // minutes a push, and found "new" problems in code nobody had touched.
    let followUp: { since: string; focus: Set<string>; carried: Finding[] } | null = null;
    if (opts.followUp) {
      const { since } = opts.followUp;
      // Moved to another line, as when the pull request moved to another base branch, the diff now holds code
      // no review read. Merging the base branch in only moves it forward.
      const sameLine = !opts.followUp.base || (await movedForward(ws.dir, opts.followUp.base, ws.mergeBase));
      const sinceThen = sameLine ? await changedSince(ws.dir, since, ws.headSha) : null;
      const changed = sinceThen && !(await undoneSince(ws.dir, ws.mergeBase, since, sinceThen, ws.touchedPaths)) ? sinceThen : null;
      const plan = changed && planFollowUp(changed, ws.changedFiles.map((f) => f.path), opts.previous ?? [], opts.followUp.open, opts.round ?? 1, Boolean(opts.teamAnswers?.length));
      const narrowed = plan && (await focusedDiff(ws.dir, ws.mergeBase, ws.headSha, plan.focus));
      if (plan && narrowed) {
        followUp = { since, focus: new Set(plan.focus), carried: plan.carried };
        input.previous = plan.recheck;
        input.diff = narrowed.diff;
        input.diffStat = narrowed.stat;
        input.diffTruncated = narrowed.diff.length > MAX_INLINE_DIFF;
        input.followUp = {
          since,
          files: plan.focus,
          carried: plan.carried.map((c) => ({ title: c.title, file: c.file, line: c.line, class: c.class, severity: c.severity, holds: c.tier !== "hardening" })),
        };
        const n = plan.focus.length;
        progress(
          `Reviewing ${n ? `the ${n} file${n === 1 ? "" : "s"}` : "no files: none of the pull request's files"} changed since the latest review at ${since.slice(0, 7)}${plan.carried.length ? `, and keeping ${plan.carried.length} earlier finding${plan.carried.length === 1 ? "" : "s"} in files that didn't change` : ""}`,
        );
      } else {
        const why = !sameLine
          ? "the pull request's base moved to another line since then, as when it moves to another base branch"
          : !sinceThen
            ? "git couldn't tell what changed since then, most likely after a force-push"
            : !changed
              ? "a push since then put a file back to its base version or deleted it"
              : "git couldn't narrow the diff to what changed";
        progress(`This round reviews the whole pull request: ${why} (latest review at ${since.slice(0, 7)})`);
      }
    }

    // Step 1: hunters, one per area, in parallel. One failing doesn't sink the review.
    const addedAll = ws.changedFiles.filter((f) => f.added > 0).map((f) => f.path);
    const addedTo = followUp ? addedAll.filter((p) => followUp!.focus.has(p)) : addedAll;
    // Nothing of the pull request changed since the latest review, as for a comment that starts a round:
    // there is nothing to hunt in, and the checker reads the earlier findings again.
    const focuses = followUp && !followUp.focus.size ? [] : focusesFor(addedTo);
    let unread: NotRead[] = [];
    // Every reviewer, not only the supply one: a comment trigger reads as an access problem too. From all of the
    // pull request's files, also in a later round: the checker still reads earlier findings in a workflow, and
    // the summary still says which actions' code nobody could read.
    if (usesMergelight(ws.dir, addedAll)) {
      input.mergelightAction = true;
      // Whether each version it runs is a release, so a reviewer neither doubts a real one nor misses a fake.
      const pins = mergelightPins(ws.dir, addedAll, await (opts.mergelightReleases ?? mergelightReleases)());
      if (pins.length) input.mergelightPins = pins;
    }
    if (focusesFor(addedAll).includes("supply")) {
      const uses = actionsUsedBy(ws.dir, addedAll);
      if (uses.length) progress("Reading the source of the actions these workflows use");
      input.actionSources = await fetchActionSources(uses);
      unread = notRead(input.actionSources);
    }
    // Who checks is known before the hunt, so the first reviewer that answers can name both models.
    // Antigravity checks its own findings unless told otherwise: nothing says another AI here has a login.
    const verifyWith = opts.verifyWith ?? (provider === "antigravity" ? "antigravity" : provider === "claude" || (await claudeAvailable()) ? "claude" : "codex");
    // The reviewer's model only carries over to the same AI: a Claude model name means nothing to Codex.
    const verifyModel = verifyWith === "claude" ? (opts.verifyModel ?? "opus") : (opts.verifyModel ?? (provider === verifyWith ? opts.model : undefined));
    let named = false;
    const nameModels = (reviewerModel: string | null) => {
      if (named) return;
      named = true;
      // The same tool with no model of its own, or an alias of the one that answered ("opus" for
      // "claude-opus-5-5"), is the same model: the comment mustn't say a second one checks.
      const sameModel =
        verifyWith === provider && (!verifyModel || verifyModel === reviewerModel || (!/\d/.test(verifyModel) && (reviewerModel ?? "").includes(verifyModel)));
      opts.onModels?.({
        reviewer: { name: provider, model: reviewerModel },
        checker: { name: verifyWith, model: sameModel ? reviewerModel : (verifyModel ?? null) },
      });
    };
    let done = 0;
    // No reviewer runs, so the live comment names only the checker.
    if (!focuses.length) opts.onModels?.({ reviewer: { name: verifyWith, model: verifyModel ?? null }, checker: { name: verifyWith, model: verifyModel ?? null } });
    else progress(`Hunting for problems (0 of ${focuses.length} areas done)`);
    const hunts = await Promise.allSettled(
      focuses.map(async (focus) => {
        const result = await runModel(provider, {
          cwd: ws.dir,
          prompt: buildHunterPrompt(forProvider(ws.dir, input, provider), focus),
          schema: candidateSchema,
          model: hunterModel,
          effort,
          logFile: log(`hunt-${focus}`),
        });
        done++;
        nameModels(result.model ?? hunterModel ?? null);
        progress(`Hunting for problems (${done} of ${focuses.length} areas done)`);
        return { focus, candidates: (result.output as { candidates: Candidate[] }).candidates, model: result.model };
      }),
    );
    const failed: string[] = focuses.filter((_, i) => hunts[i]!.status === "rejected");
    if (focuses.length && failed.length === focuses.length) {
      const reasons = hunts.map((h) => (h as PromiseRejectedResult).reason);
      throw reasons.find((r) => r instanceof LoginError) ?? reasons.find((r) => r instanceof LimitError) ?? reasons[0];
    }
    const found: (Candidate & { focus: string })[] = hunts.flatMap((h) =>
      h.status === "fulfilled" ? h.value.candidates.map((c) => ({ ...c, focus: h.value.focus as string })) : [],
    );

    // Step 1b: sweep changed files no hunter reported anything in.
    const covered = new Set(found.map((c) => normalizePath(c.file)));
    const uncovered = ws.changedFiles
      .filter((f) => f.added > 0 && !covered.has(f.path) && !SKIP_SWEEP.test(f.path) && (!followUp || followUp.focus.has(f.path)))
      .sort((a, b) => b.added - a.added)
      .slice(0, SWEEP_CHUNK * SWEEP_MAX_RUNS)
      .map((f) => f.path);
    if (uncovered.length) {
      const chunks: string[][] = [];
      for (let i = 0; i < uncovered.length; i += SWEEP_CHUNK) chunks.push(uncovered.slice(i, i + SWEEP_CHUNK));
      progress(`Sweeping ${uncovered.length} file${uncovered.length === 1 ? "" : "s"} the hunters didn't mention`);
      const sweeps = await Promise.allSettled(
        chunks.map((files, i) =>
          runModel(provider, {
            cwd: ws.dir,
            prompt: buildSweepPrompt(forProvider(ws.dir, input, provider), files),
            schema: candidateSchema,
            model: hunterModel,
            effort,
            logFile: log(`sweep-${i + 1}`),
          }),
        ),
      );
      sweeps.forEach((s, i) => {
        if (s.status === "fulfilled") {
          for (const c of (s.value.output as { candidates: Candidate[] }).candidates) found.push({ ...c, focus: "sweep" });
        } else {
          failed.push(`sweep-${i + 1}`);
        }
      });
    }

    // The team's own checks run next to the verifier. They never fail the review and never hold it up
    // for long: each ends as an answer or as an error of its own.
    const teamChecks = opts.checks?.length
      ? startTeamChecks(
          opts.checks,
          ws.touchedPaths,
          async (check, files) =>
            (
              await runModel(provider, {
                cwd: ws.dir,
                prompt: buildCheckPrompt({ ...input, tooling: TOOLING[provider], fileTools: TOOLING[provider] === "files" ? FILE_TOOLS[provider] : undefined }, check, files, await checkDiff(ws.dir, ws.mergeBase, ws.headSha, files)),
                schema: checkSchema,
                model: hunterModel,
                effort,
                logFile: log(`check-${check.id}`),
                timeoutMs: CHECK_TIMEOUT_MS,
                projectDocs: false,
              })
            ).output,
          progress,
        )
      : null;
    checksRun = teamChecks;

    // Step 1c: one more run reads the changes together, for problems that only show when two of them meet.
    // Each hunter reads one area and the sweep a few files, so such a problem slipped past all of them: in
    // the planted-bug eval, bugs made of two changes held the merge in 69% of reviews against 92% for bugs
    // in one place, and almost every miss was never reported, so the checker never saw it. What it finds
    // goes to the checker like any other candidate. With no hunter run there is nothing to put together.
    // Off unless asked for: over 20 reviews of the same planted bugs, it reported only bugs a hunter or the
    // sweep had also reported (0 of 80 found by it alone), and two-part bugs held the merge in 71% of
    // reviews against 69% without it, for about 24% more tokens. Nearly every miss was never reported by
    // anyone, so the gap is finding the bug, not joining two reported halves.
    if (opts.reconcile === true && focuses.length) {
      progress("Checking how the changes work together");
      try {
        const result = await runModel(provider, {
          cwd: ws.dir,
          prompt: buildReconcilePrompt(forProvider(ws.dir, input, provider), found),
          schema: candidateSchema,
          model: hunterModel,
          effort,
          logFile: log("reconcile"),
        });
        for (const c of (result.output as { candidates: Candidate[] }).candidates) found.push({ ...c, focus: "reconcile" });
      } catch (err) {
        // Like a failed hunter: the review goes on without it, and the next round reads the whole pull
        // request again. A login or usage limit that also stops the checker ends the review there.
        failed.push("reconcile");
        progress(`Couldn't check how the changes work together, so the review goes on without it: ${(err instanceof Error ? err.message : String(err)).slice(0, 300)}`);
      }
    }

    // Step 2: the verifier tries to disprove each candidate and sorts the rest.
    // Opus checks better than Codex: in the eval it posted a third less and kept the same finds.
    if (!opts.verifyWith && verifyWith === "codex") progress("Claude Code isn't installed, so Codex checks the findings");
    progress(`Checking ${found.length} candidate${found.length === 1 ? "" : "s"}${verifyWith === "codex" ? "" : ` with ${PROVIDER_LABEL[verifyWith]}`}`);
    const servedModelSoFar = () => {
      const first = hunts.find((h) => h.status === "fulfilled");
      return first?.status === "fulfilled" ? first.value.model : null;
    };
    const verifyWithAi = (ai: ProviderName, model: string | undefined) =>
      verifyCandidates(ws.dir, input, found, {
        provider: ai,
        round: opts.round,
        model,
        effort,
        logFile: log(ai === verifyWith ? "verify" : "verify-fallback"),
        ...(opts.runModel ? { runModel: opts.runModel } : {}),
        onCommand: (cmd) => progress(`Checking ${found.length} candidates: ${cmd.replace(/\s+/g, " ").slice(0, 80)}`, true),
      });
    // The other AI checking is extra: when its login doesn't work or its plan is used up, the reviewer's
    // own AI checks instead, and the summary says why. The reviewer's own failures still stop the review.
    let checkerFailed: "login-failed" | "limit" | "sandbox" | undefined;
    let verified: Awaited<ReturnType<typeof verifyCandidates>>;
    try {
      verified = await verifyWithAi(verifyWith, verifyModel);
    } catch (err) {
      if (verifyWith === provider || !(err instanceof LoginError || err instanceof LimitError || err instanceof SandboxError)) throw err;
      checkerFailed = err instanceof LimitError ? "limit" : err instanceof SandboxError ? "sandbox" : "login-failed";
      // Long enough for the reason a provider gives, such as Google's own words on a refused key (at most 400).
      progress(`${PROVIDER_LABEL[verifyWith]} couldn't check (${err.message.slice(0, 500)}), so ${PROVIDER_LABEL[provider]} checks the findings`);
      const fallbackModel = provider === "claude" ? (opts.model ?? "opus") : opts.model;
      // The live comment names the AI that checks now.
      opts.onModels?.({ reviewer: { name: provider, model: servedModelSoFar() }, checker: { name: provider, model: fallbackModel ?? null } });
      verified = await verifyWithAi(provider, fallbackModel);
    }
    const checkedBy: ProviderName = checkerFailed ? provider : verifyWith;
    // The earlier findings kept as they were go with this round's. One the checker reported again keeps its new words.
    const findings = followUp ? withCarried(verified.findings, followUp.carried, opts.round) : verified.findings;
    // Every path the pull request touches counts here, the lockfiles and generated files the reviewers skip included.
    const needsHuman = filesNeedingHuman(opts.rules, ws.touchedPaths);
    const team_checks = teamChecks ? await teamChecks.done : null;
    tokens.input += verified.usage?.input_tokens ?? 0;
    tokens.cached += verified.usage?.cached_input_tokens ?? 0;
    tokens.output += verified.usage?.output_tokens ?? 0;
    const firstHunt = hunts.find((h) => h.status === "fulfilled");
    const servedModel = firstHunt?.status === "fulfilled" ? firstHunt.value.model : null;

    return {
      schema_version: 1,
      pr: {
        owner: pr.owner,
        repo: pr.repo,
        number: pr.number,
        title: pr.title,
        url: pr.url,
        base_sha: ws.mergeBase,
        head_sha: ws.headSha,
      },
      // With nothing to hunt in, no reviewer ran: the checker did the round's work.
      provider: focuses.length ? { name: provider, model: servedModel, effort } : { name: checkedBy, model: verified.model, effort },
      verifier: { name: checkedBy, model: verified.model, effort, cost_usd: verified.cost_usd },
      ...(checkerFailed ? { checker_missed: verifyWith, checker_missed_why: checkerFailed } : {}),
      light: lightWith(findings, needsHuman),
      summary: summaryWith(verified.summary, needsHuman, opts.rulesUnread === true, opts.planEnded === true),
      ...(needsHuman.length ? { needs_human: needsHuman } : {}),
      findings,
      ...(followUp ? { follow_up: { since: followUp.since, files: followUp.focus.size, carried: findings.length - verified.findings.length } } : {}),
      ...(input.memories?.length ? { used_memories: usedMemories(input.memories, verified.rejected, found) } : {}),
      ...(team_checks?.length ? { team_checks } : {}),
      ...(unread.length ? { not_read: unread } : {}),
      ...(input.mergelightAction ? { workflow_changed: true } : {}),
      stats: {
        duration_ms: Date.now() - started,
        diff_chars: input.diff.length,
        files_changed: pr.changedFiles,
        additions: pr.additions,
        deletions: pr.deletions,
        tokens: { ...tokens },
      },
      trace: {
        candidates: found,
        rejected: verified.rejected,
        failed_hunters: failed,
      },
      created_at: new Date().toISOString(),
    };
  } finally {
    // The checkout is about to go. A check that is still waiting for its turn must not start in it.
    // What the checks answered so far goes to the caller, whether the review worked or not.
    if (checksRun) {
      (checksRun as ChecksRun).stop();
      opts.onTeamChecks?.(await (checksRun as ChecksRun).done);
    }
    if (opts.keep) progress(`Kept the checkout at ${ws.dir}`);
    else await ws.cleanup();
  }
}
