/* Map, heatmap, MTR lines, and canvas particle overlay. */

import { ACTIVITIES, DISTRICTS, MTR_LINES, STATIONS } from "./data.js";

export class PulseRenderer {
  constructor(engine) {
    this.engine = engine;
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
    this.showRain = true;
    this.selected = null;
    this.flow = [];
    this.weatherBits = [];
    this.resize();
    window.addEventListener("resize", () => this.resize());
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
  }

  setBasemapForHour() {
    if (!this.map.hasLayer(this.light)) this.light.addTo(this.map);
  }

  drawMtr() {
    this.mtrLayer.clearLayers();
    for (const line of Object.values(MTR_LINES)) {
      const latlngs = line.stations.map((id) => STATIONS[id]).filter(Boolean).map((s) => [s.lat, s.lng]);
      L.polyline(latlngs, { color: line.color, weight: 3, opacity: 0.75 }).addTo(this.mtrLayer);
    }
  }

  toggleMtr(on) {
    if (on) this.mtrLayer.addTo(this.map);
    else this.map.removeLayer(this.mtrLayer);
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
      for (let i = 0; i < 8; i += 1) {
        this.flow.push({
          line,
          t: Math.random(),
          dir: Math.random() < 0.5 ? 1 : -1,
          speed: 0.008 + Math.random() * 0.01,
        });
      }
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
    const zoom = this.map.getZoom();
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
    return this.map.latLngToContainerPoint([lat, lng]);
  }

  draw(dt = 0.016) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    if (this.showHeat) this.drawHeat();
    if (this.showParticle) this.drawFlow(dt);
    this.drawAgents();
    if (this.showRain) this.drawWeather(dt);
    if (this.selected) this.drawSelected();
  }

  drawAgents() {
    const ctx = this.ctx;
    const zoom = this.map.getZoom();
    const r = zoom >= 14 ? 3.6 : zoom >= 12 ? 2.7 : 2.1;
    const awake = new Map();
    const asleep = [];
    for (const a of this.engine.visibleAgents()) {
      const p = this.project(a.lat, a.lng);
      if (p.x < -8 || p.y < -8 || p.x > this.w + 8 || p.y > this.h + 8) continue;
      if (a.activity === "sleep") {
        asleep.push(p);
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
  }

  drawFlow(dt) {
    const ctx = this.ctx;
    for (const p of this.flow) {
      if (!this.engine.paused) p.t += p.speed * dt * p.dir * (this.engine.world.mtrDelay ? 0.4 : 1);
      if (p.t > 1) p.t = 0;
      if (p.t < 0) p.t = 1;
      const stations = p.line.stations.map((id) => STATIONS[id]).filter(Boolean);
      if (stations.length < 2) continue;
      const f = p.t * (stations.length - 1);
      const i = Math.floor(f);
      const n = Math.min(i + 1, stations.length - 1);
      const k = f - i;
      const lat = stations[i].lat + (stations[n].lat - stations[i].lat) * k;
      const lng = stations[i].lng + (stations[n].lng - stations[i].lng) * k;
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
    const raining = w.rainstorm > 0 || w.rainMax >= 5;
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
    const p = this.project(this.selected.lat, this.selected.lng);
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
    this.map.flyTo([district.lat, district.lng], 15, { duration: 0.8 });
  }

  follow(agent) {
    if (!agent) return;
    this.map.panTo([agent.lat, agent.lng], { animate: false });
  }
}
