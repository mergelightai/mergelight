// Mergelight seat prices in USD per month, before tax. Public repositories can activate Light for free.
export const LIGHT_PER_DEV = 10;
export const PRO_PER_DEV = 20;
export const prices = { Free: 0, Light: LIGHT_PER_DEV, Pro: PRO_PER_DEV, 'Light (public repos)': 0 };

export type Estimate = {
  plan: keyof typeof prices;
  developers: string;
  current: string;
};

// Public line items only. These are separate billing periods. Keep customer and payment details private.
const subscription = 120; // Full CodeRabbit subscription charge on the invoice.
const reviewUnits = 1292;
const unitPrice = 0.25;
const usageTotal = reviewUnits * unitPrice;
const codeRabbit = subscription + usageTotal;
const copilot = 720.86; // GitHub Copilot Usage only, not the full GitHub receipt.
export const billed = {
  subscription, reviewUnits, unitPrice, usageTotal, codeRabbit, copilot,
  total: Math.round((codeRabbit + copilot) * 100) / 100,
};

// Compare the full recorded charges with a single Light subscription.
export const defaultEstimate: Estimate = {
  plan: 'Light',
  developers: '1',
  current: billed.total.toFixed(2),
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
export function compareCosts({ plan, developers, current }: Estimate) {
  const before = cents(current);
  if (!validField('developers', developers) || before === null) return null;
  const after = prices[plan] * Number(developers) * 100;
  const difference = before - after;
  return { before: before / 100, after: after / 100, monthly: difference / 100, annual: difference * 12 / 100 };
}
