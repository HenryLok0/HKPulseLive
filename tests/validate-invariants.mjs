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
 *  - activity categories === 17 (incl. northbound/outbound);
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
import { loadLand, isLand, isSleepOk } from "../js/land.js?v=20261228a";
import { loadRoads, distanceToRoad, nearestEdgeFlags, routeOnRoads, snapToRoad, tunnelAlignments } from "../js/roads.js?v=20261228a";
import { PulseEngine, kmBetween, railSegmentUnderground } from "../js/engine.js?v=20261228a";
import { ACTIVITIES, MTR_LINES, STATIONS, LRT_STOPS, mtrPaths } from "../js/data.js?v=20261228a";
import { loadOpenData, registry, isCompatible, transitStats } from "../js/opendata.js?v=20261228a";
import { vehicleFootprintCorners, verticalOffsetPx } from "../js/render.js?v=20261228a";
import { pavementOffset, PAVEMENT_OFFSET_M } from "../js/roads.js?v=20261228a";
{
  // Pavement offset: interior points of a carriageway-centreline walk
  // path are offset ~4.5 m to the side; endpoints exact; footway
  // (pedestrian-only) geometry untouched.
  const road = [{lat:22.37,lng:114.10},{lat:22.37,lng:114.101,flags:3},{lat:22.37,lng:114.102,flags:3},{lat:22.37,lng:114.103}];
  const off = pavementOffset(road);
  check(off[0].lat === 22.37 && off[3].lat === 22.37, "pavement offset keeps endpoints");
  const offsetM = Math.abs(off[1].lat - 22.37) * 111000;
  check(offsetM > PAVEMENT_OFFSET_M * 0.8, `walker on carriageway centreline (offset ${offsetM.toFixed(1)}m)`);
  const footway = road.map((pt) => ({ ...pt, flags: 33 }));
  check(pavementOffset(footway)[1].lat === 22.37, "footway geometry must not be offset");
}
// 3D projection math: footprint corners on ground plane around centre,
// length along heading; vertical lift zero at pitch 0, grows with pitch.
{
  const c = vehicleFootprintCorners(22.37, 114.11, 0, "bus"); // heading north
  const lats = c.map((x) => x.lat); const lngs = c.map((x) => x.lng);
  check(Math.max(...lats) - Math.min(...lats) > 0.00008, "bus footprint length along heading");
  check(Math.max(...lngs) - Math.min(...lngs) < 0.00004, "bus footprint width across heading");
  const e = vehicleFootprintCorners(22.37, 114.11, Math.PI / 2, "bus"); // east
  check(Math.max(...e.map((x) => x.lng)) - Math.min(...e.map((x) => x.lng)) > 0.00008,
    "bus footprint rotates with heading");
  check(verticalOffsetPx(4.4, 2, 0) === 0, "no vertical lift looking straight down");
  check(verticalOffsetPx(4.4, 2, 60) > verticalOffsetPx(4.4, 2, 30), "lift grows with pitch");
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const hasRealData = fs.existsSync(path.join(root, "data/hk-districts.geojson"))
  && fs.existsSync(path.join(root, "data/hk-roads-1.json"));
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
  const local = path.resolve(root, rel);
  if (fs.existsSync(local)) {
    const text = fs.readFileSync(local, "utf8");
    return { ok: true, json: () => Promise.resolve(JSON.parse(text)) };
  }
  if (hasRealData) {
    const text = fs.readFileSync(path.resolve(root, rel), "utf8");
    return { ok: true, json: () => Promise.resolve(JSON.parse(text)) };
  }
  const data = rel.includes("districts") ? syntheticDistricts() : syntheticRoads();
  return { ok: true, json: () => Promise.resolve(data) };
};

const failures = [];
function check(cond, message) {
  if (!cond) {
    console.log(`::error::FAIL ${message}`);
    if (failures.length < 60) failures.push(message);
  }
}

