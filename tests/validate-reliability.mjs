/*
 * Reliability / public-readiness invariants:
 * onboarding once-only, error-log privacy whitelist, issue-draft URL
 * encoding, share-card smoke, install logic, demo scenario links,
 * FAQ trilingual, PWA manifest + offline shell, version/changelog
 * discipline, contrast + colour-blind palette checks.
 *
 * Run: node tests/validate-reliability.mjs
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  APP_VERSION, DEMO_SCENARIOS, ERROR_LOG_MAX, FAQ_ITEMS,
  appendErrorLog, contrastRatio, correctionDraft, demoScenarioUrl, detectBrowserLang,
  drawShareCard, faqText, isIosSafari, makeErrorEntry,
  markOnboardingDone, minPaletteDistance, onboardingStepText,
  readErrorLog, sanitiseErrorText, shouldOfferInstall,
  shouldShowOnboarding,
} from "../js/reliability.js?v=20261226x";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

let failures = 0;
const check = (cond, msg) => {
  console.log(`${cond ? "ok  " : "::error::FAIL"} ${msg}`);
  if (!cond) failures += 1;
};

const fakeStorage = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
};

/* Browser language: first visit auto-detects, manual choice stored. */
check(detectBrowserLang(["zh-Hant-HK"]) === "zh-HK", "browser zh-Hant-HK -> traditional");
check(detectBrowserLang(["zh-TW"]) === "zh-HK", "browser zh-TW -> traditional");
check(detectBrowserLang(["zh-Hans-CN"]) === "zh-CN", "browser zh-Hans-CN -> simplified");
check(detectBrowserLang(["zh-CN"]) === "zh-CN", "browser zh-CN -> simplified");
check(detectBrowserLang(["en-GB"]) === "en", "browser en-GB -> English");
check(detectBrowserLang(["fr-FR", "en-US"]) === "en", "browser list falls through to supported");
check(detectBrowserLang(["fr-FR"]) === "zh-HK", "unsupported browser language defaults traditional");
check(detectBrowserLang([]) === "zh-HK", "no browser language defaults traditional");
{
  const relSrc = read("js/reliability.js");
  const featSrc = read("js/features.js");
  check(relSrc.indexOf('localStorage.getItem("hkpulse-lang")') < relSrc.indexOf("detectBrowserLang(nav"), "stored manual language wins over browser");
  check(featSrc.includes("applyLanguage(true)"), "manual language switch persists");
  check(!featSrc.includes('let lang = localStorage.getItem("hkpulse-lang")'), "initial language uses shared uiLang detection");
}

/* Onboarding: 3 steps, trilingual, shown once, replayable by clearing. */
const storage = fakeStorage();
check(shouldShowOnboarding(storage) === true, "onboarding shows first time");
markOnboardingDone(storage);
check(shouldShowOnboarding(storage) === false, "onboarding hidden after completion");
for (const lang of ["zh-HK", "zh-CN", "en"]) {
  const steps = [0, 1, 2].map((i) => onboardingStepText(i, lang));
  check(steps.every((s) => s && s.title && s.body), `onboarding steps trilingual (${lang})`);
}
check(onboardingStepText(3, "en") === null, "onboarding has exactly 3 steps");

/* Error log privacy: fixed whitelist, emails/queries stripped, capped. */
const dirty = new Error("boom for someone@example.com at https://x.test/p?secret=1#frag");
dirty.stack = "Error: boom\n at f (https://x.test/app.js?v=1:1:1)\n at g\n at h\n at i";
const entry = makeErrorEntry(dirty, {
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit Safari/604.1",
  width: 390, appVersion: APP_VERSION,
  simTime: "2026-12-24T08:30:00+08:00", path: "/?seed=1",
});
check(JSON.stringify(Object.keys(entry).sort()) === JSON.stringify(
  ["appVersion", "at", "device", "message", "path", "simTime", "stack"]),
  `error entry whitelist only (${Object.keys(entry).join(",")})`);
