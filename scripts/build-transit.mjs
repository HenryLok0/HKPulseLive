#!/usr/bin/env node
// HKPulseLive transport open-data builder.
// Downloads (cached in ../raw), parses and normalises:
//   1. Transport Department GTFS "headway" feed (Traditional Chinese), DATA.GOV.HK
//      - franchised bus, green minibus, ferry, tram, Peak Tram. NO MTR/Light Rail.
//   2. MTR Corporation open-data CSVs (heavy rail lines/stations, Light Rail routes/stops)
//      - station order/names only, NO coordinates, NO headways/times.
// Output: ../out/transit.json + ../out/manifest.json
// Plain Node.js >= 18, no external dependencies.
// Usage: node scripts/build-transit.mjs [--force] [--offline]
//   --force    re-download even if raw/ cache exists
//   --offline  never download; fail if cache is missing
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'raw');
const OUT = join(ROOT, 'out');
mkdirSync(RAW, { recursive: true });
mkdirSync(OUT, { recursive: true });

const FORCE = process.argv.includes('--force');
const OFFLINE = process.argv.includes('--offline');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 HKPulseLive-opendata/1.0';

const GTFS_BASE = 'https://static.data.gov.hk/td/pt-headway-tc';
const SOURCES = [
  // GTFS files actually used
  ...['agency.txt', 'routes.txt', 'stops.txt', 'trips.txt', 'stop_times.txt', 'frequencies.txt', 'calendar.txt']
    .map((f) => ({ key: `gtfs-${f}`, file: `pt-headway-${f}`, url: `${GTFS_BASE}/${f}`, group: 'td-gtfs', required: true })),
  // Optional GTFS files probed so the manifest can state whether they exist.
  // As of 2026-12-23 both return HTTP 403 (no shapes / feed_info in this feed).
  ...['shapes.txt', 'feed_info.txt']
    .map((f) => ({ key: `gtfs-${f}`, file: `pt-headway-${f}`, url: `${GTFS_BASE}/${f}`, group: 'td-gtfs', required: false })),
  { key: 'mtr-lines', file: 'mtr_lines_and_stations.csv', url: 'https://opendata.mtr.com.hk/data/mtr_lines_and_stations.csv', group: 'mtr', required: true },
  { key: 'lrt-routes', file: 'light_rail_routes_and_stops.csv', url: 'https://opendata.mtr.com.hk/data/light_rail_routes_and_stops.csv', group: 'mtr', required: true },
];

async function fetchSource(src) {
  const path = join(RAW, src.file);
  if (existsSync(path) && !FORCE && statSync(path).size > 0) {
    // A cached optional file that is really an XML error body counts as "absent".
    const head = readFileSync(path, 'utf8').slice(0, 60);
    const absent = !src.required && head.includes('<Error>');
    return { ...src, path, status: absent ? 'absent (cached error body)' : 'cached', httpStatus: absent ? 403 : null };
  }
  if (OFFLINE) {
    if (src.required) throw new Error(`--offline but cache missing: ${src.file}`);
    return { ...src, path, status: 'absent (offline, no cache)', httpStatus: null };
  }
  const res = await fetch(src.url, { headers: { 'User-Agent': UA } });
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(path, buf);
  if (!res.ok && src.required) throw new Error(`Download failed ${res.status} ${src.url}`);
  return { ...src, path, status: res.ok ? 'downloaded' : `absent (HTTP ${res.status})`, httpStatus: res.status };
}

// ---------- CSV parsing (quoted fields, CRLF, BOM) ----------
function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const header = rows[0];
  return rows.slice(1)
    .filter((r) => r.some((v) => v !== ''))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}
const readCsv = (path) => parseCsv(readFileSync(path, 'utf8'));

