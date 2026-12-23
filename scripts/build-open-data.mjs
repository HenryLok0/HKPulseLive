/* Orchestrator: merge per-pipeline manifests into data/open-data-manifest.json.
 * Pipelines (run first, each caches raw downloads outside the shipped site):
 *   node scripts/build-transit.mjs     -> data/transit.json
 *   python3 scripts/build-places.py    -> data/places-*.json
 *   python3 scripts/build-roads.py     -> data/hk-roads.json
 *   python3 scripts/build-official-places.py -> data/official-places.json
 * Then: node scripts/build-open-data.mjs
 * Update cadence: TD GTFS is biweekly; MTR CSVs monthly; HA/OSM/EDB
 * re-run monthly or when sources republish. Bump ?v= after regenerating.
 */
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(root, "data");
const readJson = (p) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null);

const files = {};
for (const name of fs.readdirSync(dataDir).sort()) {
  if (!name.endsWith(".json") || name === "open-data-manifest.json") continue;
  const buf = fs.readFileSync(path.join(dataDir, name));
  files[name] = { bytes: buf.length, gzipBytes: zlib.gzipSync(buf, { level: 9 }).length };
}
const manifest = {
  generated: new Date().toISOString().slice(0, 10),
  files,
  transit: readJson(path.join(dataDir, "transit-manifest.json")),
  places: readJson(path.join(dataDir, "places-manifest.json")),
  roads: readJson(path.join(dataDir, "roads-manifest.json")),
  official: readJson(path.join(dataDir, "official-manifest.json")),
  jobs: readJson(path.join(dataDir, "jobs-manifest.json")),
  datagov: readJson(path.join(dataDir, "datagov-inventory.json")),
  attribution: [
    "Transport Department / DATA.GOV.HK (GTFS headway feed)",
    "MTR Corporation Limited open data",
    "Housing Authority open data",
    "Hong Kong Housing Society via DATA.GOV.HK",
    "Education Bureau / official registers via DATA.GOV.HK where used",
    "© OpenStreetMap contributors, ODbL 1.0 (places, buildings, road graph)",
  ],
};
fs.writeFileSync(path.join(dataDir, "open-data-manifest.json"), JSON.stringify(manifest, null, 1));
console.log("open-data-manifest.json written", files);
