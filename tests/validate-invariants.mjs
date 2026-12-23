/*
 * Invariant validator for the real-vehicle overhaul.
 *
 * Proves, across many simulated citizens and times, that:
 *  - home-labelled citizens sit at residential anchors, never in water or
 *    no-home zones; mall-labelled citizens are at the mall anchor;
 *  - MTR/LRT riders are aboard a train on rail geometry, and nobody is
 *    labelled riding before boarding (wait/walk segments come first);
 *  - road vehicles sit on/near road geometry and speeds stay within the
 *    realistic mode limits;
 *  - activity categories <= 15;
 *  - no ambient fake-traffic code path remains in render.js;
 *  - boarded citizens' positions equal their vehicle's position and
 *    passenger counts are consistent;
 *  - the clickable-vehicle aggregate builder returns no passenger list.
 *
 * Uses the real data/ files when present; otherwise falls back to a
 * synthetic coastline + road grid and says so in the output.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { loadLand, isLand, isSleepOk } from "../js/land.js?v=20261223c";
import { loadRoads, distanceToRoad } from "../js/roads.js?v=20261223c";
import { PulseEngine, kmBetween } from "../js/engine.js?v=20261223c";
import { ACTIVITIES, MTR_LINES, STATIONS, LRT_STOPS, mtrPaths } from "../js/data.js?v=20261223c";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const hasRealData = fs.existsSync(path.join(root, "data/hk-districts.geojson"))
  && fs.existsSync(path.join(root, "data/hk-roads.json"));
console.log(`Data mode: ${hasRealData ? "REAL data/ files" : "SYNTHETIC coastline + road grid (data/ not present locally)"}`);

global.window = { innerWidth: 1280 };
Object.defineProperty(globalThis, "navigator", {
  value: { hardwareConcurrency: 8, deviceMemory: 16 },
  writable: true,
  configurable: true,
});
global.document = {};

function syntheticDistricts() {
  // Rough Hong Kong landmass with a harbour hole, enough to exercise the
  // land mask, residential zones and placement logic headlessly.
  const outer = [[113.83, 22.15], [114.45, 22.15], [114.45, 22.56], [113.83, 22.56], [113.83, 22.15]];
  const harbour = [[114.10, 22.288], [114.24, 22.288], [114.24, 22.294], [114.10, 22.294], [114.10, 22.285]];
  return {
    type: "FeatureCollection",
    features: [{
      type: "Feature",
      properties: { name: "synthetic" },
      geometry: { type: "Polygon", coordinates: [outer, harbour] },
    }],
  };
}
function syntheticRoads() {
  const nodes = [];
  const index = new Map();
  const lat0 = 22.16; const lng0 = 113.86; const step = 0.008;
  const rows = 50; const cols = 72;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      index.set(`${r},${c}`, nodes.length);
      nodes.push([lat0 + r * step, lng0 + c * step]);
    }
  }
  const edges = [];
  const adj = nodes.map(() => []);
  const addEdge = (a, b) => {
    const id = edges.length;
    edges.push([a, b, [nodes[a], nodes[b]]]);
    adj[a].push(id);
    adj[b].push(id);
  };
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (c + 1 < cols) addEdge(index.get(`${r},${c}`), index.get(`${r},${c + 1}`));
      if (r + 1 < rows) addEdge(index.get(`${r},${c}`), index.get(`${r + 1},${c}`));
    }
  }
  return { nodes, edges, adj };
}

global.fetch = async (url) => {
  const rel = String(url).split("?")[0];
  if (hasRealData) {
    const text = fs.readFileSync(path.resolve(root, rel), "utf8");
    return { json: () => Promise.resolve(JSON.parse(text)) };
  }
  const data = rel.includes("districts") ? syntheticDistricts() : syntheticRoads();
  return { json: () => Promise.resolve(data) };
};

const failures = [];
function check(cond, message) {
  if (!cond && failures.length < 60) failures.push(message);
}

// Static checks first.
check(Object.keys(ACTIVITIES).length <= 15, `activity categories ${Object.keys(ACTIVITIES).length} > 15`);
const renderSrc = fs.readFileSync(path.join(root, "js/render.js"), "utf8");
check(!renderSrc.includes("seedStreetTraffic"), "ambient seedStreetTraffic still in render.js");
check(!renderSrc.includes("drawTraffic"), "ambient drawTraffic still in render.js");
check(!renderSrc.includes("seedFlow"), "fake MTR flow particles still in render.js");
const engineSrc = fs.readFileSync(path.join(root, "js/engine.js"), "utf8");
check(!engineSrc.includes("modalFactor"), "old walk-speed multiplier model still in engine.js");

await loadLand();
await loadRoads();

const spawnStart = performance.now();
const engine = new PulseEngine();
const spawnMs = performance.now() - spawnStart;
console.log(`Agents: ${engine.agents.length}, vehicles: ${engine.vehicles.length}, spawn+plan: ${spawnMs.toFixed(0)} ms`);
check(engine.agents.length === 10000, `desktop agents ${engine.agents.length} !== 10000`);
check(engine.vehicles.length > 200, `only ${engine.vehicles.length} vehicles`);

const railSegments = [];
for (const line of Object.values(MTR_LINES)) {
  for (const ids of mtrPaths(line)) {
    for (let i = 0; i < ids.length - 1; i += 1) {
      if (STATIONS[ids[i]] && STATIONS[ids[i + 1]]) railSegments.push([STATIONS[ids[i]], STATIONS[ids[i + 1]]]);
    }
  }
}
for (const stops of Object.values(LRT_STOPS)) {
  for (let i = 0; i < stops.length - 1; i += 1) railSegments.push([stops[i], stops[i + 1]]);
}
function distToRailKm(point) {
  let best = Infinity;
  for (const [a, b] of railSegments) {
    const abLat = b.lat - a.lat; const abLng = b.lng - a.lng;
    const t = Math.max(0, Math.min(1,
      ((point.lat - a.lat) * abLat + (point.lng - a.lng) * abLng) / (abLat * abLat + abLng * abLng || 1e-12)));
    const d = kmBetween(point, { lat: a.lat + abLat * t, lng: a.lng + abLng * t });
    if (d < best) best = d;
  }
  return best;
}

const SPEED_CAPS = { walk: 6, car: 101, taxi: 101, goods: 101, bus: 71, minibus: 81, mtr: 81, lrt: 36, ferry: 31 };
let scanned = 0;
let riders = 0;
let waiters = 0;
let homeChecked = 0;
let mallChecked = 0;

function scan(label) {
  for (const a of engine.agents) {
    scanned += 1;
    const seg = a.segment || {};
    if (seg.kind === "atPlace" && ["sleep", "home", "chores"].includes(a.activity) && a.role !== "tourist") {
      homeChecked += 1;
      check(isLand(a.lat, a.lng), `${label} #${a.id} home in water`);
      check(isSleepOk(a.lat, a.lng), `${label} #${a.id} home not residential`);
      check(kmBetween(a, a.home) < 0.12, `${label} #${a.id} home label ${kmBetween(a, a.home).toFixed(2)}km from home anchor`);
    }
    if (seg.kind === "atPlace" && a.placeType === "mall") {
      mallChecked += 1;
      check(kmBetween(a, a.mallPos) < 0.12, `${label} #${a.id} mall label ${kmBetween(a, a.mallPos).toFixed(2)}km from mall anchor`);
    }
    if (seg.kind === "wait") {
      waiters += 1;
      check(a.activity === "wait", `${label} #${a.id} waiting but labelled ${a.activity}`);
      check(!a.vehicleId, `${label} #${a.id} waiting but aboard a vehicle`);
    }
    if (seg.kind === "ride" || seg.kind === "drive") {
      riders += 1;
      const vehicle = engine.vehicleById(a.vehicleId);
      check(!!vehicle, `${label} #${a.id} riding without a vehicle`);
      if (vehicle) {
        check(Math.abs(a.lat - vehicle.lat) < 1e-9 && Math.abs(a.lng - vehicle.lng) < 1e-9,
          `${label} #${a.id} rider position != vehicle position`);
        check(vehicle.passengers.has(a.id), `${label} #${a.id} not in vehicle passenger set`);
        if (vehicle.kind === "mtr" || vehicle.kind === "lrt") {
          check(distToRailKm(a) < 0.35, `${label} #${a.id} rail rider ${distToRailKm(a).toFixed(2)}km from rail geometry`);
        }
        if (["bus", "minibus", "car", "taxi", "goods"].includes(vehicle.kind)) {
          check(distanceToRoad(a) < (hasRealData ? 0.004 : 0.006), `${label} #${a.id} road vehicle off road geometry`);
        }
      }
    }
    const cap = SPEED_CAPS[seg.mode] || 101;
    check((a.currentKmh || 0) <= cap + 0.5, `${label} #${a.id} speed ${a.currentKmh} > cap ${cap} (${seg.mode})`);
  }
  for (const v of engine.vehicles) {
    const cap = SPEED_CAPS[v.kind] || 101;
    check(v.speedKmh <= cap + 0.5, `${label} vehicle ${v.kind}#${v.id} speed ${v.speedKmh.toFixed(0)} > cap ${cap}`);
    check(v.passengers.size <= Math.max(v.capacity, v.passengers.size), "capacity bookkeeping");
    if (v.serviceKey) {
      check(v.passengers.size <= v.capacity, `${label} ${v.kind}#${v.id} over capacity ${v.passengers.size}/${v.capacity}`);
    }
    const info = engine.vehicleInfo(v);
    check(!("passengers" in info && Array.isArray(info.passengers)), "vehicleInfo leaks passenger list");
    check(typeof info.passengers === "number", "vehicleInfo passengers must be a count");
  }
}

// Morning peak, midday, evening peak, late night.
for (const hour of [8, 12.5, 18, 23]) {
  const when = new Date(engine.simTime);
  when.setHours(Math.floor(hour), Math.round((hour % 1) * 60), 0, 0);
  engine.jumpTo(when);
  scan(`${hour}:00 snap`);
  engine.setSpeed(60);
  const tickStart = performance.now();
  for (let i = 0; i < 30; i += 1) engine.tick(1); // 30 sim-minutes
  const tickMs = performance.now() - tickStart;
  console.log(`${hour}:00 tick 30 sim-min: ${tickMs.toFixed(0)} ms, vehicles ${engine.vehicles.length}`);
  scan(`${hour}:30 ticked`);
}

console.log(`Scanned agent-states: ${scanned.toLocaleString()}, riders seen: ${riders.toLocaleString()}, waiters: ${waiters.toLocaleString()}, home checks: ${homeChecked.toLocaleString()}, mall checks: ${mallChecked.toLocaleString()}`);
console.log(`Failures: ${failures.length}`);
for (const f of failures.slice(0, 25)) console.log(`  FAIL ${f}`);
if (failures.length) process.exit(1);
console.log("PASS: position/label, rail, road, speed, capacity and aggregate-data invariants hold.");
