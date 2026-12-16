// Operator Admin view: only reachable when the signed-in GitHub user ID is listed in ADMIN_IDS.
// Lists organizations on this server, toggles DB-backed Light/Pro grants, and shows server config.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ServerIcon, ShieldIcon } from '@/lib/icons';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { loadAdminOverview, setAdminOrgGrant, SignedOut, type AdminOrg, type AdminOverview, type Session } from '../api';
import { ViewHeader } from '../AppShell';
import { DataBody, DataCard, DataCell, DataHead, DataHeadCell, DataRow, DataTable, Filler } from '../DataTable';
import { ago, plural } from '../format';
import { Choose, Code, Field, FormDialog, GlassCard, Tag, TextInput } from '../kit';
import { LoadError, Spinning } from './States';

type GrantPlan = 'light' | 'pro' | null;

function Caps({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('font-mono text-[11px] tracking-[0.1em] text-[#767674] uppercase', className)}>{children}</span>;
}

function Stat({ label, value, unit, className }: { label: string; value: number; unit: string; className?: string }) {
  return (
    <div className={cn('min-w-0 border-white/[0.05] px-6 py-5', className)}>
      <p>
        <Caps>{label}</Caps>
      </p>
      <p className="mt-2.5 flex items-baseline gap-2">
        <span className="text-[26px] leading-none tracking-[-0.02em] text-ink tabular-nums">{value}</span>
        <Caps className="truncate text-[#727270]">{unit}</Caps>
      </p>
    </div>
  );
}

function OrgAvatar({ login, id }: { login: string | null; id: number }) {
  return (
    <Avatar className="size-7 rounded-[7px]! after:rounded-[7px]!">
      {login && <AvatarImage src={`https://github.com/${encodeURIComponent(login)}.png?size=48`} alt="" className="rounded-[7px]!" />}
      <AvatarFallback className="rounded-[7px]! bg-strip text-xs font-semibold uppercase text-ink-3">{login ? login.slice(0, 1) : String(id).slice(0, 1)}</AvatarFallback>
    </Avatar>
  );
}

function statusPill(org: AdminOrg): { label: string; tone: 'plain' | 'human'; detail: string | null } {
  if (org.paid_plan) {
    const planName = org.paid_plan === 'pro' ? 'Pro' : 'Light';
    const seats = org.billing ? `${plural(org.billing.seats, 'seat')} · ${org.billing.status}` : null;
    return { label: `${planName} · Paid`, tone: org.billing?.status === 'past_due' ? 'human' : 'plain', detail: seats };
  }
  if (org.grant) {
    const planName = org.grant.plan === 'pro' ? 'Pro' : 'Light';
    const detail = org.billing ? `Paddle: ${org.billing.status}` : org.grant.note ? null : `by ${org.grant.granted_by}`;
    return { label: `${planName} · Granted`, tone: 'plain', detail };
  }
  if (org.env_dashboard) {
    return { label: org.jobs ? 'Pro · Env' : 'Light · Env', tone: 'plain', detail: org.env_jobs ? 'CONNECT_ORGS + JOBS_ORGS' : 'CONNECT_ORGS' };
  }
  if (org.covers === 'all') {
    return { label: 'Legacy · All repos', tone: 'plain', detail: null };
  }
  if (org.covers === 'public') {
    const detail = org.billing ? `Paddle: ${org.billing.plan} ${org.billing.status}` : 'Free tier';
    return { label: 'Public only', tone: 'human', detail };
  }
  if (org.connected) {
    const detail = org.billing ? `Paddle: ${org.billing.plan} ${org.billing.status}` : null;
    return { label: 'Ended', tone: 'human', detail };
  }
  return { label: 'Not connected', tone: 'plain', detail: null };
}

