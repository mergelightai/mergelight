// The Markdown renderer every generated page shares: the docs at /docs/ and the articles at /blog/ and /vs/.
// Code is colored at build time with Shiki, raw HTML shows as text, and each heading gets the id GitHub gives it.
import markdownIt from 'markdown-it';
import type { MarkdownIt, Token } from 'markdown-it';
import { createHighlighter } from 'shiki';
import { headingId, shorten } from './pages.ts';

export type Heading = { level: 2 | 3; id: string; text: string };

/** What one Markdown file gives a page: its HTML, its first # title, its outline and its first paragraph, shortened. */
export type Rendered = { html: string; title: string; toc: Heading[]; firstParagraph: string; h1Count: number };

const THEME = 'github-dark-default';
const LANGS = ['bash', 'json', 'markdown', 'yaml', 'typescript', 'javascript'];
const ALIASES: Record<string, string> = { sh: 'bash', shell: 'bash', zsh: 'bash', md: 'markdown', yml: 'yaml', ts: 'typescript', js: 'javascript' };

/** Ids the page shell (shell.ts) uses for its own parts. */
export const RESERVED_IDS = ['docs-search', 'docs-menu'];

let highlighter: ReturnType<typeof createHighlighter> | undefined;
let renderer: Promise<MarkdownIt> | undefined;

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The text a heading or paragraph shows, without its Markdown. */
export function plain(inline: Token | undefined): string {
  return (inline?.children ?? [])
    .filter((c) => c.type === 'text' || c.type === 'code_inline')
    .map((c) => c.content)
    .join('');
}

async function create(): Promise<MarkdownIt> {
  highlighter ??= createHighlighter({ themes: [THEME], langs: LANGS });
  const shiki = await highlighter;
  // Raw HTML in a Markdown file shows as text: the pages only hold what Markdown makes.
  const md = markdownIt({ html: false, linkify: false, typographer: false });
  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx];
    const asked = token.info.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    const lang = ALIASES[asked] ?? asked;
    const code = shiki.codeToHtml(token.content.replace(/\n$/, ''), { lang: LANGS.includes(lang) ? lang : 'text', theme: THEME });
    return `<div class="doc-code"><button type="button" class="doc-copy" data-copy data-pagefind-ignore>Copy</button>${code}</div>\n`;
  };
  // A wide table scrolls on its own, so it never widens the page on a phone. It stays a real <table>.
  md.renderer.rules.table_open = () => '<div class="doc-table"><table>\n';
  md.renderer.rules.table_close = () => '</table></div>\n';
  return md;
}

/** One renderer for the whole build: Shiki's start-up is the slow part. */
export function markdown(): Promise<MarkdownIt> {
  return (renderer ??= create());
}

/**
 * Renders one Markdown file. `href` rewrites each link, for example a link to another doc into its page; headings
 * get GitHub's ids, and the h2 and h3 headings make the outline.
 */
export async function render(source: string, href: (link: string) => string = (l) => l): Promise<Rendered> {
  const md = await markdown();
  const tokens = md.parse(source, {});
  // The page shell's own ids, so a heading like "Docs search" gets docs-search-1 and never shadows the search dialog.
  const seen = new Map<string, number>(RESERVED_IDS.map((id) => [id, 1]));
  const toc: Heading[] = [];
  let title = '';
  let firstParagraph = '';
  let h1Count = 0;
  tokens.forEach((token, i) => {
    if (token.type === 'heading_open') {
      const text = plain(tokens[i + 1]);
      const id = headingId(text, seen);
      token.attrSet('id', id);
      if (token.tag === 'h1') {
        h1Count++;
        title ||= text;
      }
      if (token.tag === 'h2' || token.tag === 'h3') toc.push({ level: token.tag === 'h2' ? 2 : 3, id, text });
    }
    if (token.type === 'paragraph_open' && !firstParagraph) firstParagraph = shorten(plain(tokens[i + 1]));
    for (const child of token.children ?? []) {
      const link = child.type === 'link_open' ? child.attrGet('href') : null;
      if (link) child.attrSet('href', href(String(link)));
    }
  });
  return { html: md.renderer.render(tokens, md.options, {}), title, toc, firstParagraph, h1Count };
}
