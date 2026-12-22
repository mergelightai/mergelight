// The models the dashboard offers for each AI, so nobody has to know how a name is spelled.
// Before adding one, run it on the CLI version action.yml installs (codex-version, claude-code-version),
// with a reasoning effort, since every review passes one. A model that isn't here can still be typed.

export interface KnownModel {
  /** The exact name the AI's CLI takes. */
  value: string;
  label: string;
  note: string;
}

export const KNOWN_MODELS: Record<'codex' | 'claude' | 'antigravity', KnownModel[]> = {
  codex: [
    { value: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', note: 'Most capable' },
    { value: 'gpt-6.2-astra', label: 'GPT-6.2 Astra', note: 'Earlier model for complex work' },
    { value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', note: 'Fast, for everyday work' },
    { value: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', note: 'Efficient' },
    { value: 'gpt-6-luna', label: 'GPT-6 Luna', note: 'Fast and affordable, for easier work' },
  ],
  // The short names move to newer versions when the action installs a newer Claude Code.
  claude: [
    { value: 'claude-opus-5-6', label: 'Opus 5.6', note: 'Newest Opus, stays on this version' },
    { value: 'opus', label: 'Opus', note: 'Moves to newer versions with Mergelight' },
    { value: 'sonnet', label: 'Sonnet', note: 'Faster, uses less of your plan' },
    { value: 'haiku', label: 'Haiku', note: 'Fastest, for easier work' },
    { value: 'fable', label: 'Fable', note: 'Can cost extra on some plans' },
  ],
  // None: only `agy models`, signed in to your own account, says which names work.
  antigravity: [],
};

export const isKnownModel = (provider: keyof typeof KNOWN_MODELS, name: string): boolean => KNOWN_MODELS[provider].some((m) => m.value === name);