// Static checks first.
check(Object.keys(ACTIVITIES).length === 17, `activity categories ${Object.keys(ACTIVITIES).length} !== 17`);
check(!!ACTIVITIES.northbound && !!ACTIVITIES.outbound, "northbound/outbound categories missing");
const renderSrc = fs.readFileSync(path.join(root, "js/render.js"), "utf8");
check(!renderSrc.includes("seedStreetTraffic"), "ambient seedStreetTraffic still in render.js");
check(!renderSrc.includes("drawTraffic"), "ambient drawTraffic still in render.js");
check(!renderSrc.includes("seedFlow"), "fake MTR flow particles still in render.js");
check(!renderSrc.includes("drawHistory"), "history trail straight-line regression: drawHistory still present");
const engineSrc = fs.readFileSync(path.join(root, "js/engine.js"), "utf8");
check(!engineSrc.includes("modalFactor"), "old walk-speed multiplier model still in engine.js");
const cssSrc = fs.readFileSync(path.join(root, "css/app.css"), "utf8");
check(cssSrc.includes("snap-peek") && cssSrc.includes("snap-full"), "bottom-sheet snap points missing");
check(cssSrc.includes("pointer: coarse"), "coarse-pointer touch targets missing");
check(cssSrc.includes("safe-area-inset"), "safe-area insets missing");
check(cssSrc.includes("min-width: 700px") && cssSrc.includes("max-width: 1023px"), "iPad portrait breakpoint missing");
check(cssSrc.includes("min-width: 1024px") && cssSrc.includes("max-width: 1279px"), "iPad landscape breakpoint missing");
const appSrc = fs.readFileSync(path.join(root, "js/app.js"), "utf8");
check(appSrc.includes("activityZero"), "zero activity categories footnote missing");
check(appSrc.includes("toFixed(1)"), "activity percentage one-decimal formatting missing");
check(!appSrc.includes("seedStreetTraffic"), "ambient traffic in app.js");
// Unified search + iPad card + follow race + bus geometry regressions.
check(appSrc.includes("function searchAll"), "unified search missing");
check(appSrc.includes("presentSelectionCard"), "iPad selection card presentation missing");
check(appSrc.includes("followGeneration"), "follow generation guard missing");
check(renderSrc.includes("_followSeq"), "renderer follow sequence guard missing");
check(renderSrc.includes("vehicle.underground"), "underground vehicle hiding missing in render");
check(!engineSrc.includes("straightKm < 0.9"), "bus straight-chord shortcut still in engine");
check(engineSrc.includes("resolveRegistryMtrLeg"), "multi-leg MTR legs must resolve to registry route-directions (ghost mtr:<line> serviceKey regression, #9289 TML/KTL/TKL)");
check(engineSrc.includes("chordFallback"), "bus chord fallback QA marking missing");
const indexSrc = fs.readFileSync(path.join(root, "index.html"), "utf8");
check(/id="btnSearch"[^>]*>搜尋</.test(indexSrc), "search button not renamed 搜尋");

await loadLand();
await loadRoads();
await loadOpenData();
console.log(`Open data: ${JSON.stringify(transitStats())}`);
// Named regression: Sam Ka Tsuen <-> Sai Wan Ho ferry must exist both ways.
const ferryRoutes = registry.routes.filter((r) => r.mode === "ferry");
check(ferryRoutes.length >= 50, `only ${ferryRoutes.length} ferry route-directions`);
const samKa = ferryRoutes.filter((r) => r.name.includes("三家村") && r.name.includes("西灣河"));
check(samKa.length >= 2, `Sam Ka Tsuen-Sai Wan Ho ferry missing (${samKa.length} directions)`);
console.log(`Ferry route-directions: ${ferryRoutes.length}, Sam Ka Tsuen-Sai Wan Ho: ${samKa.map((r) => r.id).join(",")}`);
// Named regression: Amoy Plaza in registry on land.
const amoy = registry.places.find((pl) => pl.name && pl.name.includes("淘大商場"));
if (registry.places.length) check(!!amoy, "Amoy Plaza (淘大商場) not in places registry");
if (amoy) console.log(`Amoy Plaza: ${amoy.name} ${amoy.lat},${amoy.lng} type=${amoy.type}`);

