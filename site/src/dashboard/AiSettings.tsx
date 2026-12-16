// Org-wide and per-repository AI settings: who reviews pull requests, who checks findings,
// optional specific models, and reasoning effort. Takes effect on the next review without editing workflows.
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { BrainIcon, PencilIcon, PlusIcon } from '@/lib/icons';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { SignedOut, type AiEffort, type AiProvider, type AiSettings, type AiSettingsInput, type Org, type OrgAiConfig, type RepoAiOverride } from './api';
import { ago } from './format';
import { Choose, Code, Confirm, Field, GlassCard, markResume, ReadOnly, TextInput, type Choice } from './kit';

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

const MODEL_PLACEHOLDER: Record<AiProvider, string> = {
  codex: "Codex's default",
  claude: 'opus',
  antigravity: "Antigravity's default",
};

interface Draft {
  provider: string;
  model: string;
  verify_with: string;
  verify_model: string;
  effort: string;
}

interface RepoDraft extends Draft {
  repoId: string;
  editing: boolean;
}

const fromConfig = (c: OrgAiConfig | null | undefined): Draft => ({
  provider: c?.provider ?? AUTO,
  model: c?.model ?? '',
  verify_with: c?.verify_with ?? AUTO,
  verify_model: c?.verify_model ?? '',
  effort: c?.effort ?? AUTO,
});

const configKey = (c: OrgAiConfig | null | undefined): string =>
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

function AiFields({ draft, onChange, disabled, scope }: { draft: Draft; onChange: (next: Draft) => void; disabled: boolean; scope: 'org' | 'repo' }) {
  const revProvider = draft.provider === AUTO ? null : (draft.provider as AiProvider);
  const chkProvider = draft.verify_with === AUTO ? null : (draft.verify_with as AiProvider);
  const revChoices = scope === 'repo' ? [{ value: AUTO, label: 'Org default', note: 'Inherits the org default or workflow' }, ...REVIEWER_CHOICES.slice(1)] : REVIEWER_CHOICES;
  const chkChoices = scope === 'repo' ? [{ value: AUTO, label: 'Org default', note: 'Inherits the org default or workflow' }, ...CHECKER_CHOICES.slice(1)] : CHECKER_CHOICES;
  const effChoices = scope === 'repo' ? [{ value: AUTO, label: 'Org default' }, ...EFFORT_CHOICES.slice(1)] : EFFORT_CHOICES;

  // When the same non-Claude AI reviews and checks, review.ts reuses the reviewer model if checker model is blank.
  const sameNonClaude = Boolean(chkProvider && chkProvider !== 'claude' && revProvider === chkProvider);
  const customRevModel = draft.model.trim();
  const checkerPlaceholder = !chkProvider ? 'Default' : sameNonClaude && customRevModel ? customRevModel : MODEL_PLACEHOLDER[chkProvider];
  const checkerHint = !chkProvider
    ? 'Pick a checker AI first to set a model.'
    : sameNonClaude && customRevModel
      ? 'Leave blank to reuse the reviewer model above.'
      : sameNonClaude
        ? 'Leave blank for this AI\u2019s default (or the reviewer model if one is set).'
        : 'Leave blank for this AI\u2019s default model.';

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Who reviews">
          <Choose
            label="Who reviews"
            value={draft.provider}
            onChange={(v) => onChange({ ...draft, provider: v, model: v === draft.provider ? draft.model : '' })}
            choices={revChoices.map((c) => ({ ...c, disabled }))}
            placeholder="Pick an AI"
          />
        </Field>
        <Field label="Reviewer model (optional)" hint={revProvider ? 'Leave blank for this AI\u2019s default model.' : 'Pick a reviewer AI first to set a model.'}>
          <TextInput
            aria-label="Reviewer model"
            value={draft.model}
            maxLength={100}
            disabled={disabled || !revProvider}
            onChange={(e) => onChange({ ...draft, model: e.target.value })}
            placeholder={revProvider ? MODEL_PLACEHOLDER[revProvider] : 'Default'}
            className="font-mono text-[13px]"
          />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Who checks findings">
          <Choose
            label="Who checks findings"
            value={draft.verify_with}
            onChange={(v) => onChange({ ...draft, verify_with: v, verify_model: v === draft.verify_with ? draft.verify_model : '' })}
            choices={chkChoices.map((c) => ({ ...c, disabled }))}
            placeholder="Pick an AI"
          />
        </Field>
        <Field label="Checker model (optional)" hint={checkerHint}>
          <TextInput
            aria-label="Checker model"
            value={draft.verify_model}
            maxLength={100}
            disabled={disabled || !chkProvider}
            onChange={(e) => onChange({ ...draft, verify_model: e.target.value })}
            placeholder={checkerPlaceholder}
            className="font-mono text-[13px]"
          />
        </Field>
      </div>
      <div className="sm:w-1/2 sm:pr-2">
        <Field label="Reasoning effort">
          <Choose label="Reasoning effort" value={draft.effort} onChange={(v) => onChange({ ...draft, effort: v })} choices={effChoices.map((c) => ({ ...c, disabled }))} placeholder="Default" />
        </Field>
      </div>
    </div>
  );
}

