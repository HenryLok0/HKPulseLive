/* Household naming and kinship for HKPulseLive citizens.
 *
 * Hong Kong naming practice modelled here:
 * - Children usually take the father's surname. A small minority take
 *   the mother's surname or a double surname （父母雙姓）. The exact
 *   shares are not published by the Census and Statistics Department,
 *   so the probabilities below are labelled model estimates.
 * - Siblings share the same surname, except rare half/step cases.
 * - The father and paternal grandparents （爺爺嫲嫲） share the
 *   children's surname. The mother keeps her maiden surname (Hong
 *   Kong women do not change surname on marriage), so hers usually
 *   differs from her husband's and children's; it matches her own
 *   father （公公） instead. Coincidental same surnames for couples
 *   happen at the population frequency implied by the surname
 *   weights in data.js, because each spouse's surname is drawn
 *   independently from that distribution.
 * - Foreign domestic helpers carry names from their origin country
 *   (mostly the Philippines and Indonesia in Hong Kong), unrelated
 *   to the employer family.
 * - Flatmates are unrelated: independent surnames, never labelled
 *   as family.
 *
 * Relations are computed from the kinship links stored on each agent
 * (fatherId / motherId / partnerId / grandfatherId / grandmotherId),
 * so the label shown is always relative to the selected citizen and
 * reciprocal pairs stay consistent (A is B's mother exactly when B
 * is A's son or daughter). */

import {
  GIVEN_F, GIVEN_F_OLDER, GIVEN_M, GIVEN_M_OLDER, SURNAMES,
} from "./data.js?v=20261225s";

// Labelled model estimates (no official table is published for most
// of these; helper origin shares follow Labour Department foreign
// domestic helper statistics, roughly 56% Philippines / 42%
// Indonesia / 2% elsewhere).
export const HOUSEHOLD_MODEL = {
  // Child surname when both parents are present.
  childSurname: { father: 0.94, mother: 0.04, double: 0.02 },
  // Child surname with only the mother present: usually the absent
  // father's surname, sometimes the mother's, rarely double.
  childSurnameMotherOnly: { absentFather: 0.85, mother: 0.12, double: 0.03 },
  // Child surname with only the father present.
  childSurnameFatherOnly: { father: 0.97, double: 0.03 },
  // Share of multi-child households where one child is a half/step
  // sibling carrying a different surname.
  halfSiblingHousehold: 0.005,
  // Household structure for families with children under 18.
  familyWithChildren: {
    twoParent: 0.78, singleMother: 0.15, singleFather: 0.04, grandparent: 0.03,
  },
  // Three-generation additions to two-parent families.
  threeGeneration: { paternal: 0.12, maternal: 0.06 },
  // Foreign domestic helper origin shares.
  helperOrigin: { philippines: 0.56, indonesia: 0.42, other: 0.02 },
};

const SURNAME_TOTAL = SURNAMES.reduce((s, x) => s + x.weight, 0);
// Probability two independent draws coincide, implied by the weights.
export const SAME_SURNAME_RATE = SURNAMES.reduce(
  (s, x) => s + (x.weight / SURNAME_TOTAL) ** 2, 0);

export function pickSurname(rand) {
  let n = rand() * SURNAME_TOTAL;
  for (const entry of SURNAMES) {
    n -= entry.weight;
    if (n <= 0) return entry.name;
  }
  return SURNAMES[SURNAMES.length - 1].name;
}

export function pickGivenName(rand, female, age, used = new Set()) {
  const pool = age >= 55
    ? (female ? GIVEN_F_OLDER : GIVEN_M_OLDER)
    : (female ? GIVEN_F : GIVEN_M);
  for (let tries = 0; tries < 24; tries += 1) {
    const name = pool[Math.floor(rand() * pool.length)];
    if (!used.has(name)) return name;
  }
  // Pool exhausted within one household (very unlikely): fall back to
  // the other cohort so given names still never repeat at home.
  const other = age >= 55
    ? (female ? GIVEN_F : GIVEN_M)
    : (female ? GIVEN_F_OLDER : GIVEN_M_OLDER);
  for (const name of other) if (!used.has(name)) return name;
  return pool[0];
}

