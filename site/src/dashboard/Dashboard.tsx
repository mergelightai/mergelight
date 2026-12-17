import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { addCheck, addRule, addSkill, deleteOrgData, finishSignIn, forgetDecision, loadAiSettings, loadChecks, loadDecisions, loadOverview, loadRules, loadSkills, mayRenew, NotConnected, rememberedSession, removeAiOverride, removeCheck, removeRule, removeSkill, saveAiSettings, SignedOut, signInUrl, signOut, tidyAddress, type AiSettings, type Checks, type Decision, type Overview, type Rules, type Session, type Skills } from './api';
import { AppShell, ADMIN_VIEW_GROUP, VIEWS, type ViewId } from './AppShell';
import { loadBilling, PlanPicker, PortalButton, type Billing } from './Billing';
import { claimTab, forgetTab, keepOrg, keptOrg, keepView, keptView, takeResume } from './kit';
import { AdminView } from './views/AdminView';
import { ChecksView } from './views/ChecksView';
import { DecisionsView } from './views/DecisionsView';
import { NO_FILTERS, ReviewsView, type ReviewFilters } from './views/ReviewsView';
import { RulesView } from './views/RulesView';
import { SkillsView } from './views/SkillsView';
import { SettingsView } from './views/SettingsView';
import { Centered, LoadError, NoOrg, NothingYet, NotOn, OutdatedRepos, PlanEnded, PublicOnly, SignIn, Spinning } from './views/States';

const ALL_VIEWS = [...VIEWS, ADMIN_VIEW_GROUP].flatMap((g) => g.items.map((i) => i.id));
/**
 * The view in the address, such as #rules, so a reload or a shared link opens the same view. A new
 * sign-in comes back from GitHub without it, so the view kept for this tab comes next.
 */
function fromHash(): ViewId {
  const id = window.location.hash.slice(1) as ViewId;
  if (ALL_VIEWS.includes(id)) return id;
  const kept = keptView() as ViewId | null;
  return kept && ALL_VIEWS.includes(kept) ? kept : 'reviews';
}

type View = { kind: 'loading' } | { kind: 'ready'; at: number; overview: Overview; decisions: Decision[]; total: number; rules: Rules | null; skills: Skills | null; checks: Checks | null; billing: Billing | null; aiSettings: AiSettings | null; aiStale: boolean } | { kind: 'off'; billing: Billing | null } | { kind: 'error' };

