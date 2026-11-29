import { disagreeReplyBody, heardAnswers, stillHoldsBody, type AnsweredDecision, type TeamAnswer } from "../answer.js";
import type { PriorFinding } from "../prompt.js";
import type { Review } from "../types.js";
import type { GitHub } from "./api.js";
import type { HeardReplies } from "./publish.js";

/**
 * How a person sees that Mergelight read what they wrote, once the review that read it is up:
 * 👍 when the review took it (left the finding, or found it fixed), and 👀 with a reply saying why when the
 * review kept a finding they answered. A comment that answered nothing the review could tell gets nothing.
 */
export async function acknowledgeAnswers(
  api: GitHub,
  number: number,
  input: {
    review: Pick<Review, "findings" | "trace" | "pr">;
    /** The earlier findings the verifier was given, before this review's decisions were added. */
    previous: PriorFinding[] | undefined;
    heard: HeardReplies[];
    answers: TeamAnswer[];
    /** The answer that mentioned Mergelight and started this run. It already got a full reply. */
    started: TeamAnswer | undefined;
    decided: AnsweredDecision[];
  },
  log: (line: string) => void = () => {},
): Promise<void> {
  const { review, heard, answers, started, decided } = input;
  const found = new Map(review.findings.map((f) => [f.id, f]));
  const react = (path: string, content: "+1" | "eyes") =>
    api.write("POST", `${path}/reactions`, { content }).catch((e) => log(`Couldn't react to a comment: ${(e as Error).message}`));
  let thumbs = 0;
  let replied = 0;

  // Replies in a finding's thread. A finding the review still reports was kept against what they said.
  for (const t of heard) {
    const kept = found.get(t.id);
    for (const id of t.replies) await react(`pulls/comments/${id}`, kept ? "eyes" : "+1");
    if (kept) {
      const posted = await api.write("POST", `pulls/${number}/comments/${t.commentId}/replies`, { body: stillHoldsBody(kept) }).catch((e) => (log(`Couldn't answer a thread: ${(e as Error).message}`), null));
      if (posted !== null || api.dryRun) replied++;
    } else thumbs++;
  }

  // Comments on the pull request. The verifier names the comment in each reason it took from one, and in
  // each finding it kept against one.
  const earlier = new Set((input.previous ?? []).map((p) => p.id));
  const took = heardAnswers(input.previous, review.trace.rejected);
  for (const a of answers) {
    if (!a.commentId || !a.ref) continue;
    const kept = review.findings.filter((f) => f.answered_in?.toUpperCase() === a.ref && earlier.has(f.id));
    const mine = decided.filter((d) => d.ref === a.ref);
    if (kept.length) {
      await react(`issues/comments/${a.commentId}`, "eyes");
      // The comment that started the run already got a reply that lists what still holds.
      if (a !== started) {
        const posted = await api.write("POST", `issues/${number}/comments`, { body: disagreeReplyBody(a, mine, kept, review.pr.head_sha) }).catch((e) => (log(`Couldn't answer a comment: ${(e as Error).message}`), null));
        if (posted !== null || api.dryRun) replied++;
      }
    } else if (mine.length || took.has(a.ref)) {
      await react(`issues/comments/${a.commentId}`, "+1");
      thumbs++;
    }
  }
  if (thumbs || replied) log(`Reacted to ${thumbs} repl${thumbs === 1 ? "y" : "ies"} the review took, and answered ${replied} it disagreed with.`);
}
