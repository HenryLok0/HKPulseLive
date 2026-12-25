/* Targeted geometry regressions: tunnels hidden, buses on roads,
 * MTR on track geometry. Lightweight (no 10k-agent spawn). */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { setRoadsGraph, routeOnRoads, snapToRoad, tunnelAlignments, decodeRoadsPart, buildAdjacency } from "../js/roads.js?v=20261226x";
import { railSegmentUnderground, pointAtKm } from "../js/engine.js?v=20261226x";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (cond, msg) => { if (!cond) { failures += 1; console.log(`::error::FAIL ${msg}`); } };

const parts = [1,2,3,4,5,6].map((i) => decodeRoadsPart(JSON.parse(fs.readFileSync(path.join(root, `data/hk-roads-${i}.json`), "utf8"))));
const allNodes = parts.flatMap(p=>p.nodes);
const allEdges = parts.flatMap(p=>p.edges);
setRoadsGraph({ nodes: allNodes, edges: allEdges, adj: buildAdjacency(allNodes.length, allEdges) });
const transit = JSON.parse(fs.readFileSync(path.join(root, "data/transit.json"), "utf8"));
if (transit.q) {
  for (const s of transit.stops) { s[2] /= transit.q; s[3] /= transit.q; }
  for (const r of transit.routes) { let acc = 0; r.stops = r.stops.map((d) => { acc += d; return acc; }); }
}
const stops = transit.stops.map(s => ({ name: s[1], lat: s[2], lng: s[3], mode: s[4] }));

const alignments = tunnelAlignments();
console.log(`Vehicular tunnel alignments: ${alignments.length}`);
check(alignments.length > 100, "tunnel alignments missing");

const stopByName = (name) => stops.find((st) => st.name === name);
const crossings = [
  ["Western Harbour Crossing", stopByName("西隧轉車站"), stopByName("山道")],
  ["Cross-Harbour Tunnel", stopByName("紅隧轉車站"), stopByName("利景酒店")],
  ["Eastern Harbour Crossing", {lat:22.3100,lng:114.2260}, {lat:22.2890,lng:114.2190}],
  ["Lion Rock Tunnel", {lat:22.3700,lng:114.1750}, {lat:22.3370,lng:114.1770}],
  ["Aberdeen Tunnel", {lat:22.2740,lng:114.1800}, {lat:22.2550,lng:114.1800}],
].filter(([, a, b]) => a && b);
for (const [name, a, b] of crossings) {
  const pathPts = routeOnRoads(snapToRoad(a, 0.02), snapToRoad(b, 0.02));
  const tunnelPts = pathPts.filter(pt => (pt.flags || 0) & 8);
  console.log(`${name}: ${pathPts.length} pts, tunnel ${tunnelPts.length}`);
  check(tunnelPts.length > 0, `${name}: no tunnel-flagged points (vehicles would show on surface)`);
}
// Bridge corridor stays visible (bridge flags, no tunnel).
const bridge = routeOnRoads(snapToRoad({lat:22.3550,lng:114.0950},0.02), snapToRoad({lat:22.3450,lng:114.0650},0.02));
console.log(`Tsing Ma corridor: bridge pts ${bridge.filter(p=>(p.flags||0)&16).length}, tunnel pts ${bridge.filter(p=>(p.flags||0)&8).length}`);

// MTR underground classification.
check(railSegmentUnderground("TWL","尖沙咀","佐敦"), "TWL harbour underground");
check(!railSegmentUnderground("TWL","葵芳","茘景"), "TWL viaduct visible");
check(!railSegmentUnderground("AEL","青衣","機場"), "AEL bridge visible");
check(railSegmentUnderground("EAL","紅磡","會展"), "EAL harbour underground");
check(!railSegmentUnderground("EAL","沙田","火炭"), "EAL surface visible");

// Bus/minibus/tram legs: road-matched, chord fallback rate reported.
for (const mode of ["bus","minibus","tram"]) {
  const routes = transit.routes.filter(r => r.mode === mode).filter((_,i) => i % 37 === 0).slice(0, 24);
  let legs = 0, chord = 0, pts = 0;
  for (const r of routes) {
    for (let i = 1; i < r.stops.length; i += 1) {
      const a = stops[r.stops[i-1]], b = stops[r.stops[i]];
      const leg = routeOnRoads(snapToRoad(a,0.01), snapToRoad(b,0.01));
      legs += 1; pts += leg.length;
      if (!leg || leg.length < 3 || !leg.some(pt => pt.flags !== undefined)) chord += 1;
    }
  }
  console.log(`${mode}: sampled routes ${routes.length}, legs ${legs}, chord-fallback ${chord} (${(100*chord/legs).toFixed(1)}%), avg pts/leg ${(pts/legs).toFixed(1)}`);
  check(chord / legs < 0.25, `${mode} chord fallback rate too high`);
}

