/* Land mask from Hong Kong district coastlines, with harbour and reclamation fixes. */

let FEATURES = [];
const landCache = new Map();

function geomBBox(geom) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  for (const poly of polys) {
    for (const [lng, lat] of poly[0]) {
      if (lng < minX) minX = lng;
      if (lat < minY) minY = lat;
      if (lng > maxX) maxX = lng;
      if (lat > maxY) maxY = lat;
    }
  }
  return { minX, minY, maxX, maxY };
}

const WATER = [
  [[22.2888, 114.148], [22.2936, 114.158], [22.2942, 114.188], [22.2924, 114.214], [22.2876, 114.214], [22.2858, 114.188], [22.2866, 114.158]],
  [[22.2944, 114.176], [22.2944, 114.190], [22.3012, 114.190], [22.3012, 114.176]],
  [[22.2980, 114.188], [22.2980, 114.214], [22.3120, 114.214], [22.3140, 114.204], [22.3080, 114.192], [22.3020, 114.188]],
  // Remaining Kowloon Bay / Kai Tak Approach Channel water after reclamation.
  [[22.3132, 114.2035], [22.3132, 114.2095], [22.3178, 114.2095], [22.3178, 114.2035]],
  [[22.3048, 114.1930], [22.3048, 114.2075], [22.3120, 114.2075], [22.3120, 114.1930]],
  [[22.338, 114.078], [22.372, 114.078], [22.372, 114.098], [22.338, 114.100]],
  [[22.414, 114.216], [22.426, 114.228], [22.444, 114.236], [22.458, 114.228], [22.452, 114.218], [22.434, 114.208]],
  [[22.470, 113.900], [22.535, 113.900], [22.535, 113.935], [22.470, 113.935]],
  // District polygons still cover these water bodies, so punch them out.
  [[22.3040, 114.1475], [22.3040, 114.1590], [22.3155, 114.1590], [22.3176, 114.1542], [22.3176, 114.1475]],
  [[22.3068, 114.2138], [22.3068, 114.2186], [22.3168, 114.2186], [22.3168, 114.2138]],
  [[22.3238, 114.1969], [22.3238, 114.1983], [22.3428, 114.1981], [22.3428, 114.1968]],
  [[22.2878, 114.2475], [22.2878, 114.2665], [22.2995, 114.2645], [22.3010, 114.2560], [22.2935, 114.2475]],
  [[22.1980, 114.120], [22.1980, 114.270], [22.2145, 114.270], [22.2145, 114.120]],
];

const FORCE_LAND = [
  [[22.3055, 114.2070], [22.3055, 114.2150], [22.3195, 114.2150], [22.3195, 114.2070]],
  [[22.3078, 114.2192], [22.3078, 114.2285], [22.3255, 114.2285], [22.3255, 114.2192]],
  [[22.3238, 114.1860], [22.3238, 114.1966], [22.3428, 114.1966], [22.3428, 114.1860]],
  [[22.3238, 114.1985], [22.3238, 114.2100], [22.3428, 114.2100], [22.3428, 114.1985]],
  [[22.308, 113.900], [22.308, 113.945], [22.325, 113.945], [22.325, 113.900]],
  [[22.298, 114.1605], [22.298, 114.178], [22.312, 114.178], [22.312, 114.1605]],
  [[22.2868, 114.196], [22.2868, 114.214], [22.2922, 114.214], [22.2922, 114.196]],
  [[22.3120, 114.185], [22.3120, 114.196], [22.3262, 114.196], [22.3262, 114.185]],
  [[22.2868, 114.1918], [22.2868, 114.1954], [22.2894, 114.1954], [22.2894, 114.1918]],
  [[22.3358, 114.1242], [22.3358, 114.1278], [22.3390, 114.1278], [22.3390, 114.1242]],
  [[22.3080, 114.0350], [22.3080, 114.0480], [22.3180, 114.0480], [22.3180, 114.0350]],
];

function inRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const hit = ((yi > lat) !== (yj > lat))
      && (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
    if (hit) inside = !inside;
  }
  return inside;
}

function inGeom(lng, lat, geom) {
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  for (const poly of polys) {
    if (!inRing(lng, lat, poly[0])) continue;
    let hole = false;
    for (let h = 1; h < poly.length; h += 1) {
      if (inRing(lng, lat, poly[h])) hole = true;
    }
    if (!hole) return true;
  }
  return false;
}

