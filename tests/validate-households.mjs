/*
 * Household naming / kinship invariants (Hong Kong naming rules).
 *
 * Model probabilities are labelled estimates in js/household.js
 * (HOUSEHOLD_MODEL): children take the father's surname ~94% when
 * both parents are present, mother's ~4%, double surname ~2%;
 * half/step-sibling households ~0.5% of multi-child households.
 * Mothers keep their maiden surname, drawn from the weighted
 * population distribution, so a couple sharing a surname should
 * occur only at the population coincidence rate (SAME_SURNAME_RATE).
 *
 * Run: node tests/validate-households.mjs
 */

import { PulseEngine } from "../js/engine.js?v=20261226x";
import {
  HOUSEHOLD_MODEL, RELATION_LABELS, SAME_SURNAME_RATE,
  relationIdBetween, relationLabel,
} from "../js/household.js?v=20261226x";
import { SURNAMES } from "../js/data.js?v=20261226x";

global.window = { innerWidth: 1280 };
Object.defineProperty(globalThis, "navigator", {
  value: { hardwareConcurrency: 8, deviceMemory: 16 }, configurable: true,
});

let failures = 0;
const check = (cond, msg) => {
  console.log(`${cond ? "ok  " : "::error::FAIL"} ${msg}`);
  if (!cond) failures += 1;
};
const pct = (n, d) => (d ? (100 * n / d) : 0);


import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { loadLand } from "../js/land.js?v=20261226x";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
global.fetch = async (url) => {
  const text = fs.readFileSync(path.resolve(root, String(url).split("?")[0]), "utf8");
  return { ok: true, status: 200, json: () => Promise.resolve(JSON.parse(text)) };
};
// Load the land mask before spawning: without it isLand() is false
// almost everywhere and every createAgent burns thousands of doomed
// safePoint() searches (households 201s -> 1.6s locally, same checks).
await loadLand();

const engine = new PulseEngine({ seed: 42, deferSpawn: true, agentCount: 6000 });
engine.agents = Array.from({ length: 6000 }, (_, i) => engine.createAgent(i));
engine.finishSpawn(false);

const households = new Map();
for (const a of engine.agents) {
  if (a.role === "tourist") continue;
  if (!households.has(a.householdId)) households.set(a.householdId, []);
  households.get(a.householdId).push(a);
}
const types = {};
let totalSize = 0;
for (const members of households.values()) {
  types[members[0].householdType] = (types[members[0].householdType] || 0) + 1;
  totalSize += members.length;
}
const avgSize = totalSize / households.size;
console.log(`households=${households.size} avgSize=${avgSize.toFixed(2)} types=${JSON.stringify(types)}`);
check(households.size > 1500, "households formed for residents");
check(avgSize > 1.8 && avgSize < 3.2, `average household size plausible (${avgSize.toFixed(2)})`);
for (const type of ["nuclear", "singleParent", "couple", "single", "flatmates", "siblings"]) {
  check((types[type] || 0) > 0, `structure present: ${type} (${types[type] || 0})`);
}

let sibPairs = 0; let sibSame = 0;
let childBoth = 0; const childSource = {};
let coupleN = 0; let motherDiff = 0;
let partnerN = 0; let partnerSame = 0;
let dupHouseholds = 0; let fallbackPairs = 0; let helperN = 0;
let helperNamed = 0; let ageGapBad = 0; let grandparentBad = 0;
let flatmateBad = 0; let reciprocalBad = 0;

const RECIPROCAL = {
  father: ["son", "daughter"], mother: ["son", "daughter"],
  son: ["father", "mother"], daughter: ["father", "mother"],
  elderBrother: ["youngerBrother", "youngerSister"],
  elderSister: ["youngerBrother", "youngerSister"],
  youngerBrother: ["elderBrother", "elderSister"],
  youngerSister: ["elderBrother", "elderSister"],
  paternalGrandfather: ["grandson", "granddaughter"],
  paternalGrandmother: ["grandson", "granddaughter"],
  maternalGrandfather: ["maternalGrandson", "maternalGranddaughter"],
  maternalGrandmother: ["maternalGrandson", "maternalGranddaughter"],
  grandson: ["paternalGrandfather", "paternalGrandmother"],
  granddaughter: ["paternalGrandfather", "paternalGrandmother"],
  maternalGrandson: ["maternalGrandfather", "maternalGrandmother"],
  maternalGranddaughter: ["maternalGrandfather", "maternalGrandmother"],
  partner: ["partner"], flatmate: ["flatmate"],
  helper: ["employer"], employer: ["helper"],
};

