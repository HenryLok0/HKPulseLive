/* City detail layer invariants (batches 1+2, 20 items):
 * timeline matches state, household links reciprocal, companion
 * reciprocity, habit persistence, festival date gating, crowding vs
 * load/time consistency, window-light occupancy correlation,
 * walking-speed age ordering, queue-headway correlation, deep-night
 * activity presence, trilingual labels. */
import { PulseEngine } from "../js/engine.js?v=20261226u";
import {
  announcements, carriedItem, chaChaanNote, citizenDetailNote, companionTogether,
  cityMomentAlbum, clothingCue, dawnLogistics, egressNote, examSeason,
  festivalOn, habitLabel, hikingFlow, marketDiscountHour, mtrSeatNote,
  racingDay, rainstormResponse, typhoonPrep,
  emotionState, habitsFor, innerVoice, liveliness, relationshipWeb, shopRhythmAt, spendingRhythm, nightRhythm, officeLitShare,
  pedestrianFlow, placeBusy, queueLength, seaWeather, signageCharacter,
  soloShare, stationCrowding, walkSpeedFactor, windowLitShare,
} from "../js/details.js?v=20261226u";
import { subActionLabel } from "../js/data.js?v=20261226u";

global.window = { innerWidth: 1280 };
Object.defineProperty(globalThis, "navigator", {
  value: { hardwareConcurrency: 8, deviceMemory: 16 }, configurable: true,
});

let failures = 0;
const check = (cond, msg) => { if (!cond) { failures += 1; console.log(`::error::FAIL ${msg}`); } };


import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { loadLand } from "../js/land.js?v=20261226u";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
global.fetch = async (url) => {
  const text = fs.readFileSync(path.resolve(root, String(url).split("?")[0]), "utf8");
  return { ok: true, status: 200, json: () => Promise.resolve(JSON.parse(text)) };
};
// Load the land mask before spawning: without it isLand() is false
// almost everywhere and every createAgent burns thousands of doomed
// safePoint() searches (households 201s -> 1.6s locally, same checks).
await loadLand();

const engine = new PulseEngine({ seed: 42, deferSpawn: true, agentCount: 2000 });
engine.agents = Array.from({ length: 2000 }, (_, i) => engine.createAgent(i));
engine.finishSpawn(false);

// Habits: every citizen has 2, stable across calls/days.
let habitBad = 0;
for (const a of engine.agents) {
  const before = (a.habits || []).join(",");
  if (!a.habits || a.habits.length !== 2) habitBad += 1;
  if (habitsFor(a).join(",") !== before) habitBad += 1;
  for (const id of a.habits || []) {
    for (const lang of ["zh-HK", "zh-CN", "en"]) {
      if (!habitLabel(id, lang)) habitBad += 1;
    }
  }
}
check(habitBad === 0, `habit persistence/labels bad=${habitBad}`);

// Household links reciprocal + relations present.
let householdBad = 0; let inHouseholds = 0;
for (const a of engine.agents) {
  if (!a.householdId || a.householdSize < 2) continue;
  inHouseholds += 1;
  const members = engine.householdMembers(a);
  if (members.length !== a.householdSize - 1) householdBad += 1;
  if (!a.relation) householdBad += 1;
  for (const m of members) {
    if (m.householdId !== a.householdId || m.homeName !== a.homeName) householdBad += 1;
    if (!engine.householdMembers(m).some((x) => x.id === a.id)) householdBad += 1;
  }
}
check(inHouseholds > 500, `citizens in multi households ${inHouseholds}`);
check(householdBad === 0, `household reciprocity bad=${householdBad}`);

// Companions reciprocal, leader consistent, realistic share.
let companionBad = 0; let paired = 0;
for (const a of engine.agents) {
  if (!a.companionId) continue;
  paired += 1;
  const other = engine.companionOf(a);
  if (!other || other.companionId !== a.id) companionBad += 1;
  if (a.companionLeaderId && a.companionLeaderId !== a.companionId) companionBad += 1;
  if (other && a.companionLeaderId && other.companionLeaderId) companionBad += 1;
}
check(paired > 200, `paired citizens ${paired}`);
check(companionBad === 0, `companion reciprocity bad=${companionBad}`);
check(soloShare("leisure", true) < soloShare("commute", false), "solo share ordering");

