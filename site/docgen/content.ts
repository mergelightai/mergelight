// The articles at /blog/ and the comparisons at /vs/, made from the Markdown files in site/content/blog/ and
// site/content/vs/. Each file starts with YAML frontmatter, which is checked strictly: a bad file stops the build.
// A collection with no files makes no pages and no links, so the site only shows Blog or Comparisons once it has one.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import markdownIt from 'markdown-it';
import { parse as parseYaml } from 'yaml';
import { SITE } from './pages.ts';
import { esc, render } from './markdown.ts';
import type { Heading } from './markdown.ts';
import { MENU_LINK, MENU_LINK_HERE, outline, shell } from './shell.ts';
import type { Link } from './shell.ts';
import { breadcrumbs as trail } from './schema.ts';

export const COLLECTIONS = ['blog', 'vs'] as const;
export type Collection = (typeof COLLECTIONS)[number];

/** How each collection reads on the site. */
export const META: Record<Collection, { name: string; all: string; heading: string; intro: string; schema: 'BlogPosting' | 'Article' }> = {
  blog: {
    name: 'Blog',
    all: 'All posts',
    heading: 'Mergelight blog',
    intro: 'Notes on AI code review: how Mergelight reviews pull requests, what we learned building it, and how teams use it.',
    schema: 'BlogPosting',
  },
  vs: {
    name: 'Comparisons',
    all: 'All comparisons',
    heading: 'Mergelight compared',
    intro: 'How Mergelight compares with other AI code review tools, checked against their public pages, with every source listed.',
    schema: 'Article',
  },
};

export const LIMITS = { title: 60, descriptionMin: 140, descriptionMax: 160 } as const;

export type Source = { label: string; url: string };
export type Frontmatter = {
  title: string;
  description: string;
  date: string;
  updated: string;
  competitor?: string;
  competitorUrl?: string;
  checkedAt?: string;
  sources?: Source[];
};
export type Article = Frontmatter & { collection: Collection; file: string; slug: string; html: string; toc: Heading[]; raw: string };

const SHARED_KEYS = ['title', 'description', 'date', 'updated'];
const VS_KEYS = ['competitor', 'competitorUrl', 'checkedAt', 'sources'];
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Splits a file into its YAML frontmatter and its Markdown body. A file without frontmatter has none. */
export function splitFrontmatter(source: string): { data: unknown; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source);
  if (!match) return { data: undefined, body: source };
  return { data: parseYaml(match[1]), body: source.slice(match[0].length) };
}

/** A date as YYYY-MM-DD. YAML may hand back a Date for an unquoted date, so both forms are accepted. */
function day(value: unknown): string | null {
  const text = value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString().slice(0, 10) : typeof value === 'string' ? value : null;
  if (!text || !DATE.test(text)) return null;
  return Number.isNaN(Date.parse(`${text}T00:00:00Z`)) || new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) !== text ? null : text;
}

function isUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

// A parser for the checks only: it reads the body the way the page renders it.
const parser = markdownIt({ html: false });

/**
 * What the body shows a reader, read by the Markdown parser so code (fenced at any length, indented, or inline) is left
 * out exactly as the page renders it, and how many top-level headings it has (# , underlined or indented).
 */
function readBody(body: string): { prose: string; h1Count: number } {
  const tokens = parser.parse(body, {});
  const prose = tokens
    .flatMap((t) => (t.type === 'inline' ? (t.children ?? []) : []))
    .filter((c) => c.type === 'text')
    .map((c) => c.content)
    .join('\n');
  return { prose, h1Count: tokens.filter((t) => t.type === 'heading_open' && t.tag === 'h1').length };
}

/**
 * Checks one file's frontmatter and body against the house rules and returns the frontmatter, or throws one error
 * that lists every problem in the file.
 */
