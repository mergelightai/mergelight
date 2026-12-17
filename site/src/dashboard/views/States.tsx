// The dashboard's states other than its views: signing in, signed out, loading, and the ones that explain why there is nothing to show.
import type { ReactNode } from 'react';
import { LoaderCircleIcon, LockIcon } from '@/lib/icons';
import { Button } from '@/components/ui/button';
import { ADD_REPOS_URL, SERVER, signInUrl, type Org, type Overview } from '../api';
import { ViewHeader } from '../AppShell';
import { outdatedRepos } from '../format';
import { Code, GlassCard } from '../kit';

function GitHubMark({ className = 'size-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.23 1.88.87 2.34.67.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.83-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.19c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

const LINK = 'text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground';

/** A page with no menu: the logo on top and one card in the middle. */
export function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-panel text-ink">
      <header className="flex items-center px-6 py-5">
        <a href="/" className="flex items-center gap-2.5 text-[15px] font-semibold tracking-[-0.01em] text-ink">
          <img src="/logo.png" alt="" className="size-7 rounded-lg" /> Mergelight
        </a>
      </header>
      <main className="flex flex-1 items-start justify-center px-5 pb-20 pt-[8vh]">{children}</main>
    </div>
  );
}

export function Spinning({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center justify-center gap-3 py-24 text-sm text-muted-foreground">
      <LoaderCircleIcon className="size-[18px] animate-spin motion-reduce:animate-none" /> {children}
    </p>
  );
}