// Companion "together now" semantics: a standing pair is not together
// while apart (partner at work, citizen at home -- the duplicate
// 屋企人/同行 card bug); together only on shared leisure/vehicle.
const atHome = { activity: "home", place: "北區住宅大廈", placeId: "h1", lat: 22.5, lng: 114.1, vehicleId: null };
const atWork = { activity: "work", place: "香港哥爾夫球會場地部", placeId: "w1", lat: 22.49, lng: 114.12, vehicleId: null };
check(companionTogether(atHome, atWork) === false, "companion apart: home vs work not together");
check(companionTogether(
  { ...atHome, activity: "leisure", place: "公園", placeId: "p1" },
  { ...atWork, activity: "leisure", place: "公園", placeId: "p1" }) === true,
"together at same leisure place");
check(companionTogether(
  { ...atHome, activity: "commute", vehicleId: "bus:1" },
  { ...atWork, activity: "commute", vehicleId: "bus:1" }) === true,
"together on same vehicle");
check(companionTogether(atHome, null) === false, "no companion not together");

// Timeline (day plan) matches state at the current hour.
engine.simTime = new Date(2026, 11, 23, 13, 0);
let timelineBad = 0; let timelineChecked = 0;
for (const a of engine.agents.slice(0, 40)) {
  const plan = engine.dayPlan(a);
  if (!plan.length) { timelineBad += 1; continue; }
  const mins = 13 * 60;
  let current = null;
  for (const row of plan) if (row.mins <= mins) current = row;
  const intent = engine.intentFor(a, engine.simTime);
  const activity = intent.arriveActivity || intent.activity;
  timelineChecked += 1;
  // Same activity family at the same hour (travel conversion may
  // legitimately show commute/wait instead of the destination).
  if (current && current.activity !== activity
    && !["commute", "wait"].includes(activity)
    && !["commute", "wait"].includes(current.activity)) timelineBad += 1;
  const stamps = plan.map((r) => r.mins);
  if (stamps.some((m, i) => i && m <= stamps[i - 1])) timelineBad += 1;
}
check(timelineChecked === 40 && timelineBad <= 6,
  `timeline matches state bad=${timelineBad}/${timelineChecked}`);

// Itinerary feasibility (owner report 2026-12-25): day plans must
// show travel legs, never teleport between distant sights, never
// visit special-purpose places (cemeteries/border yards) as leisure,
// and never stack duplicate main meals. Night-shift workers eat
// shift-appropriately (pre-shift, mid-shift, light post-shift).
{
  let teleport = 0; let special = 0; let dupMeals = 0; let plansChecked = 0;
  const specialRe = /墳場|墓園|編組站|殯儀|監獄|堆填|污水/;
  for (const a of engine.agents.slice(0, 300)) {
    const plan = engine.dayPlan(a);
    plansChecked += 1;
    let lunch = 0; let dinner = 0;
    for (let i = 0; i < plan.length; i += 1) {
      const row = plan[i];
      if (["leisure", "outing", "shop"].includes(row.activity) && specialRe.test(row.place)) special += 1;
      if (row.activity === "meals" && row.mins >= 11 * 60 && row.mins < 15 * 60) lunch += 1;
      if (row.activity === "meals" && row.mins >= 17 * 60 && row.mins < 22 * 60) dinner += 1;
      if (i && !["commute", "wait"].includes(row.activity)
        && !["commute", "wait"].includes(plan[i - 1].activity)) {
        const km = Math.hypot((row.lat - plan[i - 1].lat) * 111,
          (row.lng - plan[i - 1].lng) * 102);
        const gapH = (row.mins - plan[i - 1].mins) / 60;
        if (km > 8 && gapH < km / 45) teleport += 1;
      }
    }
    if (lunch > 1 || dinner > 1) dupMeals += 1;
  }
  console.log(`itinerary plans=${plansChecked} teleport=${teleport} special=${special} dupMeals=${dupMeals}`);
  check(special === 0, `special-purpose leisure places ${special}`);
  check(teleport <= 3, `itinerary teleports ${teleport}`);
  check(dupMeals <= 25, `duplicate main meals ${dupMeals}`);
  // Island ferry via hub: Cheung Chau <-> Lamma has no direct ferry.
  const cc = { lat: 22.208, lng: 114.028 }; const lamma = { lat: 22.225, lng: 114.110 };
  const anyAgent = engine.agents[0];
  check(engine.travelMinutes(anyAgent, cc, lamma) >= 100,
    `Cheung Chau-Lamma minutes ${engine.travelMinutes(anyAgent, cc, lamma)}`);
  check(engine.travelMinutes(anyAgent, cc, { lat: 22.2948, lng: 114.1718 }) >= 70,
    "Cheung Chau-TST minutes");
  // Night-shift meals: pre-shift + mid-shift present, no lunch.
  const night = engine.agents.find((a) => a.jobSchedule === "night");
  if (night) {
    const plan = engine.dayPlan(night);
    const meals = plan.filter((r) => r.activity === "meals");
    check(meals.some((r) => /返夜前|夜更飯堂/.test(r.place)),
      `night meals ${meals.map((r) => `${r.stamp} ${r.place}`).join(" | ")}`);
    check(!meals.some((r) => r.mins >= 11 * 60 && r.mins < 15 * 60), "night worker lunch");
  }
}

