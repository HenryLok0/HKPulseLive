/* UI glue: live APIs, simulation loop, panels, and event controls. */

import {
  ACTIVITIES, BORDERS, DISTRICTS, EVENTS, JOURNEY_LABELS, INCOME_BANDS, OCCUPATION_GROUPS, formatHKD, operatorLabel, mtrLineName, walkToStopLabel, subActionLabel } from "./data.js?v=20261226x";
import {
  fetchAe, fetchAqhi, fetchBorders, fetchBuses, fetchJourney, fetchLrt,
  fetchMtr, fetchTrafficNews, fetchWeather, getApiStatus, warningToWorld,
} from "./apis.js?v=20261226x";
import { PulseEngine, activityLabel, hkNow } from "./engine.js?v=20261226x";
import { PulseRenderer } from "./render.js?v=20261226x";
import { loadLand } from "./land.js?v=20261226x";
import { loadRoads } from "./roads.js?v=20261226x";
import { loadOpenData, loadDeferredOpenData, transitStats, registry } from "./opendata.js?v=20261226x";
// Non-essential panels （更多/探索/校準/導賞/課室 and live layers) are
// dynamic-imported after the city is interactive, so their code does
// not block first paint. Buttons exist from the start; if tapped
// before the chunk lands, the import is awaited on demand.
let panelsPromise = null;
function loadPanels() {
  if (!panelsPromise) {
    panelsPromise = Promise.all([
      import("./features.js?v=20261226x"),
      import("./plus.js?v=20261226x"),
    ]).then(([features, plus]) => {
      const ctx = {
        engine: () => engine, renderer: () => renderer, state: () => state,
        districts: DISTRICTS, activities: ACTIVITIES, apiStatus: getApiStatus,
        applyScenario, exitScenario,
        jumpTo: (date) => { engine.jumpTo(date); $("timeSlider").value = String(date.getHours() * 60 + date.getMinutes()); updateStats(); },
        onPaletteChange: () => { renderLegend(); },
        randomFollow: () => $("btnFollow")?.click(),
      };
      features.initFeatures(ctx);
      plus.initPlus(ctx);
      return features;
    }).catch((err) => { panelsPromise = null; throw err; });
  }
  return panelsPromise;
}
function showScenarioBanner(text) {
  loadPanels().then((f) => f.showScenarioBanner?.(text)).catch(() => {});
}
function parseShareParams() {
  let p = new URLSearchParams(location.search);
  // Resume state saved before a user-consented reload (quality change,
  // battery saver, service-worker update): restore seed/time/view/
  // selection when the URL itself carries no share params.
  if (!p.has("seed") && !p.has("t")) {
    try {
      const saved = sessionStorage.getItem("hkpulse-resume");
      if (saved) { p = new URLSearchParams(saved); sessionStorage.removeItem("hkpulse-resume"); }
    } catch { /* ignore */ }
  }
  const num = (k) => { const v = Number(p.get(k)); return Number.isFinite(v) && p.has(k) ? v : null; };
  return {
    seed: num("seed"), time: p.get("t"), lat: num("lat"), lng: num("lng"), zoom: num("z"),
    tier: num("tier"), sel: num("sel"), follow: num("follow"), vehicle: p.get("veh"),
    scenario: p.get("sc"), lang: p.get("lang"),
  };
}
import {
  carriedItem, citizenDetailNote, cityMomentAlbum, clothingCue, companionTogether, festivalOn,
  emotionState, habitLabel, innerVoice, liveliness, relationshipWeb, shopRhythmAt, spendingRhythm,
  nightRhythm, pedestrianFlow, placeBusy, queueLength, seaWeather,
  signageCharacter, stationCrowding,
} from "./details.js?v=20261226x";
import { relationBetween } from "./household.js?v=20261226x";
import {
  APP_VERSION, DEMO_SCENARIOS, INSTALL_DISMISSED_KEY, INSTALL_TEXT,
  appendErrorLog, demoScenarioUrl, faqText,
  clearErrorLog, correctionDraft, errorIssueDraft, formatErrorLog,
  isIosSafari, makeErrorEntry, markOnboardingDone, onboardingStepText,
  readErrorLog, shouldOfferInstall, shouldShowOnboarding, uiLang,
} from "./reliability.js?v=20261226x";

import { initApp9, loadingWords } from "./app9.js?v=20261226x";
import { deviceClass, FrameGovernor, TICK_MS } from "./perf.js?v=20261226x";

// Phone = coarse pointer + short side <800px, so landscape phones
// (844x390) get phone tiers/budgets instead of desktop ones.
let _deviceCache = null;
function device() {
  // Cached: matchMedia + layout reads every frame were measurable
  // in the main loop; device class does not change mid-session.
  if (_deviceCache === null) {
    _deviceCache = deviceClass({
      width: window.innerWidth, height: window.innerHeight,
      coarse: window.matchMedia?.("(pointer: coarse)").matches,
    });
  }
  return _deviceCache;
}
function isPhone() { return device() === "phone"; }
function isTablet() { return device() === "tablet"; }
const shareParams = parseShareParams();

let engine;
let renderer;

// Privacy-preserving error capture: entries stay in this browser
// only (see reliability.js for the exact field whitelist). Nothing
// is sent anywhere automatically.
function captureClientError(error) {
  try {
    appendErrorLog(localStorage, makeErrorEntry(error, {
      userAgent: navigator.userAgent,
      width: window.innerWidth,
      appVersion: APP_VERSION,
      simTime: engine?.simTime || null,
      path: location.pathname,
    }));
  } catch { /* error logging must never break the app */ }
}
window.addEventListener("error", (event) => captureClientError(event.error || event.message));
window.addEventListener("unhandledrejection", (event) => captureClientError(event.reason));

const state = {
  follow: null,
  selected: null,
  selectedVehicle: null,
  manual: false,
  manualEvents: new Set(),
  lastLive: { mtrDelay: false, jam: false, delayedLines: [] },
  heatTick: 0,
  uiTick: 0,
  cinema: null,
  soundOn: false,
  baseline: null,
  favs: JSON.parse(localStorage.getItem("hkpulse-favs") || "[]"),
};

function $(id) {
  return document.getElementById(id);
}

function fmtPeople(n) {
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 10000) return `${sign}${(abs / 10000).toFixed(1)} 萬`;
  return `${sign}${abs}`;
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function meterPct(n) {
  return `${Math.round(Number(n || 50) * 100) / 100}%`;
}

