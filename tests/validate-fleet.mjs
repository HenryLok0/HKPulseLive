/* Realistic vehicle quantities: fleet per route-direction =
 * (one-way run + layover) / headway for the period, first/last
 * service respected, layered lightweight/promoted geometry.
 * Named cases: Tsuen Wan Line peak, a frequent bus route, a sparse
 * minibus route, overnight.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { loadOpenData, registry } from "../js/opendata.js?v=20261225x";
import { PulseEngine } from "../js/engine.js?v=20261225x";
import { operatorLabel } from "../js/data.js?v=20261225x";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
global.window = { innerWidth: 1280 };
Object.defineProperty(globalThis, "navigator", {
  value: { hardwareConcurrency: 8, deviceMemory: 16 }, configurable: true,
});
global.fetch = async (url) => {
  const rel = String(url).split("?")[0];
  const text = fs.readFileSync(path.resolve(root, rel), "utf8");
  return { ok: true, json: () => Promise.resolve(JSON.parse(text)) };
};

let failures = 0;
const check = (cond, msg) => { if (!cond) { failures += 1; console.log(`FAIL ${msg}`); } };

await loadOpenData();
check(registry.routes.length > 3000, `routes ${registry.routes.length}`);

const engine = new PulseEngine({ seed: 42, deferSpawn: true, agentCount: 100 });
const at = (hour) => {
  const d = new Date(2026, 11, 23, Math.floor(hour), Math.round((hour % 1) * 60));
  engine.simTime = d;
  return d;
};

// Tsuen Wan Line peak: ~15-17 trains/direction, ~30+ total.
at(8);
const twl = registry.routes.filter((r) => r.mode === "mtr" && r.name === "TWL");
check(twl.length === 2, `TWL directions ${twl.length}`);
const twlCounts = twl.map((r) => engine.fleetPlan(r).count);
console.log(`TWL peak per direction: ${twlCounts.join(", ")} total ${twlCounts.reduce((a, b) => a + b, 0)}`);
check(twlCounts.every((n) => n >= 12 && n <= 20), `TWL peak count out of range ${twlCounts}`);
check(twlCounts.reduce((a, b) => a + b, 0) >= 26, "TWL peak total below ~30");

// Frequent bus route vs sparse minibus route.
const buses = registry.routes.filter((r) => r.mode === "bus" && r.headwayPeakMin);
buses.sort((a, b) => a.headwayPeakMin - b.headwayPeakMin);
const frequent = buses[0];
const frequentCount = engine.fleetPlan(frequent).count;
console.log(`Frequent bus ${frequent.operator} ${frequent.name}: headway ${frequent.headwayPeakMin}min -> ${frequentCount}/direction`);
check(frequentCount >= 4, "frequent bus route fleet too small");
const minibuses = registry.routes.filter((r) => r.mode === "minibus" && (r.headwayOffpeakMin || 0) >= 25);
if (minibuses.length) {
  const sparse = minibuses[0];
  const sparseCount = engine.fleetPlan(sparse).count;
  console.log(`Sparse minibus ${sparse.name}: headway ${sparse.headwayOffpeakMin}min -> ${sparseCount}/direction`);
  check(sparseCount <= 4, "sparse minibus fleet too large");
}

// Fleet totals by hour from the plan (all route-directions).
for (const hour of [8, 13, 18, 23, 3]) {
  at(hour);
  const byMode = {};
  for (const route of registry.routes) {
    const plan = engine.fleetPlan(route);
    if (plan.inService) byMode[route.mode] = (byMode[route.mode] || 0) + plan.count;
  }
  const total = Object.values(byMode).reduce((a, b) => a + b, 0);
  console.log(`${String(hour).padStart(2, "0")}:00 planned fleet ${JSON.stringify(byMode)} total ${total}`);
  if (hour === 8) {
    check(byMode.bus > 3500, `peak bus fleet ${byMode.bus} far below ~5,000 in service`);
    check(byMode.mtr > 200, `peak MTR trains ${byMode.mtr} far below ~300`);
    check(total > 5500, `peak total fleet ${total} too low`);
  }
  if (hour === 3) check(total < 600, `overnight fleet ${total} should wind down to overnight routes only`);
  if (hour === 23) check(total < 4500, `23:00 fleet ${total} should taper`);
}

// First/last service: a daytime-only route has no 03:00 fleet.
at(3);
const dayRoute = registry.routes.find((r) => r.mode === "bus" && r.first && r.last
  && r.first >= "05:00" && r.last <= "24:00");
if (dayRoute) check(engine.fleetPlan(dayRoute).count === 0, "daytime route running at 03:00");

// Spawn at peak: counts match plan, lightweight bus/minibus, promotion works.
at(8);
const spawnStart = performance.now();
engine.initVehicles();
const spawnMs = performance.now() - spawnStart;
const stats = engine.fleetStats();
console.log(`spawn ${spawnMs.toFixed(0)}ms vehicles ${engine.vehicles.length} stats ${JSON.stringify(stats)}`);
check(engine.vehicles.length > 5500, `spawned vehicles ${engine.vehicles.length}`);
check(stats.bus.lightweight > 3000, "bus fleet should mostly be lightweight");
const lightBus = engine.vehicles.find((v) => v.kind === "bus" && v.lightweight);
check(!!lightBus, "no lightweight bus to promote");
if (lightBus) {
  check(engine.promoteService(lightBus.serviceKey), "promoteService failed");
  check(!lightBus.lightweight, "vehicle still lightweight after promotion");
  check(lightBus.path.length > lightBus.stops.length, "promoted path is not road geometry");
  check(lightBus.routeLabel.startsWith(operatorLabel(lightBus.operator)),
    `route label not localised: ${lightBus.routeLabel}`);
}
// Tram label is 電車 in Cantonese, 电车 simplified, Tram in English.
check(operatorLabel("TRAM") === "電車", "TRAM Cantonese label");
check(operatorLabel("TRAM", "zh-CN") === "电车", "TRAM simplified label");
check(operatorLabel("TRAM", "en") === "Tram", "TRAM English label");
const tram = engine.vehicles.find((v) => v.kind === "tram");
if (tram) check(tram.routeLabel.startsWith("電車") || tram.routeLabel.startsWith("山頂纜車"),
  `tram route label ${tram.routeLabel}`);

// Tick performance with the full fleet (bucketed lightweight updates).
engine.agents = [];
// Warm up JIT/buckets, then median of 5 batches: shared CI runners
// vary 2-3x run to run, a single mean flakes (20.84ms on CI vs
// ~8ms local for identical code). Median keeps the 16ms budget
// meaningful without hiding a real regression.
for (let i = 0; i < 30; i += 1) engine.updateVehicles(1);
const batchMs = [];
for (let b = 0; b < 5; b += 1) {
  const tickStart = performance.now();
  for (let i = 0; i < 60; i += 1) engine.updateVehicles(1);
  batchMs.push((performance.now() - tickStart) / 60);
}
batchMs.sort((a, b) => a - b);
const tickMs = batchMs[2];
console.log(`updateVehicles avg ${tickMs.toFixed(2)}ms/call at ${engine.vehicles.length} vehicles`);
check(tickMs < 16, `vehicle tick ${tickMs.toFixed(2)}ms too slow`);
// No vehicle off its route geometry after advancing.
for (const v of engine.vehicles) {
  check(v.distKm >= -0.001 && v.distKm <= v.totalKm + 0.001, `vehicle ${v.id} off route`);
  if (failures > 5) break;
}
// Ferry fleets are per direction-PAIR (round-trip cycle / headway),
// not a minimum of one vessel per direction: single-vessel shuttle
// routes must show exactly one boat.
{
  at(13);
  const samKa = registry.routes.filter((r) => r.mode === "ferry" && /三家村/.test(r.name) && /西灣河/.test(r.name));
  check(samKa.length === 2, `Sam Ka Tsuen directions ${samKa.length}`);
  const samPlan = engine.fleetPlan(samKa[0]);
  console.log(`Sai Wan Ho-Sam Ka Tsuen pairCount ${samPlan.pairCount} (cycle/headway)`);
  check(samPlan.pairCount === 1, `Sam Ka Tsuen should be single-vessel, got ${samPlan.pairCount}`);
  // Sai Wan Ho-Kwun Tong is also a single-vessel shuttle: 15 min
  // crossing, 30 min headway, departures offset by 15 min at each
  // end (Kwun Tong :18/:48, Sai Wan Ho :03/:33). It must never
  // show two boats meeting mid-harbour.
  const swhKt = registry.routes.filter((r) => r.mode === "ferry" && /西灣河/.test(r.name) && /觀塘/.test(r.name));
  check(swhKt.length === 2, `Sai Wan Ho-Kwun Tong directions ${swhKt.length}`);
  for (const hour of [8, 13, 18]) {
    at(hour);
    const plan = engine.fleetPlan(swhKt[0]);
    console.log(`Sai Wan Ho-Kwun Tong ${hour}:00 pairCount ${plan.pairCount} (run ${plan.oneWayMins}min headway ${plan.headway}min)`);
    check(plan.pairCount === 1, `Sai Wan Ho-Kwun Tong ${hour}:00 should be single-vessel, got ${plan.pairCount}`);
  }
  at(13);
  const swhVessels = engine.ferryPairVehicles(swhKt[0]).filter((v) => !v.retiring);
  console.log(`Sai Wan Ho-Kwun Tong spawned vessels ${swhVessels.length}`);
  check(swhVessels.length === 1, `Sai Wan Ho-Kwun Tong spawned ${swhVessels.length} vessels, expected 1`);
  let pairRoutes = 0; let singleVessel = 0; let ferryTotal = 0;
  const seenPairs = new Set();
  for (const r of registry.routes.filter((x) => x.mode === "ferry")) {
    const plan = engine.fleetPlan(r);
    if (plan.inService) ferryTotal += plan.count;
    const pairKey = [r.idx, r.reverseIdx].sort((a, b) => a - b).join(":");
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    if (plan.inService) { pairRoutes += 1; if (plan.pairCount === 1) singleVessel += 1; }
  }
  console.log(`13:00 ferry pairs in service ${pairRoutes}, single-vessel ${singleVessel}, planned vessels ${ferryTotal.toFixed(1)}`);
  check(singleVessel > 0, "expected some single-vessel ferry routes");
  // Spawned state: Sam Ka Tsuen pair has exactly one vessel total.
  const samVessels = engine.ferryPairVehicles(samKa[0]).filter((v) => !v.retiring);
  console.log(`Sam Ka Tsuen spawned vessels ${samVessels.length}`);
  check(samVessels.length === 1, `Sam Ka Tsuen spawned ${samVessels.length} vessels, expected 1`);
}

// Incident propagation: suspended line plans no trains, delayed line
// thins service, citizens reroute off suspended rail / jammed roads.
{
  at(8);
  const mtrRoute = registry.routes.find((r) => r.mode === "mtr");
  if (mtrRoute) {
    const normal = engine.fleetPlan(mtrRoute);
    engine.setWorld({ suspendedLines: [mtrRoute.name] });
    check(engine.fleetPlan(mtrRoute).count === 0, "suspended line should plan zero trains");
    check(engine.railIncidentFactor(mtrRoute.name) === 0, "suspended line factor 0");
    engine.setWorld({ suspendedLines: [], delayedLines: [mtrRoute.name], mtrDelay: true });
    const delayed = engine.fleetPlan(mtrRoute);
    check(delayed.headway > normal.headway, "delayed line headway should lengthen");
    check(engine.railIncidentFactor("不存在綫") === 1, "unaffected line keeps full speed");
    engine.setWorld({ delayedLines: [], mtrDelay: false });
  }
  const agent = { id: 7, wealth: "mid" };
  const from = { lat: 22.3193, lng: 114.1694 }; const dest = { lat: 22.2819, lng: 114.1582 };
  engine.setWorld({ suspendedLines: ["港島綫"] });
  let railModes = 0;
  for (let i = 1; i <= 200; i += 1) {
    const m = engine.transportRoll({ id: i, wealth: "mid" }, from, dest);
    if (m === "mtr" || m === "lightRail") railModes += 1;
  }
  check(railModes === 0, `suspended rail: citizens still choosing rail (${railModes})`);
  engine.setWorld({ suspendedLines: [], jam: true });
  let roadModes = 0; let railModes2 = 0;
  for (let i = 1; i <= 200; i += 1) {
    const m = engine.transportRoll({ id: i, wealth: "mid" }, from, dest);
    if (["bus","minibus","car","taxi"].includes(m)) roadModes += 1;
    if (m === "mtr") railModes2 += 1;
  }
  console.log(`jam reroute: road ${roadModes}/200 rail ${railModes2}/200`);
  check(railModes2 > 0, "jam should push some citizens to rail");
  engine.setWorld({ jam: false });
}

console.log(failures ? `validate-fleet: ${failures} FAILURES` : "validate-fleet: PASS");
process.exit(failures ? 1 : 0);