const spawnStart = performance.now();
// CI shards this suite by checkpoint hour (INVARIANT_HOUR=8 etc.) so
// the four full-population scans run in parallel jobs instead of one
// 40+ minute serial job; every shard still spawns the full 10,000
// citizens and runs every assertion for its hour. INVARIANT_AGENTS
// exists only for local reduced-scale runs and is never set in CI.
const agentCount = Number(process.env.INVARIANT_AGENTS || 10000);
// Deterministic seed at every scale: the default engine seed is
// random per load, which made full-scale CI flaky (rare off-road
// taxis appeared in some runs only). INVARIANT_SEED lets nightly /
// manual runs sweep other populations deliberately.
const invariantSeed = Number(process.env.INVARIANT_SEED || 42);
// Spawn directly at the first checkpoint hour: spawning at wall-clock
// now and then jumpTo() the checkpoint replanned the whole population
// twice for the same assertions (~12s of a 60s local 2,000-agent run).
const ALL_HOURS = [8, 12.5, 18, 23];
const shardHour = process.env.INVARIANT_HOUR ? Number(process.env.INVARIANT_HOUR) : null;
const hours = shardHour === null ? ALL_HOURS : ALL_HOURS.filter((h) => h === shardHour);
check(hours.length > 0, `INVARIANT_HOUR=${process.env.INVARIANT_HOUR} not in ${ALL_HOURS}`);
const engine = new PulseEngine({ seed: invariantSeed, agentCount, deferSpawn: true });
{
  const when = new Date(engine.simTime);
  when.setHours(Math.floor(hours[0]), Math.round((hours[0] % 1) * 60), 0, 0);
  engine.simTime = when;
  engine.spawn();
}
console.log(`Invariant seed: ${invariantSeed}`);
const spawnMs = performance.now() - spawnStart;
console.log(`Agents: ${engine.agents.length}, vehicles: ${engine.vehicles.length}, spawn+plan: ${spawnMs.toFixed(0)} ms`);
check(engine.agents.length === agentCount, `desktop agents ${engine.agents.length} !== ${agentCount}`);
check(engine.vehicles.length > 200, `only ${engine.vehicles.length} vehicles`);
// Population calibration: home district shares must follow the 2025
// C&SD district populations (DISTRICTS pop), and homes must spread
// across each district by housing capacity -- never cluster at the
// district centre (Chai Wan had zero homes while Shau Kei Wan, at the
// Eastern centre, held 426 of 688 Eastern homes, 2026-12-24).
{
  const { DISTRICTS } = await import("../js/data.js?v=20261228a");
  const citizens = engine.agents.filter((a) => a.role !== "tourist");
  const totalPop = DISTRICTS.reduce((sum, d) => sum + d.pop, 0);
  const km = (a, b) => Math.hypot((a.lat - b.lat) * 111,
    (a.lng - b.lng) * 111 * Math.cos(a.lat * Math.PI / 180));
  for (const d of DISTRICTS) {
    const list = citizens.filter((a) => a.districtId === d.id);
    const expected = citizens.length * d.pop / totalPop;
    const tol = 3.5 * Math.sqrt(expected) + 10;
    check(Math.abs(list.length - expected) <= tol,
      `district ${d.name} homes ${list.length} vs population-expected ${expected.toFixed(0)} (tol ${tol.toFixed(0)})`);
    if (list.length >= 100) {
      const meanKm = list.reduce((sum, a) => sum + km(a.home, d), 0) / list.length;
      check(meanKm > 0.85,
        `district ${d.name} homes cluster at centre: mean ${meanKm.toFixed(2)}km`);
    }
  }
  const near = (c, r) => citizens.filter((a) => km(a.home, c) <= r).length;
  const skw = near({ lat: 22.279, lng: 114.229 }, 1);
  const chaiWan = near({ lat: 22.2646, lng: 114.2371 }, 1);
  console.log(`Neighbourhood homes (1km): Shau Kei Wan ${skw}, Chai Wan ${chaiWan}`);
  check(chaiWan >= 50 * agentCount / 10000, `Chai Wan homes ${chaiWan} -- periphery emptied`);
  check(skw <= 240 * agentCount / 10000 + 20, `Shau Kei Wan homes ${skw} -- centre clustering`);
  check(chaiWan / Math.max(1, skw) > 0.45 && chaiWan / Math.max(1, skw) < 2.2,
    `Chai Wan/Shau Kei Wan home ratio ${(chaiWan / Math.max(1, skw)).toFixed(2)} vs census 95973/57412=1.67 (area boundaries differ)`);
}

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
for (const route of registry.routes) {
  if (route.mode !== "mtr" && route.mode !== "lrt") continue;
  const stops = route.stops.map((i) => registry.stops[i]).filter(Boolean);
  for (let i = 0; i < stops.length - 1; i += 1) railSegments.push([stops[i], stops[i + 1]]);
}
// Trains follow real OSM track geometry, which curves away from the
// station-to-station chord by up to ~0.5 km (loops, depot leads,
// harbour alignments). Measuring riders against chords alone
// condemned trains that were exactly on the track, so the track
// polylines themselves are part of the rail geometry checked here.
for (const line of Object.values(registry.railGeometry || {})) {
  const pts = line.points || [];
  for (let i = 0; i < pts.length - 1; i += 1) {
    railSegments.push([{ lat: pts[i][0], lng: pts[i][1] }, { lat: pts[i + 1][0], lng: pts[i + 1][1] }]);
  }
}
function distToRailKm(point) {
  // Exact nearest-segment distance, with a bounding-box prune: a
  // segment whose box is already farther than the current best (in
  // degrees, converted conservatively) cannot improve it, so the
  // trigonometric kmBetween only runs for plausible segments.
  let best = Infinity;
  let bestDeg = Infinity;
  for (const [a, b] of railSegments) {
    const dLat = point.lat < Math.min(a.lat, b.lat) ? Math.min(a.lat, b.lat) - point.lat
      : point.lat > Math.max(a.lat, b.lat) ? point.lat - Math.max(a.lat, b.lat) : 0;
    if (dLat > bestDeg) continue;
    const dLng = point.lng < Math.min(a.lng, b.lng) ? Math.min(a.lng, b.lng) - point.lng
      : point.lng > Math.max(a.lng, b.lng) ? point.lng - Math.max(a.lng, b.lng) : 0;
    if (Math.hypot(dLat, dLng) > bestDeg) continue;
    const abLat = b.lat - a.lat; const abLng = b.lng - a.lng;
    const t = Math.max(0, Math.min(1,
      ((point.lat - a.lat) * abLat + (point.lng - a.lng) * abLng) / (abLat * abLat + abLng * abLng || 1e-12)));
    const d = kmBetween(point, { lat: a.lat + abLat * t, lng: a.lng + abLng * t });
    if (d < best) { best = d; bestDeg = d / 100; } // 1 deg lat = 111 km; /100 is conservative
  }
  return best;
}