// Override polygons converted once to [lng, lat] rings with bboxes, instead
// of re-mapping the arrays on every single isLand() call.
function overrideRings(polys) {
  return polys.map((poly) => {
    const ring = poly.map(([plat, plng]) => [plng, plat]);
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    return { ring, minX, minY, maxX, maxY };
  });
}
const WATER_RINGS = overrideRings(WATER);
const FORCE_LAND_RINGS = overrideRings(FORCE_LAND);

function inOverride(lat, lng, rings) {
  for (const r of rings) {
    if (lng < r.minX || lng > r.maxX || lat < r.minY || lat > r.maxY) continue;
    if (inRing(lng, lat, r.ring)) return true;
  }
  return false;
}

// Rasterised land mask. Spawning thousands of citizens asks isLand() hundreds
// of thousands of times; ray-casting district polygons each time dominated
// loading. After loadLand() we rasterise the same polygons (plus the WATER /
// FORCE_LAND overrides, same precedence) into a ~27 m grid. A query whose
// 3x3 cell neighbourhood is uniform answers from the grid in O(1); anything
// near a coastline falls back to the exact polygon test, so shoreline
// placement accuracy is unchanged.
const GRID_CELL = 0.00025;
let landGrid = null;

function fillRing(grid, ring, value) {
  const { minLat, minLng, width, height, data } = grid;
  const rows = new Map();
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [x1, y1] = ring[j];
    const [x2, y2] = ring[i];
    if (y1 === y2) continue;
    const lo = Math.min(y1, y2);
    const hi = Math.max(y1, y2);
    // Rows whose centre latitude lies in [lo, hi), matching inRing().
    const r0 = Math.max(0, Math.ceil((lo - minLat) / GRID_CELL - 0.5));
    const r1 = Math.min(height - 1, Math.ceil((hi - minLat) / GRID_CELL - 0.5) - 1);
    for (let r = r0; r <= r1; r += 1) {
      const latC = minLat + (r + 0.5) * GRID_CELL;
      const x = x1 + ((latC - y1) * (x2 - x1)) / (y2 - y1);
      if (!rows.has(r)) rows.set(r, []);
      rows.get(r).push(x);
    }
  }
  for (const [r, xs] of rows) {
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k] - minLng) / GRID_CELL - 0.5));
      const c1 = Math.min(width - 1, Math.ceil((xs[k + 1] - minLng) / GRID_CELL - 0.5) - 1);
      for (let c = c0; c <= c1; c += 1) data[r * width + c] = value;
    }
  }
}

function buildLandGrid() {
  let minLat = Infinity; let minLng = Infinity; let maxLat = -Infinity; let maxLng = -Infinity;
  const grow = (b) => {
    if (b.minY < minLat) minLat = b.minY;
    if (b.minX < minLng) minLng = b.minX;
    if (b.maxY > maxLat) maxLat = b.maxY;
    if (b.maxX > maxLng) maxLng = b.maxX;
  };
  for (const f of FEATURES) grow(f._bbox);
  for (const r of WATER_RINGS) grow(r);
  for (const r of FORCE_LAND_RINGS) grow(r);
  minLat -= GRID_CELL; minLng -= GRID_CELL; maxLat += GRID_CELL; maxLng += GRID_CELL;
  const width = Math.ceil((maxLng - minLng) / GRID_CELL);
  const height = Math.ceil((maxLat - minLat) / GRID_CELL);
  const grid = { minLat, minLng, width, height, data: new Uint8Array(width * height) };
  for (const f of FEATURES) {
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) {
      fillRing(grid, poly[0], 1);
      for (let h = 1; h < poly.length; h += 1) fillRing(grid, poly[h], 0);
    }
  }
  // Same precedence as computeIsLand(): FORCE_LAND beats WATER beats districts.
  for (const r of WATER_RINGS) fillRing(grid, r.ring, 0);
  for (const r of FORCE_LAND_RINGS) fillRing(grid, r.ring, 1);
  return grid;
}

export async function loadLand() {
  const geo = await fetch("data/hk-districts.geojson?v=20261226n").then((r) => r.json());
  FEATURES = (geo.features || []).map((f) => ({ ...f, _bbox: geomBBox(f.geometry) }));
  landCache.clear();
  landGrid = FEATURES.length ? buildLandGrid() : null;
}

function computeIsLand(lat, lng) {
  if (inOverride(lat, lng, FORCE_LAND_RINGS)) return true;
  if (inOverride(lat, lng, WATER_RINGS)) return false;
  for (const f of FEATURES) {
    const b = f._bbox;
    if (lng < b.minX || lng > b.maxX || lat < b.minY || lat > b.maxY) continue;
    if (inGeom(lng, lat, f.geometry)) return true;
  }
  return false;
}

