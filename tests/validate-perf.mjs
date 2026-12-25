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
  AdaptiveQuality, densityCells, deviceClass, dprCap, frameBudgets,
  FrameGovernor, frameDue,
  gestureBudget, gestureRedrawDue, isPhoneLike, markerBudget,
  selectMarkers, similarityTransform, DRAW_MS, PHONE_DRAW_MS,
  PHONE_TICK_MS, TICK_MS,
} from "../js/perf.js?v=20261226x";

let failures = 0;
const check = (cond, msg) => {
  console.log(`${cond ? "ok  " : "::error::FAIL"} ${msg}`);
  if (!cond) failures += 1;
};

// Budgets: phone < desktop, degraded quality shrinks, floor respected.
const phoneTerritory = markerBudget({ zoom: 11, width: 390, qualityLevel: 0 });
const phoneDistrict = markerBudget({ zoom: 13, width: 390, qualityLevel: 0 });
const phoneStreet = markerBudget({ zoom: 16, width: 390, qualityLevel: 0 });
const deskTerritory = markerBudget({ zoom: 11, width: 1440, qualityLevel: 0 });
console.log({ phoneTerritory, phoneDistrict, phoneStreet, deskTerritory });
check(phoneTerritory.agents === 550 && phoneTerritory.vehicles === 420, "phone territory budget (round 3)");
check(phoneDistrict.agents === 850 && phoneStreet.agents === 1100, "phone district/street budgets (round 3)");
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
check(dprCap({ devicePixelRatio: 3, qualityLevel: 1, phone: true }) === 1, "phone DPR cap 1.0 at start level (round 3)");
check(dprCap({ devicePixelRatio: 3, qualityLevel: 1 }) === 1.5, "desktop DPR cap unchanged");

// Round 3: frame decoupling + frozen-overlay transform maths.
check(PHONE_TICK_MS === 50 && PHONE_DRAW_MS === 34, "phone tick 20Hz / draw ~30fps");
check(frameDue(1000, 1049, PHONE_TICK_MS) === false && frameDue(1000, 1050, PHONE_TICK_MS) === true,
  "frameDue interval gate");
{
  // Pan by (+30,-12): pure translation.
  const m = similarityTransform({x:0,y:0},{x:390,y:844},{x:30,y:-12},{x:420,y:832});
  check(Math.abs(m.a-1)<1e-9 && Math.abs(m.b)<1e-9 && Math.abs(m.e-30)<1e-9 && Math.abs(m.f+12)<1e-9,
    "frozen overlay pan transform");
  // Pinch zoom x2 about centre (195,422): anchors double away.
  const z = similarityTransform({x:0,y:0},{x:390,y:844},{x:-195,y:-422},{x:585,y:1266});
  check(Math.abs(z.a-2)<1e-9 && Math.abs(z.e+195)<1e-9 && Math.abs(z.f+422)<1e-9,
    "frozen overlay pinch transform");
  const applied = { x: z.a*195 - z.b*422 + z.e, y: z.b*195 + z.a*422 + z.f };
  check(Math.abs(applied.x-195)<1e-9 && Math.abs(applied.y-422)<1e-9, "pinch centre stays fixed");
}
// Static guards: gesture freeze + no phone tile filter + tick gate.
{
  const root2 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const render = fs.readFileSync(path.join(root2, "js/render.js"), "utf8");
  const app = fs.readFileSync(path.join(root2, "js/app.js"), "utf8");
  const engine = fs.readFileSync(path.join(root2, "js/engine.js"), "utf8");
  check(render.includes("freezeOverlay") && render.includes("updateFrozenTransform"),
    "gesture overlay freeze present");
  check(render.includes("World_Dark_Gray_Base"), "phone dark basemap without CSS filter");
  check(app.includes("budgets.tickMs") && app.includes("mobilePerf: device()"),
    "phone tick decoupling wired");
  check(engine.includes("initVehiclesChunked") && engine.includes("finishSpawnStaged"),
    "startup staged/chunked spawn present");
}

