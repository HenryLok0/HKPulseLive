/* Boot payload measurement: raw/gzip/brotli sizes and JSON parse
 * times for the files the browser fetches before the city is
 * interactive (core) vs deferred. Local simulation only -- throttled
 * transfer estimates assume parallel HTTP/2 streams at the stated
 * bandwidth; they are not real-device measurements. */
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CORE = [
  "index.html", "css/app.css",
  "js/app.js", "js/data.js", "js/engine.js", "js/render.js", "js/apis.js",
  "js/land.js", "js/roads.js", "js/opendata.js", "js/details.js",
  "data/hk-districts.geojson",
  "data/hk-roads-1.json", "data/hk-roads-2.json", "data/hk-roads-3.json",
  "data/hk-roads-4.json", "data/hk-roads-5.json", "data/hk-roads-6.json",
  "data/places-residential-1.json", "data/places-residential-2.json",
  "data/places-residential-3.json", "data/places-poi-1.json",
  "data/places-poi-2.json", "data/official-places.json",
  "data/transit.json", "data/rail-geometry.json",
];
const DEFERRED = [
  "js/features.js", "js/plus.js", "js/liveplus.js",
  "data/places-buildings-1.json", "data/places-buildings-2.json",
  "data/open-data-manifest.json",
];

function measure(files) {
  let raw = 0; let gz = 0; let br = 0; let parseMs = 0;
  const rows = [];
  for (const f of files) {
    const buf = fs.readFileSync(path.join(root, f));
    const g = zlib.gzipSync(buf, { level: 9 }).length;
    const b = zlib.brotliCompressSync(buf, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 },
    }).length;
    let ms = 0;
    if (f.endsWith(".json") || f.endsWith(".geojson")) {
      const t0 = performance.now();
      JSON.parse(buf.toString("utf8"));
      ms = performance.now() - t0;
    }
    raw += buf.length; gz += g; br += b; parseMs += ms;
    rows.push([f, buf.length, g, b, ms]);
  }
  return { rows, raw, gz, br, parseMs };
}

for (const [label, files] of [["CORE (before interactive)", CORE], ["DEFERRED (background/on-open)", DEFERRED]]) {
  const m = measure(files);
  console.log(`\n${label}`);
  for (const [f, raw, g, b, ms] of m.rows) {
    console.log(`  ${f.padEnd(36)} raw=${String(raw).padStart(8)} gzip=${String(g).padStart(8)} brotli=${String(b).padStart(8)} parse=${ms.toFixed(0)}ms`);
  }
  console.log(`  TOTAL raw=${m.raw} gzip=${m.gz} brotli=${m.br} parse=${m.parseMs.toFixed(0)}ms`);
  for (const mbps of [5, 20, 100]) {
    const secs = (m.br * 8) / (mbps * 1e6);
    console.log(`  throttled transfer @${mbps}Mbps (brotli, parallel): ~${secs.toFixed(2)}s + parse ${m.parseMs.toFixed(0)}ms`);
  }
}
