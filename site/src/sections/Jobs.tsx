import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { useInView } from 'motion/react';
import { useRef, useState } from 'react';
import mark from '../../../brand/mergelight-mark.svg';
import { ArrowUpRightIcon, GitPullRequestIcon } from '../lib/icons';
import { Container } from '../ui';
import styles from './Jobs.module.css';

const examples = [
  {
    label: 'Delivery',
    change: 'Add weekend delivery',
    jobs: ['Add weekend delivery tests', 'Update the shipping guide', 'Translate checkout labels', 'Draft the release notes'],
    sticker: <Parcel />,
  },
  {
    label: 'Dark mode',
    change: 'Launch dark mode',
    jobs: ['Restyle the demo app', 'Update the color guide', 'Add theme toggle tests', 'Draft the launch message'],
    sticker: <Moon />,
  },
  {
    label: 'Returns',
    change: 'Allow 30-day returns',
    jobs: ['Update the returns FAQ', 'Revise the receipt email', 'Refresh the return form', 'Write tests for late returns'],
    sticker: <Calendar />,
  },
];

function Parcel() {
  return (
    <svg viewBox="0 0 80 80" fill="none" stroke="#674022" strokeWidth="1.5" strokeLinejoin="round">
      <path d="M7 21 41 6l32 14v39L39 75 7 59Z" fill="#edb274" />
      <path d="M39 36 73 20v39L39 75Z" fill="#c38449" />
      <path d="M7 21 41 6l32 14-34 16Z" fill="#ffda94" />
      <path d="m20 15 11-5 32 15v15l-5-1-6 6V30Z" fill="#ffecc5" />
      <path d="m14 36 17 8v15l-17-8Z" fill="#fff6e3" stroke="none" />
      <path d="m18 42 9 4m-9 0 6 3" strokeLinecap="round" />
    </svg>
  );
}

function Moon() {
  return (
    <svg viewBox="0 0 80 80" fill="#ffe3a2" stroke="#2f2c51" strokeWidth="1.5" strokeLinejoin="round">
      <circle cx="40" cy="40" r="35" fill="#37427f" />
      <path d="M42 16a24 24 0 1 0 22 32A22 22 0 0 1 42 16Z" />
      <path d="m54 14 2 7 7 2-7 2-2 7-2-7-7-2 7-2Zm8 17 1 4 4 1-4 1-1 4-1-4-4-1 4-1Z" stroke="none" />
    </svg>
  );
}

function Calendar() {
  return (
    <svg viewBox="0 0 80 80" fill="none" stroke="#593729" strokeWidth="1.5">
      <rect x="8" y="13" width="64" height="60" rx="8" fill="#e1ae80" />
      <rect x="8" y="10" width="64" height="59" rx="8" fill="#fff8e7" />
      <path d="M8 28V18a8 8 0 0 1 8-8h48a8 8 0 0 1 8 8v10Z" fill="#ec795e" />
      <path d="M23 6v10M57 6v10" strokeWidth="5" strokeLinecap="round" />
      <text x="40" y="59" fill="#4a332a" stroke="none" fontWeight="650" fontSize="30" textAnchor="middle">
        30
      </text>
    </svg>
  );
}

function JobExamples() {
  const [index, setIndex] = useState(0);
  const board = useRef<HTMLDivElement>(null);
  const inView = useInView(board, { once: true, amount: 0.3 });
  const example = examples[index];

  return (
    <div className={styles.demo}>
      <div ref={board} className={styles.board} data-ready={inView}>
        <div className={styles.clip} aria-hidden="true">
          <span />
        </div>
        <div className={styles.sheet} id="job-example" aria-live="polite" aria-atomic="true">
          <div className={styles.sticker} key={example.change} aria-hidden="true">
            {example.sticker}
          </div>
          <p className={styles.caption}>
            <GitPullRequestIcon /> Example pull request
          </p>
          <h3>{example.change}</h3>
          <ul>
            {example.jobs.map((job) => (
              <li key={job}>
                <svg viewBox="0 0 28 24" fill="none" aria-hidden="true">
                  <path
                    d="M2 12Q6 16 9 21Q17 8 26 3"
                    pathLength="1"
                    stroke="currentColor"
                    strokeWidth="3.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {job}
              </li>
            ))}
          </ul>
        </div>
        <div className={styles.result}>
          <img src={mark} width={28} height={28} alt="Mergelight" />
          <span>{example.jobs.length} Jobs</span>
          <span>1 commit to review</span>
        </div>
      </div>
      <RadioGroup className={styles.selector} aria-label="Example pull request" value={index} onValueChange={setIndex}>
        {examples.map(({ label }, i) => (
          <Radio.Root key={label} value={i} className={styles.choice} aria-controls="job-example">
            {label}
          </Radio.Root>
        ))}
      </RadioGroup>
    </div>
  );
}

export default function Jobs() {
  return (
    <section id="jobs" className={`${styles.section} relative border-t border-line`}>
      <Container className={styles.layout}>
        <div>
          <h2 className={styles.title}>
            Let Jobs handle
            <br />
            the{' '}
            <span className="relative inline-block">
              busywork.
              <svg aria-hidden="true" viewBox="0 0 228 18" className="absolute -bottom-[0.21em] left-0 w-full text-safe-ink" fill="none">
                <path
                  d="M3 13Q109 -2 224 6Q159 5 54 15"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
          </h2>
          <p className="mt-7 max-w-[23em] text-[clamp(15px,1.42vw,18px)] leading-[1.55] tracking-[-0.015em] text-pretty text-ink-2">
            Describe a task once. Mergelight runs it whenever a pull request changes the files you choose.
          </p>
          <a
            href="/docs/jobs/"
            className="group mt-3 inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-action hover:text-action-hover sm:mt-5 lg:text-[15px]"
          >
            Set up Jobs on Pro{' '}
            <ArrowUpRightIcon className="size-4 motion-safe:transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </a>
        </div>
        <JobExamples />
      </Container>
    </section>
  );
}
