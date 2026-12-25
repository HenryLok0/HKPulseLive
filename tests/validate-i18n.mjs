/* Cantonese UI English sweep: user-visible strings in zh-HK mode must
 * not contain stray English outside an allowlist of proper nouns,
 * route/line codes and abbreviations Hongkongers genuinely keep
 * (DSE, OT, 紅Van, 3D, HK$, IFC, DATA.GOV.HK, GTFS, OSM, API in the
 * developer-docs link, brand HK Pulse Live).
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ALLOW = new Set([
  "HK", "Pulse", "Live", "HKPulseLive", "HKPopLive", "DSE", "OT", "Van", "VAN", "IFC",
  "DATA", "GOV", "GTFS", "OSM", "API", "OpenStreetMap", "contributors",
  "ODbL", "JavaScript", "Hong", "Kong", "map", "simulation", "zh",
  // HTML/code tokens inside template strings, not visible copy:
  "class", "div", "span", "button", "type", "data", "esc", "agent", "name",
  "place", "route", "vehicle", "Math", "round", "length", "join", "map",
  "toFixed", "toLocaleString", "hkpulse", "simTime", "dest", "text",
  "minutes", "label", "detail", "note", "kind", "color", "background",
  "style", "aria", "hidden", "small", "time", "escapeHtml", "match",
  "info", "title", "value", "selected", "option", "img", "src", "alt",
  "loading", "lazy", "this", "onclick", "href", "target", "blank", "rel",
  "noopener", "input", "checkbox", "select", "id", "role", "tab", "ghost",
  "row", "btns", "item", "list", "live", "feat", "sheet", "card", "head",
  "body", "tabs", "close", "update", "toast", "banner", "scenario", "tour",
  "bar", "layer", "out", "frames", "ctx", "engine", "agents", "vehicles",
  "activities", "pct", "sel", "district", "plat", "company", "next",
  "routeCode", "wantedRoute", "headway", "lateNote", "points", "south",
  "north", "west", "east", "aqhiRaw", "risk", "items", "free", "avg",
  "STATIONS", "ttnt", "msgs", "diff", "project", "intent", "homeName",
  "work", "spot", "mall", "arrival", "food", "hh", "mm", "near", "line",
  "destName", "max", "totalKm", "origin", "op", "from", "to", "ride",
  "lrtLine", "lines", "sign", "abs", "shape", "car", "bus", "minibus",
  "train", "lrt", "ferry", "dc", "eb", "fafc", "true", "state",
  "manualEvents", "EVENTS", "find", "opts", "tunnel", "world", "stayNights",
  "dayInTrip", "departureDayOffset", "return", "goingTo", "String", "slice",
  "stayLabel", "subActivity", "currentKmh", "busDest", "busRoute", "taxiFare",
  "commuteText", "seg", "stop", "mode", "taxi", "destPlace", "vInfo",
  "householdSize", "hasKids", "roleLabel", "jobLabel", "age", "fromSta", "home",
  "meal", "until", "dayplan", "ol", "html", "timeText", "people",
  "estPeople", "meta", "n", "zeroLabels", "topDistrict", "character",
  "liveEvent", "venue", "attendance", "weather", "temp", "humidity",
  "rainMax", "moodText", "aqhi", "it", "mins", "borderLabel", "borders",
  "code", "arrQueue", "depQueue", "show", "ok", "bad", "nowText",
  "fmtPeople", "nextStopName", "activityLabel", "activity", "Number",
  "capacity", "speedKmh", "estimatedPassengers", "realCapacity", "hint",
  "total", "tourists", "tr", "td", "code", "file", "dev", "Array",
  "isArray", "inv", "ageMin", "colspan", "feed", "represented", "top",
  "hkpulselive", "henrylok", "me", "source", "updatedAt", "updatedNote",
  "floor", "hint", "score", "nearest", "nearestKm", "kg", "CO",
  "commuteShare", "sleepShare", "empty", "briefShare", "br", "desc",
  "underMap", "dB", "month", "bird", "era", "pop", "modal", "network",
  "passengers", "crowdingPct", "capacityDefinition", "occupantCount",
  "delayMins", "etaMins", "base", "householdSize", "toPier", "modeNote",
  "mealWord", "hour", "outWhen", "outingPlace", "nextWhen", "ev", "now",
  "block", "buildingClass", "headwayMins", "first", "last", "follow",
  "weekend", "padStart", "fleet", "lightweight", "scale", "green",
  "ISL", "NTH", "SK", "STH", "TP", "TM", "legend", "note", "length",
  // Detail-layer code identifiers / CSS classes inside templates:
  "member", "members", "memberBtn", "relation", "companion",
  "householdId", "habitsLine", "notice", "simulated", "sea",
  "waveLabel", "waveM", "fogLabel", "umbrellaShare", "busy",
  "queue", "frac", "pick", "CN", "en", "event", "ending",
  "nearby", "stations", "lang",
  // Proper nouns Hongkongers keep, plus code identifiers in templates:
  "GitHub", "Safari", "artists", "rocks", "gigs", "hk", "https", "GPS", "householdType", "sortedMembers",
  "relationBetween", "kinById", "represents", "fmtWan", "commute",
  "context", "appVersion", "isFlatmates", "siteHost",
  "clockLabel", "Ordered", "order", "kin", "mate", "race", "exam", "market",
  // app9 template identifiers:
  "replace", "sleep", "wx", "places", "routes", "stops",
  // Citizen-card collapsible-group HTML tokens in templates:
  "details", "summary", "group", "open",
]);

/* Template interpolations are code, not copy: identifiers inside
 * ${...} (dmax, hub.name, Math.round) must not be flagged as leftover
 * English. String literals inside an interpolation ARE copy (e.g.
 * ${cond ? "Tram" : "電車"}), so keep those and drop the rest. */
