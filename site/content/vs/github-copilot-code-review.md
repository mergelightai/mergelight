---
title: "Mergelight vs GitHub Copilot Code Review"
description: "Compare Mergelight and GitHub Copilot code review on pricing, model transparency, two-AI verification, privacy, and agent loops. Verified December 2026."
date: 2026-12-18
updated: 2026-12-18
competitor: "GitHub Copilot Code Review"
competitorUrl: "https://github.com/features/copilot"
checkedAt: 2026-12-18
sources:
  - label: "Models and Pricing for GitHub Copilot"
    url: "https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing"
  - label: "GitHub Copilot Code Review Overview"
    url: "https://docs.github.com/en/copilot/concepts/agents/code-review"
  - label: "Mergelight How a Review Works"
    url: "https://mergelight.dev/docs/how-it-works/"
  - label: "Mergelight GitHub Action Reference"
    url: "https://mergelight.dev/docs/github-action/"
  - label: "Mergelight Coding Agent & MCP Documentation"
    url: "https://mergelight.dev/docs/agents/"
---
Mergelight lets you pick your own models (Claude, Codex, or Google AI/Antigravity) and pit two AIs against each other inside GitHub Actions on the plan you already pay for. GitHub Copilot code review is native to GitHub but uses an undisclosed model billed in AI credits ($0.25 to $10+ avg/review) plus Actions minutes.

*Facts and pricing in this comparison were verified on December 18, 2026 from official GitHub and Mergelight documentation.*

## Quick Comparison

| Dimension | Mergelight | GitHub Copilot Code Review |
|---|---|---|
| **Model control** | Explicit choice of provider (`claude`, `codex`, `antigravity`), model, and reasoning effort | Model selected automatically by GitHub and not disclosed |
| **Multi-AI verification** | Two-AI mode: one AI hunts findings, a second AI verifies and drops false positives | Single-vendor review pipeline |
| **Billing model** | Free ($0) GitHub Action using your existing Claude/ChatGPT/Google AI plan (or API key); optional Light ($10/dev/mo, $0 public repos) or Pro ($20/dev/mo), excl. tax | Billed in two ways: AI credits per review (Lite avg ~$0.25, Balanced avg ~$1.50, Max avg ~$10.00) + GitHub Actions minutes |
| **Where it runs** | Your own GitHub Actions runner (read-only, zero internet access during review) | GitHub's agentic infrastructure (consumes your repository's GitHub Actions minutes) |
| **Comment cap & loop breaker** | Max 3 inline comments per review; round-4 loop breaker stops nitpick cycles | Standard PR review comments; no built-in round-4 merge-gate loop breaker |
| **Rule files & memory** | Reads `AGENTS.md`, `CLAUDE.md`, `.mergelight/rules.md` from base branch; team memory of declined findings (Light/Pro) | Reads repository custom instructions (`.github/copilot-instructions.md`) |
| **Coding agent loop** | Local MCP server (`npx @mergelight/cli init`) for Claude Code, Codex, Cursor, and Antigravity | Native GitHub UI integration and Copilot coding agent handoff |
| **License** | FSL-1.1-MIT (source-available; converts to MIT 2 years after release) | Proprietary GitHub service |

## Model Transparency and Two-AI Verification

According to GitHub's official billing documentation for Copilot code review, Copilot code review is an explicit exception to GitHub's normal model visibility: the model is selected automatically and is not disclosed, so per-token costs vary between reviews.

**Mergelight** makes the model and verification step explicit and inspectable. In your workflow or dashboard, you choose:
- `provider`: `claude`, `codex`, or `antigravity`
- `model`: your exact model choice (defaults to Opus on Claude, or Codex/Antigravity defaults)
- `effort`: `low`, `medium`, or `high`
- `verify-with`: a second provider that reads every candidate finding against the repository and disproves false positives before they are posted.

Every Mergelight summary comment ends with a footer giving the round number, the commit SHA, the duration, the AI that reviewed, and any different AI that verified, with model names and token counts when the provider reports them.

```yaml
      - uses: mergelightai/mergelight@v0
        with:
          codex-auth-json: ${{ secrets.CODEX_AUTH_JSON }}
          claude-code-oauth-token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
          provider: codex
          verify-with: claude
```

## Pricing Math: 1, 5, and 25 Developers