// ---------- helpers ----------
const q5 = (x) => Math.round(x * 1e5) / 1e5;
const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const toMin = (hhmmss) => {
  if (!hhmmss) return null;
  const [h, m, s] = hhmmss.split(':').map(Number);
  return h * 60 + m + (s || 0) / 60;
};
const fmtTime = (min) => {
  if (min == null || !isFinite(min)) return null;
  const t = Math.round(min);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

// GTFS stop_name is a pipe-joined list of per-operator variants, e.g.
// "[CTB] 曉翠街, 小西灣道|[KMB+CTB] 曉翠街/<BR>曉翠街, 小西灣道|[KMB] 曉翠街"
// Pick the most frequent cleaned candidate (strip [agency], <BR>, ", road" suffix);
// tie-break shortest. This yields "曉翠街".
function cleanStopName(raw) {
  const cands = [];
  for (const part of String(raw).split('|')) {
    const seg = part.replace(/^\[[^\]]+\]\s*/, '').replace(/<BR>/gi, '/');
    for (let s of seg.split('/')) {
      s = s.replace(/,.*$/, '').trim();
      if (s) cands.push(s);
    }
  }
  if (!cands.length) return String(raw).trim();
  const freq = new Map();
  for (const c of cands) freq.set(c, (freq.get(c) || 0) + 1);
  return [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
}
const cleanRouteLong = (s) =>
  String(s || '').replace(/\(持有樂悠卡[^)]*\)/g, '').replace(/\([^)]*(收費|費用)[^)]*\)/g, '').trim();

const MODE_BY_AGENCY = {
  GMB: 'minibus', FERRY: 'ferry', TRAM: 'tram', PTRAM: 'tram',
  KMB: 'bus', CTB: 'bus', LWB: 'bus', NLB: 'bus', LRTFeeder: 'bus',
  XB: 'bus', DB: 'bus', PI: 'bus', 'KMB+CTB': 'bus', 'LWB+CTB': 'bus',
};
// Display labels only (line codes/names are not in the MTR CSV).
const MTR_LINE_NAME_ZH = {
  AEL: '機場快綫', TCL: '東涌綫', TML: '屯馬綫', TKL: '將軍澳綫', EAL: '東鐵綫',
  SIL: '南港島綫', TWL: '荃灣綫', ISL: '港島綫', KTL: '觀塘綫', DRL: '迪士尼綫',
};

// ---------- download ----------
const fetched = [];
for (const src of SOURCES) {
  const r = await fetchSource(src);
  fetched.push(r);
  console.log(`${r.status.padEnd(28)} ${r.file}`);
}
const byKey = Object.fromEntries(fetched.map((f) => [f.key, f]));

// ---------- GTFS ----------
const agencies = readCsv(byKey['gtfs-agency.txt'].path);
const gtfsRoutes = readCsv(byKey['gtfs-routes.txt'].path);
const gtfsStops = readCsv(byKey['gtfs-stops.txt'].path);
const gtfsTrips = readCsv(byKey['gtfs-trips.txt'].path);
const gtfsFreq = readCsv(byKey['gtfs-frequencies.txt'].path);
const gtfsCal = readCsv(byKey['gtfs-calendar.txt'].path);

const operatorNameZh = Object.fromEntries(agencies.map((a) => [a.agency_id, a.agency_name]));
const routeById = new Map(gtfsRoutes.map((r) => [r.route_id, r]));
const stopById = new Map(gtfsStops.map((s) => [s.stop_id, s]));

// service_id -> [Mon..Sun] 0/1
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const serviceMask = new Map(gtfsCal.map((c) => [c.service_id, DAYS.map((d) => Number(c[d]) || 0)]));
const isWeekdayService = (sid) => {
  const m = serviceMask.get(sid);
  return !!m && m[0] && m[1] && m[2] && m[3] && m[4];
};

// frequencies: trip_id -> {start,end,headwayMin} (one row per trip in this feed)
const freqByTrip = new Map();
for (const f of gtfsFreq) {
  freqByTrip.set(f.trip_id, { start: toMin(f.start_time), end: toMin(f.end_time), headwayMin: Number(f.headway_secs) / 60 });
}

// trips: trip_id format is "<route_id>-<direction>-<service_id>-<HHMM departure>"
const tripInfo = new Map();
let tripIdMismatch = 0;
for (const t of gtfsTrips) {
  const p = t.trip_id.split('-');
  if (p[0] !== t.route_id) tripIdMismatch++;
  tripInfo.set(t.trip_id, {
    routeId: t.route_id, direction: p[1] || '1', serviceId: t.service_id,
    departMin: p[3] ? Number(p[3].slice(0, 2)) * 60 + Number(p[3].slice(2)) : null,
    weekday: isWeekdayService(t.service_id),
  });
}

