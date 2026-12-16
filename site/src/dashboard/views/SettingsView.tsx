// The org's settings: review AI defaults, connected repositories, its plan, and deleting stored data.
import { useMemo, useState } from 'react';
import { ArrowUpRightIcon, ExternalLinkIcon, GitBranchIcon, TrashIcon } from '@/lib/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { AiSettingsCard } from '../AiSettings';
import { ADD_REPOS_URL, SERVER, type AiSettings, type AiSettingsInput, type Org, type Overview, type Session } from '../api';
import { ViewHeader } from '../AppShell';
import { BillingCard, type Billing } from '../Billing';
import { ago, isOlderVersion, plural } from '../format';
import { Code, Facts, GlassCard, ReadOnly, Tag, TextInput } from '../kit';
import { LoadError } from './States';

const DEFAULT_CLOUD_SERVER = 'https://cloud.mergelight.dev';

function ConnectedReposCard({ org, overview, aiSettings, publicOnly }: { org: Org; overview: Overview; aiSettings: AiSettings | null; publicOnly: boolean }) {
  const host = SERVER.replace(/^https?:\/\//, '');
  const hostedDefault = SERVER.replace(/\/+$/, '') === DEFAULT_CLOUD_SERVER;
  const repos = useMemo(() => {
    const byId = new Map<
      number,
      {
        id: number;
        name: string;
        reviews: number;
        lastReviewAt: string | null;
        actionVersion: string | null;
        actionPinned: boolean | null;
      }
    >();
    for (const r of aiSettings?.repos ?? []) {
      byId.set(r.id, { id: r.id, name: r.name, reviews: 0, lastReviewAt: null, actionVersion: null, actionPinned: null });
    }
    for (const r of overview.repos) {
      byId.set(r.id, {
        id: r.id,
        name: r.name,
        reviews: r.reviews,
        lastReviewAt: r.last_review_at,
        actionVersion: r.action_version ?? null,
        actionPinned: r.action_pinned ?? null,
      });
    }
    return [...byId.values()].sort((a, b) => {
      if (a.reviews > 0 && b.reviews === 0) return -1;
      if (b.reviews > 0 && a.reviews === 0) return 1;
      const aTime = a.lastReviewAt ? Date.parse(a.lastReviewAt) : 0;
      const bTime = b.lastReviewAt ? Date.parse(b.lastReviewAt) : 0;
      if (bTime !== aTime) return bTime - aTime;
      return a.name.localeCompare(b.name);
    });
  }, [aiSettings, overview.repos]);

  const paused = overview.plan_ended === true;
  const withHistory = repos.filter((r) => r.reviews > 0).length;
  const reporting = paused ? 0 : withHistory;
  const outdatedCount = repos.filter((r) => r.actionPinned === true && isOlderVersion(r.actionVersion, overview.latest_version)).length;

  return (
    <GlassCard label="Connected repositories" icon={<GitBranchIcon className="size-4" />}>
      <p className="text-[14px] leading-relaxed text-ink-3">
        Repositories where the Mergelight AI app is installed for {org.login}.{' '}
        {paused ? (
          <>Reporting is paused while the plan is inactive; stored review history stays visible below.</>
        ) : hostedDefault ? (
          <>
            Workflows on <Code>@v0</Code> with <Code>id-token: write</Code> report to <Code>{host}</Code> automatically.
          </>
        ) : (
          <>
            Set <Code>{`server: ${SERVER}`}</Code> with <Code>id-token: write</Code> in each workflow to report to <Code>{host}</Code>.
          </>
        )}
      </p>
      {repos.length > 0 ? (
        <ul className="mt-4 divide-y divide-white/[0.06] rounded-[10px] bg-shell hairline">
          {repos.map((r) => {
            const outdated = r.actionPinned === true && isOlderVersion(r.actionVersion, overview.latest_version);
            const hasHistory = r.reviews > 0;
            const active = !paused && hasHistory;
            const dot = paused ? 'bg-white/20' : outdated ? 'bg-human' : active ? 'bg-safe' : 'bg-white/20';
            return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className={cn('size-[7px] shrink-0 rounded-full', dot)} />
                  <div className="min-w-0">
                    <a href={`https://github.com/${r.name}`} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 truncate text-[13.5px] font-medium text-ink hover:underline">
                      <span className="truncate">{r.name}</span>
                      <ArrowUpRightIcon className="size-3.5 shrink-0 text-ink-4" />
                    </a>
                    <p className="mt-0.5 text-[12.5px] text-ink-3">
                      {hasHistory ? (
                        <>
                          {plural(r.reviews, 'review')} · last {ago(r.lastReviewAt)}
                          {r.actionVersion && (
                            <span className={cn('ml-1.5 font-mono text-[11.5px]', outdated ? 'text-human-ink' : 'text-ink-4')}>
                              · {r.actionVersion}
                              {outdated ? ` (${overview.latest_version} out)` : r.actionPinned === false ? ' (@v0)' : ''}
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          No reviews reported yet
                          {publicOnly && !paused && <span className="text-ink-4"> · private repos need a plan</span>}
                        </>
                      )}
                    </p>
                  </div>
                </div>
                {paused ? <Tag>Paused</Tag> : outdated ? <Tag tone="human">Outdated</Tag> : active ? <Tag>Reporting</Tag> : <Tag>Waiting</Tag>}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-4 text-[13px] text-ink-4">No repositories visible for this sign-in yet.</p>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-4">
        <span className="text-[12.5px] text-ink-4">
          {paused ? (
            <>
              Reporting paused · {withHistory} of {plural(repos.length, 'repository', 'repositories')} with past reviews
            </>
          ) : (
            <>
              {reporting} of {plural(repos.length, 'repository', 'repositories')} reporting
              {outdatedCount > 0 ? ` · ${outdatedCount} behind ${overview.latest_version}` : ''}
            </>
          )}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" className="gap-1.5" nativeButton={false} render={<a href="/setup/" target="_blank" rel="noreferrer" />}>
            {!paused && (outdatedCount > 0 || reporting < repos.length) ? 'Update workflows in setup' : 'Open setup'}
            <ExternalLinkIcon className="size-3.5" />
          </Button>
          <Button variant="ghost" size="sm" className="gap-1.5" nativeButton={false} render={<a href={ADD_REPOS_URL} target="_blank" rel="noreferrer" />}>
            Manage GitHub access
          </Button>
        </div>
      </div>
    </GlassCard>
  );
}

/**
 * Deleting takes the org's name typed again, as on GitHub: it can't be undone, so one stray click must not do it.
 * Only an owner of the org gets the form. Everyone else sees who can.
 */
export function SettingsView({
  org,
  overview,
  canDelete,
  onDelete,
  session,
  billing,
  aiSettings,
  aiStale,
  planEnded,
  resume,
  onResumeHandled,
  onSaveAiSettings,
  onRemoveAiOverride,
  onRetryAiSettings,
  signedIn,
  onBillingChanged,
}: {
  org: Org;
  overview: Overview;
  canDelete: boolean;
  onDelete: (confirm: string) => Promise<void>;
  session: Session;
  /** Null when the server couldn't say, or sells nothing and the org pays nothing. */
  billing: Billing | null;
  aiSettings: AiSettings | null;
  aiStale: boolean;
  planEnded: boolean;
  resume: string | null;
  onResumeHandled: () => void;
  onSaveAiSettings: (input: AiSettingsInput) => Promise<boolean>;
  onRemoveAiOverride: (repoId: number) => Promise<void>;
  onRetryAiSettings: () => Promise<boolean>;
  signedIn: (change: () => Promise<void>) => Promise<void>;
  onBillingChanged: () => void;
}) {
  const pays = billing?.subscription?.working === true;
  const dbGranted = billing?.db_granted === true;
  const host = SERVER.replace(/^https?:\/\//, '');
  const hostedDefault = SERVER.replace(/\/+$/, '') === DEFAULT_CLOUD_SERVER;
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [retryingAi, setRetryingAi] = useState(false);
  const [retryAiFailed, setRetryAiFailed] = useState(false);
  // GitHub's names don't care about case, and the server doesn't either.
  const matches = typed.trim().toLowerCase() === org.login.toLowerCase();

  return (
    <>
      <ViewHeader title="Settings" lead={`Choose review AI defaults, check connected repositories, and manage billing and data for ${org.login}.`} />
      <div className="grid flex-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px] xl:items-stretch">
        <div className="grid min-w-0 gap-5">
          {aiSettings ? (
            <AiSettingsCard
              org={org}
              settings={aiSettings}
              planEnded={planEnded}
              stale={aiStale}
              resume={resume}
              onResumeHandled={onResumeHandled}
              onRetryRefresh={onRetryAiSettings}
              onSave={onSaveAiSettings}
              onRemoveOverride={onRemoveAiOverride}
            />
          ) : (
            <LoadError
              what="review AI settings"
              busy={retryingAi}
              note={retryAiFailed ? 'Still could not load review AI settings. Try again in a moment.' : null}
              onRetry={() => {
                if (retryingAi) return;
                setRetryingAi(true);
                setRetryAiFailed(false);
                void onRetryAiSettings()
                  .then((ok) => {
                    if (!ok) setRetryAiFailed(true);
                  })
                  .finally(() => setRetryingAi(false));
              }}
            />
          )}
          <ConnectedReposCard org={org} overview={overview} aiSettings={aiSettings} publicOnly={billing?.covers === 'public'} />
          {billing && (billing.paddle || billing.subscription || billing.free) && <BillingCard session={session} billing={billing} signedIn={signedIn} onChanged={onBillingChanged} />}
          <GlassCard label="Delete all data" icon={<TrashIcon className="size-4" />}>
            <p className="text-[14px] leading-relaxed text-ink-3">
              This deletes what Mergelight stores about {org.login}'s reviews and team: the numbers about each review, the rules, skills and checks, the decisions, and the log of changes. It happens at once, and it can't be undone.
            </p>
            {pays ? (
              <p className="mt-3 text-[14px] leading-relaxed text-ink-3">What {org.login} pays for stays on file, so the plan keeps running: the dashboard stays on, empty, and the next reviews are stored again. To stop paying, cancel the plan under Billing.</p>
            ) : dbGranted ? (
              <p className="mt-3 text-[14px] leading-relaxed text-ink-3">
                {org.login} has an active operator grant, so the dashboard stays on, empty, and future reviews will be stored again. Set <Code>server: off</Code> in your workflows to stop all future storage, or ask the server operator to remove the grant (if free public-repo coverage was enabled earlier, delete the data again after the grant is removed).
              </p>
            ) : billing?.free ? (
              <p className="mt-3 text-[14px] leading-relaxed text-ink-3">
                If {org.login} is covered by an active operator grant or server config, the dashboard stays on (or deletion is refused) until the operator removes it. Otherwise the dashboard turns off and nothing more is stored.
              </p>
            ) : billing === null ? (
              <p className="mt-3 text-[14px] leading-relaxed text-ink-3">
                If {org.login} has no active subscription or operator grant, the dashboard turns off and nothing more is stored. If a subscription or operator grant is active, the dashboard stays on, empty, and future reviews are stored again.
              </p>
            ) : (
              <p className="mt-3 text-[14px] leading-relaxed text-ink-3">
                The dashboard then turns off for {org.login}. Reviews keep working as before, and nothing more is stored.
                {billing.subscription ? " The record of the old plan stays on file: the plan, the number of developers and the payment company's ids, never a card." : ''}
              </p>
            )}
            {canDelete ? (
              <form
                className="mt-5 grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!matches || busy) return;
                  setBusy(true);
                  setFailed(null);
                  onDelete(typed.trim())
                    .catch((err: unknown) => setFailed(err instanceof Error ? err.message : 'The delete failed. Try again.'))
                    .finally(() => setBusy(false));
                }}
              >
                <label htmlFor="confirm-delete" className="text-[13.5px] text-ink-3">
                  Type <Code>{org.login}</Code> to confirm.
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <TextInput id="confirm-delete" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} disabled={busy} className="max-w-xs" />
                  <Button type="submit" variant="destructive" disabled={!matches || busy}>
                    {busy ? 'Deleting…' : 'Delete the data'}
                  </Button>
                </div>
                {failed && (
                  <p role="alert" className="text-[13px] text-blocked-ink">
                    {failed}
                  </p>
                )}
              </form>
            ) : (
              <div className="mt-5">
                <ReadOnly>Only an owner of {org.login} can delete its data.</ReadOnly>
              </div>
            )}
          </GlassCard>
        </div>
        <Facts
          items={[
            <>
              Explicit <Code>provider:</Code>, <Code>verify-with:</Code>, and <Code>effort:</Code> inputs in <Code>.github/workflows/mergelight.yml</Code> always take precedence over dashboard AI settings, along with <Code>model:</Code> and <Code>verify-model:</Code> when they match the selected AI.
            </>,
            <>
              Each repository still needs the selected AI&apos;s login saved as a GitHub Actions secret (<Code>CODEX_AUTH_JSON</Code>, <Code>CLAUDE_CODE_OAUTH_TOKEN</Code>, <Code>ANTIGRAVITY_AUTH_JSON</Code>, or an API key).
            </>,
            hostedDefault ? (
              <>
                Workflows on <Code>@v0</Code> connect to <Code>{host}</Code> automatically when <Code>id-token: write</Code> is present. Set <Code>server: off</Code> in a workflow to opt out.
              </>
            ) : (
              <>
                Set <Code>{`server: ${SERVER}`}</Code> in each workflow with <Code>id-token: write</Code> to connect to this server.
              </>
            ),
            <>
              Mergelight never stores your source code. Only review counts, settings, rules, skills, checks, and team decisions live on the server.
            </>,
          ]}
        />
      </div>
    </>
  );
}
