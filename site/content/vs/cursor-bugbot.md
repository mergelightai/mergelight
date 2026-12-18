---
title: "Mergelight vs Cursor Bugbot: Multi-AI CI Review vs Bugbot"
description: "Compare Mergelight and Cursor Bugbot on pricing, provider lock-in, GitHub Actions privacy, PR size limits, and multi-agent MCP workflows. Verified Dec 2026."
date: 2026-12-18
updated: 2026-12-18
competitor: "Cursor Bugbot"
competitorUrl: "https://cursor.com/bugbot"
checkedAt: 2026-12-18
sources:
  - label: "Updates to Bugbot for Teams and Individuals"
    url: "https://cursor.com/blog/may-2026-bugbot-changes"
  - label: "Cursor Bugbot Product Page"
    url: "https://cursor.com/bugbot"
  - label: "Cursor Bugbot Documentation"
    url: "https://cursor.com/docs/bugbot"
  - label: "Mergelight GitHub Action Documentation"
    url: "https://mergelight.dev/docs/github-action/"
  - label: "Mergelight Coding Agent & MCP Documentation"
    url: "https://mergelight.dev/docs/agents/"
---
Mergelight runs provider-agnostic PR reviews (Claude, Codex, or Google AI/Antigravity) inside your own GitHub Actions on the AI plan you already pay for, with a local MCP loop for any coding agent. Cursor Bugbot is a managed cloud reviewer billed per run (~$1.00 to $1.50 average) built around Cursor's ecosystem.

*Facts and pricing in this comparison were verified on December 18, 2026 from Cursor and Mergelight documentation.*

## Quick Comparison

| Dimension | Mergelight | Cursor Bugbot |
|---|---|---|
| **Where reviews run** | Your own GitHub Actions runner (read-only, no internet access during review) | Cursor's managed cloud infrastructure |
| **Pricing model** | Free ($0) GitHub Action on your existing Claude/ChatGPT/Google AI plan (or API key); optional Light ($10/dev/mo, $0 public repos) or Pro ($20/dev/mo), excl. tax | Usage-based (replaced legacy $40/seat/mo in May/June 2026): avg ~$1.00 to $1.50 per run (higher on high effort); Autofix billed via Cloud Agent credits |
| **AI providers** | Choose Claude, Codex, or Antigravity; pair any two for adversarial verification | Managed by Cursor |
| **Coding agent ecosystem** | Works natively with Claude Code, Codex, Cursor, and Antigravity via local MCP (`npx @mergelight/cli init`) | Tightly integrated with Cursor desktop ("Fix in Cursor") and web ("Fix in Web") + Cloud Agent Autofix |
| **MCP availability** | Included on Free, Light, and Pro (`npx @mergelight/cli init`) | MCP support for Bugbot is restricted to Team and Enterprise plans |
| **PR size & bot-PR caps** | Reviews full PR on round 1 and incremental diffs on later rounds; no artificial PR size skip | Skips PRs over its default review-size limit; caps reviews on bot-authored PRs per team |
| **Git platforms** | GitHub | GitHub (incl. GHES), GitLab, Bitbucket, Azure DevOps, Origin |
| **License** | FSL-1.1-MIT (source-available; converts to MIT 2 years after release) | Proprietary SaaS |

## Ecosystem Lock-In vs Provider-Agnostic CI

Cursor Bugbot earned a strong reputation for high-signal bug detection (Cursor reports ~70% to 80% of flagged bugs are resolved before merge) and frictionless one-click "Fix in Cursor" links. If your entire team lives inside Cursor and wants cloud Autofix, Bugbot feels native.

The friction shows up when teams mix tools (for example, some engineers use Claude Code, some use Codex, and some use Cursor) or want full control over where code is processed:
- **Execution boundary:** Bugbot runs in Cursor's cloud and connects to your Git host via the Cursor Dashboard. Mergelight runs strictly inside your own GitHub Actions runner; your source code never reaches Mergelight, and the reviewer has no internet access beyond your chosen AI provider.
- **MCP access:** Bugbot's MCP integration is gated to Team and Enterprise plans. Mergelight's local MCP server and skill (`npx @mergelight/cli init`) are free on every tier and configure Claude Code, Codex, Cursor, and Antigravity in one command.
- **PR limits:** Bugbot skips pull requests that exceed its default review-size limit (asking you to split the PR) and caps reviews on bot-authored PRs per team. Mergelight reviews the full PR on round 1, switches to incremental changed-file + caller reviews on subsequent pushes, and lets you configure `review-all-files` when needed.