// Rail geometry file (if built): every mtr/lrt route present, monotonic stop distances.
const railPath = path.join(root, "data/rail-geometry.json");
if (fs.existsSync(railPath)) {
  const rail = JSON.parse(fs.readFileSync(railPath, "utf8"));
  const lines = rail.lines || {};
  let missing = 0, chordLines = 0, totalPts = 0;
  for (const r of transit.routes.filter(x => x.mode === "mtr" || x.mode === "lrt")) {
    const key = `${r.mode}:${r.name}:${r.from}>${r.to}`;
    const line = lines[key];
    if (!line) { missing += 1; console.log(`missing rail geometry ${key}`); continue; }
    totalPts += line.points.length;
    if (String(line.source).includes("chord")) chordLines += 1;
    const sd = line.stopDistKm || [];
    for (let i = 1; i < sd.length; i += 1) check(sd[i] >= sd[i-1] - 1e-6, `${key} stopDistKm not monotonic`);
    check(line.points.length >= r.stops.length, `${key} too few points`);
  }
  console.log(`Rail geometry: lines ${Object.keys(lines).length}, missing ${missing}, chord lines ${chordLines}, total points ${totalPts}`);
  check(missing === 0, "rail geometry missing lines");
} else {
  console.log("Rail geometry file not present yet");
}

// Train position interpolation stays ON the track polyline: sample
// every rail line at many arc lengths, max distance to the polyline
// must be ~0 (rendering adds no lane offset for rail kinds).
{
  const rail = JSON.parse(fs.readFileSync(railPath, "utf8"));
  const km = (a, b) => Math.hypot((a.lat - b.lat) * 111, (a.lng - b.lng) * 102);
  let maxOff = 0;
  for (const line of Object.values(rail.lines || {})) {
    const path = line.points.map(([lat, lng]) => ({ lat, lng }));
    const cum = [0];
    for (let i = 1; i < path.length; i += 1) cum.push(cum[i - 1] + km(path[i - 1], path[i]));
    const total = cum[cum.length - 1];
    for (let sIdx = 0; sIdx <= 40; sIdx += 1) {
      const pt = pointAtKm(path, cum, (total * sIdx) / 40);
      let best = Infinity;
      for (let i = 1; i < path.length; i += 1) {
        const a = path[i - 1]; const b = path[i];
        const vx = (b.lng - a.lng) * 102; const vy = (b.lat - a.lat) * 111;
        const wx = (pt.lng - a.lng) * 102; const wy = (pt.lat - a.lat) * 111;
        const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy || 1e-9)));
        best = Math.min(best, Math.hypot(wx - t * vx, wy - t * vy));
      }
      maxOff = Math.max(maxOff, best);
    }
  }
  console.log(`Rail interpolation max off-track: ${(maxOff * 1000).toFixed(2)} m`);
  check(maxOff < 0.001, `train interpolation off track by ${maxOff} km`);
  const renderSrc = fs.readFileSync(path.join(root, "js/render.js"), "utf8");
  check(renderSrc.includes("railTrackLines"), "MTR lines must draw on track geometry");
  check(renderSrc.includes("drawRailVehicle"), "train body must follow track polyline");
  // Both directions drawn: reverse trains run on a parallel track,
  // so deduping drawn lines by termini offsets half the trains from
  // the drawn line (measured mean 7-15 m, LRT loops erased whole).
  check(!renderSrc.includes("pairKey"), "railTrackLines must draw both directions, no termini dedupe");
  check(Object.keys(rail.lines).length === 46, "all 46 rail route-directions have track geometry to draw");
  check(!/lane = 0\.000035;\n      const lat = vehicle\.lat/.test(renderSrc),
    "lane offset must not apply to rail/ferry/tram");
}

console.log(failures ? `FAILURES: ${failures}` : "PASS geometry regressions");
process.exit(failures ? 1 : 0);