// Foreign domestic helper names by origin country. Filipino names
// follow the common given-name + family-name pattern; Indonesian
// names use common Javanese/Sundanese given + family names.
const HELPER_NAMES = {
  philippines: {
    givenF: ["Maria", "Ana", "Rosa", "Josephine", "Mary Ann", "Grace",
      "Jennifer", "Michelle", "Angel", "Kristine", "Marites", "Rowena",
      "Jocelyn", "Analyn", "Liezel", "Maricel", "Rhea", "Divina",
      "Lorna", "Edna", "Gloria", "Teresita", "Corazon", "Imelda"],
    givenM: ["Jose", "Juan", "Mark", "John", "Michael", "Ramon"],
    surnames: ["Santos", "Reyes", "Cruz", "Bautista", "Ocampo", "Garcia",
      "Mendoza", "Torres", "Flores", "Ramos", "Aquino", "Navarro",
      "Salazar", "Mercado", "Aguilar", "Dela Cruz", "Del Rosario",
      "Fernandez", "Lopez", "Perez", "Castillo", "Villanueva", "Rivera"],
  },
  indonesia: {
    givenF: ["Siti", "Sri", "Dewi", "Ani", "Rina", "Fitri", "Nur",
      "Ayu", "Wati", "Yuni", "Eka", "Putri", "Indah", "Ratna", "Diah",
      "Lilis", "Tuti", "Yanti", "Rini", "Sari", "Wulan", "Intan"],
    givenM: ["Budi", "Agus", "Dedi", "Joko", "Slamet"],
    surnames: ["Rahmawati", "Saputri", "Lestari", "Anggraini", "Pratiwi",
      "Handayani", "Susanti", "Wahyuni", "Utami", "Puspita", "Nugroho",
      "Hartini", "Sulastri", "Maryani", "Kurniawati", "Fitriani"],
  },
  other: {
    givenF: ["Nimala", "Kumari", "Sandya", "Malee", "Niran"],
    givenM: ["Chaminda", "Somchai"],
    surnames: ["Perera", "Fernando", "Bandara", "Saetang", "Chaiyo"],
  },
};

export function helperName(rand, female) {
  const roll = rand();
  const origin = roll < HOUSEHOLD_MODEL.helperOrigin.philippines
    ? "philippines"
    : roll < HOUSEHOLD_MODEL.helperOrigin.philippines
        + HOUSEHOLD_MODEL.helperOrigin.indonesia
      ? "indonesia" : "other";
  const pool = HELPER_NAMES[origin];
  const givenPool = female ? pool.givenF : pool.givenM;
  const givenName = givenPool[Math.floor(rand() * givenPool.length)];
  const surname = pool.surnames[Math.floor(rand() * pool.surnames.length)];
  return { name: `${givenName} ${surname}`, givenName, surname, origin };
}

/* ---------------- relation labels (zh-HK / zh-CN / en) ---------------- */

