/* Convert LCSD XML into a small JSON file the static site can load. */
import fs from "fs";

function text(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>`, "i"))
    || xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? m[1].trim() : "";
}

const eventsXml = fs.readFileSync("data/lcsd-events.xml", "utf8");
const datesXml = fs.readFileSync("data/lcsd-dates.xml", "utf8");
const venuesXml = fs.readFileSync("data/lcsd-venues.xml", "utf8");

const venues = {};
for (const block of venuesXml.split("<venue ").slice(1)) {
  const id = (block.match(/id="(\d+)"/) || [])[1];
  venues[id] = {
    name: text(block, "venuec") || text(block, "venuee"),
    lat: Number(text(block, "latitude")) || null,
    lng: Number(text(block, "longitude")) || null,
  };
}

const dates = {};
for (const block of datesXml.split("<event ").slice(1)) {
  const id = (block.match(/id="(\d+)"/) || [])[1];
  dates[id] = [...block.matchAll(/<indate><!\[CDATA\[(\d{8})\]\]><\/indate>/g)].map((m) => m[1]);
}

const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Hong_Kong" }));
const today = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
const horizonDate = new Date(now.getTime() + 30 * 86400000);
const horizon = `${horizonDate.getFullYear()}${String(horizonDate.getMonth() + 1).padStart(2, "0")}${String(horizonDate.getDate()).padStart(2, "0")}`;
const out = [];
for (const block of eventsXml.split("<event ").slice(1)) {
  const id = (block.match(/id="(\d+)"/) || [])[1];
  const venue = venues[text(block, "venueid")] || {};
  const when = (dates[id] || []).filter((d) => d >= today && d <= horizon);
  if (!when.length) continue;
  out.push({
    id,
    title: text(block, "titlec") || text(block, "titlee"),
    venue: venue.name || "",
    lat: venue.lat,
    lng: venue.lng,
    dates: when.slice(0, 6),
    today: when.includes(today),
  });
}

out.sort((a, b) => Number(b.today) - Number(a.today) || a.dates[0].localeCompare(b.dates[0]));
fs.writeFileSync("data/events.json", JSON.stringify({ updated: today, events: out.slice(0, 80) }));
console.log("events", out.length, "today", out.filter((e) => e.today).length);
