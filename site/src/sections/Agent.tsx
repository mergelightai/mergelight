import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { useState, type CSSProperties } from 'react';
import { siClaude, siCursor, siGooglegemini } from 'simple-icons';
import { CODEX_PATH } from '../brandIcons';
import { ArrowRightIcon } from '../lib/icons';
import { BUTTON, Container } from '../ui';
import styles from './Agent.module.css';

const agents = [
  { name: 'Claude Code', path: siClaude.path, color: '#f39069', tile: styles.claude },
  { name: 'Codex', path: CODEX_PATH, color: '#6db9ed', tile: styles.codex },
  { name: 'Cursor', path: siCursor.path, color: '#d1d1d4', tile: styles.cursor },
  { name: 'Antigravity', path: siGooglegemini.path, color: '#92a7ff', tile: styles.antigravity },
];

export default function Agent() {
  const [selected, setSelected] = useState(0);
  const agent = agents[selected];

  return (
    <section
      id="agent"
      className={`${styles.section} relative border-t border-line py-20 text-center sm:py-24 lg:py-[clamp(96px,7vw,120px)]`}
      style={{ '--agent-color': agent.color } as CSSProperties}
    >
      <Container>
        <h2 className={styles.title} aria-live="polite" aria-atomic="true">
          Ask{' '}
          <span key={agent.name} className="inline-block text-(--agent-color) motion-safe:animate-in motion-safe:slide-in-from-bottom-1">
            {agent.name}
          </span>{' '}
          <br className="min-[660px]:hidden" />
          to fix it.
        </h2>
        <p className="mx-auto mt-5 max-w-[31em] text-[clamp(15px,1.42vw,18px)] leading-[1.56] tracking-[-0.015em] text-balance text-ink-2">
          Connect once. Your agent can read Mergelight’s review, make the changes and run your tests.
        </p>

        <RadioGroup className={styles.dock} aria-label="Choose your coding agent" value={selected} onValueChange={setSelected}>
          {agents.map(({ name, path, tile }, index) => (
            <Radio.Root key={name} value={index} className={styles.option}>
              <span className={`${styles.tile} ${tile}`}>
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="size-2/3">
                  <path fillRule="evenodd" d={path} />
                </svg>
              </span>
              <span className={styles.label}>{name}</span>
            </Radio.Root>
          ))}
        </RadioGroup>

        <a href="/docs/agents/#setup" className={`${BUTTON.primary} group mt-3 min-w-[190px]`}>
          Connect {agent.name} <ArrowRightIcon className="size-4 motion-safe:transition-transform group-hover:translate-x-0.5" />
        </a>
      </Container>
    </section>
  );
}