export const RELATION_LABELS = {
  father: { "zh-HK": "父親", "zh-CN": "父亲", en: "Father" },
  mother: { "zh-HK": "母親", "zh-CN": "母亲", en: "Mother" },
  son: { "zh-HK": "兒子", "zh-CN": "儿子", en: "Son" },
  daughter: { "zh-HK": "女兒", "zh-CN": "女儿", en: "Daughter" },
  elderBrother: { "zh-HK": "哥哥", "zh-CN": "哥哥", en: "Elder brother" },
  elderSister: { "zh-HK": "姐姐", "zh-CN": "姐姐", en: "Elder sister" },
  youngerBrother: { "zh-HK": "弟弟", "zh-CN": "弟弟", en: "Younger brother" },
  youngerSister: { "zh-HK": "妹妹", "zh-CN": "妹妹", en: "Younger sister" },
  paternalGrandfather: { "zh-HK": "爺爺", "zh-CN": "爷爷", en: "Paternal grandfather" },
  paternalGrandmother: { "zh-HK": "嫲嫲", "zh-CN": "奶奶", en: "Paternal grandmother" },
  maternalGrandfather: { "zh-HK": "公公", "zh-CN": "外公", en: "Maternal grandfather" },
  maternalGrandmother: { "zh-HK": "婆婆", "zh-CN": "外婆", en: "Maternal grandmother" },
  grandson: { "zh-HK": "孫仔", "zh-CN": "孙子", en: "Grandson" },
  granddaughter: { "zh-HK": "孫女", "zh-CN": "孙女", en: "Granddaughter" },
  maternalGrandson: { "zh-HK": "外孫", "zh-CN": "外孙", en: "Grandson (daughter's son)" },
  maternalGranddaughter: { "zh-HK": "外孫女", "zh-CN": "外孙女", en: "Granddaughter (daughter's daughter)" },
  partner: { "zh-HK": "伴侶", "zh-CN": "伴侣", en: "Partner" },
  flatmate: { "zh-HK": "室友", "zh-CN": "室友", en: "Flatmate" },
  helper: { "zh-HK": "家務助理", "zh-CN": "家务助理", en: "Domestic helper" },
  employer: { "zh-HK": "僱主", "zh-CN": "雇主", en: "Employer" },
  fatherInLaw: { "zh-HK": "老爺", "zh-CN": "公公", en: "Father-in-law" },
  motherInLaw: { "zh-HK": "奶奶", "zh-CN": "婆婆", en: "Mother-in-law" },
  wifesFather: { "zh-HK": "外父", "zh-CN": "岳父", en: "Father-in-law" },
  wifesMother: { "zh-HK": "外母", "zh-CN": "岳母", en: "Mother-in-law" },
  daughterInLaw: { "zh-HK": "新抱", "zh-CN": "儿媳", en: "Daughter-in-law" },
  sonInLaw: { "zh-HK": "女婿", "zh-CN": "女婿", en: "Son-in-law" },
  family: { "zh-HK": "家人", "zh-CN": "家人", en: "Family member" },
  head: { "zh-HK": "戶主", "zh-CN": "户主", en: "Household head" },
  alone: { "zh-HK": "獨居", "zh-CN": "独居", en: "Lives alone" },
};

export function relationLang() {
  try {
    const lang = localStorage.getItem("hkpulse-lang");
    return ["zh-HK", "zh-CN", "en"].includes(lang) ? lang : "zh-HK";
  } catch { return "zh-HK"; }
}

export function relationLabel(id, lang = relationLang()) {
  const entry = RELATION_LABELS[id] || RELATION_LABELS.family;
  return entry[lang] || entry["zh-HK"];
}

const isFemale = (agent) => agent.gender === "女";