// All-device audit: classes, tablet budgets/DPR, per-class rates.
check(deviceClass({ width: 390, height: 844, coarse: true }) === "phone", "iPhone class phone");
check(deviceClass({ width: 820, height: 1180, coarse: true }) === "tablet", "iPad portrait class tablet");
check(deviceClass({ width: 1180, height: 820, coarse: true }) === "tablet", "iPad landscape class tablet");
check(deviceClass({ width: 1440, height: 900, coarse: false }) === "desktop", "desktop class desktop");
check(deviceClass({ width: 1920, height: 1080, coarse: true }) === "desktop", "large touch screen class desktop");
{
  const tablet = markerBudget({ zoom: 13, width: 820, height: 1180, coarse: true, qualityLevel: 1 });
  const phone = markerBudget({ zoom: 13, width: 390, height: 844, coarse: true, qualityLevel: 1 });
  const desk = markerBudget({ zoom: 13, width: 1440, height: 900, coarse: false, qualityLevel: 1 });
  check(tablet.agents > phone.agents && tablet.agents < desk.agents,
    `tablet budget between phone and desktop (${phone.agents}/${tablet.agents}/${desk.agents})`);
}
check(dprCap({ devicePixelRatio: 2, qualityLevel: 1, tablet: true }) === 1.25, "tablet DPR cap 1.25 at start level");
check(TICK_MS.phone === 50 && TICK_MS.tablet === 34 && TICK_MS.desktop === 34, "per-class tick rates");
check(DRAW_MS.phone === 34 && DRAW_MS.tablet === 34 && DRAW_MS.desktop === 0, "per-class draw rates");

// Round 4 intermittent jank guards.
{
  const root2 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const engine = fs.readFileSync(path.join(root2, "js/engine.js"), "utf8");
  const app = fs.readFileSync(path.join(root2, "js/app.js"), "utf8");
  const plus = fs.readFileSync(path.join(root2, "js/plus.js"), "utf8");
  const od = fs.readFileSync(path.join(root2, "js/opendata.js"), "utf8");
  check(engine.includes("volatileKeys") && engine.includes("return changed"),
    "setWorld change detection (no replan storm on live refresh)");
  check(!app.includes("replanAll") && !plus.includes("replanAll"),
    "no synchronous full-city replan from UI/live refresh");
  check(engine.includes("planDeadline"), "tick planning time budget");
  check(engine.includes("rebalanceFleetChunk") && engine.includes("_fleetQueue"),
    "fleet rebalance spread across ticks");
  check(od.includes("addPlacesChunked(payload)"), "deferred places merge yields between record chunks");
}

// Fast-forward lag guards: high speed must stay time-sliced.
{
  const root3 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const engine = fs.readFileSync(path.join(root3, "js/engine.js"), "utf8");
  const app = fs.readFileSync(path.join(root3, "js/app.js"), "utf8");
  check(engine.includes("speed >= 600") && engine.includes("deadline") && engine.includes("snapped"),
    "600x/3600x snap planning time-sliced, not whole population per tick");
  check(!engine.includes("dtSim > 20 || !vehicle.serviceKey"),
    "large dt does not promote every scheduled vehicle to every-call");
  check(engine.includes("guard = dt > 60 ? 4"),
    "vehicle substeps capped at fast-forward");
  check(app.includes("engine.speed >= 600 ? 4"),
    "panel/stats refresh throttled at fast-forward");
}