// Festival date gating: on-date present, off-season absent.
check(festivalOn(new Date(2026, 1, 17))?.id === "cny", "CNY 2026-02-17");
check(festivalOn(new Date(2026, 1, 14))?.id === "flowerMarket", "flower market before CNY");
check(festivalOn(new Date(2026, 8, 25))?.id === "midautumn", "mid-autumn 2026-09-25");
check(festivalOn(new Date(2026, 4, 24))?.id === "bun", "bun festival 2026-05-24");
check(festivalOn(new Date(2026, 7, 27))?.id === "yulan", "yu lan 2026-08-27");
check(festivalOn(new Date(2026, 11, 24))?.id === "christmas", "christmas lights");
check(festivalOn(new Date(2026, 2, 10)) === null, "no festival 2026-03-10");
check(festivalOn(new Date(2026, 6, 15)) === null, "no festival 2026-07-15");

// Place popularity curves.
check(placeBusy("茶餐廳", 12.7, false).level > placeBusy("茶餐廳", 15.5, false).level,
  "cha chaan teng lunch peak");
check(placeBusy("街市", 7.5, false).level > placeBusy("街市", 14, false).level,
  "wet market early peak");
check(placeBusy("商場", 16, true).level > placeBusy("商場", 16, false).level,
  "mall weekend afternoon busier");
check(placeBusy("公園", 7, false).level > placeBusy("公園", 13, false).level,
  "park morning elderly peak");
check(placeBusy("商場", 3, false).open === false, "mall closed at 03:00");
check(placeBusy("便利店", 3, false).open === true, "convenience open at 03:00");

// Station crowding vs time/delay.
check(stationCrowding("金鐘", 8.2, false).level > stationCrowding("金鐘", 13, false).level,
  "station peak crowding");
check(stationCrowding("金鐘", 8.2, false, true).level >= stationCrowding("金鐘", 8.2, false).level,
  "delay raises crowding");
check(stationCrowding("金鐘", 3, false).level < 0.1, "station quiet at 03:00");

// Queues correlate with headway and peak.
check(queueLength("busStop", 8.2, 15) > queueLength("busStop", 8.2, 4),
  "bus queue grows with headway");
check(queueLength("busStop", 8.2, 8) > queueLength("busStop", 13, 8),
  "bus queue peak > midday");
check(queueLength("lift", 8) > queueLength("lift", 13), "lift queue morning peak");
check(pedestrianFlow(8.2, false).level > pedestrianFlow(13, false).level,
  "footbridge flow peak");

// Window lights correlate with occupancy; offices darken after work.
check(windowLitShare(21, 0.1, 0.6) > windowLitShare(3, 0.95, 0.02),
  "window lights: evening awake > deep-night asleep");
check(windowLitShare(13, 0.05, 0.3) === 0, "no window lights in daytime");
check(officeLitShare(14, false) > officeLitShare(21, false), "office darkens after work");
check(officeLitShare(14, true) < officeLitShare(14, false), "office quieter at weekend");

