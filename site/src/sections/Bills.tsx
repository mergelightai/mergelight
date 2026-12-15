import { Collapsible } from '@base-ui/react/collapsible';
import { motion, useReducedMotion } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { siCoderabbit, siGithubcopilot } from 'simple-icons';
import mark from '../../../brand/mergelight-mark.svg';
import { billed, compareCosts, defaultEstimate, prices, validField, type Estimate } from '../bills';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { ChevronDownIcon, ScrollTextIcon } from '../lib/icons';
import { Container, usd } from '../ui';

// Each beam uses the same scale, from zero to the higher of the monthly totals.
function Cost({ children, amount, scale, accent = false, historical = false }: {
  children: ReactNode;
  amount?: number;
  scale: number;
  accent?: boolean;
  historical?: boolean;
}) {
  const reduce = useReducedMotion();
  const width = `${100 * (amount ?? 0) / scale}%`;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="flex items-center gap-1.5 text-sm font-medium tracking-tight text-ink sm:gap-2 sm:text-base">
          {children}
        </h3>
        <p className={`whitespace-nowrap text-xl font-medium tracking-[-0.035em] sm:text-[2rem] ${accent ? 'text-action-hover' : 'text-ink'}`}>
          {amount === undefined ? '—' : money(amount)}
          {!historical && <span className="ml-1 text-[13px] font-normal tracking-normal text-ink-3">/mo</span>}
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

type Scenario = Estimate & { billEdited?: boolean };

const monthlyCharges = [
  ['CodeRabbit subscription', 'Nov 5 to Dec 5, 2026', '', billed.subscription],
  ['CodeRabbit usage-based reviews', 'Oct 5 to Nov 5, 2026', `${billed.reviewUnits.toLocaleString('en-US')} units × ${usd(billed.unitPrice, true)}`, billed.usageTotal],
  ['GitHub Copilot usage', 'Oct 1 to 31, 2026', '', billed.copilot],
] as const;

function BillDetails() {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="link" />} className="gap-1.5 px-0 text-[15px] text-ink-2 hover:text-ink hover:no-underline">
        <ScrollTextIcon className="size-4" /> Bill details
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] gap-5 overflow-y-auto rounded-[14px] p-5 sm:max-w-lg sm:p-6">
        <DialogHeader className="pr-9">
          <DialogTitle className="text-xl tracking-tight">November 2026 bills</DialogTitle>
          <DialogDescription className="leading-relaxed text-ink-2">
            These charges come from one developer’s CodeRabbit invoice and GitHub receipt. The billing periods differ.
          </DialogDescription>
        </DialogHeader>
        <dl className="divide-y divide-line rounded-[10px] bg-panel px-4 hairline">
          {monthlyCharges.map(([name, dates, detail, amount]) => (
            <div key={name} className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 py-3.5">
              <dt className="font-medium">{name}</dt>
              <dd className="font-mono tabular-nums">{usd(amount, true)}</dd>
              <dd className="col-span-2 mt-1 text-[13px] leading-relaxed text-ink-3">{dates}{detail && ` · ${detail}`}</dd>
            </div>
          ))}
          <div className="flex items-center justify-between gap-2 py-4 font-medium">
            <dt>Total billed</dt>
            <dd className="tabular-nums">{usd(billed.total, true)}</dd>
          </div>
        </dl>
        <p className="leading-relaxed text-ink-2">
          GitHub groups reviews with other Copilot usage. This comparison includes the entire Copilot usage line and excludes unrelated GitHub charges.
        </p>
        <div className="border-t border-edge-strong pt-4 leading-relaxed text-ink-2">
          <h3 className="mb-1.5 font-medium text-ink">How the estimate works</h3>
          The starting comparison uses one Mergelight Light subscription at {usd(prices.Light)} a month. The annual
          figure assumes you can replace the full billed amount every month on your existing AI plan. Taxes and third-party fees are excluded.
        </div>
      </DialogContent>
    </Dialog>
  );
}

function BilledTools() {
  return (
    <div className="mt-1 flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-2">
      {([[siCoderabbit, 'CodeRabbit', billed.codeRabbit], [siGithubcopilot, 'Copilot usage', billed.copilot]] as const).map(([icon, name, amount]) => (
        <span key={name} className="flex items-center gap-2">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 fill-current"><path d={icon.path} /></svg>
          {name} <span className="font-medium tabular-nums text-ink">{usd(amount, true)}</span>
        </span>
      ))}
    </div>
  );
}