// stop_times: 1.39M rows, no quoted fields. Only first/last rows carry times.
// Build per-trip ordered stop list + run duration.
const tripStops = new Map(); // trip_id -> [{seq, stopId}]
const tripRunMin = new Map();
{
  const text = readFileSync(byKey['gtfs-stop_times.txt'].path, 'utf8');
  const lines = text.split('\n');
  const firstDep = new Map(), lastArr = new Map();
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const f = line.split(',');
    const [tripId, arr, dep, stopId, seq] = f;
    if (!tripStops.has(tripId)) tripStops.set(tripId, []);
    tripStops.get(tripId).push({ seq: Number(seq), stopId });
    if (dep && !firstDep.has(tripId)) firstDep.set(tripId, toMin(dep));
    if (arr) lastArr.set(tripId, toMin(arr));
  }
  for (const [tripId, dep] of firstDep) {
    const arr = lastArr.get(tripId);
    if (arr != null && arr > dep) tripRunMin.set(tripId, arr - dep);
  }
  for (const list of tripStops.values()) list.sort((a, b) => a.seq - b.seq);
}

// Group trips by route+direction; choose the representative (most common
// weekday) stop pattern. Variants (short workings / special departures) are
// counted for the manifest but not emitted as separate routes.
const groups = new Map(); // key routeId|dir -> {routeId, direction, trips:[]}
for (const [tripId, info] of tripInfo) {
  const key = `${info.routeId}|${info.direction}`;
  if (!groups.has(key)) groups.set(key, { routeId: info.routeId, direction: info.direction, trips: [] });
  groups.get(key).trips.push(tripId);
}

const PEAK = [[7 * 60, 9.5 * 60], [17 * 60, 19.5 * 60]];
const OFFPEAK = [[9.5 * 60, 17 * 60], [19.5 * 60, 23 * 60]];
const ALLDAY = [[6 * 60, 23 * 60]];
const overlap = (a0, a1, windows) =>
  windows.reduce((sum, [w0, w1]) => sum + Math.max(0, Math.min(a1, w1) - Math.max(a0, w0)), 0);

function headways(weekdayTrips) {
  const periods = weekdayTrips.map((id) => freqByTrip.get(id)).filter(Boolean);
  if (periods.length) {
    const weighted = (windows) => {
      let num = 0, den = 0;
      for (const p of periods) {
        const w = overlap(p.start, p.end, windows);
        if (w > 0) { num += p.headwayMin * w; den += w; }
      }
      return den ? num / den : null;
    };
    return {
      typical: weighted(ALLDAY), peak: weighted(PEAK), offpeak: weighted(OFFPEAK),
      source: 'frequencies.txt (duration-weighted mean of headway periods, weekday service)',
    };
  }
  // Exact-schedule route: derive from gaps between weekday departures.
  const deps = weekdayTrips.map((id) => tripInfo.get(id).departMin)
    .filter((x) => x != null).sort((a, b) => a - b);
  const gapsIn = (windows) => {
    const gaps = [];
    for (let i = 1; i < deps.length; i++) {
      const mid = (deps[i] + deps[i - 1]) / 2;
      if (windows.some(([w0, w1]) => mid >= w0 && mid < w1)) gaps.push(deps[i] - deps[i - 1]);
    }
    return gaps.length >= 1 ? median(gaps) : null;
  };
  return {
    typical: gapsIn(ALLDAY), peak: gapsIn(PEAK), offpeak: gapsIn(OFFPEAK),
    source: 'derived from gaps between exact weekday departures (median)',
  };
}

// ---------- stops output (built incrementally, deduplicated) ----------
const outStops = [];           // [id, nameZh, lat, lng, mode]
const stopIndexByKey = new Map(); // dedup key -> index
const stopNameEn = {};         // index -> English name (MTR/LRT only; GTFS tc has none)
let mergedDuplicateStops = 0;

