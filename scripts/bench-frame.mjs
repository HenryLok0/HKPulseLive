#!/usr/bin/env node
/*
 * Frame-cost benchmark (local Node simulation, NOT a real device).
 *
 * Measures, at the 6k/10k/20k citizen tiers on a phone-sized
 * viewport (390x844):
 *   - simulation tick cost (engine.tick, time-sliced movement)
 *   - marker selection / territory density cost (js/perf.js)
 *   - markers drawn per frame before (all citizens/vehicles) and
 *     after (hard budget) at territory/district/street zoom
 *   - a sustained run as a thermal/memory proxy (frame-time drift
 *     and heap growth over the run)
 *
 * Honest limits: there is no canvas paint, no GPU compositing and
 * no real phone CPU here. Numbers compare tiers and budgets against
 * each other; real iPhone/Android FPS and thermals still need a
 * physical-device check (README manual checklist).
 *
 * Usage: node scripts/bench-frame.mjs [--tiers 6000,10000,20000]
 */

import { PulseEngine } from "../js/engine.js?v=20261225n";
import { densityCells, markerBudget, selectMarkers } from "../js/perf.js?v=20261225n";

global.window = { innerWidth: 390 };
Object.defineProperty(globalThis, "navigator", {
  value: { hardwareConcurrency: 8, deviceMemory: 8 }, configurable: true,
});

const tiersArg = process.argv.find((a) => a.startsWith("--tiers="));
const TIERS = tiersArg
  ? tiersArg.slice("--tiers=".length).split(",").map(Number)
  : [6000, 10000, 20000];
const PHONE = { width: 390, height: 844 };
const ZOOMS = [
  { name: "territory", zoom: 11 },
  { name: "district", zoom: 13 },
  { name: "street", zoom: 16 },
];

const percentile = (sorted, p) =>
  sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
const summarise = (times) => {
  const sorted = [...times].sort((a, b) => a - b);
  return {
    median: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    max: sorted[sorted.length - 1],
  };
};
const fmt = (ms) => `${ms.toFixed(2)}ms`;

// Rough equirectangular projection into the phone viewport; only the
// relative cost of culling/selection/density matters here.
function project(agent, zoom) {
  const scale = 2 ** (zoom - 11) * 900;
  return {
    id: agent.id,
    x: PHONE.width / 2 + (agent.lng - 114.1694) * scale,
    y: PHONE.height / 2 - (agent.lat - 22.3193) * scale,
    weight: agent.represents || 753,
    colour: "#00e5c3",
  };
}
const inViewport = (p) =>
  p.x >= -40 && p.x <= PHONE.width + 40 && p.y >= -40 && p.y <= PHONE.height + 40;

for (const tier of TIERS) {
  const engine = new PulseEngine({ seed: 42, deferSpawn: true, agentCount: tier });
  engine.agents = Array.from({ length: tier }, (_, i) => engine.createAgent(i));
  engine.finishSpawn(false);
  engine.jumpTo(new Date("2026-12-24T08:30:00+08:00"));

  // Warm up, then measure tick cost at 1x and sustained drift.
  for (let i = 0; i < 5; i += 1) engine.tick(1 / 60);
  const heapBefore = process.memoryUsage().heapUsed;
  const tickTimes = [];
  for (let i = 0; i < 120; i += 1) {
    const start = performance.now();
    engine.tick(1 / 60);
    tickTimes.push(performance.now() - start);
  }
  const heapAfter = process.memoryUsage().heapUsed;
  const tick = summarise(tickTimes);
  const firstHalf = summarise(tickTimes.slice(0, 60)).median;
  const secondHalf = summarise(tickTimes.slice(60)).median;

  console.log(`\nTier ${tier.toLocaleString()} citizens, phone viewport ${PHONE.width}x${PHONE.height}`);
  console.log(`  tick: median ${fmt(tick.median)} p95 ${fmt(tick.p95)} max ${fmt(tick.max)}`);
  console.log(`  sustained proxy: median first/second half ${fmt(firstHalf)} / ${fmt(secondHalf)}, `
    + `heap Δ ${((heapAfter - heapBefore) / 1048576).toFixed(1)} MiB over 120 ticks`);

  for (const { name, zoom } of ZOOMS) {
    const budget = markerBudget({ zoom, width: PHONE.width, qualityLevel: 0 });
    const projected = engine.agents.map((a) => project(a, zoom));
    const visible = projected.filter(inViewport);
    const start = performance.now();
    let drawn;
    if (zoom < 12) {
      drawn = densityCells(visible, 16).length;
    } else {
      drawn = selectMarkers(visible, budget.agents, new Set(), (p) => p.weight).length;
    }
    const selectMs = performance.now() - start;
    console.log(`  ${name} z${zoom}: citizens in viewport ${visible.length.toLocaleString()}`
      + ` -> drawn ${drawn.toLocaleString()}`
      + ` (${zoom < 12 ? "density cells" : `budget ${budget.agents}`}),`
      + ` selection ${fmt(selectMs)}; vehicle budget ${budget.vehicles}`);
  }
  console.log(`  vehicles in simulation: ${(engine.vehicles || []).length.toLocaleString()}`);
}
console.log("\nMethod: Node simulation only — no canvas paint, no GPU, no real phone.");
console.log("Real-device FPS/thermal remains unverified until the manual checklist is run.");
