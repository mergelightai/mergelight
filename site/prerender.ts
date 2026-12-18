// Puts each public page's finished HTML into the built site, after `vite build` made dist/ and `vite build --ssr`
// made .ssr/entry-server.js. Search engines and AI tools then read the whole page before any script runs, and the
// browser hydrates the HTML (attaches React to it) instead of drawing the page from nothing.
// The landing page also gets its structured data (JSON-LD), and the other pages their breadcrumbs.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { breadcrumbs, homeSchema, jsonLdScript } from './docgen/schema.ts';

type Server = {
  render: (route: string) => string;
  routes: string[];
  questions: { question: string; answer: string }[];
  prices: Record<string, number>;
};

const root = decodeURIComponent(new URL('.', import.meta.url).pathname);
const dist = join(root, 'dist');
const entry = new URL('./.ssr/entry-server.js', import.meta.url).href;
const server = (await import(entry)) as Server;

const ROOT_DIV = '<div id="root"></div>';
const names: Record<string, string> = { '/setup/': 'Set up', '/privacy/': 'Privacy policy', '/terms/': 'Terms', '/refunds/': 'Refunds' };

function schemaFor(route: string): string {
  if (route === '/') return jsonLdScript(homeSchema(server.prices, server.questions));
  return jsonLdScript([breadcrumbs([{ name: 'Mergelight', path: '/' }, { name: names[route] ?? route, path: route }])]);
}

for (const route of server.routes) {
  const file = join(dist, route, 'index.html');
  const html = readFileSync(file, 'utf8');
  // Exactly one empty root, so the render never lands twice or in the wrong place.
  if (html.split(ROOT_DIV).length !== 2) throw new Error(`${file} needs exactly one empty ${ROOT_DIV}`);
  if (!html.includes('</head>')) throw new Error(`${file} has no </head>`);
  const body = server.render(route);
  if (!body.trim()) throw new Error(`${route} rendered nothing`);
  const out = html.replace('</head>', () => `${schemaFor(route)}\n</head>`).replace(ROOT_DIV, () => `<div id="root">${body}</div>`);
  writeFileSync(file, out);
  console.log(`prerendered ${route} (${Math.round(body.length / 1024)} kB)`);
}
