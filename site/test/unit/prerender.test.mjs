// The built public pages hold their text before any script runs, with structured data search engines can parse, and
// the build has the files AI tools read. Runs on dist/, so it needs `npm run build` first; it skips without a build.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const dist = new URL('../../dist/', import.meta.url).pathname;
const built = existsSync(join(dist, 'index.html'));
const skip = built ? false : 'no build in dist/: run npm run build first';
const read = (path) => readFileSync(join(dist, path), 'utf8');
const root = (html) => html.match(/<div id="root">([\s\S]*?)<\/div>\s*<script|<div id="root">([\s\S]*)<\/div>\s*<\/body>/)?.slice(1).find(Boolean) ?? '';
const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

/** Every JSON-LD block in the page, parsed. Throws if one is not valid JSON. */
function jsonLd(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
}
const types = (html) => jsonLd(html).flatMap((block) => (block['@graph'] ?? [block]).map((thing) => thing['@type']));

test('the landing page holds its headline, sections and every FAQ answer before scripts run', { skip }, () => {
  const html = read('index.html');
  const body = root(html);
  assert.match(body, /<h1[^>]*>/);
  const words = text(body);
  for (const phrase of ['AI code review on the plan you already pay for', 'Before you switch', 'What do I need to pay for?', 'Where does my code go?']) {
    assert.ok(words.includes(phrase), phrase);
  }
  // The closed answers are in the page, so search engines read them. In the browser they are hidden until found,
  // so find-in-page reaches them too (test/browser/hydration.mjs checks that).
  assert.ok(words.includes('Mergelight receives no source code or AI credentials'), 'a closed FAQ answer');
  const faq = body.match(/<section id="questions"[\s\S]*?<\/section>/)?.[0] ?? '';
  assert.equal((faq.match(/role="region"/g) ?? []).length, 5, 'one panel per question');
});

test('the landing page has parseable structured data for the company, the site, the app and its FAQ', { skip }, () => {
  const html = read('index.html');
  assert.deepEqual(types(html).sort(), ['FAQPage', 'Organization', 'SoftwareApplication', 'WebSite']);
  const graph = jsonLd(html)[0]['@graph'];
  const app = graph.find((t) => t['@type'] === 'SoftwareApplication');
  assert.ok(app.offers.length >= 3);
  for (const offer of app.offers) {
    assert.equal(offer.priceCurrency, 'USD');
    assert.equal(offer.priceSpecification.valueAddedTaxIncluded, false);
  }
  assert.ok(app.offers.some((o) => o.name === 'Light' && o.price === '10.00'));
  const faq = graph.find((t) => t['@type'] === 'FAQPage');
  assert.ok(faq.mainEntity.length >= 5);
  for (const q of faq.mainEntity) assert.ok(q.name && q.acceptedAnswer.text);
  const org = graph.find((t) => t['@type'] === 'Organization');
  assert.equal(org.name, 'Mergelight');
  assert.match(html, /<meta property="og:site_name" content="Mergelight">/);
});

test('the setup and legal pages hold their text and breadcrumbs before scripts run', { skip }, () => {
  for (const [route, phrase] of [['setup', 'Turn on Mergelight'], ['privacy', 'Privacy'], ['terms', 'Terms'], ['refunds', 'Refund']]) {
    const html = read(`${route}/index.html`);
    const body = root(html);
    assert.match(body, /<h1[^>]*>/, route);
    assert.ok(text(body).includes(phrase), `${route}: ${phrase}`);
    assert.deepEqual(types(html), ['BreadcrumbList'], route);
    assert.match(html, /<meta property="og:site_name" content="Mergelight">/, route);
  }
  // A sign-in state written at build time would never match the one the visitor's tab keeps.
  assert.doesNotMatch(read('setup/index.html'), /login\/oauth\/authorize/);
});

test('the plan prices in the built page are the real ones, not the counters\' starting zero', { skip }, () => {
  const words = text(root(read('index.html')));
  assert.match(words, /Light .*?\$ ?10 per developer per month, plus tax/);
  assert.match(words, /Pro .*?\$ ?20 per developer per month, plus tax/);
});

test('each docs page has a TechArticle and breadcrumbs, written by Mergelight', { skip }, () => {
  const pages = readdirSync(join(dist, 'docs'), { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(dist, 'docs', d.name, 'index.html')));
  assert.ok(pages.length >= 5);
  for (const { name } of pages) {
    const html = read(`docs/${name}/index.html`);
    assert.deepEqual(types(html), ['TechArticle', 'BreadcrumbList'], name);
    const article = jsonLd(html)[0]['@graph'][0];
    assert.equal(article.author.name, 'Mergelight');
    assert.equal(article.url, `https://mergelight.dev/docs/${name}/`);
  }
  assert.deepEqual(types(read('docs/index.html')), ['BreadcrumbList']);
});

test('llms.txt points to the product, setup and full docs, and llms-full.txt holds every docs page', { skip }, () => {
  const llms = read('llms.txt');
  for (const link of ['https://mergelight.dev/)', 'https://mergelight.dev/setup/)', 'https://mergelight.dev/llms-full.txt)']) assert.ok(llms.includes(link), link);
  const full = read('llms-full.txt');
  const docs = [...llms.matchAll(/https:\/\/mergelight\.dev\/docs\/([a-z0-9-]+)\.md/g)].map((m) => m[1]);
  assert.ok(docs.length >= 5);
  for (const slug of docs) assert.ok(full.includes(`Source: https://mergelight.dev/docs/${slug}/`), slug);
  assert.ok(full.length > 50_000);
});

test('the sitemap lists every public page and robots.txt points to it', { skip }, () => {
  const sitemap = read('sitemap.xml');
  for (const path of ['/', '/setup/', '/docs/', '/docs/quickstart/', '/privacy/', '/terms/', '/refunds/']) assert.ok(sitemap.includes(`<loc>https://mergelight.dev${path}</loc>`), path);
  assert.ok(!sitemap.includes('/dashboard/'));
  const robots = read('robots.txt');
  assert.match(robots, /Sitemap: https:\/\/mergelight\.dev\/sitemap\.xml/);
  assert.match(robots, /Disallow: \/dashboard\//);
});