export function validate(collection: Collection, file: string, data: unknown, body: string): Frontmatter {
  const problems: string[] = [];
  const fm = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  if (data === undefined) problems.push('it has no frontmatter (a --- block at the top)');
  const slug = file.replace(/\.md$/, '');
  if (!SLUG.test(slug)) problems.push(`its name "${slug}" must be lower case words joined by dashes`);

  const allowed = collection === 'vs' ? [...SHARED_KEYS, ...VS_KEYS] : SHARED_KEYS;
  for (const key of Object.keys(fm)) if (!allowed.includes(key)) problems.push(`"${key}" is not a field a ${collection} page has`);

  const title = typeof fm.title === 'string' ? fm.title.trim() : '';
  if (!title) problems.push('title is missing');
  else if (title.length > LIMITS.title) problems.push(`title is ${title.length} characters, at most ${LIMITS.title}`);

  const description = typeof fm.description === 'string' ? fm.description.trim().replace(/\s+/g, ' ') : '';
  if (!description) problems.push('description is missing');
  else if (description.length < LIMITS.descriptionMin || description.length > LIMITS.descriptionMax)
    problems.push(`description is ${description.length} characters, it must be ${LIMITS.descriptionMin} to ${LIMITS.descriptionMax}`);

  const date = day(fm.date);
  if (!date) problems.push('date is missing or not a YYYY-MM-DD date');
  const updated = fm.updated === undefined ? date : day(fm.updated);
  if (fm.updated !== undefined && !updated) problems.push('updated is not a YYYY-MM-DD date');
  if (date && updated && updated < date) problems.push('updated is before date');

  const result: Frontmatter = { title, description, date: date ?? '', updated: updated ?? date ?? '' };

  if (collection === 'vs') {
    const competitor = typeof fm.competitor === 'string' ? fm.competitor.trim() : '';
    if (!competitor) problems.push('competitor is missing');
    if (!isUrl(fm.competitorUrl)) problems.push('competitorUrl is missing or not an https address');
    const checkedAt = day(fm.checkedAt);
    if (!checkedAt) problems.push('checkedAt is missing or not a YYYY-MM-DD date');
    const sources: Source[] = [];
    if (!Array.isArray(fm.sources) || !fm.sources.length) problems.push('sources is missing: list at least one address the comparison was checked against');
    else
      fm.sources.forEach((s, i) => {
        if (isUrl(s)) sources.push({ label: new URL(s).hostname.replace(/^www\./, '') + new URL(s).pathname.replace(/\/$/, ''), url: s });
        else if (s && typeof s === 'object' && isUrl((s as Source).url) && typeof (s as Source).label === 'string' && (s as Source).label.trim())
          sources.push({ label: (s as Source).label.trim(), url: (s as Source).url });
        else problems.push(`sources item ${i + 1} must be an https address, or a label and a url`);
      });
    Object.assign(result, { competitor, competitorUrl: fm.competitorUrl, checkedAt: checkedAt ?? '', sources });
  }

  // Everything a reader sees: for /vs/ also the competitor's name and the source labels.
  const shown = [title, description, typeof fm.competitor === 'string' ? fm.competitor : '', ...(result.sources ?? []).map((s) => s.label)];
  const read = readBody(body);
  const text = `${shown.join('\n')}\n${read.prose}`;
  if (/[—–]/.test(text)) problems.push('it has a long dash (— or –); use a comma, a colon or a full stop');
  if (/coachway/i.test(`${text}\n${body}`)) problems.push('it mentions Coachway');
  if (read.h1Count) problems.push('the body has a top-level heading; the title comes from the frontmatter, so start sections at ##');

  if (problems.length) throw new Error(`content/${collection}/${file}:\n  - ${problems.join('\n  - ')}`);
  return result;
}

/**
 * A link to another article's Markdown file, like `other-post.md#a-section` or `../vs/other-tool.md`, as that
 * article's page path. `contentDir` is site/content/. Any other link stays as it is.
 */
export function articleHref(href: string, collection: Collection, contentDir: string): string {
  const m = /^(?:\.\/)?(?:\.\.\/(blog|vs)\/)?([a-z0-9]+(?:-[a-z0-9]+)*)\.md(#.*)?$/.exec(href);
  if (!m) return href;
  const target = (m[1] as Collection | undefined) ?? collection;
  return existsSync(join(contentDir, target, `${m[2]}.md`)) ? `/${target}/${m[2]}/${m[3] ?? ''}` : href;
}

/** The links in an article as they work in the Markdown copy for AI tools: another article or a site path becomes a full address. */
function rawLinks(markdown: string, collection: Collection, contentDir: string): string {
  let fenced = false;
  return markdown
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
      if (fenced) return line;
      return line.replace(/\]\(([^)\s]+)\)/g, (all, href: string) => {
        const path = articleHref(href, collection, contentDir);
        return path.startsWith('/') ? `](${SITE}${path})` : all;
      });
    })
    .join('\n');
}

