// Org-wide and per-repository AI settings: who reviews pull requests, who checks findings,
// optional specific models, and reasoning effort. Takes effect on the next review without editing workflows.
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { BrainIcon, ChevronDownIcon, PencilIcon, PlusIcon } from '@/lib/icons';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { SignedOut, type AiEffort, type AiProvider, type AiSettings, type AiSettingsInput, type Org, type OrgAiConfig, type RepoAiOverride } from './api';
import { ago } from './format';
import { Choose, Confirm, Field, GlassCard, markResume, ReadOnly, TextInput, type Choice } from './kit';
import { isKnownModel, KNOWN_MODELS } from './models';

const AUTO = 'auto';

const PROVIDER_LABELS: Record<AiProvider, string> = {
  codex: 'Codex',
  claude: 'Claude',
  antigravity: 'Antigravity',
};

const REVIEWER_CHOICES: Choice[] = [
  { value: AUTO, label: 'Automatic', note: 'Follows the repository workflow and connected logins' },
  { value: 'codex', label: 'Codex', note: 'ChatGPT plan or OpenAI API key' },
  { value: 'claude', label: 'Claude', note: 'Claude plan or Anthropic API key' },
  { value: 'antigravity', label: 'Antigravity', note: 'Google AI plan or Gemini API key' },
];

const CHECKER_CHOICES: Choice[] = [
  { value: AUTO, label: 'Automatic', note: 'Uses another connected AI when available' },
  { value: 'codex', label: 'Codex' },
  { value: 'claude', label: 'Claude' },
  { value: 'antigravity', label: 'Antigravity' },
];

const EFFORT_CHOICES: Choice[] = [
  { value: AUTO, label: 'Default' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

const DEFAULT_MODEL_NOTE: Record<AiProvider, string> = {
  codex: 'Codex picks its own default',
  claude: 'opus',
  antigravity: 'Antigravity picks its own default',
};

/** Where each AI shows the exact names it takes. */
const FIND_MODEL_NAME: Record<AiProvider, string> = {
  codex: 'Type the exact name, such as gpt-6.2-sol. To see them all, run codex and type /model.',
  claude: 'Type the exact name, such as claude-opus-5-5. To see them all, run claude and type /model.',
  antigravity: 'Type a name from agy models without its effort ending: gemini-4-neon, not gemini-4-neon-high.',
};

const OTHER = 'other';

interface Draft {
  provider: string;
  model: string;
  verify_with: string;
  verify_model: string;
  effort: string;
}

interface StoredOrgDraft {
  draft: Draft;
  baseKey: string;
}

interface RepoDraft extends Draft {
  repoId: string;
  editing: boolean;
  baseKey: string;
}

const fromConfig = (c: OrgAiConfig | null | undefined): Draft => ({
  provider: c?.provider ?? AUTO,
  model: c?.model ?? '',
  verify_with: c?.verify_with ?? AUTO,
  verify_model: c?.verify_model ?? '',
  effort: c?.effort ?? AUTO,
});

const configKey = (c: Pick<OrgAiConfig, 'provider' | 'model' | 'verify_with' | 'verify_model' | 'effort'> | null | undefined): string =>
  `${c?.provider ?? ''}|${c?.model ?? ''}|${c?.verify_with ?? ''}|${c?.verify_model ?? ''}|${c?.effort ?? ''}`;

const toPayload = (repoId: number | null, d: Draft): AiSettingsInput => {
  const provider = d.provider === AUTO ? null : (d.provider as AiProvider);
  const verify_with = d.verify_with === AUTO ? null : (d.verify_with as AiProvider);
  const effort = d.effort === AUTO ? null : (d.effort as AiEffort);
  return {
    repo_id: repoId,
    provider,
    model: provider && d.model.trim() ? d.model.trim() : null,
    verify_with,
    verify_model: verify_with && d.verify_model.trim() ? d.verify_model.trim() : null,
    effort,
  };
};

function sameConfig(a: AiSettingsInput, b: OrgAiConfig | null): boolean {
  return (
    a.provider === (b?.provider ?? null) &&
    a.model === (b?.model ?? null) &&
    a.verify_with === (b?.verify_with ?? null) &&
    a.verify_model === (b?.verify_model ?? null) &&
    a.effort === (b?.effort ?? null)
  );
}

/** Reads a tab-scoped draft from sessionStorage (cleared automatically by forgetTab via the draft prefix). */
function readDraft<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function isDraft(v: unknown): v is Draft {
  if (!v || typeof v !== 'object') return false;
  const d = v as Partial<Draft>;
  return (
    typeof d.provider === 'string' &&
    typeof d.model === 'string' &&
    typeof d.verify_with === 'string' &&
    typeof d.verify_model === 'string' &&
    typeof d.effort === 'string'
  );
}

function readOrgDraft(key: string): StoredOrgDraft | null {
  const raw = readDraft<Partial<StoredOrgDraft>>(key);
  if (!raw || typeof raw.baseKey !== 'string' || !isDraft(raw.draft)) return null;
  return { draft: raw.draft, baseKey: raw.baseKey };
}

function readRepoDraft(key: string): RepoDraft | null {
  const raw = readDraft<Partial<RepoDraft>>(key);
  if (!raw || typeof raw.repoId !== 'string' || typeof raw.editing !== 'boolean' || typeof raw.baseKey !== 'string' || !isDraft(raw)) return null;
  return raw as RepoDraft;
}

function writeDraft(key: string, value: unknown | null): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Without storage a draft lives only as long as the page. */
  }
}

