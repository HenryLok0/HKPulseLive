/* HKPulseLive live-data plus layer.
 *
 * Real open APIs only, no keys, everything fail-soft: a failed fetch
 * returns empty data plus a Cantonese note, never throws to the caller.
 * Anything that is not measured live is labelled 模擬 / 估計 / 模型 in
 * its label and note — simulated values are never dressed up as real.
 *
 * Exports:
 *   fetchEtaForStop(query)  real ETA for MTR / LRT / KMB / Citybus /
 *                           GMB / NLB, timetable estimate for ferries
 *   LIVE_LAYERS             toggleable map layers (live + model)
 *   getLiveStatus()         feed freshness map for the panel
 *
 * Sources: MTR, KMB, Citybus, GMB (data.etagmb.gov.hk), NLB,
 * Transport Department, Highways Department, EPD AQHI, HKO,
 * Immigration Department — all via DATA.GOV.HK open endpoints.
 */

/* ------------------------------------------------------------------ */
/* status + fetch plumbing                                             */
/* ------------------------------------------------------------------ */

const status = {}; // feed name -> { ok, at (epoch ms), detail }

function mark(name, ok, detail = "") {
  status[name] = { ok: Boolean(ok), at: Date.now(), detail: String(detail || "") };
}

export function getLiveStatus() {
  const out = {};
  for (const [name, s] of Object.entries(status)) out[name] = { ...s };
  return out;
}

const TIMEOUT_MS = 6000;

async function fetchWithTimeout(url, timeoutMs = TIMEOUT_MS) {
  if (typeof fetch !== "function") throw new Error("fetch unavailable");
  let controller = null;
  let timer = null;
  const opts = { cache: "no-store" };
  if (typeof AbortController === "function") {
    controller = new AbortController();
    opts.signal = controller.signal;
    timer = setTimeout(() => { try { controller.abort(); } catch { /* noop */ } }, timeoutMs);
  }
  try {
    const res = await fetch(url, opts);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function getJson(url, timeoutMs) {
  const res = await fetchWithTimeout(url, timeoutMs);
  return res.json();
}

async function getText(url, timeoutMs) {
  const res = await fetchWithTimeout(url, timeoutMs);
  return res.text();
}

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

const str = (v) => (v == null ? "" : String(v).trim());
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const enc = (v) => encodeURIComponent(str(v));

function clone(value) {
  try {
    if (typeof structuredClone === "function") return structuredClone(value);
  } catch { /* fall through */ }
  try { return JSON.parse(JSON.stringify(value)); } catch { return value; }
}

/* Hong Kong wall-clock parts, regardless of the viewer's timezone. */
function hkNow(date = new Date()) {
  const hk = new Date(date.getTime() + 8 * 3600 * 1000);
  return {
    hours: hk.getUTCHours(),
    minutes: hk.getUTCMinutes(),
    minutesOfDay: hk.getUTCHours() * 60 + hk.getUTCMinutes(),
    day: hk.getUTCDay(),
  };
}

/* HK open APIs often send "2026-12-23 22:05:00" with no zone: that is
 * Hong Kong time, not the viewer's local time. Parse it as +08:00. */
function parseHkTime(value) {
  const s = str(value);
  if (!s) return NaN;
  const naive = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(s);
  return Date.parse(naive ? `${s.replace(" ", "T")}+08:00` : s);
}

function toIso(value) {
  const t = parseHkTime(value);
  return Number.isFinite(t) ? new Date(t).toISOString() : new Date().toISOString();
}

function minutesUntil(value) {
  const t = parseHkTime(value);
  if (!Number.isFinite(t)) return null;
  return Math.round((t - Date.now()) / 60000);
}

function etaText(dest, minutes, extra = "") {
  const when = minutes == null ? "時間待定"
    : minutes <= 0 ? "即將到達"
    : `${minutes} 分鐘`;
  return [`往${dest}`, when, extra].filter(Boolean).join(" · ");
}

function sortArrivals(arrivals) {
  return arrivals
    .filter((a) => a && a.dest)
    .sort((a, b) => (a.minutes ?? 9999) - (b.minutes ?? 9999))
    .slice(0, 4);
}

function inHongKong(lat, lng) {
  return lat != null && lng != null && lat >= 22.1 && lat <= 22.65 && lng >= 113.75 && lng <= 114.55;
}

/* Minimal regex XML reading (works in browser and Node, no DOMParser). */
function decodeEntities(s) {
  return str(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n) || 32))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function xmlTag(block, names) {
  for (const name of names) {
    const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i");
    const m = re.exec(block);
    if (m) {
      const v = decodeEntities(m[1].replace(/<[^>]+>/g, " "));
      if (v) return v;
    }
  }
  return "";
}

function xmlBlocks(text, tagNames) {
  for (const tag of tagNames) {
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "gi");
    const blocks = [...str(text).matchAll(re)].map((m) => m[1]);
    if (blocks.length) return blocks;
  }
  return [];
}

/* ------------------------------------------------------------------ */
/* ETA                                                                 */
/* ------------------------------------------------------------------ */

const MTR_STATION_NAMES = {
  CEN: "中環", ADM: "金鐘", TST: "尖沙咀", JOR: "佐敦", YMT: "油麻地",
  MOK: "旺角", PRE: "太子", SSP: "深水埗", CSW: "長沙灣", LCK: "荔枝角",
  MEF: "美孚", LAK: "荔景", KWF: "葵芳", KWH: "葵興", TWH: "大窩口",
  TSW: "荃灣", KET: "堅尼地城", HKU: "香港大學", SYP: "西營盤", SHW: "上環",
  WAC: "灣仔", CAB: "銅鑼灣", TIH: "天后", FOH: "炮台山", NOP: "北角",
  QUB: "鰂魚涌", TAK: "太古", SWH: "西灣河", SKW: "筲箕灣", HFC: "杏花邨",
  CHW: "柴灣", WHA: "黃埔", HOM: "何文田", SKM: "石硤尾", KOT: "九龍塘",
  LOF: "樂富", WTS: "黃大仙", DIH: "鑽石山", CHH: "彩虹", KOB: "九龍灣",
  NTK: "牛頭角", KWT: "觀塘", LAT: "藍田", YAT: "油塘", TIK: "調景嶺",
  TKO: "將軍澳", HAH: "坑口", POA: "寶琳", LHP: "康城", EXC: "會展",
  HUH: "紅磡", MKK: "旺角東", TAW: "大圍", SHT: "沙田", FOT: "火炭",
  UNI: "大學", TAP: "大埔墟", TWO: "太和", FAN: "粉嶺", SHS: "上水",
  LOW: "羅湖", LMC: "落馬洲", WKS: "烏溪沙", MOS: "馬鞍山", CIO: "第一城",
  STW: "沙田圍", HIK: "顯徑", KAT: "啟德", ETS: "尖東", AUS: "柯士甸",
  NAC: "南昌", TWW: "荃灣西", YUL: "元朗", TIS: "天水圍", TUM: "屯門",
  HOK: "香港", KOW: "九龍", OLY: "奧運", TSY: "青衣", SUN: "欣澳",
  TUC: "東涌", AIR: "機場", AWE: "博覽館", OCP: "海洋公園", WCH: "黃竹坑",
  LET: "利東", SOH: "海怡半島", DIS: "迪士尼", TME: "屯門南",
};

function unavailable(label, note) {
  return {
    source: "unavailable",
    label,
    updatedAt: new Date().toISOString(),
    arrivals: [],
    note,
  };
}

async function etaMtr(q) {
  const line = str(q.line).toUpperCase();
  const sta = str(q.sta || q.stationId || q.stopId).toUpperCase();
  if (!line || !sta) return unavailable("未能取得預計到站時間 · 港鐵", "缺少路線或車站編號");
  try {
    const data = await getJson(
      `https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=${enc(line)}&sta=${enc(sta)}&lang=TC`,
    );
    const block = data?.data?.[`${line}-${sta}`]
      || Object.values(data?.data || {})[0]
      || {};
    const arrivals = [];
    for (const dir of ["UP", "DOWN"]) {
      for (const t of Array.isArray(block[dir]) ? block[dir] : []) {
        if (!t || t.valid === "N") continue;
        const dest = MTR_STATION_NAMES[str(t.dest).toUpperCase()] || str(t.dest) || "終點站";
        const minutes = num(t.ttnt) ?? minutesUntil(t.time);
        arrivals.push({
          dest,
          minutes,
          text: etaText(dest, minutes, t.plat ? `${t.plat} 號月台` : ""),
          plat: str(t.plat),
          direction: dir,
        });
      }
    }
    const message = str(data?.message);
    if (!arrivals.length && (Number(data?.status) === 0 || message)) {
      mark("港鐵預計到站", false, message || "暫無班次");
      return unavailable("未能取得預計到站時間 · 港鐵", message || "港鐵暫時未有班次資料");
    }
    const delay = data?.isdelay === "Y";
    mark("港鐵預計到站", true, delay ? "有延誤" : "正常");
    return {
      source: "real",
      label: "真實預計到站 · 港鐵",
      updatedAt: toIso(data?.curr_time || data?.sys_time),
      arrivals: sortArrivals(arrivals),
      note: delay ? "港鐵公布此綫有延誤，時間可能變動" : (arrivals.length ? "" : "暫無班次資料"),
    };
  } catch {
    mark("港鐵預計到站", false, "未能連接");
    return unavailable("未能取得預計到站時間 · 港鐵", "未能連接港鐵實時到站服務，請稍後再試");
  }
}

