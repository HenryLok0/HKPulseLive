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

function inPolyLatLng(lat, lng, poly) {
  const ring = poly.map(([plat, plng]) => [plng, plat]);
  return inRing(lng, lat, ring);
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

export async function loadLand() {
  const geo = await fetch("data/hk-districts.geojson").then((r) => r.json());
  FEATURES = (geo.features || []).map((f) => ({ ...f, _bbox: geomBBox(f.geometry) }));
  landCache.clear();
}

function computeIsLand(lat, lng) {
  if (FORCE_LAND.some((poly) => inPolyLatLng(lat, lng, poly))) return true;
  if (WATER.some((poly) => inPolyLatLng(lat, lng, poly))) return false;
  for (const f of FEATURES) {
    const b = f._bbox;
    if (lng < b.minX || lng > b.maxX || lat < b.minY || lat > b.maxY) continue;
    if (inGeom(lng, lat, f.geometry)) return true;
  }
  return false;
}

export function isLand(lat, lng) {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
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
];

export function isResidential(lat, lng) {
  for (const z of NO_HOME) {
    if (Math.hypot(lat - z.lat, lng - z.lng) < z.r) return false;
  }
  for (const z of NO_HOME_ZONES) {
    if (inPolyLatLng(lat, lng, z.poly)) return false;
  }
  return true;
}

// Zones where a home pin would look wrong (hillside greenery, racecourse infield).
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
    // Bowen Road / Stubbs Road hillside above Wan Chai.
    poly: [
      [22.2680, 114.1700], [22.2680, 114.1800], [22.2740, 114.1800],
      [22.2740, 114.1720], [22.2700, 114.1680],
    ],
  },
  {
    // Jardine's Lookout ridge above Tai Hang (recreational hillside).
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
];

export function snapToLand(lat, lng) {
  if (isLand(lat, lng)) return { lat, lng };
  for (let r = 0.0006; r <= 0.05; r += 0.0006) {
    for (let a = 0; a < 20; a += 1) {
      const ang = (a / 20) * Math.PI * 2;
      const nlat = lat + Math.sin(ang) * r;
      const nlng = lng + Math.cos(ang) * r * 1.15;
      if (isLand(nlat, nlng)) return { lat: nlat, lng: nlng };
    }
  }
  return { lat: 22.3193, lng: 114.1694 };
}

export function landPoint(rand, lat, lng, spread = 0.012) {
  for (let i = 0; i < 14; i += 1) {
    const p = {
      lat: lat + (rand() - 0.5) * spread,
      lng: lng + (rand() - 0.5) * spread * 1.2,
    };
    if (isLand(p.lat, p.lng) && isResidential(p.lat, p.lng)) return p;
  }
  return snapToLand(lat, lng);
}
