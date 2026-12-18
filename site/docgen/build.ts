// Builds the docs pages at /docs/ from the Markdown files in the repository's docs/ folder, and the articles at /blog/
// and /vs/ from site/content/ (see content.ts). Each page is finished HTML before the browser runs anything, so search
// engines and AI tools read the whole text. The pages are written to site/docs/, site/blog/ and site/vs/ (ignored by
// git) and Vite builds them like the site's other pages. Each page also gets a plain Markdown copy next to it
// (/docs/<page>.md), /llms.txt lists them for AI tools, and /llms-full.txt holds all of them in one file.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { EXTRA, GROUPS, REPO, SITE, descriptionFor, groupFor, labelFor, ordered, pageHref, rawMarkdown, slugFor } from './pages.ts';
import type { Group } from './pages.ts';
import { esc, render } from './markdown.ts';
import type { Heading } from './markdown.ts';
import { COLLECTIONS, articlePage, cardFor, contentLinks, indexPage, llmsSections, loadContent, markdownPathOf, ogPathOf, sitemapEntries } from './content.ts';
import type { Content } from './content.ts';
import { MENU_LINK, MENU_LINK_HERE, outline, shell } from './shell.ts';
import type { Link } from './shell.ts';
import { ogImage } from './og.ts';
import { SUMMARY, breadcrumbs, techArticle } from './schema.ts';

export type Doc = { file: string; slug: string; group: Group; title: string; label: string; description: string; html: string; toc: Heading[]; raw: string };

/** Reads every Markdown file in `dir` and turns each into a page's article, menu name, outline and plain copy. */
export async function renderDocs(dir: string): Promise<Doc[]> {
  const files = ordered(readdirSync(dir).filter((f) => f.endsWith('.md')));
  return Promise.all(
    files.map(async (file) => {
      const source = readFileSync(join(dir, file), 'utf8');
      const r = await render(source, (href) => pageHref(href, files));
      const title = r.title || slugFor(file);
      return {
        file,
        slug: slugFor(file),
        group: groupFor(file),
        title,
        label: labelFor(file, title),
        description: descriptionFor(file, r.firstParagraph),
        html: r.html,
        toc: r.toc,
        raw: rawMarkdown(source, files),
      };
    }),
  );
}

/** The menu of every docs page, in its groups, with the open one marked. */
function menu(docs: Doc[], current: string): string {
  const item = (href: string, label: string, here: boolean) =>
    `<li><a href="${href}"${here ? ' aria-current="page"' : ''} class="${
      here ? MENU_LINK_HERE : MENU_LINK
    }">${esc(label)}</a></li>`;
  const groups = GROUPS.map((group) => {
    const items = [
      ...docs.filter((d) => d.group === group).map((d) => item(`/docs/${d.slug}/`, d.label, current === d.slug)),
      ...(EXTRA[group] ?? []).map((l) => item(l.href, l.label, false)),
    ];
    return items.length ? `<p class="mb-1.5 mt-6 px-3 font-mono text-[11px] uppercase tracking-[0.1em] text-ink-4">${esc(group)}</p><ul class="space-y-0.5">${items.join('')}</ul>` : '';
  });
  return `<div class="text-sm"><ul class="space-y-0.5">${item('/docs/', 'Overview', current === '')}</ul>${groups.join('')}</div>`;
}

/** The docs layout: the menu on the left, the article, and "On this page" on the right. */
function page({ title, description, path, docs, current, body, toc = [], markdownCopy, footerLinks, jsonLd }: { title: string; description: string; path: string; docs: Doc[]; current: string; body: string; toc?: Heading[]; markdownCopy?: string; footerLinks: Link[]; jsonLd?: Record<string, unknown>[] }): string {
  const content = `<div class="mx-auto flex w-full max-w-7xl gap-10 px-5 sm:px-8">
  <aside class="hidden w-56 shrink-0 lg:block"><nav aria-label="Docs" class="sticky top-16 max-h-[calc(100dvh-4rem)] overflow-y-auto py-12">${menu(docs, current)}</nav></aside>
  <main class="min-w-0 flex-1 pb-24 pt-10 sm:pt-14">
${body}
  </main>
${outline(toc)}
</div>`;
  return shell({ title, description, path, section: { href: '/docs/', label: 'Docs' }, content, phoneMenu: menu(docs, current), footerLinks, markdownCopy, jsonLd });
}