async function etaLrt(q) {
  const id = str(q.stationId || q.stopId || q.sta || q.id);
  if (!/^\d+$/.test(id)) return unavailable("未能取得預計到站時間 · 輕鐵", "缺少輕鐵站編號");
  try {
    const data = await getJson(
      `https://rt.data.gov.hk/v1/transport/mtr/lrt/getSchedule?station_id=${enc(id)}`,
    );
    const arrivals = [];
    for (const platform of Array.isArray(data?.platform_list) ? data.platform_list : []) {
      for (const r of Array.isArray(platform?.route_list) ? platform.route_list : []) {
        const dest = str(r.dest_ch) || str(r.dest_en) || "終點站";
        const timeCh = str(r.time_ch);
        let minutes = null;
        if (/即將|到站|arriving/i.test(timeCh)) minutes = 0;
        else {
          const m = /(\d+)\s*分鐘/.exec(timeCh);
          if (m) minutes = Number(m[1]);
          else if (!timeCh || timeCh === "-") continue; // no prediction for this route
        }
        const route = str(r.route_no);
        arrivals.push({
          dest,
          minutes,
          text: etaText(dest, minutes, route ? `${route} 綫` : ""),
          route,
          plat: str(platform.platform_id),
        });
      }
    }
    mark("輕鐵預計到站", true, "已更新");
    return {
      source: "real",
      label: "真實預計到站 · 輕鐵",
      updatedAt: toIso(data?.system_time || data?.curr_time),
      arrivals: sortArrivals(arrivals),
      note: arrivals.length ? "" : "暫無班次資料",
    };
  } catch {
    mark("輕鐵預計到站", false, "未能連接");
    return unavailable("未能取得預計到站時間 · 輕鐵", "未能連接輕鐵實時到站服務，請稍後再試");
  }
}

function busArrivals(rows, route) {
  const arrivals = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !r.eta) continue;
    if (route && r.route && str(r.route).toUpperCase() !== route) continue;
    const dest = str(r.dest_tc) || str(r.dest_en) || "終點站";
    const minutes = minutesUntil(r.eta);
    const remark = str(r.rmk_tc);
    arrivals.push({
      dest,
      minutes,
      text: etaText(dest, minutes, remark),
      route: str(r.route) || route,
      remark,
    });
  }
  return sortArrivals(arrivals);
}

async function etaBus(q) {
  const stopId = str(q.stopId || q.stationId);
  const route = str(q.route).toUpperCase();
  const operator = str(q.operator).toUpperCase();
  if (!stopId || !route) return unavailable("未能取得預計到站時間 · 巴士", "缺少巴士站或路線編號");

  // NLB needs its internal numeric routeId, not the route number.
  if (operator === "NLB" || operator === "嶼巴") {
    const routeId = str(q.routeId || q.nlbId);
    if (!routeId) {
      return unavailable("未能取得預計到站時間 · 嶼巴", "嶼巴實時到站需要內部路線編號，現時未有提供");
    }
    try {
      const data = await getJson(
        `https://rt.data.gov.hk/v2/transport/nlb/stop.php?action=estimatedArrivals&routeId=${enc(routeId)}&stopId=${enc(stopId)}&language=tc`,
      );
      const rows = data?.estimatedArrivals || data?.data || [];
      const arrivals = [];
      for (const r of Array.isArray(rows) ? rows : []) {
        const when = r.estimatedArrivalTime || r.eta || r.arrivalTime;
        if (!when) continue;
        const dest = str(r.routeVariantName || r.dest_tc || q.dest) || "終點站";
        const minutes = minutesUntil(when);
        arrivals.push({ dest, minutes, text: etaText(dest, minutes), route });
      }
      mark("嶼巴預計到站", true, "已更新");
      return {
        source: "real",
        label: "真實預計到站 · 嶼巴",
        updatedAt: new Date().toISOString(),
        arrivals: sortArrivals(arrivals),
        note: arrivals.length ? "" : "暫無班次資料",
      };
    } catch {
      mark("嶼巴預計到站", false, "未能連接");
      return unavailable("未能取得預計到站時間 · 嶼巴", "未能連接嶼巴實時到站服務，請稍後再試");
    }
  }

  const isKmb = ["KMB", "LWB", "九巴", "龍運"].includes(operator)
    || (!operator && /^[0-9A-F]{16}$/i.test(stopId));
  const isCtb = ["CTB", "NWFB", "城巴", "新巴"].includes(operator)
    || (!operator && /^\d{6}$/.test(stopId));
  if (!isKmb && !isCtb) {
    return unavailable("未能取得預計到站時間 · 巴士", "未能判斷巴士公司，暫時未有實時到站資料");
  }

  const company = isKmb ? "九巴" : "城巴";
  const url = isKmb
    ? `https://data.etabus.gov.hk/v1/transport/kmb/eta/${enc(stopId)}/${enc(route)}/${enc(q.serviceType || 1)}`
    : `https://rt.data.gov.hk/v2/transport/citybus/eta/CTB/${enc(stopId)}/${enc(route)}`;
  try {
    const data = await getJson(url);
    const arrivals = busArrivals(data?.data, route);
    mark(`${company}預計到站`, true, "已更新");
    return {
      source: "real",
      label: `真實預計到站 · ${company}`,
      updatedAt: toIso(data?.generated_timestamp),
      arrivals,
      note: arrivals.length ? "" : "暫無班次或未有預報時間",
    };
  } catch {
    mark(`${company}預計到站`, false, "未能連接");
    return unavailable(`未能取得預計到站時間 · ${company}`, `未能連接${company}實時到站服務，請稍後再試`);
  }
}

/* GMB shape (data.etagmb.gov.hk): data is an array of
 * { route_id, route_seq, stop_seq, enabled,
 *   eta: [{ eta_seq, diff, timestamp, remarks_tc }] }
 * but parse defensively in case the rt.data.gov.hk mirror differs. */
function extractGmb(data, q) {
  const arrivals = [];
  let sawEnabled = false;
  let sawDisabled = false;
  let filtered = false;
  const wantedRoute = str(q.route).toUpperCase();
  const wantedRouteId = str(q.routeId);

  const visit = (node, ctx) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach((n) => visit(n, ctx)); return; }
    const next = { ...ctx };
    if (node.route_id != null) next.routeId = str(node.route_id);
    if (node.route_code != null) next.routeCode = str(node.route_code).toUpperCase();
    if (node.route != null && typeof node.route !== "object") next.routeCode = str(node.route).toUpperCase();
    if (node.dest_tc || node.destination_tc) next.dest = str(node.dest_tc || node.destination_tc);
    if (node.enabled === true) sawEnabled = true;
    if (node.enabled === false) sawDisabled = true;

    const isEtaRow = ("diff" in node || "timestamp" in node)
      && ("eta_seq" in node || "remarks_tc" in node || "diff" in node);
    if (isEtaRow && (node.diff != null || node.timestamp)) {
      const routeMatch = (!wantedRoute || !next.routeCode || next.routeCode === wantedRoute)
        && (!wantedRouteId || !next.routeId || next.routeId === wantedRouteId);
      if (!routeMatch) { filtered = true; return; }
      const minutes = num(node.diff) ?? minutesUntil(node.timestamp);
      const dest = next.dest || str(q.dest)
        || ((next.routeCode || wantedRoute) ? `專線小巴 ${next.routeCode || wantedRoute}` : "專線小巴");
      const remark = str(node.remarks_tc);
      arrivals.push({
        dest,
        minutes,
        text: etaText(dest, minutes, remark),
        route: next.routeCode || wantedRoute,
        remark,
      });
      return;
    }
    for (const value of Object.values(node)) visit(value, next);
  };
  visit(data, {});
  return { arrivals: sortArrivals(arrivals), sawEnabled, sawDisabled, filtered };
}

async function etaMinibus(q) {
  const operator = str(q.operator).toUpperCase();
  if (["RMB", "紅色小巴", "紅Van", "紅VAN"].includes(operator)) {
    return unavailable("未能取得預計到站時間 · 紅色小巴", "紅色小巴未有公開實時到站數據服務");
  }
  const stopId = str(q.stopId || q.stationId);
  if (!stopId) return unavailable("未能取得預計到站時間 · 專線小巴", "缺少小巴站編號");
  const urls = [
    `https://rt.data.gov.hk/v2/transport/gmb/eta/stop/${enc(stopId)}`,
    `https://data.etagmb.gov.hk/eta/stop/${enc(stopId)}`,
  ];
  for (const url of urls) {
    try {
      const data = await getJson(url);
      const { arrivals, sawEnabled, sawDisabled } = extractGmb(data?.data ?? data, q);
      if (!arrivals.length && sawDisabled && !sawEnabled) {
        mark("專線小巴預計到站", true, "路線未提供到站資料");
        return unavailable("未有實時到站資料 · 專線小巴", "此站路線未有提供實時到站資料");
      }
      mark("專線小巴預計到站", true, "已更新");
      return {
        source: "real",
        label: "真實預計到站 · 綠色專線小巴",
        updatedAt: toIso(data?.generated_timestamp),
        arrivals,
        note: arrivals.length
          ? (q.route ? "" : "顯示此站所有路線")
          : "暫無班次或未有預報時間",
      };
    } catch { /* try the mirror host */ }
  }
  mark("專線小巴預計到站", false, "未能連接");
  return unavailable("未能取得預計到站時間 · 專線小巴", "未能連接專線小巴實時到站服務，請稍後再試");
}

/* Ferries have no general live ETA API, so this is a timetable-density
 * estimate and is labelled simulated — never presented as real. */
