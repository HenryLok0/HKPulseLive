/* Open-data foundation: generated Hong Kong places registry + transit network.
 *
 * Data files under data/ are generated at build time by scripts/build-*.mjs
 * from Hong Kong open data (Transport Department GTFS, MTR open data,
 * operator APIs, Housing Authority, CSDI/OpenStreetMap). See
 * data/open-data-manifest.json for sources, dates, licences and counts.
 *
 * Places: every classified place/building we could obtain, including
 * unnamed buildings kept as typed anchors. Each place has a type and a
 * building classification; activity/place compatibility is enforced from
 * these types so a citizen can never be labelled "at a mall" while
 * standing at home or on a hillside.
 */

import { RAIL_HEADWAYS, LRT_HEADWAY } from "./data.js?v=20261226x";

const VERSION = "20261226x";

export const HOME_TYPES = [
  "public_estate", "hos_court", "housing_society_estate", "private_estate",
  "residential_building", "village_house", "tenement", "hotel", "hkhs_estate",
];
export const FOOD_TYPES = ["restaurant", "cafe", "bar", "mall", "market"];
export const SHOP_TYPES = ["mall", "market", "supermarket", "shop", "department_store", "convenience"];
export const SCHOOL_TYPES = ["kindergarten", "primary_school", "secondary_school", "school", "special_school", "university", "college", "library"];
export const MEDICAL_TYPES = ["hospital", "clinic", "healthcare", "pharmacy", "elderly_care"];
export const LEISURE_TYPES = [
  "park", "playground", "sports", "beach", "mall", "cinema", "theatre",
  "museum", "library", "religious", "leisure_venue", "market", "attraction", "community",
];
export const EXERCISE_TYPES = ["park", "playground", "sports", "beach", "leisure_venue"];
export const NIGHTLIFE_TYPES = ["bar", "restaurant", "cafe", "cinema", "theatre", "mall", "leisure_venue"];
export const WORK_TYPES = [
  "office", "commercial_building", "industrial_building", "warehouse",
  "mall", "market", "supermarket", "shop", "restaurant", "cafe", "hotel",
  "hospital", "clinic", "primary_school", "secondary_school", "university",
  "government", "police", "fire_station", "transport_hub", "other_building",
  "pharmacy", "community", "service", "fuel", "parking", "elderly_care",
  "childcare", "attraction", "pier", "school", "kindergarten", "library",
  "museum", "cinema", "theatre", "religious", "sports", "park", "college", "special_school", "bar", "farm", "beach", "playground",
];
export const OUTING_TYPES = [
  "transport_hub", "pier", "museum", "cinema", "theatre", "sports", "attraction", "community",
  "park", "beach", "mall", "leisure_venue", "religious", "hotel",
];

// Activity -> place types where that activity may happen. "home" is a
// pseudo-type meaning the citizen's own home place (or hotel for tourists).
export const ACTIVITY_PLACE_TYPES = {
  sleep: ["home", ...HOME_TYPES],
  home: ["home", ...HOME_TYPES],
  chores: ["home", ...HOME_TYPES],
  shelter: ["home", ...HOME_TYPES, "mall", "transport_hub", "government", "library"],
  meals: ["home", "venue", ...FOOD_TYPES, ...HOME_TYPES],
  shop: ["venue", ...SHOP_TYPES],
  school: ["school", ...SCHOOL_TYPES],
  hospital: MEDICAL_TYPES,
  work: ["home", "work", ...WORK_TYPES],
  leisure: ["venue", ...LEISURE_TYPES],
  exercise: ["venue", ...EXERCISE_TYPES],
  nightlife: ["venue", ...NIGHTLIFE_TYPES],
  outing: ["venue", ...OUTING_TYPES],
  // Absent-from-Hong-Kong states: anchored at the border/airport
  // crossing point and labelled as departed, never drawn at a fake
  // Shenzhen/overseas position presented as Hong Kong.
  northbound: ["border", "transport_hub"],
  outbound: ["absent", "transport_hub"],
  commute: ["transit"],
  wait: ["transit"],
};

export function isCompatible(activity, placeType) {
  if (!placeType) return false;
  const allowed = ACTIVITY_PLACE_TYPES[activity];
  if (!allowed) return false;
  return allowed.includes(placeType);
}

export function typesForActivity(activity) {
  return (ACTIVITY_PLACE_TYPES[activity] || []).filter((t) => t !== "home" && t !== "transit");
}

function kmBetween(a, b) {
  const dlat = (a.lat - b.lat) * 111;
  const dlng = (a.lng - b.lng) * 111 * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  return Math.hypot(dlat, dlng);
}

