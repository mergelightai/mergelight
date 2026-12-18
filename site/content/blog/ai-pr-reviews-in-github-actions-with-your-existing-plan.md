---
title: "Private AI PR Reviews in GitHub Actions on Your Own Plan"
description: "Run read-only, zero-network AI pull request reviews inside your own GitHub Actions runner using your existing Claude, ChatGPT/Codex, or Google AI subscription."
date: 2026-12-18
updated: 2026-12-18
---
You can run private AI pull request reviews directly inside your own GitHub Actions runner using the Claude, ChatGPT/Codex, or Google AI (Antigravity) subscription you already pay for, with $0 per-review SaaS fees and zero source code leaving your CI runner for a third-party review vendor.

Most solo developers and small engineering teams already pay for a Claude, ChatGPT, or Google AI plan. Yet most hosted AI PR reviewers in 2026 meter reviews on top of that plan, in credits, Carrots, or usage (from $0.05 to $25 per review, depending on the tool and tier), and require granting a third-party cloud service read access to your repositories.

Running the reviewer inside GitHub Actions flips both defaults: your existing AI plan handles the inference, and your own runner keeps the repository checkout inside your GitHub security boundary.

## Why Third-Party SaaS PR Reviewers Create Two Avoidable Problems

1. **Separate review metering:** Hosted reviewers meter reviews in their own units (CodeRabbit Carrots, Greptile credits, GitHub Copilot AI credits, Cursor Bugbot usage). Depending on the provider and plan, reviews either cost extra or use up usage that your plan includes. A developer opening 15 to 20 PRs with two or three review rounds each easily triggers 40+ review runs per month.
2. **Third-party code egress:** Hosted reviewers pull your diffs and repository context into their own cloud infrastructure to index or analyze them. Self-hosting those tools usually requires an Enterprise contract (500+ seats or dedicated Kubernetes/VM clusters).

## How Zero-Network GitHub Actions Review Works

