import type { ReactNode } from 'react';
import CountUp from '../components/reactbits/CountUp';
import PixelCard from '../components/reactbits/PixelCard';
import { LIGHT_PER_DEV, PRO_PER_DEV } from '../bills';
import { DASHBOARD, GITHUB } from '../links';
import { BUTTON, Check, Container, GitHubIcon, Pill, SectionHead } from '../ui';

type Item = { text: string; soon?: boolean };

const free: Item[] = [
  { text: 'GitHub Action, CLI and reviewer bot' },
  { text: 'Runs on your Claude or ChatGPT plan' },
  { text: 'Bug, risk and hardening triage' },
  { text: 'Two AIs: one reviews, the other checks' },
  { text: 'MCP server and agent skill' },
];
const light: Item[] = [
  { text: 'Everything in Free' },
  { text: 'Review memory that learns what your team won’t fix' },
  { text: 'Team rules, also org-wide' },
  { text: 'Skills and team checks in plain words' },
  { text: 'Team dashboard' },
];
const pro: Item[] = [
  { text: 'Everything in Light' },
  { text: 'Jobs: your own AI tasks on every PR' },
  { text: 'Cross-repo review', soon: true },
  { text: 'Slack digest', soon: true },
  { text: 'Linear and Jira ticket checks', soon: true },
];

function List({ items }: { items: Item[] }) {
  return (
    <ul className="mt-8 space-y-3.5 text-[15px]">
      {items.map(({ text, soon }) => (
        <li key={text} className="flex items-start gap-3 text-ink-3">
          <Check className={`mt-0.5 size-4 shrink-0 ${soon ? 'text-ink-4' : 'text-safe'}`} />
          <span>
            {text}
            {soon && <Pill className="ml-2 h-5 px-1.5 align-[1px] text-[11px] text-ink-4">Soon</Pill>}
          </span>
        </li>
      ))}
    </ul>
  );
}

const outline = `${BUTTON.outline} w-full`;
const filled = `${BUTTON.primary} w-full`;

function Plan({
  name,
  tagline,
  price,
  unit,
  badge,
  items,
  cta,
  featured = false,
  colors,
  glowColor,
}: {
  name: string;
  tagline: string;
  price: ReactNode;
  unit: string;
  badge?: string;
  items: Item[];
  cta: ReactNode;
  featured?: boolean;
  colors: string[];
  glowColor: string;
}) {
  return (
    <PixelCard
      colors={colors}
      gap={7}
      speed={30}
      origin="pointer"
      glowColor={glowColor}
      glow={featured ? 0.18 : 0.15}
      opacity={0.42}
      radius={14}
      noFocus
      className={`h-full w-full ${featured ? 'shadow-[0_0_0_1px_rgb(143_171_246/0.45),0_30px_80px_-40px_rgb(143_171_246/0.5)]' : ''}`}
    >
      <div className="flex h-full flex-col p-8">
        <div className="flex items-center justify-between gap-3">
          <p className="text-lg font-semibold text-ink">{name}</p>
          {badge && <Pill tone="action">{badge}</Pill>}
        </div>
        <p className="mt-1 text-sm text-ink-3">{tagline}</p>
        <p className="mt-7 flex items-baseline gap-2">
          <span className="text-5xl font-semibold tracking-tight text-ink">{price}</span>
          <span className="text-ink-4">{unit}</span>
        </p>
        <List items={items} />
        <div className="mt-auto pt-10">{cta}</div>
      </div>
    </PixelCard>
  );
}

export default function Pricing() {
  return (
    <section id="pricing" className="relative border-t border-line py-28 sm:py-36">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(45%_45%_at_50%_60%,rgb(143_171_246/0.05),transparent)]" />
      <Container>
        <SectionHead
          center
          eyebrow="Pricing"
          title={`Reviews are free. Teams from $${LIGHT_PER_DEV}.`}
          lead="Every plan runs on your own Claude or ChatGPT subscription, so there's never a per-review or per-file bill."
        />

        <div className="mx-auto mt-14 grid max-w-md gap-6 lg:max-w-6xl lg:grid-cols-3">
          <Plan
            name="Free"
            tagline="The source-available engine"
            price="$0"
            unit="forever"
            items={free}
            colors={['#2a2b29', '#383937', '#4d4e4c']}
            glowColor="#b0b1b0"
            cta={
              <a href={GITHUB} className={outline}>
                <GitHubIcon /> Star on GitHub
              </a>
            }
          />
          <Plan
            name="Light"
            tagline="For teams that want it to learn"
            price={
              <>
                $<CountUp to={LIGHT_PER_DEV} from={0} duration={1.4} />
              </>
            }
            unit="per developer / month, plus tax"
            badge="Free for public repos"
            items={light}
            featured
            colors={['#26345c', '#3a4f8a', '#6d89f3']}
            glowColor="#8fabf6"
            cta={
              <a href={`${DASHBOARD}?plan=light`} className={filled}>
                Get Light
              </a>
            }
          />
          <Plan
            name="Pro"
            tagline="For teams that hand it more work"
            price={
              <>
                $<CountUp to={PRO_PER_DEV} from={0} duration={1.4} />
              </>
            }
            unit="per developer / month, plus tax"
            items={pro}
            colors={['#30312f', '#454644', '#6a6b69']}
            glowColor="#d8d8d8"
            cta={
              <a href={`${DASHBOARD}?plan=pro`} className={outline}>
                Get Pro
              </a>
            }
          />
        </div>
      </Container>
    </section>
  );
}