function etaFerry(q) {
  const name = `${str(q.name)} ${str(q.route)} ${str(q.dest)}`;
  const { minutesOfDay, hours } = hkNow();
  const peak = (hours >= 7 && hours < 10) || (hours >= 17 && hours < 20);
  let headway = 20;
  if (/天星|尖沙咀|中環.*灣仔|灣仔.*中環/.test(name)) headway = peak ? 8 : 12;
  else if (/長洲/.test(name)) headway = peak ? 20 : 30;
  else if (/梅窩|坪洲|南丫|榕樹灣|索罟灣/.test(name)) headway = peak ? 30 : 40;
  else if (/愉景灣|馬灣|珀麗灣/.test(name)) headway = peak ? 15 : 30;
  else if (/三家村|西灣河|北角.*九龍城|紅磡.*北角/.test(name)) headway = 20;
  else if (/屯門.*大澳|東涌.*大澳|沙頭角|吉澳|塔門|黃石/.test(name)) headway = 60;

  let hash = 0;
  for (const ch of name || "ferry") hash = (hash * 31 + ch.codePointAt(0)) % 997;
  const offset = hash % headway;
  let next = (offset - (minutesOfDay % headway) + headway) % headway;
  if (next === 0) next = headway;
  const dest = str(q.dest) || "對岸碼頭";
  const arrivals = [0, 1, 2].map((i) => {
    const minutes = next + i * headway;
    return { dest, minutes, text: etaText(dest, minutes, "模擬估計") };
  });
  const lateNote = hours < 6 || hours >= 23
    ? "深夜／清晨可能已尾班或未開航，請以碼頭公布為準。"
    : "";
  mark("渡輪班次估計", true, "模擬（非實時）");
  return {
    source: "simulated",
    label: "模擬估計 · 渡輪班次（非實時）",
    updatedAt: new Date().toISOString(),
    arrivals,
    note: `渡輪未有公開實時到站資料，按約每 ${headway} 分鐘一班估計，實際以碼頭公布為準。${lateNote}`,
  };
}

const etaCache = new Map(); // key -> { at, promise }
const ETA_TTL_MS = 30 * 1000;

export async function fetchEtaForStop(query = {}) {
  const q = query && typeof query === "object" ? query : {};
  const kind = str(q.kind).toLowerCase();
  const key = JSON.stringify([
    kind, q.line, q.sta, q.stopId, q.route, q.serviceType,
    q.operator, q.stationId, q.routeId, q.name, q.dest,
  ].map((v) => str(v).toUpperCase()));

  const cached = etaCache.get(key);
  if (cached && Date.now() - cached.at < ETA_TTL_MS) {
    return clone(await cached.promise);
  }

  const promise = (async () => {
    try {
      switch (kind) {
        case "mtr": return await etaMtr(q);
        case "lrt": return await etaLrt(q);
        case "bus": return await etaBus(q);
        case "minibus": return await etaMinibus(q);
        case "ferry": return etaFerry(q);
        default:
          return unavailable("未能取得預計到站時間", "未支援的交通工具類別");
      }
    } catch {
      return unavailable("未能取得預計到站時間", "取得到站資料時發生錯誤，請稍後再試");
    }
  })();

  etaCache.set(key, { at: Date.now(), promise });
  if (etaCache.size > 200) etaCache.delete(etaCache.keys().next().value);
  return clone(await promise);
}

/* ------------------------------------------------------------------ */
/* live layers                                                         */
/* ------------------------------------------------------------------ */

function layerResult({ points = [], items = [], imageUrl = null, updatedAt = null, note = "" } = {}) {
  return {
    points: points.filter((p) => p && inHongKong(num(p.lat), num(p.lng))),
    items,
    imageUrl,
    updatedAt: updatedAt || new Date().toISOString(),
    note,
  };
}

const layerCache = new Map(); // id -> { at, promise }
function cachedLayer(id, ttlMs, fn) {
  return async () => {
    const hit = layerCache.get(id);
    if (hit && Date.now() - hit.at < ttlMs) return clone(await hit.promise);
    const promise = (async () => {
      try { return await fn(); }
      catch { return layerResult({ note: "未能取得資料，請稍後再試" }); }
    })();
    layerCache.set(id, { at: Date.now(), promise });
    return clone(await promise);
  };
}

/* --- traffic cameras (TD snapshot list XML + tdcctv stills) --- */

async function fetchCameras() {
  const urls = [
    "https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_Tc.xml",
    "https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_En.xml",
  ];
  for (const url of urls) {
    try {
      const text = await getText(url);
      const blocks = xmlBlocks(text, ["image", "camera", "item", "record"]);
      const points = [];
      for (const block of blocks) {
        const lat = num(xmlTag(block, ["Latitude", "latitude", "lat"]));
        const lng = num(xmlTag(block, ["Longitude", "longitude", "lng", "long"]));
        if (!inHongKong(lat, lng)) continue;
        const key = xmlTag(block, ["Key", "key", "id"]);
        const label = xmlTag(block, ["Description", "description", "name"]) || key || "交通快拍";
        const district = xmlTag(block, ["District", "district", "Region", "region"]);
        let imageUrl = xmlTag(block, ["url", "URL", "imageUrl", "image"]);
        if (!/^https?:\/\//i.test(imageUrl) && key) {
          imageUrl = `https://tdcctv.data.one.gov.hk/${encodeURIComponent(key)}.JPG`;
        }
        points.push({
          lat, lng, label,
          detail: [district, "運輸署交通快拍，約每 2 分鐘更新"].filter(Boolean).join(" · "),
          value: key || null,
          imageUrl: imageUrl || null,
        });
        if (points.length >= 300) break;
      }
      if (points.length) {
        mark("交通快拍", true, `${points.length} 支鏡頭`);
        return layerResult({
          points,
          note: "真實資料 · 運輸署交通快拍（圖片約每 2 分鐘更新）",
        });
      }
    } catch { /* try next language list */ }
  }
  mark("交通快拍", false, "未能連接");
  return layerResult({
    items: [{
      label: "運輸署交通快拍",
      detail: "未能取得鏡頭清單，可到運輸署網站查看",
      url: "https://www.td.gov.hk/",
    }],
    note: "未能取得交通快拍清單",
  });
}

/* --- weather radar (HKO KML -> overlay image) --- */

async function fetchRadar() {
  const kmlUrls = [
    "https://www.hko.gov.hk/wxinfo/radars/radar_064_kml/Radar_064.kml",
    "https://www.hko.gov.hk/wxinfo/radars/radar_256_kml/Radar_256.kml",
    "https://www.hko.gov.hk/wxinfo/radars/radar_256_kml/Radar_256k.kml",
  ];
  for (const url of kmlUrls) {
    try {
      const text = await getText(url);
      const href = xmlTag(text, ["href"]);
      if (!href || !/\.(png|jpe?g|gif)(\?|$)/i.test(href)) continue;
      const imageUrl = new URL(href, url).href;
      const north = num(xmlTag(text, ["north"]));
      const south = num(xmlTag(text, ["south"]));
      const east = num(xmlTag(text, ["east"]));
      const west = num(xmlTag(text, ["west"]));
      const bounds = [north, south, east, west].every((v) => v != null)
        ? `覆蓋範圍約北緯 ${south.toFixed(2)}–${north.toFixed(2)}、東經 ${west.toFixed(2)}–${east.toFixed(2)}`
        : "";
      mark("天氣雷達", true, "已更新");
      return layerResult({
        imageUrl,
        items: [{
          label: "天文台天氣雷達圖",
          detail: ["約每 6 分鐘更新", bounds].filter(Boolean).join(" · "),
          url: imageUrl,
        }],
        note: "真實資料 · 香港天文台雷達圖（雨區強度）",
      });
    } catch { /* try next range */ }
  }
  mark("天氣雷達", false, "未能連接");
  return layerResult({
    items: [{
      label: "天文台天氣雷達圖",
      detail: "未能直接取得雷達圖，可到天文台網站查看",
      url: "https://www.hko.gov.hk/en/wxinfo/radars/radar.htm",
    }],
    note: "未能取得雷達圖，改提供天文台連結",
  });
}

/* --- AQHI (EPD via city dashboard, station coords curated) --- */

const AQHI_STATIONS = [
  ["Central/Western", "中西區", 22.2850, 114.1440],
  ["Southern", "南區", 22.2470, 114.1590],
  ["Eastern", "東區", 22.2820, 114.2200],
  ["Kwun Tong", "觀塘", 22.3130, 114.2260],
  ["Sham Shui Po", "深水埗", 22.3300, 114.1590],
  ["Kwai Chung", "葵涌", 22.3570, 114.1300],
  ["Tsuen Wan", "荃灣", 22.3710, 114.1140],
  ["Tseung Kwan O", "將軍澳", 22.3080, 114.2600],
  ["Yuen Long", "元朗", 22.4450, 114.0220],
  ["Tuen Mun", "屯門", 22.3910, 113.9770],
  ["Tung Chung", "東涌", 22.2890, 113.9430],
  ["Tai Po", "大埔", 22.4510, 114.1640],
  ["Sha Tin", "沙田", 22.3830, 114.1850],
  ["North", "北區", 22.4970, 114.1280],
  ["Tap Mun", "塔門", 22.4710, 114.3600],
  ["Causeway Bay", "銅鑼灣（路邊）", 22.2800, 114.1850],
  ["Central", "中環（路邊）", 22.2820, 114.1580],
  ["Mong Kok", "旺角（路邊）", 22.3190, 114.1680],
];

function aqhiRiskText(aqhi) {
  if (aqhi == null) return "";
  if (aqhi <= 3) return "低";
  if (aqhi <= 6) return "中";
  if (aqhi <= 7) return "高";
  if (aqhi <= 10) return "甚高";
  return "嚴重";
}