// Relation of `other` as seen by `viewer`, from stored kinship links.
// byId only needs the household members (all kin live together).
export function relationIdBetween(viewer, other, byId = new Map()) {
  if (!viewer || !other || viewer.id === other.id) return "family";
  if (other.householdRole === "helper") return "helper";
  if (viewer.householdRole === "helper") return "employer";
  if (viewer.householdRole === "flatmate" && other.householdRole === "flatmate") {
    return "flatmate";
  }
  if (viewer.partnerId === other.id) return "partner";
  if (other.id === viewer.fatherId) return "father";
  if (other.id === viewer.motherId) return "mother";
  if (viewer.id === other.fatherId || viewer.id === other.motherId) {
    return isFemale(other) ? "daughter" : "son";
  }
  // Siblings: shared parent, or an adult-sibling household where the
  // parents do not live with them.
  const sharedParent = (viewer.fatherId && viewer.fatherId === other.fatherId)
    || (viewer.motherId && viewer.motherId === other.motherId)
    // Grandparent-headed homes: siblings share grandparents, and the
    // parents do not live with them.
    || (viewer.grandfatherId && viewer.grandfatherId === other.grandfatherId)
    || (viewer.grandmotherId && viewer.grandmotherId === other.grandmotherId)
    || (viewer.householdRole === "child" && other.householdRole === "child"
      && viewer.householdId && viewer.householdId === other.householdId)
    || (viewer.householdRole === "sibling" && other.householdRole === "sibling"
      && viewer.householdId && viewer.householdId === other.householdId);
  if (sharedParent) {
    const otherElder = other.age > viewer.age
      || (other.age === viewer.age && other.id < viewer.id);
    if (otherElder) return isFemale(other) ? "elderSister" : "elderBrother";
    return isFemale(other) ? "youngerSister" : "youngerBrother";
  }
  // Grandparents, direct link (grandparent-headed household) or via
  // the parent who lives with them (three-generation household).
  if (other.id === viewer.grandfatherId) {
    return viewer.grandparentSide === "maternal"
      ? "maternalGrandfather" : "paternalGrandfather";
  }
  if (other.id === viewer.grandmotherId) {
    return viewer.grandparentSide === "maternal"
      ? "maternalGrandmother" : "paternalGrandmother";
  }
  const father = byId.get(viewer.fatherId);
  const mother = byId.get(viewer.motherId);
  if (father && other.id === father.fatherId) return "paternalGrandfather";
  if (father && other.id === father.motherId) return "paternalGrandmother";
  if (mother && other.id === mother.fatherId) return "maternalGrandfather";
  if (mother && other.id === mother.motherId) return "maternalGrandmother";
  // Grandchildren (reciprocal of the two cases above).
  if (viewer.id === other.grandfatherId || viewer.id === other.grandmotherId) {
    if (other.grandparentSide === "maternal") {
      return isFemale(other) ? "maternalGranddaughter" : "maternalGrandson";
    }
    return isFemale(other) ? "granddaughter" : "grandson";
  }
  const otherFather = byId.get(other.fatherId);
  const otherMother = byId.get(other.motherId);
  if (otherFather && (viewer.id === otherFather.fatherId
    || viewer.id === otherFather.motherId)) {
    return isFemale(other) ? "granddaughter" : "grandson";
  }
  if (otherMother && (viewer.id === otherMother.fatherId
    || viewer.id === otherMother.motherId)) {
    return isFemale(other) ? "maternalGranddaughter" : "maternalGrandson";
  }
  // Parents-in-law: named by the partner's role as husband or wife.
  const partner = byId.get(viewer.partnerId);
  if (partner && (other.id === partner.fatherId || other.id === partner.motherId)) {
    if (!isFemale(partner)) return isFemale(other) ? "motherInLaw" : "fatherInLaw";
    return isFemale(other) ? "wifesMother" : "wifesFather";
  }
  // Child-in-law: the partner of the viewer's son or daughter.
  const otherPartner = byId.get(other.partnerId);
  if (otherPartner && (viewer.id === otherPartner.fatherId
    || viewer.id === otherPartner.motherId)) {
    return isFemale(other) ? "daughterInLaw" : "sonInLaw";
  }
  return "family";
}

export function relationBetween(viewer, other, byId, lang = relationLang()) {
  return relationLabel(relationIdBetween(viewer, other, byId), lang);
}

/* ---------------- household naming ---------------- */

