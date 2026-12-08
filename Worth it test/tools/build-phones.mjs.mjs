#!/usr/bin/env node
// Sudaro telefonų duomenų bazę: data/phones/<pirmi 6 skaitmenys>.json + data/phones/index.json
//
//   node tools/build-phones.mjs            parsiunčia OpenStreetMap ir Wikidata, sujungia su data/manual.csv
//   node tools/build-phones.mjs --offline  nieko nesiunčia: sujungia data/manual.csv su jau esančiais OSM/Wikidata įrašais
//
// Reikia tik Node 18+ (be papildomų paketų). Šalys: COUNTRIES=LT (numatyta) arba pvz. COUNTRIES=LT,LV,EE.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = process.env.PHONES_DIR || path.join(ROOT, 'data', 'phones');
const MANUAL = process.env.MANUAL_CSV || path.join(ROOT, 'data', 'manual.csv');
const UA = 'worth-it-phone-db/1.0 (+https://github.com; GitHub Actions)';
const MAX_PER_NUMBER = 5;

// nsn = leistinas numerio ilgis be šalies kodo; trunk = vidaus skambučių pirmas skaitmuo (8 – Lietuvoje)
export const COUNTRIES = {
  LT: { cc: '370', trunk: '8', nsn: [8] },
  LV: { cc: '371', trunk: '', nsn: [8] },
  EE: { cc: '372', trunk: '', nsn: [7, 8] },
  PL: { cc: '48', trunk: '', nsn: [9] },
};
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const KIND = { bank: 'bankas', atm: 'bankomatas', pharmacy: 'vaistinė', supermarket: 'prekybos centras', convenience: 'parduotuvė', restaurant: 'restoranas', cafe: 'kavinė', fast_food: 'greitas maistas', fuel: 'degalinė', post_office: 'paštas', hospital: 'ligoninė', clinic: 'klinika', doctors: 'gydytojas', dentist: 'odontologas', police: 'policija', townhall: 'savivaldybė', hotel: 'viešbutis', car_repair: 'autoservisas', insurance: 'draudimas', telecommunication: 'telekomunikacijos', estate_agent: 'nekilnojamasis turtas', school: 'mokykla', kindergarten: 'darželis', university: 'universitetas' };
const BUSINESS_KEYS = ['amenity', 'shop', 'office', 'craft', 'healthcare', 'tourism', 'leisure', 'club'];
const PHONE_KEYS = ['phone', 'contact:phone', 'mobile', 'contact:mobile'];

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- numerių ir tekstų valymas ---------- */

// Paverčia užrašymą (+370 5 233 3060, 8 5 233 3060, 0037052333060 ...) į skaitmenų eilutę su šalies kodu (37052333060).
// Neatpažintą numerį grąžina kaip null.
export function canon(raw, iso = 'LT') {
  let s = String(raw || '').trim().replace(/^tel:/i, '').replace(/\(\s*0\s*\)/g, '');
  const plus = s.startsWith('+');
  let d = s.replace(/\D/g, '');
  if (!d) return null;
  let intl = plus;
  if (!plus && d.startsWith('00')) { d = d.slice(2); intl = true; }
  const all = Object.values(COUNTRIES);
  if (intl) {
    const c = all.find((c) => d.startsWith(c.cc) && c.nsn.includes(d.length - c.cc.length));
    return c ? d : null;
  }
  const c = COUNTRIES[iso];
  if (!c) return null;
  if (c.trunk && d.startsWith(c.trunk) && c.nsn.includes(d.length - c.trunk.length)) return c.cc + d.slice(c.trunk.length);
  if (c.nsn.includes(d.length)) return c.cc + d;
  if (d.startsWith(c.cc) && c.nsn.includes(d.length - c.cc.length)) return d;
  return null;
}
// Viename lauke gali būti keli numeriai (atskirti ; , / „ir“ ar tarpu prieš +)
export function canonAll(raw, iso = 'LT') {
  const out = [];
  String(raw || '').split(/[;,\/]|\s+(?:ir|or|and|arba)\s+|\s(?=\+)/i).forEach((part) => {
    const k = canon(part, iso);
    if (k && !out.includes(k)) out.push(k);
  });
  return out;
}
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/* ---------- šaltiniai ---------- */

