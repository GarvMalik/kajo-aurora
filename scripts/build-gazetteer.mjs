#!/usr/bin/env node
/**
 * Builds src/data/places-fi.json — the offline gazetteer used for private, on-device place
 * search and as the sampling network for the regional cloud map and cloud-gap finder.
 *
 * Source: Open-Meteo Geocoding API (GeoNames data, CC BY 4.0). Run once; the output is
 * committed. Requests are sequential with a delay to be polite to the free service.
 *
 *   node scripts/build-gazetteer.mjs
 */
import { writeFile } from 'node:fs/promises';

// Finnish towns, municipal centres and aurora-viewing destinations.
// "dest" marks well-known aurora/tourism destinations.
const NAMES = [
  // Lapland
  ['Rovaniemi'], ['Sodankylä'], ['Kittilä'], ['Levi', 'dest'], ['Äkäslompolo', 'dest', 'Ylläs (Äkäslompolo)'], ['Ivalo'], ['Inari'],
  ['Saariselkä', 'dest'], ['Kilpisjärvi', 'dest'], ['Hetta', 'dest', 'Enontekiö (Hetta)'], ['Utsjoki'], ['Nuorgam', 'dest'], ['Karigasniemi'],
  ['Muonio'], ['Kolari'], ['Pello'], ['Ylitornio'], ['Tornio'], ['Kemi'], ['Keminmaa'], ['Tervola'], ['Simo'], ['Ranua'], ['Posio'],
  ['Salla'], ['Savukoski'], ['Pelkosenniemi'], ['Kemijärvi'], ['Luosto', 'dest'], ['Pyhätunturi', 'dest', 'Pyhä'], ['Vuotso'], ['Kaamanen'],
  ['Sevettijärvi'], ['Raja-Jooseppi'], ['Pallas', 'dest'], ['Vikajärvi'], ['Sinettä'], ['Tankavaara', 'dest'],
  // North Ostrobothnia & Kainuu
  ['Oulu'], ['Kuusamo'], ['Ruka', 'dest'], ['Taivalkoski'], ['Pudasjärvi'], ['Ii'], ['Haukipudas'], ['Kempele'], ['Liminka'], ['Raahe'],
  ['Pyhäjärvi'], ['Haapavesi'], ['Nivala'], ['Ylivieska'], ['Kalajoki'], ['Oulainen'], ['Muhos'], ['Utajärvi'], ['Vaala'],
  ['Kajaani'], ['Suomussalmi'], ['Kuhmo'], ['Sotkamo'], ['Vuokatti', 'dest'], ['Hyrynsalmi'], ['Puolanka'], ['Paltamo'], ['Ristijärvi'], ['Hossa', 'dest'],
  // Ostrobothnia & Central Finland
  ['Kokkola'], ['Pietarsaari'], ['Vaasa'], ['Seinäjoki'], ['Lapua'], ['Kauhava'], ['Alajärvi'], ['Kurikka'], ['Kristiinankaupunki'], ['Närpiö'],
  ['Jyväskylä'], ['Jämsä'], ['Äänekoski'], ['Saarijärvi'], ['Viitasaari'], ['Keuruu'], ['Pihtipudas'], ['Karstula'], ['Kannonkoski'],
  // Savo & Karelia
  ['Kuopio'], ['Iisalmi'], ['Varkaus'], ['Pieksämäki'], ['Suonenjoki'], ['Nilsiä'], ['Mikkeli'], ['Savonlinna'], ['Juva'], ['Joensuu'],
  ['Lieksa'], ['Nurmes'], ['Kitee'], ['Ilomantsi'], ['Outokumpu'], ['Kontiolahti'], ['Koli', 'dest'],
  // Pirkanmaa, Satakunta & Southwest
  ['Tampere'], ['Nokia'], ['Ylöjärvi'], ['Kangasala'], ['Valkeakoski'], ['Sastamala'], ['Mänttä-Vilppula'], ['Virrat'], ['Parkano'], ['Ikaalinen'],
  ['Orivesi'], ['Ruovesi'], ['Kuru'], ['Pori'], ['Rauma'], ['Kankaanpää'], ['Huittinen'], ['Ulvila'], ['Turku'], ['Salo'], ['Uusikaupunki'],
  ['Naantali'], ['Loimaa'], ['Somero'], ['Mariehamn'], ['Kustavi'],
  // Häme, Uusimaa & Kymenlaakso
  ['Helsinki'], ['Espoo'], ['Vantaa'], ['Porvoo'], ['Lohja'], ['Hyvinkää'], ['Järvenpää'], ['Kirkkonummi'], ['Raasepori'], ['Hanko'], ['Loviisa'],
  ['Nuuksio', 'dest'], ['Hämeenlinna'], ['Forssa'], ['Riihimäki'], ['Lahti'], ['Heinola'], ['Padasjoki'], ['Kouvola'], ['Kotka'], ['Hamina'],
  ['Lappeenranta'], ['Imatra'], ['Parikkala'],
];

// Manual corrections applied after the automated lookup (ambiguous names in GeoNames),
// verified against Maanmittauslaitos / municipal coordinates. Re-apply if you rebuild.
export const CORRECTIONS = {
  Järvenpää: { lat: 60.4737, lon: 25.0899, admin1: 'Uusimaa' },
  Pyhäjärvi: { lat: 63.6667, lon: 25.9833, admin1: 'North Ostrobothnia' },
  Pietarsaari: { lat: 63.6749, lon: 22.7026, admin1: 'Ostrobothnia' },
  Pallas: { lat: 68.0464, lon: 24.0606, admin1: 'Lapland', name: 'Pallas (Pallastunturi)' },
  // Not found by the API (Swedish-language primary names): Kristinestad, Närpes, Mänttä, Mariehamn — added manually.
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function lookup(name) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=10&language=en&countryCode=FI&format=json`;
  const res = await fetch(url, { headers: { 'User-Agent': 'kajo-gazetteer-build/1.0' } });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const json = await res.json();
  const results = (json.results ?? []).filter((r) => r.country_code === 'FI');
  // Prefer populated places (PPL*) and exact name matches.
  results.sort((a, b) => {
    const score = (r) => (r.name === name ? 2 : 0) + (String(r.feature_code).startsWith('PPL') ? 1 : 0) + Math.log10((r.population ?? 0) + 10) / 10;
    return score(b) - score(a);
  });
  return results[0] ?? null;
}

const out = [];
for (const [name, tag, display] of NAMES) {
  try {
    const r = await lookup(name);
    if (!r) {
      console.warn('not found:', name);
    } else {
      out.push({
        id: `fi-${name.toLowerCase().replace(/[^a-z0-9äöå]+/g, '-')}`,
        name: display ?? r.name,
        admin1: r.admin1 ?? undefined,
        country: 'FI',
        lat: Math.round(r.latitude * 1e4) / 1e4,
        lon: Math.round(r.longitude * 1e4) / 1e4,
        timezone: r.timezone ?? 'Europe/Helsinki',
        population: r.population ?? undefined,
        elevation: r.elevation ?? undefined,
        kind: tag === 'dest' ? 'destination' : (r.population ?? 0) >= 20000 ? 'city' : (r.population ?? 0) >= 2000 ? 'town' : 'village',
      });
    }
  } catch (e) {
    console.warn(String(e));
  }
  await sleep(250);
}
out.sort((a, b) => b.lat - a.lat);
await writeFile(new URL('../src/data/places-fi.json', import.meta.url), JSON.stringify(out, null, 0).replace(/},{/g, '},\n{') + '\n');
console.log(`Wrote ${out.length} places.`);
