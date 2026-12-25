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

// Phone classification: a coarse-pointer device whose SHORT side is
// under 800px. Using innerWidth alone misclassifies landscape phones
// (844x390) as desktop and gives them desktop budgets/tiers.
export function isPhoneLike({ width = 390, height = 844, coarse = true } = {}) {
  return Boolean(coarse) && Math.min(width, height) < 800;
}

// Device class for frame budgets (all-device audit 2026-12-24):
// phone (coarse, short side <800), tablet (coarse, short side
// 800-1024: iPad portrait/landscape -- previously got full desktop
// budgets, DPR 2 and the 5-function tile filter), desktop (fine
// pointer or large screen). Low-end mode overlays any class.
export function deviceClass({ width = 390, height = 844, coarse = true } = {}) {
  if (!coarse) return "desktop";
  const short = Math.min(width, height);
  if (short < 800) return "phone";
  if (short <= 1024) return "tablet";
  return "desktop";
}

// Per-class frame decoupling: sim tick / overlay redraw intervals.
// Desktop keeps display-rate redraw but ticks at 30Hz (tick cost at
// 10,000 citizens is the largest single frame item everywhere).
export const TICK_MS = { phone: 50, tablet: 34, desktop: 34 };
export const DRAW_MS = { phone: 34, tablet: 34, desktop: 0 };

