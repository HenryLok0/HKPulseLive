/* Job titles: 98 specific titles inside the 14 employed roles.
 * Every employed citizen has a title; title -> parent role,
 * occupation group (9), industry (21), workplace place-type and
 * schedule are compatible; parent role shares are preserved
 * (title weights sum to 100 within each role). */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { loadOpenData, registry } from "../js/opendata.js?v=20261226x";
import { loadLand } from "../js/land.js?v=20261226x";
import { PulseEngine } from "../js/engine.js?v=20261226x";
import {
  INCOME_BANDS, INCOME_BENCHMARKS, INDUSTRIES, JOB_INCOME_MEDIANS, JOB_TITLES, JOB_TITLES_BY_ROLE, OCCUPATION_GROUPS, ROLES, WORKPLACE_TYPES,
} from "../js/data.js?v=20261226x";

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
const check = (cond, msg) => { if (!cond) { failures += 1; console.log(`::error::FAIL ${msg}`); } };

check(JOB_TITLES.length >= 60 && JOB_TITLES.length <= 100, `title count ${JOB_TITLES.length}`);
check(OCCUPATION_GROUPS.length === 9, `occupation groups ${OCCUPATION_GROUPS.length}`);
check(INDUSTRIES.length === 21, `industries ${INDUSTRIES.length}`);
const groupIds = new Set(OCCUPATION_GROUPS.map((g) => g.id));
const industryIds = new Set(INDUSTRIES.map((i) => i.id));
const seen = new Set();
for (const job of JOB_TITLES) {
  check(!seen.has(job.id), `duplicate title ${job.id}`); seen.add(job.id);
  check(groupIds.has(job.occ), `${job.id} occ ${job.occ}`);
  check(industryIds.has(job.industry), `${job.id} industry ${job.industry}`);
  check(Array.isArray(WORKPLACE_TYPES[job.work]), `${job.id} work key ${job.work}`);
  check(["office", "retail", "driver", "night"].includes(job.schedule), `${job.id} schedule ${job.schedule}`);
  check(job.label && job.labelCn && job.labelEn, `${job.id} missing label`);
  check(!/[A-Za-z]{2,}/.test(job.label), `${job.id} Cantonese label has English: ${job.label}`);
}
for (const [role, titles] of Object.entries(JOB_TITLES_BY_ROLE)) {
  const sum = titles.reduce((s, j) => s + j.weight, 0);
  check(Math.abs(sum - 100) < 0.01, `${role} title weights sum ${sum}`);
}
console.log(`titles=${JOB_TITLES.length} roles=${Object.keys(JOB_TITLES_BY_ROLE).length}`);

await loadLand(); // land mask first: spawn anchor searches need it (see households)
await loadOpenData();
check(registry.places.length > 50000, `places ${registry.places.length}`);

const engine = new PulseEngine({ seed: 42, deferSpawn: true, agentCount: 6000 });
engine.agents = Array.from({ length: 6000 }, (_, i) => engine.createAgent(i));
const jobById = new Map(JOB_TITLES.map((j) => [j.id, j]));
let employed = 0; let mismatch = 0; const roleCounts = {};
for (const a of engine.agents) {
  roleCounts[a.role] = (roleCounts[a.role] || 0) + 1;
  if (!JOB_TITLES_BY_ROLE[a.role]) continue;
  employed += 1;
  const job = jobById.get(a.jobTitle);
  if (!job || job.role !== a.role || a.jobLabel !== job.label
    || a.occupationGroup !== job.occ || a.industry !== job.industry
    || a.jobSchedule !== job.schedule) mismatch += 1;
  else if (a.workPlaceId && !WORKPLACE_TYPES[job.work].includes(a.workPlaceType)) {
    mismatch += 1;
    if (mismatch <= 5) console.log(`mismatch ${job.id} @ ${a.workPlaceType} (${a.work.name})`);
  }
  if (a.age < job.ageMin - 1 || a.age > job.ageMax + 1) mismatch += 1;
}
check(employed > 2000, `employed sample ${employed}`);
check(mismatch === 0, `title/workplace/schedule mismatches ${mismatch}`);

