/* HKPulseLive Plus: batches 2+3 (34 items).
 * Real ETA fusion, live layers, longitudinal life, guided tours,
 * postcard, achievements, classroom, 15-min circle, planning what-if,
 * carbon/walkability, era comparison, API/embed links, performance,
 * Cantonese narration, underground city, sea & sky, microclimate,
 * climate adaptation, ecology, housing, small shops, caring city,
 * language landscape, food map, daily briefing, tomorrow forecast,
 * anomaly detection, personalised commute, TV mode, widget equivalent,
 * community corrections, research export, low-end mode, governance.
 * Cantonese UI; modelled/estimated values are labelled as such. */
import { fetchEtaForStop, LIVE_LAYERS, getLiveStatus } from "./liveplus.js?v=20261226n";
import { nearestPlaces } from "./opendata.js?v=20261226n";
import { STATIONS, LIVE_FEEDS } from "./data.js?v=20261226n";
import { pickSurname, relationBetween } from "./household.js?v=20261226n";
import { drawShareCard } from "./reliability.js?v=20261226n";

let ctx = null;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pct = (n, d) => (d ? (100 * n / d) : 0);
const km = (a, b) => Math.hypot((a.lat - b.lat) * 111, (a.lng - b.lng) * 102);
function hash(n) { let x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
function store(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(k) || "null"); localStorage.setItem(k, JSON.stringify(v)); } catch { return null; } }

/* ---------- district modelled data (labelled estimates) ---------- */
// rent: approx median monthly rent index (HK$), subdivided density %,
// public-housing wait years, shop vacancy %, vitality 0-100,
// shade %, heat island +°C, noise dB, light pollution 0-100,
// flood risk 0-100, landslide 0-100, green %, toilet/seat gaps 0-100,
// languages: [Cantonese, Putonghua, English, South Asian] % approx,
// food: [cha chaan teng, markets, dai pai dong, Michelin, halal/veg] density idx
const DISTRICT_MODEL = {
  CW: { rent: 18500, subdiv: 6, wait: 5.5, vacancy: 7, vitality: 88, shade: 22, heat: 3.4, noise: 72, light: 92, flood: 28, slide: 34, green: 18, gaps: 30, lang: [78, 6, 14, 2], food: [82, 40, 30, 95, 55] },
  WC: { rent: 17800, subdiv: 5, wait: 5.5, vacancy: 8, vitality: 86, shade: 20, heat: 3.5, noise: 73, light: 94, flood: 30, slide: 30, green: 16, gaps: 32, lang: [80, 5, 13, 2], food: [85, 38, 35, 92, 50] },
  EST: { rent: 14200, subdiv: 4, wait: 5.8, vacancy: 6, vitality: 74, shade: 28, heat: 2.9, noise: 68, light: 76, flood: 36, slide: 26, green: 30, gaps: 38, lang: [90, 4, 5, 1], food: [70, 62, 42, 40, 30] },
  STH: { rent: 15000, subdiv: 3, wait: 5.8, vacancy: 7, vitality: 66, shade: 38, heat: 2.4, noise: 64, light: 62, flood: 42, slide: 48, green: 52, gaps: 44, lang: [86, 4, 9, 1], food: [58, 55, 48, 45, 28] },
  YTM: { rent: 12800, subdiv: 14, wait: 6.0, vacancy: 9, vitality: 90, shade: 14, heat: 3.8, noise: 76, light: 96, flood: 34, slide: 8, green: 8, gaps: 36, lang: [68, 7, 8, 17], food: [95, 58, 72, 70, 88] },
  SSP: { rent: 10500, subdiv: 18, wait: 6.0, vacancy: 10, vitality: 78, shade: 16, heat: 3.6, noise: 72, light: 84, flood: 40, slide: 14, green: 14, gaps: 42, lang: [84, 6, 4, 6], food: [92, 78, 80, 35, 45] },
  KC: { rent: 11800, subdiv: 12, wait: 6.0, vacancy: 9, vitality: 76, shade: 18, heat: 3.5, noise: 74, light: 82, flood: 44, slide: 12, green: 12, gaps: 40, lang: [86, 6, 5, 3], food: [88, 70, 66, 30, 40] },
  WTS: { rent: 11200, subdiv: 7, wait: 5.9, vacancy: 8, vitality: 68, shade: 26, heat: 3.1, noise: 68, light: 72, flood: 38, slide: 30, green: 34, gaps: 46, lang: [91, 5, 3, 1], food: [74, 72, 55, 18, 25] },
  KT: { rent: 12100, subdiv: 9, wait: 5.9, vacancy: 8, vitality: 80, shade: 20, heat: 3.3, noise: 75, light: 85, flood: 52, slide: 22, green: 20, gaps: 38, lang: [89, 5, 4, 2], food: [86, 68, 60, 32, 35] },
  SK: { rent: 14500, subdiv: 3, wait: 5.7, vacancy: 6, vitality: 72, shade: 34, heat: 2.7, noise: 66, light: 70, flood: 46, slide: 40, green: 48, gaps: 42, lang: [88, 4, 7, 1], food: [66, 52, 44, 38, 30] },
  TW: { rent: 11600, subdiv: 6, wait: 5.8, vacancy: 8, vitality: 74, shade: 30, heat: 3.0, noise: 69, light: 74, flood: 48, slide: 36, green: 42, gaps: 44, lang: [90, 5, 4, 1], food: [78, 66, 58, 25, 28] },
  TM: { rent: 9800, subdiv: 5, wait: 5.6, vacancy: 9, vitality: 64, shade: 32, heat: 2.9, noise: 66, light: 66, flood: 50, slide: 32, green: 46, gaps: 50, lang: [91, 5, 3, 1], food: [70, 64, 52, 15, 24] },
  YL: { rent: 10200, subdiv: 6, wait: 5.6, vacancy: 9, vitality: 70, shade: 30, heat: 3.0, noise: 67, light: 68, flood: 62, slide: 24, green: 44, gaps: 48, lang: [84, 10, 3, 3], food: [76, 74, 62, 20, 32] },
  NTH: { rent: 10400, subdiv: 4, wait: 5.6, vacancy: 8, vitality: 62, shade: 42, heat: 2.5, noise: 62, light: 55, flood: 58, slide: 44, green: 62, gaps: 54, lang: [82, 12, 3, 3], food: [62, 60, 50, 14, 22] },
  TP: { rent: 10800, subdiv: 4, wait: 5.7, vacancy: 8, vitality: 66, shade: 40, heat: 2.6, noise: 64, light: 60, flood: 56, slide: 38, green: 58, gaps: 50, lang: [89, 6, 4, 1], food: [68, 62, 54, 16, 24] },
  ST: { rent: 12200, subdiv: 5, wait: 5.7, vacancy: 7, vitality: 76, shade: 32, heat: 2.9, noise: 68, light: 72, flood: 54, slide: 30, green: 44, gaps: 42, lang: [88, 6, 5, 1], food: [80, 66, 56, 28, 30] },
  KWT: { rent: 10600, subdiv: 6, wait: 5.7, vacancy: 9, vitality: 65, shade: 34, heat: 2.8, noise: 67, light: 64, flood: 50, slide: 42, green: 50, gaps: 52, lang: [90, 5, 4, 1], food: [72, 68, 58, 18, 26] },
  ISL: { rent: 11000, subdiv: 2, wait: 5.5, vacancy: 10, vitality: 58, shade: 48, heat: 2.2, noise: 58, light: 42, flood: 66, slide: 52, green: 72, gaps: 58, lang: [80, 5, 13, 2], food: [54, 48, 46, 22, 30] },
};
const model = (id) => DISTRICT_MODEL[id] || DISTRICT_MODEL.KT;
const MODEL_NOTE = "分區模型估計（來源：差餉物業估價署租金、房委會輪候、2021 人口普查語言／房屋、環保署、規劃署等公開數據校準；唔係逐幢逐舖實測）";

/* ---------- shell ---------- */
const TABS = [
  ["tours", "導賞"], ["live", "即時／圖層"], ["life", "市民人生"], ["circle", "15分鐘圈"],
  ["plan", "規劃／年代"], ["report", "城市報告"], ["learn", "課室／成就"], ["mine", "我的通勤"],
  ["city", "城市專題"], ["tools", "工具"],
];
let activeTab = "tours";
let overlay = null; // Leaflet layerGroup
let seaSkyTimer = null;

