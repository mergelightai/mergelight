// The blog posts at /blog/ and the comparisons at /vs/, made from site/content/: the frontmatter rules, the pages,
// their structured data, the Markdown copies, llms.txt, the sitemap and the social cards. The repository ships with no
// articles yet, so this builds a small site in a temporary folder.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { docsPlugin, writePages } from '../../docgen/build.ts';
import { LIMITS, loadContent, renderCollection, splitFrontmatter, validate } from '../../docgen/content.ts';

const SITE_ROOT = new URL('../../', import.meta.url).pathname;
const pad = (text, length) => (text + ' and more words here'.repeat(20)).slice(0, length).replace(/\s$/, 'x');
const DESCRIPTION = pad('How Mergelight reviews a pull request in your own GitHub Actions', 150);

const BLOG = `---
title: How a Mergelight review works
description: ${DESCRIPTION}
date: 2026-12-10
updated: 2026-12-15
---

Mergelight runs in your Actions. See [the docs](/docs/guide/).

## What happens first

The Action starts. Hello <script>alert(1)</script>.

## What you see

| Light | Meaning |
| --- | --- |
| Green | Safe to merge |

\`\`\`bash
echo "a — dash in code is fine"
\`\`\`
`;

const VS = `---
title: Mergelight vs Other Tool
description: "${pad('How Mergelight compares with Other Tool: where it runs', 150)}"
date: 2026-12-12
competitor: Other Tool
competitorUrl: https://example.com/
checkedAt: 2026-12-12
sources:
  - https://example.com/pricing
  - label: Other Tool docs
    url: https://example.com/docs
---

## Where it runs

Mergelight runs in your Actions.
`;

/** A small site: one doc in docs/, and optionally a post and a comparison in site/content/. */
function fixture({ articles = true } = {}) {
  const top = mkdtempSync(join(tmpdir(), 'mergelight-content-'));
  const root = join(top, 'site');
  mkdirSync(join(top, 'docs'), { recursive: true });
  writeFileSync(join(top, 'docs', 'guide.md'), '# Guide\n\nA guide to Mergelight for the tests.\n\n## One\n\nText.\n');
  mkdirSync(join(root, 'public'), { recursive: true });
  for (const f of ['og-image.png', 'logo.png']) copyFileSync(join(SITE_ROOT, 'public', f), join(root, 'public', f));
  if (articles) {
    mkdirSync(join(root, 'content', 'blog'), { recursive: true });
    mkdirSync(join(root, 'content', 'vs'), { recursive: true });
    writeFileSync(join(root, 'content', 'blog', 'how-a-review-works.md'), BLOG);
    writeFileSync(join(root, 'content', 'blog', 'README.md'), 'Notes, not a page.');
    writeFileSync(join(root, 'content', 'vs', 'other-tool.md'), VS);
  }
  return root;
}

const read = (root, path) => readFileSync(join(root, path), 'utf8');
// Each page carries one JSON-LD graph (docgen/schema.ts); this returns its nodes.
const jsonLd = (html) => {
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  assert.equal(scripts.length, 1, 'one JSON-LD script per page');
  assert.equal(scripts[0]['@context'], 'https://schema.org');
  return scripts[0]['@graph'];
};
const problems = (collection, file, source) => {
  const { data, body } = splitFrontmatter(source);
  try {
    validate(collection, file, data, body);
    return '';
  } catch (e) {
    return e.message;
  }
};

test('a good post and a good comparison pass the frontmatter rules', () => {
  assert.equal(problems('blog', 'how-a-review-works.md', BLOG), '');
  assert.equal(problems('vs', 'other-tool.md', VS), '');
  const { data } = splitFrontmatter(BLOG);
  assert.equal(validate('blog', 'x.md', data, '').updated, '2026-12-15');
  const noUpdate = splitFrontmatter(BLOG.replace('updated: 2026-12-15\n', ''));
  assert.equal(validate('blog', 'x.md', noUpdate.data, '').updated, '2026-12-10', 'updated defaults to date');
});