export function isLand(lat, lng) {
  if (landGrid) {
    const { minLat, minLng, width, height, data } = landGrid;
    const cx = Math.floor((lng - minLng) / GRID_CELL);
    const cy = Math.floor((lat - minLat) / GRID_CELL);
    if (cx < 0 || cy < 0 || cx >= width || cy >= height) return false;
    const value = data[cy * width + cx];
    let uniform = true;
    for (let dy = -1; dy <= 1 && uniform; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const nx = cx + dx;
        const ny = cy + dy;
        const nv = nx < 0 || ny < 0 || nx >= width || ny >= height ? 0 : data[ny * width + nx];
        if (nv !== value) { uniform = false; break; }
      }
    }
    if (uniform) return value === 1;
    // Near a coastline: exact polygon test below.
  }
  // 5-decimal precision (~1.1 m) avoids mis-classifying points that sit on a
  // coastline or polygon edge while still keeping the cache effective.
  const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  if (landCache.has(key)) return landCache.get(key);
  const value = computeIsLand(lat, lng);
  landCache.set(key, value);
  return value;
}

// Non-residential facilities where nobody should have a home pin.
// Circles (not polygons) so residential estates next door are never excluded.
const NO_HOME = [
  { lat: 22.3052, lng: 114.2273, r: 0.0035 }, // Sai Tso Wan landfill and recreation ground
  { lat: 22.3055, lng: 114.2287, r: 0.0022 }, // EMSD Sai Tso Wan vehicle pound
  { lat: 22.3405, lng: 114.1265, r: 0.0050 }, // Kwai Chung container terminals
  { lat: 22.3432, lng: 114.1050, r: 0.0016 }, // Tsing Yi oil depot
  { lat: 22.2965, lng: 114.2400, r: 0.0030 }, // Cha Kwo Ling / Lei Yue Mun quarry
  { lat: 22.2480, lng: 114.1680, r: 0.0028 }, // Wong Chuk Hang industrial estate core
  { lat: 22.2950, lng: 114.2070, r: 0.0018 }, // Kowloon Bay industrial core
  { lat: 22.3240, lng: 114.2100, r: 0.0022 }, // Ngau Tau Kok industrial core
  { lat: 22.4510, lng: 113.9860, r: 0.0045 }, // Tuen Mun landfill area
  { lat: 22.2900, lng: 113.9480, r: 0.0050 }, // Shek Kwu Chau / Soko Islands restricted
  { lat: 22.2610, lng: 114.1470, r: 0.0020 }, // Aberdeen reservoir / country park edge
  { lat: 22.3300, lng: 114.2000, r: 0.0018 }, // Ma Tau Wk animal management centre
  { lat: 22.3190, lng: 114.2100, r: 0.0020 }, // Kowloon Bay park depot
];

