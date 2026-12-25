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
import { loadLand, isSleepOk, isActivityOk, isLand } from "../js/land.js?v=20261226g";
import { loadRoads } from "../js/roads.js?v=20261226g";
import { PulseEngine, hkNow } from "../js/engine.js?v=20261226g";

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

// Seeded, explicit full population. Skip vehicles + spawn replan:
// this suite asserts home/work anchors and intentFor() over 96 slots,
// never segments/positions/vehicles, so the discarded spawn plan was
// ~45% of the job. Households/companions still form (intents use them).
const engine = new PulseEngine({ seed: 42, agentCount: 10000, deferSpawn: true });
engine.agents = Array.from({ length: 10000 }, (_, i) => engine.createAgent(i));
engine.formHouseholds();
engine.formCompanions();

// Memoised land-mask lookups: 960,000 intent slots revisit the same
// home/work/place coordinates again and again. Exact same results,
// keyed on the full coordinate pair.
const landCache = new Map();
function cached(fn, lat, lng) {
  const key = `${fn.name}:${lat},${lng}`;
  let v = landCache.get(key);
  if (v === undefined) { v = fn(lat, lng); landCache.set(key, v); }
  return v;
}
const land = (lat, lng) => cached(isLand, lat, lng);
const sleepOk = (lat, lng) => cached(isSleepOk, lat, lng);
const activityOk = (lat, lng) => cached(isActivityOk, lat, lng);

const issues = [];
const maxIssues = 50;
let totalIssues = 0;

function report(id, problem, lat, lng, activity, place) {
  totalIssues += 1;
  if (issues.length < maxIssues) {
    issues.push({ id, problem, lat, lng, activity, place });
  }
}