function formatClock(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function eventRank(event) {
  const text = `${event.title || ""} ${event.venue || ""}`;
  if (/班|工作坊|訓練|研習|課程|演出課|教授|唱法/.test(text)) return event.lat && event.lng ? 2 : 1;
  if (/演唱會|音樂會|音樂劇|劇場/.test(text)) return 4;
  if (/展覽|博覽|演出|表演/.test(text)) return 3;
  if (event.lat && event.lng) return 2;
  return 1;
}

function hkDateKey(date = hkNow()) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

function isClassEvent(event) {
  return /班|工作坊|訓練|研習|課程|演出課|教授|唱法/.test(`${event.title || ""} ${event.venue || ""}`);
}

function isPublicEvent(event) {
  return !isClassEvent(event);
}

function moodText() {
  const w = engine.world;
  const h = engine.simTime.getHours();
  if (w.typhoon >= 8) return "全城避風模式";
  if (w.rainstorm >= 2) return "暴雨留喺室內";
  if (w.funEvent === "harbour") return "維港煙花人潮";
  if (w.funEvent === "kaiTak") return "啟德散場前夕";
  if (h >= 7 && h <= 9) return "早高峰通勤";
  if (h >= 17 && h <= 19) return "放工過海潮";
  if (h >= 12 && h <= 14) return "午飯覓食時間";
  if (h >= 0 && h < 6) return "城市瞓緊覺";
  if (h >= 20) return "夜生活開始";
  return "日間城市節奏";
}

function renderLegend() {
  const acts = Object.entries(ACTIVITIES).slice(0, 8).map(([, v]) =>
    `<span><i style="background:${v.color}"></i>${v.label}</span>`
  );
  // Transport markers so the map reads as pedestrians vs vehicles vs boats.
  const transport = [
    `<span><i class="shape car" aria-hidden="true"></i>私家車／的士</span>`,
    `<span><i class="shape bus" aria-hidden="true"></i>巴士</span>`,
    `<span><i class="shape minibus" aria-hidden="true"></i>小巴</span>`,
    `<span><i class="shape train" aria-hidden="true"></i>港鐵</span>`,
    `<span><i class="shape lrt" aria-hidden="true"></i>輕鐵</span>`,
    `<span><i class="shape ferry" aria-hidden="true"></i>渡輪</span>`,
    `<span><i class="shape lrt" aria-hidden="true"></i>電車</span>`,
    `<span><i class="shape bus" style="background:#dc2626" aria-hidden="true"></i>消防車</span>`,
    `<span><i class="shape car" style="background:#2563eb" aria-hidden="true"></i>警車</span>`,
    `<span><i class="shape bus" style="background:#f8fafc" aria-hidden="true"></i>救護車</span>`,
  ];
  $("legend").innerHTML = [...acts, ...transport].join("")
    + `<span class="legend-note">每位模擬市民代表約 ${Math.round(7530000 / Math.max(1, engine?.agents?.length || 10000)).toLocaleString()} 人；車輛係真實班次數量，載客係推算總數</span>`;
}

function renderFilters() {
  const box = $("activityFilters");
  const jobSel = document.createElement("select");
  jobSel.id = "jobFilter";
  jobSel.setAttribute("aria-label", "按職業篩選地圖");
  jobSel.innerHTML = `<option value="">全部職業</option>`
    + OCCUPATION_GROUPS.map((g) => `<option value="${g.id}">${g.label}</option>`).join("");
  jobSel.addEventListener("change", () => { engine.jobFilter = jobSel.value || null; });
  box.appendChild(jobSel);
  const incomeSel = document.createElement("select");
  incomeSel.id = "incomeFilter";
  incomeSel.setAttribute("aria-label", "按月入範圍篩選地圖（模型估計）");
  incomeSel.innerHTML = `<option value="">全部月入</option>`
    + INCOME_BANDS.map((b) => `<option value="${b.id}">${b.label}</option>`).join("");
  incomeSel.addEventListener("change", () => { engine.incomeFilter = incomeSel.value || null; });
  box.appendChild(incomeSel);
  const all = document.createElement("button");
  all.type = "button";
  all.dataset.activity = "";
  all.textContent = "全部活動";
  all.className = "on";
  all.addEventListener("click", () => setFilter(null, all));
  box.appendChild(all);
  for (const [id, meta] of Object.entries(ACTIVITIES)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.activity = id;
    btn.textContent = meta.label;
    btn.addEventListener("click", () => setFilter(id, btn));
    box.appendChild(btn);
  }
}

// Activity filter chips for categories currently at 0% are hidden
// (owner 2026-12-24); they reappear as soon as the share rises above
// zero. The selected category stays visible even at 0% so the active
// filter is never trapped off-screen -- tapping it (or 全部活動)
// clears it. Labels come from ACTIVITIES, so all three languages
// follow automatically; hiding adds no new strings.
function syncActivityFilterChips(counts = null) {
  if (!engine?.agents?.length) return;
  if (!counts) {
    counts = {};
    for (const a of engine.agents) counts[a.activity] = (counts[a.activity] || 0) + 1;
  }
  for (const btn of $("activityFilters").querySelectorAll("button[data-activity]")) {
    const id = btn.dataset.activity;
    if (!id) { btn.hidden = false; continue; }
    btn.hidden = !(counts[id] > 0) && engine.filter !== id;
  }
}

function setFilter(id, btn) {
  engine.filter = id;
  for (const el of $("activityFilters").querySelectorAll("button")) el.classList.remove("on");
  btn.classList.add("on");
}

function isMobile() {
  return window.innerWidth < 1024;
}

function closePanels() {
  $("leftPanel").classList.remove("open");
  $("rightPanel").classList.remove("open");
  $("btnLeft").classList.remove("on");
  $("btnRight").classList.remove("on");
  $("scrim").classList.remove("show");
}

function togglePanel(side) {
  const panel = side === "left" ? $("leftPanel") : $("rightPanel");
  const other = side === "left" ? $("rightPanel") : $("leftPanel");
  const btn = side === "left" ? $("btnLeft") : $("btnRight");
  const otherBtn = side === "left" ? $("btnRight") : $("btnLeft");
  const willOpen = !panel.classList.contains("open");
  other.classList.remove("open");
  otherBtn.classList.remove("on");
  panel.classList.toggle("open", willOpen);
  btn.classList.toggle("on", willOpen);
  $("scrim").classList.toggle("show", willOpen);
  if (willOpen && engine) updateStats();
}

// Selection card presentation per form factor. Phone/iPad-portrait
// (<1024): bottom/floating sheet. iPad landscape / small laptop
// (1024-1279): the detail panel floats off-canvas, so selection must
// open it immediately -- tapping a citizen/vehicle must never require
// an extra tap on 實時資訊. Desktop (>=1280): panel is in the grid.
let presentedCardKey = "";
function presentSelectionCard(key = "") {
  // Card content refreshes twice a second; only auto-present on a new
  // selection, so closing the panel/sheet stays closed.
  if (key && key === presentedCardKey) return;
  if (key) presentedCardKey = key;
  const w = window.innerWidth;
  if (w < 1024) {
    closePanels();
    $("personSheet").classList.add("open");
    $("app").classList.add("sheet-open");
  } else if (w < 1280) {
    $("personSheet").classList.remove("open");
    $("app").classList.remove("sheet-open");
    $("leftPanel").classList.remove("open");
    $("rightPanel").classList.add("open");
    $("btnRight").classList.add("on");
  } else {
    $("personSheet").classList.remove("open");
    $("app").classList.remove("sheet-open");
  }
}
function dismissSelectionCard() {
  presentedCardKey = "";
  $("personSheet").querySelector(".sheet-actions")?.replaceChildren();
  $("personSheet").classList.remove("open", "expanded");
  $("app").classList.remove("sheet-open");
  if (window.innerWidth < 1280) {
    $("rightPanel").classList.remove("open");
    $("btnRight").classList.remove("on");
  }
}

function renderEvents() {
  const grid = $("eventGrid");
  for (const ev of EVENTS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = ev.label;
    btn.dataset.id = ev.id;
    btn.addEventListener("click", () => toggleEvent(ev));
    grid.appendChild(btn);
  }
}

function toggleEvent(ev) {
  if (state.manualEvents.has(ev.id)) {
    state.manualEvents.delete(ev.id);
    if (ev.group === "rain" && $("rainSlider")) $("rainSlider").value = "0";
  } else {
    // Mutually exclusive within a weather group: one rainstorm
    // warning (amber/red/black) and one typhoon signal at a time.
    // Rain and typhoon can still combine, as in real warnings.
    if (ev.group === "rain" || ev.group === "typhoon") {
      for (const id of [...state.manualEvents]) {
        const other = EVENTS.find((item) => item.id === id);
        if (other?.group === ev.group) state.manualEvents.delete(id);
      }
    }
    state.manualEvents.add(ev.id);
    if (ev.group === "rain" && $("rainSlider")) {
      $("rainSlider").value = String(ev.rainstorm >= 3 ? 80 : ev.rainstorm === 2 ? 50 : 20);
    }
  }
  applyManualWorld();
}

function applyManualWorld() {
  if (!state.baseline) state.baseline = engine.stats();
  state.manual = state.manualEvents.size > 0;
  const rainIntensity = Number($("rainSlider")?.value || 0);
  const next = {
    typhoon: 0,
    rainstorm: rainIntensity >= 80 ? 3 : rainIntensity >= 50 ? 2 : rainIntensity >= 20 ? 1 : 0,
    rainIntensity,
    rainMax: rainIntensity / 4,
    holiday: false,
    funEvent: null,
    funEvents: [],
    mtrDelay: state.lastLive.mtrDelay,
    jam: state.lastLive.jam,
    delayedLines: [...(state.lastLive.delayedLines || [])],
    mtrDelayMins: Number($("delaySlider")?.value || 15),
    concertCrowd: Number($("crowdSlider")?.value || 50000),
  };
  for (const id of state.manualEvents) {
    const ev = EVENTS.find((item) => item.id === id);
    if (!ev) continue;
    if (ev.typhoon) next.typhoon = Math.max(next.typhoon, ev.typhoon);
    if (ev.rainstorm) next.rainstorm = Math.max(next.rainstorm, ev.rainstorm);
    if (ev.mtrDelay) {
      next.mtrDelay = true;
      next.delayedLines = [];
    }
    if (ev.jam) next.jam = true;
    if (ev.holiday) next.holiday = true;
    if (ev.poi) next.funEvents.push(ev.poi);
  }
  next.funEvent = next.funEvents[0] || null;
  engine.setWorld(next); // citizens replan via tick time budget, no sync freeze
  for (const btn of $("eventGrid").querySelectorAll("button")) {
    btn.classList.toggle("active", state.manualEvents.has(btn.dataset.id));
    btn.setAttribute("aria-pressed", String(state.manualEvents.has(btn.dataset.id)));
  }
  $("ticker").textContent = state.manual
    ? `模擬事件：${[...state.manualEvents].map((id) => EVENTS.find((e) => e.id === id)?.label).join("、")}。市民行程已重新規劃。`
    : "已清除手動模擬，恢復跟實時天氣同行程。";
}

function applyEvent(ev) {
  toggleEvent(ev);
}

function clearEvents() {
  state.manualEvents.clear();
  state.manual = false;
  state.baseline = null;
  engine.setWorld({
    typhoon: 0,
    rainstorm: 0,
    jam: state.lastLive.jam,
    mtrDelay: state.lastLive.mtrDelay,
    delayedLines: [...(state.lastLive.delayedLines || [])],
    holiday: false,
    funEvent: null,
    funEvents: [],
  });
  applyLiveWorld(state.lastLive.weather);
  for (const btn of $("eventGrid").querySelectorAll("button")) btn.classList.remove("active");
  $("ticker").textContent = "已清除手動模擬，恢復跟實時天氣同行程。";
}

// What-if scenarios (features panel): clearly labelled simulation,
// citizens/vehicles replan through the same world-state machinery as
// live warnings and manual events. Exit restores live world.
function applyScenario(kind, opts = {}) {
  if (!state.baseline) state.baseline = engine.stats();
  state.manual = true;
  const base = { scenario: null, suspendedLines: [], closedTunnels: [] };
  if (kind === "t8") {
    engine.setWorld({ ...base, typhoon: 8, rainstorm: 2, scenario: "八號風球" });
  } else if (kind === "mtr") {
    engine.setWorld({ ...base, mtrDelay: true, mtrDelayMins: 60,
      delayedLines: [opts.line], suspendedLines: [opts.line],
      scenario: `${opts.line}停駛` });
  } else if (kind === "tunnel") {
    engine.setWorld({ ...base, jam: true, closedTunnels: [opts.tunnel],
      scenario: `${opts.tunnel}封閉` });
  } else if (kind === "kaitak") {
    engine.setWorld({ ...base, funEvent: "kaiTak", funEvents: ["kaiTak"],
      concertCrowd: 50000, scenario: "啟德演唱會散場" });
  } else if (kind === "coliseum") {
    engine.setWorld({ ...base, funEvent: "coliseum", funEvents: ["coliseum"],
      concertCrowd: 12500, scenario: "紅館演唱會散場" });
  }
  showScenarioBanner(engine.world.scenario);
  $("ticker").textContent = `模擬情境：${engine.world.scenario}。市民同車輛已重新規劃，唔係真實警報。`;
}
function exitScenario() {
  engine.setWorld({ scenario: null, suspendedLines: [], closedTunnels: [] });
  showScenarioBanner(null);
  clearEvents();
}

function applyLiveWorld(weather) {
  if (!weather || state.manual) return;
  const mapped = warningToWorld(weather.warnings);
  engine.setWorld({
    typhoon: mapped.typhoon,
    rainstorm: mapped.rainstorm,
    cold: mapped.cold,
    hot: mapped.hot,
    rainMax: weather.rainMax || 0,
    liveWarnings: mapped.names,
  });
}

function mealWord(hour) {
  if (hour < 11) return "早餐";
  if (hour < 16) return "晏";
  return "飯";
}

function stayLabel(agent) {
  return agent.role === "tourist" ? agent.homeName : `${agent.homeName}屋企`;
}
function touristFacts(agent) {
  const t = agent.tourist;
  if (!t) return "";
  const stay = t.sameDay ? "即日來回" : `住 ${t.stayNights} 晚（第 ${t.dayInTrip + 1} 日）`;
  const dep = t.sameDay ? "今日離境" : t.departureDayOffset <= 0 ? "今日離境" : `${t.departureDayOffset} 日後離境`;
  return `<div class="fact-row"><span class="fact-label">旅客</span><span class="fact-value">${escapeHtml(t.origin)} · ${escapeHtml(t.purposeLabel)}${t.groupTour ? " · 旅行團" : ""}</span></div>
      <div class="fact-row"><span class="fact-label">行程</span><span class="fact-value">${stay} · ${dep} · 經${escapeHtml(t.arrivalPoint?.name || "機場")}</span></div>`;
}

function dutyFact(agent) {
  if (["primary", "secondary", "university", "student"].includes(agent.role)) return ["學校", agent.work.name];
  if (agent.role === "tourist") return ["住宿", agent.homeName];
  if (["retiree", "home", "helper"].includes(agent.role)) return ["日常", "多數留喺屋企附近"];
  // Specific job title + real workplace, e.g. 護士 · 瑪麗醫院.
  return ["職業", `${agent.jobLabel || agent.roleLabel} · ${agent.work.name}`];
}

function incomeFact(agent) {
  const lang = uiLang();
  const L = {
    "zh-HK": { wage: "月入（模型估計）", allowance: "每月零用／兼職（模型估計）", pension: "每月退休金／津貼（模型估計）", none: "月入", noIncome: "冇個人收入", tourist: "旅客，唔計本地收入", per: "／月" },
    "zh-CN": { wage: "月入（模型估计）", allowance: "每月零用／兼职（模型估计）", pension: "每月退休金／津贴（模型估计）", none: "月入", noIncome: "没有个人收入", tourist: "旅客，不计本地收入", per: "／月" },
    en: { wage: "Monthly income (modelled estimate)", allowance: "Monthly allowance/part-time (modelled estimate)", pension: "Monthly pension/allowance (modelled estimate)", none: "Monthly income", noIncome: "No personal income", tourist: "Visitor — no local income", per: "/month" },
  }[lang] || {};
  if (agent.role === "tourist") return [L.none, L.tourist];
  if (!agent.incomeMonthly) return [L.none, L.noIncome];
  return [L[agent.incomeKind] || L.wage, `${formatHKD(agent.incomeMonthly, lang)}${L.per}`];
}

function commuteText(place, goingTo) {
  if (String(place).includes("返學")) return `返學途中，去${goingTo || "學校"}`;
  if (String(place).includes("返夜")) return `返夜途中，去${goingTo || "返工地方"}`;
  if (String(place).includes("返工")) return `返工途中，去${goingTo || "返工地方"}`;
  if (String(place).includes("返屋企")) return `返緊${goingTo || "屋企"}`;
  if (String(place).includes("放夜") || String(place).includes("放工") || String(place).includes("放學")) {
    return `${place}，返${goingTo || "屋企"}`;
  }
  if (String(place).startsWith("前往")) return `去緊${goingTo || String(place).slice(2)}`;
  return place;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function cardPlaces(agent) {
  return [
    stayLabel(agent),
    agent.place,
    agent.nextPlace,
    agent.laterPlace,
    agent.work?.name,
    agent.homeName,
    agent.goingTo,
    agent.outPlace,
    agent.park,
    agent.market,
    agent.mall,
  ].filter(Boolean);
}

function highlightCardText(text, places) {
  let raw = String(text);
  const tokens = [];
  const stash = (html) => {
    const key = `@@${tokens.length}@@`;
    tokens.push(html);
    return key;
  };
  raw = raw.replace(/(聽朝\s*)?(\d{1,2}:\d{2})/g, (match) => (
    stash(`<time class="hl-time">${escapeHtml(match)}</time>`)
  ));
  const uniq = [...new Set(places)].sort((a, b) => b.length - a.length);
  for (const place of uniq) {
    if (!place || place.length < 2) continue;
    raw = raw.split(place).join(stash(`<span class="hl-place">${escapeHtml(place)}</span>`));
  }
  return escapeHtml(raw).replace(/@@(\d+)@@/g, (_, i) => tokens[Number(i)]);
}

function clockLabel(date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// 天氣影響 category: card shows the specific reason, derived from the
// live/simulated world state and where the citizen actually is.
function weatherReason(agent, placeOverride) {
  const w = engine.world || {};
  const place = String(placeOverride || agent.place || "");
  const home = agent.homeName || agent.district || "屋企";
  const atHome = !place || place.includes("屋企") || place.includes(home);
  const inMall = /商場|廣場|中心/.test(place) && !atHome;
  if (w.typhoon >= 8) return atHome ? `颱風留家，留喺${home}` : `颱風下留喺${place}室內`;
  if (w.rainstorm >= 3) return atHome ? `黑雨留家，留喺${home}` : `黑雨下留喺${place}室內`;
  if (w.rainstorm === 2) return inMall ? `紅雨，喺${place}避雨` : "紅雨避雨，留喺室內";
  if (w.rainstorm >= 1) return inMall ? `喺${place}避雨` : "簷篷下避雨";
  if (w.hot) return inMall ? `酷熱，喺${place}避暑` : "酷熱避暑，留喺室內";
  if (w.cold) return `寒冷，留喺${home}室內`;
  if (w.typhoon >= 1) return "颱風訊號下留喺室內";
  return `留喺${home}室內等天氣好轉`;
}

function nowTextBase(agent) {
  const place = agent.place || agent.homeName || agent.district;
  const hour = engine.simTime.getHours() + engine.simTime.getMinutes() / 60;
  const seg = agent.segment || {};
  if (seg.kind === "walkToStop") return walkToStopLabel(seg.nextLeg, agent.goingTo || place, uiLang());
  if (seg.kind === "walkToDest") return `落咗車，步行去${agent.goingTo || place}`;
  if (seg.kind === "walk") return `步行前往${agent.goingTo || place}（${Math.round(agent.currentKmh || 0)} 公里／小時）`;
  if (agent.activity === "sleep") return `喺${stayLabel(agent)}瞓緊覺`;
  if (agent.activity === "home") return `喺${stayLabel(agent)}${agent.subActivity || "休息"}，暫時未出門`;
  if (agent.activity === "chores") return `喺${stayLabel(agent)}${agent.subActivity || "做家務"}`;
  if (agent.activity === "shelter") return weatherReason(agent);
  if (agent.activity === "work") return `喺${place}返緊工`;
  if (agent.activity === "school") return `喺${place}返緊學`;
  if (agent.activity === "commute" || agent.activity === "wait") {
    const dest = String(place).includes("放") ? stayLabel(agent) : agent.goingTo;
    if (agent.mode === "ferry") {
      const from = agent.fromPier || "碼頭";
      const to = agent.toPier || "對岸";
      return agent.activity === "wait"
        ? `喺${from}等緊船，過海去${dest}`
        : `搭緊渡輪由${from}去${to}`;
    }
    if (agent.mode === "bus" && agent.busRoute) {
      const op = agent.isMinibus ? "小巴" : (agent.busOperator || "巴士");
      const dest2 = agent.busDest ? `往${agent.busDest}` : "";
      return agent.activity === "wait"
        ? `喺站等緊${op} ${agent.busRoute} ${dest2}`
        : `搭緊${op} ${agent.busRoute} ${dest2}`;
    }
    if (agent.mode === "rail" && agent.lrtLine) {
      return agent.activity === "wait" ? `喺輕鐵站等車` : `搭緊輕鐵 ${agent.lrtLine} 線`;
    }
    if (agent.mode === "rail" && agent.railLines?.length) {
      const line = agent.railLines[0];
      return agent.activity === "wait" ? `喺月台等${line}` : `搭緊${line}`;
    }
    if (agent.mode === "road" && agent.taxiFare) {
      return agent.activity === "wait" ? `等緊的士` : `搭緊的士 ${agent.taxiFare}`;
    }
    if (agent.mode === "road") {
      return agent.activity === "wait" ? `等緊車` : `揸緊車`;
    }
    return agent.activity === "wait" ? `喺度等緊車，${commuteText(place, dest)}` : commuteText(place, dest);
  }
  if (agent.activity === "meals") {
    const homeMeal = String(place).includes("屋企") || place === stayLabel(agent);
    return homeMeal
      ? `喺${stayLabel(agent)}${agent.subActivity || `食緊${mealWord(hour)}`}`
      : `喺${place}${agent.subActivity || `食緊${mealWord(hour)}`}`;
  }
  if (agent.activity === "shop") return `喺${place}買緊嘢`;
  if (agent.activity === "leisure") return `喺${place}玩緊`;
  if (agent.activity === "exercise") return `喺${place}做緊運動`;
  if (agent.activity === "outing") return `喺${place}睇緊活動`;
  return `${activityLabel(agent.activity)} · ${place}`;
}

function planText(agent, activity, place, when, fallback) {
  if (!activity) return fallback;
  const time = when ? `${when} ` : "";
  const clock = when && String(when).match(/(\d{1,2}):\d{2}/);
  const hour = clock ? Number(clock[1]) : engine.simTime.getHours();
  if (activity === "home") return `${time}喺${stayLabel(agent)}休息`;
  if (activity === "sleep") return `${time}喺${stayLabel(agent)}開始瞓覺`;
  if (activity === "work") return `${time}去${place}返工`;
  if (activity === "school") return `${time}去${place}返學`;
  if (activity === "commute" || activity === "wait") {
    const modeNote = agent.mode === "ferry" ? `（搭渡輪經${agent.toPier || "對岸"}）` : "";
    if (String(place).includes("返學")) return `${time}出門去${agent.work.name}返學${modeNote}`;
    if (String(place).includes("返夜")) return `${time}出門去${agent.work.name}返夜更${modeNote}`;
    if (String(place).includes("返工")) return `${time}出門去${agent.work.name}返工${modeNote}`;
    if (String(place).includes("放")) return `${time}放工返${stayLabel(agent)}${modeNote}`;
    return `${time}${place}${modeNote}`;
  }
  if (activity === "meals") return `${time}喺${place}食${mealWord(hour)}`;
  if (activity === "chores") return `${time}喺${stayLabel(agent)}做家務／照顧家人`;
  if (activity === "shop") return `${time}去${place}買嘢`;
  if (activity === "leisure") return `${time}去${place}玩`;
  if (activity === "exercise") return `${time}去${place}做運動`;
  if (activity === "outing") return `${time}去${place}`;
  if (activity === "nightlife") return `${time}去${place}`;
  return `${time}${activityLabel(activity)} · ${place}`;
}

function nowText(agent) {
  const base = nowTextBase(agent);
  return agent.underground ? `${base}（隧道內／地底，地圖上暫時唔顯示）` : base;
}

function showVehicle(vehicle) {
  // Clicking/searching a lightweight vehicle promotes its service to
  // full road/track geometry immediately.
  if (vehicle?.lightweight) engine.promoteService?.(vehicle.serviceKey);
  state.selectedVehicle = vehicle;
  renderer.selectedVehicle = vehicle;
  state.selected = null;
  renderer.selected = null;
  const info = engine.vehicleInfo(vehicle);
  if (!info) return;
  // Cache: the UI loop calls this twice a second; rebuilding both
  // card copies each time was wasted DOM work on phones.
  const vehicleKey = [vehicle.id, info.nextStop, info.speedKmh,
    info.passengers, info.delayMins, engine.simTime.getMinutes(),
    (info.passengerSample || []).map((p) => p.id).join(","),
    window.innerWidth < 1024 ? "sheet" : "panel"].join("|");
  if (vehicle._cardKey === vehicleKey && $("personCard").dataset.ready) {
    presentSelectionCard(`v${vehicle.id}`);
    return;
  }
  vehicle._cardKey = vehicleKey;
  lastCardAgentId = null; // sheet/panel no longer shows a citizen card
  const crowding = info.capacity
    ? `約 ${info.passengers} / 最高 ${info.capacity} 人（${info.crowdingPct}%${info.crowdingPct > 75 ? "，擠迫" : info.crowdingPct > 45 ? "，較多人" : "，寬鬆"}；${info.capacityDefinition || ""}）`
    : `${info.occupantCount} 人`;
  const sampleLabel = { "zh-HK": "車上代表乘客（模擬市民抽樣，撳入去睇市民卡）",
    "zh-CN": "车上代表乘客（模拟市民抽样，点击查看市民卡）",
    en: "Representative passengers aboard (simulated citizens, tap for citizen card)" }[uiLang()]
    || "車上代表乘客（模擬市民抽樣，撳入去睇市民卡）";
  const destLabel = { "zh-HK": "前往", "zh-CN": "前往", en: "to" }[uiLang()] || "前往";
  const passengerHtml = info.passengerSample?.length ? `
    <div class="facts"><div><span>${escapeHtml(sampleLabel)}</span><span>${info.simPassengers} 位模擬市民喺車上</span></div></div>
    <div class="member-list">${info.passengerSample.map((p) => `<button type="button" class="member-btn" data-passenger-id="${p.id}"><span class="member-main"><b>${escapeHtml(p.name)}</b></span><span class="member-meta">${escapeHtml(destLabel)} ${escapeHtml(p.destination)}</span><span class="member-go" aria-hidden="true">›</span></button>`).join("")}</div>` : "";
  const vehicleHtml = `
    <h3>${escapeHtml(info.title)}</h3>
    <div class="who">車輛資料（模擬）· 代表乘客抽樣</div>
    <div class="now-block">
      <small>方向</small>
      <b>${escapeHtml(info.direction)}</b>
    </div>
    <div class="facts">
      ${info.underground ? `<div><span>狀態</span><span>隧道內／地底行駛中（地圖上唔顯示，出隧道先再出現）</span></div>` : ""}
      ${info.emergency ? `<div><span>所屬</span><span>${escapeHtml(info.stationName || "")}</span></div>
      <div><span>任務</span><span>${escapeHtml(info.incidentType || "")} · ${escapeHtml({standby:"候命",toScene:"前往現場",atScene:"現場處理",toHospital:"送院",atHospital:"醫院交接",return:"回署",patrol:"巡邏"}[info.state] || info.state)}</span></div>
      <div><span>人員</span><span>${info.crew} 人（總體資料，唔顯示傷者資料）</span></div>` : ""}
      <div><span>下一站</span><span class="hl-place">${escapeHtml(info.nextStop)}</span></div>
      <div><span>速度</span><span class="mono">${info.speedKmh} 公里／小時</span></div>
      <div><span>估計乘客（模擬）</span><span>${escapeHtml(crowding)}</span></div>
      <div><span>延誤</span><span>${info.delayMins ? `約 ${info.delayMins} 分鐘` : "正常"}</span></div>
      ${info.etaMins ? `<div><span>到下一站</span><span>約 ${info.etaMins} 分鐘</span></div>` : ""}
    </div>
    ${passengerHtml}
    <p class="hint">天氣、班次等係公開實時數據；車上人數係按路線、方向、時段同班次推算嘅模擬估計（個別市民只係抽樣），唔係實時點算。</p>
    <div class="row-btns"><a class="btn ghost correction-link" href="${correctionDraft({
      kind: "route", name: info.title,
      id: `vehicle:${vehicle.kind}:${vehicle.routeLabel || vehicle.route || ""}`,
      simTime: engine.simTime.toISOString(), appVersion: APP_VERSION,
    })}" target="_blank" rel="noopener">回報唔夾</a></div>
  `;
  // Render only the copy that is actually visible (bottom sheet on
  // narrow screens, right panel otherwise), not both.
  $("personCard").dataset.ready = "1";
  if (window.innerWidth < 1024) {
    $("sheetName").textContent = info.title;
    $("sheetMeta").textContent = info.direction;
    $("personSheetBody").innerHTML = vehicleHtml;
    $("personSheet").querySelector(".sheet-actions")?.replaceChildren();
  } else {
    $("personCard").className = "person";
    $("personCard").innerHTML = vehicleHtml;
  }
  const cardRoot = window.innerWidth < 1024 ? $("personSheetBody") : $("personCard");
  for (const btn of cardRoot.querySelectorAll("[data-passenger-id]")) {
    btn.addEventListener("click", () => {
      const other = engine.agents.find((a) => a.id === Number(btn.dataset.passengerId));
      if (other) { presentedCardKey = ""; followAgent(other); }
    });
  }
  presentSelectionCard(`v${vehicle.id}`);
}

let lastCardAgentId = null;
const cardGroupState = {}; // citizen-card section open/closed, kept across rebuilds
let lastCardRoot = null;
let nearbyCache = { key: "", list: [] };
function showPerson(agent) {
  state.selected = agent;
  renderer.selected = agent;
  if (!agent) {
    $("personCard").className = "person empty";
    $("personCard").textContent = "撳地圖上任何一粒光點，就可以睇佢而家做緊咩、準備做咩。";
    $("personSheet").classList.remove("open");
    $("app").classList.remove("sheet-open");
    return;
  }
  engine.fillLookahead(agent);
  const cardKey = [
    agent.id, agent.activity, agent.place, agent.subActivity, Math.round(agent.currentKmh || 0), agent.segment?.kind, agent.nextActivity, agent.nextPlace, agent.nextWhen,
    agent.laterActivity, agent.laterPlace, agent.laterWhen, agent._planKey,
    Math.round(agent.mood), Math.round(agent.energy), Math.round(agent.hunger),
    isFav(agent) ? 1 : 0, engine.simTime.getHours(),
  ].join("|");
  // The UI loop runs twice a second; skip rebuilding identical HTML.
  // (Previously a closed sheet defeated this cache, so the card was
  // rebuilt twice a second even while nobody could see it.)
  const useSheet = window.innerWidth < 1024;
  const cardRoot = useSheet ? $("personSheetBody") : $("personCard");
  const isNewSelection = lastCardAgentId !== agent.id;
  if (agent._cardKey === cardKey && $("personCard").dataset.ready
    && lastCardRoot === cardRoot) {
    presentSelectionCard(`a${agent.id}`);
    return;
  }
  agent._cardKey = cardKey;
  lastCardAgentId = agent.id;
  lastCardRoot = cardRoot;
  $("personCard").dataset.ready = "1";
  const stayingHome = ["home", "sleep", "chores", "shelter"].includes(agent.activity)
    || ((agent.activity === "meals" || agent.activity === "work") && String(agent.place).includes("屋企"));
  const nextSame = agent.nextActivity === agent.activity && agent.nextPlace === agent.place;
  const outingPlace = agent.outActivity === "commute" || agent.outActivity === "wait"
    ? (String(agent.outPlace).includes("返學") ? `${agent.work.name}返學`
      : String(agent.outPlace).includes("返工") || String(agent.outPlace).includes("返夜") ? `${agent.work.name}返工`
        : String(agent.outPlace).includes("放") ? stayLabel(agent)
          : agent.outPlace)
    : agent.outPlace;
  const nextLine = nextSame
    ? (stayingHome
      ? (agent.outWhen ? `${agent.outWhen} 先出門，去${outingPlace}` : "暫時未有出門安排")
      : `會繼續留喺${agent.place}`)
    : (stayingHome && agent.nextActivity === "sleep"
      ? `${agent.nextWhen} 喺${stayLabel(agent)}開始瞓覺`
      : planText(agent, agent.nextActivity, agent.nextPlace, agent.nextWhen, "暫時未有下一步"));
  const laterLine = planText(agent, agent.laterActivity, agent.laterPlace, agent.laterWhen, "之後暫時未有新安排");
  const [dutyName, dutyValue] = dutyFact(agent);
  const [incomeName, incomeValue] = incomeFact(agent);
  const homeName = agent.role === "tourist" ? "住宿" : "屋企";
  const places = cardPlaces(agent);
  const transport = transportLabel(agent);

  const moodChip = agent.mood >= 70 ? "心情唔錯" : agent.mood >= 45 ? "心情平穩" : "有啲低落";
  const energyChip = agent.energy >= 70 ? "精神唔錯" : agent.energy >= 40 ? "有啲攰" : "好攰";
  const hungerChip = agent.hunger >= 70 ? "肚餓" : agent.hunger >= 40 ? "少少餓" : "唔餓";
  const seg = agent.segment || {};
  const vehicle = agent.vehicleId ? engine.vehicleById(agent.vehicleId) : null;
  const vInfo = vehicle ? engine.vehicleInfo(vehicle) : null;
  const travelLine = seg.kind === "wait"
    ? `喺${seg.stop?.name || "站"}等${seg.mode === "taxi" ? "的士" : "車"}`
    : ["ride", "drive", "walk", "walkToStop", "walkToDest"].includes(seg.kind)
      ? `去緊${agent.goingTo || agent.destPlace || "目的地"}${vInfo ? ` · ${vInfo.title} 往${vInfo.destName}，下一站 ${vInfo.nextStop}` : ""} · ${Math.round(agent.currentKmh || 0)} 公里／小時`
      : "";
  const weatherAffects = engine.world.typhoon >= 8 ? "風球影響：留喺室內／交通受阻"
    : engine.world.rainstorm >= 2 ? "暴雨影響：行程可能延誤" : "";
  const isFlatmates = agent.householdType === "flatmates";
  const householdLine = agent.role === "tourist"
    ? "住酒店（旅客）"
    : agent.householdSize > 1
      ? `同住 ${agent.householdSize} 人${isFlatmates ? "（室友）" : ""}${agent.hasKids ? " · 要接送小朋友" : ""}` : "獨居";
  const hourNow = engine.simTime.getHours() + engine.simTime.getMinutes() / 60;
  const loadRatio = vInfo?.capacity ? vInfo.passengers / vInfo.capacity : 0;
  const voice = innerVoice(agent, engine.world, hourNow, loadRatio);
  const cloth = clothingCue(agent, engine.world, engine.simTime.getMonth() + 1);
  const carried = carriedItem(agent, hourNow);
  // Nearby scan cached by citizen + simulated minute + coarse cell:
  // a full-population filter on every card rebuild is not needed for
  // a flavour note.
  const nearbyKey = `${agent.id}|${Math.floor(engine.simTime.getTime() / 60000)}`
    + `|${Math.round(agent.lat * 500)}:${Math.round(agent.lng * 500)}`;
  if (nearbyCache.key !== nearbyKey) {
    nearbyCache = {
      key: nearbyKey,
      list: engine.agents.filter((o) => o.id !== agent.id
        && Math.abs(o.lat - agent.lat) < 0.002 && Math.abs(o.lng - agent.lng) < 0.002)
        .slice(0, 24).map((o) => ({ ...o, workName: o.work?.name })),
    };
  }
  const nearby = nearbyCache.list;
  const detailNote = citizenDetailNote({ ...agent, workName: agent.work?.name }, {
    hour: hourNow, loadRatio, mode: seg.mode || agent.mode || "",
    world: engine.world, date: engine.simTime, nearby,
    event: (engine.eventsToday ? engine.eventsToday() : [])[0] || null,
  });
  const habitsLine = (agent.habits || []).map((id) => habitLabel(id)).join("、");
  const emotion = emotionState(agent, engine.world, hourNow, uiLang());
  const shopRhythm = shopRhythmAt(hourNow, uiLang());
  const members = engine.householdMembers ? engine.householdMembers(agent) : [];
  const companion = engine.companionOf ? engine.companionOf(agent) : null;
  // Relations are shown relative to the selected citizen, computed
  // from kinship links (mother of the selected citizen reads 母親,
  // and from her card the same person reads 兒子／女兒）.
  const kinById = new Map([[agent.id, agent], ...members.map((m) => [m.id, m])]);
  if (companion) kinById.set(companion.id, companion);
  const sortedMembers = [...members].sort((a, b) => (
    (a.householdRole === "helper") - (b.householdRole === "helper") || b.age - a.age));
  const memberBtn = (m, note) => `<button type="button" class="member-btn" data-agent-id="${m.id}"><span class="member-main"><b>${escapeHtml(m.name)}</b><span class="relation-chip">${escapeHtml(note)}</span></span><span class="member-meta">${m.age} 歲 · ${escapeHtml(activityLabel(m.activity))}${m.place ? ` · ${escapeHtml(m.place)}` : ""}</span><span class="member-go" aria-hidden="true">›</span></button>`;
  // Dedupe: a companion who is also a household member appears ONCE,
  // in the household list. The 同行 section only shows a non-household
  // companion, and only while they are actually together now (same
  // vehicle/place or nearby on a shared leisure activity) -- a partner
  // at work is not "同行" with someone at home. When a household
  // companion is together now, the household entry carries the merged
  // label （伴侶・同行中） instead of a second listing.
  const togetherNow = companionTogether(agent, companion);
  const togetherLabel = { "zh-HK": "同行中", "zh-CN": "同行中", en: "together now" }[uiLang()] || "同行中";
  const householdHtml = sortedMembers.length
    ? `<details class="card-group" data-group="household" open><summary>${isFlatmates ? "同住室友" : "屋企人"}<span class="group-count">${sortedMembers.length} 人</span></summary><div class="member-list">${sortedMembers.map((m) => memberBtn(m, relationBetween(agent, m, kinById)
      + (companion && m.id === companion.id && togetherNow ? `・${togetherLabel}` : ""))).join("")}</div></details>` : "";
  const companionIsHousehold = companion
    && sortedMembers.some((m) => m.id === companion.id);
  const companionHtml = companion && togetherNow && !companionIsHousehold
    ? `<details class="card-group" data-group="companion" open><summary>同行</summary><div class="member-list">${memberBtn(companion, "朋友同行")}</div></details>` : "";
  const correctionUrl = correctionDraft({
    kind: "citizen", name: `${agent.name}（${agent.homeName || agent.district}）`,
    id: `citizen:${agent.id} home:${agent.homePlaceId || agent.homeName || ""}`,
    simTime: engine.simTime.toISOString(), appVersion: APP_VERSION,
  });
  // Status tags: at most three, most informative first. Clothing /
  // carried items move into the habits group instead of crowding
  // the identity header.
  const statusChips = [moodChip, energyChip,
    agent.hunger >= 40 ? hungerChip : (cloth?.label || carried?.label || hungerChip)]
    .filter(Boolean).slice(0, 3);
  const factRow = (label, value, cls = "") =>
    `<div class="fact-row"><span class="fact-label">${escapeHtml(label)}</span><span class="fact-value ${cls}">${value}</span></div>`;
  const cardHtml = `
    <div class="card-identity">
      <h3>${escapeHtml(agent.name)}</h3>
      <div class="who">${escapeHtml(agent.jobLabel || agent.roleLabel)} · ${escapeHtml(agent.gender)} · ${agent.age} 歲 · ${escapeHtml(agent.district)}</div>
      <div class="chips">${statusChips.map((c) => `<span>${escapeHtml(c)}</span>`).join("")}</div>
    </div>
    <div class="voice">「${escapeHtml(voice)}」</div>
    <div class="now-block">
      <small>而家 <time class="hl-time">${clockLabel(engine.simTime)}</time></small>
      <div class="now-activity">${escapeHtml(activityLabel(agent.activity))}${agent.subActivity ? ` · ${escapeHtml(subActionLabel(agent.subActivity, uiLang()))}` : ""}</div>
      <b>${highlightCardText(nowText(agent), places)}</b>
      ${travelLine ? `<div class="travel-line">${escapeHtml(travelLine)}</div>` : ""}
      ${detailNote ? `<div class="travel-line">${escapeHtml(detailNote)}</div>` : ""}
      ${weatherAffects ? `<div class="travel-line">${escapeHtml(weatherAffects)}</div>` : ""}
    </div>
    <ol class="next-steps">
      <li><span class="step-label">跟住</span><b>${highlightCardText(nextLine, places)}</b></li>
      <li><span class="step-label">之後</span><b>${highlightCardText(laterLine, places)}</b></li>
    </ol>
    <div class="row-btns card-actions">
      <button type="button" class="btnFollowThis btn-primary">追蹤呢位市民</button>
      <button type="button" class="btnStoryPlay ghost">${storyPlayTimer ? "停止一日故事" : "一日故事"}</button>
      <button type="button" class="btnFavThis ghost btn-icon" aria-label="${isFav(agent) ? "已收藏，撳取消收藏" : "收藏呢位市民"}" title="${isFav(agent) ? "已收藏" : "收藏"}">${isFav(agent) ? "★" : "☆"}</button>
      <a class="btn ghost correction-link btn-icon" href="${correctionUrl}" target="_blank" rel="noopener" aria-label="回報唔夾" title="回報唔夾"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/></svg></a>
    </div>
    <details class="card-group" data-group="home-work" open>
      <summary>住屋同工作</summary>
      <div class="facts">
        ${factRow(homeName, escapeHtml(stayLabel(agent)), "hl-place")}
        ${agent.role === "tourist" ? touristFacts(agent) : factRow(dutyName, escapeHtml(dutyValue), "hl-place")}
        ${factRow("交通", escapeHtml(transport), "hl-place")}
      </div>
    </details>
    <details class="card-group" data-group="income-family" open>
      <summary>收入同家庭</summary>
      <div class="facts">
        ${factRow(incomeName, escapeHtml(incomeValue))}
        ${factRow("家庭", escapeHtml(householdLine))}
      </div>
    </details>
    <details class="card-group" data-group="habits" open>
      <summary>生活習慣</summary>
      <div class="facts">
        ${factRow("日常", `${escapeHtml(traitLine(agent))} · ${escapeHtml(engine.ritualFor(agent))}`)}
        ${habitsLine ? factRow("個人習慣", escapeHtml(habitsLine)) : ""}
        ${factRow("情緒", escapeHtml(emotion.label + (emotion.note ? ` · ${emotion.note}` : "")))}
        ${factRow("關係網", escapeHtml(relationshipWeb(agent, members, companion, uiLang())))}
        ${factRow("消費節奏", escapeHtml(spendingRhythm(agent, engine.simTime, uiLang())))}
        ${factRow("街坊小店", escapeHtml(`而家開緊：${shopRhythm.open.join("、") || "便利店"}${shopRhythm.closingSoon.length ? ` · 就快收：${shopRhythm.closingSoon.join("、")}` : ""}（典型時間，模型估計）`))}
        ${cloth ? factRow("衣着", escapeHtml(cloth.label)) : ""}
        ${carried ? factRow("攜帶", escapeHtml(carried.label)) : ""}
      </div>
    </details>
    ${householdHtml}
    ${companionHtml}
    ${dayPlanHtml(agent)}
    <p class="hint">模擬市民，約代表 ${agent.represents.toLocaleString("zh-HK")} 位行程相近嘅人；唔係真人追蹤。</p>
  `;
  const bindCard = (root) => {
    for (const group of root.querySelectorAll("details.card-group")) {
      const key = group.dataset.group;
      if (key in cardGroupState) group.open = cardGroupState[key];
      else if (root.id === "personSheetBody") group.open = false;
      group.addEventListener("toggle", () => { cardGroupState[key] = group.open; });
    }
    root.querySelector(".btnFollowThis")?.addEventListener("click", () => followAgent(agent));
    root.querySelector(".btnStoryPlay")?.addEventListener("click", () => toggleStoryPlay(agent));
    root.querySelector(".btnFavThis")?.addEventListener("click", () => toggleFav(agent));
    for (const btn of root.querySelectorAll("[data-agent-id]")) {
      btn.addEventListener("click", () => {
        const other = engine.agents.find((a) => a.id === Number(btn.dataset.agentId));
        if (other) { presentedCardKey = ""; followAgent(other); }
      });
    }
  };
  // Render only the visible copy (sheet vs panel), and only scroll
  // the day plan into view on a NEW selection -- doing it on every
  // twice-a-second rebuild fought the reader's own scrolling.
  if (useSheet) {
    $("sheetName").textContent = agent.name;
    $("sheetMeta").textContent = `${agent.jobLabel || agent.roleLabel} · ${agent.age} 歲`;
    $("personSheetBody").innerHTML = cardHtml;
    // Actions live in a sticky footer outside the scrolling body,
    // so 追蹤 stays reachable however far the reader scrolls.
    let sheetActions = $("personSheet").querySelector(".sheet-actions");
    if (!sheetActions) {
      sheetActions = document.createElement("div");
      sheetActions.className = "sheet-actions";
      $("personSheet").appendChild(sheetActions);
    }
    const actions = $("personSheetBody").querySelector(".card-actions");
    if (actions) sheetActions.replaceChildren(actions);
    bindCard($("personSheetBody"));
    bindCard(sheetActions);
    if (isNewSelection) {
      $("personSheetBody").scrollTop = 0;
      const nowRow = $("personSheetBody").querySelector(".dayplan li.now");
      if (nowRow) nowRow.scrollIntoView({ block: "nearest" });
    }
  } else {
    $("personCard").className = "person";
    $("personCard").innerHTML = cardHtml;
    bindCard($("personCard"));
  }
  presentSelectionCard(`a${agent.id}`);
}

function personalityLabel(id) {
  return { homebody: "宅", outgoing: "外向", diligent: "勤力", lazy: "懶散" }[id] || "一般";
}

function hobbyLabel(id) {
  return { sport: "打波", hike: "行山", karaoke: "唱K", game: "打機" }[id] || "一般";
}

function transportLabel(agent) {
  const m = agent.mode;
  const dist = (a, b) => Math.hypot(a.lat - b.lat, a.lng - b.lng) * 111;
  const km = dist(agent, agent.dest || agent);
  if (m === "ferry") {
    const from = agent.fromPier || "碼頭";
    const to = agent.toPier || "對岸碼頭";
    const op = agent.ferryLine || "渡輪";
    return `${op}：${from} → ${to}`;
  }
  if (m === "rail") {
    if (agent.lrtLine) return `輕鐵 ${agent.lrtLine} 線`;
    const lines = (agent.railLines || []).slice(0, 2).join(" → ") || "港鐵";
    const st = agent.fromSta ? ` · ${agent.fromSta}上車` : "";
    return `${lines}${st}`;
  }
  if (m === "bus") {
    if (agent.isMinibus && agent.busRoute) return `小巴 ${agent.busRoute} 號`;
    if (agent.busRoute) {
      const op = agent.busOperator ? `${agent.busOperator} ` : "";
      const dest = agent.busDest ? ` 往${agent.busDest}` : "";
      return `${op}${agent.busRoute}${dest}`;
    }
    return km < 1 ? "行路 + 巴士" : "巴士";
  }
  if (m === "road") {
    if (agent.taxiFare) return `的士 ${agent.taxiFare}`;
    const isDriver = ["driver", "construction"].includes(agent.role) || agent.transitPref === "car";
    return isDriver ? "私家車" : "私家車／的士";
  }
  if (m === "walk") return km < 2 ? "步行" : "步行為主";
  return "步行";
}

function traitLine(agent) {  const wealth = { low: "精打細算", mid: "普通開支", high: "較寬裕" }[agent.wealth] || "普通開支";
  const transit = { mtr: "慣搭港鐵", bus: "慣搭巴士", car: "慣搭的士或揸車" }[agent.transitPref] || "慣搭港鐵";
  const family = agent.hasKids ? "要接小朋友" : "未有接送安排";
  return `${wealth} · ${transit} · ${family}`;
}

function dayRowText(agent, row) {
  // Natural wording for the day plan, aware of the row's own hour.
  const { activity, place, mins } = row;
  const hour = mins / 60;
  const isStudent = ["primary", "secondary", "university"].includes(agent.role);
  const home = stayLabel(agent);
  if (activity === "sleep") return `喺${home}瞓覺`;
  if (activity === "home") return `喺${home}休息`;
  if (activity === "shelter") return weatherReason(agent, place);
  if (activity === "work") return `喺${place}返工`;
  if (activity === "school") return isStudent ? `喺${place}上堂` : `喺${place}返學`;
  if (activity === "commute" || activity === "wait") {
    const p = String(place);
    // Current story row: if right now walking to a stop, name the
    // transport being caught (state-derived next leg).
    const segNow = agent.segment || {};
    const nowMins2 = engine.simTime.getHours() * 60 + engine.simTime.getMinutes();
    if (segNow.kind === "walkToStop" && segNow.nextLeg && Math.abs(mins - nowMins2) <= 15) {
      return walkToStopLabel(segNow.nextLeg, agent.goingTo || p, uiLang());
    }
    if (p.includes("返學")) return `出門去${agent.work.name}返學`;
    if (p.includes("返夜")) return `出門去${agent.work.name}返夜更`;
    if (p.includes("返工")) return `出門去${agent.work.name}返工`;
    if (p.includes("放學")) return `放學返${home}`;
    if (p.includes("放")) return `${isStudent ? "放學" : "放工"}返${home}`;
    if (p.startsWith("前往")) return `出發去${agent.goingTo || p.slice(2)}`;
    if (activity === "wait") return `喺${p}等車`;
    return `去緊${p}`;
  }
  if (activity === "meals") {
    if (String(place).includes("茶樓")) return `去${place}飲茶`;
    if (String(place).includes("街市")) return `去${place}買餸`;
    const meal = hour < 11 ? "早餐" : hour < 16 ? "晏" : "晚飯";
    return `喺${place}食${meal}`;
  }
  if (activity === "chores") return `喺${home}做家務／照顧家人`;
  if (activity === "shop") return `去${place}買嘢`;
  if (activity === "leisure") return `去${place}行下`;
  if (activity === "exercise") return `去${place}做運動`;
  if (activity === "nightlife") return `去${place}飲嘢`;
  if (activity === "outing") return `去${place}活動／出行`;
  if (activity === "hospital") return `去${place}睇醫生`;
  return `${activityLabel(activity)} · ${place}`;
}

let storyPlayTimer = null;
function toggleStoryPlay(agent) {
  if (storyPlayTimer) { clearInterval(storyPlayTimer); storyPlayTimer = null; agent._cardKey = ""; showPerson(agent); return; }
  followAgent(agent);
  // Advance simulated time through the citizen's day-plan stops.
  const plan = engine.dayPlan(agent) || [];
  const stops = [...new Set(plan.map((r) => r.mins))].filter((m) => m >= 360);
  let idx = stops.findIndex((m) => m > engine.simTime.getHours() * 60 + engine.simTime.getMinutes());
  if (idx < 0) idx = 0;
  const step = () => {
    if (idx >= stops.length) { clearInterval(storyPlayTimer); storyPlayTimer = null; return; }
    const next = new Date(engine.simTime);
    next.setHours(Math.floor(stops[idx] / 60) % 24, stops[idx] % 60, 0, 0);
    idx += 1;
    // Advance only the selected citizen (+household): jumpTo replans
    // the whole city and froze phones every 4 seconds. The rest of
    // the city catches up via tick's frame-budgeted replanning.
    engine.jumpToAgent(agent, next);
    const slider = $("timeSlider"); if (slider) slider.value = String(next.getHours() * 60 + next.getMinutes());
    agent._cardKey = ""; showPerson(agent);
  };
  step();
  storyPlayTimer = setInterval(step, 4000);
}

function dayPlanHtml(agent) {
  const plan = engine.dayPlan(agent) || [];
  if (!plan.length) return "";
  // Start the diary at wake-up instead of listing midnight sleep.
  const firstAwake = plan.findIndex((row) => row.activity !== "sleep");
  const rows = firstAwake > 0 ? plan.slice(firstAwake) : plan;
  const nowMins = engine.simTime.getHours() * 60 + engine.simTime.getMinutes();
  // Collapse repeated lines so the diary does not repeat the same sentence.
  const seen = [];
  for (const row of rows) {
    const text = dayRowText(agent, row);
    if (seen.length && seen[seen.length - 1].text === text) {
      seen[seen.length - 1].until = row.stamp;
      continue;
    }
    seen.push({ row, text, until: "" });
  }
  let currentIdx = -1;
  seen.forEach((item, i) => {
    if (item.row.mins <= nowMins) currentIdx = i;
  });
  const html = seen.map((item, i) => {
    const cls = i === currentIdx ? "now" : item.row.mins < nowMins ? "past" : "planned";
    const tag = cls === "now" ? "而家" : cls === "past" ? "已發生" : "計劃中";
    const until = item.until ? `至 ${item.until}` : "";
    return `<li class="${cls}"><time>${item.row.stamp}</time><span>${highlightCardText(item.text, cardPlaces(agent))}${until ? ` <em>${until}</em>` : ""} <em class="story-tag">${tag}</em></span></li>`;
  }).join("");
  return `<details class="card-group dayplan" data-group="dayplan" open><summary>今日故事</summary><ol>${html}</ol></details>`;
}

const activityBarRows = new Map();
const districtBtns = new Map();
function updateStats() {
  // Always refresh from live engine state (owner 2026-12-25: panel
  // numbers went stale and only updated on click). The narrow-screen
  // early return assumed panels were off-canvas unless .open, but
  // tablet/desktop layouts show the panel without that class, so the
  // visible distribution froze at spawn-time values while clicking a
  // category (which calls updateStats directly) showed live numbers.
  if (!engine?.agents?.length) return;
  // Distribution calculated once at entry (representative first batch)
  // and held while background citizens load, so bars do not jump as
  // batches land; live 5s refresh resumes when spawn completes.
  let s = state.spawnStatsSnapshot || engine.stats();
  if (!state.spawnStatsSnapshot && state.statsBlendFrom) {
    const t = Math.min(1, (Date.now() - state.statsBlendAt) / 30000);
    if (t >= 1) state.statsBlendFrom = null;
    else {
      const from = state.statsBlendFrom; const counts = {};
      for (const k of Object.keys(s.counts)) counts[k] = (from.counts[k]||0)*(1-t) + s.counts[k]*t;
      s = { ...s, counts, agentCount: from.agentCount*(1-t) + s.agentCount*t };
    }
  }
  syncActivityFilterChips(s.counts);
  $("statPeople").textContent = fmtPeople(s.people);
  $("statOut").textContent = fmtPeople(s.out);
  $("statCommute").textContent = fmtPeople(s.commute);
  $("statSleep").textContent = fmtPeople(s.atHome);

  // Activity distribution: all 15 categories accounted for, sorted
  // descending; zero categories collapse into one muted footnote.
  // Rows are built once and updated in place (width/value/order),
  // instead of innerHTML rebuild + handler rebinding every refresh.
  const entries = Object.entries(s.counts).sort((a, b) => b[1] - a[1]);
  const timeText = engine.simTime.toLocaleTimeString("zh-HK", { hour: "2-digit", minute: "2-digit", hour12: false });
  // One denominator always: whole represented population. Filtering
  // the map never changes these shares, so clicked and unclicked
  // views can never disagree. Subtitle stays short (owner 2026-12-25).
  const wan = Math.round(s.people / 10000);
  $("activityContext").textContent = {
    "zh-HK": `模擬時間 ${timeText} · 全港代表約${wan}萬人`,
    "zh-CN": `模拟时间 ${timeText} · 全港代表约${wan}万人`,
    en: `Simulated time ${timeText} · Representing about ${(s.people / 1e6).toFixed(2)}M people`,
  }[uiLang()] || `模擬時間 ${timeText} · 全港代表約${wan}萬人`;
  const barsEl = $("activityBars");
  for (const [id, n] of entries) {
    let row = activityBarRows.get(id);
    if (!row) {
      const meta = ACTIVITIES[id];
      const li = document.createElement("li");
      li.innerHTML = `<button type="button" class="bar-row" data-activity="${id}">`
        + `<span class="bar-label"><i class="bar-dot" style="background:${meta.color}"></i>${meta.label}</span>`
        + `<span class="bar-track" aria-hidden="true"><span class="bar-fill" style="display:block;background:${meta.color}"></span></span>`
        + `<span class="bar-value"><b></b><small></small></span></button>`;
      const btn = li.querySelector("button");
      btn.onclick = () => {
        const next = engine.filter === id ? null : id;
        engine.filter = next;
        for (const el of $("activityFilters").querySelectorAll("button")) el.classList.remove("on");
        const filterBtns = [...$("activityFilters").querySelectorAll("button")];
        const match = next ? filterBtns[Object.keys(ACTIVITIES).indexOf(next) + 1] : filterBtns[0];
        if (match) match.classList.add("on");
        updateStats();
      };
      row = {
        li, btn,
        fill: li.querySelector(".bar-fill"),
        pct: li.querySelector(".bar-value b"),
        est: li.querySelector(".bar-value small"),
      };
      activityBarRows.set(id, row);
    }
    if (n === 0) { row.li.remove(); continue; }
    const meta = ACTIVITIES[id];
    const pct = (n / s.agentCount) * 100;
    const estPeople = Math.round((pct / 100) * s.people); // percent x total = count, even mid progressive spawn
    const label = `${meta.label} ${pct.toFixed(1)}%，約${estPeople.toLocaleString()}人（模擬 ${n.toLocaleString()} 人）`;
    row.btn.classList.toggle("on", engine.filter === id);
    row.btn.setAttribute("aria-pressed", String(engine.filter === id));
    row.btn.setAttribute("aria-label", label);
    row.btn.title = label;
    // Bar width is the share itself: full track = 100% (owner
    // 2026-12-24). Never normalise to the largest category.
    row.fill.style.width = `${pct.toFixed(1)}%`;
    row.pct.textContent = `${pct.toFixed(1)}%`;
    row.est.textContent = estPeople >= 10000
      ? `約${Math.round(estPeople / 10000)}萬` : `約${estPeople.toLocaleString()}人`;
    barsEl.appendChild(row.li); // re-append in sorted order
  }
  // Zero-share categories are not listed anywhere (owner 2026-12-24):
  // their bars are already omitted above and their filter chips are
  // hidden by syncActivityFilterChips.
  const zeroEl = $("activityZero");
  zeroEl.hidden = true;
  zeroEl.textContent = "";

  const dmax = Math.max(...Object.values(s.district), 1);
  const list = $("districtList");
  if (!list.dataset.ready) {
    list.innerHTML = DISTRICTS.map((d) =>
      `<button type="button" data-id="${d.id}"><span><i></i>${d.name}</span><span class="dscore">0</span></button>`
    ).join("");
    for (const btn of list.querySelectorAll("button")) {
      districtBtns.set(btn.dataset.id, {
        bar: btn.querySelector("i"), score: btn.querySelector(".dscore"),
      });
      btn.onclick = () => {
        const d = DISTRICTS.find((x) => x.id === btn.dataset.id);
        state.follow = null;
        syncFollowButtons();
        $("followBanner").classList.add("hidden");
        renderer.flyToDistrict(d);
      };
    }
    list.dataset.ready = "1";
  }
  for (const d of DISTRICTS) {
    const refs = districtBtns.get(d.id);
    if (!refs) continue;
    const v = s.district[d.id] || 0;
    refs.bar.style.width = `${Math.max(8, (v / dmax) * 72)}px`;
    refs.score.textContent = `指數 ${Math.round((v / dmax) * 100)}`;
  }
  renderPulseAndMoments(s);
}

function rhythmPhase(h) {
  if (h < 5) return "深宵茶餐廳／便利店城市";
  if (h < 7) return "清晨街市、飲茶、晨運";
  if (h < 9.6) return "返學返工高峰";
  if (h < 12) return "上午辦事購物";
  if (h < 14.5) return "午膳高峰";
  if (h < 16.5) return "下午茶、放學";
  if (h < 19.6) return "放工、晚市街市";
  if (h < 22.5) return "夜市霓虹、晚飯聚會";
  return "夜生活、宵夜";
}

function renderPulseAndMoments(s) {
  const pulse = $("pulseBox");
  const moments = $("momentsBox");
  if (!pulse || !moments || !engine.agents?.length) return;
  const h = engine.simTime.getHours() + engine.simTime.getMinutes() / 60;
  const topDistrict = DISTRICTS
    .map((d) => [d.name, s.district[d.id] || 0])
    .sort((a, b) => b[1] - a[1])[0];
  const events = engine.eventsToday ? engine.eventsToday() : [];
  const liveEvent = events.find((ev) => h >= ev.start - 1.5 && h <= ev.end + 1);
  const character = {
    "中西區": "金融午膳人潮", "油尖旺": "街市夜市", "離島": "渡輪依賴",
    "觀塘": "工業商貿", "沙田": "新市鎮屋苑生活", "屯門": "新市鎮屋苑生活",
    "灣仔": "會展辦公", "深水埗": "街市小店",
  };
  const notices = engine.announcementsNow ? engine.announcementsNow() : [];
  const fest = festivalOn(engine.simTime);
  const sea = seaWeather(engine.world, engine.simTime.getMonth() + 1);
  const lively = topDistrict ? liveliness(topDistrict[0], h, engine.simTime.getDay() === 0 || engine.simTime.getDay() === 6) : null;
  pulse.innerHTML = [
    ...notices.map((n) => `<div class="live-item notice"><b>告示${n.simulated ? "（模擬）" : ""}</b><span>${escapeHtml(n.text)}</span></div>`),
    fest ? `<div class="live-item"><b>${escapeHtml(fest.label)}</b><span>${escapeHtml(fest.place)}</span></div>` : "",
    `<div class="live-item"><b>${rhythmPhase(h)}</b><span>${clockLabel(engine.simTime)}</span></div>`,
    lively ? `<div class="live-item"><b>熱鬧程度</b><span>${escapeHtml(topDistrict[0])} ${lively.label} · 約 ${lively.db} 分貝（視覺估計）· ${escapeHtml(signageCharacter(topDistrict[0], engine.simTime.getMonth() + 1, h))}</span></div>` : "",
    `<div class="live-item"><b>海況天氣</b><span>${escapeHtml(sea.waveLabel)} · 浪高約 ${sea.waveM} 米 · ${escapeHtml(sea.fogLabel)}${sea.umbrellaShare > 0.1 ? ` · 擔遮市民約 ${Math.round(sea.umbrellaShare * 100)}%` : ""}</span></div>`,
    ...nightRhythm(h).map((t) => `<div class="live-item"><b>深夜城市</b><span>${escapeHtml(t)}</span></div>`),
    topDistrict ? `<div class="live-item"><b>最熱鬧：${topDistrict[0]}</b><span>${character[topDistrict[0]] || "日常節奏"}</span></div>` : "",
    liveEvent ? `<div class="live-item"><b>${escapeHtml(liveEvent.label)}</b><span>${escapeHtml(liveEvent.venue.name)} · 預計 ${liveEvent.attendance.toLocaleString("zh-HK")} 人</span></div>` : "",
    engine.world.typhoon >= 8 ? `<div class="live-item"><b>颱風天</b><span>街道冷清，室內避風</span></div>` : "",
  ].join("");
  // City moments derived from actual agent states (simulated vignettes).
  const interesting = engine.agents.filter((a) => a.subActivity
    && ["outing", "nightlife", "exercise", "shop", "leisure"].includes(a.activity));
  const picked = [];
  const step = Math.max(1, Math.floor(interesting.length / 5));
  for (let i = 0; i < interesting.length && picked.length < 5; i += step) picked.push(interesting[i]);
  const album = cityMomentAlbum(engine.simTime, engine.world);
  const albumHtml = album.map((m) =>
    `<div class="live-item"><b>城市時刻相簿</b><span>${escapeHtml(m.label)} · ${clockLabel(engine.simTime)}（模擬時刻，可分享）</span></div>`).join("");
  moments.innerHTML = albumHtml + picked.map((a) =>
    `<div class="live-item"><b>${escapeHtml(a.district)}</b><span>${escapeHtml(a.name)} · ${escapeHtml(subActionLabel(a.subActivity, uiLang()))} · ${escapeHtml(a.place || "")}</span></div>`
  ).join("") || "暫時平靜";
}

function renderLiveList(el, items, empty) {
  if (!items?.length) {
    el.textContent = empty;
    return;
  }
  // Labels/text can come from live external APIs: always escape.
  el.innerHTML = items.map((it) => `<div class="live-item"><b>${escapeHtml(it.label)}</b><span>${escapeHtml(it.text)}</span></div>`).join("");
}

function updateApiStatus() {
  const st = getApiStatus();
  $("apiStatus").innerHTML = Object.entries(st).map(([name, v]) => {
    const cls = v.ok ? "ok" : "bad";
    return `<div><span>${escapeHtml(name)}</span><span class="${cls}">${escapeHtml(v.detail)}</span></div>`;
  }).join("") || "尚未取得數據";
}

function borderLabel(code) {
  return { 0: "正常", 1: "繁忙", 2: "非常繁忙", 4: "維修", 99: "非服務時間" }[code] || "—";
}

async function refreshSlow() {
  const weather = await fetchWeather();
  if (weather) {
    state.lastLive.weather = weather;
    $("weatherChip").textContent = `${weather.temp ?? "?"}°C · 濕度 ${weather.humidity ?? "?"}% · 雨量 ${weather.rainMax} 毫米`;
    const names = (weather.warnings || []).map((w) => w.name);
    $("warnChip").textContent = names.length ? names.join("、") : "現時無警告";
    applyLiveWorld(weather);
    // warnings already applied via applyLiveWorld setWorld (change-detected)
  }
  const aqhi = await fetchAqhi();
  if (aqhi) $("moodChip").textContent = `${moodText()} · 空氣質素健康指數 ${aqhi.avg.toFixed(1)}`;
  else $("moodChip").textContent = moodText();

  const journey = await fetchJourney();
  const news = await fetchTrafficNews();
  state.lastLive.jam = !!journey.slow;
  if (!state.manual) engine.setWorld({ jam: state.lastLive.jam });
  else if (![...state.manualEvents].some((id) => EVENTS.find((e) => e.id === id)?.jam)) {
    engine.setWorld({ jam: state.lastLive.jam });
  }
  const roadItems = journey.items.map((it) => ({
    label: JOURNEY_LABELS[it.key] || it.key,
    text: `${it.mins} 分鐘`,
  }));
  if (news[0]) roadItems.push({ label: "交通消息", text: `${news[0].slice(0, 18)}…` });
  renderLiveList($("roadLive"), roadItems, "暫未有行車數據");
  if (news[0]) $("ticker").textContent = news[0];

  const borders = await fetchBorders();
  if (borders) {
    const items = Object.entries(BORDERS).map(([code, meta]) => ({
      label: meta.name,
      text: `入境 ${borderLabel(borders[code]?.arrQueue)} / 出境 ${borderLabel(borders[code]?.depQueue)}`,
    }));
    renderLiveList($("borderLive"), items, "暫未有口岸數據");
  } else {
    $("borderLive").innerHTML = `<div class="live-item"><b>口岸數據</b><span>瀏覽器跨域限制</span></div>`;
  }

  const ae = await fetchAe();
  renderLiveList($("aeLive"), ae.slice(0, 6).map((h) => ({
    label: h.hospName,
    text: h.t45p50 || h.t3p50 || "—",
  })), "暫未有急症室數據");
  updateApiStatus();
}

async function refreshFast() {
  const mtr = await fetchMtr();
  state.lastLive.mtrDelay = !!mtr.delay;
  state.lastLive.delayedLines = mtr.delayedLines || [];
  state.lastLive.mtrItems = mtr.items || [];
  if (!state.manual) {
    engine.setWorld({ mtrDelay: state.lastLive.mtrDelay, delayedLines: state.lastLive.delayedLines });
  } else if (![...state.manualEvents].some((id) => EVENTS.find((e) => e.id === id)?.mtrDelay)) {
    engine.setWorld({ mtrDelay: state.lastLive.mtrDelay, delayedLines: state.lastLive.delayedLines });
  }
  renderLiveList($("mtrLive"), mtr.items, "暫未有港鐵數據");
  const buses = await fetchBuses();
  renderLiveList($("busLive"), buses, "暫未有巴士數據");
  const lrt = await fetchLrt();
  renderLiveList($("lrtLive"), lrt, "暫未有輕鐵數據");
  updateApiStatus();
}

async function refreshEvents() {
  const todayKey = hkDateKey();
  // LCSD listings (open data) + artists.rocks concert snapshot
  // (third-party factual fields only: name/date/venue, attributed
  // below; not open data). Either source failing keeps the other.
  const [lcsd, concerts] = await Promise.allSettled([
    fetch("data/events.json", { cache: "no-store" }).then((r) => r.json()),
    fetch("data/concerts.json", { cache: "no-store" }).then((r) => r.json()),
  ]);
  const publicEvents = lcsd.status === "fulfilled"
    ? (lcsd.value.events || []).filter(isPublicEvent) : [];
  const gigs = concerts.status === "fulfilled"
    ? (concerts.value.events || []).filter((e) => e.title && e.venue && (e.dates || []).length) : [];
  const all = [...gigs, ...publicEvents];
  if (!all.length) { $("eventLive").textContent = "暫未有活動資料"; return; }
  const today = all.filter((e) => (e.dates || []).includes(todayKey));
  const upcoming = all.filter((e) => (e.dates || []).some((d) => d >= todayKey));
  const ranked = [...(today.length ? today : upcoming)]
    .sort((a, b) => (b.capacity || 0) - (a.capacity || 0) || eventRank(b) - eventRank(a));
  const show = ranked.slice(0, 8);
  $("eventLive").innerHTML = show.map((e) => {
    const when = (e.dates || []).includes(todayKey)
      ? `今日${e.start ? ` ${e.start}` : ""}` : (e.dates?.[0] || "");
    return `<div class="live-item"><b>${escapeHtml(e.title)}</b><span>${escapeHtml(e.venue || "")} · ${escapeHtml(when)}</span></div>`;
  }).join("") + (gigs.length
    ? `<div class="live-item"><b>演出資料來源</b><span><a href="https://artists.rocks/zh/gigs/hk/" target="_blank" rel="noopener">artists.rocks</a>（名稱／日期／場地）</span></div>`
    : "");
  const live = ranked.find((e) => e.lat && e.lng && (e.dates || []).includes(todayKey));
  if (live) engine.setWorld({ liveEvent: live });
  markEventStatus(true, `${show.length} 項`);
}

function markEventStatus(ok, detail) {
  const box = $("apiStatus");
  if (!box.innerHTML.includes("康文署活動")) {
    box.innerHTML += `<div><span>康文署活動</span><span class="${ok ? "ok" : "bad"}">${escapeHtml(detail)}</span></div>`;
  }
}

let followGeneration = 0;
function syncFollowButtons() {
  const btn = $("btnUnfollow");
  const highlighted = Boolean(renderer?.highlight);
  if (btn) btn.disabled = !state.follow && !highlighted;
  $("btnClearHighlight")?.classList.toggle("hidden", !highlighted);
}
function setSearchHighlight(highlight) {
  renderer.setHighlight(highlight);
  syncFollowButtons();
}
function clearSearchHighlight() {
  renderer.clearHighlight();
  syncFollowButtons();
}
const FOLLOW_VIEW_KEY = "hkpulse-follow-view";
function followViewMode() {
  try { return localStorage.getItem(FOLLOW_VIEW_KEY) === "2d" ? "2d" : "3d"; }
  catch { return "3d"; }
}
function syncViewModeButton() {
  const btn = $("btnViewMode");
  if (!btn) return;
  const mode = followViewMode();
  $("viewModeLabel").textContent = mode.toUpperCase();
  btn.setAttribute("aria-pressed", mode === "3d" ? "true" : "false");
  btn.classList.toggle("on", mode === "3d");
}
async function followAgent(agent) {
  if (!agent) return;
  const generation = ++followGeneration;
  if (isMobile()) closePanels();
  // Single source of truth: follow + selected always move together.
  state.follow = agent;
  syncFollowButtons();
  state.selected = agent;
  state.selectedVehicle = null;
  renderer.selectedVehicle = null;
  showPerson(agent);
  $("followBanner").classList.remove("hidden");
  if (followViewMode() === "2d") {
    renderer.exitFollow();
    renderer.map.setView([agent.lat, agent.lng], Math.max(renderer.map.getZoom(), 15));
    $("followBanner").textContent = `追蹤緊 ${agent.name} · 平面地圖 · ${nowText(agent)}`;
    return;
  }
  $("followBanner").textContent = `正在載入 3D 街區 · ${agent.name}`;
  try {
    await renderer.enterFollow(agent);
    if (generation === followGeneration && state.follow === agent) {
      $("followBanner").textContent = `追蹤緊 ${agent.name} · 3D 街區 · ${nowText(agent)}`;
    }
  } catch {
    if (generation !== followGeneration || state.follow !== agent) return;
    $("followBanner").textContent = `追蹤緊 ${agent.name} · 3D 地圖載入失敗，改用平面地圖`;
    renderer.map.setView([agent.lat, agent.lng], 14);
  }
}

function favKey(agent) {
  // Population is regenerated on every load, so the numeric id is not stable.
  // Name + role + age identifies the same fictional person closely enough.
  return `${agent.name}|${agent.role}|${agent.age}`;
}

function toggleFav(agent) {
  const key = favKey(agent);
  if (state.favs.includes(key)) state.favs = state.favs.filter((k) => k !== key);
  else state.favs.push(key);
  localStorage.setItem("hkpulse-favs", JSON.stringify(state.favs));
  renderFavList();
  showPerson(agent);
}

function isFav(agent) {
  return state.favs.includes(favKey(agent));
}

function renderFavList() {
  const box = $("favList");
  const section = $("favSection");
  if (!box || !section) return;
  const agents = engine.agents.filter((a) => isFav(a));
  section.classList.toggle("hidden", agents.length === 0);
  if (!agents.length) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = agents.slice(0, 30).map((a, i) => `
    <button type="button" class="fav-item" data-fav="${i}">
      <b>${escapeHtml(a.name)}</b>
      <small>${escapeHtml(a.jobLabel || a.roleLabel)} · ${a.age} 歲 · ${escapeHtml(a.homeName)}</small>
    </button>
  `).join("");
  for (const btn of box.querySelectorAll("[data-fav]")) {
    btn.onclick = () => followAgent(agents[Number(btn.dataset.fav)]);
  }
}

function jumpTimeline(mins) {
  const next = new Date(engine.simTime);
  next.setHours(0, 0, 0, 0);
  next.setMinutes(mins);
  engine.jumpTo(next);
  $("timeSlider").value = String(mins);
}

function showDailyReport() {
  const s = engine.stats();
  const h = engine.simTime.getHours();
  const ranked = DISTRICTS.map((d) => ({ name: d.name, v: s.district[d.id] || 0 })).sort((a, b) => b.v - a.v);
  const top = ranked[0];
  const quiet = ranked[ranked.length - 1];
  const pct = (n) => `${((n / s.agentCount) * 100).toFixed(0)}%`;
  const dayPart = h < 6 ? "深夜" : h < 11 ? "早上" : h < 14 ? "中午" : h < 18 ? "下午" : h < 22 ? "晚上" : "深夜";
  const bars = Object.entries(s.counts)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id, n]) => {
      const meta = ACTIVITIES[id];
      const w = (n / s.agentCount) * 100; // full track = 100%
      return `<div class="report-bar"><span>${meta.label}</span><div><i style="width:${w}%;background:${meta.color}"></i></div><em>${pct(n)}</em></div>`;
    }).join("");

  const w = engine.world;
  const notes = [];
  if (w.typhoon >= 8) notes.push(`八號或以上風球，街上只剩 ${fmtPeople(s.out)} 人`);
  if (w.rainstorm >= 2) notes.push("暴雨警告生效，戶外活動明顯減少");
  if (w.holiday) notes.push("公眾假期，返工人數比平日少");
  if (w.mtrDelay) notes.push("港鐵延誤，通勤時間拉長");
  if (w.jam) notes.push("過海塞車，路面交通變慢");

  $("reportBox").innerHTML = `
    <div class="report">
      <b>城市日報 · ${dayPart}</b>
      <div class="report-time">${clockLabel(engine.simTime)} · ${fmtPeople(s.people)} 人</div>
      <div class="report-line"><span>最旺</span><b>${top?.name || "—"}</b></div>
      <div class="report-line"><span>最靜</span><b>${quiet?.name || "—"}</b></div>
      <div class="report-line"><span>出街</span><b>${fmtPeople(s.out)}</b></div>
      <div class="report-line"><span>喺屋企</span><b>${fmtPeople(s.atHome)}</b></div>
      ${bars}
      ${notes.length ? `<div class="report-note">${notes.map(escapeHtml).join(" · ")}</div>` : ""}
    </div>
  `;
}

