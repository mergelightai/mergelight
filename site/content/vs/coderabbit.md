---
title: "Mergelight vs CodeRabbit: BYO AI Plan vs Per-Review SaaS"
description: "Compare Mergelight and CodeRabbit on pricing, GitHub Actions privacy, two-AI verification, review noise, and coding agent loops. Verified December 2026."
date: 2026-12-18
updated: 2026-12-18
competitor: "CodeRabbit"
competitorUrl: "https://www.coderabbit.ai/"
checkedAt: 2026-12-18
sources:
  - label: "CodeRabbit Pricing (Essentials, Advanced, Enterprise & Carrots)"
    url: "https://www.coderabbit.ai/pricing"
  - label: "CodeRabbit Self-Hosted Overview"
    url: "https://docs.coderabbit.ai/self-hosted/overview"
  - label: "CodeRabbit Sunset of Lite and Pro Legacy Plans"
    url: "https://kb.coderabbit.ai/articles/2508018126-sunset-of-lite-and-pro-legacy-subscription-plans"
  - label: "Mergelight GitHub Action Documentation"
    url: "https://mergelight.dev/docs/github-action/"
  - label: "Mergelight Security and Data Documentation"
    url: "https://mergelight.dev/docs/security/"
  - label: "Mergelight Coding Agent & MCP Documentation"
    url: "https://mergelight.dev/docs/agents/"
---
Mergelight runs pull request reviews inside your own GitHub Actions using the Claude, ChatGPT, or Google AI plan you already pay for ($0 for the GitHub Action; $10 or $20/dev/mo optional dashboard, excl. tax). CodeRabbit is a managed cloud reviewer billed per review in Carrots ($1 to $3+ per review).

*Facts and pricing in this comparison were verified on December 18, 2026 from official documentation and pricing pages.*

## Quick Comparison

| Dimension | Mergelight | CodeRabbit |
|---|---|---|
| **Where reviews run** | Your own GitHub Actions runner | CodeRabbit cloud (self-hosted requires Enterprise with 500+ seats) |
| **Pricing model** | Free ($0) GitHub Action using your own AI plan or API key; optional Light ($10/dev/mo, $0 public repos) and Pro ($20/dev/mo), excl. tax | Usage-based Carrots (1 Carrot = $1): Essentials 1 Carrot/review, Advanced 3 Carrots/review, max base 5 Carrots/review; Enterprise custom |
| **AI providers** | Claude (plan or API key), ChatGPT/Codex (plan or API key), Google AI/Antigravity (plan or Gemini API key) | Managed by CodeRabbit |
| **Multi-AI verification** | Built-in two-AI mode: one AI hunts findings, a second AI tries to disprove them | Single vendor review pipeline |
| **Code egress** | Code stays on your runner and goes only to your chosen AI provider; never sent to Mergelight | Code and PR data sent to CodeRabbit cloud (unless Enterprise 500+ seat self-hosted) |
| **Inline comment cap & loop control** | Max 3 inline comments per review; loop breaker from round 4 onward holds merge only for likely/major bugs | Full line-by-line review comments, walkthroughs, and diagrams |
| **Git platforms** | GitHub (GitHub Actions) | GitHub, GitLab, Azure DevOps, Bitbucket |
| **Coding agent workflow** | Local MCP server + skill (`npx @mergelight/cli init`) for Claude Code, Codex, Cursor, and Antigravity | CLI, IDE integrations, one-click fixes, and cloud Coding Agent (uses Carrots) |
| **License** | Functional Source License (FSL-1.1-MIT; converts to MIT 2 years after release) | Proprietary SaaS |

## Architecture and Privacy

The core architectural split between Mergelight and CodeRabbit is where your code executes.

**Mergelight** is a GitHub Action (`mergelightai/mergelight@v0`) that runs directly on your GitHub Actions runner. During a review, the AI gets read-only access to the checkout and no internet access: Claude Code runs with `Read`, `Grep`, and `Glob` only (no shell, no web search, no web fetch); Codex runs in a read-only, network-isolated shell sandbox; and Antigravity (`agy`) runs with commands disabled behind a local read-only Node MCP reader. Your code goes straight from your runner to Anthropic, OpenAI, or Google under your own credentials. Mergelight never receives your source code or your AI login.

**CodeRabbit** runs as a hosted SaaS platform. You install the CodeRabbit app, and CodeRabbit processes diffs, linked repositories (up to 5 on Essentials, 10 on Advanced), static analysis, and PR triage inside its own cloud infrastructure. CodeRabbit does offer a self-hosted deployment option, but according to CodeRabbit's self-hosted documentation, it is restricted to Enterprise plans with 500 or more user seats.

## Pricing Math: 1, 5, and 25 Developers

In 2026, CodeRabbit sunset its legacy Lite and Pro per-seat plans in favor of usage-based Carrots (`1 Carrot = $1`). Essentials costs 1 Carrot ($1) per review (up to 25 files per increment, capped at 5 Carrots base per review), and Advanced costs 3 Carrots ($3) per review (up to 50 files per increment, adding Blast Radius, Architecture impact, and continuous security review). Add-ons like Finishing Touches and the cloud Coding Agent consume additional Carrots.