function addStop(id, nameZh, lat, lng, mode, nameEn) {
  // Dedup within mode only: an MTR station and a same-named bus stop at the
  // same point stay separate entries (mode/id stay truthful; proximity = transfer).
  const key = lat == null ? `nocoord|${id}` : `${mode}|${nameZh}|${lat}|${lng}`;
  if (stopIndexByKey.has(key)) {
    mergedDuplicateStops++;
    return stopIndexByKey.get(key);
  }
  const idx = outStops.length;
  outStops.push([id, nameZh, lat, lng, mode]);
  stopIndexByKey.set(key, idx);
  if (nameEn) stopNameEn[idx] = nameEn;
  return idx;
}

// First pass over GTFS groups to know each stop's serving modes (for stop mode).
const groupData = [];
let totalPatterns = 0, variantTrips = 0, routesWithVariants = 0;
for (const g of groups.values()) {
  const route = routeById.get(g.routeId);
  if (!route) continue;
  const weekdayTrips = g.trips.filter((id) => tripInfo.get(id).weekday);
  const basis = weekdayTrips.length ? weekdayTrips : g.trips;
  const patternCount = new Map();
  for (const id of basis) {
    const stops = (tripStops.get(id) || []).map((s) => s.stopId);
    if (!stops.length) continue;
    const key = stops.join(',');
    patternCount.set(key, (patternCount.get(key) || 0) + 1);
  }
  if (!patternCount.size) continue;
  const [bestKey, bestCount] = [...patternCount.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].split(',').length - a[0].split(',').length)[0];
  totalPatterns += patternCount.size;
  if (patternCount.size > 1) routesWithVariants++;
  variantTrips += basis.length - bestCount;
  groupData.push({
    ...g, route, weekdayTrips, basis,
    patternStopIds: bestKey.split(','),
    patternTrips: basis.filter((id) => (tripStops.get(id) || []).map((s) => s.stopId).join(',') === bestKey),
    distinctPatterns: patternCount.size,
  });
}

const stopModeVotes = new Map(); // gtfs stop_id -> Map(mode -> count)
for (const g of groupData) {
  const mode = MODE_BY_AGENCY[g.route.agency_id] || 'other';
  for (const sid of g.patternStopIds) {
    if (!stopModeVotes.has(sid)) stopModeVotes.set(sid, new Map());
    const m = stopModeVotes.get(sid);
    m.set(mode, (m.get(mode) || 0) + 1);
  }
}
const MODE_PRIORITY = { ferry: 4, tram: 3, minibus: 2, bus: 1, other: 0 };
function primaryMode(sid) {
  const votes = stopModeVotes.get(sid);
  if (!votes) return 'other';
  return [...votes.entries()].sort((a, b) =>
    b[1] - a[1] || (MODE_PRIORITY[b[0]] || 0) - (MODE_PRIORITY[a[0]] || 0))[0][0];
}

const gtfsStopIndex = new Map(); // gtfs stop_id -> output index
function gtfsStopIdx(sid) {
  if (gtfsStopIndex.has(sid)) return gtfsStopIndex.get(sid);
  const s = stopById.get(sid);
  const nameZh = cleanStopName(s ? s.stop_name : sid);
  const lat = s && s.stop_lat ? q5(Number(s.stop_lat)) : null;
  const lng = s && s.stop_lon ? q5(Number(s.stop_lon)) : null;
  const numericId = /^\d+$/.test(sid) ? Number(sid) : sid;
  const idx = addStop(numericId, nameZh, lat, lng, primaryMode(sid));
  gtfsStopIndex.set(sid, idx);
  return idx;
}

