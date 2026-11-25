// Generates docs/banner.png from the bare mark + the IBM Plex Sans wordmark.
// Run with: pnpm banner  (or node scripts/generate-banner.mjs)
//
// Fontsource ships WOFF2 only and resvg cannot read WOFF2 directly. Note that
// resvg's `fontBuffers` silently falls back to the system font even for a valid
// TTF; only `fontFiles` actually registers it. So the decompressed TTF is
// written to a temp file for the duration of the render.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { decompress } from 'wawoff2';

const FONT = 'node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2';
const W = 1600;
const H = 400;
const ICON = 224;
const TEXT_SIZE = 160;
const TRACKING = -1;
const GAP = 64;

const MARK = `<path d="M 280.9 73.7 A 184 184 0 0 1 426.3 325.6 M 401.4 368.7 A 184 184 0 0 1 110.6 368.7 M 85.7 325.6 A 184 184 0 0 1 231.1 73.7" fill="none" stroke="url(#fg)" stroke-width="48" stroke-linecap="butt"/><circle cx="256" cy="256" r="72" fill="url(#fg)"/>`;

function banner(iconX, textX) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#FDFEFF"/><stop offset="1" stop-color="#E7EDF5"/>
    </linearGradient>
    <linearGradient id="fg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1E2A78"/><stop offset="1" stop-color="#3D5AFE"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <g transform="translate(${iconX} ${(H - ICON) / 2}) scale(${ICON / 512})">${MARK}</g>
  <text x="${textX}" y="${H / 2}" dominant-baseline="central"
    font-family="IBM Plex Sans" font-size="${TEXT_SIZE}" font-weight="600"
    letter-spacing="${TRACKING}" fill="#141C33">Jarvis</text>
</svg>`;
}

const iconX = 373;
const svg = banner(iconX, iconX + ICON + GAP);
writeFileSync('docs/banner.svg', svg);

const dir = mkdtempSync(join(tmpdir(), 'jarvis-banner-'));
const ttfPath = join(dir, 'plex.ttf');
try {
  writeFileSync(ttfPath, await decompress(readFileSync(FONT)));
  const png = new Resvg(svg, {
    fitTo: { mode: 'width', value: W },
    font: { fontFiles: [ttfPath] },
  }).render().asPng();
  // resvg fails silently when a font cannot be registered. If the output is
  // byte-identical to a render without the font, we are looking at a fallback.
  const fallback = new Resvg(svg, { fitTo: { mode: 'width', value: W } }).render().asPng();
  if (Buffer.compare(png, fallback) === 0) {
    throw new Error('IBM Plex Sans did not load; refusing to write a fallback banner.');
  }
  writeFileSync('docs/banner.png', png);
  console.log('docs/banner.png', png.length, 'bytes');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
