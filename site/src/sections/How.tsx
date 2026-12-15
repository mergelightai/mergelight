import { useState } from 'react';
import mark from '../../../brand/mergelight-mark.svg';
import { Button } from '../components/ui/button';
import { ArrowRightIcon, ArrowUpRightIcon, RotateCwIcon } from '../lib/icons';
import { SETUP } from '../links';
import { Container } from '../ui';
import ReviewLights, { verdicts, type Light } from './ReviewLights';
import lights from './ReviewLights.module.css';
import styles from './How.module.css';

const examples = {
  red: {
    offer: 'Try it free for 14 days',
    detail: 'The trial says “free” but checkout charges $29 today.',
    action: 'See the fix',
  },
  amber: {
    offer: 'Another 14 days free',
    detail: 'Returning members get another trial. Is that intentional?',
    action: 'Limit to new members',
  },
  green: {
    offer: 'Try it free for 14 days',
    detail: 'New members pay nothing until day 15.',
    action: 'Show original',
  },
};

function Receipt({ light }: { light: Light }) {
  const chargedToday = light === 'red';
  return (
    <div className={styles.receipt}>
      <div className={styles.merchant}>
        <span className="inline-flex items-center gap-[0.38em] text-[1.04em] font-[650] tracking-[-0.04em]">
          <svg aria-hidden="true" viewBox="0 0 22 22" className="size-[1.5em] fill-[#655ccd]">
            <path d="M1 18 10 3l9 15h-5l-4-7-4 7z" />
            <circle cx="18" cy="5" r="2.4" />
          </svg>
          Summit
        </span>
        <span className="text-[0.87em] tracking-[-0.015em] text-[#6b6259] max-[375px]:sr-only">Sample checkout</span>
      </div>
      <h3>{examples[light].offer}</h3>
      <dl>
        <div>
          <dt>Monthly plan</dt>
          <dd>$29.00</dd>
        </div>
        <div>
          <dt>First charge</dt>
          <dd>{chargedToday ? 'Today' : 'Day 15'}</dd>
        </div>
        <div className={styles.total}>
          <dt>Due today</dt>
          <dd>
            {chargedToday ? '$29.00' : '$0.00'}
            {chargedToday && (
              <svg aria-hidden="true" viewBox="0 0 100 48" preserveAspectRatio="none" fill="none">
                <path
                  d="M65 6 C17 -4 -10 19 8 35 C21 49 90 44 96 24 C100 9 83 4 51 3"
                  stroke="#bd4732"
                  strokeLinecap="round"
                  strokeWidth="1.8"
                />
              </svg>
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export default function How() {
  const [original, setOriginal] = useState<Exclude<Light, 'green'>>('red');
  const [fixed, setFixed] = useState(false);
  const light = fixed ? 'green' : original;
  const example = examples[light];

  function selectLight(next: Light) {
    if (next !== 'green') setOriginal(next);
    setFixed(next === 'green');
  }

  return (
    <section id="how" className="border-b border-line">
      <div id="lights" data-light={light} className={`${lights.lights} ${styles.section} scroll-mt-[88px]`}>
        <Container>
          <h2 className={styles.question}>
            Would you ship{' '}
            <span className="relative inline-block">
              this?
              <svg
                aria-hidden="true"
                viewBox="0 0 165 17"
                fill="none"
                preserveAspectRatio="none"
                className="absolute -bottom-[0.21em] -left-[1%] h-[0.3em] w-[102%] text-(--tint)"
              >
                <path
                  d="M3 13Q69 -1 161 5 Q110 4 41 15"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
          </h2>
          <p className="mt-5 text-[clamp(14px,1.42vw,18px)] leading-[1.56] tracking-[-0.015em] text-balance text-ink-2 sm:mt-[22px]">
            Pick a light to see what Mergelight flags in GitHub.
          </p>

          <div className={styles.trail}>
            <Receipt light={light} />
            <span className={styles.wire} aria-hidden="true" />
            <ReviewLights value={light} onChange={selectLight} />
            <span className={`${styles.wire} ${styles.outgoing}`} aria-hidden="true" />
            <div className={styles.finding}>
              <div className={styles.brand}>
                <img src={mark} width={26} height={26} alt="" className="-ml-[0.2em] size-[1.68em]" /> Mergelight
              </div>
              <div role="status" aria-atomic="true">
                <h3 key={light} className="motion-safe:animate-in motion-safe:slide-in-from-bottom-1">
                  {verdicts[light]}
                </h3>
                <p>{example.detail}</p>
              </div>
              <Button
                variant="link"
                onClick={() => setFixed(value => !value)}
                className="group px-0 text-[clamp(13px,1.08vw,15px)] text-action-hover hover:text-white hover:no-underline"
              >
                {example.action}
                {light === 'green' ? (
                  <RotateCwIcon />
                ) : (
                  <ArrowRightIcon className="motion-safe:transition-transform group-hover:translate-x-0.5" />
                )}
              </Button>
            </div>
          </div>

          <a
            href={SETUP}
            className="group mt-2.5 inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-action hover:text-action-hover min-[660px]:mt-[clamp(26px,3.8vw,52px)] lg:text-[15px]"
          >
            Get my first review{' '}
            <ArrowUpRightIcon className="size-4 motion-safe:transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </a>
        </Container>
      </div>
    </section>
  );
}