// ---- Registry state -------------------------------------------------------
export const registry = {
  places: [],
  byId: new Map(),
  byType: new Map(),
  grid: new Map(),
  gridByType: new Map(),
  // Residential places per district (cumulative capacity weights) for
  // district-wide home sampling: homes must spread across the whole
  // district by housing capacity, not cluster at the district centre.
  homeByDistrict: new Map(),
  stops: [],
  routes: [],
  routesByStop: new Map(),
  stopGrid: new Map(),
  manifest: null,
  railGeometry: {},
  loaded: false,
  // Progressive loading: `loaded` flips when the core subset (every
  // district's residential + named POI + official places, transit and
  // rail geometry) is in and spawn may proceed. `complete` flips only
  // after the deferred unnamed-buildings parts and the open-data
  // manifest have merged in the background. Search / later place picks
  // automatically see the fuller registry once `complete` is true.
  complete: false,
  deferredPending: false,
};

const CELL = 0.01; // ~1.1 km
function cellKey(lat, lng) {
  return `${Math.floor(lat / CELL)},${Math.floor(lng / CELL)}`;
}

function normalisePlace(raw, payload) {
  const types = payload?.types;
  const districts = payload?.districts;
  const classes = payload?.classes;
  if (Array.isArray(raw) && payload?.records) {
    // Generated schema: [id, nameZh, nameEn, typeIdx, classIdx,
    // districtIdx, lat, lng, weight, sourceIdx, named]
    const type = types?.[raw[3]] ?? raw[3];
    const districtRaw = districts?.[raw[5]];
    const district = Array.isArray(districtRaw) ? districtRaw[0] : (districtRaw ?? "");
    const typeZh = payload.typeZh?.[raw[3]] || type;
    const named = raw[10] === 1;
    return {
      id: raw[0],
      // Unnamed classified buildings stay as typed anchors with a
      // district + building-class label, never dropped for lacking a name.
      name: raw[1] || raw[2] || `${district}${typeZh}`,
      nameEn: raw[2] || "",
      type,
      district,
      lat: raw[6],
      lng: raw[7],
      weight: raw[8] || 1,
      buildingClass: classes?.[raw[4]] ?? raw[4] ?? "",
      radiusM: 0,
      named,
      source: payload.sources?.[raw[9]] || "",
    };
  }
  if (Array.isArray(raw)) {
    // [id, name, typeIdx, districtIdx, lat, lng, weight, classIdx, radiusM?]
    return {
      id: raw[0],
      name: raw[1] || "",
      type: types?.[raw[2]] ?? raw[2],
      district: districts?.[raw[3]] ?? raw[3] ?? "",
      lat: raw[4],
      lng: raw[5],
      weight: raw[6] || 1,
      buildingClass: classes?.[raw[7]] ?? raw[7] ?? "",
      radiusM: raw[8] || 0,
      named: !!raw[1],
    };
  }
  return {
    id: raw.id,
    name: raw.name || raw.nameZh || "",
    type: raw.type,
    district: raw.district || "",
    lat: raw.lat,
    lng: raw.lng,
    weight: raw.weight || 1,
    buildingClass: raw.buildingClass || raw.class || "",
    radiusM: raw.radiusM || 0,
    named: !!(raw.name || raw.nameZh),
  };
}

// Index place payloads into the registry. With `reset` the registry is
// rebuilt from scratch (setPlaces); without it, payloads merge into the
// live registry (addPlaces) so deferred parts can land after spawn
// without invalidating place ids/coords agents already hold. Duplicate
// ids are skipped either way, so merging is idempotent.
// Compact places schema: records sorted, coordinates delta-encoded
// quantised ints (payload.q). Decode in place before indexing; old
// schema passes through untouched.
export function decodePlacesPayload(payload) {
  if (!payload?.q || !Array.isArray(payload.records) || payload._decoded) return payload;
  let lat = 0; let lng = 0;
  for (const r of payload.records) {
    lat += r[6]; lng += r[7];
    r[6] = lat / payload.q;
    r[7] = lng / payload.q;
    if (!r[2]) r[2] = r[1];
  }
  payload._decoded = true;
  return payload;
}

