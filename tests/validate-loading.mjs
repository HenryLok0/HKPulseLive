/* Loading / compact-data equivalence:
 * - compact roads/places/transit decode to the full registry counts
 *   with coordinates inside Hong Kong bounds;
 * - adjacency rebuilt from edges covers every edge endpoint;
 * - boot payload stays inside the documented budget;
 * - panels are deferred (not modulepreloaded), core data is preloaded
 *   exactly once. */
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";
import { decodeRoadsPart, buildAdjacency, setRoadsGraph, routeOnRoads } from "../js/roads.js?v=20261226w";
import { loadOpenData, registry } from "../js/opendata.js?v=20261226w";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
global.window = { innerWidth: 1280 };
global.fetch = async (url) => {
  const rel = String(url).split("?")[0];
  const text = fs.readFileSync(path.resolve(root, rel), "utf8");
  return { ok: true, json: () => Promise.resolve(JSON.parse(text)) };
};

let failures = 0;
const check = (cond, msg) => { if (!cond) { failures += 1; console.log(`FAIL ${msg}`); } };

// Roads decode + adjacency.
let nodes = 0; let edges = 0; const allNodes = []; const allEdges = [];
for (let i = 1; i <= 6; i += 1) {
  const part = decodeRoadsPart(JSON.parse(
    fs.readFileSync(path.join(root, `data/hk-roads-${i}.json`), "utf8")));
  nodes += part.nodes.length; edges += part.edges.length;
  allNodes.push(...part.nodes); allEdges.push(...part.edges);
  for (const [lat, lng] of part.nodes) {
    if (lat < 22.1 || lat > 22.6 || lng < 113.8 || lng > 114.5) {
      check(false, `road node out of bounds ${lat},${lng}`);
      break;
    }
  }
}
console.log(`roads nodes=${nodes} edges=${edges}`);
check(nodes > 160000, `road nodes ${nodes}`);
check(edges > 190000, `road edges ${edges}`);
const adj = buildAdjacency(allNodes.length, allEdges);
let adjBad = 0;
allEdges.forEach((e, id) => {
  if (!adj[e[0]]?.includes(id) || !adj[e[1]]?.includes(id)) adjBad += 1;
});
check(adjBad === 0, `adjacency missing endpoints ${adjBad}`);
setRoadsGraph({ meta: {}, nodes: allNodes, edges: allEdges, adj });
const route = routeOnRoads({ lat: 22.3193, lng: 114.1694 }, { lat: 22.2974, lng: 114.1722 }, "vehicle");
check(route.length > 3, `sample road route points ${route.length}`);

// Full registry through the compact decoders.
await loadOpenData(() => {}, { defer: false });
console.log(`places=${registry.places.length} routes=${registry.routes.length} stops=${registry.stops.length}`);
check(registry.places.length > 160000, `places ${registry.places.length}`);
check(registry.routes.length > 3600, `routes ${registry.routes.length}`);
check(registry.stops.length > 9500, `stops ${registry.stops.length}`);
let coordBad = 0;
for (const p of registry.places) {
  if (p.lat < 22.1 || p.lat > 22.6 || p.lng < 113.8 || p.lng > 114.5) coordBad += 1;
}
check(coordBad === 0, `place coords out of bounds ${coordBad}`);
const samKa = registry.routes.some((r) => /三家村/.test(`${r.from}${r.to}${r.longName}`));
check(samKa, "Sam Ka Tsuen ferry route present after compact decode");

// Boot budget (documented in README): core brotli <= 4.2 MB.
const CORE = [
  "index.html", "css/app.css", "js/app.js", "js/data.js", "js/engine.js",
  "js/render.js", "js/apis.js", "js/land.js", "js/roads.js",
  "js/opendata.js", "js/details.js", "data/hk-districts.geojson",
  ...[1, 2, 3, 4, 5, 6].map((i) => `data/hk-roads-${i}.json`),
  "data/places-residential-1.json", "data/places-residential-2.json",
  "data/places-residential-3.json", "data/places-poi-1.json",
  "data/places-poi-2.json", "data/official-places.json",
  "data/transit.json", "data/rail-geometry.json",
];
let raw = 0; let br = 0;
for (const f of CORE) {
  const buf = fs.readFileSync(path.join(root, f));
  raw += buf.length;
  br += zlib.brotliCompressSync(buf, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 },
  }).length;
}
console.log(`core boot raw=${raw} brotli=${br}`);
check(br <= 4.2 * 1024 * 1024, `core brotli ${br} over budget`);

// Deferred panels + single preloads.
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
check(!html.includes('modulepreload" href="js/features.js'), "features must be deferred");
check(!html.includes('modulepreload" href="js/plus.js'), "plus must be deferred");
const preloads = html.match(/rel="preload"[^>]*href="([^"]+)"/g) || [];
check(new Set(preloads).size === preloads.length, "duplicate preload links");
const app = fs.readFileSync(path.join(root, "js/app.js"), "utf8");
check(app.includes('import("./features.js'), "features dynamic import");
check(app.includes("onInteractive") || app.includes("interactiveResolve"), "progressive spawn wiring");
// Detailed background progress + stable entry distribution (2026-12-25).
check(html.includes('id="bgProgress"') && app.includes("setBgProgress"), "bottom-left background progress detail");
for (const stage of ["background-create","background-plan","places","households","vehicles"])
  check(app.includes(stage), `loading stage label ${stage}`);
check(app.includes("spawnStatsSnapshot"), "activity distribution snapshot at entry");
const engineSrc = fs.readFileSync(path.join(root, "js/engine.js"), "utf8");
check(engineSrc.includes("spawnOrder") && engineSrc.includes("0.6180339887"), "stratified representative first batch");
check(engineSrc.includes("firstBatchSize"), "smaller mobile first batch for faster entry");
check(app.includes("isPhone() ? 600 : isTablet() ? 900 : 2000"), "progressive first batch by device");
check(app.includes("map-visible") && app.includes("new PulseRenderer(engine)"), "map shows before citizens finish");
check(app.includes("if (isPhone()) return 3000") && app.includes("return 12000"), "phone fewer / desktop more defaults");
const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
check(sw.includes("DATA_CACHE") && sw.includes("ignoreSearch"), "data cache survives version bumps for instant revisit");
const headers = fs.readFileSync(path.join(root, "_headers"), "utf8");
check(headers.includes("immutable"), "versioned assets immutable cache (Cloudflare brotli)");
check(app.includes("spawnDone.then(() => idle(startLive"), "live API panels deferred on phone/iPad entry");

console.log(failures ? `validate-loading: ${failures} FAILURES` : "validate-loading: PASS");
process.exit(failures ? 1 : 0);