// 1) Verify every spawned home and current position.
// Citizens: home must be residential land, work must be activity land.
// Tourists have no citizen home/job: overnight visitors sleep in a
// hotel (or with relatives), and same-day visitors have no hotel at
// all -- initTourist() sets their pseudo-home/work to the border /
// airport arrival point (e.g. Shenzhen Bay, Lok Ma Chau) purely as
// the entry/exit anchor, and touristIntent() never sends them there
// to sleep. Applying residential checks to that anchor flags the
// model working as designed, so tourists instead get the checks
// that match their modelling: overnight home on activity land,
// same-day anchor exactly at the arrival point with work == home.
for (const a of engine.agents) {
  if (a.role === "tourist") {
    if (a.tourist?.sameDay) {
      const arrival = a.tourist.arrivalPoint;
      if (!arrival || a.home.lat !== arrival.lat || a.home.lng !== arrival.lng) {
        report(a.id, "sameday_home_not_arrival_point", a.home.lat, a.home.lng, "home", a.homeName);
      }
      if (a.work.lat !== a.home.lat || a.work.lng !== a.home.lng) {
        report(a.id, "sameday_work_not_home_anchor", a.work.lat, a.work.lng, "work", a.work.name);
      }
    } else {
      if (!land(a.home.lat, a.home.lng)) {
        report(a.id, "tourist_home_not_land", a.home.lat, a.home.lng, "home", a.homeName);
      }
      if (!activityOk(a.home.lat, a.home.lng)) {
        report(a.id, "tourist_home_not_activity_ok", a.home.lat, a.home.lng, "home", a.homeName);
      }
    }
    continue;
  }
  if (!land(a.home.lat, a.home.lng)) {
    report(a.id, "home_not_land", a.home.lat, a.home.lng, "home", a.homeName);
  }
  if (!sleepOk(a.home.lat, a.home.lng)) {
    report(a.id, "home_not_residential", a.home.lat, a.home.lng, "home", a.homeName);
  }
  if (!land(a.work.lat, a.work.lng)) {
    report(a.id, "work_not_land", a.work.lat, a.work.lng, "work", a.work.name);
  }
  if (!activityOk(a.work.lat, a.work.lng)) {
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

    // Same-day visitors must never be sent to sleep / stay home at
    // their border anchor, and no tourist gets a citizen routine.
    if (a.role === "tourist" && a.tourist?.sameDay
      && (intent.activity === "sleep" || intent.activity === "home")) {
      report(a.id, "sameday_tourist_sleep_home_intent", intent.lat, intent.lng, intent.activity, intent.place);
    }
    if (a.role === "tourist" && (intent.activity === "work" || intent.activity === "school")) {
      report(a.id, "tourist_citizen_routine_intent", intent.lat, intent.lng, intent.activity, intent.place);
    }

    // Same-day visitors outside their entry/exit window are not in
    // Hong Kong at all: touristIntent() anchors them exactly at
    // their arrival point labelled 未入境 / 已離境. Some anchors
    // (Shenzhen Bay) sit on water in the land mask, so applying
    // land / activity-ok checks to a person who is absent flags
    // the model working as designed -- the same exemption the
    // home/work anchor checks above already make, regardless of
    // the activity label ("outing" since the sleep label was
    // removed). The exemption is narrow: same-day tourist, intent
    // exactly at the arrival anchor, absent label present. The
    // sleep/home and citizen-routine prohibitions above still
    // apply, and every intent actually in Hong Kong -- citizens
    // and tourists alike -- keeps the full checks below.
    const arrival = a.tourist?.arrivalPoint;
    const absentAnchor = a.role === "tourist" && a.tourist?.sameDay && arrival
      && intent.lat === arrival.lat && intent.lng === arrival.lng
      && /未入境|已離境/.test(intent.place || "");
    if (absentAnchor) continue;

    // Citizens northbound / travelling abroad are absent from Hong
    // Kong: anchored exactly at a border/airport crossing point and
    // labelled 已離港 / 唔喺香港. Some anchors (Shenzhen Bay) sit on
    // water in the land mask. Narrow exemption like the same-day
    // tourist one: citizen, northbound/outbound activity, departed
    // label. Tourists must never take these activities.
    if (a.role === "tourist" && (intent.activity === "northbound" || intent.activity === "outbound")) {
      report(a.id, "tourist_cross_border_activity", intent.lat, intent.lng, intent.activity, intent.place);
    }
    const citizenAbsent = a.role !== "tourist"
      && ((intent.activity === "northbound" || intent.activity === "outbound")
        && /已離港|唔喺香港/.test(intent.place || "")
        // Border travel/queue windows are commute/wait intents
        // anchored at the crossing point (Shenzhen Bay / HZMB
        // anchors sit on water in the land mask); label names it.
        || ((intent.activity === "commute" || intent.activity === "wait")
          && /過關排隊|北上途中|北上返港|返港過關|外遊中（唔喺香港）/.test(intent.place || "")));
    if (citizenAbsent) continue;

    if (!land(intent.lat, intent.lng)) {
      report(a.id, "intent_not_land", intent.lat, intent.lng, intent.activity, intent.place);
    }

    if (intent.activity === "sleep" || intent.activity === "home") {
      const ok = a.role === "tourist" ? activityOk(intent.lat, intent.lng) : sleepOk(intent.lat, intent.lng);
      if (!ok) {
        report(a.id, "sleep_not_residential", intent.lat, intent.lng, intent.activity, intent.place);
      }
    } else if (!activityOk(intent.lat, intent.lng)) {
      report(a.id, "intent_not_activity_ok", intent.lat, intent.lng, intent.activity, intent.place);
    }
  }
}

// 3) Summary.
console.log(`Agents checked: ${engine.agents.length}`);
console.log(`Intent slots checked: ${checked.toLocaleString()}`);
console.log(`Issues found: ${totalIssues}${totalIssues > issues.length ? ` (showing first ${issues.length})` : ""}`);

if (totalIssues) {
  for (const i of issues.slice(0, 20)) {
    console.log(`  #${i.id} ${i.problem} at ${i.lat.toFixed(5)},${i.lng.toFixed(5)} (${i.activity}: ${i.place})`);
  }
  process.exit(1);
}

console.log("PASS: every home and every 24-hour intent is on suitable land.");