function indexPlaces(payloads, reset, collector = null) {
  if (reset) {
    registry.places = [];
    registry.byId = new Map();
    registry.byType = new Map();
    registry.grid = new Map();
    registry.gridByType = new Map();
    registry.homeByDistrict = new Map();
  }
  const touchedDistricts = new Set();
  const touchedCells = []; // [typeGrid, key] pairs needing the cap re-applied
  const touchedTypes = new Set();
  let added = 0;
  for (const payload of payloads || []) {
    if (!payload) continue;
    decodePlacesPayload(payload);
    const list = payload.records || payload.places || payload;
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const place = normalisePlace(raw, payload);
      if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng) || !place.type) continue;
      if (registry.byId.has(place.id)) continue;
      added += 1;
      touchedTypes.add(place.type);
      registry.places.push(place);
      registry.byId.set(place.id, place);
      if (!registry.byType.has(place.type)) registry.byType.set(place.type, []);
      registry.byType.get(place.type).push(place);
      const key = cellKey(place.lat, place.lng);
      if (!registry.grid.has(key)) registry.grid.set(key, []);
      registry.grid.get(key).push(place);
      if (!registry.gridByType.has(place.type)) registry.gridByType.set(place.type, new Map());
      const typeGrid = registry.gridByType.get(place.type);
      if (!typeGrid.has(key)) typeGrid.set(key, []);
      typeGrid.get(key).push(place);
      touchedCells.push([typeGrid, key]);
      if (place.district && HOME_TYPES.includes(place.type) && place.type !== "hotel") {
        const dk = String(place.district).replace(/區$/, "");
        if (!registry.homeByDistrict.has(dk)) registry.homeByDistrict.set(dk, []);
        registry.homeByDistrict.get(dk).push(place);
        touchedDistricts.add(dk);
      }
    }
  }
  if (collector) {
    collector.touchedCells.push(...touchedCells);
    for (const t of touchedTypes) collector.touchedTypes.add(t);
    for (const d of touchedDistricts) collector.touchedDistricts.add(d);
    return added;
  }
  finalizePlaceIndex({ touchedCells, touchedTypes, touchedDistricts });
  return added;
}

function finalizePlaceIndex({ touchedCells, touchedTypes, touchedDistricts }) {
  // Picking grid: keep the highest-capacity places per type per ~1 km
  // cell (weighted picks favour them anyway). The full registry above
  // retains every place; this only bounds candidate scanning so spawn
  // stays fast with 160k+ places. On merge only touched cells are
  // re-capped (a previously capped cell may gain a heavier place).
  const capped = new Map(); // typeGrid -> Set of cell keys already capped
  for (const [typeGrid, key] of touchedCells) {
    if (!capped.has(typeGrid)) capped.set(typeGrid, new Set());
    if (capped.get(typeGrid).has(key)) continue;
    capped.get(typeGrid).add(key);
    const list = typeGrid.get(key);
    if (list && list.length > 25) {
      list.sort((a, b) => (b.weight || 1) - (a.weight || 1));
      typeGrid.set(key, list.slice(0, 25));
    }
  }
  // Cumulative weights per type for fast weighted picks. Recomputed for
  // every touched type because appended places extend the totals.
  for (const type of touchedTypes) {
    const list = registry.byType.get(type);
    if (!list) continue;
    let acc = 0;
    for (const p of list) {
      acc += Math.max(0.01, p.weight || 1);
      p._cumWeight = acc;
    }
    list._totalWeight = acc;
  }
  for (const dk of touchedDistricts) {
    const list = registry.homeByDistrict.get(dk);
    let acc = 0;
    for (const place of list) {
      acc += Math.max(0.01, place.weight || 1);
      place._cumHomeWeight = acc;
    }
    list._totalWeight = acc;
  }
}

export function setPlaces(payloads) {
  indexPlaces(payloads, true);
  return registry.places.length;
}

// Merge additional place payloads into the live registry (deferred
// background parts). Returns how many new places were added.
export function addPlaces(payloads) {
  return indexPlaces(payloads, false);
}

// Deferred merge in bounded record chunks. One payload is ~22k
// records; indexing it (plus cumulative-weight recompute over whole
// type lists) in one task landed a few seconds after opening --
// exactly when background citizen generation was running -- and
// could stop the map. Chunk records, yield between chunks, and
// finalise weights once at the end.
export async function addPlacesChunked(payload, {
  chunkSize = 1500,
  yieldFn = () => new Promise((resolve) => setTimeout(resolve, 0)),
} = {}) {
  if (!payload) return 0;
  decodePlacesPayload(payload);
  const list = payload.records || payload.places || payload;
  if (!Array.isArray(list)) return 0;
  const collector = {
    touchedCells: [], touchedTypes: new Set(), touchedDistricts: new Set(),
  };
  let added = 0;
  for (let start = 0; start < list.length; start += chunkSize) {
    const slice = { ...payload, records: list.slice(start, start + chunkSize), _decoded: true };
    added += indexPlaces([slice], false, collector);
    await yieldFn();
  }
  finalizePlaceIndex(collector);
  return added;
}