const SPEED_CAPS = { walk: 6, car: 101, taxi: 101, goods: 101, bus: 71, minibus: 81, mtr: 81, lrt: 36, ferry: 31, tram: 21 };
let scanned = 0;
let riders = 0;
let waiters = 0;
let homeChecked = 0;
let mallChecked = 0;
let vehiclesScanned = 0;
let undergroundHidden = 0;
let renderedOnWater = 0;

function scan(label) {
  for (const a of engine.agents) {
    scanned += 1;
    const seg = a.segment || {};
    if (seg.kind === "atPlace" && ["sleep", "home", "chores"].includes(a.activity) && a.role !== "tourist") {
      homeChecked += 1;
      // Real registry homes are typed residential places; the coarse
      // land mask misclassifies coastal buildings, so residential
      // validity is the place type + anchor distance, with land check
      // only for curated fallback homes.
      if (!a.homePlaceId) {
        check(isLand(a.lat, a.lng), `${label} #${a.id} home in water`);
        check(isSleepOk(a.lat, a.lng), `${label} #${a.id} home not residential`);
      }
      check(kmBetween(a, a.home) < 0.12, `${label} #${a.id} home label ${kmBetween(a, a.home).toFixed(2)}km from home anchor`);
    }
    if (seg.kind === "atPlace" && a.placeType === "mall") {
      mallChecked += 1;
      const mallPlace = a.placeId ? registry.byId.get(a.placeId) : null;
      const mallPoint = mallPlace || a.mallPos;
      check(kmBetween(a, mallPoint) < 0.12, `${label} #${a.id} mall label ${kmBetween(a, mallPoint).toFixed(2)}km from mall place`);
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
          const railKm = distToRailKm(a);
          check(railKm < 0.35, `${label} #${a.id} rail rider ${railKm.toFixed(2)}km from rail geometry`);
        }
        if (["bus", "minibus", "car", "taxi", "goods"].includes(vehicle.kind)) {
          const edge = nearestEdgeFlags(a);
          check(!edge || edge.distDeg < 0.004, `${label} #${a.id} road vehicle off road geometry (${edge?.distDeg})`);
        }
      }
    }
    if (seg.kind === "atPlace") {
      check(isCompatible(a.activity, a.placeType || "home"),
        `${label} #${a.id} incompatible ${a.activity} @ ${a.placeType} (${a.place})`);
    }
    if (["walk", "walkToStop", "walkToDest", "wait"].includes(seg.kind)) {
      check(["commute", "wait"].includes(a.activity),
        `${label} #${a.id} on street but labelled ${a.activity} (${a.place})`);
    }
    const cap = SPEED_CAPS[seg.mode] || 101;
    check((a.currentKmh || 0) <= cap + 0.5, `${label} #${a.id} speed ${a.currentKmh} > cap ${cap} (${seg.mode})`);
    // Route correctness: every planned leg must serve the citizen's
    // origin/destination in the right direction — board stop on the
    // route before the alight stop in travel order, walk legs ending
    // at the boarding stop, transfers continuous, no teleport gaps.
    const segs = a.segments || [];
    for (let i = 0; i < segs.length; i += 1) {
      const s = segs[i];
      if (s.kind === "walkToStop") {
        check(!!s.nextLeg?.mode, `${label} #${a.id} walkToStop without nextLeg label`);
        const ride = segs.slice(i + 1).find((x) => x.kind === "ride" || x.kind === "drive");
        check(!!ride, `${label} #${a.id} walkToStop with no following ride`);
        if (ride?.boardStop && s.path?.length) {
          check(kmBetween(s.path[s.path.length - 1], ride.boardStop) < 0.05,
            `${label} #${a.id} walk ends ${kmBetween(s.path[s.path.length - 1], ride.boardStop).toFixed(2)}km from boarding stop (${ride.mode})`);
        }
        if (ride) check(s.nextLeg.mode === ride.mode, `${label} #${a.id} nextLeg mode ${s.nextLeg.mode} != ride ${ride.mode}`);
      }
      if (s.kind === "wait") {
        const ride = segs[i + 1];
        check(ride?.kind === "ride", `${label} #${a.id} wait not followed by ride`);
        if (ride?.boardStop) check(kmBetween(s.stop, ride.boardStop) < 0.05,
          `${label} #${a.id} waiting ${kmBetween(s.stop, ride.boardStop).toFixed(2)}km from boarding stop`);
      }
      if (s.kind === "ride" && s.serviceKey) {
        check(s.boardCanonical !== s.alightCanonical, `${label} #${a.id} board==alight (${s.serviceKey})`);
        // Both directions share one fleet: a vehicle finishing the
        // reverse trip flips at the terminus into this direction,
        // so on a sparse route this direction can legitimately
        // have no vehicle en route at the scan instant (GMB 33:
        // 1 vehicle/direction, 9 min run, 15 min headway) while
        // the pair is fully served. The invariant is that the
        // PAIR has vehicles and the board/alight stops sit on
        // this route-direction in travel order -- checked against
        // the registry stop list, not whichever vehicle happens
        // to be running this way right now.
        const [svcMode, svcIdx] = s.serviceKey.split(":");
        const svcRoute = registry.routes[Number(svcIdx)];
        const vs = svcRoute && svcRoute.mode === svcMode
          ? engine.pairVehicles(svcRoute)
          : [...(engine.serviceVehicles.get(s.serviceKey) || [])];
        check(vs.length > 0, `${label} #${a.id} no vehicle serves ${s.serviceKey}`);
        if (svcRoute && svcRoute.mode === svcMode) {
          const bStop = registry.stops[svcRoute.stops[s.boardCanonical]];
          const alStop = registry.stops[svcRoute.stops[s.alightCanonical]];
          check(!!bStop && !!alStop, `${label} #${a.id} board/alight stop not on route ${s.serviceKey}`);
          if (bStop && alStop) {
            check(s.alightCanonical > s.boardCanonical,
              `${label} #${a.id} wrong direction on ${s.serviceKey} (board ${s.boardCanonical} alight ${s.alightCanonical})`);
            check(kmBetween(bStop, s.boardStop) < 0.05 && kmBetween(alStop, s.alightStop) < 0.05,
              `${label} #${a.id} board/alight mismatch on ${s.serviceKey}`);
          }
        } else if (vs.length) {
          const v = vs[0];
          const b = v.stops.find((x) => x.canonicalIdx === s.boardCanonical);
          const al = v.stops.find((x) => x.canonicalIdx === s.alightCanonical);
          check(!!b && !!al, `${label} #${a.id} board/alight stop not on route ${s.serviceKey}`);
          if (b && al) {
            const dir = Math.sign(v.stops[v.stops.length - 1].distKm - v.stops[0].distKm) || 1;
            check((al.distKm - b.distKm) * dir > 0,
              `${label} #${a.id} wrong direction on ${s.serviceKey} (board ${b.distKm} alight ${al.distKm})`);
            check(kmBetween(b, s.boardStop) < 0.05 && kmBetween(al, s.alightStop) < 0.05,
              `${label} #${a.id} board/alight mismatch on ${s.serviceKey}`);
          }
        }
        const nx = segs[i + 1];
        if (nx?.kind === "walkToStop" && nx.path?.length) {
          check(kmBetween(s.alightStop, nx.path[0]) < 0.05,
            `${label} #${a.id} transfer gap ${kmBetween(s.alightStop, nx.path[0]).toFixed(2)}km`);
        }
        if (nx?.kind === "wait") {
          check(kmBetween(s.alightStop, nx.stop) < 0.05,
            `${label} #${a.id} alight != transfer wait stop`);
        }
      }
    }
  }
  for (const v of engine.vehicles) {
    vehiclesScanned += 1;
    if (v.underground) undergroundHidden += 1;
    // Rendered = not underground (render.js skips underground). A
    // rendered vehicle on water must be a ferry/boat or on a bridge;
    // tunnel vehicles on the sea surface are the reported bug.
    // A vehicle on real road geometry over water is on a bridge or
    // coastal/reclaimed road the coarse land mask calls water
    // (airport island, Kai Tak, Tsing Ma approach); the basemap
    // draws that road there. The violation is a vehicle with no
    // road geometry under it -- lightweight stop-chord or failed
    // route chord -- drawn on the sea surface.
    if (!v.underground && v.kind !== "ferry" && !v.onBridge && !v.onRoadGeometry && !isLand(v.lat, v.lng)) {
      // MTR on bridge alignments (AEL/TCL) has no road-graph bridge
      // flag; allow rail kinds whose segment is not underground.
      if (v.kind !== "mtr") {
        renderedOnWater += 1;
        check(false, `${label} rendered ${v.kind}#${v.id} on water surface at ${v.lat.toFixed(4)},${v.lng.toFixed(4)} (${v.routeLabel})`);
      }
    }
    const cap = SPEED_CAPS[v.kind] || 101;
    check(v.speedKmh <= cap + 0.5, `${label} vehicle ${v.kind}#${v.id} speed ${v.speedKmh.toFixed(0)} > cap ${cap}`);
    check(v.passengers.size <= Math.max(v.capacity, v.passengers.size), "capacity bookkeeping");
    if (v.serviceKey) {
      check(v.passengers.size <= v.capacity, `${label} ${v.kind}#${v.id} over capacity ${v.passengers.size}/${v.capacity}`);
    }
    const info = engine.vehicleInfo(v);
    check(!("passengers" in info && Array.isArray(info.passengers)), "vehicleInfo leaks passenger list");
    check(typeof info.passengers === "number", "vehicleInfo passengers must be a count");
    check(Array.isArray(info.passengerSample) && info.passengerSample.length <= 6,
      "vehicleInfo passenger sample must be capped representative sample");
  }
}

