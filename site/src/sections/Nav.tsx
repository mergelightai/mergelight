import { useEffect, useState } from 'react';
import mark from '../../../brand/mergelight-mark.svg';
import { ArrowUpRightIcon } from '../lib/icons';
import { DOCS, GITHUB, SETUP } from '../links';
import { cn } from '../lib/utils';
import { BUTTON, GitHubIcon } from '../ui';

// The menu's links, as the dashboard's ghost buttons: quiet grey, and a faint fill on hover.
const LINK = 'rounded-[8px] px-3 py-1.5 transition-colors hover:bg-hover hover:text-white';

export default function Nav() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 border-b transition-colors duration-300 ${
        scrolled ? 'border-line bg-panel/75 backdrop-blur-xl' : 'border-transparent'
      }`}
    >
      <div className={cn(
        'mx-auto flex h-16 max-w-7xl items-center justify-between px-5 max-[310px]:px-2.5 sm:px-8 lg:grid lg:w-[86%] lg:grid-cols-[1fr_auto_1fr] lg:px-0 motion-safe:transition-[height] motion-safe:duration-300',
        !scrolled && 'sm:h-20 lg:h-22',
      )}>
        <a href="#top" className="flex w-fit items-center gap-1.5 text-lg font-semibold tracking-[-0.035em] text-white sm:text-xl">
          <img src={mark} alt="" width={40} height={40} className="-ml-1.5 size-9 sm:size-10" />
          Mergelight
        </a>
        <nav className="hidden items-center gap-1 text-sm font-medium text-white/85 md:flex lg:gap-3">
          <a href="#bills" className={LINK}>Savings</a>
          <a href="#how" className={LINK}>How it works</a>
          <a href="#features" className={LINK}>For teams</a>
          <a href="#pricing" className={LINK}>Pricing</a>
          <a href={DOCS} className={LINK}>Docs</a>
        </nav>
        <div className="flex items-center gap-3 justify-self-end">
          <a href={GITHUB} aria-label="GitHub" className={cn(LINK, 'hidden items-center gap-2 text-sm font-medium text-white/85 lg:flex')}>
            <GitHubIcon className="size-4.5" /> <span className="hidden min-[72rem]:inline">GitHub</span>
          </a>
          <a href={SETUP} className={cn(BUTTON.primary, 'h-9 whitespace-nowrap px-3 text-sm sm:h-10 sm:px-4', !scrolled && 'bg-white/10 text-white ring-1 ring-inset ring-white/20 backdrop-blur-md hover:bg-white/20')}>
            Get started <ArrowUpRightIcon className="size-4" />
          </a>
        </div>
      </div>
    </header>
  );
}
