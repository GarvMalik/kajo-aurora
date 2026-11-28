#!/usr/bin/env node
/**
 * Compares Kajo's /api/weather hourly model outputs against 24 h of FMI observations
 * across 5 Finnish stations, printing mean bias and MAE for temperature and wind per model.
 *
 * Usage:
 *   KAJO_BASE_URL=https://kajo-aurora.kajo-aurora.workers.dev node scripts/compare-obs.mjs
 */
const BASE = process.env.KAJO_BASE_URL ?? 'http://localhost:5173';
const STATIONS = [
  { name: 'Helsinki Kaisaniemi', lat: 60.1752, lon: 24.9446 },
  { name: 'Tampere Härmälä', lat: 61.4664, lon: 23.7513 },
  { name: 'Oulu Pellonpää', lat: 65.0121, lon: 25.4651 },
  { name: 'Rovaniemi Apukka', lat: 66.5784, lon: 26.0114 },
  { name: 'Sodankylä Tähtelä', lat: 67.3666, lon: 26.629 },
];

async function fetchFmi24h(p) {
  const now = new Date();
  const start = new Date(now.getTime() - 24 * 3600_000).toISOString().slice(0, 16) + ':00Z';
  const dLon = Math.min(2, 0.35 / Math.max(0.2, Math.cos((p.lat * Math.PI) / 180)));
  const bbox = [p.lon - dLon, p.lat - 0.35, p.lon + dLon, p.lat + 0.35].map((v) => v.toFixed(2)).join(',');
  const q = new URLSearchParams({
    service: 'WFS',
    version: '2.0.0',
    request: 'getFeature',
    storedquery_id: 'fmi::observations::weather::multipointcoverage',
    bbox,
    starttime: start,
    parameters: 't2m,ws_10min',
  });
  const text = await (await fetch(`https://opendata.fmi.fi/wfs?${q}`)).text();
  const pos = text.match(/<gmlcov:positions>([\s\S]*?)<\/gmlcov:positions>/)?.[1]?.trim().split(/\s+/).map(Number) ?? [];
  const vals = text.match(/<gml:doubleOrNilReasonTupleList>([\s\S]*?)<\/gml:doubleOrNilReasonTupleList>/)?.[1]?.trim().split(/\n/) ?? [];
  const byHour = new Map();
  for (let i = 0; i * 3 + 2 < pos.length && i < vals.length; i++) {
    const epoch = pos[i * 3 + 2];
    const [t2m, ws] = vals[i].trim().split(/\s+/).map((x) => (x === 'NaN' ? null : Number(x)));
    const h = new Date(Math.round(epoch / 3600) * 3600_000).toISOString();
    if (!byHour.has(h) && Number.isFinite(t2m)) byHour.set(h, { t2m, ws: Number.isFinite(ws) ? ws : null });
  }
  return byHour;
}

const stats = new Map();
const addStat = (id, key, err) => {
  const s = stats.get(id) ?? { tErr: [], wErr: [] };
  s[key].push(err);
  stats.set(id, s);
};

for (const st of STATIONS) {
  const [obs, wx] = await Promise.all([
    fetchFmi24h(st),
    fetch(`${BASE}/api/weather?lat=${st.lat.toFixed(2)}&lon=${st.lon.toFixed(2)}`).then((r) => r.json()),
  ]);
  for (const m of wx.weather?.models ?? []) {
    m.time.forEach((t, i) => {
      const o = obs.get(t);
      if (!o) return;
      const mt = m.temperature?.[i];
      if (typeof mt === 'number' && typeof o.t2m === 'number') addStat(m.id, 'tErr', mt - o.t2m);
      const mw = m.windSpeed?.[i];
      if (typeof mw === 'number' && typeof o.ws === 'number') addStat(m.id, 'wErr', mw - o.ws);
    });
  }
}

const summarise = (xs) => {
  if (!xs.length) return 'n=0';
  const bias = xs.reduce((a, b) => a + b, 0) / xs.length;
  const mae = xs.reduce((a, b) => a + Math.abs(b), 0) / xs.length;
  return `n=${xs.length} bias=${bias >= 0 ? '+' : ''}${bias.toFixed(2)} MAE=${mae.toFixed(2)}`;
};

console.log(`Comparison vs FMI observations across ${STATIONS.length} stations (${BASE}):`);
for (const [id, s] of stats) {
  console.log(`  ${id.padEnd(24)} temp(${summarise(s.tErr)})  wind(${summarise(s.wErr)})`);
}
