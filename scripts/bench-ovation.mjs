#!/usr/bin/env node
/** Strict cold-start benchmark of the OVATION parser (Workers free plan: 10 ms CPU).
 *   node scripts/bench-ovation.mjs */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
const { parseOvation } = await import('../src/providers/noaa/swpc.ts');
const bytes = gunzipSync(readFileSync(new URL('../tests/fixtures/noaa-ovation.json.gz', import.meta.url)));
const t = [];
for (let i = 0; i < 8; i++) {
  const t0 = performance.now();
  parseOvation(new Uint8Array(bytes), 'bench');
  t.push(performance.now() - t0);
}
console.log(`cold ${t[0].toFixed(1)} ms · warm best ${Math.min(...t.slice(1)).toFixed(1)} ms`);
