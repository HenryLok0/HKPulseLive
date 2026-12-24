/*
 * Responsive screenshot QA (optional tooling, not part of the site).
 *
 * Serves the repo root over a throwaway local HTTP server and captures
 * the app at the four layout widths the design targets:
 *   390x844   phone portrait
 *   820x1180  iPad portrait
 *   1180x820  iPad landscape
 *   1440x900  desktop
 * Screenshots land in qa-screenshots/ (gitignored / CI artifact).
 *
 * Browser driver: uses puppeteer-core if installed, else playwright if
 * installed, else prints SKIP instructions and exits 0 so CI and local
 * runs without a browser toolchain stay green. puppeteer-core needs a
 * Chrome/Chromium binary: set CHROME_PATH, or have google-chrome /
 * chromium on PATH. Playwright uses its own bundled browsers
 * (`npx playwright install chromium` once).
 *
 * Usage:
 *   node scripts/qa-screenshots.mjs [--url https://example/] [--wait ms]
 *   CHROME_PATH=/usr/bin/chromium node scripts/qa-screenshots.mjs
 *
 * Exit codes: 0 = captured or cleanly skipped; 1 = driver present but
 * capture failed.
 */

import fs from "fs";
import http from "http";
import path from "path";
import { execSync } from "child_process";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "qa-screenshots");

const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const externalUrl = argValue("--url");
const waitMs = Number(argValue("--wait") || 6000);

const VIEWPORTS = [
  { name: "phone-390x844", width: 390, height: 844, isMobile: true, hasTouch: true },
  { name: "ipad-portrait-820x1180", width: 820, height: 1180, hasTouch: true },
  { name: "ipad-landscape-1180x820", width: 1180, height: 820, hasTouch: true },
  { name: "desktop-1440x900", width: 1440, height: 900 },
];

function skip(reason) {
  console.log(`SKIP qa-screenshots: ${reason}`);
  console.log("To enable, install one driver (not a site dependency):");
  console.log("  npm i -D puppeteer-core   # plus Chrome/Chromium, set CHROME_PATH if needed");
  console.log("  npm i -D playwright && npx playwright install chromium");
  process.exit(0);
}

async function tryImport(name) {
  try {
    return await import(name);
  } catch {
    return null;
  }
}

function findChrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  for (const bin of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    try {
      const found = execSync(`command -v ${bin}`, { encoding: "utf8" }).trim();
      if (found) return found;
    } catch { /* keep looking */ }
  }
  return null;
}

/* Minimal static server so ES modules + data/ load exactly as deployed. */
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".geojson": "application/geo+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const file = path.join(root, rel);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404).end("not found");
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}/` });
    });
  });
}

async function captureWithPuppeteer(puppeteer, url) {
  const executablePath = findChrome();
  if (!executablePath) skip("puppeteer-core installed but no Chrome/Chromium found (set CHROME_PATH)");
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    /* SwiftShader: headless CI has no GPU, WebGL needs software GL. */
    args: ["--no-sandbox", "--disable-dev-shm-usage",
      "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  try {
    for (const vp of VIEWPORTS) {
      const page = await browser.newPage();
      await page.setViewport({
        width: vp.width,
        height: vp.height,
        isMobile: !!vp.isMobile,
        hasTouch: !!vp.hasTouch,
        deviceScaleFactor: 1,
      });
      /* Not networkidle2: live polling/tiles never go idle, which
       * burned the full 60s timeout per viewport in CI. */
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
      await page.waitForFunction(
        () => document.getElementById("loadingOverlay")?.classList.contains("hidden"),
        { timeout: 45000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, waitMs));
      const file = path.join(outDir, `${vp.name}.png`);
      await page.screenshot({ path: file });
      console.log(`captured ${path.relative(root, file)}`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

async function captureWithPlaywright(playwright, url) {
  const browser = await playwright.chromium.launch({ args: ["--no-sandbox"] });
  try {
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        isMobile: !!vp.isMobile,
        hasTouch: !!vp.hasTouch,
      });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: "networkidle", timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(waitMs);
      const file = path.join(outDir, `${vp.name}.png`);
      await page.screenshot({ path: file });
      console.log(`captured ${path.relative(root, file)}`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

const puppeteer = (await tryImport("puppeteer-core"))?.default
  || (await tryImport("puppeteer"))?.default;
const playwright = puppeteer ? null : await tryImport("playwright");

if (!puppeteer && !playwright) {
  skip("neither puppeteer-core nor playwright is installed");
}

fs.mkdirSync(outDir, { recursive: true });
let server = null;
let url = externalUrl;
if (!url) {
  ({ server, url } = await serve());
}
console.log(`qa-screenshots: ${url} -> qa-screenshots/ (${VIEWPORTS.length} viewports)`);

try {
  if (puppeteer) await captureWithPuppeteer(puppeteer, url);
  else await captureWithPlaywright(playwright, url);
  console.log("qa-screenshots: done");
} catch (err) {
  console.error(`qa-screenshots FAILED: ${err?.message || err}`);
  process.exitCode = 1;
} finally {
  server?.close();
}