async function overpass(query) {
  let last;
  for (let round = 0; round < 3; round++) {
    for (const ep of OVERPASS) {
      try {
        const r = await fetch(ep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
          body: 'data=' + encodeURIComponent(query),
          signal: AbortSignal.timeout(300000),
        });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        const els = j.elements || [];
        if (j.remark && !els.length && /error|timed out|out of memory/i.test(j.remark)) throw new Error(String(j.remark).slice(0, 120));
        return els;
      } catch (e) {
        last = e;
        log(`  Overpass ${ep}: ${e.message}`);
      }
    }
    await sleep(15000 * (round + 1));
  }
  throw new Error('Overpass nepasiekiamas: ' + (last && last.message));
}

export function osmEntries(elements, iso) {
  const out = [];
  for (const el of elements) {
    const t = el.tags || {};
    const name = clean(t.name || t.brand || t.operator, 120);
    if (!name || !BUSINESS_KEYS.some((k) => t[k])) continue;   // be pavadinimo ar be verslo žymos – praleidžiame
    let kind = null;
    for (const k of ['amenity', 'shop', 'office', 'craft', 'healthcare']) {
      if (t[k]) { kind = KIND[t[k]] || (k === 'office' && t[k] === 'yes' ? 'biuras' : null); if (kind) break; }
    }
    const street = t['addr:street'] ? t['addr:street'] + (t['addr:housenumber'] ? ' ' + t['addr:housenumber'] : '') : '';
    const addr = clean([street, t['addr:city']].filter(Boolean).join(', '), 120) || null;
    const keys = new Set();
    for (const pk of PHONE_KEYS) canonAll(t[pk], iso).forEach((k) => keys.add(k));
    for (const key of keys) out.push({ key, n: name, k: kind, a: addr, s: 'osm' });
  }
  return out;
}

async function fetchOsm(iso) {
  log(`OpenStreetMap: ${iso}…`);
  const q = `[out:json][timeout:250];area["ISO3166-1"="${iso}"][admin_level=2]->.a;(` +
    PHONE_KEYS.map((k) => `nwr(area.a)["${k}"];`).join('') + `);out tags;`;
  const els = await overpass(q);
  const rows = osmEntries(els, iso);
  log(`  objektų su telefonu: ${els.length}, įrašų: ${rows.length}`);
  return rows;
}

export function wdEntries(bindings) {
  const out = [];
  for (const b of bindings || []) {
    const name = clean(b.itemLabel && b.itemLabel.value, 120);
    if (!name || /^Q\d+$/.test(name) || !b.tel) continue;
    const desc = b.itemDescription ? clean(b.itemDescription.value, 80) : null;
    for (const key of canonAll(b.tel.value, 'LT')) out.push({ key, n: name, k: desc || null, a: null, s: 'wikidata' });
  }
  return out;
}

async function fetchWikidata(ccs) {
  log('Wikidata…');
  const rx = '^(\\\\+|00)?(' + ccs.join('|') + ')';
  const q = 'SELECT ?item ?itemLabel ?itemDescription ?tel WHERE { ?item wdt:P1329 ?tel . ' +
    'FILTER(REGEX(REPLACE(STR(?tel), "[^0-9+]", ""), "' + rx + '")) ' +
    'FILTER NOT EXISTS { ?item wdt:P31 wd:Q5 } ' +
    'SERVICE wikibase:label { bd:serviceParam wikibase:language "lt,en". } }';
  const r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), {
    headers: { 'User-Agent': UA, Accept: 'application/sparql-results+json' },
    signal: AbortSignal.timeout(120000),
  });
  if (!r.ok) throw new Error('Wikidata http ' + r.status);
  const j = await r.json();
  const rows = wdEntries(j.results && j.results.bindings);
  log(`  įrašų: ${rows.length}`);
  return rows;
}

/* ---------- mūsų pačių sąrašas (data/manual.csv) ---------- */

