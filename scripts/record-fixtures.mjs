#!/usr/bin/env node
/**
 * Records real upstream responses into tests/fixtures (gzipped) so adapter tests run
 * offline against genuine payload formats. Re-run when a provider changes its format.
 *
 *   node scripts/record-fixtures.mjs
 */
import { writeFile, mkdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const UA = 'KajoAurora-fixtures/1.0 (test fixture recording)';
const dir = new URL('../tests/fixtures/', import.meta.url);
await mkdir(dir, { recursive: true });

const iso = (d) => d.toISOString().slice(0, 16) + ':00Z';
const now = new Date();

const targets = [
  ['noaa-ovation.json.gz', 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json'],
  ['noaa-kp-forecast.json.gz', 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json'],
  ['noaa-kp-1m.json.gz', 'https://services.swpc.noaa.gov/json/planetary_k_index_1m.json'],
  ['noaa-rtsw-mag.json.gz', 'https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json', 320_000],
  ['noaa-rtsw-wind.json.gz', 'https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json', 520_000],
  ['noaa-alerts.json.gz', 'https://services.swpc.noaa.gov/products/alerts.json'],
  [
    'fmi-magnetometer.xml.gz',
    `https://opendata.fmi.fi/wfs?service=WFS&version=2.0.0&request=getFeature&storedquery_id=fmi::observations::magnetometer::simple&starttime=${iso(new Date(now - 65 * 60e3))}&endtime=${iso(now)}&timestep=1&parameters=MAGNX_PT1M_AVG`,
  ],
  [
    'fmi-observations.xml.gz',
    `https://opendata.fmi.fi/wfs?service=WFS&version=2.0.0&request=getFeature&storedquery_id=fmi::observations::weather::multipointcoverage&bbox=22.66,60.95,24.86,62.05&starttime=${iso(new Date(now - 90 * 60e3))}&parameters=t2m,n_man,vis,ws_10min,wg_10min,wawa`,
  ],
  ['metno-complete.json.gz', 'https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=61.5&lon=23.75', 0, { 'User-Agent': UA }],
  [
    'openmeteo-point.json.gz',
    'https://api.open-meteo.com/v1/forecast?latitude=61.500&longitude=23.750&hourly=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,temperature_2m,apparent_temperature,wind_gusts_10m,precipitation,snowfall&models=metno_seamless,ecmwf_ifs025,icon_seamless&forecast_hours=60&past_hours=2&wind_speed_unit=ms&timezone=auto&timeformat=unixtime',
  ],
  [
    'openmeteo-grid.json.gz',
    'https://api.open-meteo.com/v1/forecast?latitude=61.5,65.0,68.9&longitude=23.75,25.47,27.03&hourly=cloud_cover,cloud_cover_high,wind_gusts_10m,snowfall&models=metno_seamless,ecmwf_ifs025&forecast_hours=30&wind_speed_unit=ms&timeformat=unixtime',
  ],
];

for (const [name, url, maxBytes = 0, headers = {}] of targets) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let buf = Buffer.from(await res.arrayBuffer());
    if (maxBytes && buf.length > maxBytes) buf = buf.subarray(0, maxBytes);
    await writeFile(new URL(name, dir), gzipSync(buf));
    console.log(`${name}: ${buf.length} bytes`);
  } catch (e) {
    console.warn(`${name}: FAILED ${e}`);
  }
  await new Promise((r) => setTimeout(r, 300));
}
await writeFile(new URL('RECORDED_AT.txt', dir), `${now.toISOString()}\n`);
