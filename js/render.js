/* Map, heatmap, MTR lines, and canvas particle overlay. */

import { ACTIVITIES, DISTRICTS, FERRY_ROUTES, FERRY_TERMINALS, STATIONS, MTR_LINES, mtrPaths } from "./data.js?v=20261223c";
import { isLand } from "./land.js?v=20261223c";

const MAPLIBRE_JS = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js";
const MAPLIBRE_CSS = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css";

function loadMapLibre() {
  if (window.maplibregl) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (!document.querySelector(`link[href="${MAPLIBRE_CSS}"]`)) {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = MAPLIBRE_CSS;
      document.head.appendChild(css);
    }
    const script = document.createElement("script");
    script.src = MAPLIBRE_JS;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("MapLibre failed to load"));
    document.head.appendChild(script);
  });
}

function followStyle() {
  return {
    version: 8,
    sources: {
      osm: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        attribution: "&copy; OpenStreetMap",
        maxzoom: 19,
      },
      openfreemap: {
        type: "vector",
        url: "https://tiles.openfreemap.org/planet",
      },
    },
    layers: [
      { id: "osm", type: "raster", source: "osm" },
      {
        id: "buildings-3d",
        type: "fill-extrusion",
        source: "openfreemap",
        "source-layer": "building",
        minzoom: 14,
        filter: ["!", ["has", "hide_3d"]],
        paint: {
          "fill-extrusion-color": "#d5dde6",
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 18],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.78,
        },
      },
    ],
  };
}

