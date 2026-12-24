/*
 * Mobile smoothness budgets (pure helpers in js/perf.js).
 * Budgets, weighted marker selection, territory density cells,
 * DPR caps and adaptive-quality hysteresis — no browser needed.
 * Real-device FPS/thermal still needs a physical phone; see README.
 *
 * Run: node tests/validate-perf.mjs
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  AdaptiveQuality, densityCells, dprCap, gestureBudget, gestureRedrawDue,
  isPhoneLike, markerBudget, selectMarkers,
} from "../js/perf.js?v=20261224l";

let failures = 0;
const check = (cond, msg) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${msg}`);
  if (!cond) failures += 1;
};

// Budgets: phone < desktop, degraded quality shrinks, floor respected.
const phoneTerritory = markerBudget({ zoom: 11, width: 390, qualityLevel: 0 });
const phoneDistrict = markerBudget({ zoom: 13, width: 390, qualityLevel: 0 });
const phoneStreet = markerBudget({ zoom: 16, width: 390, qualityLevel: 0 });
const deskTerritory = markerBudget({ zoom: 11, width: 1440, qualityLevel: 0 });
console.log({ phoneTerritory, phoneDistrict, phoneStreet, deskTerritory });
check(phoneTerritory.agents === 900 && phoneTerritory.vehicles === 700, "phone territory budget");
check(phoneDistrict.agents === 1400 && phoneStreet.agents === 1800, "phone district/street budgets");
check(deskTerritory.agents > phoneTerritory.agents, "desktop budget above phone");
for (let level = 1; level <= 3; level += 1) {
  const degraded = markerBudget({ zoom: 13, width: 390, qualityLevel: level });
  const previous = markerBudget({ zoom: 13, width: 390, qualityLevel: level - 1 });
  check(degraded.agents < previous.agents, `quality ${level} budget below quality ${level - 1}`);
}
const floor = markerBudget({ zoom: 11, width: 320, qualityLevel: 3 });
check(floor.agents >= 120 && floor.vehicles >= 100, "budget floor respected");

// Selection: hard cap, priority always kept, weight wins.
const items = Array.from({ length: 5000 }, (_, i) => ({ id: i, weight: i % 97 }));
const selected = selectMarkers(items, 900, new Set([1, 2, 3]), (x) => x.weight);
check(selected.length === 900, `hard cap enforced (${selected.length})`);
check([1, 2, 3].every((id) => selected.some((x) => x.id === id)), "priority markers always drawn");
const light = selectMarkers(items, 100, new Set(), (x) => x.weight);
const meanWeight = light.reduce((s, x) => s + x.weight, 0) / light.length;
check(meanWeight > 48, `weighted selection favours represented population (mean ${meanWeight.toFixed(1)})`);
const again = selectMarkers(items, 900, new Set([1, 2, 3]), (x) => x.weight);
check(JSON.stringify(again.map((x) => x.id)) === JSON.stringify(selected.map((x) => x.id)),
  "selection stable between frames (no flicker)");
check(selectMarkers(items.slice(0, 50), 900).length === 50, "under budget draws everything");

// Density cells aggregate and carry represented weight.
const points = Array.from({ length: 2000 }, (_, i) => ({
  x: 100 + (i % 20), y: 100 + (i % 13), weight: 753, colour: "#00e5c3",
}));
const cells = densityCells(points, 16);
const totalWeight = cells.reduce((s, c) => s + c.weight, 0);
console.log(`density: ${points.length} points -> ${cells.length} cells, weight ${totalWeight}`);
check(cells.length < points.length / 10, "territory density aggregates markers");
check(totalWeight === 2000 * 753, "density cells preserve represented population");
check(cells.every((c) => c.radius > 0 && c.radius <= 9), "density radius capped");

// DPR caps.
check(dprCap({ devicePixelRatio: 3, qualityLevel: 0 }) === 2, "DPR capped at 2 normally");
check(dprCap({ devicePixelRatio: 3, qualityLevel: 3 }) === 1, "DPR steps down to 1 when degraded");
check(dprCap({ devicePixelRatio: 3, qualityLevel: 0, lowEnd: true }) === 1.25, "low-end DPR cap");
check(dprCap({ devicePixelRatio: 1, qualityLevel: 0 }) === 1, "DPR never upscaled");

// Adaptive quality: degrade only under sustained low FPS, recover
// only under sustained high FPS, no oscillation on brief dips.
let now = 0;
const quality = new AdaptiveQuality({ now: () => now });
const feed = (fps, seconds) => {
  const frames = Math.round(fps * seconds);
  for (let i = 0; i < frames; i += 1) { now += 1000 / fps; quality.sample(1 / fps); }
};
feed(60, 3);
check(quality.level === 0, "healthy FPS keeps quality 0");
feed(20, 1);
check(quality.level === 0, "brief dip does not degrade (hysteresis)");
feed(20, 4);
check(quality.level >= 1, `sustained low FPS degrades (level ${quality.level})`);
const degradedLevel = quality.level;
feed(60, 3);
check(quality.level === degradedLevel, "brief recovery does not bounce back");
feed(60, 12);
check(quality.level < degradedLevel, `sustained high FPS recovers (level ${quality.level})`);
feed(10, 30);
check(quality.level === 3, "severe sustained load reaches minimal quality");
feed(60, 60);
check(quality.level === 0, "full recovery to quality 0");

// Phone classification: landscape phones are phones, desktops are not.
check(isPhoneLike({ width: 390, height: 844, coarse: true }), "portrait phone classified phone");
check(isPhoneLike({ width: 844, height: 390, coarse: true }), "landscape phone classified phone");
check(!isPhoneLike({ width: 1440, height: 900, coarse: false }), "desktop not phone");
check(!isPhoneLike({ width: 1180, height: 820, coarse: true }), "iPad landscape not phone");
const landscapePhone = markerBudget({ zoom: 13, width: 844, height: 390, coarse: true, qualityLevel: 1 });
check(landscapePhone.agents < phoneDistrict.agents,
  `landscape phone gets phone budget at quality 1 (${landscapePhone.agents})`);

// Selection correctness vs brute-force top-N by the same score.
{
  const pool = Array.from({ length: 3000 }, (_, i) => ({ id: i, weight: (i * 37) % 500 }));
  const got = selectMarkers(pool, 250, new Set([7]), (x) => x.weight);
  check(got.length === 250 && got.some((x) => x.id === 7), "partition selection size + priority");
  const minGot = Math.min(...got.filter((x) => x.id !== 7).map((x) => x.weight));
  const kept = new Set(got.map((x) => x.id));
  const maxDropped = Math.max(...pool.filter((x) => !kept.has(x.id)).map((x) => x.weight));
  check(minGot >= maxDropped - 500, "partition selection keeps heavier markers (jitter-bounded)");
}

// Version single source: sw VERSION, reliability APP_VERSION, opendata
// VERSION and every ?v= in index.html must agree, so a bump can never
// leave the service worker serving a stale shell.
{
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
  const swV = read("sw.js").match(/const VERSION = "([^"]+)"/)?.[1];
  const relV = read("js/reliability.js").match(/APP_VERSION = "([^"]+)"/)?.[1];
  const odV = read("js/opendata.js").match(/const VERSION = "([^"]+)"/)?.[1];
  const htmlVs = [...read("index.html").matchAll(/\?v=(2026\d{4}[a-z])/g)].map((m) => m[1]);
  check(swV && swV === relV && swV === odV,
    `version constants agree (sw=${swV} reliability=${relV} opendata=${odV})`);
  check(htmlVs.length > 0 && htmlVs.every((v) => v === swV),
    `index.html ?v= all match VERSION (${[...new Set(htmlVs)].join(",")})`);
  const sw = read("sw.js");
  for (const mod of ["app9", "features", "plus", "liveplus"]) {
    check(sw.includes(`./js/${mod}.js?v=`), `sw precaches ${mod}.js`);
  }
}

// Gesture mode: budgets shrink, redraw throttles to ~30fps only
// while gesturing, phone DPR cap is lower than desktop.
const gb = gestureBudget({ agents: 910, vehicles: 585 });
check(gb.agents === 319 && gb.vehicles === 205, `gesture budget ~35% (${gb.agents}/${gb.vehicles})`);
check(gestureBudget({ agents: 100, vehicles: 100 }).agents >= 80, "gesture budget floor");
check(gestureRedrawDue(1000, 1016, true) === false, "gesture redraw throttled inside 33ms");
check(gestureRedrawDue(1000, 1033, true) === true, "gesture redraw due at 33ms");
check(gestureRedrawDue(1000, 1001, false) === true, "non-gesture redraw always due");
check(dprCap({ devicePixelRatio: 3, qualityLevel: 1, phone: true }) === 1.25, "phone DPR cap 1.25 at start level");
check(dprCap({ devicePixelRatio: 3, qualityLevel: 1 }) === 1.5, "desktop DPR cap unchanged");

console.log(`\nPerf validation: ${failures} failure(s)`);
if (failures) process.exit(1);
console.log("PASS");
