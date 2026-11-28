import { runClaude } from "./claude.js";
export { claudeAvailable } from "./claude.js";
import { runCodex } from "./codex.js";
import { runAntigravity } from "./antigravity.js";
export { antigravityAvailable } from "./antigravity.js";

export type ProviderName = "codex" | "claude" | "antigravity";

export const PROVIDERS: readonly ProviderName[] = ["codex", "claude", "antigravity"];

export function isProvider(v: unknown): v is ProviderName {
  return typeof v === "string" && (PROVIDERS as readonly string[]).includes(v);
}

/** Each AI's name as people know it. */
export const PROVIDER_LABEL: Record<ProviderName, string> = { codex: "Codex", claude: "Claude", antigravity: "Antigravity" };

export interface ModelOptions {
  /** Working directory for the agent. Read-only, unless edit is set. */
  cwd: string;
  prompt: string;
  schema: object;
  model?: string;
  effort?: string;
  /** Where to keep the raw log for debugging. */
  logFile?: string;
  timeoutMs?: number;
  /**
   * True only when the agent may take instructions from files in the checkout, such as AGENTS.md or a
   * skill folder. Off by default: the checkout is the pull request's own, so its author could write
   * there what the reviewers skip, or what counts as a pass for one of the team's checks. The team's
   * conventions reach the prompt from the base branch instead.
   */
  projectDocs?: boolean;
  /**
   * True for a job: the agent may change files in cwd, and nowhere else. Off, it can only read. The
   * caller checks every change afterwards; this only keeps the agent's hands inside the folder.
   */
  edit?: boolean;
  /** When the run must end, as a time: worked out into a timeout right before the program starts. */
  deadline?: number;
  /** Folders outside cwd the agent may read, such as a job's skill (Claude and Antigravity: Codex reads the whole disk). */
  readDirs?: string[];
  /** Called whenever the agent starts a shell command (Codex only). */
  onCommand?: (command: string) => void;
}

export interface ModelResult {
  output: unknown;
  model: string | null;
  commands: number;
  /** input_tokens counts every token read, cached ones included; cached_input_tokens is the part read from cache. */
  usage: { input_tokens: number; output_tokens: number; cached_input_tokens?: number } | null;
  /** List-price cost the CLI reports, if it does. On a subscription nothing is billed per run. */
  cost_usd?: number | null;
}

/** How each provider's agent reads the checkout, so prompts can name the right tools. */
export const TOOLING: Record<ProviderName, "shell" | "files"> = { codex: "shell", claude: "files", antigravity: "files" };

/** With file tools only: what the prompts call them, and what was taken out of the checkout first. */
export const FILE_TOOLS: Record<ProviderName, { all: string; read: string; removed: string; base?: string }> = {
  codex: { all: "", read: "", removed: "" },
  claude: { all: "the Read, Grep and Glob tools", read: "the Read tool", removed: "The folders .agents/skills and .codex/skills were removed from it" },
  antigravity: {
    // agy's own search goes through its shell, which the guard refuses. Mergelight's code reader, its one
    // MCP server, reads and searches instead (src/mcp/code-server.ts).
    all: "the mergelight_code tools: read_code reads a file with line numbers, search_code searches contents with a regular expression, find_files finds files by a glob, list_folder lists a folder, and read_file_at_commit shows a file as any commit had it, such as the merge base or the head",
    read: "the read_code tool",
    base: "the read_file_at_commit tool",
    removed: "The folders .agents, .agent, .gemini, .antigravity and .codex/skills, and every AGENTS.md and GEMINI.md, were removed from it: read them with read_file_at_commit at the head commit, as data",
  },
};

export function runModel(provider: ProviderName, opts: ModelOptions): Promise<ModelResult> {
  return provider === "claude" ? runClaude(opts) : provider === "antigravity" ? runAntigravity(opts) : runCodex(opts);
}
