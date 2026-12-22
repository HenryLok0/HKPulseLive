/* Map, heatmap, MTR lines, and canvas particle overlay. */

import { ACTIVITIES, DISTRICTS, FERRY_ROUTES, FERRY_TERMINALS, BUS_ROUTES, MINIBUS_ROUTES, POIS, STATIONS, MTR_LINES, mtrPaths } from "./data.js?v=20261221h2";
import { snapToRoad } from "./roads.js?v=20261221h2";
import { isLand } from "./land.js?v=20261221h2";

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
    this.showParticle = true;
    this.showTraffic = true;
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
    this.seedFlow();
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

  seedFlow() {
    this.flow = [];
    for (const line of Object.values(MTR_LINES)) {
      for (const ids of mtrPaths(line)) {
        for (let i = 0; i < 8; i += 1) {
          this.flow.push({
            line,
            stations: ids,
            t: Math.random(),
            dir: Math.random() < 0.5 ? 1 : -1,
            speed: 0.008 + Math.random() * 0.01,
          });
        }
      }
    }
    this.seedStreetTraffic();
  }

  seedStreetTraffic() {
    // Ambient street traffic so roads always look busy, independent of agents.
    this.traffic = [];
    const anchor = (name) => {
      for (const d of DISTRICTS) {
        if (d.name === name || d.id === name) return { lat: d.lat, lng: d.lng };
      }
      for (const key of Object.keys(POIS)) {
        const p = POIS[key];
        if (p.name === name) return { lat: p.lat, lng: p.lng };
      }
      for (const key of Object.keys(STATIONS)) {
        const s = STATIONS[key];
        if (s.name === name) return { lat: s.lat, lng: s.lng };
      }
      return null;
    };
    for (const route of BUS_ROUTES.concat(MINIBUS_ROUTES)) {
      const a = anchor(route.from) || anchor(route.via[0]);
      const b = anchor(route.to) || anchor(route.via[route.via.length - 1]);
      if (!a || !b) continue;
      const isMini = route.operator.includes("小巴");
      for (let i = 0; i < 4; i += 1) {
        this.traffic.push({
          kind: isMini ? "minibus" : "bus",
          label: `${route.operator} ${route.id}`,
          a, b,
          t: Math.random(),
          dir: Math.random() < 0.5 ? 1 : -1,
          speed: 0.0022 + Math.random() * 0.0022,
          color: route.color,
        });
      }
    }
    const corridors = [
      ["中西區", "灣仔"], ["尖沙咀", "旺角"], ["觀塘", "黃大仙"],
      ["沙田", "荃灣"], ["屯門", "元朗"], ["青衣", "葵芳"],
      ["北角", "柴灣"], ["香港仔", "銅鑼灣"], ["尖沙咀", "紅磡"],
      ["將軍澳", "觀塘"], ["大埔", "沙田"], ["深水埗", "旺角"],
    ];
    for (let i = 0; i < 110; i += 1) {
      const [an, bn] = corridors[i % corridors.length];
      const a = anchor(an);
      const b = anchor(bn);
      if (!a || !b) continue;
      this.traffic.push({
        kind: i % 7 === 0 ? "taxi" : "car",
        label: "",
        a, b,
        t: Math.random(),
        dir: Math.random() < 0.5 ? 1 : -1,
        speed: 0.0012 + Math.random() * 0.0016,
        color: i % 7 === 0 ? "#e6e6e6" : ["#ff7a59", "#8ecae6", "#c084fc", "#f472b6", "#facc15"][i % 5],
      });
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
    // Only people who are actually travelling get nudged onto the street network.
    // People at a venue or at home must stay exactly where the model put them.
    if (!this.follow3d) return agent;
    if (agent.activity !== "commute" && agent.activity !== "wait") return agent;
    if (agent.mode === "ferry") return agent;
    const key = `${agent.id}:${agent.lat.toFixed(5)},${agent.lng.toFixed(5)}:${agent.mode}`;
    if (agent._drawKey === key && agent._drawPos) return agent._drawPos;
    // Pedestrians and vehicles sit on opposite sides of the centreline,
    // so a street does not read as one solid line of identical dots.
    const isVehicle = agent.mode === "road" || agent.mode === "bus";
    const offLat = isVehicle ? 0 : 0.00016;
    const offLng = isVehicle ? 0.00022 : -0.00014;
    const road = snapToRoad(agent, 0.0028);
    const pos = { lat: road.lat + offLat, lng: road.lng + offLng };
    agent._drawKey = key;
    agent._drawPos = pos;
    return pos;
  }

  draw(dt = 0.016) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    if (this.showHeat) this.drawHeat();
    if (this.follow3d && this.showMtr && !(this.map3d && this.map3d.getLayer("mtr-lines"))) this.drawMtrLines();
    if (this.showFlowLines) this.drawCommuteFlows();
    if (this.showParticle) this.drawFlow(dt);
    // Ambient traffic sits under the agents so pedestrians stay readable on top.
    if (this.showTraffic) this.drawTraffic(dt);
    this.drawAgents();
    if (this.showRain) this.drawWeather(dt);
    if (this.selected) this.drawSelected();
    if (this.selected) this.drawHistory(this.selected);
  }

  drawHistory(agent) {
    const pts = (agent.history || []).map((row) => {
      const moving = row.activity === "commute" || row.activity === "wait";
      const shown = this.follow3d && moving ? snapToRoad(row, 0.0028) : row;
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
    const vehicles = [];
    const ferries = [];
    const trains = [];
    for (const a of this.engine.visibleAgents()) {
      const shown = this.displayPoint(a);
      const p = this.project(shown.lat, shown.lng);
      if (p.x < -8 || p.y < -8 || p.x > this.w + 8 || p.y > this.h + 8) continue;
      const moving = a.activity === "commute" || a.activity === "wait";
      if (a.activity === "sleep" && !moving) {
        asleep.push(p);
        continue;
      }
      // Transport is drawn on its own layer so the map reads like a city, not a dot cloud.
      if (moving && a.mode === "ferry") {
        ferries.push({ p, a });
        continue;
      }
      if (moving && a.mode === "rail") {
        trains.push({ p, a });
        continue;
      }
      if (moving && (a.mode === "road" || a.mode === "bus")) {
        vehicles.push({ p, a });
        continue;
      }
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

    // Vehicles: small rounded markers with a direction-oriented tail,
    // so a busy street looks like traffic instead of dust.
    ctx.globalAlpha = 0.95;
    for (const { p, a } of vehicles) {
      const isBus = a.busRoute;
      const isMini = a.isMinibus;
      const color = isMini ? "#8ac926" : isBus ? "#ffd166" : a.taxiFare ? "#e0e0e0" : "#ff7a59";
      const w = isBus || isMini ? 7.5 : 6.2;
      const h = isBus || isMini ? 3.4 : 3.0;
      ctx.fillStyle = color;
      ctx.beginPath();
      const rad = 1.6;
      const x = p.x - w / 2;
      const y = p.y - h / 2;
      ctx.moveTo(x + rad, y);
      ctx.lineTo(x + w - rad, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
      ctx.lineTo(x + w, y + h - rad);
      ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
      ctx.lineTo(x + rad, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
      ctx.lineTo(x, y + rad);
      ctx.quadraticCurveTo(x, y, x + rad, y);
      ctx.closePath();
      ctx.fill();
      if (isBus || isMini) {
        // Windscreen hint so a bus reads as a vehicle at a glance.
        ctx.fillStyle = "rgba(7,11,20,0.55)";
        ctx.fillRect(p.x - w / 2 + 1.4, p.y - h / 2 + 0.9, w * 0.28, h - 1.8);
      }
    }

    // Trains: riders on the rail network, drawn as a small carriage.
    for (const { p, a } of trains) {
      const color = "#9bd1ff";
      ctx.fillStyle = color;
      ctx.fillRect(p.x - 4.5, p.y - 1.6, 9, 3.2);
      ctx.fillStyle = "rgba(7,11,20,0.5)";
      ctx.fillRect(p.x - 3.4, p.y - 0.6, 2.2, 1.2);
      ctx.fillRect(p.x + 1.2, p.y - 0.6, 2.2, 1.2);
      if (a.lrtLine) {
        // Light Rail riders get a small orange tip so they differ from the MTR.
        ctx.fillStyle = "#00a651";
        ctx.fillRect(p.x + 4, p.y - 1.6, 1.6, 3.2);
      }
    }

    // Ferries: keep the diamond shape but add a wake line so boats read at a glance.
    for (const { p, a } of ferries) {
      ctx.fillStyle = "#22d3ee";
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 4.6);
      ctx.lineTo(p.x + 4.2, p.y);
      ctx.lineTo(p.x, p.y + 4.6);
      ctx.lineTo(p.x - 4.2, p.y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(7,11,20,0.75)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.strokeStyle = "rgba(34,211,238,0.5)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(p.x - 6, p.y + 4);
      ctx.lineTo(p.x + 6, p.y + 4);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  drawTraffic(dt) {
    if (!this.traffic || !this.traffic.length) return;
    const ctx = this.ctx;
    const zoom = this.getZoom();
    if (zoom < 11) return;
    const scale = zoom >= 13 ? 1 : 0.7;
    // Cache the projected endpoints so we do not re-project 200 pairs every frame.
    const viewKey = `${this.map.getCenter().lat.toFixed(5)},${this.map.getCenter().lng.toFixed(5)},${this.map.getZoom()},${this.w},${this.h}`;
    if (this._trafficViewKey !== viewKey) {
      this._trafficViewKey = viewKey;
      for (const v of this.traffic) {
        v._a = this.project(v.a.lat, v.a.lng);
        v._b = this.project(v.b.lat, v.b.lng);
      }
    }
    ctx.globalAlpha = 0.92;
    for (const v of this.traffic) {
      if (!this.engine.paused) {
        v.t += v.speed * dt * v.dir * (this.engine.world.jam ? 0.45 : 1) * (this.engine.speed > 1 ? Math.min(this.engine.speed, 60) : 1);
        if (v.t > 1) v.t = 0;
        if (v.t < 0) v.t = 1;
      }
      const from = v._a;
      const to = v._b;
      if (!from || !to) continue;
      const x = from.x + (to.x - from.x) * v.t;
      const y = from.y + (to.y - from.y) * v.t;
      if (x < -20 || y < -20 || x > this.w + 20 || y > this.h + 20) continue;
      const angle = Math.atan2(to.y - from.y, to.x - from.x);
      const w = (v.kind === "car" || v.kind === "taxi" ? 7 : 9) * scale;
      const h = (v.kind === "car" || v.kind === "taxi" ? 3.4 : 4) * scale;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.fillStyle = v.color || "#ff7a59";
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-w / 2, -h / 2, w, h, 1.4);
      else ctx.rect(-w / 2, -h / 2, w, h);
      ctx.fill();
      if (v.kind === "bus" || v.kind === "minibus") {
        ctx.fillStyle = "rgba(10,16,32,0.55)";
        ctx.fillRect(w / 2 - 2.6, -h / 2 + 0.8, 1.6, h - 1.6);
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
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

  drawFlow(dt) {
    const ctx = this.ctx;
    for (const p of this.flow) {
      if (!this.engine.paused) p.t += p.speed * dt * p.dir * (this.engine.world.mtrDelay ? 0.4 : 1);
      if (p.t > 1) p.t = 0;
      if (p.t < 0) p.t = 1;
      const stations = this.mtrLatLngs(p.stations || p.line.stations);
      if (stations.length < 2) continue;
      const f = p.t * (stations.length - 1);
      const i = Math.floor(f);
      const n = Math.min(i + 1, stations.length - 1);
      const k = f - i;
      const lat = stations[i].lat + (stations[n].lat - stations[i].lat) * k;
      const lng = stations[i].lng + (stations[n].lng - stations[i].lng) * k;
      // Cross-harbour rail runs underwater, so skip dots that fall on the sea.
      if (!isLand(lat, lng)) continue;
      const pt = this.project(lat, lng);
      ctx.beginPath();
      ctx.fillStyle = p.line.color;
      ctx.globalAlpha = 0.85;
      ctx.arc(pt.x, pt.y, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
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
