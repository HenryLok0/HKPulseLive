/* Reliability pack: privacy-preserving local error log, first-use
 * onboarding state, share cards, accessibility colour checks,
 * community-correction issue drafts and install-prompt logic.
 *
 * Privacy contract for the error log (also documented in README):
 * stored ONLY in this browser's localStorage, never sent anywhere.
 * Each entry holds exactly: error message (truncated, emails and
 * URL query strings stripped), top stack lines, coarse device class
 * (phone/tablet/desktop + browser family, never the full user-agent
 * string), app version, simulated time and page path without query.
 * No analytics, no trackers, no personal data, no email address.
 * The user can view, copy, clear, or turn an entry into a GitHub
 * issue draft that they review before submitting. */

export const APP_VERSION = "20261226r";
export const ERROR_LOG_KEY = "hkpulse-errors";
export const ERROR_LOG_MAX = 20;
export const ONBOARDING_KEY = "hkpulse-onboarded";
export const INSTALL_DISMISSED_KEY = "hkpulse-install-dismissed";
export const REPO_URL = "https://github.com/HenryLok0/HKPulseLive";
export const SITE_URL = "https://hkpulselive.henrylok.me/";

const LANGS = ["zh-HK", "zh-CN", "en"];
/* First visit follows the browser language list; a manual switch is
 * stored in localStorage and always wins over the browser setting.
 * The auto-detected language itself is never stored, so changing the
 * browser language later still takes effect until the user picks one. */
export function detectBrowserLang(languages) {
  for (const raw of languages || []) {
    const tag = String(raw || "").toLowerCase();
    if (tag === "en" || tag.startsWith("en-")) return "en";
    if (tag === "zh" || tag.startsWith("zh-")) {
      if (tag.includes("hans") || /-(cn|sg|my)(-|$)/.test(tag)) return "zh-CN";
      return "zh-HK"; // zh-Hant / zh-HK / zh-TW / zh-MO / bare zh
    }
  }
  return "zh-HK";
}
export function uiLang() {
  try {
    const session = globalThis.__hkpulseLang;
    if (LANGS.includes(session)) return session;
    const stored = localStorage.getItem("hkpulse-lang");
    if (LANGS.includes(stored)) return stored;
  } catch { /* storage unavailable: fall through to browser language */ }
  const nav = globalThis.navigator;
  return detectBrowserLang(nav?.languages?.length ? nav.languages : [nav?.language]);
}
const pick = (entry, lang) => entry[lang] || entry["zh-HK"];

/* ---------------- error log (local only) ---------------- */

export function sanitiseErrorText(text) {
  return String(text ?? "")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email removed]")
    .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/g, "$1")
    .slice(0, 300);
}

export function deviceClass(userAgent = "", width = 0) {
  const ua = String(userAgent);
  const form = width && width < 700 ? "phone" : width && width < 1100 ? "tablet" : "desktop";
  const browser = /Edg\//.test(ua) ? "Edge"
    : /CriOS|Chrome\//.test(ua) ? "Chrome"
      : /FxiOS|Firefox\//.test(ua) ? "Firefox"
        : /Safari\//.test(ua) ? "Safari" : "other";
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS"
    : /Android/.test(ua) ? "Android"
      : /Mac OS X/.test(ua) ? "macOS"
        : /Windows/.test(ua) ? "Windows" : "other";
  return `${form}/${os}/${browser}`;
}