// Hard per-frame marker caps by zoom band and device class.
// qualityLevel: 0 normal, 1 reduced, 2 low, 3 minimal.
export function markerBudget({ zoom = 11, width = 390, height, coarse, qualityLevel = 0, device } = {}) {
  const cls = device || (coarse === undefined
    ? (width < 800 ? "phone" : "desktop")
    : deviceClass({ width, height: height ?? width, coarse }));
  const phone = cls === "phone";
  const tablet = cls === "tablet";
  let agents;
  let vehicles;
  // Phone budgets cut again 2026-12-24 (round 3): iPhone 17 Safari
  // still lagged at 900/1400/1800 with a full-scene redraw every
  // rAF. Density cells / weighted selection keep the represented
  // population honest at these counts; desktop is unchanged.
  if (zoom < 12) { // territory: density cells, not individuals
    agents = phone ? 550 : tablet ? 1100 : 2200;
    vehicles = phone ? 420 : tablet ? 850 : 1600;
  } else if (zoom < 14) { // district
    agents = phone ? 850 : tablet ? 1700 : 3200;
    vehicles = phone ? 550 : tablet ? 1000 : 1800;
  } else { // street
    agents = phone ? 1100 : tablet ? 2200 : 4000;
    vehicles = phone ? 450 : tablet ? 800 : 1400;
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
export function dprCap({ devicePixelRatio = 1, qualityLevel = 0, lowEnd = false, phone = false, tablet = false } = {}) {
  // Phones cap lower: an iPhone at DPR 3 with a 1.5 cap still fills
  // 2.25x the pixels of CSS size every frame. Round 3: phone start
  // level (1) is DPR 1.0 -- the overlay is dots/sprites, DOM text
  // and tiles stay crisp, and fill cost drops ~36% vs 1.25.
  const caps = lowEnd ? [1.25, 1.1, 1, 1] : phone ? [1.25, 1, 1, 1] : tablet ? [1.5, 1.25, 1, 1] : [2, 1.5, 1.25, 1];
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
  if (room === 0) return priority;
  if (rest.length > room) {
    // Score once, then partition (quickselect) instead of a full
    // O(N log N) sort every frame: only the top `room` matter, their
    // internal order does not. Tie-break by id keeps it deterministic
    // and flicker-free between frames.
    const scored = rest.map((item) => ({
      item, score: weightOf(item) * (0.55 + hash01(item.id)),
    }));
    let lo = 0;
    let hi = scored.length - 1;
    const target = room - 1;
    while (lo < hi) {
      const pivot = scored[(lo + hi) >> 1];
      let i = lo;
      let j = hi;
      while (i <= j) {
        while (scored[i].score > pivot.score
          || (scored[i].score === pivot.score && scored[i].item.id < pivot.item.id)) i += 1;
        while (scored[j].score < pivot.score
          || (scored[j].score === pivot.score && scored[j].item.id > pivot.item.id)) j -= 1;
        if (i <= j) { [scored[i], scored[j]] = [scored[j], scored[i]]; i += 1; j -= 1; }
      }
      if (target <= j) hi = j;
      else if (target >= i) lo = i;
      else break;
    }
    return priority.concat(scored.slice(0, room).map((x) => x.item));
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
    // Degrade promptly on phones: below 45fps sustained ~1.2s steps
    // down (2s cooldown); recovery needs >55fps sustained 6s, so a
    // marginal device settles instead of oscillating.
    if (this.emaFps < 45) {
      this.highSince = null;
      if (this.lowSince === null) this.lowSince = now;
      if (now - this.lowSince >= 1200 && this.level < 3) {
        this.level += 1;
        this.changes += 1;
        this.lowSince = null;
        this.cooldownUntil = now + 2000;
      }
    } else if (this.emaFps > 55) {
      this.lowSince = null;
      if (this.highSince === null) this.highSince = now;
      if (now - this.highSince >= 6000 && this.level > 0) {
        this.level -= 1;
        this.changes += 1;
        this.highSince = null;
        this.cooldownUntil = now + 2000;
      }
    } else {
      this.lowSince = null;
      this.highSince = null;
    }
    return this.level;
  }
}

// Pinch/pan gesture mode (phones): while fingers are moving the map,
// a full scene redraw every rAF (scan + project ~13k citizens and
// vehicles, city-life glows, labels, heat raster) competes with
// Leaflet's own tile-pane transform and Safari drops frames -- the
// gesture itself feels laggy even though idle FPS is fine. During a
// gesture we redraw at ~30fps with ~1/3 marker budgets, stride-2
// candidate scans and decorative layers skipped; the first frame
// after gesture end is a full draw, so nothing stays degraded.
export const GESTURE_BUDGET_FACTOR = 0.35;
export const GESTURE_FRAME_MS = 33;
export function gestureBudget(budget) {
  return {
    agents: Math.max(80, Math.round(budget.agents * GESTURE_BUDGET_FACTOR)),
    vehicles: Math.max(60, Math.round(budget.vehicles * GESTURE_BUDGET_FACTOR)),
  };
}
export function gestureRedrawDue(lastDrawAt, now, gesturing) {
  if (!gesturing) return true;
  return now - (lastDrawAt || 0) >= GESTURE_FRAME_MS;
}

// Phone frame decoupling (round 3): the simulation tick and the
// overlay redraw do not need display rate. Citizens/vehicles move
// metres per second at 1x; a 20Hz tick with accumulated dt and a
// ~30fps redraw look the same and cost roughly a third / a half.
// Leaflet's own pan/zoom transform still runs at display rate, and
// during a gesture the overlay is frozen entirely (CSS transform).
export const PHONE_TICK_MS = 50;
export const PHONE_DRAW_MS = 34;
export function frameDue(lastAt, now, intervalMs) {
  return now - (lastAt || 0) >= intervalMs;
}

// Similarity transform (uniform scale + rotation + translation)
// mapping anchor points a0->a1 and b0->b1, as a CSS matrix(a,b,c,d,e,f)
// component set. Used to freeze the citizen/vehicle canvas during a
// phone pinch/pan: the frozen bitmap is transformed with the map by
// the compositor (no redraw, no projection) and repainted once on
// gesture end. Anchors are two lat/lngs captured at gesture start,
// re-projected each move event (two projections, not 13,000).
export function similarityTransform(a0, b0, a1, b1) {
  const vx = b0.x - a0.x; const vy = b0.y - a0.y;
  const wx = b1.x - a1.x; const wy = b1.y - a1.y;
  const denom = vx * vx + vy * vy;
  if (!denom) return { a: 1, b: 0, c: 0, d: 1, e: a1.x - a0.x, f: a1.y - a0.y };
  const a = (vx * wx + vy * wy) / denom;
  const b = (vx * wy - vy * wx) / denom;
  return {
    a, b, c: -b, d: a,
    e: a1.x - (a * a0.x - b * a0.y),
    f: a1.y - (b * a0.x + a * a0.y),
  };
}

// Global frame governor: tick, canvas draw, background citizen
// generation, household formation, deferred place merging, stats and
// live panels used to each own an independent slice budget. At
// 25,000 citizens those slices could still add up to a permanently
// saturated main thread -- the clock advanced in occasional frames
// while the map appeared frozen. One shared pressure level now
// shrinks every optional slice and stretches every repaint interval
// together, and known-heavy combinations (large target population +
// background spawn + fast-forward) start throttled before the first
// long frame instead of waiting for FPS collapse.
export function frameBudgets({
  pressure = 0, agents = 0, targetAgents = agents,
  speed = 1, background = false, device = "desktop",
} = {}) {
  const loadLevel = (targetAgents > 20000 ? 1 : 0)
    + (background && targetAgents > 20000 ? 1 : 0)
    + (speed >= 600 ? 1 : 0)
    + (speed >= 600 && background ? 1 : 0);
  const level = Math.max(0, Math.min(3, Math.max(pressure, loadLevel >= 3 ? 2 : loadLevel >= 2 ? 1 : 0)));
  const table = [
    { tickMs: device === "phone" ? 50 : 34, drawMs: DRAW_MS[device] || 0,
      tickBudgetMs: 10, vehicleBudgetMs: 5, planBudgetMs: 6,
      agentScanMax: 6000, vehicleScanMax: 3500,
      backgroundSliceMs: 6, backgroundPaceMs: targetAgents > 20000 ? 24 : 0,
      heatMs: 900, statsMs: 5000, decor: true },
    { tickMs: 40, drawMs: 34, tickBudgetMs: 8, vehicleBudgetMs: 4,
      planBudgetMs: 4, agentScanMax: 3500, vehicleScanMax: 2200,
      backgroundSliceMs: 4, backgroundPaceMs: 40,
      heatMs: 1800, statsMs: 5000, decor: false },
    { tickMs: 50, drawMs: 50, tickBudgetMs: 6, vehicleBudgetMs: 3,
      planBudgetMs: 3, agentScanMax: 2200, vehicleScanMax: 1400,
      backgroundSliceMs: 3, backgroundPaceMs: 64,
      heatMs: 3600, statsMs: 10000, decor: false },
    { tickMs: 67, drawMs: 100, tickBudgetMs: 4, vehicleBudgetMs: 2,
      planBudgetMs: 2, agentScanMax: 1200, vehicleScanMax: 800,
      backgroundSliceMs: 2, backgroundPaceMs: 100,
      heatMs: 7200, statsMs: 15000, decor: false },
  ];
  return { level, ...table[level] };
}

export class FrameGovernor {
  constructor() {
    this.pressure = 0;
    this.frameEmaMs = 16.7;
    this.workEmaMs = 4;
    this.badFrames = 0;
    this.goodFrames = 0;
  }

  // frameMs is the real rAF interval (never capped at 50ms: a 500ms
  // stall must register as a stall), workMs is main-thread time the
  // previous loop body actually consumed.
  sample(frameMs, workMs = 0) {
    if (Number.isFinite(frameMs) && frameMs > 0) {
      const capped = Math.min(1000, frameMs);
      this.frameEmaMs = this.frameEmaMs * 0.82 + capped * 0.18;
    }
    if (Number.isFinite(workMs) && workMs >= 0) {
      this.workEmaMs = this.workEmaMs * 0.82 + Math.min(1000, workMs) * 0.18;
    }
    const severe = this.frameEmaMs > 66 || this.workEmaMs > 24;
    const bad = this.frameEmaMs > 34 || this.workEmaMs > 14;
    const strained = this.frameEmaMs > 22 || this.workEmaMs > 10;
    if (severe || bad || strained) {
      this.badFrames += severe ? 3 : bad ? 2 : 1;
      this.goodFrames = 0;
      const wanted = severe ? 3 : bad ? 2 : 1;
      if (this.badFrames >= 3) {
        this.pressure = Math.max(this.pressure, wanted);
        this.badFrames = 0;
      }
    } else if (this.frameEmaMs < 19 && this.workEmaMs < 8) {
      this.goodFrames += 1;
      this.badFrames = 0;
      if (this.goodFrames >= 90 && this.pressure > 0) {
        this.pressure -= 1;
        this.goodFrames = 0;
      }
    } else {
      this.badFrames = 0;
      this.goodFrames = 0;
    }
    return this.pressure;
  }

  budgets(options = {}) {
    return frameBudgets({ ...options, pressure: this.pressure });
  }
}