// ---------- GTFS routes output ----------
const outRoutes = [];
let headwayFreqRoutes = 0, headwayExactRoutes = 0, headwayMissingRoutes = 0;
for (const g of groupData.sort((a, b) =>
  Number(a.routeId) - Number(b.routeId) || a.direction.localeCompare(b.direction))) {
  const mode = MODE_BY_AGENCY[g.route.agency_id] || 'other';
  const stopIdx = [];
  for (const sid of g.patternStopIds) {
    const idx = gtfsStopIdx(sid);
    if (stopIdx[stopIdx.length - 1] !== idx) stopIdx.push(idx); // collapse consecutive dup
  }
  const basis = g.weekdayTrips.length ? g.weekdayTrips : g.trips;
  let first = null, last = null;
  for (const id of basis) {
    const fr = freqByTrip.get(id);
    const start = fr ? fr.start : tripInfo.get(id).departMin;
    const end = fr ? fr.end : tripInfo.get(id).departMin;
    if (start != null) first = first == null ? start : Math.min(first, start);
    if (end != null) last = last == null ? end : Math.max(last, end);
  }
  const hw = headways(basis);
  if (hw.typical == null) headwayMissingRoutes++;
  else if (hw.source.startsWith('frequencies')) headwayFreqRoutes++;
  else headwayExactRoutes++;
  const runSamples = g.patternTrips.map((id) => tripRunMin.get(id)).filter((x) => x != null);
  const serviceDays = [0, 0, 0, 0, 0, 0, 0];
  for (const id of g.trips) {
    const mask = serviceMask.get(tripInfo.get(id).serviceId) || [];
    mask.forEach((v, i) => { if (v) serviceDays[i] = 1; });
  }
  // Estimated departures on the basis day: frequency periods expanded + exact trips.
  let tripsPerDay = 0;
  for (const id of basis) {
    const fr = freqByTrip.get(id);
    tripsPerDay += fr ? Math.max(1, Math.round((fr.end - fr.start) / fr.headwayMin)) : 1;
  }
  const short = (g.route.route_short_name || '').trim();
  const long = cleanRouteLong(g.route.route_long_name);
  outRoutes.push({
    id: `${g.routeId}-${g.direction}`,
    operator: g.route.agency_id,
    mode,
    name: short || long,
    ...(short && long ? { longName: long } : {}),
    direction: Number(g.direction) || g.direction,
    from: outStops[stopIdx[0]][1],
    to: outStops[stopIdx[stopIdx.length - 1]][1],
    stops: stopIdx,
    headwayMin: round1(hw.typical),
    headwayPeakMin: round1(hw.peak),
    headwayOffpeakMin: round1(hw.offpeak),
    first: fmtTime(first),
    last: fmtTime(last),
    runMin: runSamples.length ? Math.round(median(runSamples)) : null,
    tripsPerDay,
    ...(g.weekdayTrips.length ? {} : { dayBasis: 'all-service-days' }),
    serviceDays,
  });
}

// ---------- MTR + Light Rail ----------
// Coordinates: MTR CSVs have none. Supplement by matching station Chinese name
// against GTFS stop-name segments ("<name>站" exact > prefix > contains) and
// taking the median coordinate of the best-scoring candidates. Unmatched
// stations keep lat/lng = null and are listed in the manifest for the
// places/OSM pipeline to fill. No coordinates are invented.
const gtfsNameSegments = gtfsStops.map((s) => {
  const segs = [];
  for (const part of s.stop_name.split('|')) {
    const seg = part.replace(/^\[[^\]]+\]\s*/, '').replace(/<BR>/gi, '/');
    for (const x of seg.split('/')) segs.push(x.trim());
  }
  return segs;
});
function matchStationCoord(zh) {
  let bestScore = 0;
  let cands = [];
  gtfsStops.forEach((s, i) => {
    let score = 0;
    for (const seg of gtfsNameSegments[i]) {
      if (seg === `${zh}站` || seg === zh || seg === `港鐵${zh}站`) score = Math.max(score, 3);
      else if (seg.startsWith(`${zh}站`) || seg.startsWith(`港鐵${zh}站`)) score = Math.max(score, 2);
      else if (seg.includes(`${zh}站`)) score = Math.max(score, 1);
    }
    if (score > bestScore) { bestScore = score; cands = [s]; }
    else if (score === bestScore && score > 0) cands.push(s);
  });
  if (!bestScore) return null;
  return {
    lat: q5(median(cands.map((s) => Number(s.stop_lat)))),
    lng: q5(median(cands.map((s) => Number(s.stop_lon)))),
    score: bestScore, candidates: cands.length,
  };
}