/** One-line summary of an org default or repo override for read-only display and override rows. */
function describeConfig(c: Pick<OrgAiConfig, 'provider' | 'model' | 'verify_with' | 'verify_model' | 'effort'>, isOverride: boolean): string {
  const parts: string[] = [];
  if (c.provider) parts.push(`Reviews with ${PROVIDER_LABELS[c.provider]}${c.model ? ` (${c.model})` : ''}`);
  if (c.verify_with) parts.push(`Checks with ${PROVIDER_LABELS[c.verify_with]}${c.verify_model ? ` (${c.verify_model})` : ''}`);
  if (c.effort) parts.push(`${c.effort} effort`);
  return parts.length ? parts.join(' · ') : isOverride ? 'Inherits org default' : 'Automatic (workflow default)';
}

/**
 * A model from the list of the AI it runs on, or one typed by hand. Give it a new key when the AI or the saved
 * settings change, so a half-typed name never carries over.
 */
function ModelField({
  label,
  provider,
  value,
  onChange,
  disabled,
  defaultNote,
  hint,
}: {
  label: string;
  provider: AiProvider | null;
  value: string;
  onChange: (next: string) => void;
  disabled: boolean;
  defaultNote: string;
  hint: string;
}) {
  // The text of "Other model" while it is typed. An empty one stays here and the draft goes back to the name it
  // started from: closing the section, reloading or saving can then never turn a chosen model into the default.
  const [typed, setTyped] = useState<string | null>(null);
  const startedFrom = useRef('');
  const other = Boolean(provider) && (typed !== null || (value !== '' && !isKnownModel(provider!, value)));
  const choices: Choice[] = provider
    ? [
        { value: AUTO, label: 'Default', note: defaultNote },
        ...KNOWN_MODELS[provider].map((m) => ({ value: m.value, label: m.label, note: `${m.value} \u00b7 ${m.note}` })),
        { value: OTHER, label: 'Other model', note: 'Type its exact name' },
      ]
    : [{ value: AUTO, label: 'Default' }];
  return (
    <div className="grid content-start gap-2">
      <Field label={label} hint={other ? undefined : hint}>
        <Choose
          label={label}
          value={other ? OTHER : value || AUTO}
          disabled={disabled || !provider}
          onChange={(v) => {
            // "Other model" starts from the name picked until now. Only "Default" clears a model.
            if (v !== OTHER) {
              setTyped(null);
              onChange(v === AUTO ? '' : v);
            } else if (!other) {
              startedFrom.current = value;
              setTyped(value);
            }
          }}
          choices={choices}
          placeholder="Default"
        />
      </Field>
      {other && provider && (
        <>
          <TextInput
            aria-label={`${label} name`}
            value={typed ?? value}
            maxLength={100}
            disabled={disabled}
            // Holds the save while the name is empty, and says why.
            required
            pattern=".*\S.*"
            title="Type a model name, or pick Default"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => {
              // A name that isn't listed opens this field by itself, so its first edit is where the typing starts. Not
              // when the field appears, as a reopened dialog fills in the saved name only after that.
              if (typed === null) startedFrom.current = value;
              setTyped(e.target.value);
              onChange(e.target.value.trim() ? e.target.value : startedFrom.current);
            }}
            placeholder="Exact model name"
            className="font-mono text-[13px]"
          />
          <span className="text-xs leading-relaxed text-ink-4">{FIND_MODEL_NAME[provider]}</span>
        </>
      )}
    </div>
  );
}

