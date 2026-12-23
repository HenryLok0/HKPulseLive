/*
 * Layout / responsive / accessibility assertions (Node only, no browser).
 *
 * Reads index.html + css/app.css as text and checks the structural
 * guarantees the responsive design relies on:
 *  - viewport meta (device-width + viewport-fit=cover for notched phones)
 *  - responsive breakpoints for phone / iPad portrait / iPad landscape /
 *    desktop widths
 *  - every <button> declares type= (no accidental form submits)
 *  - key controls carry aria-labels / roles
 *  - no horizontal-scroll hazards (100vw widths, which include the
 *    scrollbar and overflow the page on desktop)
 *  - coarse-pointer touch targets of at least 44px where declared
 *  - prefers-reduced-motion support
 *
 * Core checks are blocking (exit 1). Softer expectations are reported as
 * warnings so cosmetic refactors do not break CI, but the warning count
 * is printed so regressions stay visible.
 *
 * Run: node tests/validate-layout.mjs
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const css = fs.readFileSync(path.join(root, "css/app.css"), "utf8");

let failures = 0;
let warnings = 0;
const check = (cond, msg) => {
  if (cond) {
    console.log(`ok   ${msg}`);
  } else {
    failures += 1;
    console.log(`FAIL ${msg}`);
  }
};
const warn = (cond, msg) => {
  if (cond) {
    console.log(`ok   ${msg}`);
  } else {
    warnings += 1;
    console.log(`warn ${msg}`);
  }
};

/* ---- viewport ---------------------------------------------------- */
const viewport = html.match(/<meta[^>]+name=["']viewport["'][^>]*>/i)?.[0] || "";
check(viewport.length > 0, "viewport meta present");
check(/width\s*=\s*device-width/.test(viewport), "viewport width=device-width");
check(/viewport-fit\s*=\s*cover/.test(viewport),
  "viewport-fit=cover (safe-area insets on notched phones)");
warn(!/user-scalable\s*=\s*no/.test(viewport) && !/maximum-scale\s*=\s*1(\.0)?\b/.test(viewport),
  "viewport does not disable pinch zoom (accessibility)");

/* ---- document basics --------------------------------------------- */
check(/<html[^>]+lang=["'][^"']+["']/.test(html), "html lang attribute set");
check(/<title>[^<]+<\/title>/.test(html), "document title present");
warn(/name=["']theme-color["']/.test(html), "theme-color meta present (PWA chrome)");

/* ---- responsive breakpoints -------------------------------------- */
// Collect every width condition used in @media rules.
const mediaWidths = [...css.matchAll(/@media[^{]*\((?:min|max)-width:\s*(\d+)px\)/g)]
  .map((m) => Number(m[1]));
check(mediaWidths.length >= 4,
  `responsive @media width breakpoints present (found ${mediaWidths.length})`);
// Phone: a max-width breakpoint at or below 760px.
check(mediaWidths.some((w) => w <= 760),
  "phone breakpoint (max/min-width <= 760px) exists");
// iPad portrait band (~700-1023px) and iPad landscape / small desktop
// band (~1024-1279px): accept any breakpoint inside each band.
check(mediaWidths.some((w) => w >= 680 && w <= 1023),
  "iPad-portrait breakpoint (680-1023px) exists");
check(mediaWidths.some((w) => w >= 1024 && w <= 1280),
  "iPad-landscape / small-desktop breakpoint (1024-1280px) exists");
warn(/@media[^{]*orientation:\s*landscape/.test(css),
  "landscape-orientation media query present (short landscape phones)");
warn(/env\(safe-area-inset-/.test(css),
  "safe-area insets used for notched devices");

/* ---- horizontal-scroll hazards ----------------------------------- */
// 100vw includes the classic scrollbar width, so width:100vw on a page
// with a vertical scrollbar forces horizontal overflow. Flag width /
// min-width / max-width declarations using 100vw (100dvw/svw included).
const vwHazards = [...css.matchAll(/(?:^|[;{]\s*)(?:min-|max-)?width\s*:\s*100(?:d|s|l)?vw\b/gm)];
check(vwHazards.length === 0,
  `no width:100vw horizontal-scroll hazards (found ${vwHazards.length})`);
warn(/overflow-x:\s*(hidden|clip)/.test(css) || /overflow:\s*hidden/.test(css),
  "some overflow containment declared (map canvas / panels)");

/* ---- buttons ------------------------------------------------------ */
const buttons = [...html.matchAll(/<button\b[^>]*>/gi)].map((m) => m[0]);
check(buttons.length > 0, `buttons present (${buttons.length})`);
const untyped = buttons.filter((b) => !/\btype\s*=\s*["'][^"']+["']/.test(b));
check(untyped.length === 0,
  `every <button> declares type= (${buttons.length - untyped.length}/${buttons.length})`);
if (untyped.length) untyped.slice(0, 5).forEach((b) => console.log(`     untyped: ${b}`));

/* ---- aria / roles ------------------------------------------------- */
const ariaLabels = [...html.matchAll(/aria-label\s*=\s*["'][^"']+["']/g)].length;
check(ariaLabels >= 5, `aria-labels on key controls (found ${ariaLabels})`);
// Icon/text controls that must stay identifiable to assistive tech and
// to the layout: search, panels, follow, pause. Accept either an
// aria-label on the element or visible text content.
for (const id of ["btnSearch", "btnLeft", "btnRight", "btnFollow", "btnPause"]) {
  const el = html.match(new RegExp(`<button[^>]+id=["']${id}["'][^>]*>([^<]*)`, "i"));
  warn(!!el && (el[1].trim().length > 0 || /aria-label/.test(el[0])),
    `#${id} present with accessible name`);
}
warn(/role=["']dialog["']/.test(html), "dialog role on sheets/modals");
warn(/role=["']progressbar["']/.test(html), "progressbar role on loading indicator");
const selects = [...html.matchAll(/<select\b[^>]*>/gi)].map((m) => m[0]);
warn(selects.every((s) => /aria-label/.test(s) || /\bid=/.test(s)),
  `selects labelled or id-addressable (${selects.length})`);
const inputs = [...html.matchAll(/<input\b[^>]*>/gi)].map((m) => m[0]);
warn(inputs.every((s) => /aria-label|placeholder|\bid=/.test(s)),
  `inputs labelled, placeholdered or id-addressable (${inputs.length})`);

/* ---- touch targets ------------------------------------------------ */
// Where min-height/min-width is declared for interactive elements under
// a coarse-pointer query, it must be >= 44px (WCAG / Apple HIG target).
const coarse = css.match(/@media[^{]*pointer:\s*coarse[^{]*\{([\s\S]*?)\n\}/)?.[1] || "";
check(coarse.length > 0, "@media (pointer: coarse) block present");
const coarseSizes = [...coarse.matchAll(/min-(?:height|width)\s*:\s*(\d+(?:\.\d+)?)px/g)]
  .map((m) => Number(m[1]));
check(coarseSizes.length > 0, "coarse-pointer min target sizes declared");
const undersized = coarseSizes.filter((s) => s < 44);
check(undersized.length === 0,
  `coarse-pointer touch targets >= 44px (declared: ${coarseSizes.join(", ") || "none"})`);
// Anywhere in the sheet, an explicit button min-height below 40px is a
// smell (desktop-only density is fine down to ~36px, so warn only).
const buttonHeights = [...css.matchAll(/button[^{]*\{[^}]*?min-height\s*:\s*(\d+(?:\.\d+)?)px/g)]
  .map((m) => Number(m[1]));
warn(buttonHeights.every((h) => h >= 36),
  `declared button min-heights >= 36px (found: ${buttonHeights.join(", ") || "none"})`);

/* ---- motion / contrast preferences -------------------------------- */
check(/@media[^{]*prefers-reduced-motion:\s*reduce/.test(css),
  "prefers-reduced-motion media query present");
warn(/:focus-visible/.test(css), ":focus-visible styling for keyboard users");

/* ---- summary ------------------------------------------------------- */
console.log(`\nLayout validation: ${failures} failure(s), ${warnings} warning(s)`);
if (failures > 0) process.exit(1);
console.log("PASS");