// CSV skaitytuvas (RFC 4180). Skirtukas – kablelis, nes tik tokį CSV GitHub rodo kaip lentelę.
// Laukai, kuriuose yra kablelių, rašomi kabutėse: "SEB bankas (privatiems klientams, sukčiavimas)".
// Kabutės lauke dvigubinamos: "Pavadinimas ""su kabutėmis""". Eilutės, prasidedančios #, praleidžiamos.
export function parseCsv(text, delim) {
  const recs = [];
  let cells = [];
  let cur = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  const endField = () => { cells.push(cur); cur = ''; };
  const endRecord = () => { endField(); recs.push({ line: start, cells }); cells = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else quoted = false;
      } else {
        if (ch === '\n') line++;
        cur += ch;
      }
    } else if (ch === '"' && cur.trim() === '') {
      quoted = true; cur = '';
    } else if (ch === '#' && !cells.length && cur.trim() === '') {   // komentaras iki eilutės pabaigos
      cur = '';
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? text.length : nl - 1;
    } else if (ch === delim) {
      endField();
    } else if (ch === '\n') {
      endRecord(); line++; start = line;
    } else if (ch !== '\r') {
      cur += ch;
    }
  }
  if (cur !== '' || cells.length) endRecord();
  return recs;
}

// Skirtuką nustato pagal pirmą eilutę (kabutėse esančių ženklų neskaičiuoja): kablelis – numatytasis,
// bet suprantami ir senieji failai su kabliataškiu ar tabuliacija.
export function detectDelimiter(text) {
  const first = text.split(/\r?\n/).find((l) => l.trim() && !l.trim().startsWith('#')) || '';
  const count = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (const ch of first) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in count) count[ch]++;
  }
  return [',', ';', '\t'].reduce((best, d) => (count[d] > count[best] ? d : best), ',');
}

export function parseManual(text) {
  const rows = [];
  const body = text.replace(/^\uFEFF/, '');
  parseCsv(body, detectDelimiter(body)).forEach(({ line, cells }) => {
    const c = cells.map((x) => x.trim());
    if (!c.some(Boolean)) return;                              // tuščia eilutė
    if (/^(numeris|telefonas|number)$/i.test(c[0])) return;   // antraštė
    const keys = canonAll(c[0], 'LT');
    const name = clean(c[1], 120);
    if (!keys.length || !name) { log(`  manual.csv ${line} eilutė praleista (neatpažintas numeris arba nėra pavadinimo): ${c.join(' | ').slice(0, 60)}`); return; }
    for (const key of keys) rows.push({ key, n: name, k: clean(c[2], 80) || null, a: clean(c[3], 120) || null, s: 'manual' });
  });
  return rows;
}

/* ---------- esamos bazės skaitymas ir rašymas ---------- */

// Bazės aprašas. Failas vadinasi index.json (ne _index.json): GitHub Pages ir kai kurie kiti serveriai
// neskelbia failų, kurių pavadinimas prasideda „_“, todėl puslapis jo negalėtų atsisiųsti.
const INDEX_FILE = 'index.json';
const LEGACY_INDEX_FILE = '_index.json';
function readIndex(dir) {
  for (const f of [INDEX_FILE, LEGACY_INDEX_FILE]) {
    try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (_) { /* nėra */ }
  }
  return null;
}

function readShards(dir) {
  const rows = [];
  if (!fs.existsSync(dir)) return rows;
  for (const f of fs.readdirSync(dir)) {
    if (!/^\d+\.json$/.test(f)) continue;
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const key of Object.keys(j)) for (const e of j[key]) rows.push({ key, n: e.n, k: e.k || null, a: e.a || null, s: e.s });
  }
  return rows;
}

const SRC_ORDER = { manual: 0, wikidata: 1, osm: 2 };
export function toShards(rows) {
  const shards = {};
  const seen = new Set();
  rows.slice().sort((x, y) => (SRC_ORDER[x.s] - SRC_ORDER[y.s]) || x.n.localeCompare(y.n)).forEach((r) => {
    const id = r.key + '|' + r.n.toLowerCase();
    if (seen.has(id)) return;
    seen.add(id);
    const sh = r.key.slice(0, 6);
    const list = ((shards[sh] = shards[sh] || {})[r.key] = shards[sh][r.key] || []);
    if (list.length >= MAX_PER_NUMBER) return;
    const e = { n: r.n, s: r.s };
    if (r.k) e.k = r.k;
    if (r.a) e.a = r.a;
    list.push(e);
  });
  return shards;
}

