import { lazy, Suspense, useRef } from 'react';
import { useInView } from 'motion/react';
import mark from '../../../brand/mergelight-mark.svg';
import ScrollReveal from '../components/reactbits/ScrollReveal';
import GradientText from '../components/reactbits/GradientText';
import StarBorder from '../components/reactbits/StarBorder';
import { GITHUB, SETUP } from '../links';
import { BUTTON, Container, GitHubIcon } from '../ui';

// An old tab can outlive a deployment. Missing decorative chunks must never unmount the page.
const Scanner = lazy(() => import('../components/reactbits/Scanner').catch(() => ({ default: () => <></> })));
const DitherVeil = lazy(() => import('../components/reactbits/DitherVeil').catch(() => ({
  default: () => <img src={mark} className="size-full" alt="" />,
})));

export default function Manifesto() {
  const section = useRef<HTMLElement>(null);
  const near = useInView(section, { once: true, margin: '400px' });

  return (
    <section ref={section} className="relative isolate overflow-hidden border-t border-line pb-28 pt-16 sm:pb-36 sm:pt-20">
      {/* Leave the two WebGL canvases unloaded until the closing section is near the viewport. */}
      <div aria-hidden="true" className="absolute inset-0 -z-10 opacity-60 [mask-image:linear-gradient(transparent,black_30%,black_65%,transparent)]">
        {near && (
          <Suspense fallback={null}>
            <Scanner
              color1="#34437a" color2="#8fabf6" color3="#eef2fe" scanDirection="diagonal"
              speed={0.35} sweepSpeed={0.12} sweepWidth={2} trail={0.55} scale={1.6}
              bandDensity={9} lineWidth={1.1} glow={0.55} colorSpread={0.5} brightness={0.9}
              vignette={0.35} scanline={false} grain={false} mouseStrength={0.6} clickEffect="none"
            />
          </Suspense>
        )}
      </div>
      <Container className="flex flex-col items-center text-center">
        <div aria-hidden="true" className="mb-5 size-36 [mask-image:radial-gradient(closest-side,black_72%,transparent)] sm:size-44">
          {near && (
            <Suspense fallback={null}>
              <DitherVeil
                src="/dither-mark.png" pattern="floyd" pixelSize={1.5} inkColor="#1a1a1a" paperColor="#c3d1f8"
                revealRadius={84} softness={0.6} linger={1}
              />
            </Suspense>
          )}
        </div>
        <div className="flex flex-col items-center">
          <ScrollReveal
            baseOpacity={0.12}
            enableBlur
            blurStrength={6}
            baseRotation={2}
            containerClassName="max-w-3xl text-4xl font-semibold leading-[1.12] tracking-[-0.03em] text-ink sm:text-6xl"
          >
            Try it on your next pull request.
          </ScrollReveal>
          <p className="mt-6 max-w-xl text-xl leading-relaxed text-ink-3">
            Connect one repository and{' '}
            <GradientText colors={['#8fabf6', '#d8d8d8', '#8fbe9a', '#8fabf6']} animationSpeed={6} className="font-medium">
              start reviewing for free.
            </GradientText>
          </p>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
            <StarBorder as="a" href={SETUP} color="#ffffff" radius={8} backgroundColor="#8fabf6" textColor="#141e1e" className="h-11 px-5 py-0 text-[15px] highlight">
              Start free
            </StarBorder>
            <a href={GITHUB} className={BUTTON.outline}>
              <GitHubIcon /> Star on GitHub
            </a>
          </div>
        </div>
      </Container>
    </section>
  );
}