async function fetchAqhiLayer() {
  try {
    const rows = await getJson("https://dashboard.data.gov.hk/api/aqhi-individual?format=json");
    const list = Array.isArray(rows) ? rows : (rows?.data || rows?.results || []);
    const points = [];
    const items = [];
    let latest = "";
    for (const row of Array.isArray(list) ? list : []) {
      const nameEn = str(row.station || row.station_en || row.name);
      const aqhiRaw = str(row.aqhi ?? row.aqhi_value ?? row.value);
      const aqhi = num(aqhiRaw.replace("+", "")) ?? (aqhiRaw.includes("+") ? 11 : null);
      const risk = str(row.health_risk || row.risk_level || row.risk) || aqhiRiskText(aqhi);
      const at = str(row.publish_date || row.publish_time || row.datetime || row.time);
      if (at > latest) latest = at;
      const found = AQHI_STATIONS.find(([en, tc]) =>
        en.toLowerCase() === nameEn.toLowerCase() || tc.replace("（路邊）", "") === nameEn);
      const label = found ? found[1] : (nameEn || "監測站");
      const detail = `空氣質素健康指數 ${aqhiRaw || "—"} · 健康風險 ${risk || "—"}`;
      items.push({ label, detail, value: aqhi });
      const lat = num(row.latitude ?? row.lat) ?? found?.[2];
      const lng = num(row.longitude ?? row.lng ?? row.long) ?? found?.[3];
      if (inHongKong(lat, lng)) points.push({ lat, lng, label, detail, value: aqhi });
    }
    if (!items.length) throw new Error("empty");
    mark("空氣質素健康指數", true, `${items.length} 個監測站`);
    return layerResult({
      points,
      items,
      updatedAt: latest ? toIso(latest) : undefined,
      note: "真實資料 · 環保署空氣質素健康指數（每小時更新；站點位置為監測站約略位置）",
    });
  } catch {
    mark("空氣質素健康指數", false, "未能連接");
    return layerResult({ note: "未能取得空氣質素健康指數資料" });
  }
}

/* --- roadworks + incidents (HyD GeoJSON, TD special traffic news) --- */

async function fetchRoadworks() {
  const points = [];
  const items = [];
  let ok = false;

  try {
    const geo = await getJson(
      "https://resource.data.one.gov.hk/td/roadworks-location/get_all_the_roadworks.geojson",
    );
    const features = Array.isArray(geo?.features) ? geo.features : [];
    for (const f of features) {
      const coords = f?.geometry?.coordinates;
      const lng = Array.isArray(coords) ? num(coords[0]) : null;
      const lat = Array.isArray(coords) ? num(coords[1]) : null;
      const p = f?.properties || {};
      const label = str(p.roadname_tc || p.roadname) || "道路工程";
      const detail = [
        str(p.workstype_tc || p.workstype),
        str(p.locdesc_tc || p.locdesc),
        str(p.worksstatus_tc || p.worksstatus),
        str(p.lane_tc || p.lane),
      ].filter(Boolean).join(" · ");
      if (inHongKong(lat, lng)) points.push({ lat, lng, label, detail, value: null });
      else if (label) items.push({ label, detail });
      if (points.length >= 200) break;
    }
    if (features.length) ok = true;
  } catch { /* fall through to XML / news */ }

  if (!points.length) {
    try {
      const text = await getText("https://resource.data.one.gov.hk/td/tc/roadworks.xml");
      for (const block of xmlBlocks(text, ["roadworks", "item", "record", "works"])) {
        const lat = num(xmlTag(block, ["latitude", "lat"]));
        const lng = num(xmlTag(block, ["longitude", "lng", "long"]));
        const label = xmlTag(block, ["roadname_tc", "roadname", "location", "title"]) || "道路工程";
        const detail = xmlTag(block, ["description", "locdesc_tc", "details", "content"]);
        if (inHongKong(lat, lng)) points.push({ lat, lng, label, detail, value: null });
        else items.push({ label, detail });
        if (points.length + items.length >= 200) break;
      }
      if (points.length || items.length) ok = true;
    } catch { /* news below may still work */ }
  }

  try {
    const text = await getText("https://resource.data.one.gov.hk/td/tc/specialtrafficnews.xml");
    for (const block of xmlBlocks(text, ["message"]).slice(0, 12)) {
      const detail = xmlTag(block, ["ChinShort", "ChinLong", "EngShort"]);
      if (detail) items.push({ label: "特別交通消息", detail });
    }
    if (items.length) ok = true;
  } catch { /* keep whatever roadworks gave us */ }

  mark("道路工程／事故", ok, ok ? `${points.length} 處工程、${items.length} 則消息` : "未能連接");
  return layerResult({
    points,
    items,
    note: ok
      ? "真實資料 · 路政署道路工程（時速限制 70 公里或以上路段）及運輸署特別交通消息"
      : "未能取得道路工程／交通消息資料",
  });
}

/* --- car-park vacancy (one-stop API: info + vacancy joined) --- */

async function fetchCarparks() {
  try {
    const base = "https://api.data.gov.hk/v1/carpark-info-vacancy?vehicleTypes=privateCar&lang=zh_TW";
    const [info, vacancy] = await Promise.all([
      getJson(`${base}&data=info`),
      getJson(`${base}&data=vacancy`),
    ]);
    const vacancyById = new Map();
    for (const row of vacancy?.results || []) {
      const pc = Array.isArray(row.privateCar) ? row.privateCar[0] : row.privateCar;
      if (row.park_Id != null && pc) vacancyById.set(str(row.park_Id), pc);
    }
    const points = [];
    for (const row of info?.results || []) {
      const lat = num(row.latitude);
      const lng = num(row.longitude);
      if (!inHongKong(lat, lng)) continue;
      const pc = vacancyById.get(str(row.park_Id));
      const free = pc ? num(pc.vacancy) : null;
      const closed = str(row.opening_status).toUpperCase() === "CLOSED";
      const vacancyText = closed ? "已關閉"
        : free == null || free < 0 ? "空位資料未提供"
        : pc?.vacancy_type === "B" ? (free > 0 ? "尚有空位" : "已滿")
        : free === 0 ? "已滿" : `尚餘 ${free} 個車位`;
      points.push({
        lat,
        lng,
        label: str(row.name) || "停車場",
        detail: [vacancyText, str(row.displayAddress), str(row.district)].filter(Boolean).join(" · "),
        value: closed ? 0 : free,
      });
      if (points.length >= 300) break;
    }
    if (!points.length) throw new Error("empty");
    mark("停車場空位", true, `${points.length} 個停車場`);
    return layerResult({
      points,
      note: "真實資料 · 運輸署停車場空位（私家車；個別停車場更新頻率不一）",
    });
  } catch {
    mark("停車場空位", false, "未能連接");
    return layerResult({ note: "未能取得停車場空位資料" });
  }
}

/* --- border waiting (IMMD queue JSON, defensive) --- */

const BORDERS = [
  ["LWS", "羅湖", 22.5283, 114.1133],
  ["LMC", "落馬洲", 22.5147, 114.0656],
  ["SBC", "深圳灣", 22.5010, 113.9440],
  ["HZM", "港珠澳大橋", 22.3160, 113.9480],
  ["HYW", "香園圍", 22.5520, 114.1550],
  ["MKT", "文錦渡", 22.5380, 114.1280],
  ["STK", "沙頭角", 22.5460, 114.2230],
  ["HGP", "皇崗", 22.5210, 114.0750],
  ["HKT", "高鐵西九龍", 22.3040, 114.1640],
];

function extractBorderQueues(data) {
  const queues = new Map(); // code or name -> detail text
  const visit = (node, keyHint = "") => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach((n) => visit(n, keyHint)); return; }
    const code = str(node.controlPoint || node.code || node.id || keyHint).toUpperCase();
    const name = str(node.name_tc || node.name || node.control_point);
    const fields = [];
    for (const [k, v] of Object.entries(node)) {
      if (typeof v !== "object" && /queue|wait|time|輪候|等候/i.test(k) && str(v)) {
        fields.push(`${k}: ${str(v)}`);
      }
    }
    const match = BORDERS.find(([c, n]) => c === code || n === name);
    if (match && fields.length) queues.set(match[0], fields.join(" · "));
    for (const [k, v] of Object.entries(node)) visit(v, k);
  };
  visit(data);
  return queues;
}

async function fetchBorders() {
  let queues = new Map();
  let ok = false;
  try {
    const data = await getJson(
      "https://secure1.info.gov.hk/immd/mobileapps/2bb9ae17/data/CPQueueTimeR.json",
    );
    queues = extractBorderQueues(data);
    ok = queues.size > 0;
  } catch { /* CORS / offline: locations only, no invented queue times */ }
  mark("口岸輪候", ok, ok ? "已更新" : "未能取得實時輪候");
  return layerResult({
    points: BORDERS.map(([code, name, lat, lng]) => ({
      lat,
      lng,
      label: `${name}口岸`,
      detail: queues.get(code) || "未能取得實時輪候時間",
      value: null,
    })),
    note: ok
      ? "真實資料 · 入境處口岸輪候時間"
      : "口岸位置為真實地點；未能取得入境處實時輪候時間，不作推估",
  });
}


/* --- open-data batches 1-3 (2026-12-25) ---
 * Batch 1: detector traffic speed, gridded rainfall nowcast
 * (district rainfall fallback: the HKO gridded CSV sends no CORS
 * header, so browsers cannot read it directly — stated in the note,
 * never dressed up as gridded data). Special traffic news, car-park
 * vacancy and traffic snapshots already ship above.
 * Batch 2: FEHD licensed restaurants, cycle tracks/parking, hiking
 * trails, FEHD facilities — via CSDI ArcGIS REST (CORS-enabled,
 * paged/sampled for performance; display counts are sampled).
 * Batch 3: airport flights (historical previous-day API only),
 * tide stations + beach water quality, temporary water suspension
 * districts, roadworks (already above).
 * All DATA.GOV.HK terms: free use with source attribution. */

function csdiQueryUrl(id, layer, count, offset = 0) {
  const q = new URLSearchParams({
    where: "1=1", outFields: "*", returnGeometry: "true",
    resultRecordCount: String(count), resultOffset: String(offset),
    f: "geojson",
  });
  return `https://portal.csdi.gov.hk/server/rest/services/common/${id}/FeatureServer/${layer}/query?${q}`;
}

