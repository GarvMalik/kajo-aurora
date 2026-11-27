#!/usr/bin/env node
/**
 * Leakage-free verification of Kajo's CLOUD component (FORECAST_METHODOLOGY.md §9).
 *
 *   node scripts/backtest-clouds.ts [nights=21]
 *
 * Forecasts: Open-Meteo Previous Runs API, value predicted 24 h before valid time
 *            (`cloud_cover_previous_day1`) — i.e. only information available at issue time.
 * Outcomes:  FMI station cloud amount (oktas) at the nearest station with cloud reports.
 * Event:     "sky essentially clear" = observed ≤ 2/8.
 * Score:     Kajo's clear-sky fraction C = 1 − effective cloud/100 used as a forecast of the event.
 * Only dark hours (Sun below −12°) are verified, because that is when the forecast matters.
 *
 * This verifies one component only. It does NOT establish the accuracy of the overall outlook.
 */
import { effectiveCloud } from '../src/engine/weather/sky.ts';
import { fastSunAltitude } from '../src/engine/astro/astronomy.ts';
import { brierScore, brierSkillScore, expectedCalibrationError, reliabilityBins, rocAuc, type Pair } from '../src/engine/calibration/metrics.ts';

const NIGHTS = Number(process.argv[2] ?? 21);
const PLACES = [
  { name: 'Helsinki', lat: 60.17, lon: 24.94 },
  { name: 'Tampere', lat: 61.5, lon: 23.79 },
  { name: 'Oulu', lat: 65.01, lon: 25.47 },
  { name: 'Rovaniemi', lat: 66.5, lon: 25.69 },
  { name: 'Sodankylä', lat: 67.42, lon: 26.6 },
];
const MODELS = ['metno_seamless', 'ecmwf_ifs025'];
const UA = { 'User-Agent': 'KajoAurora-backtest/1.0' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const day = (d: Date) => d.toISOString().slice(0, 10);
const hourKey = (ms: number) => Math.floor(ms / 3600_000) * 3600_000;

const end = new Date(Date.now() - 2 * 86400_000);
const start = new Date(end.getTime() - NIGHTS * 86400_000);

async function forecasts(lat: number, lon: number): Promise<Map<string, Map<number, number>>> {
  const q = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: 'cloud_cover_previous_day1',
    models: MODELS.join(','),
    start_date: day(start),
    end_date: day(end),
    timeformat: 'unixtime',
  });
  const res = await fetch(`https://previous-runs-api.open-meteo.com/v1/forecast?${q}`, { headers: UA });
  const j = (await res.json()) as { hourly?: Record<string, number[]>; reason?: string };
  if (!j.hourly) throw new Error(`Open-Meteo previous runs: ${j.reason ?? res.status}`);
  const out = new Map<string, Map<number, number>>();
  for (const m of MODELS) {
    const vals = j.hourly[`cloud_cover_previous_day1_${m}`] ?? [];
    const map = new Map<number, number>();
    j.hourly.time!.forEach((t, i) => {
      const v = vals[i];
      if (typeof v === 'number') map.set(t * 1000, v);
    });
    out.set(m, map);
  }
  return out;
}

async function observations(lat: number, lon: number): Promise<Map<number, number>> {
  const best = new Map<string, Map<number, number>>();
  for (let t = start.getTime(); t < end.getTime() + 86400_000; t += 7 * 86400_000) {
    const s = new Date(t);
    const e = new Date(Math.min(t + 7 * 86400_000, end.getTime() + 86400_000));
    const q = new URLSearchParams({
      service: 'WFS',
      version: '2.0.0',
      request: 'getFeature',
      storedquery_id: 'fmi::observations::weather::multipointcoverage',
      bbox: [lon - 0.6, lat - 0.3, lon + 0.6, lat + 0.3].map((v) => v.toFixed(2)).join(','),
      starttime: s.toISOString().slice(0, 19) + 'Z',
      endtime: e.toISOString().slice(0, 19) + 'Z',
      timestep: '60',
      parameters: 'n_man',
    });
    const xml = await (await fetch(`https://opendata.fmi.fi/wfs?${q}`, { headers: UA })).text();
    const pos = (/<gmlcov:positions>([\s\S]*?)<\/gmlcov:positions>/.exec(xml)?.[1] ?? '').trim().split(/\n/);
    const val = (/<gml:doubleOrNilReasonTupleList>([\s\S]*?)<\/gml:doubleOrNilReasonTupleList>/.exec(xml)?.[1] ?? '').trim().split(/\n/);
    pos.forEach((line, i) => {
      const [la, lo, ep] = line.trim().split(/\s+/);
      const v = Number(val[i]?.trim());
      if (!ep || !Number.isFinite(v)) return;
      const key = `${la},${lo}`;
      const m = best.get(key) ?? new Map<number, number>();
      m.set(Number(ep) * 1000, v);
      best.set(key, m);
    });
    await sleep(300);
  }
  // Station with the most cloud reports.
  return [...best.values()].sort((a, b) => b.size - a.size)[0] ?? new Map();
}

const all: Record<string, Pair[]> = Object.fromEntries(MODELS.map((m) => [m, []]));
const consensus: Pair[] = [];
for (const p of PLACES) {
  const [fc, obs] = await Promise.all([forecasts(p.lat, p.lon), observations(p.lat, p.lon)]);
  let n = 0;
  for (const [t, okta] of obs) {
    const h = hourKey(t);
    if (fastSunAltitude(p, new Date(h)) > -12 || okta > 8) continue;
    const o: 0 | 1 = okta <= 2 ? 1 : 0;
    const effs: number[] = [];
    for (const m of MODELS) {
      const total = fc.get(m)?.get(h);
      if (total === undefined) continue;
      const eff = effectiveCloud({ total, low: null, mid: null, high: null }).value!;
      effs.push(eff);
      all[m]!.push({ p: 1 - eff / 100, o });
    }
    if (effs.length === MODELS.length) {
      consensus.push({ p: 1 - effs.reduce((a, b) => a + b, 0) / effs.length / 100, o });
      n++;
    }
  }
  console.log(`${p.name.padEnd(10)} ${n} verified dark hours`);
  await sleep(500);
}

const report = (label: string, pairs: Pair[]) => {
  const base = pairs.reduce((s, x) => s + x.o, 0) / pairs.length;
  console.log(
    `\n${label}: n=${pairs.length}, clear-sky base rate ${(base * 100).toFixed(1)} %` +
      `\n  Brier ${brierScore(pairs).toFixed(3)} · skill vs climatology ${brierSkillScore(pairs).toFixed(3)} · ECE ${expectedCalibrationError(pairs).toFixed(3)} · ROC AUC ${rocAuc(pairs).toFixed(3)}`,
  );
  for (const b of reliabilityBins(pairs, 5)) {
    if (b.count) console.log(`  forecast ${b.lower.toFixed(1)}–${b.upper.toFixed(1)}: n=${String(b.count).padStart(4)} mean ${b.meanForecast!.toFixed(2)} observed ${b.observedFrequency!.toFixed(2)}`);
  }
};
console.log(`\nPeriod ${day(start)} → ${day(end)}, 24-hour-ahead forecasts, dark hours only. Event: observed cloud ≤ 2/8.`);
for (const m of MODELS) report(`Model ${m}`, all[m]!);
report('Multi-model mean (as used by Kajo)', consensus);
