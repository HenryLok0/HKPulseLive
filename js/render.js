import { uiLang } from "./reliability.js?v=20261226x";
/* Map, heatmap, MTR lines, and canvas particle overlay. */

import { ACTIVITIES, DISTRICTS, FERRY_ROUTES, FERRY_TERMINALS, STATIONS, MTR_LINES, mtrPaths, walkToStopLabel } from "./data.js?v=20261226x";
import { isLand } from "./land.js?v=20261226x";
import { registry as openRegistry } from "./opendata.js?v=20261226x";
import { tunnelAlignments } from "./roads.js?v=20261226x";
import {
  carriedItem, clothingCue, festivalOn, officeLitShare, pedestrianFlow,
  queueLength, seaWeather, stationCrowding,
} from "./details.js?v=20261226x";
import {
  AdaptiveQuality, densityCells, deviceClass, dprCap, frameDue,
  gestureBudget, gestureRedrawDue, isPhoneLike, markerBudget,
  selectMarkers, similarityTransform, DRAW_MS,
} from "./perf.js?v=20261226x";

const MAPLIBRE_JS = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js";
const MAPLIBRE_CSS = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css";
// SRI hashes for the pinned MapLibre build (from unpkg package meta).
const MAPLIBRE_JS_SRI = "sha256-vpYzxNhw4m+zfxz+XFp3GBZnEUAD6hYgeseFDY2ordE=";
const MAPLIBRE_CSS_SRI = "sha256-V2sIX92Uh6ZaGSFTKMHghsB85b9toJtmazgG09AI2uk=";

// Real vehicle dimensions (metres) for ground-plane 3D rendering.
export const VEHICLE_DIMS_M = {
  mtr: [80, 3.2, 3.8], lrt: [30, 2.7, 3.4], bus: [11, 2.6, 4.4],
  minibus: [7, 2.1, 2.9], ferry: [35, 9, 6], tram: [9, 2.2, 4.6],
  taxi: [4.7, 1.9, 1.6], car: [4.6, 1.9, 1.6], goods: [7.5, 2.5, 3.2],
  fire: [8.5, 2.5, 3.2], police: [4.8, 1.9, 1.6], ambulance: [6.0, 2.2, 2.8],
};
// Ground footprint corners (lat/lng) of a vehicle centred at lat/lng,
// oriented by heading (bearing-like atan2(dlng, dlat)). Corners lie ON
// the ground plane; projecting them through the pitched map gives the
// correct foreshortening instead of a flat screen-space sticker.
export function vehicleFootprintCorners(lat, lng, heading, kind) {
  const [len, wid] = VEHICLE_DIMS_M[kind] || VEHICLE_DIMS_M.car;
  const fwdLat = Math.cos(heading); const fwdLng = Math.sin(heading);
  const sideLat = -Math.sin(heading); const sideLng = Math.cos(heading);
  const mLat = 1 / 111000;
  const mLng = 1 / (111000 * Math.cos(lat * Math.PI / 180));
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([f, sd]) => ({
    lat: lat + (fwdLat * f * len / 2 + sideLat * sd * wid / 2) * mLat,
    lng: lng + (fwdLng * f * len / 2 + sideLng * sd * wid / 2) * mLng,
  }));
}
// Screen-space vertical offset (px, upward) for a height in metres at a
// given camera pitch: zero looking straight down, growing with pitch.
export function verticalOffsetPx(heightM, pxPerMetre, pitchDeg) {
  return heightM * pxPerMetre * Math.sin(pitchDeg * Math.PI / 180);
}

// Vehicle destination-label budget: grows gradually with zoom (no
// cliff where hundreds of labels appear at one zoom step) and with
// screen area, capped so labels never carpet the map. Phones get a
// smaller share of the same budget instead of none.
export function vehicleLabelBudget(zoom, width, height, isPhone = false) {
  if (zoom < 14) return 0;
  const zoomFactor = Math.min(1, (zoom - 13.5) / 2.5); // 14->0.2, 16->1
  const areaCap = Math.round((width * height) / 65000);
  const cap = Math.max(8, Math.min(isPhone ? 18 : 42, areaCap));
  return Math.max(4, Math.round(cap * zoomFactor));
}

// --- 3D occlusion ghosting -------------------------------------------
// The citizen/vehicle canvas sits ABOVE the MapLibre buildings, so a
// bus behind a tower used to draw solid through the translucent
// extrusion. Depth-aware fix without a depth buffer: ask MapLibre
// which rendered buildings cover a marker's screen point, then check
// whether that building's footprint front edge is nearer the camera
// (lower on screen) than the marker. Occluded markers draw as a
// semi-transparent ghost with a dashed outline; visible ones stay
// solid. Queries are the expensive part, so they are throttled and
// capped per refresh (phones get the smallest budget) and results are
// reused between refreshes.
export function occlusionBudget(isPhone = false, isTablet = false, qualityLevel = 0) {
  const base = isPhone
    ? { maxChecks: 70, intervalMs: 450 }
    : isTablet
      ? { maxChecks: 120, intervalMs: 350 }
      : { maxChecks: 220, intervalMs: 250 };
  if (qualityLevel >= 3) return { maxChecks: Math.ceil(base.maxChecks / 2), intervalMs: base.intervalMs * 2 };
  if (qualityLevel >= 2) return { maxChecks: Math.ceil(base.maxChecks * 0.75), intervalMs: Math.round(base.intervalMs * 1.5) };
  return base;
}
// A building occludes a marker only if some part of its footprint is
// in front of the marker: nearer ground points project lower on a
// pitched map, so the footprint's frontmost (max-y) vertex must sit
// below the marker. A tall building BEHIND the marker also covers the
// screen point with its facade, but its whole footprint is above the
// marker, so it must not ghost it.
export function buildingOccludes(markerY, footprintFrontY, marginPx = 4) {
  return Number.isFinite(footprintFrontY) && footprintFrontY > markerY + marginPx;
}
export function ghostAlpha(occluded, priority = false) {
  if (!occluded) return 1;
  return priority ? 0.5 : 0.28;
}

function loadMapLibre() {
  if (window.maplibregl) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (!document.querySelector(`link[href="${MAPLIBRE_CSS}"]`)) {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = MAPLIBRE_CSS;
      css.integrity = MAPLIBRE_CSS_SRI;
      css.crossOrigin = "anonymous";
      document.head.appendChild(css);
    }
    const script = document.createElement("script");
    script.src = MAPLIBRE_JS;
    script.integrity = MAPLIBRE_JS_SRI;
    script.crossOrigin = "anonymous";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("MapLibre failed to load"));
    document.head.appendChild(script);
  });
}

// 3D ground must never be a transparent void. The old style had no
// background layer and the ground was only OSM raster tiles, while
// buildings come from a different source (OpenFreeMap vector): when
// OSM tiles were slow, rate-limited or failed, buildings floated on
// the dark container colour with no ground at all. Layer order now:
// solid background -> vector water/land (same source as buildings,
// visible whenever raster is missing) -> raster ground -> buildings.
// Dark mode uses the same native-dark Esri tiles as the 2D map
// (upscaled past z16); colour mode uses OSM. Tile errors swap the
// raster source to the other provider (see ensure3d).
const GROUND_TILES = {
  dark: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
  colour: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
};
function followStyle(mode = "dark") {
  const dark = mode !== "colour";
  return {
    version: 8,
    sources: {
      ground: {
        type: "raster",
        tiles: [GROUND_TILES[dark ? "dark" : "colour"]],
        tileSize: 256,
        attribution: dark
          ? "Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ"
          : "&copy; OpenStreetMap contributors",
        // Esri dark-gray canvas tops out at z16; MapLibre upscales
        // beyond source maxzoom instead of fetching missing tiles.
        maxzoom: dark ? 16 : 19,
      },
      openfreemap: {
        type: "vector",
        url: "https://tiles.openfreemap.org/planet",
      },
    },
    layers: [
      // Always-visible ground plane: land-coloured, never transparent.
      { id: "ground-bg", type: "background",
        paint: { "background-color": dark ? "#1a2432" : "#d8e2d0" } },
      // Vector sea/land under the raster: if raster tiles fail, the
      // coastline still reads instead of a void.
      { id: "ground-water", type: "fill", source: "openfreemap",
        "source-layer": "water",
        paint: { "fill-color": dark ? "#0d1b2e" : "#a9cbe8" } },
      { id: "ground-land", type: "fill", source: "openfreemap",
        "source-layer": "landcover",
        paint: { "fill-color": dark ? "#1e2a3a" : "#cfe0c2", "fill-opacity": 0.7 } },
      { id: "ground-raster", type: "raster", source: "ground",
        paint: dark
          ? { "raster-opacity": 1 }
          : { "raster-hue-rotate": 180, "raster-saturation": -0.35,
              "raster-brightness-min": 0.05, "raster-brightness-max": 0.75,
              "raster-contrast": 0.05 } },
      {
        id: "buildings-3d",
        type: "fill-extrusion",
        source: "openfreemap",
        "source-layer": "building",
        minzoom: 14.5,
        filter: ["!", ["has", "hide_3d"]],
        paint: {
          "fill-extrusion-color": "#8fa3b8",
          "fill-extrusion-height": ["min", ["coalesce", ["get", "render_height"], ["*", ["coalesce", ["get", "building:levels"], 5], 3.2]], 160],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.52,
        },
      },
    ],
  };
}

