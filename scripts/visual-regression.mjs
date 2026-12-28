/*
 * Visual regression QA (CI tooling, not part of the site).
 *
 * Captures four fixed scenes with puppeteer-core + Chrome (same driver
 * as qa-screenshots.mjs) and compares each against a committed
 * baseline signature in tests/visual-baselines.json.
 *
 * Why a signature instead of baseline PNGs: baseline images are
 * binary, and this repo's contribution path (GitHub App snapshot
 * pushes) only carries UTF-8 text, so PNG baselines cannot be
 * committed through it. The signature is a coarse 48-column grid of
 * mean cell colours stored as text JSON -- small, diffable, and
 * enough to catch major regressions (missing 3D ground, vanished
 * top bar) with a deliberately loose threshold that ignores pixel
 * noise, live weather text and citizen movement.
 *
 * DOM assertions run on every capture regardless of baseline state,
 * so the named regressions (top actions / settings / GitHub icon
 * missing, blank 3D canvas, empty citizen card) fail immediately.
 *
 * Baseline lifecycle (manual, never auto-overwritten):
 *   node scripts/visual-regression.mjs --update
 * writes tests/visual-baselines.json + qa-screenshots/visual-*.png.
 * Review the PNGs first, then commit the JSON in the same PR as the
 * intentional visual change. In CI, run the workflow manually with
 * update_visual_baselines=true, download the qa-screenshots
 * artifact, review the PNGs, and commit the JSON from the artifact.
 * Until a baseline is committed, compare mode reports that clearly
 * and only the DOM assertions gate: a missing baseline (or a scene
 * missing from it) is never itself a failure, so the first run on a
 * fresh repo passes as long as the app actually renders.
 *
 * Capture notes (learned from the first gated CI run, PR #63):
 * headless Chrome has no GPU, so MapLibre's WebGL canvas needs
 * SwiftShader software rendering or the 3D scene never appears;
 * `networkidle2` never settles on a page with live ETA/weather
 * polling and map tiles, so readiness is polled from the DOM
 * assertions themselves instead of the network; and a fresh browser
 * profile triggers onboarding / changelog overlays, so those
 * "already seen" flags are preset before the page loads.
 *
 * Exit codes: 0 = pass / cleanly skipped (no driver); 1 = regression
 * or capture failure.
 */

import fs from "fs";
import http from "http";
import path from "path";
import zlib from "zlib";
import { execSync } from "child_process";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "qa-screenshots");
const baselinePath = path.join(root, "tests", "visual-baselines.json");
const update = process.argv.includes("--update");
const selfTest = process.argv.includes("--self-test");

/* Fixed seed/time/view per scene so captures are comparable. Live
 * weather/ETA text still varies; the loose threshold absorbs it. */
const Q = "seed=20261224&t=2026-12-24T08%3A30%3A00%2B08%3A00&tier=4000";
const SCENES = [
  { name: "desktop-territory", width: 1440, height: 900,
    url: `?${Q}&lat=22.35&lng=114.17&z=10` },
  { name: "phone-territory", width: 390, height: 844, isMobile: true, hasTouch: true, phoneTopbar: true,
    url: `?${Q}&lat=22.35&lng=114.17&z=10` },
  { name: "phone-narrow", width: 320, height: 700, isMobile: true, hasTouch: true, phoneTopbar: true,
    url: `?${Q}&lat=22.35&lng=114.17&z=10` },
  { name: "desktop-3d-street", width: 1440, height: 900,
    url: `?${Q}&lat=22.3193&lng=114.1694&z=15&follow=10`, scene3d: true },
  { name: "desktop-citizen-card", width: 1440, height: 900,
    url: `?${Q}&lat=22.3193&lng=114.1694&z=13&sel=10`, card: true },
];

/* Loose thresholds: fraction of grid cells whose mean colour moved
 * a lot. Full-frame catches a missing ground/map; the top strip is
 * checked separately so a vanished top bar cannot hide inside a
 * mostly-unchanged frame. */
const LIMITS = { full: 0.22, top: 0.35, cellDelta: 42 };

/* ---------- minimal PNG decoder (8-bit grey/RGB/RGBA, no interlace) ---------- */
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let off = 8, width = 0, height = 0, colorType = 6, bitDepth = 8;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9];
      if (data[12] !== 0) throw new Error("interlaced PNG unsupported");
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (bitDepth !== 8) throw new Error(`PNG bit depth ${bitDepth} unsupported`);
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`PNG colour type ${colorType} unsupported`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = px.subarray(y * stride, (y + 1) * stride);
    const prev = y ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[x - channels] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= channels ? prev[x - channels] : 0;
      let v = row[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[x] = v & 0xff;
    }
  }
  return { width, height, channels, px };
}

