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

// Allow a decimal comma on mobile keyboards as well as a decimal point.
export function validField(key: Exclude<keyof Estimate, 'plan'>, value: string) {
  if (key === 'developers') return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 1000;
  return /^(?:\d{1,9}(?:[.,]\d{0,2})?|[.,]\d{1,2})$/.test(value);
}

const cents = (value: string) => Math.round(Number(value.replace(',', '.')) * 100);

// Work in cents so the annual difference matches the monthly totals, including a cost increase.
export function compareCosts({ plan, developers, current, extra }: Estimate) {
  if (!validField('developers', developers) || !validField('current', current) || !validField('extra', extra)) return null;
  const before = cents(current);
  const fees = prices[plan] * Number(developers) * 100;
  const added = cents(extra);
  const after = fees + added;
  return { before: before / 100, after: after / 100, extra: added / 100, annual: (before - after) * 12 / 100 };
}