[Mergelight](https://mergelight.dev) (`mergelightai/mergelight@v0`, licensed under FSL-1.1-MIT) runs entirely inside your repository's GitHub Actions runner. Your code goes straight from the runner to Anthropic, OpenAI, or Google under your own login, and never reaches Mergelight.

Because a PR review should only inspect code and never execute untrusted pull request code next to your AI credentials, Mergelight locks down each provider CLI before the review starts:

- **Claude Code:** Starts with only three file tools (`Read`, `Grep`, `Glob`) scoped inside the checkout. Shell access, web search, web fetch, plugins, hooks, MCP servers, skills, and automatic `CLAUDE.md` loading are all disabled.
- **Codex (ChatGPT):** Runs shell commands inside a read-only sandbox with no network access and the login folder hidden. Web search, plugins, hooks, browser use, and external MCP servers are off, and checkout skill folders (`.agents/skills`, `.codex/skills`) are removed before startup.
- **Antigravity (`agy`, Google AI):** Because `agy` has no built-in read-only flag, Mergelight strips `.agents`, `.agent`, `.gemini`, `.antigravity`, `AGENTS.md`, and `GEMINI.md` from the checkout, denies all shell commands, and gives `agy` one local read-only Node MCP server restricted to paths inside the checkout.

Your team's real instruction and rule files (`AGENTS.md`, `CLAUDE.md`, `.mergelight/rules.md`) are always loaded from the **base branch**, never from the PR branch, so a pull request cannot alter its own review rules.

### Want Zero Contact With Mergelight's Servers?

By default, a Mergelight run makes two connections to Mergelight. Neither one sends your code, your diffs, or your AI login:

- **Token server** (`token-server`, default `https://api.mergelight.dev/token`): the run sends GitHub's signed OIDC pass, which names the repository, branch, commit, workflow, and who started the run. It gets back a short-lived token so comments post as the Mergelight AI app. The token server keeps nothing.
- **Dashboard server** (`server`, default `https://cloud.mergelight.dev`): a review run first shows this server the same signed pass. For an organization that has not turned the dashboard on, the server keeps nothing. Only if your organization uses the dashboard does the run also send the review's numbers and the findings your team declined.

For zero contact, set `server: off` and `token-server: ''` on the Mergelight step in every Mergelight workflow, including the approval workflow (`mergelight-approve.yml`) and the login refresh workflow (`mergelight-refresh.yml`) if you use them. Reviews then post as `github-actions[bot]`, and saving a new or refreshed ChatGPT login back to `CODEX_AUTH_JSON` needs a fine-grained `secrets-token` with "Secrets: read and write" permission.

## Step-by-Step Setup in 3 Minutes

You can configure a repository interactively at [mergelight.dev/setup](https://mergelight.dev/setup) or add the workflow directly.

### 1. Add `.github/workflows/mergelight.yml`

This workflow matches Mergelight's official `examples/mergelight.yml`. It reviews non-draft PRs on open, synchronize, reopen, ready-for-review, and base-branch changes, cancels stale runs on new pushes, and skips forks and Dependabot (which do not receive repository secrets).

```yaml
name: Mergelight

on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review, edited]
  issue_comment:
    types: [created]

permissions:
  contents: read
  pull-requests: write
  checks: write
  id-token: write

jobs:
  review:
    if: >
      (github.event_name == 'issue_comment' &&
      github.event.issue.pull_request &&
      contains(github.event.comment.body, '@mergelight-ai') &&
      github.event.comment.user.type != 'Bot') ||
      (github.event_name == 'pull_request' &&
      (github.event.action != 'edited' || github.event.changes.base) &&
      !github.event.pull_request.draft &&
      github.actor != 'dependabot[bot]' &&
      github.event.pull_request.head.repo.full_name == github.repository)
    runs-on: ubuntu-latest
    timeout-minutes: 45
    concurrency:
      group: mergelight-pr-${{ github.event.pull_request.number || github.event.issue.number }}${{ github.event_name == 'issue_comment' && format('-comment-{0}', github.event.comment.id) || '' }}
      cancel-in-progress: true
    steps:
      - uses: mergelightai/mergelight@v0
        with:
          codex-auth-json: ${{ secrets.CODEX_AUTH_JSON }}
          openai-api-key: ${{ secrets.OPENAI_API_KEY }}
          claude-code-oauth-token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          antigravity-auth-json: ${{ secrets.ANTIGRAVITY_AUTH_JSON }}
          gemini-api-key: ${{ secrets.GEMINI_API_KEY }}
```

### 2. Connect Your Existing AI Plan (or API Key)

Set whichever login matches the subscription you already pay for:

| Provider | Existing subscription secret | Pay-per-use API key alternative |
|---|---|---|
| **ChatGPT / Codex** | `CODEX_AUTH_JSON` (interactive link on first PR, or dedicated file login via `codex login`) | `OPENAI_API_KEY` |
| **Claude** | `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token` or PR setup link) | `ANTHROPIC_API_KEY` |
| **Google AI / Antigravity** | `ANTIGRAVITY_AUTH_JSON` (saved locally via `agy` and `gh secret set`) | `GEMINI_API_KEY` |

For **Google AI / Antigravity**, generate an isolated repo login without touching your personal `agy` session:

```bash
d="$(mktemp -d)" && (cd "$d" && HOME="$d" AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 agy -p "Reply with OK") && gh secret set ANTIGRAVITY_AUTH_JSON --repo <owner/repo> < "$d/.gemini/antigravity-cli/antigravity-oauth-token" && echo "Saved the Antigravity login in <owner/repo>."; s=$?; [ -n "$d" ] && rm -rf "$d"; (exit $s)
```

For **ChatGPT / Codex**, remember that a ChatGPT OAuth token refreshes every 10 days. The Mergelight AI app saves refreshed tokens back to `CODEX_AUTH_JSON` automatically; if you run without the app, pass a fine-grained `secrets-token` with "Secrets: read and write" permission.

### 3. Optional: Connect a Second AI for Adversarial Verification

If you provide secrets for two providers (for example, both `CODEX_AUTH_JSON` and `CLAUDE_CODE_OAUTH_TOKEN`), Mergelight automatically enables **two-AI mode**: one provider runs the review passes, and the second provider checks every candidate finding against the code to disprove false positives before posting. You can also pin the exact pair with `provider` and `verify-with`:

```yaml
      - uses: mergelightai/mergelight@v0
        with:
          codex-auth-json: ${{ secrets.CODEX_AUTH_JSON }}
          claude-code-oauth-token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
          provider: codex
          verify-with: claude
```

### 4. Close the Loop in Your Local Coding Agent

Once Mergelight posts its summary, inline comments (capped at 3), and check (🟢 Safe to merge, 🟡 Needs a human, or 🔴 Blocked), you do not need to copy-paste review comments back into your editor. Run once on your machine:

```bash
npx @mergelight/cli init
```

This registers the Mergelight MCP server (`npx -y @mergelight/cli mcp`) and skill in Claude Code, Codex, Cursor, and Antigravity using your local `gh` login. Ask your agent to "Handle the Mergelight findings on this PR," and it will fetch structured findings via `list_findings`, fix real bugs against your own test suite, and report dispositions via `mark_finding_handled`.

## What It Costs

- **Free ($0/month):** Unlimited repositories using the GitHub Action on your existing Claude, ChatGPT, or Google AI plan (or API keys), two-AI verification, incremental reviews, repo Markdown rules, CLI, and MCP server.
- **Light ($10/developer/month, excl. tax; $0 for public repos):** Optional team dashboard, review history, team memory of declined findings across PRs, org-wide rules, shared skills, and custom GitHub checks.
- **Pro ($20/developer/month, excl. tax):** Everything in Light plus opt-in Jobs that run Claude Code or Codex tasks by file path and push one reviewable commit.

## Next Steps

- Turn on Mergelight in a repository via [mergelight.dev/setup](https://mergelight.dev/setup) or read the [GitHub Action reference](https://mergelight.dev/docs/github-action/).
- Inspect the source code and workflow examples in [github.com/mergelightai/mergelight](https://github.com/mergelightai/mergelight).
