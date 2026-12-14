import { useEffect, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import type { SimpleIcon } from 'simple-icons';
import { LIGHTS } from './dashboard/format';
import { cn } from './lib/utils';

export const usd = (n: number, cents = false) =>
  '$' + n.toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });

/** A dollar amount that counts from `from` to `to` once `start` is true. */
export function Ticker({ from, to, start, cents = false, delay = 0, duration = 2.2 }: { from: number; to: number; start: boolean; cents?: boolean; delay?: number; duration?: number }) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(reduce ? to : from);
  const text = useTransform(mv, (v) => usd(v, cents));
  useEffect(() => {
    if (reduce) {
      mv.set(to);
      return;
    }
    if (!start) return;
    const c = animate(mv, to, { duration, delay, ease: [0.45, 0, 0.2, 1] });
    return () => c.stop();
  }, [start, to, delay, duration, reduce, mv]);
  return <motion.span className="tabular-nums">{text}</motion.span>;
}

export function BrandIcon({ icon, color, className = 'size-5' }: { icon: SimpleIcon; color?: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill={color ?? `#${icon.hex}`}>
      <path d={icon.path} />
    </svg>
  );
}

// The landing page's parts in Hairline, the dashboard's look (see src/dashboard/dashboard.css), so the
// page and the app read as one product. Colours are the dashboard's tokens only.

/** The dashboard's card: a strip-grey frame with a header line, holding a darker panel. */
export const FRAME = 'rounded-[14px] bg-strip p-1 hairline';
/** The darker panel inside a FRAME, holding the rows. */
export const PANEL = 'rounded-[10px] bg-panel hairline';
/** A surface on its own, one step up from the page: a window, a price card. */
export const RAISED = 'rounded-[14px] bg-shell hairline';

/** The line at the top of a FRAME: a title, and quiet notes or a count at the right. */
export function CardHead({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex min-h-10 items-center gap-2 px-3 py-1.5 text-[14px] font-medium text-ink', className)}>{children}</div>;
}

/** Captions of numbers and sections, in small mono capitals, as on the dashboard's stat cards. */
export function Caps({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={cn('font-mono text-[11px] uppercase tracking-[0.1em] text-ink-4', className)}>{children}</span>;
}

/** The dashboard's buttons, one size up for a landing page: the soft blue main button, and the outline one. */
export const BUTTON = {
  primary:
    'inline-flex h-11 items-center justify-center gap-2 rounded-[8px] bg-action px-5 text-[15px] font-medium text-action-ink highlight transition-colors hover:bg-action-hover',
  outline:
    'inline-flex h-11 items-center justify-center gap-2 rounded-[8px] bg-panel px-5 text-[15px] font-medium text-ink shadow-[inset_0_0_0_1px_var(--color-edge-strong)] transition-colors hover:bg-strip',
};

/** The dashboard's pills: the three lights of a review, a plain tag, and the action colour for Mergelight's own pick. */
export const PILL = {
  safe: LIGHTS.green.pill,
  human: LIGHTS.yellow.pill,
  blocked: LIGHTS.red.pill,
  plain: 'bg-shell text-ink-2 hairline',
  action: 'bg-action/[0.12] text-action shadow-[inset_0_0_0_1px_rgb(143_171_246/0.3)]',
};

export function Pill({ tone = 'plain', className = '', children }: { tone?: keyof typeof PILL; className?: string; children: ReactNode }) {
  return <span className={cn('inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 text-[12.5px]', PILL[tone], className)}>{children}</span>;
}

export function Container({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-6xl px-5 sm:px-8 ${className}`}>{children}</div>;
}

export function SectionHead({ eyebrow, title, lead, center = false }: { eyebrow: string; title: ReactNode; lead?: ReactNode; center?: boolean }) {
  return (
    <div className={center ? 'mx-auto max-w-2xl text-center' : 'max-w-2xl'}>
      <Caps className="text-ink-3">{eyebrow}</Caps>
      <h2 className="mt-4 text-3xl font-semibold tracking-[-0.028em] text-ink sm:text-[2.75rem] sm:leading-[1.08]">{title}</h2>
      {lead && <p className="mt-5 text-lg leading-relaxed text-ink-3">{lead}</p>}
    </div>
  );
}

export function GitHubIcon({ className = 'size-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.23 1.88.87 2.34.67.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.83-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.19c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

export function Check({ className = 'size-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <path d="M3.5 8.5 6.5 11.5 12.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
