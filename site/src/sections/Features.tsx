import { useEffect, useState } from 'react';
import MagicBento, { type MagicBentoItem } from '../components/reactbits/MagicBento';
import { DASHBOARD, SETUP } from '../links';
import { Check, Container, Pill, SectionHead } from '../ui';

function Thread() {
  return (
    <div className="flex flex-col gap-2.5 text-[13px]">
      <div className="mb-2 rounded-[10px] bg-panel p-3 hairline">
        <p className="flex items-center justify-between gap-3 text-[11px] text-ink-4">
          <span>Saved decisions</span>
          <span className="font-mono">14 decisions</span>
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
        <Check className="size-3.5 shrink-0" /> Remembered for this repo.
      </Pill>
    </div>
  );
}

function RuleExample({ file, rule }: { file: string; rule: string }) {
  return (
    <div className="rounded-[10px] bg-panel p-3 text-[13px] leading-relaxed text-ink-2 hairline">
      <p className="mb-1.5 font-mono text-xs text-action">{file}</p>
      {rule}
    </div>
  );
}

function ReviewHistory() {
  return (
    <div className="space-y-2">
      {[
        ['web', 'gggygggggrggggyygggg'],
        ['api', 'ggygggrgggggggggyggg'],
        ['mobile', 'gggggyrggggyyggggggg'],
      ].map(([repo, reviews]) => (
        <div key={repo} className="flex items-center justify-between gap-4 rounded-[7px] bg-panel px-3 py-2 hairline">
          <span className="font-mono text-[13px] text-ink-2">{repo}</span>
          <div className="flex h-4 gap-0.5">
            {Array.from(reviews, (light, index) => (
              <span key={index} className={`w-[3px] rounded-[1px] ${light === 'g' ? 'bg-safe' : light === 'y' ? 'bg-human' : 'bg-blocked'}`} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Updates() {
  return (
    <div className="space-y-2 rounded-[10px] bg-panel p-3 hairline">
      {['web', 'api', 'mobile'].map((repo, index) => (
        <p key={repo} className="flex items-center gap-2 text-[13px] text-ink-2">
          <Check className="size-4 text-safe-ink" />
          <span className="font-mono">{repo}</span>
          <span className="ml-auto text-ink-3">{index ? 'Update PR opened' : 'Up to date'}</span>
        </p>
      ))}
    </div>
  );
}

const items: MagicBentoItem[] = [
  {
    label: 'Review memory',
    title: 'Explain a decision once',
    description: 'When you decline a finding, later reviews of that file can reuse your reason. If the code changes, the reviewer checks whether it still applies.',
    visual: <Thread />,
    href: '/docs/customize/#team-memory',
    colSpan: 2,
    rowSpan: 2,
  },
  {
    label: 'Rules',
    title: 'Set review rules',
    description: 'Apply a rule across the organization or to a single repo.',
    visual: <RuleExample file="src/billing/**" rule="Store amounts in whole cents." />,
    href: '/docs/customize/#rules-and-files-that-always-need-a-human',
  },
  {
    label: 'Custom checks',
    title: 'Ask a yes or no question',
    description: 'Get a separate GitHub check when matching files change.',
    visual: <RuleExample file="locales/*.json" rule="Are all new keys translated?" />,
    href: '/docs/customize/#custom-checks',
  },
  {
    label: 'Human review',
    title: 'Flag sensitive files',
    description: 'Mark changes that should always get a human review.',
    visual: <RuleExample file="migrations/*.sql" rule="Needs a human" />,
    href: '/docs/customize/#rules-and-files-that-always-need-a-human',
  },
  {
    label: 'Skills',
    title: 'Reuse your playbooks',
    description: 'Pick a skill folder or write instructions in the dashboard.',
    visual: <RuleExample file="SKILL.md" rule="Use for changes to refunds." />,
    href: '/docs/customize/#skills',
  },
  {
    label: 'Dashboard',
    title: 'See which pull requests need you',
    description: 'Filter reviews by verdict and date, track review times and open the pull request on GitHub.',
    visual: <ReviewHistory />,
    href: DASHBOARD,
    colSpan: 2,
  },
  {
    label: 'Repository updates',
    title: 'Update all repos in one pass',
    description: 'Setup checks versions in parallel and opens a pull request in each repo that needs an update. You decide when to merge.',
    visual: <Updates />,
    href: SETUP,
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
          eyebrow="For teams"
          title="Give every repo the same review standards."
          lead="Start with AGENTS.md or Markdown rules in your repo for free. Light adds a shared dashboard, team memory and custom checks. Public repositories get Light free."
        />
        <div className="mt-14">
          <MagicBento items={items} columns={4} minCellWidth={258} rowHeight={small ? 268 : 278} textAutoHide={false} gap={14} radius={14} glowColor="#8fabf6" clickEffect enableTilt={false} enableMagnetism={false} />
        </div>
      </Container>
    </section>
  );
}