export class PulseRenderer {
  constructor(engine) {
    this.engine = engine;
    this.stage = document.getElementById("stage");
    this._deviceEarly = deviceClass({
      width: window.innerWidth, height: window.innerHeight,
      coarse: window.matchMedia?.("(pointer: coarse)").matches,
    });
    this._phoneEarly = this._deviceEarly === "phone";
    this._touchEarly = this._deviceEarly !== "desktop";
    this.map = L.map("map", {
      zoomControl: false,
      minZoom: 10,
      maxZoom: 18,
      attributionControl: true,
      // Pinch zoom on phones: fractional snap so the gesture tracks
      // fingers instead of fighting a 1-level snap animation after
      // release; no fade/marker zoom animation competing for frames.
      zoomSnap: this._touchEarly ? 0.25 : 1,
      zoomDelta: this._touchEarly ? 0.5 : 1,
      fadeAnimation: true, // tiles fade in instead of flashing/pop-in on zoom
      markerZoomAnimation: !this._touchEarly,
      zoomAnimationThreshold: 4,
      // Vector layers (MTR lines, district markers) on canvas on
      // phones: dozens of SVG paths re-projected per pan frame in
      // Safari cost more than one canvas blit.
      preferCanvas: this._touchEarly,
    }).setView([22.352, 114.145], 11);

    // Basemap (all devices): natively dark Esri World Dark Gray by
    // default -- no CSS filter on the tile pane anywhere (the old
    // desktop invert/hue-rotate chain forced full-screen re-filtering
    // while panning). Colour mode (More > Settings, persisted) uses
    // keyless OSM standard tiles, also unfiltered, for street detail.
    // CARTO dark_all serves "API KEY REQUIRED" watermark tiles without
    // a key and must not be used. Fallbacks: dark errors -> OSM +
    // invert filter; colour errors -> Esri World Street Map.
    this.basemapFallback = false;
    this.tileErrors = 0;
    this.basemapMode = (() => {
      try { return localStorage.getItem("hkpulse-basemap") === "colour" ? "colour" : "dark"; }
      catch { return "dark"; }
    })();
    this._basemapUrls = {
      dark: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      darkRef: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
      colour: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      street: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    };
    this._basemapAttribution = {
      dark: "Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ",
      colour: "&copy; <a href=\"https://www.openstreetmap.org/copyright\">OpenStreetMap</a> contributors",
      street: "Tiles &copy; Esri",
    };
    this._currentAttribution = this._basemapAttribution[this.basemapMode];
    this.light = L.tileLayer(this._basemapUrls[this.basemapMode], {
      attribution: this._currentAttribution,
      maxZoom: 19,
      // Do not fetch/decode new tiles mid-pinch on touch devices:
      // existing tiles scale during the gesture, fresh on idle.
      // No tile fetch mid-zoom on any device: existing tiles scale
      // during the gesture, fresh tiles fade in on idle (no flash).
      updateWhenZooming: false,
      updateWhenIdle: true,
      keepBuffer: 2,
      // Esri dark-gray canvas tops out at z16: upscale beyond it
      // instead of fetching (and flashing) missing tiles.
      maxNativeZoom: this.basemapMode === "dark" ? 16 : 19,
    });
    this.light.on("tileerror", () => {
      this.tileErrors += 1;
      if (!this.basemapFallback && this.tileErrors >= 6) {
        this.basemapFallback = true;
        this.tileErrors = 0;
        if (this.basemapRef) { this.map.removeLayer(this.basemapRef); this.basemapRef = null; }
        if (this.basemapMode === "dark") {
          // Dark tiles unavailable: OSM street tiles + invert filter.
          this.light.setUrl(this._basemapUrls.colour);
          this._setAttribution(this._basemapAttribution.colour);
          const pane = this.map.getPane("tilePane");
          if (pane) pane.style.filter = "invert(92%) hue-rotate(180deg)";
        } else {
          this.light.setUrl(this._basemapUrls.street);
          this._setAttribution(this._basemapAttribution.street);
        }
        this.showBasemapNotice("底圖來源載入失敗，已自動切換後備地圖。");
      } else if (this.basemapFallback && this.tileErrors >= 12) {
        this.showBasemapNotice("底圖暫時載入唔到，模擬標記照常顯示；請檢查網絡後重新整理。");
      }
    });
    this.light.on("tileload", () => { this.tileErrors = 0; });
    this.light.addTo(this.map);
    this.basemapRef = null;
    if (this.basemapMode === "dark") this._addDarkRef();
    // Idle-preload next-zoom tiles so pinch-in finds them cached
    // instead of flashing blank/dark gaps while they load.
    this.map.on("moveend zoomend", () => this._scheduleTilePreload());
    L.control.zoom({ position: "bottomright" }).addTo(this.map);
    // Phone basemap tint: a translucent navy layer between the tile
    // pane (z 200) and the vector overlay pane (z 400). See
    // setBasemapForHour for why phones avoid the full filter chain.
    this.basemapTint = document.createElement("div");
    this.basemapTint.className = "basemap-tint";
    this.basemapTint.setAttribute("aria-hidden", "true");
    this.map.getContainer().appendChild(this.basemapTint);

    this.heatCanvas = document.createElement("canvas");
    this.heatCtx = this.heatCanvas.getContext("2d");
    this.mtrLayer = L.layerGroup();
    this.drawMtr();
    this.drawDistricts();

    this.canvas = document.getElementById("fx");
    this.ctx = this.canvas.getContext("2d");
    this.showHeat = false;
    this.showTraffic = true;
    // Layer visibility (people / vehicles / labels / rail lines),
    // persisted locally; defaults show everything.
    this.layers = { people: true, vehicles: true, labels: true, rail: true };
    try {
      const saved = JSON.parse(localStorage.getItem("hkpulse-layers") || "{}");
      for (const k of Object.keys(this.layers)) if (typeof saved[k] === "boolean") this.layers[k] = saved[k];
    } catch { /* private mode */ }
    this.showPeople = this.layers.people;
    this.showLabels = this.layers.labels;
    this.showTraffic = this.layers.vehicles;
    this.balanceMode = true; // weighted people/vehicles (fairness)
    this.selectedVehicle = null;
    this.qualityStride = 1;
    // Adaptive quality: low-end mode starts degraded; the FPS monitor
    // steps marker budget / resolution / effects down and back up
    // with hysteresis. Manual citizen-count tier is untouched here.
    this.lowEnd = (() => {
      try { return localStorage.getItem("hkpulse-lowend") === "1"; } catch { return false; }
    })();
    // Phone = coarse pointer + short side <800px (landscape phones
    // included). Phones START at quality 1 (DPR cap 1.5, smaller
    // marker budgets): starting at full quality and degrading after
    // seconds of lag is what made iPhone Safari feel unusable. The
    // adaptive monitor can still recover to 0 on sustained >55fps.
    this.device = this._deviceEarly;
    this.isPhone = this.device === "phone";
    this.isTablet = this.device === "tablet";
    this.isTouch = this.device !== "desktop";
    this.adaptive = new AdaptiveQuality({
      startLevel: this.lowEnd ? 2 : this.isTouch ? 1 : 0,
    });
    this.qualityLevel = this.adaptive.level;
    this.qualityStride = this.qualityLevel >= 2 ? 2 : 1;
    this.followed = null;
    this.frameStats = { agents: 0, vehicles: 0, cells: 0, culled: 0, occluded: 0 };
    this._occlusion = new Map(); // marker key -> behind a building?
    this._occlusionAt = 0;
    this._glowSprites = new Map();
    this._vehicleSprites = new Map();
    this._drawQueued = false;
    this.showRain = true;
    this.showMtr = this.layers.rail;
    if (this.showMtr) this.mtrLayer.addTo(this.map);
    this.showFlowLines = true;
    this.selected = null;
    this.flow = [];
    this.weatherBits = [];
    this.follow3d = false;
    this.map3d = null;
    this.map3dReady = null;
    this.savedView = null;
    this.lastFollow = null;
    this.followHold = false;
    this.clickHandler = null;
    this.highlight = null; // {path:[{lat,lng}], points:[{lat,lng,label}]} from search
    this.resize(true);
    window.addEventListener("resize", () => this.scheduleResize());
    // Panels/dock can resize the stage without a window resize; keep the
    // canvas exactly stage-sized so markers never spill over the dock.
    if (typeof ResizeObserver !== "undefined" && this.canvas.parentElement) {
      this._stageObserver = new ResizeObserver(() => {
        const r = this.canvas.parentElement.getBoundingClientRect();
        if (Math.abs(r.width - (this.w || 0)) > 1 || Math.abs(r.height - (this.h || 0)) > 1) this.resize();
      });
      this._stageObserver.observe(this.canvas.parentElement);
    }
    window.addEventListener("orientationchange", () => setTimeout(() => this.resize(true), 250));
    // Coalesce map move/zoom redraws into one animation frame so a
    // pan gesture never queues a full draw per move event. The heat
    // raster is screen-space, so a move invalidates it.
    this.map.on("move zoom resize", () => {
      this.heatDirty = true;
      // Frozen overlay follows the map by CSS transform only.
      if (this.gesturing && this.isTouch && this._frozenAnchors) {
        this.updateFrozenTransform();
        return;
      }
      this.scheduleDraw();
    });
    // Gesture mode: pinch/pan start-stop from Leaflet. While active
    // on phones, draw() is throttled and lightweight (see perf.js).
    this.gesturing = false;
    const gestureOn = () => {
      const was = this.gesturing;
      this.gesturing = true;
      clearTimeout(this._gestureEndTimer);
      // Watchdog: a missed moveend/zoomend (interrupted gesture,
      // browser quirk) must never leave the overlay frozen while
      // the clock keeps running. Any real gesture refreshes this
      // via move events below; 2.5s of silence force-clears it.
      clearTimeout(this._gestureWatchdog);
      this._gestureWatchdog = setTimeout(() => {
        if (!this.gesturing) return;
        this.gesturing = false;
        this.unfreezeOverlay();
        this.heatDirty = true;
        this.draw();
      }, 2500);
      if (!was && this.isTouch && !this.follow3d) this.freezeOverlay();
    };
    const gestureOff = () => {
      clearTimeout(this._gestureWatchdog);
      clearTimeout(this._gestureEndTimer);
      this._gestureEndTimer = setTimeout(() => {
        this.gesturing = false;
        this.unfreezeOverlay();
        this.heatDirty = true;
        this.draw(); // first post-gesture frame is a full draw
      }, 90);
    };
    this.map.on("zoomstart movestart", gestureOn);
    this.map.on("zoomend moveend", gestureOff);
    this.updateHeat();
  }

  scheduleDraw() {
    if (this._drawQueued) return;
    this._drawQueued = true;
    requestAnimationFrame(() => {
      this._drawQueued = false;
      // Dedupe against the main loop: it already draws every frame,
      // so a move/zoom redraw landing in the same frame would paint
      // the whole scene twice. The next loop frame (<=16ms) picks up
      // the new view.
      if (performance.now() - (this._lastDrawAt || 0) < 14) return;
      this.draw();
    });
  }

