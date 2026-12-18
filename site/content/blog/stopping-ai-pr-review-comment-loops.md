---
title: "Stopping AI PR Review Comment Loops with Two-AI Checks"
description: "Why AI PR reviewers trap small pull requests in nitpick cycles, and how Mergelight uses parallel hunters, adversarial verification, loop breakers, and MCP."
date: 2026-12-18
updated: 2026-12-18
---
AI PR review loops happen when a reviewer optimized to "find more issues" meets a coding agent optimized to "fix every comment." Mergelight breaks the loop with four concrete constraints: specialist hunters plus an adversarial verifier, a hard cap of 3 inline comments, a round-4 loop breaker, and a local MCP closed loop (`npx @mergelight/cli init`).

Every developer using AI coding agents in 2026 has watched a 20-line pull request spiral into a 400-line diff:

1. You open a clean PR.
2. A review bot posts 11 inline comments: two real edge cases, four speculative defensive checks, and five style or refactor suggestions.
3. You paste those comments into Claude Code, Codex, or Cursor and push a fix commit.
4. The review bot wakes up on the new diff, sees 80 new lines of defensive code, and posts 7 brand-new comments on the fix itself.

Repeat four times, and nobody remembers what the original PR was supposed to ship.

## Why Standard AI Reviewers Never Converge

Most AI code reviewers fail to converge for three architectural reasons:

- **Single-pass generation rewards verbosity.** When a model is prompted to review a diff without an adversarial check, it treats silence as failure. If there is no real bug, it invents a theoretical edge case or suggests a refactor.
- **Every push resets the bar.** Without round awareness, push #4 is judged with the same hair-trigger sensitivity as push #1. Rare hypotheticals keep blocking merge indefinitely.
- **Unstructured comment threads break agent handoffs.** Copy-pasting raw GitHub threads into a coding agent gives the agent zero distinction between a merge-blocking bug, a human product trade-off, and optional hardening. The agent tries to "fix" everything, expanding the diff and feeding the next review round.

## How Mergelight Breaks the Loop

Mergelight treats convergence as a first-class engineering invariant across the entire review pipeline.

### 1. Parallel Specialist Hunters, Followed by an Adversarial Verifier

Instead of one generic prompt scanning for "anything wrong," Mergelight runs parallel specialist passes over the PR:
- **Access & permissions:** who can see and do what.
- **Money & data integrity:** state corruption, billing, and race conditions.
- **Intent & correctness:** whether the code actually does what the PR claims.
- **CI & supply chain:** triggered when workflows, build files, or dependencies change.
- **Coverage pass:** reads changed files none of the specialists mentioned (excluding tests and docs).

Style, naming, formatting, linter/type-checker issues, and zero-impact refactors are explicitly out of scope.

Next comes the step that kills false positives: **the adversarial checker**. A verifier reads every candidate finding directly against the checked-out codebase and actively tries to disprove it. Anything it can show cannot happen is dropped before it ever touches GitHub. Duplicates are merged, and the survivors are rated by severity and likelihood.

Even better, you can assign a **different AI provider** to verify (`verify-with`) than the one that hunted (`provider`). For example, Codex hunts findings and Claude verifies them:

```yaml
      - uses: mergelightai/mergelight@v0
        with:
          codex-auth-json: ${{ secrets.CODEX_AUTH_JSON }}
          claude-code-oauth-token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
          provider: codex
          verify-with: claude
```

When two distinct models have to agree that a bug is real in the actual code, speculative hallucinations collapse.

### 2. Hard Cap of 3 Inline Comments + One In-Place Summary

Mergelight posts **at most 3 inline comments per review**, reserved strictly for the top findings a senior reviewer would hold a merge for. Each finding explains three things: how it happens, what breaks, and the smallest fix.

Everything else lives in **one summary comment** that edits itself in place on every push (never posting duplicate summary comments). Findings are bucketed clearly:
- **To fix:** top picks (max 3), linked to inline comments.
- **Also worth fixing:** remaining real findings worth fixing.
- **Your call:** real trade-offs that require a human decision.
- **Handled:** fixed, resolved, or declined findings (folded).
- **Left alone:** smaller hardening notes that do not hold the merge, each with why (folded).

On subsequent pushes, Mergelight runs incrementally: it reviews only the files that changed since the last review plus their affected callers, keeps stable finding IDs across rounds, and edits fixed inline comments to "✅ Handled" automatically.

### 3. The Round-4 Loop Breaker

Even with an adversarial verifier, long PRs can still accumulate low-probability edge cases across multiple fix commits. Mergelight enforces a deterministic **loop breaker** on round count:

| Review round | What holds the merge | What moves to "Left alone" |
|---|---|---|
| **Rounds 1 to 3** | Likely problems, rare major problems marked to fix, major bugs, and major security problems | Rare/theoretical non-major findings and hardening |
| **Round 4 and later** | Only **likely problems** (rated common), **major bugs**, and **major security problems** | Everything else moves to "Left alone" with its reason, and the summary notes that the loop breaker is active |

A major bug or major security problem holds the merge in every round and cannot be waved away, and so does a problem rated likely. Everything else stops churning the PR after round 3.

And by default, 🟡 **Needs a human** and 🔴 **Blocked** end as GitHub `neutral` checks, which GitHub counts as passing, so Mergelight never locks a solo developer out of merging their own PR. Teams that want hard merge gates set `yellow-blocks: "true"` **and** require the **Mergelight** check in branch protection or a ruleset. The setting alone only changes the check's result; the required check is what stops the merge. Then 🔴 fails until the code changes, and 🟡 waits for an approval. For a human approval to turn a 🟡 check green, the repository also needs the [approval workflow](https://github.com/mergelightai/mergelight/blob/main/examples/mergelight-approve.yml). The setup page adds it; teams that install by hand copy it to `.github/workflows/mergelight-approve.yml`.

### 4. The Local MCP Closed Loop (`npx @mergelight/cli init`)

The final half of the ping-pong loop happens on your laptop, when a coding agent blindly rewrites code to appease every comment.

Mergelight ships a local MCP server and skill that teach Claude Code, Codex, Cursor, and Antigravity how to handle findings with restraint. Install it once:

```bash
npx @mergelight/cli init
```

It uses your local `gh` login (zero data sent to Mergelight, zero AI tokens spent reading findings) and exposes two focused tools:

1. **`list_findings`:** Returns findings grouped by tier with explicit actions:
   - `post` / `list` -> `action: "fix"`
   - `decision` -> `action: "ask"` (the agent asks you instead of guessing a product trade-off)
   - `hardening` -> `action: "leave"` (the agent leaves it alone instead of bloating the diff)
2. **`mark_finding_handled`:** Records `fixed` (only allowed after a new commit is pushed) or `wont_fix` (with a required reason).

Crucially, **an agent cannot talk a 🔴 check green**. Marking a finding `fixed` is treated as a claim, not proof; the next CI review checks the actual code and only clears the finding if the bug is genuinely gone. If a major bug is still present, it comes back as `still_found`.

## Summary: Convergence by Design

Good code review makes a pull request safer and smaller, not larger and noisier. By separating hunting from adversarial verification, capping inline comments at 3, enforcing a round-4 loop breaker, and giving local coding agents structured `fix` / `ask` / `leave` tiers over MCP, PRs converge cleanly in one or two rounds instead of spiraling.

Try it on your next PR at [mergelight.dev/setup](https://mergelight.dev/setup) or read the [How a Review Works](https://mergelight.dev/docs/how-it-works/) and [Coding Agent MCP](https://mergelight.dev/docs/agents/) docs.