/* Coarse mean-colour grid signature. */
export function signature(img, cols = 48) {
  const rows = Math.max(1, Math.round(cols * img.height / img.width));
  const cells = [];
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const x0 = Math.floor(gx * img.width / cols), x1 = Math.max(x0 + 1, Math.floor((gx + 1) * img.width / cols));
      const y0 = Math.floor(gy * img.height / rows), y1 = Math.max(y0 + 1, Math.floor((gy + 1) * img.height / rows));
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
        const i = (y * img.width + x) * img.channels;
        r += img.px[i]; g += img.channels > 1 ? img.px[i + 1] : img.px[i];
        b += img.channels > 2 ? img.px[i + 2] : img.px[i]; n++;
      }
      cells.push([Math.round(r / n), Math.round(g / n), Math.round(b / n)]);
    }
  }
  return { cols, rows, cells };
}

export function diffSignature(a, b) {
  if (a.cols !== b.cols || a.rows !== b.rows) return { full: 1, top: 1 };
  const topRows = Math.max(1, Math.round(a.rows * 0.08));
  let changed = 0, topChanged = 0;
  for (let i = 0; i < a.cells.length; i++) {
    const d = Math.max(...a.cells[i].map((v, k) => Math.abs(v - b.cells[i][k])));
    if (d > LIMITS.cellDelta) {
      changed++;
      if (Math.floor(i / a.cols) < topRows) topChanged++;
    }
  }
  return {
    full: changed / a.cells.length,
    top: topChanged / (topRows * a.cols),
  };
}

/* ---------- self-test: synthetic PNG round-trip + diff behaviour ---------- */
function encodePng(width, height, rgb) {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const c = rgb(x, y), i = y * (stride + 1) + 1 + x * 3;
      raw[i] = c[0]; raw[i + 1] = c[1]; raw[i + 2] = c[2];
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crcTable = encodePng.crcTable ||= Array.from({ length: 256 }, (_, n) => {
      let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c;
    });
    let crc = 0xffffffff;
    for (const byte of body) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    const crcBuf = Buffer.alloc(4); crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([len, body, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
}

function runSelfTest() {
  const ground = decodePng(encodePng(960, 540, (x, y) => y < 40 ? [40, 90, 130] : [90, 100, 90]));
  const noGround = decodePng(encodePng(960, 540, (x, y) => y < 40 ? [40, 90, 130] : [8, 10, 18]));
  const noTop = decodePng(encodePng(960, 540, (x, y) => y < 40 ? [8, 10, 18] : [90, 100, 90]));
  const base = signature(ground);
  const dGround = diffSignature(base, signature(noGround));
  const dTop = diffSignature(base, signature(noTop));
  const dSame = diffSignature(base, signature(ground));
  const ok = dSame.full === 0 && dGround.full > LIMITS.full && dTop.top > LIMITS.top;
  console.log(`visual-regression self-test: same=${dSame.full} noGround.full=${dGround.full.toFixed(2)} noTop.top=${dTop.top.toFixed(2)} ${ok ? "PASS" : "FAIL"}`);
  process.exit(ok ? 0 : 1);
}
if (selfTest) runSelfTest();

/* ---------- capture ---------- */
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml" };

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const rel = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "") || "index.html";
      const file = path.join(root, rel);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404).end("not found"); return;
      }
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

function findChrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  for (const bin of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    try { const f = execSync(`command -v ${bin}`, { encoding: "utf8" }).trim(); if (f) return f; } catch { /* next */ }
  }
  return null;
}

/* DOM assertions: the regressions this gate exists for, checked
 * directly so they fail even before a baseline is committed. */
