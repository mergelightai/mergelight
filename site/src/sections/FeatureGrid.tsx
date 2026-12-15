import type { CSSProperties, ReactNode } from 'react';
import MagicBento, { type MagicBentoItem } from '../components/reactbits/MagicBento';
import { ArrowUpRightIcon, CheckIcon } from '../lib/icons';
import { DASHBOARD, SETUP } from '../links';
import { Portrait } from './TeamIllustration';
import styles from './FeatureGrid.module.css';

function Decision() {
  return (
    <div className={styles.papers}>
      <div className={styles.note}>
        <svg viewBox="0 0 32 77" className={styles.clip} fill="none" strokeLinecap="round" strokeWidth="4">
          <path d="M5 22V15A11 11 0 0 1 27 15V60A10 10 0 0 1 7 60V31A5 5 0 0 1 17 31V57" stroke="#88786b" />
          <path d="M5 22V15A11 11 0 0 1 27 15V60A10 10 0 0 1 7 60V31A5 5 0 0 1 17 31V57" stroke="#fff9ee" strokeWidth="1.5" />
        </svg>
        <div>
          Our gift cards
          <br />
          <span>
            never
            <svg viewBox="0 0 100 12" fill="none">
              <path d="M2 9Q30 2 98 3Q64 4 25 10" stroke="#d46f4e" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>{' '}
          expire.
        </div>
        <small>
          <CheckIcon strokeWidth={2.5} /> Remembered
        </small>
      </div>
    </div>
  );
}

function ReviewBadge() {
  return (
    <div className={styles.badge}>
      <svg viewBox="0 0 72 72" fill="none">
        <Portrait index={0} />
      </svg>
      <span />
    </div>
  );
}

// The dashboard preview uses one light per example review.
const history = [
  ['Web', 'gggygggggrggggyygggggggg'],
  ['Mobile', 'gggggyrggggyygggggggyggg'],
  ['API', 'ggygggrgggggggggygggrggy'],
];

function History() {
  return (
    <div className={styles.history}>
      {history.map(([project, reviews]) => (
        <div key={project}>
          {project}
          <span>
            {Array.from(reviews, (light, index) => (
              <i key={index} className={light === 'g' ? 'bg-safe-ink' : light === 'y' ? 'bg-human-ink' : 'bg-blocked-ink'} />
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

function Updates() {
  return (
    <div className={styles.folders}>
      <span />
      <span />
      <span />
      <svg viewBox="0 0 36 36" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M30 14a12.5 12.5 0 0 0-22-3l-2 3m0-8v8h8M6 22a12.5 12.5 0 0 0 22 3l2-3m0 8v-8h-8" />
      </svg>
    </div>
  );
}

type Feature = {
  title: string;
  description: string;
  art: ReactNode;
  href: string;
  layout?: 'memory' | 'wide';
};

const features: Feature[] = [
  {
    title: 'Explain it once.',
    description: 'Dismiss a finding and say why. Mergelight checks your reason against future changes to that file.',
    art: <Decision />,
    href: '/docs/customize/#team-memory',
    layout: 'memory',
  },
  {
    title: 'Review rules',
    description: 'Set a rule for one project or your whole team.',
    art: <div className={styles.ruler} />,
    href: '/docs/customize/#rules-and-files-that-always-need-a-human',
  },
  {
    title: 'Custom checks',
    description: 'Turn “Is every label translated?” into a GitHub check.',
    art: (
      <div className={styles.check}>
        <CheckIcon strokeWidth={3} />
      </div>
    ),
    href: '/docs/customize/#custom-checks',
  },
  {
    title: 'Human review',
    description: 'Have a teammate check changes to billing.',
    art: <ReviewBadge />,
    href: '/docs/customize/#rules-and-files-that-always-need-a-human',
  },
  {
    title: 'Team playbooks',
    description: 'Give Mergelight your team’s refund checklist.',
    art: (
      <div className={styles.book}>
        <span />
      </div>
    ),
    href: '/docs/customize/#skills',
  },
  {
    title: 'Review dashboard',
    description: 'See what’s blocked and which pull requests need your attention.',
    art: <History />,
    href: DASHBOARD,
    layout: 'wide',
  },
  {
    title: 'Update every project',
    description: 'Open all Mergelight updates at once. Merge when you’re ready.',
    art: <Updates />,
    href: SETUP,
    layout: 'wide',
  },
];

const items: MagicBentoItem[] = features.map(({ title, description, art, href, layout }) => ({
  id: title,
  href,
  colSpan: layout ? 2 : 1,
  rowSpan: layout === 'memory' ? 2 : 1,
  content: (
    <div className={styles.feature} data-layout={layout}>
      <ArrowUpRightIcon className={styles.arrow} />
      <div aria-hidden="true" className={styles.art}>
        {art}
      </div>
      <div className={styles.copy}>
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
    </div>
  ),
}));

export default function FeatureGrid() {
  return (
    <MagicBento
      className={styles.grid}
      items={items}
      columns={4}
      minCellWidth={222}
      gap={14}
      radius={16}
      style={{ gridAutoRows: 'auto', '--mb-pad': '0px' } as CSSProperties}
      glowColor="#8fabf6"
      textAutoHide={false}
    />
  );
}