function featureCoord(geom) {
  if (!geom) return null;
  const c = geom.coordinates;
  if (geom.type === "Point" && Array.isArray(c)) return [num(c[1]), num(c[0])];
  let ring = null;
  if (geom.type === "LineString") ring = c;
  else if (geom.type === "MultiLineString") ring = c?.[0];
  else if (geom.type === "Polygon") ring = c?.[0];
  else if (geom.type === "MultiPolygon") ring = c?.[0]?.[0];
  if (!Array.isArray(ring) || !ring.length) return null;
  const mid = ring[Math.floor(ring.length / 2)];
  return Array.isArray(mid) ? [num(mid[1]), num(mid[0])] : null;
}

function sampleEven(arr, cap) {
  if (arr.length <= cap) return arr;
  const out = [];
  const step = arr.length / cap;
  for (let i = 0; i < cap; i++) out.push(arr[Math.floor(i * step)]);
  return out;
}

async function fetchCsdiFeatures(id, layer, count, offset = 0) {
  const data = await getJson(csdiQueryUrl(id, layer, count, offset), 15000);
  return Array.isArray(data?.features) ? data.features : [];
}

const prop = (p, keys) => {
  for (const k of keys) if (str(p?.[k])) return str(p[k]);
  return "";
};

async function fetchTrafficSpeed() {
  try {
    const [locCsv, speedXml] = await Promise.all([
      getText("https://static.data.gov.hk/td/traffic-data-strategic-major-roads/info/traffic_speed_volume_occ_info.csv", 15000),
      getText("https://resource.data.one.gov.hk/td/traffic-detectors/rawSpeedVol-all.xml", 15000),
    ]);
    const loc = new Map();
    for (const line of locCsv.split(/\r?\n/).slice(1)) {
      const f = line.split(",");
      if (f.length < 9) continue;
      loc.set(str(f[0]), { road: str(f[3]) || str(f[2]), lat: num(f[7]), lng: num(f[8]) });
    }
    const speeds = [];
    for (const m of speedXml.matchAll(/<detector>([\s\S]*?)<\/detector>/g)) {
      const id = xmlTag(m[1], ["detector_id"]);
      const laneSpeeds = [...m[1].matchAll(/<speed>([\d.]+)<\/speed>/g)]
        .map((s) => num(s[1])).filter((v) => v != null && v > 0);
      const at = loc.get(id);
      if (!at || !laneSpeeds.length || !inHongKong(at.lat, at.lng)) continue;
      const avg = laneSpeeds.reduce((a, b) => a + b, 0) / laneSpeeds.length;
      speeds.push({ lat: at.lat, lng: at.lng, label: at.road || id,
        detail: `偵測器平均車速約 ${Math.round(avg)} 公里／小時`, value: Math.round(avg) });
    }
    if (!speeds.length) throw new Error("empty");
    speeds.sort((a, b) => a.value - b.value);
    const mean = Math.round(speeds.reduce((a, s) => a + s.value, 0) / speeds.length);
    mark("路面車速", true, `${speeds.length} 個偵測器`);
    return layerResult({
      points: speeds.slice(0, 300),
      items: [{ label: "全港偵測器平均車速", detail: `約 ${mean} 公里／小時（${speeds.length} 個偵測器）` },
        ...speeds.slice(0, 9).map((s) => ({ label: s.label, detail: s.detail }))],
      note: "真實資料 · 運輸署主要道路交通偵測器（約每分鐘更新；地圖顯示最慢 300 處）",
    });
  } catch {
    mark("路面車速", false, "未能連接");
    return layerResult({ note: "未能取得路面車速資料" });
  }
}

const DISTRICT_CENTRES = {
  "中西區": [22.285, 114.144], "灣仔": [22.277, 114.173], "東區": [22.282, 114.22],
  "南區": [22.247, 114.159], "油尖旺": [22.319, 114.169], "深水埗": [22.331, 114.162],
  "九龍城": [22.328, 114.191], "黃大仙": [22.342, 114.193], "觀塘": [22.313, 114.226],
  "葵青": [22.357, 114.13], "荃灣": [22.371, 114.114], "屯門": [22.391, 113.977],
  "元朗": [22.445, 114.022], "北區": [22.497, 114.128], "大埔": [22.451, 114.164],
  "沙田": [22.383, 114.185], "西貢": [22.382, 114.273], "離島區": [22.26, 113.95],
};

async function fetchRainfall() {
  // Preferred: HKO gridded nowcast CSV (2-hour, half-hourly, 12-min
  // updates). It sends no CORS header today, so most browsers block
  // it; we then fall back to district rainfall and say so.
  try {
    const csv = await getText(
      "https://data.weather.gov.hk/weatherAPI/hko_data/F3/Gridded_rainfall_nowcast_tc.csv", 15000);
    const points = [];
    for (const line of csv.split(/\r?\n/).slice(1)) {
      const f = line.split(",");
      const lat = num(f[2]); const lng = num(f[3]); const mm = num(f[4]);
      if (mm > 0 && inHongKong(lat, lng)) {
        points.push({ lat, lng, label: "格點降雨預報",
          detail: `未來半小時累計雨量約 ${mm} 毫米`, value: mm });
      }
    }
    mark("格點降雨", true, `${points.length} 個有雨格點`);
    return layerResult({
      points: sampleEven(points.sort((a, b) => b.value - a.value), 300),
      items: [{ label: "有雨格點", detail: `${points.length} 個（未來半小時）` }],
      note: "真實資料 · 天文台格點降雨臨近預報（每 12 分鐘更新）",
    });
  } catch { /* fall through to district rainfall */ }
  try {
    const data = await getJson(
      "https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=tc");
    const rows = data?.rainfall?.data || [];
    const points = [];
    for (const row of rows) {
      const at = DISTRICT_CENTRES[str(row.place)];
      if (!at) continue;
      points.push({ lat: at[0], lng: at[1], label: `${str(row.place)}雨量`,
        detail: `過去一小時最高雨量 ${num(row.max) ?? 0} 毫米`, value: num(row.max) ?? 0 });
    }
    if (!points.length) throw new Error("empty");
    mark("格點降雨", true, "分區雨量後備");
    return layerResult({
      points,
      items: points.map((p) => ({ label: p.label, detail: p.detail })),
      note: "真實資料 · 天文台分區過去一小時雨量（格點預報數據檔未開放跨來源讀取，瀏覽器未能直接取得，改顯示分區雨量，唔扮格點）",
    });
  } catch {
    mark("格點降雨", false, "未能連接");
    return layerResult({ note: "未能取得降雨資料" });
  }
}

async function fetchLicensedRestaurants() {
  try {
    const offsets = [0, 3000, 6000, 9000, 12000, 15000];
    const batches = await Promise.all(offsets.map((o) =>
      fetchCsdiFeatures("fehd_rcd_1630036390312_58893", 0, 200, o).catch(() => [])));
    const points = [];
    for (const f of batches.flat()) {
      const at = featureCoord(f.geometry);
      const p = f.properties || {};
      if (!at || !inHongKong(at[0], at[1])) continue;
      points.push({ lat: at[0], lng: at[1],
        label: prop(p, ["NSEARCH03_TC", "NSEARCH03_EN"]) || "持牌食肆",
        detail: [prop(p, ["NAME_TC"]), prop(p, ["ADDRESS_TC"]), prop(p, ["SEARCH01_TC"])]
          .filter(Boolean).join(" · "), value: null });
    }
    if (!points.length) throw new Error("empty");
    mark("持牌食肆", true, `抽樣 ${points.length} 間`);
    return layerResult({
      points: sampleEven(points, 600),
      items: sampleEven(points, 10).map((p) => ({ label: p.label, detail: p.detail })),
      note: "真實資料 · 食環署持牌食肆（每日更新；全港約一萬七千間，地圖抽樣顯示，唔係全部）",
    });
  } catch {
    mark("持牌食肆", false, "未能連接");
    return layerResult({ note: "未能取得持牌食肆資料" });
  }
}

async function fetchFehdFacilities() {
  try {
    const features = await fetchCsdiFeatures("fehd_rcd_1629969687926_30590", 0, 2000);
    const points = [];
    for (const f of features) {
      const at = featureCoord(f.geometry);
      const p = f.properties || {};
      if (!at || !inHongKong(at[0], at[1])) continue;
      points.push({ lat: at[0], lng: at[1],
        label: prop(p, ["NAME_TC", "NAME_EN"]) || "食環署設施",
        detail: [prop(p, ["SEARCH02_TC"]), prop(p, ["ADDRESS_TC"]), prop(p, ["NSEARCH04_TC"])]
          .filter(Boolean).join(" · "), value: null });
    }
    if (!points.length) throw new Error("empty");
    mark("食環署設施", true, `${points.length} 處`);
    return layerResult({
      points: sampleEven(points, 600),
      items: sampleEven(points, 10).map((p) => ({ label: p.label, detail: p.detail })),
      note: "真實資料 · 食環署設施及服務位置（公廁、街市、垃圾收集站等；地圖抽樣顯示）",
    });
  } catch {
    mark("食環署設施", false, "未能連接");
    return layerResult({ note: "未能取得食環署設施資料" });
  }
}

