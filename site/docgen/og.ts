// The social card (Open Graph image) for each article at /blog/ and /vs/, drawn at build time: 1200 by 630 PNG,
// the landing page's prism card with the page's own title. Satori lays out the card as SVG, and resvg turns it into a PNG.
// The docs and the landing page keep the fixed /og-image.png.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

export type Card = { kicker: string; title: string; footer: string };

type Node = { type: string; props: Record<string, unknown> & { children?: (Node | string)[] | Node | string } };
const h = (type: string, style: Record<string, unknown>, children?: Node['props']['children'], props: Record<string, unknown> = {}): Node => ({ type, props: { style, children, ...props } });

const require = createRequire(import.meta.url);
let assets: { fonts: { name: string; data: Buffer; weight: 400 | 600; style: 'normal' }[]; background: string; logo: string } | undefined;

/** The fonts and pictures, read once. `root` is the site's folder. */
function load(root: string) {
  if (assets) return assets;
  const font = (weight: 400 | 600) => ({ name: 'Inter', data: readFileSync(require.resolve(`@fontsource/inter/files/inter-latin-${weight}-normal.woff`)), weight, style: 'normal' as const });
  const png = (file: string) => `data:image/png;base64,${readFileSync(join(root, 'public', file)).toString('base64')}`;
  assets = { fonts: [font(400), font(600)], background: png('og-image.png'), logo: png('logo.png') };
  return assets;
}

function card({ kicker, title, footer }: Card, a: NonNullable<typeof assets>): Node {
  return h('div', { position: 'relative', display: 'flex', width: OG_WIDTH, height: OG_HEIGHT, backgroundColor: '#09090c', fontFamily: 'Inter' }, [
    // The prism from the landing page's card, on the right. A dark fade covers its own words on the left.
    h('img', { position: 'absolute', top: 0, left: 0, width: OG_WIDTH, height: OG_HEIGHT }, undefined, { src: a.background, width: OG_WIDTH, height: OG_HEIGHT }),
    h('div', { position: 'absolute', top: 0, left: 0, width: OG_WIDTH, height: OG_HEIGHT, backgroundImage: 'linear-gradient(90deg, #09090c 0%, #09090c 46%, rgba(9,9,12,0.82) 60%, rgba(9,9,12,0) 82%)' }),
    // Placed by its edges, not a size, so its padding sits inside the card.
    h('div', { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '64px 72px 56px' }, [
      h('div', { display: 'flex', alignItems: 'center', gap: 14 }, [
        h('img', { width: 30, height: 30, borderRadius: 7 }, undefined, { src: a.logo, width: 30, height: 30 }),
        h('div', { fontSize: 24, fontWeight: 400, color: '#ececf1' }, 'Mergelight'),
      ]),
      h('div', { display: 'flex', flexDirection: 'column', maxWidth: 660 }, [
        h('div', { fontSize: 20, fontWeight: 600, letterSpacing: 3, textTransform: 'uppercase', color: '#8fabf6' }, kicker),
        h('div', { marginTop: 22, fontSize: title.length > 40 ? 58 : 66, fontWeight: 600, lineHeight: 1.1, letterSpacing: -1.5, color: '#f2f2f5', lineClamp: 3 }, title),
      ]),
      h('div', { display: 'flex', alignItems: 'center', gap: 12, fontSize: 22, color: '#9a9aa2' }, [h('div', { width: 8, height: 8, borderRadius: 8, backgroundColor: '#4fd1a5' }), h('div', {}, footer)]),
    ]),
  ]);
}

/** Draws one card as a 1200 by 630 PNG. */
export async function ogImage(root: string, c: Card): Promise<Buffer> {
  const a = load(root);
  // Satori takes the same element objects JSX makes; this file builds them by hand, so it needs no JSX step.
  const svg = await satori(card(c, a) as unknown as Parameters<typeof satori>[0], { width: OG_WIDTH, height: OG_HEIGHT, fonts: a.fonts });
  return new Resvg(svg, { fitTo: { mode: 'width', value: OG_WIDTH } }).render().asPng();
}
