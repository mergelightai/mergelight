import { useSyncExternalStore, type ReactNode } from 'react';
import CountUp from '../components/reactbits/CountUp';
import PixelCard from '../components/reactbits/PixelCard';
import { LIGHT_PER_DEV, PRO_PER_DEV } from '../bills';
import { DASHBOARD, SETUP } from '../links';
import { BUTTON, Check, Container, Pill, SectionHead } from '../ui';

const free = [
  'Claude, ChatGPT or Google AI plans',
  'API keys from Anthropic, OpenAI or Google',
  'Optional second AI to check findings',
  'Incremental reviews and PR replies',
  'Markdown rules, CLI and MCP tools',
];
const light = [
  'Everything in Free',
  'Team dashboard and review history',
  'Memory of decisions across pull requests',
  'Org rules and files that need a human',
  'Shared skills and custom GitHub checks',
];
const pro = [
  'Everything in Light',
  'Jobs with Claude Code or Codex',
  'Trigger tasks by file path',
  'Limit which files each Job can change',
  'Review the changes in one commit',
];

function List({ items }: { items: string[] }) {
  return (
    <ul className="mt-8 space-y-3.5 text-[15px]">
      {items.map(text => (
        <li key={text} className="flex items-start gap-3 text-ink-2">
          <Check className="mt-0.5 size-4 shrink-0 text-safe" />
          {text}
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
  items: string[];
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
      <div className="flex h-full flex-col p-6 xl:p-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-lg font-semibold text-ink">{name}</p>
          {badge && <Pill tone="action" className="h-auto whitespace-normal py-1">{badge}</Pill>}
        </div>
        <p className="mt-1 text-sm text-ink-3">{tagline}</p>
        <p className="mt-7 flex flex-col gap-1">
          <span className="text-5xl font-semibold tracking-tight text-ink">{price}</span>
          <span className="text-sm text-ink-3">{unit}</span>
        </p>
        <List items={items} />
        <div className="mt-auto pt-10">{cta}</div>
      </div>
    </PixelCard>
  );
}

const noChange = () => () => {};
/**
 * A plan's price. The build writes the real number into the page, so search engines, AI tools and visitors without
 * JavaScript read it; once React runs in the browser, it counts up to the same number as the card comes into view.
 */
function Price({ to }: { to: number }) {
  const inBrowser = useSyncExternalStore(noChange, () => true, () => false);
  return inBrowser ? <CountUp to={to} from={0} duration={1.4} /> : <>{to}</>;
}

export default function Pricing() {
  return (
    <section id="pricing" className="relative border-t border-line py-28 sm:py-36">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(45%_45%_at_50%_60%,rgb(143_171_246/0.05),transparent)]" />
      <Container>
        <SectionHead
          center
          eyebrow="Pricing"
          title="Start free. Add team tools when you need them."
          lead="Mergelight charges no per-review or per-file fees. Reviews use your AI plan’s allowance. GitHub Actions minutes and API keys can add usage costs."
        />

        <div className="mx-auto mt-14 grid max-w-md gap-6 lg:max-w-6xl lg:grid-cols-3">
          <Plan
            name="Free"
            tagline="For solo work and open source"
            price="$0"
            unit="for code review"
            items={free}
            colors={['#2a2b29', '#383937', '#4d4e4c']}
            glowColor="#b0b1b0"
            cta={
              <a href={SETUP} className={outline}>
                Start free
              </a>
            }
          />
          <Plan
            name="Light"
            tagline="For teams sharing review standards"
            price={
              <>
                $<Price to={LIGHT_PER_DEV} />
              </>
            }
            unit="per developer per month, plus tax"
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
            tagline="For teams automating repeat work"
            price={
              <>
                $<Price to={PRO_PER_DEV} />
              </>
            }
            unit="per developer per month, plus tax"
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