async function fetchCycleHiking() {
  const points = [];
  const items = [];
  try {
    const [tracks, parking, trails] = await Promise.all([
      fetchCsdiFeatures("td_rcd_1629267205229_68005", 2, 500).catch(() => []),
      fetchCsdiFeatures("td_rcd_1629267205229_68005", 0, 500).catch(() => []),
      fetchCsdiFeatures("afcd_rcd_1665568199103_4360", 0, 300).catch(() => []),
    ]);
    for (const f of sampleEven(tracks, 250)) {
      const at = featureCoord(f.geometry);
      if (at && inHongKong(at[0], at[1])) points.push({ lat: at[0], lng: at[1],
        label: "單車徑", detail: "運輸署單車徑（路段中點）", value: null });
    }
    for (const f of sampleEven(parking, 250)) {
      const at = featureCoord(f.geometry);
      const spaces = num(f.properties?.PARKING_SPACE);
      if (at && inHongKong(at[0], at[1])) points.push({ lat: at[0], lng: at[1],
        label: "單車泊位", detail: spaces ? `約 ${spaces} 個泊位` : "單車泊位", value: spaces });
    }
    for (const f of trails) {
      const at = featureCoord(f.geometry);
      const p = f.properties || {};
      const name = prop(p, ["TRAIL_NAME_TC", "TRAIL_NAME_EN"]) || "行山徑";
      const detail = [prop(p, ["TYPE_TC"]), prop(p, ["STARTpt_TC"]) && prop(p, ["FINISHpt_TC"])
        ? `${prop(p, ["STARTpt_TC"])} → ${prop(p, ["FINISHpt_TC"])}` : "",
        prop(p, ["DIFFICULTY_TC"])].filter(Boolean).join(" · ");
      if (at && inHongKong(at[0], at[1])) points.push({ lat: at[0], lng: at[1],
        label: name, detail, value: null });
      if (items.length < 10) items.push({ label: name, detail });
    }
    if (!points.length) throw new Error("empty");
    mark("單車徑／行山徑", true, `${points.length} 處`);
    return layerResult({ points, items,
      note: "真實資料 · 運輸署單車徑及泊位、漁護署郊野公園行山徑（路段以中點標示，抽樣顯示）" });
  } catch {
    mark("單車徑／行山徑", false, "未能連接");
    return layerResult({ note: "未能取得單車徑／行山徑資料" });
  }
}

async function fetchFlights() {
  const airport = { lat: 22.308, lng: 113.9185, label: "香港國際機場",
    detail: "機場管理局航班資料（歷史，上一日）", value: null };
  try {
    const d = new Date(Date.now() - 24 * 3600 * 1000);
    const date = d.toISOString().slice(0, 10);
    const [arr, dep] = await Promise.all([
      getJson(`https://www.hongkongairport.com/flightinfo-rest/rest/flights/past?date=${date}&lang=tc&cargo=false&arrival=true`, 12000),
      getJson(`https://www.hongkongairport.com/flightinfo-rest/rest/flights/past?date=${date}&lang=tc&cargo=false&arrival=false`, 12000),
    ]);
    const list = (x) => Array.isArray(x) ? x : (x?.flights || x?.data || []);
    const a = list(arr); const b = list(dep);
    if (!a.length && !b.length) throw new Error("empty");
    mark("機場航班", true, `到達 ${a.length}／出發 ${b.length}`);
    return layerResult({ points: [airport],
      items: [{ label: `${date} 航班`, detail: `到達 ${a.length} 班 · 出發 ${b.length} 班（歷史數據，唔係即時）` }],
      note: "真實資料 · 機場管理局航班（開放數據只提供上一日歷史，唔係即時航班）" });
  } catch {
    mark("機場航班", false, "未能取得歷史航班");
    return layerResult({ points: [airport],
      items: [{ label: "香港國際機場航班", detail: "開放數據只提供上一日歷史航班，今次未能取得；唔用估計扮即時" }],
      note: "機場位置為真實地點；航班開放數據為上一日歷史，今次未能取得" });
  }
}

async function fetchTideBeach() {
  const points = [];
  const items = [];
  let tideOk = false;
  try {
    const csv = await getText("https://data.weather.gov.hk/weatherAPI/hko_data/tide/ALL_tc.csv", 12000);
    const heights = new Map();
    for (const line of csv.split(/\r?\n/).slice(1)) {
      const f = line.split(",");
      if (f.length >= 4 && num(f[3]) != null) heights.set(str(f[0]), `${str(f[2])} 水位 ${str(f[3])} 米`);
    }
    const stations = await fetchCsdiFeatures("hko_rcd_1634874483073_96594", 0, 50);
    for (const f of stations) {
      const at = featureCoord(f.geometry);
      const name = prop(f.properties, ["TideStation_uc", "TideStation_en"]);
      if (!at || !inHongKong(at[0], at[1])) continue;
      const detail = heights.get(name) || "潮汐站（水位未能取得）";
      if (heights.has(name)) tideOk = true;
      points.push({ lat: at[0], lng: at[1], label: `${name}潮汐站`, detail, value: null });
    }
  } catch { /* beach below may still work */ }
  try {
    const beaches = await fetchCsdiFeatures("epd_rcd_1631501467099_56497", 0, 100);
    for (const f of beaches) {
      const at = featureCoord(f.geometry);
      const p = f.properties || {};
      const name = prop(p, ["Beach_TC", "Beach"]) || "泳灘";
      const grade = prop(p, ["Beach_Gradings_TC", "Beach_Gradings"]);
      if (!at || !inHongKong(at[0], at[1])) continue;
      points.push({ lat: at[0], lng: at[1], label: name,
        detail: `泳灘水質${grade || "未提供"}`, value: num((grade.match(/\d/) || [])[0]) });
      if (items.length < 10) items.push({ label: name, detail: `水質${grade}` });
    }
  } catch { /* keep tide points */ }
  if (!points.length) {
    mark("潮汐／泳灘水質", false, "未能連接");
    return layerResult({ note: "未能取得潮汐／泳灘水質資料" });
  }
  mark("潮汐／泳灘水質", true, `${points.length} 處`);
  return layerResult({ points, items,
    note: tideOk
      ? "真實資料 · 天文台最新潮汐水位（每 5 分鐘）及環保署泳灘水質等級"
      : "真實資料 · 環保署泳灘水質等級；潮汐站位置為真實地點，水位數據檔未開放跨來源讀取，今次未能取得水位" });
}

async function fetchWaterSuspension() {
  try {
    const features = await fetchCsdiFeatures("wsd_rcd_1696485865245_52313", 0, 30);
    const points = [];
    for (const f of features) {
      const at = featureCoord(f.geometry);
      const p = f.properties || {};
      const name = prop(p, ["DISTRICT_CHINESE", "DISTRICT"]) || "地區";
      if (!at || !inHongKong(at[0], at[1])) continue;
      points.push({ lat: at[0], lng: at[1], label: `${name}停水通知`,
        detail: "水務署臨時停水通知（按區數據檔）", value: null });
    }
    if (!points.length) throw new Error("empty");
    mark("臨時停水", true, `${points.length} 區`);
    return layerResult({ points,
      items: [{ label: "臨時停水通知", detail: "水務署按區發布數據檔（每 5 分鐘更新）；個別地址以水務署公布為準" }],
      note: "真實資料 · 水務署臨時停水通知分區（個別受影響地址見水務署數據檔，唔喺地圖逐幢標示）" });
  } catch {
    mark("臨時停水", false, "未能連接");
    return layerResult({ note: "未能取得臨時停水資料" });
  }
}


/* --- model / estimated layers (curated district points) --- */

function modelLayer(id, note, rows) {
  return {
    fetch: async () => {
      mark(id, true, "模型估計（非實時）");
      return layerResult({
        points: rows.map(([label, lat, lng, value, detail]) => ({ lat, lng, label, detail, value })),
        note,
      });
    },
  };
}

const NOISE = modelLayer("噪音模型",
  "估計／模型 · 按主要道路、鐵路及機場航道推估的日間噪音水平（分貝），非實時量度；參考環保署噪音地圖及道路交通噪音資料",
  [
    ["旺角彌敦道", 22.3193, 114.1694, 76, "估計約 76 分貝 · 主幹道兩旁"],
    ["銅鑼灣軒尼詩道", 22.2804, 114.1840, 75, "估計約 75 分貝 · 電車及巴士走廊"],
    ["觀塘道", 22.3122, 114.2265, 76, "估計約 76 分貝 · 工業區主幹道"],
    ["紅磡海底隧道口", 22.3031, 114.1816, 77, "估計約 77 分貝 · 隧道出入口車流"],
    ["深水埗欽州街", 22.3307, 114.1622, 74, "估計約 74 分貝 · 西九龍走廊一帶"],
    ["荃灣青山公路", 22.3736, 114.1178, 74, "估計約 74 分貝"],
    ["葵涌貨櫃碼頭", 22.3450, 114.1250, 73, "估計約 73 分貝 · 貨車及碼頭作業"],
    ["沙田大埔公路", 22.3826, 114.1878, 73, "估計約 73 分貝"],
    ["屯門公路（青山灣）", 22.3800, 113.9850, 74, "估計約 74 分貝"],
    ["元朗青山公路", 22.4462, 114.0349, 73, "估計約 73 分貝"],
    ["北角英皇道", 22.2915, 114.2004, 74, "估計約 74 分貝"],
    ["東涌（機場航道下）", 22.2893, 113.9414, 72, "估計約 72 分貝 · 飛機升降航道"],
    ["將軍澳隧道口", 22.3074, 114.2598, 72, "估計約 72 分貝"],
    ["大埔吐露港公路", 22.4445, 114.1706, 72, "估計約 72 分貝"],
    ["西貢市中心", 22.3820, 114.2730, 62, "估計約 62 分貝 · 相對寧靜"],
    ["大澳", 22.2540, 113.8630, 55, "估計約 55 分貝 · 漁村環境"],
  ]);

