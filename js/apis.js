/* Fetch Hong Kong public live APIs (DATA.GOV.HK catalogue audit:
 * data/datagov-inventory.json, 121 datasets evaluated). All calls fail
 * soft so the map still runs offline; stale/simulated values are
 * labelled in the UI. Sources: HKO, EPD AQHI, MTR, KMB, Citybus,
 * Transport Department, Immigration Department, Hospital Authority. */

import { LIVE_FEEDS, STATIONS } from "./data.js?v=20261223i";

const status = {};

function mark(name, ok, detail = "") {
  status[name] = { ok, detail, at: Date.now() };
}

async function getJson(url, name) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${name} ${res.status}`);
  return res.json();
}

async function getText(url, name) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${name} ${res.status}`);
  return res.text();
}

function parseXml(text) {
  return new DOMParser().parseFromString(text, "text/xml");
}

export function getApiStatus() {
  return status;
}

export async function fetchWeather() {
  try {
    const [now, warn, flw] = await Promise.all([
      getJson("https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=tc", "hko"),
      getJson("https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=warnsum&lang=tc", "hko"),
      getJson("https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=flw&lang=tc", "hko"),
    ]);
    const temp = now.temperature?.data?.find((d) => d.place === "香港天文台")?.value
      ?? now.temperature?.data?.[0]?.value;
    const humidity = now.humidity?.data?.[0]?.value;
    const rainMax = Math.max(0, ...(now.rainfall?.data || []).map((d) => Number(d.max) || 0));
    const warnings = Object.values(warn || {}).filter((w) => w && w.code);
    mark("天文台天氣", true, `${temp ?? "?"}°C`);
    const uv = now.uvindex?.data?.[0]?.value ?? null;
    return { temp, humidity, rainMax, uv, warnings, forecast: flw.forecastDesc || "", icon: now.icon?.[0], updateTime: now.updateTime };
  } catch (err) {
    mark("天文台天氣", false, "未能連接");
    return null;
  }
}

export async function fetchAqhi() {
  try {
    const rows = await getJson("https://dashboard.data.gov.hk/api/aqhi-individual?format=json", "aqhi");
    const avg = rows.reduce((s, r) => s + Number(r.aqhi || 0), 0) / Math.max(rows.length, 1);
    mark("空氣質素 AQHI", true, `平均 ${avg.toFixed(1)}`);
    return { rows, avg };
  } catch {
    mark("空氣質素 AQHI", false, "未能連接");
    return null;
  }
}

export async function fetchMtr() {
  const out = [];
  let delay = false;
  const delayedLines = [];
  try {
    const results = await Promise.all(LIVE_FEEDS.mtr.map(async (item) => {
      const url = `https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=${item.line}&sta=${item.sta}&lang=TC`;
      const data = await getJson(url, "mtr");
      if (data.isdelay === "Y") {
        delay = true;
        delayedLines.push(item.line);
      }
      const key = `${item.line}-${item.sta}`;
      const block = data.data?.[key] || {};
      const trains = [...(block.UP || []), ...(block.DOWN || [])]
        .filter((t) => t.valid !== "N")
        .slice(0, 2)
        .map((t) => `${STATIONS[t.dest]?.name || t.dest} ${t.ttnt}分`);
      return {
        label: item.label,
        text: trains.join(" / ") || data.message || "暫無班次",
        delay: data.isdelay === "Y",
        line: item.line,
        sta: item.sta,
        lat: STATIONS[item.sta]?.lat,
        lng: STATIONS[item.sta]?.lng,
      };
    }));
    out.push(...results);
    mark("港鐵下一班車", true, delay ? "有延誤" : "正常");
    return { items: out, delay, delayedLines: [...new Set(delayedLines)] };
  } catch {
    mark("港鐵下一班車", false, "未能連接");
    return { items: out, delay: false, delayedLines: [] };
  }
}

export async function fetchBuses() {
  const items = [];
  try {
    const kmb = await Promise.all(LIVE_FEEDS.kmb.map(async (item) => {
      const url = `https://data.etabus.gov.hk/v1/transport/kmb/eta/${item.stop}/${item.route}/${item.service}`;
      const data = await getJson(url, "kmb");
      const etas = (data.data || []).filter((r) => r.eta).slice(0, 2).map((r) => etaMin(r.eta));
      return { label: item.label, text: etas.join(" / ") || "暫無班次" };
    }));
    items.push(...kmb);
    mark("九巴到站", true, "已更新");
  } catch {
    mark("九巴到站", false, "未能連接");
  }
  try {
    const ctb = await Promise.all(LIVE_FEEDS.ctb.map(async (item) => {
      const url = `https://rt.data.gov.hk/v2/transport/citybus/eta/CTB/${item.stop}/${item.route}`;
      const data = await getJson(url, "ctb");
      const etas = (data.data || []).filter((r) => r.eta).slice(0, 2).map((r) => etaMin(r.eta));
      return { label: item.label, text: etas.join(" / ") || "暫無班次" };
    }));
    items.push(...ctb);
    mark("城巴到站", true, "已更新");
  } catch {
    mark("城巴到站", false, "未能連接");
  }
  return items;
}