// Walking speed age/situation ordering.
const mk = (age, activity = "commute") => ({ age, activity, habits: [] });
check(walkSpeedFactor(mk(80), 13, {}) < walkSpeedFactor(mk(30), 13, {}),
  "elderly slower than adult");
check(walkSpeedFactor(mk(9), 13, {}) > walkSpeedFactor(mk(30), 13, {}),
  "children quicker than adult");
check(walkSpeedFactor(mk(30), 8.2, {}) > walkSpeedFactor(mk(30), 13, {}),
  "rushing commuter faster");
check(walkSpeedFactor(mk(30), 13, { rainstorm: 2 }) < walkSpeedFactor(mk(30), 13, {}),
  "rain slows walking");

// Inner voice / clothing / carried are state-derived + trilingual.
const waiter = { id: 7, activity: "wait", role: "office", age: 30, place: "巴士站" };
for (const lang of ["zh-HK", "zh-CN", "en"]) {
  check(innerVoice(waiter, { mtrDelay: true }, 8.2, 0, lang).length > 3, `voice ${lang}`);
}
check(clothingCue({ activity: "commute", role: "office" }, { rainstorm: 1 }, 6)?.id === "umbrella",
  "umbrella in rain");
check(clothingCue({ activity: "work", role: "construction" }, {}, 6)?.id === "helmet",
  "construction helmet");
check(carriedItem({ activity: "commute", role: "primary", age: 9 }, 7.5)?.id === "schoolbag",
  "school bag");
check(carriedItem({ activity: "shop", role: "home", age: 40, place: "街市" }, 10)?.id === "shopping",
  "shopping bags after market");

// Liveliness / signage / sea / night / announcements.
check(liveliness("油尖旺", 20, false).db > liveliness("離島", 20, false).db,
  "Mong Kok livelier than outlying islands");
check(liveliness("油尖旺", 3, false).level < liveliness("油尖旺", 20, false).level,
  "quieter deep night");
check(signageCharacter("油尖旺", 12, 21).length > 2, "signage character");
check(seaWeather({ typhoon: 8 }, 8).waveM > seaWeather({}, 8).waveM, "typhoon waves");
check(seaWeather({ rainstorm: 2, rainIntensity: 50 }, 6).umbrellaShare > 0.5,
  "umbrella share in rain");
check(nightRhythm(3).length >= 3, `deep-night rhythm items ${nightRhythm(3).length}`);
check(nightRhythm(13).length === 0, "no night rhythm at midday");
check(announcements({ mtrDelay: true }, [], 8.2).length >= 1, "delay announcement");
check(announcements({}, [], 13).length === 0, "no announcement when normal");

// Deep-night activity presence: some citizens awake/working 02:00-04:00,
// most asleep (not a dead city, not a daytime city either).
engine.simTime = new Date(2026, 11, 23, 3, 0);
let asleep = 0; let working = 0;
for (const a of engine.agents) {
  const intent = engine.rawIntent(a, engine.simTime);
  if (intent.activity === "sleep") asleep += 1;
  if (intent.activity === "work") working += 1;
}
const sleepPct = (asleep / engine.agents.length) * 100;
const workPct = (working / engine.agents.length) * 100;
console.log(`03:00 sleep=${sleepPct.toFixed(1)}% work=${workPct.toFixed(1)}% paired=${paired} households=${inHouseholds}`);
check(sleepPct > 85 && sleepPct < 99, `03:00 sleep ${sleepPct.toFixed(1)}%`);
check(workPct > 0.5, `03:00 working ${workPct.toFixed(1)}% (night city present)`);

// Batch 3 (13 city-life items).
check(!!mtrSeatNote({ id: 1, age: 72, activity: "commute" }, 0.9, "mtr"), "elderly seat note");
check(mtrSeatNote({ id: 1, age: 30, activity: "home" }, 0.9, "mtr") === null, "no seat note at home");
check(/落單/.test(chaChaanNote({ id: 2, activity: "meals" }, 12.8) || ""), "cha chaan order slang");
check(marketDiscountHour(18.2) && !marketDiscountHour(12), "market discount hour");
check(hikingFlow(new Date(2026, 11, 26), {}).level > hikingFlow(new Date(2026, 11, 26), { rainstorm: 1 }).level,
  "hiking disperses in rain");