test('the title and description must fit what search engines show', () => {
  assert.match(problems('blog', 'a.md', BLOG.replace('How a Mergelight review works', 'x'.repeat(LIMITS.title + 1))), /title is 61 characters, at most 60/);
  assert.equal(problems('blog', 'a.md', BLOG.replace('How a Mergelight review works', 'x'.repeat(LIMITS.title))), '');
  assert.match(problems('blog', 'a.md', BLOG.replace(DESCRIPTION, DESCRIPTION.slice(0, 139))), /description is 139 characters, it must be 140 to 160/);
  assert.match(problems('blog', 'a.md', BLOG.replace(DESCRIPTION, `${DESCRIPTION}${'x'.repeat(11)}`)), /description is 161 characters/);
  assert.match(problems('blog', 'a.md', BLOG.replace(/^title: .*\n/m, '')), /title is missing/);
});

test('dates must be real days, and updated never before date', () => {
  assert.match(problems('blog', 'a.md', BLOG.replace('date: 2026-12-10', 'date: 2026-02-30')), /date is missing or not a YYYY-MM-DD date/);
  assert.match(problems('blog', 'a.md', BLOG.replace('date: 2026-12-10', 'date: last week')), /date is missing/);
  assert.match(problems('blog', 'a.md', BLOG.replace('updated: 2026-12-15', 'updated: 2026-12-01')), /updated is before date/);
});

test('a comparison needs the competitor, the day it was checked, and its sources', () => {
  const bare = VS.replace(/^competitor: .*\n|^competitorUrl: .*\n|^checkedAt: .*\n/gm, '').replace(/^sources:\n(  .*\n)+/m, '');
  const message = problems('vs', 'other-tool.md', bare);
  for (const field of ['competitor is missing', 'competitorUrl is missing', 'checkedAt is missing', 'sources is missing']) assert.ok(message.includes(field), `${field} in: ${message}`);
  assert.match(problems('vs', 'other-tool.md', VS.replace('  - https://example.com/pricing', '  - not a link')), /sources item 1 must be an https address/);
  assert.match(problems('vs', 'other-tool.md', VS.replace('competitorUrl: https://example.com/', 'competitorUrl: http://example.com/')), /competitorUrl is missing or not an https address/);
  // The comparison fields belong to /vs/ only.
  assert.match(problems('blog', 'a.md', BLOG.replace('date: 2026-12-10', 'date: 2026-12-10\ncompetitor: X')), /"competitor" is not a field a blog page has/);
});

test('the house rules: no long dashes, no # heading in the body, no Coachway, a clean file name', () => {
  assert.match(problems('blog', 'a.md', BLOG.replace('The Action starts.', 'The Action starts — fast.')), /long dash/);
  assert.match(problems('blog', 'a.md', BLOG.replace('How a Mergelight review works', 'How a review works – fast')), /long dash/);
  assert.equal(problems('blog', 'a.md', BLOG), '', 'a dash inside a code block is fine');
  assert.match(problems('blog', 'a.md', BLOG.replace('## What happens first', '# What happens first')), /the body has a top-level heading/);
  assert.match(problems('blog', 'a.md', BLOG.replace('The Action starts.', 'Built at Coachway.')), /mentions Coachway/);
  assert.match(problems('blog', 'Bad_Name.md', BLOG), /its name "Bad_Name" must be lower case words/);
  assert.match(problems('blog', 'a.md', 'No frontmatter here.'), /it has no frontmatter/);
});

test('a broken file stops the build and names the file; a missing folder is an empty collection', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mergelight-bad-'));
  writeFileSync(join(dir, 'bad-yaml.md'), '---\ntitle: a: b\n---\n\nText.\n');
  writeFileSync(join(dir, 'too-short.md'), BLOG.replace(DESCRIPTION, 'Short.'));
  await assert.rejects(renderCollection(dir, 'blog'), (e) => /content\/blog\/bad-yaml\.md:[\s\S]*not valid YAML/.test(e.message) && /content\/blog\/too-short\.md:[\s\S]*description is 6/.test(e.message));
  assert.deepEqual(await renderCollection(join(dir, 'nothing-here'), 'vs'), []);
});

test("the repository's own content passes the rules", async () => {
  const content = await loadContent(SITE_ROOT);
  assert.ok(Array.isArray(content.blog) && Array.isArray(content.vs));
});

