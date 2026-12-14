import { useEffect, useState } from 'react';
import { siClaude } from 'simple-icons';
import MagicBento, { type MagicBentoItem } from '../components/reactbits/MagicBento';
import { OPENAI_PATH } from '../brandIcons';
import { Caps, Check, Container, Pill, SectionHead } from '../ui';

function Thread() {
  return (
    <div className="flex flex-col gap-2.5 text-[13px]">
      <div className="mb-2 rounded-[10px] bg-panel p-3 hairline">
        <p className="flex items-center justify-between gap-3 text-[11px] text-ink-4">
          <span>What Mergelight knows about this repo</span>
          <span className="font-mono">14 learnings</span>
        </p>
        <ul className="mt-2 space-y-1.5 text-[12.5px] text-ink-3">
          {['Migrations always run inside a transaction', 'Feature flags are read once at boot', 'Admin routes are internal only'].map((l) => (
            <li key={l} className="flex items-center gap-2"><span className="size-1 rounded-full bg-ink-4" />{l}</li>
          ))}
        </ul>
      </div>
      <div className="max-w-[88%] rounded-[10px] rounded-tl-[4px] bg-panel px-3 py-2 hairline">
        <p className="flex items-center gap-1.5 text-[11px] text-ink-4">
          <img src="/logo.png" alt="" className="size-3.5 rounded-[3px]" /> mergelight-ai
          <Pill tone="human" className="ml-1 h-[18px] px-1.5 text-[11px]">Risk</Pill>
        </p>
        <p className="mt-1 text-ink-2">user.profile could be null here.</p>
      </div>
      <div className="ml-auto max-w-[80%] rounded-[10px] rounded-tr-[4px] bg-well px-3 py-2 text-ink-2 hairline">
        It's guarded by requireProfile() in every route.
      </div>
      <Pill tone="safe" className="h-auto self-start whitespace-normal py-1">
        <Check className="size-3.5 shrink-0" /> Learned for this repo. Won't flag it again.
      </Pill>
    </div>
  );
}

function Checks() {
  return (
    <div className="flex flex-col gap-1.5 text-[12.5px]">
      {[
        ['review', 'Reviewed 12 files', true],
        ['triage', '1 bug, 2 collapsed', true],
        ['follow-up', 'Waits for your plan', false],
      ].map(([n, d, ok]) => (
        <p key={n as string} className="flex items-center gap-2 rounded-[7px] bg-panel px-2.5 py-1 hairline">
          {ok ? <span className="grid size-3.5 place-items-center rounded-full bg-safe text-panel"><Check className="size-2.5" /></span> : <span className="size-3.5 rounded-full border-2 border-ink-4/50" />}
          <span className="font-medium text-ink">{n as string}</span>
          <span className="truncate text-ink-4">{d as string}</span>
        </p>
      ))}
    </div>
  );
}

function Comment() {
  return (
    <div className="rounded-[10px] bg-panel p-3 text-[12.5px] hairline">
      <p className="flex items-center gap-1.5 text-[11px] text-ink-4">
        <img src="/logo.png" alt="" className="size-3.5 rounded-[3px]" /> mergelight-ai <span className="ml-auto italic">edited</span>
      </p>
      <p className="mt-1.5 font-medium text-ink">Safe to merge after 1 fix.</p>
      <p className="mt-1.5 flex items-center gap-3 font-mono text-[11.5px]">
        <span className="flex items-center gap-1.5 text-safe-ink"><span className="size-1.5 rounded-full bg-safe" />3 resolved</span>
        <span className="flex items-center gap-1.5 text-blocked-ink"><span className="size-1.5 rounded-full bg-blocked" />1 open</span>
      </p>
    </div>
  );
}

function Rules() {
  return (
    <div className="flex flex-wrap gap-1.5">
      {['Ignore style', 'Flag migrations', 'Skip generated', 'Tests first', 'No nitpicks', 'Small PRs'].map((r) => (
        <Pill key={r}>{r}</Pill>
      ))}
    </div>
  );
}

