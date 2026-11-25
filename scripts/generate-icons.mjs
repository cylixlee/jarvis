// Generates the extension PNG icons from public/icon/jarvis.svg.
// Run with: node scripts/generate-icons.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

const source = readFileSync('public/icon/jarvis.svg');
const sizes = [16, 32, 48, 96, 128];

for (const size of sizes) {
  const resvg = new Resvg(source, { fitTo: { mode: 'width', value: size } });
  writeFileSync(`public/icon/${size}.png`, resvg.render().asPng());
  console.log(`public/icon/${size}.png`);
}