function showCompare() {
  const now = engine.stats();
  if (!state.baseline) state.baseline = now;
  const row = (label, a, b) => {
    const delta = b - a;
    const pct = a ? `${delta >= 0 ? "+" : ""}${Math.round((delta / a) * 100)}%` : "—";
    return `<tr><td>${label}</td><td>${fmtPeople(a)}</td><td>${fmtPeople(b)}</td><td>${fmtPeople(delta)}（${pct}）</td></tr>`;
  };
  $("compareBox").innerHTML = `
    <table>
      <tr><th>指標</th><th>正常情況</th><th>事件模擬</th><th>變化</th></tr>
      ${row("出街", state.baseline.out, now.out)}
      ${row("通勤", state.baseline.commute, now.commute)}
      ${row("休息", state.baseline.sleep, now.sleep)}
    </table>
  `;
}

function searchAgents(query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];
  const hits = [];
  for (const a of engine.agents) {
    const band = INCOME_BANDS.find((b) => b.id === a.incomeBand);
    const hay = `${a.name}|${a.homeName}|${a.roleLabel}|${a.jobLabel || ""}|${a.jobLabelCn || ""}|${a.jobLabelEn || ""}|${a.district}|${a.place}|${a.work.name}|${band ? `${band.label}|${band.labelCn}|${band.labelEn}` : ""}|${a.incomeMonthly || ""}`.toLowerCase();
    if (hay.includes(q)) hits.push(a);
    if (hits.length >= 40) break;
  }
  // Prefer people whose name matches first, then by district.
  hits.sort((a, b) => {
    const an = a.name.toLowerCase().includes(q) ? 0 : 1;
    const bn = b.name.toLowerCase().includes(q) ? 0 : 1;
    return an - bn;
  });
  return hits.slice(0, 20);
}