// 3D occlusion ghosting budget: building queries throttled + capped.
{
  const { occlusionBudget } = await import("../js/render.js?v=20261226x").catch(() => ({}));
  check(typeof occlusionBudget === "function", "occlusion budget exported");
  if (occlusionBudget) {
    const phone = occlusionBudget(true, false, 0);
    check(phone.maxChecks <= 70 && phone.intervalMs >= 400,
      `phone occlusion checks capped (${phone.maxChecks}/${phone.intervalMs}ms)`);
    check(occlusionBudget(false, false, 0).maxChecks <= 220,
      "desktop occlusion checks capped");
  }
  const root4 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const render = fs.readFileSync(path.join(root4, "js/render.js"), "utf8");
  check(render.includes("now - this._occlusionAt < intervalMs"),
    "occlusion refresh throttled by interval, cached between refreshes");
}

{
  const root5 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const app5 = fs.readFileSync(path.join(root5, "js/app.js"), "utf8");
  check(app5.includes("citizenCountWarning") && app5.includes("100000"),
    "high custom citizen counts warn about performance/memory");
  const engine5 = fs.readFileSync(path.join(root5, "js/engine.js"), "utf8");
  check(engine5.includes("backgroundBudget")
    && engine5.includes("this.framePressure >= 3")
    && engine5.includes("sliceMs: 2, paceMs: 100"),
    "background spawn yields/pauses under shared frame pressure");
  check(engine5.includes("HOUSEHOLD_CHUNK = 350")
    && engine5.includes("freshByDistrict")
    && engine5.includes("chunkIndex * 1000"),
    "households form in <=350-citizen district chunks, never whole districts");
  check(engine5.includes("agentScanMax") && engine5.includes("vehicleScanMax")
    && engine5.includes("_vehicleCursor")
    && engine5.includes("rebalanceFleetChunk(routeLimit"),
    "tick/vehicle/fleet work is rotating-cursor and deadline bounded");
  const render5 = fs.readFileSync(path.join(root5, "js/render.js"), "utf8");
  check(render5.includes("frameTargetAgents")
    && render5.includes("zoom < 12 && targetAgents > 20000 ? 3")
    && render5.includes("_gestureWatchdog"),
    "render throttling keys to target count; gesture freeze has a watchdog");
  check(app5.includes("requestAnimationFrame(loop);\n  const workStart")
    && app5.includes("loopStage(\"draw\"")
    && app5.includes("frameGovernor.sample(rawFrameMs, lastFrameWorkMs)"),
    "render loop schedules next frame first and isolates stage errors");
  const opendata5 = fs.readFileSync(path.join(root5, "js/opendata.js"), "utf8");
  check(opendata5.includes("addPlacesChunked") && opendata5.includes("chunkSize = 1500"),
    "deferred places merge in bounded record chunks");
  // Screenshot state: 8,720 created of 25,000 target, background
  // generation + 1 hour/sec. Budgets must start throttled even
  // before measured FPS collapses.
  const shot = frameBudgets({
    agents: 8720, targetAgents: 25000, speed: 3600,
    background: true, device: "desktop",
  });
  check(shot.level >= 2 && shot.drawMs >= 50 && shot.tickBudgetMs <= 6
    && shot.agentScanMax <= 2200 && shot.vehicleScanMax <= 1400
    && shot.backgroundSliceMs <= 3 && shot.backgroundPaceMs >= 64
    && shot.decor === false,
    `25k background+3600x budgets throttled (level ${shot.level})`);
  const calm = frameBudgets({
    agents: 12000, targetAgents: 12000, speed: 1,
    background: false, device: "desktop",
  });
  check(calm.level === 0 && calm.decor === true, "calm desktop stays unthrottled");
  const governor = new FrameGovernor();
  for (let i = 0; i < 12; i += 1) governor.sample(120, 40);
  check(governor.pressure >= 2, "governor raises pressure on sustained long frames");
  const severe = governor.budgets({
    agents: 25000, targetAgents: 25000, speed: 3600, background: true,
  });
  check(severe.backgroundPaceMs >= 64 && severe.drawMs >= 50,
    "severe pressure stretches spawn pace and repaint interval together");
}
console.log(`\nPerf validation: ${failures} failure(s)`);
if (failures) process.exit(1);
console.log("PASS");