check(examSeason(new Date(2026, 3, 15))?.dse === true, "DSE season April");
check(examSeason(new Date(2026, 8, 15)) === null, "no exam season September");
check(rainstormResponse(1).schoolsClosed === false && rainstormResponse(2).schoolsClosed
  && rainstormResponse(3).workSuspended, "graded rainstorm response");
check(/模擬/.test(rainstormResponse(2, false).text) && /天文台/.test(rainstormResponse(2, true).text),
  "rainstorm source labelled");
check(!!typhoonPrep({ typhoon: 3 }, 16) && !typhoonPrep({}, 16), "typhoon prep");
check(racingDay(new Date(2026, 11, 23))?.venue === "happyValley", "Wed Happy Valley racing");
check(racingDay(new Date(2026, 11, 27))?.venue === "shaTin", "Sun Sha Tin racing");
check(racingDay(new Date(2026, 7, 5)) === null, "summer racing break");
check(!!egressNote({ end: 22, venue: { name: "紅館", capacity: 12500 } }, 22.5), "concert egress");
check(dawnLogistics(4).length >= 3 && dawnLogistics(13).length === 0, "dawn logistics");
check(cityMomentAlbum(new Date(2026, 11, 24, 20, 0), {}).some((m) => m.id === "lights"), "light show album");
check(!!citizenDetailNote({ id: 3, age: 70, activity: "commute" },
  { hour: 8.2, loadRatio: 0.9, mode: "mtr", date: new Date(2026, 11, 24) }), "card detail note");
// Red rainstorm closes schools in engine intent; amber does not.
engine.world.rainstorm = 2;
let atSchool = 0;
for (const a of engine.agents.filter((x) => x.role === "secondary").slice(0, 200)) {
  if (engine.rawIntent(a, new Date(2026, 11, 24, 9, 0)).activity === "school") atSchool += 1;
}
check(atSchool === 0, `red rainstorm students at school ${atSchool}`);
engine.world.rainstorm = 0;

// Special situations travel, never teleport: black rainstorm live
// replan sends far-from-home citizens onto real trips or shelter in
// place in staggered cohorts, not instantly home.
{
  const far = engine.agents.filter((a) => a.role !== "tourist"
    && Math.hypot(a.work.lat - a.home.lat, a.work.lng - a.home.lng) > 0.03).slice(0, 120);
  for (const a of far) {
    a.lat = a.work.lat; a.lng = a.work.lng; a.activity = "work";
    a.place = a.work.name; a.segment = { kind: "atPlace", mode: "walk" };
    a.segments = []; a.dest = { lat: a.work.lat, lng: a.work.lng };
  }
  engine.world.rainstorm = 3;
  for (const a of far) engine.plan(a, false);
  const travelling = far.filter((a) => ["commute", "wait"].includes(a.activity)).length;
  const sheltering = far.filter((a) => a.activity === "shelter"
    && String(a.place).includes("避風雨")).length;
  const teleportedHome = far.filter((a) => ["home", "sleep"].includes(a.activity)
    && Math.hypot(a.lat - a.home.lat, a.lng - a.home.lng) < 0.01).length;
  console.log(`black rain replan travelling=${travelling} sheltering=${sheltering} teleportedHome=${teleportedHome}/${far.length}`);
  check(travelling > 0, "black rain should put citizens on real trips home");
  check(sheltering > 0, "black rain should stagger some citizens sheltering in place");
  check(teleportedHome === 0, `black rain teleported ${teleportedHome} citizens home`);
  engine.world.rainstorm = 0;
}
// Vehicle passenger sample: representative, capped, named.
{
  const v = engine.vehicles.find((x) => x.passengers?.size > 0);
  if (v) {
    const info = engine.vehicleInfo(v);
    check(Array.isArray(info.passengerSample) && info.passengerSample.length <= 6,
      "passenger sample capped at 6");
    check(info.passengerSample.every((p) => p.name && p.destination),
      "passenger sample has name and destination");
  }
}