const LIGHT = modelLayer("光污染模型",
  "估計／模型 · 按商業密度及招牌燈光推估的光污染程度（1 最暗 – 5 最光），非實時量度；參考環保署戶外燈光及天文台夜空光度資料",
  [
    ["尖沙咀海旁", 22.2937, 114.1683, 5, "光污染估計 5/5 · 維港兩岸燈光"],
    ["旺角", 22.3193, 114.1694, 5, "光污染估計 5/5 · 招牌密集"],
    ["銅鑼灣", 22.2804, 114.1840, 5, "光污染估計 5/5"],
    ["中環", 22.2819, 114.1582, 4, "光污染估計 4/5 · 商業區燈光"],
    ["深水埗", 22.3307, 114.1622, 4, "光污染估計 4/5"],
    ["觀塘", 22.3122, 114.2265, 4, "光污染估計 4/5"],
    ["沙田市中心", 22.3826, 114.1878, 4, "光污染估計 4/5"],
    ["荃灣市中心", 22.3736, 114.1178, 4, "光污染估計 4/5"],
    ["元朗市中心", 22.4462, 114.0349, 3, "光污染估計 3/5"],
    ["大埔墟", 22.4445, 114.1706, 3, "光污染估計 3/5"],
    ["西貢市中心", 22.3820, 114.2730, 2, "光污染估計 2/5"],
    ["石澳", 22.2290, 114.2500, 1, "光污染估計 1/5 · 相對黑暗"],
    ["大澳", 22.2540, 113.8630, 1, "光污染估計 1/5"],
    ["塔門", 22.4710, 114.3600, 1, "光污染估計 1/5 · 觀星地點"],
    ["流水響水塘", 22.4810, 114.1830, 1, "光污染估計 1/5"],
    ["長洲", 22.2080, 114.0280, 2, "光污染估計 2/5"],
  ]);

const HEAT = modelLayer("熱島／遮蔭模型",
  "估計／模型 · 夏季日間相對郊區的溫度差估計（°C），正數為熱島、負數為綠化遮蔭較涼；參考天文台市區熱島研究及康文署公園資料，非實時量度",
  [
    ["旺角", 22.3193, 114.1694, 2.8, "估計 +2.8°C · 高密度樓宇、少綠化"],
    ["深水埗", 22.3307, 114.1622, 2.6, "估計 +2.6°C"],
    ["觀塘工業區", 22.3122, 114.2265, 2.7, "估計 +2.7°C · 工廠及車流廢熱"],
    ["葵涌", 22.3568, 114.1278, 2.5, "估計 +2.5°C"],
    ["尖沙咀", 22.2974, 114.1722, 2.4, "估計 +2.4°C · 海旁稍有海風調節"],
    ["銅鑼灣", 22.2804, 114.1840, 2.5, "估計 +2.5°C"],
    ["元朗市中心", 22.4462, 114.0349, 2.2, "估計 +2.2°C"],
    ["屯門市中心", 22.3950, 113.9731, 2.0, "估計 +2.0°C"],
    ["維多利亞公園", 22.2824, 114.1917, -1.2, "估計 −1.2°C · 大型公園遮蔭"],
    ["九龍公園", 22.3010, 114.1690, -1.1, "估計 −1.1°C · 樹蔭覆蓋"],
    ["香港公園", 22.2775, 114.1620, -1.3, "估計 −1.3°C"],
    ["西九文化區草坪", 22.3020, 114.1600, -0.8, "估計 −0.8°C · 海旁草地"],
    ["城門河畔（沙田）", 22.3830, 114.1950, -0.9, "估計 −0.9°C · 河畔綠化帶"],
    ["大埔海濱公園", 22.4530, 114.1780, -1.0, "估計 −1.0°C"],
    ["將軍澳海濱", 22.3070, 114.2620, -0.7, "估計 −0.7°C"],
    ["香港濕地公園", 22.4690, 114.0050, -1.5, "估計 −1.5°C · 濕地調節"],
  ]);

const FLOOD = modelLayer("淹水／山泥傾瀉模型",
  "估計／模型 · 按地勢、河道及斜坡分佈推估的相對風險（1 低 – 5 高），非實時警告；暴雨時請留意天文台警告及渠務署／土力工程處公布",
  [
    ["大澳（低窪漁村）", 22.2540, 113.8630, 5, "風險估計 5/5 · 風暴潮及河水倒灌"],
    ["元朗錦田河一帶", 22.4450, 114.0600, 4, "風險估計 4/5 · 低窪河谷"],
    ["上水河上鄉", 22.5100, 114.1150, 4, "風險估計 4/5 · 梧桐河流域"],
    ["大埔林村谷", 22.4500, 114.1350, 4, "風險估計 4/5 · 林村河氾濫紀錄"],
    ["沙田城門河", 22.3830, 114.1950, 3, "風險估計 3/5 · 河道已整治"],
    ["啟德明渠一帶", 22.3304, 114.1994, 3, "風險估計 3/5 · 市區排水負荷"],
    ["杏花邨海旁", 22.2768, 114.2398, 4, "風險估計 4/5 · 風暴潮越堤紀錄"],
    ["將軍澳海旁", 22.3070, 114.2620, 3, "風險估計 3/5"],
    ["半山寶雲道斜坡", 22.2700, 114.1650, 4, "山泥傾瀉風險估計 4/5 · 陡峭斜坡"],
    ["秀茂坪斜坡", 22.3200, 114.2350, 4, "山泥傾瀉風險估計 4/5"],
    ["慈雲山斜坡", 22.3480, 114.2050, 3, "山泥傾瀉風險估計 3/5"],
    ["東涌道（大嶼山）", 22.2750, 113.9450, 4, "山泥傾瀉風險估計 4/5 · 山路邊坡"],
    ["清水灣道（西貢）", 22.3450, 114.2700, 3, "山泥傾瀉風險估計 3/5"],
    ["淺水灣道（南區）", 22.2450, 114.1900, 3, "山泥傾瀉風險估計 3/5"],
    ["荃錦公路", 22.4000, 114.1200, 3, "山泥傾瀉風險估計 3/5"],
  ]);

const ECOLOGY = modelLayer("生態熱點模型",
  "估計／模型 · 按保護區、具特殊科學價值地點及生境多樣性整理的生態熱點（1–5 為相對豐富程度）；參考漁護署郊野公園及海岸公園資料",
  [
    ["米埔自然護理區", 22.4950, 114.0350, 5, "生態豐富度 5/5 · 國際重要濕地、候鳥"],
    ["塱原濕地", 22.5070, 114.1100, 5, "生態豐富度 5/5 · 淡水濕地"],
    ["香港濕地公園", 22.4690, 114.0050, 4, "生態豐富度 4/5"],
    ["南生圍", 22.4700, 114.0350, 4, "生態豐富度 4/5 · 魚塘及紅樹林"],
    ["鹿頸", 22.5230, 114.2100, 4, "生態豐富度 4/5 · 淡水沼澤"],
    ["大埔滘自然護理區", 22.4400, 114.1850, 5, "生態豐富度 5/5 · 低地森林"],
    ["城門郊野公園", 22.3850, 114.1450, 4, "生態豐富度 4/5"],
    ["大潭水塘", 22.2600, 114.2150, 4, "生態豐富度 4/5"],
    ["海下灣海岸公園", 22.4700, 114.3300, 5, "生態豐富度 5/5 · 珊瑚群落"],
    ["東平洲海岸公園", 22.5450, 114.4350, 4, "生態豐富度 4/5 · 頁岩地貌"],
    ["塔門", 22.4710, 114.3600, 3, "生態豐富度 3/5 · 草原及海岸"],
    ["大澳紅樹林", 22.2540, 113.8630, 4, "生態豐富度 4/5"],
    ["鳳凰山／昂坪", 22.2560, 113.9180, 4, "生態豐富度 4/5 · 高山生境"],
    ["西貢萬宜水庫", 22.3700, 114.3550, 4, "生態豐富度 4/5 · 地質公園"],
  ]);

const FOOD = modelLayer("美食熱點模型",
  "估計／模型 · 按持牌食肆密度及街坊食店集中程度整理的美食熱點（1–5 為相對密度）；參考食環署食物業牌照及人口普查資料，非即時排隊情況",
  [
    ["深水埗（大排檔／小店）", 22.3307, 114.1622, 5, "食肆密度估計 5/5"],
    ["旺角", 22.3193, 114.1694, 5, "食肆密度估計 5/5"],
    ["九龍城（潮州／泰國菜）", 22.3280, 114.1910, 5, "食肆密度估計 5/5"],
    ["筲箕灣東大街", 22.2791, 114.2287, 4, "食肆密度估計 4/5"],
    ["元朗市中心", 22.4462, 114.0349, 4, "食肆密度估計 4/5"],
    ["荃灣市中心", 22.3736, 114.1178, 4, "食肆密度估計 4/5"],
    ["大埔墟", 22.4445, 114.1706, 4, "食肆密度估計 4/5"],
    ["西貢海鮮街", 22.3820, 114.2730, 4, "食肆密度估計 4/5 · 海鮮酒家"],
    ["長洲大街", 22.2080, 114.0280, 3, "食肆密度估計 3/5"],
    ["大澳大街", 22.2540, 113.8630, 3, "食肆密度估計 3/5"],
    ["灣仔（街市／小店）", 22.2775, 114.1731, 4, "食肆密度估計 4/5"],
    ["尖沙咀", 22.2974, 114.1722, 5, "食肆密度估計 5/5"],
    ["觀塘工廈食堂", 22.3122, 114.2265, 3, "食肆密度估計 3/5"],
    ["葵涌廣場一帶", 22.3568, 114.1278, 4, "食肆密度估計 4/5"],
    ["將軍澳寶琳", 22.3225, 114.2578, 3, "食肆密度估計 3/5"],
    ["屯門市中心", 22.3950, 113.9731, 3, "食肆密度估計 3/5"],
  ]);