// ---- Unified search: citizens, places, districts, transit routes,
// stations/stops/piers, live vehicles, events. Index is the already
// loaded registry (no extra download); input is debounced and every
// group is capped so typing stays smooth on phone.
const MODE_LABEL = { mtr: "港鐵", lrt: "輕鐵", bus: "巴士", minibus: "小巴", ferry: "渡輪", tram: "電車" };
let searchTimer = null;
const recentSearches = [];

function routeTitle(route) {
  if (route.mode === "mtr") return mtrLineName(route.name, uiLang());
  if (route.mode === "lrt") return `輕鐵 ${route.name} 線`;
  if (route.mode === "ferry" || route.mode === "tram") return route.name;
  return `${operatorLabel(route.operator)} ${route.name}`.trim();
}

function searchAll(query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];
  const groups = [];
  const score = (text) => {
    const t = String(text || "").toLowerCase();
    if (t === q) return 0;
    if (t.startsWith(q)) return 1;
    if (t.includes(q)) return 2;
    return -1;
  };
  // Transit routes / lines (route numbers exact first).
  const routes = [];
  for (const route of registry.routes) {
    const title = routeTitle(route);
    const sc = Math.min(...[route.name, title, route.longName, route.from, route.to]
      .map(score).filter((x) => x >= 0), 99);
    if (sc < 99) routes.push({ route, sc, title });
  }
  routes.sort((a, b) => a.sc - b.sc || a.title.localeCompare(b.title));
  if (routes.length) {
    groups.push({ label: "交通路線", items: routes.slice(0, 8).map(({ route, title }) => ({
      kind: "route", route, title,
      sub: `${MODE_LABEL[route.mode] || route.mode} · ${route.from} → ${route.to}`,
    })) });
  }
  // Stations / stops / piers (dedupe by name+mode).
  const stops = [];
  const seenStop = new Set();
  for (const stop of registry.stops) {
    if (score(stop.name) < 0) continue;
    const key = `${stop.mode}|${stop.name}`;
    if (seenStop.has(key)) continue;
    seenStop.add(key);
    stops.push({ stop, sc: score(stop.name) });
    if (stops.length > 400) break;
  }
  stops.sort((a, b) => a.sc - b.sc || a.stop.name.localeCompare(b.stop.name));
  if (stops.length) {
    groups.push({ label: "車站／巴士站／碼頭", items: stops.slice(0, 8).map(({ stop }) => ({
      kind: "stop", stop, title: stop.name,
      sub: MODE_LABEL[stop.mode] || stop.mode || "站點",
    })) });
  }
  // Places from the all-HK registry (named places first).
  const places = [];
  for (const place of registry.places) {
    if (!place.named && score(place.name) !== 0) continue;
    const sc = Math.min(...[place.name, place.nameEn].map(score).filter((x) => x >= 0), 99);
    if (sc < 99) places.push({ place, sc });
    if (places.length > 600) break;
  }
  places.sort((a, b) => a.sc - b.sc || (b.place.weight || 0) - (a.place.weight || 0));
  if (places.length) {
    groups.push({ label: "地點", items: places.slice(0, 8).map(({ place }) => ({
      kind: "place", place, title: place.name,
      sub: `${place.district || ""} · ${place.type || ""}`.trim(),
    })) });
  }
  // Districts.
  const districts = DISTRICTS.filter((d) => score(d.name) >= 0);
  if (districts.length) {
    groups.push({ label: "地區", items: districts.slice(0, 5).map((d) => ({
      kind: "district", district: d, title: d.name, sub: "地區",
    })) });
  }
  // Live vehicles by route label.
  const vehicles = engine.vehicles.filter((v) => !v.underground
    && score(v.routeLabel) >= 0).slice(0, 6);
  if (vehicles.length) {
    groups.push({ label: "行駛中車輛", items: vehicles.map((vehicle) => ({
      kind: "vehicle", vehicle, title: vehicle.routeLabel || operatorLabel(vehicle.operator),
      sub: `往 ${vehicle.destName || ""} · 下一站 ${vehicle.nextStopName || ""}`,
    })) });
  }
  // Citizens (existing capability retained).
  const people = searchAgents(q);
  if (people.length) {
    groups.push({ label: "模擬市民", items: people.slice(0, 8).map((agent) => ({
      kind: "person", agent, title: agent.name,
      sub: `${agent.jobLabel || agent.roleLabel} · ${agent.age} 歲 · ${agent.work?.name || agent.homeName} · ${activityLabel(agent.activity)}${agent.incomeMonthly ? ` · 月入約 ${formatHKD(agent.incomeMonthly)}（模型估計）` : ""}`,
    })) });
  }
  // Events / venues today.
  const events = (engine.eventsToday ? engine.eventsToday() : [])
    .filter((ev) => score(ev.label) >= 0 || score(ev.venue?.name) >= 0);
  if (events.length) {
    groups.push({ label: "今日活動", items: events.slice(0, 5).map((ev) => ({
      kind: "event", event: ev, title: ev.label,
      sub: `${ev.venue?.name || ""} · 約 ${Number(ev.attendance || 0).toLocaleString()} 人`,
    })) });
  }
  return groups;
}

