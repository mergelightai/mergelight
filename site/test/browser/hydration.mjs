// Loads each prerendered page from the build in headless Chrome and checks that React attaches to the HTML the build
// wrote (hydrates it) without a mismatch, on a phone and a wide screen, with and without reduced motion. A mismatch
// makes React throw that HTML away and draw the page again, which shows as an error in the console.
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import puppeteer from 'puppeteer-core';

const dist = process.env.DIST ?? new URL('../../dist', import.meta.url).pathname;
const base = 'https://mergelight.dev';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json' };
const routes = ['/', '/setup/', '/privacy/', '/terms/', '/refunds/'];
const screens = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'wide', width: 1440, height: 900 },
];
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'ok' : 'FAIL'}: ${what}`);
  if (!ok) failed++;
};

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
try {
  for (const route of routes) {
    for (const screen of screens) {
      for (const motion of ['no-preference', 'reduce']) {
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        page.on('console', (m) => (m.type() === 'error' || /hydrat/i.test(m.text())) && errors.push(m.text()));
        await page.setViewport({ width: screen.width, height: screen.height });
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: motion }]);
        await page.setRequestInterception(true);
        page.on('request', (req) => {
          const u = new URL(req.url());
          if (u.origin === base) {
            const file = join(dist, u.pathname.endsWith('/') ? `${u.pathname}index.html` : u.pathname);
            if (existsSync(file)) return req.respond({ status: 200, contentType: types[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
            return req.respond({ status: 404, body: '' });
          }
          // Anything on another site, such as Google Analytics (see vite.config.ts) or the setup page waking its token
          // server: an empty answer, so the test never leaves the machine.
          return req.respond({ status: 200, contentType: 'text/plain', body: '' });
        });
        // Before any script runs, the page already holds its text.
        await page.setJavaScriptEnabled(false);
        await page.goto(base + route, { waitUntil: 'domcontentloaded' });
        const staticText = await page.$eval('#root', (el) => el.textContent.trim().length);
        await page.setJavaScriptEnabled(true);
        await page.goto(base + route, { waitUntil: 'networkidle0' });
        await new Promise((r) => setTimeout(r, 300));
        const label = `${route} on a ${screen.name} screen, motion ${motion}`;
        // The setup page's first screen is short: a title, one line and the sign-in button.
        check(staticText > 100, `${label}: text is in the page before scripts run`);
        if (route === '/') {
          // Closed FAQ answers stay in the page, and find-in-page opens the one it lands on.
          const hidden = await page.$$eval('#questions [role=region]', (els) => els.map((el) => el.getAttribute('hidden')));
          check(hidden.length >= 5 && hidden.every((h) => h === 'until-found'), `${label}: closed FAQ answers are hidden until found (${hidden.join(', ')})`);
        }
        check(errors.length === 0, `${label}: hydrates with no errors${errors.length ? `\n  ${errors.slice(0, 3).join('\n  ')}` : ''}`);
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} FAILED` : '\nall good');
process.exitCode = failed ? 1 : 0;
