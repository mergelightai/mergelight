import { motion, useReducedMotion, useSpring } from 'motion/react';
import BlurText from '../components/reactbits/BlurText';
import Magnet from '../components/reactbits/Magnet';
import ShinyText from '../components/reactbits/ShinyText';
import StarBorder from '../components/reactbits/StarBorder';
import { ArrowRightIcon } from '../lib/icons';
import { cn } from '../lib/utils';
import { GITHUB, SETUP } from '../links';
import { BUTTON, Caps, GitHubIcon } from '../ui';
import './hero.css';

const headline = 'AI code review on the plan you already pay for.';

export default function Hero() {
  const reduce = useReducedMotion();
  const bearing = useSpring(0, { stiffness: 45, damping: 14 });

  return (
    <section
      id="top"
      className="hero relative isolate overflow-hidden px-4 text-center text-white"
      onPointerMove={(event) => {
        if (reduce || event.pointerType !== 'mouse') return;
        const { top, height } = event.currentTarget.getBoundingClientRect();
        bearing.set(24 * (0.5 - (event.clientY - top) / height));
      }}
      onPointerLeave={() => bearing.set(0)}
    >
      <div aria-hidden="true" className="hero-coast pointer-events-none absolute -z-10">
        <picture>
          <source media="(width < 40rem), (aspect-ratio < 1/1)" srcSet="/mergelight-coast-portrait.webp" />
          <img src="/mergelight-coast.webp" alt="" fetchPriority="high" className="size-full" />
        </picture>
        <motion.div className="hero-beacon" style={{ rotate: bearing }} />
        <div className="hero-surf" />
      </div>
      <div aria-hidden="true" className="hero-sky pointer-events-none absolute inset-0 -z-10">
        <span className="absolute left-[22%] top-[15%]" />
        <span className="absolute left-[84%] top-[32%]" />
      </div>

      <a href={GITHUB} className="hero-source inline-flex items-center gap-2.5 rounded-[8px] bg-white/5 px-3 py-1.5 ring-1 ring-inset ring-white/15 transition-colors hover:bg-white/10">
        <span className="size-1.5 rounded-full bg-safe-ink shadow-[0_0_9px_1px_var(--color-safe)]" />
        <Caps className="max-[360px]:text-[10px]">
          <ShinyText text="Source available · Free to start" color="#c3d1f8" speed={3} delay={2} />
        </Caps>
      </a>

      {reduce ? (
        <h1 className="hero-title text-balance">{headline}</h1>
      ) : (
        <BlurText as="h1" text={headline} delay={45} distance={18} stepDuration={0.26} className="hero-title justify-center" />
      )}

      <p className="mx-auto mt-5 max-w-[31em] text-balance text-[17px] leading-[1.5] tracking-[-0.01em] text-white/85 max-[360px]:text-base sm:mt-6 sm:text-xl">
        Mergelight uses your <span className="font-medium text-white">Claude</span> or <span className="font-medium text-white">ChatGPT</span> subscription to review
        every pull&nbsp;request.{' '}
        <a href="#bills" className="underline decoration-white/25 underline-offset-4 hover:text-white hover:decoration-white/70 max-sm:block">
          No per-review or per-file fees.
        </a>
      </p>

      <div className="hero-actions mt-7 flex flex-wrap items-center justify-center gap-3 sm:mt-8">
        <Magnet padding={40} magnetStrength={6} maxOffset={6}>
          <StarBorder
            as="a" href={SETUP} color="#ffffff" radius={8} backgroundColor="var(--color-action)" textColor="var(--color-action-ink)"
            className="group h-11 px-4 py-0 text-sm highlight max-[360px]:px-2.5 sm:h-12 sm:px-6 sm:text-base"
          >
            Get started <ArrowRightIcon className="size-4 motion-safe:transition-transform group-hover:translate-x-0.5 sm:size-5" />
          </StarBorder>
        </Magnet>
        <a
          href={GITHUB}
          className={cn(BUTTON.outline, 'bg-white/10 px-4 text-sm text-white shadow-none ring-1 ring-inset ring-white/25 backdrop-blur-md hover:bg-white/20 max-[360px]:px-2.5 sm:h-12 sm:px-6 sm:text-base')}
        >
          <GitHubIcon className="size-4.5" /> Star on GitHub
        </a>
      </div>
    </section>
  );
}
