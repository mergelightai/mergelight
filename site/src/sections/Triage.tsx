import TriageFlow from './TriageFlow';
import LoopChart from './LoopChart';
import { Caps, CardHead, Container, FRAME, PANEL, Pill, SectionHead } from '../ui';

const body = `${PANEL} p-5 sm:p-7`;

export default function Triage() {
  return (
    <section id="triage" className="relative py-28 sm:py-36">
      <Container>
        <SectionHead
          eyebrow="Inside a review"
          title="See what needs a fix before you merge."
          lead="Reviewers check permissions, data, payments and behavior in parallel. Workflow and dependency changes get an extra review pass. A checker tries to disprove each finding, removes duplicates and picks up to three for inline comments."
        />

        <TriageFlow />

        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className={`flex flex-col ${FRAME}`}>
            <CardHead>
              Follow-up reviews
              <span className="ml-auto text-[13px] font-normal text-ink-3">Example</span>
            </CardHead>
            <div className={`flex-1 ${body}`}>
              <h3 className="text-xl font-semibold tracking-[-0.02em] text-ink sm:text-2xl">Spend less of your plan on rechecks.</h3>
              <p className="mt-3 leading-relaxed text-ink-3">
                The first review reads the whole pull request. Later pushes usually check just the files that changed, the code they affect and unresolved issues that could hold up the merge.
              </p>
              <div className="mt-6">
                <LoopChart />
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-3">
                <span className="flex items-center gap-2"><span className="h-0.5 w-5 rounded-full bg-gradient-to-r from-ink-4 to-blocked" /> Fixing every suggestion</span>
                <span className="flex items-center gap-2"><span className="h-0.5 w-5 rounded-full bg-safe" /> Mergelight</span>
              </div>
              <p className="mt-6 text-sm leading-relaxed text-ink-3">
                From round four, only likely problems, major bugs and major security issues can keep the review from going green.
              </p>
            </div>
          </div>

          <div className={`flex flex-col ${FRAME}`}>
            <CardHead>
              One finding
              <span className="ml-auto text-[13px] font-normal text-ink-3">Example verdict</span>
            </CardHead>
            <div className={`flex-1 ${body}`}>
              <h3 className="text-xl font-semibold tracking-[-0.02em] text-ink sm:text-2xl">Every note comes with a verdict.</h3>
              <p className="mt-3 leading-relaxed text-ink-3">
                How it would actually happen, what breaks, and what the fix costs. Then a straight answer on whether to bother.
              </p>
              <article className="mt-6 overflow-hidden rounded-[10px] bg-shell hairline">
                <header className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5 text-sm sm:px-4">
                  <img src="/logo.png" alt="" width={20} height={20} className="size-5 rounded-[5px]" />
                  <span className="font-medium text-ink">mergelight-ai</span>
                  <span className="rounded-[5px] max-[380px]:hidden px-1.5 text-[11px] leading-[18px] text-ink-4 hairline">bot</span>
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
                      A lock would cost more than the occasional retry. <span className="text-safe-ink">Leave it.</span>
                    </p>
                  </div>
                </div>
              </article>
            </div>
          </div>
        </div>
        <p className="mt-8 max-w-3xl leading-relaxed text-ink-3">
          If you have push access, mention <span className="font-mono text-sm text-ink">@mergelight-ai</span> in a new top-level comment on the pull request to start another review.
          Mergelight checks your explanation against the code, updates the same summary and explains any finding that still stands.{' '}
          <a href="/docs/how-it-works/#answer-in-a-comment" className="text-action hover:underline">How to answer a finding</a>
        </p>
      </Container>
    </section>
  );
}
