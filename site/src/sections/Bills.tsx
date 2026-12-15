import { Collapsible } from '@base-ui/react/collapsible';
import { motion, useReducedMotion } from 'motion/react';
import { useState, type ReactNode } from 'react';
import mark from '../../../brand/mergelight-mark.svg';
import { compareCosts, prices, validField, type Estimate } from '../bills';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { ChevronDownIcon } from '../lib/icons';
import { cn } from '../lib/utils';
import { Container, usd } from '../ui';

// Each beam uses the same scale, from zero to the higher of the monthly totals.
function Cost({ children, amount, scale, accent = false }: { children: ReactNode; amount?: number; scale: number; accent?: boolean }) {
  const reduce = useReducedMotion();
  const width = `${100 * (amount ?? 0) / scale}%`;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="flex items-center gap-1.5 text-sm font-medium tracking-tight text-ink sm:gap-2 sm:text-base">
          {children}
        </h3>
        <p className={`whitespace-nowrap text-xl font-medium tracking-[-0.035em] sm:text-[2rem] ${accent ? 'text-action-hover' : 'text-ink'}`}>
          {amount === undefined ? '—' : money(amount)} <span className="text-[13px] font-normal tracking-normal text-ink-3">/mo</span>
        </p>
      </div>
      <motion.div
        aria-hidden="true"
        className={`relative mt-3 h-8 sm:mt-4 sm:h-9 ${accent ? 'text-action' : 'text-ink-2'}`}
        initial={reduce ? false : 'start'}
        whileInView="end"
        viewport={{ once: true }}
      >
        <div className="absolute inset-x-0 top-0 h-px bg-track-strong" />
        <div className="absolute inset-0 bg-linear-to-b from-track-strong to-transparent [mask-image:repeating-linear-gradient(90deg,black_0_1px,transparent_1px_8px)]" />
        <motion.div
          className="relative h-full bg-linear-to-b from-current/15 to-transparent"
          style={{ width, opacity: amount ? 1 : 0 }}
          variants={{ start: { width: '0%' }, end: { width } }}
          transition={{ duration: reduce ? 0 : 1, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="absolute inset-0 bg-linear-to-b from-current/50 to-transparent [mask-image:repeating-linear-gradient(90deg,black_0_1px,transparent_1px_8px)]" />
          <div className="absolute inset-x-0 top-0 h-0.5 bg-linear-to-r from-current/30 to-current" />
          <div className="absolute right-0 -top-0.5 h-1.5 w-0.5 bg-white shadow-[0_0_4px_currentColor,0_0_16px_4px_currentColor]" />
        </motion.div>
      </motion.div>
    </div>
  );
}

// Illustrative spending only. Changes stay in this tab, independently for each audience.
type Audience = 'solo' | 'team';
type Scenario = Estimate & { billEdited?: boolean };
const examples: Record<Audience, Scenario> = {
  team: { plan: 'Light', developers: '10', current: '1700', extra: '0' },
  solo: { plan: 'Free', developers: '1', current: '30', extra: '0' },
};

function planSummary(plan: Estimate['plan'], audience: Audience) {
  switch (plan) {
    case 'Free':
      return audience === 'solo'
        ? 'Get another set of eyes on your pull requests and send findings to your coding agent. Mergelight’s reviewer and agent tools are free.'
        : 'Give your team automatic reviews and shared Markdown rules in each repository, with no Mergelight seat fees.';
    case 'Light':
      return `Light costs ${usd(prices.Light)} per developer a month for private repos. Your Mergelight bill stays the same as your team opens more pull requests.`;
    case 'Light (public repos)':
      return 'Turn on Light for public repositories to get review memory, team rules and a dashboard at no charge.';
    case 'Pro':
      return `Automate recurring tasks like updating translations with Jobs. Pro includes Light and costs ${usd(prices.Pro)} per developer a month.`;
  }
}

const money = (value: number) => usd(value, !Number.isInteger(value));
const planOptions = Object.entries(prices).map(([name, price]) => ({
  value: name as Estimate['plan'],
  label: `${name} · ${usd(price)}${price ? ' per developer' : ''}`,
}));

function AnnualImpact({ annual }: { annual?: number }) {
  if (annual === undefined) return <>What could you save?</>;
  if (annual === 0) return <>Your yearly cost stays the same.</>;
  return (
    <>
      {annual > 0 ? 'You could save' : 'You’d pay'}{' '}
      <span className="block">
        <span className={annual > 0 ? 'text-action-hover' : 'text-ink'}>{money(Math.abs(annual))}</span>{' '}
        {annual > 0 ? 'a year.' : 'more a year.'}
      </span>
    </>
  );
}

function monthlyDifference(annual: number, developers: number) {
  const size = developers === 1 ? '' : ` for ${developers} developers`;
  if (!annual) return `Same monthly cost${size}`;
  return `${money(Math.abs(annual) / 12)} ${annual > 0 ? 'less' : 'more'} per month${size}`;
}

function EstimateFields({ value, change, solo }: { value: Estimate; change: (next: Estimate) => void; solo: boolean }) {
  function field(key: 'current' | 'extra' | 'developers', label: string) {
    return (
      <label className="grid min-w-0 content-start gap-2 text-sm text-ink-2">
        {label}
        <Input
          inputMode={key === 'developers' ? 'numeric' : 'decimal'}
          type="text"
          aria-invalid={!validField(key, value[key])}
          value={value[key]}
          onChange={event => change({ ...value, [key]: event.target.value })}
          className="h-10 bg-shell tabular-nums"
        />
        {!validField(key, value[key]) && (
          <span className="text-[13px] text-blocked-ink">
            {key === 'developers' ? 'Enter a whole number from 1 to 1,000.' : 'Enter an amount like 0 or 24.50.'}
          </span>
        )}
      </label>
    );
  }
  return (
    <Collapsible.Panel className="h-[var(--collapsible-panel-height)] overflow-hidden motion-safe:transition-[height] motion-safe:duration-300 data-ending-style:h-0 data-starting-style:h-0">
      <div className={cn('grid gap-5 px-1 pb-1 pt-6 sm:grid-cols-2', solo ? 'lg:grid-cols-3' : 'lg:grid-cols-4')}>
        {field('current', 'Monthly review bill before tax ($)')}
        {!solo && field('developers', 'Developers opening PRs')}
        <div className="grid min-w-0 content-start gap-2">
          <span id="estimate-plan" className="text-sm text-ink-2">Mergelight plan</span>
          <Select
            value={value.plan}
            onValueChange={plan => { if (plan) change({ ...value, plan }); }}
            items={planOptions}
          >
            <SelectTrigger aria-labelledby="estimate-plan" className="w-full bg-shell data-[size=default]:h-10"><SelectValue /></SelectTrigger>
            <SelectContent align="start" alignItemWithTrigger={false}>
              {planOptions.map(({ value, label }) => (
                <SelectItem key={value} value={value}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {field('extra', 'Extra Actions or API costs ($/mo)')}
      </div>
    </Collapsible.Panel>
  );
}

export default function Bills() {
  const [audience, setAudience] = useState<Audience>('team');
  const [entries, setEntries] = useState(examples);
  const value = entries[audience];
  const result = compareCosts(value);
  const scale = Math.max(result?.before ?? 0, result?.after ?? 0) || 1;
  const solo = audience === 'solo';
  function updateEstimate(next: Estimate) {
    const billEdited = value.billEdited || next.current !== value.current;
    setEntries({ ...entries, [audience]: { ...next, billEdited } });
  }

  return (
    <section id="bills" className="bg-panel pb-20 pt-16 sm:pb-32 sm:pt-28">
      <Container>
        <Collapsible.Root id="compare" className="scroll-mt-24">
          <Tabs
            value={audience}
            onValueChange={next => { if (next === 'solo' || next === 'team') setAudience(next); }}
            className="grid min-w-0 items-center gap-x-16 gap-y-0 lg:grid-cols-[1fr_1.16fr] xl:gap-x-28"
          >
            <div className="lg:self-end">
              <h2 aria-live="polite" aria-atomic="true" className="min-h-[2.14em] text-balance text-[clamp(2rem,9vw,3rem)] font-[550] leading-[1.07] tracking-[-0.04em] text-ink [overflow-wrap:anywhere]">
                <AnnualImpact annual={result?.annual} />
              </h2>
              <TabsList aria-label="Savings example" className="mt-6 rounded-[10px] bg-well p-1 hairline">
                <TabsTrigger value="team" className="rounded-[7px] dark:data-active:bg-panel">Team</TabsTrigger>
                <TabsTrigger value="solo" className="rounded-[7px] dark:data-active:bg-panel">Solo developer</TabsTrigger>
              </TabsList>
            </div>

            {(['team', 'solo'] as const).map(key => (
              <TabsContent key={key} value={key} className="col-start-1 mt-5 text-pretty text-[17px] leading-relaxed tracking-[-0.01em] text-ink-2">
                {planSummary(entries[key].plan, key)}
              </TabsContent>
            ))}

            <figure className="mt-10 min-w-0 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:mt-0">
              <Cost amount={result?.before} scale={scale}>{value.billEdited ? 'Current review bill' : 'Example review bill'}</Cost>
              <div className="mt-6">
                <Cost amount={result?.after} scale={scale} accent>
                  <img src={mark} width={30} height={30} alt="" className="-ml-1" />
                  {result && result.extra > 0 ? 'With ' : ''}Mergelight {value.plan === 'Light (public repos)' ? 'Light' : value.plan}
                </Cost>
              </div>
              <figcaption className="mt-2 text-pretty text-sm leading-relaxed text-ink-3">
                <p className="mb-1 text-[15px] font-medium text-ink">
                  {result ? monthlyDifference(result.annual, Number(value.developers)) : 'Check the highlighted amounts in your estimate.'}
                </p>
                {result && (
                  <>
                    Before tax, assuming you keep your AI plan.{' '}
                    {result.extra > 0
                      ? `Includes ${money(result.extra)} a month in added Actions or API costs.`
                      : 'Edit the estimate to include extra Actions or API costs.'}
                  </>
                )}
              </figcaption>
            </figure>

            <Collapsible.Trigger
              render={<Button variant="link" />}
              className="group mt-5 w-fit justify-self-start gap-2 px-0 text-[15px] text-action hover:text-action-hover hover:no-underline lg:self-start"
            >
              Edit estimate <ChevronDownIcon className="size-4 motion-safe:transition-transform group-aria-expanded:rotate-180" />
            </Collapsible.Trigger>
          </Tabs>
          <EstimateFields solo={solo} value={value} change={updateEstimate} />
        </Collapsible.Root>
      </Container>
    </section>
  );
}