function stripInterpolations(txt) {
  let out = "";
  for (let i = 0; i < txt.length; i += 1) {
    if (txt[i] === "$" && txt[i + 1] === "{") {
      let depth = 1;
      let j = i + 2;
      let inner = "";
      while (j < txt.length && depth > 0) {
        const c = txt[j];
        if (c === "{") depth += 1;
        else if (c === "}") depth -= 1;
        if (depth > 0) inner += c;
        j += 1;
      }
      const literals = [...inner.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`\n]*)`/g)]
        .map((m) => m[1] || m[2] || m[3] || "");
      out += ` ${literals.join(" ")} `;
      i = j - 1;
    } else {
      out += txt[i];
    }
  }
  return out;
}

let failures = 0;
const found = new Map();
for (const file of ["index.html", ...fs.readdirSync(path.join(root, "js"))
  .filter((f) => f.endsWith(".js")).map((f) => `js/${f}`)]) {
  const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n");
  let inLdJson = false;
  lines.forEach((line, i) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return;
    /* SEO metadata is deliberately bilingual (title/description/OG/
     * JSON-LD for search engines), not zh-HK UI copy: skip meta tags
     * and the JSON-LD block. UI strings remain fully swept. */
    if (file === "index.html" && trimmed.startsWith("<meta ")) return;
    if (file === "index.html" && trimmed.includes('type="application/ld+json"')) inLdJson = true;
    if (inLdJson) { if (trimmed.includes("</script>")) inLdJson = false; return; }
    for (const m of line.matchAll(/"([^"\n]{3,160})"|`([^`\n]{3,200})`/g)) {
      const txt = m[1] || m[2] || "";
      if (!/[\u4e00-\u9fff]/.test(txt)) continue;
      for (const w of stripInterpolations(txt).matchAll(/[A-Za-z]{2,}/g)) {
        if (!ALLOW.has(w[0])) {
          failures += 1;
          if (!found.has(w[0])) found.set(w[0], `${file}:${i + 1} ${txt.slice(0, 90)}`);
        }
      }
    }
  });
}

/* MTR line labels: UI shows full line names, never raw codes. */
{
  const dataSrc = fs.readFileSync(path.join(root, "js/data.js"), "utf8");
  const engineSrc = fs.readFileSync(path.join(root, "js/engine.js"), "utf8");
  const appSrc = fs.readFileSync(path.join(root, "js/app.js"), "utf8");
  for (const name of ["港島綫", "荃灣綫", "觀塘綫", "東鐵綫", "Island Line", "港岛线"]) {
    if (!dataSrc.includes(name)) { failures += 1; console.log(`::error::LEFTOVER missing MTR line name ${name}`); }
  }
  if (!engineSrc.includes("mtrLineName(route.name)")) { failures += 1; console.log("::error::LEFTOVER engine MTR routeLabel not using mtrLineName"); }
  if (appSrc.includes("（${route.name}）")) { failures += 1; console.log("::error::LEFTOVER app routeTitle shows raw MTR code"); }
}
/* Weather category: distribution label is 天氣影響 (trilingual), citizen
   card/sub-activity carries the specific reason, old broad label gone. */
{
  const dataSrc = fs.readFileSync(path.join(root, "js/data.js"), "utf8");
  const engineSrc = fs.readFileSync(path.join(root, "js/engine.js"), "utf8");
  const appSrc = fs.readFileSync(path.join(root, "js/app.js"), "utf8");
  for (const name of ["天氣影響", "天气影响", "Weather-affected"]) {
    if (!dataSrc.includes(name)) { failures += 1; console.log(`::error::LEFTOVER missing weather label ${name}`); }
  }
  for (const reason of ["颱風留家", "紅雨，喺商場避雨", "酷熱避暑"]) {
    if (!engineSrc.includes(reason)) { failures += 1; console.log(`::error::LEFTOVER missing shelter reason ${reason}`); }
  }
  if (!appSrc.includes("weatherReason(agent)")) { failures += 1; console.log("::error::LEFTOVER citizen card shelter reason not state-derived"); }
  if (dataSrc.includes('label: "避風雨"') || engineSrc.includes("留喺室內避風雨") || appSrc.includes("室內避風避雨")) {
    failures += 1; console.log("::error::LEFTOVER old broad shelter label still in UI");
  }
}
/* Language selection: browser auto-detect first visit, manual stored. */
{
  const relSrc = fs.readFileSync(path.join(root, "js/reliability.js"), "utf8");
  const featSrc = fs.readFileSync(path.join(root, "js/features.js"), "utf8");
  if (!relSrc.includes("navigator") && !relSrc.includes("nav?.languages")) { failures += 1; console.log("::error::LEFTOVER browser language detection missing"); }
  if (!featSrc.includes("applyLanguage(true)")) { failures += 1; console.log("::error::LEFTOVER manual language switch does not persist"); }
}
for (const [word, where] of found) console.log(`::error::LEFTOVER ${word} — ${where}`);
console.log(failures
  ? `validate-i18n: ${failures} leftover English words outside allowlist`
  : "validate-i18n: PASS (0 leftover English words outside allowlist)");
process.exit(failures ? 1 : 0);
