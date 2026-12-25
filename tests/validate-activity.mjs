/* Activity-by-hour calibration checkpoints.
 * Simulates rawIntent shares for a seeded 3,000-citizen sample on a
 * weekday and a weekend day and asserts checkpoint hours stay within
 * tolerance bands of ACTIVITY_TARGETS (data.js). Raw intent excludes
 * travel-segment conversion, so commute/wait bands are wider; the
 * headline regression (23:00 sleep 85%) must never return.
 */
import { PulseEngine } from "../js/engine.js?v=20261226t";
import { ACTIVITY_ORDER, ACTIVITY_TARGETS } from "../js/data.js?v=20261226t";

global.window = { innerWidth: 1280 };
Object.defineProperty(globalThis, "navigator", {
  value: { hardwareConcurrency: 8, deviceMemory: 16 }, configurable: true,
});

let failures = 0;
const check = (cond, msg) => { if (!cond) { failures += 1; console.log(`::error::FAIL ${msg}`); } };

const engine = new PulseEngine({ seed: 42, deferSpawn: true, agentCount: 3000 });
engine.agents = Array.from({ length: 3000 }, (_, i) => engine.createAgent(i));

const CHECKPOINTS = [0, 3, 6, 8, 10, 13, 18, 20, 23];
for (const [label, day] of [["weekday", new Date(2026, 11, 23)], ["weekend", new Date(2026, 11, 26)]]) {
  for (const hour of CHECKPOINTS) {
    const date = new Date(day);
    date.setHours(hour, 0, 0, 0);
    engine.simTime = date;
    const counts = {};
    for (const agent of engine.agents) {
      const intent = engine.rawIntent(agent, date);
      counts[intent.activity] = (counts[intent.activity] || 0) + 1;
    }
    const target = ACTIVITY_TARGETS[label][hour];
    const row = ACTIVITY_ORDER.map((k) => ((counts[k] || 0) / engine.agents.length) * 100);
    console.log(`${label} ${String(hour).padStart(2, "0")}:00 `
      + ACTIVITY_ORDER.map((k, i) => `${k}=${row[i].toFixed(1)}/${target[i]}`).join(" "));
    ACTIVITY_ORDER.forEach((k, i) => {
      const tol = ["commute", "wait"].includes(k) ? 8 : target[i] >= 10 ? 8 : 6;
      check(Math.abs(row[i] - target[i]) <= tol,
        `${label} ${hour}:00 ${k} sim ${row[i].toFixed(1)}% vs target ${target[i]}% (tol ${tol}pp)`);
    });
    if (hour === 23) {
      check(row[0] < 40, `${label} 23:00 sleep ${row[0].toFixed(1)}% — 85% regression`);
      check(row[1] > 30, `${label} 23:00 home rest ${row[1].toFixed(1)}% too low`);
    }
    if (hour === 3) check(row[0] > 85, `${label} 03:00 sleep ${row[0].toFixed(1)}% should peak overnight`);
  }
}
// Activity-audit checkpoints (2026-12-24): root-cause regressions
// that hourly target bands alone did not catch.
const sharesAt = (date, filter = () => true) => {
  engine.simTime = date;
  const counts = {};
  let n = 0;
  for (const agent of engine.agents) {
    if (!filter(agent)) continue;
    n += 1;
    const intent = engine.rawIntent(agent, date);
    counts[intent.activity] = (counts[intent.activity] || 0) + 1;
  }
  return (k) => ((counts[k] || 0) / n) * 100;
};
const at = (day, h) => new Date(2026, 11, day, Math.floor(h), (h % 1) * 60);
{
  // Tourists deep at night: asleep, not sightseeing/shopping.
  // A small overnight-tourist nightlife cohort stays out until
  // 02:00-04:00 (modelled estimate: ~10% weekend/festival
  // nights, ~5% weekday nights); same-day visitors are gone.
  const overnight = (a) => a.role === "tourist" && !a.tourist.sameDay;
  const sameDay = (a) => a.role === "tourist" && a.tourist.sameDay;
  // Overnight tourists asleep in their hotel deep at night.
  // Same-day visitors are absent then (labelled 未入境/已離境,
  // activity outing) -- they must never be labelled sleeping or
  // at home in Hong Kong, and never shopping/sightseeing.
  const tourist = sharesAt(at(23, 3.5), overnight);
  const absent = sharesAt(at(23, 3.5), sameDay);
  console.log(`overnight tourist 03:30 sleep=${tourist("sleep").toFixed(1)} shop+leisure+outing=${(tourist("shop") + tourist("leisure") + tourist("outing")).toFixed(1)}; same-day sleep=${absent("sleep").toFixed(1)} home=${absent("home").toFixed(1)}`);
  check(tourist("sleep") > 90, `overnight tourist 03:30 sleep ${tourist("sleep").toFixed(1)}% should exceed 90%`);
  check(tourist("shop") + tourist("leisure") + tourist("outing") < 1,
    "overnight tourist 03:30 shop+leisure+outing should be under 1%");
  check(absent("sleep") === 0 && absent("home") === 0,
    "same-day tourist 03:30 must not be labelled sleeping/at home in Hong Kong");
  check(absent("shop") + absent("leisure") + absent("nightlife") === 0,
    "same-day tourist 03:30 must not be shopping/leisure/nightlife");
  // Weekday night (Wed 23:30 / Thu 01:00): ~5% of overnight out.
  // Christmas Eve is a festival night: ~10%. Saturday: ~10%.
  for (const [label, date, lo, hi] of [
    ["weekday 23:30", at(23, 23.5), 1, 12],
    ["weekday 01:00", at(24, 1), 1, 14],
    ["Christmas Eve 23:30", at(24, 23.5), 3, 18],
    ["Saturday 23:30", at(26, 23.5), 3, 18],
    ["Sunday 01:00", at(27, 1), 2, 16],
  ]) {
    const s = sharesAt(date, overnight);
    console.log(`overnight tourist ${label} nightlife=${s("nightlife").toFixed(1)} sleep=${s("sleep").toFixed(1)}`);
    check(s("nightlife") >= lo && s("nightlife") <= hi,
      `overnight tourist ${label} nightlife ${s("nightlife").toFixed(1)}% outside ${lo}-${hi}%`);
  }
  // Same-day visitors never stay out overnight.
  const sd = sharesAt(at(26, 23.5), sameDay);
  check(sd("nightlife") === 0,
    `same-day tourist Saturday 23:30 nightlife ${sd("nightlife").toFixed(1)}% should be zero`);
  // Tourist meals staggered, not synchronised.
  const touristLunch = sharesAt(at(23, 13.5), (a) => a.role === "tourist");
  check(touristLunch("meals") < 55, `tourist 13:30 meals ${touristLunch("meals").toFixed(1)}% synchronised`);
  // Nightlife tapers past midnight; midnight shopping stays tiny.
  const midnight = sharesAt(at(23, 0.5));
  const lateEvening = sharesAt(at(23, 23.5));
  console.log(`weekday 00:30 nightlife=${midnight("nightlife").toFixed(1)} shop=${midnight("shop").toFixed(1)}; 23:30 nightlife=${lateEvening("nightlife").toFixed(1)}`);
  check(midnight("nightlife") > 0.15 && midnight("nightlife") < 3,
    `weekday 00:30 nightlife ${midnight("nightlife").toFixed(1)}% should be small but non-zero`);
  check(midnight("shop") < 1.5, `weekday 00:30 shop ${midnight("shop").toFixed(1)}% too high`);
  check(lateEvening("nightlife") > 0.4, `weekday 23:30 nightlife ${lateEvening("nightlife").toFixed(1)}% too low`);
  // Clinic errands and chores spread over the day.
  for (const h of [10.5, 13.5]) {
    const s = sharesAt(at(23, h));
    console.log(`weekday ${h} hospital=${s("hospital").toFixed(1)} chores=${s("chores").toFixed(1)}`);
    check(s("hospital") > 0.15, `weekday ${h} hospital ${s("hospital").toFixed(1)}% should be non-zero in clinic hours`);
    check(s("chores") > 1.5, `weekday ${h} chores ${s("chores").toFixed(1)}% too low`);
  }
  // Weekend exercise peaks morning/evening, no midday plateau.
  for (const h of [10.5, 13.5]) {
    const s = sharesAt(at(26, h));
    check(s("exercise") < 10, `weekend ${h} exercise ${s("exercise").toFixed(1)}% plateau too high`);
  }
  // Evening sleep small but non-zero; dinner peaks 19:00-20:00;
  // return-home is staggered, not a 20:30 cliff.
  const evening = sharesAt(at(23, 18.5));
  const dinner = sharesAt(at(23, 19.5));
  const afterDinner = sharesAt(at(23, 20.5));
  console.log(`weekday meals 18:30=${evening("meals").toFixed(1)} 19:30=${dinner("meals").toFixed(1)} 20:30=${afterDinner("meals").toFixed(1)}; home 19:30=${dinner("home").toFixed(1)} 20:30=${afterDinner("home").toFixed(1)}; sleep 19:30=${dinner("sleep").toFixed(1)}`);
  check(dinner("sleep") > 0 && dinner("sleep") < 3,
    `weekday 19:30 sleep ${dinner("sleep").toFixed(1)}% should be small but non-zero`);
  check(dinner("meals") > evening("meals"), "weekday dinner should peak after 18:30, not at 18:30");
  check(afterDinner("home") - dinner("home") < 18,
    `weekday home jump 19:30->20:30 ${(afterDinner("home") - dinner("home")).toFixed(1)}pp is a cliff`);
  check(dinner("school") < 1.6, `weekday 19:30 school ${dinner("school").toFixed(1)}% too high`);
  // No primary/secondary evening school on a public holiday.
  const holidaySchool = sharesAt(at(25, 19.5),
    (a) => a.role === "primary" || a.role === "secondary");
  check(holidaySchool("school") === 0,
    `Christmas Day 19:30 primary/secondary school ${holidaySchool("school").toFixed(1)}% should be zero`);
  // Christmas Eve early leave: afternoon work well below a weekday.
  const weekdayWork = sharesAt(at(23, 15.5))("work");
  const xmasEveWork = sharesAt(at(24, 15.5))("work");
  console.log(`work 15:30 weekday=${weekdayWork.toFixed(1)} xmasEve=${xmasEveWork.toFixed(1)}`);
  check(xmasEveWork < weekdayWork - 5,
    `Christmas Eve 15:30 work ${xmasEveWork.toFixed(1)}% should be well below weekday ${weekdayWork.toFixed(1)}%`);
  // Helpers: morning exercise and late-night chores capped.
  const helperMorning = sharesAt(at(23, 9.5), (a) => a.role === "helper");
  const helperLate = sharesAt(at(23, 23.5), (a) => a.role === "helper");
  console.log(`helper 09:30 exercise=${helperMorning("exercise").toFixed(1)} chores=${helperMorning("chores").toFixed(1)}; 23:30 chores=${helperLate("chores").toFixed(1)}`);
  check(helperMorning("exercise") < 16, `helper 09:30 exercise ${helperMorning("exercise").toFixed(1)}% too high`);
  check(helperLate("chores") < 10, `helper 23:30 chores ${helperLate("chores").toFixed(1)}% too late`);
}
{
  // Northbound / outbound (modelled estimates, 2026-12-24):
  // weekend midday northbound well above weekday; outbound ~2%
  // present-absent all day; Christmas period higher than weekday;
  // tourists never take either activity.
  const wd = sharesAt(at(23, 13));
  const we = sharesAt(at(26, 13));
  const xmas = sharesAt(at(25, 13));
  console.log(`northbound 13:00 weekday=${wd("northbound").toFixed(1)} weekend=${we("northbound").toFixed(1)} xmas=${xmas("northbound").toFixed(1)}; outbound weekday=${wd("outbound").toFixed(1)} weekend=${we("outbound").toFixed(1)} xmas=${xmas("outbound").toFixed(1)}`);
  check(we("northbound") > wd("northbound") + 1,
    `weekend northbound ${we("northbound").toFixed(1)}% should exceed weekday ${wd("northbound").toFixed(1)}%`);
  check(we("northbound") > 1.5 && we("northbound") < 7,
    `weekend northbound ${we("northbound").toFixed(1)}% outside modelled band`);
  check(wd("outbound") > 0.5 && wd("outbound") < 4.5,
    `weekday outbound ${wd("outbound").toFixed(1)}% outside modelled band`);
  check(xmas("northbound") + xmas("outbound") > wd("northbound") + wd("outbound"),
    "Christmas absent share should exceed a normal weekday");
  const touristCross = sharesAt(at(26, 13), (a) => a.role === "tourist");
  check(touristCross("northbound") === 0 && touristCross("outbound") === 0,
    "tourists must never be northbound/outbound");
  const nightOut = sharesAt(at(23, 3.5));
  check(nightOut("northbound") < 0.5,
    `03:30 northbound ${nightOut("northbound").toFixed(1)}% should be near zero (day trips return)`);
}
// Snap-plan regression: spawn/time-jump must place citizens in the
// state their schedule already implies. A far lunch/work destination
// is not "commuting" - that bug showed ~70% commuting at any hour
// (reported 2026-12-24 12:48). Only native travel-window intents
// count as commute/wait on a snap.
for (const [label, date, maxTravel] of [
  ["weekday lunch", new Date(2026, 11, 23, 12, 48), 20],
  ["Christmas Eve lunch", new Date(2026, 11, 24, 12, 48), 20],
  ["weekday morning peak", new Date(2026, 11, 23, 8, 0), 35],
  ["weekday evening peak", new Date(2026, 11, 23, 18, 0), 30],
  // Late evening: almost nobody is still travelling (36.9% commute
  // at 22:30 was reported 2026-12-24 -- a catch-up replan bug).
  ["weekday late evening", new Date(2026, 11, 23, 22, 30), 8],
  ["Christmas Eve late evening", new Date(2026, 11, 24, 22, 30), 8],
  ["weekend late evening", new Date(2026, 11, 26, 22, 30), 8],
]) {
  engine.simTime = date;
  let travel = 0;
  for (const agent of engine.agents) {
    engine.plan(agent, true);
    if (agent.activity === "commute" || agent.activity === "wait") travel += 1;
  }
  const pct = (travel / engine.agents.length) * 100;
  console.log(`snap ${label}: commute+wait=${pct.toFixed(1)}% (max ${maxTravel}%)`);
  check(pct <= maxTravel, `snap ${label} commute+wait ${pct.toFixed(1)}% > ${maxTravel}%`);
}
// Story-autoplay clock jump: jumpToAgent moves the clock hours and
// the rest of the city catches up through tick(). That catch-up
// must snap, not start a fresh trip to every far destination
// (commute share climbed past 35% at 22:30 before the fix).
{
  engine.simTime = new Date(2026, 11, 24, 19, 30);
  for (const agent of engine.agents) engine.plan(agent, true);
  engine.jumpToAgent(engine.agents[10], new Date(2026, 11, 24, 22, 30));
  engine.setSpeed(1);
  for (let t = 0; t < 240; t += 1) engine.tick(1);
  let travel = 0;
  for (const agent of engine.agents) {
    if (agent.activity === "commute" || agent.activity === "wait") travel += 1;
  }
  const pct = (travel / engine.agents.length) * 100;
  console.log(`jump catch-up 22:30: commute+wait=${pct.toFixed(1)}% (max 12%)`);
  check(pct <= 12, `jump catch-up 22:30 commute+wait ${pct.toFixed(1)}% > 12%`);
}