export function setTransit(payload) {
  if (payload?.q && !payload._decoded) {
    for (const s of payload.stops || []) {
      if (typeof s[2] === "number") s[2] /= payload.q;
      if (typeof s[3] === "number") s[3] /= payload.q;
    }
    for (const r of payload.routes || []) {
      let acc = 0;
      r.stops = (r.stops || []).map((d) => { acc += d; return acc; });
    }
    payload._decoded = true;
  }
  registry.stops = [];
  registry.routes = [];
  registry.routesByStop = new Map();
  registry.stopGrid = new Map();
  if (!payload) return 0;
  const rawStops = payload.stops || [];
  registry.stops = rawStops.map((raw, i) => (Array.isArray(raw)
    ? { idx: i, id: raw[0], name: raw[1] || "", lat: raw[2], lng: raw[3], mode: raw[4] || "" }
    : { idx: i, id: raw.id, name: raw.name || "", lat: raw.lat, lng: raw.lng }));
  for (const stop of registry.stops) {
    if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lng)) continue;
    const key = cellKey(stop.lat, stop.lng);
    if (!registry.stopGrid.has(key)) registry.stopGrid.set(key, []);
    registry.stopGrid.get(key).push(stop);
  }
  const rawRoutes = payload.routes || [];
  registry.routes = rawRoutes
    .map((r, i) => ({
      idx: i,
      id: r.id,
      operator: r.operator || "",
      mode: r.mode || "bus",
      name: r.name || r.id,
      direction: r.direction ?? 0,
      from: r.from || "",
      to: r.to || "",
      stops: (r.stops || []).filter((s) => registry.stops[s]),
      headwayMins: r.headwayMins || r.headwayMin || r.headway
        || (r.mode === "mtr" ? (RAIL_HEADWAYS[r.name]?.[1] || 4)
          : r.mode === "lrt" ? LRT_HEADWAY[1] : 12),
      // MTR CSVs have no timetable: use published per-line service
      // frequencies (labelled estimates in data.js RAIL_HEADWAYS).
      headwayPeakMin: r.headwayPeakMin
        || (r.mode === "mtr" ? (RAIL_HEADWAYS[r.name]?.[0] || null)
          : r.mode === "lrt" ? LRT_HEADWAY[0] : null),
      headwayOffpeakMin: r.headwayOffpeakMin
        || (r.mode === "mtr" ? (RAIL_HEADWAYS[r.name]?.[1] || null)
          : r.mode === "lrt" ? LRT_HEADWAY[1] : null),
      first: r.first || (r.mode === "mtr" ? "05:30" : r.mode === "lrt" ? "05:30" : ""),
      last: r.last || (r.mode === "mtr" ? "25:00" : r.mode === "lrt" ? "25:30" : ""),
      runMin: r.runMin || null,
      tripsPerDay: r.tripsPerDay || null,
      serviceDays: r.serviceDays || null,
      longName: r.longName || "",
      shape: r.shape || null,
      color: r.color || "",
    }))
    .filter((r) => r.stops.length >= 2);
  // MTR/LRT CSVs have no coordinates for some stations: interpolate
  // between known neighbours on the same route (marked approx) so trains
  // still run station-to-station instead of vanishing or teleporting.
  for (const route of registry.routes) {
    const stops = route.stops.map((i) => registry.stops[i]);
    for (let i = 0; i < stops.length; i += 1) {
      const st = stops[i];
      if (Number.isFinite(st.lat) && Number.isFinite(st.lng)) continue;
      let prev = null; let next = null;
      for (let j = i - 1; j >= 0; j -= 1) if (Number.isFinite(stops[j].lat)) { prev = { st: stops[j], j }; break; }
      for (let j = i + 1; j < stops.length; j += 1) if (Number.isFinite(stops[j].lat)) { next = { st: stops[j], j }; break; }
      if (prev && next) {
        const k = (i - prev.j) / (next.j - prev.j);
        st.lat = prev.st.lat + (next.st.lat - prev.st.lat) * k;
        st.lng = prev.st.lng + (next.st.lng - prev.st.lng) * k;
      } else if (prev || next) {
        const src = (prev || next).st;
        st.lat = src.lat; st.lng = src.lng;
      }
      st.approxCoord = true;
    }
  }
  for (const stop of registry.stops) {
    if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lng)) continue;
    const key = cellKey(stop.lat, stop.lng);
    if (!registry.stopGrid.has(key)) registry.stopGrid.set(key, []);
    if (!registry.stopGrid.get(key).includes(stop)) registry.stopGrid.get(key).push(stop);
  }
  // Pair each route-direction with its reverse (same mode, from/to swapped
  // or same name) so a vehicle finishing a trip departs back as the real
  // opposite-direction service instead of ping-ponging.
  const byPair = new Map();
  registry.routes.forEach((route, ri) => {
    route.idx = ri;
    const key = `${route.mode}|${route.from}|${route.to}`;
    if (!byPair.has(key)) byPair.set(key, ri);
  });
  for (const route of registry.routes) {
    const rev = byPair.get(`${route.mode}|${route.to}|${route.from}`);
    route.reverseIdx = rev !== undefined && rev !== route.idx ? rev : route.idx;
  }
  registry.routes.forEach((route, ri) => {
    route.idx = ri;
    route.stopPos = new Map();
    route.stops.forEach((stopIdx, pos) => {
      if (!route.stopPos.has(stopIdx)) route.stopPos.set(stopIdx, pos);
      if (!registry.routesByStop.has(stopIdx)) registry.routesByStop.set(stopIdx, []);
      registry.routesByStop.get(stopIdx).push(ri);
    });
  });
  return registry.routes.length;
}

