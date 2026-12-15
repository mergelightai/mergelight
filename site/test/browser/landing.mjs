// Exercise the built landing page offline, including an old tab whose optional chunks are gone.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import puppeteer from 'puppeteer-core';

const dist = process.env.DIST ?? new URL('../../dist', import.meta.url).pathname;
const base = 'https://mergelight.dev';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });

try {
  const page = await browser.newPage();
  const errors = [];
  const failedEffects = new Set();
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewport({ width: 390, height: 844 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin !== base) return request.abort();
    const effect = url.pathname.match(/^\/assets\/(Scanner|DitherVeil)-.*\.js$/);
    if (effect) {
      failedEffects.add(effect[1]);
      return request.respond({ status: 404, body: '' });
    }
    const file = join(dist, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!existsSync(file)) return request.respond({ status: 404, body: '' });
    return request.respond({ status: 200, contentType: types[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
  });

  await page.goto(base);
  await page.waitForSelector('#top h1');
  const hero = await page.$eval('#top', el => el.innerText);
  for (const plan of ['Claude', 'ChatGPT', 'Google AI']) assert.ok(hero.includes(plan), plan);

  const total = () => page.$eval('#bills h2', el => el.textContent);
  const figures = () => page.$eval('#bills figure', el => el.textContent);
  assert.equal(await page.$('#bills [role=tablist]'), null);
  const copy = await page.$eval('#bills', el => el.innerText);
  assert.doesNotMatch(copy, /worst-case estimate|you could save|Cursor rule|Assumes you/i);
  assert.match(copy, /All Copilot usage/);
  assert.match(copy, /\$1,153\.86 × 12 months/);
  assert.match(await total(), /\$13,846\.32 less per year/);
  assert.match(await figures(), /\$1,163\.86.*\$443\.00.*\$720\.86.*Mergelight Light.*\$10\/mo/);
  async function readBillDetails() {
    await page.click('#bills [aria-haspopup="dialog"]');
    const dialog = await page.waitForSelector('[role=dialog]', { visible: true });
    const text = await dialog.evaluate(el => el.innerText);
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role=dialog]', { hidden: true });
    return text;
  }
  const charges = await readBillDetails();
  assert.match(charges, /Nov 5 to Dec 5, 2026/);
  assert.match(charges, /Cursor rule.*review after each push/);
  assert.doesNotMatch(charges, /GitHub Actions|7,000 minutes|\$42|2 seats/);
  assert.match(charges, /Oct 5 to Nov 5, 2026 · 1,292 units × \$0\.25/);
  assert.match(charges, /Oct 1 to 31, 2026/);
  assert.match(charges, /\$1,163\.86/);
  const toggle = () => page.click('#bills button[aria-expanded]:not([aria-haspopup])');
  await toggle();
  const count = await page.waitForSelector('#bills input[inputmode=numeric]', { visible: true });
  await count.evaluate(el => el.select());
  await page.keyboard.press('Backspace');
  assert.match(await figures(), /\$1,163\.86/);
  assert.ok(await page.$('#bills [role=alert]'));
  await page.keyboard.type('10');
  await toggle();
  await page.waitForSelector('#bills input[inputmode=numeric]', { hidden: true });
  assert.match(await figures(), /\$1,163\.86.*Mergelight Light · 10 seats.*\$100/);
  assert.match(await total(), /\$12,766\.32 less per year/);
  await toggle();
  await page.click('#bills button::-p-text(Reset costs)');
  const bill = await page.waitForSelector('#bills input[inputmode=decimal]', { visible: true });
  const developers = await page.$('#bills input[inputmode=numeric]');
  assert.equal(await developers.evaluate(el => el.value), '1');
  assert.equal((await page.$$('#bills input[inputmode=decimal]')).length, 1);
  await bill.evaluate(el => el.select());
  await page.keyboard.type('$1,700');
  assert.match(await total(), /\$20,280 less per year/);
  assert.match(await figures(), /Your monthly spend/);
  assert.doesNotMatch(await figures(), /CodeRabbit|Copilot usage|November/);
  const details = await readBillDetails();
  assert.match(details, /Monthly difference × 12/);
  assert.match(details, /exclude any Copilot charges you’ll keep/);
  assert.match(await total(), /\$20,280 less per year/);
  await developers.evaluate(el => el.select());
  await page.keyboard.type('170');
  assert.match(await total(), /Same yearly cost/);
  await developers.evaluate(el => el.select());
  await page.keyboard.type('180');
  assert.match(await total(), /\$1,200 more per year/);
  await page.click('#bills button::-p-text(Reset costs)');
  assert.match(await total(), /\$13,846\.32 less per year/);
  assert.match(await figures(), /Billed in November 2026/);
  assert.equal(await developers.evaluate(el => el.value), '1');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log('ok: recorded charges, one Light subscription, custom estimates and reset');

  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await page.waitForSelector('main > section:last-child img', { visible: true });
  assert.deepEqual(failedEffects, new Set(['Scanner', 'DitherVeil']));
  assert.ok(await page.$('main > section:last-child a[href="/setup/"]'));
  assert.ok(await page.$('header nav a[href="#pricing"]'));
  assert.deepEqual(errors, []);
  console.log('ok: the landing page stays usable when both decorative downloads fail');
} finally {
  await browser.close();
}
