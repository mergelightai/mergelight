// The models the dashboard offers for each AI, so nobody has to know how a name is spelled.
// Before adding one, run it on the CLI version action.yml installs (codex-version, claude-code-version, and
// the pinned agy build), with a reasoning effort, since every review passes one. A model that isn't here can still be typed.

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
  // `agy models` lists each name once per effort, such as gemini-4-carbon-medium. agy refuses such a name next to
  // another --effort, and a review always passes one, so these are the names without that ending.
  antigravity: [
    { value: 'gemini-4-neon', label: 'Gemini Neon', note: 'Google AI Pro or Ultra, or an API key' },
    { value: 'gemini-4-carbon', label: 'Gemini Carbon', note: 'Google AI Pro or Ultra, or an API key' },
    { value: 'gemini-4-hydrogen', label: 'Gemini Hydrogen', note: 'Any Google AI plan, or an API key' },
    // With a Gemini API key, agy 1.5.19 doesn't know these three and the review fails.
    { value: 'gemini-helium', label: 'Gemini Helium', note: 'Any Google AI plan, no API key' },
    { value: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: 'Google AI Pro or Ultra, no API key' },
    { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', note: 'Google AI Pro or Ultra, no API key' },
  ],
};

export const isKnownModel = (provider: keyof typeof KNOWN_MODELS, name: string): boolean => KNOWN_MODELS[provider].some((m) => m.value === name);