function showInfoCard(title, meta, html) {
  state.selected = null; renderer.selected = null;
  state.selectedVehicle = null; renderer.selectedVehicle = null;
  $("personCard").className = "person";
  $("personCard").dataset.ready = "1";
  $("personCard").innerHTML = `<h3>${escapeHtml(title)}</h3><div class="who">${escapeHtml(meta)}</div>${html}
    <div class="row-btns"><button type="button" class="btnClearHighlight ghost">清除地圖標示</button></div>`;
  $("sheetName").textContent = title;
  $("sheetMeta").textContent = meta;
  $("personSheetBody").innerHTML = $("personCard").innerHTML;
  $("personSheet").querySelector(".sheet-actions")?.replaceChildren();
  lastCardAgentId = null;
  for (const root of [$("personCard"), $("personSheetBody")]) {
    root.querySelector(".btnClearHighlight")?.addEventListener("click", () => clearSearchHighlight());
    for (const btn of root.querySelectorAll("[data-vehicle-id]")) {
      btn.addEventListener("click", () => {
        const vehicle = engine.vehicleById(Number(btn.dataset.vehicleId));
        if (vehicle) { presentedCardKey = ""; showVehicle(vehicle); }
      });
    }
  }
  presentedCardKey = "";
  presentSelectionCard(`info:${title}:${Date.now()}`);
}

