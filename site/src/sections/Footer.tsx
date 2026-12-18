import { BLOG, COMPARISONS, DOCS, EMAIL, GITHUB } from '../links';
import { Container } from '../ui';

export default function Footer() {
  return (
    <footer className="border-t border-line py-10 text-sm text-ink-4">
      <Container className="flex flex-col items-center justify-between gap-4 sm:flex-row">
        <div className="flex items-center gap-2.5">
          <img src="/logo.png" alt="" width={20} height={20} className="size-5 rounded-[5px]" />
          <span>&copy; 2026 Mergelight</span>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
          <a href={DOCS} className="transition-colors hover:text-ink">Docs</a>
          <a href={BLOG} className="transition-colors hover:text-ink">Blog</a>
          <a href={COMPARISONS} className="transition-colors hover:text-ink">Comparisons</a>
          <a href={GITHUB} className="transition-colors hover:text-ink">GitHub</a>
          <a href="/privacy/" className="transition-colors hover:text-ink">Privacy</a>
          <a href="/terms/" className="transition-colors hover:text-ink">Terms</a>
          <a href="/refunds/" className="transition-colors hover:text-ink">Refunds</a>
          <a href={`mailto:${EMAIL}`} className="transition-colors hover:text-ink">{EMAIL}</a>
        </div>
      </Container>
    </footer>
  );
}