// Zones where a home pin would look wrong (hillside greenery, racecourse infield,
// country parks, cemeteries, reservoirs, quarries and remote islands).
// Kept tight so real streets and estates stay residential.
const NO_HOME_ZONES = [
  {
    // The Peak and upper Mid-Levels: everything above Robinson Road (~22.2760).
    poly: [
      [22.2650, 114.1400], [22.2650, 114.1700], [22.2760, 114.1740],
      [22.2810, 114.1620], [22.2800, 114.1430], [22.2740, 114.1340],
    ],
  },
  {
    // Bowen Road / Stubbs Road hillside above Wan Chai and Happy Valley.
    poly: [
      [22.2680, 114.1700], [22.2680, 114.1800], [22.2740, 114.1800],
      [22.2740, 114.1720], [22.2700, 114.1680],
    ],
  },
  {
    // Jardine's Lookout ridge above Tai Hang (recreational hillside).
    // Southern boundary stays below Blue Pool Road so the residential street is free.
    poly: [
      [22.2720, 114.1960], [22.2720, 114.2040], [22.2800, 114.2040],
      [22.2800, 114.1940], [22.2760, 114.1900],
    ],
  },
  {
    // Mount Nicholson / Cameron ridge behind Happy Valley.
    poly: [
      [22.2620, 114.1800], [22.2620, 114.1960], [22.2680, 114.2000],
      [22.2720, 114.1940], [22.2720, 114.1840], [22.2660, 114.1800],
    ],
  },
  {
    // Racecourse infield only (streets around the track stay residential).
    poly: [
      [22.2730, 114.1815], [22.2730, 114.1875], [22.2750, 114.1875], [22.2750, 114.1815],
    ],
  },
  {
    // Cameron ridge / Wong Nai Chung Gap (金馬倫山、黃泥涌峽).
    poly: [
      [22.2540, 114.1760], [22.2540, 114.1960], [22.2660, 114.2000],
      [22.2720, 114.1940], [22.2720, 114.1840], [22.2660, 114.1760],
    ],
  },
  {
    // Mount Nicholson ridge above Happy Valley (聶歌信山).
    poly: [
      [22.2660, 114.1990], [22.2660, 114.2100], [22.2770, 114.2100],
      [22.2770, 114.2000], [22.2720, 114.1990],
    ],
  },
  {
    // Tai Tam / Repulse Bay hillside and Shek O country park fringe.
    poly: [
      [22.2300, 114.1900], [22.2300, 114.2300], [22.2600, 114.2300],
      [22.2600, 114.1900],
    ],
  },
  {
    // Stanley peninsula cemetery / country park tip.
    poly: [
      [22.2100, 114.2100], [22.2100, 114.2250], [22.2250, 114.2250],
      [22.2250, 114.2100],
    ],
  },
  {
    // Violet Hill / Tai Tam reservoir ridges above Chai Wan / Siu Sai Wan.
    poly: [
      [22.2400, 114.2100], [22.2400, 114.2400], [22.2650, 114.2400],
      [22.2650, 114.2100],
    ],
  },
  {
    // Dragon's Back / Shek O country park.
    poly: [
      [22.2200, 114.2250], [22.2200, 114.2500], [22.2450, 114.2500],
      [22.2450, 114.2250],
    ],
  },
  {
    // Lion Rock / Beacon Hill ridge (沙田坳至九龍水塘).
    poly: [
      [22.3350, 114.1600], [22.3350, 114.2000], [22.3600, 114.2000],
      [22.3600, 114.1600],
    ],
  },
  {
    // Fei Ngo Shan / Kowloon Peak ridge above Sai Kung / Tseung Kwan O.
    poly: [
      [22.3100, 114.2100], [22.3100, 114.2600], [22.3400, 114.2600],
      [22.3400, 114.2100],
    ],
  },
  {
    // Tai Mo Shan / Kwun Yam Shan upper slopes.
    poly: [
      [22.3800, 114.0800], [22.3800, 114.1300], [22.4200, 114.1300],
      [22.4200, 114.0800],
    ],
  },
  {
    // Pat Sin Leng / Plover Cove reservoir hills.
    poly: [
      [22.4500, 114.1500], [22.4500, 114.2200], [22.5100, 114.2200],
      [22.5100, 114.1500],
    ],
  },
  {
    // High Junk Peak / Clear Water Bay country park.
    poly: [
      [22.2500, 114.2600], [22.2500, 114.3000], [22.2900, 114.3000],
      [22.2900, 114.2600],
    ],
  },
  {
    // Lantau Peak / Ngong Ping / Tian Tan Buddha high country.
    poly: [
      [22.2400, 113.8800], [22.2400, 113.9500], [22.3000, 113.9500],
      [22.3000, 113.8800],
    ],
  },
  {
    // Castle Peak / Tuen Mun high ground and landfill approaches.
    poly: [
      [22.3700, 113.9300], [22.3700, 113.9900], [22.4200, 113.9900],
      [22.4200, 113.9300],
    ],
  },
  {
    // Lok Ma Chau / Mai Po marshes and border restricted area.
    poly: [
      [22.4800, 114.0200], [22.4800, 114.0800], [22.5200, 114.0800],
      [22.5200, 114.0200],
    ],
  },
  {
    // Tolo Harbour wetlands / Wu Kai Sha fringe.
    poly: [
      [22.4100, 114.1800], [22.4100, 114.2300], [22.4400, 114.2300],
      [22.4400, 114.1800],
    ],
  },
  {
    // Sha Tin racecourse infield and low-rise paddock.
    poly: [
      [22.4000, 114.2000], [22.4000, 114.2150], [22.4100, 114.2150],
      [22.4100, 114.2000],
    ],
  },
];

// Pre-swapped rings + bboxes so isResidential() does not rebuild arrays or
// ray-cast every zone for every candidate home pin.
for (const z of NO_HOME_ZONES) {
  const [r] = overrideRings([z.poly]);
  z.ring = r.ring;
  z.minX = r.minX; z.minY = r.minY; z.maxX = r.maxX; z.maxY = r.maxY;
}