export function writeDb(rows, dir, ccs, now = new Date()) {
  const shards = toShards(rows);
  const names = Object.keys(shards).sort();
  const files = {};
  for (const sh of names) {
    const sorted = {};
    Object.keys(shards[sh]).sort().forEach((k) => { sorted[k] = shards[sh][k]; });
    files[sh + '.json'] = JSON.stringify(sorted);
  }
  const hash = crypto.createHash('sha1').update(names.map((n) => n + files[n + '.json']).join('\n')).digest('hex').slice(0, 12);
  const sources = { manual: 0, osm: 0, wikidata: 0 };
  let numbers = 0;
  for (const sh of names) for (const k of Object.keys(shards[sh])) { numbers++; shards[sh][k].forEach((e) => { sources[e.s]++; }); }
  const present = new Set(ccs);
  for (const sh of names) Object.values(COUNTRIES).forEach((c) => { if (sh.startsWith(c.cc)) present.add(c.cc); });

  fs.mkdirSync(dir, { recursive: true });
  const idxPath = path.join(dir, INDEX_FILE);
  const prev = readIndex(dir);
  if (prev && fs.existsSync(idxPath) && prev.hash === hash && JSON.stringify(prev.cc) === JSON.stringify([...present].sort())) {
    log('Pakeitimų nėra.');
    return { changed: false, numbers, shards: names.length };
  }
  for (const f of fs.readdirSync(dir)) if (/^\d+\.json$/.test(f) && !files[f]) fs.unlinkSync(path.join(dir, f));   // nebereikalingi failai
  fs.rmSync(path.join(dir, LEGACY_INDEX_FILE), { force: true });   // senas pavadinimas
  for (const f of Object.keys(files)) fs.writeFileSync(path.join(dir, f), files[f]);
  const idx = { updated: now.toISOString().slice(0, 10), numbers, cc: [...present].sort(), sources, hash, shards: names };
  fs.writeFileSync(idxPath, JSON.stringify(idx));
  log(`Išsaugota: ${numbers} numerių, ${names.length} failų (${JSON.stringify(sources)}).`);
  return { changed: true, numbers, shards: names.length };
}

/* ---------- pagrindinė eiga ---------- */

export async function main(argv = process.argv.slice(2)) {
  const offline = argv.includes('--offline');
  const wanted = (process.env.COUNTRIES || 'LT').split(',').map((s) => s.trim().toUpperCase()).filter((c) => COUNTRIES[c]);
  if (!wanted.length) throw new Error('Nežinoma šalis. Leidžiama: ' + Object.keys(COUNTRIES).join(', '));
  const ccs = wanted.map((c) => COUNTRIES[c].cc);
  const existing = readShards(OUT).filter((r) => r.s !== 'manual');
  if (offline) {   // be atsisiuntimo išlaikome tas šalis, kurios bazėje jau yra
    try { readIndex(OUT).cc.forEach((c) => { if (!ccs.includes(c)) ccs.push(c); }); } catch (_) { /* nėra */ }
  }
  let auto;
  if (offline) {
    log(`Be atsisiuntimo: paliekami esami OSM/Wikidata įrašai (${existing.length}).`);
    auto = existing;
  } else {
    const osm = [];
    for (const iso of wanted) osm.push(...await fetchOsm(iso));      // nepavykus – skriptas sustoja, bazė nekeičiama
    let wd;
    try { wd = await fetchWikidata(ccs); }
    catch (e) { log('  Wikidata nepavyko (' + e.message + '), paliekami ankstesni Wikidata įrašai.'); wd = existing.filter((r) => r.s === 'wikidata'); }
    auto = osm.concat(wd);
  }
  const manual = fs.existsSync(MANUAL) ? parseManual(fs.readFileSync(MANUAL, 'utf8')) : [];
  log(`Mūsų sąraše (manual.csv): ${manual.length} įrašų.`);
  return writeDb(manual.concat(auto), OUT, ccs);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('KLAIDA:', e.message); process.exit(1); });
}
