// Renders the app icons and the splash ring from assets/brand/logo.svg (viewBox 180, ring r=56
// centred on 90,90 with a gap at the top, orange tick lower right). Run: bun scripts/icons.ts
import { Resvg } from '@resvg/resvg-js';
import { readFileSync, writeFileSync } from 'node:fs';

const OUT = 'assets/brand';
const logo = readFileSync(`${OUT}/logo.svg`, 'utf8');
const inner = logo.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const ring = inner.match(/<path[^>]*\/>/)![0];

/** The ring and tick reach 69.5 units from the centre (tick end + half its stroke). */
const LOGO_RADIUS = 69.5;

function render(file: string, size: number, content: string, scale: number, background?: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
    ${background ? `<rect width="${size}" height="${size}" fill="${background}"/>` : ''}
    <g transform="translate(${size / 2} ${size / 2}) scale(${scale}) translate(-90 -90)">${content}</g>
  </svg>`;
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(`${OUT}/${file}`, png);
  console.log(`${OUT}/${file} ${size}px`);
}

// App icon: the logo as drawn, on black.
render('icon.png', 1024, inner, 1024 / 180, '#000000');
render('favicon.png', 48, inner, 48 / 180, '#000000');
// Adaptive icon: transparent, the whole logo inside the 66% safe circle (radius 33% of the
// canvas, with a little margin); the background colour is set in app.json.
const adaptive = (0.31 * 1024) / LOGO_RADIUS;
render('adaptive-foreground.png', 1024, inner, adaptive);
// Android 13 themed icons: one colour, the system tints it.
render('adaptive-monochrome.png', 1024, inner.replace('#FF9F43', '#FFFFFF'), adaptive);
// Splash: the ring alone (no tick), stroke 8 like the boot splash, in the same 180 box so the
// native splash and the JS boot ring line up when both are drawn 220dp wide.
render('splash.png', 1024, ring.replace('stroke-width="7"', 'stroke-width="8"'), 1024 / 180);