check(!JSON.stringify(entry).includes("@example.com"), "email stripped from error entry");
check(!JSON.stringify(entry).includes("secret"), "URL query stripped from error entry");
check(entry.device === "phone/iOS/Safari", `coarse device class only (${entry.device})`);
check(entry.path === "/", "path stored without query");
check(sanitiseErrorText("someone@example.com ".repeat(100)).length <= 300, "error text truncated");
const logStorage = fakeStorage();
for (let i = 0; i < ERROR_LOG_MAX + 5; i += 1) appendErrorLog(logStorage, entry);
check(readErrorLog(logStorage).length === ERROR_LOG_MAX, "error log capped at max entries");

/* Issue drafts: prefilled, encoded, repo-only, no email. */
const draft = correctionDraft({
  kind: "citizen", name: "陳小明 & 朋友", id: "citizen-7",
  simTime: "2026-12-24T08:30:00+08:00", appVersion: APP_VERSION,
});
const draftUrl = new URL(draft);
check(draft.startsWith("https://github.com/HenryLok0/HKPulseLive/issues/new?"),
  "correction draft targets repo issue form");
check(draftUrl.searchParams.get("body").includes("陳小明 & 朋友"),
  "draft body round-trips through URL encoding");
check(draftUrl.searchParams.get("body").includes(APP_VERSION), "draft carries app version");
check(!draft.includes("@"), "draft contains no email address");

/* Share cards: stub canvas smoke, both kinds, URL + disclaimer drawn. */
for (const kind of ["citizen", "city"]) {
  const texts = [];
  const ctx = {
    createLinearGradient: () => ({ addColorStop() {} }),
    fillRect() {}, drawImage() {},
    fillText: (text) => texts.push(String(text)),
    set fillStyle(v) {}, set font(v) {},
  };
  const result = drawShareCard(ctx, {
    kind, when: "2026-12-24 08:30", headline: "陳小明返工途中",
    lines: ["喺港鐵上面", "代表約 753 人"],
  });
  check(result.kind === kind && texts.some((t) => t.includes("hkpulselive.henrylok.me")),
    `share card (${kind}) draws site URL`);
  check(texts.some((t) => t.includes("非真人追蹤")), `share card (${kind}) labels simulation`);
}

/* Install logic. */
const iosUa = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
check(isIosSafari(iosUa) === true, "iOS Safari detected for manual install steps");
check(shouldOfferInstall({ hasPrompt: true }) === true, "install offered with prompt");
check(shouldOfferInstall({ iosSafari: true }) === true, "install offered on iOS Safari");
check(shouldOfferInstall({ hasPrompt: true, standalone: true }) === false, "no install offer when installed");
check(shouldOfferInstall({ hasPrompt: true, dismissed: true }) === false, "no install nag after dismissal");

/* Demo scenario links parse back to the intended state. */
check(DEMO_SCENARIOS.length === 5, "five demo scenarios");
for (const demo of DEMO_SCENARIOS) {
  const url = new URL(demoScenarioUrl(demo));
  const when = new Date(url.searchParams.get("t"));
  check(url.searchParams.get("seed") === String(demo.seed)
    && !Number.isNaN(when.getTime())
    && Number(url.searchParams.get("lat")) === demo.lat
    && Number(url.searchParams.get("z")) === demo.zoom,
    `demo link ${demo.id} encodes seed/time/view`);
  for (const lang of ["zh-HK", "zh-CN", "en"]) {
    if (!demo.label[lang]) check(false, `demo ${demo.id} label ${lang}`);
  }
}
const typhoon = DEMO_SCENARIOS.find((d) => d.id === "typhoon");
check(new URL(demoScenarioUrl(typhoon)).searchParams.get("sc") === "八號風球",
  "typhoon demo carries scenario parameter");
const rushHour = new Date(DEMO_SCENARIOS.find((d) => d.id === "rushHour").time);
check(rushHour.getUTCHours() === 0 && rushHour.getUTCMinutes() === 30,
  "rush-hour demo is 08:30 Hong Kong time");