function OverrideDialog({
  orgId,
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
      setError(null);
      return;
    }
    const id = editing ? String(editing.repo_id) : repos.find((r) => !overrides.some((o) => o.repo_id === r.id))?.id ?? repos[0]?.id;
    const picked = id ? String(id) : '';
    setRepoId(picked);
    const existing = overrides.find((o) => String(o.repo_id) === picked);
    setDraft(fromConfig(editing ?? existing));
    setError(null);
  }, [open, editing, restored, repos, overrides]);

  // Persist the open override form draft so an expired 15-minute session can restore it after re-sign-in.
  useEffect(() => {
    if (!open || !repoId) return;
    writeDraft(draftKey, { repoId, editing: Boolean(editing), ...draft } satisfies RepoDraft);
  }, [open, draftKey, repoId, editing, draft]);

  const payload = repoId ? toPayload(Number(repoId), draft) : null;
  const hasValue = Boolean(payload && (payload.provider || payload.verify_with || payload.effort));
  const repoChoices: Choice[] = repos.map((r) => ({ value: String(r.id), label: r.name }));

  const close = () => {
    writeDraft(draftKey, null);
    onClearRestored();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && (next ? onOpenChange(true) : close())}>
      <DialogContent className="gap-0 rounded-[14px]! bg-transparent! p-0! ring-0! shadow-none! sm:max-w-lg" showCloseButton={false}>
        <div className="rounded-[14px] shadow-[0_24px_60px_-18px_rgb(0_0_0/0.75)]">
          <form
            className="flex max-h-[calc(100svh-3rem)] flex-col overflow-hidden rounded-[14px] bg-panel shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]"
            onSubmit={(e) => {
              e.preventDefault();
              if (!payload || !hasValue || busy) return;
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
                <DialogDescription className="text-[13px] leading-relaxed text-ink-3">Applies to this repository instead of the org default. Explicit workflow inputs still take precedence.</DialogDescription>
              </div>
            </div>
            <div className="grid gap-4 overflow-y-auto px-5 py-5">
              {!editing && (
                <Field label="Repository">
                  <Choose
                    label="Override repository"
                    value={repoId || null}
                    onChange={(v) => {
                      setRepoId(v);
                      setDraft(fromConfig(overrides.find((o) => String(o.repo_id) === v)));
                    }}
                    choices={repoChoices}
                    placeholder="Pick a repository"
                  />
                </Field>
              )}
              <AiFields draft={draft} onChange={setDraft} disabled={busy} scope="repo" />
            </div>
            {error && <p className="mx-5 mb-4 rounded-[8px] bg-blocked/[0.1] px-3.5 py-2.5 text-[13px] text-blocked-ink shadow-[inset_0_0_0_1px_rgb(211_134_125/0.25)]">{error}</p>}
            <div className="flex items-center justify-end gap-2 border-t border-white/[0.06] bg-shell/60 px-5 py-3">
              <Button type="button" variant="outline" onClick={close} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={!hasValue || busy}>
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
  onRetryRefresh,
  onSave,
  onRemoveOverride,
}: {
  org: Org;
  settings: AiSettings;
  planEnded: boolean;
  stale: boolean;
  resume: string | null;
  onRetryRefresh: () => Promise<boolean>;
  onSave: (input: AiSettingsInput) => Promise<boolean>;
  onRemoveOverride: (repoId: number) => Promise<void>;
}) {
  const orgDraftKey = `mergelight.dashboard.draft.${org.id}.ai-org`;
  const repoDraftKey = `mergelight.dashboard.draft.${org.id}.ai-repo`;
  const savedOrgKey = configKey(settings.org);
  const prevOrgKey = useRef(savedOrgKey);

  const [draft, setDraft] = useState<Draft>(() => readDraft<Draft>(orgDraftKey) ?? fromConfig(settings.org));
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<RepoAiOverride | null>(null);
  const [restoredRepo, setRestoredRepo] = useState<RepoDraft | null>(null);

  // Sync the org form only when the saved org values actually change (never when saving a repo override refreshes the object).
  useEffect(() => {
    if (prevOrgKey.current === savedOrgKey) return;
    prevOrgKey.current = savedOrgKey;
    writeDraft(orgDraftKey, null);
    setDraft(fromConfig(settings.org));
    setError(null);
  }, [savedOrgKey, orgDraftKey, settings.org]);

  const payload = toPayload(null, draft);
  const dirty = !sameConfig(payload, settings.org);
  const isClearing = !payload.provider && !payload.verify_with && !payload.effort;
  const adminRepos = useMemo(() => settings.repos.filter((r) => r.can_set), [settings.repos]);

  // Persist unsaved org edits so an expired 15-minute session restores them after re-sign-in; clear once clean.
  useEffect(() => {
    if (!settings.can_set_org) return;
    writeDraft(orgDraftKey, dirty ? draft : null);
  }, [orgDraftKey, settings.can_set_org, dirty, draft]);

  // Restore the repository override dialog after a sign-in renewal interrupted its save.
  useEffect(() => {
    if (resume !== 'settings#ai-repo') return;
    const saved = readDraft<RepoDraft>(repoDraftKey);
    if (!saved || !adminRepos.some((r) => String(r.id) === saved.repoId)) return;
    setEditing(saved.editing ? (settings.overrides.find((o) => String(o.repo_id) === saved.repoId) ?? null) : null);
    setRestoredRepo(saved);
    setDialogOpen(true);
  }, [resume, repoDraftKey, adminRepos, settings.overrides]);

  const submitOrg = (input: AiSettingsInput, message: string) => {
    setBusy(true);
    setError(null);
    onSave(input)
      .then((refreshed) => {
        writeDraft(orgDraftKey, null);
        if (refreshed) toast.success(message);
        else toast.warning('Saved, but the displayed settings could not refresh. Use Retry to reload them.');
      })
      .catch((err: unknown) => {
        if (err instanceof SignedOut) {
          // Keep the attempted values in storage even when Reset to automatic hit an expired session.
          writeDraft(orgDraftKey, fromConfig({ ...input, by: '', updated_at: '' }));
          markResume('settings#ai-org');
        }
        setError(err instanceof SignedOut ? 'Your session ran out. Signing you in again: your choices are kept.' : err instanceof Error ? err.message : 'That did not work.');
      })
      .finally(() => setBusy(false));
  };

  return (
    <GlassCard label="Review AI" icon={<BrainIcon className="size-4" />}>
      <p className="text-[14px] leading-relaxed text-ink-3">
        Choose which AI reviews pull requests and which AI checks the findings across {org.login}, without opening workflow pull requests. Each repository still needs the chosen AI&apos;s login saved as a GitHub Actions secret, and explicit <Code>provider:</Code> or <Code>verify-with:</Code> inputs in <Code>.github/workflows/mergelight.yml</Code> still take precedence.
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
          <span>Your changes were saved, but the displayed settings could not be refreshed and may be out of date.</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={retrying}
            onClick={() => {
              setRetrying(true);
              void onRetryRefresh().finally(() => setRetrying(false));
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
              if (!dirty || busy || (planEnded && !isClearing)) return;
              submitOrg(payload, isClearing ? 'Org AI settings reset to automatic' : 'Org AI settings saved');
            }}
          >
            <AiFields draft={draft} onChange={setDraft} disabled={busy || planEnded} scope="org" />
            {error && <p role="alert" className="text-[13px] text-blocked-ink">{error}</p>}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Button type="submit" disabled={!dirty || busy || (planEnded && !isClearing)}>
                {busy ? 'Saving' : 'Save'}
              </Button>
              {settings.org && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[14px] font-medium text-ink">Repository overrides</p>
            <p className="mt-0.5 text-[13px] text-ink-3">Pick a different reviewer, checker, or model for individual repositories.</p>
          </div>
          {adminRepos.length > 0 && !planEnded && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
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