const railStats = {};
let railConsecutiveDup = 0;
function addRail(csvPath, { mode, codeField, idField, idPrefix, lineName }) {
  const rows = readCsv(csvPath).filter((r) => r['Line Code'] && r[codeField]);
  const stations = new Map(); // code -> {zh,en,idx,match}
  const unmatched = [];
  let matchedExact = 0, matchedPartial = 0;
  for (const r of rows) {
    const code = r[codeField];
    if (stations.has(code)) continue;
    const zh = r['Chinese Name'];
    const match = matchStationCoord(zh);
    if (match && match.score === 3) matchedExact++;
    else if (match) matchedPartial++;
    else unmatched.push({ code, nameZh: zh, nameEn: r['English Name'] });
    const idx = addStop(`${idPrefix}:${code}`, zh, match?.lat ?? null, match?.lng ?? null, mode, r['English Name']);
    stations.set(code, { zh, en: r['English Name'], idx, match });
  }
  const byLineDir = new Map();
  for (const r of rows) {
    const key = `${r['Line Code']}|${r.Direction}`;
    if (!byLineDir.has(key)) byLineDir.set(key, []);
    byLineDir.get(key).push(r);
  }
  let routeCount = 0;
  for (const [key, list] of [...byLineDir.entries()].sort()) {
    const [line, direction] = key.split('|');
    list.sort((a, b) => Number(a.Sequence) - Number(b.Sequence));
    // Source CSV repeats the terminus row on 3 LRT route-directions; collapse.
    const stopIdx = [];
    for (const r of list) {
      const idx = stations.get(r[codeField]).idx;
      if (stopIdx[stopIdx.length - 1] === idx) railConsecutiveDup++;
      else stopIdx.push(idx);
    }
    outRoutes.push({
      id: `${idPrefix}-${line}-${direction}`,
      operator: 'MTR',
      mode,
      name: line,
      ...(lineName(line) ? { longName: lineName(line) } : {}),
      direction,
      from: list[0]['Chinese Name'],
      to: list[list.length - 1]['Chinese Name'],
      stops: stopIdx,
      headwayMin: null, headwayPeakMin: null, headwayOffpeakMin: null,
      first: null, last: null, runMin: null, tripsPerDay: null,
      serviceDays: [1, 1, 1, 1, 1, 1, 1], // assumed daily; CSV carries no timetable
    });
    routeCount++;
  }
  railStats[mode] = {
    csvRows: rows.length, stations: stations.size, routeDirections: routeCount,
    coordsMatchedExact: matchedExact, coordsMatchedPartial: matchedPartial,
    coordsUnmatched: unmatched,
  };
  return rows.length;
}
const mtrRows = addRail(byKey['mtr-lines'].path, {
  mode: 'mtr', codeField: 'Station Code', idField: 'Station ID', idPrefix: 'MTR',
  lineName: (line) => MTR_LINE_NAME_ZH[line] || null,
});
const lrtRows = addRail(byKey['lrt-routes'].path, {
  mode: 'lrt', codeField: 'Stop Code', idField: 'Stop ID', idPrefix: 'LRT',
  lineName: () => null,
});

// ---------- write transit.json ----------
const generated = new Date().toISOString().slice(0, 10);
const transit = {
  meta: {
    generated,
    description: 'Unified Hong Kong public transport network from open data (TD GTFS headway feed + MTR open-data CSVs). One route entry per route+direction, representative weekday stop pattern.',
    attribution: 'Transport Department / DATA.GOV.HK and MTR Corporation Limited open data; see manifest.json for sources and licence terms.',
    stopFields: ['id', 'nameZh', 'lat', 'lng', 'mode'],
    notes: [
      'stops[] is a tuple array: [id, nameZh, lat, lng, mode]. lat/lng are WGS84 quantised to 5dp, or null when no coordinate source matched (MTR/LRT only; see manifest).',
      'routes[].stops are indices into stops[] in travel order.',
      'headwayMin/headwayPeakMin/headwayOffpeakMin: weekday, minutes. Peak = 07:00-09:30 + 17:00-19:30, offpeak = 09:30-17:00 + 19:30-23:00. Null for MTR/LRT (no timetable in source CSVs) and where not derivable.',
      'first/last/headways/tripsPerDay use weekday (Mon-Fri) service when the route has any; routes with no weekday service carry dayBasis:"all-service-days" and use all their trips. first/last are HH:MM and may exceed 24:00. Null for MTR/LRT.',
      'runMin: median scheduled end-to-end minutes of the representative pattern (GTFS only).',
      'serviceDays: [Mon..Sun] 0/1 union of GTFS calendar services for the route-direction; MTR/LRT assumed daily.',
      'No route shape/geometry: TD GTFS feed has no shapes.txt (HTTP 403); draw stop-to-stop or snap to road/rail geometry downstream.',
    ],
    operators: { ...operatorNameZh, MTR: '港鐵' },
  },
  stops: outStops,
  stopNameEn,
  routes: outRoutes,
};
const transitJson = JSON.stringify(transit);
writeFileSync(join(OUT, 'transit.json'), transitJson);
const transitGzip = gzipSync(Buffer.from(transitJson), { level: 9 }).length;

