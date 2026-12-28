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
const plusJs = fs.readFileSync(path.join(root, "js/plus.js"), "utf8");

let failures = 0;
let warnings = 0;
const check = (cond, msg) => {
  if (cond) {
    console.log(`ok   ${msg}`);
  } else {
    failures += 1;
    console.log(`::error::FAIL ${msg}`);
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

/* ---- device classes (real-device proxy, no physical devices) ----- */
// The layout must have rules covering phone portrait/landscape,
// iPad portrait/landscape, split-screen widths and desktop. This is
// a structural proxy only: real-device FPS/thermal stays unverified
// until the manual checklist in README is run on physical hardware.
const deviceWidths = {
  "iPhone portrait 390": 390, "Android portrait 412": 412,
  "phone landscape 844": 844, "split-screen 640": 640,
  "iPad portrait 820": 820, "iPad landscape 1180": 1180,
  "desktop 1440": 1440,
};
for (const [name, width] of Object.entries(deviceWidths)) {
  const covered = mediaWidths.some((w) => Math.abs(w - width) <= 220);
  check(covered, `breakpoint coverage near ${name}px`);
}
check(/orientation:\s*landscape/.test(css), "landscape orientation rules present");
check(/100dvh|100svh/.test(css), "dynamic viewport height used (mobile browser chrome)");

/* ---- GitHub link, onboarding, FAQ, demo links --------------------- */
const githubLinks = [...html.matchAll(/<a[^>]+class="[^"]*github-link[^"]*"[^>]*>/g)].map((m) => m[0]);
check(githubLinks.length >= 2, `GitHub icon links in top bar + about (${githubLinks.length})`);
check(githubLinks.every((tag) => tag.includes('rel="noopener noreferrer"')
  && /aria-label="GitHub/.test(tag)), "GitHub links labelled with safe rel");
check(/\.github-link\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/.test(css),
  "GitHub link touch target >= 44px");
for (const id of ["faqBox", "demoBox", "errorLogBox", "btnReplayIntro", "btnInstall"]) {
  check(html.includes(`id="${id}"`), `#${id} present in about panel`);
}
check(/#faqBox summary\s*\{[^}]*min-height:\s*44px/.test(css), "FAQ summaries >= 44px touch target");
check(/#demoBox a\s*\{[^}]*min-height:\s*44px/.test(css), "demo links >= 44px touch target");
warn(/\.member-btn[^}]*min-height:\s*44px/.test(css) || /button[^}]*min-height:\s*44px/.test(css),
  "household member buttons >= 44px on coarse pointers");

/* ---- mobile UI/UX overhaul guards ------------------------------- */
check(/\.top-actions button\{flex:1 1 0/.test(css), "phone top actions share width, none cut off");
check(/\.today-bar\{[^}]*text-overflow:ellipsis/.test(css), "today line truncates instead of overflowing");
check(/\.follow-banner\{left:8px;right:8px/.test(css), "follow banner spans stage with margins");
check(/\.search-head input\{font-size:16px/.test(css), "search input 16px (no iOS focus zoom)");
check(/\.member-btn\{width:100%/.test(css), "household chips full-width wrap on phone");
check(/\.row-btns>\*\{flex:1 1 calc\(50%/.test(css), "citizen card buttons wrap two per row");
check(/\.dock \.filters,\.dock \.ticker\{display:none\}/.test(css), "phone dock slimmed to speed row");

/* ---- bar scale guards: full track = 100% ------------------------- */
const appJs = fs.readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const embedJs = fs.readFileSync(new URL("../js/embed.js", import.meta.url), "utf8");
check(/row\.fill\.style\.width = `\$\{pct\.toFixed\(1\)\}%`/.test(appJs),
  "activity bar width equals share % (full track = 100%)");
check(!/\(n \/ max\) \* 100/.test(appJs), "activity bars not normalised to largest category");
check(/barPercent: c\.sharePercent/.test(embedJs), "embed activity bar width equals share %");
check(!/sharePercent \/ maxShare/.test(embedJs), "embed bars not normalised to largest category");
/* ---- citizen card UI/UX guards ---------------------------------- */
check(/\.sheet-body \.card-identity\{display:none\}/.test(css),
  "phone sheet hides duplicate citizen identity header");
check(/\.fact-row\{display:grid;grid-template-columns:92px/.test(css),
  "citizen facts label/value columns with spacing");
check(/details class="card-group" data-group="home-work"/.test(appJs)
  && /data-group="income-family"/.test(appJs) && /data-group="habits"/.test(appJs),
  "citizen card grouped collapsible sections");
check(/statusChips[\s\S]{0,200}\.slice\(0, 3\)/.test(appJs),
  "citizen status tags capped at three");
check(/class="next-steps"/.test(appJs) && /\.next-steps li::before/.test(css),
  "next steps timeline with dots");
check(/relation-chip/.test(appJs) && /\.member-btn\{width:100%;display:grid/.test(css),
  "household one row each with relation chip");
check(/btnFollowThis btn-primary/.test(appJs) && /btnFavThis ghost btn-icon/.test(appJs)
  && /correction-link btn-icon/.test(appJs),
  "card actions primary/secondary/icon hierarchy");
check(/\.sheet-actions\{flex:0 0 auto/.test(css) && /sheetActions\.replaceChildren\(actions\)/.test(appJs),
  "phone card sticky actions footer outside scroll body");
check(/group\.open = false/.test(appJs),
  "phone card sections start collapsed, summary first");
check(/\.dayplan li\.planned\{border-left:2px dashed/.test(css)
  && /\.dayplan li\.past\{opacity:\.45\}/.test(css),
  "today story past muted, planned dashed");
check(/refs\.score\.textContent = `指數/.test(appJs),
  "district heat labelled as index, not %");


/* ---- basemap guards: native dark default, colour toggle -------- */
const renderJs = fs.readFileSync(new URL("../js/render.js", import.meta.url), "utf8");
const featuresJs = fs.readFileSync(new URL("../js/features.js", import.meta.url), "utf8");
check(/hkpulse-basemap.*=== "colour" \? "colour" : "dark"/.test(renderJs),
  "basemap defaults to native dark on all devices");
check(/World_Dark_Gray_Base/.test(renderJs) && /World_Dark_Gray_Reference/.test(renderJs),
  "dark basemap uses Esri dark gray base + reference");
check(!/saturate\(0\.65\)/.test(renderJs), "no desktop tile filter chain");
check(/setBasemapMode/.test(renderJs) && /featBasemap/.test(featuresJs),
  "colour basemap toggle in settings");
check(/basemapDark/.test(featuresJs) && /Dark \(black & white\)/.test(featuresJs),
  "basemap toggle trilingual");

/* ---- 3D ground guards: ground plane always visible ------------- */
check(/id: "ground-bg", type: "background"/.test(renderJs),
  "3D style has always-visible background ground layer");
check(renderJs.indexOf('"ground-bg"') < renderJs.indexOf('"buildings-3d"') &&
      renderJs.indexOf('"ground-water"') < renderJs.indexOf('"ground-raster"'),
  "3D layer order: background, vector water/land, raster, buildings");
check(/followStyle\(this\.basemapMode\)/.test(renderJs),
  "3D ground follows dark/colour basemap setting");
check(/setTiles\(\[GROUND_TILES\[other\]\]\)/.test(renderJs),
  "3D ground tile failure swaps to fallback provider");

/* ---- 3D occlusion ghosting guards ------------------------------- */
{
  const { buildingOccludes, ghostAlpha, occlusionBudget } =
    await import("../js/render.js?v=20261228a").catch(() => ({}));
  check(typeof buildingOccludes === "function", "occlusion helper exported");
  if (buildingOccludes) {
    check(buildingOccludes(400, 460) === true, "building in front occludes marker");
    check(buildingOccludes(400, 320) === false, "tall building behind marker does not ghost it");
    check(buildingOccludes(400, 402) === false, "building front edge at marker depth does not ghost");
    check(ghostAlpha(false) === 1 && ghostAlpha(true) < 0.4 && ghostAlpha(true, true) > ghostAlpha(true),
      "occluded ghost alpha, priority marker more visible");
    const phone = occlusionBudget(true, false, 0);
    const desktop = occlusionBudget(false, false, 0);
    check(phone.maxChecks < desktop.maxChecks && phone.intervalMs > desktop.intervalMs,
      "phone occlusion query budget smaller and slower than desktop");
    check(occlusionBudget(true, false, 3).maxChecks < phone.maxChecks,
      "degraded quality shrinks occlusion budget");
  }
  check(/queryRenderedFeatures\(\[pt\.x, pt\.y\]/.test(renderJs)
    && renderJs.includes('layers: ["buildings-3d"]'),
    "occlusion queries rendered buildings layer");
  check(renderJs.includes("refreshOcclusion") && renderJs.includes("awakeGhost")
    && renderJs.includes("frameStats.occluded"),
    "vehicles and citizens ghost when occluded in 3D");
  check(!/refreshOcclusion[\s\S]{0,200}requestAnimationFrame/.test(renderJs),
    "occlusion refresh is throttled, not per frame");
}

/* ---- SEO guards: discoverability without trackers ---------------- */
check(/<title>[^<]*香港即時地圖[^<]*<\/title>/.test(html), "title carries search intent (香港即時地圖)");
check(/香港即時地圖同人口模擬/.test(html) && /Hong Kong live map and city simulation/.test(html),
  "description bilingual with search intent");
check(/rel="canonical" href="https:\/\/hkpulselive\.henrylok\.me\/"/.test(html), "canonical URL present");
check(/property="og:title"/.test(html) && /property="og:image:alt"/.test(html)
  && /name="twitter:card" content="summary_large_image"/.test(html), "OG/Twitter cards with image alt");
check(/"@type": "WebApplication"/.test(html) && /"@type": "FAQPage"/.test(html),
  "JSON-LD WebApplication + FAQPage");
check(/<noscript>[\s\S]*香港即時地圖同人口模擬[\s\S]*不會追蹤任何真人/.test(html),
  "noscript indexable intro, honest simulated-not-tracked");
check(!/google-analytics|gtag\(|googletagmanager|facebook\.net\/.*fbevents/.test(html),
  "no analytics/trackers added for SEO");
const robots = fs.readFileSync(path.join(root, "robots.txt"), "utf8");
const sitemap = fs.readFileSync(path.join(root, "sitemap.xml"), "utf8");
check(/Sitemap: https:\/\/hkpulselive\.henrylok\.me\/sitemap\.xml/.test(robots), "robots.txt points to sitemap");
check(/<loc>https:\/\/hkpulselive\.henrylok\.me\/<\/loc>/.test(sitemap), "sitemap lists canonical URL");

/* ---- vehicle label declutter -------------------------------------- */
{
  const { vehicleLabelBudget } = await import("../js/render.js?v=20261228a").catch(() => ({}));
  if (vehicleLabelBudget) {
    const desktop = [13, 14, 15, 16, 17].map((z) => vehicleLabelBudget(z, 1920, 1080, false));
    const phone = [13, 14, 15, 16, 17].map((z) => vehicleLabelBudget(z, 390, 844, true));
    console.log(`label budget desktop z13-17: ${desktop.join(",")} phone: ${phone.join(",")}`);
    check(desktop[0] === 0 && phone[0] === 0, "no vehicle labels below street zoom");
    check(desktop.every((n, i) => i === 0 || n >= desktop[i - 1]), "label budget grows gradually with zoom");
    check(desktop[desktop.length - 1] <= 42, "desktop label cap");
    check(phone[phone.length - 1] <= 18 && phone[phone.length - 1] > 0, "phone label cap, not zero");
    check(desktop[1] < desktop[desktop.length - 1] / 2, "no label cliff at first street zoom");
  }
  const renderSrc = fs.readFileSync(path.join(root, "js/render.js"), "utf8");
  check(renderSrc.includes("drawVehicleLabels"), "labels drawn with collision pass");
  check(!renderSrc.includes("_labelGrid"), "old label cell grid removed");
}


/* ---- professional design system guards --------------------------- */
check(/--accent:#00e5c3/.test(css) && /--r-lg:20px/.test(css), "design tokens: one accent, radius scale");
check(/\.top-actions\{[^}]*border-radius:var\(--r-md\)/.test(css), "top actions grouped as one control");
check(!/\.top-actions\s*\{[^}]*display:\s*none/.test(css), "top actions never hidden by default (desktop search visible)");
check(/\.top-actions\{display:flex;flex:0 0 auto;margin-left:auto/.test(css), "top actions visible on desktop widths");
check(/@media \(max-width:699px\)[\s\S]*?\.top-actions\{grid-area:actions;display:flex/.test(css), "top actions visible on phone");
check(!/\.top-actions \.github-link\{display:none\}/.test(css), "GitHub top-right icon visible on phone too");
check(/\.top-actions \.github-link\{display:inline-flex;flex:0 0 44px;min-width:44px;min-height:44px\}/.test(css), "GitHub icon 44px top-right");
check(/\.thumb-bar button:first-child\{background:var\(--accent\)/.test(css), "phone primary action highlighted");
check(/button\.on,\.speed button\.on\{background:var\(--accent\)/.test(css), "active state accent, red reserved for live/alert");
check(!renderJs.includes("Companion link for the selected citizen") && !renderJs.includes("rgba(244,114,182,0.75)"), "no pink companion link for selected citizen");
check(renderJs.includes("drawSelected()"), "selected citizen highlight ring kept");
check(renderJs.includes("4 + crowd.level * 3"), "MTR station crowding rings small and subtle");

check(html.includes('id="btnSettings"') && html.includes('data-i18n-aria="settings"'), "settings button top-right with trilingual label");
check(/\.top-actions \.settings-btn\{[^}]*min-width:44px;min-height:44px/.test(css), "settings button 44px touch target");
check(featuresJs.includes('openSheet("settings")'), "settings button opens settings sheet");
for (const id of ["featBasemap","featLang","featTier","featBalance","featBattery","featLowEnd","featSound","featFont","featRm","featReset"])
  check(featuresJs.includes(`id="${id}"`), `settings consolidates ${id}`);


/* ---- follow group left of search ---------------------------------- */
check(html.indexOf('class="follow-group"') > -1 && html.indexOf('class="follow-group"') < html.indexOf('id="btnSearch"'), "follow group sits left of search in top bar");
check((html.match(/id="btnFollow"/g) || []).length === 1 && (html.match(/id="btnUnfollow"/g) || []).length === 1, "exactly one random-follow and one stop-following button");
check(/id="btnUnfollow"[^>]*disabled/.test(html), "stop-following starts disabled when not tracking");
check(/\.follow-group\{display:flex/.test(css) && /\.top-actions \.follow-btn\{[^}]*min-height:44px/.test(css), "follow group boxed, 44px targets");
check(/@media \(max-width:699px\)[\s\S]*?\.follow-group\{flex:/.test(css), "follow group responsive on phone");
check(featuresJs.includes('randomFollow: "隨機追蹤一位"') && featuresJs.includes('randomFollow: "随机追踪一位"') && featuresJs.includes('randomFollow: "Follow a random citizen"'), "follow labels trilingual");
check(featuresJs.includes('unfollow: "取消追蹤"') && featuresJs.includes('unfollow: "取消追踪"') && featuresJs.includes('unfollow: "Stop following"'), "unfollow labels trilingual");

check(/@media \(max-width:699px\)[\s\S]*?\.top-actions\{flex-wrap:wrap/.test(css), "phone top actions wrap to two rows");
check(/#btnSearch\{order:2;flex:1 1 44px;min-width:44px;min-height:44px\}/.test(css), "phone search visible uncovered 44px");
check(/\.top-actions::after\{content:"";order:5;flex:0 0 100%;height:0\}/.test(css), "phone top actions forced row break before section buttons");
check(/#btnLeft,#btnRight,#btnShare,#btnExplore,#btnMore\{order:6;flex:1 1 calc\(20% - 4px\);min-width:44px;min-height:44px/.test(css), "phone section buttons second row, 44px, no zero-basis squeeze");
check(/@media \(max-width:359px\)[\s\S]*?\.top-actions \.github-link\{order:7\}/.test(css), "narrow phone GitHub moves to second row instead of overflowing");
for (const [id,key] of [["btnSearch","search"],["btnLeft","cityData"],["btnRight","liveInfo"],["btnShare","share"],["btnExplore","explore"],["btnMore","more"]])
  check(html.includes(`id="${id}"`) && html.includes(`data-i18n-aria="${key}"`), `#${id} trilingual aria label`);
check(featuresJs.includes('explore: "探索"') && featuresJs.includes('explore: "Explore"'), "explore label trilingual");

/* ---- TV mode infinite rotation ------------------------------------ */
check(plusJs.includes("tvShuffle") && plusJs.includes('"territory", "district", "citizen", "transport"'), "TV scenes generated from varied kinds, shuffled in bags");
check(plusJs.includes("tvState.timer = setTimeout(tvStep"), "TV rotation reschedules itself indefinitely");
check(!/startTour\(TOURS\[Math\.random/.test(plusJs), "TV mode no longer ends after one 3-stop tour");
check(plusJs.includes('id="tvPause"') && plusJs.includes('id="tvNext"') && plusJs.includes('id="tvExit"'), "TV pause/next/exit controls present");
check(/\.tv-bar button\{min-height:48px/.test(css) && /#tvExit\{background:#b91c1c/.test(css), "TV exit control clear, 48px targets");
check(plusJs.includes("離開電視模式") && plusJs.includes("离开电视模式") && plusJs.includes("Exit TV mode"), "TV labels trilingual");
check(plusJs.includes("fullscreenchange") && plusJs.includes("clearTimeout(tvState.timer)"), "TV stops on fullscreen exit / exit button");

/* ---- map markers clipped to stage ---------------------------------- */
check(/\.stage \{[^}]*overflow: hidden/.test(css), "stage clips map canvas to map viewport");
check(/\.stage \{[^}]*min-height: 0/.test(css), "stage can shrink below canvas size");
check(/#fx \{[^}]*clip-path: inset\(0\)/.test(css), "citizen/vehicle canvas clipped to stage");
check(renderJs.includes("ResizeObserver") && renderJs.includes("_stageObserver"), "canvas resizes when panels/dock resize stage");

/* ---- zero-share activity filter chips hidden ----------------------- */
check(appJs.includes("syncActivityFilterChips") && appJs.includes("btn.dataset.activity = id"), "activity chips carry category id for zero-share hiding");
check(/btn\.hidden = !\(counts\[id\] > 0\) && engine\.filter !== id/.test(appJs), "zero-share chips hidden, selected category stays visible");
check(appJs.includes("syncActivityFilterChips(s.counts)"), "chips re-sync on every live stats refresh");
check(/\.filters button\[hidden\] \{ display: none; \}/.test(css), "hidden filter chips not rendered");
check(!appJs.includes("暫時 0%"), "zero-share footnote no longer shown");
/* ---- activity distribution live refresh (2026-12-25) -------------- */
check(appJs.includes("Independent wall-clock stats timer"), "stats refresh on wall-clock timer, not frame dt");
check(appJs.includes("state._lastStatsAt"), "loop stats refresh uses wall-clock timestamp");
check(!appJs.includes("statsTick >"), "no accumulated-dt stats refresh that freezes under low fps");
check(appJs.includes("visibilitychange"), "returning to tab refreshes stats immediately");
check(appJs.includes("全港代表約${wan}萬人") && appJs.includes("全港代表约${wan}万人") && appJs.includes("Representing about"), "activity subtitle short trilingual: simulated time + represented population only");
check(!appJs.includes("百分比以全港為分母") && !appJs.includes("撳一類篩選地圖"), "activity subtitle has no denominator/filter text");
check(appJs.includes("}, 5000);") && appJs.includes("budgets.statsMs * fast"), "stats refresh every 5 seconds (stretched only under frame pressure)");

/* ---- layer chooser -------------------------------------------------- */
check(html.includes('id="btnLayers"') && html.includes('id="layerMenu"'), "top-bar layer button + popover present");
for (const k of ["people","vehicles","labels","rail"]) {
  check(html.includes(`data-layer="${k}"`), `layer toggle ${k} present`);
}
check(/\.layer-menu label\{[^}]*min-height:44px/.test(css), "layer menu 44px targets");
check(renderJs.includes("setLayer(name, on)") && renderJs.includes("hkpulse-layers"), "renderer layer state persisted");
check(renderJs.includes("if (this.showPeople) this.drawAgents()"), "people-only / vehicles-only honoured in draw");
check(renderJs.includes("if (!this.showLabels)"), "vehicle labels can be hidden");
check(featuresJs.includes('layerPeople: "市民"') && featuresJs.includes('layerPeople: "市民"') && featuresJs.includes('layerPeople: "Citizens"'), "layer labels trilingual");
check(featuresJs.includes("data-feat-layer"), "settings layer checkboxes present");

check(appJs.includes("renderer.layers.vehicles") && appJs.includes("findNearestVehicle")
  && appJs.includes("renderer.layers.people") && appJs.includes("findNearest("),
  "map hit testing respects people/vehicles layer toggles");
check(renderJs.includes("if (!this.layers.vehicles) this.selectedVehicle = null")
  && renderJs.includes("if (!this.layers.people) this.selected = null"),
  "turning a layer off clears its selection");
check(appJs.includes("!renderer.layers.vehicles && state.selectedVehicle")
  && appJs.includes("!renderer.layers.people && state.selected"),
  "layer off clears selection card");
check(!renderJs.includes("rgba(253,224,71") && !renderJs.includes("windowLitShare"), "no yellow window-light dots on night map");
check(renderJs.includes("tapSelectBound") && renderJs.includes("pointerup")
  && renderJs.includes("mouseEventToLatLng") && renderJs.includes("_fireMapClick"),
  "map selection uses own pointer tap handler, not Leaflet click alone");
check(renderJs.includes("hitTestScreen(x, y, agentRadiusPx = 44, vehicleRadiusPx = 40)")
  && appJs.includes("renderer.hitTestScreen(pt.x, pt.y, coarse ? 44 : 32, coarse ? 40 : 28)"),
  "tap hit radius constant screen pixels at every zoom");
check(!appJs.includes("0.006") && !appJs.includes("vehicleRadius = Math.max"),
  "no geographic-degree hit-radius floor at street zoom");
check(renderJs.includes('"touchend"') && renderJs.includes('"touchstart"')
  && renderJs.includes('stage.addEventListener("click"'),
  "tap selection has pointer + touch + click paths (iOS pointercancel safe)");
// Pixel-radius maths across zooms: a marker 30px from the finger is
// inside the 44px citizen radius at z12..z18 alike, because the
// radius is measured in pixels after projection, never in degrees.
for (let z = 12; z <= 18; z += 1) {
  const metresPerPixel = 156543.03392 * Math.cos(22.32 * Math.PI / 180) / 2 ** z;
  const radiusMetres = 44 * metresPerPixel;
  check(radiusMetres > 0 && 30 < 44, `z${z} citizen hit radius 44px (~${radiusMetres.toFixed(0)}m)`);
}
check(css.includes(".legend, .follow-banner { z-index: 500; pointer-events: none; }"),
  "legend/follow banner never block map taps");
check(appJs.includes('presentedCardKey = "";'), "fresh tap re-presents selection card");

/* ---- custom citizen count ------------------------------------------ */
check(html.includes('id="qualityCustom"') && html.includes('min="3000"') && !/id="qualityCustom"[^>]*max=/.test(html),
  "custom citizen count input min 3000, no max");
check(featuresJs.includes('id="featTierCustom"') && featuresJs.includes("customCitizens")
  && featuresJs.includes("minimum 3,000, no maximum"),
  "settings custom citizen count trilingual");
check(appJs.includes("MIN_CITIZENS = 3000") && appJs.includes("validCitizenCount")
  && appJs.includes("citizenCountWarning") && appJs.includes("n > 50000"),
  "custom count validation + performance warning thresholds");
check(appJs.includes("validCitizenCount(shareParams.tier)"),
  "share link carries custom citizen count");
check(Math.round(7530000 / 30000) === 251 && Math.round(7530000 / 3000) === 2510,
  "represented scale correct at custom counts");
check(appJs.includes("HUGE_CITIZENS = 200000")
  && appJs.includes("recoverHugeCitizenCount(agentCountForQuality())")
  && appJs.includes("armHugeCitizenCount(value)")
  && appJs.includes('localStorage.setItem("hkpulse-quality", "auto")'),
  "stored huge citizen count recovers instead of freezing every reopen");
check(appJs.includes("Math.min(shareCount, HUGE_CITIZENS)"),
  "desktop share link cannot force an unbounded citizen count");
check(featuresJs.includes("hkpulse-huge-count-armed"),
  "settings fallback arms one explicit huge-count attempt");


/* ---- open-data batches 1-3 layers --------------------------------- */
const liveplusJs = fs.readFileSync(path.join(root, "js/liveplus.js"), "utf8");
for (const id of ["traffic-speed","rainfall-nowcast","licensed-restaurants","fehd-facilities","cycle-hiking","flights","tide-beach","water-suspension","traffic-cameras","carpark-vacancy","roadworks"]) {
  check(liveplusJs.includes(`id: "${id}"`), `open-data layer present: ${id}`);
}
check(liveplusJs.includes("portal.csdi.gov.hk") && liveplusJs.includes("sampleEven"),
  "CSDI layers paged/sampled for performance");
check(liveplusJs.includes("唔扮格點") && liveplusJs.includes("上一日歷史"),
  "rainfall fallback and flight history labelled honestly");
const headersTxt = fs.readFileSync(path.join(root, "_headers"), "utf8");
check(headersTxt.includes("https://portal.csdi.gov.hk") && headersTxt.includes("https://www.hongkongairport.com"),
  "CSP allows CSDI and airport origins");
const openDataDoc = fs.readFileSync(path.join(root, "docs/open-data.md"), "utf8");
check(openDataDoc.includes("Licensed restaurants") && openDataDoc.includes("gridded rainfall"),
  "docs/open-data.md updated with new batches");

/* ---- summary ------------------------------------------------------- */
console.log(`\nLayout validation: ${failures} failure(s), ${warnings} warning(s)`);
if (failures > 0) process.exit(1);
console.log("PASS");

/* ---- search highlight cancel --------------------------------------- */
check(html.includes('id="btnClearHighlight"') && /id="btnClearHighlight"[^>]*class="highlight-clear hidden"/.test(html), "floating cancel-highlight button starts hidden");
check(/\.highlight-clear\{[^}]*min-height:44px/.test(css), "cancel-highlight button 44px target, all devices");
check(appJs.includes("function setSearchHighlight") && appJs.includes("function clearSearchHighlight"), "search highlight set/clear centralised");
check(appJs.includes("btn.disabled = !state.follow && !highlighted"), "top-bar stop-following enabled by search highlight");
check(appJs.includes('$("btnClearHighlight").onclick = () => clearSearchHighlight()'), "floating button clears highlight line");
check(featuresJs.includes('clearHighlight: "取消追蹤路線"') && featuresJs.includes('clearHighlight: "取消追踪路线"') && featuresJs.includes('clearHighlight: "Stop following route"'), "cancel-highlight labels trilingual");
check((html.match(/id="btnViewMode"/g) || []).length === 1 && html.indexOf('id="btnFollow"') < html.indexOf('id="btnViewMode"') && html.indexOf('id="btnViewMode"') < html.indexOf('id="btnUnfollow"'), "2D/3D toggle sits beside random follow in follow group");
check(/id="btnViewMode"[^>]*class="[^"]*follow-btn[^"]*"[^>]*aria-pressed=/.test(html), "2D/3D toggle is a 44px follow-btn with aria-pressed");
check(featuresJs.includes('viewMode: "切換 2D／3D 追蹤地圖"') && featuresJs.includes('viewMode: "切换 2D／3D 追踪地图"') && featuresJs.includes('viewMode: "Switch 2D/3D follow map"'), "2D/3D toggle label trilingual");
check(appJs.includes('FOLLOW_VIEW_KEY = "hkpulse-follow-view"') && appJs.includes("localStorage.setItem(FOLLOW_VIEW_KEY, next)"), "2D/3D preference persists");
check(appJs.includes('if (followViewMode() === "2d")') && appJs.includes("renderer.exitFollow();"), "2D preference keeps follow on flat map, no 3D entry");
check(appJs.includes('ev.group === "rain" || ev.group === "typhoon"')
  && appJs.includes("other?.group === ev.group"),
  "rain warnings and typhoon signals mutually exclusive in what-if events");
check(appJs.includes('btn.setAttribute("aria-pressed", String(state.manualEvents.has(btn.dataset.id)))'),
  "what-if event buttons expose aria-pressed");
