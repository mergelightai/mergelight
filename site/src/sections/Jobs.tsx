import BorderGlow from '../components/reactbits/BorderGlow';
import { ArrowRightIcon } from '../lib/icons';
import { CardHead, Check, Container, PANEL, SectionHead } from '../ui';

export default function Jobs() {
  return (
    <section id="jobs" className="relative overflow-clip border-t border-line py-20 sm:py-28">
      <Container className="grid items-center gap-12 lg:grid-cols-2 lg:gap-20">
        <div>
          <SectionHead
            eyebrow="Pro · Jobs"
            title="Automate the chores that come with a pull request."
            lead="Keep docs up to date or translate new strings. Write a Job in Markdown, choose the files that trigger it and limit what it can edit."
          />
          <p className="mt-4 leading-relaxed text-ink-3">
            Reviews are read-only. Opt in to Jobs with Claude Code or Codex to get one commit on the pull request, ready for review.
          </p>
          <a href="/docs/jobs/" className="mt-6 inline-flex items-center gap-2 text-[15px] font-medium text-action hover:text-action-hover">
            Set up a Job <ArrowRightIcon className="size-4" />
          </a>
        </div>
        <BorderGlow backgroundColor="#252523" borderRadius={14} glowColor="224 86 76" colors={['#8fabf6', '#c3d1f8', '#8fabf6']} animated className="min-w-0">
          <div className="p-1">
            <CardHead className="break-all font-mono text-xs">.mergelight/jobs/translations.md</CardHead>
            <div className={`${PANEL} p-5 text-sm sm:p-7`}>
              <pre className="whitespace-pre-wrap break-words font-mono text-[13px] leading-6 text-ink-3">
                {'---\n'}<span className="text-action">on</span>: locales/en.json{'\n'}
                <span className="text-action">may-change</span>: locales/*.json{'\n---\n\n'}
                <span className="font-sans text-sm leading-relaxed text-ink-2">Translate missing English keys into each locale. Keep existing translations intact.</span>
              </pre>
              <div className="mt-6 space-y-3 border-t border-line pt-5">
                {['de', 'es', 'fr'].map(language => (
                  <div key={language} className="flex items-center gap-2">
                    <Check className="size-4 text-safe-ink" />
                    <span className="font-mono text-xs text-ink-2">locales/{language}.json</span>
                    <span className="ml-auto font-mono text-xs text-safe-ink">+3</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </BorderGlow>
      </Container>
    </section>
  );
}