// ---------- manifest ----------
const countBy = (arr, fn) => {
  const m = {};
  for (const x of arr) { const k = fn(x); m[k] = (m[k] || 0) + 1; }
  return Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]));
};
const sourceInfo = (f, records) => {
  const buf = existsSync(f.path) ? readFileSync(f.path) : null;
  return {
    file: f.file, url: f.url, status: f.status,
    ...(f.httpStatus ? { httpStatus: f.httpStatus } : {}),
    retrieved: buf ? statSync(f.path).mtime.toISOString().slice(0, 10) : null,
    bytes: buf ? buf.length : null,
    sha256: buf ? createHash('sha256').update(buf).digest('hex') : null,
    ...(records != null ? { records } : {}),
  };
};
const stopTimesRows = [...tripStops.values()].reduce((n, l) => n + l.length, 0);

const manifest = {
  generated,
  output: {
    file: 'transit.json',
    bytes: Buffer.byteLength(transitJson),
    gzipBytes: transitGzip,
    stops: outStops.length,
    routes: outRoutes.length,
    routesByMode: countBy(outRoutes, (r) => r.mode),
    routesByOperator: countBy(outRoutes, (r) => r.operator),
    stopsByMode: countBy(outStops, (s) => s[4]),
    stopsWithoutCoords: outStops.filter((s) => s[2] == null).length,
  },
  sources: [
    {
      name: 'Transport Department — Headway information of public transport services (GTFS, Traditional Chinese)',
      dataset: 'https://data.gov.hk/en-data/dataset/hk-td-tis_11-pt-headway-en',
      licence: 'DATA.GOV.HK Terms and Conditions: browse/download/distribute/reproduce for commercial and non-commercial purposes free of charge, conditional on identifying the source and giving proper attribution to the Government, the relevant organisations and DATA.GOV.HK. https://data.gov.hk/en/terms-and-conditions',
      attribution: 'Transport Department, HKSAR Government, via DATA.GOV.HK',
      files: [
        sourceInfo(byKey['gtfs-agency.txt'], agencies.length),
        sourceInfo(byKey['gtfs-routes.txt'], gtfsRoutes.length),
        sourceInfo(byKey['gtfs-stops.txt'], gtfsStops.length),
        sourceInfo(byKey['gtfs-trips.txt'], gtfsTrips.length),
        sourceInfo(byKey['gtfs-stop_times.txt'], stopTimesRows),
        sourceInfo(byKey['gtfs-frequencies.txt'], gtfsFreq.length),
        sourceInfo(byKey['gtfs-calendar.txt'], gtfsCal.length),
        sourceInfo(byKey['gtfs-shapes.txt'], null),
        sourceInfo(byKey['gtfs-feed_info.txt'], null),
      ],
      coverage: 'Franchised bus (KMB/CTB/LWB/NLB + joint), green minibus, ferry, tram, Peak Tram, MTR Bus (LRTFeeder), cross-boundary and residents buses. Does NOT include MTR heavy rail or Light Rail.',
    },
    {
      name: 'MTR Corporation — MTR Lines (except Light Rail) & Stations; Light Rail Routes & Stops (CSV)',
      dataset: 'https://data.gov.hk/en-data/dataset/mtr-data-routes-fares-barrier-free-facilities',
      licence: 'Listed on DATA.GOV.HK under the DATA.GOV.HK Terms and Conditions (attribution required); intellectual property owner: MTR Corporation Limited. https://data.gov.hk/en/terms-and-conditions',
      attribution: 'MTR Corporation Limited, via DATA.GOV.HK / opendata.mtr.com.hk',
      files: [
        sourceInfo(byKey['mtr-lines'], mtrRows),
        sourceInfo(byKey['lrt-routes'], lrtRows),
      ],
      coverage: 'Line/route, direction, station/stop code, Chinese + English name, sequence. No coordinates, no timetable/headway, no fares used.',
    },
  ],
  investigatedNotUsed: [
    {
      name: 'Transport Department — Routes and fares of public transport (GeoJSON)',
      dataset: 'https://data.gov.hk/en-data/dataset/hk-td-tis_23-routes-fares-geojson',
      note: 'Verified 2026-12-23: features are stop Points (not route line geometry) with routeId matching GTFS route_id and clean zh/en stop names. JSON_BUS.json is 77,292,955 bytes and JSON_GMB.json 20,018,994 bytes (HEAD, last-modified 2026-12-21); JSON_FERRY.json / JSON_TRAM.json downloaded to raw/ for inspection. Not used in transit.json because GTFS already carries stops/patterns/headways; revisit only if English stop names are needed.',
    },
    {
      name: 'Operator APIs (KMB / Citybus / GMB / NLB)',
      note: 'Not called: GTFS already covers these operators in bulk (routes, stop patterns, headways). Avoids thousands of per-route requests.',
    },
  ],
  derivation: {
    gtfsRouteDirections: groupData.length,
    gtfsSourceRoutes: gtfsRoutes.length,
    distinctWeekdayPatterns: totalPatterns,
    routeDirectionsWithVariantPatterns: routesWithVariants,
    variantTripsNotOnRepresentativePattern: variantTrips,
    tripIdRouteMismatches: tripIdMismatch,
    headwayFromFrequencies: headwayFreqRoutes,
    headwayFromExactDepartures: headwayExactRoutes,
    headwayNotDerivable: headwayMissingRoutes,
    duplicateStopsMerged: mergedDuplicateStops,
    railConsecutiveDuplicateRowsCollapsed: railConsecutiveDup,
    routesWithNonWeekdayBasis: groupData.filter((g) => !g.weekdayTrips.length).length,
    gtfsStopsInSource: gtfsStops.length,
    gtfsStopsUsed: gtfsStopIndex.size,
    rail: railStats,
  },
  gaps: [
    'MTR/LRT: no coordinates in source CSVs. Coordinates supplemented by name-matching "<station>站" against TD GTFS stop names (median of best-scoring candidates); unmatched stations have lat/lng=null and are listed in derivation.rail.*.coordsUnmatched for the places/OSM pipeline to fill. Matched coordinates are bus-stop/station-entrance proxies, typically within ~100-300 m of the station, not surveyed station centroids.',
    'MTR/LRT: no headway, first/last or run time in source CSVs — fields are null, not estimated. Integrator should apply explicit defaults (e.g. peak 2-5 min heavy rail) and label them as assumptions.',
    'No route geometry/shapes for any mode: TD GTFS shapes.txt and feed_info.txt return HTTP 403; the GeoJSON dataset contains stop points only. Vehicles must be interpolated stop-to-stop or snapped to road/rail lines downstream.',
    'One representative weekday stop pattern per route-direction: short workings, special departures and weekend-only pattern variants are counted in derivation but not emitted.',
    'Headways are weekday only (peak/offpeak/typical). Saturday/Sunday headways, public-holiday exceptions (calendar_dates.txt) and fares are not included.',
    'Stop names are Traditional Chinese only for GTFS modes (cleaned from per-operator variants); English names included only for MTR/LRT stations (stopNameEn).',
    'Red minibus, taxi, and non-franchised/residents services beyond those in the TD feed are not covered.',
  ],
};
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));

console.log(`\nstops=${outStops.length} routes=${outRoutes.length}`);
console.log('routesByMode', manifest.output.routesByMode);
console.log('stopsByMode', manifest.output.stopsByMode);
console.log(`transit.json bytes=${manifest.output.bytes} gzip=${transitGzip}`);
console.log(`stopsWithoutCoords=${manifest.output.stopsWithoutCoords}`);