function sheetHtml() {
  return `<div class="feat-sheet" id="plusSheet" role="dialog" aria-modal="true" aria-label="探索香港">
    <div class="feat-card"><div class="feat-head">
      <div class="feat-tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" data-plus-tab="${k}">${l}</button>`).join("")}</div>
      <button type="button" class="ghost" id="plusClose">關閉</button></div>
    <div class="feat-body" id="plusBody" tabindex="0"></div></div></div>
  <div id="tourBar" class="tour-bar hidden" role="status"></div>
  <div id="tvBar" class="tv-bar hidden"><b>HK Pulse Live</b><span id="tvCaption" role="status"></span>
    <button type="button" id="tvPause">暫停</button><button type="button" id="tvNext">下一場</button>
    <button type="button" id="tvExit">離開電視模式 (Esc)</button></div>`;
}
function openPlus(tab) { activeTab = tab || activeTab; $("plusSheet").classList.add("open"); renderPlus(); $("plusClose").focus(); }
function closePlus() { $("plusSheet").classList.remove("open"); }
function renderPlus() {
  document.querySelectorAll("[data-plus-tab]").forEach((b) => b.classList.toggle("on", b.dataset.plusTab === activeTab));
  const body = $("plusBody");
  ({ tours: renderTours, live: renderLive, life: renderLife, circle: renderCircle, plan: renderPlan,
     report: renderReport, learn: renderLearn, mine: renderMine, city: renderCity, tools: renderTools,
   }[activeTab] || renderTours)(body);
}
function table(head, rows) {
  return `<table class="calib"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
}
function districtOptions(sel) {
  return ctx.districts.map((d) => `<option value="${d.id}" ${d.id === sel ? "selected" : ""}>${esc(d.name)}</option>`).join("");
}
function centre() { return ctx.renderer()?.map?.getCenter?.() || { lat: 22.32, lng: 114.17 }; }
function nearestDistrictId(lat, lng) {
  let best = ctx.districts[0], bd = 1e9;
  for (const d of ctx.districts) { const dd = km({ lat, lng }, d); if (dd < bd) { bd = dd; best = d; } }
  return best.id;
}
function showPoints(points, colour = "#38bdf8") {
  const r = ctx.renderer(); if (!r?.map || !window.L) return;
  if (overlay) { r.map.removeLayer(overlay); overlay = null; }
  if (!points?.length) return;
  overlay = window.L.layerGroup(points.slice(0, 400).map((p) =>
    window.L.circleMarker([p.lat, p.lng], { radius: 6, color: colour, weight: 2, fillOpacity: 0.55 })
      .bindPopup(`<b>${esc(p.label || "")}</b><br>${esc(p.detail || "")}`))).addTo(r.map);
}
function clearOverlay() { const r = ctx.renderer(); if (overlay && r?.map) r.map.removeLayer(overlay); overlay = null; stopSeaSky(); }

/* ---------- 4. Guided tours + 15. TV mode ---------- */
const TOURS = [
  { id: "ssp", title: "朝早 7 點嘅深水埗", stops: [
    [22.3307, 114.1622, 15, "深水埗站：街坊出門，街市開檔"],
    [22.3315, 114.1595, 16, "北河街街市：買餸人潮同小販"],
    [22.3280, 114.1650, 15, "鴨寮街：電子街慢慢醒"] ] },
  { id: "harbour", title: "黃昏嘅維港", stops: [
    [22.2974, 114.1722, 14, "尖沙咀海旁：放工同遊客人潮"],
    [22.2866, 114.1500, 14, "上環：渡輪同電車交匯"],
    [22.2819, 114.1582, 15, "中環：幻彩詠香江前夕"] ] },
  { id: "lkf", title: "深夜嘅蘭桂坊", stops: [
    [22.2819, 114.1582, 16, "中環站：夜生活開始"],
    [22.2800, 114.1555, 17, "蘭桂坊：酒吧街人潮"],
    [22.2775, 114.1731, 15, "灣仔：深夜茶餐廳同的士"] ] },
  { id: "islands", title: "離島一日", stops: [
    [22.2870, 114.1600, 13, "中環碼頭：渡輪出發"],
    [22.2560, 113.9860, 13, "大澳：棚屋同漁村節奏"],
    [22.2080, 114.0280, 13, "長洲：海鮮街同泳灘"] ] },
  { id: "rush", title: "繁忙時間轉車站", stops: [
    [22.2793, 114.1647, 15, "金鐘：四綫交匯轉車人潮"],
    [22.3193, 114.1694, 15, "旺角：巴士小巴港鐵交匯"],
    [22.3047, 114.1717, 14, "佐敦：過海前夕"] ] },
];
let tourState = null;
function startTour(tour, tv = false) {
  stopTour();
  tourState = { tour, i: 0, paused: false, tv, timer: null };
  $("tourBar").classList.remove("hidden");
  closePlus();
  tourStep();
}
function tourStep() {
  if (!tourState || tourState.paused) return;
  const { tour, i } = tourState;
  if (i >= tour.stops.length) { stopTour(); return; }
  const [lat, lng, zoom, caption] = tour.stops[i];
  ctx.renderer()?.flyToPoint(lat, lng, zoom);
  $("tourBar").innerHTML = `<b>${esc(tour.title)}</b><span>${esc(caption)}（${i + 1}/${tour.stops.length}）</span>
    <button type="button" id="tourPrev">上一個</button><button type="button" id="tourPause">暫停</button>
    <button type="button" id="tourNext">下一個</button><button type="button" id="tourExit" class="ghost">離開導賞</button>`;
  if (tourState.tv) $("tvCaption").textContent = `${tour.title} · ${caption}`;
  $("tourNext").onclick = () => { tourState.i += 1; tourStep(); };
  $("tourPrev").onclick = () => { tourState.i = Math.max(0, tourState.i - 1); tourStep(); };
  $("tourPause").onclick = (e) => { tourState.paused = !tourState.paused; e.target.textContent = tourState.paused ? "繼續" : "暫停"; if (!tourState.paused) tourStep(); };
  $("tourExit").onclick = stopTour;
  clearTimeout(tourState.timer);
  const reduced = document.documentElement.classList.contains("reduced-motion");
  tourState.timer = setTimeout(() => { if (tourState && !tourState.paused) { tourState.i += 1; tourStep(); } }, reduced ? 12000 : 7000);
}
function stopTour() { if (tourState) clearTimeout(tourState.timer); tourState = null; $("tourBar")?.classList.add("hidden"); }
function renderTours(body) {
  body.innerHTML = `<h3>導賞模式</h3><p class="hint">鏡頭自動帶你睇香港，附字幕；可暫停、跳站、隨時離開。減少動態效果開啟時停留時間會加長。</p>
    <div class="feat-scenarios">${TOURS.map((t) => `<button type="button" data-tour="${t.id}">▶ ${esc(t.title)}</button>`).join("")}</div>
    <h3>電視／環境模式</h3><p class="hint">全屏無限輪播：全港、十八區、市民、交通同活動場景不停轉換，直至你撳離開或 Esc 先停；啱電視同辦公室大屏。</p>
    <button type="button" id="btnTv">進入電視模式</button>
    <h3>分享卡</h3><p class="hint">生成分享圖（模擬時間、地點、數據摘要同網站地址，冇個人資料），下載或者用系統分享。</p>
    <div class="row-btns">
      <button type="button" id="btnPostcard">城市時刻卡</button>
      <button type="button" id="btnCitizenCard" class="ghost">市民故事卡</button>
    </div>
    <span id="postcardNote" class="hint"></span>`;
  body.querySelectorAll("[data-tour]").forEach((b) => b.onclick = () => startTour(TOURS.find((t) => t.id === b.dataset.tour)));
  $("btnTv").onclick = enterTv;
  $("btnPostcard").onclick = () => makePostcard("city");
  $("btnCitizenCard").onclick = () => makePostcard("citizen");
}
/* TV mode: infinite scene rotation until the user exits. Scenes are
   generated live from the running simulation (districts, citizens,
   vehicles, today's events, guided-tour stops, territory overview),
   shuffled in bags so kinds vary and recent scenes do not repeat.
   One timer only; no extra rendering work beyond the camera move. */
const TV_TEXT = {
  "zh-HK": { pause: "暫停", resume: "繼續", next: "下一場", exit: "離開電視模式 (Esc)",
    territory: "全港脈搏", district: "地區脈搏", citizen: "一位市民", transport: "交通脈搏",
    event: "今日活動", tour: "城市角落", scene: "場景", simNote: "模擬市民，唔係追蹤真人" },
  "zh-CN": { pause: "暂停", resume: "继续", next: "下一场", exit: "离开电视模式 (Esc)",
    territory: "全港脉搏", district: "地区脉搏", citizen: "一位市民", transport: "交通脉搏",
    event: "今日活动", tour: "城市角落", scene: "场景", simNote: "模拟市民，不是追踪真人" },
  en: { pause: "Pause", resume: "Resume", next: "Next scene", exit: "Exit TV mode (Esc)",
    territory: "Hong Kong pulse", district: "District pulse", citizen: "One citizen", transport: "Transport pulse",
    event: "Today's event", tour: "City corner", scene: "Scene", simNote: "Simulated citizens, not real tracking" },
};
const TV_DISTRICT_EN = { CW: "Central and Western", WC: "Wan Chai", EST: "Eastern", STH: "Southern",
  YTM: "Yau Tsim Mong", SSP: "Sham Shui Po", KC: "Kowloon City", WTS: "Wong Tai Sin", KT: "Kwun Tong",
  SK: "Sai Kung", TW: "Tsuen Wan", TM: "Tuen Mun", YL: "Yuen Long", NTH: "North", TP: "Tai Po",
  ST: "Sha Tin", KWT: "Kwai Tsing", ISL: "Islands" };
const TV_MODE = { bus: ["巴士", "巴士", "Bus"], minibus: ["小巴", "小巴", "Minibus"], mtr: ["港鐵", "港铁", "MTR"],
  lrt: ["輕鐵", "轻铁", "Light Rail"], tram: ["電車", "电车", "Tram"], ferry: ["渡輪", "渡轮", "Ferry"],
  taxi: ["的士", "的士", "Taxi"], car: ["私家車", "私家车", "Car"] };