async function fetchJson(url, priority) {
  // fetchPriority is a hint (Chromium); other browsers ignore the option.
  const res = await fetch(url, priority ? { priority } : undefined);
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.json();
}

// Core vs deferred split (measured 2026-12-23, see README/perf notes):
// the places parts are district-grouped, NOT random slices --
// residential-2 is mostly Yuen Long/North/Tai Po village houses,
// residential-3 Sai Kung/Tai Po/Sha Tin/Islands, poi-1 urban HK/Kowloon,
// poi-2 the New Territories. Deferring any of them would leave whole
// districts with no homes/workplaces at spawn (pickPlace would reach
// up to 12 km into another district), so all residential + POI +
// official places, transit and rail geometry are core: spawn, vehicle
// init and transit planning need them. The buildings parts are 45,588
// UNNAMED classified anchors (other_building/sports/parking/school...)
// that only enrich workplace/leisure picks and are not meaningfully
// searchable, and registry.manifest is not read by engine/app at all,
// so those three files (~4.0 MB raw / ~0.61 MB gzip) load in the
// background after boot and merge into the live registry.
const CORE_FILES = [
  ["data/places-residential-1.json", "places"],
  ["data/places-residential-2.json", "places"],
  ["data/places-residential-3.json", "places"],
  ["data/places-poi-1.json", "places"],
  ["data/places-poi-2.json", "places"],
  ["data/official-places.json", "places"],
  ["data/transit.json", "transit"],
  ["data/rail-geometry.json", "rail"],
];
const DEFERRED_FILES = [
  ["data/places-buildings-1.json", "places"],
  ["data/places-buildings-2.json", "places"],
  ["data/open-data-manifest.json", "manifest"],
];

// Resolves with the registry once deferred parts have merged (or have
// failed soft -- core data alone is a valid simulation). Never rejects.
let resolveComplete;
export const openDataComplete = new Promise((resolve) => { resolveComplete = resolve; });
let deferredPromise = null;
let deferredIdleId = null;
let coreStarted = false;

async function fetchFiles(files, priority, onProgress, phase) {
  const placePayloads = [];
  let done = 0;
  await Promise.all(files.map(async ([path, kind]) => {
    try {
      const payload = await fetchJson(`${path}?v=${VERSION}`, priority);
      if (kind === "places") placePayloads.push(payload);
      else if (kind === "transit") setTransit(payload);
      else if (kind === "rail") registry.railGeometry = payload.lines || {};
      else registry.manifest = payload;
    } catch {
      // Optional generated data; engine falls back to curated anchors.
    }
    done += 1;
    onProgress(done / files.length, phase);
  }));
  return placePayloads;
}

function finishDeferred() {
  registry.complete = true;
  registry.deferredPending = false;
  resolveComplete(registry);
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent("hkpulse:opendata-complete", {
      detail: { places: registry.places.length },
    }));
  }
}

// Force the deferred parts to load now (e.g. first time search opens,
// so results cover the full registry). Idempotent; safe to call before
// or after loadOpenData(). Returns the openDataComplete promise.
export function loadDeferredOpenData(onProgress = () => {}) {
  if (registry.complete) return openDataComplete;
  // Before core load, setPlaces() would wipe an early merge; the caller
  // still gets the completion promise and loadOpenData() will schedule
  // (or, with defer:false, immediately run) the deferred fetch.
  if (!coreStarted) return openDataComplete;
  if (deferredIdleId !== null && typeof cancelIdleCallback === "function") {
    cancelIdleCallback(deferredIdleId);
    deferredIdleId = null;
  }
  if (!deferredPromise) {
    registry.deferredPending = true;
    deferredPromise = fetchFiles(DEFERRED_FILES, "low", onProgress, "deferred")
      .then(async (payloads) => {
        // Merge one payload at a time with a yield between, so the
        // ~45k unnamed buildings never index in one long task.
        for (const payload of payloads) {
          await addPlacesChunked(payload);
        }
      })
      .catch(() => { /* fetchFiles already fails soft per file */ })
      .then(finishDeferred);
  }
  return openDataComplete;
}