async function domChecks(page, scene) {
  return page.evaluate((s) => {
    const visible = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden"
        && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    };
    /* Visible in layout is not enough: an overlay (loading screen,
     * onboarding, changelog sheet) can cover the top bar while its
     * rect still looks fine. The centre point must hit the element
     * itself (or a child such as its SVG icon). */
    const uncovered = (el) => {
      if (!visible(el)) return false;
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
    };
    const fails = [];
    const loading = document.getElementById("loadingOverlay");
    if (loading && !loading.classList.contains("hidden")) {
      fails.push("loading overlay still visible (app did not finish loading)");
    }
    for (const id of ["btnSearch", "btnSettings"]) {
      if (!uncovered(document.getElementById(id))) fails.push(`${id} not visible/uncovered`);
    }
    if (![...document.querySelectorAll('a[href*="github.com/HenryLok0/HKPulseLive"]')].some(uncovered)) {
      fails.push("GitHub link not visible/uncovered");
    }
    if (s.phoneTopbar) {
      const ids = ["btnFollow","btnViewMode","btnUnfollow","btnSearch","btnLeft","btnRight","btnShare","btnExplore","btnMore","btnLayers","btnSettings"];
      const rects = {};
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!uncovered(el)) { fails.push(`${id} not visible/uncovered on phone`); continue; }
        const r = el.getBoundingClientRect(); rects[id] = r;
        if (r.width < 43.5 || r.height < 43.5) fails.push(`${id} touch target below 44px (${r.width}x${r.height})`);
        if (r.left < -0.5 || r.right > innerWidth + 0.5) fails.push(`${id} outside phone viewport`);
        if (el.scrollWidth > el.clientWidth + 1) fails.push(`${id} label clipped/squeezed`);
      }
      const gh = document.querySelector(".top-actions .github-link");
      if (!uncovered(gh)) fails.push("top-bar GitHub not visible/uncovered on phone");
      else {
        const r = gh.getBoundingClientRect();
        if (r.width < 43.5 || r.height < 43.5 || r.left < -0.5 || r.right > innerWidth + 0.5)
          fails.push("top-bar GitHub below 44px or outside phone viewport");
        if (innerWidth >= 360 && rects.btnSearch && Math.abs(r.top - rects.btnSearch.top) > 2)
          fails.push("GitHub not on phone top-actions first row");
      }
      if (rects.btnSearch && rects.btnLeft && rects.btnLeft.top < rects.btnSearch.bottom - 1)
        fails.push("phone section buttons not on second row");
      if (document.documentElement.scrollWidth > innerWidth + 1)
        fails.push("phone horizontal overflow");
    }
    if (s.scene3d) {
      const c = document.querySelector("#map3d canvas");
      if (!document.querySelector(".stage.follow-3d") || !visible(c) || c.width < 100 || c.height < 100) {
        fails.push("3D canvas missing/blank-sized (WebGL/MapLibre did not start)");
      }
    }
    if (s.card) {
      const card = document.querySelector("#personCard");
      if (!visible(card) || (card.textContent || "").trim().length < 40
        || card.classList.contains("empty")) {
        fails.push("citizen card empty/not visible");
      }
    }
    return fails;
  }, scene);
}

/* Poll the DOM assertions until they pass or the deadline hits.
 * This replaces fixed sleeps + networkidle: slow CI runners and
 * external MapLibre/tile loads get the time they actually need,
 * and a scene that never becomes ready fails with the specific
 * assertion that stayed broken. */
async function waitForScene(page, scene, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let fails = await domChecks(page, scene);
  while (fails.length && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000));
    fails = await domChecks(page, scene);
  }
  return fails;
}

/* Fresh-profile overlays (onboarding, opening tour, changelog
 * sheet) would cover the very UI being asserted and pollute the
 * baseline. Preset their "already seen" flags before page load.
 * The changelog flag must equal the current APP_VERSION, read
 * from source so it never goes stale. */
function presetSeenFlags() {
  let version = "";
  try {
    const src = fs.readFileSync(path.join(root, "js", "reliability.js"), "utf8");
    version = src.match(/APP_VERSION\s*=\s*"([^"]+)"/)?.[1] || "";
  } catch { /* flag simply not preset */ }
  return version;
}

let puppeteer = null;
try { puppeteer = (await import("puppeteer-core")).default; } catch { /* skip below */ }
const chrome = findChrome();
if (!puppeteer || !chrome) {
  console.log(`SKIP visual-regression: ${!puppeteer ? "puppeteer-core not installed" : "no Chrome/Chromium found"}`);
  process.exit(0);
}

