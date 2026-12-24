/*
 * Placement validator for HK Pulse Live.
 * Runs headlessly in Node.js and proves that no agent spawns or sleeps in
 * water, mountains, country parks, landfills, industrial depots or other
 * non-residential zones.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
// Import with the same ?v= version the modules use for each other, so Node
// gives this test and the engine the SAME land/roads module instances.
// Without the query they would be separate copies and loadLand()/loadRoads()
// here would not populate the engine's mask/graph. Keep in sync with the
// version bump described in README.
import { loadLand, isSleepOk, isActivityOk, isLand } from "../js/land.js?v=20261224a";
import { loadRoads } from "../js/roads.js?v=20261224a";
import { PulseEngine, hkNow } from "../js/engine.js?v=20261224a";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

// Mock browser globals so the simulation modules run in Node.
global.window = { innerWidth: 1280 };
Object.defineProperty(globalThis, "navigator", {
  value: { hardwareConcurrency: 8, deviceMemory: 16 },
  writable: true,
  configurable: true,
});
global.fetch = async (url) => {
  // Data URLs carry a ?v= cache-busting version; strip it for the local file.
  const file = path.resolve(root, String(url).split("?")[0]);
  const text = fs.readFileSync(file, "utf8");
  return { ok: true, status: 200, json: () => Promise.resolve(JSON.parse(text)) };
};
global.document = {};

// Load land mask and road graph before spawning the population.
await loadLand();
await loadRoads();

const engine = new PulseEngine();

const issues = [];
const maxIssues = 50;

function report(id, problem, lat, lng, activity, place) {
  if (issues.length < maxIssues) {
    issues.push({ id, problem, lat, lng, activity, place });
  }
}

// 1) Verify every spawned home and current position.
for (const a of engine.agents) {
  if (!isLand(a.home.lat, a.home.lng)) {
    report(a.id, "home_not_land", a.home.lat, a.home.lng, "home", a.homeName);
  }
  if (!isSleepOk(a.home.lat, a.home.lng)) {
    report(a.id, "home_not_residential", a.home.lat, a.home.lng, "home", a.homeName);
  }
  if (!isLand(a.work.lat, a.work.lng)) {
    report(a.id, "work_not_land", a.work.lat, a.work.lng, "work", a.work.name);
  }
  if (!isActivityOk(a.work.lat, a.work.lng)) {
    report(a.id, "work_not_activity_ok", a.work.lat, a.work.lng, "work", a.work.name);
  }
}

// 2) Walk through the whole 24-hour itinerary in 15-minute steps and verify
//    every sleep / home intent is residential, and every other intent is on land.
const base = new Date();
base.setHours(0, 0, 0, 0);

let checked = 0;
const total = engine.agents.length * 96;
const logEvery = Math.max(1, Math.floor(engine.agents.length / 10));

for (let i = 0; i < engine.agents.length; i += 1) {
  const a = engine.agents[i];
  if (i % logEvery === 0) {
    console.log(`  checking agent ${i + 1}/${engine.agents.length} (${checked.toLocaleString()}/${total.toLocaleString()} intents so far)`);
  }
  for (let m = 0; m < 24 * 60; m += 15) {
    const when = new Date(base.getTime() + m * 60000);
    const intent = engine.intentFor(a, when);
    checked += 1;

    if (!isLand(intent.lat, intent.lng)) {
      report(a.id, "intent_not_land", intent.lat, intent.lng, intent.activity, intent.place);
    }

    if (intent.activity === "sleep" || intent.activity === "home") {
      const ok = a.role === "tourist" ? isActivityOk(intent.lat, intent.lng) : isSleepOk(intent.lat, intent.lng);
      if (!ok) {
        report(a.id, "sleep_not_residential", intent.lat, intent.lng, intent.activity, intent.place);
      }
    } else if (!isActivityOk(intent.lat, intent.lng)) {
      report(a.id, "intent_not_activity_ok", intent.lat, intent.lng, intent.activity, intent.place);
    }
  }
}

// 3) Summary.
console.log(`Agents checked: ${engine.agents.length}`);
console.log(`Intent slots checked: ${checked.toLocaleString()}`);
console.log(`Issues found: ${issues.length}`);

if (issues.length) {
  for (const i of issues.slice(0, 20)) {
    console.log(`  #${i.id} ${i.problem} at ${i.lat.toFixed(5)},${i.lng.toFixed(5)} (${i.activity}: ${i.place})`);
  }
  process.exit(1);
}

console.log("PASS: every home and every 24-hour intent is on suitable land.");
