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

  await page.goto(base + '/#how');
  await page.waitForSelector('#top h1');
  await page.waitForFunction(() => {
    const top = document.getElementById('how').getBoundingClientRect().top;
    return top >= 0 && top < innerHeight / 2;
  });
  const hero = await page.$eval('#top', el => el.innerText);
  for (const plan of ['Claude', 'ChatGPT', 'Google AI']) assert.ok(hero.includes(plan), plan);

  const total = () => page.$eval('#bills h2', el => el.textContent);
  const figures = () => page.$eval('#bills figure', el => el.textContent);
  const savedPercent = () => page.$eval('#bills figcaption [aria-hidden=true]', track => {
    const filled = track.lastElementChild.getBoundingClientRect().width;
    return (100 * filled / track.getBoundingClientRect().width).toFixed(1);
  });
  assert.equal(await page.$('#bills [role=tablist]'), null);
  const copy = await page.$eval('#bills', el => el.innerText);
  assert.doesNotMatch(copy, /worst-case estimate|you could save|Cursor rule|Assumes you/i);
  assert.match(copy, /I asked Copilot to review every push/);
  assert.match(copy, /Turns out I push a lot/);
  assert.match(copy, /All Copilot usage/);
  assert.match(copy, /\$1,153\.86 × 12 months/);
  assert.match(await total(), /\$13,846\.32 less per year/);
  assert.match(await figures(), /\$1,163\.86.*\$443\.00.*\$720\.86.*Mergelight Light.*\$10\/mo/);
  assert.match(await figures(), /99\.1% saved/);
  assert.equal(await savedPercent(), '99.1');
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
  assert.doesNotMatch(await figures(), /% saved/);
  await page.keyboard.type('10');
  await toggle();
  await page.waitForSelector('#bills input[inputmode=numeric]', { hidden: true });
  assert.match(await figures(), /\$1,163\.86.*Mergelight Light · 10 seats.*\$100/);
  assert.match(await total(), /\$12,766\.32 less per year/);
  assert.match(await figures(), /91\.4% saved/);
  assert.equal(await savedPercent(), '91.4');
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
  assert.doesNotMatch(await page.$eval('#bills', el => el.innerText), /I asked Copilot/);
  assert.doesNotMatch(await figures(), /CodeRabbit|Copilot usage|November/);
  const details = await readBillDetails();
  assert.match(details, /Monthly difference × 12/);
  assert.match(details, /exclude any Copilot charges you’ll keep/);
  assert.match(await total(), /\$20,280 less per year/);
  await developers.evaluate(el => el.select());
  await page.keyboard.type('170');
  assert.match(await total(), /Same yearly cost/);
  assert.match(await figures(), /No savings/);
  assert.equal(await savedPercent(), '0.0');
  await developers.evaluate(el => el.select());
  await page.keyboard.type('180');
  assert.match(await total(), /\$1,200 more per year/);
  assert.match(await figures(), /No savings/);
  assert.equal(await savedPercent(), '0.0');
  await page.click('#bills button::-p-text(Reset costs)');
  assert.match(await total(), /\$13,846\.32 less per year/);
  assert.match(await figures(), /Billed in November 2026/);
  assert.match(await page.$eval('#bills', el => el.innerText), /I asked Copilot/);
  assert.equal(await developers.evaluate(el => el.value), '1');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log('ok: recorded charges, one Light subscription, custom estimates and reset');

  async function checkTrial(verdict, firstCharge, dueToday, action) {
    assert.equal(await page.$eval('#how [role=status] h3', el => el.textContent), verdict);
    assert.deepEqual(await page.$$eval('#how [aria-pressed=true]', els => els.map(el => el.ariaLabel)), [verdict]);
    assert.deepEqual(await page.$$eval('#how dd', els => els.map(el => el.textContent)), ['$29.00', firstCharge, dueToday]);
    assert.equal(await page.$eval('#how button:not([aria-pressed])', el => el.innerText), action);
  }

  const checkBlocked = () => checkTrial('Blocked', 'Today', '$29.00', 'See the fix');
  const checkFixed = () => checkTrial('Safe to merge', 'Day 15', '$0.00', 'Show original');
  const action = '#how button:not([aria-pressed])';
  // Bring #how cleanly below the fixed header after #bills scrolled the page above it.
  await page.$eval('#how', el => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await checkBlocked();
  await page.focus(action);
  await page.keyboard.press('Enter');
  await checkFixed();
  await page.keyboard.press('Space');
  await checkBlocked();
  await page.focus('#how button[aria-label="Needs a human"]');
  await page.keyboard.press('Space');
  await checkTrial('Needs a human', 'Day 15', '$0.00', 'Limit to new members');
  assert.match(await page.$eval('#how h3', el => el.innerText), /Another 14 days free/);
  await page.click(action);
  await checkFixed();
  await page.click(action);
  await checkTrial('Needs a human', 'Day 15', '$0.00', 'Limit to new members');
  assert.match(await page.$eval('#how h3', el => el.innerText), /Another 14 days free/);
  await page.click('#how button[aria-label="Blocked"]');
  await checkBlocked();
  await page.click('#how button[aria-label="Safe to merge"]');
  await checkFixed();
  console.log('ok: trial amount, first charge and verdict stay in sync with all three lights and both fixes');

  const notesToggle = '#triage button[aria-controls="review-notes"]';
  await page.click(notesToggle);
  assert.equal(await page.$$eval('#review-notes li', els => els.filter(el => el.innerText).length), 8);
  assert.match(await page.$eval('#triage', el => el.innerText), /A gift card can be spent twice/);
  await page.click(notesToggle);
  assert.equal(await page.$eval(notesToggle, el => el.ariaExpanded), 'false');

  const agentOptions = await page.$$('#agent [role=radio]');
  const names = ['Claude Code', 'Codex', 'Cursor', 'Antigravity'];
  assert.equal(agentOptions.length, names.length);
  await agentOptions[0].focus();
  for (const [index, name] of names.entries()) {
    if (index > 0) await page.keyboard.press('ArrowRight');
    assert.equal(await page.$eval('#agent [aria-checked=true]', el => el.textContent), name);
    assert.equal(await page.$eval('#agent h2', el => el.textContent), `Ask ${name} to fix it.`);
    assert.equal(await page.$eval('#agent a', el => el.textContent.trim()), `Connect ${name}`);
  }
  await agentOptions[0].click();
  assert.ok(await page.$('#agent a[href="/docs/agents/#setup"]'));
  assert.equal(await page.$eval('#agent [aria-checked=true]', el => el.textContent), 'Claude Code');
  console.log('ok: agent dock responds to keyboard and pointer selection');

  const recheck = () => page.$eval('#recheck-example', el => el.innerText);
  assert.match(await recheck(), /B12[\s\S]*B12[\s\S]*Blocked/);
  await page.click('#recheck button');
  assert.match(await recheck(), /B12[\s\S]*B13[\s\S]*Safe to merge/);
  await page.click('#recheck button');
  assert.match(await recheck(), /B12[\s\S]*B12[\s\S]*Blocked/);
  console.log('ok: expandable notes and replaying the seat fix');

  for (const id of ['how', 'features']) {
    assert.ok(await page.$(`header nav a[href="#${id}"]`));
    assert.ok(await page.$(`#${id} a[href="/setup/"]`));
  }
  assert.match(await page.$eval('#features h2', el => el.textContent), /One setup for the whole team/);
  console.log('ok: review demo and team section link to setup');

  const teamLinks = await page.$$eval('#team-tools a', links => links.map(link => link.getAttribute('href')));
  assert.equal(teamLinks.length, 7);
  for (const href of new Set(teamLinks)) {
    const { pathname, hash } = new URL(href, base);
    const destination = join(dist, pathname, 'index.html');
    assert.ok(existsSync(destination), href);
    if (hash) assert.ok(readFileSync(destination, 'utf8').includes(`id="${hash.slice(1)}"`), href);
  }
  console.log('ok: all seven team cards link to existing pages and guide sections');

  const jobExample = () => page.$eval('#job-example', el => el.innerText);
  const jobChoices = await page.$$('#jobs [role=radio]');
  assert.equal(jobChoices.length, 3);
  const delivery = await jobExample();
  assert.match(delivery, /Add weekend delivery[\s\S]*tests[\s\S]*shipping guide[\s\S]*Translate[\s\S]*release notes/);
  await jobChoices[0].focus();
  await page.keyboard.press('ArrowRight');
  assert.match(await jobExample(), /Launch dark mode[\s\S]*demo app/);
  assert.equal(await page.$eval('#jobs [aria-checked=true]', el => el.innerText), 'Dark mode');
  await jobChoices[2].click();
  assert.match(await jobExample(), /Allow 30-day returns[\s\S]*receipt email/);
  await jobChoices[0].click();
  assert.equal(await jobExample(), delivery);
  assert.ok(await page.$('#jobs a[href="/docs/jobs/"]'));
  console.log('ok: Jobs lets visitors select a pull request by keyboard and pointer');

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