// Build one log entry with a fixed field whitelist. Anything not in
// this list (cookies, storage contents, exact location, identity)
// can never enter the log.
export function makeErrorEntry(error, context = {}) {
  const stack = sanitiseErrorText(error?.stack || "")
    .split("\n").slice(0, 3).join("\n");
  return {
    message: sanitiseErrorText(error?.message || error || "unknown error"),
    stack,
    device: deviceClass(context.userAgent, context.width),
    appVersion: String(context.appVersion || "unknown").slice(0, 24),
    simTime: context.simTime ? new Date(context.simTime).toISOString() : null,
    path: String(context.path || "/").split(/[?#]/)[0].slice(0, 80),
    at: new Date(context.at || Date.now()).toISOString(),
  };
}

export function readErrorLog(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(ERROR_LOG_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.slice(0, ERROR_LOG_MAX) : [];
  } catch { return []; }
}

export function appendErrorLog(storage, entry) {
  const log = readErrorLog(storage);
  log.unshift(entry);
  const trimmed = log.slice(0, ERROR_LOG_MAX);
  try { storage.setItem(ERROR_LOG_KEY, JSON.stringify(trimmed)); } catch { /* full/blocked */ }
  return trimmed;
}

export function clearErrorLog(storage) {
  try { storage.removeItem(ERROR_LOG_KEY); } catch { /* ignore */ }
}

export function formatErrorLog(log) {
  if (!log.length) return "";
  return log.map((entry) => [
    `[${entry.at}] ${entry.message}`,
    `device: ${entry.device} · app: ${entry.appVersion} · sim: ${entry.simTime || "-"} · path: ${entry.path}`,
    entry.stack,
  ].filter(Boolean).join("\n")).join("\n\n");
}

/* ---------------- GitHub issue drafts (user-reviewed) ---------------- */

export function issueDraftUrl({ title, body }) {
  const params = new URLSearchParams({
    title: String(title || "").slice(0, 160),
    body: String(body || "").slice(0, 6000),
  });
  return `${REPO_URL}/issues/new?${params.toString()}`;
}

// One-tap correction draft from a place / route / citizen card. The
// link only pre-fills GitHub's form; nothing is submitted until the
// user reviews and presses submit there. No email is involved.
export function correctionDraft(context = {}) {
  const lines = [
    "## 回報唔夾",
    "",
    `- 類型：${context.kind || "place"}`,
    `- 名稱：${context.name || ""}`,
    `- 編號：${context.id || ""}`,
    `- 模擬時間：${context.simTime || ""}`,
    `- 版本：${context.appVersion || ""}`,
    "",
    "## 邊度唔啱？",
    "",
    "（請喺度寫低你見到嘅問題，提交前可以改）",
  ];
  return issueDraftUrl({
    title: `[回報] ${context.name || context.kind || "HKPulseLive"}`,
    body: lines.join("\n"),
  });
}

export function errorIssueDraft(log, appVersion) {
  return issueDraftUrl({
    title: "[錯誤紀錄] HKPulseLive",
    body: [
      "## 錯誤紀錄（由用戶主動貼上）",
      "",
      `版本：${appVersion || ""}`,
      "",
      "```",
      formatErrorLog(log).slice(0, 4000),
      "```",
    ].join("\n"),
  });
}

/* ---------------- first-use onboarding ---------------- */

export const ONBOARDING_STEPS = [
  {
    title: { "zh-HK": "撳一位市民", "zh-CN": "点一位市民", en: "Tap a citizen" },
    body: {
      "zh-HK": "地圖上每一粒光點都係一位虛構模擬市民。撳佢，睇佢而家做緊咩、住邊、屋企人係邊個。",
      "zh-CN": "地图上每一粒光点都是一位虚构模拟市民。点他，看他现在在做什么、住哪里、家人是谁。",
      en: "Every dot on the map is a fictional simulated citizen. Tap one to see what they are doing, where they live and who their household is.",
    },
  },
  {
    title: { "zh-HK": "追蹤一架車", "zh-CN": "追踪一辆车", en: "Follow a vehicle" },
    body: {
      "zh-HK": "撳巴士、港鐵或者渡輪，睇路線、下一站同擠迫程度；追蹤市民仲可以入 3D 街區跟住佢行。",
      "zh-CN": "点巴士、地铁或渡轮，看路线、下一站和拥挤程度；追踪市民还可以进入 3D 街区跟着他走。",
      en: "Tap a bus, train or ferry for its route, next stop and crowding. Following a citizen opens a 3D street view that walks with them.",
    },
  },
  {
    title: { "zh-HK": "搜尋地點同路線", "zh-CN": "搜索地点和路线", en: "Search places and routes" },
    body: {
      "zh-HK": "用搜尋打屋苑、車站或者巴士路線號碼（例如 296C），即刻飛去嗰度。呢個介紹之後可以喺「點樣運作？」重睇。",
      "zh-CN": "用搜索输入屋苑、车站或巴士路线号码（例如 296C），立刻飞到那里。这个介绍之后可以在「如何运作？」重看。",
      en: "Search an estate, station or bus route number (for example 296C) to fly straight there. You can replay this intro from the help panel.",
    },
  },
];

export function onboardingStepText(index, lang = uiLang()) {
  const step = ONBOARDING_STEPS[index];
  if (!step) return null;
  return { title: pick(step.title, lang), body: pick(step.body, lang) };
}

export function shouldShowOnboarding(storage) {
  try { return storage.getItem(ONBOARDING_KEY) !== "1"; } catch { return false; }
}

export function markOnboardingDone(storage) {
  try { storage.setItem(ONBOARDING_KEY, "1"); } catch { /* ignore */ }
}

/* ---------------- install prompt ---------------- */

export function isIosSafari(userAgent = "") {
  const ua = String(userAgent);
  return /iPhone|iPad|iPod/.test(ua) && /Safari\//.test(ua)
    && !/CriOS|FxiOS|EdgiOS/.test(ua);
}

export function shouldOfferInstall({ standalone = false, dismissed = false,
  hasPrompt = false, iosSafari = false } = {}) {
  if (standalone || dismissed) return false;
  return Boolean(hasPrompt || iosSafari);
}

export const INSTALL_TEXT = {
  title: { "zh-HK": "加入主畫面", "zh-CN": "加入主屏幕", en: "Add to home screen" },
  ios: {
    "zh-HK": "喺 Safari 撳「分享」→「加入主畫面」，就可以全屏開啟，離線都睇到基本畫面。",
    "zh-CN": "在 Safari 点「分享」→「加入主屏幕」，就可以全屏打开，离线也能看基本画面。",
    en: "In Safari, tap Share then Add to Home Screen for a full-screen app that also opens offline.",
  },
  prompt: {
    "zh-HK": "安裝做應用程式，全屏開啟，離線都睇到基本畫面。",
    "zh-CN": "安装为应用程序，全屏打开，离线也能看基本画面。",
    en: "Install as an app for a full-screen view that also opens offline.",
  },
};

/* ---------------- share cards ---------------- */

// Draw a share card onto a 2D context. Pure canvas calls so a stub
// context can smoke-test it in Node. Contains only simulated data,
// the site URL and the simulated date/time — no personal data.
export function drawShareCard(g, options = {}) {
  const width = options.width || 1200;
  const height = options.height || 630;
  const kind = options.kind === "citizen" ? "citizen" : "city";
  const grad = g.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, "#0b1220");
  grad.addColorStop(1, kind === "citizen" ? "#3b1454" : "#164e63");
  g.fillStyle = grad;
  g.fillRect(0, 0, width, height);
  if (options.background) {
    try { g.drawImage(options.background, 0, 0, width, height); } catch { /* optional */ }
  }
  g.fillStyle = "rgba(2,6,23,0.78)";
  g.fillRect(0, height - 230, width, 230);
  g.fillStyle = "#f8fafc";
  g.font = "bold 54px system-ui, sans-serif";
  g.fillText(kind === "citizen" ? "市民故事 · HK Pulse Live" : "城市時刻 · HK Pulse Live", 48, 92);
  g.font = "30px system-ui, sans-serif";
  g.fillStyle = "#bae6fd";
  g.fillText(String(options.when || ""), 48, 140);
  g.fillStyle = "#e2e8f0";
  g.font = "bold 40px system-ui, sans-serif";
  g.fillText(String(options.headline || "").slice(0, 42), 48, height - 150);
  g.font = "28px system-ui, sans-serif";
  const lines = (options.lines || []).slice(0, 3);
  lines.forEach((line, i) => {
    g.fillText(String(line).slice(0, 52), 48, height - 100 + i * 40);
  });
  g.font = "22px system-ui, sans-serif";
  g.fillStyle = "#94a3b8";
  const siteHost = SITE_URL.replace("https://", "");
  g.fillText(`模擬市民 · 非真人追蹤 · ${siteHost}`, 48, height - 24);
  return { width, height, kind };
}

/* ---------------- accessibility colour checks ---------------- */

export function hexToRgb(hex) {
  const value = String(hex).replace("#", "");
  const full = value.length === 3
    ? value.split("").map((c) => c + c).join("") : value;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
}

export function contrastRatio(foreground, background) {
  const luminance = (hex) => {
    const [r, g, b] = hexToRgb(hex).map((c) => (
      c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// Colour-vision-deficiency simulation matrices (Machado-style,
// severity 1.0) for deuteranopia / protanopia / tritanopia.
const CVD_MATRICES = {
  deuteranopia: [[0.367, 0.861, -0.228], [0.280, 0.673, 0.047], [-0.012, 0.043, 0.969]],
  protanopia: [[0.152, 1.053, -0.205], [0.115, 0.786, 0.099], [-0.004, -0.048, 1.052]],
  tritanopia: [[1.256, -0.077, -0.179], [-0.078, 0.931, 0.148], [0.005, 0.691, 0.304]],
};

export function simulateCvd(hex, type) {
  const matrix = CVD_MATRICES[type];
  if (!matrix) return hexToRgb(hex);
  const rgb = hexToRgb(hex);
  return matrix.map((row) => Math.max(0, Math.min(1,
    row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2])));
}

// Smallest pairwise colour distance in a palette under one CVD type.
// Activity colours also carry text labels in the legend and bars, so
// colour is never the only channel; this guards the palette itself.
export function minPaletteDistance(colours, type) {
  const simulated = colours.map((hex) => simulateCvd(hex, type));
  let min = Infinity;
  for (let i = 0; i < simulated.length; i += 1) {
    for (let j = i + 1; j < simulated.length; j += 1) {
      const d = Math.hypot(
        simulated[i][0] - simulated[j][0],
        simulated[i][1] - simulated[j][1],
        simulated[i][2] - simulated[j][2]);
      if (d < min) min = d;
    }
  }
  return min;
}

/* ---------- Demo scenario links + FAQ (public readiness) ---------- */
// Seeded share links: seed + simulated time (+ view, + scenario) reopen
// the same fictional city moment. Times are Hong Kong time (+08:00).
// 2026-12-24 is a Thursday; the Christmas festival window in
// details.js runs 20-26 December, so the festival-night link lands in
// it. The typhoon link uses the existing what-if scenario parameter
// (sc), which is labelled in-app as a simulation, not a real alert.
export const DEMO_SCENARIOS = [
  { id: "rushHour", seed: 20261224, time: "2026-12-24T08:30:00+08:00",
    lat: 22.3193, lng: 114.1694, zoom: 12,
    label: { "zh-HK": "朝早繁忙時間", "zh-CN": "早高峰", en: "Morning rush hour" } },
  { id: "typhoon", seed: 20261224, time: "2026-12-24T14:00:00+08:00",
    lat: 22.3193, lng: 114.1694, zoom: 11, scenario: "八號風球",
    label: { "zh-HK": "八號風球（模擬）", "zh-CN": "八号风球（模拟）", en: "Typhoon Signal No. 8 (simulated)" } },
  { id: "festivalNight", seed: 20261224, time: "2026-12-24T20:30:00+08:00",
    lat: 22.2936, lng: 114.1694, zoom: 13,
    label: { "zh-HK": "節日夜晚", "zh-CN": "节日夜晚", en: "Festival night" } },
  { id: "deepNight", seed: 20261224, time: "2026-12-24T03:00:00+08:00",
    lat: 22.3193, lng: 114.1694, zoom: 12,
    label: { "zh-HK": "深夜城市", "zh-CN": "深夜城市", en: "Deep night" } },
  { id: "morningMarket", seed: 20261224, time: "2026-12-24T07:30:00+08:00",
    lat: 22.3289, lng: 114.1622, zoom: 14,
    label: { "zh-HK": "朝早街市", "zh-CN": "早上街市", en: "Morning market" } },
];

export function demoScenarioUrl(demo, base = SITE_URL) {
  const params = new URLSearchParams({
    seed: String(demo.seed), t: demo.time,
    lat: String(demo.lat), lng: String(demo.lng), z: String(demo.zoom),
  });
  if (demo.scenario) params.set("sc", demo.scenario);
  return `${base}?${params.toString()}`;
}

export const FAQ_ITEMS = [
  { q: { "zh-HK": "市民係咪真人？", "zh-CN": "市民是真人吗？", en: "Are the citizens real people?" },
    a: { "zh-HK": "唔係。地圖上每一粒光點都係虛構嘅模擬市民，唔會追蹤任何真人；姓名、屋企同行程都係按香港人口結構同公開數據生成。",
         "zh-CN": "不是。地图上每一点都是虚构的模拟市民，不会追踪任何真人；姓名、家庭和行程按香港人口结构与公开数据生成。",
         en: "No. Every dot is a fictional simulated citizen. Nobody real is tracked; names, households and trips are generated from Hong Kong population structure and open data." } },
  { q: { "zh-HK": "數據來源係邊度？", "zh-CN": "数据来源是哪里？", en: "Where does the data come from?" },
    a: { "zh-HK": "天氣同警告來自香港天文台；路線、站點同班次來自運輸署 DATA.GOV.HK GTFS、港鐵同巴士小巴營辦商公開數據；地點同建築物來自 OpenStreetMap 同政府公開數據；人口同職業結構參考人口普查。模擬數字係估算，唔係即時實數。",
         "zh-CN": "天气与警告来自香港天文台；路线、站点与班次来自运输署 DATA.GOV.HK GTFS、港铁与巴士小巴营办商公开数据；地点与建筑物来自 OpenStreetMap 与政府公开数据；人口与职业结构参考人口普查。模拟数字为估算，不是实时实数。",
         en: "Weather and warnings come from the Hong Kong Observatory; routes, stops and headways from Transport Department DATA.GOV.HK GTFS, MTR and bus/minibus operator open data; places and buildings from OpenStreetMap and government open data; population and occupation structure from the census. Simulated figures are estimates, not live counts." } },
  { q: { "zh-HK": "點解車輛數量同街上見到嘅唔完全一樣？", "zh-CN": "为什么车辆数量与街上看到的不完全一样？", en: "Why don't vehicle counts match the street exactly?" },
    a: { "zh-HK": "巴士、小巴、港鐵、輕鐵同渡輪按真實班次同路線行，繁忙時間約有七千幾架公共交通車輛行駛中；但個別車輛位置係按班次模擬，唔係每架車嘅即時 GPS。私家車同的士數量亦係按牌照同出行比例估算。",
         "zh-CN": "巴士、小巴、港铁、轻铁与渡轮按真实班次与路线行驶，繁忙时间约有七千多辆公共交通车辆行驶中；但个别车辆位置按班次模拟，不是每辆车的实时 GPS。私家车与的士数量亦按牌照与出行比例估算。",
         en: "Buses, minibuses, MTR, Light Rail and ferries run to real headways on real routes — roughly 7,300 public-transport vehicles are in service at peak — but each vehicle's position is simulated from the timetable, not live GPS. Private cars and taxis are estimated from licensing and trip-share data." } },
  { q: { "zh-HK": "見到唔夾點回報？", "zh-CN": "看到不符怎样回报？", en: "How do I report something wrong?" },
    a: { "zh-HK": "撳市民卡或者車輛卡上面嘅「回報唔夾」，會開一份 GitHub 問題草稿，預填地點／路線、模擬時間同版本；你檢查完先提交，唔會自動傳送任何嘢。",
         "zh-CN": "点市民卡或车辆卡上的「回报不符」，会打开一份 GitHub 问题草稿，预填地点／路线、模拟时间与版本；你检查后才提交，不会自动传送任何东西。",
         en: "Tap the report link on a citizen or vehicle card. It opens a prefilled GitHub issue draft with the place/route, simulated time and app version; you review it before submitting. Nothing is sent automatically." } },
  { q: { "zh-HK": "私隱點保障？", "zh-CN": "隐私如何保障？", en: "How is privacy protected?" },
    a: { "zh-HK": "冇分析工具、冇追蹤器、冇帳戶。錯誤紀錄只存喺你部裝置（錯誤訊息、裝置類型、版本、模擬時間），唔會自動傳送；分享連結同分享卡只有虛構市民同城市數字，冇個人資料。",
         "zh-CN": "没有分析工具、没有追踪器、没有帐户。错误纪录只存在你的装置（错误讯息、装置类型、版本、模拟时间），不会自动传送；分享链接与分享卡只有虚构市民与城市数字，没有个人资料。",
         en: "No analytics, no trackers, no accounts. The error log stays on your device (error message, device class, app version, simulated time) and is never sent automatically; share links and cards contain only fictional citizens and city figures, no personal data." } },
];

export function faqText(lang = uiLang()) {
  return FAQ_ITEMS.map((item) => ({ q: pick(item.q, lang), a: pick(item.a, lang) }));
}