test('each post and comparison is a finished page with its meta, its structured data and no docs search', async () => {
  const root = fixture();
  const inputs = await writePages(root);
  for (const name of ['docs', 'docs-guide', 'blog', 'blog-how-a-review-works', 'vs', 'vs-other-tool']) assert.ok(inputs[name], `${name} is a build input`);
  assert.ok(!existsSync(join(root, 'blog', 'README')), 'README files are not pages');

  const post = read(root, 'blog/how-a-review-works/index.html');
  assert.match(post, /<h1[^>]*>How a Mergelight review works<\/h1>/);
  assert.match(post, /<title>How a Mergelight review works<\/title>/, 'a title that names Mergelight does not get it twice');
  assert.match(post, /<link rel="canonical" href="https:\/\/mergelight\.dev\/blog\/how-a-review-works\/">/);
  assert.match(post, /<link rel="alternate" type="text\/markdown" href="\/blog\/how-a-review-works\.md">/);
  assert.match(post, /<meta property="og:type" content="article">/);
  assert.match(post, /<meta property="og:image" content="https:\/\/mergelight\.dev\/og\/blog\/how-a-review-works\.png">/);
  assert.match(post, /<meta property="article:published_time" content="2026-12-10">/);
  assert.match(post, /<meta property="article:modified_time" content="2026-12-15">/);
  assert.match(post, /<nav aria-label="Breadcrumb">/);
  assert.match(post, /<time datetime="2026-12-15">December 15, 2026<\/time>/);
  assert.match(post, /<div class="doc-table"><table>[\s\S]*<th>Light<\/th>/, 'a table is a real table');
  assert.match(post, /<pre class="shiki/, 'code is colored');
  assert.ok(post.includes('&lt;script&gt;') && !post.includes('<script>alert'), 'raw HTML shows as text');
  assert.ok(!post.includes('data-pagefind-body'), 'posts stay out of the docs search');
  assert.ok(!/[—–]/.test(post.replace(/<pre[\s\S]*?<\/pre>/g, '')), 'no long dashes in the page');

  const [posting, crumbs] = jsonLd(post);
  assert.equal(posting['@type'], 'BlogPosting');
  assert.equal(posting.headline, 'How a Mergelight review works');
  assert.deepEqual([posting.datePublished, posting.dateModified], ['2026-12-10', '2026-12-15']);
  assert.deepEqual([posting.author['@type'], posting.author.name], ['Organization', 'Mergelight']);
  assert.equal(posting.image, 'https://mergelight.dev/og/blog/how-a-review-works.png');
  assert.equal(crumbs['@type'], 'BreadcrumbList');
  assert.deepEqual(crumbs.itemListElement.map((i) => i.item), ['https://mergelight.dev/', 'https://mergelight.dev/blog/', 'https://mergelight.dev/blog/how-a-review-works/']);

  const vs = read(root, 'vs/other-tool/index.html');
  const [article] = jsonLd(vs);
  assert.equal(article['@type'], 'Article');
  assert.equal(article.mentions[0].name, 'Other Tool');
  assert.deepEqual(article.citation, ['https://example.com/pricing', 'https://example.com/docs']);
  assert.match(vs, /Checked against <a href="https:\/\/example\.com\/"[^>]*>Other Tool<\/a>'s public pages on <time datetime="2026-12-12">/);
  assert.match(vs, /<h2 id="sources">Sources<\/h2><ul><li><a href="https:\/\/example\.com\/pricing" rel="nofollow noopener">example\.com\/pricing<\/a><\/li><li><a href="https:\/\/example\.com\/docs" rel="nofollow noopener">Other Tool docs<\/a>/);

  const index = read(root, 'blog/index.html');
  assert.match(index, /<a href="\/blog\/how-a-review-works\/"/);
  assert.equal(jsonLd(index)[0]['@type'], 'Blog');
  assert.equal(jsonLd(read(root, 'vs/index.html'))[0]['@type'], 'CollectionPage');

  // Every page, the docs too, links the collections that have pages.
  for (const page of [post, vs, index, read(root, 'docs/guide/index.html')]) assert.match(page, /<a href="\/blog\/"[^>]*>Blog<\/a><a href="\/vs\/"[^>]*>Comparisons<\/a>/);
});

test('with no posts and no comparisons, nothing changes: no pages, no links, no entries', async () => {
  const root = fixture({ articles: false });
  const inputs = await writePages(root);
  assert.deepEqual(Object.keys(inputs).sort(), ['docs', 'docs-guide']);
  assert.ok(!existsSync(join(root, 'blog')) && !existsSync(join(root, 'vs')));
  for (const page of ['docs/index.html', 'docs/guide/index.html']) {
    const html = read(root, page);
    assert.ok(!html.includes('href="/blog/') && !html.includes('href="/vs/'), `${page} links no empty collection`);
    assert.match(html, /<meta property="og:image" content="https:\/\/mergelight\.dev\/og-image\.png">/, 'the docs keep the fixed social card');
  }
  const emitted = await bundle(root);
  assert.ok(!emitted['llms.txt'].includes('## Blog') && !emitted['llms.txt'].includes('## Comparisons'));
  assert.ok(!emitted['llms-full.txt'].includes('/blog/') && !emitted['llms-full.txt'].includes('/vs/'));
  assert.ok(!emitted['sitemap.xml'].includes('/blog/') && !emitted['sitemap.xml'].includes('/vs/'));
  assert.ok(!Object.keys(emitted).some((f) => f.startsWith('og/')));
});

/** Runs the build plugin's last step and returns the files it adds to the build, by name. */
async function bundle(root) {
  const emitted = {};
  await docsPlugin(root).generateBundle.call({ emitFile: ({ fileName, source }) => (emitted[fileName] = source) });
  return emitted;
}

test('the build adds the Markdown copies, the social cards, llms.txt and the sitemap', async () => {
  const root = fixture();
  await writePages(root);
  const emitted = await bundle(root);

  const md = emitted['blog/how-a-review-works.md'];
  assert.ok(md.startsWith('# How a Mergelight review works\n\n> How Mergelight reviews'));
  assert.ok(md.includes('Published 2026-12-10, updated 2026-12-15 by Mergelight.'));
  assert.ok(md.includes('[the docs](https://mergelight.dev/docs/guide/)'), 'site links are full addresses');
  const vsMd = emitted['vs/other-tool.md'];
  assert.ok(vsMd.includes('Checked against Other Tool (https://example.com/) on 2026-12-12.'));
  assert.ok(vsMd.includes('## Sources\n\n- [example.com/pricing](https://example.com/pricing)\n- [Other Tool docs](https://example.com/docs)'));

  const llms = emitted['llms.txt'];
  assert.ok(llms.includes('## Docs\n'));
  assert.ok(llms.includes('## Blog\n\n- [How a Mergelight review works](https://mergelight.dev/blog/how-a-review-works.md): How Mergelight'));
  assert.ok(llms.includes('## Comparisons\n\n- [Mergelight vs Other Tool](https://mergelight.dev/vs/other-tool.md):'));

  const full = emitted['llms-full.txt'];
  assert.ok(full.includes('<!-- Source: https://mergelight.dev/docs/guide/ -->'));
  assert.ok(full.includes('<!-- Source: https://mergelight.dev/blog/how-a-review-works/ -->\n\n# How a Mergelight review works'));
  assert.ok(full.includes('<!-- Source: https://mergelight.dev/vs/other-tool/ -->'));

  const sitemap = emitted['sitemap.xml'];
  assert.ok(sitemap.includes('<url><loc>https://mergelight.dev/blog/how-a-review-works/</loc><lastmod>2026-12-15</lastmod></url>'));
  assert.ok(sitemap.includes('<url><loc>https://mergelight.dev/blog/</loc><lastmod>2026-12-15</lastmod></url>'));
  assert.ok(sitemap.includes('<url><loc>https://mergelight.dev/vs/other-tool/</loc><lastmod>2026-12-12</lastmod></url>'));
  assert.ok(sitemap.includes('<url><loc>https://mergelight.dev/docs/guide/</loc></url>'));

  for (const card of ['og/blog/how-a-review-works.png', 'og/vs/other-tool.png']) {
    const png = emitted[card];
    assert.ok(Buffer.isBuffer(png) || png instanceof Uint8Array, `${card} is built`);
    const buf = Buffer.from(png);
    assert.equal(buf.subarray(1, 4).toString(), 'PNG', `${card} is a PNG`);
    assert.deepEqual([buf.readUInt32BE(16), buf.readUInt32BE(20)], [1200, 630], `${card} is 1200 by 630`);
  }
});

test('structured data cannot close its script early', async () => {
  const root = fixture();
  writeFileSync(join(root, 'content', 'blog', 'how-a-review-works.md'), BLOG.replace('title: How a Mergelight review works', 'title: How a Mergelight review works </script>'));
  await writePages(root);
  const html = read(root, 'blog/how-a-review-works/index.html');
  assert.ok(html.includes('"headline":"How a Mergelight review works \\u003c/script>"'));
  assert.equal(jsonLd(html)[0].headline, 'How a Mergelight review works </script>');
});

test('a link to another article by its file goes to its page, here and in the Markdown copy', async () => {
  const root = fixture();
  writeFileSync(join(root, 'content', 'blog', 'second-post.md'), BLOG.replace('Mergelight runs in your Actions.', 'See [the first](how-a-review-works.md#what-you-see), [the comparison](../vs/other-tool.md) and [a missing one](nope.md).'));
  await writePages(root);
  const html = read(root, 'blog/second-post/index.html');
  assert.ok(html.includes('<a href="/blog/how-a-review-works/#what-you-see">the first</a>'));
  assert.ok(html.includes('<a href="/vs/other-tool/">the comparison</a>'));
  assert.ok(html.includes('<a href="nope.md">a missing one</a>'), 'a link to no article stays as written');
  const md = (await bundle(root))['blog/second-post.md'];
  assert.ok(md.includes('[the first](https://mergelight.dev/blog/how-a-review-works/#what-you-see)'));
  assert.ok(md.includes('[the comparison](https://mergelight.dev/vs/other-tool/)'));
});

test("a heading can't take the id of the page's search dialog or menu", async () => {
  const root = fixture();
  writeFileSync(join(root, 'content', 'blog', 'how-a-review-works.md'), BLOG.replace('## What happens first', '## Docs search'));
  await writePages(root);
  const html = read(root, 'blog/how-a-review-works/index.html');
  assert.equal([...html.matchAll(/id="docs-search"/g)].length, 1);
  assert.ok(html.includes('<h2 id="docs-search-1">Docs search</h2>'));
});

test('the rules also cover the comparison fields, every top-level heading, and a Sources heading', async () => {
  assert.match(problems('vs', 'other-tool.md', VS.replace('label: Other Tool docs', 'label: Other Tool — docs')), /long dash/);
  assert.match(problems('vs', 'other-tool.md', VS.replace('competitor: Other Tool', 'competitor: Coachway')), /mentions Coachway/);
  const dir = mkdtempSync(join(tmpdir(), 'mergelight-late-'));
  mkdirSync(join(dir, 'vs'));
  writeFileSync(join(dir, 'vs', 'setext.md'), VS.replace('## Where it runs', 'Where it runs\n============='));
  writeFileSync(join(dir, 'vs', 'indented.md'), VS.replace('## Where it runs', '  # Where it runs'));
  writeFileSync(join(dir, 'vs', 'sources.md'), `${VS}\n## Sources\n\nMine.\n`);
  await assert.rejects(renderCollection(join(dir, 'vs'), 'vs'), (e) =>
    /setext\.md:\n  - the body has a top-level heading/.test(e.message) && /indented\.md:\n  - the body has a top-level heading/.test(e.message) && /sources\.md:\n  - the body has a Sources heading/.test(e.message));
});

test('the index shows each page with the day it was published, in that order', async () => {
  const root = fixture();
  writeFileSync(join(root, 'content', 'blog', 'newer.md'), BLOG.replace('date: 2026-12-10\nupdated: 2026-12-15', 'date: 2026-12-12'));
  await writePages(root);
  const index = read(root, 'blog/index.html');
  const days = [...index.matchAll(/<a href="\/blog\/[^"]+"[^>]*><span[^>]*><time datetime="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(days, ['2026-12-12', '2026-12-10']);
});

test('a code example may hold anything: indented in a list, or nested in a longer fence', () => {
  assert.equal(problems('blog', 'a.md', BLOG.replace('The Action starts.', 'The Action starts.\n\n````markdown\n```yaml\nnote: a — dash\n```\n# Not a heading\n````\n')), '');
  assert.equal(problems('blog', 'a.md', BLOG.replace('The Action starts.', 'The Action starts.\n\n1. Run it:\n\n   ```bash\n   echo "a — dash"\n   ```\n')), '');
});

test('in dev, a broken draft is reported and left out, and the docs still build; the production build stops', async () => {
  const root = fixture();
  writeFileSync(join(root, 'content', 'blog', 'draft.md'), '---\ntitle: Half\n---\n\nText.\n');
  await assert.rejects(writePages(root), /content\/blog\/draft\.md/);
  const reported = [];
  const inputs = await writePages(root, { onContentError: (e) => reported.push(e.message) });
  assert.match(reported.join(), /content\/blog\/draft\.md:[\s\S]*description is missing/);
  assert.deepEqual(Object.keys(inputs).sort(), ['docs', 'docs-guide']);
});