fs.mkdirSync(outDir, { recursive: true });
const { server, url } = await serve();
let browser;
try {
  browser = await puppeteer.launch({ executablePath: chrome, headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--mute-audio",
      /* Headless CI has no GPU: without SwiftShader, WebGL context
       * creation fails and the MapLibre 3D canvas never appears. */
      "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
} catch (err) {
  console.log(`::error::FAIL visual-regression: Chrome failed to launch (${chrome}): ${err?.message || err}`);
  server.close();
  process.exit(1);
}
const appVersion = presetSeenFlags();
const captured = {};
let failures = 0;
try {
  for (const scene of SCENES) {
    const page = await browser.newPage();
    try {
      await page.setViewport({ width: scene.width, height: scene.height,
        isMobile: !!scene.isMobile, hasTouch: !!scene.hasTouch, deviceScaleFactor: 1 });
      await page.evaluateOnNewDocument((version) => {
        try {
          localStorage.setItem("hkpulse-onboarded", "1");
          localStorage.setItem("hkpulse-tour-done", "1");
          if (version) localStorage.setItem("hkpulse-changelog-seen", version);
        } catch { /* storage unavailable: overlays may appear */ }
      }, appVersion);
      page.on("pageerror", (err) => console.log(`  [${scene.name} pageerror] ${err?.message || err}`));
      /* Not networkidle2: live ETA/weather polling and map tiles
       * keep the network busy indefinitely, which burned the full
       * 60s timeout per scene. DOM readiness is polled below. */
      await page.goto(url + scene.url, { waitUntil: "domcontentloaded", timeout: 60000 })
        .catch((err) => console.log(`  [${scene.name}] goto: ${err?.message || err} (continuing to DOM checks)`));
      const fails = await waitForScene(page, scene, scene.scene3d ? 60000 : 45000);
      for (const f of fails) { console.log(`::error::FAIL ${scene.name}: ${f}`); failures++; }
      /* Let tiles/sprites settle, then freeze the simulation so the
       * signature is not taken mid-frame. */
      await new Promise((r) => setTimeout(r, scene.scene3d ? 3000 : 1500));
      await page.evaluate(() => document.getElementById("btnPause")?.click()).catch(() => {});
      await new Promise((r) => setTimeout(r, 600));
      const file = path.join(outDir, `visual-${scene.name}.png`);
      const buf = await page.screenshot({ path: file });
      captured[scene.name] = signature(decodePng(Buffer.from(buf)));
      console.log(`captured ${scene.name} (${scene.width}x${scene.height}) dom=${fails.length ? "FAIL" : "ok"}`);
    } catch (err) {
      /* One broken scene must not hide the other three results. */
      console.log(`::error::FAIL ${scene.name}: capture error: ${err?.message || err}`);
      failures++;
    } finally {
      await page.close().catch(() => {});
    }
  }
} finally {
  await browser.close().catch(() => {});
  server.close();
}

if (update) {
  const complete = SCENES.every((s) => captured[s.name]);
  if (!complete || failures) {
    /* Never record a broken render as the baseline. The PNGs are
     * still in qa-screenshots/ (CI artifact) for diagnosis. */
    console.log("visual-regression: baseline NOT written -- capture/DOM failures above must be fixed first, then re-run --update.");
  } else {
    const baseline = { version: 1, generated: new Date().toISOString(),
      note: "Review qa-screenshots/visual-*.png before committing this file. Never auto-overwritten by CI.",
      scenes: captured };
    fs.writeFileSync(baselinePath, JSON.stringify(baseline, null, 1) + "\n");
    fs.writeFileSync(path.join(outDir, "visual-baselines.json"), JSON.stringify(baseline, null, 1) + "\n");
    console.log(`baseline written: ${path.relative(root, baselinePath)} (review screenshots, then commit manually)`);
  }
} else if (!fs.existsSync(baselinePath)) {
  console.log("visual-regression: no committed baseline yet -- signature comparison inactive, DOM assertions only (this is not a failure).");
  console.log("Generate one: run workflow manually with update_visual_baselines=true, review the artifact PNGs, commit tests/visual-baselines.json.");
} else {
  const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  for (const scene of SCENES) {
    const base = baseline.scenes?.[scene.name];
    if (!base) {
      console.log(`WARN ${scene.name}: missing from baseline -- signature comparison inactive for this scene, DOM assertions only (not a failure). Regenerate the baseline to include it.`);
      continue;
    }
    if (!captured[scene.name]) continue; /* capture failure already counted */
    const d = diffSignature(base, captured[scene.name]);
    const bad = d.full > LIMITS.full || d.top > LIMITS.top;
    console.log(`${bad ? "FAIL" : "ok  "} ${scene.name}: changed full=${(d.full * 100).toFixed(1)}% (limit ${LIMITS.full * 100}%) top=${(d.top * 100).toFixed(1)}% (limit ${LIMITS.top * 100}%)`);
    if (bad) failures++;
  }
  if (failures) console.log("If this visual change is intentional: review qa-screenshots/visual-*.png, regenerate the baseline (--update), and commit it in the same PR.");
}
console.log(failures ? `visual-regression: ${failures} failure(s)` : "visual-regression: PASS");
process.exit(failures ? 1 : 0);