for (const members of households.values()) {
  const byId = new Map(members.map((a) => [a.id, a]));
  const names = members.map((a) => a.name);
  const given = members.map((a) => a.givenName);
  if (new Set(names).size !== names.length
      || new Set(given).size !== given.length) dupHouseholds += 1;

  const father = members.find((a) => a.householdRole === "father");
  const mother = members.find((a) => a.householdRole === "mother");
  if (father && mother) {
    coupleN += 1;
    if (father.surname !== mother.surname) motherDiff += 1;
    if (Math.abs(father.age - mother.age) > 15) ageGapBad += 1;
  }

  for (const a of members) {
    if (a.householdRole === "helper") {
      helperN += 1;
      // Origin-country name: Latin-script, never the employer's surname.
      if (/^[A-Za-z]/.test(a.name) && a.helperOrigin) helperNamed += 1;
    }
    if (a.partnerId && a.id < a.partnerId && byId.has(a.partnerId)) {
      partnerN += 1;
      if (a.surname === byId.get(a.partnerId).surname) partnerSame += 1;
    }
    if (a.householdRole === "child" && a.age < 18) {
      if (father && mother) {
        childBoth += 1;
        childSource[a.surnameSource] = (childSource[a.surnameSource] || 0) + 1;
      }
      for (const parent of [father, mother]) {
        if (!parent) continue;
        const gap = parent.age - a.age;
        if (gap < 18 || gap > 45) ageGapBad += 1;
      }
    }
    if (a.grandfatherId && byId.has(a.grandfatherId)) {
      if (byId.get(a.grandfatherId).age - a.age < 40) grandparentBad += 1;
    }
    if (a.grandmotherId && byId.has(a.grandmotherId)) {
      if (byId.get(a.grandmotherId).age - a.age < 40) grandparentBad += 1;
    }
  }

  const kids = members.filter((a) => a.householdRole === "child" && a.age < 18);
  const sibs = members.filter((a) => a.householdRole === "sibling");
  for (const group of [kids, sibs]) {
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        sibPairs += 1;
        if (group[i].surname === group[j].surname) sibSame += 1;
      }
    }
  }

  if (members[0].householdType === "flatmates") {
    for (const a of members) {
      for (const b of members) {
        if (a !== b && relationIdBetween(a, b, byId) !== "flatmate") flatmateBad += 1;
      }
    }
  }

  for (const a of members) {
    for (const b of members) {
      if (a === b) continue;
      const rel = relationIdBetween(a, b, byId);
      if (rel === "family") fallbackPairs += 1;
      const back = relationIdBetween(b, a, byId);
      const allowed = RECIPROCAL[rel];
      if (allowed && !allowed.includes(back)) reciprocalBad += 1;
    }
  }
}

console.log(`siblings same surname ${sibSame}/${sibPairs} (${pct(sibSame, sibPairs).toFixed(2)}%)`);
check(sibPairs > 100 && pct(sibSame, sibPairs) >= 99,
  "siblings share surname >= 99% (rare half/step only)");

const fatherRate = pct(childSource.father || 0, childBoth);
console.log(`child surname sources (both parents, n=${childBoth}): ${JSON.stringify(childSource)}`);
check(childBoth > 200 && Math.abs(fatherRate - HOUSEHOLD_MODEL.childSurname.father * 100) < 6,
  `children take father's surname at modelled rate (${fatherRate.toFixed(1)}% vs 94%)`);
check(pct(childSource.mother || 0, childBoth) < 10, "mother's surname minority");
check(pct(childSource.double || 0, childBoth) < 6, "double surname rare");

console.log(`mother surname differs ${motherDiff}/${coupleN} (${pct(motherDiff, coupleN).toFixed(1)}%)`);
check(coupleN > 200 && pct(motherDiff, coupleN) > 90,
  "mother keeps maiden surname, usually different from father");
const partnerSameRate = pct(partnerSame, partnerN);
console.log(`partners same surname ${partnerSame}/${partnerN} (${partnerSameRate.toFixed(1)}%, population coincidence ${(SAME_SURNAME_RATE * 100).toFixed(1)}%)`);
check(partnerN > 500 && Math.abs(partnerSameRate - SAME_SURNAME_RATE * 100) < 3,
  "partner same-surname only at population frequency");

check(helperN > 50 && helperNamed === helperN,
  `helpers carry origin-country names (${helperNamed}/${helperN})`);
check(dupHouseholds === 0, `no duplicate given/full names in household (${dupHouseholds})`);
check(fallbackPairs === 0, `no generic family fallback relations (${fallbackPairs})`);
check(reciprocalBad === 0, `relations reciprocal (${reciprocalBad} bad)`);
check(ageGapBad === 0, `parent/partner age gaps plausible (${ageGapBad} bad)`);
check(grandparentBad === 0, `grandparents 40+ years older (${grandparentBad} bad)`);
check(flatmateBad === 0, `flatmates labelled roommates, not family (${flatmateBad} bad)`);

// Weighted surnames: 陳 most common, far above a rare surname.
const surnameCount = {};
for (const a of engine.agents) {
  if (a.role === "helper" || a.role === "tourist") continue;
  const first = [...a.surname][0];
  surnameCount[first] = (surnameCount[first] || 0) + 1;
}
const ranked = Object.entries(surnameCount).sort((x, y) => y[1] - x[1]);
console.log(`top surnames: ${ranked.slice(0, 5).map(([s, n]) => `${s}${n}`).join(" ")}`);
check(ranked[0][0] === "陳", "陳 is the most common surname");
check(ranked[0][1] > 5 * (surnameCount["鄒"] || 1), "surname frequencies weighted, not uniform");
check(new Set(SURNAMES.map((s) => s.name)).size === SURNAMES.length, "no duplicate surname entries");

// Trilingual relation labels complete.
let labelBad = 0;
for (const id of Object.keys(RELATION_LABELS)) {
  for (const lang of ["zh-HK", "zh-CN", "en"]) {
    if (!relationLabel(id, lang)) labelBad += 1;
  }
}
check(labelBad === 0, `relation labels trilingual (${labelBad} missing)`);

// Sample households for the PR body / human eyeball.
let shown = 0;
for (const members of households.values()) {
  if (shown >= 3) break;
  if (members.length >= 4 && members.some((a) => a.householdRole === "helper")) {
    const byId = new Map(members.map((a) => [a.id, a]));
    const head = members.find((a) => a.householdRole === "father") || members[0];
    console.log(`sample [${members[0].householdType}] ` + members.map((a) =>
      `${a.name} ${a.age} (${a === head ? "本人" : relationLabel(relationIdBetween(head, a, byId), "zh-HK")})`).join(" | "));
    shown += 1;
  }
}

console.log(`\nHousehold validation: ${failures} failure(s)`);
if (failures) process.exit(1);
console.log("PASS");
