# Mergelight

AI code review that runs on the Claude, ChatGPT or Google AI plan you already pay for.

Mergelight reviews every pull request with your own subscription, so there is no per-review bill. It runs in your own GitHub Actions, and your code and AI login never reach Mergelight.

```yaml
- uses: mergelightai/mergelight@v0
  with:
    claude-code-oauth-token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
```

A ChatGPT login (`codex-auth-json`) or a Google AI plan (`antigravity-auth-json`) works the same way. The full workflow, with its triggers and permissions, is [examples/mergelight.yml](examples/mergelight.yml).

- **Turn it on:** [mergelight.dev/setup](https://mergelight.dev/setup), or read the [GitHub Action guide](docs/github-action.md).
- **Handle findings in your coding agent:** `npx @mergelight/cli init`, or read [Mergelight in your coding agent](docs/agents.md).
- **The engine and CLI:** [packages/mergelight](packages/mergelight).

- Website: https://mergelight.dev
- Contact: hello@mergelight.dev

## License

Mergelight is under the [Functional Source License](https://github.com/mergelightai/mergelight/blob/main/LICENSE.md) (FSL-1.1-MIT). In plain words:

- You can use it, alone or in your company, and you can change it, fork it and share it.
- You can't offer it, or something built from it, as a commercial product or service that takes its place.
- Each version becomes MIT two years after it's released.

Changes are welcome as pull requests. See [CONTRIBUTING.md](https://github.com/mergelightai/mergelight/blob/main/CONTRIBUTING.md).