export function SignIn({ failed, cancelled }: { failed: boolean; cancelled: boolean }) {
  return (
    <div className="w-full max-w-[420px]">
      <div className="grid justify-items-center rounded-[16px] bg-shell px-8 pb-8 pt-9 text-center hairline">
        <img src="/logo-animated.svg" alt="" width={72} height={72} className="size-[72px] rounded-[18px] shadow-[0_0_0_1px_rgb(255_255_255/0.08),0_14px_40px_-12px_rgb(0_0_0/0.8)]" />
        <h1 className="mt-5 text-[26px] font-semibold leading-tight tracking-[-0.02em] text-ink">Your reviews, in one place</h1>
        <p className="mt-2.5 max-w-[320px] text-[15px] leading-relaxed text-ink-3">See what Mergelight found across your repositories. You only see repositories GitHub shows you.</p>
        {failed && <p className="mt-4 text-[13px] text-human-ink">Sign-in didn't work. Please try again.</p>}
        {cancelled && !failed && <p className="mt-4 text-[13px] text-muted-foreground">Sign-in was cancelled.</p>}
        <Button size="lg" className="mt-7 h-11 w-full gap-2.5 text-[15px]" nativeButton={false} render={<a href={signInUrl()} />}>
          <GitHubMark className="size-[18px]" /> Continue with GitHub
        </Button>
      </div>
      <p className="flex items-start justify-center gap-2 px-6 pb-2 pt-3.5 text-center text-[13px] leading-relaxed text-ink-4">
        <LockIcon className="mt-[3px] size-3.5 shrink-0" />
        <span>The dashboard holds numbers about each review, and the findings your team declined, with who declined each one and why. Never your code.</span>
      </p>
    </div>
  );
}

export function NoOrg({ onSignOut }: { onSignOut: () => void }) {
  return (
    <GlassCard className="w-full max-w-lg">
      <h2 className="text-[16px] font-medium text-ink">No repositories to show</h2>
      <p className="mt-2 text-[14px] leading-relaxed text-ink-3">
        The dashboard shows the repositories Mergelight AI, the app that posts the reviews, is installed on, and this sign-in has none.{' '}
        <a href={ADD_REPOS_URL} target="_blank" rel="noreferrer" className={LINK}>
          Add your org or repositories
        </a>
        , then{' '}
        <a href={signInUrl()} className={LINK}>
          sign in again
        </a>
        .
      </p>
      <Button variant="secondary" className="mt-5" onClick={onSignOut}>
        Sign out
      </Button>
    </GlassCard>
  );
}

/** An org with nothing stored. children: the plan picker, when this server sells plans. */
export function NotOn({ org, children }: { org: Org; children?: ReactNode }) {
  return (
    <>
      <ViewHeader title={org.login} />
      <GlassCard className="max-w-2xl">
        <h2 className="text-[16px] font-medium text-ink">The dashboard isn't on for {org.login}</h2>
        {children ? (
          <>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-3">Nothing is stored for {org.login}, and reviews work as always. Pick a plan to turn the dashboard on: reviews that send to it then remember what your team declined, and follow your rules, skills and checks. A repository's workflow sends to it with one line, shown once the dashboard is on.</p>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-3">
              No Mergelight review in a repository yet?{' '}
              <a href="/setup/" target="_blank" rel="noreferrer" className={LINK}>
                The setup page adds it, in a new tab
              </a>
              , before or after you pick a plan.
            </p>
            <div className="mt-6">{children}</div>
          </>
        ) : (
          <p className="mt-2 text-[14px] leading-relaxed text-ink-3">Nothing is stored for {org.login}, so there is nothing to show. Reviews work as always. The dashboard is being built, and turning it on for an org isn't open to everyone yet.</p>
        )}
      </GlassCard>
    </>
  );
}

/** Above every view while only the org's public repositories use the dashboard, for free. */
export function PublicOnly({ org, canPick, onPick }: { org: Org; canPick: boolean; onPick: () => void }) {
  return (
    <div role="status" className="mb-6 flex max-w-3xl flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[12px] bg-strip px-4 py-3 text-[13.5px] leading-relaxed text-ink-3 hairline">
      <p>Light is free for {org.login}'s public repositories. Reviews of its private and internal repositories don't use the dashboard, and rules, skills and checks set for them aren't used.</p>
      {canPick && (
        <Button size="sm" variant="outline" onClick={onPick}>
          Pick a plan
        </Button>
      )}
    </div>
  );
}

/** Above every view when one or more pinned repositories are behind @v0's latest release. */
export function OutdatedRepos({ overview }: { overview: Overview }) {
  const behind = outdatedRepos(overview);
  if (!behind.length || !overview.latest_version) return null;
  const latest = overview.latest_version;
  const one = behind.length === 1 ? behind[0]! : null;
  return (
    <div role="status" className="mb-6 flex max-w-3xl flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[12px] bg-human/[0.12] px-4 py-3 text-[13.5px] leading-relaxed text-human-ink">
      <p>
        {one
          ? `${one.name} is pinned to ${one.action_version}, and ${latest} is out. Update it or switch to @v0 so future releases arrive automatically. Its version refreshes on the first review after the update merges.`
          : `${behind.length} repositories are pinned to an older Mergelight version (latest is ${latest}). Update them all at once or switch to @v0 so they stay current. Each repo's version refreshes on its first review after the update merges.`}
      </p>
      <Button size="sm" variant="outline" nativeButton={false} render={<a href="/setup/" target="_blank" rel="noreferrer" />}>
        {one ? 'Update repo' : 'Update repos'}
      </Button>
    </div>
  );
}

/** Above every view while the org's plan has ended or is paused: what that means, and where to pick a plan again. */
export function PlanEnded({ org, canPick, onPick }: { org: Org; canPick: boolean; onPick: () => void }) {
  return (
    <div role="status" className="mb-6 flex max-w-3xl flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[12px] bg-human/[0.12] px-4 py-3 text-[13.5px] leading-relaxed text-human-ink">
      <p>The Mergelight plan for {org.login} ended or is paused. Reviews run without the rules, skills, checks and saved decisions on the dashboard, and nothing new can be added there. What is stored stays until an owner deletes it.</p>
      {canPick && (
        <Button size="sm" variant="outline" onClick={onPick}>
          Pick a plan
        </Button>
      )}
    </div>
  );
}

export function LoadError({ onRetry, what, busy = false, note }: { onRetry: () => void; what?: string; busy?: boolean; note?: string | null }) {
  return (
    <GlassCard className="max-w-2xl">
      <h2 className="text-[16px] font-medium text-ink">{what ? `Your ${what} couldn't load` : "The dashboard couldn't load"}</h2>
      <p className="mt-2 text-[14px] text-ink-3">{what ? 'The Mergelight server answered with an error for this list. The other views work, and your reviews are not affected.' : "The Mergelight server didn't answer. Your reviews are not affected."}</p>
      {note && (
        <p role="alert" className="mt-3 text-[13px] text-blocked-ink">
          {note}
        </p>
      )}
      <Button className="mt-5" onClick={onRetry} disabled={busy}>
        {busy ? 'Retrying…' : 'Try again'}
      </Button>
    </GlassCard>
  );
}

/** How to send the first review's numbers. Shown when the dashboard is on and has nothing yet. */
export function NothingYet({ org, publicOnly = false }: { org: Org; publicOnly?: boolean }) {
  const which = publicOnly ? 'a public repository' : 'a repository';
  const hostedDefault = SERVER.replace(/\/+$/, '') === 'https://cloud.mergelight.dev';
  return (
    <>
      <ViewHeader
        eyebrow="Overview"
        title="Reviews"
        lead={
          hostedDefault
            ? `The dashboard is on for ${org.login}. Repositories on @v0 with id-token: write report here automatically; on an older or pinned version, add one line to ${which}'s workflow.`
            : `The dashboard is on for ${org.login}. Add id-token: write and one line to the Mergelight step in ${which}'s workflow, and its next review shows up here.`
        }
      />
      <div className="grid max-w-3xl gap-5">
        <GlassCard label="No reviews to show yet">
          <p className="mb-2 text-[12.5px] text-ink-3">
            In the workflow&apos;s <Code>permissions:</Code> block (keep any other permissions your workflow already uses):
          </p>
          <pre className="overflow-x-auto rounded-2xl bg-shell px-5 py-4 font-mono text-[13px] leading-6 text-muted-foreground">
            {`permissions:\n  contents: read\n  pull-requests: write\n  checks: write\n  `}
            <span className="text-safe-ink">{`id-token: write`}</span>
          </pre>
          <p className="mb-2 mt-4 text-[12.5px] text-ink-3">
            {hostedDefault ? (
              <>
                In your job&apos;s <Code>steps:</Code> (optional on <Code>@v0</Code>; required on older or pinned versions):
              </>
            ) : (
              <>
                In your job&apos;s <Code>steps:</Code>:
              </>
            )}
          </p>
          <pre className="overflow-x-auto rounded-2xl bg-shell px-5 py-4 font-mono text-[13px] leading-6 text-muted-foreground">
            {`- uses: mergelightai/mergelight@v0\n  with:\n    `}
            <span className="text-safe-ink">{`server: ${SERVER}`}</span>
          </pre>
          <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">A review then sends its numbers: the light, how many findings, which AI ran it and how long it took. It also sends the findings your team declined, with who declined each one and why. It never sends code.</p>
        </GlassCard>
        <p className="text-sm leading-relaxed text-muted-foreground">
          No Mergelight review in a repository yet, or pinned to an older version?{' '}
          <a href="/setup/" target="_blank" rel="noreferrer" className={LINK}>
            Add or update it on the setup page, in a new tab
          </a>
          .
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Already sending reviews?{publicOnly ? ' Only reviews of public repositories are kept. Otherwise' : ' Then'} they are in repositories this sign-in can't see.{' '}
          <a href={ADD_REPOS_URL} target="_blank" rel="noreferrer" className={LINK}>
            Add them on GitHub
          </a>
          , then{' '}
          <a href={signInUrl()} className={LINK}>
            sign in again
          </a>
          .
        </p>
      </div>
    </>
  );
}