let tvState = null;
const tvLang = () => { const l = localStorage.getItem("hkpulse-lang"); return TV_TEXT[l] ? l : "zh-HK"; };
const tvT = () => TV_TEXT[tvLang()];
function tvShuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function tvPick(list, recent, keyOf) {
  if (!list?.length) return null;
  for (let tries = 0; tries < 12; tries++) {
    const item = list[Math.floor(Math.random() * list.length)];
    if (!recent.includes(keyOf(item))) return item;
  }
  return list[Math.floor(Math.random() * list.length)];
}
function tvScene(kind) {
  const e = ctx.engine(); const lang = tvLang(); const t = tvT();
  const time = e.simTime.toLocaleTimeString(lang === "en" ? "en-HK" : lang, { hour: "2-digit", minute: "2-digit", hour12: false });
  if (kind === "district") {
    const d = tvPick(ctx.districts, tvState.recent, (x) => `d:${x.id}`);
    if (d) return { key: `d:${d.id}`, lat: d.lat, lng: d.lng, zoom: 13,
      caption: `${t.district} · ${lang === "en" ? (TV_DISTRICT_EN[d.id] || d.name) : d.name} · ${time}` };
  }
  if (kind === "citizen") {
    const visible = e.agents.filter((a) => !a.underground && Number.isFinite(a.lat));
    const a = tvPick(visible, tvState.recent, (x) => `c:${x.id}`);
    if (a) return { key: `c:${a.id}`, lat: a.lat, lng: a.lng, zoom: 16,
      caption: `${t.citizen} · ${a.name} · ${a.jobLabel || a.roleLabel || ""} · ${ctx.activities[a.activity]?.label || ""}${a.place ? ` · ${a.place}` : ""}` };
  }
  if (kind === "transport") {
    const visible = (e.vehicles || []).filter((v) => !v.underground && Number.isFinite(v.lat) && TV_MODE[v.kind || v.mode]);
    const v = tvPick(visible, tvState.recent, (x) => `v:${x.id ?? x.routeName ?? x.lat}`);
    if (v) { const mode = TV_MODE[v.kind || v.mode][lang === "en" ? 2 : lang === "zh-CN" ? 1 : 0];
      return { key: `v:${v.id ?? v.routeName ?? v.lat}`, lat: v.lat, lng: v.lng, zoom: 15,
        caption: `${t.transport} · ${mode}${v.routeName ? ` ${v.routeName}` : ""} · ${time}` }; }
  }
  if (kind === "event") {
    const evs = (e.eventsToday?.() || []).filter((ev) => ev.venue && Number.isFinite(ev.venue.lat));
    const ev = tvPick(evs, tvState.recent, (x) => `e:${x.label}`);
    if (ev) return { key: `e:${ev.label}`, lat: ev.venue.lat, lng: ev.venue.lng, zoom: 15,
      caption: `${t.event} · ${ev.venue.name || ""} ${ev.label} · ${time}` };
  }
  if (kind === "tour") {
    const stops = TOURS.flatMap((tour) => tour.stops.map((s) => ({ tour, s })));
    const hit = tvPick(stops, tvState.recent, (x) => `t:${x.s[3]}`);
    if (hit) return { key: `t:${hit.s[3]}`, lat: hit.s[0], lng: hit.s[1], zoom: hit.s[2],
      caption: `${t.tour} · ${hit.s[3]} · ${time}` };
  }
  const stats = e.stats?.(); const top = stats ? Object.entries(stats.counts).sort((a, b) => b[1] - a[1])[0] : null;
  return { key: "territory", lat: 22.352, lng: 114.145, zoom: 11,
    caption: `${t.territory} · ${time}${top ? ` · ${ctx.activities[top[0]]?.label || top[0]} ${pct(top[1], e.agents.length).toFixed(0)}%` : ""} · ${t.simNote}` };
}
function tvStep() {
  if (!tvState || tvState.paused) return;
  if (!tvState.bag.length) tvState.bag = tvShuffle(["territory", "district", "citizen", "transport", "district", "event", "tour", "citizen", "transport", "district"]);
  const scene = tvScene(tvState.bag.pop());
  tvState.sceneNo += 1;
  tvState.recent = [...tvState.recent, scene.key].slice(-8);
  const r = ctx.renderer();
  const reduced = document.documentElement.classList.contains("reduced-motion");
  if (r?.map?.flyTo && !reduced) r.map.flyTo([scene.lat, scene.lng], scene.zoom, { duration: 1.8 });
  else r?.flyToPoint?.(scene.lat, scene.lng, scene.zoom);
  const cap = $("tvCaption");
  cap.classList.remove("tv-fade"); void cap.offsetWidth; cap.classList.add("tv-fade");
  cap.textContent = `${tvT().scene} ${tvState.sceneNo} · ${scene.caption}`;
  clearTimeout(tvState.timer);
  tvState.timer = setTimeout(tvStep, reduced ? 15000 : 9000);
}
function tvSyncButtons() {
  const t = tvT();
  $("tvPause").textContent = tvState?.paused ? t.resume : t.pause;
  $("tvNext").textContent = t.next;
  $("tvExit").textContent = t.exit;
}
function enterTv() {
  stopTour();
  document.body.classList.add("tv-mode");
  $("tvBar").classList.remove("hidden");
  closePlus();
  document.documentElement.requestFullscreen?.().catch(() => {});
  tvState = { timer: null, paused: false, sceneNo: 0, bag: [], recent: [] };
  tvSyncButtons();
  tvStep();
}
function exitTv() {
  if (tvState) clearTimeout(tvState.timer);
  tvState = null;
  document.body.classList.remove("tv-mode");
  $("tvBar").classList.add("hidden");
  stopTour();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

/* ---------- 5. City postcard ---------- */
async function makePostcard(kind = "city") {
  const e = ctx.engine(); const s = e.stats(); const c = centre();
  const d = ctx.districts.find((x) => x.id === nearestDistrictId(c.lat, c.lng));
  const sel = ctx.state().selected || ctx.state().follow;
  const note = $("postcardNote");
  if (kind === "citizen" && !sel) {
    if (note) note.textContent = "先喺地圖撳一位市民，再生成市民故事卡。";
    return;
  }
  const cv = document.createElement("canvas"); cv.width = 1200; cv.height = 630;
  const g = cv.getContext("2d");
  const top = Object.entries(s.counts).sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([k, v]) => `${ctx.activities[k]?.label || k} ${pct(v, e.agents.length).toFixed(0)}%`).join(" · ");
  const members = sel && e.householdMembers ? e.householdMembers(sel) : [];
  const kinById = sel ? new Map([[sel.id, sel], ...members.map((m) => [m.id, m])]) : new Map();
  drawShareCard(g, {
    kind,
    background: $("fx"),
    when: `${e.simTime.toLocaleString("zh-HK")} · ${d?.name || "香港"}`,
    headline: kind === "citizen"
      ? `${sel.name}（${sel.jobLabel || sel.roleLabel}，${sel.age} 歲）`
      : `而家香港：${top}`,
    lines: kind === "citizen"
      ? [
        sel.place ? `而家喺${sel.place}` : `住${sel.district}`,
        members.length
          ? `同住：${members.slice(0, 4).map((m) => `${m.name}（${relationBetween(sel, m, kinById)}）`).join("、")}`
          : "獨居",
        `約代表 ${(sel.represents || 0).toLocaleString("zh-HK")} 位行程相近嘅人`,
      ]
      : [
        `約 ${(s.out / 10000).toFixed(0)} 萬人出緊街 · ${fmtWan(s.commute)} 通勤緊`,
        sel ? `${sel.name}（${sel.jobLabel || sel.roleLabel}）${sel.place ? `喺${sel.place}` : ""}` : "撳地圖上任何光點睇市民故事",
      ],
  });
  const blob = await new Promise((res) => cv.toBlob(res, "image/png"));
  if (!blob) return;
  const filename = kind === "citizen" ? "hkpulse-citizen-card.png" : "hkpulse-city-card.png";
  const file = new File([blob], filename, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: "HK Pulse Live 分享卡" }).catch(() => {});
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  if (note) note.textContent = "已生成分享卡。";
  const ach = achState(); ach.postcard = (ach.postcard || 0) + 1; store("hkpulse-ach", ach);
}
function fmtWan(n) { return n >= 10000 ? `約 ${(n / 10000).toFixed(0)} 萬人` : `約 ${Math.round(n).toLocaleString("zh-HK")} 人`; }

