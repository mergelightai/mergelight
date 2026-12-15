import { ArrowRightIcon } from '../lib/icons';
import { SETUP } from '../links';
import { BUTTON, Container } from '../ui';
import FeatureGrid from './FeatureGrid';
import TeamIllustration from './TeamIllustration';

export default function Features() {
  return (
    <section id="features" className="relative border-t border-line pt-20 pb-28 sm:pt-28 sm:pb-36">
      <Container>
        <div className="relative text-center">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-x-5 -top-20 -bottom-8 -z-10 bg-[radial-gradient(ellipse_40%_36%_at_50%_33%,var(--color-action),transparent)] opacity-[0.09]"
          />
          <TeamIllustration />
          <h2 className="text-[clamp(29px,8.5vw,39px)] leading-[1.06] font-[555] tracking-[-0.046em] text-balance text-ink sm:text-[clamp(30px,4vw,52px)]">
            One setup for the whole team.
          </h2>
          <p className="mx-auto mt-5 max-w-[31em] text-[clamp(15px,1.42vw,18px)] leading-[1.56] tracking-[-0.015em] text-balance text-ink-2">
            Connect one AI plan to your team’s GitHub project. Your teammates get automatic reviews without signing up.
          </p>
          <a href={SETUP} className={`${BUTTON.primary} group mt-6`}>
            Set up a project <ArrowRightIcon className="size-4 motion-safe:transition-transform group-hover:translate-x-0.5" />
          </a>
        </div>
        <div id="team-tools" className="mt-14 scroll-mt-24 sm:mt-20">
          <FeatureGrid />
        </div>
      </Container>
    </section>
  );
}