function computeIsResidential(lat, lng) {
  for (const z of NO_HOME) {
    if (Math.hypot(lat - z.lat, lng - z.lng) < z.r) return false;
  }
  for (const z of NO_HOME_ZONES) {
    if (lng < z.minX || lng > z.maxX || lat < z.minY || lat > z.maxY) continue;
    if (inRing(lng, lat, z.ring)) return false;
  }
  return true;
}

// Rasterised residential mask, same trick as the land grid: spawning
// 10,000 citizens asks isResidential() hundreds of thousands of times and
// ray-casting every no-home zone each time dominated loading. Uniform
// 3x3 neighbourhoods answer O(1); zone edges fall back to the exact test.
let residentialGrid = null;
function buildResidentialGrid() {
  const minLat = 22.13; const minLng = 113.81;
  const width = Math.ceil((114.47 - minLng) / GRID_CELL);
  const height = Math.ceil((22.58 - minLat) / GRID_CELL);
  const data = new Uint8Array(width * height).fill(1);
  const grid = { minLat, minLng, width, height, data };
  for (const z of NO_HOME_ZONES) fillRing(grid, z.ring, 0);
  for (const z of NO_HOME) {
    const rCells = Math.ceil(z.r / GRID_CELL);
    const cx = Math.floor((z.lng - minLng) / GRID_CELL);
    const cy = Math.floor((z.lat - minLat) / GRID_CELL);
    for (let dy = -rCells; dy <= rCells; dy += 1) {
      for (let dx = -rCells; dx <= rCells; dx += 1) {
        const x = cx + dx; const y = cy + dy;
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const plat = minLat + (y + 0.5) * GRID_CELL;
        const plng = minLng + (x + 0.5) * GRID_CELL;
        if (Math.hypot(plat - z.lat, plng - z.lng) < z.r) data[y * width + x] = 0;
      }
    }
  }
  return grid;
}

export function isResidential(lat, lng) {
  if (!residentialGrid) residentialGrid = buildResidentialGrid();
  const { minLat, minLng, width, height, data } = residentialGrid;
  const cx = Math.floor((lng - minLng) / GRID_CELL);
  const cy = Math.floor((lat - minLat) / GRID_CELL);
  if (cx < 0 || cy < 0 || cx >= width || cy >= height) return computeIsResidential(lat, lng);
  const value = data[cy * width + cx];
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const nx = cx + dx; const ny = cy + dy;
      const nv = nx < 0 || ny < 0 || nx >= width || ny >= height ? 1 : data[ny * width + nx];
      if (nv !== value) return computeIsResidential(lat, lng);
    }
  }
  return value === 1;
}

// A point is suitable for sleeping/home only when it is both land and residential.
export function isSleepOk(lat, lng) {
  return isLand(lat, lng) && isResidential(lat, lng);
}

// A point is suitable for daytime activity when it is land and not inside a
// hard no-go facility (landfill, quarry, depot). Hillsides and parks are
// acceptable for leisure, just not for home pins.
export function isActivityOk(lat, lng) {
  if (!isLand(lat, lng)) return false;
  for (const z of NO_HOME) {
    if (Math.hypot(lat - z.lat, lng - z.lng) < z.r * 0.85) return false;
  }
  return true;
}

export function snapToLand(lat, lng) {
  return snapToSuitable(lat, lng, isLand);
}

export function snapToSuitable(lat, lng, predicate) {
  if (predicate(lat, lng)) return { lat, lng };
  for (let r = 0.0006; r <= 0.05; r += 0.0006) {
    for (let a = 0; a < 20; a += 1) {
      const ang = (a / 20) * Math.PI * 2;
      const nlat = lat + Math.sin(ang) * r;
      const nlng = lng + Math.cos(ang) * r * 1.15;
      if (predicate(nlat, nlng)) return { lat: nlat, lng: nlng };
    }
  }
  return { lat: 22.3193, lng: 114.1694 };
}

export function landPoint(rand, lat, lng, spread = 0.012) {
  return safePoint(rand, lat, lng, spread, isResidential);
}

export function safePoint(rand, lat, lng, spread = 0.012, predicate = isActivityOk) {
  // Try random offsets with a gradually shrinking spread, then fall back to a
  // deterministic snap so the result is always valid.
  for (let i = 0; i < 32; i += 1) {
    const s = spread * (1 - i / 40);
    const p = {
      lat: lat + (rand() - 0.5) * s,
      lng: lng + (rand() - 0.5) * s * 1.2,
    };
    if (predicate(p.lat, p.lng)) return p;
  }
  return snapToSuitable(lat, lng, predicate);
}