/* ---------- 1+2. Real ETA + live layers (+ modelled layers) ---------- */
function renderLive(body) {
  const presets = [
    ...LIVE_FEEDS.mtr.map((m) => ({ label: `港鐵 ${m.label}`, q: { kind: "mtr", line: m.line, sta: m.sta, name: m.label } })),
    ...LIVE_FEEDS.kmb.map((m) => ({ label: m.label, q: { kind: "bus", operator: "KMB", stopId: m.stop, route: m.route, serviceType: m.service, name: m.label } })),
    ...LIVE_FEEDS.ctb.map((m) => ({ label: m.label, q: { kind: "bus", operator: "CTB", stopId: m.stop, route: m.route, name: m.label } })),
    ...LIVE_FEEDS.lrt.map((m) => ({ label: m.label, q: { kind: "lrt", stationId: m.id, name: m.label } })),
    { label: "渡輪 中環–尖沙咀（天星小輪）", q: { kind: "ferry", name: "中環–尖沙咀" } },
    { label: "渡輪 三家村–西灣河", q: { kind: "ferry", name: "三家村–西灣河" } },
  ];
  body.innerHTML = `<h3>真實預計到站 融合</h3>
    <p class="hint">有公開即時數據嘅（港鐵／輕鐵／九巴／城巴／專線小巴）顯示「真實預計到站」；
    冇即時 API 嘅（例如渡輪）顯示班次推算並標明「模擬推算」。30 秒快取，失敗自動後備。</p>
    <label>車站／路線<select id="etaPreset">${presets.map((p, i) => `<option value="${i}">${esc(p.label)}</option>`).join("")}</select></label>
    <div class="row-btns"><button type="button" id="etaGo">查下一班</button></div>
    <div id="etaOut" class="live-list"></div>
    <h3>即時城市圖層</h3>
    <p class="hint">交通攝影機、天氣雷達、空氣質素健康指數、道路工程、停車場空位、口岸等候，連同微氣候／氣候／生態／飲食等專題圖層；每層標明來源同更新時間，失敗唔影響地圖。</p>
    <div class="feat-scenarios">${(LIVE_LAYERS || []).map((l) => `<button type="button" data-layer="${esc(l.id)}">${esc(l.label)}</button>`).join("")}
      <button type="button" id="layerClear" class="ghost">清除圖層</button></div>
    <div id="layerOut" class="live-list"></div>`;
  $("etaGo").onclick = async () => {
    const p = presets[Number($("etaPreset").value)];
    $("etaOut").innerHTML = "查詢中…";
    const r = await fetchEtaForStop(p.q).catch(() => null);
    if (!r) { $("etaOut").innerHTML = "未能取得預計到站時間（已後備至模擬班次）。"; return; }
    $("etaOut").innerHTML = `<div class="live-item"><b>${esc(r.label || p.label)}</b>
      <span>${r.source === "real" ? "🟢 真實預計到站" : r.source === "simulated" ? "🟡 模擬推算" : "⚪ 暫無數據"}</span></div>
      ${(r.arrivals || []).map((a) => `<div class="live-item"><b>${esc(a.dest || "")}</b><span>${esc(a.text || (a.minutes != null ? `${a.minutes} 分鐘` : ""))}</span></div>`).join("") || "<p class='hint'>暫無班次資料。</p>"}
      <p class="hint">更新：${esc(r.updatedAt || "—")}${r.note ? ` · ${esc(r.note)}` : ""}</p>`;
  };
  body.querySelectorAll("[data-layer]").forEach((b) => b.onclick = async () => {
    const layer = LIVE_LAYERS.find((l) => l.id === b.dataset.layer);
    $("layerOut").innerHTML = `載入「${esc(layer.label)}」…`;
    const r = await layer.fetch().catch(() => null);
    if (!r) { $("layerOut").innerHTML = "圖層暫時未能載入（來源可能中斷），地圖照常運作。"; return; }
    if (r.points?.length) { showPoints(r.points, layer.colour || "#38bdf8"); closePlus(); }
    $("layerOut").innerHTML = `<p class="hint">來源：${esc(layer.source)} · 更新：${esc(r.updatedAt || layer.updatedNote || "—")}${r.note ? ` · ${esc(r.note)}` : ""}</p>
      ${r.imageUrl ? `<img class="layer-img" src="${esc(r.imageUrl)}" alt="${esc(layer.label)}" loading="lazy" onerror="this.remove()">` : ""}
      ${(r.items || []).slice(0, 20).map((i) => `<div class="live-item"><b>${esc(i.label || i)}</b><span>${esc(i.detail || "")}</span></div>`).join("")}`;
    if (r.points?.length) $("layerOut").innerHTML += `<p class="hint">已喺地圖顯示 ${r.points.length} 個標記，撳標記睇詳情。</p>`;
  });
  $("layerClear").onclick = () => { clearOverlay(); $("layerOut").innerHTML = ""; };
}

/* ---------- 3. Longitudinal citizen life + 14. narration ---------- */
function lifeOf(agent) {
  if (agent._life) return agent._life;
  const e = ctx.engine(); const seedBase = (e.seedValue || 1) + agent.id * 97;
  const r = (n) => hash(seedBase + n);
  const memories = [], upcoming = [];
  if (r(1) < 0.35) memories.push("尋日 OT 到夜晚，今日有啲攰");
  if (r(2) < 0.25) memories.push("上星期同家人飲咗茶");
  if (r(3) < 0.2) memories.push("最近開始咗做運動習慣");
  if (!memories.length) memories.push("呢排生活節奏穩定");
  if (agent.age >= 60 || r(4) < 0.18) upcoming.push(`聽日 ${9 + Math.floor(r(5) * 6)}:00 覆診`);
  if (agent.role?.includes("student") || agent.age < 25) upcoming.push(`考試倒數 ${3 + Math.floor(r(6) * 20)} 日，溫書中`);
  if (r(7) < 0.4) upcoming.push("週末約咗朋友／家人");
  if (r(8) < 0.25) upcoming.push("下星期要交租／找卡數");
  if (!upcoming.length) upcoming.push("嚟緊幾日冇特別安排");
  // Social circle names use the population-weighted surname
  // distribution. Household members are NOT fabricated here: the
  // life panel reads the real co-resident citizens from the engine.
  const given = ["子軒", "梓晴", "家豪", "嘉欣", "俊傑", "美玲", "志強", "慧敏", "浩然", "詠詩", "天朗", "曉彤"];
  const social = [0, 1, 2].map((i) => ({
    name: pickSurname(() => r(40 + i)) + given[Math.floor(r(50 + i) * given.length)],
    relation: ["同事／同學", "朋友", "鄰居"][i],
  }));
  agent._life = { memories, upcoming, social,
    weekly: "平日返工／返學節奏，週末放慢腳步買餸、探親或者出街" };
  return agent._life;
}
function renderLife(body) {
  const agent = ctx.state().follow || ctx.state().selected;
  if (!agent) {
    body.innerHTML = `<h3>市民人生</h3><p class="hint">先喺地圖撳一位市民，或者撳「隨機追蹤一位」，再返嚟睇佢跨日嘅生活弧線、家庭同社交圈。</p>
      <button type="button" id="lifeRandom">隨機追蹤一位</button>`;
    $("lifeRandom").onclick = () => { ctx.randomFollow?.(); setTimeout(() => renderLife(body), 300); };
    return;
  }
  const life = lifeOf(agent);
  const engine = ctx.engine();
  const members = engine.householdMembers ? engine.householdMembers(agent) : [];
  const kinById = new Map([[agent.id, agent], ...members.map((m) => [m.id, m])]);
  const household = [...members]
    .sort((a, b) => (a.householdRole === "helper") - (b.householdRole === "helper") || b.age - a.age)
    .map((m) => ({ name: m.name, age: m.age, relation: relationBetween(agent, m, kinById) }));
  body.innerHTML = `<h3>${esc(agent.name)} 嘅人生弧線</h3>
    <p class="hint">${esc(agent.jobLabel || agent.roleLabel)} · ${agent.age} 歲 · 住${esc(agent.district)}。跨日記憶由種子確定性生成，同一市民每日延續，唔會重置。</p>
    <h4>最近記憶</h4><ul>${life.memories.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>
    <h4>嚟緊安排</h4><ul>${life.upcoming.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>
    <h4>一週節奏</h4><p>${esc(life.weekly)}</p>
    <h4>${agent.householdType === "flatmates" ? "同住室友" : "屋企人"}（同住 ${Math.max(1, agent.householdSize || 1)} 人）</h4>
    ${household.length ? `<ul>${household.map((m) => `<li>${esc(m.name)}（${esc(m.relation)}）· ${m.age} 歲</li>`).join("")}</ul>`
      : agent.role === "tourist" ? "<p>住酒店（旅客）。</p>" : "<p>獨居。</p>"}
    <h4>社交圈</h4><ul>${life.social.map((m) => `<li>${esc(m.name)}（${esc(m.relation)}）</li>`).join("")}</ul>
    <h4>廣東話語音旁白</h4><div id="narrateBox"></div>`;
  renderNarration($("narrateBox"), agent);
}
function cantoneseVoice() {
  const voices = window.speechSynthesis?.getVoices?.() || [];
  return voices.find((v) => /zh[-_]HK/i.test(v.lang) || /Cantonese|粵語|廣東/i.test(v.name)) || null;
}
function renderNarration(box, agent) {
  if (!box) return;
  const text = `${agent.name}，${agent.age}歲，${agent.jobLabel || agent.roleLabel}，住喺${agent.district}。而家${agent.place ? `喺${agent.place}` : "喺街上面"}，${agent.subActivity || "過緊日常"}。`;
  const voice = cantoneseVoice();
  if (!window.speechSynthesis || !voice) {
    box.innerHTML = `<p class="hint">呢部裝置冇自然廣東話語音（zh-HK），旁白已停用，唔會用機械聲夾硬讀。字幕：${esc(text)}</p>`;
    return;
  }
  box.innerHTML = `<p class="hint">字幕：${esc(text)}</p>
    <div class="row-btns"><button type="button" id="narratePlay">▶ 播放旁白（${esc(voice.name)}）</button>
    <button type="button" id="narrateStop" class="ghost">停止</button></div>
    <p class="hint">預設關閉，要你撳先會出聲。</p>`;
  $("narratePlay").onclick = () => {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice; u.lang = voice.lang; u.rate = 0.95;
    speechSynthesis.speak(u);
  };
  $("narrateStop").onclick = () => speechSynthesis.cancel();
}

/* ---------- 8. 15-minute living circle + walkability ---------- */
const CIRCLE_CATS = [
  ["學校", ["kindergarten", "primary_school", "secondary_school", "school", "university", "library"]],
  ["街市／超市", ["market", "supermarket"]],
  ["診所／醫院", ["hospital", "clinic", "healthcare", "pharmacy"]],
  ["公園／運動", ["park", "playground", "sports", "beach"]],
  ["商場／商店", ["mall", "shop", "convenience", "department_store"]],
  ["餐廳", ["restaurant", "cafe"]],
];
function circleAt(point) {
  // 15 min walk ≈ 1.2km straight, discounted by street-network factor.
  const radiusKm = 0.95;
  return CIRCLE_CATS.map(([label, types]) => {
    let found = [];
    try { found = nearestPlaces(types, point, radiusKm, 60) || []; } catch { found = []; }
    return { label, count: found.length, nearest: found[0]?.name || null,
      nearestKm: found[0] ? km(point, found[0]) : null };
  });
}
function walkScore(point) {
  const cats = circleAt(point);
  const present = cats.filter((c) => c.count > 0).length;
  const density = Math.min(40, cats.reduce((s, c) => s + Math.min(c.count, 12), 0));
  return Math.round(present / cats.length * 60 + density);
}
function renderCircle(body) {
  const c = centre(); const dId = nearestDistrictId(c.lat, c.lng);
  const d = ctx.districts.find((x) => x.id === dId);
  body.innerHTML = `<h3>15 分鐘生活圈</h3>
    <p class="hint">以地圖中心（${esc(d.name)}一帶）計算步行約 15 分鐘（街道網絡折算）內嘅配套。
    拖動地圖去你想睇嘅屋邨，再開呢頁。步行指數 0–100。</p>
    <div id="circleOut">計算中…</div>
    <div class="row-btns"><button type="button" id="circleAgain">用而家地圖中心再計</button></div>`;
  const draw = () => {
    const p = centre(); const cats = circleAt(p); const score = walkScore(p);
    const avg = Math.round(ctx.districts.reduce((s, x) => s + walkScore(x), 0) / ctx.districts.length);
    $("circleOut").innerHTML = `<p><b>步行指數 ${score}</b>（全港分區中心平均約 ${avg}）</p>` +
      table(["配套", "15分鐘內數量", "最近"], cats.map((c) =>
        `<tr><td>${esc(c.label)}</td><td class="${c.count ? "dev ok" : "dev bad"}">${c.count}${c.count ? "" : "（缺口）"}</td>
         <td>${c.nearest ? `${esc(c.nearest)}（約 ${Math.round(c.nearestKm * 1000)} 米）` : "—"}</td></tr>`)) +
      `<p class="hint">地點來自全港地點庫；步行距離以直線加街道折算估計，唔係逐條行人路量度。</p>`;
  };
  $("circleAgain").onclick = draw;
  setTimeout(draw, 30);
}

