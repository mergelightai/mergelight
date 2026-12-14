import { Collapsible } from '@base-ui/react/collapsible';
import { motion, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { siCoderabbit, siGithubcopilot } from 'simple-icons';
import mark from '../../../brand/mergelight-mark.svg';
import {
  ACTIONS_ESTIMATE,
  CODERABBIT_BILL,
  CODERABBIT_PRS,
  CODERABBIT_SEATS,
  COPILOT_BILL,
  COPILOT_LIST,
  COPILOT_PRS,
  DEVELOPERS,
  MERGELIGHT_BILL,
  MERGELIGHT_PER_DEV,
  REVIEW_BILLS,
} from '../bills';
import { Button } from '../components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableRow } from '../components/ui/table';
import { ChevronDownIcon } from '../lib/icons';
import { BrandIcon, Container, usd } from '../ui';

const estimate = MERGELIGHT_BILL + ACTIONS_ESTIMATE;

// Each beam uses the same scale, from zero to the combined bill.
function Cost({ children, amount, estimated = false }: { children: ReactNode; amount: number; estimated?: boolean }) {
  const reduce = useReducedMotion();
  const width = `${100 * amount / REVIEW_BILLS}%`;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="flex items-center gap-1.5 text-sm font-medium tracking-tight text-ink sm:gap-2 sm:text-base">
          {children}
        </h3>
        <p className={`whitespace-nowrap text-xl font-medium tracking-[-0.035em] sm:text-[2rem] ${estimated ? 'text-action-hover' : 'text-ink'}`}>
          {estimated && <><span className="sr-only">Estimated </span><span aria-hidden="true">≈ </span></>}
          {usd(amount, !estimated)}
        </p>
      </div>
      <motion.div
        aria-hidden="true"
        className={`relative mt-3 h-8 sm:mt-4 sm:h-9 ${estimated ? 'text-action' : 'text-ink-2'}`}
        initial={reduce ? false : 'start'}
        whileInView="end"
        viewport={{ once: true }}
      >
        <div className="absolute inset-x-0 top-0 h-px bg-track-strong" />
        <div className="absolute inset-0 bg-linear-to-b from-track-strong to-transparent [mask-image:repeating-linear-gradient(90deg,black_0_1px,transparent_1px_8px)]" />
        <motion.div
          className="relative h-full bg-linear-to-b from-current/15 to-transparent"
          style={{ width }}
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

const breakdown = [
  {
    label: 'What we paid',
    rows: [
      {
        name: 'CodeRabbit',
        detail: `${usd(CODERABBIT_SEATS)} for ${DEVELOPERS} seats plus ${usd(CODERABBIT_BILL - CODERABBIT_SEATS)} in usage. ${CODERABBIT_PRS} pull requests reviewed.`,
        price: usd(CODERABBIT_BILL, true),
      },
      {
        name: 'GitHub Copilot',
        detail: `${COPILOT_PRS} pull requests reviewed. The list price was ${usd(COPILOT_LIST)} per seat, with metered AI credits.`,
        price: usd(COPILOT_BILL, true),
      },
    ],
  },
  {
    label: 'With Mergelight',
    rows: [
      {
        name: 'Mergelight Light',
        detail: `${DEVELOPERS} developers at ${usd(MERGELIGHT_PER_DEV)} each before tax. Reviews use your AI plan’s allowance.`,
        price: usd(MERGELIGHT_BILL, true),
      },
      {
        name: 'GitHub Actions',
        detail: 'Estimated cost of runner minutes for the same volume of reviews.',
        price: `≈ ${usd(ACTIONS_ESTIMATE)}`,
      },
    ],
  },
];

function Breakdown() {
  return (
    <Collapsible.Panel
      hiddenUntilFound
      className="h-[var(--collapsible-panel-height)] overflow-hidden motion-safe:transition-[height] motion-safe:duration-300 data-ending-style:h-0 data-starting-style:h-0"
    >
      <div className="pt-8">
        <Table aria-label="Monthly cost breakdown for two developers">
          {breakdown.map(({ label, rows }) => (
            <TableBody key={label} aria-label={label} className="border-t border-edge-strong">
              {rows.map(({ name, detail, price }, index) => (
                <TableRow key={name} className="border-line hover:bg-transparent">
                  {index === 0 && (
                    <TableHead scope="rowgroup" rowSpan={rows.length} className="hidden w-1/4 py-5 pl-0 align-top text-ink-3 md:table-cell">
                      {label}
                    </TableHead>
                  )}
                  <TableHead scope="row" className="whitespace-normal py-4 pl-0 text-[15px] text-ink md:py-5">
                    {name}
                    <span className="mt-1 block text-sm font-normal leading-relaxed text-ink-3">{detail}</span>
                  </TableHead>
                  <TableCell className="py-4 pr-0 text-right align-top font-mono text-ink md:py-5">{price}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          ))}
        </Table>
      </div>
    </Collapsible.Panel>
  );
}

export default function Bills() {
  return (
    <section id="bills" className="bg-panel pb-20 pt-16 sm:pb-32 sm:pt-28">
      <Container>
        <Collapsible.Root>
          <div className="grid items-center gap-x-16 lg:grid-cols-[1fr_1.16fr] xl:gap-x-28">
            <div className="max-w-[38rem] lg:max-w-[26rem] lg:self-end">
              <h2 className="text-balance text-[clamp(2rem,9vw,2.875rem)] font-[550] leading-[1.07] tracking-[-0.04em] text-ink">
                The bill behind Mergelight.
              </h2>
              <p className="mt-5 text-pretty text-[17px] leading-relaxed tracking-[-0.01em] text-ink-2">
                The two of us spent {usd(REVIEW_BILLS, true)} on code review in a single month. We built Mergelight to use the AI plans we already paid for.
              </p>
            </div>

            <figure className="mt-10 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0">
              <Cost amount={REVIEW_BILLS}>
                <BrandIcon icon={siCoderabbit} color="currentColor" className="size-5 max-[360px]:hidden" />
                CodeRabbit <span className="text-ink-3">+</span>
                <BrandIcon icon={siGithubcopilot} color="currentColor" className="size-5 max-[360px]:hidden" />
                Copilot
              </Cost>
              <div className="mt-7 sm:mt-8">
                <Cost amount={estimate} estimated>
                  <img src={mark} width={30} height={30} alt="" className="-ml-1 max-[360px]:hidden" />
                  Mergelight
                </Cost>
              </div>
              <figcaption className="mt-2 text-pretty text-sm leading-relaxed text-ink-3">
                {usd(MERGELIGHT_BILL)} for two Light seats before tax, plus an estimated {usd(ACTIONS_ESTIMATE)} for GitHub Actions.
              </figcaption>
            </figure>

            <Collapsible.Trigger
              render={<Button variant="link" />}
              className="group mt-5 w-fit justify-self-start gap-2 px-0 text-[15px] text-action hover:text-action-hover hover:no-underline lg:self-start"
            >
              Cost breakdown <ChevronDownIcon className="size-4 motion-safe:transition-transform group-aria-expanded:rotate-180" />
            </Collapsible.Trigger>
          </div>
          <Breakdown />
        </Collapsible.Root>
      </Container>
    </section>
  );
}
