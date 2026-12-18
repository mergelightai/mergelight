// The one HTML shell every generated page shares: the head (meta, social cards, canonical, JSON-LD), the top bar,
// the footer and the docs search. The docs layout and the article layout only fill in what goes between them.
import { REPO, SITE } from './pages.ts';
import { esc } from './markdown.ts';
import type { Heading } from './markdown.ts';

export const EMAIL = 'hello@mergelight.dev';
export const DEFAULT_OG_IMAGE = '/og-image.png';

export type Link = { href: string; label: string };

export type Shell = {
  title: string;
  description: string;
  /** The page's own path, like `/blog/hello/`. It is also the canonical address. */
  path: string;
  /** The part of the site in the top bar, after "Mergelight /". */
  section: Link;
  /** Everything between the top bar and the footer. */
  content: string;
  /** What the phone menu lists. */
  phoneMenu: string;
  /** Footer links beyond the fixed ones, like Blog once it has an article. */
  footerLinks?: Link[];
  markdownCopy?: string;
  ogImage?: string;
  article?: { published: string; modified: string };
  jsonLd?: object[];
};

const SEARCH_ICON =
  '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="size-4 shrink-0"><circle cx="7" cy="7" r="4.75" stroke="currentColor" stroke-width="1.5"/><path d="m10.5 10.5 3 3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
const GITHUB_ICON =
  '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" class="size-4"><path d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.23 1.88.87 2.34.67.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.83-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.19c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>';

export const MENU_LINK = 'block rounded-[10px] px-3 py-1.5 text-ink-3 transition-colors hover:bg-hover hover:text-ink';
export const MENU_LINK_HERE = 'block rounded-[10px] bg-hover px-3 py-1.5 text-ink';