  // Resize is debounced to one rAF and small height-only changes are
  // ignored: Safari's collapsing URL bar fires resize repeatedly
  // while scrolling/panning, and each one used to reallocate the
  // canvas and invalidate the Leaflet size mid-gesture.
  scheduleResize() {
    if (this._resizeQueued) return;
    this._resizeQueued = true;
    requestAnimationFrame(() => {
      this._resizeQueued = false;
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w === this._lastWinW && Math.abs(h - (this._lastWinH || h)) < 90) return;
      this._lastWinW = w;
      this._lastWinH = h;
      this.resize();
    });
  }

  // Marker selection cached for 250ms: positions are re-read from the
  // fresh candidate objects every frame, but the ranking (the costly
  // part) is reused. Recomputed early if the viewport moved so far
  // that most cached picks are no longer candidates.
  cachedSelection(key, candidates, budget, priorityIds, weightOf) {
    const now = performance.now();
    const cache = this._selCache?.[key];
    if (cache && now - cache.at < 250 && cache.budget === budget
      && candidates.length > budget) {
      const kept = candidates.filter((c) => cache.ids.has(c.id) || priorityIds.has(c.id));
      if (kept.length >= Math.min(budget, candidates.length) * 0.7) return kept;
    }
    const drawn = selectMarkers(candidates, budget, priorityIds, weightOf);
    (this._selCache ||= {})[key] = {
      at: now, budget, ids: new Set(drawn.map((c) => c.id)),
    };
    return drawn;
  }

  // Feed frame time to the adaptive-quality monitor. A level change
  // rescales the canvas backing store (dynamic resolution); DOM
  // text and panels are never scaled, so they stay crisp.
  sampleFrame(dtSec) {
    const level = this.adaptive.sample(dtSec);
    if (level !== this.qualityLevel) {
      this.qualityLevel = level;
      this.qualityStride = level >= 2 ? 2 : 1;
      this.resize(true);
      this.applyMap3dQuality();
    }
    return this.qualityLevel;
  }

  // Keep the 3D view at the same resolution cap as the 2D canvas and
  // thin the building extrusions on phones under load.
  applyMap3dQuality() {
    if (!this.map3d) return;
    try {
      this.map3d.setPixelRatio?.(dprCap({
        devicePixelRatio: window.devicePixelRatio || 1,
        qualityLevel: this.qualityLevel, lowEnd: this.lowEnd,
      }));
      if (this.map3d.getLayer?.("buildings-3d")) {
        const thin = this.isPhone && this.qualityLevel >= 1;
        this.map3d.setPaintProperty("buildings-3d", "fill-extrusion-opacity", thin ? 0.34 : 0.52);
        this.map3d.setLayerZoomRange?.("buildings-3d", thin ? 15.5 : 14.5, 24);
      }
    } catch { /* style not loaded yet; ensure3d reapplies on load */ }
  }

  // Padded geographic viewport for strict culling before projection:
  // off-screen citizens/vehicles cost one bounds comparison, not a
  // Leaflet projection plus canvas work.
  viewBounds(padFraction = 0.08) {
    let bounds = null;
    if (this.follow3d && this.map3d) bounds = this.map3d.getBounds();
    else bounds = this.map.getBounds();
    const south = bounds.getSouth();
    const north = bounds.getNorth();
    const west = bounds.getWest();
    const east = bounds.getEast();
    const padLat = (north - south) * padFraction;
    const padLng = (east - west) * padFraction;
    return {
      south: south - padLat, north: north + padLat,
      west: west - padLng, east: east + padLng,
    };
  }

  inBounds(point, bounds) {
    return point.lat >= bounds.south && point.lat <= bounds.north
      && point.lng >= bounds.west && point.lng <= bounds.east;
  }

  // Citizens who must never be thinned out: selected, followed,
  // their companion and their household.
  priorityAgentIds() {
    // Cached: membership only changes with selection/follow (or while
    // citizens are still spawning in), not per frame.
    const key = `${this.selected?.id ?? ""}|${this.followed?.id ?? ""}|${this.engine.agents.length}`;
    if (this._priorityKey === key && this._priorityIds) return this._priorityIds;
    const ids = new Set();
    for (const agent of [this.selected, this.followed]) {
      if (!agent) continue;
      ids.add(agent.id);
      if (agent.companionId) ids.add(agent.companionId);
      if (this.engine.householdMembers) {
        for (const member of this.engine.householdMembers(agent)) ids.add(member.id);
      }
    }
    this._priorityKey = key;
    this._priorityIds = ids;
    return ids;
  }

  budget() {
    const base = markerBudget({
      zoom: this.getZoom(),
      width: this.w || window.innerWidth,
      height: this.h || window.innerHeight,
      coarse: this.isTouch,
      qualityLevel: this.qualityLevel,
      device: this.device,
    });
    return this.gesturing && this.isTouch ? gestureBudget(base) : base;
  }

  // True when the main loop should paint this frame. During a phone
  // pinch/pan, cap overlay redraws at ~30fps so Leaflet's tile-pane
  // transform gets the frame budget; sim tick continues regardless.
  // Shared frame pressure from the app loop governor. Keyed to the
  // TARGET population and background-spawn state, not only citizens
  // created so far: at 8,720/25,000 the old current-count checks
  // left desktop redrawing every rAF with stride 1.
  setFramePressure(level, { background = false, targetAgents = 0, speed = 1 } = {}) {
    this.framePressure = Math.max(0, Math.min(3, Math.floor(level) || 0));
    this.frameBackground = !!background;
    this.frameTargetAgents = targetAgents || this.engine.targetAgentCount
      || this.engine.agents.length;
    this.frameSpeed = speed;
  }

  heavyScene() {
    return this.framePressure >= 1
      || (this.frameTargetAgents || this.engine.targetAgentCount || 0) > 20000
      || (this.frameBackground && (this.frameTargetAgents || 0) > 12000)
      || (this.frameSpeed || 1) >= 600;
  }

  redrawDue(now = performance.now(), drawMsOverride = null) {
    if (this.gesturing && this.isTouch) return false;
    const drawMs = drawMsOverride
      ?? Math.max(DRAW_MS[this.device] || 0, this.heavyScene() ? 34 : 0);
    if (drawMs) return frameDue(this._lastDrawAt, now, drawMs);
    return gestureRedrawDue(this._lastDrawAt, now, false);
  }

  // Freeze the citizen/vehicle canvas during a phone pinch/pan:
  // capture two lat/lng anchors and their screen points; on each
  // map move, re-project just the anchors and set a CSS similarity
  // transform so the compositor scales/translates the frozen
  // bitmap with the tiles. Zero scene redraw during the gesture --
  // the smoothest possible pan/zoom. Repainted on gesture end.
  freezeOverlay() {
    try {
      const a = this.map.containerPointToLatLng([0, 0]);
      const b = this.map.containerPointToLatLng([this.w || 390, this.h || 844]);
      this._frozenAnchors = {
        a, b,
        a0: { x: 0, y: 0 },
        b0: { x: this.w || 390, y: this.h || 844 },
      };
      this.canvas.style.transformOrigin = "0 0";
      this.canvas.style.willChange = "transform";
    } catch { this._frozenAnchors = null; }
  }

  updateFrozenTransform() {
    const f = this._frozenAnchors;
    if (!f) return;
    const a1 = this.map.latLngToContainerPoint(f.a);
    const b1 = this.map.latLngToContainerPoint(f.b);
    const m = similarityTransform(f.a0, f.b0, a1, b1);
    this.canvas.style.transform = `matrix(${m.a},${m.b},${m.c},${m.d},${m.e},${m.f})`;
  }

  unfreezeOverlay() {
    this._frozenAnchors = null;
    if (this.canvas) {
      this.canvas.style.transform = "";
      this.canvas.style.willChange = "";
    }
  }

  // Pre-rendered radial glow sprite per colour, reused every frame
  // instead of creating a gradient per glow per frame.
  glowSprite(colour) {
    let sprite = this._glowSprites.get(colour);
    if (sprite) return sprite;
    sprite = document.createElement("canvas");
    sprite.width = 128;
    sprite.height = 128;
    const g = sprite.getContext("2d");
    const gradient = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, colour);
    gradient.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gradient;
    g.fillRect(0, 0, 128, 128);
    this._glowSprites.set(colour, sprite);
    return sprite;
  }

  drawGlow(x, y, radius, colour, alpha) {
    const ctx = this.ctx;
    ctx.globalAlpha = alpha;
    ctx.drawImage(this.glowSprite(colour), x - radius, y - radius, radius * 2, radius * 2);
    ctx.globalAlpha = 1;
  }

  resize(force = false) {
    this._lastWinW = window.innerWidth;
    this._lastWinH = window.innerHeight;
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = dprCap({
      devicePixelRatio: window.devicePixelRatio || 1,
      qualityLevel: this.qualityLevel, lowEnd: this.lowEnd, phone: this.isPhone, tablet: this.isTablet,
    });
    // Same-size guard: reallocating the backing store clears the
    // canvas, and panel/dock ResizeObserver churn plus adaptive
    // quality changes used to trigger it repeatedly, leaving a
    // blank/frozen-looking map while timers kept running.
    if (!force && Math.abs(rect.width - (this.w || 0)) <= 1
      && Math.abs(rect.height - (this.h || 0)) <= 1 && dpr === this.dpr) return;
    if (force && Math.abs(rect.width - (this.w || 0)) <= 1
      && Math.abs(rect.height - (this.h || 0)) <= 1 && dpr === this.dpr
      && this.canvas.width > 0) return;
    this.dpr = dpr;
    this.canvas.width = Math.floor(rect.width * dpr);
    this.canvas.height = Math.floor(rect.height * dpr);
    this.canvas.style.width = `${rect.width}px`;
    this.canvas.style.height = `${rect.height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = rect.width;
    this.h = rect.height;
    if (this.map3d) this.map3d.resize();
    // Stage size changed (mobile panels or rotation), so redraw immediately.
    this.map.invalidateSize();
  }

  getZoom() {
    if (this.follow3d && this.map3d) return this.map3d.getZoom();
    return this.map.getZoom();
  }

  // Degrees of latitude spanned by one screen pixel at the current
  // zoom, so tap hit radii can be sized in pixels (finger-sized at
  // every zoom) instead of fixed degrees.
  degreesPerPixel() {
    try {
      const a = this.map.containerPointToLatLng([0, 0]);
      const b = this.map.containerPointToLatLng([0, 100]);
      const d = Math.abs(a.lat - b.lat) / 100;
      if (d > 0) return d;
    } catch { /* fall through */ }
    return 0.0001;
  }

  // Screen-space hit test: nearest drawn citizen/vehicle within a
  // constant pixel radius at EVERY zoom. Geographic-degree radii
  // were the zoom bug: a fixed degree floor is ~660m at street zoom
  // (selects something far from the finger) while a pixel-derived
  // degree radius collapses if degreesPerPixel is stale mid-gesture.
  // Projecting the in-viewport pool and measuring pixels matches
  // exactly what the finger sees on the canvas.
  hitTestScreen(x, y, agentRadiusPx = 44, vehicleRadiusPx = 40) {
    const bounds = this.viewBounds(0.25);
    let agent = null; let agentPx = Infinity;
    if (this.layers.people) {
      for (const a of this.engine.visibleAgents()) {
        if (a.segment && (a.segment.kind === "ride" || a.segment.kind === "drive")) continue;
        if (a.underground || !this.inBounds(a, bounds)) continue;
        const p = this.project(a.lat, a.lng);
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < agentPx) { agentPx = d; agent = a; }
      }
      if (agentPx > agentRadiusPx) { agent = null; agentPx = Infinity; }
    }
    let vehicle = null; let vehiclePx = Infinity;
    if (this.layers.vehicles) {
      const zoom = this.getZoom();
      for (const v of this.engine.visibleVehicles()) {
        if (v.underground || !this.inBounds(v, bounds)) continue;
        // Lightweight services are not drawn individually at street
        // zoom until promoted; never select an invisible vehicle.
        if (v.lightweight && zoom >= 12 && !this.follow3d) continue;
        const lane = ["bus", "minibus", "taxi", "car", "goods", "fire", "police", "ambulance"]
          .includes(v.kind) && zoom >= 12 ? 0.000035 : 0;
        const p = this.project(v.lat + Math.sin(v.heading || 0) * lane,
          v.lng - Math.cos(v.heading || 0) * lane);
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < vehiclePx) { vehiclePx = d; vehicle = v; }
      }
      if (vehiclePx > vehicleRadiusPx) { vehicle = null; vehiclePx = Infinity; }
    }
    return { agent, agentPx, vehicle, vehiclePx };
  }

  onMapClick(handler) {
    this.clickHandler = handler;
    // Three tap paths, de-duplicated by screen position + time so
    // one physical tap selects once: pointer events, touch events
    // (iOS Safari can cancel pointer events when Leaflet's gesture
    // recogniser takes over, which left street-zoom taps dead), and
    // click. Leaflet/MapLibre click remains a geo fallback.
    let lastFire = { at: 0, x: -999, y: -999 };
    const fire = (lat, lng, pt = null) => {
      const now = performance.now();
      if (pt && now - lastFire.at < 700
        && Math.hypot(pt.x - lastFire.x, pt.y - lastFire.y) < 28) return;
      if (pt) lastFire = { at: now, x: pt.x, y: pt.y };
      handler(lat, lng, pt);
    };
    this._fireMapClick = fire;
    const stage = this.stage || document.getElementById("stage");
    const toLatLng = (clientX, clientY) => {
      const rect = stage.getBoundingClientRect();
      const pt = { x: clientX - rect.left, y: clientY - rect.top };
      if (this.follow3d && this.map3d) {
        const ll = this.map3d.unproject([pt.x, pt.y]);
        return { lat: ll.lat, lng: ll.lng, pt };
      }
      const ll = this.map.mouseEventToLatLng({ clientX, clientY });
      return { lat: ll.lat, lng: ll.lng, pt };
    };
    this.map.on("click", (e) => {
      const pt = this.map.latLngToContainerPoint(e.latlng);
      fire(e.latlng.lat, e.latlng.lng, { x: pt.x, y: pt.y });
    });
    if (!stage || stage.dataset.tapSelectBound) return;
    stage.dataset.tapSelectBound = "1";
    const uiTarget = (t) => t?.closest?.(
      "button,a,input,label,select,textarea,.legend,.follow-banner,.highlight-clear,.layer-menu,.leaflet-control,.maplibregl-ctrl");
    let down = null;
    const begin = (x, y, id) => { down = { x, y, at: performance.now(), id }; };
    const finish = (x, y, id, target) => {
      if (!down || (id !== undefined && id !== down.id)) return;
      const moved = Math.hypot(x - down.x, y - down.y);
      const held = performance.now() - down.at;
      down = null;
      if (moved > 14 || held > 700 || uiTarget(target)) return;
      try { const r = toLatLng(x, y); fire(r.lat, r.lng, r.pt); } catch { /* click fallback */ }
    };
    const activePointers = new Set();
    stage.addEventListener("pointerdown", (e) => {
      activePointers.add(e.pointerId);
      if (activePointers.size > 1) { down = null; return; }
      begin(e.clientX, e.clientY, e.pointerId);
    }, { passive: true });
    stage.addEventListener("pointerup", (e) => {
      activePointers.delete(e.pointerId);
      finish(e.clientX, e.clientY, e.pointerId, e.target);
    }, { passive: true });
    stage.addEventListener("pointercancel", (e) => {
      activePointers.delete(e.pointerId);
      // Do not clear `down`: iOS may cancel the pointer when the
      // map gesture recogniser engages, but the matching touchend
      // still arrives and must be able to complete the tap.
    }, { passive: true });
    stage.addEventListener("touchstart", (e) => {
      if (e.touches.length > 1) { down = null; return; }
      const t = e.changedTouches[0];
      if (t && !down) begin(t.clientX, t.clientY, undefined);
    }, { passive: true });
    stage.addEventListener("touchend", (e) => {
      const t = e.changedTouches[0];
      if (t) finish(t.clientX, t.clientY, undefined, e.target);
    }, { passive: true });
    stage.addEventListener("click", (e) => {
      if (uiTarget(e.target)) return;
      try { const r = toLatLng(e.clientX, e.clientY); fire(r.lat, r.lng, r.pt); } catch { /* ignore */ }
    }, { passive: true });
  }

  showBasemapNotice(text) {
    let el = document.getElementById("basemapNotice");
    if (!el) {
      el = document.createElement("div");
      el.id = "basemapNotice";
      el.setAttribute("role", "status");
      el.style.cssText = "position:absolute;left:50%;top:64px;transform:translateX(-50%);z-index:1200;background:rgba(10,18,32,.92);color:#e8f2ff;border:1px solid rgba(255,255,255,.25);border-radius:10px;padding:8px 14px;font-size:13px;pointer-events:none;max-width:90%";
      this.stage?.appendChild(el);
    }
    el.textContent = text;
    clearTimeout(this._basemapNoticeTimer);
    this._basemapNoticeTimer = setTimeout(() => el.remove(), 8000);
  }

  _scheduleTilePreload() {
    clearTimeout(this._tilePreloadTimer);
    this._tilePreloadTimer = setTimeout(() => {
      const run = () => this._preloadAdjacentZoom();
      if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 2000 });
      else run();
    }, 600);
  }

  _preloadAdjacentZoom() {
    const z = Math.round(this.map.getZoom()) + 1;
    const maxNative = this.light.options.maxNativeZoom ?? 19;
    if (z > maxNative || this.basemapFallback) return;
    const b = this.map.getBounds();
    const n = 2 ** z;
    const x0 = Math.floor(((b.getWest() + 180) / 360) * n);
    const x1 = Math.floor(((b.getEast() + 180) / 360) * n);
    const lat2y = (lat) => Math.floor(
      ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
    const y0 = lat2y(b.getNorth()); const y1 = lat2y(b.getSouth());
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 24) return; // cap: viewport tiles only
    const template = this._basemapUrls[this.basemapMode];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const img = new Image();
      img.src = template.replace("{z}", z).replace("{x}", x).replace("{y}", y);
    }
  }

  _setAttribution(text) {
    if (this._currentAttribution === text) return;
    this.map.attributionControl?.removeAttribution(this._currentAttribution);
    this.map.attributionControl?.addAttribution(text);
    this._currentAttribution = text;
  }

  _addDarkRef() {
    // Dark-gray reference layer carries the labels/roads detail.
    this.basemapRef = L.tileLayer(this._basemapUrls.darkRef,
      { maxZoom: 19, maxNativeZoom: 16, updateWhenZooming: false, updateWhenIdle: true, keepBuffer: 2 });
    this.basemapRef.addTo(this.map);
  }

  setBasemapMode(mode) {
    this.basemapMode = mode === "colour" ? "colour" : "dark";
    try { localStorage.setItem("hkpulse-basemap", this.basemapMode); } catch { /* private mode */ }
    this.basemapFallback = false;
    this.tileErrors = 0;
    const pane = this.map.getPane("tilePane");
    if (pane) pane.style.filter = "";
    this.light.options.maxNativeZoom = this.basemapMode === "dark" ? 16 : 19;
    this.light.setUrl(this._basemapUrls[this.basemapMode]);
    this._setAttribution(this._basemapAttribution[this.basemapMode]);
    if (this.basemapRef) { this.map.removeLayer(this.basemapRef); this.basemapRef = null; }
    if (this.basemapMode === "dark") this._addDarkRef();
    this._basemapBucket = null; // re-apply tint for current hour
  }

  setBasemapForHour(hour = 12) {
    const { sunrise, sunset } = this.sunTimes(this.engine?.simTime || new Date());
    const bucket = (hour >= sunset + 0.4 || hour < sunrise - 0.4) ? "night"
      : (hour >= sunset - 0.8 || hour < sunrise + 0.5) ? "dusk" : "day";
    // Cached by bucket: this used to rewrite a 5-6 function CSS filter
    // on the whole Leaflet tile pane on EVERY animation frame, forcing
    // Safari to re-filter the full-screen tile layer continuously --
    // the single biggest cause of phone lag. Now the style is written
    // only when the day/dusk/night bucket actually changes (the app
    // loop also calls this at most once per simulated minute).
    if (bucket === this._basemapBucket) return;
    this._basemapBucket = bucket;
    if (!this.map.hasLayer(this.light)) this.light.addTo(this.map);
    const pane = this.map.getPane("tilePane");
    if (!pane) return;
    // Natively dark tiles (or unfiltered colour OSM): no CSS filter
    // on the tile pane on any device. Day/dusk/night is the tint
    // layer only. After a tile-error fallback the invert filter is
    // re-applied by the error handler and must not be cleared here.
    if (!this.basemapFallback) pane.style.filter = "";
    if (this.basemapTint) {
      this.basemapTint.style.background = bucket === "night"
        ? "rgba(4,10,24,0.30)" : bucket === "dusk"
          ? "rgba(24,16,38,0.18)" : "rgba(6,14,30,0.06)";
    }
  }

  mtrLatLngs(ids) {
    return ids.map((id) => STATIONS[id]).filter(Boolean);
  }

  // Track polylines from the real OSM rail geometry, one per
  // route-direction, BOTH directions drawn: up and down trains run
  // on parallel tracks ~7-15 m apart, so drawing only one direction
  // (the old dedupe) left every reverse-direction train visibly
  // offset from the drawn line. Loop routes (LRT 705/706) also share
  // termini pairs, so deduping by termini erased whole alignments.
  railTrackLines() {
    const out = [];
    for (const [key, line] of Object.entries(openRegistry.railGeometry || {})) {
      const [mode, code] = key.split(":");
      if (!line.points?.length) continue;
      out.push({
        mode, code,
        color: MTR_LINES[code]?.color || (mode === "lrt" ? "#00a651" : "#9bd1ff"),
        points: line.points,
      });
    }
    return out;
  }

  drawMtr() {
    this.mtrLayer.clearLayers();
    const tracks = this.railTrackLines();
    if (tracks.length) {
      for (const track of tracks) {
        L.polyline(track.points, {
          color: track.color, weight: track.mode === "lrt" ? 1.6 : 2.4, opacity: 0.75,
        }).addTo(this.mtrLayer);
      }
    } else {
      // Before open data arrives: curated station chords as a
      // placeholder, replaced by track geometry in draw().
      for (const line of Object.values(MTR_LINES)) {
        for (const ids of mtrPaths(line)) {
          const latlngs = this.mtrLatLngs(ids).map((s) => [s.lat, s.lng]);
          if (latlngs.length < 2) continue;
          L.polyline(latlngs, { color: line.color, weight: 3, opacity: 0.75 }).addTo(this.mtrLayer);
        }
      }
    }
    // Real franchised ferry routes, drawn as dashed lines over the harbour.
    for (const route of FERRY_ROUTES) {
      const a = FERRY_TERMINALS[route.from];
      const b = FERRY_TERMINALS[route.to];
      if (!a || !b) continue;
      L.polyline([[a.lat, a.lng], [b.lat, b.lng]], {
        color: "#38bdf8", weight: 1.4, opacity: 0.55, dashArray: "5 5",
      }).bindTooltip(`${route.operator} · ${a.name} ↔ ${b.name}`, { opacity: 0.9 }).addTo(this.mtrLayer);
    }
    this.syncMtr3d();
  }

  mtrGeojson() {
    const tracks = this.railTrackLines();
    if (tracks.length) {
      return {
        type: "FeatureCollection",
        features: tracks.map((track) => ({
          type: "Feature",
          properties: { color: track.color },
          geometry: {
            type: "LineString",
            coordinates: track.points.map(([lat, lng]) => [lng, lat]),
          },
        })),
      };
    }
    const features = [];
    for (const line of Object.values(MTR_LINES)) {
      for (const ids of mtrPaths(line)) {
        const coordinates = this.mtrLatLngs(ids).map((s) => [s.lng, s.lat]);
        if (coordinates.length < 2) continue;
        features.push({
          type: "Feature",
          properties: { color: line.color },
          geometry: { type: "LineString", coordinates },
        });
      }
    }
    return { type: "FeatureCollection", features };
  }

  syncMtr3d() {
    if (!this.map3d || !this.map3d.isStyleLoaded()) return;
    const data = this.mtrGeojson();
    if (this.map3d.getSource("mtr")) {
      this.map3d.getSource("mtr").setData(data);
    } else {
      this.map3d.addSource("mtr", { type: "geojson", data });
      this.map3d.addLayer({
        id: "mtr-lines",
        type: "line",
        source: "mtr",
        paint: {
          "line-color": ["get", "color"],
          "line-width": 3.2,
          "line-opacity": 0.88,
        },
      });
    }
    this.map3d.setLayoutProperty("mtr-lines", "visibility", this.showMtr ? "visible" : "none");
  }

  setLayer(name, on) {
    if (!(name in this.layers)) return;
    this.layers[name] = !!on;
    this.showPeople = this.layers.people;
    this.showLabels = this.layers.labels;
    this.showTraffic = this.layers.vehicles;
    if (!this.layers.vehicles) this.selectedVehicle = null;
    if (!this.layers.people) this.selected = null;
    if (name === "rail") this.toggleMtr(this.layers.rail);
    try { localStorage.setItem("hkpulse-layers", JSON.stringify(this.layers)); } catch { /* ignore */ }
    document.dispatchEvent(new CustomEvent("hkpulse-layers", { detail: { ...this.layers } }));
  }

  toggleMtr(on) {
    this.showMtr = on;
    this.layers.rail = !!on;
    if (on) this.mtrLayer.addTo(this.map);
    else this.map.removeLayer(this.mtrLayer);
    this.syncMtr3d();
  }

  drawDistricts() {
    for (const d of DISTRICTS) {
      L.circleMarker([d.lat, d.lng], {
        radius: 4,
        color: "#9fb0c7",
        weight: 1,
        fillOpacity: 0.2,
      }).bindTooltip(d.name, { direction: "top", opacity: 0.85 }).addTo(this.map);
    }
  }

  updateHeat() {
    this.heatDirty = true;
  }

  boxBlur(src, w, h, radius) {
    const tmp = new Float32Array(src.length);
    const out = new Float32Array(src.length);
    const span = radius * 2 + 1;
    for (let y = 0; y < h; y += 1) {
      let sum = 0;
      for (let x = -radius; x <= radius; x += 1) sum += src[y * w + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x += 1) {
        tmp[y * w + x] = sum / span;
        const leave = Math.min(w - 1, Math.max(0, x - radius));
        const enter = Math.min(w - 1, Math.max(0, x + radius + 1));
        sum += src[y * w + enter] - src[y * w + leave];
      }
    }
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      for (let y = -radius; y <= radius; y += 1) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y += 1) {
        out[y * w + x] = sum / span;
        const leave = Math.min(h - 1, Math.max(0, y - radius));
        const enter = Math.min(h - 1, Math.max(0, y + radius + 1));
        sum += tmp[enter * w + x] - tmp[leave * w + x];
      }
    }
    return out;
  }

  heatRGBA(t) {
    const x = Math.max(0, Math.min(1, t));
    if (x < 0.25) return [255, 220, 80, Math.round(40 + x * 220)];
    if (x < 0.5) {
      const k = (x - 0.25) / 0.25;
      return [255, Math.round(210 - k * 70), 40, Math.round(95 + k * 50)];
    }
    if (x < 0.75) {
      const k = (x - 0.5) / 0.25;
      return [255, Math.round(140 - k * 70), 36, Math.round(145 + k * 40)];
    }
    const k = (x - 0.75) / 0.25;
    return [Math.round(255 - k * 30), Math.round(70 - k * 30), 40, Math.round(185 + k * 40)];
  }

  splat(dens, w, h, x, y, weight) {
    const r = 2;
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const falloff = 1 - Math.hypot(dx, dy) / (r + 0.5);
        if (falloff > 0) dens[yy * w + xx] += weight * falloff;
      }
    }
  }

  rasterHeat() {
    // Lower raster scale under load; buffers are reused across
    // updates instead of allocating fresh typed arrays each time.
    const scale = this.qualityLevel >= 2 ? 0.25 : 0.4;
    const w = Math.max(1, Math.ceil(this.w * scale));
    const h = Math.max(1, Math.ceil(this.h * scale));
    if (!this._heatDens || this._heatDens.length !== w * h) {
      this._heatDens = new Float32Array(w * h);
    } else this._heatDens.fill(0);
    const dens = this._heatDens;
    const bounds = this.viewBounds(0.02);
    const heatStride = (this.framePressure || 0) >= 2 ? 6
      : (this.frameTargetAgents || this.engine.targetAgentCount || 0) > 20000 ? 3 : 1;
    let heatIndex = 0;
    for (const a of this.engine.agents) {
      heatIndex += 1;
      if (heatStride > 1 && heatIndex % heatStride) continue;
      if (a.activity === "outbound" || a.activity === "northbound") continue;
      if (!this.inBounds(a, bounds)) continue;
      const p = this.project(a.lat, a.lng);
      const x = Math.round(p.x * scale);
      const y = Math.round(p.y * scale);
      if (x < -2 || y < -2 || x >= w + 2 || y >= h + 2) continue;
      this.splat(dens, w, h, x, y, (ACTIVITIES[a.activity]?.heat || 0.4) * heatStride);
    }
    const zoom = this.getZoom();
    const radius = zoom >= 14 ? 8 : zoom >= 12 ? 10 : 12;
    const blurred = this.boxBlur(this.boxBlur(dens, w, h, radius), w, h, radius);
    if (!this.heatPrev || this.heatPrev.length !== blurred.length) {
      this.heatPrev = blurred;
    } else {
      for (let i = 0; i < blurred.length; i += 1) {
        this.heatPrev[i] = this.heatPrev[i] * 0.78 + blurred[i] * 0.22;
      }
    }
    let max = 0.0001;
    for (let i = 0; i < this.heatPrev.length; i += 1) if (this.heatPrev[i] > max) max = this.heatPrev[i];
    const capNow = Math.max(max * 0.48, 0.0001);
    this.heatCap = this.heatCap ? this.heatCap * 0.88 + capNow * 0.12 : capNow;
    if (this.heatCanvas.width !== w || this.heatCanvas.height !== h) {
      this.heatCanvas.width = w;
      this.heatCanvas.height = h;
    }
    if (!this._heatImg || this._heatImg.width !== w || this._heatImg.height !== h) {
      this._heatImg = this.heatCtx.createImageData(w, h);
    } else this._heatImg.data.fill(0);
    const img = this._heatImg;
    for (let i = 0; i < this.heatPrev.length; i += 1) {
      const t = this.heatPrev[i] / this.heatCap;
      if (t < 0.045) continue;
      const [r, g, b, a] = this.heatRGBA(Math.min(1, t));
      const o = i * 4;
      img.data[o] = r;
      img.data[o + 1] = g;
      img.data[o + 2] = b;
      img.data[o + 3] = a;
    }
    this.heatCtx.putImageData(img, 0, 0);
    this.heatDirty = false;
  }

  drawHeat() {
    if (!this.showHeat) return;
    // Honour heatDirty: re-rasterising (splat + double box blur over
    // every citizen) every frame was pure waste -- the app marks it
    // dirty ~1x/sec and on map move; between updates the cached
    // raster is simply blitted.
    if (this.heatDirty || !this.heatCanvas.width) this.rasterHeat();
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.drawImage(this.heatCanvas, 0, 0, this.w, this.h);
  }

  // Refresh which 3D markers sit behind buildings. points: [{key,x,y,
  // priority}]. Throttled + capped (occlusionBudget); between
  // refreshes the cached verdict is reused, so ghosting can lag a
  // moving vehicle by one interval instead of costing a
  // queryRenderedFeatures per marker per frame.
  refreshOcclusion(points) {
    if (!this.follow3d || !this.map3d || !points.length) return;
    if (this.map3d.getPitch() < 8) { this._occlusion.clear(); return; }
    const now = performance.now();
    const { maxChecks, intervalMs } = occlusionBudget(this.isPhone, this.isTablet, this.qualityLevel);
    if (now - this._occlusionAt < intervalMs) return;
    if (!this.map3d.getLayer?.("buildings-3d")) return;
    this._occlusionAt = now;
    const ordered = [...points].sort((a, b) =>
      (b.priority ? 1 : 0) - (a.priority ? 1 : 0)
      || Math.hypot(a.x - this.w / 2, a.y - this.h / 2)
        - Math.hypot(b.x - this.w / 2, b.y - this.h / 2));
    let checked = 0;
    for (const pt of ordered) {
      if (checked >= maxChecks && !pt.priority) break;
      checked += 1;
      let occluded = false;
      try {
        const feats = this.map3d.queryRenderedFeatures([pt.x, pt.y],
          { layers: ["buildings-3d"] });
        for (const f of feats || []) {
          const height = Number(f.properties?.render_height);
          if (Number.isFinite(height) && height < 8) continue; // too low to hide a vehicle
          const ring = f.geometry?.type === "Polygon" ? f.geometry.coordinates?.[0]
            : f.geometry?.type === "MultiPolygon" ? f.geometry.coordinates?.[0]?.[0] : null;
          if (!ring?.length) continue;
          let frontY = -Infinity;
          const step = Math.max(1, Math.floor(ring.length / 24));
          for (let i = 0; i < ring.length; i += step) {
            const q = this.map3d.project(ring[i]);
            if (q.y > frontY) frontY = q.y;
          }
          if (buildingOccludes(pt.y, frontY)) { occluded = true; break; }
        }
      } catch { occluded = false; }
      this._occlusion.set(pt.key, occluded);
    }
    if (this._occlusion.size > 4000) this._occlusion.clear();
  }

  isOccluded(key) {
    return this.follow3d && this._occlusion.get(key) === true;
  }

  project(lat, lng) {
    if (this.follow3d && this.map3d) {
      const p = this.map3d.project([lng, lat]);
      return { x: p.x, y: p.y };
    }
    return this.map.latLngToContainerPoint([lat, lng]);
  }

  displayPoint(agent) {
    return agent;
  }

  draw(dt = 0.016) {
    this._lastDrawAt = performance.now();
    // Rail geometry loads with the open data, after the map (and its
    // first station-chord MTR lines) already exists: redraw the lines
    // on the real track alignment once it arrives.
    if (!this._mtrTrackDrawn && Object.keys(openRegistry.railGeometry || {}).length) {
      this._mtrTrackDrawn = true;
      this.drawMtr();
    }
    const ctx = this.ctx;
    const light = this.gesturing && this.isTouch;
    ctx.clearRect(0, 0, this.w, this.h);
    // Gesture-light frame: citizens + vehicles + selection only.
    // Heat raster, commute flows, tunnel labels, city-life glows and
    // weather are decorative and return on the post-gesture frame.
    // Decorative layers (city-life glows/window lights, weather
    // particles, commute flows) are off by default on phones: they
    // repaint hundreds of sprites/particles every frame for ambience
    // while citizens/vehicles are the actual simulation. Desktop
    // keeps them; toggles still work there.
    const pressured = (this.framePressure || 0) >= 2 || this.heavyScene();
    const decor = !light && !this.isPhone && !pressured;
    const decorFull = decor && !this.isTablet && (this.framePressure || 0) < 1;
    if (this.showHeat && !light && (this.framePressure || 0) < 3) this.drawHeat();
    if (this.follow3d && this.showMtr && !(this.map3d && this.map3d.getLayer("mtr-lines"))) this.drawMtrLines();
    if (this.showFlowLines && decorFull) this.drawCommuteFlows();
    if (!light && !pressured && !(this.isPhone && this.getZoom() < 13)) this.drawTunnelAlignments();
    this.drawHighlight();
    // Real simulated vehicles only; riders are inside them, not drawn twice.
    if (this.showTraffic) this.drawVehicles();
    if (this.showPeople) this.drawAgents();
    if (decor) this.drawCityLife();
    if (this.showTraffic && this.selectedVehicle) this.drawSelectedVehicle();
    if (this.showRain && decorFull) this.drawWeather(dt);
    if (this.showPeople && this.selected) this.drawSelected();
  }

  // Sunrise/sunset for Hong Kong (solar approximation) driving lighting.
  sunTimes(date = new Date()) {
    const rad = Math.PI / 180;
    const day = Math.floor((date - new Date(date.getFullYear(), 0, 0)) / 86400000);
    const decl = -23.44 * Math.cos(rad * (360 / 365) * (day + 10));
    const lat = 22.32 * rad;
    const cosH = -Math.tan(lat) * Math.tan(decl * rad);
    const halfDay = Math.acos(Math.max(-1, Math.min(1, cosH))) / rad / 15;
    const solarNoon = 12.33; // HKT, longitude 114.17E
    return { sunrise: solarNoon - halfDay, sunset: solarNoon + halfDay };
  }

  drawCityLife() {
    const engine = this.engine;
    if (!engine?.simTime) return;
    const ctx = this.ctx;
    const h = engine.simTime.getHours() + engine.simTime.getMinutes() / 60;
    const month = engine.simTime.getMonth() + 1;
    const { sunrise, sunset } = this.sunTimes(engine.simTime);
    const night = h < sunrise - 0.3 || h > sunset + 0.3;
    const dusk = Math.abs(h - sunset) < 0.7 || Math.abs(h - sunrise) < 0.7;
    const zoom = this.getZoom();
    // Pre-rendered glow sprites: no gradient creation in the frame.
    const glow = (lat, lng, r, color, alpha) => {
      if (this.qualityLevel >= 3) return;
      const p = this.project(lat, lng);
      if (p.x < -60 || p.y < -60 || p.x > this.w + 60 || p.y > this.h + 60) return;
      this.drawGlow(p.x, p.y, r, color, alpha);
    };
    if (night || dusk) {
      // Neon/signage glow in nightlife & commercial districts.
      const neon = [[22.3193,114.1694,"rgba(244,114,182,0.55)"],[22.2974,114.1722,"rgba(56,189,248,0.5)"],
        [22.2808,114.1556,"rgba(232,121,249,0.55)"],[22.2804,114.1840,"rgba(251,191,36,0.5)"],
        [22.2819,114.1582,"rgba(125,211,252,0.45)"]];
      for (const [lat, lng, c] of neon) glow(lat, lng, zoom >= 13 ? 90 : 46, c, night ? 0.5 : 0.3);
      if (zoom >= 12) {
        // Office towers (Central/Admiralty/Wan Chai): lit floors fade.
        ctx.fillStyle = "rgba(186,230,253,0.8)";
        for (let i = 0; i < (this.qualityLevel >= 2 ? 40 : 90); i += 1) {
          if ((i % 100) / 100 > officeLit) continue;
          const lat = 22.278 + ((i * 104729) % 1000) / 1000 * 0.012;
          const lng = 114.148 + ((i * 7919) % 1000) / 1000 * 0.04;
          const p = this.project(lat, lng);
          if (p.x < 0 || p.y < 0 || p.x > this.w || p.y > this.h) continue;
          ctx.fillRect(p.x, p.y, 2, 2.6);
        }
      }
      // Symphony of Lights 20:00 harbour show.
      if (h >= 20 && h < 20.25) {
        ctx.strokeStyle = "rgba(125,211,252,0.65)";
        ctx.lineWidth = 2;
        for (let i = 0; i < 7; i += 1) {
          const a = this.project(22.2935, 114.155 + i * 0.006);
          const b = this.project(22.2860, 114.150 + i * 0.008);
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y - 46 - (i % 3) * 16); ctx.stroke();
        }
      }
      // Christmas lights TST/Central in season.
      if (month === 12) {
        glow(22.2974, 114.1722, 110, "rgba(248,113,113,0.5)", 0.45);
        glow(22.2819, 114.1582, 100, "rgba(52,211,153,0.45)", 0.4);
      }
    }
    // Weather atmosphere: fog / heat haze tied to live world state.
    const w = engine.world || {};
    if (w.rainstorm >= 1 || w.fog) {
      ctx.fillStyle = "rgba(203,213,225,0.14)";
      ctx.fillRect(0, 0, this.w, this.h);
    } else if (w.hot && h >= 11 && h < 16) {
      ctx.fillStyle = "rgba(251,191,36,0.07)";
      ctx.fillRect(0, 0, this.w, this.h);
    }
    this.drawDetailLayer(h, zoom, night);
    if (zoom >= 13) {
      // Construction cranes/bamboo scaffolding in daytime.
      if (h >= 8 && h < 18) {
        ctx.strokeStyle = "rgba(251,191,36,0.85)";
        ctx.lineWidth = 1.6;
        for (const [lat, lng] of [[22.3240,114.2030],[22.3030,114.1600],[22.3374,114.1481],[22.3736,114.1178]]) {
          const p = this.project(lat, lng);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, p.y - 26);
          ctx.moveTo(p.x - 14, p.y - 26); ctx.lineTo(p.x + 18, p.y - 26);
          ctx.moveTo(p.x + 14, p.y - 26); ctx.lineTo(p.x + 14, p.y - 16);
          ctx.stroke();
        }
      }
      // Hawker/dai pai dong + busker clusters in the evening.
      if (h >= 17 && h < 24) {
        for (const [lat, lng] of [[22.3095,114.1700],[22.2840,114.1500],[22.3170,114.1705],[22.2948,114.1718]]) {
          glow(lat, lng, 34, "rgba(251,146,60,0.55)", 0.5);
        }
      }
      // Ferry horn visual cue at piers on departure minutes.
      const minute = engine.simTime.getMinutes();
      if (minute % 15 === 0) {
        ctx.strokeStyle = "rgba(34,211,238,0.7)";
        for (const [lat, lng] of [[22.2935,114.1685],[22.2875,114.1605],[22.2905,114.2005]]) {
          const p = this.project(lat, lng);
          ctx.beginPath(); ctx.arc(p.x, p.y, 10 + (minute % 3) * 4, 0, Math.PI * 2); ctx.stroke();
        }
      }
      // Orderly queues at busy stops in peaks (derived from waiters).
      if ((h >= 7.3 && h < 9.6) || (h >= 17 && h < 19.6)) {
        ctx.fillStyle = "rgba(255,209,102,0.9)";
        let drawn = 0;
        for (const a of engine.visibleAgents()) {
          if (a.segment?.kind !== "wait" || drawn > 220) continue;
          const p = this.project(a.lat, a.lng);
          if (p.x < 0 || p.y < 0 || p.x > this.w || p.y > this.h) continue;
          ctx.fillRect(p.x - 1, p.y - 1, 2.4, 2.4);
          drawn += 1;
        }
      }
    }
  }

  drawDetailLayer(h, zoom, night) {
    const engine = this.engine;
    const ctx = this.ctx;
    const rest = engine.simTime.getDay() === 0 || engine.simTime.getDay() === 6;
    const glowAt = (lat, lng, r, color, alpha) => {
      if (this.qualityLevel >= 3) return;
      const p = this.project(lat, lng);
      if (p.x < -80 || p.y < -80 || p.x > this.w + 80 || p.y > this.h + 80) return;
      this.drawGlow(p.x, p.y, r, color, alpha);
    };
    // Festival glow on the real date only.
    const fest = festivalOn(engine.simTime, "zh-HK");
    if (fest && h >= fest.hours[0] && h < fest.hours[1]) {
      glowAt(fest.lat, fest.lng, zoom >= 13 ? 90 : 52, "rgba(251,191,36,0.6)", 0.55);
    }
    // Deep-night convenience-store lights + wholesale market activity.
    if (h >= 0 && h < 5 && zoom >= 12) {
      for (const [lat, lng] of [[22.3193,114.1694],[22.2840,114.1500],[22.3736,114.1178],
        [22.3374,114.1481],[22.3030,114.1600],[22.4430,114.0220]]) {
        glowAt(lat, lng, 30, "rgba(125,211,252,0.55)", 0.5);
      }
      if (h >= 2 && h < 5) glowAt(22.3110, 114.1550, 46, "rgba(251,146,60,0.55)", 0.5);
    }
    // Sea state: wave strokes in the harbour when windy; peak fog.
    const sea = seaWeather(engine.world, engine.simTime.getMonth() + 1, "zh-HK");
    if (sea.waveM > 1.1 && zoom >= 11) {
      ctx.strokeStyle = "rgba(186,230,253,0.5)";
      ctx.lineWidth = 1.4;
      for (let i = 0; i < 26; i += 1) {
        const lat = 22.288 + ((i * 37) % 100) / 100 * 0.012;
        const lng = 114.135 + ((i * 53) % 100) / 100 * 0.09;
        const p = this.project(lat, lng);
        if (p.x < 0 || p.y < 0 || p.x > this.w || p.y > this.h) continue;
        ctx.beginPath();
        ctx.moveTo(p.x - 7, p.y);
        ctx.quadraticCurveTo(p.x, p.y - 3 - sea.waveM, p.x + 7, p.y);
        ctx.stroke();
      }
    }
    if (sea.fog) {
      for (const [lat, lng] of [[22.2759,114.1455],[22.4124,114.1240],[22.2370,113.9200]]) {
        glowAt(lat, lng, zoom >= 12 ? 80 : 48, "rgba(226,232,240,0.65)", 0.5);
      }
    }
    if (zoom < 13) return;
    // Station platform crowding rings (busy stations, peak-weighted).
    for (const st of Object.values(STATIONS)) {
      const crowd = stationCrowding(st.name, h, rest, engine.world.mtrDelay, "zh-HK");
      if (crowd.level < 0.55) continue;
      const p = this.project(st.lat, st.lng);
      if (p.x < -30 || p.y < -30 || p.x > this.w + 30 || p.y > this.h + 30) continue;
      ctx.beginPath();
      ctx.strokeStyle = crowd.level > 0.8 ? "rgba(255,59,78,0.55)" : "rgba(255,176,32,0.5)";
      ctx.lineWidth = 1.4;
      ctx.arc(p.x, p.y, 4 + crowd.level * 3, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (zoom < 15) return;
    // Queues: taxi stands, loading bays; lift/footbridge flow arrows.
    const flow = pedestrianFlow(h, rest, "zh-HK");
    ctx.font = "600 10px system-ui, sans-serif";
    ctx.textAlign = "center";
    const queueDots = (lat, lng, n, color) => {
      const p = this.project(lat, lng);
      if (p.x < -40 || p.y < -40 || p.x > this.w + 40 || p.y > this.h + 40) return;
      ctx.fillStyle = color;
      for (let i = 0; i < Math.min(14, n); i += 1) {
        ctx.beginPath();
        ctx.arc(p.x + (i % 7) * 5 - 15, p.y + Math.floor(i / 7) * 5, 1.9, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    for (const [lat, lng] of [[22.2935,114.1685],[22.2974,114.1722],[22.3193,114.1694],[22.2840,114.1500]]) {
      queueDots(lat, lng, queueLength("taxiStand", h), "rgba(242,244,247,0.95)");
    }
    for (const [lat, lng] of [[22.3240,114.2030],[22.3374,114.1481],[22.3736,114.1178]]) {
      queueDots(lat, lng, queueLength("loading", h), "rgba(148,163,184,0.95)");
    }
    if (flow.level > 0.35) {
      // Direction arrows on footbridges/subways near major stations.
      const dir = h < 12 ? 1 : -1;
      ctx.strokeStyle = "rgba(0,229,195,0.8)";
      ctx.lineWidth = 2;
      for (const st of Object.values(STATIONS).slice(0, 40)) {
        const p = this.project(st.lat, st.lng);
        if (p.x < 0 || p.y < 0 || p.x > this.w || p.y > this.h) continue;
        ctx.beginPath();
        ctx.moveTo(p.x - 12 * dir, p.y + 10);
        ctx.lineTo(p.x + 12 * dir, p.y + 10);
        ctx.lineTo(p.x + 6 * dir, p.y + 6);
        ctx.moveTo(p.x + 12 * dir, p.y + 10);
        ctx.lineTo(p.x + 6 * dir, p.y + 14);
        ctx.stroke();
      }
    }
  }

  drawMtrLines() {
    const ctx = this.ctx;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.75;
    for (const line of Object.values(MTR_LINES)) {
      for (const ids of mtrPaths(line)) {
        const stations = this.mtrLatLngs(ids);
        if (stations.length < 2) continue;
        ctx.beginPath();
        ctx.strokeStyle = line.color;
        stations.forEach((s, i) => {
          const p = this.project(s.lat, s.lng);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  drawAgents() {
    const ctx = this.ctx;
    const zoom = this.getZoom();
    const bounds = this.viewBounds();
    const budget = this.budget().agents;
    const priorityIds = this.priorityAgentIds();
    // Citizen dot carries represented-population weight: at lower
    // tiers each dot is more people, so it draws larger.
    const weight = Math.sqrt(10000 / Math.max(1000, this.engine.agents.length));
    const r = (zoom >= 14 ? 3.2 : zoom >= 12 ? 2.4 : 1.8) * Math.min(1.5, Math.max(0.75, weight));
    // Strict viewport culling first (cheap lat/lng test), projection
    // only for citizens actually in or near the viewport.
    const candidates = [];
    let culled = 0;
    // At 25k territory zoom, projecting every citizen every frame
    // plus background spawn/tick saturated the main thread. Density
    // rendering samples one in three and scales its weight back up;
    // priority citizens always draw. District/street zoom keeps all.
    const targetAgents = this.frameTargetAgents || this.engine.targetAgentCount
      || this.engine.agents.length;
    const stride = this.gesturing && this.isPhone ? 2
      : (this.framePressure || 0) >= 3 ? 6
      : (this.framePressure || 0) >= 2 ? 4
      : zoom < 12 && targetAgents > 20000 ? 3
      : zoom < 12 && this.heavyScene() ? 2 : 1;
    let scanIndex = 0;
    for (const a of this.engine.agents) {
      scanIndex += 1;
      if (this.engine.filter !== "outbound" && a.activity === "outbound") continue;
      if (this.engine.filter !== "northbound" && a.activity === "northbound") continue;
      if (this.engine.filter && a.activity !== this.engine.filter) continue;
      if (this.engine.incomeFilter && a.incomeBand !== this.engine.incomeFilter) continue;
      if (this.engine.jobFilter && a.occupationGroup !== this.engine.jobFilter
        && a.jobTitle !== this.engine.jobFilter && a.role !== this.engine.jobFilter) continue;
      if (stride > 1 && scanIndex % stride && !priorityIds.has(a.id)) continue;
      if (a.segment && (a.segment.kind === "ride" || a.segment.kind === "drive")) continue;
      if (a.underground) continue; // pedestrian subway / underground segment
      if (this.follow3d && a.segment && a.segment.kind === "atPlace" && a !== this.selected) continue;
      if (!priorityIds.has(a.id) && !this.inBounds(a, bounds)) { culled += 1; continue; }
      const p = this.project(a.lat, a.lng);
      if (p.x < -8 || p.y < -8 || p.x > this.w + 8 || p.y > this.h + 8) continue;
      candidates.push({ agent: a, id: a.id, x: p.x, y: p.y });
    }
    this.frameStats.culled = culled;

    // Territory zoom: density cells sized by represented population
    // instead of thousands of individual markers. Priority citizens
    // still draw individually on top.
    if (zoom < 12 && !this.follow3d) {
      const priority = candidates.filter((c) => priorityIds.has(c.id));
      const rest = candidates.filter((c) => !priorityIds.has(c.id));
      const cells = densityCells(rest.map((c) => ({
        x: c.x, y: c.y,
        weight: Math.max(0.4, (c.agent.represents || 750) / 500) * stride,
        colour: ACTIVITIES[c.agent.activity]?.color || "#ffffff",
      })), this.qualityLevel >= 2 ? 20 : 16);
      const drawnCells = cells.length > budget
        ? cells.sort((a, b) => b.weight - a.weight).slice(0, budget) : cells;
      ctx.globalAlpha = 0.75;
      const byColour = new Map();
      for (const cell of drawnCells) {
        if (!byColour.has(cell.colour)) byColour.set(cell.colour, []);
        byColour.get(cell.colour).push(cell);
      }
      for (const [colour, list] of byColour) {
        ctx.beginPath();
        ctx.fillStyle = colour;
        for (const cell of list) {
          ctx.moveTo(cell.x + cell.radius, cell.y);
          ctx.arc(cell.x, cell.y, cell.radius, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      for (const c of priority) {
        ctx.beginPath();
        ctx.fillStyle = ACTIVITIES[c.agent.activity]?.color || "#ffffff";
        ctx.arc(c.x, c.y, r + 1, 0, Math.PI * 2);
        ctx.fill();
      }
      this.frameStats.agents = priority.length;
      this.frameStats.cells = drawnCells.length;
      return;
    }

    // District/street zoom: hard marker budget, weighted selection.
    const drawn = this.cachedSelection("agents", candidates, budget, priorityIds,
      (c) => c.agent.represents || 750);
    this.frameStats.agents = drawn.length;
    this.frameStats.cells = 0;
    const awake = new Map();
    const awakeGhost = new Map();
    const asleep = [];
    if (this.follow3d) {
      this.refreshOcclusion(drawn.map((c) => ({
        key: `a:${c.id}`, x: c.x, y: c.y,
        priority: priorityIds.has(c.id),
      })));
    }
    for (const c of drawn) {
      if (c.agent.activity === "sleep") { asleep.push(c); continue; }
      const colour = ACTIVITIES[c.agent.activity]?.color || "#ffffff";
      const ghost = this.isOccluded(`a:${c.id}`) && !priorityIds.has(c.id);
      const bucket = ghost ? awakeGhost : awake;
      if (!bucket.has(colour)) bucket.set(colour, []);
      bucket.get(colour).push(c);
    }
    if (this.follow3d) {
      // Ground contact stem so outdoor people read as standing on
      // the street, not floating stickers.
      ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (const points of [...awake.values(), ...awakeGhost.values()]) {
        for (const p of points) { ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, p.y - 5); }
      }
      ctx.stroke();
      for (const points of [...awake.values(), ...awakeGhost.values()]) {
        for (const p of points) p.y -= 5;
      }
    }
    // Batched by colour: one path + one fill per activity colour.
    ctx.globalAlpha = 0.72;
    for (const [colour, points] of awake) {
      ctx.beginPath();
      ctx.fillStyle = colour;
      for (const p of points) {
        ctx.moveTo(p.x + r, p.y);
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    // Citizens behind buildings: same colour, ghost alpha + dashed
    // ring, so they read as "there, but occluded" instead of solid
    // dots shining through towers.
    if (awakeGhost.size) {
      ctx.globalAlpha = ghostAlpha(true);
      for (const [colour, points] of awakeGhost) {
        ctx.beginPath();
        ctx.fillStyle = colour;
        for (const p of points) {
          ctx.moveTo(p.x + r, p.y);
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        }
        ctx.fill();
        ctx.setLineDash([2, 2]);
        ctx.strokeStyle = colour;
        ctx.lineWidth = 1;
        for (const p of points) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, r + 1.6, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      ctx.globalAlpha = 1;
    }
    if (zoom >= 15 && !this.follow3d && this.qualityLevel < 3 && !(this.gesturing && this.isPhone)) {
      // Clothing/carried cues at street zoom only, over the drawn
      // (already culled and budgeted) citizens. Capped for clarity.
      const hour = this.engine.simTime.getHours() + this.engine.simTime.getMinutes() / 60;
      const month = this.engine.simTime.getMonth() + 1;
      let badges = 0;
      for (const c of drawn) {
        if (badges >= (this.isPhone ? 80 : 260)) break;
        const a = c.agent;
        if (a.activity === "sleep") continue;
        const cloth = clothingCue(a, this.engine.world, month, "zh-HK");
        const carried = carriedItem(a, hour, "zh-HK");
        if (!cloth && !carried) continue;
        badges += 1;
        if (cloth?.id === "umbrella") {
          ctx.beginPath();
          ctx.strokeStyle = cloth.color;
          ctx.lineWidth = 1.6;
          ctx.arc(c.x, c.y - 3, 5, Math.PI, 0);
          ctx.stroke();
        } else if (cloth) {
          ctx.beginPath();
          ctx.fillStyle = cloth.color;
          ctx.arc(c.x, c.y - 5, 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
        if (carried) {
          ctx.fillStyle = "rgba(255,209,102,0.95)";
          ctx.fillRect(c.x + 3, c.y + 1, 3, 3);
        }
      }
    }
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.fillStyle = ACTIVITIES.sleep.color;
    for (const p of asleep) {
      ctx.moveTo(p.x + r, p.y);
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  // Tunnels as faint dashed alignments (clearly underground, not a
  // surface road), with aggregate in-tunnel vehicle counts at the
  // three cross-harbour tunnels. No individual markers underground.
  drawTunnelAlignments() {
    const zoom = this.getZoom();
    if (zoom < 11) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = "rgba(71,85,105,0.55)";
    ctx.lineWidth = zoom >= 14 ? 5 : zoom >= 12 ? 3.5 : 2.5;
    ctx.setLineDash([7, 6]);
    ctx.lineCap = "round";
    for (const geom of tunnelAlignments()) {
      ctx.beginPath();
      let started = false;
      let onScreen = false;
      for (const [lat, lng] of geom) {
        const p = this.project(lat, lng);
        if (p.x > -80 && p.y > -80 && p.x < this.w + 80 && p.y < this.h + 80) onScreen = true;
        if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
      }
      if (onScreen) ctx.stroke();
    }
    ctx.setLineDash([]);
    if (zoom >= 12 && this.engine?.vehicles && !this.isPhone) {
      const tunnels = [
        ["西區海底隧道", 22.2935, 114.1525],
        ["海底隧道", 22.2925, 114.1785],
        ["東區海底隧道", 22.2935, 114.2215],
      ];
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      for (const [name, lat, lng] of tunnels) {
        const p = this.project(lat, lng);
        if (p.x < -60 || p.y < -60 || p.x > this.w + 60 || p.y > this.h + 60) continue;
        let n = 0;
        for (const v of this.engine.vehicles) {
          if (v.underground && Math.abs(v.lat - lat) < 0.02 && Math.abs(v.lng - lng) < 0.02) n += 1;
        }
        const label = `${name} · 隧道內約 ${n} 架車`;
        const w = ctx.measureText(label).width + 14;
        ctx.fillStyle = "rgba(15,23,42,0.72)";
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(p.x - w / 2, p.y - 11, w, 22, 11);
        else ctx.rect(p.x - w / 2, p.y - 11, w, 22);
        ctx.fill();
        ctx.fillStyle = "#e2e8f0";
        ctx.fillText(label, p.x, p.y + 4);
      }
    }
    ctx.restore();
  }

  setHighlight(highlight) { this.highlight = highlight; this.draw(); }
  clearHighlight() { this.highlight = null; this.draw(); }
  flyToPoint(lat, lng, zoom = 15) {
    if (this.follow3d) this.exitFollow();
    this.map.flyTo([lat, lng], Math.max(this.map.getZoom(), zoom), { duration: 0.8 });
  }
  drawHighlight() {
    const hl = this.highlight;
    if (!hl) return;
    const ctx = this.ctx;
    ctx.save();
    if (hl.path?.length > 1) {
      ctx.strokeStyle = "rgba(0,229,195,0.9)";
      ctx.lineWidth = 4;
      ctx.lineJoin = "round";
      ctx.beginPath();
      hl.path.forEach((pt, i) => {
        const p = this.project(pt.lat, pt.lng);
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
    }
    for (const pt of hl.points || []) {
      const p = this.project(pt.lat, pt.lng);
      ctx.beginPath();
      ctx.strokeStyle = "#00e5c3"; ctx.lineWidth = 2.5;
      ctx.arc(p.x, p.y, 13, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.fillStyle = "#00e5c3";
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // Territory-zoom vehicle density: batched shapes coloured by mode.
  // Shape is a second channel beside colour (rail diamond, ferry
  // triangle, road square, bus/minibus circle) so the layer stays
  // readable with colour-vision deficiency. Underground vehicles
  // stay hidden; a hard budget caps markers per frame.
  drawVehicleDensity() {
    const ctx = this.ctx;
    const bounds = this.viewBounds();
    const budget = this.budget().vehicles;
    const colours = {
      bus: "#ffd166", minibus: "#8ac926", mtr: "#9bd1ff", lrt: "#00a651",
      ferry: "#22d3ee", tram: "#4ade80", taxi: "#f2f4f7", car: "#ff7a59",
      goods: "#94a3b8", fire: "#dc2626", police: "#2563eb", ambulance: "#f8fafc",
    };
    const shapes = {
      mtr: "diamond", lrt: "diamond", tram: "diamond", ferry: "triangle",
      taxi: "square", car: "square", goods: "square", fire: "square",
      police: "square", ambulance: "square", bus: "circle", minibus: "circle",
    };
    const candidates = [];
    const stride = this.gesturing && this.isPhone ? 2
      : (this.framePressure || 0) >= 3 ? 4
      : (this.framePressure || 0) >= 2 ? 3
      : this.heavyScene() ? 2 : 1;
    let scanIndex = 0;
    for (const vehicle of this.engine.visibleVehicles()) {
      scanIndex += 1;
      if (stride > 1 && scanIndex % stride && vehicle !== this.selectedVehicle) continue;
      if (vehicle.underground) continue;
      if (vehicle !== this.selectedVehicle && !this.inBounds(vehicle, bounds)) continue;
      const p = this.project(vehicle.lat, vehicle.lng);
      if (p.x < -6 || p.y < -6 || p.x > this.w + 6 || p.y > this.h + 6) continue;
      // Balance mode: prominence follows passengers aboard, so a full
      // train outweighs an empty bus and people density stays the
      // dominant layer. Full-display mode: uniform markers.
      const load = vehicle.realCapacity
        ? Math.min(1, (vehicle.baselineLoad || 0) / vehicle.realCapacity) : 0.4;
      candidates.push({
        vehicle, id: vehicle.id, x: p.x, y: p.y,
        colour: colours[vehicle.kind] || "#ffb020",
        shape: shapes[vehicle.kind] || "circle",
        radius: this.balanceMode ? 1.1 + load * 1.5 : 1.9,
        load,
      });
    }
    const priority = new Set(this.selectedVehicle ? [this.selectedVehicle.id] : []);
    const drawn = this.cachedSelection("vehDensity", candidates, budget, priority,
      (c) => 1 + c.load * 4);
    this.frameStats.vehicles = drawn.length;
    const byStyle = new Map();
    for (const c of drawn) {
      const key = `${c.colour}|${c.shape}`;
      if (!byStyle.has(key)) byStyle.set(key, []);
      byStyle.get(key).push(c);
    }
    ctx.globalAlpha = this.balanceMode ? 0.62 : 0.9;
    for (const [key, points] of byStyle) {
      const [colour, shape] = key.split("|");
      ctx.beginPath();
      ctx.fillStyle = colour;
      for (const p of points) {
        const r = p.radius;
        if (shape === "square") {
          ctx.rect(p.x - r, p.y - r, r * 2, r * 2);
        } else if (shape === "diamond") {
          ctx.moveTo(p.x, p.y - r * 1.3);
          ctx.lineTo(p.x + r * 1.3, p.y);
          ctx.lineTo(p.x, p.y + r * 1.3);
          ctx.lineTo(p.x - r * 1.3, p.y);
          ctx.closePath();
        } else if (shape === "triangle") {
          ctx.moveTo(p.x, p.y - r * 1.4);
          ctx.lineTo(p.x + r * 1.3, p.y + r);
          ctx.lineTo(p.x - r * 1.3, p.y + r);
          ctx.closePath();
        } else {
          ctx.moveTo(p.x + r, p.y);
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        }
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Pre-rendered vehicle sprite per kind/colour at 4x, reused every
  // frame: no per-vehicle path, roundRect or fill-state churn.
  vehicleSprite(kind, fill) {
    const key = `${kind}|${fill}`;
    let sprite = this._vehicleSprites.get(key);
    if (sprite) return sprite;
    const sizes = {
      mtr: [16, 4.6], lrt: [12, 4.2], bus: [11, 4.6], minibus: [9, 4.2],
      ferry: [13, 5], tram: [12, 4.2], taxi: [8, 3.8], car: [8, 3.8], goods: [10, 4.4],
      fire: [12, 5], police: [8.5, 4], ambulance: [10, 4.6],
    };
    const [w, h] = sizes[kind] || [8, 4];
    sprite = document.createElement("canvas");
    sprite.width = Math.ceil(w * 4);
    sprite.height = Math.ceil(h * 4);
    const g = sprite.getContext("2d");
    g.scale(4, 4);
    g.fillStyle = fill;
    g.beginPath();
    if (g.roundRect) g.roundRect(0, 0, w, h, 1.6);
    else g.rect(0, 0, w, h);
    g.fill();
    g.fillStyle = "rgba(7,11,20,0.55)";
    if (kind === "mtr" || kind === "lrt") {
      for (let i = -1; i <= 1; i += 1) g.fillRect(w / 2 + i * w * 0.28 - w * 0.09, 1, w * 0.18, h - 2);
    } else {
      g.fillRect(w - w * 0.24, 0.8, w * 0.16, h - 1.6);
    }
    sprite.logicalWidth = w;
    sprite.logicalHeight = h;
    this._vehicleSprites.set(key, sprite);
    return sprite;
  }

  // Train body drawn ALONG its track polyline (points within half a
  // train length of the vehicle's arc-length position), so on curves
  // the body bends with the rails instead of a straight capsule
  // cutting the corner off the line.
  drawRailVehicle(vehicle, fill, scale) {
    const ctx = this.ctx;
    const halfKm = vehicle.kind === "mtr" ? 0.055 : 0.035;
    const from = Math.max(0, vehicle.distKm - halfKm);
    const to = Math.min(vehicle.totalKm || vehicle.distKm, vehicle.distKm + halfKm);
    const pts = [];
    const at = (d) => {
      const cum = vehicle.cum;
      let lo = 1;
      let hi = cum.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] < d) lo = mid + 1; else hi = mid;
      }
      const i = Math.max(1, lo);
      const seg = cum[i] - cum[i - 1] || 1e-9;
      const k = Math.max(0, Math.min(1, (d - cum[i - 1]) / seg));
      return {
        lat: vehicle.path[i - 1].lat + (vehicle.path[i].lat - vehicle.path[i - 1].lat) * k,
        lng: vehicle.path[i - 1].lng + (vehicle.path[i].lng - vehicle.path[i - 1].lng) * k,
      };
    };
    pts.push(at(from));
    for (let i = 0; i < vehicle.path.length; i += 1) {
      if (vehicle.cum[i] > from && vehicle.cum[i] < to) pts.push(vehicle.path[i]);
    }
    pts.push(at(to));
    ctx.save();
    if (this.balanceMode && vehicle.realCapacity) {
      const load = Math.min(1, (vehicle.baselineLoad || 0) / vehicle.realCapacity);
      ctx.globalAlpha = 0.55 + load * 0.45;
    }
    ctx.strokeStyle = fill;
    ctx.lineWidth = Math.max(3, 4.6 * scale);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    pts.forEach((pt, i) => {
      const p = this.project(pt.lat, pt.lng);
      if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y);
    });
    ctx.stroke();
    ctx.restore();
  }

  drawVehicles() {
    if (this.follow3d && this.map3d) { this.drawVehicles3d(); return; }
    const ctx = this.ctx;
    const zoom = this.getZoom();
    // Layered rendering for the realistic fleet (~6-7k vehicles at
    // peak): territory zoom draws batched density shapes; street
    // zoom draws individual vehicles, promoting lightweight services
    // in view to real road geometry (a few per frame, so no hitch
    // and no vehicle is ever seen on a stop-to-stop chord).
    if (zoom < 12) { this.drawVehicleDensity(); return; }
    const bounds = this.viewBounds();
    const budget = this.budget().vehicles;
    const scale = zoom >= 15 ? 1.5 : zoom >= 13 ? 1.15 : 0.85;
    // Strict culling + budget before any per-vehicle canvas work.
    const candidates = [];
    let promotions = 0;
    const promotionCap = this.gesturing && this.isPhone ? 0
      : (this.framePressure || 0) >= 2 ? 0
      : this.qualityLevel >= 2 ? 2 : 4;
    const stride = this.gesturing && this.isPhone ? 2
      : (this.framePressure || 0) >= 2 ? 2 : 1;
    let scanIndex = 0;
    for (const vehicle of this.engine.visibleVehicles()) {
      scanIndex += 1;
      if (stride > 1 && scanIndex % stride && vehicle !== this.selectedVehicle) continue;
      if (vehicle.underground) continue; // in a tunnel: never on the surface
      if (vehicle !== this.selectedVehicle && !this.inBounds(vehicle, bounds)) continue;
      if (vehicle.lightweight) {
        const p0 = this.project(vehicle.lat, vehicle.lng);
        if (p0.x < -40 || p0.y < -40 || p0.x > this.w + 40 || p0.y > this.h + 40) continue;
        if (promotions < promotionCap && this.engine.promoteService?.(vehicle.serviceKey)) {
          promotions += 1;
        } else if (vehicle.lightweight) continue; // promote next frames
      }
      candidates.push(vehicle);
    }
    const priority = new Set(this.selectedVehicle ? [this.selectedVehicle.id] : []);
    const drawn = this.cachedSelection("vehicles", candidates, budget, priority,
      (v) => 1 + Math.min(1, (v.baselineLoad || 0) / (v.realCapacity || 50)) * 4);
    this.frameStats.vehicles = drawn.length;
    const labelCandidates = [];
    ctx.globalAlpha = 0.96;
    for (const vehicle of drawn) {
      // Small lane offset to the left of travel direction (HK drives
      // on the left), so opposing road traffic does not overlap.
      // Fixed-guideway and water vehicles (MTR/LRT/tram/ferry) get NO
      // offset: ~4 m sideways put trains visibly off their track.
      const lane = ["bus", "minibus", "taxi", "car", "goods", "fire", "police", "ambulance"]
        .includes(vehicle.kind) ? 0.000035 : 0;
      const lat = vehicle.lat + Math.sin(vehicle.heading || 0) * lane;
      const lng = vehicle.lng - Math.cos(vehicle.heading || 0) * lane;
      const p = this.project(lat, lng);
      if (p.x < -24 || p.y < -24 || p.x > this.w + 24 || p.y > this.h + 24) continue;
      const fill = vehicle.kind === "taxi" ? "#f2f4f7"
        : vehicle.kind === "minibus" ? "#8ac926"
          : vehicle.kind === "bus" ? "#ffd166"
            : vehicle.kind === "mtr" ? (vehicle.color || "#9bd1ff")
              : vehicle.kind === "lrt" ? "#00a651"
                : vehicle.kind === "ferry" ? "#22d3ee"
                  : vehicle.kind === "tram" ? "#4ade80"
                    : vehicle.kind === "fire" ? "#dc2626"
                      : vehicle.kind === "police" ? "#2563eb"
                        : vehicle.kind === "ambulance" ? "#f8fafc"
                          : vehicle.kind === "goods" ? "#94a3b8"
                            : "#ff7a59";
      const sprite = this.vehicleSprite(vehicle.kind, fill);
      const w = sprite.logicalWidth * scale;
      const h = sprite.logicalHeight * scale;
      if ((vehicle.kind === "mtr" || vehicle.kind === "lrt") && vehicle.path?.length > 1) {
        this.drawRailVehicle(vehicle, fill, scale);
      } else {
      ctx.save();
      if (this.balanceMode && vehicle.realCapacity) {
        const load = Math.min(1, (vehicle.baselineLoad || 0) / vehicle.realCapacity);
        ctx.globalAlpha = 0.55 + load * 0.45;
      }
      ctx.translate(p.x, p.y);
      // Heading is bearing-like (atan2 dlng, dlat); screen y points south.
      ctx.rotate(Math.atan2(-Math.cos(vehicle.heading || 0), Math.sin(vehicle.heading || 0)));
      ctx.drawImage(sprite, -w / 2, -h / 2, w, h);
      // Crowding dot for scheduled services.
      if (vehicle.realCapacity && (vehicle.baselineLoad || 0) / vehicle.realCapacity > 0.75) {
        ctx.fillStyle = "#ff3b4e";
        ctx.beginPath();
        ctx.arc(w / 2, -h / 2, 2.2 * scale, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      }
      if (zoom >= 14 && this.qualityLevel < 3
        && ["bus", "minibus", "tram", "ferry", "mtr", "lrt"].includes(vehicle.kind)) {
        // Collect destination labels; drawn after the vehicle loop
        // with a zoom/area budget + real rectangle collision, so
        // zooming in never carpets the screen with text.
        const route = String(vehicle.routeLabel || "").trim();
        const dest = String(vehicle.destName || "").trim();
        const text = route && dest ? `${route} 往${dest}` : route || dest;
        if (text) {
          labelCandidates.push({
            vehicle, x: p.x, y: p.y - h / 2 - 10, text,
            priority: vehicle === this.selectedVehicle ? 0
              : vehicle.kind === "ferry" || vehicle.kind === "mtr" ? 1
                : vehicle.kind === "tram" || vehicle.kind === "lrt" ? 2 : 3,
            centreDist: Math.hypot(p.x - this.w / 2, p.y - this.h / 2),
          });
        }
      }
      if (vehicle.emergency && vehicle.phase !== "standby") {
        const flash = Math.floor(performance.now() / 280) % 2 === 0;
        ctx.beginPath();
        ctx.fillStyle = flash ? "rgba(239,68,68,0.95)" : "rgba(59,130,246,0.95)";
        ctx.arc(p.x, p.y - h / 2 - 3, 2.6 * scale, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    this.drawVehicleLabels(labelCandidates, zoom);
    ctx.globalAlpha = 1;
  }

  drawVehicleLabels(candidates, zoom) {
    if (!this.showLabels) { this.frameStats.vehicleLabels = 0; return; }
    const budget = vehicleLabelBudget(zoom, this.w, this.h, this.isPhone);
    this.frameStats.vehicleLabels = 0;
    if (!budget || !candidates.length) return;
    const ctx = this.ctx;
    const alpha = Math.min(1, Math.max(0.35, (zoom - 13.5) / 1.5));
    candidates.sort((a, b) => a.priority - b.priority || a.centreDist - b.centreDist);
    const placed = [];
    ctx.font = "600 10px system-ui, sans-serif";
    ctx.textAlign = "center";
    for (const c of candidates) {
      if (placed.length >= budget) break;
      let text = c.text;
      let tw = ctx.measureText(text).width + 10;
      const maxW = this.isPhone ? 150 : 190;
      while (tw > maxW && text.length > 6) {
        text = `${text.slice(0, -2)}…`;
        tw = ctx.measureText(text).width + 10;
      }
      const rect = { x: c.x - tw / 2, y: c.y - 7, w: tw, h: 14 };
      if (rect.x < 2 || rect.y < 2 || rect.x + rect.w > this.w - 2) continue;
      const collides = placed.some((r) => rect.x < r.x + r.w + 4 && rect.x + rect.w + 4 > r.x
        && rect.y < r.y + r.h + 3 && rect.y + rect.h + 3 > r.y);
      if (collides && c.priority > 0) continue;
      placed.push(rect);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = c.vehicle.kind === "minibus" ? "rgba(248,250,252,0.94)" : "rgba(10,18,32,0.82)";
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 4);
      else ctx.rect(rect.x, rect.y, rect.w, rect.h);
      ctx.fill();
      if (c.vehicle.kind === "minibus") {
        ctx.strokeStyle = "#dc2626"; ctx.lineWidth = 1.2; ctx.stroke();
      }
      ctx.fillStyle = c.vehicle.kind === "minibus" ? "#b91c1c" : "#e8f2ff";
      ctx.fillText(text, c.x, c.y + 3.5);
      ctx.restore();
    }
    this.frameStats.vehicleLabels = placed.length;
  }

  // Pitched 3D: vehicles are ground-anchored boxes. Footprint corners are
  // projected through MapLibre (pitch/bearing/perspective), extruded by
  // real height, depth-sorted far-to-near, with a ground shadow. The
  // canvas has no depth buffer against MapLibre buildings, so
  // occlusion is resolved explicitly (refreshOcclusion): vehicles
  // behind a building draw as semi-transparent ghosts with a dashed
  // outline, visible vehicles stay solid.
  drawVehicles3d() {
    const ctx = this.ctx;
    const pitch = this.map3d.getPitch();
    const centre = this.map3d.getCenter();
    const p0 = this.map3d.project([centre.lng, centre.lat]);
    const pNorth = this.map3d.project([centre.lng, centre.lat + 10 / 111000]);
    const pxPerMetre = Math.max(0.05, Math.hypot(pNorth.x - p0.x, pNorth.y - p0.y) / 10
      / Math.max(0.25, Math.cos(pitch * Math.PI / 180)));
    // Bounds pre-cull + the same vehicle budget as 2D: projecting and
    // extruding every vehicle in Hong Kong per frame was unbounded.
    const bounds = this.viewBounds(0.15);
    const inView = [];
    for (const vehicle of this.engine.visibleVehicles()) {
      if (vehicle.underground) continue; // in a tunnel: hidden until the portal
      if (vehicle !== this.selectedVehicle && !this.inBounds(vehicle, bounds)) continue;
      inView.push(vehicle);
    }
    const priority = new Set(this.selectedVehicle ? [this.selectedVehicle.id] : []);
    const budgeted = this.cachedSelection("vehicles3d", inView, this.budget().vehicles,
      priority, (v) => 1 + Math.min(1, (v.baselineLoad || 0) / (v.realCapacity || 50)) * 4);
    this.frameStats.vehicles = budgeted.length;
    const items = [];
    for (const vehicle of budgeted) {
      const lane = ["bus", "minibus", "taxi", "car", "goods", "fire", "police", "ambulance"]
        .includes(vehicle.kind) ? 0.000035 : 0;
      const lat = vehicle.lat + Math.sin(vehicle.heading || 0) * lane;
      const lng = vehicle.lng - Math.cos(vehicle.heading || 0) * lane;
      const centrePt = this.project(lat, lng);
      if (centrePt.x < -60 || centrePt.y < -60 || centrePt.x > this.w + 60 || centrePt.y > this.h + 60) continue;
      items.push({ vehicle, lat, lng, x: centrePt.x, y: centrePt.y });
    }
    items.sort((a, b) => a.y - b.y); // far (top of screen) first
    this.refreshOcclusion(items.map((it) => ({
      key: `v:${it.vehicle.id}`, x: it.x, y: it.y,
      priority: it.vehicle === this.selectedVehicle,
    })));
    let occludedCount = 0;
    for (const { vehicle, lat, lng } of items) {
      const occluded = this.isOccluded(`v:${vehicle.id}`);
      if (occluded) occludedCount += 1;
      const ghost = ghostAlpha(occluded, vehicle === this.selectedVehicle);
      const dims = VEHICLE_DIMS_M[vehicle.kind] || VEHICLE_DIMS_M.car;
      const corners = vehicleFootprintCorners(lat, lng, vehicle.heading || 0, vehicle.kind)
        .map((c) => this.project(c.lat, c.lng));
      const lift = verticalOffsetPx(dims[2], pxPerMetre, pitch);
      const top = corners.map((c) => ({ x: c.x, y: c.y - lift }));
      const fill = vehicle.kind === "taxi" ? "#f2f4f7"
        : vehicle.color || (vehicle.kind === "bus" ? "#ffd166" : "#ff7a59");
      // Ground shadow/contact cue on the road surface.
      ctx.beginPath();
      ctx.fillStyle = occluded ? "rgba(0,0,0,0.08)" : "rgba(0,0,0,0.30)";
      corners.forEach((c, i) => (i ? ctx.lineTo(c.x + 2, c.y + 2) : ctx.moveTo(c.x + 2, c.y + 2)));
      ctx.closePath(); ctx.fill();
      // Sides (darker) then roof (lighter).
      ctx.fillStyle = fill;
      ctx.globalAlpha = occluded ? ghost * 0.8 : 0.82;
      for (let i = 0; i < 4; i += 1) {
        const j = (i + 1) % 4;
        ctx.beginPath();
        ctx.moveTo(corners[i].x, corners[i].y);
        ctx.lineTo(corners[j].x, corners[j].y);
        ctx.lineTo(top[j].x, top[j].y);
        ctx.lineTo(top[i].x, top[i].y);
        ctx.closePath(); ctx.fill();
      }
      ctx.globalAlpha = ghost;
      ctx.beginPath();
      top.forEach((c, i) => (i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y)));
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = occluded ? fill : "rgba(10,20,30,0.45)";
      ctx.lineWidth = occluded ? 1.1 : 0.7;
      if (occluded) ctx.setLineDash([3, 2]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      if (vehicle.realCapacity && (vehicle.baselineLoad || 0) / vehicle.realCapacity > 0.75) {
        ctx.beginPath();
        ctx.fillStyle = "#ff3b4e";
        ctx.globalAlpha = ghost;
        ctx.arc(top[0].x, top[0].y, 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
    this.frameStats.occluded = occludedCount;
  }

  drawSelectedVehicle() {
    const vehicle = this.selectedVehicle;
    if (!vehicle || vehicle.underground) return; // card notes 隧道內 instead
    const p = this.project(vehicle.lat, vehicle.lng);
    const ctx = this.ctx;
    if (this.isOccluded(`v:${vehicle.id}`)) {
      ctx.save();
      ctx.globalAlpha = ghostAlpha(true, true);
      ctx.setLineDash([4, 3]);
    }
    ctx.beginPath();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.arc(p.x, p.y, 13, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.strokeStyle = "#ffb020";
    ctx.arc(p.x, p.y, 18, 0, Math.PI * 2);
    ctx.stroke();
    if (this.isOccluded(`v:${vehicle.id}`)) ctx.restore();
  }

  drawCommuteFlows() {
    const hour = this.engine.simTime.getHours() + this.engine.simTime.getMinutes() / 60;
    const morning = hour >= 7 && hour < 10;
    const evening = hour >= 17 && hour < 20.5;
    if (!morning && !evening) return;
    // Aggregate flow arcs belong at territory zoom only: at street
    // zoom straight district-to-district lines read as routes
    // cutting across blocks and water.
    const zoom = this.getZoom();
    if (zoom < 10 || zoom >= 12.5) return;
    const ctx = this.ctx;
    const hubs = DISTRICTS.filter((d) => ["CW", "WC", "YTM", "KT", "ST"].includes(d.id));
    ctx.strokeStyle = morning ? "rgba(0,229,195,0.28)" : "rgba(255,176,32,0.28)";
    ctx.lineWidth = 2;
    for (const d of DISTRICTS) {
      const from = morning ? d : hubs[d.pop % hubs.length];
      const to = morning ? hubs[d.pop % hubs.length] : d;
      if (from.id === to.id) continue;
      if (this.crossesWater(from, to)) continue;
      const a = this.project(from.lat, from.lng);
      const b = this.project(to.lat, to.lng);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 - 24, b.x, b.y);
      ctx.stroke();
    }
  }

  crossesWater(from, to) {
    for (let t = 0.1; t <= 0.9; t += 0.1) {
      const lat = from.lat + (to.lat - from.lat) * t;
      const lng = from.lng + (to.lng - from.lng) * t;
      if (!isLand(lat, lng)) return true;
    }
    return false;
  }

  drawWeather(dt) {
    const w = this.engine.world;
    const raining = w.rainstorm > 0 || w.rainMax >= 5 || (w.rainIntensity || 0) >= 20;
    if (w.rainstorm >= 2 && Math.random() < 0.02) {
      this.ctx.fillStyle = "rgba(255,255,255,0.12)";
      this.ctx.fillRect(0, 0, this.w, this.h);
    }
    const windy = w.typhoon >= 3;
    if (!raining && !windy) {
      this.weatherBits.length = 0;
      return;
    }
    const target = raining ? 140 : 70;
    while (this.weatherBits.length < target) {
      this.weatherBits.push({
        x: Math.random() * this.w,
        y: Math.random() * this.h,
        l: 8 + Math.random() * 10,
        v: 180 + Math.random() * 220,
      });
    }
    const ctx = this.ctx;
    ctx.strokeStyle = raining ? "rgba(160, 210, 255, 0.45)" : "rgba(220, 230, 240, 0.25)";
    ctx.lineWidth = 1;
    const slant = windy ? 6 + w.typhoon : 1.5;
    for (const b of this.weatherBits) {
      b.y += b.v * dt;
      b.x += slant * 18 * dt;
      if (b.y > this.h) {
        b.y = -10;
        b.x = Math.random() * this.w;
      }
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x + slant, b.y + b.l);
      ctx.stroke();
    }
  }

  drawSelected() {
    if (this.selected?.underground) return; // banner/card carry the info underground
    const shown = this.displayPoint(this.selected);
    const p = this.project(shown.lat, shown.lng);
    const ctx = this.ctx;
    const occluded = this.isOccluded(`a:${this.selected.id}`);
    if (occluded) {
      ctx.save();
      ctx.globalAlpha = ghostAlpha(true, true) + 0.15;
      ctx.setLineDash([4, 3]);
    }
    ctx.beginPath();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.strokeStyle = "#00e5c3";
    ctx.arc(p.x, p.y, 14, 0, Math.PI * 2);
    ctx.stroke();
    if (occluded) ctx.restore();
    // Map label: a selected citizen walking to a stop says which
    // transport they are walking to catch (state-derived next leg).
    const seg = this.selected.segment || {};
    if (seg.kind === "walkToStop" && seg.nextLeg) {
      const lang = uiLang();
      const label = walkToStopLabel(seg.nextLeg, this.selected.goingTo || "", lang);
      ctx.font = "12px sans-serif";
      const w = ctx.measureText(label).width + 14;
      const x = Math.max(4, Math.min(p.x - w / 2, (this.canvas?.width || w) - w - 4));
      const y = Math.max(22, p.y - 34);
      ctx.fillStyle = "rgba(10,18,32,0.88)";
      ctx.beginPath(); ctx.roundRect(x, y - 14, w, 20, 6); ctx.fill();
      ctx.fillStyle = "#e8f4ff"; ctx.textAlign = "center";
      ctx.fillText(label, x + w / 2, y);
      ctx.textAlign = "left";
    }
  }

  flyToDistrict(district) {
    this.exitFollow();
    this.map.flyTo([district.lat, district.lng], 15, { duration: 0.8 });
  }

  async ensure3d() {
    if (this.map3dReady) return this.map3dReady;
    this.map3dReady = (async () => {
      await loadMapLibre();
      this.map3d = new maplibregl.Map({
        container: "map3d",
        style: followStyle(this.basemapMode),
        center: [114.145, 22.352],
        zoom: 15.8,
        pitch: 52,
        maxPitch: 65,
        minZoom: 13.5,
        maxZoom: 17.5,
        attributionControl: true,
        // Same resolution cap as the 2D canvas (phones start at DPR
        // 1.5, not native 3x) and no MSAA on phones.
        pixelRatio: dprCap({
          devicePixelRatio: window.devicePixelRatio || 1,
          qualityLevel: this.qualityLevel, lowEnd: this.lowEnd,
        }),
        antialias: !this.isPhone,
        fadeDuration: this.isPhone ? 0 : 300,
      });
      this.map3d.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
      this.map3d.dragRotate.enable();
      this.map3d.touchZoomRotate.enableRotation();
      this.map3d.on("move", () => { this.heatDirty = true; this.scheduleDraw(); });
      // Ground raster failure: swap provider once (dark Esri <-> OSM)
      // so the ground comes back; background + vector water/land
      // layers keep a visible ground plane in the meantime.
      this._groundTileErrors = 0;
      this._groundFallback = false;
      this.map3d.on("error", (e) => {
        const src = e?.sourceId || e?.source?.id;
        if (src !== "ground" || this._groundFallback) return;
        this._groundTileErrors += 1;
        if (this._groundTileErrors < 4) return;
        this._groundFallback = true;
        const other = this.basemapMode === "colour" ? "dark" : "colour";
        try {
          this.map3d.getSource("ground")?.setTiles([GROUND_TILES[other]]);
          this.showBasemapNotice("3D 地面圖磚載入失敗，已自動切換後備地圖。");
        } catch { /* background/vector ground still visible */ }
      });
      this.map3d.on("click", (e) => {
        if (this._fireMapClick) this._fireMapClick(e.lngLat.lat, e.lngLat.lng);
        else if (this.clickHandler) this.clickHandler(e.lngLat.lat, e.lngLat.lng);
      });
      const holdOn = (e) => {
        if (e.originalEvent) { this.followHold = true; this.gesturing = true; }
      };
      const holdOff = () => {
        this.followHold = false;
        clearTimeout(this._gestureEndTimer);
        this._gestureEndTimer = setTimeout(() => { this.gesturing = false; this.draw(); }, 90);
      };
      this.map3d.on("dragstart", holdOn);
      this.map3d.on("rotatestart", holdOn);
      this.map3d.on("pitchstart", holdOn);
      this.map3d.on("zoomstart", holdOn);
      this.map3d.on("dragend", holdOff);
      this.map3d.on("rotateend", holdOff);
      this.map3d.on("pitchend", holdOff);
      this.map3d.on("zoomend", holdOff);
      await new Promise((resolve) => this.map3d.once("load", resolve));
      this.applyMap3dQuality();
      this.syncMtr3d();
    })().catch((err) => {
      this.map3dReady = null;
      if (this.map3d) {
        this.map3d.remove();
        this.map3d = null;
      }
      throw err;
    });
    return this.map3dReady;
  }

  async enterFollow(agent, resetView = true) {
    if (!agent) return;
    // Generation token: a slow enterFollow for a previous agent must
    // never jump the camera back after the user picks someone else
    // (random citizen jumping back after ~2s).
    const seq = (this._followSeq = (this._followSeq || 0) + 1);
    const keepView = this.follow3d && !resetView;
    if (!this.follow3d) {
      this.savedView = {
        lat: this.map.getCenter().lat,
        lng: this.map.getCenter().lng,
        zoom: this.map.getZoom(),
      };
    }
    this.follow3d = true;
    this.stage.classList.add("follow-3d");
    this.followHold = false;
    this.lastFollow = { lat: agent.lat, lng: agent.lng };
    try {
      await this.ensure3d();
    } catch (err) {
      this.exitFollow();
      throw err;
    }
    if (!this.follow3d || seq !== this._followSeq) return;
    this.map3d.resize();
    this.syncMtr3d();
    if (!keepView) {
      this.map3d.jumpTo({
        center: [agent.lng, agent.lat],
        zoom: this.isPhone ? 15.4 : 15.8,
        pitch: this.isPhone ? 48 : 52,
        bearing: this.map3d.getBearing(),
      });
    }
    this.draw();
  }

  exitFollow() {
    this._followSeq = (this._followSeq || 0) + 1;
    if (!this.follow3d) return;
    this.follow3d = false;
    this.stage.classList.remove("follow-3d");
    this.map.invalidateSize();
    if (this.savedView) {
      this.map.setView([this.savedView.lat, this.savedView.lng], this.savedView.zoom);
    }
    this.draw();
  }

  follow(agent) {
    if (!agent) return;
    if (this.follow3d && this.map3d) {
      if (this.followHold) {
        this.lastFollow = { lat: agent.lat, lng: agent.lng };
        return;
      }
      if (this.lastFollow) {
        const dLat = agent.lat - this.lastFollow.lat;
        const dLng = agent.lng - this.lastFollow.lng;
        if (dLat || dLng) {
          const center = this.map3d.getCenter();
          this.map3d.jumpTo({
            center: [center.lng + dLng, center.lat + dLat],
            zoom: this.map3d.getZoom(),
            pitch: this.map3d.getPitch(),
            bearing: this.map3d.getBearing(),
          });
        }
      }
      this.lastFollow = { lat: agent.lat, lng: agent.lng };
      return;
    }
    this.map.panTo([agent.lat, agent.lng], { animate: false });
  }
}