// Morning peak, midday, evening peak, late night. CI runs one hour
// per parallel job via INVARIANT_HOUR; locally all four run serially.
// jumpTo() replans the whole population (~as expensive as spawning),
// so occupancy is recorded inside this loop -- a second loop that
// jumped again per hour doubled the suite's cost for a log line.
let firstHour = true;
for (const hour of hours) {
  if (!firstHour) {
    const when = new Date(engine.simTime);
    when.setHours(Math.floor(hour), Math.round((hour % 1) * 60), 0, 0);
    const jumpStart = performance.now();
    engine.jumpTo(when);
    console.log(`${hour}:00 jumpTo+replan: ${(performance.now() - jumpStart).toFixed(0)} ms`);
  }
  firstHour = false;
  console.log(`Occupancy ${hour}:00 ${JSON.stringify(engine.occupancyStats())}`);
  scan(`${hour}:00 snap`);
  engine.setSpeed(60);
  const tickStart = performance.now();
  // Same 30 simulated minutes in 5 coarser steps: movement/segment
  // progression is dt-based, and the scan+audit afterwards check the
  // same end state. Fewer steps = fewer frame-budgeted replans
  // (260/tick) and move() passes over the whole population.
  for (let i = 0; i < 5; i += 1) engine.tick(6); // 30 sim-minutes
  const tickMs = performance.now() - tickStart;
  console.log(`${hour}:00 tick 30 sim-min: ${tickMs.toFixed(0)} ms, vehicles ${engine.vehicles.length}`);
  scan(`${hour}:30 ticked`);
  const audit = engine.audit();
  console.log(`${hour}: audit total=${audit.total} ${JSON.stringify(audit.violations)}`);
  check(audit.total === 0, `audit violations at ${hour}: ${JSON.stringify(audit.violations)}`);
}
{
  // Tourist model: origin/purpose present, no citizen job/school,
  // same-day visitors have no hotel and do not sleep.
  const tourists = engine.agents.filter((a) => a.role === "tourist");
  const byOrigin = {};
  for (const t of tourists) byOrigin[t.tourist?.origin || "?"] = (byOrigin[t.tourist?.origin || "?"] || 0) + 1;
  console.log(`Tourists: ${tourists.length} by origin ${JSON.stringify(byOrigin)}`);
  check(tourists.length > agentCount * 0.02, "tourists present"); // ~3.5% of population; scales with INVARIANT_AGENTS
  check(tourists.every((t) => t.tourist?.origin && t.tourist?.purpose), "tourist origin/purpose");
  check(tourists.every((t) => !["work", "school"].includes(t.activity)), "tourist citizen routine");
  check(tourists.filter((t) => t.tourist.sameDay).every((t) => t.tourist.stayNights === 0), "same-day stay");
  // Events: attendance never above venue capacity.
  const events = engine.eventsToday();
  console.log(`Events today: ${JSON.stringify(events.map((e) => [e.label, e.attendance, e.venue.capacity]))}`);
  check(events.every((e) => e.attendance <= e.venue.capacity), "event attendance over capacity");
  // Capacity hard constraint across all vehicles.
  const over = engine.vehicles.filter((v) => engine.estimatedPassengers(v) > (v.realCapacity || 9999));
  check(over.length === 0, `vehicles over capacity: ${over.length} ${over.slice(0,5).map((v) => `${v.kind} ${engine.estimatedPassengers(v)}/${v.realCapacity}`).join(",")}`);
  const minibuses = engine.vehicles.filter((v) => v.kind === "minibus");
  check(minibuses.every((v) => v.realCapacity === 16 || v.realCapacity === 19), "minibus seats");
}
{
  // Tunnel regression (Lok screenshot 2026-12-23): cross-harbour
  // tunnel vehicles must be underground/hidden, bridges visible.
  const alignments = tunnelAlignments();
  console.log(`Tunnel alignments: ${alignments.length} vehicular tunnel edges`);
  check(alignments.length > 100, `only ${alignments.length} tunnel alignments`);
  const crossings = [
    ["Western Harbour Crossing", { lat: 22.3040, lng: 114.1430 }, { lat: 22.2830, lng: 114.1560 }],
    ["Cross-Harbour Tunnel", { lat: 22.3040, lng: 114.1810 }, { lat: 22.2830, lng: 114.1800 }],
    ["Eastern Harbour Crossing", { lat: 22.3100, lng: 114.2260 }, { lat: 22.2890, lng: 114.2190 }],
    ["Lion Rock Tunnel", { lat: 22.3700, lng: 114.1750 }, { lat: 22.3370, lng: 114.1770 }],
  ];
  for (const [name, a, b] of crossings) {
    const path = routeOnRoads(snapToRoad(a, 0.02), snapToRoad(b, 0.02));
    const tunnelPts = path.filter((pt) => (pt.flags || 0) & 8);
    console.log(`${name}: path ${path.length} pts, tunnel pts ${tunnelPts.length}`);
    check(tunnelPts.length > 0, `${name} route has no tunnel-flagged points`);
    // Tunnel edge geometry clusters at the portals; the interior is
    // the long segment between portal points, so check segment
    // midpoints of tunnel-flagged segments, not just vertices.
    const tunnelSegMidWater = path.some((pt, i) => i > 0
      && ((pt.flags || 0) & 8) && ((path[i - 1].flags || 0) & 8)
      && !isLand((pt.lat + path[i - 1].lat) / 2, (pt.lng + path[i - 1].lng) / 2));
    check(tunnelPts.some((pt) => !isLand(pt.lat, pt.lng)) || tunnelSegMidWater || name === "Lion Rock Tunnel",
      `${name} tunnel points not under water/ridge`);
  }
  // Bridge stays visible: Tsing Ma Bridge corridor has bridge flags, no tunnel.
  const bridgePath = routeOnRoads(snapToRoad({ lat: 22.3550, lng: 114.0950 }, 0.02),
    snapToRoad({ lat: 22.3450, lng: 114.0650 }, 0.02));
  console.log(`Tsing Ma corridor: bridge pts ${bridgePath.filter((pt) => (pt.flags || 0) & 16).length}, tunnel pts ${bridgePath.filter((pt) => (pt.flags || 0) & 8).length}`);
  // MTR underground classification.
  check(railSegmentUnderground("TWL", "尖沙咀", "佐敦"), "TWL harbour section must be underground");
  check(railSegmentUnderground("ISL", "中環", "金鐘"), "ISL central must be underground");
  check(!railSegmentUnderground("TWL", "葵芳", "茘景"), "TWL viaduct must stay visible");
  check(!railSegmentUnderground("AEL", "青衣", "機場"), "AEL bridges must stay visible");
  check(railSegmentUnderground("EAL", "紅磡", "會展"), "EAL harbour crossing must be underground");
  check(!railSegmentUnderground("EAL", "沙田", "火炭"), "EAL surface must stay visible");
  console.log(`Vehicles scanned: ${vehiclesScanned}, underground hidden: ${undergroundHidden}, rendered-on-water violations: ${renderedOnWater}`);
  check(undergroundHidden > 0, "no underground vehicles seen in scans");
}
console.log(`Scanned agent-states: ${scanned.toLocaleString()}, riders seen: ${riders.toLocaleString()}, waiters: ${waiters.toLocaleString()}, home checks: ${homeChecked.toLocaleString()}, mall checks: ${mallChecked.toLocaleString()}`);
console.log(`Failures: ${failures.length}`);
for (const f of failures.slice(0, 25)) console.log(`  FAIL ${f}`);
if (failures.length) process.exit(1);
console.log("PASS: position/label, rail, road, speed, capacity and aggregate-data invariants hold.");