function Private() {
  return (
    <div className="flex items-center gap-3">
      <div className="grid size-14 shrink-0 place-items-center rounded-[10px] bg-safe/[0.12] text-safe-ink shadow-[inset_0_0_0_1px_rgb(112_160_124/0.32)]">
        <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3 4.5 6v5.5c0 4.5 3.2 8.2 7.5 9.5 4.3-1.3 7.5-5 7.5-9.5V6L12 3Z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      </div>
      <div className="space-y-0.5 text-[13px] leading-snug text-ink-3">
        <p>Code: <span className="text-ink">your CI</span></p>
        <p>Login: <span className="text-ink">your secrets</span></p>
        <p>Usage: <span className="text-ink">your plan</span></p>
      </div>
    </div>
  );
}

function Plans() {
  // The dashboard's bars: amber for a plan near its limit, green for one with room.
  const bar = (label: string, icon: React.ReactNode, used: number, tone: string) => (
    <div className="flex-1">
      <div className="flex items-center justify-between text-[13px]">
        <span className="flex items-center gap-2 font-medium text-ink">{icon}{label}</span>
        <Caps>{used}% used</Caps>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-track">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${used}%` }} />
      </div>
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      {bar(
        'Claude Max',
        <svg viewBox="0 0 24 24" className="size-4" fill="#D97757" aria-hidden="true"><path d={siClaude.path} /></svg>,
        92,
        'bg-human',
      )}
      {bar(
        'ChatGPT Pro',
        <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden="true"><path d={OPENAI_PATH} fillRule="evenodd" /></svg>,
        38,
        'bg-safe',
      )}
    </div>
  );
}

function Agent() {
  return (
    <div className="overflow-hidden rounded-[10px] bg-panel px-3 py-2.5 font-mono text-[12px] leading-5 hairline [&>p]:truncate">
      <p><span className="text-ink">list_findings</span> <span className="text-ink-4">returned 1 bug, 2 hardening</span></p>
      <p><span className="text-safe-ink">fix</span> <span className="text-ink-3">cart.ts:54, tests pass</span></p>
      <p><span className="text-ink-2">leave</span> <span className="text-ink-3">2 hardening, not worth the change</span></p>
      <p><span className="text-ink">mark_finding_handled</span> <span className="text-ink-4">1 fixed</span></p>
    </div>
  );
}

const items: MagicBentoItem[] = [
  {
    label: 'Memory',
    title: 'Learns from every reply',
    description: 'Decline a finding with a reason and Mergelight remembers it for the whole repo. No more "reviewed, ignore" comments in your code.',
    visual: <Thread />,
    colSpan: 2,
    rowSpan: 2,
  },
  { label: 'Status', title: 'Live checks', description: 'A reason on every state. Your agent can watch them too.', visual: <Checks /> },
  { label: 'Comments', title: 'One comment', description: 'Updated in place, never a wall of notifications.', visual: <Comment /> },
  { label: 'Rules', title: 'Rules for every repo', description: 'Set them once for the whole org.', visual: <Rules /> },
  { label: 'Privacy', title: 'Private by design', description: 'Your code and your login stay in your CI.', visual: <Private /> },
  {
    label: 'Plans',
    title: 'Uses both of your plans',
    description: 'When one subscription nears its limit, the next review runs on the other.',
    visual: <Plans />,
    colSpan: 2,
  },
  {
    label: 'Agents',
    title: 'Your agent closes the loop',
    description: 'Over MCP, your agent fixes the real findings and replies to the rest.',
    visual: <Agent />,
    colSpan: 2,
  },
];

export default function Features() {
  const [small, setSmall] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const on = () => setSmall(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return (
    <section id="features" className="relative border-t border-line py-28 sm:py-36">
      <Container>
        <SectionHead
          eyebrow="Built for teams that ship"
          title="Everything a good reviewer does."
          lead="And nothing that slows you down. These come with the hosted app."
        />
        <div className="mt-14">
          <MagicBento items={items} columns={4} minCellWidth={258} rowHeight={small ? 268 : 250} textAutoHide={false} gap={14} radius={14} glowColor="#8fabf6" clickEffect enableTilt={false} enableMagnetism={false} />
        </div>
      </Container>
    </section>
  );
}