function scheduleDeferred() {
  registry.deferredPending = true;
  const run = () => { deferredIdleId = null; loadDeferredOpenData(); };
  if (typeof requestIdleCallback === "function") {
    // Timeout caps the wait on busy pages so the registry still completes.
    deferredIdleId = requestIdleCallback(run, { timeout: 20000 });
  } else {
    deferredIdleId = setTimeout(run, 1500);
  }
}

// Load generated open data. Missing files degrade to the curated fallback
// in data.js rather than failing the whole boot.
//
// Resolves after the CORE subset above (spawn-ready); deferred parts
// merge in the background -- await openDataComplete or listen for the
// "hkpulse:opendata-complete" window event for the full registry.
// onProgress(fraction, phase) reports 0..1 for phase "core" (the boot
// bar contract is unchanged), then 0..1 for phase "deferred" if the
// same callback is still attached. Pass { defer: false } to block on
// everything; outside a browser (Node tests/audits) deferral is off by
// default so validators always see the complete registry.
export async function loadOpenData(onProgress = () => {}, options = {}) {
  coreStarted = true;
  // Large generated files ship split into parts (scripts/split-data.py);
  // setPlaces/addPlaces merge the payloads, reproducing unsplit data.
  const placePayloads = await fetchFiles(CORE_FILES, "high", onProgress, "core");
  setPlaces(placePayloads);
  registry.loaded = registry.places.length > 0 || registry.routes.length > 0;
  const defer = options.defer ?? (typeof window !== "undefined");
  if (!defer) {
    await loadDeferredOpenData(onProgress);
  } else if (!registry.complete && !deferredPromise) {
    scheduleDeferred();
  }
  return registry;
}

export function placeById(id) {
  return registry.byId.get(id) || null;
}

export function placesOfTypes(types) {
  const out = [];
  for (const t of types) {
    const list = registry.byType.get(t);
    if (list) out.push(...list);
  }
  return out;
}

function nearbyFromGrid(grid, point, radiusKm) {
  const out = [];
  const cells = Math.ceil(radiusKm / 1.1) + 1;
  const clat = Math.floor(point.lat / CELL);
  const clng = Math.floor(point.lng / CELL);
  for (let i = -cells; i <= cells; i += 1) {
    for (let j = -cells; j <= cells; j += 1) {
      const list = grid.get(`${clat + i},${clng + j}`);
      if (!list) continue;
      for (const item of list) {
        const km = kmBetween(point, item);
        if (km <= radiusKm) out.push({ item, km });
      }
    }
  }
  return out;
}

export function nearestPlaces(types, point, radiusKm = 2, limit = 40) {
  const out = [];
  for (const type of types) {
    const grid = registry.gridByType.get(type);
    if (!grid) continue;
    for (const { item, km } of nearbyFromGrid(grid, point, radiusKm)) {
      out.push({ place: item, km });
      // Dense types (village houses, buildings) can yield tens of
      // thousands of candidates in a 5 km radius; periodically keep
      // only the nearest few hundred so sorting stays cheap.
      if (out.length > limit * 6) {
        out.sort((a, b) => a.km - b.km);
        out.length = limit * 2;
      }
    }
  }
  out.sort((a, b) => a.km - b.km);
  return out.slice(0, limit);
}