/* FAQ trilingual. */
check(FAQ_ITEMS.length === 5, "five FAQ items");
for (const lang of ["zh-HK", "zh-CN", "en"]) {
  check(faqText(lang).every((item) => item.q && item.a), `FAQ trilingual (${lang})`);
}

/* PWA manifest + offline shell. */
const manifest = JSON.parse(read("manifest.json"));
check(manifest.display === "standalone", "manifest standalone display");
check(manifest.icons.some((i) => i.sizes === "192x192")
  && manifest.icons.some((i) => i.sizes === "512x512")
  && manifest.icons.some((i) => i.purpose === "maskable"),
  "manifest icons 192/512/maskable");
check(manifest.screenshots.length >= 1, "manifest screenshot present");
const sw = read("sw.js");
for (const asset of ["index.html", "css/app.css", "js/app.js", "js/engine.js",
  "js/render.js", "js/household.js", "js/perf.js", "js/reliability.js",
  "manifest.json"]) {
  check(sw.includes(asset), `offline shell precaches ${asset}`);
}

/* Version discipline: APP_VERSION == every ?v=, changelog entry exists. */
const versioned = ["index.html", "embed.html", "sw.js",
  ...fs.readdirSync(path.join(root, "js")).filter((f) => f.endsWith(".js")).map((f) => `js/${f}`),
  ...fs.readdirSync(path.join(root, "tests")).filter((f) => f.endsWith(".mjs")).map((f) => `tests/${f}`)];
let versionBad = [];
for (const file of versioned) {
  for (const match of read(file).matchAll(/\?v=(20\d{6}[a-z])/g)) {
    if (match[1] !== APP_VERSION) versionBad.push(`${file}:${match[1]}`);
  }
}
check(versionBad.length === 0,
  `every ?v= equals APP_VERSION ${APP_VERSION} (${versionBad.slice(0, 3).join(", ") || "clean"})`);
check(read("js/features.js").includes(`version: "${APP_VERSION}"`),
  "changelog entry exists for APP_VERSION");
check(sw.includes(APP_VERSION), "service worker version matches APP_VERSION");

/* Accessibility colour checks: text contrast + CB palette distance.
   Activity colours also carry legend/bar text labels, so colour is
   never the only channel; these guard the palettes themselves. */
check(contrastRatio("#e8eef8", "#070b14") >= 7, "main text contrast >= 7:1");
check(contrastRatio("#93a0b5", "#070b14") >= 4.5, "muted text contrast >= 4.5:1");
check(contrastRatio("#00e5c3", "#070b14") >= 4.5, "accent contrast >= 4.5:1");
const features = read("js/features.js");
const paletteMatch = features.match(/CB_PALETTE = \[([^\]]+)\]/);
const palette = paletteMatch[1].match(/#[0-9A-Fa-f]{6}/g);
for (const type of ["deuteranopia", "protanopia", "tritanopia"]) {
  const distance = minPaletteDistance(palette, type);
  console.log(`CB palette min distance (${type}): ${distance.toFixed(3)}`);
  check(distance > 0.05, `colour-blind palette distinguishable (${type})`);
}

/* No surprise reloads: auto-quality must prompt, not reload; consented
   reloads save resume state; SW update only on user accept. */
const appJs = read("js/app.js");
const monitor = appJs.slice(appJs.indexOf("function monitorAutoQuality"), appJs.indexOf("async function boot"));
check(monitor.includes("qualityToast") && monitor.indexOf("location.reload") > monitor.indexOf("toast.onclick"),
  "auto-quality prompts instead of reloading on its own");
check(appJs.includes("hkpulse-resume") && appJs.includes("saveResumeState"),
  "resume state saved/restored across consented reload");
check(read("js/features.js").includes("__hkpulseUpdateAccepted"),
  "service-worker update reload only after user accept");

console.log(`\nReliability validation: ${failures} failure(s)`);
if (failures) process.exit(1);
console.log("PASS");