// Parent role shares preserved vs calibrated weights (tourist is an
// overlay included in the weight total, as before).
const totalWeight = ROLES.reduce((s, r) => s + r.weight, 0);
for (const role of ROLES) {
  const expected = (role.weight / totalWeight) * 100;
  const sim = ((roleCounts[role.id] || 0) / engine.agents.length) * 100;
  check(Math.abs(sim - expected) <= 1.6, `${role.id} share sim ${sim.toFixed(1)} vs ${expected.toFixed(1)}`);
}
const stats = engine.jobStats();
const helpers = engine.agents.filter((a) => a.role === "helper").length;
check(stats.employed === employed + helpers, `jobStats employed ${stats.employed} vs ${employed}+${helpers}`);
const groupShare = Object.fromEntries(OCCUPATION_GROUPS.map((g) => [
  g.id, ((stats.byGroup[g.id] || 0) / Math.max(1, stats.employed)) * 100,
]));
console.log("group shares sim/bench:", OCCUPATION_GROUPS
  .map((g) => `${g.id}=${groupShare[g.id].toFixed(1)}/${g.sharePct}`).join(" "));
const examples = engine.agents.filter((a) => a.jobTitle).slice(0, 5)
  .map((a) => `${a.jobLabel} · ${a.work.name}`);
console.log("examples:", examples.join(" | "));
// Income: every title has a median, citizens vary around it, helper
// floor respected, students/retirees allowance/pension, carers and
// tourists no local income, overall median near C&SD benchmark.
for (const job of JOB_TITLES) check(JOB_INCOME_MEDIANS[job.id] > 0, `${job.id} income median missing`);
check(INCOME_BANDS.length === 5, "income bands");
const wage = engine.agents.filter((a) => a.jobTitle);
check(wage.every((a) => a.incomeMonthly > 0 && a.incomeKind === "wage" && a.incomeBand), "wage income present");
check(new Set(wage.map((a) => a.incomeMonthly)).size > 100, "individual income variation");
const helpersAll = engine.agents.filter((a) => a.role === "helper");
check(helpersAll.every((a) => a.incomeMonthly >= 5100), "helper MAW floor");
check(engine.agents.filter((a) => ["primary","secondary","university"].includes(a.role))
  .every((a) => a.incomeKind === "allowance" && a.incomeMonthly > 0), "student allowance");
check(engine.agents.filter((a) => a.role === "retiree")
  .every((a) => a.incomeKind === "pension" && a.incomeMonthly > 0), "retiree pension");
check(engine.agents.filter((a) => ["home","tourist"].includes(a.role))
  .every((a) => a.incomeMonthly === 0 && a.incomeKind === "none"), "carer/tourist no local income");
console.log(`income median sim=${stats.incomeMedian} bench=${INCOME_BENCHMARKS.overall} byGroup=${JSON.stringify(stats.incomeByGroup)}`);
check(Math.abs(stats.incomeMedian - INCOME_BENCHMARKS.overall) <= 4500,
  `income median ${stats.incomeMedian} vs benchmark ${INCOME_BENCHMARKS.overall}`);
const nurseMedian = stats.incomeByGroup.professionals || 0;
check(nurseMedian > (stats.incomeByGroup.elementary || 0), "professional median above elementary");
// Theme-park staff exist and work at the parks themselves.
for (const [title, parkRe] of [["disney_cast_member", /迪士尼/], ["ocean_park_staff", /海洋公園/]]) {
  const staff = engine.agents.filter((a) => a.jobTitle === title);
  console.log(`${title}=${staff.length} at ${staff[0]?.work.name || "-"}`);
  check(staff.length >= 3, `${title} count ${staff.length}`);
  check(staff.every((a) => parkRe.test(a.work.name)), `${title} workplace`);
}
console.log(failures ? `validate-jobs: ${failures} FAILURES` : "validate-jobs: PASS");
process.exit(failures ? 1 : 0);