GitHub Copilot code review bills in two places simultaneously: **AI credits** for token consumption and **GitHub Actions minutes** for the agentic infrastructure. GitHub's published estimates for AI credit consumption per review (excluding Actions minutes and Copilot seats) are:
- **Lite:** $0.05 to $1.00 USD (approx. **$0.25** average)
- **Balanced:** $0.25 to $5.00 USD (approx. **$1.50** average)
- **Max:** $1.50 to $25.00 USD (approx. **$10.00** average)
- **Adaptive:** dynamically picks Lite, Balanced, or Max up to your configured cap.

Mergelight also runs on your repository's GitHub Actions minutes, so Actions compute is comparable. The difference is the AI bill: Mergelight uses the Claude, ChatGPT, or Google AI subscription your developers already pay for ($0 per review), with optional Light ($10/dev/mo, excl. tax; $0 for public repos) or Pro ($20/dev/mo, excl. tax) dashboard plans.

Assuming **40 review runs per developer per month** (15 to 20 PRs with ~2 to 2.5 rounds each), comparing review spend only (excluding GitHub Actions minutes, tax, and base AI/Copilot subscriptions):

| Team size (monthly reviews) | Mergelight Free (Action only) | Mergelight Light (Team dashboard) | Copilot Code Review (Balanced ~$1.50 avg) | Copilot Code Review (Max ~$10.00 avg) |
|---|---|---|---|---|
| **1 developer** (40 reviews/mo) | **$0/mo** | **$10/mo** | ~$60/mo | ~$400/mo |
| **5 developers** (200 reviews/mo) | **$0/mo** | **$50/mo** | ~$300/mo | ~$2,000/mo |
| **25 developers** (1,000 reviews/mo) | **$0/mo** | **$250/mo** | ~$1,500/mo | ~$10,000/mo |

*Note: Teams running Copilot Code Review on Lite (~$0.25 avg) would see ~$10/mo (1 dev), ~$50/mo (5 devs), and ~$250/mo (25 devs) in AI credits before Actions minutes, though Lite trades away deeper reasoning on complex diffs.*

## Security, Base-Branch Rules, and Agent Workflows

Both tools integrate tightly with GitHub pull requests, but they optimize for different developer workflows.

- **Base-branch integrity:** Mergelight reads `AGENTS.md`, `CLAUDE.md`, and `.mergelight/rules.md` exclusively from the **base branch** so a pull request cannot tamper with its own review rules. It also removes the `.agents/skills` and `.codex/skills` folders from the review's copy of the code before every review (Antigravity reviews also remove whole `.agents`, `.agent`, `.gemini`, and `.antigravity` folders) and denies network access during the review.
- **Handling findings in your own coding agent:** If your team writes code in Claude Code, Codex, Cursor, or Antigravity rather than GitHub Copilot, Mergelight's local MCP server (`npx @mergelight/cli init`) lets your agent fetch structured findings via `list_findings`, fix them locally with your own test suite, and record dispositions via `mark_finding_handled`. No agent can mark a red check green without the next CI review verifying the fix in code.
- **Native GitHub integration:** Copilot code review requires zero third-party GitHub Apps or external provider secrets. It appears natively in GitHub's Reviewers dropdown, works directly with GitHub Secret Protection AI Scan, and plugs into GitHub's Enterprise billing and cost centers.

## Choose GitHub Copilot Code Review If...

1. **Your organization is standardized on GitHub Enterprise and Copilot billing** and wants every AI charge consolidated on a single Microsoft/GitHub invoice with existing cost-center policies.
2. **You cannot add external provider logins or API keys** (Anthropic, OpenAI, or Google) due to procurement or vendor-approval constraints.
3. **You want native GitHub UI assignment and Secret Protection AI Scan** with zero workflow YAML to maintain.
4. **Your team primarily uses Copilot's coding agent** and wants tight handoffs inside GitHub without installing local CLI or MCP tools.

## Choose Mergelight If...

1. **You already pay for Claude, ChatGPT, or Google AI plans** and want predictable $0/review pricing instead of variable $0.05 to $25 per-review AI credit bills.
2. **You want explicit control over which model reviews your code** and want a second AI to adversarially verify findings before posting.
3. **You want strict noise caps** (max 3 inline comments, round-4 loop breaker, and zero style/linter nitpicks).
4. **You code in Claude Code, Codex, Cursor, or Antigravity** and want a closed-loop local MCP workflow (`npx @mergelight/cli init`).
