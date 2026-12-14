import ScrollReveal from '../components/reactbits/ScrollReveal';
import GradientText from '../components/reactbits/GradientText';
import StarBorder from '../components/reactbits/StarBorder';
import { GITHUB, SETUP } from '../links';
import { BUTTON, Container, GitHubIcon } from '../ui';

export default function Manifesto() {
  return (
    <section className="relative overflow-hidden border-t border-line py-28 sm:py-36">
      <Container className="flex flex-col items-center text-center">
        <div className="flex flex-col items-center">
          <ScrollReveal
            baseOpacity={0.12}
            enableBlur
            blurStrength={6}
            baseRotation={2}
            containerClassName="max-w-3xl text-4xl font-semibold leading-[1.12] tracking-[-0.03em] text-ink sm:text-6xl"
          >
            Not every edge case deserves a table lock.
          </ScrollReveal>
          <p className="mt-6 max-w-xl text-xl leading-relaxed text-ink-3">
            Mergelight is the code reviewer that{' '}
            <GradientText colors={['#8fabf6', '#d8d8d8', '#8fbe9a', '#8fabf6']} animationSpeed={6} className="font-medium">
              knows when to stop.
            </GradientText>
          </p>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
            <StarBorder as="a" href={SETUP} color="#ffffff" radius={8} backgroundColor="#8fabf6" textColor="#141e1e" className="h-11 px-5 py-0 text-[15px] highlight">
              Get started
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
