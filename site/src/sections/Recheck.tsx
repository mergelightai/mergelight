import { useState } from 'react';
import mark from '../../../brand/mergelight-mark.svg';
import { Button } from '../components/ui/button';
import { ArrowRightIcon, RotateCwIcon } from '../lib/icons';
import { Container } from '../ui';
import styles from './Recheck.module.css';

// A single engraved pattern for both tickets.
const waves = Array.from(
  { length: 28 },
  (_, i) =>
    `M-8 ${80 + i * 3.4}Q38 ${127 + i * 1.6} 105 ${107 + i * 1.4} C180 ${71 + i * 2.7} 173 ${-59 + i * 5.7} 256 ${21 + i * 3.7} S310 ${178 - i * 5.1} 385 ${95 - i * 3.9}`,
).join(' ');

function Ticket({ seat }: { seat: string }) {
  return (
    <div className={styles.ticket}>
      <svg className={styles.pattern} viewBox="0 0 370 136" fill="none" preserveAspectRatio="none">
        <path d={waves} stroke="currentColor" strokeWidth=".7" />
      </svg>
      <div className={styles.venue}>
        <span>
          <svg viewBox="0 0 20 20" fill="currentColor">
            <path d="M2 12 4 8l2 5 2-11 2 15 2-12 2 9 2-6 2 4-2-1-2 7-2-8-2 9-2-9-2 7-2-6Z" />
          </svg>
          Blue Hour
        </span>
        <strong>Live at the Pier</strong>
        <small>Fri, Jun 12 &nbsp;·&nbsp; 8 pm</small>
      </div>
      <div className={styles.seat}>
        <small>Seat</small>
        <strong key={seat} className="motion-safe:animate-in motion-safe:slide-in-from-bottom-1">
          {seat}
        </strong>
        <div className={styles.barcode} />
      </div>
    </div>
  );
}

export default function Recheck() {
  const [fixed, setFixed] = useState(false);

  return (
    <section
      id="recheck"
      className="relative border-t border-line bg-panel bg-[radial-gradient(ellipse_32%_54%_at_73%_48%,#789fff17,transparent)] py-16 min-[660px]:py-[clamp(80px,8vw,120px)]"
    >
      <Container className="grid items-center gap-7 min-[660px]:grid-cols-[1fr_1.08fr] min-[660px]:gap-[6vw]">
        <div className="mx-auto w-full max-w-[422px] min-[660px]:max-w-none">
          <h2 className="text-[clamp(30px,8.35vw,41px)] leading-[1.07] font-[555] tracking-[-0.046em] text-balance text-ink min-[660px]:text-[clamp(30px,4.35vw,56px)]">
            One review that <br className="max-[660px]:hidden" />
            keeps up.
          </h2>
          <p className="mt-5 max-w-[22em] text-[clamp(15px,1.42vw,18px)] leading-[1.55] tracking-[-0.015em] text-pretty text-ink-2">
            Mergelight rechecks your fix and updates the same GitHub summary. No digging through old comments.
          </p>
          <Button
            variant="link"
            aria-controls="recheck-example"
            onClick={() => setFixed(!fixed)}
            className="group mt-3 h-10 px-0 text-action-hover hover:text-ink hover:no-underline sm:mt-5"
          >
            {fixed ? (
              <>
                Replay the example <RotateCwIcon />
              </>
            ) : (
              <>
                See the next review <ArrowRightIcon className="motion-safe:transition-transform group-hover:translate-x-0.5" />
              </>
            )}
          </Button>
        </div>

        <div id="recheck-example" className={styles.example} data-fixed={fixed}>
          <div className={styles.tickets} aria-hidden="true">
            <Ticket seat="B12" />
            <Ticket seat={fixed ? 'B13' : 'B12'} />
          </div>
          <div className={styles.summary} role="status" aria-atomic="true">
            <img src={mark} width={32} height={32} alt="" />
            <div key={String(fixed)} className="motion-safe:animate-in motion-safe:slide-in-from-bottom-1">
              <h3 className={fixed ? 'text-safe-ink' : 'text-blocked-ink'}>{fixed ? 'Safe to merge' : 'Blocked'}</h3>
              <p>{fixed ? 'Each fan now gets a different seat.' : 'Two fans can buy the same seat.'}</p>
            </div>
          </div>
        </div>
      </Container>
    </section>
  );
}