function docPage(doc: Doc, docs: Doc[], footerLinks: Link[]): string {
  const i = docs.indexOf(doc);
  const before = docs[i - 1];
  const after = docs[i + 1];
  const card = (d: Doc, side: 'Previous' | 'Next') =>
    `<a href="/docs/${d.slug}/" class="${
      side === 'Next' ? 'sm:col-start-2 sm:text-right' : ''
    } rounded-[14px] bg-shell p-4 hairline transition-colors hover:bg-strip"><span class="block font-mono text-[11px] uppercase tracking-[0.1em] text-ink-4">${side}</span><span class="mt-1 block font-medium text-ink">${esc(d.label)}</span></a>`;
  const body = `    <article class="doc mx-auto max-w-3xl" data-pagefind-body>
${doc.html}    </article>
    <div class="mx-auto mt-16 flex max-w-3xl flex-wrap gap-x-6 gap-y-2 border-t border-line pt-6 text-sm text-ink-4">
      <a href="${REPO}/blob/main/docs/${doc.file}" class="transition-colors hover:text-ink">Edit this page on GitHub</a>
      <a href="/docs/${doc.slug}.md" class="transition-colors hover:text-ink">View as Markdown</a>
    </div>
    ${before || after ? `<nav aria-label="More docs" class="mx-auto mt-8 grid max-w-3xl gap-3 sm:grid-cols-2">${before ? card(before, 'Previous') : ''}${after ? card(after, 'Next') : ''}</nav>` : ''}`;
  return page({
    title: `${doc.title} · Mergelight docs`,
    description: doc.description,
    path: `/docs/${doc.slug}/`,
    docs,
    current: doc.slug,
    body,
    toc: doc.toc,
    markdownCopy: `/docs/${doc.slug}.md`,
    footerLinks,
    jsonLd: [
      techArticle({ title: doc.title, description: doc.description, path: `/docs/${doc.slug}/` }),
      breadcrumbs([
        { name: 'Mergelight', path: '/' },
        { name: 'Docs', path: '/docs/' },
        { name: doc.label, path: `/docs/${doc.slug}/` },
      ]),
    ],
  });
}

const INTRO = 'What Mergelight is, how to set it up, what each review does, how your team shapes what it reports, and how your code and data stay safe.';

function overviewPage(docs: Doc[], footerLinks: Link[]): string {
  const card = (d: Doc) =>
    `<a href="/docs/${d.slug}/" class="rounded-[14px] bg-shell p-5 hairline transition-colors hover:bg-strip"><span class="block font-medium text-ink">${esc(d.label)}</span><span class="mt-2 block text-sm leading-relaxed text-ink-3">${esc(d.description)}</span></a>`;
  const sections = GROUPS.map((group) => {
    const inGroup = docs.filter((d) => d.group === group);
    if (!inGroup.length) return '';
    return `      <h2 class="mt-12 font-mono text-[11px] uppercase tracking-[0.1em] text-ink-4">${esc(group)}</h2>
      <div class="mt-3 grid gap-3 sm:grid-cols-2">${inGroup.map(card).join('')}</div>`;
  }).join('\n');
  const start = docs.find((d) => d.slug === 'quickstart');
  const body = `    <div class="mx-auto max-w-3xl">
      <h1 class="text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-4xl">Mergelight docs</h1>
      <p class="mt-5 text-lg leading-relaxed">${INTRO}</p>
      ${
        start
          ? `<a href="/docs/${start.slug}/" class="mt-8 inline-flex h-10 items-center rounded-[8px] bg-action px-4 text-[15px] font-medium text-action-ink highlight transition-colors hover:bg-action-hover">Get started</a>`
          : `<a href="/setup/" class="mt-8 inline-flex h-10 items-center rounded-[8px] bg-action px-4 text-[15px] font-medium text-action-ink highlight transition-colors hover:bg-action-hover">Set up Mergelight</a>`
      }
${sections}
      <p class="mt-12 text-sm text-ink-4">Every page is also plain Markdown for your AI tools: add .md to its address, or start from <a href="/llms.txt" class="text-ink-3 underline decoration-ink-4/50 underline-offset-4 hover:decoration-ink">llms.txt</a>.</p>
    </div>`;
  return page({ title: 'Docs · Mergelight', description: INTRO, path: '/docs/', docs, current: '', body, footerLinks, jsonLd: [
      breadcrumbs([
        { name: 'Mergelight', path: '/' },
        { name: 'Docs', path: '/docs/' },
      ]),
    ],
  });
}

const EMPTY: Content = { blog: [], vs: [] };

/**
 * The list of pages for AI tools, as llmstxt.org describes it: a title, a summary, then a link to each page's Markdown.
 * The Blog and Comparisons sections only show when they have a page.
 */
export function llmsTxt(docs: Doc[], content: Content = EMPTY): string {
  const lines = docs.map((d) => `- [${d.title}](${SITE}/docs/${d.slug}.md): ${d.description}`);
  const more = llmsSections(content);
  return `# Mergelight

> ${SUMMARY}

Mergelight runs as a GitHub Action in your own repository. Your runner sends the code it reads to the AI providers you connect, and Mergelight never receives your source code or AI credentials. The Action is free. Paid plans are priced per developer per month, before tax; the landing page lists what each plan adds.

- [Mergelight](${SITE}/): what it does, plans and prices, and common questions
- [Set up Mergelight](${SITE}/setup/): turn it on for a GitHub repository in the browser
- [All docs in one file](${SITE}/llms-full.txt): every page below as one Markdown file

## Docs

${lines.join('\n')}
${more ? `\n${more}` : ''}`;
}

/**
 * Every docs page's Markdown in one file, in the menu's order, for AI tools that read a whole site at once, then each
 * blog post and comparison when there are any.
 */
