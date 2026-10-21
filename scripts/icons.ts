// Renders the app icons and the native splash from the Drift mark (design canvas "Focus Protocol
// Logo", A · Drift): the boot splash mid-motion, four arcs of 26 · 22 · 10 · 6 % of a ring,
// starting 7 · 41 · 71 · 87 % round from the top. Writes assets/brand/logo.svg (large, with the
// inner track) and logo-small.svg (thicker, no track, for icon sizes), then the PNGs.
// Run: bun scripts/icons.ts
import { Resvg } from '@resvg/resvg-js';
import { writeFileSync } from 'node:fs';

const OUT = 'assets/brand';
const C = 90;

/** Arcs as [start %, length %] of the ring, clockwise from the top. */
const ARCS: [number, number][] = [
  [7, 26],
  [41, 22],
  [71, 10],
  [87, 6],
];

/** Dashes in user units (no pathLength: not every renderer has it). */
function arcs(r: number, width: number, color: string) {
  const ring = 2 * Math.PI * r;
  const u = (pct: number) => ((pct / 100) * ring).toFixed(3);
  return `<g fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" transform="rotate(-90 ${C} ${C})">${ARCS.map(
    ([start, length]) =>
      `<circle cx="${C}" cy="${C}" r="${r}" stroke-dasharray="${u(length)} ${u(100 - length)}" stroke-dashoffset="-${u(start)}"/>`,
  ).join('')}</g>`;
}

/** The faint inner track with its 5% marker (at `markerAt` % round from the top). */
function track(r: number, width: number, markerAt: number) {
  const ring = 2 * Math.PI * r;
  return `<circle cx="${C}" cy="${C}" r="${r}" fill="none" stroke="#1F1F1F" stroke-width="${width}"/>
    <circle cx="${C}" cy="${C}" r="${r}" fill="none" stroke="#8E8E93" stroke-width="${width}" stroke-linecap="round" stroke-dasharray="${(0.05 * ring).toFixed(3)} ${(0.95 * ring).toFixed(3)}" stroke-dashoffset="-${((markerAt / 100) * ring).toFixed(3)}" transform="rotate(-90 ${C} ${C})"/>`;
}

const svg = (content: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180">${content}</svg>\n`;

const large = track(40, 1.5, 58) + arcs(56, 10.5, '#F5F5F5');
const small = arcs(54, 14, '#F5F5F5');
writeFileSync(`${OUT}/logo.svg`, svg(large));
writeFileSync(`${OUT}/logo-small.svg`, svg(small));

/** The small mark reaches 61 units from the centre (r 54 + half its stroke). */
const SMALL_RADIUS = 61;

function render(file: string, size: number, content: string, scale: number, background?: string) {
  const body = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
    ${background ? `<rect width="${size}" height="${size}" fill="${background}"/>` : ''}
    <g transform="translate(${size / 2} ${size / 2}) scale(${scale}) translate(-${C} -${C})">${content}</g>
  </svg>`;
  const png = new Resvg(body, { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(`${OUT}/${file}`, png);
  console.log(`${OUT}/${file} ${size}px`);
}

// App icon and favicon: the small mark (it's what reads at launcher size), on black.
render('icon.png', 1024, small, (0.36 * 1024) / SMALL_RADIUS, '#000000');
render('favicon.png', 48, small, (0.4 * 48) / SMALL_RADIUS, '#000000');
// Adaptive icon: transparent, inside the 66% safe circle (radius 33%, a little margin); the
// background colour is in app.json. Monochrome: the same in white, for Android 13 themed icons.
const adaptive = (0.3 * 1024) / SMALL_RADIUS;
render('adaptive-foreground.png', 1024, small, adaptive);
render('adaptive-monochrome.png', 1024, small.replace('#F5F5F5', '#FFFFFF'), adaptive);
// Native splash: the boot splash's first frame (src/components/boot-splash.tsx), drawn 220dp
// wide on black: the four arcs at their Drift places, stroke 10.5, and the inner track (r 42,
// stroke 1) with its marker at the top. The boot animation starts from exactly this.
render('splash.png', 1024, track(42, 1, 0) + arcs(56, 10.5, '#F5F5F5'), 1024 / 180);
