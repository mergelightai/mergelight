# Mergelight GitHub Action

Reviews every pull request with your own Claude, Codex or Antigravity login and posts:

- **One summary comment**, kept up to date on every push: what the PR does, what's worth fixing, what's your call, and what was left alone on purpose.
- **Inline comments** for the few findings a senior reviewer would hold the merge for, at most 3 per review, each with how it happens, what breaks and the smallest fix. Anything else worth fixing is listed in the summary.
- **A live check** called **Mergelight**. It shows "Reviewing" while it works, then:
  - 🟢 **Safe to merge:** success.
  - 🟡 **Needs a human:** neutral, so it doesn't block the merge. Read it and decide. It turns green if someone approves the PR.
  - 🔴 **Blocked:** neutral too, so it doesn't block the merge or show a red cross. The title and the summary say what to fix first.

If the review itself can't run, for example because the login expired, the check ends neutral so it doesn't block merging, and the workflow job fails so you notice.

## Which login to use

| Login | Repositories | Cost |
|---|---|---|
| **ChatGPT login** (`codex-auth-json`) | Any | Your ChatGPT plan |
| **OpenAI API key** (`openai-api-key`) | Any | Billed per use |
| **Claude plan** (`claude-code-oauth-token`) | Any | Your Claude plan |
| **Anthropic API key** (`anthropic-api-key`) | Any | Billed per use |
| **Google AI plan, through Antigravity** (`antigravity-auth-json`) | Any | Your Google AI plan |
| **Gemini API key, through Antigravity** (`gemini-api-key`) | Any | Billed per use |

### Two AIs: one reviews, the other checks