// Realism batch (2026-12-24): border queues, weather behaviour,
// payday cycle, school calendar, event egress wave, handover
// peaks, island ferry queues. Labelled modelled estimates.
{
  const sample = engine.agents.slice(0, 1500);
  const countPlace = (date, re) => sample.filter((a) =>
    re.test(engine.rawIntent(a, date).place || "")).length;
  // Saturday morning border queue labels exist; weekday fewer.
  const satQ = countPlace(new Date(2026, 11, 26, 9, 45), /過關排隊/);
  const wedQ = countPlace(new Date(2026, 11, 23, 9, 45), /過關排隊/);
  console.log(`border queue labels Sat=${satQ} Wed=${wedQ}`);
  check(satQ > wedQ, "Saturday border queues should exceed weekday");
  // Weekend island ferry queues at Central piers.
  const ferryQ = countPlace(new Date(2026, 11, 26, 9, 45), /中環碼頭排隊上船/);
  console.log(`island ferry queue labels Sat=${ferryQ}`);
  check(ferryQ > 0, "weekend island ferry queues should exist");
  // Payday window lifts shopping/dining labels vs mid-month.
  const payday = countPlace(new Date(2026, 11, 30, 19, 0), /出糧/);
  const midMonth = countPlace(new Date(2026, 11, 16, 19, 0), /出糧/);
  console.log(`payday labels month-end=${payday} mid-month=${midMonth}`);
  check(payday > 0 && midMonth === 0, "payday cycle should only fire in payday window");
  // School calendar: summer holiday students not at school.
  const summerSchool = sample.filter((a) => a.role === "secondary")
    .filter((a) => engine.rawIntent(a, new Date(2026, 7, 10, 10, 0)).activity === "school").length;
  check(summerSchool === 0, `summer holiday secondary at school ${summerSchool}`);
  // Weather: rain converts outdoor exercise away.
  engine.world.rainstorm = 1;
  const rainyExercise = sample.filter((a) =>
    engine.rawIntent(a, new Date(2026, 11, 26, 10, 0)).activity === "exercise").length;
  engine.world.rainstorm = 0;
  const dryExercise = sample.filter((a) =>
    engine.rawIntent(a, new Date(2026, 11, 26, 10, 0)).activity === "exercise").length;
  console.log(`exercise Sat 10:00 rain=${rainyExercise} dry=${dryExercise}`);
  check(rainyExercise <= dryExercise, "rain should not increase outdoor exercise");
}


// Micro-actions: many distinct everyday actions across the day,
// rotating within an activity, trilingual labels for mapped ones.
{
  const seen = new Set();
  for (const hour of [7, 9, 13, 18, 21, 23]) {
    engine.simTime = new Date(2026, 11, 25, hour, 15);
    for (const a of engine.agents.slice(0, 400)) {
      engine.plan(a, true);
      if (a.subActivity) seen.add(a.subActivity);
    }
  }
  check(seen.size >= 40, `distinct micro-actions ${seen.size}`);
  let mapped = 0;
  for (const t of seen) {
    if (subActionLabel(t, "en") !== t) mapped += 1;
    check(!!subActionLabel(t, "zh-CN"), `sub-action zh-CN label ${t}`);
  }
  check(mapped >= 20, `micro-actions with en label ${mapped}/${seen.size}`);
  console.log(`micro-actions distinct=${seen.size} en-labelled=${mapped}`);
}

