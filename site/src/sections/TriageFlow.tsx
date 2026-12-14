import { HugeiconsIcon } from '@hugeicons/react';
import { ArrowRight01Icon } from '@hugeicons/core-free-icons';
import { AnimatePresence, motion, useInView, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { Caps, CardHead, FRAME, PANEL, Pill } from '../ui';

type Kind = 'bug' | 'risk' | 'hardening' | 'noise';

// The dashboard's lights: a bug blocks the merge, a risk needs a human, hardening is a plain tag, and a nitpick is only quiet text.
const VERDICT: Record<Kind, { label: string; tone?: 'blocked' | 'human' | 'plain' }> = {
  bug: { label: 'Bug', tone: 'blocked' },
  risk: { label: 'Risk', tone: 'human' },
  hardening: { label: 'Hardening', tone: 'plain' },
  noise: { label: 'Nitpick' },
};

const FINDINGS: { file: string; text: string; kind: Kind }[] = [
  { file: 'cart.ts:54', text: 'Discount is applied twice when the cart reloads', kind: 'bug' },
  { file: 'utils.ts:9', text: 'Prefer const over let here', kind: 'noise' },
  { file: 'save.ts:42', text: 'Two admins could save the same workout at once', kind: 'hardening' },
  { file: 'billing.ts:17', text: 'A retry can charge twice if the webhook times out', kind: 'risk' },
  { file: 'Header.tsx:31', text: 'Rename data to something more descriptive', kind: 'noise' },
  { file: 'admin.ts:120', text: 'Validate input on this internal-only endpoint', kind: 'hardening' },
  { file: 'auth.ts:88', text: 'Login crashes for SSO users with no email', kind: 'bug' },
  { file: 'List.tsx:12', text: 'Consider memoizing this component', kind: 'noise' },
];

const N = FINDINGS.length;
const ease = [0.16, 1, 0.3, 1] as const;
const BUGS = FINDINGS.filter((f) => f.kind === 'bug');
const RISKS = FINDINGS.filter((f) => f.kind === 'risk');
const SEGMENT: Record<Kind, string> = { bug: 'bg-blocked', risk: 'bg-human', hardening: 'bg-ink-4', noise: 'bg-track-strong' };

/** Placeholder lines that turn into the real text, so the comment keeps its shape while it is written. */
function Slot({ landed, children, bars = ['78%', '5.5rem'] }: { landed: boolean; children: React.ReactNode; bars?: string[] }) {
  return (
    <div className="grid">
      <motion.div aria-hidden="true" className="col-start-1 row-start-1 pt-[5px]" animate={{ opacity: landed ? 0 : 1 }} transition={{ duration: 0.25 }}>
        <div className="h-[11px] rounded-full bg-track" style={{ width: bars[0] }} />
        {bars[1] && <div className="mt-[9px] h-[9px] rounded-full bg-hover" style={{ width: bars[1] }} />}
      </motion.div>
      <motion.div
        className="col-start-1 row-start-1"
        initial={false}
        animate={{ opacity: landed ? 1 : 0, y: landed ? 0 : 4, filter: landed ? 'blur(0px)' : 'blur(3px)' }}
        transition={{ duration: 0.45, ease }}
      >
        {children}
      </motion.div>
    </div>
  );
}

function Finding({ text, file }: { text: string; file: string }) {
  return (
    <>
      <p className="text-[14.5px] leading-snug text-ink">{text}</p>
      <p className="mt-0.5 font-mono text-[11.5px] text-ink-4">{file}</p>
    </>
  );
}

function Num({ value }: { value: number }) {
  return (
    <span className="relative inline-flex overflow-hidden tabular-nums">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={value} initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '-100%' }} transition={{ duration: 0.3, ease }}>
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

export default function TriageFlow() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { amount: 0.15 });
  const reduce = useReducedMotion();
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (reduce) {
      setStep(N);
      return;
    }
    if (!inView) return;
    const done = step >= N;
    const t = setTimeout(() => setStep(done ? 0 : step + 1), done ? 5000 : 900);
    return () => clearTimeout(t);
  }, [inView, step, reduce]);

  const seen = FINDINGS.slice(0, step);
  const bugs = seen.filter((f) => f.kind === 'bug');
  const risks = seen.filter((f) => f.kind === 'risk');
  const hardening = seen.filter((f) => f.kind === 'hardening').length;
  const noise = seen.filter((f) => f.kind === 'noise').length;
  const done = step >= N;

  return (
    <div ref={ref} className={`mt-14 ${FRAME}`}>
      <div className="grid gap-1 lg:grid-cols-2">
        {/* Candidate findings before the checker weighs them */}
        <div className="flex flex-col">
          <CardHead>
            <h3>Raw findings</h3>
            <span className="ml-auto text-[13px] font-normal text-ink-4">
              <span className="font-mono tabular-nums text-ink-2">{N}</span> candidates
            </span>
          </CardHead>

          <ol className={`flex-1 overflow-hidden ${PANEL}`}>
            {FINDINGS.map((f, i) => {
              const weighed = i < step;
              const current = i === step && !done;
              const dropped = weighed && (f.kind === 'noise' || f.kind === 'hardening');
              const v = VERDICT[f.kind];
              return (
                <li
                  key={f.file}
                  className={`flex items-center gap-4 border-t border-line px-4 py-3 transition-colors duration-300 first:border-t-0 ${current ? 'bg-hover' : ''}`}
                >
                  <div className={`min-w-0 flex-1 transition-opacity duration-500 ${dropped ? 'opacity-40' : ''}`}>
                    <p className="text-[14.5px] leading-snug text-ink-2">{f.text}</p>
                    <p className="mt-0.5 font-mono text-[11.5px] text-ink-4">{f.file}</p>
                  </div>
                  <span className="flex w-24 shrink-0 justify-end">
                    <AnimatePresence>
                      {weighed && (
                        <motion.span key="v" initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
                          {v.tone ? <Pill tone={v.tone}>{v.label}</Pill> : <span className="px-2 text-[12.5px] text-ink-4">{v.label}</span>}
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </span>
                </li>
              );
            })}
          </ol>
        </div>

        {/* The summary comment, with the most important findings first */}
        <div className="flex flex-col">
          <CardHead>
            <h3>Mergelight</h3>
            <span className="ml-auto text-[13px] font-normal text-ink-4">
              <span className="font-mono tabular-nums text-safe-ink">1</span> summary
            </span>
          </CardHead>

          <div className={`flex flex-1 flex-col p-4 sm:p-5 ${PANEL}`}>
            {/* One segment per finding, coloured by its verdict once weighed */}
            <div aria-live="polite">
              <div className="flex gap-1">
                {FINDINGS.map((f, i) => (
                  <div key={f.file} className="h-[3px] flex-1 overflow-hidden rounded-full bg-track">
                    <motion.div
                      className={`h-full origin-left rounded-full ${SEGMENT[f.kind]}`}
                      initial={false}
                      animate={{ scaleX: i < step ? 1 : 0 }}
                      transition={{ duration: 0.4, ease }}
                    />
                  </div>
                ))}
              </div>
              <p className="mt-2.5 flex justify-between gap-4">
                <Caps>{done ? 'All 8 weighed' : `Weighing ${Math.min(step + 1, N)} of ${N}`}</Caps>
                <Caps className="tabular-nums">{bugs.length + risks.length} kept · {hardening + noise} held back</Caps>
              </p>
            </div>

            <article className="mt-4 flex flex-1 flex-col overflow-hidden rounded-[10px] bg-shell hairline">
              <header className="flex items-center gap-2.5 border-b border-line px-4 py-2.5 text-sm">
                <img src="/logo.png" alt="" width={20} height={20} className="size-5 rounded-[5px]" />
                <span className="font-medium text-ink">mergelight-ai</span>
                <span className="rounded-[5px] px-1.5 text-[11px] leading-[18px] text-ink-4 hairline">bot</span>
                <span className="ml-auto text-[13px] text-ink-4">{done ? 'just now' : 'writing'}</span>
              </header>

              <div className="flex flex-1 flex-col px-4 pt-4 pb-3.5">
                <Slot landed={done} bars={['64%']}>
                  <p className="text-[15px] font-medium text-ink">
                    <span className="text-blocked-ink">Blocked</span> · Fix 2 bugs and decide on 1 risk.
                  </p>
                </Slot>

                <h4 className="mt-6 text-[13px] font-medium text-ink-3">To fix</h4>
                <div className="mt-2.5 space-y-3 border-l-2 pl-4 transition-colors duration-500" style={{ borderColor: bugs.length ? 'rgb(211 134 125 / 0.65)' : 'rgb(255 255 255 / 0.08)' }}>
                  {BUGS.map((f) => (
                    <Slot key={f.file} landed={bugs.includes(f)}>
                      <Finding {...f} />
                    </Slot>
                  ))}
                </div>

                <h4 className="mt-6 text-[13px] font-medium text-ink-3">Your call</h4>
                <div className="mt-2.5 border-l-2 pl-4 transition-colors duration-500" style={{ borderColor: risks.length ? 'rgb(212 162 83 / 0.65)' : 'rgb(255 255 255 / 0.08)' }}>
                  {RISKS.map((f) => (
                    <Slot key={f.file} landed={risks.includes(f)} bars={['84%', '6rem']}>
                      <Finding {...f} />
                    </Slot>
                  ))}
                </div>

                <div className="mt-auto pt-6">
                  <div className="flex items-center gap-2 rounded-[8px] bg-strip px-3 py-2.5 text-[14px] text-ink-3 hairline">
                    <HugeiconsIcon icon={ArrowRight01Icon} size={15} strokeWidth={1.8} className="text-ink-4" />
                    <span>
                      <Num value={hardening} /> hardening {hardening === 1 ? 'note' : 'notes'}
                    </span>
                    <span className="ml-auto text-[13px] text-ink-4">folded</span>
                  </div>
                  <p className="mt-2.5 px-3 text-[13px] text-ink-4">
                    <Num value={noise} /> {noise === 1 ? 'nitpick' : 'nitpicks'} not posted
                  </p>
                </div>
              </div>
            </article>
          </div>
        </div>
      </div>
    </div>
  );
}