`provider` says who reviews, and `verify-with` says who checks the findings, which drops the ones it can disprove. A value you set in the workflow always wins; teams that use the [dashboard](https://mergelight.dev/dashboard/) can also choose the reviewer, checker, models and reasoning effort under **Settings -> Review AI** for the whole org or per repository (explicit workflow inputs still take precedence). Models are picked from a list there, and **Other model** takes any other exact name. Left empty:

- **Who reviews:** Claude when the repository has a Claude login and no ChatGPT login, Antigravity when it has only an Antigravity login, and Codex otherwise.
- **Who checks:** when another AI has a login too, that AI, so two AIs look at every finding: Claude first, then Codex, then Antigravity. With one login, the reviewer checks its own findings.

When `provider: claude` is set and there's no Claude login yet, a pull request from the repository itself shows the Claude link to mergelight.dev, the same way a missing ChatGPT login shows a code.

When the checker has no login yet, a pull request from the repository itself asks to connect it, the same way as the reviewer's login: a ChatGPT code, or a Claude link to mergelight.dev. The review waits for it at most 15 minutes. If nobody connects it, or it can't be asked (a fork, Dependabot, no app to save the login, or a reviewer's ChatGPT login that couldn't be refreshed and has too little time left to wait), the reviewer checks instead and the summary says so. Only a private repository shows a ChatGPT code for the checker, since anyone who can see the pull request could enter it. Elsewhere, save a login of its own yourself, never the one your own Codex uses, as the two would use up each other's tokens: `d="$(mktemp -d)" && echo 'cli_auth_credentials_store = "file"' > "$d/config.toml" && CODEX_HOME="$d" codex login && gh secret set CODEX_AUTH_JSON --repo <owner/repo> < "$d/auth.json" && echo "Saved the ChatGPT login in <owner/repo>."; s=$?; [ -n "$d" ] && rm -rf "$d"; (exit $s)`. It keeps the login in a file, as on a Mac Codex can keep it in the keychain instead, and deletes the file once it is saved. Claude's link goes through mergelight.dev, where you sign in, so it is still shown. The summary's last line names both AIs.

No pull request can connect Antigravity: save its login as a secret yourself, as in [Antigravity](#antigravity). Without one, a review set to `provider: antigravity` is skipped and says why, and an Antigravity checker leaves the check to the reviewer.

Pull requests from forks and from Dependabot aren't reviewed, because GitHub gives their runs no secrets. On a public repository everyone can see the pull request, so the comment that connects a plan names the account that connected.

### Antigravity

Antigravity is Google's coding agent. Mergelight runs its CLI, `agy`, with your Google AI plan or a Gemini API key.

**With your Google AI plan.** Run this on your computer, with [`agy` installed](https://antigravity.google/docs/cli) and the [GitHub CLI](https://cli.github.com) logged in. It signs in to a login just for this repository, in a folder of its own, saves it as the `ANTIGRAVITY_AUTH_JSON` secret, and deletes the folder. `agy` runs in that folder too, so agent files in the folder you're in, such as a project's `.agents` settings, aren't loaded. Your own `agy` login isn't touched. Sign in when `agy` shows the link, then paste the code it asks for:

```bash
d="$(mktemp -d)" && (cd "$d" && HOME="$d" AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 agy -p "Reply with OK") && gh secret set ANTIGRAVITY_AUTH_JSON --repo <owner/repo> < "$d/.gemini/antigravity-cli/antigravity-oauth-token" && echo "Saved the Antigravity login in <owner/repo>."; s=$?; [ -n "$d" ] && rm -rf "$d"; (exit $s)
```

**With a Gemini API key,** billed per use: make one in [Google AI Studio](https://aistudio.google.com/apikey) and save it as the `GEMINI_API_KEY` secret.

Then pass the secret to the step, and set `provider: antigravity` when another AI has a login too:

```yaml
      - uses: mergelightai/mergelight@v0
        with:
          antigravity-auth-json: ${{ secrets.ANTIGRAVITY_AUTH_JSON }}
          provider: antigravity
```

- **It only reads.** `agy` has no read-only switch, so Mergelight builds one. Before `agy` starts, every `.agents`, `.agent`, `.gemini` and `.antigravity` folder and every `AGENTS.md` and `GEMINI.md` is removed from the checkout, because `agy` would follow them, and an MCP server or hook planted there could run a program. `agy` gets a home folder of its own with nothing in it but the login, runs with every command denied, and a hook of Mergelight's own lets through only the tools that read files, and only inside the checkout.
- **It still searches the code.** `agy` searches through shell commands, which stay off, because a command in the checkout could run the pull request's code next to your login. So Mergelight gives it a code reader of its own instead, as its only MCP server: read a file, search contents with a regular expression, find files, list a folder, and read a file as the base commit had it. It is plain Node, runs nothing from the checkout, and every path must end inside the checkout after following links. The team's conventions still reach the review from the base branch.
- **It runs `agy`'s default agent.** Google bills a custom agent, one picked with `--agent` or kept in `.agents/agents`, at a higher rate of your plan's limits. So Mergelight never uses one, and any a pull request brings are removed with its `.agents` folders.
- **Jobs run on Codex or Claude.** A job changes files, and `agy` has no way to keep its changes inside one folder.
- **The version is fixed:** `agy` 1.5.19, downloaded from Google and checked against its checksum, with its self-update off.

## Set it up

Go to **[mergelight.dev/setup](https://mergelight.dev/setup/)** and continue with GitHub. Everything happens in your browser, one step at a time:

1. **Pick a repo.** If it isn't listed, add it on GitHub, and the list refreshes when you come back.
2. **Add Mergelight.** Choose what it reviews: pull requests into one branch, or every pull request. With one branch, merges like `staging` into `main` are skipped, so code pushed straight to `staging` isn't reviewed. With every pull request, GitHub only runs the file on branches that have it, so other branches join once it's merged into them. The page then opens a pull request with the file, using your own sign-in in your browser. It also adds the job that turns a 🟡 check green when someone approves, and, unless the repository has an API key, a Claude login or an Antigravity login and no ChatGPT login, the job that keeps a ChatGPT login fresh, because a review that starts while another is refreshing the login can fail. It reviews itself, and you decide whether to merge. If GitHub refuses, the page offers GitHub's editor with the file filled in instead.
3. **Connect your AI,** if the repo isn't connected yet:
   - **ChatGPT plan**: the pull request shows a link and a code. Enter the code, and the review starts. First turn on "Enable device code sign-in" in your [ChatGPT security settings](https://chatgpt.com/settings/security). It's in beta, and on a workspace an admin turns it on.
   - **Claude plan**: the pull request links to the setup page. Confirm on Claude's own page, then paste the code Claude shows you into the setup page. The login lasts about a year, so there's nothing to refresh. Without the page: run `claude setup-token` on your computer, add the token to the repository's secrets as `CLAUDE_CODE_OAUTH_TOKEN`, then push a commit.
   - **Anthropic API key**: add it to the repository's secrets as `ANTHROPIC_API_KEY`, then push a commit. Anthropic bills it per use.
   - **OpenAI API key**: add it to the repository's secrets as `OPENAI_API_KEY`, then push a commit. OpenAI bills it per use.
   - **Google AI plan, through Antigravity**: no pull request can connect it, so the setup page shows the line from [Antigravity](#antigravity) to run on your computer. Then push a commit.
   - **Gemini API key**: add it to the repository's secrets as `GEMINI_API_KEY`, then push a commit. Google bills it per use.

The first review runs on that same pull request, so you can see what a review looks like. The page follows it live, but you can close the page: the review keeps running, and the result shows up on the pull request. Merge the pull request to turn on reviews for new ones.

There's no key or token to manage. The workflow's `id-token: write` permission proves which repository it runs in, and Mergelight's token server returns a short-lived token for that repository only. Your ChatGPT login stays in your own run and your repository's secret, and never goes through Mergelight.

**Prefer a terminal?** `mergelight setup owner/repo` does the same with `codex login`.

| Option | What it does |
|---|---|
| `--base <branch>` | Add the workflows to this branch. Use the branch most pull requests go to |
| `--skip-branches <a,b>` | Don't review pull requests from these branches, like `staging` into `main` |
| `--relogin` | Log in to Codex again |
| `--no-pin` | Follow `@v0` and get each release by itself, instead of pinning to the latest |
| `--yes` | Don't stop to ask whether the app is installed |

**There are two apps, so that a leak on our server can't change your code or workflows.**

- **Mergelight AI** posts comments and checks, reads code, and overwrites this repository's Actions secrets to save the refreshed Codex login. It can't read a secret's value, and it can't commit. Our server holds its private key.
- **Mergelight Setup** can commit code and workflows, read secret names and read checks. The setup page uses it with your own sign-in to open the pull request that adds or updates the file. No private key for it exists, so it can't act unless you're signed in. You don't need it if you add the files by hand.

**Versions.** The setup page defaults to `@v0`, so your workflows get each new release automatically once its canary review passes in our test repository. If you prefer new Mergelight code to run only after you merge an update, pick **Pinned commit** during setup (or run `mergelight setup owner/repo`, which pins to a release commit like `mergelightai/mergelight@<commit> # v0.1.2`). A pinned repo never changes by itself: when a newer release is out, Mergelight says so in the pull request summary, in the **Mergelight** check title once you are two or more releases behind, in your coding agent through MCP (`list_findings`), and on the dashboard. On the setup page, **Update all repos** checks every pinned repository and lets you either move the pin to the latest release or switch them to `@v0`. Nothing merges by itself. Our own Action pins the actions it uses too.

**In `examples/` or from the CLI,** `examples/` uses `@v0` and `mergelight setup owner/repo --no-pin` does the same. To get update pull requests for pinned workflows from Dependabot, add this to `.github/dependabot.yml`:

```yaml
version: 2
updates:
  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
    allow:
      - dependency-name: mergelightai/mergelight
```

**Approvals.** A 🟢 review approves the PR, like a reviewer would, when every one of your team's own checks passed: a plain approval, with no message, as the Mergelight AI app. A later review that isn't 🟢 takes the approval back. GitHub counts an approval toward a branch rule's required approvals only from someone who can push, and the Mergelight AI app can only read your code, so its approval shows with a grey check and doesn't count: where a branch rule asks for an approval, a person still gives it. Set `auto-approve: false` if you don't want Mergelight's approval at all. Mergelight then takes back its approval on each PR's next review, so dismiss its approval on PRs that are already open by hand.

**Optional: let it hold merges.** Set `yellow-blocks: true` and require the **Mergelight** check in branch protection or a ruleset. 🔴 then fails until the code changes, and 🟡 waits for an approval. Without `yellow-blocks`, both end neutral, which GitHub counts as passing.

## Set it up by hand

**1. Install the app.** [Install Mergelight AI](https://github.com/apps/mergelight-ai/installations/new) on the repository. Skip it and everything still posts, as `github-actions[bot]`, but you then need `secrets-token`: a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with **Secrets: Read and write**, or the login has to be redone by hand after about 10 days.

**2. Make a login just for CI, one for each repository.** Don't copy your own `~/.codex/auth.json`, and don't save one login in two repositories: one login used in two places breaks when either one refreshes it.

```bash
mkdir -p ~/.codex-ci && printf 'cli_auth_credentials_store = "file"\n' > ~/.codex-ci/config.toml
```

```bash
CODEX_HOME=~/.codex-ci codex login
```

Check that `~/.codex-ci/auth.json` has `"auth_mode": "chatgpt"` and a `refresh_token`.

**3. Store it as a secret,** then delete the local copy so only CI uses it:

```bash
gh secret set CODEX_AUTH_JSON --repo owner/repo < ~/.codex-ci/auth.json && rm -rf ~/.codex-ci
```

**4. Add the workflows.** Copy the three files in [`examples/`](../examples) to `.github/workflows/`:

- [`mergelight.yml`](../examples/mergelight.yml) reviews every non-draft PR from this repository, and cancels the previous automatic review when you push again. Reviews started by comments run separately.
- [`mergelight-approve.yml`](../examples/mergelight-approve.yml) turns a 🟡 check green when someone approves the PR. Skip it if you work alone: GitHub doesn't let you approve your own PR.
- [`mergelight-refresh.yml`](../examples/mergelight-refresh.yml) refreshes the login every third day and saves it at once, so reviews rarely need to.

They're separate files so a PR's merge box only shows the review, not skipped jobs.

## Rules in your repository

Write what every review should check in `.mergelight/rules.md`, or in more files in `.mergelight/rules/`. Each bullet is one rule. Front matter at the top limits a file to some paths, in the format GitHub Copilot uses:

```markdown
---
applyTo: "src/billing/**,*.sql"
---
- Money is in whole cents, never floats.
- Every refund checks the invoice status first.
```

Mergelight also checks each `.github/instructions/*.instructions.md` file as a rule, for the files its `applyTo` names. As in Copilot, a file without `applyTo` is left out, and so is one whose `excludeAgent` is `"code-review"`. Bullets inside code blocks or HTML comments are not rules. Rules are read from the base branch, so they count from the review after they are merged, and a pull request can't add or drop a rule for itself. They work next to the rules set on the dashboard, and the review log says which rule files it used. A rule from the repository can add to what the review reports or sharpen it, but it can't hide a major bug or rate one down: only a rule on the dashboard can. A review reads at most 40 rules from the repository.

## Inputs

| Input | Default | What it does |
|---|---|---|
| `codex-auth-json` | | ChatGPT login. Unset, the pull request shows a link to connect |
| `openai-api-key` | | OpenAI API key |
| `secrets-token` | | Only without the app: a token that can update secrets, to save refreshed logins |
| `auth-secret-name` | `CODEX_AUTH_JSON` | The secret the refreshed login is saved to, which must be the one `codex-auth-json` reads. It must be the repository's own, not an organization's, and the job must not use a GitHub environment, whose secret would win: such a login is never refreshed, as the new one could only be saved to this repository and would sign out every other repository that shares it. When it is due for a refresh, Codex doesn't run on it, and the review says how to save one of its own. Nor is a login refreshed, or used, when the secret was saved again after the run read it, or when GitHub can't say whose it is: the review then says to run it again. The check needs the job's `id-token: write` permission |
| `model` | Codex default | Model to review with, by its exact name: `gpt-6.2-sol` for Codex (`/model` in `codex` lists them), or `opus` or `claude-opus-5-5` for Claude. For Antigravity, a slug from `agy models` without its effort ending: `gemini-4-neon`, not `gemini-4-neon-medium`, as the review passes `effort` on its own and `agy` refuses two that differ |
| `effort` | `high` | Reasoning effort: `low`, `medium` or `high` |
| `antigravity-auth-json` | | A Google AI plan's Antigravity login. See [Antigravity](#antigravity) |
| `gemini-api-key` | | A Gemini API key for Antigravity. The plan's login is used first if both are set |
| `provider` | | Who reviews: `claude`, `codex` or `antigravity`. Empty: uses the dashboard's **Review AI** setting if configured, otherwise Claude with a Claude login and no ChatGPT login, Antigravity with only an Antigravity login, Codex otherwise |
| `verify-with` | | Who checks the findings: `claude`, `codex` or `antigravity`. Empty: uses the dashboard's **Review AI** setting if configured, otherwise another AI with a login when there is one, the reviewer otherwise. See [Two AIs](#two-ais-one-reviews-the-other-checks) |
| `verify-model` | Checker default | Model to check findings with (defaults to `opus` on Claude, or `model` when the same non-Claude AI reviews and checks) |
| `auto-approve` | `true` | When a review is 🟢 and every one of your team's own checks passed, Mergelight approves the PR like a reviewer would, and takes the approval back when a later review isn't 🟢. `false` turns that off: it never approves, and takes back an approval it gave before on each PR's next review. For PRs that are already open, dismiss Mergelight's approval by hand |
| `review-all-files` | `false` | `true` reviews every file of the PR in every round. By default the first review reads all of it, and each later one only the files that changed since the latest review, plus the code they affect. Earlier findings that don't hold the merge stay as they were while their file doesn't change |
| `yellow-blocks` | `false` | Let the check hold merges: 🟡 waits for an approval and 🔴 fails until the code changes. Your team's own checks from the dashboard follow it too: on, one that failed, couldn't tell or couldn't run holds the merge, and off, it ends neutral. A check that was skipped, because none of its files changed, never holds a merge. For teams: GitHub doesn't let you approve your own PR |
| `codex-version` | `0.166.0` | Codex CLI version |
| `token-server` | Mergelight's | Where to get an app token. Empty means always post as `github-actions[bot]` |
| `server` | `https://cloud.mergelight.dev` | Address of a [Mergelight server](../packages/server/README.md), for the dashboard. Defaults to `https://cloud.mergelight.dev`; set to `off` (or `false`) to disable all server requests. With it on, each run shows the server GitHub's signed token (repository, branch, workflow, who started it) and, only if your org turned the dashboard on, sends the review's numbers and the findings your team declined: title, file and lines, the reason, and who declined it and when. Never code |
| `github-token` | `github.token` | Posts comments and checks |

## Good to know

- **Forks and Dependabot:** GitHub gives their runs no secrets, so the example workflow skips them.
- **Whose plan:** whoever enters the login code decides whose ChatGPT plan pays for reviews, and anyone who can read the repository can see the code. So after connecting, Mergelight posts part of the account's email on the pull request. If it isn't yours, remove the `CODEX_AUTH_JSON` secret and push a commit to connect again.
- **Self-hosted Linux runners:** Codex's sandbox needs unprivileged user namespaces. On GitHub-hosted runners the Action enables them; on your own runners, allow them ahead of time (on Ubuntu 24.04: `kernel.apparmor_restrict_unprivileged_userns=0`). Without them Codex can't read the code, and the review fails instead of guessing from the diff.
- **Time:** a review takes about 2 to 15 minutes depending on the size of the PR, around 7 for a typical one.
- **Rare cases don't hold the merge:** a finding the review rates rare, or only possible in principle, is left alone in any round. The exception in the first 3 rounds is a rare problem rated major that the review says to fix, such as data that is silently lost for the users who reach it. From the 4th review of a pull request on, only problems that are likely, major bugs and major security problems hold the merge; the rest is left alone with its reason, and the summary says so. A major bug or a major security problem holds it in every round. This ends the loop where each fix of an unlikely case brings new unlikely cases in its own code.
- **Same finding, next push:** every review checks what earlier reviews found again, so a finding stays one comment even if it's worded differently or points at other lines.
- **Handled comments:** when a finding's code changed and the finding is gone, or the review drops it after someone resolved its thread, the next review edits that comment to a ✅ with the original behind a dropdown, and moves it to a Handled section in the summary. Nothing new gets posted. Reopen a thread and the comment comes back. GitHub Actions can't react to a thread being resolved, so that shows on the next push.
- **Answer in a comment:** write a top-level comment on the pull request that mentions `@mergelight-ai`, in plain words: what you fixed, and what to leave and why ("Saved workouts: not worth it, this account has none"). The review runs again and reads it as your team's answer. A fix is checked in the code; a finding you decided to leave moves to Handled, the review answers your comment with what it took from it, and your reasons are kept for later pull requests when your org uses Mergelight's server. As when you resolve a thread, a major bug that can still happen keeps counting. Only comments by people who can push count, each one is a review run on your plan, and comments on a fork's pull request start nothing. It needs the `issue_comment` trigger that the example workflows have, and GitHub runs a comment's workflow from the default branch: a repository that has Mergelight's workflow only on another branch, such as `staging`, gets no comment reviews until the workflow is on the default branch too.
- **Resolving a thread is a decision:** it tells the next review your team decided to leave that finding, and the review respects that. The one exception is a major bug that can still happen as described: it stays listed and keeps counting toward the check, so resolving a thread can't wave a real bug through. Only resolves by people with write access count.
- **Jobs:** tasks your team writes in `.mergelight/jobs`, such as translating new texts or updating docs, which the AI does on each pull request that needs them and pushes as one commit. Off unless you turn them on. See [Jobs](jobs.md).
- **Fixing findings:** your coding agent can read the findings and mark them handled through the [MCP server and skill](agents.md). No extra workflow permissions: marks are comments under your own login.
- **Resolving threads:** GitHub only lets a token resolve a thread if it may also change the code, and Mergelight's can only read it. So when a finding is fixed, Mergelight folds its comment away instead: GitHub shows "This comment was marked as resolved", with the ✅ and the original behind "Show comment". The thread itself stays open for a person to resolve. If the finding comes back, the comment unfolds. Reopening a folded thread doesn't unfold it; "Show comment" still opens it. To have threads resolved too, give the workflow `contents: write`, but know that the review then holds a token that can push code.
- **Your code:** the review runs inside your own GitHub Actions runner with your own AI login. Your code and your login are never sent to Mergelight. To post as the Mergelight AI app, a run sends GitHub's signed pass for the run to Mergelight's token server, which keeps nothing; see the [privacy policy](https://mergelight.dev/privacy/).
