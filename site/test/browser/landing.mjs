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

  const [team, solo] = await page.$$('#bills [role=tab]');
  const total = () => page.$eval('#bills h2', el => el.textContent);
  assert.equal(await team.evaluate(el => el.getAttribute('aria-selected')), 'true');
  assert.match(await total(), /save \$19,200 a year/);
  assert.match(await page.$eval('#bills figcaption', el => el.textContent), /\$1,600 less per month for 10 developers/);
  await page.click('#bills [data-slot=button]');
  const bill = await page.waitForSelector('#bills input[inputmode=decimal]', { visible: true });
  await bill.evaluate(el => el.select());
  await page.keyboard.type('$1,700');
  assert.match(await total(), /save \$19,200 a year/);
  const seats = await page.$('#bills input[inputmode=numeric]');
  await seats.evaluate(el => el.select());
  await page.keyboard.type('170');
  assert.match(await total(), /stays the same/);
  await seats.evaluate(el => el.select());
  await page.keyboard.type('180');
  assert.match(await total(), /\$1,200 more a year/);
  await solo.click();
  assert.match(await total(), /save \$360 a year/);
  await team.click();
  assert.match(await total(), /\$1,200 more a year/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log('ok: plan coverage, mobile layout and separate solo and team estimates');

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
