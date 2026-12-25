/*
 * Security invariants: CSP covers every external origin the code
 * loads from, SRI on pinned CDN assets, workflow hardening, licence
 * present, no personal email in current files, safe external links.
 *
 * Run: node tests/validate-security.mjs
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

let failures = 0;
const check = (cond, msg) => {
  console.log(`${cond ? "ok  " : "::error::FAIL"} ${msg}`);
  if (!cond) failures += 1;
};

/* CSP: every https origin referenced by shipped code must either be
   allowed in _headers or be a plain navigation/attribution link
   (CSP does not govern top-level navigation). */
const headers = read("_headers");
const codeFiles = ["index.html", "embed.html", "manifest.json",
  ...fs.readdirSync(path.join(root, "js")).filter((f) => f.endsWith(".js")).map((f) => `js/${f}`)];
const origins = new Set();
for (const file of codeFiles) {
  for (const match of read(file).matchAll(/https:\/\/[a-zA-Z0-9.-]+/g)) origins.add(match[0]);
}
const LINK_ONLY = new Set([
  "https://github.com",              // repository + issue-draft links
  "https://hkpulselive.henrylok.me", // canonical / share-card text
  "https://hkpoplive.henrylok.me",  // sister-site cross-link (navigation only)
  "https://schema.org",              // JSON-LD context identifier
  "https://data.gov.hk",             // terms link
  "https://www.openstreetmap.org",   // attribution link
  "https://www.td.gov.hk",           // source link
  "https://artists.rocks",           // concert attribution link (build-time snapshot, never fetched by browser)
]);
const uncovered = [...origins].filter((o) => !LINK_ONLY.has(o) && !headers.includes(o));
check(uncovered.length === 0,
  `CSP allows every loaded origin (${uncovered.join(", ") || `${origins.size} origins checked`})`);
for (const directive of ["default-src 'self'", "object-src 'none'",
  "frame-ancestors 'self'", "base-uri 'self'", "form-action 'self'",
  "X-Content-Type-Options: nosniff", "Referrer-Policy:",
  "Permissions-Policy:", "camera=()", "microphone=()", "geolocation=()"]) {
  check(headers.includes(directive), `_headers carries ${directive}`);
}
check(/\/embed\.html[\s\S]*?frame-ancestors \*/.test(headers),
  "embed.html intentionally frameable, main app is not");
check(!headers.includes("unsafe-eval"), "CSP has no unsafe-eval");
check(!/script-src[^;]*'unsafe-inline'/.test(headers), "script-src has no unsafe-inline");

/* SRI on pinned CDN assets (Leaflet in index.html, MapLibre loader). */
const index = read("index.html");
check(/leaflet@1\.9\.4\/dist\/leaflet\.css"[^>]*integrity="sha256-[^"]+"[^>]*crossorigin/.test(index)
  || /integrity="sha256-[^"]+"[^>]*leaflet/.test(index), "Leaflet CSS SRI");
check(/leaflet@1\.9\.4\/dist\/leaflet\.js"[^>]*integrity="sha256-[^"]+"[^>]*crossorigin/.test(index),
  "Leaflet JS SRI");
const render = read("js/render.js");
check(render.includes("maplibre-gl@4.7.1") && /integrity/.test(render),
  "MapLibre pinned with SRI in loader");

/* No dangerous sinks in shipped JS. */
const allJs = codeFiles.filter((f) => f.endsWith(".js")).map(read).join("\n");
check(!/\beval\s*\(/.test(allJs), "no eval()");
check(!/new Function\s*\(/.test(allJs), "no new Function()");
check(!/document\.write\s*\(/.test(allJs), "no document.write()");

/* Workflows: SHA-pinned actions, least privilege, no
   pull_request_target. Files live in docs/workflows/ because the
   GitHub App cannot push .github/workflows/ (see README). */
for (const name of ["ci.yml", "data-update.yml"]) {
  const workflow = read(`docs/workflows/${name}`);
  const uses = [...workflow.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
  check(uses.length > 0 && uses.every((u) => /@[0-9a-f]{40}$/.test(u)),
    `${name}: actions pinned to commit SHAs (${uses.length})`);
  check(!workflow.includes("pull_request_target"), `${name}: no pull_request_target`);
  check(/^permissions:/m.test(workflow), `${name}: explicit permissions block`);
}
check(read("docs/workflows/ci.yml").includes("contents: read"),
  "ci.yml permissions are read-only");

/* Licence + attribution documents. */
const licence = read("LICENSE");
check(/all rights reserved/i.test(licence), "LICENSE states code rights reserved");
check(licence.includes("ODbL"), "LICENSE covers OSM ODbL share-alike");
check(licence.includes("DATA.GOV.HK"), "LICENSE covers DATA.GOV.HK terms");
check(/Leaflet/.test(licence) && /MapLibre/.test(licence), "LICENSE lists third-party components");

/* No personal email anywhere in current shipped/docs files. Generic
   scan: the only allowed addresses are noreply/example placeholders.
   (The address itself is never written into this test.) */
const scanFiles = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!["data", "assets", ".github"].includes(entry.name)) walk(rel);
    } else if (/\.(js|mjs|html|css|md|json|yml|txt|xml)$/.test(entry.name)
      || ["LICENSE", "_headers", "robots.txt"].includes(entry.name)) {
      scanFiles.push(rel);
    }
  }
};
walk("");
const emailHits = [];
for (const file of scanFiles) {
  for (const match of read(file).matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
    if (!/noreply|example\./.test(match[0])) emailHits.push(`${file}: ${match[0]}`);
  }
}
check(emailHits.length === 0,
  `no personal email in current files (${emailHits.slice(0, 3).join("; ") || `${scanFiles.length} files clean`})`);

/* GitHub links: repo root only, safe rel, accessible label. */
const githubLinks = [...index.matchAll(/<a[^>]+href="https:\/\/github\.com[^"]*"[^>]*>/g)]
  .map((m) => m[0]);
check(githubLinks.length >= 2, `GitHub links present (${githubLinks.length})`);
check(githubLinks.every((tag) =>
  tag.includes('href="https://github.com/HenryLok0/HKPulseLive"')
  && tag.includes('target="_blank"')
  && tag.includes('rel="noopener noreferrer"')
  && /aria-label="GitHub/.test(tag)),
  "GitHub links: repo root, noopener noreferrer, labelled");
check(!/<img[^>]+github/.test(index), "GitHub mark is inline SVG, no external image");

console.log(`\nSecurity validation: ${failures} failure(s)`);
if (failures) process.exit(1);
console.log("PASS");