const money = (value: number) => usd(value, !Number.isInteger(value));

function monthlyDifference(monthly: number) {
  if (!monthly) return 'Same monthly cost';
  return `${money(Math.abs(monthly))} ${monthly > 0 ? 'less' : 'more'} per month`;
}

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

function EstimateFields({ value, change, reset }: {
  value: Estimate;
  change: (next: Estimate) => void;
  reset: () => void;
}) {
  function field(key: 'current' | 'developers', label: string) {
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
      <div className="grid gap-5 px-1 pb-1 pt-6 sm:grid-cols-2 lg:grid-cols-3">
        {field('current', 'Monthly spend you’d replace before tax ($)')}
        {field('developers', 'Developers opening PRs')}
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
      </div>
      <Button variant="link" onClick={reset} className="mt-2 px-1 text-ink-2 hover:text-ink">Reset estimate</Button>
    </Collapsible.Panel>
  );
}

export default function Bills() {
  const [value, setValue] = useState<Scenario>(defaultEstimate);
  const result = compareCosts(value);
  const recorded = !value.billEdited;
  const before = recorded ? billed.total : result?.before;
  const scale = Math.max(before ?? 0, result?.after ?? 0) || 1;
  const seats = validField('developers', value.developers) ? Number(value.developers) : 0;

  return (
    <section id="bills" className="bg-panel pb-20 pt-16 sm:pb-32 sm:pt-28">
      <Container>
        <Collapsible.Root id="compare" className="scroll-mt-24">
          <div className="grid min-w-0 items-center gap-x-16 lg:grid-cols-[1fr_1.16fr] xl:gap-x-28">
            <div className="lg:self-end">
              <h2 aria-live="polite" aria-atomic="true" className="min-h-[2.14em] text-balance text-[clamp(2rem,9vw,3rem)] font-[550] leading-[1.07] tracking-[-0.04em] text-ink [overflow-wrap:anywhere]">
                <AnnualImpact annual={result?.annual} />
              </h2>
              <p className="mt-5 text-pretty text-[17px] leading-relaxed tracking-[-0.01em] text-ink-2">
                {recorded
                  ? 'A Cursor rule requested a Copilot review after every push. The November bill includes all Copilot usage, so any usage you keep reduces the savings.'
                  : 'Compare the monthly spending you can replace with the cost of your Mergelight plan. Opening more pull requests won’t change the seat price.'}
              </p>
            </div>

            <figure className="mt-10 min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0">
              <Cost amount={before} scale={scale} historical={recorded}>
                {recorded ? 'Billed in November 2026' : 'Your review bill'}
              </Cost>
              {recorded && <BilledTools />}
              <div className="mt-7">
                <Cost amount={result?.after} scale={scale} accent>
                  <img src={mark} width={30} height={30} alt="" className="-ml-1" />
                  <span>Mergelight {value.plan}{seats > 1 && ` · ${seats} seats`}</span>
                </Cost>
              </div>
              <figcaption className="mt-2 text-pretty text-sm leading-relaxed text-ink-3">
                {result ? (
                  <>
                    <p className="mb-1 font-medium text-ink">{monthlyDifference(result.monthly)}</p>
                    Assumes you can replace the full amount each month on your existing AI plan. Excludes tax and third-party fees.
                  </>
                ) : <p role="alert">Check the highlighted amounts in your estimate.</p>}
              </figcaption>
            </figure>

            <div className="mt-5 flex flex-wrap items-center gap-x-6 lg:self-start">
              <BillDetails />
              <Collapsible.Trigger
                render={<Button variant="link" />}
                className="group gap-2 px-0 text-[15px] text-action hover:text-action-hover hover:no-underline"
              >
                Edit estimate <ChevronDownIcon className="size-4 motion-safe:transition-transform group-aria-expanded:rotate-180" />
              </Collapsible.Trigger>
            </div>
          </div>
          <EstimateFields
            value={value}
            change={next => setValue({ ...next, billEdited: value.billEdited || next.current !== value.current })}
            reset={() => setValue(defaultEstimate)}
          />
        </Collapsible.Root>
      </Container>
    </section>
  );
}