function GrantToggle({ org, busy, onPick }: { org: AdminOrg; busy: boolean; onPick: (plan: GrantPlan) => void }) {
  const current: GrantPlan = org.grant?.plan ?? null;
  const label = org.login ?? `org-${org.id}`;
  const options: { id: GrantPlan; label: string }[] = [
    { id: null, label: 'None' },
    { id: 'light', label: 'Light' },
    { id: 'pro', label: 'Pro' },
  ];
  return (
    <div role="group" aria-label={`Operator grant for ${label}`} className="inline-flex items-center gap-0.5 rounded-[8px] bg-well p-0.5 hairline">
      {options.map((opt) => {
        const active = current === opt.id;
        return (
          <button
            key={opt.label}
            type="button"
            disabled={busy}
            aria-pressed={active}
            onClick={() => !active && onPick(opt.id)}
            className={cn(
              'inline-flex h-7 items-center rounded-[6px] px-2.5 text-[12.5px] transition-colors disabled:opacity-50',
              active ? 'bg-panel font-medium text-ink shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]' : 'text-ink-3 hover:text-ink',
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

interface GrantPrefill {
  orgId: string;
  plan: 'light' | 'pro';
}

function GrantOrgDialog({
  open,
  onOpenChange,
  prefill,
  onGrant,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  prefill: GrantPrefill | null;
  onGrant: (orgId: number, input: { login: string; plan: 'light' | 'pro'; note: string | null }) => Promise<void>;
}) {
  const [orgId, setOrgId] = useState('');
  const [login, setLogin] = useState('');
  const [plan, setPlan] = useState<'light' | 'pro'>('pro');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !prefill) return;
    setOrgId(prefill.orgId);
    setPlan(prefill.plan);
    setLogin('');
    setNote('');
    setError(null);
  }, [open, prefill]);

  const parsedId = /^\d{1,18}$/.test(orgId.trim()) ? Number(orgId.trim()) : NaN;
  const validId = Number.isSafeInteger(parsedId) && parsedId > 0;
  const validLogin = /^[\w.-]{1,100}$/.test(login.trim()) && login.trim().toLowerCase() !== `org-${parsedId}`;
  const ready = validId && validLogin;

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        setError(null);
      }}
      icon={<ShieldIcon />}
      trigger="Grant org"
      title="Grant a plan to an org"
      description="Turn on Light or Pro for any GitHub organization or account by its numeric GitHub ID, without editing Render environment variables."
      submit="Grant plan"
      busyLabel="Saving"
      ready={ready}
      busy={busy}
      error={error}
      onSubmit={() => {
        if (!ready || busy) return;
        setBusy(true);
        setError(null);
        onGrant(parsedId, { login: login.trim(), plan, note: note.trim() || null })
          .then(() => {
            onOpenChange(false);
            setOrgId('');
            setLogin('');
            setNote('');
            setPlan('pro');
          })
          .catch((err: unknown) => {
            setError(err instanceof SignedOut ? 'Your session ran out. Signing you in again.' : err instanceof Error ? err.message : 'That did not work.');
          })
          .finally(() => setBusy(false));
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="GitHub org ID" hint="Numeric ID from GitHub API (e.g. 228482161).">
          <TextInput aria-label="GitHub org ID" inputMode="numeric" value={orgId} onChange={(e) => setOrgId(e.target.value)} placeholder="228482161" className="font-mono text-[13px]" />
        </Field>
        <Field label="GitHub login" hint="Real org or user login (e.g. Coachway).">
          <TextInput aria-label="GitHub login" value={login} onChange={(e) => setLogin(e.target.value)} placeholder="Coachway" />
        </Field>
      </div>
      <Field label="Plan">
        <Choose
          label="Grant plan"
          value={plan}
          onChange={(v) => setPlan(v as 'light' | 'pro')}
          choices={[
            { value: 'light', label: 'Light', note: 'Dashboard, rules, skills, checks, AI settings for all repos' },
            { value: 'pro', label: 'Pro', note: 'Everything in Light, plus Jobs' },
          ]}
          placeholder="Pick a plan"
        />
      </Field>
      <Field label="Note (optional)" hint="Internal note visible only in Admin.">
        <TextInput aria-label="Grant note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Founder org, design partner, etc." />
      </Field>
    </FormDialog>
  );
}

export function AdminView({
  session,
  refreshKey,
  signedIn,
  onGrantChanged,
}: {
  session: Session;
  refreshKey: number;
  signedIn: (change: () => Promise<void>) => Promise<void>;
  onGrantChanged: (orgId: number, plan: GrantPlan) => void;
}) {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const [busyOrg, setBusyOrg] = useState<number | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [prefill, setPrefill] = useState<GrantPrefill | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(null);
    let loaded: AdminOverview | null = null;
    try {
      await signedIn(async () => {
        loaded = await loadAdminOverview(session);
      });
      if (loaded) setData(loaded);
    } catch (err) {
      if (!(err instanceof SignedOut)) setFailed(err instanceof Error ? err.message : 'Could not load admin overview.');
    } finally {
      setLoading(false);
    }
  }, [session, signedIn]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const applyGrant = async (orgId: number, input: { login?: string; plan: GrantPlan; note?: string | null }, displayName: string) => {
    setBusyOrg(orgId);
    try {
      await signedIn(() => setAdminOrgGrant(session, orgId, input));
      const label = input.plan === 'pro' ? 'Pro' : input.plan === 'light' ? 'Light' : null;
      toast.success(label ? `${label} granted to ${displayName}` : `Grant removed from ${displayName}`);
      onGrantChanged(orgId, input.plan);
      await load();
    } catch (err) {
      if (!(err instanceof SignedOut)) toast.error(err instanceof Error ? err.message : 'Could not update grant.');
      throw err;
    } finally {
      setBusyOrg(null);
    }
  };

  if (loading && !data) return <Spinning>Loading operator overview</Spinning>;
  if (failed && !data) return <LoadError what="operator overview" note={failed} onRetry={() => void load()} />;
  if (!data) return null;

  const activeCount = data.orgs.filter((o) => o.covers === 'all').length;
  const grantedCount = data.orgs.filter((o) => o.grant !== null || o.env_dashboard).length;
  const totalReviews = data.orgs.reduce((sum, o) => sum + o.reviews, 0);

  return (
    <>
      <ViewHeader
        title="Operator admin"
        lead="Manage comped Light and Pro plans across organizations and inspect server configuration."
        action={
          <GrantOrgDialog
            open={dialogOpen}
            onOpenChange={(next) => {
              setDialogOpen(next);
              if (!next) setPrefill(null);
            }}
            prefill={prefill}
            onGrant={(orgId, input) => applyGrant(orgId, input, input.login)}
          />
        }
      />

      {failed && (
        <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-human/[0.1] px-4 py-3 text-[13.5px] text-human-ink shadow-[inset_0_0_0_1px_rgb(232_186_102/0.28)]">
          <span>Could not refresh operator data ({failed}). Displayed grants may be out of date.</span>
          <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void load()}>
            {loading ? 'Retrying' : 'Retry'}
          </Button>
        </div>
      )}

      <section className="overflow-hidden rounded-[14px] bg-panel hairline">
        <div className="grid grid-cols-2 lg:grid-cols-4">
          <Stat label="Organizations" value={data.orgs.length} unit="known" />
          <Stat label="Full access" value={activeCount} unit="all repos" className="border-l" />
          <Stat label="Granted" value={grantedCount} unit="comped" className="border-t lg:border-l lg:border-t-0" />
          <Stat label="Total reviews" value={totalReviews} unit="stored" className="border-l border-t lg:border-t-0" />
        </div>
      </section>

      <DataCard className="mt-6" title="Organizations" count={data.orgs.length} meta={`${activeCount} with private + public access`}>
        {data.orgs.length === 0 ? (
          <p className="px-5 py-10 text-center text-[13.5px] text-ink-3">No organizations on this server yet.</p>
        ) : (
          <DataTable>
            <DataHead>
              <DataHeadCell>Organization</DataHeadCell>
              <DataHeadCell>Plan</DataHeadCell>
              <DataHeadCell className="hidden md:table-cell">Usage</DataHeadCell>
              <DataHeadCell className="hidden lg:table-cell">Review AI</DataHeadCell>
              <DataHeadCell className="text-right">Operator grant</DataHeadCell>
            </DataHead>
            <DataBody>
              {data.orgs.map((org) => {
                const status = statusPill(org);
                const aiSummary = org.ai ? [org.ai.provider ?? 'auto', org.ai.verify_with ? `chk:${org.ai.verify_with}` : null, org.ai.effort].filter(Boolean).join(' · ') : 'Automatic';
                const displayName = org.login ?? `org-${org.id}`;
                return (
                  <DataRow key={org.id}>
                    <DataCell className="whitespace-normal">
                      <div className="flex items-center gap-3">
                        <OrgAvatar login={org.login} id={org.id} />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={cn('font-medium', org.login ? 'text-ink' : 'text-ink-3 italic')}>{org.login ?? 'Unknown login'}</span>
                            <span className="font-mono text-[11.5px] text-ink-4">#{org.id}</span>
                          </div>
                          {org.grant?.note && <p className="mt-0.5 text-[12.5px] text-ink-3">{org.grant.note}</p>}
                        </div>
                      </div>
                    </DataCell>
                    <DataCell>
                      <div className="flex flex-col items-start gap-1">
                        <Tag tone={status.tone}>{status.label}</Tag>
                        {status.detail && <span className="text-[12px] text-ink-4">{status.detail}</span>}
                      </div>
                    </DataCell>
                    <DataCell className="hidden md:table-cell">
                      <div className="grid gap-0.5 text-[13px] text-ink-2 tabular-nums">
                        <span>
                          {plural(org.repos, 'repo')} · {plural(org.reviews, 'review')}
                        </span>
                        <span className="text-[12px] text-ink-4">{org.last_review_at ? `last ${ago(org.last_review_at)}` : 'no reviews yet'}</span>
                      </div>
                    </DataCell>
                    <DataCell className="hidden font-mono text-[12.5px] text-ink-3 lg:table-cell">{aiSummary}</DataCell>
                    <DataCell className="text-right">
                      <div className="inline-flex flex-col items-end gap-1">
                        <GrantToggle
                          org={org}
                          busy={busyOrg === org.id}
                          onPick={(plan) => {
                            if (plan !== null && !org.login) {
                              setPrefill({ orgId: String(org.id), plan });
                              setDialogOpen(true);
                              return;
                            }
                            void applyGrant(org.id, { ...(org.login ? { login: org.login } : {}), plan, note: org.grant?.note ?? null }, displayName).catch(() => undefined);
                          }}
                        />
                        {org.env_dashboard && !org.grant && <span className="text-[11.5px] text-ink-4">Also in CONNECT_ORGS</span>}
                      </div>
                    </DataCell>
                  </DataRow>
                );
              })}
            </DataBody>
          </DataTable>
        )}
        <Filler />
      </DataCard>

      <div className="mt-6">
        <GlassCard label="Server configuration" icon={<ServerIcon className="size-4" />}>
          <dl className="grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="text-[12.5px] text-ink-4">Accepted OIDC audiences (PUBLIC_URL)</dt>
              <dd className="mt-1.5 flex flex-wrap gap-1.5">
                {data.server.public_urls.length ? (
                  data.server.public_urls.map((u) => <Code key={u}>{u}</Code>)
                ) : (
                  <span className="text-[13px] text-ink-3">None</span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-[12.5px] text-ink-4">Paddle billing</dt>
              <dd className="mt-1.5 text-[13.5px] text-ink-2">{data.server.paddle_env ? `Enabled (${data.server.paddle_env})` : 'Off'}</dd>
            </div>
            <div>
              <dt className="text-[12.5px] text-ink-4">Env CONNECT_ORGS</dt>
              <dd className="mt-1.5 flex flex-wrap gap-1.5">
                {data.server.env_connect_orgs.length ? (
                  data.server.env_connect_orgs.map((o) => <Code key={o.id}>{`${o.login} (${o.id})`}</Code>)
                ) : (
                  <span className="text-[13px] text-ink-4">None</span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-[12.5px] text-ink-4">Env JOBS_ORGS</dt>
              <dd className="mt-1.5 flex flex-wrap gap-1.5">
                {data.server.env_jobs_orgs.length ? (
                  data.server.env_jobs_orgs.map((id) => <Code key={id}>{String(id)}</Code>)
                ) : (
                  <span className="text-[13px] text-ink-4">None</span>
                )}
              </dd>
            </div>
          </dl>
        </GlassCard>
      </div>
    </>
  );
}
