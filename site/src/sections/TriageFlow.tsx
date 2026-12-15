import { useInView } from 'motion/react';
import { useRef, useState } from 'react';
import mark from '../../../brand/mergelight-mark.svg';
import { Button } from '../components/ui/button';
import { ChevronDownIcon, CircleAlertIcon } from '../lib/icons';
import styles from './TriageFlow.module.css';

const notes = [
  { text: 'Rename this field' },
  { text: 'A gift card works twice', relevant: true },
  { text: 'Reword this comment' },
  { text: 'Shorten this name' },
  { text: 'Check the gift card balance', relevant: true },
  { text: 'Move this line' },
  { text: 'Add a blank line' },
  { text: 'Sort these names' },
];

function Connections() {
  const ref = useRef<HTMLDivElement>(null);
  const visible = useInView(ref);
  return (
    <div ref={ref} aria-hidden="true" className={styles.connections} data-visible={visible}>
      <svg viewBox="0 0 320 256" preserveAspectRatio="none" fill="none">
        {notes.map(({ text, relevant }, i) => {
          // Start each line at the middle of its row and converge on the mark.
          const y = ((i + 0.5) * 256) / notes.length;
          const path = `M0 ${y} C86 ${y} 75 128 160 128`;
          return (
            <g key={text} className={relevant ? styles.selected : undefined}>
              <path d={path} />
              <path d={path} pathLength="100" className={styles.pulse} style={{ animationDelay: `${-i * 0.71}s` }} />
            </g>
          );
        })}
        <g className={styles.selected}>
          <path d="M160 128H320" />
          <path d="M160 128H320" pathLength="100" className={styles.pulse} />
        </g>
      </svg>
      <div className={styles.logo}>
        <img src={mark} alt="" className="w-3/4" />
      </div>
    </div>
  );
}

export default function TriageFlow() {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="mx-auto max-w-[411px] text-center min-[660px]:max-w-[960px]">
      <div className="text-left min-[660px]:text-center">
        <h2 className="text-[clamp(30px,8.35vw,41px)] leading-[1.07] font-[555] tracking-[-0.046em] text-balance text-ink min-[660px]:text-[clamp(30px,4vw,52px)]">
          A review you’ll actually read.
        </h2>
        <p className="mx-auto mt-4 max-w-[36em] text-[clamp(15px,1.42vw,18px)] leading-[1.55] tracking-[-0.015em] text-pretty text-ink-2 min-[660px]:text-balance">
          Mergelight checks each concern, combines duplicates and skips the nitpicks.
        </p>
      </div>
      <div className={styles.flow} data-expanded={expanded}>
        <div className="relative min-w-0">
          <ul id="review-notes" className={styles.notes} aria-hidden={!expanded}>
            {notes.map(({ text, relevant }) => (
              <li key={text} className={relevant ? styles.selected : undefined}>
                {expanded && text}
              </li>
            ))}
          </ul>
          {!expanded && (
            <p className={styles.count}>
              <b className="text-[clamp(62px,7.5vw,98px)] leading-none font-medium tracking-[-0.07em] max-[660px]:text-[54px]">
                {notes.length}
              </b>
              <span className="text-[clamp(14px,1.5vw,19px)] text-ink-2">notes</span>
            </p>
          )}
        </div>
        <Connections />
        <div className="rounded-[15px] bg-linear-to-br from-strip to-shell p-[clamp(17px,2.2vw,30px)] shadow-[inset_0_0_0_1px_var(--color-edge-strong),0_15px_40px_-20px_#0007] max-[660px]:col-span-2 max-[660px]:mt-2.5">
          <p className="flex items-center gap-1.5 text-[clamp(13px,1.2vw,15px)] font-medium text-blocked-ink">
            <CircleAlertIcon className="size-[1.24em]" /> One bug to fix
          </p>
          <h3 className="mt-2.5 mb-2 text-[clamp(18px,2.1vw,27px)] leading-[1.17] font-[550] tracking-[-0.035em] text-balance text-ink">
            A gift card can be spent twice.
          </h3>
          <p className="text-[clamp(14px,1.24vw,16px)] leading-[1.44] tracking-[-0.01em] text-ink-2">
            After the first order, the card still shows its full balance.
          </p>
        </div>
      </div>
      <Button
        variant="link"
        aria-controls="review-notes"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="group mt-2 h-10 text-action-hover hover:text-ink hover:no-underline"
      >
        {expanded ? 'Hide the notes' : `See all ${notes.length} notes`}
        <ChevronDownIcon className="motion-safe:transition-transform group-aria-expanded:rotate-180" />
      </Button>
    </div>
  );
}