// Concert snapshot (artists.rocks factual fields): HK only, deduped,
// no descriptions/images, capacity-bounded crowd share, attribution.
{
  const { parseConcerts } = await import("../scripts/build-concerts.mjs");
  const html = `<script type="application/ld+json">${JSON.stringify([
    { "@type": "MusicEvent", name: "Gig A", startDate: "2026-12-25T20:15:00+08:00",
      location: { name: "香港體育館 (紅館)", address: { addressLocality: "Hong Kong" } },
      description: "must not be kept", image: "x.jpg" },
    { "@type": "MusicEvent", name: "Gig A", startDate: "2026-12-25T20:15:00+08:00",
      location: { name: "香港體育館 (紅館)", address: { addressLocality: "Hong Kong" } } },
    { "@type": "MusicEvent", name: "Macau Gig", startDate: "2026-12-25T20:00:00+08:00",
      location: { name: "倫敦人綜藝館", address: { addressLocality: "Macau" } } },
    { "@type": "MusicEvent", name: "Gig (Testing)", startDate: "2026-12-26T20:00:00+08:00",
      location: { name: "香港文化中心 音樂廳", address: { addressLocality: "Hong Kong" } } },
  ])}</script>`;
  const parsed = parseConcerts(html, "20261225");
  check(parsed.length === 1, `concert parse dedupe/HK/testing ${parsed.length}`);
  check(parsed[0].venueId === "coliseum" && parsed[0].capacity === 12500, "concert venue match");
  check(!("description" in parsed[0]) && !("image" in parsed[0]), "concert factual fields only");
  const snap = JSON.parse(fs.readFileSync(new URL("../data/concerts.json", import.meta.url), "utf8"));
  check(snap.sourceUrl === "https://artists.rocks/zh/gigs/hk/", "concert attribution source");
  check(snap.events.every((e) => e.title && e.venue && e.dates?.length
    && !/澳門|Macau|Testing/i.test(`${e.title} ${e.venue}`)), "concert snapshot HK clean");
  const share = engine.liveEventShare({ capacity: 50000 });
  check(share > 0 && share <= 0.05, `concert crowd share bounded ${share}`);
  check(engine.inLiveEventHours({ startH: 20.25, endH: 23.25 }, 19), "concert ingress window");
  check(!engine.inLiveEventHours({ startH: 20.25, endH: 23.25 }, 12), "concert no midday crowd");
  console.log(`concerts parsed=${parsed.length} snapshot=${snap.events.length}`);
}



{
  const students = engine.agents.filter((a) => a.role === "secondary");
  const tutoring = students.filter((a) =>
    /補習社/.test(engine.rawIntent(a, new Date(2026, 10, 30, 17, 0)).place || "")).length;
  console.log(`tutoring Mon 17:00=${tutoring}/${students.length}`);
  check(tutoring > 0, "after-school tutoring flow should fire");
  const adults = engine.agents.filter((a) => a.age >= 18 && a.role !== "tourist");
  const supper = adults.filter((a) =>
    /夜市|大排檔宵夜/.test(engine.rawIntent(a, new Date(2026, 11, 25, 22, 30)).place || "")).length;
  console.log(`night-market supper 22:30=${supper}/${adults.length}`);
  check(supper > 0, "night market supper flow should fire");
  const countdown = adults.filter((a) =>
    /倒數/.test(engine.rawIntent(a, new Date(2026, 11, 31, 22, 0)).place || "")).length;
  console.log(`countdown NYE 22:00=${countdown}/${adults.length}`);
  check(countdown > 0, "countdown crowd should fire on NYE");
}


// Depth layer guards (emotion/relationships/spending/shop rhythm).
for (const lang of ["zh-HK", "zh-CN", "en"]) {
  const emo = emotionState({ id: 7, mood: 80, energy: 70, activity: "leisure" }, {}, 15, lang);
  check(emo.label.length > 3, `emotion label ${lang}`);
  const web = relationshipWeb({ id: 7, role: "office", name: "陳小文" },
    [{ id: 7 }, { id: 8 }], { id: 9, name: "李大文" }, lang);
  check(web.length > 5, `relationship web ${lang}`);
  const spend = spendingRhythm({ role: "office", incomeMonthly: 60000 },
    new Date(2026, 11, 30), lang);
  check(/模型估計|模型估计|model estimate/.test(spend), `spending labelled ${lang}`);
}
check(emotionState({ mood: 90, energy: 90, activity: "commute" }, { mtrDelay: true }, 8).note.length > 3,
  "incident emotion note");
check(spendingRhythm({ role: "retail", incomeMonthly: 12000 }, new Date(2026, 11, 15))
  !== spendingRhythm({ role: "retail", incomeMonthly: 12000 }, new Date(2026, 11, 30)),
  "payday vs mid-month spending differs");
check(shopRhythmAt(7).open.some((s) => s.includes("麵包")), "bakery open morning");
check(shopRhythmAt(23).open.some((s) => s.includes("便利店")), "convenience open late");
check(!shopRhythmAt(23).open.some((s) => s.includes("街市")), "market closed late");
check(shopRhythmAt(18.8).closingSoon.some((s) => s.includes("街市")), "market closing soon evening");
console.log(failures ? `validate-details: ${failures} FAILURES` : "validate-details: PASS");
process.exit(failures ? 1 : 0);