export default function Dashboard() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const [session, setSession] = useState<Session | null>(() => (params.has('code') ? null : rememberedSession()));
  const [signingIn, setSigningIn] = useState(params.has('code'));
  const [failed, setFailed] = useState(false);
  // GitHub sends a cancelled sign-in back with an error and no code.
  const [cancelled] = useState(() => params.has('error') && !params.has('code'));
  const [resume, setResume] = useState<string | null>(null);
  // The Reviews view's time and light filters, kept here so they stay set across views and refreshes.
  const [filters, setFilters] = useState<ReviewFilters>(NO_FILTERS);
  const [orgId, setOrgId] = useState<number | null>(() => keptOrg());
  const pickOrg = (id: number) => {
    keepOrg(id);
    setResume(null);
    // Another org has other counts, so its Reviews view starts on all reviews.
    setFilters(NO_FILTERS);
    setOrgId(id);
  };
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [tab, setTab] = useState<ViewId>(() => fromHash());
  const [adminRefreshKey, setAdminRefreshKey] = useState(0);
  const pickTab = (id: ViewId) => {
    setTab(id);
  };

  // Coming back from GitHub with a sign-in code.
  useEffect(() => {
    if (!params.has('code')) {
      if (params.has('error')) tidyAddress();
      return;
    }
    let gone = false;
    finishSignIn(params)
      .then((s) => !gone && setSession(s))
      .catch(() => !gone && setFailed(true))
      .finally(() => {
        tidyAddress();
        if (!gone) setSigningIn(false);
      });
    return () => {
      gone = true;
    };
  }, [params]);

  // A different GitHub user signing in on this tab doesn't inherit the last one's drafts, org or view.
  useEffect(() => {
    if (session && claimTab(session.user.id)) {
      setOrgId(null);
      setTab('reviews');
    }
  }, [session]);

  const org = useMemo(() => {
    const orgs = session?.orgs ?? [];
    return orgs.find((o) => o.id === orgId) ?? orgs.find((o) => o.connected) ?? orgs[0] ?? null;
  }, [session, orgId]);

  const aiLoadSeq = useRef(0);
  const load = useCallback(() => {
    if (!session || !org) return () => undefined;
    let gone = false;
    aiLoadSeq.current += 1;
    setView({ kind: 'loading' });
    // The reviews are the page. If only the list of decisions fails, they still show.
    const decisions = loadDecisions(session, org.id).catch((err) => {
      if (err instanceof SignedOut || err instanceof NotConnected) throw err;
      return { decisions: [], total: 0 };
    });
    const rules = loadRules(session, org.id).catch((err) => {
      if (err instanceof SignedOut || err instanceof NotConnected) throw err;
      return null;
    });
    const skills = loadSkills(session, org.id).catch((err) => {
      if (err instanceof SignedOut || err instanceof NotConnected) throw err;
      return null;
    });
    const checks = loadChecks(session, org.id).catch((err) => {
      if (err instanceof SignedOut || err instanceof NotConnected) throw err;
      return null;
    });
    // What the org pays for. Without it the page still shows everything else, with no plan to pick.
    const billing = loadBilling(session, org.id).catch(() => null);
    const aiSettings = loadAiSettings(session, org.id).catch((err) => {
      if (err instanceof SignedOut || err instanceof NotConnected) throw err;
      return null;
    });
    Promise.all([loadOverview(session, org.id), decisions, rules, skills, checks, billing, aiSettings])
      .then(([overview, { decisions, total }, rules, skills, checks, billing, aiSettings]) => !gone && setView({ kind: 'ready', at: Date.now(), overview, decisions, total, rules, skills, checks, billing, aiSettings, aiStale: false }))
      .catch((err) => {
        if (gone) return;
        if (err instanceof SignedOut) {
          // The session ran out. GitHub sends a signed-in person straight back, so the page renews it by itself.
          if (mayRenew()) window.location.assign(signInUrl());
          else setSession(null);
        } else if (err instanceof NotConnected) void billing.then((b) => !gone && setView({ kind: 'off', billing: b }));
        else setView({ kind: 'error' });
      });
    return () => {
      gone = true;
    };
  }, [session, org]);
  const cancelLoad = useRef<() => void>(() => undefined);
  const reload = useCallback(() => {
    cancelLoad.current();
    cancelLoad.current = load();
  }, [load]);
  useEffect(() => {
    reload();
    return () => cancelLoad.current();
  }, [reload]);
  // The view on screen is kept for the tab and shown in the address, however it was reached.
  useEffect(() => {
    keepView(tab);
    const hash = tab === 'reviews' ? '' : `#${tab}`;
    if (window.location.hash !== hash) window.history.replaceState(null, '', window.location.pathname + window.location.search + hash);
    // Again once a sign-in has finished: tidying the code out of the address also drops the #view.
  }, [tab, signingIn]);
  // Someone who types another #view in the address goes there.
  useEffect(() => {
    const onHash = () => {
      const id = window.location.hash.slice(1) as ViewId;
      setResume(null);
      setTab(ALL_VIEWS.includes(id) ? id : 'reviews');
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  /** Reloads review AI settings for the active org. Returns true on success; marks displayed settings stale on failure. */
  const refreshAiSettings = async (): Promise<boolean> => {
    if (!session || !org) return false;
    const targetOrg = org.id;
    const seq = ++aiLoadSeq.current;
    try {
      const aiSettings = await loadAiSettings(session, targetOrg);
      if (aiLoadSeq.current !== seq) return true;
      setView((v) => (v.kind === 'ready' && v.overview.org.id === targetOrg ? { ...v, aiSettings, aiStale: false } : v));
      return true;
    } catch (err) {
      if (aiLoadSeq.current !== seq) return false;
      if (err instanceof SignedOut) {
        if (mayRenew()) window.location.assign(signInUrl());
        else setSession(null);
        return false;
      }
      if (err instanceof NotConnected) {
        reload();
        return false;
      }
      setView((v) => (v.kind === 'ready' && v.overview.org.id === targetOrg ? { ...v, aiStale: v.aiSettings ? true : v.aiStale } : v));
      return false;
    }
  };

  /** Runs a change. If the session ran out while the page was open, it signs in again, as loading does. */
  const signedIn = useCallback(async (change: () => Promise<void>): Promise<void> => {
    try {
      await change();
    } catch (err) {
      if (!(err instanceof SignedOut)) throw err;
      if (mayRenew()) window.location.assign(signInUrl());
      else setSession(null);
      // The change didn't happen. The page is on its way to a new sign-in, so there is nothing to show for it.
      throw err;
    }
  }, []);


  // A form whose save was cut off by a new sign-in opens again, once, with its text.
  useEffect(() => {
    if (view.kind !== 'ready') return;
    // A view, and after a # which of its forms, such as "skills#write".
    const again = takeResume();
    const target = again?.split('#')[0] as ViewId | undefined;
    if (!again || !target || !ALL_VIEWS.includes(target)) return;
    pickTab(target);
    setResume(again);
    toast.info('You were signed in again. Your text is still there: save it once more.');
    // Runs once each time the data is ready.
  }, [view.kind]);
  // The form has opened by now. Clear the mark, so a refresh or a new view doesn't open it again.
  // Keep settings#ai-repo until AiSettingsCard actually mounts and consumes it, so a failed initial load can still reopen the draft after retry.
  const clearResume = useCallback(() => setResume(null), []);
  useEffect(() => {
    if (resume && resume !== 'settings#ai-repo') setResume(null);
  }, [resume]);

  const isAdmin = session?.is_admin === true;
  const activeTab: ViewId = !org && isAdmin ? 'admin' : tab === 'admin' && !isAdmin ? 'reviews' : tab;

  // Keep the tab in sync when a non-admin lands on #admin or an admin with zero orgs lands on #reviews.
  useEffect(() => {
    if (session && activeTab !== tab) setTab(activeTab);
  }, [session, activeTab, tab]);

  if (signingIn) {
    return (
      <Centered>
        <Spinning>Signing you in</Spinning>
      </Centered>
    );
  }
  if (!session) {
    return (
      <Centered>
        <SignIn failed={failed} cancelled={cancelled} />
      </Centered>
    );
  }
  if (!org && !isAdmin) {
    return (
      <Centered>
        <NoOrg
          onSignOut={() => {
            forgetTab();
            void signOut(session);
            setSession(null);
          }}
        />
      </Centered>
    );
  }

  const isAdminTab = isAdmin && activeTab === 'admin';
  const ready = org && view.kind === 'ready' && view.overview.org.id === org.id ? view : null;
  return (
    <AppShell
      user={session.user}
      orgs={session.orgs}
      org={org}
      isAdmin={isAdmin}
      onPickOrg={pickOrg}
      view={activeTab}
      onView={(id) => {
        setResume(null);
        pickTab(id);
      }}
      loadedAt={!isAdminTab && ready ? ready.at : null}
      onRefresh={() => {
        if (isAdminTab) {
          setAdminRefreshKey((k) => k + 1);
          return;
        }
        if (resume !== 'settings#ai-repo') setResume(null);
        reload();
      }}
      onSignOut={() => {
        forgetTab();
        void signOut(session);
        setSession(null);
      }}
    >
      {isAdminTab ? (
        <AdminView
          session={session}
          refreshKey={adminRefreshKey}
          signedIn={signedIn}
          onGrantChanged={(changedOrgId) => {
            if (org && org.id === changedOrgId) reload();
          }}
        />
      ) : (
        <>
          {(view.kind === 'loading' || (view.kind === 'ready' && !ready)) && <Spinning>Loading reviews</Spinning>}
          {org && view.kind === 'off' && (
            <NotOn org={org}>
              {view.billing?.paddle && (
                <div className="grid gap-5">
                  <PlanPicker session={session} billing={view.billing} signedIn={signedIn} onOn={reload} />
                  {/* An org whose data was deleted can still have a plan on file: its invoices, and cancel, stay one click away. */}
                  {view.billing.can_manage && view.billing.subscription && (
                    <div>
                      <PortalButton session={session} orgId={org.id} signedIn={signedIn} />
                    </div>
                  )}
                </div>
              )}
            </NotOn>
          )}
          {org && ready?.overview.plan_ended && activeTab !== 'settings' && <PlanEnded org={org} canPick={ready.billing?.can_manage === true && ready.billing.paddle !== null} onPick={() => pickTab('settings')} />}
          {org && ready?.billing?.covers === 'public' && activeTab !== 'settings' && <PublicOnly org={org} canPick={ready.billing.can_manage && ready.billing.paddle !== null} onPick={() => pickTab('settings')} />}
          {ready && activeTab !== 'settings' && <OutdatedRepos overview={ready.overview} />}
          {view.kind === 'error' && <LoadError onRetry={reload} />}
          {org && ready && activeTab === 'reviews' && (ready.overview.reviews.length ? <ReviewsView overview={ready.overview} login={session.user.login} orgLogin={org.login} filters={filters} onFilters={setFilters} /> : ready.overview.plan_ended ? null : <NothingYet org={org} publicOnly={ready.billing?.covers === 'public'} />)}
          {org && ready && activeTab === 'rules' && (ready.rules ? (
            <RulesView
              key={org.id}
              orgId={org.id}
              rules={ready.rules}
              resume={resume === 'rules'}
              onAdd={async (rule) => {
                await signedIn(() => addRule(session, org.id, rule));
                // The rule is in. If only the fresh list fails to load, that isn't a failed Add: saying so would invite a second one.
                const rules = await loadRules(session, org.id).catch(() => null);
                if (rules) setView((v) => (v.kind === 'ready' ? { ...v, rules } : v));
              }}
              onRemove={async (rule) => {
                await signedIn(() => removeRule(session, org.id, rule.id));
                setView((v) => (v.kind === 'ready' && v.rules ? { ...v, rules: { ...v.rules, rules: v.rules.rules.filter((x) => x.id !== rule.id) } } : v));
              }}
            />
          ) : <LoadError onRetry={reload} what="rules" />)}
          {org && ready && activeTab === 'skills' && (
            <SkillsView
              key={org.id}
              session={session}
              signedIn={signedIn}
              orgId={org.id}
              skills={ready.skills}
              onRetry={reload}
              resume={resume}
              onAdd={async (skill) => {
                await signedIn(() => addSkill(session, org.id, skill));
                // The skill is in. If only the fresh list fails to load, that isn't a failed Add.
                const skills = await loadSkills(session, org.id).catch(() => null);
                if (skills) setView((v) => (v.kind === 'ready' ? { ...v, skills } : v));
              }}
              onRemove={async (skill) => {
                await signedIn(() => removeSkill(session, org.id, skill.id));
                setView((v) => (v.kind === 'ready' && v.skills ? { ...v, skills: { ...v.skills, skills: v.skills.skills.filter((x) => x.id !== skill.id) } } : v));
              }}
            />
          )}
          {org && ready && activeTab === 'checks' && (ready.checks ? (
            <ChecksView
              key={org.id}
              orgId={org.id}
              checks={ready.checks}
              resume={resume === 'checks'}
              onAdd={async (check) => {
                await signedIn(() => addCheck(session, org.id, check));
                // The check is in. If only the fresh list fails to load, that isn't a failed Add.
                const checks = await loadChecks(session, org.id).catch(() => null);
                if (checks) setView((v) => (v.kind === 'ready' ? { ...v, checks } : v));
              }}
              onRemove={async (check) => {
                await signedIn(() => removeCheck(session, org.id, check.id));
                setView((v) => (v.kind === 'ready' && v.checks ? { ...v, checks: { ...v.checks, checks: v.checks.checks.filter((x) => x.id !== check.id) } } : v));
              }}
            />
          ) : <LoadError onRetry={reload} what="checks" />)}
          {org && ready && activeTab === 'decisions' && (
            <DecisionsView
              decisions={ready.decisions}
              total={ready.total}
              onForget={async (d) => {
                await signedIn(() => forgetDecision(session, org.id, d.id));
                // Only counts down if the decision was still in the list: a reload in between already left it out.
                setView((v) => (v.kind === 'ready' ? { ...v, decisions: v.decisions.filter((x) => x.id !== d.id), total: v.decisions.some((x) => x.id === d.id) ? v.total - 1 : v.total } : v));
              }}
            />
          )}
          {org && ready && activeTab === 'settings' && (
            <SettingsView
              key={org.id}
              org={org}
              overview={ready.overview}
              canDelete={ready.overview.can_delete === true}
              session={session}
              billing={ready.billing}
              aiSettings={ready.aiSettings}
              aiStale={ready.aiStale}
              planEnded={ready.overview.plan_ended === true}
              resume={resume}
              onResumeHandled={clearResume}
              onSaveAiSettings={async (input) => {
                await signedIn(() => saveAiSettings(session, org.id, input));
                return refreshAiSettings();
              }}
              onRetryAiSettings={refreshAiSettings}
              onRemoveAiOverride={async (repoId) => {
                const targetOrg = org.id;
                await signedIn(() => removeAiOverride(session, targetOrg, repoId));
                aiLoadSeq.current += 1;
                setView((v) =>
                  v.kind === 'ready' && v.overview.org.id === targetOrg && v.aiSettings
                    ? { ...v, aiSettings: { ...v.aiSettings, overrides: v.aiSettings.overrides.filter((o) => o.repo_id !== repoId) } }
                    : v,
                );
              }}
              signedIn={signedIn}
              onBillingChanged={reload}
              onDelete={async (confirm) => {
                await signedIn(() => deleteOrgData(session, org.id, confirm));
                toast.success(`The data stored for ${org.login} is deleted.`);
                // The server decided: an org that pays keeps its dashboard, empty, and any other is off now.
                reload();
              }}
            />
          )}
        </>
      )}
    </AppShell>
  );
}