// Assign surnames and given names to one household whose members
// already carry householdRole slots (father / mother / child /
// paternalGrandfather / paternalGrandmother / maternalGrandfather /
// maternalGrandmother / partner / sibling / flatmate / helper /
// single). Given names and full names never repeat within the home.
export function assignHouseholdNames(members, rand) {
  const byRole = (role) => members.filter((m) => m.householdRole === role);
  const father = byRole("father")[0] || null;
  const mother = byRole("mother")[0] || null;
  const children = byRole("child");
  const paternalGF = byRole("paternalGrandfather")[0] || null;
  const paternalGM = byRole("paternalGrandmother")[0] || null;
  const maternalGF = byRole("maternalGrandfather")[0] || null;
  const maternalGM = byRole("maternalGrandmother")[0] || null;

  // The patrilineal family surname: father, paternal grandfather and
  // (usually) the children. The mother's maiden surname is drawn
  // independently, so couples coincide only at population frequency.
  const familySurname = pickSurname(rand);
  const motherMaiden = pickSurname(rand);
  if (father) father.surname = familySurname;
  if (mother) mother.surname = motherMaiden;
  if (paternalGF) paternalGF.surname = familySurname;
  if (paternalGM) paternalGM.surname = pickSurname(rand);
  // The mother took her own father's surname, so the maternal
  // grandfather shares her maiden surname; the maternal grandmother
  // keeps her own.
  if (maternalGF) maternalGF.surname = mother ? motherMaiden : pickSurname(rand);
  if (maternalGM) maternalGM.surname = pickSurname(rand);

  if (children.length) {
    let childSurname;
    let source;
    const roll = rand();
    if (father && mother) {
      const model = HOUSEHOLD_MODEL.childSurname;
      if (roll < model.father) { childSurname = familySurname; source = "father"; }
      else if (roll < model.father + model.mother) {
        childSurname = motherMaiden; source = "mother";
      } else {
        childSurname = familySurname === motherMaiden
          ? familySurname : familySurname + motherMaiden;
        source = "double";
      }
    } else if (father) {
      const absentMother = pickSurname(rand);
      if (roll < HOUSEHOLD_MODEL.childSurnameFatherOnly.father) {
        childSurname = familySurname; source = "father";
      } else {
        childSurname = familySurname === absentMother
          ? familySurname : familySurname + absentMother;
        source = "double";
      }
    } else if (mother) {
      const absentFather = pickSurname(rand);
      const model = HOUSEHOLD_MODEL.childSurnameMotherOnly;
      if (roll < model.absentFather) {
        childSurname = absentFather; source = "absentFather";
      } else if (roll < model.absentFather + model.mother) {
        childSurname = motherMaiden; source = "mother";
      } else {
        childSurname = absentFather === motherMaiden
          ? absentFather : absentFather + motherMaiden;
        source = "double";
      }
    } else if (paternalGF || paternalGM) {
      // Grandparent-headed, father's side: grandchildren carry the
      // paternal family surname.
      const absentMother = pickSurname(rand);
      if (roll < 0.94) { childSurname = familySurname; source = "father"; }
      else if (roll < 0.98) { childSurname = absentMother; source = "mother"; }
      else {
        childSurname = familySurname === absentMother
          ? familySurname : familySurname + absentMother;
        source = "double";
      }
    } else {
      // Grandparent-headed, mother's side: grandchildren usually
      // carry their absent father's surname, not 公公婆婆's.
      const absentFather = pickSurname(rand);
      const absentMotherSurname = maternalGF ? maternalGF.surname : pickSurname(rand);
      if (roll < 0.88) { childSurname = absentFather; source = "absentFather"; }
      else if (roll < 0.97) { childSurname = absentMotherSurname; source = "mother"; }
      else {
        childSurname = absentFather === absentMotherSurname
          ? absentFather : absentFather + absentMotherSurname;
        source = "double";
      }
    }
    for (const child of children) {
      child.surname = childSurname;
      child.surnameSource = source;
      child.halfSibling = false;
    }
    // Rare half/step sibling: one child carries a different surname.
    if (children.length >= 2 && rand() < HOUSEHOLD_MODEL.halfSiblingHousehold) {
      const youngest = [...children].sort((a, b) => a.age - b.age)[0];
      let other = mother ? motherMaiden : pickSurname(rand);
      if (other === childSurname) other = pickSurname(rand);
      youngest.surname = other;
      youngest.surnameSource = "halfSibling";
      youngest.halfSibling = true;
    }
  }

  // Partners without children in the home, adult siblings, flatmates
  // and people living alone.
  const siblingSurname = pickSurname(rand);
  for (const member of members) {
    if (member.householdRole === "sibling") member.surname = siblingSurname;
    else if (["partner", "flatmate", "single"].includes(member.householdRole)) {
      member.surname = pickSurname(rand);
    }
  }

  // Given names last, unique within the household. Helpers keep their
  // origin-country name, regenerated only on a full-name clash.
  const usedGiven = new Set();
  const usedFull = new Set();
  for (const member of members) {
    if (member.householdRole === "helper") {
      let named = helperName(rand, isFemale(member));
      let guard = 0;
      while (usedFull.has(named.name) && guard < 12) {
        named = helperName(rand, isFemale(member));
        guard += 1;
      }
      member.name = named.name;
      member.givenName = named.givenName;
      member.surname = named.surname;
      member.helperOrigin = named.origin;
    } else {
      member.givenName = pickGivenName(rand, isFemale(member), member.age, usedGiven);
      member.name = `${member.surname}${member.givenName}`;
      let guard = 0;
      while (usedFull.has(member.name) && guard < 12) {
        member.givenName = pickGivenName(rand, isFemale(member), member.age, usedGiven);
        member.name = `${member.surname}${member.givenName}`;
        guard += 1;
      }
    }
    usedGiven.add(member.givenName);
    usedFull.add(member.name);
  }
  return members;
}