export async function fetchLrt() {
  try {
    const items = await Promise.all(LIVE_FEEDS.lrt.map(async (item) => {
      const data = await getJson(`https://rt.data.gov.hk/v1/transport/mtr/lrt/getSchedule?station_id=${item.id}`, "lrt");
      const first = data.platform_list?.[0]?.route_list?.[0];
      const text = first ? `${first.route_no} ${first.dest_ch} ${first.time_ch}` : "暫無班次";
      return { label: item.label, text };
    }));
    mark("輕鐵到站", true, "已更新");
    return items;
  } catch {
    mark("輕鐵到站", false, "未能連接");
    return [];
  }
}

export async function fetchJourney() {
  try {
    const xml = parseXml(await getText("https://resource.data.one.gov.hk/td/jss/Journeytimev2.xml", "td"));
    const nodes = [...xml.getElementsByTagName("jtis_journey_time")];
    const wanted = ["H1-CH", "H2-EH", "H3-WH", "SJ1-CH"];
    const items = [];
    let slow = false;
    for (const node of nodes) {
      const loc = node.getElementsByTagName("LOCATION_ID")[0]?.textContent;
      const dest = node.getElementsByTagName("DESTINATION_ID")[0]?.textContent;
      const key = `${loc}-${dest}`;
      if (!wanted.includes(key)) continue;
      const mins = node.getElementsByTagName("JOURNEY_DATA")[0]?.textContent;
      const colour = node.getElementsByTagName("COLOUR_ID")[0]?.textContent;
      if (Number(colour) >= 3) slow = true;
      items.push({ key, mins, colour });
    }
    mark("行車時間", true, slow ? "部分擠塞" : "大致暢順");
    return { items, slow };
  } catch {
    mark("行車時間", false, "未能連接");
    return { items: [], slow: false };
  }
}

export async function fetchTrafficNews() {
  try {
    const xml = parseXml(await getText("https://resource.data.one.gov.hk/td/tc/specialtrafficnews.xml", "tdnews"));
    const msgs = [...xml.getElementsByTagName("message")].slice(0, 4).map((n) =>
      n.getElementsByTagName("ChinShort")[0]?.textContent?.replace(/\s+/g, " ").trim()
    ).filter(Boolean);
    mark("特別交通消息", true, `${msgs.length} 則`);
    return msgs;
  } catch {
    mark("特別交通消息", false, "未能連接");
    return [];
  }
}

export async function fetchBorders() {
  try {
    const data = await getJson("https://secure1.info.gov.hk/immd/mobileapps/2bb9ae17/data/CPQueueTimeR.json", "immd");
    mark("口岸輪候", true, "已更新");
    return data;
  } catch {
    mark("口岸輪候", false, "跨域限制，改用時段推估");
    return null;
  }
}

export async function fetchAe() {
  try {
    const data = await getJson("https://www.ha.org.hk/opendata/aed/aedwtdata2-tc.json", "ae");
    mark("急症室輪候", true, "已更新");
    return data.waitTime || [];
  } catch {
    mark("急症室輪候", false, "未能連接");
    return [];
  }
}

function etaMin(iso) {
  const diff = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (!Number.isFinite(diff)) return "—";
  if (diff <= 0) return "即將到達";
  return `${diff} 分鐘`;
}

export function warningToWorld(warnings = []) {
  const codes = warnings.map((w) => w.code);
  let typhoon = 0;
  if (codes.includes("TC10")) typhoon = 10;
  else if (codes.includes("TC9")) typhoon = 9;
  else if (codes.includes("TC8NE") || codes.includes("TC8NW") || codes.includes("TC8SE") || codes.includes("TC8SW") || codes.includes("TC8")) typhoon = 8;
  else if (codes.includes("TC3")) typhoon = 3;
  else if (codes.includes("TC1")) typhoon = 1;

  let rainstorm = 0;
  if (codes.includes("WRAINB")) rainstorm = 3;
  else if (codes.includes("WRAINR")) rainstorm = 2;
  else if (codes.includes("WRAINA") || codes.includes("WRAIN")) rainstorm = 1;
  else {
    const rain = warnings.find((w) => String(w.code || "").startsWith("WRAIN"));
    const rainType = `${rain?.type || ""} ${rain?.name || ""}`;
    if (rainType.includes("黑") || rainType.includes("Black")) rainstorm = 3;
    else if (rainType.includes("紅") || rainType.includes("Red")) rainstorm = 2;
    else if (rain) rainstorm = 1;
  }

  return {
    typhoon,
    rainstorm,
    cold: codes.includes("WCOLD"),
    hot: codes.includes("WHOT"),
    monsoon: codes.includes("WMSGNL"),
    names: warnings.map((w) => w.name),
  };
}