function AiFields({
  draft,
  baseKey,
  onChange,
  disabled,
  scope,
  inheritedOrg,
}: {
  draft: Draft;
  /** The saved settings the draft started from. */
  baseKey: string;
  onChange: (next: Draft) => void;
  disabled: boolean;
  scope: 'org' | 'repo';
  inheritedOrg?: OrgAiConfig | null;
}) {
  const revProvider = draft.provider === AUTO ? null : (draft.provider as AiProvider);
  const chkProvider = draft.verify_with === AUTO ? null : (draft.verify_with as AiProvider);
  const revChoices = scope === 'repo' ? [{ value: AUTO, label: 'Org default', note: 'Inherits the org default or workflow' }, ...REVIEWER_CHOICES.slice(1)] : REVIEWER_CHOICES;
  const chkChoices = scope === 'repo' ? [{ value: AUTO, label: 'Org default', note: 'Inherits the org default or workflow' }, ...CHECKER_CHOICES.slice(1)] : CHECKER_CHOICES;
  const effChoices = scope === 'repo' ? [{ value: AUTO, label: 'Org default' }, ...EFFORT_CHOICES.slice(1)] : EFFORT_CHOICES;

  const hasModels = Boolean(draft.model.trim() || draft.verify_model.trim());
  const [modelsOpen, setModelsOpen] = useState(hasModels);
  useEffect(() => {
    if (hasModels) setModelsOpen(true);
  }, [hasModels]);

  // When the same non-Claude AI reviews and checks, review.ts reuses the reviewer model if checker model is blank.
  const inheritedRevProvider = scope === 'repo' && !revProvider ? (inheritedOrg?.provider ?? null) : null;
  const effectiveRevProvider = revProvider ?? inheritedRevProvider;
  const knownRevModel = revProvider ? draft.model.trim() : inheritedRevProvider ? (inheritedOrg?.model ?? '') : '';
  const sameNonClaude = Boolean(chkProvider && chkProvider !== 'claude' && effectiveRevProvider === chkProvider);
  const checkerDefault = !chkProvider ? '' : sameNonClaude && knownRevModel ? knownRevModel : DEFAULT_MODEL_NOTE[chkProvider];
  const checkerHint = !chkProvider
    ? 'Pick a checker AI first to set a model.'
    : sameNonClaude && knownRevModel
      ? revProvider
        ? 'Default reuses the reviewer model.'
        : 'Default reuses the inherited org reviewer model.'
      : sameNonClaude
        ? 'Default is this AI\u2019s own, or the reviewer model if one is set.'
        : chkProvider !== 'claude' && !revProvider
          ? 'Default is this AI\u2019s own, or the reviewer model if the same AI also reviews.'
          : 'Default is this AI\u2019s own model.';

  const modelSummary = [draft.model.trim(), draft.verify_model.trim()].filter(Boolean).join(' · ');

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Who reviews">
          <Choose
            label="Who reviews"
            value={draft.provider}
            onChange={(v) => onChange({ ...draft, provider: v, model: v === draft.provider ? draft.model : '' })}
            choices={revChoices.map((c) => ({ ...c, disabled }))}
            placeholder="Pick an AI"
          />
        </Field>
        <Field label="Who checks findings">
          <Choose
            label="Who checks findings"
            value={draft.verify_with}
            onChange={(v) => onChange({ ...draft, verify_with: v, verify_model: v === draft.verify_with ? draft.verify_model : '' })}
            choices={chkChoices.map((c) => ({ ...c, disabled }))}
            placeholder="Pick an AI"
          />
        </Field>
        <Field label="Reasoning effort">
          <Choose label="Reasoning effort" value={draft.effort} onChange={(v) => onChange({ ...draft, effort: v })} choices={effChoices.map((c) => ({ ...c, disabled }))} placeholder="Default" />
        </Field>
      </div>
      <div className="rounded-[10px] bg-shell hairline">
        <button
          type="button"
          aria-expanded={modelsOpen}
          onClick={() => setModelsOpen((open) => !open)}
          className="flex w-full items-center justify-between gap-3 rounded-[10px] px-3.5 py-2.5 text-left transition-colors hover:bg-white/[0.02]"
        >
          <span className="flex shrink-0 items-center gap-2 text-[13px] font-medium text-ink-2">
            Models
            <span className="font-normal text-ink-4">(optional)</span>
          </span>
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {/* No width of its own, so two long names are cut off instead of making a phone's page wider. */}
            <span className={cn('w-0 flex-1 truncate text-right text-[12.5px]', modelSummary ? 'font-mono text-ink-2' : 'text-ink-4')}>
              {modelSummary || 'Using defaults'}
            </span>
            <ChevronDownIcon className={cn('size-3.5 shrink-0 text-ink-4 transition-transform duration-150', modelsOpen && 'rotate-180')} />
          </span>
        </button>
        {modelsOpen && (
          <div className="grid gap-4 border-t border-white/[0.06] px-3.5 py-4 sm:grid-cols-2">
            <ModelField
              key={`reviewer|${draft.provider}|${baseKey}`}
              label="Reviewer model"
              provider={revProvider}
              value={draft.model}
              onChange={(model) => onChange({ ...draft, model })}
              disabled={disabled}
              defaultNote={revProvider ? DEFAULT_MODEL_NOTE[revProvider] : ''}
              hint={revProvider ? 'Default is this AI\u2019s own model.' : 'Pick a reviewer AI first to set a model.'}
            />
            <ModelField
              key={`checker|${draft.verify_with}|${baseKey}`}
              label="Checker model"
              provider={chkProvider}
              value={draft.verify_model}
              onChange={(verify_model) => onChange({ ...draft, verify_model })}
              disabled={disabled}
              defaultNote={checkerDefault}
              hint={checkerHint}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function OverrideDialog({
  orgId,
  inheritedOrg,
  open,
  onOpenChange,
  repos,
  overrides,
  editing,
  restored,
  onClearRestored,
  onSave,
}: {
  orgId: number;
  inheritedOrg: OrgAiConfig | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  repos: { id: number; name: string }[];
  overrides: RepoAiOverride[];
  editing: RepoAiOverride | null;
  restored: RepoDraft | null;
  onClearRestored: () => void;
  onSave: (input: AiSettingsInput) => Promise<boolean>;
}) {
  const draftKey = `mergelight.dashboard.draft.${orgId}.ai-repo`;
  const [repoId, setRepoId] = useState<string>(() => (editing ? String(editing.repo_id) : repos[0] ? String(repos[0].id) : ''));
  const [draft, setDraft] = useState<Draft>(() => fromConfig(editing));
  const [baseKey, setBaseKey] = useState<string>(() => configKey(editing));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wasOpen = useRef(false);

  // Initialize only when opening (or when switching which override is being edited/restored), never on unrelated re-renders.
  useEffect(() => {
    const justOpened = open && !wasOpen.current;
    wasOpen.current = open;
    if (!justOpened) return;
    if (restored && repos.some((r) => String(r.id) === restored.repoId)) {
      setRepoId(restored.repoId);
      setDraft({ provider: restored.provider, model: restored.model, verify_with: restored.verify_with, verify_model: restored.verify_model, effort: restored.effort });
      setBaseKey(restored.baseKey);
      setError(null);
      return;
    }
    const id = editing ? String(editing.repo_id) : repos.find((r) => !overrides.some((o) => o.repo_id === r.id))?.id ?? repos[0]?.id;
    const picked = id ? String(id) : '';
    setRepoId(picked);
    const existing = editing ?? overrides.find((o) => String(o.repo_id) === picked) ?? null;
    setDraft(fromConfig(existing));
    setBaseKey(configKey(existing));
    setError(null);
  }, [open, editing, restored, repos, overrides]);

  // Persist the open override form draft so an expired 15-minute session can restore it after re-sign-in.
  useEffect(() => {
    if (!open || !repoId) return;
    writeDraft(draftKey, { repoId, editing: Boolean(editing), baseKey, ...draft } satisfies RepoDraft);
  }, [open, draftKey, repoId, editing, baseKey, draft]);

  const payload = repoId ? toPayload(Number(repoId), draft) : null;
  const hasValue = Boolean(payload && (payload.provider || payload.verify_with || payload.effort));
  const currentOverride = overrides.find((o) => String(o.repo_id) === repoId) ?? null;
  const currentRepoKey = configKey(currentOverride);
  const repoConflict = Boolean(!busy && repoId && payload && !sameConfig(payload, currentOverride) && baseKey !== currentRepoKey);
  const repoChoices: Choice[] = repos.map((r) => ({ value: String(r.id), label: r.name }));

  const close = () => {
    writeDraft(draftKey, null);
    onClearRestored();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && (next ? onOpenChange(true) : close())}>
      <DialogContent className="gap-0 rounded-[14px]! bg-transparent! p-0! ring-0! shadow-none! sm:max-w-xl" showCloseButton={false}>
        <div className="rounded-[14px] shadow-[0_24px_60px_-18px_rgb(0_0_0/0.75)]">
          <form
            className="flex max-h-[calc(100svh-3rem)] flex-col overflow-hidden rounded-[14px] bg-panel shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]"
            onSubmit={(e) => {
              e.preventDefault();
              if (!payload || !hasValue || busy || repoConflict) return;
              setBusy(true);
              setError(null);
              onSave(payload)
                .then((refreshed) => {
                  close();
                  if (refreshed) toast.success('Repository AI settings saved');
                  else toast.warning('Saved, but the displayed settings could not refresh. Use Retry to reload them.');
                })
                .catch((err: unknown) => {
                  if (err instanceof SignedOut) markResume('settings#ai-repo');
                  setError(err instanceof SignedOut ? 'Your session ran out. Signing you in again: your choices are kept.' : err instanceof Error ? err.message : 'That did not work.');
                })
                .finally(() => setBusy(false));
            }}
          >
            <div className="flex items-start gap-3 border-b border-white/[0.06] px-5 py-4">
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center text-ink-3 [&_svg]:size-[18px]">
                <BrainIcon />
              </span>
              <div className="grid gap-0.5">
                <DialogTitle className="text-[15px] font-medium text-ink">{editing ? `AI settings for ${editing.repo}` : 'Override for a repository'}</DialogTitle>
                <DialogDescription className="text-[13px] leading-relaxed text-ink-3">Applies to this repository instead of the org default. Explicit workflow inputs (provider, verify-with, effort, and matching model or verify-model) still take precedence.</DialogDescription>
              </div>
            </div>
            <div className="grid gap-4 overflow-y-auto px-5 py-5">
              {repoConflict && (
                <div role="alert" className="grid gap-2.5 rounded-[8px] bg-human/[0.1] px-3.5 py-2.5 text-[13px] text-human-ink shadow-[inset_0_0_0_1px_rgb(232_186_102/0.28)]">
                  <span>
                    This repository&apos;s AI settings changed since you started this draft (now: {currentOverride ? describeConfig(currentOverride, true) : 'Inherits org default'}). Review your choices before saving, or load the latest settings.
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setDraft(fromConfig(currentOverride));
                        setBaseKey(currentRepoKey);
                        setError(null);
                      }}
                    >
                      Load latest settings
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => setBaseKey(currentRepoKey)}>
                      Keep my draft
                    </Button>
                  </div>
                </div>
              )}
              {!editing && (
                <Field label="Repository">
                  <Choose
                    label="Override repository"
                    value={repoId || null}
                    onChange={(v) => {
                      const existing = overrides.find((o) => String(o.repo_id) === v) ?? null;
                      setRepoId(v);
                      setDraft(fromConfig(existing));
                      setBaseKey(configKey(existing));
                    }}
                    choices={repoChoices}
                    placeholder="Pick a repository"
                  />
                </Field>
              )}
              <AiFields draft={draft} baseKey={`${repoId}|${baseKey}`} onChange={setDraft} disabled={busy} scope="repo" inheritedOrg={inheritedOrg} />
            </div>
            {error && <p className="mx-5 mb-4 rounded-[8px] bg-blocked/[0.1] px-3.5 py-2.5 text-[13px] text-blocked-ink shadow-[inset_0_0_0_1px_rgb(211_134_125/0.25)]">{error}</p>}
            <div className="flex items-center justify-end gap-2 border-t border-white/[0.06] bg-shell/60 px-5 py-3">
              <Button type="button" variant="outline" onClick={close} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={!hasValue || busy || repoConflict}>
                {busy ? 'Saving' : 'Save override'}
              </Button>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AiSettingsCard({
  org,
  settings,
  planEnded,
  stale,
  resume,
  onResumeHandled,
  onRetryRefresh,
  onSave,
  onRemoveOverride,
}: {
  org: Org;
  settings: AiSettings;
  planEnded: boolean;
  stale: boolean;
  resume: string | null;
  onResumeHandled: () => void;
  onRetryRefresh: () => Promise<boolean>;
  onSave: (input: AiSettingsInput) => Promise<boolean>;
  onRemoveOverride: (repoId: number) => Promise<void>;
}) {
  const orgDraftKey = `mergelight.dashboard.draft.${org.id}.ai-org`;
  const repoDraftKey = `mergelight.dashboard.draft.${org.id}.ai-repo`;
  const savedOrgKey = configKey(settings.org);
  const prevOrgKey = useRef(savedOrgKey);
  const justSavedOrg = useRef(false);

  const [initialOrg] = useState<StoredOrgDraft>(() => {
    const stored = settings.can_set_org ? readOrgDraft(orgDraftKey) : null;
    if (stored && !sameConfig(toPayload(null, stored.draft), settings.org)) return stored;
    return { draft: fromConfig(settings.org), baseKey: savedOrgKey };
  });

  const [draft, setDraft] = useState<Draft>(initialOrg.draft);
  const [draftBaseKey, setDraftBaseKey] = useState<string>(initialOrg.baseKey);
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<RepoAiOverride | null>(null);
  const [restoredRepo, setRestoredRepo] = useState<RepoDraft | null>(null);

  const payload = toPayload(null, draft);
  const dirty = !sameConfig(payload, settings.org);
  const draftConflict = settings.can_set_org && !busy && dirty && draftBaseKey !== savedOrgKey;
  const isClearing = !payload.provider && !payload.verify_with && !payload.effort;
  const adminRepos = useMemo(() => settings.repos.filter((r) => r.can_set), [settings.repos]);

  // Sync the org form only when saved org values actually change. If this owner has an unsaved draft and
  // another owner updated org settings in the meantime, keep the draft and let draftConflict warn before saving.
  useEffect(() => {
    if (prevOrgKey.current === savedOrgKey) return;
    const prevKey = prevOrgKey.current;
    prevOrgKey.current = savedOrgKey;
    const draftKeyNow = configKey(toPayload(null, draft));
    if (justSavedOrg.current || draftKeyNow === prevKey || draftKeyNow === savedOrgKey) {
      justSavedOrg.current = false;
      writeDraft(orgDraftKey, null);
      setDraft(fromConfig(settings.org));
      setDraftBaseKey(savedOrgKey);
      setError(null);
    }
  }, [savedOrgKey, orgDraftKey, settings.org, draft]);

  // Persist unsaved org edits alongside the saved settings key they started from; clear once clean.
  useEffect(() => {
    if (!settings.can_set_org) return;
    writeDraft(orgDraftKey, dirty ? ({ draft, baseKey: draftBaseKey } satisfies StoredOrgDraft) : null);
  }, [orgDraftKey, settings.can_set_org, dirty, draft, draftBaseKey]);

  // Clear retry failure banner once settings are no longer stale.
  useEffect(() => {
    if (!stale) setRetryFailed(false);
  }, [stale]);

  // Restore the repository override dialog after a sign-in renewal interrupted its save.
  useEffect(() => {
    if (resume !== 'settings#ai-repo') return;
    onResumeHandled();
    const saved = readRepoDraft(repoDraftKey);
    if (!saved || !adminRepos.some((r) => String(r.id) === saved.repoId)) return;
    setEditing(saved.editing ? (settings.overrides.find((o) => String(o.repo_id) === saved.repoId) ?? null) : null);
    setRestoredRepo(saved);
    setDialogOpen(true);
  }, [resume, onResumeHandled, repoDraftKey, adminRepos, settings.overrides]);

  const updateDraft = (next: Draft) => {
    justSavedOrg.current = false;
    setDraft(next);
  };

  const submitOrg = (input: AiSettingsInput, message: string) => {
    setBusy(true);
    setError(null);
    justSavedOrg.current = true;
    onSave(input)
      .then((refreshed) => {
        writeDraft(orgDraftKey, null);
        if (refreshed) toast.success(message);
        else toast.warning('Saved, but the displayed settings could not refresh. Use Retry to reload them.');
      })
      .catch((err: unknown) => {
        justSavedOrg.current = false;
        if (err instanceof SignedOut) {
          // Keep the attempted values and their original saved base key even when Reset to automatic hit an expired session.
          writeDraft(orgDraftKey, { draft: fromConfig({ ...input, by: '', updated_at: '' }), baseKey: draftBaseKey } satisfies StoredOrgDraft);
          markResume('settings#ai-org');
        }
        setError(err instanceof SignedOut ? 'Your session ran out. Signing you in again: your choices are kept.' : err instanceof Error ? err.message : 'That did not work.');
      })
      .finally(() => setBusy(false));
  };

  return (
    <GlassCard label="Review AI" icon={<BrainIcon className="size-4" />}>
      <p className="text-[14px] leading-relaxed text-ink-3">
        Choose which AI reviews pull requests and which AI checks findings across {org.login}, without opening workflow pull requests.
      </p>
      {planEnded && (
        <div className="mt-4">
          <ReadOnly>
            The plan for {org.login} ended or is paused, so saved AI settings are inactive and reviews use workflow settings and automatic selection. Existing overrides can still be cleared.
          </ReadOnly>
        </div>
      )}
      {stale && (
        <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[8px] bg-human/[0.1] px-3.5 py-2.5 text-[13px] text-human-ink shadow-[inset_0_0_0_1px_rgb(232_186_102/0.28)]">
          <span>{retryFailed ? 'Still could not refresh the displayed settings. Your saved changes are on the server.' : 'Your changes were saved, but the displayed settings could not be refreshed and may be out of date.'}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={retrying}
            onClick={() => {
              setRetrying(true);
              setRetryFailed(false);
              void onRetryRefresh()
                .then((ok) => {
                  if (!ok) setRetryFailed(true);
                })
                .finally(() => setRetrying(false));
            }}
          >
            {retrying ? 'Retrying' : 'Retry'}
          </Button>
        </div>
      )}

      <div className="mt-5">
        {settings.can_set_org ? (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!dirty || busy || draftConflict || (planEnded && !isClearing)) return;
              submitOrg(payload, isClearing ? 'Org AI settings reset to automatic' : 'Org AI settings saved');
            }}
          >
            {draftConflict && (
              <div role="alert" className="grid gap-2.5 rounded-[8px] bg-human/[0.1] px-3.5 py-2.5 text-[13px] text-human-ink shadow-[inset_0_0_0_1px_rgb(232_186_102/0.28)]">
                <span>
                  Organization AI settings changed since you started this draft (now: {settings.org ? describeConfig(settings.org, false) : 'Automatic (workflow default)'}
                  {settings.org ? `, by ${settings.org.by}` : ''}). Review your choices before saving, or load the latest settings.
                </span>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      writeDraft(orgDraftKey, null);
                      setDraft(fromConfig(settings.org));
                      setDraftBaseKey(savedOrgKey);
                      setError(null);
                    }}
                  >
                    Load latest settings
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setDraftBaseKey(savedOrgKey)}>
                    Keep my draft
                  </Button>
                </div>
              </div>
            )}
            <AiFields draft={draft} baseKey={draftBaseKey} onChange={updateDraft} disabled={busy || planEnded} scope="org" />
            {error && <p role="alert" className="text-[13px] text-blocked-ink">{error}</p>}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Button type="submit" disabled={!dirty || busy || draftConflict || (planEnded && !isClearing)}>
                {busy ? 'Saving' : 'Save'}
              </Button>
              {settings.org && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || draftConflict}
                  onClick={() => submitOrg({ repo_id: null, provider: null, model: null, verify_with: null, verify_model: null, effort: null }, 'Org AI settings reset to automatic')}
                >
                  Reset to automatic
                </Button>
              )}
              {settings.org && (
                <span className="ml-auto text-xs text-ink-4">
                  Updated by {settings.org.by} {ago(settings.org.updated_at)}
                </span>
              )}
            </div>
          </form>
        ) : (
          <div className="grid gap-3">
            <div className="rounded-[8px] bg-shell px-3.5 py-2.5 text-[13.5px] text-ink-2 hairline">
              {settings.org ? describeConfig(settings.org, false) : 'Automatic (workflow default)'}
              {settings.org && (
                <span className="ml-2 text-xs text-ink-4">
                  · by {settings.org.by} {ago(settings.org.updated_at)}
                </span>
              )}
            </div>
            <ReadOnly>Only an owner of {org.login} can change the org default.</ReadOnly>
          </div>
        )}
      </div>

      <div className="mt-6 border-t border-white/[0.06] pt-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[14px] font-medium text-ink">Repository overrides</p>
            <p className="mt-0.5 text-[13px] text-ink-3">Pick a different reviewer, checker, or model for individual repositories.</p>
          </div>
          {adminRepos.length > 0 && !planEnded && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0 gap-1.5"
              onClick={() => {
                setRestoredRepo(null);
                setEditing(null);
                setDialogOpen(true);
              }}
            >
              <PlusIcon className="size-3.5" />
              Add override
            </Button>
          )}
        </div>

        {settings.overrides.length > 0 ? (
          <ul className="mt-3 divide-y divide-white/[0.06] rounded-[10px] bg-shell hairline">
            {settings.overrides.map((o) => (
              <li key={o.repo_id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                <div className="min-w-0">
                  <p className="truncate text-[13.5px] font-medium text-ink">{o.repo}</p>
                  <p className="mt-0.5 text-[13px] text-ink-3">
                    {describeConfig(o, true)}
                    <span className="ml-2 text-xs text-ink-4">
                      · by {o.by} {ago(o.updated_at)}
                    </span>
                  </p>
                </div>
                {o.can_edit && (
                  <div className="flex items-center gap-1">
                    {!planEnded && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="gap-1.5"
                        aria-label={`Edit AI override for ${o.repo}`}
                        onClick={() => {
                          setRestoredRepo(null);
                          setEditing(o);
                          setDialogOpen(true);
                        }}
                      >
                        <PencilIcon className="size-3.5" />
                        Edit
                      </Button>
                    )}
                    <Confirm
                      label="Remove"
                      ariaLabel={`Remove AI override for ${o.repo}`}
                      title={`Remove override for ${o.repo}?`}
                      body="Later reviews of this repository will follow the org default (or its workflow file)."
                      confirm="Remove"
                      busyLabel="Removing"
                      onConfirm={() =>
                        onRemoveOverride(o.repo_id).then(
                          () => void toast.success(`Override removed for ${o.repo}`),
                          (err: unknown) => {
                            if (!(err instanceof SignedOut)) toast.error(err instanceof Error ? err.message : "That didn't work. Please try again.");
                            throw err;
                          },
                        )
                      }
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-[13px] text-ink-4">No repository overrides. Every repository uses the org default above.</p>
        )}
      </div>

      {adminRepos.length > 0 && (
        <OverrideDialog
          orgId={org.id}
          inheritedOrg={settings.org}
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          repos={adminRepos}
          overrides={settings.overrides}
          editing={editing}
          restored={restoredRepo}
          onClearRestored={() => setRestoredRepo(null)}
          onSave={onSave}
        />
      )}
    </GlassCard>
  );
}