function openSearchResult(item) {
  closeSearch();
  if (item.kind === "person") { presentedCardKey = ""; followAgent(item.agent); return; }
  if (item.kind === "vehicle") { presentedCardKey = ""; showVehicle(item.vehicle); renderer.flyToPoint(item.vehicle.lat, item.vehicle.lng, 15); return; }
  if (item.kind === "place" || item.kind === "district") {
    const p = item.place || item.district;
    setSearchHighlight({ points: [{ lat: p.lat, lng: p.lng }] });
    renderer.flyToPoint(p.lat, p.lng, item.kind === "district" ? 13 : 16);
    const hh = engine.simTime.getHours() + engine.simTime.getMinutes() / 60;
    const restDay = engine.simTime.getDay() === 0 || engine.simTime.getDay() === 6;
    const busy = placeBusy(p.type || p.name, hh, restDay);
    const live2 = liveliness(p.district || p.name, hh, restDay);
    showInfoCard(p.name, item.kind === "district" ? "地區" : `${p.district || ""} · ${p.type || ""}`,
      `<div class="now-block"><small>位置</small><b>${escapeHtml(p.district || p.name)}${p.buildingClass ? ` · ${escapeHtml(p.buildingClass)}` : ""}</b></div>
       <div class="facts">
         <div><span>而家人氣</span><span>${escapeHtml(busy.label)}${busy.queue ? ` · 門口約 ${busy.queue} 人排隊（估計）` : ""}</span></div>
         <div><span>熱鬧程度</span><span>${escapeHtml(live2.label)} · 約 ${live2.db} 分貝（視覺估計）</span></div>
         <div><span>招牌燈光</span><span>${escapeHtml(signageCharacter(p.district || p.name, engine.simTime.getMonth() + 1, hh))}</span></div>
       </div>`);
    return;
  }
  if (item.kind === "stop") {
    const stop = item.stop;
    const serving = registry.routes.filter((r) => r.stops.some((i) => registry.stops[i]?.name === stop.name)).slice(0, 12);
    setSearchHighlight({ points: [{ lat: stop.lat, lng: stop.lng }] });
    renderer.flyToPoint(stop.lat, stop.lng, 16);
    const hh2 = engine.simTime.getHours() + engine.simTime.getMinutes() / 60;
    const rest2 = engine.simTime.getDay() === 0 || engine.simTime.getDay() === 6;
    const crowd = stationCrowding(stop.name, hh2, rest2, engine.world.mtrDelay);
    const flow = pedestrianFlow(hh2, rest2);
    const headway = serving[0]?.headwayMins || 8;
    const queue = queueLength(stop.mode === "mtr" || stop.mode === "lrt" ? "lift" : "busStop", hh2, headway);
    showInfoCard(stop.name, MODE_LABEL[stop.mode] || "站點",
      `<div class="facts">
         <div><span>月台／站內</span><span>${escapeHtml(crowd.label)}</span></div>
         <div><span>排隊估計</span><span>約 ${queue} 人（按班距同繁忙程度推算）</span></div>
         <div><span>行人天橋／隧道</span><span>${escapeHtml(flow.direction)} · 屋苑升降機約 ${flow.liftQueue} 人等候</span></div>
       </div>
       <div class="facts">${serving.map((r) => `<div><span>${escapeHtml(MODE_LABEL[r.mode] || r.mode)}</span><span>${escapeHtml(routeTitle(r))} · ${escapeHtml(r.from)} → ${escapeHtml(r.to)}${r.headwayMins ? ` · 約 ${Math.round(r.headwayMins)} 分鐘一班` : ""}</span></div>`).join("") || "<div><span>路線</span><span>暫無資料</span></div>"}</div>`);
    return;
  }
  if (item.kind === "route") {
    const route = item.route;
    engine.ensureService?.(route, { promote: true });
    const geom = engine.routeGeometry(route);
    setSearchHighlight({ path: geom.path, points: geom.stops.slice(0, 60) });
    const mid = geom.path[Math.floor(geom.path.length / 2)] || geom.stops[0];
    if (mid) renderer.flyToPoint(mid.lat, mid.lng, 12);
    const live = engine.vehicles.filter((v) => v.routeIdx === route.idx);
    showInfoCard(routeTitle(route), `${MODE_LABEL[route.mode] || route.mode} · ${route.from} → ${route.to}`,
      `<div class="facts">
        <div><span>班次</span><span>${route.headwayMins ? `約 ${Math.round(route.headwayMins)} 分鐘` : "—"}${route.first ? ` · 首班 ${escapeHtml(route.first)}` : ""}${route.last ? ` · 尾班 ${escapeHtml(route.last)}` : ""}</span></div>
        <div><span>站數</span><span>${geom.stops.length} 站</span></div>
      </div>
      <div class="now-block"><small>行駛中車輛（${live.length}）</small>
      ${live.length ? live.map((v) => `<button type="button" class="search-item" data-vehicle-id="${v.id}"><b>${escapeHtml(v.routeLabel || routeTitle(route))}${v.underground ? "（隧道內）" : ""}</b><small>下一站 ${escapeHtml(v.nextStopName || "")} · ${Math.round(v.speedKmh)} 公里／小時 · 約 ${engine.estimatedPassengers(v)}/${v.realCapacity} 人</small></button>`).join("") : "<b>暫時冇車行駛中</b>"}
      </div>`);
    return;
  }
  if (item.kind === "event") {
    const ev = item.event;
    const venue = ev.venue || {};
    if (venue.lat) {
      setSearchHighlight({ points: [{ lat: venue.lat, lng: venue.lng }] });
      renderer.flyToPoint(venue.lat, venue.lng, 15);
    }
    showInfoCard(ev.label, venue.name || "活動",
      `<div class="facts"><div><span>場地</span><span>${escapeHtml(venue.name || "")}</span></div>
       <div><span>預計人數</span><span>約 ${Number(ev.attendance || 0).toLocaleString()} 人${venue.capacity ? ` / 容量 ${Number(venue.capacity).toLocaleString()}` : ""}</span></div></div>`);
  }
}

function renderSearchResults(query) {
  const box = $("searchResults");
  if (!query.trim()) {
    const suggestions = [...recentSearches.slice(0, 4), "296C", "荃灣綫", "三家村", "淘大商場", "深水埗"];
    box.innerHTML = `<p class="hint">搜尋市民、地點、地區、港鐵／巴士／小巴／渡輪路線、車站碼頭、車輛同活動。</p>`
      + suggestions.map((s) => `<button type="button" class="search-item" data-suggest="${escapeHtml(s)}"><b>${escapeHtml(s)}</b></button>`).join("");
    for (const btn of box.querySelectorAll("[data-suggest]")) {
      btn.onclick = () => { $("searchInput").value = btn.dataset.suggest; renderSearchResults(btn.dataset.suggest); };
    }
    return;
  }
  const groups = searchAll(query);
  if (!groups.length) {
    box.innerHTML = `<p class="hint">搵唔到相符結果，試下路線編號、地點名或者市民名。</p>`;
    return;
  }
  const flat = [];
  box.innerHTML = groups.map((group) => `<div class="search-group">${escapeHtml(group.label)}</div>`
    + group.items.map((item) => {
      const i = flat.push(item) - 1;
      return `<button type="button" class="search-item" data-hit="${i}"><b>${escapeHtml(item.title)}</b><small>${escapeHtml(item.sub || "")}</small></button>`;
    }).join("")).join("");
  for (const btn of box.querySelectorAll("[data-hit]")) {
    btn.onclick = () => {
      const q = query.trim();
      if (q && !recentSearches.includes(q)) recentSearches.unshift(q);
      openSearchResult(flat[Number(btn.dataset.hit)]);
    };
  }
}

function openSearch() {
  loadDeferredOpenData(); // full registry for search, fire-and-forget
  $("searchSheet").classList.add("open");
  $("searchInput").value = "";
  renderSearchResults("");
  setTimeout(() => $("searchInput").focus(), 60);
}

function closeSearch() {
  $("searchSheet").classList.remove("open");
}


function openAbout() {
  $("aboutSheet").classList.add("open");
}

function closeAbout() {
  $("aboutSheet").classList.remove("open");
}

function applyPreset(name) {
  state.manualEvents.clear();
  if (name === "rain") ["rainB", "mtr", "jam"].forEach((id) => state.manualEvents.add(id));
  if (name === "nye") ["holiday", "fireworks"].forEach((id) => state.manualEvents.add(id));
  if (name === "cny") state.manualEvents.add("holiday");
  if (name === "easter") state.manualEvents.add("holiday");
  if (name === "typhoon") ["t8", "mtr"].forEach((id) => state.manualEvents.add(id));
  if (name === "wfh") state.manualEvents.add("holiday");
  applyManualWorld();
}

function simNews() {
  const h = engine.simTime.getHours();
  if (engine.world.rainstorm >= 2) return "模擬消息：暴雨下戶外活動減少，商場人流增加。";
  if (engine.world.typhoon >= 8) return "模擬消息：八號風球生效，大量市民留喺室內。";
  if (h >= 7 && h < 9) return "模擬消息：早高峰開始，住宅區人流湧向鐵路站。";
  if (h >= 18 && h < 19) return "模擬消息：中環同九龍灣放工人潮增加。";
  if (h >= 20) return "模擬消息：晚間商場同海旁仍然有人流。";
  return "";
}

function toggleSound() {
  // Ambient sound, off by default, fully generated (no recordings):
  // filtered noise for traffic/rain murmur + occasional tram bell.
  state.soundOn = !state.soundOn;
  $("btnSound").classList.toggle("on", state.soundOn);
  if (!state.soundOn && state.audio) {
    clearInterval(state.audioTimer);
    state.audio.close();
    state.audio = null;
    return;
  }
  const ctx = new AudioContext();
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = buffer;
  noise.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = engine.world.rainstorm >= 1 ? 1400 : 420;
  const gain = ctx.createGain();
  gain.gain.value = 0.02;
  noise.connect(filter).connect(gain).connect(ctx.destination);
  noise.start();
  const bell = () => {
    if (!state.soundOn) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 1568;
    g.gain.setValueAtTime(0.035, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.7);
    osc.connect(g).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.75);
  };
  state.audioTimer = setInterval(bell, 14000);
  state.audio = ctx;
}

// Draggable bottom sheets (phone): drag the handle / panel top edge to
// snap between peek / half / full; dragging down past peek closes.
// The handle zone is separate from the map, so gestures never fight
// map pan/zoom, and panel content scrolls internally.
function bindSheetDrag() {
  const makeDraggable = (el, { onClose, snaps } = {}) => {
    if (!el) return;
    let startY = null;
    let startH = 0;
    const handleZone = (e) => {
      const rect = el.getBoundingClientRect();
      return e.clientY - rect.top < 48;
    };
    el.addEventListener("pointerdown", (e) => {
      if (window.innerWidth >= 700) return;
      if (!handleZone(e)) return;
      if (e.target.closest("button, input, a, label")) return;
      startY = e.clientY;
      startH = el.getBoundingClientRect().height;
      el.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (startY === null) return;
      const h = Math.max(120, Math.min(window.innerHeight * 0.92, startH + (startY - e.clientY)));
      el.style.height = `${h}px`;
      el.style.transition = "none";
    });
    const finish = (e) => {
      if (startY === null) return;
      const dy = e.clientY - startY;
      startY = null;
      el.style.transition = "";
      el.style.height = "";
      const vh = window.innerHeight;
      const h = el.getBoundingClientRect().height;
      if (dy > 90 && h < vh * 0.42) { onClose?.(); return; }
      el.classList.remove(...snaps);
      const ratios = snaps.map((c) => ({ c, r: { "snap-peek": 0.34, "snap-half": 0.58, "snap-full": 0.88 }[c] || 0.58 }));
      ratios.sort((a, b) => Math.abs(a.r * vh - h) - Math.abs(b.r * vh - h));
      el.classList.add(ratios[0].c);
    };
    el.addEventListener("pointerup", finish);
    el.addEventListener("pointercancel", finish);
  };
  makeDraggable($("leftPanel"), { onClose: closePanels, snaps: ["snap-peek", "snap-half", "snap-full"] });
  makeDraggable($("rightPanel"), { onClose: closePanels, snaps: ["snap-peek", "snap-half", "snap-full"] });
  makeDraggable($("personSheet"), {
    onClose: () => {
      $("personSheet").classList.remove("open", "expanded");
      $("app").classList.remove("sheet-open");
    },
    snaps: ["snap-peek", "snap-half", "snap-full"],
  });
}


/* ---------- reliability UI: onboarding, install, error log ---------- */

let deferredInstallPrompt = null;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
});
window.addEventListener("appinstalled", () => { deferredInstallPrompt = null; });

function showOnboarding() {
  document.getElementById("onboarding")?.remove();
  const lang = uiLang();
  let step = 0;
  const labels = {
    "zh-HK": { next: "下一步", done: "開始睇", skip: "跳過", of: (a, b) => `第 ${a} / ${b} 步` },
    "zh-CN": { next: "下一步", done: "开始看", skip: "跳过", of: (a, b) => `第 ${a} / ${b} 步` },
    en: { next: "Next", done: "Start exploring", skip: "Skip", of: (a, b) => `Step ${a} of ${b}` },
  }[lang] || { next: "下一步", done: "開始睇", skip: "跳過", of: (a, b) => `第 ${a} / ${b} 步` };
  const overlay = document.createElement("div");
  overlay.id = "onboarding";
  overlay.className = "onboarding";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  const render = () => {
    const text = onboardingStepText(step, lang);
    overlay.innerHTML = `
      <div class="onboarding-card">
        <p class="onboarding-step">${labels.of(step + 1, 3)}</p>
        <h2>${escapeHtml(text.title)}</h2>
        <p>${escapeHtml(text.body)}</p>
        <div class="row-btns">
          <button type="button" id="onboardingNext">${step === 2 ? labels.done : labels.next}</button>
          <button type="button" id="onboardingSkip" class="ghost">${labels.skip}</button>
        </div>
      </div>`;
    overlay.querySelector("#onboardingNext").onclick = () => {
      if (step < 2) { step += 1; render(); overlay.querySelector("#onboardingNext").focus(); }
      else finish();
    };
    overlay.querySelector("#onboardingSkip").onclick = finish;
  };
  const finish = () => {
    markOnboardingDone(localStorage);
    overlay.remove();
  };
  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Escape") finish();
  });
  document.body.appendChild(overlay);
  render();
  overlay.querySelector("#onboardingNext")?.focus();
}

function maybeShowOnboarding() {
  if (shouldShowOnboarding(localStorage)) showOnboarding();
}

async function offerInstall() {
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches
    || navigator.standalone === true;
  let dismissed = false;
  try { dismissed = localStorage.getItem(INSTALL_DISMISSED_KEY) === "1"; } catch { /* ignore */ }
  const ios = isIosSafari(navigator.userAgent);
  if (!shouldOfferInstall({
    standalone, dismissed, hasPrompt: Boolean(deferredInstallPrompt), iosSafari: ios,
  })) {
    return standalone ? "installed" : "unavailable";
  }
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice.catch(() => null);
    deferredInstallPrompt = null;
    if (choice?.outcome !== "accepted") {
      try { localStorage.setItem(INSTALL_DISMISSED_KEY, "1"); } catch { /* ignore */ }
    }
    return choice?.outcome || "dismissed";
  }
  // iOS Safari has no install prompt API: show the manual steps.
  const lang = uiLang();
  const note = document.getElementById("installNote");
  if (note) {
    note.textContent = `${INSTALL_TEXT.title[lang] || INSTALL_TEXT.title["zh-HK"]}：${INSTALL_TEXT.ios[lang] || INSTALL_TEXT.ios["zh-HK"]}`;
    note.hidden = false;
  }
  return "ios-instructions";
}

function renderErrorLog() {
  const box = document.getElementById("errorLogBox");
  if (!box) return;
  const log = readErrorLog(localStorage);
  const lang = uiLang();
  const empty = {
    "zh-HK": "暫時冇錯誤紀錄。紀錄只存喺呢部裝置，唔會自動傳送。",
    "zh-CN": "暂时没有错误记录。记录只存在这部装置，不会自动传送。",
    en: "No errors recorded. The log stays on this device and is never sent automatically.",
  }[lang];
  box.innerHTML = log.length
    ? `<pre class="error-log">${escapeHtml(formatErrorLog(log))}</pre>
       <div class="row-btns">
         <button type="button" id="errorLogCopy">複製錯誤紀錄</button>
         <a class="btn ghost correction-link" href="${errorIssueDraft(log, APP_VERSION)}" target="_blank" rel="noopener">開 GitHub 草稿</a>
         <button type="button" id="errorLogClear" class="ghost">清除</button>
       </div>`
    : `<p class="hint">${escapeHtml(empty)}</p>`;
  box.querySelector("#errorLogCopy")?.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(formatErrorLog(log)); } catch { /* clipboard blocked */ }
  });
  box.querySelector("#errorLogClear")?.addEventListener("click", () => {
    clearErrorLog(localStorage);
    renderErrorLog();
  });
}


// FAQ + seeded demo links in the about sheet, in the UI language.
function renderFaqAndDemos() {
  const lang = uiLang();
  const titles = {
    "zh-HK": ["常見問題", "示範情境"],
    "zh-CN": ["常见问题", "示范情景"],
    en: ["Frequently asked questions", "Demo scenarios"],
  }[lang];
  const faqTitle = document.getElementById("faqTitle");
  if (faqTitle) faqTitle.textContent = titles[0];
  const demoTitle = document.getElementById("demoTitle");
  if (demoTitle) demoTitle.textContent = titles[1];
  const faqBox = document.getElementById("faqBox");
  if (faqBox) {
    faqBox.innerHTML = faqText(lang).map((item) =>
      `<details><summary>${escapeHtml(item.q)}</summary><p>${escapeHtml(item.a)}</p></details>`).join("");
  }
  const demoBox = document.getElementById("demoBox");
  if (demoBox) {
    demoBox.innerHTML = DEMO_SCENARIOS.map((demo) =>
      `<a href="${escapeHtml(demoScenarioUrl(demo, location.origin + location.pathname))}">${escapeHtml(demo.label[lang] || demo.label["zh-HK"])}</a>`).join("");
  }
}