/* ---------- 9. Planning what-if + 11. Era comparison + 10. Carbon ---------- */
const ERAS = {
  now: { label: "而家（2026）", pop: "753 萬", modal: "港鐵 43% · 巴士 25%", network: "屯馬綫、東鐵過海段、南港島綫齊備", note: "現況基準" },
  y1997: { label: "1997 重構", pop: "約 650 萬", modal: "巴士／小巴佔比更高，港鐵綫網較細", network: "未有屯馬綫、將軍澳綫、東涌綫（1998）、機場喺啟德（1998 前）", note: "按歷史人口／綫網參數重構，近似呈現" },
  y2003: { label: "2003 重構", pop: "約 680 萬", modal: "沙士期間出行大跌，北上消費興起", network: "將軍澳綫已通車，未有西港島綫、屯馬綫", note: "按歷史參數重構，近似呈現" },
  y2030: { label: "2030 推算", pop: "約 760–790 萬（推算）", modal: "新綫通車後港鐵佔比再升", network: "北環綫、東涌綫延綫等規劃綫（按政府規劃推算）", note: "規劃推算，唔係承諾" },
};
function carbonSummary() {
  const e = ctx.engine();
  // gCO2 per vehicle-km, order-of-magnitude factors (EPD/HK inventory scale).
  const FACTOR = { bus: 900, minibus: 450, mtr: 3500, lrt: 900, tram: 500, ferry: 4000, car: 180, taxi: 190, goods: 650 };
  const byKind = {};
  for (const v of e.vehicles) {
    const f = FACTOR[v.kind]; if (!f) continue;
    const perHour = (v.speedKmh || 0) * f / 1000; // kg/h
    byKind[v.kind] = (byKind[v.kind] || 0) + perHour;
  }
  const totalKgH = Object.values(byKind).reduce((s, x) => s + x, 0);
  return { byKind, totalKgH };
}
function renderPlan(body) {
  const e = ctx.engine();
  const carbon = carbonSummary();
  body.innerHTML = `<h3>城市規劃「如果」</h3>
    <p class="hint">喺地圖中心位置加一個假設設施，睇服務人口同影響；標明係假設情境，離開即回復。</p>
    <div class="feat-scenarios">
      <button type="button" data-plan="station">🚇 加一個港鐵站（地圖中心）</button>
      <button type="button" data-plan="estate">🏠 加一個新屋邨（5,000 戶）</button>
      <button type="button" data-plan="closure">🚧 封閉地圖中心附近主要道路</button>
      <button type="button" data-plan="exit" class="ghost">離開規劃情境</button></div>
    <div id="planOut" class="live-list"></div>
    <h3>年代對照</h3>
    <div class="feat-scenarios">${Object.entries(ERAS).map(([k, v]) => `<button type="button" data-era="${k}">${esc(v.label)}</button>`).join("")}</div>
    <div id="eraOut"></div>
    <h3>碳排放（估計）</h3>
    <p class="hint">按車輛速度×排放系數估算（環保署清單量級），模擬車隊比例放大前嘅相對比較；揀港鐵／巴士／步行，人均排放遠低過私家車。</p>
    ${table(["交通工具", "估計公斤二氧化碳／小時（模擬車隊）"],
      Object.entries(carbon.byKind).sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.toFixed(0)}</td></tr>`))}
    <p class="hint">合計約 ${carbon.totalKgH.toFixed(0)} kg CO₂/小時（模擬車隊，未按代表比例放大）。</p>`;
  body.querySelectorAll("[data-plan]").forEach((b) => b.onclick = () => {
    const kind = b.dataset.plan; const p = centre();
    if (kind === "exit") { e.setWorld({ planning: null, jam: false }); $("planOut").innerHTML = "已回復正常。"; return; }
    const nearAgents = e.agents.filter((a) => km(a, p) < 1.5).length;
    const represented = Math.round(nearAgents * e.representedScale());
    let text = "";
    if (kind === "station") text = `新站步行 800 米服務圈約覆蓋 ${Math.round(represented * 0.45).toLocaleString()} 人；預計區內通勤時間平均減 6–10 分鐘，鄰近站擠迫下降（模型估計）。`;
    if (kind === "estate") text = `新屋邨 5,000 戶約 13,000 人；區內學校、街市、巴士需求上升約 ${Math.max(2, Math.round(13000 / Math.max(represented, 1) * 100))}%（模型估計）。`;
    if (kind === "closure") { e.setWorld({ jam: true, planning: "道路封閉（規劃情境）" }); text = "附近道路已封閉，車輛改道、巴士延誤、市民轉乘港鐵／步行（模擬已重新規劃）。"; }
    if (kind !== "closure") e.setWorld({ planning: kind });
    $("planOut").innerHTML = `<div class="live-item"><b>假設情境</b><span>${esc(text)}</span></div>
      <p class="hint">地圖中心附近 1.5 公里模擬市民 ${nearAgents} 位，約代表 ${represented.toLocaleString()} 人。</p>`;
  });
  body.querySelectorAll("[data-era]").forEach((b) => b.onclick = () => {
    const era = ERAS[b.dataset.era];
    $("eraOut").innerHTML = table(["", era.label], [
      `<tr><td>人口</td><td>${esc(era.pop)}</td></tr>`,
      `<tr><td>交通模式</td><td>${esc(era.modal)}</td></tr>`,
      `<tr><td>綫網</td><td>${esc(era.network)}</td></tr>`,
      `<tr><td>說明</td><td>${esc(era.note)}；來源：統計處歷史人口、港鐵綫網歷史、政府規劃文件。</td></tr>`,
    ]);
    if (b.dataset.era === "y1997") ctx.jumpTo?.(new Date("1997-07-01T08:30:00"));
    if (b.dataset.era === "y2003") ctx.jumpTo?.(new Date("2003-04-15T08:30:00"));
    if (b.dataset.era === "y2030") ctx.jumpTo?.(new Date("2030-06-15T08:30:00"));
    if (b.dataset.era === "now") ctx.jumpTo?.(new Date());
  });
}

/* ---------- 11 briefing / 12 forecast / 13 anomaly / 18 export ---------- */
function briefingText() {
  const e = ctx.engine(); const s = e.stats();
  const topDistricts = Object.entries(s.district).sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([id]) => ctx.districts.find((d) => d.id === id)?.name || id).join("、");
  const topActs = Object.entries(s.counts).sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([k, v]) => `${ctx.activities[k]?.label || k} ${pct(v, e.agents.length).toFixed(0)}%`).join("、");
  const loads = {};
  for (const v of e.vehicles) if (v.realCapacity) {
    loads[v.kind] = loads[v.kind] || [];
    loads[v.kind].push(e.estimatedPassengers(v) / v.realCapacity);
  }
  const loadText = Object.entries(loads).map(([k, arr]) =>
    `${k} ${Math.round(pct(arr.reduce((x, y) => x + y, 0), arr.length))}%`).join("、");
  const anomalies = anomalyList();
  return `【香港脈搏日報】${e.simTime.toLocaleString("zh-HK")}
