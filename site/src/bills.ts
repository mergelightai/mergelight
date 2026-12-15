// Mergelight seat prices in USD per month, before tax. Public repositories can activate Light for free.
export const LIGHT_PER_DEV = 10;
export const PRO_PER_DEV = 20;
export const prices = { Free: 0, Light: LIGHT_PER_DEV, Pro: PRO_PER_DEV, 'Light (public repos)': 0 };

export type Estimate = {
  plan: keyof typeof prices;
  developers: string;
  current: string;
  extra: string;
};

// Public line items only. These are separate billing periods. Keep customer and payment details private.
const seats = 2;
const seatPrice = 60;
const reviewUnits = 1292;
const unitPrice = 0.25;
const seatTotal = seats * seatPrice;
const usageTotal = reviewUnits * unitPrice;
const codeRabbit = seatTotal + usageTotal;
const copilot = 720.86; // GitHub Copilot Usage only, not the full GitHub receipt.
export const billed = {
  seats, seatPrice, reviewUnits, unitPrice, seatTotal, usageTotal, codeRabbit, copilot,
  total: Math.round((codeRabbit + copilot) * 100) / 100,
};

// Original runner budget for a month of high activity, not an invoiced charge.
export const runnerBudget = { minutes: 7000, perMinute: 0.006 };
export const defaults: Record<'team' | 'solo', Estimate> = {
  team: {
    plan: 'Light',
    developers: String(seats),
    current: billed.total.toFixed(2),
    extra: String(runnerBudget.minutes * runnerBudget.perMinute),
  },
  // One seat at the invoiced rate, without assigning the team's usage to an individual.
  solo: { plan: 'Free', developers: '1', current: String(seatPrice), extra: '0' },
};

// Accept the grouped USD amounts shown in the chart as well as a decimal comma on mobile.
function cents(input: string) {
  const value = input.trim().replace(/^\$\s*/, '');
  const grouped = /^[1-9]\d{0,2}(?:,\d{3}){1,2}(?:\.\d{0,2})?$/.test(value);
  const amount = grouped ? value.replaceAll(',', '') : value.replace(',', '.');
  if (!/^(?:\d{1,9}(?:\.\d{0,2})?|\.\d{1,2})$/.test(amount)) return null;
  return Math.round(Number(amount) * 100);
}

export function validField(key: Exclude<keyof Estimate, 'plan'>, value: string) {
  if (key === 'developers') return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 1000;
  return cents(value) !== null;
}

// Work in cents so the annual difference matches the monthly totals, including a cost increase.
export function compareCosts({ plan, developers, current, extra }: Estimate) {
  const before = cents(current);
  const added = cents(extra);
  if (!validField('developers', developers) || before === null || added === null) return null;
  const fees = prices[plan] * Number(developers) * 100;
  const after = fees + added;
  return { before: before / 100, after: after / 100, extra: added / 100, annual: (before - after) * 12 / 100 };
}