// Weighted pick. With `near`, candidates come from the spatial grid and
// weight decays with distance; without it, pick across Hong Kong by
// capacity weight. `roll` is a 0..1 deterministic value from the caller.
// Special-purpose places (cemeteries, border/marshalling yards, prisons,
// sewage/landfill, container terminals) are real registry places but not
// leisure destinations. They must not collect sightseeing/leisure picks
// at the same weight as a mall or park (owner report 2026-12-25: a day
// plan visiting two cemeteries and Lo Wu marshalling yard).
const SPECIAL_PLACE_RE = /墳場|墓園|殯儀|編組站|貨櫃碼頭|污水|堆填|監獄|懲教|禁區|邊境|口岸|羅湖|落馬洲|火葬|靈灰|骨灰|屠房|焚化/;
export function isSpecialPlace(place) {
  return !!place && SPECIAL_PLACE_RE.test(`${place.name || ""} ${place.nameEn || ""}`);
}
// Typical opening hours by place type (modelled estimates; individual
// venues vary). Used to stop leisure picks landing at a library at
// 03:00 or a museum before it opens.
export function placeOpenAt(place, hour) {
  if (hour == null || !place) return true;
  const name = `${place.name || ""}`;
  if (/墳場|墓園/.test(name)) return hour >= 8 && hour < 18;
  if (/迪士尼/.test(name)) return hour >= 10 && hour < 21;
  if (/海洋公園/.test(name)) return hour >= 10 && hour < 19;
  const hours = {
    library: [9, 20], museum: [10, 18], mall: [10, 22], market: [6, 20],
    supermarket: [7, 23], religious: [8, 18], community: [9, 22],
    cinema: [10, 24], theatre: [10, 23], sports: [7, 23],
    attraction: [9, 21], leisure_venue: [9, 22], shop: [10, 22],
  }[place.type];
  return !hours || (hour >= hours[0] && hour < hours[1]);
}

export function pickPlace(types, { near = null, radiusKm = 2.5, roll = Math.random(), decayKm = 1.2, district = null, districtWide = false, excludeSpecial = false, hour = null } = {}) {
  if (!registry.places.length) return null;
  // District-wide capacity-weighted pick (home sampling). The near-centre
  // path below only ever sees the nearest 220 places to the district
  // centre, which emptied district peripheries (Chai Wan had zero homes
  // while Shau Kei Wan, at the Eastern centre, took 426/688). Sampling
  // every residential place in the district by housing-capacity weight
  // spreads homes the way housing actually spreads.
  if (districtWide && district) {
    const list = registry.homeByDistrict.get(String(district).replace(/區$/, ""));
    if (list && list.length) {
      const n = roll * (list._totalWeight || list.length);
      let lo = 0; let hi = list.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((list[mid]._cumHomeWeight || mid + 1) < n) lo = mid + 1;
        else hi = mid;
      }
      return list[lo];
    }
  }
  if (near) {
    for (const radius of [radiusKm, radiusKm * 2, radiusKm * 4, 12]) {
      let candidates = nearestPlaces(types, near, radius, 220);
      // Home picks stay in the sampled district (place district names
      // carry a 區 suffix): centre-decay alone spilled Wan Chai
      // residents into Eastern/Central and emptied the district.
      if (district) {
        const inDistrict = candidates.filter((c) => String(c.place.district || "").replace(/區$/, "") === district);
        if (inDistrict.length >= 12) candidates = inDistrict;
      }
      if (excludeSpecial) candidates = candidates.filter((c) => !isSpecialPlace(c.place));
      if (hour != null) {
        const open = candidates.filter((c) => placeOpenAt(c.place, hour));
        if (open.length >= 3) candidates = open;
      }
      if (!candidates.length) continue;
      let total = 0;
      for (const c of candidates) {
        c.w = Math.max(0.01, c.place.weight || 1) / (1 + (c.km / decayKm) ** 2)
          * (isSpecialPlace(c.place) ? 0.02 : 1);
        total += c.w;
      }
      let n = roll * total;
      for (const c of candidates) {
        n -= c.w;
        if (n <= 0) return c.place;
      }
      return candidates[candidates.length - 1].place;
    }
    return null;
  }
  const lists = types.map((t) => registry.byType.get(t)).filter((l) => l && l.length);
  if (!lists.length) return null;
  const total = lists.reduce((s, l) => s + (l._totalWeight || l.length), 0);
  let n = roll * total;
  for (const list of lists) {
    const listTotal = list._totalWeight || list.length;
    if (n > listTotal) {
      n -= listTotal;
      continue;
    }
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((list[mid]._cumWeight || mid + 1) < n) lo = mid + 1;
      else hi = mid;
    }
    return list[lo];
  }
  const last = lists[lists.length - 1];
  return last[last.length - 1];
}

export function nearestStops(point, radiusKm = 0.9, limit = 24) {
  return nearbyFromGrid(registry.stopGrid, point, radiusKm)
    .sort((a, b) => a.km - b.km)
    .slice(0, limit)
    .map(({ item, km }) => ({ stop: item, km }));
}