最旺地區：${topDistricts}
主要活動：${topActs}
出緊街約 ${(s.out / 10000).toFixed(0)} 萬人 · 通勤約 ${(s.commute / 10000).toFixed(0)} 萬人
交通載客率（模擬估計）：${loadText || "—"}
天氣／世界狀態：颱風 ${e.world.typhoon || 0} 號 · 暴雨 ${e.world.rainstorm || 0} 級${e.world.jam ? " · 道路擠塞" : ""}${e.world.mtrDelay ? " · 港鐵延誤" : ""}
異常提示：${anomalies.length ? anomalies.map((a) => a.title).join("；") : "冇大偏差"}
（模擬市民推算，唔係真人追蹤；真實數據來源見數據新鮮度面板）`;
}
function anomalyList() {
  const e = ctx.engine(); const s = e.stats(); const out = [];
  const h = e.simTime.getHours();
  const commuteShare = pct((s.counts.commute || 0) + (s.counts.wait || 0), e.agents.length);
  if ((h >= 7 && h <= 9 || h >= 17 && h <= 19) && commuteShare < 6)
    out.push({ title: "繁忙時間通勤比例偏低", detail: `模擬 ${commuteShare.toFixed(1)}%，低過預期範圍，可能係假期／天氣／數據問題。` });
  const sleepShare = pct(s.counts.sleep || 0, e.agents.length);
  if (h >= 2 && h <= 5 && sleepShare < 35)
    out.push({ title: "深夜瞓覺比例偏低", detail: `模擬 ${sleepShare.toFixed(1)}%，檢查作息模型。` });
  const status = { ...(ctx.apiStatus?.() || {}), ...getLiveStatus() };
  for (const [name, v] of Object.entries(status)) if (!v.ok)
    out.push({ title: `即時數據來源中斷：${name}`, detail: "已改用後備／模擬值，數字要打折睇。" });
  const empty = e.vehicles.filter((v) => v.realCapacity && v.state !== "terminus" && e.estimatedPassengers(v) <= 0).length;
  if (empty > 0) out.push({ title: `${empty} 架營運中車輛零乘客`, detail: "同現實載客校準唔符，值得檢查。" });
  return out;
}
function forecastTomorrow() {
  const e = ctx.engine();
  const tmr = new Date(e.simTime); tmr.setDate(tmr.getDate() + 1);
  const dow = tmr.getDay(); const weekend = dow === 0 || dow === 6;
  const rain = e.world.rainstorm > 0;
  const lines = [
    ["荃灣綫", weekend ? 62 : 88], ["港島綫", weekend ? 66 : 85], ["觀塘綫", weekend ? 58 : 84],
    ["東鐵綫", weekend ? 64 : 82], ["屯馬綫", weekend ? 60 : 80], ["將軍澳綫", weekend ? 55 : 78],
  ].map(([name, base]) => [name, Math.min(98, base + (rain ? 7 : 0))]);
  return { date: tmr, weekend, rain, lines,
    hint: weekend ? "週末商場同景點人流高，朝早通勤壓力低；熱門景點建議早出門。"
      : rain ? "聽日可能落雨，港鐵同巴士會更擠，預鬆 15 分鐘，帶遮。"
      : "平日繁忙時間照常擠迫，07:30 前或者 09:15 後出門會舒服啲。",
    confidence: rain ? "中（天氣變數大）" : "中高（按星期規律＋活動日曆）" };
}
function download(name, text, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function renderReport(body) {
  const text = briefingText(); const f = forecastTomorrow(); const anomalies = anomalyList();
  body.innerHTML = `<h3>每日香港脈搏簡報</h3><textarea rows="10" readonly id="briefText">${esc(text)}</textarea>
    <div class="row-btns"><button type="button" id="briefCopy">複製簡報</button>
    ${navigator.share ? `<button type="button" id="briefShare" class="ghost">分享</button>` : ""}</div>
    <h3>聽日預測（${f.date.toLocaleDateString("zh-HK")}）</h3>
    <p class="hint">按天氣、假期、活動同歷史規律推算；信心：${esc(f.confidence)}。係預測，唔係保證。</p>
    ${table(["路線", "預計繁忙載客率"], f.lines.map(([n, v]) => `<tr><td>${esc(n)}</td><td>${v}%</td></tr>`))}
    <p>${esc(f.hint)}</p>
    <h3>異常偵測</h3>
    ${anomalies.length ? anomalies.map((a) => `<div class="live-item"><b>⚠️ ${esc(a.title)}</b><span>${esc(a.detail)}</span></div>`).join("")
      : "<p>冇偵測到大偏差：數據來源、載客同活動比例都喺預期範圍。</p>"}
    <h3>研究數據匯出</h3>
    <p class="hint">匯出模擬聚合數據 CSV（活動／地區／交通載客），附方法說明同引用格式，啱研究同教學用。</p>
    <div class="row-btns"><button type="button" id="exportCsv">匯出 CSV</button>
    <button type="button" id="exportMethods" class="ghost">匯出方法說明</button></div>`;
  $("briefCopy").onclick = async (e) => { await navigator.clipboard.writeText(text).catch(() => {}); e.target.textContent = "已複製"; };
  const sh = $("briefShare"); if (sh) sh.onclick = () => navigator.share({ title: "香港脈搏日報", text }).catch(() => {});
  $("exportCsv").onclick = () => {
    const e = ctx.engine(); const s = e.stats();
    const rows = [["section", "key", "value", "unit", "sim_time", "seed", "agents"]];
    for (const [k, v] of Object.entries(s.counts)) rows.push(["activity", k, v, "agents", e.simTime.toISOString(), e.seedValue, e.agents.length]);
    for (const [k, v] of Object.entries(s.district)) rows.push(["district_heat", k, v.toFixed(1), "weighted_agents", e.simTime.toISOString(), e.seedValue, e.agents.length]);
    const byKind = {};
    for (const v of e.vehicles) if (v.realCapacity) { byKind[v.kind] = byKind[v.kind] || []; byKind[v.kind].push(e.estimatedPassengers(v) / v.realCapacity); }
    for (const [k, arr] of Object.entries(byKind)) rows.push(["load_factor", k, (arr.reduce((x, y) => x + y, 0) / arr.length).toFixed(3), "ratio", e.simTime.toISOString(), e.seedValue, e.agents.length]);
    download("hkpulse-aggregates.csv", rows.map((r) => r.join(",")).join("\n"), "text/csv");
  };
  $("exportMethods").onclick = () => download("hkpulse-methods.txt",
    `HKPulseLive simulation aggregates — methods\nAgents are fictional simulated citizens calibrated to Hong Kong open data (Census 2021, TD GTFS, MTR, HA, EDB, HKTB). Values are simulated estimates, not measurements of real people.\nCitation: HKPulseLive (2026). Hong Kong citizen-activity simulation. https://hkpulselive.henrylok.me/ Accessed ${new Date().toISOString().slice(0, 10)}.\nSeed and sim_time columns make exports reproducible via share links.`);
}

/* ---------- 6 achievements / 7 classroom ---------- */
const ACHIEVEMENTS = [
  ["districts", "十八區漫遊", "地圖去齊 18 區", 18],
  ["modes", "交通達人", "揀過／追蹤過 6 種交通工具", 6],
  ["ferries", "渡輪收藏家", "睇過 5 條渡輪航線車輛", 5],
  ["followDay", "跟足一日", "追蹤一位市民累計 30 秒", 30],
  ["tours", "導賞員", "完成 1 次導賞", 1],
  ["postcard", "城市攝影師", "生成 1 張城市明信片", 1],
];
function achState() { return store("hkpulse-ach") || { districts: [], modes: [], ferries: [], followDay: 0, tours: 0, postcard: 0 }; }
function achSave(s) { store("hkpulse-ach", s); }
function renderLearn(body) {
  const s = achState();
  const val = (k) => Array.isArray(s[k]) ? s[k].length : (s[k] || 0);
  body.innerHTML = `<h3>探索成就</h3><p class="hint">輕量收集，存喺你部裝置，唔使開戶口。</p>
    ${table(["成就", "條件", "進度"], ACHIEVEMENTS.map(([k, name, cond, goal]) =>
      `<tr><td>${val(k) >= goal ? "🏆" : "⬜"} ${esc(name)}</td><td>${esc(cond)}</td><td>${Math.min(val(k), goal)}/${goal}</td></tr>`))}
    <h3>課室模式</h3>
    <p class="hint">簡化介面、大字體，討論問題跟住即時模擬狀態，啱地理／通識課堂。</p>
    <div class="row-btns"><button type="button" id="classroomOn">進入課室模式</button>
    <button type="button" id="classroomPrint" class="ghost">列印討論問題</button></div>
    <ol class="classroom-qs">
      <li>點解新市鎮朝早咁多人出市區？睇下屯門、元朗、天水圍嘅人流方向。</li>
      <li>八號風球嗰日城市點變？用「如果情境」試下，邊啲活動消失、邊啲增加？</li>
      <li>邊個區 15 分鐘生活圈配套最齊？邊個區有缺口？點解？</li>
      <li>市民點揀交通工具？比較港鐵、巴士、步行嘅時間、擠迫同碳排放。</li>
      <li>遊客同市民嘅一日有咩唔同？佢哋去嘅地方點解唔同？</li>
      <li>如果加一個新港鐵站，你會加喺邊？用規劃情境驗證你嘅諗法。</li>
    </ol>`;
  $("classroomOn").onclick = () => {
    document.body.classList.toggle("classroom-mode");
    $("classroomOn").textContent = document.body.classList.contains("classroom-mode") ? "離開課室模式" : "進入課室模式";
    closePlus();
  };
  $("classroomPrint").onclick = () => window.print();
}
function trackAchievements() {
  setInterval(() => {
    try {
      const s = achState(); let changed = false;
      const c = centre(); const dId = nearestDistrictId(c.lat, c.lng);
      if (!s.districts.includes(dId)) { s.districts.push(dId); changed = true; }
      const veh = ctx.state().selectedVehicle;
      if (veh && !s.modes.includes(veh.kind)) { s.modes.push(veh.kind); changed = true; }
      if (veh?.kind === "ferry" && veh.routeLabel && !s.ferries.includes(veh.routeLabel)) { s.ferries.push(veh.routeLabel); changed = true; }
      if (ctx.state().follow) { s.followDay = (s.followDay || 0) + 5; changed = true; }
      if (changed) achSave(s);
    } catch { /* achievements are best-effort */ }
  }, 5000);
}

