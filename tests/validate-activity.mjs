/* Activity-by-hour calibration checkpoints.
 * Simulates rawIntent shares for a seeded 3,000-citizen sample on a
 * weekday and a weekend day and asserts checkpoint hours stay within
 * tolerance bands of ACTIVITY_TARGETS (data.js). Raw intent excludes
 * travel-segment conversion, so commute/wait bands are wider; the
 * headline regression (23:00 sleep 85%) must never return.
 */
import { PulseEngine } from "../js/engine.js?v=20261224f";
import { ACTIVITY_ORDER, ACTIVITY_TARGETS } from "../js/data.js?v=20261224f";

global.window = { innerWidth: 1280 };
Object.defineProperty(globalThis, "navigator", {
  value: { hardwareConcurrency: 8, deviceMemory: 16 }, configurable: true,
});

let failures = 0;
const check = (cond, msg) => { if (!cond) { failures += 1; console.log(`FAIL ${msg}`); } };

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
console.log(failures ? `validate-activity: ${failures} FAILURES` : "validate-activity: PASS");
process.exit(failures ? 1 : 0);