Mergelight's GitHub Action is free ($0) when you run it on the Claude, ChatGPT, or Google AI subscription your developers already pay for (or your own API keys). Paid plans are optional and cover shared team infrastructure: **Light** ($10/developer/month, excl. tax; free for public repos) adds the team dashboard, review history, team memory of declined findings, org rules, and custom GitHub checks; **Pro** ($20/developer/month, excl. tax) adds opt-in Jobs that push a commit for repeatable repo tasks.

Assuming an active developer triggers **40 review runs per month** (for example, 15 to 20 PRs with an average of 2 to 2.5 review rounds each), excluding tax and existing AI subscriptions or GitHub Actions minutes:

| Team size (monthly reviews) | Mergelight Free (Action only) | Mergelight Light (Team dashboard) | CodeRabbit Essentials ($1/review) | CodeRabbit Advanced ($3/review) |
|---|---|---|---|---|
| **1 developer** (40 reviews/mo) | **$0/mo** | **$10/mo** | ~$40/mo | ~$120/mo |
| **5 developers** (200 reviews/mo) | **$0/mo** | **$50/mo** | ~$200/mo | ~$600/mo |
| **25 developers** (1,000 reviews/mo) | **$0/mo** | **$250/mo** | ~$1,000/mo | ~$3,000/mo |

*Note: CodeRabbit's per-review cost can be higher on large PRs that span multiple 25- or 50-file increments (up to 5 Carrots base per review) or when using Carrot-billed add-ons. Mergelight runs on your existing AI plan limits (or direct API billing if you choose API keys) and your repository's GitHub Actions minutes.*

## Signal-to-Noise Ratio and Review Loops

Teams moving off noisy review bots usually cite two frustrations: too many inline comments on style or hypotheticals, and endless ping-pong rounds when a coding agent fixes one nitpick and introduces two more.

**Mergelight** addresses both structurally:
1. **Specialized hunters + adversarial verifier:** Multiple parallel passes inspect permissions, money/data integrity, intent, and CI/supply-chain changes. Then a checker reads each finding in the code and drops anything it can disprove. If you connect two providers (for example, Codex to review and Claude to verify), a second model challenges the first before anything reaches GitHub.
2. **Hard cap of 3 inline comments:** Only the top findings a senior reviewer would hold a merge for get inline comments. Everything else goes into a single in-place summary comment.
3. **Loop breaker:** From round 4 onward on a PR, only likely problems, major bugs, and major security problems hold the merge. Rare edge cases move to "Left alone" so PRs converge instead of ballooning.

**CodeRabbit** takes a broader platform approach. Beyond PR review comments, it offers semantic PR walkthroughs, visual diagrams, a prioritized PR Triage queue, Slop Detection, linter and SAST integrations, unit test generation, and agentic QA verification. If you want a full PR triage and visualization suite rather than a minimal merge gate, CodeRabbit bundles far more surface area out of the box.

## Setup and Coding Agent Loop

Setting up Mergelight takes one workflow file in `.github/workflows/mergelight.yml`:

```yaml
      - uses: mergelightai/mergelight@v0
        with:
          codex-auth-json: ${{ secrets.CODEX_AUTH_JSON }}
          claude-code-oauth-token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
```

If both secrets are present, Mergelight automatically uses one AI to review and the other to verify findings.

To handle findings locally without copy-pasting GitHub comments into your editor, run one command:

```bash
npx @mergelight/cli init
```

This installs the Mergelight MCP server (`list_findings`, `mark_finding_handled`) and skill into Claude Code, Codex, Cursor, and Antigravity using your local `gh` authentication. Your coding agent reads the structured findings, fixes them against your local test suite, and marks them handled; the next push verifies the fix in CI.

## Choose CodeRabbit If...

1. **You use GitLab, Bitbucket, or Azure DevOps.** Mergelight is built specifically for GitHub and GitHub Actions. CodeRabbit supports GitHub, GitLab, Azure DevOps, and Bitbucket out of the box.
2. **You want an all-in-one PR triage and visualization platform.** CodeRabbit's Prioritized PR Queue, semantic walkthroughs, Blast Radius maps, built-in SAST/linter integrations, and cloud Coding Agent go beyond code review into PR management.
3. **You do not want to manage GitHub Actions workflows or AI subscription tokens.** CodeRabbit is a turnkey SaaS app with zero CI minutes consumed and zero provider credentials to rotate.
4. **You are a 500+ seat enterprise that wants vendor-supported self-hosting with SLAs.** CodeRabbit Enterprise supports self-hosted deployments on GitHub Enterprise Server, GitLab Self-Managed, and Bitbucket Data Center.

## Choose Mergelight If...

1. **You already pay for Claude, ChatGPT, or Google AI plans** and do not want a second per-review bill in Carrots on top of your existing subscriptions.
2. **Your code cannot leave your GitHub Actions runner for a third-party review SaaS**, and you are not a 500-seat enterprise buying custom self-hosted contracts.
3. **You want two-AI adversarial verification** (e.g., Codex reviews, Claude verifies) and a strict 3-comment cap with a round-4 loop breaker.
4. **You fix PR findings in Claude Code, Codex, Cursor, or Antigravity** and want a local, zero-cost MCP closed loop (`npx @mergelight/cli init`) that uses your own tests.