export function llmsFullTxt(docs: Doc[], content: Content = EMPTY): string {
  const pages = [
    ...docs.map((d) => ({ url: `${SITE}/docs/${d.slug}/`, raw: d.raw })),
    ...COLLECTIONS.flatMap((c) => content[c].map((a) => ({ url: `${SITE}/${c}/${a.slug}/`, raw: a.raw }))),
  ].map((p) => `<!-- Source: ${p.url} -->\n\n${p.raw.trim()}\n`);
  return `# Mergelight docs\n\n> ${SUMMARY}\n\n${pages.join('\n---\n\n')}`;
}

/** XML sitemap covering the public landing, setup, legal and docs pages, and each blog and comparison page with the day it last changed. */
export function sitemapXml(docs: Doc[], content: Content = EMPTY): string {
  const paths = ['/', '/setup/', '/docs/', ...docs.map((d) => `/docs/${d.slug}/`), '/privacy/', '/terms/', '/refunds/'].map((path) => ({ path, lastmod: '' }));
  const urls = [...paths, ...sitemapEntries(content)].map((u) => `  <url><loc>${SITE}${u.path}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** Where each generated page's folder goes, under the site's folder. Each is emptied first and ignored by git. */
const OUT_DIRS = ['docs', ...COLLECTIONS];

/**
 * Writes the docs (overview and one page per doc) to `<root>/docs/`, and each collection that has pages to
 * `<root>/<collection>/` (its index and one page per article), after removing what an earlier run wrote there.
 * Returns them as Vite's build inputs. `root` is the site's folder; the docs are read from the folder next to it.
 * With `onContentError` (the dev server), an article that breaks the content rules is reported there and the site is
 * built without the blog and comparisons, so a half-written draft never stops local work. Without it (the production
 * build), the error stops the build.
 */
export async function writePages(root: string, { onContentError }: { onContentError?: (error: Error) => void } = {}): Promise<Record<string, string>> {
  const docs = await renderDocs(join(root, '..', 'docs'));
  let content: Content;
  try {
    content = await loadContent(root);
  } catch (e) {
    if (!onContentError) throw e;
    onContentError(e as Error);
    content = EMPTY;
  }
  const footer = contentLinks(content);
  for (const dir of OUT_DIRS) rmSync(join(root, dir), { recursive: true, force: true });
  const inputs: Record<string, string> = {};
  const write = (name: string, dir: string, html: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), html);
    inputs[name] = join(dir, 'index.html');
  };
  const out = join(root, 'docs');
  write('docs', out, overviewPage(docs, footer));
  for (const doc of docs) write(`docs-${doc.slug}`, join(out, doc.slug), docPage(doc, docs, footer));
  for (const c of COLLECTIONS) {
    if (!content[c].length) continue;
    write(c, join(root, c), indexPage(c, content));
    for (const a of content[c]) write(`${c}-${a.slug}`, join(root, c, a.slug), articlePage(a, content));
  }
  return inputs;
}

/**
 * Adds the plain Markdown copies, the articles' social cards, llms.txt and the sitemap to the build, and rebuilds the
 * pages when a doc or an article changes during `npm run dev`.
 */
export function docsPlugin(root: string): Plugin {
  const dir = join(root, '..', 'docs');
  const contentDir = join(root, 'content');
  return {
    name: 'mergelight-docs',
    configureServer(server) {
      server.watcher.add([dir, contentDir]);
      const rebuild = async (file: string) => {
        if (!(file.startsWith(dir) || file.startsWith(contentDir)) || !file.endsWith('.md')) return;
        // A half-written draft breaks the content rules. In dev that shows as an error and the server keeps running;
        // the production build stays strict and stops.
        let failed = false;
        try {
          await writePages(root, {
            onContentError: (e) => {
              failed = true;
              server.config.logger.error(e.message, { timestamp: true });
              server.ws.send({ type: 'error', err: { message: e.message, stack: '' } });
            },
          });
        } catch (e) {
          // A docs file can't break the rules, but a read error here must not stop the server either.
          server.config.logger.error((e as Error).message, { timestamp: true });
          return;
        }
        if (!failed) server.ws.send({ type: 'full-reload' });
      };
      server.watcher.on('change', rebuild);
      server.watcher.on('add', rebuild);
      server.watcher.on('unlink', rebuild);
    },
    async generateBundle() {
      const docs = await renderDocs(dir);
      const content = await loadContent(root);
      for (const doc of docs) this.emitFile({ type: 'asset', fileName: `docs/${doc.slug}.md`, source: doc.raw });
      for (const c of COLLECTIONS)
        for (const a of content[c]) {
          this.emitFile({ type: 'asset', fileName: markdownPathOf(a).slice(1), source: a.raw });
          this.emitFile({ type: 'asset', fileName: ogPathOf(a).slice(1), source: await ogImage(root, cardFor(a)) });
        }
      this.emitFile({ type: 'asset', fileName: 'llms.txt', source: llmsTxt(docs, content) });
      this.emitFile({ type: 'asset', fileName: 'llms-full.txt', source: llmsFullTxt(docs, content) });
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemapXml(docs, content) });
    },
  };
}
