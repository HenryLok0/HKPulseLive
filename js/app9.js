/* App-level experience pack: opening tour, today one-liner, random
 * citizen story button, share-card image, daily featured moment,
 * data-sources-at-a-glance, plain-words loading, one-handed thumb
 * bar + draggable citizen sheet, battery saver.
 * No analytics, no trackers, no personal data. Estimates labelled. */

export const TOUR_KEY = "hkpulse-tour-done";
export const BATTERY_KEY = "hkpulse-battery-saver";

export const TOUR_STEPS = [
  { lat: 22.2819, lng: 114.1588, zoom: 15, ms: 4200,
    text: { "zh-HK": "呢度係微型香港：中環繁忙時間，每粒光點都係一位虛構市民，唔係追蹤真人。",
            "zh-CN": "这是微型香港：中环繁忙时间，每粒光点都是一位虚构市民，不是追踪真人。",
            en: "A miniature Hong Kong: Central at rush hour. Every dot is a fictional citizen — nobody real is tracked." } },
  { lat: 22.3872, lng: 114.1955, zoom: 14, ms: 4200,
    text: { "zh-HK": "夜晚嘅屋邨：市民返屋企、食飯、休息。撳任何一粒光點，睇佢嘅一日故事。",
            "zh-CN": "夜晚的屋邨：市民回家、吃饭、休息。点任何一粒光点，看他的一天故事。",
            en: "An estate at night: people home, eating, resting. Tap any dot to see their day story." } },
  { lat: 22.3193, lng: 114.1694, zoom: 12, ms: 2600,
    text: { "zh-HK": "全港約 753 萬人嘅節奏，用公開數據驅動。開始探索啦。",
            "zh-CN": "全港约 753 万人的节奏，由公开数据驱动。开始探索吧。",
            en: "The rhythm of about 7.53 million people, driven by open data. Start exploring." } },
];

const L = {
  random: { "zh-HK": "🎲 跟一位市民", "zh-CN": "🎲 跟一位市民", en: "🎲 Follow a citizen" },
  shareImg: { "zh-HK": "🖼 分享圖", "zh-CN": "🖼 分享图", en: "🖼 Share image" },
  sources: { "zh-HK": "數據來源", "zh-CN": "数据来源", en: "Data sources" },
  battery: { "zh-HK": "慳電", "zh-CN": "省电", en: "Battery saver" },
  tour: { "zh-HK": "導覽", "zh-CN": "导览", en: "Tour" },
  skip: { "zh-HK": "跳過", "zh-CN": "跳过", en: "Skip" },
  featured: { "zh-HK": "今日精選時刻", "zh-CN": "今日精选时刻", en: "Today's featured moment" },
  copyLink: { "zh-HK": "複製連結", "zh-CN": "复制链接", en: "Copy link" },
  close: { "zh-HK": "關閉", "zh-CN": "关闭", en: "Close" },
  copied: { "zh-HK": "連結已複製", "zh-CN": "链接已复制", en: "Link copied" },
};
const t = (key, lang) => L[key]?.[lang] || L[key]?.["zh-HK"] || key;
const fmtWan = (n) => n >= 10000 ? `${(n / 10000).toFixed(n >= 1000000 ? 0 : 1).replace(/\.0$/, '')}萬` : `${Math.round(n)}`;

export function todayLine(stats, weatherText, lang = "zh-HK") {
  const commute = fmtWan(stats?.commute || 0);
  const sleep = fmtWan(stats?.sleep || 0);
  const wx = weatherText ? ` · ${weatherText}` : "";
  if (lang === "en") return `Hong Kong now (model estimate): ~${commute} commuting, ~${sleep} resting at home${wx}`;
  if (lang === "zh-CN") return `此刻香港（模型估算）：约 ${commute} 人通勤、约 ${sleep} 人在家休息${wx}`;
  return `而家香港（模型估計）：約 ${commute} 人通勤緊、約 ${sleep} 人喺屋企休息${wx}`;
}