// Pragmatic headway-based journey planner over the real network:
// direct route first, then one transfer at a shared/nearby stop.
// Returns legs [{route, boardIdx, alightIdx, boardStop, alightStop}]
// where boardIdx/alightIdx are positions in route.stops.
const planCache = new Map();
export function planTransit(from, dest, { modes = null, maxWalkKm = 1.1 } = {}) {
  const cacheKey = `${from.lat.toFixed(3)},${from.lng.toFixed(3)}>${dest.lat.toFixed(3)},${dest.lng.toFixed(3)}|${(modes || []).join(",")}`;
  if (planCache.has(cacheKey)) return planCache.get(cacheKey);
  const result = planTransitUncached(from, dest, { modes, maxWalkKm });
  if (planCache.size > 4000) {
    let evict = 1000;
    for (const k of planCache.keys()) { planCache.delete(k); if (--evict <= 0) break; }
  }
  planCache.set(cacheKey, result);
  return result;
}
function planTransitUncached(from, dest, { modes = null, maxWalkKm = 1.1 } = {}) {
  if (!registry.routes.length) return null;
  const modeOk = (route) => !modes || modes.includes(route.mode);
  const originStops = nearestStops(from, maxWalkKm, 30);
  const destStops = nearestStops(dest, maxWalkKm, 30);
  if (!originStops.length || !destStops.length) return null;
  const destStopSet = new Map(destStops.map(({ stop, km }) => [stop.idx, km]));

  let best = null;
  const consider = (legs, score) => {
    if (!best || score < best.score) best = { legs, score };
  };

  // Direct.
  for (const { stop: oStop, km: oWalk } of originStops) {
    for (const ri of registry.routesByStop.get(oStop.idx) || []) {
      const route = registry.routes[ri];
      if (!modeOk(route)) continue;
      const boardIdx = route.stopPos.get(oStop.idx);
      for (let pos = boardIdx + 1; pos < route.stops.length; pos += 1) {
        const stopIdx = route.stops[pos];
        if (!destStopSet.has(stopIdx)) continue;
        const rideKm = kmBetween(oStop, registry.stops[stopIdx]);
        const score = oWalk * 2.2 + destStopSet.get(stopIdx) * 2.2
          + rideKm + (route.headwayMins || 12) * 0.06;
        consider([{
          route, boardIdx, alightIdx: pos,
          boardStop: oStop, alightStop: registry.stops[stopIdx],
        }], score);
        break;
      }
    }
  }
  if (best) return best.legs;

  // One transfer: origin routes x destination routes sharing a stop.
  const destRoutes = new Map(); // routeIdx -> {alightIdx, walkKm}
  for (const { stop: dStop, km: dWalk } of destStops) {
    for (const ri of registry.routesByStop.get(dStop.idx) || []) {
      const route = registry.routes[ri];
      if (!modeOk(route)) continue;
      const alightIdx = route.stopPos.get(dStop.idx);
      const prev = destRoutes.get(ri);
      if (!prev || dWalk < prev.walkKm) destRoutes.set(ri, { alightIdx, walkKm: dWalk, alightStop: dStop });
    }
  }
  for (const { stop: oStop, km: oWalk } of originStops) {
    for (const ri of registry.routesByStop.get(oStop.idx) || []) {
      const route = registry.routes[ri];
      if (!modeOk(route)) continue;
      const boardIdx = route.stopPos.get(oStop.idx);
      for (let pos = boardIdx + 1; pos < route.stops.length; pos += 1) {
        const transferStopIdx = route.stops[pos];
        for (const rj of registry.routesByStop.get(transferStopIdx) || []) {
          if (rj === ri || !destRoutes.has(rj)) continue;
          const route2 = registry.routes[rj];
          const board2Idx = route2.stopPos.get(transferStopIdx);
          const { alightIdx, walkKm, alightStop } = destRoutes.get(rj);
          if (board2Idx >= alightIdx) continue;
          const transferStop = registry.stops[transferStopIdx];
          const score = oWalk * 2.2 + walkKm * 2.2 + 1.6
            + kmBetween(oStop, transferStop) + kmBetween(transferStop, alightStop)
            + ((route.headwayMins || 12) + (route2.headwayMins || 12)) * 0.06;
          consider([
            { route, boardIdx, alightIdx: pos, boardStop: oStop, alightStop: transferStop },
            { route: route2, boardIdx: board2Idx, alightIdx, boardStop: transferStop, alightStop },
          ], score);
        }
      }
    }
  }
  return best ? best.legs : null;
}

export function transitStats() {
  const byMode = {};
  for (const r of registry.routes) byMode[r.mode] = (byMode[r.mode] || 0) + 1;
  const byType = {};
  for (const [t, list] of registry.byType) byType[t] = list.length;
  return {
    places: registry.places.length,
    placesByType: byType,
    stops: registry.stops.length,
    routes: registry.routes.length,
    routesByMode: byMode,
  };
}
