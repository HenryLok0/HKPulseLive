#!/usr/bin/env node
/*
 * Build-time concert snapshot from artists.rocks (third-party source,
 * NOT open data). Non-commercial simulation; attribution + link back
 * shown in the UI and docs/open-data.md.
 *
 * Only factual fields are kept: name, date/time, venue. No
 * descriptions, images or ticket data. Low frequency: run weekly
 * with the data pipeline, never from the browser. Fail-soft: if the
 * source is unreachable or blocked, the previous data/concerts.json
 * snapshot is kept untouched and the script exits 0.
 */
import fs from "fs";

const SOURCE_URL = "https://artists.rocks/zh/gigs/hk/";
const OUT = "data/concerts.json";

// Known venues: coordinates/capacity/station for crowd modelling.
// Unmatched venues are kept for listing only (no crowd) unless they
// look like a Hong Kong venue we can place.
const VENUES = [
  [/啟德體育園.*主場館|Kai Tak Stadium/i, { venueId: "kaiTakStadium", lat: 22.3225, lng: 114.2035, capacity: 50000, station: "啟德站" }],
  [/啟德體藝館|Kai Tak Arena/i, { venueId: "kaiTakArena", lat: 22.325, lng: 114.2, capacity: 10000, station: "啟德站" }],
  [/香港體育館|紅館|Hong Kong Coliseum/i, { venueId: "coliseum", lat: 22.3015, lng: 114.182, capacity: 12500, station: "紅磡站" }],
  [/亞洲國際博覽館|AsiaWorld/i, { venueId: "awe", lat: 22.3215, lng: 113.941, capacity: 14000, station: "博覽館站" }],
  [/會議展覽中心|HKCEC/i, { venueId: "hkcec", lat: 22.283, lng: 114.173, capacity: 8000, station: "會展站" }],
  [/香港大球場|Hong Kong Stadium/i, { venueId: "hkStadium", lat: 22.2725, lng: 114.1885, capacity: 40000, station: "銅鑼灣站" }],
  [/伊利沙伯體育館|Queen Elizabeth Stadium/i, { venueId: "qeStadium", lat: 22.2745, lng: 114.1805, capacity: 3500, station: "灣仔站" }],
  [/文化中心.*音樂廳|Cultural Centre.*Concert Hall/i, { venueId: "hkcc", lat: 22.2943, lng: 114.1702, capacity: 2019, station: "尖沙咀站" }],
  [/文化中心|Cultural Centre/i, { venueId: "hkcc", lat: 22.2943, lng: 114.1702, capacity: 1734, station: "尖沙咀站" }],
  [/大會堂.*演奏廳|City Hall.*Recital/i, { venueId: "cityHall", lat: 22.2823, lng: 114.1615, capacity: 463, station: "中環站" }],
  [/麥花臣|MacPherson/i, { venueId: "macpherson", lat: 22.3193, lng: 114.1726, capacity: 1500, station: "旺角站" }],
  [/西九|戲曲中心|自由空間|Freespace/i, { venueId: "westK", lat: 22.303, lng: 114.16, capacity: 10000, station: "九龍站" }],
  [/中環海濱|Central Harbourfront/i, { venueId: "centralHarbourfront", lat: 22.2865, lng: 114.1625, capacity: 30000, station: "中環站" }],
  [/荃灣大會堂|Tsuen Wan Town Hall/i, { venueId: "tsuenWanTownHall", lat: 22.3711, lng: 114.1128, capacity: 1414, station: "荃灣站" }],
  [/沙田大會堂|Sha Tin Town Hall/i, { venueId: "shaTinTownHall", lat: 22.3814, lng: 114.1899, capacity: 1372, station: "沙田站" }],
  [/屯門大會堂|Tuen Mun Town Hall/i, { venueId: "tuenMunTownHall", lat: 22.3918, lng: 113.9768, capacity: 1390, station: "屯門站" }],
  [/元朗劇院|Yuen Long Theatre/i, { venueId: "yuenLongTheatre", lat: 22.4415, lng: 114.0229, capacity: 923, station: "朗屏站" }],
  [/高山劇場|Ko Shan Theatre/i, { venueId: "koShan", lat: 22.3137, lng: 114.1856, capacity: 1031, station: "土瓜灣站" }],
];

export function matchVenue(name) {
  for (const [re, meta] of VENUES) if (re.test(name || "")) return meta;
  return null;
}

export function parseConcerts(html, todayKey) {
  const blocks = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)];
  const raw = [];
  for (const [, body] of blocks) {
    try {
      const data = JSON.parse(body);
      const items = Array.isArray(data) ? data : data["@graph"] || [data];
      for (const item of items) {
        if (item && /Event/i.test(item["@type"] || "")) raw.push(item);
      }
    } catch { /* ignore malformed block */ }
  }
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const title = String(item.name || "").trim();
    const start = String(item.startDate || "");
    const venue = String(item.location?.name || "").trim();
    const where = `${venue} ${item.location?.address?.addressLocality || ""} ${item.location?.address?.addressCountry || ""}`;
    if (!title || !venue || !/^\d{4}-\d{2}-\d{2}/.test(start)) continue;
    if (/testing/i.test(title)) continue;
    if (/澳門|Macau|Macao/i.test(where)) continue; // Hong Kong only
    if (!/香港|Hong Kong|HK/i.test(where) && !matchVenue(venue)) continue;
    const dateKey = start.slice(0, 10).replaceAll("-", "");
    if (dateKey < todayKey) continue;
    const dedupe = `${title}|${dateKey}|${venue}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const time = start.slice(11, 16);
    const startH = /^\d{2}:\d{2}$/.test(time)
      ? Number(time.slice(0, 2)) + Number(time.slice(3, 5)) / 60 : null;
    const meta = matchVenue(venue) || {};
    out.push({
      id: `ar-${dateKey}-${out.length}`,
      title, venue, dates: [dateKey],
      ...(startH !== null ? { start: time, startH, endH: Math.min(24, startH + 2.5) } : {}),
      ...meta,
    });
  }
  return out.sort((a, b) => a.dates[0].localeCompare(b.dates[0])
    || (b.capacity || 0) - (a.capacity || 0)).slice(0, 120);
}

async function main() {
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Hong_Kong" }));
  const todayKey = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  try {
    const res = await fetch(SOURCE_URL, {
      headers: { "user-agent": "HKPulseLive noncommercial build; attribution link in UI" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const events = parseConcerts(await res.text(), todayKey);
    if (!events.length) throw new Error("no events parsed (blocked or layout changed)");
    fs.writeFileSync(OUT, JSON.stringify({
      updated: todayKey, source: "artists.rocks", sourceUrl: SOURCE_URL,
      note: "Factual fields only (name/date/venue), third-party source, not open data. Attendance is a modelled estimate from venue capacity.",
      events,
    }));
    console.log(`concerts: ${events.length} Hong Kong events -> ${OUT}`);
  } catch (err) {
    // Fail soft: keep previous snapshot, representative events cover gaps.
    console.warn(`concerts: source unavailable (${err.message}); keeping previous ${OUT}`);
  }
}

if (process.argv[1]?.endsWith("build-concerts.mjs")) main();