/** A JSON-LD block. `<` is escaped so no text in the data can close the script early. */
export function jsonLdScript(data: object): string {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

/** "On this page": the h2 and h3 headings, shown beside the article on wide screens. */
export function outline(toc: Heading[]): string {
  if (toc.length < 2) return '';
  const links = toc
    .map(
      (h) =>
        `<li><a href="#${h.id}" data-toc class="${
          h.level === 3 ? '-ml-px block border-l border-transparent py-0.5 pl-6' : '-ml-px block border-l border-transparent py-0.5 pl-3'
        } text-ink-4 transition-colors hover:text-ink data-active:border-action data-active:text-ink">${esc(h.text)}</a></li>`,
    )
    .join('');
  return `<aside class="hidden w-52 shrink-0 xl:block"><nav aria-label="On this page" class="sticky top-16 max-h-[calc(100dvh-4rem)] overflow-y-auto py-14"><p class="text-sm font-medium text-ink">On this page</p><ul class="mt-3 space-y-1.5 border-l border-line text-[13px] leading-snug">${links}</ul></nav></aside>`;
}

export function shell(p: Shell): string {
  const url = `${SITE}${p.path}`;
  const image = `${SITE}${p.ogImage ?? DEFAULT_OG_IMAGE}`;
  const footer: Link[] = [{ href: '/docs/', label: 'Docs' }, ...(p.footerLinks ?? []), { href: REPO, label: 'GitHub' }, { href: '/privacy/', label: 'Privacy' }, { href: '/terms/', label: 'Terms' }, { href: '/refunds/', label: 'Refunds' }];
  const head = [
    `<title>${esc(p.title)}</title>`,
    `<meta name="description" content="${esc(p.description)}">`,
    `<link rel="canonical" href="${url}">`,
    p.markdownCopy && `<link rel="alternate" type="text/markdown" href="${p.markdownCopy}">`,
    `<meta property="og:type" content="${p.article ? 'article' : 'website'}">`,
    `<meta property="og:site_name" content="Mergelight">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:title" content="${esc(p.title)}">`,
    `<meta property="og:description" content="${esc(p.description)}">`,
    `<meta property="og:image" content="${image}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    p.article && `<meta property="article:published_time" content="${p.article.published}">`,
    p.article && `<meta property="article:modified_time" content="${p.article.modified}">`,
    p.article && `<meta property="article:author" content="Mergelight">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(p.title)}">`,
    `<meta name="twitter:description" content="${esc(p.description)}">`,
    `<meta name="twitter:image" content="${image}">`,
    `<meta name="theme-color" content="#1a1a1a">`,
    `<meta name="color-scheme" content="dark">`,
    `<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">`,
    `<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">`,
    `<link rel="apple-touch-icon" href="/apple-touch-icon.png">`,
    ...(p.jsonLd ?? []).map(jsonLdScript),
  ].filter(Boolean);
  return `<!doctype html>
<html lang="en" class="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${head.join('\n')}
</head>
<body class="bg-panel text-ink-3">
<header class="sticky top-0 z-30 border-b border-line bg-panel/85 backdrop-blur">
  <div class="mx-auto flex h-16 w-full max-w-7xl items-center gap-3 px-5 sm:px-8">
    <a href="/" class="flex items-center gap-2.5 text-[15px] font-semibold tracking-tight text-ink"><img src="/logo.png" alt="" width="24" height="24" class="size-6 rounded-md">Mergelight</a>
    <span aria-hidden="true" class="text-ink-4">/</span>
    <a href="${p.section.href}" class="text-[15px] font-medium text-ink-3 transition-colors hover:text-ink">${esc(p.section.label)}</a>
    <div class="flex-1"></div>
    <button type="button" data-search-open aria-label="Search the docs" class="flex h-9 items-center gap-2 rounded-[8px] bg-panel px-3 text-sm text-ink-3 shadow-[inset_0_0_0_1px_var(--color-edge-strong)] transition-colors hover:bg-strip hover:text-ink sm:w-60 sm:px-3.5">${SEARCH_ICON}<span class="hidden sm:inline">Search the docs</span><kbd data-shortcut class="ml-auto hidden rounded-md px-1.5 py-0.5 font-sans text-xs text-ink-3 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.1)] sm:inline">Ctrl K</kbd></button>
    <nav aria-label="Mergelight" class="hidden items-center gap-6 pl-3 text-sm text-ink-3 md:flex">
      ${p.section.href === '/docs/' ? '' : '<a href="/docs/" class="transition-colors hover:text-ink">Docs</a>\n      '}<a href="/setup/" class="transition-colors hover:text-ink">Set up</a>
      <a href="${REPO}" class="flex items-center gap-1.5 transition-colors hover:text-ink">${GITHUB_ICON}GitHub</a>
    </nav>
    <button type="button" data-menu aria-expanded="false" aria-controls="docs-menu" class="flex h-9 items-center rounded-[8px] px-3 text-sm text-ink-3 shadow-[inset_0_0_0_1px_var(--color-edge-strong)] transition-colors hover:bg-strip hover:text-ink lg:hidden">Menu</button>
  </div>
  <nav id="docs-menu" aria-label="${esc(p.section.label)}" hidden class="max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-line px-3 py-4 sm:px-6 lg:hidden">${p.phoneMenu}
    <ul class="mt-4 space-y-0.5 border-t border-line pt-4 text-sm md:hidden"><li><a href="/setup/" class="${MENU_LINK}">Set up</a></li><li><a href="${REPO}" class="${MENU_LINK}">GitHub</a></li></ul>
  </nav>
</header>
${p.content}
<footer class="border-t border-line py-10 text-sm text-ink-4">
  <div class="mx-auto flex w-full max-w-7xl flex-col items-center justify-between gap-4 px-5 sm:flex-row sm:px-8">
    <div class="flex items-center gap-2.5"><img src="/logo.png" alt="" width="20" height="20" class="size-5 rounded-[5px]"><span>&copy; 2026 Mergelight</span></div>
    <div class="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">${footer.map((l) => `<a href="${l.href}" class="transition-colors hover:text-ink">${esc(l.label)}</a>`).join('')}<a href="mailto:${EMAIL}" class="transition-colors hover:text-ink">${EMAIL}</a></div>
  </div>
</footer>
<dialog id="docs-search" aria-label="Search the docs" class="mx-auto mb-auto mt-[12vh] w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-[14px] menu-rim text-ink-3 backdrop:bg-black/60 backdrop:backdrop-blur-sm">
  <div class="flex items-center gap-3 border-b border-line px-4 text-ink-3">${SEARCH_ICON}<input type="search" data-search-input placeholder="Search the docs" aria-label="Search the docs" autocomplete="off" spellcheck="false" class="h-14 min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3 [&::-webkit-search-cancel-button]:hidden"><kbd class="rounded-md px-1.5 py-0.5 font-sans text-xs shadow-[inset_0_0_0_1px_rgb(255_255_255/0.1)]">Esc</kbd></div>
  <div data-search-results role="listbox" aria-label="Results" class="max-h-[60vh] overflow-y-auto p-2 empty:hidden"></div>
</dialog>
<script type="module" src="/src/docs/main.ts"></script>
</body>
</html>
`;
}