function bindUi() {
  renderLegend();
  renderFilters();
  renderEvents();
  $("togHeat").onchange = (e) => { renderer.showHeat = e.target.checked; renderer.updateHeat(); };
  const qSel = $("qualitySelect");
  const applyCitizenCount = (value) => {
    armHugeCitizenCount(value);
    localStorage.setItem("hkpulse-quality", String(value));
    sessionStorage.removeItem("hkpulse-auto-tier");
    saveResumeState();
    window.location.reload();
  };
  if (qSel) {
    const current = qualitySetting();
    if (current !== "auto" && ![...qSel.options].some((o) => o.value === current)) {
      const opt = document.createElement("option");
      opt.value = current;
      opt.textContent = `${Number(current).toLocaleString()} 自訂`;
      qSel.appendChild(opt);
    }
    qSel.value = current;
    qSel.addEventListener("change", () => applyCitizenCount(qSel.value));
  }
  const qCustom = $("qualityCustom");
  const qCustomWarn = $("qualityCustomWarn");
  if (qCustom) {
    const current = validCitizenCount(qualitySetting());
    if (current) qCustom.value = String(current);
    const syncWarn = () => { if (qCustomWarn) qCustomWarn.textContent = citizenCountWarning(Number(qCustom.value)); };
    qCustom.addEventListener("input", syncWarn); syncWarn();
    $("qualityCustomApply")?.addEventListener("click", () => {
      const n = validCitizenCount(qCustom.value);
      if (!n) { if (qCustomWarn) qCustomWarn.textContent = "請輸入最少 3,000 嘅整數，唔設上限。"; qCustom.focus(); return; }
      if (n > 50000 && !window.confirm(citizenCountWarning(n) + "\n確定套用？")) return;
      applyCitizenCount(n);
    });
  }
  $("togRain").onchange = (e) => { renderer.showRain = e.target.checked; };
  $("togFlow").onchange = (e) => { renderer.showFlowLines = e.target.checked; };
  $("togTraffic").onchange = (e) => renderer.setLayer("vehicles", e.target.checked);
  $("togPeople").onchange = (e) => renderer.setLayer("people", e.target.checked);
  $("togLabels").onchange = (e) => renderer.setLayer("labels", e.target.checked);
  const syncLayers = () => {
    const L = renderer.layers;
    $("togPeople").checked = L.people; $("togTraffic").checked = L.vehicles;
    $("togLabels").checked = L.labels; $("togMtr").checked = L.rail;
    document.querySelectorAll("#layerMenu [data-layer]").forEach((c) => { c.checked = L[c.dataset.layer]; });
  };
  document.querySelectorAll("#layerMenu [data-layer]").forEach((c) => {
    c.onchange = () => renderer.setLayer(c.dataset.layer, c.checked);
  });
  document.addEventListener("hkpulse-layers", () => {
    syncLayers();
    if (!renderer.layers.vehicles && state.selectedVehicle) {
      state.selectedVehicle = null; renderer.selectedVehicle = null; showPerson(null);
    }
    if (!renderer.layers.people && state.selected) {
      state.selected = null; renderer.selected = null; showPerson(null);
    }
    renderer.draw();
  });
  syncLayers();
  $("btnLayers").onclick = (e) => {
    const menu = $("layerMenu"); const open = menu.classList.toggle("hidden") === false;
    e.currentTarget.setAttribute("aria-expanded", String(open));
  };
  document.addEventListener("click", (e) => {
    if (!$("layerMenu").classList.contains("hidden")
      && !e.target.closest("#layerMenu,#btnLayers")) {
      $("layerMenu").classList.add("hidden");
      $("btnLayers").setAttribute("aria-expanded", "false");
    }
  });
  $("togBalance").onchange = (e) => { renderer.balanceMode = e.target.checked; };
  $("togMtr").onchange = (e) => renderer.setLayer("rail", e.target.checked);

  for (const btn of document.querySelectorAll(".speed [data-speed]")) {
    btn.addEventListener("click", () => {
      engine.setSpeed(Number(btn.dataset.speed));
      engine.paused = false;
      $("btnPause").textContent = "暫停";
      for (const b of document.querySelectorAll(".speed [data-speed]")) b.classList.remove("on");
      btn.classList.add("on");
    });
  }
  $("btnPause").onclick = () => {
    engine.paused = !engine.paused;
    $("btnPause").textContent = engine.paused ? "繼續" : "暫停";
  };
  $("btnNow").onclick = () => {
    engine.syncToNow();
    engine.setSpeed(1);
    engine.paused = false;
    $("btnPause").textContent = "暫停";
    clearEvents();
    for (const b of document.querySelectorAll(".speed [data-speed]")) b.classList.toggle("on", b.dataset.speed === "1");
  };
  $("btnViewMode").onclick = () => {
    const next = followViewMode() === "3d" ? "2d" : "3d";
    try { localStorage.setItem(FOLLOW_VIEW_KEY, next); } catch { /* private mode */ }
    syncViewModeButton();
    if (state.follow) followAgent(state.follow);
  };
  syncViewModeButton();
  $("btnFollow").onclick = () => {
    if (state.cinema) {
      clearInterval(state.cinema);
      state.cinema = null;
      $("btnCinema").classList.remove("on");
    }
    const current = state.follow || state.selected;
    let next = engine.randomAgent();
    for (let i = 0; i < 8 && current && next === current; i += 1) next = engine.randomAgent();
    followAgent(next);
  };
  $("timeSlider").oninput = (e) => jumpTimeline(Number(e.target.value));
  $("timeSlider").onchange = (e) => jumpTimeline(Number(e.target.value));
  $("btnReport").onclick = showDailyReport;
  $("btnCompare").onclick = () => {
    if (!state.baseline) state.baseline = engine.stats();
    showCompare();
  };
  $("btnCinema").onclick = () => {
    if (state.cinema) {
      clearInterval(state.cinema);
      state.cinema = null;
      $("btnCinema").classList.remove("on");
      return;
    }
    $("btnCinema").classList.add("on");
    state.cinema = setInterval(() => {
      const agent = engine.randomAgent();
      followAgent(agent);
    }, 8000);
  };
  $("btnSound").onclick = toggleSound;
  for (const btn of document.querySelectorAll("[data-preset]")) {
    btn.onclick = () => applyPreset(btn.dataset.preset);
  }
  for (const id of ["crowdSlider", "delaySlider", "rainSlider"]) {
    $(id).oninput = () => {
      $(`${id}Val`).textContent = $(id).value;
      if (state.manualEvents.size) applyManualWorld();
    };
  }
  const now = engine.simTime;
  $("timeSlider").value = String(now.getHours() * 60 + now.getMinutes());
  $("btnClearHighlight").onclick = () => clearSearchHighlight();
  $("btnUnfollow").onclick = () => {
    followGeneration += 1;
    state.follow = null;
    clearSearchHighlight();
    $("followBanner").classList.add("hidden");
    renderer.exitFollow();
  };
  syncFollowButtons();
  $("btnClearEvent").onclick = clearEvents;
  $("btnLeft").onclick = () => togglePanel("left");
  $("btnRight").onclick = () => togglePanel("right");
  $("scrim").onclick = () => closePanels();
  for (const btn of document.querySelectorAll(".panel-close")) {
    btn.onclick = () => closePanels();
  }

  // Passive touch tracking for immediate tap feedback: the pulse and
  // selection ring paint on the tap itself; the card content fills
  // on the next frame so the tap never waits on card building.
  let tapDown = null;
  const stage = $("stage");
  stage.addEventListener("pointerdown", (event) => {
    tapDown = { x: event.clientX, y: event.clientY, at: performance.now() };
  }, { passive: true });
  stage.addEventListener("pointerup", (event) => {
    if (!tapDown) return;
    const moved = Math.hypot(event.clientX - tapDown.x, event.clientY - tapDown.y);
    const held = performance.now() - tapDown.at;
    tapDown = null;
    if (moved > 10 || held > 350) return;
    stage.classList.remove("tap-pulse");
    stage.style.setProperty("--tap-x", `${event.clientX}px`);
    stage.style.setProperty("--tap-y", `${event.clientY}px`);
    // Restart the CSS pulse animation without layout work.
    void stage.offsetWidth;
    stage.classList.add("tap-pulse");
  }, { passive: true });

  renderer.onMapClick((lat, lng, pt) => {
    if (isMobile()) closePanels();
    const coarse = window.matchMedia?.("(pointer: coarse)").matches;
    // Constant finger-sized pixel radius at every zoom, measured
    // against the drawn markers' screen positions. No degree floor:
    // at street zoom that floor spanned hundreds of metres.
    let vehicle = null;
    let agent = null;
    let dVehicle = Infinity;
    let dAgent = Infinity;
    if (pt && renderer.hitTestScreen) {
      const hit = renderer.hitTestScreen(pt.x, pt.y, coarse ? 44 : 32, coarse ? 40 : 28);
      agent = hit.agent; dAgent = hit.agentPx;
      vehicle = hit.vehicle; dVehicle = hit.vehiclePx * 0.8;
    } else {
      const px = renderer.degreesPerPixel ? renderer.degreesPerPixel() : 0.0001;
      vehicle = renderer.layers.vehicles
        ? engine.findNearestVehicle(lat, lng, px * (coarse ? 40 : 28)) : null;
      agent = renderer.layers.people
        ? engine.findNearest(lat, lng, px * (coarse ? 44 : 32)) : null;
      dVehicle = vehicle ? Math.hypot(vehicle.lat - lat, vehicle.lng - lng) * 0.8 : Infinity;
      dAgent = agent ? Math.hypot(agent.lat - lat, agent.lng - lng) : Infinity;
    }
    // A fresh tap always re-presents the card, even for the same
    // citizen/vehicle whose card was closed earlier.
    presentedCardKey = "";
    if (vehicle && dVehicle <= dAgent) {
      renderer.selectedVehicle = vehicle;
      renderer.selected = null;
      renderer.draw();
      requestAnimationFrame(() => showVehicle(vehicle));
      return;
    }
    state.selectedVehicle = null;
    renderer.selectedVehicle = null;
    renderer.selected = agent;
    renderer.draw();
    requestAnimationFrame(() => {
      showPerson(agent);
      if (agent && state.follow) {
        state.follow = agent;
        renderer.enterFollow(agent, false);
      }
    });
  });

  window.addEventListener("keydown", (e) => {
    const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)
      || document.activeElement?.isContentEditable;
    if (e.key === "Escape") {
      closeSearch();
      closeAbout();
      return;
    }
    if (typing) return;
    if (e.code === "Space" && document.activeElement?.tagName !== "BUTTON") {
      e.preventDefault();
      $("btnPause").click();
    }
    if (e.key === "f") $("btnFollow").click();
    if (e.key === "/") {
      e.preventDefault();
      openSearch();
    }
    if (e.key === "?") { openAbout(); renderErrorLog(); }
    if (e.key === "[") togglePanel("left");
    if (e.key === "]") togglePanel("right");
  });
  $("sheetClose").onclick = () => {
    $("personSheet").classList.remove("open");
    $("personSheet").classList.remove("expanded");
    $("app").classList.remove("sheet-open");
  };
  $("sheetHandle").onclick = () => $("personSheet").classList.toggle("expanded");
  $("btnSearch").onclick = openSearch;
  $("searchClose").onclick = closeSearch;
  $("searchInput").oninput = (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderSearchResults(e.target.value), 120);
  };
  $("searchInput").onkeydown = (e) => {
    if (e.key === "Escape") closeSearch();
    if (e.key === "Enter") {
      const first = $("searchResults").querySelector("[data-hit]");
      if (first) first.click();
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const items = [...$("searchResults").querySelectorAll("[data-hit], [data-suggest]")];
      if (!items.length) return;
      const idx = items.indexOf(document.activeElement);
      const next = e.key === "ArrowDown" ? Math.min(items.length - 1, idx + 1) : Math.max(0, idx - 1);
      items[next].focus();
    }
  };
  $("btnAbout").onclick = () => { openAbout(); renderErrorLog(); renderFaqAndDemos(); };
  $("btnReplayIntro")?.addEventListener("click", () => { closeAbout(); showOnboarding(); });
  $("btnInstall")?.addEventListener("click", () => { offerInstall(); });
  $("aboutClose").onclick = closeAbout;
  $("aboutSheet").onclick = (e) => {
    if (e.target === $("aboutSheet")) closeAbout();
  };
  $("searchSheet").onclick = (e) => {
    if (e.target === $("searchSheet")) closeSearch();
  };
  let appResizeQueued = false;
  let lastAppWinW = window.innerWidth;
  let lastAppWinH = window.innerHeight;
  window.addEventListener("resize", () => {
    // Debounced to one rAF; small height-only changes (Safari URL
    // bar) are ignored so gestures are never interrupted by layout.
    if (appResizeQueued) return;
    appResizeQueued = true;
    requestAnimationFrame(() => {
      appResizeQueued = false;
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w === lastAppWinW && Math.abs(h - lastAppWinH) < 90) return;
      lastAppWinW = w;
      lastAppWinH = h;
      if (w >= 1280) closePanels();
      // Rotating/resizing must not lose the selected card; force a
      // re-render into whichever copy (sheet/panel) is now visible.
      if (state.selected) {
        presentedCardKey = "";
        state.selected._cardKey = "";
        showPerson(state.selected);
      } else if (state.selectedVehicle) {
        presentedCardKey = "";
        state.selectedVehicle._cardKey = "";
        showVehicle(state.selectedVehicle);
      }
      renderer?.resize?.(true);
    });
  });
  bindSheetDrag();
}

let last = performance.now();
const frameGovernor = new FrameGovernor();
let lastFrameWorkMs = 0;
const loopErrorAt = {};
function loopStage(name, fn) {
  // One stage throwing (draw, tick, stats...) must never kill the
  // render loop: the old loop scheduled the next rAF only at the
  // very end, so a single exception froze the canvas/map forever
  // while independent timers kept running.
  try { fn(); } catch (err) {
    const nowMs = performance.now();
    if (nowMs - (loopErrorAt[name] || 0) > 60000) {
      loopErrorAt[name] = nowMs;
      captureClientError(err);
    }
    if (name === "draw" && renderer) {
      renderer.framePressure = 3; // degrade decor/stride, keep painting
      renderer.unfreezeOverlay?.();
      renderer.gesturing = false;
    }
  }
}
function loop(now) {
  // Schedule the next frame FIRST: whatever happens below, the
  // render loop survives.
  requestAnimationFrame(loop);
  const workStart = performance.now();
  const rawFrameMs = now - last;
  const cap = window.__hkpulseFpsCap || 0; // battery saver (app9)
  if (cap && now - (window.__hkpulseLastFrame || 0) < 1000 / cap) return;
  window.__hkpulseLastFrame = now;
  const dt = Math.min(0.05, rawFrameMs / 1000);
  last = now;
  // Global frame governor: real frame interval (uncapped) + last
  // frame's main-thread work drive one shared pressure level for
  // tick, draw, background generation and panel refresh.
  frameGovernor.sample(rawFrameMs, lastFrameWorkMs);
  const targetAgents = engine.targetAgentCount || engine.agents.length;
  const background = engine.agents.length < targetAgents;
  const budgets = frameGovernor.budgets({
    agents: engine.agents.length, targetAgents,
    speed: engine.speed, background, device: device(),
  });
  state.frameBudgets = budgets;
  engine.setFramePressure(budgets.level);
  renderer.setFramePressure(budgets.level, {
    background, targetAgents, speed: engine.speed,
  });
  loopStage("quality", () => renderer.sampleFrame(Math.min(0.5, rawFrameMs / 1000)));
  state._tickAcc = (state._tickAcc || 0) + dt;
  if (now - (state._lastTickAt || 0) >= budgets.tickMs
    && !(renderer.gesturing && device() !== "desktop")) {
    state._lastTickAt = now;
    const tickDt = Math.min(0.1, state._tickAcc);
    state._tickAcc = 0;
    loopStage("tick", () => engine.tick(tickDt, budgets));
  }
  const simMinute = Math.floor(engine.simTime.getTime() / 60000);
  if (simMinute !== state._basemapMinute) {
    state._basemapMinute = simMinute;
    loopStage("basemap", () => renderer.setBasemapForHour(
      engine.simTime.getHours() + engine.simTime.getMinutes() / 60));
  }
  if (renderer.redrawDue(now, budgets.drawMs)) {
    loopStage("draw", () => renderer.draw(dt));
  }
  if (state.follow) loopStage("follow", () => renderer.follow(state.follow));
  state.heatTick += dt;
  state.uiTick += dt;
  state.statsTick = (state.statsTick || 0) + dt;
  const fast = engine.speed >= 600 ? 4 : engine.speed > 20 ? 2 : 1;
  // Clock text is cheap and always current, even under pressure.
  if (now - (state._lastClockAt || 0) > 250) {
    state._lastClockAt = now;
    loopStage("clock", () => {
      $("clockChip").textContent = `${formatClock(engine.simTime)}${engine.speed > 1 ? ` · ${engine.speed}x` : ""}`;
    });
  }
  const frameSpent = () => performance.now() - workStart;
  if (state.heatTick * 1000 > budgets.heatMs * fast && frameSpent() < 10) {
    loopStage("heat", () => renderer.updateHeat());
    state.heatTick = 0;
  }
  if (state.uiTick > (isPhone() ? 1 : 0.5) * fast && frameSpent() < 12) {
    loopStage("ui", () => {
      $("moodChip").textContent = moodText();
      const news = simNews();
      if (news) $("ticker").textContent = news;
      if (state.selected) showPerson(state.selected);
      if (state.selectedVehicle) showVehicle(state.selectedVehicle);
      if (state.follow) {
        $("followBanner").textContent = `追蹤緊 ${state.follow.name} · ${renderer.follow3d ? "3D 街區" : "平面地圖"} · ${nowText(state.follow)}`;
      }
      renderer.followed = state.follow;
      engine.priorityAgentIds = renderer.priorityAgentIds();
      engine.priorityVehicleId = state.selectedVehicle?.id || null;
    });
    state.uiTick = 0;
  }
  if (now - (state._lastStatsAt || 0) > budgets.statsMs * fast
    && frameSpent() < 12) {
    state._lastStatsAt = now;
    loopStage("stats", () => updateStats());
  }
  loopStage("monitor", () => monitorAutoQuality(now));
  lastFrameWorkMs = performance.now() - workStart;
}
const LOAD_STAGES = {
  data: ["載入地圖、道路同公開數據", "载入地图、道路和公开数据", "Loading map, roads and open data"],
  create: ["生成首批市民（住邊、做咩工）", "生成首批市民（住哪、做什么工作）", "Creating first citizens (homes and jobs)"],
  households: ["組成住戶同家人關係", "组成住户和家人关系", "Forming households and families"],
  vehicles: ["按班次安排巴士、港鐵同渡輪", "按班次安排巴士、地铁和渡轮", "Scheduling buses, MTR and ferries"],
  plan: ["安排首批市民今日行程", "安排首批市民今日行程", "Planning first citizens' day"],
  interactive: ["地圖可以用，背景繼續生成市民", "地图可用，后台继续生成市民", "Map ready; citizens continue in background"],
  "background-create": ["背景生成其餘市民", "后台生成其余市民", "Creating remaining citizens in background"],
  "background-households": ["背景組成其餘住戶", "后台组成其余住户", "Forming remaining households"],
  "background-plan": ["背景安排其餘市民行程", "后台安排其余市民行程", "Planning remaining citizens' day"],
  places: ["背景補齊其餘地點資料", "后台补齐其余地点资料", "Loading remaining places in background"],
  ui: ["準備介面", "准备界面", "Preparing interface"],
  done: ["載入完成", "载入完成", "Ready"],
  meanwhile: ["期間可以照用張地圖", "期间可以照用地图", "You can use the map meanwhile"],
};
function loadStageText(stage, done, total) {
  const lang = uiLang?.() || "zh-HK";
  const row = LOAD_STAGES[stage] || LOAD_STAGES.data;
  const label = lang === "en" ? row[2] : lang === "zh-CN" ? row[1] : row[0];
  const detail = total ? `${done.toLocaleString()} / ${total.toLocaleString()}` : "";
  return { label, detail };
}
function setBgProgress(frac, stage, done, total) {
  const box = $("bgProgress"); if (!box) return;
  const pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
  const { label, detail } = loadStageText(stage, done, total);
  box.hidden = false;
  $("bgProgressText").textContent = label;
  $("bgProgressPct").textContent = `${pct}%`;
  $("bgProgressBar").style.width = `${pct}%`;
  const meanwhile = loadStageText("meanwhile").label;
  $("bgProgressDetail").textContent = detail ? `${detail} · ${meanwhile}` : meanwhile;
  if (stage === "done") setTimeout(() => { box.hidden = true; }, 2500);
}
function setLoadingProgress(pct, text, stage, done, total) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  $("loadingBar").style.width = `${clamped}%`;
  $("loadingPct").textContent = `${clamped}%`;
  $("loadingProgress").setAttribute("aria-valuenow", String(clamped));
  if (stage) {
    const { label, detail } = loadStageText(stage, done, total);
    $("loadingText").textContent = detail ? `${label}（${detail}）…` : `${label}…`;
  } else if (text) $("loadingText").textContent = text;
}

function nextPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

const QUALITY_TIERS = [3000, 4000, 5000, 6000, 8000, 10000, 12000, 15000, 20000];
const MIN_CITIZENS = 3000; // custom counts: minimum 3,000, no maximum
// Counts above this can saturate the main thread while background
// spawning (tick/render/stats all scale with agents present), so a
// stored huge count must never trap every later visit in the same
// freeze. An explicit apply arms exactly one attempt for the reload
// it triggers; an unarmed stored huge count (including one saved by
// an older version, e.g. 7,000,000) recovers to the device tier.
const HUGE_CITIZENS = 200000;
const HUGE_ARMED_KEY = "hkpulse-huge-count-armed";
const HUGE_PENDING_KEY = "hkpulse-huge-count-pending";
function validCitizenCount(v) {
  const n = Math.floor(Number(v));
  return Number.isSafeInteger(n) && n >= MIN_CITIZENS ? n : null;
}
function armHugeCitizenCount(value) {
  const n = validCitizenCount(value);
  try {
    if (n && n > HUGE_CITIZENS) sessionStorage.setItem(HUGE_ARMED_KEY, String(n));
    else sessionStorage.removeItem(HUGE_ARMED_KEY);
  } catch { /* private mode: boot recovery still protects reopening */ }
}
function recoverHugeCitizenCount(requested) {
  const n = validCitizenCount(requested);
  if (!n || n <= HUGE_CITIZENS) {
    try { localStorage.removeItem(HUGE_PENDING_KEY); } catch { /* ignore */ }
    return { count: requested, recovered: null };
  }
  let armed = false;
  try {
    armed = sessionStorage.getItem(HUGE_ARMED_KEY) === String(n);
    if (armed) sessionStorage.removeItem(HUGE_ARMED_KEY);
  } catch { /* ignore */ }
  if (armed) {
    try { localStorage.setItem(HUGE_PENDING_KEY, String(n)); } catch { /* ignore */ }
    return { count: n, recovered: null };
  }
  try {
    localStorage.setItem("hkpulse-quality", "auto");
    localStorage.removeItem(HUGE_PENDING_KEY);
  } catch { /* ignore */ }
  let lowEnd = false;
  try { lowEnd = localStorage.getItem("hkpulse-lowend") === "1"; } catch { /* ignore */ }
  return { count: lowEnd ? MIN_CITIZENS : autoTier(), recovered: n };
}
function citizenCountWarning(n) {
  if (!validCitizenCount(n)) return "最少 3,000 位，唔設上限。";
  if (n > 100000) return `⚠ ${n.toLocaleString()} 位市民會用好多記憶體同電量，載入可能好耐，低階裝置可能當機。`;
  if (n > 50000) return `⚠ ${n.toLocaleString()} 位市民效能需求好高，可能明顯卡頓 同耗電。`;
  if (n > 20000) return `⚠ ${n.toLocaleString()} 位市民多過預設最高檔，載入同耗電會增加。`;
  return `每位約代表 ${Math.max(1, Math.round(7530000 / n)).toLocaleString()} 人。`;
}
function qualitySetting() {
  return localStorage.getItem("hkpulse-quality") || "auto";
}
function autoTier() {
  const stored = Number(sessionStorage.getItem("hkpulse-auto-tier"));
  if (QUALITY_TIERS.includes(stored)) {
    return isPhone() ? Math.min(stored, 5000)
      : isTablet() ? Math.min(stored, 8000) : stored;
  }
  const cores = navigator.hardwareConcurrency || 4;
  // Phone default 4,000 citizens (each represents ~1,883 people;
  // the legend and calibration panel state the ratio). 6,000 still
  // lagged on iPhone 17 Safari; manual tier choice is respected.
  // Phone fewer by default for fast entry; desktop more (owner
  // 2026-12-25 approved all loading-speed options).
  if (isPhone()) return 3000;
  if (isTablet()) return 5000;
  if (cores <= 4) return 8000;
  return 12000;
}
function agentCountForQuality() {
  const q = qualitySetting();
  if (q !== "auto") return validCitizenCount(q) ?? autoTier(); // manual/custom count respected, min 3,000, no max
  try {
    if (localStorage.getItem("hkpulse-lowend") === "1") return 3000;
  } catch { /* ignore */ }
  return autoTier();
}
// Auto quality: sustained low FPS steps down, sustained high FPS on
// desktop steps up once; cooldown + session persistence = hysteresis,
// no oscillation. Manual choice disables auto adjustment.
// Save view state before any user-consented reload so the city comes
// back where the user left it. Never reload without consent.
function saveResumeState() {
  try {
    const p = new URLSearchParams();
    if (engine?.seedValue != null) p.set("seed", String(engine.seedValue));
    if (engine?.simTime) p.set("t", engine.simTime.toISOString());
    const c = renderer?.map?.getCenter?.();
    if (c) { p.set("lat", c.lat.toFixed(5)); p.set("lng", c.lng.toFixed(5)); p.set("z", String(renderer.getZoom())); }
    if (state.selected) p.set("sel", String(state.selected.id));
    if (state.follow) p.set("follow", String(state.follow.id));
    sessionStorage.setItem("hkpulse-resume", p.toString());
  } catch { /* ignore */ }
}
window.__hkpulseSaveResume = saveResumeState;
let qFrames = 0; let fpsSince = performance.now(); let fpsCooldownUntil = 0; let qualityPromptShown = false;
function monitorAutoQuality(now) {
  if (qualitySetting() !== "auto") return;
  qFrames += 1;
  if (now - fpsSince < 5000 || now < fpsCooldownUntil) return;
  const fps = qFrames / ((now - fpsSince) / 1000);
  qFrames = 0; fpsSince = now;
  const tier = autoTier();
  const idx = QUALITY_TIERS.indexOf(tier);
  // Never reload on our own: a surprise reload while viewing loses
  // the user's place. Renderer adaptive quality already degrades
  // in place; offer a lower citizen tier as a choice instead.
  if (fps < 20 && idx > 0 && (renderer?.qualityLevel || 0) >= 2 && !qualityPromptShown) {
    qualityPromptShown = true;
    const toast = document.createElement("button");
    toast.type = "button"; toast.className = "update-toast"; toast.id = "qualityToast";
    toast.textContent = "畫面有啲慢，撳呢度減少市民數量再載入";
    toast.onclick = () => {
      sessionStorage.setItem("hkpulse-auto-tier", String(QUALITY_TIERS[idx - 1]));
      saveResumeState();
      window.location.reload();
    };
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 20000);
  }
  fpsCooldownUntil = now + 30000;
}

async function boot() {
  try {
    // Weighted stages: map/roads 35%, citizen generation 50%, UI 15%.
    // Progress only moves when a stage really advances, and the final
    // 100% is shown briefly before the overlay fades out.
    setLoadingProgress(0, "正在載入香港地圖、道路同公開數據…");
    await nextPaint();
    let landP = 0; let roadsP = 0; let odP = 0;
    const paintMapStage = () => setLoadingProgress(
      landP * 10 + roadsP * 12 + odP * 13, null, "data",
      Math.round((landP + roadsP + odP) / 3 * 100), 100);
    await Promise.all([
      loadLand().then(() => { landP = 1; paintMapStage(); }),
      loadRoads((f) => { roadsP = f; paintMapStage(); }),
      // Core open data (spawn-ready); unnamed buildings merge in background.
      loadOpenData((f, phase) => {
        if (phase === "core") { odP = f; paintMapStage(); }
        else if (phase === "deferred") setBgProgress(f, f >= 1 ? "done" : "places", Math.round(f*3), 3);
      }),
    ]);
    const od = transitStats();
    if (od.places || od.routes) {
      console.info(`[HKPulseLive] open data: ${od.places} places, ${od.routes} routes, ${od.stops} stops`);
    }
    window.__hkpulseAudit = () => engine?.audit();
    // Share links carry any custom count (>=3,000, no max), but must
    // not force a huge tier onto a phone/tablet that did not choose it.
    const shareCount = validCitizenCount(shareParams.tier);
    const shareTier = shareCount
      ? (isPhone() ? Math.min(shareCount, 5000)
        : isTablet() ? Math.min(shareCount, 8000)
          : Math.min(shareCount, HUGE_CITIZENS)) : null;
    const bootCount = shareTier != null
      ? { count: shareTier, recovered: null }
      : recoverHugeCitizenCount(agentCountForQuality());
    state.recoveredHugeCount = bootCount.recovered;
    engine = new PulseEngine({ deferSpawn: true, mobilePerf: device() !== "desktop",
      firstBatch: isPhone() ? 600 : isTablet() ? 900 : 2000,
      agentCount: bootCount.count,
      seed: shareParams.seed ?? undefined });
    // Map first: basemap tiles load/show while citizens generate;
    // overlay shrinks to a corner card instead of covering the city.
    try {
      renderer = new PulseRenderer(engine);
      $("loadingOverlay").classList.add("map-visible");
    } catch (e) { console.warn("early map", e); renderer = null; }
    const total = engine.spawnCount();
    setLoadingProgress(35, null, "create", 0, total);
    await nextPaint();
    // Progressive: first citizen batch renders and the city becomes
    // interactive; remaining citizens grow in the background with
    // honest progress in the ticker until the full tier is present.
    let interactiveResolve;
    const interactive = new Promise((resolve) => { interactiveResolve = resolve; });
    const spawnDone = engine.spawnChunked((frac, stage, done) => {
      const pct = 35 + frac * 50;
      if ($("loadingOverlay").classList.contains("hidden")) {
        if (frac < 1) setBgProgress(frac, stage, done, total);
      } else {
        setLoadingProgress(pct, null, stage, done, total);
      }
    }, () => {
      // Snapshot the entry distribution from the representative first
      // batch before background batches can move it.
      try { state.spawnStatsSnapshot = engine.stats(); } catch { /* live fallback */ }
      interactiveResolve();
    });
    await Promise.race([interactive, spawnDone]);
    setLoadingProgress(85, null, "ui");
    await nextPaint();
    if (!renderer) renderer = new PulseRenderer(engine);
    bindUi();
    try { initApp9({ engine: () => engine, renderer: () => renderer, lang: () => uiLang?.() || "zh-HK" }); } catch (e) { console.warn("app9", e); }
    // initApp9 inserts the today bar into the grid, shrinking the
    // stage: resync canvas + Leaflet size once.
    renderer.resize(true);
    // Panel buttons work before the chunk arrives: first tap loads it.
    for (const id of ["btnMore", "btnExplore", "btnShare", "btnSettings"]) {
      $(id)?.addEventListener("click", () => { loadPanels().catch(() => {}); }, { once: true });
    }
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1200));
    // Phone: panels chunk waits for background spawn to finish --
    // parsing ~150KB of panel JS while citizens are still spawning
    // was part of the laggy first seconds. Tap-to-load still works.
    if (isPhone() || total > 20000) {
      // Large desktop counts get the phone treatment: panel JS
      // parsing must not compete with background generation.
      spawnDone.then(() => idle(() => { loadPanels().catch(() => {}); }, { timeout: 8000 })).catch(() => {});
      if (total > 20000) setTimeout(() => { loadPanels().catch(() => {}); }, 20000);
    } else {
      idle(() => { loadPanels().catch(() => {}); }, { timeout: 6000 });
    }
    // Shareable link: restore time, view, selection/follow, scenario.
    if (shareParams.time) {
      const when = new Date(shareParams.time);
      if (!Number.isNaN(when.getTime())) engine.jumpTo(when);
    }
    if (shareParams.lat != null && shareParams.lng != null) {
      renderer.map.setView([shareParams.lat, shareParams.lng], shareParams.zoom || 13);
    }
    if (shareParams.sel != null) {
      const agent = engine.agents.find((a) => a.id === shareParams.sel);
      if (agent) showPerson(agent);
    }
    if (shareParams.follow != null) {
      const agent = engine.agents.find((a) => a.id === shareParams.follow);
      if (agent) followAgent(agent);
    }
    if (shareParams.scenario) {
      const sc = shareParams.scenario;
      if (sc.includes("八號")) applyScenario("t8");
      else if (sc.includes("停駛")) applyScenario("mtr", { line: sc.replace("停駛", "") });
      else if (sc.includes("封閉")) applyScenario("tunnel", { tunnel: sc.replace("封閉", "") });
      else if (sc.includes("啟德")) applyScenario("kaitak");
      else if (sc.includes("紅館")) applyScenario("coliseum");
    }
    renderFavList();
    updateStats();
    // Live API panels are not needed for first paint; on phone/iPad
    // they competed with background spawn for CPU/network at entry.
    const startLive = () => { refreshSlow(); refreshFast(); refreshEvents(); };
    if (device() === "desktop" && total <= 20000) startLive();
    else if (total > 20000) {
      // Live ETA/weather DOM work waits out the heaviest background
      // generation seconds (or spawn completion, whichever first).
      let liveStarted = false;
      const startOnce = () => { if (!liveStarted) { liveStarted = true; startLive(); } };
      spawnDone.then(startOnce).catch(startOnce);
      setTimeout(startOnce, 8000);
    } else spawnDone.then(() => idle(startLive, { timeout: 6000 })).catch(startLive);
    // Independent wall-clock stats timer: even if rAF is throttled,
    // paused by gestures, or the tab was backgrounded, visible panel
    // numbers stay live; returning to the tab refreshes immediately.
    setInterval(() => {
      if (document.hidden) return;
      const budgets = state.frameBudgets;
      if (budgets && budgets.level >= 3) return; // map first under severe pressure
      if (performance.now() - (state._lastStatsAt || 0) < (budgets?.statsMs || 5000)) return;
      state._lastStatsAt = performance.now();
      updateStats();
    }, 5000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) updateStats(); });
    window.addEventListener("focus", () => updateStats());
    setInterval(() => { if ((state.frameBudgets?.level || 0) < 3) refreshSlow(); }, 90000);
    setInterval(() => { if ((state.frameBudgets?.level || 0) < 3) refreshFast(); }, 25000);
    $("clockChip").textContent = formatClock(hkNow());
    setLoadingProgress(100, "載入完成");
    await new Promise((resolve) => setTimeout(resolve, 150));
    $("loadingOverlay").classList.add("hidden");
    requestAnimationFrame(loop);
    if (state.recoveredHugeCount) {
      const lang = uiLang?.() || "zh-HK";
      const n = state.recoveredHugeCount.toLocaleString();
      const toast = document.createElement("button");
      toast.type = "button"; toast.className = "update-toast"; toast.id = "hugeCountRecoveryToast";
      toast.textContent = lang === "en"
        ? `Recovered from ${n} citizens to the device tier so the city can move again`
        : lang === "zh-CN"
          ? `已由 ${n} 位市民恢复至装置档位，城市可以再次运作`
          : `已由 ${n} 位市民回復至裝置檔位，城市可以再次郁動`;
      toast.onclick = () => toast.remove();
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), 20000);
    }
    // First-use intro only; returning users are never blocked.
    setTimeout(maybeShowOnboarding, isPhone() ? 4000 : 600); // phone: after first-seconds spawn
    if (engine.agents.length < total) setBgProgress(engine.agents.length / total, "background-create", engine.agents.length, total);
    spawnDone.then(() => {
      try { localStorage.removeItem(HUGE_PENDING_KEY); } catch { /* ignore */ }
      state.statsBlendFrom = state.spawnStatsSnapshot; state.statsBlendAt = Date.now();
      state.spawnStatsSnapshot = null; // resume live 5s, blended over 30s
      setBgProgress(1, "done", engine.agents.length, total);
      $("ticker").textContent = `載入完成：${engine.agents.length.toLocaleString()} 位模擬市民。`;
      updateStats();
    }).catch(() => {});
  } catch (err) {
    console.error("HK Pulse Live failed to load", err);
    $("loadingText").textContent = "載入失敗，請檢查網絡後再試。";
    const retry = $("loadingRetry");
    retry.hidden = false;
    retry.addEventListener("click", () => window.location.reload(), { once: true });
  }
}

boot();