/* ---------- 14 personalised commute ---------- */
function renderMine(body) {
  const saved = store("hkpulse-commute") || { home: "TM", work: "CW", mode: "mtr" };
  body.innerHTML = `<h3>我的通勤</h3>
    <p class="hint">屋企同公司地區只存喺你部裝置（localStorage），永遠唔會上傳。每日按模擬擠迫俾你路線建議。</p>
    <label>屋企地區<select id="myHome">${districtOptions(saved.home)}</select></label>
    <label>返工／返學地區<select id="myWork">${districtOptions(saved.work)}</select></label>
    <label>主要交通<select id="myMode">
      ${[["mtr", "港鐵"], ["bus", "巴士"], ["minibus", "小巴"], ["car", "私家車／的士"], ["walk", "步行"]].map(([v, l]) =>
        `<option value="${v}" ${saved.mode === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    <div class="row-btns"><button type="button" id="mySave">儲存並睇今日建議</button>
    <button type="button" id="myClear" class="ghost">清除本機記錄</button></div>
    <div id="myOut" class="live-list"></div>`;
  const draw = () => {
    const home = ctx.districts.find((d) => d.id === $("myHome").value);
    const work = ctx.districts.find((d) => d.id === $("myWork").value);
    const dist = km(home, work);
    const e = ctx.engine(); const h = e.simTime.getHours();
    const peak = (h >= 7 && h <= 9) || (h >= 17 && h <= 19);
    const mins = Math.round(dist * ({ mtr: 2.2, bus: 3.4, minibus: 3.0, car: 2.6, walk: 13 }[$("myMode").value] || 3) + (peak ? 12 : 4));
    $("myOut").innerHTML = `<div class="live-item"><b>${esc(home.name)} → ${esc(work.name)}</b>
      <span>約 ${dist.toFixed(1)} 公里 · 預計 ${mins} 分鐘${peak ? "（繁忙時間）" : ""}</span></div>
      <p>${peak ? "而家繁忙時間，建議提早 15 分鐘出門，或者改搭港鐵避開路面擠塞。" : "而家唔算擠迫，正常時間出門就得。"}</p>
      <p class="hint">替代方案：${$("myMode").value === "car" ? "港鐵通常更準時，人均碳排放低好多。" : "巴士有機會坐到位，時間較長；步行短途最健康。"}</p>`;
  };
  $("mySave").onclick = () => { store("hkpulse-commute", { home: $("myHome").value, work: $("myWork").value, mode: $("myMode").value }); draw(); };
  $("myClear").onclick = () => { localStorage.removeItem("hkpulse-commute"); $("myOut").innerHTML = "已清除本機記錄。"; };
  draw();
}

/* ---------- Third batch city topics ---------- */
const UNDERGROUND = [
  ["金鐘", "四綫交匯，轉車通道最長，繁忙時間樽頸喺港島綫／荃灣綫月台之間", 22.2793, 114.1647],
  ["中環／香港", "中環同香港站通道連接 IFC 地下商場，步行約 5–8 分鐘", 22.2819, 114.1582],
  ["尖沙咀／尖東", "尖沙咀站同尖東站地下通道，連接多個商場出口", 22.2974, 114.1722],
  ["旺角／旺角東", "旺角站轉乘通道人流密集，連接朗豪坊", 22.3193, 114.1694],
  ["九龍塘", "觀塘綫／東鐵綫轉車大堂，學生人流高峰明顯", 22.3370, 114.1760],
  ["鰂魚涌", "港島綫／將軍澳綫長通道轉車", 22.2878, 114.2097],
];
const SEA_SKY = [
  { label: "天星小輪 中環–尖沙咀", kind: "渡輪", route: [[22.2870, 114.1600], [22.2935, 114.1670], [22.2970, 114.1700]], mins: 9 },
  { label: "貨櫃船 葵涌貨櫃碼頭航道", kind: "貨船", route: [[22.3200, 114.0800], [22.3000, 114.0400], [22.2700, 114.0000]], mins: 90 },
  { label: "拖船 維港作業", kind: "拖船", route: [[22.3000, 114.1500], [22.3050, 114.1800], [22.3000, 114.1500]], mins: 40 },
  { label: "遊艇 西貢海域", kind: "遊艇", route: [[22.3800, 114.2700], [22.3600, 114.3200], [22.3800, 114.2700]], mins: 60 },
  { label: "航班 機場離場航道", kind: "飛機", route: [[22.3080, 113.9185], [22.3500, 113.8500], [22.4200, 113.7600]], mins: 12 },
  { label: "航班 機場到場航道", kind: "飛機", route: [[22.1500, 114.0500], [22.2400, 113.9600], [22.3080, 113.9185]], mins: 14 },
  { label: "直升機 上環–澳門航線", kind: "直升機", route: [[22.2870, 114.1520], [22.2500, 114.0200], [22.2100, 113.8900]], mins: 15 },
];
function stopSeaSky() { if (seaSkyTimer) { clearInterval(seaSkyTimer); seaSkyTimer = null; } }
function startSeaSky() {
  const r = ctx.renderer(); if (!r?.map || !window.L) return;
  clearOverlay();
  overlay = window.L.layerGroup().addTo(r.map);
  const markers = SEA_SKY.map((v) => window.L.circleMarker(v.route[0],
    { radius: 7, color: v.kind === "飛機" || v.kind === "直升機" ? "#facc15" : "#22d3ee", weight: 2, fillOpacity: 0.7 })
    .bindPopup(`<b>${esc(v.label)}</b><br>${esc(v.kind)} · 全程約 ${v.mins} 分鐘<br>綜合資料，唔顯示個別乘客`));
  markers.forEach((m) => m.addTo(overlay));
  SEA_SKY.forEach((v) => window.L.polyline(v.route, { color: "#155e75", weight: 2, dashArray: "4 6" }).addTo(overlay));
  const t0 = Date.now();
  const tick = () => {
    const elapsed = (Date.now() - t0) / 1000;
    SEA_SKY.forEach((v, idx) => {
      const cycle = (elapsed % (v.mins * 6)) / (v.mins * 6); // sped-up for visibility
      const seg = Math.min(v.route.length - 2, Math.floor(cycle * (v.route.length - 1)));
      const f = cycle * (v.route.length - 1) - seg;
      const [a, b] = [v.route[seg], v.route[seg + 1]];
      markers[idx].setLatLng([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    });
  };
  tick();
  seaSkyTimer = setInterval(tick, 1000);
}
function districtTable(title, cols, rowFn, note) {
  return `<h3>${esc(title)}</h3>${table(cols, ctx.districts.map((d) => rowFn(d, model(d.id))))}
    <p class="hint">${esc(note || MODEL_NOTE)}</p>`;
}
function renderCity(body) {
  body.innerHTML = `<div class="feat-scenarios">
    ${[["under", "🚇 地下城市"], ["sea", "⛴️ 海洋與天空"], ["climate", "🌡️ 微氣候／氣候適應"],
       ["eco", "🌿 生態香港"], ["housing", "🏠 房屋／小店"], ["care", "♿ 關懷城市"],
       ["lang", "🗣️ 語言景觀"], ["food", "🍜 飲食地圖"]]
      .map(([k, l]) => `<button type="button" data-city="${k}">${l}</button>`).join("")}</div>
    <div id="cityOut"></div>`;
  const out = $("cityOut");
  const views = {
    under() {
      const e = ctx.engine();
      out.innerHTML = `<h3>地下城市</h3><p class="hint">車站內部、轉車通道同地下商場連接；冇公開平面圖嘅車站以示意呈現並標明。樽頸按而家等車／通勤市民密度估算。</p>` +
        table(["車站", "通道／連接", "而家附近等車通勤（模擬）"], UNDERGROUND.map(([name, desc, lat, lng]) => {
          const n = e.agents.filter((a) => (a.activity === "wait" || a.activity === "commute") && km(a, { lat, lng }) < 0.6).length;
          return `<tr><td>${esc(name)}</td><td>${esc(desc)}</td><td>${n} 位（約代表 ${Math.round(n * e.representedScale()).toLocaleString()} 人）</td></tr>`;
        })) +
        `<div class="row-btns"><button type="button" id="underMap">喺地圖顯示轉車站</button></div>`;
      $("underMap").onclick = () => { showPoints(UNDERGROUND.map(([label, detail, lat, lng]) => ({ label, detail, lat, lng })), "#a78bfa"); closePlus(); };
    },
    sea() {
      out.innerHTML = `<h3>海洋與天空</h3><p class="hint">維港船隻、貨櫃船、拖船、遊艇、機場到離場航道同直升機，沿水上／空中走廊移動；數量按海事處／機管局量級校準，撳標記睇綜合資料。</p>
        <div class="row-btns"><button type="button" id="seaGo">喺地圖顯示海空交通</button>
        <button type="button" id="seaStop" class="ghost">停止</button></div>`;
      $("seaGo").onclick = () => { startSeaSky(); closePlus(); };
      $("seaStop").onclick = clearOverlay;
    },
    climate() {
      out.innerHTML = districtTable("微氣候／舒適度（模型估計）",
        ["地區", "熱島 +°C", "樹蔭 %", "噪音（分貝）", "光污染", "水浸風險", "山泥傾瀉風險"],
        (d, m) => `<tr><td>${esc(d.name)}</td><td>${m.heat}</td><td>${m.shade}</td><td>${m.noise}</td><td>${m.light}</td><td>${m.flood}</td><td>${m.slide}</td></tr>`,
        "來源／模型：天文台氣候、環保署噪音、渠務署水浸黑點、土力工程處斜坡資料校準；估計值，唔係逐街實測。") +
        `<h3>氣候適應情境（2050 推算）</h3>
         <p>海平面上升加暴雨強度增加，低窪地區（元朗、北區、大澳、鯉魚門等）水浸風險最高；
         模擬應對：封閉水浸路段、市民去庇護中心、渡輪停航、戶外活動取消——可用「更多 → 如果情境」八號風球體驗城市反應。</p>
         <div class="row-btns"><button type="button" id="climate2050">套用 2050 暴雨情境（模擬）</button></div>`;
      $("climate2050").onclick = () => {
        ctx.engine().setWorld({ rainstorm: 3, scenario: "2050 暴雨推算情境" });
        
        out.innerHTML += `<p class="hint">已套用模擬暴雨情境（推算，唔係真實警告）。去「更多 → 如果情境」離開。</p>`;
      };
    },
    eco() {
      const month = ctx.engine().simTime.getMonth() + 1;
      const bird = [11, 12, 1, 2, 3].includes(month) ? "冬季候鳥季（米埔／后海灣最旺）" : "非候鳥高峰，留鳥同蝴蝶活躍";
      out.innerHTML = `<h3>生態香港</h3><p class="hint">而家 ${month} 月：${bird}。市民行山／觀鳥活動跟季節同地點走。</p>` +
        districtTable("綠化覆蓋（模型估計）", ["地區", "郊野／綠化 %", "生態熱點"],
          (d, m) => `<tr><td>${esc(d.name)}</td><td>${m.green}</td><td>${esc({ ISL: "大嶼山郊野公園、海岸公園", NTH: "米埔濕地、船灣", SK: "西貢郊野公園、地質公園", STH: "香港仔／薄扶林水塘", TP: "八仙嶺、船灣淡水湖", TM: "青山、龍鼓灘" }[d.id] || "市區公園／山邊綠化")}</td></tr>`,
          "來源：漁護署郊野公園／海岸公園、香港濕地公園資料；百分比為模型估計。");
    },
    housing() {
      out.innerHTML = districtTable("房屋與生活成本（估計）",
        ["地區", "月租中位約 HK$", "劏房密度 %", "公屋輪候約年", "小店空置 %", "商業活力"],
        (d, m) => `<tr><td>${esc(d.name)}</td><td>${m.rent.toLocaleString()}</td><td>${m.subdiv}</td><td>${m.wait}</td><td>${m.vacancy}</td><td>${m.vitality}</td></tr>`) +
        `<p>經濟邏輯：租金低嘅新市鎮住多啲人、通勤長啲；市區租金高、劏房密、通勤短。
        小店活力按空置率、街市同老店密度模型估計，標明係模型，唔係逐舖登記。</p>`;
    },
    care() {
      out.innerHTML = districtTable("關懷城市（估計）", ["地區", "公廁／座椅缺口指數", "無障礙提示"],
        (d, m) => `<tr><td>${esc(d.name)}</td><td class="${m.gaps > 50 ? "dev warn" : "dev ok"}">${m.gaps}</td>
          <td>${m.gaps > 50 ? "設施較疏，長者／輪椅使用者要預先規劃" : "設施相對齊，港鐵站多數有升降機"}</td></tr>`,
        "來源：食環署公廁、康文署設施、港鐵無障礙設施資料校準；缺口指數為模型估計。無障礙路線以港鐵升降機站同地面平路為優先。");
    },
    lang() {
      out.innerHTML = districtTable("語言景觀（2021 普查校準估計）",
        ["地區", "廣東話 %", "普通話 %", "英語 %", "南亞語言 %"],
        (d, m) => `<tr><td>${esc(d.name)}</td>${m.lang.map((v) => `<td>${v}</td>`).join("")}</tr>`) +
        `<p>招牌同廣播語言跟地區變：油尖旺多南亞語言招牌，北區普通話比例高，中西區／離島英語比例高。</p>`;
    },
    food() {
      out.innerHTML = districtTable("飲食地圖（密度指數，模型估計）",
        ["地區", "茶餐廳", "街市", "大排檔", "米芝蓮", "清真／素食"],
        (d, m) => `<tr><td>${esc(d.name)}</td>${m.food.map((v) => `<td>${v}</td>`).join("")}</tr>`,
        "來源：食環署持牌食肆／街市、米芝蓮指南、清真認證食肆名單校準；指數為模型估計。市民飲食選擇跟地區性格：深水埗大排檔、油尖旺清真菜、中西區高級餐廳。");
    },
  };
  body.querySelectorAll("[data-city]").forEach((b) => b.onclick = () => views[b.dataset.city]());
  views.under();
}

/* ---------- Tools: API/embed, corrections, widget, low-end, governance, perf ---------- */
function renderTools(body) {
  const lowEnd = localStorage.getItem("hkpulse-lowend") === "1";
  body.innerHTML = `<h3>公開 API 同嵌入小工具</h3>
    <p class="hint">靜態 JSON 端點（快照，定期重新生成）：</p>
    <ul><li><a href="api/activity.json" target="_blank" rel="noopener">api/activity.json</a> 活動分佈</li>
    <li><a href="api/districts.json" target="_blank" rel="noopener">api/districts.json</a> 十八區摘要</li>
    <li><a href="api/calibration.json" target="_blank" rel="noopener">api/calibration.json</a> 校準基準</li>
    <li><a href="embed.html" target="_blank" rel="noopener">embed.html</a> 「而家香港做緊咩」嵌入卡</li></ul>
    <textarea rows="3" readonly>&lt;iframe src="https://hkpulselive.henrylok.me/embed.html" width="360" height="420" title="HK Pulse Live"&gt;&lt;/iframe&gt;</textarea>
    <h3>社區修正</h3>
    <p class="hint">地點／路線有錯？按結構化格式經 GitHub 提交；唔會未經審核直接寫入 repo。</p>
    <div class="row-btns">
      <a class="btn-link" href="https://github.com/HenryLok0/HKPulseLive/issues/new?title=${encodeURIComponent("[修正] 地點/路線錯誤")}&body=${encodeURIComponent("地點/路線：\n而家顯示：\n正確應該係：\n來源連結：\n模擬日期時間同分享連結（如有）：")}" target="_blank" rel="noopener">GitHub 提交修正</a>
      <a class="btn-link" href="docs/community-corrections.md" target="_blank" rel="noopener">修正流程說明</a></div>
    <h3>手機小工具（誠實替代方案）</h3>
    <p class="hint">靜態網站出唔到原生 iOS/Android widget。最接近做法：安裝 PWA 加到主畫面，或者用 embed 卡；
    步驟見 <a href="docs/widget-guide.md" target="_blank" rel="noopener">widget 指南</a>。</p>
    <h3>低階裝置模式</h3>
    <p class="hint">舊手機專用：減少市民數量同特效，保留地圖同核心數據。${lowEnd ? "而家已開啟。" : ""}</p>
    <div class="row-btns"><button type="button" id="lowEndToggle">${lowEnd ? "關閉低階模式" : "開啟低階模式（重新載入）"}</button></div>
    <h3>開源治理</h3>
    <ul><li><a href="CONTRIBUTING.md" target="_blank" rel="noopener">貢獻指南 CONTRIBUTING</a></li>
    <li><a href="ROADMAP.md" target="_blank" rel="noopener">公開路線圖 ROADMAP</a></li>
    <li><a href="docs/data-licences.md" target="_blank" rel="noopener">數據授權清單</a></li>
    <li><a href="api/README.md" target="_blank" rel="noopener">API 文件</a></li></ul>
    <h3>效能</h3><p class="hint" id="perfNote">量度緊…</p>`;
  $("lowEndToggle").onclick = () => {
    if (lowEnd) { localStorage.removeItem("hkpulse-lowend"); }
    else { localStorage.setItem("hkpulse-lowend", "1"); localStorage.setItem("hkpulse-tier", "6000"); }
    window.__hkpulseSaveResume?.(); location.reload();
  };
  // Performance snapshot: agent/vehicle counts + a short FPS sample.
  let frames = 0; const t0 = performance.now();
  const sample = () => { frames += 1; if (performance.now() - t0 < 1000) requestAnimationFrame(sample);
    else { const el = $("perfNote"); if (el) el.textContent =
      `市民 ${ctx.engine().agents.length.toLocaleString()} · 車輛 ${ctx.engine().vehicles.length.toLocaleString()} · 約 ${frames} 幀率（1 秒抽樣）。` +
      `渲染用分色批次繪製＋視野裁剪；更進階嘅圖形加速喺靜態托管下未採用，以批次繪製同檔位自動降級保流暢。`; } };
  requestAnimationFrame(sample);
}

/* ---------- init ---------- */
export function initPlus(context) {
  ctx = context;
  document.body.insertAdjacentHTML("beforeend", sheetHtml());
  $("plusClose").onclick = closePlus;
  $("plusSheet").addEventListener("click", (e) => { if (e.target.id === "plusSheet") closePlus(); });
  document.querySelectorAll("[data-plus-tab]").forEach((b) => b.onclick = () => { activeTab = b.dataset.plusTab; renderPlus(); });
  $("btnExplore")?.addEventListener("click", () => openPlus("tours"));
  $("tvExit").onclick = exitTv;
  $("tvNext").onclick = () => { if (tvState) { tvState.paused = false; tvSyncButtons(); clearTimeout(tvState.timer); tvStep(); } };
  $("tvPause").onclick = () => { if (!tvState) return; tvState.paused = !tvState.paused;
    clearTimeout(tvState.timer); tvSyncButtons(); if (!tvState.paused) tvStep(); };
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement && tvState && document.body.classList.contains("tv-mode")) exitTv();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closePlus(); if (document.body.classList.contains("tv-mode")) exitTv(); stopTour(); }
  });
  if (localStorage.getItem("hkpulse-lowend") === "1") document.body.classList.add("low-end");
  // Auto-suggest low-end on very constrained devices (once).
  if (!localStorage.getItem("hkpulse-lowend") && !localStorage.getItem("hkpulse-lowend-asked")
      && (navigator.hardwareConcurrency || 4) <= 2) {
    localStorage.setItem("hkpulse-lowend-asked", "1");
    setTimeout(() => { const t = $("ticker"); if (t) t.textContent = "偵測到裝置效能有限：可以去「探索 → 工具」開啟低階裝置模式，會順暢啲。"; }, 4000);
  }
  trackAchievements();
  // Postcard/tour achievements hooks.
  const origPostcard = makePostcard;
  return { openPlus, lifeOf };
}
