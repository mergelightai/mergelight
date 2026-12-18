import { Accordion } from '@base-ui/react/accordion';
import { ChevronDownIcon } from '../lib/icons';
import { Container } from '../ui';

export const questions = [
  {
    question: 'What do I need to pay for?',
    answer: 'The GitHub Action, reviewer and coding agent tools are free. Reviews use the connected AI plan’s allowance. If you use an API key, your provider charges for usage. GitHub may also charge for runner minutes beyond your allowance. Light is free for public repositories.',
    href: '#bills',
    link: 'Estimate your costs',
  },
  {
    question: 'Which pull requests get reviewed?',
    answer: 'Choose a target branch or review across branches. Automatic reviews skip drafts, forks and Dependabot. Each push replaces the previous automatic review in progress. People with push access can also request a separate review with a top-level @mergelight-ai comment, even on a draft.',
    href: '/docs/quickstart/',
    link: 'Set up a repository',
  },
  {
    question: 'What if the second AI hits its limit?',
    answer: 'The reviewer can check its own findings if the second AI runs out of allowance. The summary tells you who reviewed the code, who checked it and how long it took.',
    href: '/docs/github-action/#two-ais-one-reviews-the-other-checks',
    link: 'Choose a checker',
  },
  {
    question: 'Can my team require a human before merging?',
    answer: 'Reviews are advisory by default. Flag sensitive files in Light, enable yellow-blocks and require the Mergelight check in GitHub. With the approval workflow, an authorized reviewer can clear a yellow verdict. Red requires a fix. A green review can post an approval, but it cannot replace a required human approval.',
    href: '/docs/how-it-works/#the-mergelight-check',
    link: 'Configure merge checks',
  },
  {
    question: 'Where does my code go?',
    answer: 'Your GitHub Actions runner sends the code it reads to the AI providers you connect. Mergelight receives no source code or AI credentials. The optional dashboard stores review metrics and findings your team declined, including the reasons.',
    href: '/docs/security/',
    link: 'See the data flow',
  },
];

export default function Questions() {
  return (
    <section id="questions" className="border-t border-line py-20 sm:py-28">
      <Container className="grid items-start gap-8 lg:grid-cols-[1fr_1.6fr] lg:gap-16">
        <h2 className="text-balance text-3xl font-semibold leading-tight tracking-tight text-ink sm:text-4xl">Before you switch</h2>
        <Accordion.Root className="divide-y divide-edge-strong">
          {questions.map(({ question, answer, href, link }) => (
            <Accordion.Item key={question}>
              <Accordion.Header>
                <Accordion.Trigger className="group flex w-full items-center justify-between gap-6 py-5 text-left text-[17px] font-medium tracking-tight text-ink transition-colors hover:text-white">
                  {question}
                  <ChevronDownIcon className="size-4 shrink-0 text-ink-3 motion-safe:transition-transform group-aria-expanded:rotate-180" />
                </Accordion.Trigger>
              </Accordion.Header>
              {/* Closed answers stay in the page, so search engines, AI tools and find-in-page read them. */}
              <Accordion.Panel hiddenUntilFound className="h-[var(--accordion-panel-height)] overflow-hidden motion-safe:transition-[height] motion-safe:duration-200 data-ending-style:h-0 data-starting-style:h-0">
                <div className="pb-6 pr-5 leading-relaxed text-ink-2">
                  <p>{answer}</p>
                  <a href={href} className="mt-3 inline-block text-[15px] text-action hover:underline">{link}</a>
                </div>
              </Accordion.Panel>
            </Accordion.Item>
          ))}
        </Accordion.Root>
      </Container>
    </section>
  );
}
