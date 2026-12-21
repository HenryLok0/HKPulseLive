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
  [[22.3160, 114.200], [22.3160, 114.212], [22.3265, 114.212], [22.3265, 114.200]],
  [[22.3155, 114.188], [22.3155, 114.199], [22.3245, 114.199], [22.3245, 114.188]],
  [[22.338, 114.078], [22.372, 114.078], [22.372, 114.098], [22.338, 114.100]],
  [[22.414, 114.216], [22.426, 114.228], [22.444, 114.236], [22.458, 114.228], [22.452, 114.218], [22.434, 114.208]],
  [[22.470, 113.900], [22.535, 113.900], [22.535, 113.935], [22.470, 113.935]],
];

const FORCE_LAND = [
  [[22.3040, 114.215], [22.3075, 114.221], [22.3255, 114.212], [22.3230, 114.207]],
  [[22.3270, 114.186], [22.3270, 114.210], [22.3385, 114.210], [22.3385, 114.186]],
  [[22.308, 113.900], [22.308, 113.945], [22.325, 113.945], [22.325, 113.900]],
  [[22.298, 114.148], [22.298, 114.168], [22.312, 114.168], [22.312, 114.148]],
  [[22.2868, 114.196], [22.2868, 114.214], [22.2922, 114.214], [22.2922, 114.196]],
  [[22.3120, 114.185], [22.3120, 114.196], [22.3262, 114.196], [22.3262, 114.185]],
  [[22.2868, 114.1918], [22.2868, 114.1954], [22.2894, 114.1954], [22.2894, 114.1918]],
  [[22.3358, 114.1242], [22.3358, 114.1278], [22.3390, 114.1278], [22.3390, 114.1242]],
  [[22.3138, 114.0434], [22.3138, 114.0470], [22.3170, 114.0470], [22.3170, 114.0434]],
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
    if (isLand(p.lat, p.lng)) return p;
  }
  return snapToLand(lat, lng);
}
