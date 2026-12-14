import TriageFlow from './TriageFlow';
import LoopChart from './LoopChart';
import { Caps, CardHead, Container, FRAME, PANEL, Pill, SectionHead } from '../ui';

const rules = ['Later rounds only check the fixes', 'Severity only goes down', 'Scope alarm when a PR balloons'];

const body = `${PANEL} p-5 sm:p-7`;

export default function Triage() {
  return (
    <section id="triage" className="relative py-28 sm:py-36">
      <Container>
        <SectionHead
          eyebrow="Reviews that know when to stop"
          title="Every finding says whether it's worth fixing."
          lead="Most AI reviewers are built to find more. Mergelight weighs each finding, posts what matters and drops the rest."
        />

        <TriageFlow />

        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <div className={`flex flex-col ${FRAME}`}>
            <CardHead>
              Review rounds
              <span className="ml-auto text-[13px] font-normal text-ink-4">Lines changed per round</span>
            </CardHead>
            <div className={`flex-1 ${body}`}>
              <h3 className="text-xl font-semibold tracking-[-0.02em] text-ink sm:text-2xl">Breaks the review loop.</h3>
              <p className="mt-3 leading-relaxed text-ink-3">
                A reviewer flags something unlikely, the fix adds locks, the next round flags the locks. Mergelight converges instead.
              </p>
              <div className="mt-6">
                <LoopChart />
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-3">
                <span className="flex items-center gap-2"><span className="h-0.5 w-5 rounded-full bg-gradient-to-r from-ink-4 to-blocked" /> Typical AI review</span>
                <span className="flex items-center gap-2"><span className="h-0.5 w-5 rounded-full bg-safe" /> Mergelight</span>
              </div>
              <div className="mt-6 flex flex-wrap gap-2">
                {rules.map((r) => (
                  <Pill key={r}>{r}</Pill>
                ))}
              </div>
            </div>
          </div>

          <div className={`flex flex-col ${FRAME}`}>
            <CardHead>
              One finding
              <span className="ml-auto text-[13px] font-normal text-ink-4">As posted on the pull request</span>
            </CardHead>
            <div className={`flex-1 ${body}`}>
              <h3 className="text-xl font-semibold tracking-[-0.02em] text-ink sm:text-2xl">Every note comes with a verdict.</h3>
              <p className="mt-3 leading-relaxed text-ink-3">
                How it would actually happen, what breaks, and what the fix costs. Then a straight answer on whether to bother.
              </p>
              <article className="mt-6 overflow-hidden rounded-[10px] bg-shell hairline">
                <header className="flex items-center gap-2.5 border-b border-line px-4 py-2.5 text-sm">
                  <img src="/logo.png" alt="" width={20} height={20} className="size-5 rounded-[5px]" />
                  <span className="font-medium text-ink">mergelight-ai</span>
                  <span className="rounded-[5px] px-1.5 text-[11px] leading-[18px] text-ink-4 hairline">bot</span>
                  <Pill className="ml-auto">Hardening</Pill>
                </header>
                <div className="p-4 sm:p-5">
                  <p className="font-semibold tracking-tight text-ink">Two admins could save the same workout at once</p>
                  <p className="mt-0.5 font-mono text-xs text-ink-4">save.ts:42</p>
                  <dl className="mt-5 space-y-3.5 text-[14px]">
                    {[
                      ['How it would happen', 'Two admins save the same workout within the same 50 ms.'],
                      ['What breaks', 'The second save fails with a clear error. No data is lost.'],
                      ['What the fix costs', 'Row locks across 4 files and a migration.'],
                    ].map(([t, d]) => (
                      <div key={t} className="grid gap-0.5 sm:grid-cols-[150px_1fr] sm:gap-4">
                        <dt className="text-ink-4">{t}</dt>
                        <dd className="text-ink-2">{d}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="mt-6 border-l-2 border-safe/60 pl-4">
                    <Caps>Verdict</Caps>
                    <p className="mt-1 font-medium text-ink">
                      The fix is bigger than the problem. <span className="text-safe-ink">Leave it.</span>
                    </p>
                  </div>
                </div>
              </article>
            </div>
          </div>
        </div>
      </Container>
    </section>
  );
}