/** The Markdown copy at /<collection>/<slug>.md: the title, the summary and dates, the body, and for /vs/ the sources. */
function rawCopy(article: Omit<Article, 'raw' | 'html' | 'toc'>, body: string, contentDir: string): string {
  const lines = [`# ${article.title}`, '', `> ${article.description}`, '', `Published ${article.date}${article.updated !== article.date ? `, updated ${article.updated}` : ''} by Mergelight.`];
  if (article.collection === 'vs') lines.push('', `Checked against ${article.competitor} (${article.competitorUrl}) on ${article.checkedAt}.`);
  lines.push('', rawLinks(body, article.collection, contentDir).trim());
  if (article.sources?.length) lines.push('', '## Sources', '', ...article.sources.map((s) => `- [${s.label}](${s.url})`));
  return `${lines.join('\n')}\n`;
}

/** Reads every article in `dir`, newest first. A missing folder is an empty collection. README files and files starting with _ are skipped. */
export async function renderCollection(dir: string, collection: Collection): Promise<Article[]> {
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith('.md') && !f.startsWith('_') && !/^readme\.md$/i.test(f));
  const problems: string[] = [];
  const articles: Article[] = [];
  for (const file of files) {
    let fm: Frontmatter;
    let body: string;
    try {
      const split = splitFrontmatter(readFileSync(join(dir, file), 'utf8'));
      body = split.body;
      fm = validate(collection, file, split.data, body);
    } catch (e) {
      const message = (e as Error).message;
      // A YAML error names a line in the frontmatter, not the file; say which file it is.
      problems.push(message.startsWith(`content/${collection}/`) ? message : `content/${collection}/${file}:\n  - the frontmatter is not valid YAML (a value with ": " in it needs quotes): ${message.split('\n')[0]}`);
      continue;
    }
    const slug = file.replace(/\.md$/, '');
    const contentDir = join(dir, '..');
    const { html, toc } = await render(body, (href) => articleHref(href, collection, contentDir));
    // A Sources heading on a comparison: the page already makes its Sources section from the frontmatter.
    const late: string[] = [];
    if (collection === 'vs' && toc.some((h) => h.id === 'sources')) late.push('the body has a Sources heading; the page makes its Sources section from the frontmatter sources');
    if (late.length) {
      problems.push(`content/${collection}/${file}:\n  - ${late.join('\n  - ')}`);
      continue;
    }
    const base = { ...fm, collection, file, slug };
    articles.push({ ...base, html, toc, raw: rawCopy(base, body, contentDir) });
  }
  if (problems.length) throw new Error(`Some ${collection} pages break the content rules:\n${problems.join('\n')}`);
  return articles.sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
}

export type Content = Record<Collection, Article[]>;

/** Both collections, read from `<root>/content/`. */
export async function loadContent(root: string): Promise<Content> {
  const entries = await Promise.all(COLLECTIONS.map(async (c) => [c, await renderCollection(join(root, 'content', c), c)] as const));
  return Object.fromEntries(entries) as Content;
}

/** The footer links to the collections that have at least one page, so an empty one is never linked. */
export function contentLinks(content: Content): Link[] {
  return COLLECTIONS.filter((c) => content[c].length).map((c) => ({ href: `/${c}/`, label: META[c].name }));
}

/** What the article's social card says: what kind of page it is, its title, and where it lives. */
export function cardFor(a: Article): { kicker: string; title: string; footer: string } {
  return { kicker: a.collection === 'vs' ? 'Comparison' : META.blog.name, title: a.title, footer: `mergelight.dev/${a.collection}` };
}

export const pathOf = (a: Article) => `/${a.collection}/${a.slug}/`;
export const ogPathOf = (a: Article) => `/og/${a.collection}/${a.slug}.png`;
export const markdownPathOf = (a: Article) => `/${a.collection}/${a.slug}.md`;

// The same Organization node schema.ts gives the landing page, by its @id.
const ORG = { '@type': 'Organization', '@id': `${SITE}/#organization`, name: 'Mergelight', url: `${SITE}/` };

function breadcrumbs(items: Link[]): Record<string, unknown> {
  return trail(items.map((l) => ({ name: l.label, path: l.href })));
}

