import { useEffect, useState } from 'react';
import { DOCS, GITHUB, SETUP } from '../links';
import { cn } from '../lib/utils';
import { BUTTON, GitHubIcon } from '../ui';

// The menu's links, as the dashboard's ghost buttons: quiet grey, and a faint fill on hover.
const LINK = 'rounded-[8px] px-3 py-1.5 transition-colors hover:bg-hover hover:text-ink';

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
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
        <a href="#top" className="flex items-center gap-2.5 text-[16px] font-semibold tracking-[-0.01em] text-ink">
          <img src="/logo.png" alt="" width={28} height={28} className="size-7 rounded-lg" />
          Mergelight
        </a>
        <nav className="hidden items-center gap-1 text-[14px] text-ink-3 md:flex">
          <a href="#triage" className={LINK}>Why Mergelight</a>
          <a href="#how" className={LINK}>How it works</a>
          <a href="#pricing" className={LINK}>Pricing</a>
          <a href={DOCS} className={LINK}>Docs</a>
          <a href={GITHUB} className={`${LINK} flex items-center gap-1.5`}>
            <GitHubIcon /> GitHub
          </a>
        </nav>
        <div className="flex items-center gap-4">
          {/* The links above are hidden on a phone; this one, to the setup page, is why someone came. */}
          <a href={SETUP} className={cn(BUTTON.primary, 'h-9 px-3.5 text-[14px]')}>
            Get started
          </a>
        </div>
      </div>
    </header>
  );
}