const TOILETS = modelLayer("公廁／座椅模型",
  "估計／模型 · 主要公園、海濱及碼頭一帶的公廁與座椅集中位置（約略地點）；參考食環署公廁及康文署設施資料，實際位置以現場指示為準",
  [
    ["維多利亞公園", 22.2824, 114.1917, 5, "公廁及座椅充足（估計）"],
    ["九龍公園", 22.3010, 114.1690, 5, "公廁及座椅充足（估計）"],
    ["尖沙咀海旁", 22.2937, 114.1683, 4, "海濱座椅多，公廁近文化中心（估計）"],
    ["中環碼頭", 22.2878, 114.1600, 4, "碼頭公廁及座椅（估計）"],
    ["西九文化區", 22.3020, 114.1600, 4, "草坪座椅及公廁（估計）"],
    ["沙田公園", 22.3826, 114.1878, 4, "公廁及座椅（估計）"],
    ["荃灣海濱長廊", 22.3685, 114.1098, 4, "海濱座椅，公廁近公園（估計）"],
    ["大埔海濱公園", 22.4530, 114.1780, 4, "公廁及座椅（估計）"],
    ["屯門公園", 22.3950, 113.9731, 4, "公廁及座椅（估計）"],
    ["元朗公園", 22.4462, 114.0349, 3, "公廁及座椅（估計）"],
    ["將軍澳海濱長廊", 22.3070, 114.2620, 4, "海濱座椅（估計）"],
    ["旺角花園街一帶", 22.3193, 114.1694, 3, "市區公廁較疏（估計）"],
    ["深水埗通州街公園", 22.3307, 114.1622, 3, "公廁及座椅（估計）"],
    ["北角碼頭", 22.2922, 114.1990, 3, "碼頭座椅（估計）"],
    ["香港公園", 22.2775, 114.1620, 4, "公廁及座椅（估計）"],
  ]);

const LANGUAGE = modelLayer("語言景觀模型",
  "估計／模型 · 按 2021 年人口普查慣用語言及社區組成整理的語言景觀；全港以粵語為主，以下為其他語言較集中的地點，非實時量度",
  [
    ["中環（英語／普通話）", 22.2819, 114.1582, 5, "語言多元度 5/5 · 商業區"],
    ["尖沙咀重慶大廈一帶", 22.2974, 114.1722, 5, "語言多元度 5/5 · 南亞及非洲語言"],
    ["機場（多國語言）", 22.3158, 113.9365, 5, "語言多元度 5/5"],
    ["大學站／中大（普通話／英語）", 22.4134, 114.2101, 4, "語言多元度 4/5"],
    ["元朗（南亞語言／圍頭話）", 22.4462, 114.0349, 4, "語言多元度 4/5"],
    ["葵涌（南亞語言）", 22.3568, 114.1278, 3, "語言多元度 3/5"],
    ["中環皇后像廣場（菲律賓語，週日）", 22.2800, 114.1600, 4, "週日外傭聚會（估計）"],
    ["維園（印尼語，週日）", 22.2824, 114.1917, 4, "週日外傭聚會（估計）"],
    ["粉嶺圍（客家話）", 22.4921, 114.1387, 3, "客家話社區（估計）"],
    ["西貢墟（客家話）", 22.3820, 114.2730, 3, "客家話社區（估計）"],
    ["錦田（圍頭話）", 22.4450, 114.0600, 3, "圍頭話社區（估計）"],
    ["上水鄉村（圍頭話）", 22.5012, 114.1278, 3, "圍頭話社區（估計）"],
    ["九龍城（潮州話）", 22.3280, 114.1910, 3, "潮州話社區（估計）"],
    ["西環（潮州話）", 22.2866, 114.1500, 3, "潮州話社區（估計）"],
    ["長洲（漁民粵語／蜑家話）", 22.2080, 114.0280, 2, "蜑家話痕跡（估計）"],
    ["大澳（蜑家話）", 22.2540, 113.8630, 2, "蜑家話社區（估計）"],
  ]);

export const LIVE_LAYERS = [
  {
    id: "traffic-cameras",
    label: "交通快拍鏡頭",
    source: "運輸署 DATA.GOV.HK",
    updatedNote: "圖片約每 2 分鐘更新",
    kind: "points",
    fetch: cachedLayer("traffic-cameras", 60 * 1000, fetchCameras),
  },
  {
    id: "weather-radar",
    label: "天氣雷達",
    source: "香港天文台",
    updatedNote: "約每 6 分鐘更新",
    kind: "image",
    fetch: cachedLayer("weather-radar", 60 * 1000, fetchRadar),
  },
  {
    id: "aqhi",
    label: "空氣質素健康指數",
    source: "環保署（城市儀表板）",
    updatedNote: "每小時更新",
    kind: "points",
    fetch: cachedLayer("aqhi", 60 * 1000, fetchAqhiLayer),
  },
  {
    id: "roadworks",
    label: "道路工程／事故",
    source: "路政署／運輸署",
    updatedNote: "工程位置及特別交通消息，不定時更新",
    kind: "points",
    fetch: cachedLayer("roadworks", 60 * 1000, fetchRoadworks),
  },
  {
    id: "carpark-vacancy",
    label: "停車場空位",
    source: "運輸署停車場空位數據",
    updatedNote: "實時至每小時不等（視乎停車場）",
    kind: "points",
    fetch: cachedLayer("carpark-vacancy", 60 * 1000, fetchCarparks),
  },
  {
    id: "border-waiting",
    label: "口岸輪候",
    source: "入境事務處",
    updatedNote: "實時輪候時間（未能取得時只顯示口岸位置）",
    kind: "points",
    fetch: cachedLayer("border-waiting", 60 * 1000, fetchBorders),
  },
  {
    id: "traffic-speed", label: "路面車速（偵測器）", source: "運輸署主要道路交通數據",
    updatedNote: "約每分鐘更新", kind: "points",
    fetch: cachedLayer("traffic-speed", 120 * 1000, fetchTrafficSpeed),
  },
  {
    id: "rainfall-nowcast", label: "降雨（格點預報／分區雨量）", source: "香港天文台",
    updatedNote: "格點每 12 分鐘／分區每小時", kind: "points",
    fetch: cachedLayer("rainfall-nowcast", 300 * 1000, fetchRainfall),
  },
  {
    id: "licensed-restaurants", label: "持牌食肆（抽樣）", source: "食環署（空間數據平台）",
    updatedNote: "每日更新，地圖抽樣顯示", kind: "points",
    fetch: cachedLayer("licensed-restaurants", 3600 * 1000, fetchLicensedRestaurants),
  },
  {
    id: "fehd-facilities", label: "食環署設施", source: "食環署（空間數據平台）",
    updatedNote: "設施位置，地圖抽樣顯示", kind: "points",
    fetch: cachedLayer("fehd-facilities", 3600 * 1000, fetchFehdFacilities),
  },
  {
    id: "cycle-hiking", label: "單車徑／行山徑", source: "運輸署／漁護署（空間數據平台）",
    updatedNote: "半年更新（單車）", kind: "points",
    fetch: cachedLayer("cycle-hiking", 3600 * 1000, fetchCycleHiking),
  },
  {
    id: "flights", label: "機場航班（上一日歷史）", source: "機場管理局",
    updatedNote: "每日，上一日歷史", kind: "points",
    fetch: cachedLayer("flights", 3600 * 1000, fetchFlights),
  },
  {
    id: "tide-beach", label: "潮汐／泳灘水質", source: "天文台／環保署",
    updatedNote: "潮汐每 5 分鐘；泳灘水質定期", kind: "points",
    fetch: cachedLayer("tide-beach", 300 * 1000, fetchTideBeach),
  },
  {
    id: "water-suspension", label: "臨時停水（分區）", source: "水務署（空間數據平台）",
    updatedNote: "每 5 分鐘（按區數據檔）", kind: "points",
    fetch: cachedLayer("water-suspension", 300 * 1000, fetchWaterSuspension),
  },
  {
    id: "noise",
    label: "噪音（模型估計）",
    source: "估計／模型 · 環保署噪音資料",
    updatedNote: "模型估計，非實時量度",
    kind: "points",
    fetch: NOISE.fetch,
  },
  {
    id: "light-pollution",
    label: "光污染（模型估計）",
    source: "估計／模型 · 環保署／天文台夜空資料",
    updatedNote: "模型估計，非實時量度",
    kind: "points",
    fetch: LIGHT.fetch,
  },
  {
    id: "heat-shade",
    label: "熱島／遮蔭（模型估計）",
    source: "估計／模型 · 天文台／康文署",
    updatedNote: "夏季日間估計，非實時量度",
    kind: "points",
    fetch: HEAT.fetch,
  },
  {
    id: "flood-landslide",
    label: "淹水／山泥傾瀉風險（模型估計）",
    source: "估計／模型 · 渠務署／土力工程處／天文台",
    updatedNote: "相對風險估計，暴雨時留意官方警告",
    kind: "points",
    fetch: FLOOD.fetch,
  },
  {
    id: "ecology",
    label: "生態熱點（模型估計）",
    source: "估計／模型 · 漁護署",
    updatedNote: "生境整理，非實時量度",
    kind: "points",
    fetch: ECOLOGY.fetch,
  },
  {
    id: "food",
    label: "美食熱點（模型估計）",
    source: "估計／模型 · 食環署牌照／人口普查",
    updatedNote: "食肆密度估計，非即時排隊情況",
    kind: "points",
    fetch: FOOD.fetch,
  },
  {
    id: "toilets-seating",
    label: "公廁／座椅（模型估計）",
    source: "估計／模型 · 食環署／康文署",
    updatedNote: "約略位置，以現場指示為準",
    kind: "points",
    fetch: TOILETS.fetch,
  },
  {
    id: "language",
    label: "語言景觀（模型估計）",
    source: "估計／模型 · 2021 年人口普查",
    updatedNote: "社區組成整理，非實時量度",
    kind: "points",
    fetch: LANGUAGE.fetch,
  },
];
