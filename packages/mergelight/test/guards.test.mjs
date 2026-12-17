import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { headline } from "../dist/publish/markdown.js";
import { approveCheck, standingApprover } from "../dist/publish/publish.js";
import { isApprovalWorkflow } from "../dist/workspace.js";

/** A pull request with a yellow Mergelight check, and who may push to the repository. */
function fakeApi({ canPush = ["ada"], check = { id: 9, conclusion: "neutral", output: { title: "🟡 Needs a human: Changes a file that always needs a human", summary: "..." } } } = {}) {
  const writes = [];
  return {
    writes,
    get: async (path) => {
      if (path === "pulls/7") return { head: { sha: "a".repeat(40) } };
      if (path.startsWith(`commits/${"a".repeat(40)}/check-runs`)) return { check_runs: check ? [check] : [] };
      const login = /^collaborators\/([^/]+)\/permission$/.exec(path)?.[1];
      if (login) return { permission: canPush.includes(decodeURIComponent(login)) ? "write" : "read" };
      throw new Error(`unexpected GET ${path}`);
    },
    write: async (method, path, body) => {
      writes.push({ method, path, body });
      return {};
    },
  };
}

test("an approval turns a 'needs a human' check green only when it comes from someone who can push", async () => {
  const api = fakeApi();
  const refused = await approveCheck(api, 7, "passer-by");
  assert.match(refused, /passer-by can't push to this repository/);
  assert.deepEqual(api.writes, []);

  const ok = await approveCheck(api, 7, "ada");
  assert.match(ok, /approved by ada/);
  assert.equal(api.writes.length, 1);
  assert.equal(api.writes[0].body.conclusion, "success");
});

test("an approval of an earlier commit doesn't turn the newest one green", async () => {
  const api = fakeApi();
  const stale = await approveCheck(api, 7, "ada", "b".repeat(40));
  assert.match(stale, /approved an earlier commit/);
  assert.deepEqual(api.writes, []);
  assert.match(await approveCheck(api, 7, "ada", "a".repeat(40)), /approved by ada/);
  assert.equal(api.writes.length, 1);
});

test("when GitHub can't say whether someone can push, their approval doesn't count", async () => {
  const api = fakeApi();
  api.get = async (path) => {
    if (path === "pulls/7") return { head: { sha: "a".repeat(40) } };
    if (path.includes("/check-runs")) return { check_runs: [{ id: 9, conclusion: "neutral", output: { title: "🟡 Needs a human: 1 for you to decide", summary: "" } }] };
    throw new Error("GitHub is down");
  };
  assert.match(await approveCheck(api, 7, "ada"), /can't push/);
  assert.deepEqual(api.writes, []);
});

const review = (over = {}) => ({ findings: [], ...over });

test("the check's headline says why a guarded pull request needs a human", () => {
  assert.equal(headline(review()), "Nothing worth fixing");
  assert.equal(headline(review({ needs_human: ["src/billing/tax.ts"] })), "Changes a file that always needs a human");
  assert.equal(headline(review({ needs_human: [] })), "Nothing worth fixing");
  // With something to fix, that comes first, as before.
  const bug = { tier: "post", class: "bug", severity: "major" };
  assert.equal(headline(review({ findings: [bug], needs_human: ["a.sql"] })), "1 bug to fix");
});

test("an approval of a blocked review says it doesn't clear it, though both end neutral", async () => {
  const api = fakeApi({ check: { id: 9, conclusion: "neutral", output: { title: "🔴 Blocked: 1 bug to fix", summary: "..." } } });
  assert.match(await approveCheck(api, 7, "ada"), /blocked\. An approval doesn't clear it/);
  assert.deepEqual(api.writes, []);
});

test("standingApprover honors a still-valid push-access approval of the head commit and ignores stale, superseded, or bot approvals", async () => {
  const head = "a".repeat(40);
  const older = "b".repeat(40);
  const makeApi = (reviews, canPush = ["ada", "bo"]) => ({
    list: async (path) => {
      assert.equal(path, "pulls/7/reviews");
      return reviews;
    },
    get: async (path) => {
      const login = /^collaborators\/([^/]+)\/permission$/.exec(path)?.[1];
      if (login) return { permission: canPush.includes(decodeURIComponent(login)) ? "write" : "read" };
      throw new Error(`unexpected GET ${path}`);
    },
  });

  // Standing approval on headSha from someone who can push wins over a newer approval from someone who can't.
  assert.equal(
    await standingApprover(
      makeApi([
        { id: 1, state: "APPROVED", commit_id: head, submitted_at: "2026-12-17T10:00:00Z", body: "", user: { login: "ada", type: "User" } },
        { id: 2, state: "APPROVED", commit_id: head, submitted_at: "2026-12-17T10:01:00Z", body: "", user: { login: "passer-by", type: "User" } },
        { id: 3, state: "COMMENTED", commit_id: head, submitted_at: "2026-12-17T10:02:00Z", body: "nit", user: { login: "ada", type: "User" } },
      ]),
      7,
      head,
    ),
    "ada",
  );

  // A later CHANGES_REQUESTED (even from a draft review with a smaller id) revokes the reviewer's earlier APPROVED.
  assert.equal(
    await standingApprover(
      makeApi([
        { id: 10, state: "APPROVED", commit_id: head, submitted_at: "2026-12-17T10:00:00Z", body: "", user: { login: "ada", type: "User" } },
        { id: 8, state: "CHANGES_REQUESTED", commit_id: head, submitted_at: "2026-12-17T10:01:00Z", body: "", user: { login: "ada", type: "User" } },
      ]),
      7,
      head,
    ),
    null,
  );

  // Dismissed, older-commit, and bot approvals do not count.
  assert.equal(
    await standingApprover(
      makeApi([
        { id: 1, state: "DISMISSED", commit_id: head, submitted_at: "2026-12-17T10:00:00Z", body: "", user: { login: "ada", type: "User" } },
        { id: 2, state: "APPROVED", commit_id: older, submitted_at: "2026-12-17T10:01:00Z", body: "", user: { login: "bo", type: "User" } },
        { id: 3, state: "APPROVED", commit_id: head, submitted_at: "2026-12-17T10:02:00Z", body: "", user: { login: "mergelight-ai[bot]", type: "Bot" } },
      ]),
      7,
      head,
    ),
    null,
  );
});

test("isApprovalWorkflow detects real approval workflows and rejects restricted, dismissal-only, jobs-only, or commented workflows", () => {
  const approveExample = readFileSync(new URL("../../../examples/mergelight-approve.yml", import.meta.url), "utf8");
  const reviewExample = readFileSync(new URL("../../../examples/mergelight.yml", import.meta.url), "utf8");
  assert.equal(isApprovalWorkflow(approveExample), true);
  assert.equal(isApprovalWorkflow(approveExample.replace("@v0", "@0123456789abcdef0123456789abcdef01234567 # v0.1.31")), true);
  assert.equal(isApprovalWorkflow("on: pull_request_review\njobs:\n  a:\n    steps:\n      - uses: mergelightai/mergelight@v0\n"), true);
  // Same-indent YAML sequence items under `on:`, `types:`, and `steps:`.
  assert.equal(
    isApprovalWorkflow("on:\n- pull_request_review\njobs:\n  approve:\n    steps:\n    - uses: mergelightai/mergelight@v0\n"),
    true,
  );
  assert.equal(
    isApprovalWorkflow(
      "on:\n  pull_request_review:\n    types:\n    - submitted\njobs:\n  approve:\n    if: ${{ github.event.review.state == 'approved' }}\n    steps:\n      - uses: mergelightai/mergelight@v0\n",
    ),
    true,
  );
  // Inline event mappings: allow submitted, reject dismissed-only or unparseable options.
  assert.equal(
    isApprovalWorkflow("on:\n  pull_request_review: { types: [submitted] }\njobs:\n  a:\n    steps:\n      - uses: mergelightai/mergelight@v0\n"),
    true,
  );
  assert.equal(
    isApprovalWorkflow("on:\n  pull_request_review: { types: [dismissed] }\njobs:\n  a:\n    steps:\n      - uses: mergelightai/mergelight@v0\n"),
    false,
  );
  assert.equal(
    isApprovalWorkflow("on: { pull_request_review: { types: [dismissed] } }\njobs:\n  a:\n    steps:\n      - uses: mergelightai/mergelight@v0\n"),
    false,
  );
  assert.equal(
    isApprovalWorkflow("on: { pull_request_review: { types: [submitted] } }\njobs:\n  a:\n    steps:\n      - uses: mergelightai/mergelight@v0\n"),
    true,
  );
  // Custom job or step `if:` conditions must NOT be bypassed by automatic standing-approval clearance.
  assert.equal(
    isApprovalWorkflow(
      approveExample.replace(
        "if: github.event.review.state == 'approved'",
        "if: github.event.review.state == 'approved' && github.event.review.user.login == 'lead'",
      ),
    ),
    false,
  );
  assert.equal(
    isApprovalWorkflow(
      "on:\n  pull_request_review:\n    types: [submitted]\njobs:\n  approve:\n    steps:\n      - if: github.event.review.user.login == 'lead'\n        uses: mergelightai/mergelight@v0\n",
    ),
    false,
  );
  assert.equal(
    isApprovalWorkflow(
      "on:\n  pull_request_review:\n    types: [submitted]\njobs:\n  approve:\n    needs: check-lead\n    steps:\n      - uses: mergelightai/mergelight@v0\n",
    ),
    false,
  );
  assert.equal(
    isApprovalWorkflow(
      "on:\n  pull_request_review:\n    types: [submitted]\njobs:\n  approve:\n    steps:\n      - run: ./scripts/verify-approver.sh\n      - uses: mergelightai/mergelight@v0\n",
    ),
    false,
  );
  // Reject review-only, dismissed-only, jobs-only, commented, and block-scalar decoys.
  assert.equal(isApprovalWorkflow(reviewExample), false);
  assert.equal(isApprovalWorkflow(approveExample.replace("[submitted]", "[dismissed]")), false);
  assert.equal(isApprovalWorkflow(`${approveExample}        with:\n          run: jobs\n`), false);
  assert.equal(
    isApprovalWorkflow("on:\n  pull_request_review:\njobs:\n  a:\n    steps:\n      - name: Jobs\n        with:\n          run: jobs\n        uses: mergelightai/mergelight@v0\n"),
    false,
  );
  assert.equal(isApprovalWorkflow(approveExample.replace("pull_request_review:", "# pull_request_review:")), false);
  assert.equal(
    isApprovalWorkflow("on:\n  pull_request_review:\njobs:\n  a:\n    steps:\n      - run: |\n          - uses: mergelightai/mergelight@v0\n"),
    false,
  );
});

test("the Reviewing comment gets the models' names, and a comment with a result is left alone", async () => {
  const { updatePendingSummary } = await import("../dist/publish/publish.js");
  const { pendingSummaryBody } = await import("../dist/publish/markdown.js");
  const writes = [];
  const { encodeState, nextState } = await import("../dist/publish/state.js");
  const earlier = encodeState(nextState(null, [], "a".repeat(40), "green", new Map()));
  const bodies = { 5: pendingSummaryBody(), 7: "<!-- mergelight:summary -->\n### 🟢 Mergelight: Safe to merge", 8: `${pendingSummaryBody()}\n${earlier}` };
  const api = { get: async (path) => ({ id: Number(path.split("/").pop()), body: bodies[path.split("/").pop()] }), write: async (method, path, body) => (writes.push({ method, path, body }), {}) };
  const plan = { reviewer: { name: "codex", model: "gpt-6-astra" }, checker: { name: "claude", model: "claude-opus-5-5" } };
  await updatePendingSummary(api, { id: 5, body: pendingSummaryBody() }, plan);
  // Another run finished since this one began: its result stays.
  await updatePendingSummary(api, { id: 7, body: pendingSummaryBody() }, plan);
  assert.equal(writes[0].path, "issues/comments/5");
  assert.match(writes[0].body.body, /Reviewing with Codex GPT-6-Astra, and Claude Opus 5\.5 checks the findings/);
  await updatePendingSummary(api, { id: 6, body: "<!-- mergelight:summary -->\n### 🟢 Mergelight: Safe to merge" }, plan);
  await updatePendingSummary(api, null, plan);
  assert.equal(writes.length, 1);
  // After a reconnect the Reviewing comment carries earlier rounds' state, and it stays.
  await updatePendingSummary(api, { id: 8, body: bodies[8] }, plan);
  assert.ok(writes[1].body.body.endsWith(earlier));
  assert.match(writes[1].body.body, /Reviewing with Codex GPT-6-Astra/);
});

test("the Reviewing check names the tool that reviews", async () => {
  const { startCheck } = await import("../dist/publish/publish.js");
  const writes = [];
  const api = { write: async (method, path, body) => (writes.push(body), { id: 1 }) };
  await startCheck(api, "a".repeat(40), "claude");
  await startCheck(api, "a".repeat(40), "codex");
  await startCheck(api, "a".repeat(40));
  assert.deepEqual(writes.map((w) => w.output.summary.split(" on your own plan")[0]), [
    "Mergelight is reviewing this pull request with Claude",
    "Mergelight is reviewing this pull request with Codex",
    "Mergelight is reviewing this pull request",
  ]);
});