/** The structured data an article page carries: a BlogPosting or Article, and its breadcrumbs. */
export function articleJsonLd(a: Article): Record<string, unknown>[] {
  const url = `${SITE}${pathOf(a)}`;
  const main: Record<string, unknown> = {
    '@type': META[a.collection].schema,
    headline: a.title,
    description: a.description,
    datePublished: a.date,
    dateModified: a.updated,
    author: ORG,
    publisher: ORG,
    image: `${SITE}${ogPathOf(a)}`,
    url,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    inLanguage: 'en',
  };
  if (a.collection === 'vs') {
    main.about = [{ '@type': 'SoftwareApplication', name: 'Mergelight', url: `${SITE}/`, applicationCategory: 'DeveloperApplication' }];
    main.mentions = [{ '@type': 'SoftwareApplication', name: a.competitor, url: a.competitorUrl, applicationCategory: 'DeveloperApplication' }];
    main.citation = a.sources?.map((s) => s.url);
  }
  return [main, breadcrumbs([{ href: '/', label: 'Mergelight' }, { href: `/${a.collection}/`, label: META[a.collection].name }, { href: pathOf(a), label: a.title }])];
}

const DATE_FORMAT = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
const shown = (d: string) => DATE_FORMAT.format(new Date(`${d}T00:00:00Z`));
const time = (d: string) => `<time datetime="${d}">${shown(d)}</time>`;

/** The phone menu on article pages: the collections that have pages, then the docs. */
function phoneMenu(content: Content, current: Collection): string {
  const items = [{ href: '/docs/', label: 'Docs' }, ...contentLinks(content)]
    .map((l) => `<li><a href="${l.href}"${l.href === `/${current}/` ? ' aria-current="page"' : ''} class="${l.href === `/${current}/` ? MENU_LINK_HERE : MENU_LINK}">${esc(l.label)}</a></li>`)
    .join('');
  return `<ul class="space-y-0.5 text-sm">${items}</ul>`;
}

function crumbs(items: Link[]): string {
  const parts = items.map((l, i) =>
    i === items.length - 1
      ? `<li aria-current="page" class="truncate text-ink-3">${esc(l.label)}</li>`
      : `<li class="shrink-0"><a href="${l.href}" class="transition-colors hover:text-ink">${esc(l.label)}</a></li><li aria-hidden="true" class="shrink-0">/</li>`,
  );
  return `<nav aria-label="Breadcrumb"><ol class="flex min-w-0 items-center gap-2 text-sm text-ink-4">${parts.join('')}</ol></nav>`;
}

/** The article layout: no docs menu; breadcrumbs, the title, a date line, the article, and the outline beside it. */
function layout(body: string, toc: Heading[]): string {
  return `<div class="mx-auto flex w-full max-w-7xl justify-center gap-10 px-5 sm:px-8">
  <main class="min-w-0 flex-1 pb-24 pt-10 sm:pt-14">
${body}
  </main>
${outline(toc)}
</div>`;
}