const MOMENTS = [
  { label: { "zh-HK": "中環返工潮", "zh-CN": "中环上班潮", en: "Central rush hour" }, hour: 8.5, lat: 22.2819, lng: 114.1588, zoom: 15 },
  { label: { "zh-HK": "尖沙咀海濱黃昏", "zh-CN": "尖沙咀海滨黄昏", en: "Tsim Sha Tsui waterfront at dusk" }, hour: 18.5, lat: 22.293, lng: 114.169, zoom: 15 },
  { label: { "zh-HK": "沙田屋邨夜晚", "zh-CN": "沙田屋邨夜晚", en: "Sha Tin estate at night" }, hour: 21.5, lat: 22.3872, lng: 114.1955, zoom: 14 },
  { label: { "zh-HK": "旺角午夜人潮", "zh-CN": "旺角午夜人潮", en: "Mong Kok at midnight" }, hour: 23.5, lat: 22.3193, lng: 114.1694, zoom: 15 },
  { label: { "zh-HK": "天星小輪清晨", "zh-CN": "天星小轮清晨", en: "Star Ferry at dawn" }, hour: 6.5, lat: 22.2935, lng: 114.168, zoom: 15 },
  { label: { "zh-HK": "大埔街市朝早", "zh-CN": "大埔街市早上", en: "Tai Po market in the morning" }, hour: 9.5, lat: 22.4508, lng: 114.1642, zoom: 15 },
  { label: { "zh-HK": "西環海旁日落", "zh-CN": "西环海旁日落", en: "Sai Ying Pun waterfront sunset" }, hour: 18.75, lat: 22.287, lng: 114.128, zoom: 15 },
];
export function featuredMoment(date = new Date()) {
  const key = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  let h = 0; for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const m = MOMENTS[h % MOMENTS.length];
  const when = new Date(date); when.setHours(Math.floor(m.hour), Math.round((m.hour % 1) * 60), 0, 0);
  const seed = h % 100000;
  const url = `?seed=${seed}&t=${encodeURIComponent(when.toISOString())}&lat=${m.lat}&lng=${m.lng}&z=${m.zoom}`;
  return { ...m, seed, when, url, dateKey: key };
}

export function loadingWords(pct, counts = {}, lang = "zh-HK") {
  const places = counts.places || 165084, routes = counts.routes || 3697, stops = counts.stops || 9624;
  const en = lang === "en", cn = lang === "zh-CN";
  if (pct < 35) return en ? `Loading Hong Kong's map, roads and ${places.toLocaleString()} places…`
    : cn ? `正在载入香港地图、道路和 ${places.toLocaleString()} 个地点…`
    : `載入緊香港地圖、道路同 ${places.toLocaleString()} 個地點…`;
  if (pct < 70) return en ? `Waking up the citizens and ${routes.toLocaleString()} transport routes (${stops.toLocaleString()} stops)…`
    : cn ? `正在唤醒市民和 ${routes.toLocaleString()} 条交通路线（${stops.toLocaleString()} 个站）…`
    : `叫醒緊市民，同 ${routes.toLocaleString()} 條交通路線（${stops.toLocaleString()} 個站）…`;
  if (pct < 100) return en ? "Almost there — arranging today's rhythm…"
    : cn ? "就快好——正在安排今天的节奏…" : "就快好——安排緊今日嘅節奏…";
  return en ? "Ready" : cn ? "载入完成" : "載入完成";
}

export function batteryPlan(on) {
  return on
    ? { fpsCap: 20, tier: 6000, lowEnd: true, note: "20 fps · 6,000 citizens · fewer effects" }
    : { fpsCap: 0, tier: null, lowEnd: false, note: "full frame rate" };
}

export const DATA_SOURCES = [
  { kind: "real", name: { "zh-HK": "地點、道路、交通路線與站點", "zh-CN": "地点、道路、交通路线与站点", en: "Places, roads, transport routes & stops" },
    source: "DATA.GOV.HK · Transport Department GTFS · OpenStreetMap (ODbL)", updated: { "zh-HK": "每週自動更新", "zh-CN": "每周自动更新", en: "auto-updated weekly" } },
  { kind: "real", name: { "zh-HK": "天氣、警告、港鐵／巴士到站", "zh-CN": "天气、警告、港铁／巴士到站", en: "Weather, warnings, MTR/bus arrivals" },
    source: "Hong Kong Observatory · MTR · KMB · Citybus · GMB live APIs", updated: { "zh-HK": "即時（失敗時顯示標籤）", "zh-CN": "即时（失败时显示标签）", en: "live (labelled on failure)" } },
  { kind: "real", name: { "zh-HK": "人口、職業、住戶結構", "zh-CN": "人口、职业、住户结构", en: "Population, jobs, households" },
    source: "Census & Statistics Department (Census 2021 · GHS 2025)", updated: { "zh-HK": "按官方發布", "zh-CN": "按官方发布", en: "per official release" } },
  { kind: "estimate", name: { "zh-HK": "每位市民嘅行程、活動比例、載客量", "zh-CN": "每位市民的行程、活动比例、载客量", en: "Each citizen's trips, activity shares, loads" },
    source: { "zh-HK": "模型估計，按公開統計校準", "zh-CN": "模型估算，按公开统计校准", en: "model estimates, calibrated to published statistics" },
    updated: { "zh-HK": "持續校準", "zh-CN": "持续校准", en: "continuously calibrated" } },
  { kind: "estimate", name: { "zh-HK": "排隊、擠迫、受歡迎程度", "zh-CN": "排队、拥挤、受欢迎程度", en: "Queues, crowding, popularity" },
    source: { "zh-HK": "模型估計，唔係實測", "zh-CN": "模型估算，不是实测", en: "model estimates, not measured" },
    updated: { "zh-HK": "—", "zh-CN": "—", en: "—" } },
];