## Pricing Math: 1, 5, and 25 Developers

In May 2026, Cursor announced Bugbot's transition from $40/seat/month to purely usage-based billing (starting at renewals after June 8, 2026): Individuals bill from included usage, and Teams bill from on-demand spend. Cursor states the average Bugbot run costs **$1.00 to $1.50** at default effort, with higher usage for high-effort reviews (which find ~35% more bugs) and separate Cloud Agent credits for Autofix.

Mergelight's GitHub Action is **$0** when running on your existing Claude, ChatGPT, or Google AI plan (or your own API keys), with optional Light ($10/dev/mo, excl. tax; $0 for public repos) and Pro ($20/dev/mo, excl. tax) plans for team memory, org rules, custom checks, and Jobs.

Assuming **40 review runs per developer per month** (using the $1.25 midpoint of Cursor's published $1.00 to $1.50 average per run, excluding tax, GitHub Actions minutes, and base AI/Cursor subscriptions):

| Team size (monthly reviews) | Mergelight Free (Action only) | Mergelight Light (Team dashboard) | Cursor Bugbot (~$1.25 avg/run) | Cursor Bugbot High-Effort (est. ~$2.00+/run) |
|---|---|---|---|---|
| **1 developer** (40 reviews/mo) | **$0/mo** | **$10/mo** | ~$50/mo (from included/on-demand usage) | ~$80+/mo |
| **5 developers** (200 reviews/mo) | **$0/mo** | **$50/mo** | ~$250/mo | ~$400+/mo |
| **25 developers** (1,000 reviews/mo) | **$0/mo** | **$250/mo** | ~$1,250/mo | ~$2,000+/mo |

## High-Signal Review: Two-AI Verifier vs Single-Vendor Tuning

Both Mergelight and Bugbot explicitly optimize for high signal and low noise rather than style nitpicking:
- **Cursor Bugbot** reads existing PR comments to avoid duplicate suggestions, learns from custom rules, and offers configurable effort levels so teams can trade higher per-run spend for deeper analysis.
- **Mergelight** runs parallel specialist passes and then hands every candidate finding to an adversarial verifier (optionally a second AI provider, such as Claude verifying Codex). It caps inline comments at 3 per review and triggers a loop breaker from round 4 onward so only likely or major bugs hold the merge.

```bash
# Install Mergelight's MCP server and skill into Cursor, Claude Code, Codex, and Antigravity
npx @mergelight/cli init
```

Once installed, asking Cursor (or Claude Code / Codex / Antigravity) to "Handle the Mergelight findings on this PR" calls `list_findings`, fixes real bugs locally against your test suite, and records handled findings via `mark_finding_handled`.

## Choose Cursor Bugbot If...

1. **Your entire team uses Cursor** and wants one-click "Fix in Cursor" / "Fix in Web" links and managed Cloud Agent Autofix with zero GitHub Actions YAML.
2. **You host repositories on GitLab, Bitbucket, Azure DevOps, or Origin.** Bugbot supports all of those alongside GitHub; Mergelight is GitHub-only.
3. **You want turnkey cloud reviews without maintaining AI provider secrets** or consuming GitHub Actions runner minutes.
4. **You want a single vendor bill inside Cursor** and are comfortable paying ~$1.00 to $1.50 per run from on-demand spend.

## Choose Mergelight If...

1. **Your team uses mixed coding agents** (Claude Code, Codex, Cursor, Antigravity) and wants a free, local MCP closed loop (`npx @mergelight/cli init`) that works identically across all four.
2. **You already pay for Claude, ChatGPT, or Google AI subscriptions** and want $0/review pricing instead of ~$1.00 to $1.50+ per run.
3. **You want reviews to stay strictly inside your own GitHub Actions runner** with zero code sent to a third-party review SaaS.
4. **You want explicit two-AI adversarial verification** (one model reviews, a second model tries to disprove false positives) and source-available FSL-1.1-MIT code.