export class PulseRenderer {
  constructor(engine) {
    this.engine = engine;
    this.stage = document.getElementById("stage");
    this.map = L.map("map", {
      zoomControl: false,
      minZoom: 10,
      maxZoom: 18,
      attributionControl: true,
    }).setView([22.352, 114.145], 11);

    this.light = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap",
      maxZoom: 18,
    });
    this.light.addTo(this.map);
    L.control.zoom({ position: "bottomright" }).addTo(this.map);

    this.heatCanvas = document.createElement("canvas");
    this.heatCtx = this.heatCanvas.getContext("2d");
    this.mtrLayer = L.layerGroup().addTo(this.map);
    this.drawMtr();
    this.drawDistricts();

    this.canvas = document.getElementById("fx");
    this.ctx = this.canvas.getContext("2d");
    this.showHeat = false;
    this.showTraffic = true;
    this.selectedVehicle = null;
    this.qualityStride = 1;
    this.showRain = true;
    this.showMtr = true;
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
    this.resize();
    window.addEventListener("resize", () => this.resize());
    window.addEventListener("orientationchange", () => setTimeout(() => this.resize(), 250));
    this.map.on("move zoom resize", () => this.draw());
    this.updateHeat();
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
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

  onMapClick(handler) {
    this.clickHandler = handler;
    this.map.on("click", (e) => handler(e.latlng.lat, e.latlng.lng));
  }

  setBasemapForHour(hour = 12) {
    if (!this.map.hasLayer(this.light)) this.light.addTo(this.map);
    const pane = this.map.getPane("tilePane");
    if (!pane) return;
    // Keep the night map colourful, with only a light dusk/night tint.
    if (hour >= 19 || hour < 6) pane.style.filter = "brightness(0.78) saturate(1.15)";
    else if (hour >= 17) pane.style.filter = "sepia(0.18) saturate(1.12) brightness(0.96)";
    else pane.style.filter = "none";
  }

  mtrLatLngs(ids) {
    return ids.map((id) => STATIONS[id]).filter(Boolean);
  }

  drawMtr() {
    this.mtrLayer.clearLayers();
    for (const line of Object.values(MTR_LINES)) {
      for (const ids of mtrPaths(line)) {
        const latlngs = this.mtrLatLngs(ids).map((s) => [s.lat, s.lng]);
        if (latlngs.length < 2) continue;
        L.polyline(latlngs, { color: line.color, weight: 3, opacity: 0.75 }).addTo(this.mtrLayer);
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

  toggleMtr(on) {
    this.showMtr = on;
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
    const scale = 0.4;
    const w = Math.max(1, Math.ceil(this.w * scale));
    const h = Math.max(1, Math.ceil(this.h * scale));
    const dens = new Float32Array(w * h);
    for (const a of this.engine.visibleAgents()) {
      const p = this.project(a.lat, a.lng);
      const x = Math.round(p.x * scale);
      const y = Math.round(p.y * scale);
      if (x < -2 || y < -2 || x >= w + 2 || y >= h + 2) continue;
      this.splat(dens, w, h, x, y, ACTIVITIES[a.activity]?.heat || 0.4);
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
    const img = this.heatCtx.createImageData(w, h);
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
    this.rasterHeat();
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.drawImage(this.heatCanvas, 0, 0, this.w, this.h);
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
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    if (this.showHeat) this.drawHeat();
    if (this.follow3d && this.showMtr && !(this.map3d && this.map3d.getLayer("mtr-lines"))) this.drawMtrLines();
    if (this.showFlowLines) this.drawCommuteFlows();
    // Real simulated vehicles only; riders are inside them, not drawn twice.
    if (this.showTraffic) this.drawVehicles();
    this.drawAgents();
    if (this.selectedVehicle) this.drawSelectedVehicle();
    if (this.showRain) this.drawWeather(dt);
    if (this.selected) this.drawSelected();
    if (this.selected) this.drawHistory(this.selected);
  }

  drawHistory(agent) {
    const pts = (agent.history || []).map((row) => {
      const moving = row.activity === "commute" || row.activity === "wait";
      const shown = row; void moving;
      return this.project(shown.lat, shown.lng);
    });
    if (pts.length < 2) return;
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.strokeStyle = "rgba(0,229,195,0.7)";
    ctx.lineWidth = 2;
    // Break the trail wherever it would run over water.
    pts.forEach((p, i) => {
      if (i === 0) {
        ctx.moveTo(p.x, p.y);
        return;
      }
      const prev = (agent.history || [])[i - 1];
      const row = (agent.history || [])[i];
      if (prev && row && this.crossesWater(prev, row)) {
        ctx.moveTo(p.x, p.y);
        return;
      }
      ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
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
    const r = zoom >= 14 ? 3.2 : zoom >= 12 ? 2.4 : 1.8;
    const awake = new Map();
    const asleep = [];
    let strideI = 0;
    for (const a of this.engine.visibleAgents()) {
      strideI += 1;
      // FPS quality degradation: draw a subset of dots, never drop vehicles.
      if (this.qualityStride > 1 && strideI % this.qualityStride !== 0
        && a !== this.selected) continue;
      // Riders are inside their vehicle entity; drawing them again would
      // put a person dot beside/inside the vehicle.
      if (a.segment && (a.segment.kind === "ride" || a.segment.kind === "drive")) continue;
      const p = this.project(a.lat, a.lng);
      if (p.x < -8 || p.y < -8 || p.x > this.w + 8 || p.y > this.h + 8) continue;
      if (a.activity === "sleep") { asleep.push(p); continue; }
      const color = ACTIVITIES[a.activity]?.color || "#fff";
      if (!awake.has(color)) awake.set(color, []);
      awake.get(color).push(p);
    }
    ctx.globalAlpha = 0.72;
    for (const [color, points] of awake) {
      ctx.beginPath();
      ctx.fillStyle = color;
      for (const p of points) {
        ctx.moveTo(p.x + r, p.y);
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 0.28;
    ctx.beginPath();
    ctx.fillStyle = ACTIVITIES.sleep.color;
    for (const p of asleep) {
      ctx.moveTo(p.x + r, p.y);
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  drawVehicles() {
    const ctx = this.ctx;
    const zoom = this.getZoom();
    const scale = zoom >= 15 ? 1.5 : zoom >= 13 ? 1.15 : zoom >= 11 ? 0.85 : 0.65;
    ctx.globalAlpha = 0.96;
    for (const vehicle of this.engine.visibleVehicles()) {
      // Small lane offset to the left of travel direction (HK drives on
      // the left), so opposing traffic does not overlap on one line.
      const lane = 0.000035;
      const lat = vehicle.lat + Math.sin(vehicle.heading || 0) * lane;
      const lng = vehicle.lng - Math.cos(vehicle.heading || 0) * lane;
      const p = this.project(lat, lng);
      if (p.x < -24 || p.y < -24 || p.x > this.w + 24 || p.y > this.h + 24) continue;
      const sizes = {
        mtr: [16, 4.6], lrt: [12, 4.2], bus: [11, 4.6], minibus: [9, 4.2],
        ferry: [13, 5], taxi: [8, 3.8], car: [8, 3.8], goods: [10, 4.4],
      };
      const [w0, h0] = sizes[vehicle.kind] || [8, 4];
      const w = w0 * scale;
      const h = h0 * scale;
      const fill = vehicle.kind === "taxi" ? "#f2f4f7"
        : vehicle.kind === "minibus" ? "#8ac926"
          : vehicle.kind === "bus" ? "#ffd166"
            : vehicle.kind === "mtr" ? (vehicle.color || "#9bd1ff")
              : vehicle.kind === "lrt" ? "#00a651"
                : vehicle.kind === "ferry" ? "#22d3ee"
                  : vehicle.kind === "goods" ? "#94a3b8"
                    : "#ff7a59";
      ctx.save();
      ctx.translate(p.x, p.y);
      // Heading is bearing-like (atan2 dlng, dlat); screen y points south.
      ctx.rotate(Math.atan2(-Math.cos(vehicle.heading || 0), Math.sin(vehicle.heading || 0)));
      ctx.fillStyle = fill;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-w / 2, -h / 2, w, h, 1.6);
      else ctx.rect(-w / 2, -h / 2, w, h);
      ctx.fill();
      // Windscreen / carriage windows so vehicles read at a glance.
      ctx.fillStyle = "rgba(7,11,20,0.55)";
      if (vehicle.kind === "mtr" || vehicle.kind === "lrt") {
        for (let i = -1; i <= 1; i += 1) ctx.fillRect(i * w * 0.28 - w * 0.09, -h / 2 + 1, w * 0.18, h - 2);
      } else {
        ctx.fillRect(w / 2 - w * 0.24, -h / 2 + 0.8, w * 0.16, h - 1.6);
      }
      // Crowding dot for scheduled services.
      if (vehicle.capacity && vehicle.passengers.size / vehicle.capacity > 0.75) {
        ctx.fillStyle = "#ff3b4e";
        ctx.beginPath();
        ctx.arc(w / 2, -h / 2, 2.2 * scale, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  drawSelectedVehicle() {
    const vehicle = this.selectedVehicle;
    if (!vehicle) return;
    const p = this.project(vehicle.lat, vehicle.lng);
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.arc(p.x, p.y, 13, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.strokeStyle = "#ffb020";
    ctx.arc(p.x, p.y, 18, 0, Math.PI * 2);
    ctx.stroke();
  }

  drawCommuteFlows() {
    const hour = this.engine.simTime.getHours() + this.engine.simTime.getMinutes() / 60;
    const morning = hour >= 7 && hour < 10;
    const evening = hour >= 17 && hour < 20.5;
    if (!morning && !evening) return;
    // Straight lines across the harbour look like people walking on water at city zoom.
    if (this.getZoom() < 12) return;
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
      ctx.lineTo(b.x, b.y);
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
    const shown = this.displayPoint(this.selected);
    const p = this.project(shown.lat, shown.lng);
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.strokeStyle = "#00e5c3";
    ctx.arc(p.x, p.y, 14, 0, Math.PI * 2);
    ctx.stroke();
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
        style: followStyle(),
        center: [114.145, 22.352],
        zoom: 16.4,
        pitch: 60,
        maxPitch: 70,
        attributionControl: true,
      });
      this.map3d.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
      this.map3d.dragRotate.enable();
      this.map3d.touchZoomRotate.enableRotation();
      this.map3d.on("move", () => this.draw());
      this.map3d.on("click", (e) => {
        if (this.clickHandler) this.clickHandler(e.lngLat.lat, e.lngLat.lng);
      });
      const holdOn = (e) => {
        if (e.originalEvent) this.followHold = true;
      };
      const holdOff = () => {
        this.followHold = false;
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
    if (!this.follow3d) return;
    this.map3d.resize();
    this.syncMtr3d();
    if (!keepView) {
      this.map3d.jumpTo({
        center: [agent.lng, agent.lat],
        zoom: window.innerWidth < 800 ? 16 : 16.5,
        pitch: window.innerWidth < 800 ? 55 : 62,
        bearing: this.map3d.getBearing(),
      });
    }
    this.draw();
  }

  exitFollow() {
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
