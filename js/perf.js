/* Mobile smoothness helpers: viewport culling budgets, territory
 * density aggregation and adaptive quality with hysteresis.
 *
 * Pure functions (no DOM) so the budgets and the degradation ladder
 * are unit-testable in Node and measurable without a real device.
 * Fairness is preserved: when markers must be dropped, selection is
 * weighted by represented population, priority citizens (selected,
 * followed, companion, household) are always drawn, and territory
 * density cells are sized by the represented population inside them
 * rather than by raw marker count. */

// Hard per-frame marker caps by zoom band and device class.
// qualityLevel: 0 normal, 1 reduced, 2 low, 3 minimal.
export function markerBudget({ zoom = 11, width = 390, qualityLevel = 0 } = {}) {
  const phone = width < 800;
  let agents;
  let vehicles;
  if (zoom < 12) { // territory: density cells, not individuals
    agents = phone ? 900 : 2200;
    vehicles = phone ? 700 : 1600;
  } else if (zoom < 14) { // district
    agents = phone ? 1400 : 3200;
    vehicles = phone ? 900 : 1800;
  } else { // street
    agents = phone ? 1800 : 4000;
    vehicles = phone ? 700 : 1400;
  }
  const factor = [1, 0.65, 0.4, 0.25][Math.min(3, Math.max(0, qualityLevel))];
  return {
    agents: Math.max(120, Math.round(agents * factor)),
    vehicles: Math.max(100, Math.round(vehicles * factor)),
  };
}

// Render-resolution cap: canvas backing store never exceeds 2x, and
// steps down under sustained load. DOM text/UI is not scaled, so it
// stays crisp at every level.
export function dprCap({ devicePixelRatio = 1, qualityLevel = 0, lowEnd = false } = {}) {
  const caps = lowEnd ? [1.25, 1.1, 1, 1] : [2, 1.5, 1.25, 1];
  const cap = caps[Math.min(3, Math.max(0, qualityLevel))];
  return Math.min(devicePixelRatio || 1, cap);
}

const hash01 = (n) => {
  let x = Math.imul((n | 0) ^ 0x9e3779b9, 2654435761);
  x ^= x >>> 15;
  return ((x >>> 0) % 100000) / 100000;
};

// Choose at most `budget` items to draw. Priority ids always win.
// The rest are ranked by represented-population weight with a stable
// per-id jitter, so heavier citizens survive thinning and the same
// citizens do not flicker in and out between frames.
export function selectMarkers(items, budget, priorityIds = new Set(), weightOf = () => 1) {
  if (items.length <= budget) return items;
  const priority = [];
  const rest = [];
  for (const item of items) {
    if (priorityIds.has(item.id)) priority.push(item);
    else rest.push(item);
  }
  const room = Math.max(0, budget - priority.length);
  if (rest.length > room) {
    rest.sort((a, b) => (weightOf(b) * (0.55 + hash01(b.id)))
      - (weightOf(a) * (0.55 + hash01(a.id))));
    rest.length = room;
  }
  return priority.concat(rest);
}

// Aggregate screen points into density cells for territory zoom.
// Each cell carries the summed represented weight and the dominant
// activity colour, so a cell covering more people draws larger.
export function densityCells(points, cellPx = 16) {
  const cells = new Map();
  for (const point of points) {
    const key = `${Math.floor(point.x / cellPx)}:${Math.floor(point.y / cellPx)}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = { x: 0, y: 0, weight: 0, count: 0, colours: new Map() };
      cells.set(key, cell);
    }
    cell.x += point.x * point.weight;
    cell.y += point.y * point.weight;
    cell.weight += point.weight;
    cell.count += 1;
    cell.colours.set(point.colour, (cell.colours.get(point.colour) || 0) + point.weight);
  }
  const out = [];
  for (const cell of cells.values()) {
    let colour = null;
    let best = -1;
    for (const [name, weight] of cell.colours) {
      if (weight > best) { best = weight; colour = name; }
    }
    out.push({
      x: cell.x / cell.weight,
      y: cell.y / cell.weight,
      weight: cell.weight,
      count: cell.count,
      colour,
      // Radius grows with represented population, capped for legibility.
      radius: Math.min(9, 1.6 + Math.sqrt(cell.weight) * 0.55),
    });
  }
  return out;
}

// FPS monitor with hysteresis: degrade one level after sustained low
// FPS, recover one level after sustained high FPS, with a cooldown
// between changes so quality never oscillates frame to frame.
export class AdaptiveQuality {
  constructor({ startLevel = 0, now = () => performance.now() } = {}) {
    this.level = Math.min(3, Math.max(0, startLevel));
    this.now = now;
    this.emaFps = 60;
    this.lowSince = null;
    this.highSince = null;
    this.cooldownUntil = 0;
    this.changes = 0;
  }

  // Feed one frame duration in seconds; returns the current level.
  sample(dtSec) {
    if (!(dtSec > 0)) return this.level;
    const fps = Math.min(120, 1 / dtSec);
    this.emaFps = this.emaFps * 0.92 + fps * 0.08;
    const now = this.now();
    if (now < this.cooldownUntil) return this.level;
    if (this.emaFps < 28) {
      this.highSince = null;
      if (this.lowSince === null) this.lowSince = now;
      if (now - this.lowSince >= 2000 && this.level < 3) {
        this.level += 1;
        this.changes += 1;
        this.lowSince = null;
        this.cooldownUntil = now + 4000;
      }
    } else if (this.emaFps > 52) {
      this.lowSince = null;
      if (this.highSince === null) this.highSince = now;
      if (now - this.highSince >= 6000 && this.level > 0) {
        this.level -= 1;
        this.changes += 1;
        this.highSince = null;
        this.cooldownUntil = now + 6000;
      }
    } else {
      this.lowSince = null;
      this.highSince = null;
    }
    return this.level;
  }
}