export function articlePage(a: Article, content: Content): string {
  const meta = META[a.collection];
  const dates = `Published ${time(a.date)}${a.updated !== a.date ? ` · Updated ${time(a.updated)}` : ''} · By Mergelight`;
  const checked =
    a.collection === 'vs'
      ? `<p class="mt-2 text-sm text-ink-4">Checked against <a href="${esc(a.competitorUrl ?? '')}" rel="nofollow noopener" class="text-ink-3 underline decoration-ink-4/50 underline-offset-4 hover:decoration-ink">${esc(a.competitor ?? '')}</a>'s public pages on ${time(a.checkedAt ?? '')}.</p>`
      : '';
  const sources = a.sources?.length
    ? `<section aria-labelledby="sources" class="doc mx-auto mt-12 max-w-3xl border-t border-line pt-8"><h2 id="sources">Sources</h2><ul>${a.sources
        .map((s) => `<li><a href="${esc(s.url)}" rel="nofollow noopener">${esc(s.label)}</a></li>`)
        .join('')}</ul></section>`
    : '';
  const body = `    <div class="mx-auto max-w-3xl">
      ${crumbs([{ href: '/', label: 'Mergelight' }, { href: `/${a.collection}/`, label: meta.name }, { href: pathOf(a), label: a.title }])}
      <h1 class="mt-6 text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-4xl">${esc(a.title)}</h1>
      <p class="mt-4 text-lg leading-relaxed">${esc(a.description)}</p>
      <p class="mt-5 text-sm text-ink-4">${dates}</p>
      ${checked}
    </div>
    <article class="doc mx-auto mt-10 max-w-3xl">
${a.html}    </article>
    ${sources}
    <div class="mx-auto mt-16 flex max-w-3xl flex-wrap gap-x-6 gap-y-2 border-t border-line pt-6 text-sm text-ink-4">
      <a href="/${a.collection}/" class="transition-colors hover:text-ink">${meta.all}</a>
      <a href="${markdownPathOf(a)}" class="transition-colors hover:text-ink">View as Markdown</a>
    </div>`;
  return shell({
    // A title that already names Mergelight, like "Mergelight vs X", doesn't get it twice.
    title: /mergelight/i.test(a.title) ? a.title : `${a.title} · Mergelight`,
    description: a.description,
    path: pathOf(a),
    section: { href: `/${a.collection}/`, label: meta.name },
    content: layout(body, a.sources?.length ? [...a.toc, { level: 2, id: 'sources', text: 'Sources' }] : a.toc),
    phoneMenu: phoneMenu(content, a.collection),
    footerLinks: contentLinks(content),
    markdownCopy: markdownPathOf(a),
    ogImage: ogPathOf(a),
    article: { published: a.date, modified: a.updated },
    jsonLd: articleJsonLd(a),
  });
}

/** The index at /blog/ or /vs/: every page in the collection, newest first. */
export function indexPage(collection: Collection, content: Content): string {
  const meta = META[collection];
  const articles = content[collection];
  const card = (a: Article) =>
    `<a href="${pathOf(a)}" class="block rounded-[14px] bg-shell p-5 hairline transition-colors hover:bg-strip"><span class="block font-mono text-[11px] uppercase tracking-[0.1em] text-ink-4">${time(a.date)}</span><span class="mt-2 block font-medium text-ink">${esc(a.title)}</span><span class="mt-2 block text-sm leading-relaxed text-ink-3">${esc(a.description)}</span></a>`;
  const body = `    <div class="mx-auto max-w-3xl">
      ${crumbs([{ href: '/', label: 'Mergelight' }, { href: `/${collection}/`, label: meta.name }])}
      <h1 class="mt-6 text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-4xl">${esc(meta.heading)}</h1>
      <p class="mt-5 text-lg leading-relaxed">${esc(meta.intro)}</p>
      <div class="mt-10 grid gap-3">${articles.map(card).join('')}</div>
    </div>`;
  const url = `${SITE}/${collection}/`;
  return shell({
    title: `${meta.name} · Mergelight`,
    description: meta.intro,
    path: `/${collection}/`,
    section: { href: `/${collection}/`, label: meta.name },
    content: layout(body, []),
    phoneMenu: phoneMenu(content, collection),
    footerLinks: contentLinks(content),
    jsonLd: [
      {
            '@type': collection === 'blog' ? 'Blog' : 'CollectionPage',
        name: meta.heading,
        description: meta.intro,
        url,
        publisher: ORG,
        hasPart: articles.map((a) => ({ '@type': meta.schema, headline: a.title, url: `${SITE}${pathOf(a)}`, datePublished: a.date, dateModified: a.updated })),
      },
      breadcrumbs([{ href: '/', label: 'Mergelight' }, { href: `/${collection}/`, label: meta.name }]),
    ],
  });
}

/** The llms.txt sections for the collections that have pages: each page's Markdown copy, with its description. */
export function llmsSections(content: Content): string {
  return COLLECTIONS.filter((c) => content[c].length)
    .map((c) => `## ${META[c].name}\n\n${content[c].map((a) => `- [${a.title}](${SITE}${markdownPathOf(a)}): ${a.description}`).join('\n')}\n`)
    .join('\n');
}

/** The sitemap entries for the collections: each index, then each page, with the date it last changed. */
export function sitemapEntries(content: Content): { path: string; lastmod: string }[] {
  return COLLECTIONS.filter((c) => content[c].length).flatMap((c) => [
    { path: `/${c}/`, lastmod: content[c].map((a) => a.updated).sort().at(-1) ?? '' },
    ...content[c].map((a) => ({ path: pathOf(a), lastmod: a.updated })),
  ]);
}