// Percent x total = count, even mid progressive spawn: target tier
// 10,000 but only 2,000 loaded, 81% home must extrapolate to
// ~610萬 of 753萬 (owner screenshot showed 263萬 / atHome 300萬).
{
  const partial = new PulseEngine({ seed: 7, deferSpawn: true, agentCount: 10000 });
  partial.agents = engine.agents.slice(0, 2000).map((a, i) => ({
    ...a, activity: i < 1620 ? "home" : i < 1828 ? "sleep" : "commute", place: "屋企",
  }));
  const s = partial.stats();
  const homePct = (s.counts.home / s.agentCount) * 100;
  console.log(`partial spawn: loaded=${s.agentCount} scale=${s.scale} home=${homePct.toFixed(1)}% represented=${s.representedCounts.home} atHome=${s.atHome} out=${s.out}`);
  check(Math.abs(s.representedCounts.home - (homePct / 100) * s.people) <= 1,
    `home percent x total != count (${homePct}% of ${s.people} vs ${s.representedCounts.home})`);
  check(s.representedCounts.home > 6000000, `81% home represented ${s.representedCounts.home} should be ~610萬`);
  check(Math.abs(s.out + s.atHome - s.people) <= 2,
    `out + atHome ${s.out + s.atHome} != people ${s.people}`);
  const representedSum = Object.values(s.representedCounts).reduce((a, b) => a + b, 0);
  check(Math.abs(representedSum - s.people) <= Object.keys(s.representedCounts).length,
    `represented activity counts sum ${representedSum} != people ${s.people}`);
  check(Math.abs(s.scale - s.people / s.agentCount) < 0.001,
    `scale ${s.scale} != people/agentCount ${s.people / s.agentCount}`);
}
console.log(failures ? `validate-activity: ${failures} FAILURES` : "validate-activity: PASS");
process.exit(failures ? 1 : 0);