/* ---------- DOM ---------- */
export function initApp9(ctx) {
  const lang = () => ctx.lang?.() || "zh-HK";
  const $ = (id) => document.getElementById(id);

  // 2. Today one-liner
  const bar = document.createElement("div");
  bar.id = "todayBar"; bar.className = "today-bar"; bar.setAttribute("aria-live", "polite");
  document.querySelector(".topbar")?.after(bar);
  const paintToday = () => {
    try { bar.textContent = todayLine(ctx.engine().stats(), $("weatherChip")?.textContent?.replace("天氣載入中", "") || "", lang()); } catch { /* engine warming up */ }
  };
  paintToday(); setInterval(paintToday, 60000);

  // 8. One-handed thumb bar (mobile) + 3. random citizen + 4/5/6/9 actions
  const thumb = document.createElement("nav");
  thumb.className = "thumb-bar"; thumb.setAttribute("aria-label", "quick actions");
  thumb.innerHTML = ["random", "shareImg", "sources", "battery", "tour"]
    .map((k) => `<button type="button" data-app9="${k}">${t(k, lang())}</button>`).join("");
  document.body.appendChild(thumb);

  // 1. Opening tour (once, skippable, replayable)
  let tourTimer = null;
  const runTour = () => {
    document.getElementById("tourOverlay")?.remove();
    const ov = document.createElement("div");
    ov.id = "tourOverlay"; ov.className = "tour-overlay"; ov.setAttribute("role", "dialog");
    ov.innerHTML = `<p class="tour-text"></p><button type="button" class="tour-skip">${t("skip", lang())}</button>`;
    document.body.appendChild(ov);
    let i = 0;
    const finish = () => { clearTimeout(tourTimer); ov.remove(); try { localStorage.setItem(TOUR_KEY, "1"); } catch { /* ignore */ } };
    ov.querySelector(".tour-skip").onclick = finish;
    const step = () => {
      if (i >= TOUR_STEPS.length) return finish();
      const s = TOUR_STEPS[i++];
      ov.querySelector(".tour-text").textContent = s.text[lang()] || s.text["zh-HK"];
      ctx.renderer()?.map?.flyTo?.([s.lat, s.lng], s.zoom, { duration: 1.6 });
      tourTimer = setTimeout(step, s.ms);
    };
    step();
  };
  try { if (!localStorage.getItem(TOUR_KEY) && !location.search) setTimeout(runTour, 900); } catch { /* ignore */ }

  // 6. Data sources dialog + 5. featured moment
  const showSources = () => {
    document.getElementById("sourcesDialog")?.remove();
    const fm = featuredMoment();
    const d = document.createElement("div");
    d.id = "sourcesDialog"; d.className = "sources-dialog"; d.setAttribute("role", "dialog");
    const rows = DATA_SOURCES.map((r) => `<li><b>${r.kind === "real" ? "●" : "◐"} ${r.name[lang()] || r.name["zh-HK"]}</b><br>
      <span>${typeof r.source === "string" ? r.source : (r.source[lang()] || r.source["zh-HK"])}</span> ·
      <span>${r.updated[lang()] || r.updated["zh-HK"]}</span></li>`).join("");
    d.innerHTML = `<div class="sources-card"><h2>${t("sources", lang())}</h2>
      <p>● ${lang() === "en" ? "real open data" : "真實公開數據"}　◐ ${lang() === "en" ? "model estimate" : "模型估計"}</p>
      <ul>${rows}</ul>
      <p class="featured">${t("featured", lang())}：<b>${fm.label[lang()] || fm.label["zh-HK"]}</b>
      <button type="button" id="featuredCopy">${t("copyLink", lang())}</button></p>
      <button type="button" id="sourcesClose">${t("close", lang())}</button></div>`;
    document.body.appendChild(d);
    d.querySelector("#sourcesClose").onclick = () => d.remove();
    d.querySelector("#featuredCopy").onclick = async (e) => {
      const url = `${location.origin}${location.pathname}${fm.url}`;
      try { await navigator.clipboard.writeText(url); e.target.textContent = t("copied", lang()); }
      catch { prompt("URL", url); }
    };
  };

  // 4. Share-card image (canvas, local only)
  const shareImage = () => {
    const stats = ctx.engine().stats();
    const c = document.createElement("canvas"); c.width = 1200; c.height = 630;
    const g = c.getContext("2d");
    const grad = g.createLinearGradient(0, 0, 1200, 630);
    grad.addColorStop(0, "#0b1220"); grad.addColorStop(1, "#164e63");
    g.fillStyle = grad; g.fillRect(0, 0, 1200, 630);
    g.fillStyle = "#f8fafc"; g.font = "bold 56px system-ui, sans-serif";
    g.fillText("HK Pulse Live · 微型香港", 56, 110);
    g.font = "34px system-ui, sans-serif"; g.fillStyle = "#bae6fd";
    const line = todayLine(stats, "", lang());
    g.fillText(line.slice(0, 34), 56, 200);
    if (line.length > 34) g.fillText(line.slice(34, 68), 56, 252);
    const fm = featuredMoment();
    g.fillStyle = "#e2e8f0"; g.font = "bold 38px system-ui, sans-serif";
    g.fillText(`${t("featured", lang())}：${fm.label[lang()] || fm.label["zh-HK"]}`, 56, 380);
    g.font = "26px system-ui, sans-serif"; g.fillStyle = "#94a3b8";
    g.fillText("模擬市民 · 非真人追蹤 · hkpulselive.henrylok.me", 56, 570);
    c.toBlob(async (blob) => {
      const file = new File([blob], "hkpulse-share.png", { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch { /* fall through */ } }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = "hkpulse-share.png"; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }, "image/png");
  };

  // 9. Battery saver
  const applyBattery = (on, reload = false) => {
    const plan = batteryPlan(on);
    window.__hkpulseFpsCap = plan.fpsCap;
    document.body.classList.toggle("battery-saver", on);
    try {
      if (on) { localStorage.setItem(BATTERY_KEY, "1"); localStorage.setItem("hkpulse-lowend", "1"); }
      else { localStorage.removeItem(BATTERY_KEY); localStorage.removeItem("hkpulse-lowend"); }
    } catch { /* ignore */ }
    if (reload) location.reload();
  };
  try { if (localStorage.getItem(BATTERY_KEY) === "1") applyBattery(true); } catch { /* ignore */ }

  thumb.addEventListener("click", (e) => {
    const k = e.target.closest("[data-app9]")?.dataset.app9;
    if (!k) return;
    if (k === "random") $("btnFollow")?.click();               // 3. follow immediately
    else if (k === "shareImg") shareImage();                    // 4
    else if (k === "sources") showSources();                    // 5 + 6
    else if (k === "tour") runTour();                           // 1 replay
    else if (k === "battery") {                                 // 9
      let on = false; try { on = localStorage.getItem(BATTERY_KEY) === "1"; } catch { /* ignore */ }
      applyBattery(!on, true);
    }
  });

  // 8. Draggable citizen sheet (touch, mobile widths)
  const card = $("personCard");
  if (card && "ontouchstart" in window) {
    let startY = null, startH = 0;
    card.addEventListener("touchstart", (e) => {
      if (window.innerWidth > 800) return;
      startY = e.touches[0].clientY; startH = card.getBoundingClientRect().height;
    }, { passive: true });
    card.addEventListener("touchmove", (e) => {
      if (startY == null) return;
      const dy = startY - e.touches[0].clientY;
      card.style.maxHeight = `${Math.max(90, Math.min(window.innerHeight * 0.8, startH + dy))}px`;
    }, { passive: true });
    card.addEventListener("touchend", () => { startY = null; }, { passive: true });
  }
  return { runTour, showSources, shareImage, paintToday };
}
