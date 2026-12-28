/* Agent-based city simulation. Each particle is a fictional resident, not a real person. */

import {
  ACTIVITIES, AGENT_COUNT_DESKTOP, AGENT_COUNT_MOBILE, DISTRICTS, FERRY_ROUTES,
  FERRY_TERMINALS, BUS_ROUTES, MINIBUS_ROUTES, LRT_LINES, LRT_STOPS,
  CAPACITY_BY_TYPE, CAPACITY_DEFINITION, HEADWAY_MINS, OPERATOR_COLORS, REAL_VEHICLE_CAPACITY, SPEED_KMH, TAXI_STANDS, TERMINI, VEHICLE_CAPACITY,
  HK_POPULATION,
  HOLIDAYS, JOB_SITES, POIS, ROLES, STATION_LIST, STATIONS, UNIVERSITIES, WORKPLACES,
  ATTRACTIONS, EVENT_VENUES, JOB_TITLES_BY_ROLE, MTR_LINES, mtrLineName, TOURIST_MARKETS, WORKPLACE_TYPES, incomeForCitizen, jobTitleById, mtrPaths, operatorLabel, walkToStopLabel,
} from "./data.js?v=20261228a";
import {
  isActivityOk, isLand, isSleepOk, safePoint, snapToSuitable,
} from "./land.js?v=20261228a";
import { distanceToRoad, nearestEdgeFlags, routeOnRoads, setRouteRetryCap, snapToRoad } from "./roads.js?v=20261228a";
import {
  HOME_TYPES, registry as openRegistry, pickPlace, placeById, planTransit,
  isCompatible, isSpecialPlace, placeOpenAt, typesForActivity,
} from "./opendata.js?v=20261228a";
import {
  announcements, dawnLogistics, examSeason, festivalOn, habitsFor,
  hikingFlow, marketDiscountHour, racingDay, rainstormResponse,
  typhoonPrep, walkSpeedFactor,
} from "./details.js?v=20261228a";
import {
  HOUSEHOLD_MODEL, assignHouseholdNames, helperName, pickGivenName,
  pickSurname, relationBetween,
} from "./household.js?v=20261228a";

function mulberry32(seed) {
  return function rand() {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickWeighted(rand, items, weightKey = "weight") {
  const total = items.reduce((s, it) => s + (it[weightKey] ?? it.pop ?? 1), 0);
  let n = rand() * total;
  for (const it of items) {
    n -= it[weightKey] ?? it.pop ?? 1;
    if (n <= 0) return it;
  }
  return items[items.length - 1];
}

function jitter(rand, lat, lng, spread = 0.012) {
  return { lat: lat + (rand() - 0.5) * spread, lng: lng + (rand() - 0.5) * spread * 1.2 };
}

function dist2(a, b) {
  const dlat = a.lat - b.lat;
  const dlng = a.lng - b.lng;
  return dlat * dlat + dlng * dlng;
}

const VEHICLE_ACCEL = { mtr: 3.2, lrt: 2.6, bus: 4.5, minibus: 5.5, ferry: 0.8 };
const ROAD_KINDS = new Set(["car", "taxi", "goods", "bus", "minibus", "fire", "police", "ambulance"]);
const SURFACE_CHECK_KINDS = new Set(["bus", "minibus", "taxi", "car", "goods", "tram", "fire", "police", "ambulance"]);
const DWELL_FACTOR = { bus: 0.72, minibus: 0.8, mtr: 0.62, lrt: 0.75, ferry: 0.9, tram: 0.8 };
const ARRIVE_DEG = 0.0022;

// --- Real-world geometry helpers (km, km/h everywhere) ---
export function kmBetween(a, b) {
  const dlat = (a.lat - b.lat) * 111;
  const dlng = (a.lng - b.lng) * 111 * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  return Math.hypot(dlat, dlng);
}
function pathCumKm(path) {
  const cum = [0];
  for (let i = 1; i < path.length; i += 1) cum.push(cum[i - 1] + kmBetween(path[i - 1], path[i]));
  return cum;
}
// First stop beyond a distance (stops are sorted by distKm).
// Binary search: advance/sync ran a linear stops.find per vehicle
// per tick over ~1,600 advancing vehicles.
function nextStopAfter(stops, distKm) {
  let lo = 0;
  let hi = stops.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (stops[mid].distKm > distKm) hi = mid;
    else lo = mid + 1;
  }
  return stops[lo] || null;
}

export function pointAtKm(path, cum, km, out) {
  const o = out || {};
  if (!path.length) { o.lat = 0; o.lng = 0; return o; }
  if (path.length === 1) { o.lat = path[0].lat; o.lng = path[0].lng; o.segKm = 0; o.flags = path[0].flags || 0; o.underground = false; o.heading = 0; return o; }
  const total = cum[cum.length - 1];
  const d = Math.max(0, Math.min(total, km));
  let lo = 1;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < d) lo = mid + 1; else hi = mid;
  }
  const i = Math.max(1, lo);
  const seg = cum[i] - cum[i - 1] || 1e-9;
  const k = (d - cum[i - 1]) / seg;
  // Segment classification: road-graph points carry edge flags
  // (8 tunnel, 16 bridge); rail points carry an explicit underground
  // marker per station-to-station segment. OR-ing endpoint flags is
  // required: junction points are duplicated per edge, and reversing
  // a path at the terminus (flipService) re-pairs each point with the
  // neighbouring edge, so AND-ing stripped tunnel/bridge flags from
  // every reversed segment and cross-harbour buses rendered on the
  // sea. OR hides only the short portal approach segment extra.
  const fa = path[i - 1].flags; const fb = path[i].flags;
  const flags = (fa || 0) | (fb || 0);
  o.lat = path[i - 1].lat + (path[i].lat - path[i - 1].lat) * k;
  o.lng = path[i - 1].lng + (path[i].lng - path[i - 1].lng) * k;
  o.segKm = seg;
  o.flags = flags;
  o.underground = !!(flags & 8) || !!(path[i].underground || path[i - 1].underground);
  o.heading = Math.atan2(path[i].lng - path[i - 1].lng, path[i].lat - path[i - 1].lat);
  return o;
}

// Which MTR station-to-station segments run underground. Road tunnels
// come from OSM tunnel=yes flags in the road graph; rail geometry is
// station-to-station, so underground sections are classified by line
// with the real elevated/surface exceptions named. Trains on bridges
// (Airport Express / Tung Chung Line harbour bridges) stay visible.
const RAIL_UNDERGROUND_LINES = new Set(["ISL", "TWL", "KTL", "TKL"]);
const RAIL_SURFACE_SEGMENTS = new Set([
  "柴灣|杏花邨", // Island Line east end is elevated
  "荃灣|大窩口", "大窩口|葵興", "葵興|葵芳", "葵芳|茘景", // Tsuen Wan Line viaduct
  "藍田|觀塘", "觀塘|牛頭角", "牛頭角|九龍灣", // Kwun Tong Line elevated
]);
const RAIL_UNDERGROUND_SEGMENTS = new Set([
  // South Island Line: elevated Ocean Park-Wong Chuk Hang only
  "金鐘|海洋公園", "黃竹坑|利東", "利東|海怡半島",
  // East Rail: Beacon Hill tunnel + harbour crossing to Admiralty
  "大圍|九龍塘", "紅磡|會展", "會展|金鐘",
  // Tuen Ma Line: Tai Lam tunnel through to Diamond Hill
  "元朗|錦上路", "錦上路|荃灣西", "荃灣西|美孚", "美孚|南昌", "南昌|柯士甸",
  "柯士甸|尖東", "尖東|紅磡", "紅磡|何文田", "何文田|土瓜灣", "土瓜灣|宋皇臺",
  "宋皇臺|啟德", "啟德|鑽石山", "鑽石山|顯徑",
  // Tung Chung / Airport Express: urban tunnel section only; the
  // Tsing Ma / Kap Shui Mun bridges stay visible
  "香港|九龍", "九龍|奧運", "奧運|南昌", "南昌|茘景",
]);
export function railSegmentUnderground(lineCode, fromName, toName) {
  const key = `${fromName}|${toName}`;
  const rev = `${toName}|${fromName}`;
  if (RAIL_SURFACE_SEGMENTS.has(key) || RAIL_SURFACE_SEGMENTS.has(rev)) return false;
  if (RAIL_UNDERGROUND_SEGMENTS.has(key) || RAIL_UNDERGROUND_SEGMENTS.has(rev)) return true;
  return RAIL_UNDERGROUND_LINES.has(lineCode);
}

// Ferry fairway path on water: A* over a coarse grid using the land
// mask; piers may sit on the shoreline. Direct line only when it is
// already entirely water (genuinely straight fairway segment).
export function waterPath(a, b) {
  const crossesLand = [0.15,0.3,0.45,0.6,0.75,0.9].some((t) =>
    isLand(a.lat + (b.lat-a.lat)*t, a.lng + (b.lng-a.lng)*t));
  if (!crossesLand) {
    return [0,0.25,0.5,0.75,1].map((t) => ({ lat: a.lat+(b.lat-a.lat)*t, lng: a.lng+(b.lng-a.lng)*t }));
  }
  const step = 0.008;
  const start = [Math.round(a.lat/step), Math.round(a.lng/step)];
  const goal = [Math.round(b.lat/step), Math.round(b.lng/step)];
  const open = [[0, start]];
  const came = new Map([[`${start[0]},${start[1]}`, null]]);
  const gScore = new Map([[`${start[0]},${start[1]}`, 0]]);
  let found = null; let guard = 0;
  while (open.length && guard < 20000) {
    guard += 1;
    open.sort((x,y) => x[0]-y[0]);
    const [, cur] = open.shift();
    if (cur[0] === goal[0] && cur[1] === goal[1]) { found = cur; break; }
    for (const [di,dj] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) {
      const nb = [cur[0]+di, cur[1]+dj];
      const isGoal = nb[0]===goal[0] && nb[1]===goal[1];
      if (!isGoal && isLand(nb[0]*step, nb[1]*step)) continue;
      const k = `${nb[0]},${nb[1]}`;
      const g = (gScore.get(`${cur[0]},${cur[1]}`) || 0) + Math.hypot(di,dj);
      if (g < (gScore.get(k) ?? Infinity)) {
        gScore.set(k,g);
        came.set(k, cur);
        open.push([g + Math.hypot(nb[0]-goal[0], nb[1]-goal[1]), nb]);
      }
    }
  }
  if (!found) return [a, b];
  const cells = [];
  let cur = found;
  while (cur) { cells.push(cur); cur = came.get(`${cur[0]},${cur[1]}`); }
  cells.reverse();
  return [{lat:a.lat,lng:a.lng}, ...cells.slice(1,-1).map(([i,j]) => ({lat:i*step,lng:j*step})), {lat:b.lat,lng:b.lng}];
}

function nearestDistrict(lat, lng) {
  let best = DISTRICTS[0];
  let bestD = Infinity;
  for (const d of DISTRICTS) {
    const dist = (d.lat - lat) ** 2 + (d.lng - lng) ** 2;
    if (dist < bestD) {
      bestD = dist;
      best = d;
    }
  }
  return best;
}

function nearestStation(point) {
  let best = STATION_LIST[0];
  let bestD = Infinity;
  for (const st of STATION_LIST) {
    const d = dist2(point, st);
    if (d < bestD) {
      bestD = d;
      best = st;
    }
  }
  return best;
}

let MTR_GRAPH = null;

function mtrGraph() {
  if (MTR_GRAPH) return MTR_GRAPH;
  const adj = new Map();
  const link = (a, b) => {
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a).add(b);
  };
  for (const line of Object.values(MTR_LINES)) {
    for (const stations of mtrPaths(line)) {
      for (let i = 0; i < stations.length - 1; i += 1) {
        const a = stations[i];
        const b = stations[i + 1];
        if (!STATIONS[a] || !STATIONS[b]) continue;
        link(a, b);
        link(b, a);
      }
    }
  }
  // Same-complex interchanges that use different station ids, e.g. TST / ETS.
  const ids = Object.keys(STATIONS);
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const a = STATIONS[ids[i]];
      const b = STATIONS[ids[j]];
      if (Math.hypot(a.lat - b.lat, a.lng - b.lng) > 0.0045) continue;
      link(ids[i], ids[j]);
      link(ids[j], ids[i]);
    }
  }
  MTR_GRAPH = adj;
  return adj;
}

function mtrRoute(fromId, toId) {
  const adj = mtrGraph();
  if (!adj.has(fromId) || !adj.has(toId)) return null;
  const queue = [fromId];
  const prev = new Map([[fromId, null]]);
  while (queue.length) {
    const cur = queue.shift();
    if (cur === toId) break;
    for (const next of adj.get(cur) || []) {
      if (prev.has(next)) continue;
      prev.set(next, cur);
      queue.push(next);
    }
  }
  if (!prev.has(toId)) return null;
  const ids = [];
  for (let cur = toId; cur; cur = prev.get(cur)) ids.push(cur);
  return ids.reverse();
}

function crossesWater(from, to) {
  for (let t = 0.2; t <= 0.8; t += 0.2) {
    const lat = from.lat + (to.lat - from.lat) * t;
    const lng = from.lng + (to.lng - from.lng) * t;
    if (!isLand(lat, lng)) return true;
  }
  return false;
}

export function hkNow() {
  return new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Hong_Kong" }));
}

export function ymd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isRestDay(date, world) {
  const day = date.getDay();
  return day === 0 || day === 6 || HOLIDAYS.has(ymd(date)) || world.holiday;
}

function hourFloat(date) {
  return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
}

function roleById(id) {
  return ROLES.find((r) => r.id === id);
}

function scheduleOf(agent) {
  // Specific job title schedule wins (night nurse, early market
  // vendor, shift police) over the parent role schedule.
  return agent.jobSchedule || roleById(agent.role)?.schedule || agent.role;
}

function pickAge(rand, role) {
  const min = role.ageMin ?? 18;
  const max = role.ageMax ?? 63;
  return min + Math.floor(rand() * (max - min + 1));
}

export class PulseEngine {
  constructor(options = {}) {
    this.options = options;
    // Seed: shareable links pass options.seed for a deterministic
    // population; otherwise a fresh seed per page load.
    this.seedValue = Number.isFinite(options.seed)
      ? (options.seed >>> 0)
      : ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
    this.rand = mulberry32(this.seedValue);
    this.seed = (this.seedValue % 6283) / 1000;
    this.agents = [];
    this.simTime = hkNow();
    this.speed = 1;
    this.paused = false;
    this.world = {
      typhoon: 0,
      rainstorm: 0,
      rainMax: 0,
      cold: false,
      hot: false,
      mtrDelay: false,
      jam: false,
      delayedLines: [],
      mtrDelayMins: 15,
      concertCrowd: 50000,
      rainIntensity: 0,
      holiday: false,
      funEvent: null,
      funEvents: [],
      liveEvent: null,
      liveWarnings: [],
      scenario: null,
      suspendedLines: [],
      closedTunnels: [],
    };
    this.filter = null;
    // Phone performance mode (app sets it; tests/desktop leave it
    // off): coarser time-slicing of citizens/vehicles and a smaller
    // per-tick replan budget. Same simulation, less work per frame.
    this.mobilePerf = Boolean(options.mobilePerf);
    this.firstBatchSize = options.firstBatch || null;
    if (this.mobilePerf) setRouteRetryCap(30000);
    this.jobFilter = null; // occupation-group id or job-title id
    this.vehicles = [];
    this.vehicleMap = new Map();
    this.serviceVehicles = new Map();
    this.vehicleSeq = 1;
    this.quality = 1;
    this.scale = 1;
    this.planCursor = 0;
    this.targetAgentCount = options.agentCount || 0;
    this.framePressure = 0;
    this._vehicleCursor = 0;
    this._intentDay = null;
    // The loading screen can defer spawning and drive spawnChunked() so the
    // progress bar paints between batches instead of freezing on one
    // long synchronous constructor call.
    if (!options.deferSpawn) this.spawn();
  }

  setFramePressure(level) {
    this.framePressure = Math.max(0, Math.min(3, Math.floor(level) || 0));
  }

  spawnCount() {
    if (this.options?.agentCount) {
      this.scale = HK_POPULATION / this.options.agentCount;
      this.targetAgentCount = this.options.agentCount;
      return this.options.agentCount;
    }
    const mobile = window.innerWidth < 800;
    // Low-end devices get a smaller population so animation stays smooth.
    const cores = navigator.hardwareConcurrency || 4;
    const lowPower = cores <= 4 || (navigator.deviceMemory && navigator.deviceMemory <= 4);
    let count = mobile ? AGENT_COUNT_MOBILE : AGENT_COUNT_DESKTOP;
    if (lowPower) count = Math.round(count * (mobile ? 0.6 : 0.55));
    this.scale = HK_POPULATION / count;
    this.targetAgentCount = count;
    return count;
  }

  createAgent(i) {
    const role = pickWeighted(this.rand, ROLES);
    // Specific job title within the employed role (weights sum to 100
    // per role, so parent role shares are unchanged). Students,
    // retirees, helpers, carers and tourists keep their role label.
    const job = JOB_TITLES_BY_ROLE[role.id]
      ? pickWeighted(this.rand, JOB_TITLES_BY_ROLE[role.id]) : null;
    const district = pickWeighted(this.rand, DISTRICTS, "pop");
    const female = this.rand() < (job?.female ?? role.female ?? 0.51);
    const hood = district.homes[Math.floor(this.rand() * district.homes.length)];
    // Home from the generated all-Hong-Kong places registry (public estates,
    // HOS courts, private estates, residential buildings, village houses),
    // capacity-weighted near the sampled district. Curated fallback only
    // when open data failed to load.
    // District-wide capacity-weighted home sampling: near-centre picks
    // clustered every district's homes around its centre point and
    // emptied peripheries (Chai Wan zero homes at 22:28).
    const homePlace = openRegistry.places.length
      ? pickPlace(HOME_TYPES.filter((t) => t !== "hotel"), { roll: this.rand(), district: district.name, districtWide: true })
      : null;
    const home = homePlace ? { lat: homePlace.lat, lng: homePlace.lng } : this.pickHome(hood);
    const homeName = homePlace?.name || hood.name;
    const age = pickAge(this.rand, job ? { ageMin: Math.max(role.ageMin ?? 18, job.ageMin), ageMax: Math.max(job.ageMin, Math.min(role.ageMax ?? 63, job.ageMax)) } : role);
    let wealth = ["low", "mid", "high"][Math.floor(this.rand() * 3)];
    if (["finance", "civil"].includes(role.id) && this.rand() < 0.42) wealth = "high";
    if (["cleaning", "helper", "catering", "security"].includes(role.id) && this.rand() < 0.48) wealth = "low";
    const workPlace = this.pickWorkPlace(role, home, job);
    const workBase = workPlace || this.pickWorkplace(role, district, hood, job);
    const workPos = workPlace ? { lat: workPlace.lat, lng: workPlace.lng }
      : safePoint(this.rand, workBase.lat, workBase.lng, 0.004, isActivityOk);
    const work = { name: workBase.name, lat: workPos.lat, lng: workPos.lng };
    const marital = this.pickMarital(age, role);
    // Typed place anchors near the home estate: shopping happens at the
    // mall anchor, market trips at the market anchor, exercise at the park
    // anchor -- never at a fresh random point that could be sea or hillside.
    const mallPlace = openRegistry.places.length ? pickPlace(["mall"], { near: home, radiusKm: 3, roll: this.rand() }) : null;
    const marketPlace = openRegistry.places.length ? pickPlace(["market", "supermarket"], { near: home, radiusKm: 2, roll: this.rand() }) : null;
    const parkPlace = openRegistry.places.length ? pickPlace(["park", "playground", "sports"], { near: home, radiusKm: 2, roll: this.rand() }) : null;
    const mallPos = mallPlace ? { lat: mallPlace.lat, lng: mallPlace.lng } : this.anchorNear(hood, 0.005);
    const marketPos = marketPlace ? { lat: marketPlace.lat, lng: marketPlace.lng } : this.anchorNear(hood, 0.004);
    const parkPos = parkPlace ? { lat: parkPlace.lat, lng: parkPlace.lng } : this.anchorNear(hood, 0.006);
    // Provisional name only: formHouseholds() renames everyone from
    // their family structure (father's surname for children, mother
    // keeps her maiden surname, helper origin-country name, flatmates
    // unrelated). Helpers already carry an origin name here so they
    // are never shown with a Chinese family surname.
    const provisional = role.id === "helper"
      ? helperName(this.rand, female)
      : (() => {
        const surname = pickSurname(this.rand);
        const givenName = pickGivenName(this.rand, female, age);
        return { name: `${surname}${givenName}`, surname, givenName, origin: null };
      })();
    const agent = {
      id: i + 1,
      name: provisional.name,
      surname: provisional.surname,
      givenName: provisional.givenName,
      helperOrigin: provisional.origin,
      surnameSource: null,
      halfSibling: false,
      gender: female ? "女" : "男",
      age,
      role: role.id,
      roleLabel: role.label,
      jobTitle: job?.id || null,
      jobLabel: job?.label || role.label,
      jobLabelCn: job?.labelCn || role.label,
      jobLabelEn: job?.labelEn || role.label,
      occupationGroup: job?.occ || null,
      industry: job?.industry || null,
      jobSchedule: job?.schedule || null,
      jobPattern: job?.pattern || null,
      ...(() => { const inc = incomeForCitizen({ id: i + 1, role: role.id, jobTitle: job?.id || null, age });
        return { incomeMonthly: inc.monthly, incomeKind: inc.kind, incomeMedian: inc.median, incomeBand: inc.band }; })(),
      district: district.name,
      districtId: district.id,
      homeName,
      homePlaceId: homePlace?.id || null,
      homePlaceType: homePlace?.type || "home",
      workPlaceId: workPlace?.id || null,
      workPlaceType: workPlace?.type || "work",
      mallPlaceId: mallPlace?.id || null,
      marketPlaceId: marketPlace?.id || null,
      parkPlaceId: parkPlace?.id || null,
      park: parkPlace?.name || hood.park,
      market: marketPlace?.name || hood.market,
      mall: mallPlace?.name || hood.mall,
      mallPos,
      marketPos,
      parkPos,
      householdId: null,
      householdSize: 1,
      householdRole: "",
      householdType: "",
      fatherId: null,
      motherId: null,
      partnerId: null,
      grandfatherId: null,
      grandmotherId: null,
      grandparentSide: null,
      relation: "",
      companionId: null,
      companionLeaderId: null,
      habits: [],
      represents: 0,
      home,
      work: { name: work.name, lat: work.lat, lng: work.lng },
      lat: home.lat,
      lng: home.lng,
      dest: { ...home },
      activity: "home",
      nextActivity: "work",
      laterActivity: "home",
      place: homeName,
      placeId: homePlace?.id || null,
      destPlaceId: null,
      nextPlace: work.name,
      path: [],
      pathI: 0,
      // Realistic walking pace in km/h; elderly citizens walk slower.
      walkKmh: Math.max(SPEED_KMH.walkMin, Math.min(SPEED_KMH.walkMax,
        4.6 + (this.rand() - 0.5) * 1.4 - Math.max(0, age - 65) * 0.035)),
      currentKmh: 0,
      heading: 0,
      segment: { kind: "atPlace", mode: "walk" },
      segments: [],
      segmentI: 0,
      tripKey: "",
      vehicleId: null,
      placeType: "home",
      subActivity: "",
      planPhase: 0,
      _planSlot: -1,
      _planWorld: -1,
      personality: ["homebody", "outgoing", "diligent", "lazy"][Math.floor(this.rand() * 4)],
      wealth,
      hobby: age <= 11
        ? ["sport", "game"][Math.floor(this.rand() * 2)]
        : age <= 17
          ? ["sport", "game", "karaoke"][Math.floor(this.rand() * 3)]
          : ["sport", "hike", "karaoke", "game"][Math.floor(this.rand() * 4)],
      hasKids: this.pickKids(role, age, marital),
      // Extra identity variables give each citizen a recognisable life story.
      marital,
      education: this.pickEducation(age, role),
      origin: role.id === "tourist" ? this.pickOrigin() : "",
      diet: ["茶餐廳", "住家飯", "外賣", "素食", "麵食"][Math.floor(this.rand() * 5)],
      // Bell-shaped (mean of three rolls) so most people cluster near a
      // typical wake time and only a few are extreme early/late risers.
      wakeBias: ((this.rand() + this.rand() + this.rand()) / 3 - 0.5) * 1.2,
      tidy: this.rand() < 0.5,
      chatty: this.rand() < 0.5,
      transitPref: (job?.schedule || role.schedule) === "driver" ? "car"
        : wealth === "high" ? (this.rand() < 0.45 ? "car" : "mtr")
          : wealth === "low" ? (this.rand() < 0.55 ? "bus" : "mtr")
            : (this.rand() < 0.62 ? "mtr" : "bus"),
      energy: 45 + Math.floor(this.rand() * 50),
      hunger: 20 + Math.floor(this.rand() * 50),
      mood: 50 + Math.floor(this.rand() * 40),
      mode: "walk",
      railLines: [],
      busRoute: "",
      busOperator: "",
      busDest: "",
      isMinibus: false,
      lrtLine: "",
      ferryLine: "",
      fromPier: "",
      toPier: "",
      fromSta: "",
      toSta: "",
      taxiFare: "",
      history: [],
    };
    agent.habits = habitsFor(agent);
    if (role.id === "tourist") this.initTourist(agent, female);
    agent.planPhase = this.hash(agent.id + 555) * 15;
    return agent;
  }

  anchorNear(hood, spread) {
    // Pick a validated built-up point near the estate: on suitable land and
    // within a short setback of a road, so anchors never sit on open
    // hillside or water while labelled as a mall/market/park.
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < 8; i += 1) {
      const point = safePoint(this.rand, hood.lat, hood.lng, spread, isActivityOk);
      const roadD = distanceToRoad(point);
      if (roadD > 0.0012) continue;
      const score = Math.hypot(point.lat - hood.lat, point.lng - hood.lng) + roadD;
      if (score < bestScore) { best = point; bestScore = score; }
    }
    return best || snapToSuitable(hood.lat, hood.lng, isActivityOk);
  }

  formHouseholds(subset = null, hidBase = null) {
    // Compose plausible Hong Kong households from the sampled citizens
    // of each district, then name everyone from the family structure
    // (see household.js). Citizens keep their sampled age/sex/role;
    // grouping is what changes, so no impossible families appear:
    // parents are 18-45 years older than their children, partners are
    // similar in age, grandparents are 40+ years older than
    // grandchildren. Structure shares are labelled model estimates
    // (HOUSEHOLD_MODEL), roughly following Census household
    // composition: mostly two-parent families with children, plus
    // single-parent, three-generation, grandparent-headed, elderly
    // couple, adult-sibling, flatmate and one-person households.
    // Helpers live with an employer family, never alone or as kin.
    const residents = (subset || this.agents).filter((a) => a.role !== "tourist");
    for (const a of residents) {
      a.householdId = null;
      a.householdSize = 1;
      a.householdRole = "";
      a.householdType = "";
      a.fatherId = null;
      a.motherId = null;
      a.partnerId = null;
      a.grandfatherId = null;
      a.grandmotherId = null;
      a.grandparentSide = null;
      a.relation = "";
    }
    const byDistrict = new Map();
    for (const a of residents) {
      if (!byDistrict.has(a.districtId)) byDistrict.set(a.districtId, []);
      byDistrict.get(a.districtId).push(a);
    }
    let hid = hidBase ?? (subset ? 100000 + this.agents.length : 1);
    const households = [];
    const shuffle = (list) => {
      for (let i = list.length - 1; i > 0; i -= 1) {
        const j = Math.floor(this.rand() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    };

    for (const members of byDistrict.values()) {
      const remaining = new Set(members);
      const helpers = shuffle(members.filter((a) => a.role === "helper"));
      for (const helper of helpers) remaining.delete(helper);
      const districtHouseholds = [];
      const addHousehold = (list, type) => {
        for (const [agent, role] of list) {
          agent.householdRole = role;
          remaining.delete(agent);
        }
        const household = { members: list.map(([agent]) => agent), type };
        districtHouseholds.push(household);
        households.push(household);
        return household;
      };
      const candidates = (pred) => [...remaining].filter(pred);
      const pickBest = (list, score) => {
        let best = null;
        let bestScore = Infinity;
        for (const agent of list) {
          const value = score(agent) + this.rand() * 6;
          if (value < bestScore) { bestScore = value; best = agent; }
        }
        return best;
      };
      const isParentAge = (a) => a.age >= 24 && a.age <= 64
        && !["primary", "secondary", "university", "retiree", "helper"].includes(a.role);
      // Parent for a sibling group: 18-45 years older than every child.
      const findParent = (female, eldest, youngest, partnerAge = null) => pickBest(
        candidates((a) => (a.gender === "女") === female && isParentAge(a)
          && a.age - eldest >= 18 && a.age - youngest <= 45
          && (partnerAge === null || Math.abs(a.age - partnerAge) <= 15)),
        (a) => Math.abs((a.age - (eldest + youngest) / 2) - 31),
      );
      const findElderly = (female, minAge, maxAge, partnerAge = null) => pickBest(
        candidates((a) => (a.gender === "女") === female && a.age >= 65
          && a.age >= minAge && a.age <= maxAge
          && (partnerAge === null || Math.abs(a.age - partnerAge) <= 12)),
        (a) => Math.abs(a.age - (minAge + maxAge) / 2),
      );

      // 1. Families with children under 18.
      const children = members.filter((a) => a.age < 18 && remaining.has(a))
        .sort((a, b) => (b.age + this.hash(b.id * 13) * 5) - (a.age + this.hash(a.id * 13) * 5));
      let childIndex = 0;
      while (childIndex < children.length) {
        const roll = this.rand();
        const siblingCount = roll < 0.55 ? 1 : roll < 0.93 ? 2 : 3;
        const group = children.slice(childIndex, childIndex + siblingCount)
          .filter((a) => remaining.has(a));
        childIndex += siblingCount;
        if (!group.length) continue;
        const ages = group.map((a) => a.age);
        const eldest = Math.max(...ages);
        const youngest = Math.min(...ages);
        const model = HOUSEHOLD_MODEL.familyWithChildren;
        const structure = this.rand();
        let placed = false;
        const tryTwoParent = () => {
          const father = findParent(false, eldest, youngest);
          if (!father) return false;
          remaining.delete(father);
          const mother = findParent(true, eldest, youngest, father.age);
          if (!mother) { remaining.add(father); return false; }
          const list = [[father, "father"], [mother, "mother"],
            ...group.map((a) => [a, "child"])];
          let type = "nuclear";
          // Three-generation: grandparents on one side move in.
          const threeGen = this.rand();
          const side = threeGen < HOUSEHOLD_MODEL.threeGeneration.paternal
            ? "paternal"
            : threeGen < HOUSEHOLD_MODEL.threeGeneration.paternal
              + HOUSEHOLD_MODEL.threeGeneration.maternal ? "maternal" : null;
          if (side) {
            const parent = side === "paternal" ? father : mother;
            const gfRole = side === "paternal" ? "paternalGrandfather" : "maternalGrandfather";
            const gmRole = side === "paternal" ? "paternalGrandmother" : "maternalGrandmother";
            const couple = this.rand() < 0.6;
            const grandfather = couple || this.rand() < 0.5
              ? findElderly(false, Math.max(65, parent.age + 18, eldest + 40), parent.age + 50)
              : null;
            if (grandfather) remaining.delete(grandfather);
            const grandmother = couple || !grandfather
              ? findElderly(true, Math.max(65, parent.age + 18, eldest + 40),
                parent.age + 50, grandfather?.age ?? null)
              : null;
            if (grandfather) list.push([grandfather, gfRole]);
            if (grandmother) list.push([grandmother, gmRole]);
            if (grandfather || grandmother) type = side === "paternal"
              ? "threeGenPaternal" : "threeGenMaternal";
          }
          // An adult sibling still living at home (common in Hong Kong).
          if (this.rand() < 0.16) {
            const adultSibling = pickBest(
              candidates((a) => a.age >= 18 && a.age <= 28
                && father.age - a.age >= 18 && father.age - a.age <= 45
                && mother.age - a.age >= 18 && mother.age - a.age <= 45),
              (a) => Math.abs(a.age - eldest - 6),
            );
            if (adultSibling) list.push([adultSibling, "child"]);
          }
          addHousehold(list, type);
          return true;
        };
        const trySingleParent = (female) => {
          const parent = findParent(female, eldest, youngest);
          if (!parent) return false;
          addHousehold([[parent, female ? "mother" : "father"],
            ...group.map((a) => [a, "child"])], "singleParent");
          return true;
        };
        const tryGrandparent = () => {
          const side = this.rand() < 0.6 ? "paternal" : "maternal";
          const gfRole = side === "paternal" ? "paternalGrandfather" : "maternalGrandfather";
          const gmRole = side === "paternal" ? "paternalGrandmother" : "maternalGrandmother";
          const grandfather = findElderly(false, eldest + 40, youngest + 75);
          if (grandfather) remaining.delete(grandfather);
          const grandmother = findElderly(true, eldest + 40, youngest + 75,
            grandfather?.age ?? null);
          if (!grandfather && !grandmother) return false;
          const list = [];
          if (grandfather) list.push([grandfather, gfRole]);
          if (grandmother) list.push([grandmother, gmRole]);
          for (const child of group) {
            child.grandparentSide = side;
            list.push([child, "child"]);
          }
          addHousehold(list, "grandparentHeaded");
          return true;
        };
        if (structure < model.twoParent) placed = tryTwoParent();
        else if (structure < model.twoParent + model.singleMother) placed = trySingleParent(true);
        else if (structure < model.twoParent + model.singleMother + model.singleFather) {
          placed = trySingleParent(false);
        } else placed = tryGrandparent();
        if (!placed) placed = tryTwoParent() || trySingleParent(true)
          || trySingleParent(false) || tryGrandparent();
        if (!placed) {
          // Last resort in a tiny district pool: any adult carer keeps
          // children from living alone; age gap stays plausible.
          const carer = pickBest(
            candidates((a) => a.age >= eldest + 18 && a.age <= youngest + 50
              && a.role !== "helper"),
            (a) => Math.abs(a.age - eldest - 30),
          );
          if (carer) {
            addHousehold([[carer, carer.gender === "女" ? "mother" : "father"],
              ...group.map((a) => [a, "child"])], "singleParent");
          } else {
            addHousehold(group.map((a) => [a, "sibling"]), "siblings");
          }
        }
      }

      // 2. Everyone else: couples, parent + adult child, adult
      // siblings, flatmates, elderly households and people alone.
      const seeds = shuffle([...remaining]);
      for (const seed of seeds) {
        if (!remaining.has(seed)) continue;
        const roll = this.rand();
        const female = seed.gender === "女";
        const findPartner = (sameSex) => pickBest(
          candidates((a) => a !== seed && a.age >= 18
            && (a.gender === "女") === (sameSex ? female : !female)
            && Math.abs(a.age - seed.age) <= (seed.age >= 65 ? 12 : 15)
            && (seed.age < 65 || a.age >= 60)),
          (a) => Math.abs(a.age - seed.age),
        );
        const tryCouple = () => {
          // Mostly different-sex couples; a small share same-sex.
          const partner = findPartner(this.rand() < 0.03) || findPartner(false);
          if (!partner) return false;
          addHousehold([[seed, "partner"], [partner, "partner"]],
            seed.age >= 65 && partner.age >= 65 ? "elderlyCouple" : "couple");
          return true;
        };
        const tryParentAdultChild = () => {
          // Seed is the parent; the child is an adult still at home.
          const child = pickBest(
            candidates((a) => a !== seed && a.age >= 18 && a.age <= 42
              && seed.age - a.age >= 18 && seed.age - a.age <= 45),
            (a) => Math.abs((seed.age - a.age) - 30),
          );
          if (!child) return false;
          const list = [[seed, female ? "mother" : "father"], [child, "child"]];
          // Sometimes both parents live with the adult child.
          if (this.rand() < 0.45) {
            remaining.delete(seed); remaining.delete(child);
            const spouse = pickBest(
              candidates((a) => (a.gender === "女") !== female
                && Math.abs(a.age - seed.age) <= 15
                && a.age - child.age >= 18 && a.age - child.age <= 45),
              (a) => Math.abs(a.age - seed.age),
            );
            remaining.add(seed); remaining.add(child);
            if (spouse) list.splice(1, 0, [spouse, female ? "father" : "mother"]);
          }
          addHousehold(list, "parentAdultChild");
          return true;
        };
        const tryLiveWithParent = () => {
          // Seed is a young adult living with parent(s).
          const parent = pickBest(
            candidates((a) => a !== seed && isParentAge(a)
              && a.age - seed.age >= 18 && a.age - seed.age <= 45),
            (a) => Math.abs((a.age - seed.age) - 30),
          );
          if (!parent) return false;
          const list = [[parent, parent.gender === "女" ? "mother" : "father"],
            [seed, "child"]];
          if (this.rand() < 0.6) {
            remaining.delete(seed); remaining.delete(parent);
            const spouse = pickBest(
              candidates((a) => (a.gender === "女") !== (parent.gender === "女")
                && Math.abs(a.age - parent.age) <= 15
                && a.age - seed.age >= 18 && a.age - seed.age <= 45),
              (a) => Math.abs(a.age - parent.age),
            );
            remaining.add(seed); remaining.add(parent);
            if (spouse) list.splice(1, 0,
              [spouse, parent.gender === "女" ? "father" : "mother"]);
          }
          addHousehold(list, "parentAdultChild");
          return true;
        };
        const trySiblings = () => {
          const count = this.rand() < 0.25 ? 2 : 1;
          const list = [[seed, "sibling"]];
          const taken = new Set([seed]);
          for (let i = 0; i < count; i += 1) {
            const sibling = pickBest(
              candidates((a) => !taken.has(a) && a.age >= 18 && a.age <= 55
                && Math.abs(a.age - seed.age) <= 16),
              (a) => Math.abs(a.age - seed.age),
            );
            if (!sibling) break;
            taken.add(sibling);
            list.push([sibling, "sibling"]);
          }
          if (list.length < 2) return false;
          addHousehold(list, "siblings");
          return true;
        };
        const tryFlatmates = () => {
          const count = this.rand() < 0.3 ? 2 : 1;
          const list = [[seed, "flatmate"]];
          const taken = new Set([seed]);
          for (let i = 0; i < count; i += 1) {
            const flatmate = pickBest(
              candidates((a) => !taken.has(a) && a.age >= 18 && a.age <= 45
                && Math.abs(a.age - seed.age) <= 12),
              (a) => Math.abs(a.age - seed.age),
            );
            if (!flatmate) break;
            taken.add(flatmate);
            list.push([flatmate, "flatmate"]);
          }
          if (list.length < 2) return false;
          addHousehold(list, "flatmates");
          return true;
        };
        let placed = false;
        if (seed.age >= 65) {
          if (roll < 0.4) placed = tryCouple();
          else if (roll < 0.64) placed = tryParentAdultChild();
          else if (roll < 0.7) placed = trySiblings();
        } else if (seed.age <= 24) {
          if (roll < 0.42) placed = tryLiveWithParent();
          else if (roll < 0.54) placed = trySiblings();
          else if (roll < 0.78) placed = tryFlatmates();
          else if (roll < 0.86) placed = tryCouple();
        } else {
          if (roll < 0.54) placed = tryCouple();
          else if (roll < 0.68) placed = tryParentAdultChild();
          else if (roll < 0.76) placed = trySiblings();
          else if (roll < 0.84 && seed.age <= 45) placed = tryFlatmates();
        }
        if (!placed) addHousehold([[seed, "single"]], "single");
      }

      // 3. Helpers join an employer family: households with young
      // children or elderly members first, never flatmates if any
      // family household is still available.
      const helperPriority = (household) => {
        const hasYoungChild = household.members.some(
          (a) => a.householdRole === "child" && a.age < 13);
        const hasChild = household.members.some((a) => a.householdRole === "child");
        const hasElderly = household.members.some((a) => a.age >= 65);
        if (hasYoungChild) return 0;
        if (hasChild || hasElderly) return 1;
        if (household.type === "couple" || household.type === "parentAdultChild") return 2;
        if (household.type === "single" && household.members[0].age >= 55) return 3;
        if (household.type === "flatmates" || household.type === "siblings") return 5;
        return 4;
      };
      const employerQueue = shuffle([...districtHouseholds])
        .sort((a, b) => helperPriority(a) - helperPriority(b));
      let queueIndex = 0;
      for (const helper of helpers) {
        let household = null;
        while (queueIndex < employerQueue.length) {
          const candidate = employerQueue[queueIndex];
          queueIndex += 1;
          if (candidate.members.length < 7
            && !candidate.members.some((a) => a.householdRole === "helper")) {
            household = candidate;
            break;
          }
        }
        if (!household) {
          household = { members: [], type: "single" };
          districtHouseholds.push(household);
          households.push(household);
        }
        helper.householdRole = "helper";
        household.members.push(helper);
        if (household.members.length === 1) household.type = "single";
      }
    }

    // Finalise: shared home anchor, kinship links, names, relations.
    for (const household of households) {
      const members = household.members;
      if (!members.length) continue;
      const anchor = members.find((a) => a.householdRole === "father")
        || members.find((a) => a.householdRole === "mother")
        || members.find((a) => a.householdRole !== "helper")
        || members[0];
      const byRole = (role) => members.find((a) => a.householdRole === role) || null;
      const father = byRole("father");
      const mother = byRole("mother");
      const partners = members.filter((a) => a.householdRole === "partner");
      if (father && mother) { father.partnerId = mother.id; mother.partnerId = father.id; }
      if (partners.length === 2) {
        partners[0].partnerId = partners[1].id;
        partners[1].partnerId = partners[0].id;
      }
      const paternalGF = byRole("paternalGrandfather");
      const paternalGM = byRole("paternalGrandmother");
      const maternalGF = byRole("maternalGrandfather");
      const maternalGM = byRole("maternalGrandmother");
      if (father && paternalGF) father.fatherId = paternalGF.id;
      if (father && paternalGM) father.motherId = paternalGM.id;
      if (mother && maternalGF) mother.fatherId = maternalGF.id;
      if (mother && maternalGM) mother.motherId = maternalGM.id;
      if (paternalGF && paternalGM) {
        paternalGF.partnerId = paternalGM.id;
        paternalGM.partnerId = paternalGF.id;
      }
      if (maternalGF && maternalGM) {
        maternalGF.partnerId = maternalGM.id;
        maternalGM.partnerId = maternalGF.id;
      }
      for (const member of members) {
        member.householdId = hid;
        member.householdSize = members.length;
        member.householdType = household.type;
        member.home = { lat: anchor.home.lat, lng: anchor.home.lng };
        member.homePlaceId = anchor.homePlaceId;
        member.homeName = anchor.homeName;
        member.homePlaceType = anchor.homePlaceType;
        if (member.householdRole === "child") {
          if (father) member.fatherId = father.id;
          if (mother) member.motherId = mother.id;
          if (!father && !mother) {
            const grandfather = paternalGF || maternalGF;
            const grandmother = paternalGM || maternalGM;
            if (grandfather) member.grandfatherId = grandfather.id;
            if (grandmother) member.grandmotherId = grandmother.id;
          }
        }
      }
      assignHouseholdNames(members, this.rand);
      const byId = new Map(members.map((a) => [a.id, a]));
      const hasYoungChild = members.some(
        (a) => a.householdRole === "child" && a.age < 18);
      for (const member of members) {
        member.relation = member === anchor
          ? (members.length > 1 ? "戶主" : "獨居")
          : relationBetween(anchor, member, byId, "zh-HK");
        member.hasKids = hasYoungChild
          && ["father", "mother", "paternalGrandfather", "paternalGrandmother",
            "maternalGrandfather", "maternalGrandmother"].includes(member.householdRole);
        if (member.partnerId) member.marital = "married";
        else if (member.age >= 65 && member.marital === "married") member.marital = "widowed";
        else if (member.marital === "married") {
          member.marital = household.type === "singleParent" ? "divorced" : "single";
        }
      }
      hid += 1;
    }
  }
  formCompanions(subset = null) {
    // Couples/friends/families who go out together: reciprocal pairs,
    // mostly household partners, some same-district friends. The
    // follower mirrors the leader's leisure-type intent (see
    // rawIntent), so they really share itinerary segments.
    if (!this._agentById || this._agentById.size !== this.agents.length) {
      this._agentById = new Map(this.agents.map((a) => [a.id, a]));
    }
    const taken = new Set();
    const pair = (a, b) => {
      a.companionId = b.id; b.companionId = a.id;
      b.companionLeaderId = a.id;
      taken.add(a.id); taken.add(b.id);
    };
    const households = new Map();
    for (const a of subset || this.agents) {
      if (!a.householdId || a.householdSize < 2 || a.companionId) continue;
      if (!households.has(a.householdId)) households.set(a.householdId, []);
      households.get(a.householdId).push(a);
    }
    for (const members of households.values()) {
      const adults = members.filter((m) => m.age >= 16 && m.role !== "helper");
      if (adults.length < 2) continue;
      // Partners go out together first; other household pairs
      // (siblings, flatmates, parent + adult child) less often.
      const partner = adults.find((m) => m.partnerId
        && adults.some((other) => other.id === m.partnerId));
      const roll = this.hash(members[0].householdId * 77);
      if (partner && roll < 0.68) {
        pair(partner, adults.find((other) => other.id === partner.partnerId));
      } else if (!partner && roll < 0.3) {
        pair(adults[0], adults[1]);
      }
    }
    // Same-district friends for a further slice of adults.
    const byDistrict = new Map();
    for (const a of subset || this.agents) {
      if (a.age < 16 || a.age > 70 || a.role === "tourist" || taken.has(a.id) || a.companionId) continue;
      if (!byDistrict.has(a.districtId)) byDistrict.set(a.districtId, []);
      byDistrict.get(a.districtId).push(a);
    }
    for (const list of byDistrict.values()) {
      for (let i = 0; i + 1 < list.length; i += 2) {
        if (this.hash(list[i].id * 31 + 7) < 0.16) pair(list[i], list[i + 1]);
      }
    }
  }

  householdMembers(agent) {
    if (!agent.householdId) return [];
    // Indexed lookup: this runs for the citizen card and for the
    // per-frame priority set, so it must not scan the whole city.
    // The index is rebuilt only when the population size changes
    // (progressive spawn); household membership is fixed after spawn.
    if (!this._householdIndex || this._householdIndexSize !== this.agents.length) {
      this._householdIndex = new Map();
      for (const a of this.agents) {
        if (!a.householdId) continue;
        if (!this._householdIndex.has(a.householdId)) this._householdIndex.set(a.householdId, []);
        this._householdIndex.get(a.householdId).push(a);
      }
      this._householdIndexSize = this.agents.length;
    }
    return (this._householdIndex.get(agent.householdId) || [])
      .filter((a) => a.id !== agent.id);
  }

  companionOf(agent) {
    return agent.companionId ? (this._agentById?.get(agent.companionId)
      || this.agents.find((a) => a.id === agent.companionId)) : null;
  }

  announcementsNow() {
    const h = hourFloat(this.simTime);
    const out = announcements(this.world, this.eventsToday ? this.eventsToday() : [], h);
    const rain = rainstormResponse(this.world.rainstorm, (this.world.liveWarnings || []).length > 0);
    if (rain) out.unshift({ kind: "weather", simulated: !rain.live, text: rain.text });
    const race = racingDay(this.simTime);
    if (race && h >= race.hours[0] - 1 && h <= race.hours[1]) {
      out.push({ kind: "event", simulated: true, text: `${race.label}（代表性賽期）· ${race.place}周邊及投注站人流增加` });
    }
    const prep = typhoonPrep(this.world, h);
    if (prep && this.world.typhoon < 8) out.push({ kind: "weather", simulated: !(this.world.liveWarnings || []).length, text: prep });
    for (const t of dawnLogistics(h)) out.push({ kind: "city", simulated: true, text: t });
    const exam = examSeason(this.simTime);
    if (exam && h >= 8 && h < 22) out.push({ kind: "city", simulated: true, text: `${exam.label}，圖書館自修室爆滿（模型估計）` });
    return out;
  }

  finishSpawn(replan = true) {
    this.formHouseholds();
    this.formCompanions();
    const byDistrict = {};
    for (const agent of this.agents) byDistrict[agent.districtId] = (byDistrict[agent.districtId] || 0) + 1;
    for (const agent of this.agents) {
      const pop = (DISTRICTS.find((d) => d.id === agent.districtId)?.pop || 300) * 1000;
      agent.represents = Math.max(400, Math.round(pop / byDistrict[agent.districtId]));
    }
    this.initVehicles();
    if (replan) this.replanAll(true);
  }

  applyRepresentedWeights() {
    const byDistrict = {};
    for (const agent of this.agents) byDistrict[agent.districtId] = (byDistrict[agent.districtId] || 0) + 1;
    for (const agent of this.agents) {
      const pop = (DISTRICTS.find((d) => d.id === agent.districtId)?.pop || 300) * 1000;
      agent.represents = Math.max(400, Math.round(pop / byDistrict[agent.districtId]));
    }
  }

  // finishSpawn(false) with a yield between stages and a chunked
  // fleet build, for the progressive loading path.
  async finishSpawnStaged(yieldFrame) {
    this.formHouseholds();
    await yieldFrame();
    this.formCompanions();
    await yieldFrame();
    this.applyRepresentedWeights();
    await yieldFrame();
    await this.initVehiclesChunked(yieldFrame);
  }

  spawn() {
    const count = this.spawnCount();
    this.agents = [];
    for (let i = 0; i < count; i += 1) this.agents.push(this.createAgent(i));
    this.finishSpawn();
  }

  // Same population as spawn(), but yields to the browser between batches
  // and reports 0..1 progress so the loading bar can reach a real 100%.
  async spawnChunked(onProgress = () => {}, onInteractive = null) {
    const count = this.spawnCount();
    this.agents = [];
    // Progressive spawn: first batch (~2,000) becomes interactive as
    // soon as it is planned; the rest grows in background slices.
    // Households/companions form within each batch; represented
    // population weights are recomputed when growth completes.
    const firstBatch = Math.min(count, this.firstBatchSize || (this.mobilePerf ? 900 : 2000));
    // Stratified spawn order (golden-ratio stride, coprime with count):
    // the first interactive batch is a representative slice of the whole
    // population (roles/districts/ages), so the activity distribution
    // calculated at entry already matches the completed city instead of
    // jumping as background batches land (owner 2026-12-25).
    let stride = Math.max(1, Math.round(count * 0.6180339887));
    const gcd=(a,b)=>b?gcd(b,a%b):a;
    while (gcd(stride,count)!==1) stride+=1;
    const order = Array.from({length:count},(_,i)=>(i*stride)%count);
    this.spawnOrder = order;
    // Time-sliced batches: work for ~12 ms, then yield a frame so the
    // progress bar paints. Fast devices finish in far fewer frames than a
    // fixed batch size, slow devices still stay responsive.
    // Shared frame pressure (set by the app loop's governor): the
    // background slice and its timer gap shrink/stretch together
    // with tick and draw budgets. A fixed 6ms/24ms pace still froze
    // the map at 25k + fast-forward because every other subsystem
    // was spending its own slice in the same frames.
    const backgroundBudget = () => {
      const pressure = Math.max(this.framePressure || 0,
        count > 20000 && this.speed >= 600 ? 2 : count > 20000 ? 1 : 0);
      return [
        { sliceMs: 6, paceMs: count > 100000 ? 40 : count > 20000 ? 24 : 0 },
        { sliceMs: 4, paceMs: 40 },
        { sliceMs: 3, paceMs: 64 },
        { sliceMs: 2, paceMs: 100 },
      ][Math.min(3, pressure)];
    };
    const runSliced = async (total, work, report, background = false) => {
      let i = 0;
      let pausedCycles = 0;
      while (i < total) {
        const budget = background ? backgroundBudget() : null;
        // Severe pressure: skip whole cycles so tick/draw/input get
        // clean frames. Bounded pauses guarantee eventual progress
        // even if pressure never reports recovery.
        if (background && this.framePressure >= 3 && pausedCycles < 8) {
          pausedCycles += 1;
          report(i / total);
          await new Promise((resolve) => setTimeout(resolve, budget.paceMs));
          continue;
        }
        pausedCycles = 0;
        const deadline = performance.now()
          + (background ? budget.sliceMs : this.mobilePerf ? 9 : 12);
        while (i < total) {
          const stop = Math.min(total, i + 4); // one create/plan can spike; check deadline often
          for (; i < stop; i += 1) work(i);
          if (performance.now() >= deadline) break;
        }
        report(i / total);
        if (i < total) {
          if (background) {
            await new Promise((resolve) => setTimeout(resolve, budget.paceMs));
          } else {
            await new Promise((resolve) => (globalThis.requestAnimationFrame || ((fn)=>setTimeout(fn,0)))(resolve));
          }
        }
      }
    };
    const createRange = async (from, to, base, span, stage) => {
      await runSliced(to - from, (j) => this.agents.push(this.createAgent(order[from + j])),
        (frac) => onProgress(base + frac * span, stage, this.agents.length, count),
        stage.startsWith("background"));
    };
    const planRange = async (from, to, base, span, stage) => {
      await runSliced(to - from, (j) => this.plan(this.agents[from + j], true),
        (frac) => onProgress(base + frac * span, stage, from + Math.round(frac*(to-from)), count),
        stage.startsWith("background"));
    };
    await createRange(0, firstBatch, 0, 0.6 * firstBatch / count, "create");
    // Staged finish with yields: households/companions/fleet used to
    // run as one synchronous block (initVehicles alone walks all
    // 3,697 route-directions), freezing the loading screen -- and on
    // phones the first seconds after it -- in one long task.
    onProgress(0.6 * firstBatch / count, "households", firstBatch, count);
    await this.finishSpawnStaged(async () => {
      onProgress(0.6 * firstBatch / count, "vehicles", firstBatch, count);
      await new Promise((resolve) => (globalThis.requestAnimationFrame || ((fn)=>setTimeout(fn,0)))(resolve));
    });
    await planRange(0, firstBatch, 0.6 * firstBatch / count,
      0.3 * firstBatch / count + 0.1, "plan");
    onProgress(Math.min(0.92, 0.1 + 0.82 * firstBatch / count), "interactive", firstBatch, count);
    if (onInteractive && firstBatch < count) onInteractive(firstBatch, count);
    if (firstBatch < count) {
      await createRange(firstBatch, count,
        0.1 + 0.82 * firstBatch / count, 0.5 * (1 - firstBatch / count), "background-create");
      const fresh = this.agents.slice(firstBatch);
      // Household formation is district-local but candidate scans are
      // quadratic within a district; forming 23k background citizens
      // in one synchronous call was a visible freeze at 25k. Form one
      // district at a time and yield so time/map input keep moving.
      const freshByDistrict = new Map();
      for (const agent of fresh) {
        if (!freshByDistrict.has(agent.districtId)) freshByDistrict.set(agent.districtId, []);
        freshByDistrict.get(agent.districtId).push(agent);
      }
      // One district is still too large a synchronous unit: the
      // biggest districts hold ~2,800 fresh citizens and candidate
      // scans are quadratic, so a district chunk alone could stop
      // the map for seconds. Form households in <=350-citizen
      // district-local chunks and yield between every chunk.
      const HOUSEHOLD_CHUNK = 350;
      let districtIndex = 0;
      let formed = 0;
      for (const group of freshByDistrict.values()) {
        for (let start = 0, chunkIndex = 0; start < group.length;
          start += HOUSEHOLD_CHUNK, chunkIndex += 1) {
          const chunk = group.slice(start, start + HOUSEHOLD_CHUNK);
          this.formHouseholds(chunk,
            100000 + count + districtIndex * 100000 + chunkIndex * 1000);
          formed += chunk.length;
          onProgress(0.6 + 0.32 * firstBatch / count, "background-households",
            firstBatch + formed, count);
          await new Promise((resolve) => setTimeout(resolve, backgroundBudget().paceMs));
        }
        districtIndex += 1;
      }
      // Companions likewise in bounded district chunks; the id index
      // is built once, not once per chunk.
      this._agentById = new Map(this.agents.map((a) => [a.id, a]));
      for (const group of freshByDistrict.values()) {
        for (let start = 0; start < group.length; start += 1000) {
          this.formCompanions(group.slice(start, start + 1000));
          await new Promise((resolve) => setTimeout(resolve, backgroundBudget().paceMs));
        }
      }
      const byDistrict = {};
      for (const agent of this.agents) byDistrict[agent.districtId] = (byDistrict[agent.districtId] || 0) + 1;
      for (const agent of this.agents) {
        const pop = (DISTRICTS.find((d) => d.id === agent.districtId)?.pop || 300) * 1000;
        agent.represents = Math.max(400, Math.round(pop / byDistrict[agent.districtId]));
      }
      onProgress(0.6 + 0.32 * firstBatch / count, "background-households", count, count);
      await planRange(firstBatch, count, 0.6 + 0.32 * firstBatch / count,
        0.4 * (1 - firstBatch / count), "background-plan");
    }
    onProgress(1, "done", count, count);
    return count;
  }

  // Workplace/school from the real places registry, typed by role.
  pickWorkPlace(role, home, job = null) {
    // Theme-park staff work at the park itself, not a random
    // attraction: Disneyland cast members and Ocean Park staff
    // (owner request 2026-12-25). Registry place if present,
    // otherwise the park anchor; type attraction either way.
    if (job?.work === "disney" || job?.work === "oceanpark") {
      if (openRegistry.places.length) this.rand(); // keep spawn stream aligned
      const park = job.work === "disney"
        ? { name: "香港迪士尼樂園", lat: 22.3130, lng: 114.0410, match: /迪士尼/ }
        : { name: "海洋公園", lat: 22.2467, lng: 114.1756, match: /海洋公園/ };
      const found = openRegistry.places.find((pl) => pl.type === "attraction" && park.match.test(pl.name || "")
        && Math.hypot(pl.lat - park.lat, pl.lng - park.lng) < 0.03);
      return found || { id: null, name: park.name, lat: park.lat, lng: park.lng, type: "attraction" };
    }
    if (!openRegistry.places.length) return null;
    const byWork = WORKPLACE_TYPES;
    if (role.work === "home") return null; // homemaker/retiree/helper: employer/home based
    // Title-level workplace: kindergarten teacher -> kindergarten,
    // nurse -> hospital/clinic, market vendor -> market, etc.
    const workKey = job?.work || role.work;
    const types = byWork[workKey] || byWork[role.work] || byWork.office;
    // Home-to-school distance by level: primary mostly nearby (school
    // net), secondary wider, university territory-wide.
    const radiusKm = workKey === "primary" || workKey === "kindergarten" ? 1.6
      : workKey === "secondary" ? 3.2
        : workKey === "university" ? 14
          : workKey === "school" || workKey === "special_school" ? 4 : 6;
    if (!types) return null;
    return pickPlace(types, {
      near: home, radiusKm, roll: this.rand(), decayKm: Math.max(0.7, radiusKm / 2.2),
    });
  }

  // Intent at a real registry place of a compatible type. Returns null
  // when no such place exists nearby -- callers fall back to staying home
  // rather than inventing a label at a random point.
  placeIntent(agent, activity, types, near, salt, radiusKm = 2.5) {
    if (!openRegistry.places.length) return null;
    const place = pickPlace(types, {
      near, radiusKm, roll: this.dayHash(agent, salt), decayKm: 1.1,
      excludeSpecial: ["leisure", "outing", "shop", "meals", "exercise", "nightlife"].includes(activity),
      hour: this._intentHour ?? null,
    });
    if (!place) return null;
    return {
      lat: place.lat, lng: place.lng, activity,
      place: place.name || agent.homeName,
      placeId: place.id, placeType: place.type,
    };
  }

  homeIntentSpot(agent, activity) {
    return {
      lat: agent.home.lat, lng: agent.home.lng, activity,
      place: this.homeLabel(agent),
      placeId: agent.homePlaceId, placeType: "home",
    };
  }

  // Single source of truth guard: an intent's activity must be compatible
  // with its place type. Incompatible intents (the old "eating near the
  // estate" random point, a mall label at home, etc.) are resolved to a
  // real compatible place near the intended point, or cancelled to home.
  // Labels are then derived from state, so mismatch cannot be generated.
  enforceCompatibility(agent, intent) {
    if (!intent || intent.activity === "commute" || intent.activity === "wait") return intent;
    // Absent states are anchored at the crossing point by design.
    if (intent.activity === "northbound" || intent.activity === "outbound") return intent;
    const activity = intent.activity;
    if (["sleep", "home", "chores"].includes(activity)) {
      if (agent.role === "tourist" && intent.placeType === "hotel") return intent;
      return this.homeIntentSpot(agent, activity);
    }
    if (activity === "shelter") {
      return intent.placeType && isCompatible(activity, intent.placeType)
        ? intent : this.homeIntentSpot(agent, activity);
    }
    // Known typed anchors carried on the agent.
    const typed = (placeId, type, name) => (placeId
      ? { ...intent, place: name, placeId, placeType: type } : null);
    if (intent.place === agent.mall) {
      const t = typed(agent.mallPlaceId, "mall", agent.mall);
      if (t && isCompatible(activity, "mall")) return { ...t, lat: agent.mallPos.lat, lng: agent.mallPos.lng };
    }
    if (intent.place === agent.market) {
      const t = typed(agent.marketPlaceId, "market", agent.market);
      if (t && isCompatible(activity, "market")) return { ...t, lat: agent.marketPos.lat, lng: agent.marketPos.lng };
    }
    if (intent.place === agent.park) {
      const t = typed(agent.parkPlaceId, "park", agent.park);
      if (t && isCompatible(activity, "park")) return { ...t, lat: agent.parkPos.lat, lng: agent.parkPos.lng };
    }
    if (intent.place === this.homeLabel(agent) || intent.placeType === "home") {
      if (isCompatible(activity, "home")) return this.homeIntentSpot(agent, activity);
    }
    if ((activity === "work" || activity === "school")
      && Math.hypot(intent.lat - agent.work.lat, intent.lng - agent.work.lng) < 0.002) {
      return {
        ...intent, place: agent.work.name,
        placeId: agent.workPlaceId, placeType: agent.workPlaceType || "office",
      };
    }
    if (intent.placeType && isCompatible(activity, intent.placeType)) {
      // A resolved registry place that is special-purpose or closed
      // at this hour is not a leisure destination, however compatible
      // its type is (cemetery / border yard at 03:00).
      const named = { name: intent.place, type: intent.placeType };
      if (["leisure", "outing", "shop", "meals", "exercise"].includes(activity)
        && (isSpecialPlace(named) || !placeOpenAt(named, this._intentHour ?? null))) {
        return this.homeIntentSpot(agent, activity === "meals" ? "meals" : "home");
      }
      return intent;
    }
    // Curated intent with a real name/coords but no registry type
    // (attractions, POIs, neighbourhood spots): trust it as a venue.
    // Resolving it to a random compatible registry place nearby is
    // what turned sightseeing into cemeteries and marshalling yards.
    if (!intent.placeType && isCompatible(activity, "venue")) {
      const snapped = snapToSuitable(intent.lat, intent.lng, isActivityOk);
      return { ...intent, lat: snapped.lat, lng: snapped.lng, placeType: "venue" };
    }
    if (!openRegistry.places.length) return intent; // curated fallback mode
    const resolved = this.placeIntent(
      agent, activity, typesForActivity(activity),
      { lat: intent.lat, lng: intent.lng }, 4000 + activity.length * 17, 3,
    ) || this.placeIntent(agent, activity, typesForActivity(activity), agent.home, 4100, 5);
    if (resolved) return resolved;
    // No compatible real place: cancel the outing, stay home. Never keep
    // the destination label at an incompatible position.
    return this.homeIntentSpot(agent, activity === "meals" ? "meals" : "home");
  }

  // Runtime audit: scan every citizen and report place/activity/vehicle
  // violations by type. Must be zero in normal operation.
  audit() {
    const violations = {};
    const bump = (k) => { violations[k] = (violations[k] || 0) + 1; };
    for (const agent of this.agents) {
      const seg = agent.segment || { kind: "atPlace" };
      if (seg.kind === "atPlace") {
        if (!isCompatible(agent.activity, agent.placeType || "home")) bump(`incompatible:${agent.activity}@${agent.placeType}`);
        const place = agent.placeId ? placeById(agent.placeId) : null;
        if (place && kmBetween(agent, place) > Math.max(0.12, (place.radiusM || 0) / 1000 + 0.05)) {
          bump("atPlaceFarFromPlace");
        }
        if (["sleep", "home", "chores"].includes(agent.activity)
          && agent.role !== "tourist" && kmBetween(agent, agent.home) > 0.15) bump("homeActivityAwayFromHome");
        if (agent.role === "tourist") {
          if (["work", "school"].includes(agent.activity)) bump("touristCitizenRoutine");
          if (!agent.tourist?.origin) bump("touristNoOrigin");
          if (agent.tourist?.sameDay && agent.activity === "sleep") bump("sameDayTouristSleeping");
        }
        // Coarse land mask misclassifies ~6k real coastal buildings, so
        // water is only a violation when the citizen is also far from
        // their labelled place anchor (the sea-cloud failure mode).
        if (!["beach", "pier", "border", "absent"].includes(agent.placeType) && !isLand(agent.lat, agent.lng)) {
          const anchorPlace = agent.placeId ? placeById(agent.placeId) : null;
          const anchors = [anchorPlace, agent.home, agent.work, agent.mallPos, agent.marketPos, agent.parkPos].filter(Boolean);
          const nearest = Math.min(...anchors.map((pt) => kmBetween(agent, pt)));
          if (nearest > 0.09) bump("atPlaceInWaterFarFromPlace");
        }
        if (agent.placeType === "mall") {
          const mall = agent.placeId ? placeById(agent.placeId) : null;
          const anchor = mall || agent.mallPos;
          if (anchor && kmBetween(agent, anchor) > 0.09) bump("mallOccupantOutsideFootprint");
        }
      } else if (["walk", "walkToStop", "walkToDest", "wait"].includes(seg.kind)) {
        if (!["commute", "wait"].includes(agent.activity)) bump(`streetLabelled:${agent.activity}`);
        if (seg.kind !== "wait") {
          // Primary evidence: the flags of the routed path points the
          // citizen is actually between (a parallel expressway metres
          // away must not condemn a footway walker). Fall back to
          // nearest-edge geometry for direct short walks.
          let onPedPath = false;
          if (seg.path?.length) {
            // A routed pedestrian path (any PED-flagged point) is proof
            // the citizen is not travelling along a carriageway; the
            // short access legs at each end are crossings. Only a
            // flag-less direct line can be a carriageway walk.
            onPedPath = seg.path.some((pt) => pt.flags !== undefined && (pt.flags & 1));
          }
          if (!onPedPath) {
            const edge = nearestEdgeFlags(agent);
            if (edge && edge.distDeg < 0.00012 && !(edge.flags & 1) && edge.pedDistDeg > 0.00025) bump("pedestrianOnForbiddenRoad");
          }
        }
      } else if (seg.kind === "ride" || seg.kind === "drive") {
        if (agent.activity !== "commute") bump(`ridingLabelled:${agent.activity}`);
        const vehicle = this.vehicleById(agent.vehicleId);
        if (!vehicle) bump("ridingWithoutVehicle");
        else if (Math.abs(agent.lat - vehicle.lat) > 1e-9 || Math.abs(agent.lng - vehicle.lng) > 1e-9) {
          bump("passengerPositionMismatch");
        }
      }
    }
    const roleById = new Map(ROLES.map((r) => [r.id, r]));
    for (const agent of this.agents) {
      const role = roleById.get(agent.role);
      const job = agent.jobTitle ? jobTitleById(agent.jobTitle) : null;
      if (JOB_TITLES_BY_ROLE[agent.role] && !job) bump(`employedWithoutJobTitle:${agent.role}`);
      if (job && job.role !== agent.role) bump(`jobTitleRoleMismatch:${agent.role}@${job.id}`);
      // Title-level workplace types are the stricter contract.
      const allowed = job ? WORKPLACE_TYPES[job.work]
        : role ? WORKPLACE_TYPES[role.work] : null;
      if (allowed && agent.workPlaceId && !allowed.includes(agent.workPlaceType)) {
        bump(`occupationWorkplaceMismatch:${agent.jobTitle || agent.role}@${agent.workPlaceType}`);
      }
    }
    for (const vehicle of this.vehicles) {
      if (vehicle.serviceKey && vehicle.state === "inService"
        && ["bus", "minibus", "mtr", "lrt", "ferry", "tram"].includes(vehicle.kind)
        && this.estimatedPassengers(vehicle) <= 0) bump(`emptyInService:${vehicle.kind}`);
    }
    const total = Object.values(violations).reduce((a, b) => a + b, 0);
    return { total, violations, agents: this.agents.length, vehicles: this.vehicles.length };
  }


  pickWorkplace(role, district, hood, job = null) {
    const pick = (list) => list[Math.floor(this.rand() * list.length)];
    const workKey = job?.work || role.work;
    if (workKey === "primary" || workKey === "kindergarten") return pick(district.primary);
    if (workKey === "secondary" || workKey === "special_school") return pick(district.secondary);
    if (workKey === "university") return pick(UNIVERSITIES);
    if (workKey === "school") return pick([...district.primary, ...district.secondary]);
    if (role.work === "home") return { name: hood.name, lat: hood.lat, lng: hood.lng };
    if (role.work === "hotel") return POIS.tst;
    return pick(JOB_SITES[workKey] || JOB_SITES[role.work] || WORKPLACES);
  }

  setWorld(partial) {
    // Live feeds refresh every 25-90s and used to bump the world
    // version unconditionally, marking every citizen stale and
    // forcing a full-city replan storm several times a minute --
    // the main intermittent phone jank. Only a real change to a
    // plan-relevant field invalidates plans; volatile display
    // fields (rainMax) update silently.
    const volatileKeys = new Set(["rainMax"]);
    let changed = false;
    for (const [key, value] of Object.entries(partial)) {
      const old = this.world[key];
      const same = Array.isArray(value) && Array.isArray(old)
        ? value.length === old.length && value.every((v, i) => v === old[i])
        : value === old;
      if (!same && !volatileKeys.has(key)) changed = true;
    }
    this.world = { ...this.world, ...partial };
    if (changed) this._worldVersion = (this._worldVersion || 0) + 1;
    return changed;
  }

  planSlot(agent) {
    const mins = hourFloat(this.simTime) * 60;
    return Math.floor((mins + (agent.planPhase || 0)) / 15)
      + Math.floor(this.simTime.getTime() / 86400000) * 96;
  }

  setSpeed(speed) {
    this.speed = speed;
  }

  // Frame-budgeted tick. The old tick scanned every created citizen
  // and every vehicle on every tick, so at 25k target / ~8.7k created
  // + fast-forward the tick alone could saturate each frame while
  // background generation and canvas draw spent their own slices.
  // Now the app loop passes one shared budget: rotating cursors cap
  // how many citizens/vehicles are even inspected, deadlines cap the
  // expensive work, and unvisited citizens accumulate simulated dt
  // from their last-move timestamp so total movement is preserved.
  tick(dtSec, options = {}) {
    if (this.paused) return;
    const tickStart = performance.now();
    const tickBudgetMs = options.tickBudgetMs ?? (this.mobilePerf ? 6 : 10);
    const vehicleBudgetMs = options.vehicleBudgetMs ?? (this.mobilePerf ? 3 : 5);
    const planBudgetMs = options.planBudgetMs ?? (this.mobilePerf ? 3 : 6);
    const agentScanMax = Math.max(200, options.agentScanMax ?? 6000);
    const vehicleScanMax = Math.max(200, options.vehicleScanMax ?? 3500);
    const step = dtSec * this.speed;
    this.simTime = new Date(this.simTime.getTime() + step * 1000);
    const n = this.agents.length;
    if (!n) return;
    this._frame = (this._frame || 0) + 1;
    const fleetBucket = Math.floor(this.simTime.getTime() / 900000);
    if (this._fleetBucket !== fleetBucket) {
      this._fleetBucket = fleetBucket;
      if (this.vehicles.length) this._fleetQueue = 0;
    }
    if (this._fleetQueue != null) {
      const routeLimit = this.speed >= 600 ? 100 : this.mobilePerf ? 200 : 350;
      this.rebalanceFleetChunk(routeLimit, tickStart + Math.min(2, tickBudgetMs / 3));
    }
    this.updateVehicles(Math.min(step, 3600), {
      budgetMs: vehicleBudgetMs, scanMax: vehicleScanMax,
    });
    const priority = this.priorityAgentIds;
    const planDeadline = Math.min(
      tickStart + tickBudgetMs, performance.now() + planBudgetMs);
    const staleOf = (agent) => agent._planSlot !== this.planSlot(agent)
      || agent._planWorld !== (this._worldVersion || 0);
    // Priority citizens (selected/followed/household) always plan and
    // move first, looked up by id instead of found by full scan.
    if (priority?.size) {
      if (!this._agentById || this._agentById.size !== n) {
        this._agentById = new Map(this.agents.map((a) => [a.id, a]));
      }
      for (const id of priority) {
        const agent = this._agentById.get(id);
        if (!agent) continue;
        if (staleOf(agent)) this.plan(agent, this.speed >= 600 || !!this._snapCatchUp);
        const moveDt = Math.min(7200,
          (this.simTime.getTime() - (agent._lastMoveSimMs ?? this.simTime.getTime())) / 1000);
        if (moveDt > 0 && this.speed < 600) this.move(agent, moveDt);
        agent._lastMoveSimMs = this.simTime.getTime();
        agent._pendingMoveDt = 0;
      }
    }
    const scanMax = Math.min(n, agentScanMax);
    let planned = 0;
    let staleLeft = false;
    let scanned = 0;
    for (; scanned < scanMax; scanned += 1) {
      const agent = this.agents[(this.planCursor + scanned) % n];
      if (priority?.has(agent.id)) continue;
      const stale = staleOf(agent);
      if (stale) {
        if (performance.now() < planDeadline || planned === 0) {
          this.plan(agent, this.speed >= 600 || !!this._snapCatchUp);
          planned += 1;
        } else {
          staleLeft = true;
        }
      }
      if (this.speed < 600) {
        const last = agent._lastMoveSimMs ?? (this.simTime.getTime() - step * 1000);
        const moveDt = Math.min(7200, (this.simTime.getTime() - last) / 1000);
        if (moveDt > 0) this.move(agent, moveDt);
      }
      agent._lastMoveSimMs = this.simTime.getTime();
      agent._pendingMoveDt = 0;
      if ((agent.id + this._frame) % 24 === 0) this.recordHistory(agent);
      // Hard stop: even the cheap per-citizen work is deadline-bound.
      if ((scanned & 63) === 63 && performance.now() >= tickStart + tickBudgetMs) {
        scanned += 1;
        break;
      }
    }
    this.planCursor = (this.planCursor + Math.max(scanned, 1)) % n;
    if (this._snapCatchUp && !staleLeft && scanned >= n) this._snapCatchUp = false;
  }
  recordHistory(agent) {
    // Only used for the traced trail now, so log on real movement rather than every tick.
    const stamp = `${String(this.simTime.getHours()).padStart(2, "0")}:${String(this.simTime.getMinutes()).padStart(2, "0")}`;
    const last = agent.history[agent.history.length - 1];
    const moved = !last || Math.hypot(agent.lat - last.lat, agent.lng - last.lng) > 0.0012;
    const changed = !last || last.activity !== agent.activity;
    if (!moved && !changed) return;
    agent.history.push({
      stamp,
      lat: agent.lat,
      lng: agent.lng,
      activity: agent.activity,
      place: agent.place,
      subActivity: agent.subActivity || "",
    });
    if (agent.history.length > 60) agent.history.shift();
  }

  dayPlan(agent) {
    // Build the whole day from wake-up, so the card shows a real itinerary, not a minute log.
    const key = `${ymd(this.simTime)}|${agent.id}|${agent._planKey}`;
    if (agent._dayPlanKey === key && agent._dayPlan) return agent._dayPlan;
    const rows = [];
    const base = new Date(this.simTime);
    base.setHours(0, 0, 0, 0);
    let prevKey = "";
    for (let mins = 0; mins < 24 * 60; mins += 15) {
      const when = new Date(base.getTime() + mins * 60000);
      const intent = openRegistry.places.length
        ? this.enforceCompatibility(agent, this.intentFor(agent, when))
        : this.intentFor(agent, when);
      // Show the travel leg itself, not the destination: using
      // arriveActivity/arrivePlace made the itinerary read as
      // teleporting (Disneyland 11:45 -> Mong Kok lunch 12:00)
      // because the destination row started when the trip did.
      const activity = intent.activity;
      const place = intent.place;
      const rowKey = `${activity}|${place}`;
      if (rowKey === prevKey) continue;
      prevKey = rowKey;
      const hh = String(when.getHours()).padStart(2, "0");
      const mm = String(when.getMinutes()).padStart(2, "0");
      rows.push({
        mins,
        stamp: `${hh}:${mm}`,
        activity,
        place,
        lat: intent.lat,
        lng: intent.lng,
      });
    }
    agent._dayPlanKey = key;
    agent._dayPlan = rows;
    return rows;
  }

  syncToNow() {
    this.simTime = hkNow();
    this.replanAll(true);
  }

  jumpTo(date) {
    this.simTime = new Date(date);
    for (const agent of this.agents) agent.history = [];
    this.replanAll(true);
  }

  // Story autoplay advance: move the clock and snap only the selected
  // citizen (+ household/companion) to the new time. Replanning all
  // ~6,000 citizens every 4s froze phones; everyone else catches up
  // through tick()'s existing frame-budgeted replanning (their plan
  // slot is stale), so the city settles within about a second.
  jumpToAgent(agent, date) {
    this.simTime = new Date(date);
    const group = [agent, ...this.householdMembers(agent)];
    const companion = this.companionOf(agent);
    if (companion && !group.includes(companion)) group.push(companion);
    for (const member of group) { member.history = []; this.plan(member, true); }
    // The rest of the city is stale by the size of the jump, so its
    // catch-up replans must snap like a time jump. Non-snap catch-up
    // treated every far destination as a fresh trip and showed
    // ~37% of the city commuting at 22:30 (reported 2026-12-24).
    this._snapCatchUp = true;
  }

  replanAll(snap) {
    for (const agent of this.agents) this.plan(agent, snap);
  }

  ensurePlan(agent) {
    if (agent._planKey !== this.planKey(agent)) this.plan(agent, false);
  }

  planKey(agent) {
    const t = this.simTime;
    // Each citizen replans on their own phase within the quarter hour, so
    // the whole city no longer switches activity at :00/:15/:30/:45.
    const phase = agent ? this.hash(agent.id + 555) * 15 : 0;
    const slot = Math.floor((hourFloat(t) * 60 + phase) / 15);
    const fun = (this.world.funEvents || []).join(",") || this.world.funEvent || "";
    const lines = (this.world.delayedLines || []).join(",");
    return `${ymd(t)}-${slot}-${this.world.typhoon}-${this.world.rainstorm}-${fun}-${this.world.liveEvent?.id || ""}-${this.world.holiday}-${this.world.mtrDelay}-${this.world.jam}-${lines}-${this.world.scenario || ""}-${(this.world.suspendedLines || []).join(",")}-${(this.world.closedTunnels || []).join(",")}`;
  }

  settledIntent(agent, intent) {
    if (intent.arriveActivity) {
      return {
        activity: intent.arriveActivity, place: intent.arrivePlace,
        placeId: intent.arrivePlaceId || intent.placeId || null,
        placeType: intent.arrivePlaceType || intent.placeType || null,
        lat: intent.lat, lng: intent.lng,
      };
    }
    if (intent.activity !== "commute" && intent.activity !== "wait") {
      return {
        activity: intent.activity, place: intent.place,
        placeId: intent.placeId || null, placeType: intent.placeType || null,
        lat: intent.lat, lng: intent.lng,
      };
    }
    const place = String(intent.place);
    if (place.includes("返學")) return { activity: "school", place: agent.work.name, placeId: agent.workPlaceId, placeType: agent.workPlaceType };
    if (place.includes("返工") || place.includes("返夜")) return { activity: "work", place: agent.work.name, placeId: agent.workPlaceId, placeType: agent.workPlaceType };
    // Lunch trip out from the workplace: settled state is the meal,
    // and the trip origin is work, not home.
    if (place.includes("午飯途中")) return { activity: "meals", place: `${agent.work.name}附近` };
    if (place.includes("返屋企") || place.includes("放工") || place.includes("放學") || place.includes("放夜")) {
      return { activity: "home", place: this.homeLabel(agent), placeId: agent.homePlaceId, placeType: "home" };
    }
    // Waiting somewhere that is not a trip home stays a wait at that spot,
    // otherwise the card says "home" while the dot sits on the street.
    return { activity: intent.activity, place: intent.place };
  }

  // Place a citizen consistently with their trip segment on snap (spawn,
  // time jump): walkers on their path, waiters at the stop, riders aboard
  // a real vehicle on its geometry. Never a random point near the route.
  placeInTrip(agent, segments, fraction) {
    const totalMins = segments.reduce((sum, seg) => sum + seg.estMins, 0) || 1;
    let target = fraction * totalMins;
    let idx = 0;
    while (idx < segments.length - 1 && target > segments[idx].estMins) {
      target -= segments[idx].estMins;
      idx += 1;
    }
    agent.segments = segments;
    agent.segmentI = idx;
    const seg = segments[idx];
    agent.segment = seg;
    const within = seg.estMins ? Math.max(0, Math.min(1, target / seg.estMins)) : 0;
    if (seg.kind === "ride" && seg.serviceKey) {
      const vehicle = this.findBoardableVehicle(seg, true);
      if (vehicle && vehicle.passengers.size < vehicle.capacity) {
        this.boardVehicle(agent, vehicle, seg);
        return;
      }
      // No vehicle between the stops right now: wait at the boarding stop.
      agent.segmentI = Math.max(0, idx - 1);
      agent.segment = segments[agent.segmentI];
      if (agent.segment.kind !== "wait") {
        agent.segment = { kind: "wait", mode: seg.mode, serviceKey: seg.serviceKey, stop: seg.boardStop, estMins: 5 };
        agent.segments.splice(idx, 0, agent.segment);
        agent.segmentI = idx;
      }
      agent.lat = seg.boardStop.lat;
      agent.lng = seg.boardStop.lng;
      agent.currentKmh = 0;
      return;
    }
    if (seg.kind === "wait") {
      agent.lat = seg.stop.lat;
      agent.lng = seg.stop.lng;
      agent.currentKmh = 0;
      return;
    }
    if (seg.kind === "drive" || (seg.kind === "ride" && seg.mode === "taxi")) {
      const vehicle = this.startRoadVehicle(agent, seg, within);
      if (vehicle) { agent.lat = vehicle.lat; agent.lng = vehicle.lng; }
      return;
    }
    // Walking segment: position along the actual path.
    const cum = pathCumKm(seg.path);
    const pt = pointAtKm(seg.path, cum, within * (cum[cum.length - 1] || 0));
    agent.lat = pt.lat;
    agent.lng = pt.lng;
    seg.distKm = within * (cum[cum.length - 1] || 0);
    seg.cum = cum;
    agent.underground = !!pt.underground;
    agent.currentKmh = agent.walkKmh;
  }

  pickMarital(age, role) {
    if (age < 24) return "single";
    if (role.id === "helper") return "single";
    if (role.id === "retiree") return this.rand() < 0.78 ? "married" : "widowed";
    if (this.rand() < 0.56) return "married";
    return this.rand() < 0.12 ? "divorced" : "single";
  }

  pickKids(role, age, marital) {
    // Children only appear in family situations that make sense.
    if (!role.kids || age < 30 || age > 52) return false;
    if (marital === "single") return this.rand() < 0.04;
    return this.rand() < 0.34;
  }

  pickEducation(age, role) {
    if (["primary", "secondary"].includes(role.id)) return "secondary";
    if (role.id === "university") return "university";
    if (["medical", "teacher", "finance", "civil", "it"].includes(role.id)) {
      return this.rand() < 0.68 ? "university" : "postgrad";
    }
    if (age >= 65) return this.rand() < 0.45 ? "primary" : "secondary";
    return this.rand() < 0.32 ? "university" : "secondary";
  }

  pickOrigin() {
    return ["廣州", "深圳", "上海", "台北", "東京", "首爾", "新加坡", "曼谷", "倫敦", "悉尼"][
      Math.floor(this.rand() * 10)
    ];
  }

  pickHome(hood) {
    // Stay in the neighbourhood, with a short setback from the carriageway.
    // Home scatter stays tight so people never land in landfills, depots or terminals.
    // A valid home must be: on land, residential, and within a realistic road setback.
    const maxAttempts = 12;
    let fallback = safePoint(this.rand, hood.lat, hood.lng, 0.004, isSleepOk);
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < maxAttempts; i += 1) {
      const point = i === 0 ? fallback : safePoint(this.rand, hood.lat, hood.lng, 0.004, isSleepOk);
      const roadD = distanceToRoad(point);
      const hoodD = Math.hypot(point.lat - hood.lat, point.lng - hood.lng);
      // Reject points that are inside the carriageway or too far from any road.
      if (roadD < 0.00008 || roadD > 0.00045) continue;
      const score = hoodD + roadD * 0.4;
      if (score < bestScore) {
        best = point;
        bestScore = score;
      }
    }
    const placed = best || fallback;
    return snapToSuitable(placed.lat, placed.lng, isSleepOk);
  }

  restsAtHome(agent) {
    if (agent.segment && agent.segment.kind !== "atPlace") return false;
    if (["home", "sleep", "chores"].includes(agent.activity)) return true;
    if (agent.activity === "meals" || agent.activity === "work") {
      return String(agent.place).includes("屋企");
    }
    if (agent.activity === "shelter") return String(agent.place).includes("室內");
    return false;
  }

  sleepPredicate(agent) {
    // Tourists sleep in hotels, which are not residential but are valid activity land.
    return agent.role === "tourist" ? isActivityOk : isSleepOk;
  }

  plan(agent, snap) {
    const rawIntent = this.intentFor(agent, this.simTime);
    const intent = openRegistry.places.length
      ? this.enforceCompatibility(agent, rawIntent)
      : this.onLand(rawIntent, agent);
    const settled = this.settledIntent(agent, intent);
    // Home-makers / helpers / retirees spend part of the day on chores and
    // care work at home instead of generic "at home".
    const hour = hourFloat(this.simTime);
    if (settled.activity === "home" && ["helper", "home", "retiree"].includes(agent.role)
      && hour >= 8 && hour < 19.5 && this.dayHash(agent, 913) < 0.2) {
      settled.activity = "chores";
    }
    const prevDest = agent.dest ? { ...agent.dest } : null;
    agent.dest = { lat: intent.lat, lng: intent.lng };
    const nativeTrip = intent.activity === "commute" || intent.activity === "wait";
    const destPoint = nativeTrip ? { lat: intent.lat, lng: intent.lng } : agent.dest;
    const far = kmBetween(agent, destPoint) > 0.25;
    // Snap plans (spawn, time jump, sync-to-now) place the citizen at
    // the state their schedule says they are already in: someone whose
    // intent is lunch at a restaurant is eating there, not commuting
    // to it from wherever the previous snapshot left them. Only a
    // native trip intent (withTravel / commuteSpot, i.e. inside the
    // actual travel window) counts as commuting on a snap. Without
    // this, every far destination read as "commuting" and ~70% of the
    // city showed as commuting at any hour. Live (non-snap) replans
    // still travel when the new destination is far -- but only for a
    // short hop, or when already travelling to that destination.
    // withTravel() already converts a distant destination into a
    // native commute intent while its travel window is open; a far
    // non-native intent means the schedule says the citizen has
    // already arrived. Starting a fresh trip then (late replan after
    // a clock jump, story autoplay, or a stuck wait) made the whole
    // city "commute" at 22:30 (36.9% reported 2026-12-24).
    const destKm = kmBetween(agent, destPoint);
    const alreadyTravellingThere = !snap && agent.segments?.length
      && agent.segment?.kind !== "atPlace" && prevDest
      && kmBetween(prevDest, destPoint) < 0.05;
    // Special situations (severe weather / incidents): a live replan
    // must travel, never teleport. When black rainstorm / T8 sends
    // citizens home, or an incident reroutes them, the far-destination
    // settle below would otherwise snap them across the city in one
    // tick. Instead they take a real trip on existing transport
    // (mode choice already reroutes off suspended lines, closed
    // tunnels and suspended ferries), staggered: some shelter in
    // place first and leave in later quarter-hours, so the whole
    // city does not commute at once and activity shares stay
    // balanced between shelter / commute / home. Modelled estimate.
    const severeWeather = this.world.typhoon >= 8 || this.world.rainstorm >= 2;
    const incident = this.world.mtrDelay || this.world.jam
      || (this.world.suspendedLines || []).length > 0
      || (this.world.closedTunnels || []).length > 0;
    const specialTrip = !snap && far && (severeWeather || incident)
      && agent.role !== "tourist";
    let shelterFirst = false;
    if (specialTrip && severeWeather && !alreadyTravellingThere
      && ["shelter", "home", "sleep"].includes(settled.activity)
      && agent.segment?.kind === "atPlace"
      && !["home", "sleep", "chores"].includes(agent.activity)) {
      // Release cohorts over ~90 minutes: each quarter-hour a new
      // slice leaves; the rest stay indoors where they are.
      const slot = Math.floor((hourFloat(this.simTime) * 60) / 15);
      const release = this.hash(agent.id * 3.1 + 7717);
      const waited = ((slot % 6) + 1) / 6;
      shelterFirst = release > waited;
      if (shelterFirst) {
        settled.activity = "shelter";
        settled.place = `${agent.place || "室內"}（避風雨，稍後返屋企）`;
        settled.lat = agent.lat; settled.lng = agent.lng;
        settled.placeId = null; settled.placeType = "shelter";
        intent.lat = agent.lat; intent.lng = agent.lng;
        agent.dest = { lat: agent.lat, lng: agent.lng };
      }
    }
    const traveling = nativeTrip
      || (far && !snap && (destKm < 1.1 || alreadyTravellingThere
        || (specialTrip && !shelterFirst)));
    const tripKey = traveling
      ? `${settled.activity}|${settled.place}|${destPoint.lat.toFixed(4)},${destPoint.lng.toFixed(4)}`
      : "";
    if (!traveling) {
      this.releaseVehicle(agent);
      agent.segments = [];
      agent.segmentI = 0;
      agent.tripKey = "";
      agent.segment = { kind: "atPlace", mode: "walk" };
      agent.activity = settled.activity;
      agent.place = settled.place;
      agent.arriveActivity = "";
      agent.arrivePlace = "";
      agent.goingTo = settled.place;
      agent.currentKmh = 0;
      // At-place citizens sit on their typed anchor (home / mall / market /
      // park / workplace) with only a small in-footprint offset.
      const atHome = (["sleep", "home", "chores", "shelter"].includes(settled.activity)
        && !String(settled.place).includes("避風雨，稍後返屋企"))
        || (settled.activity === "meals" && settled.place === this.homeLabel(agent))
        || (settled.activity === "work" && settled.place === this.homeLabel(agent));
      const place = settled.placeId ? placeById(settled.placeId) : null;
      const anchor = place && !String(settled.place).includes("避風雨，稍後返屋企")
        ? { lat: place.lat, lng: place.lng }
        : String(settled.place).includes("避風雨，稍後返屋企") ? { lat: agent.lat, lng: agent.lng }
        : atHome && agent.role !== "tourist" ? agent.home : destPoint;
      // Offset stays inside the place footprint (capped 40 m); the drawn
      // point can never drift to a different place than the label.
      const off = this.anchorOffset(agent);
      // Occupants stay inside the place footprint / validated radius
      // (mall occupants within 60 m of the mall point — the Amoy Plaza
      // sea-cloud regression) and on land; shrink toward the anchor
      // until both hold. The anchor itself is a validated place point.
      const radiusM = place?.radiusM || (["mall","park","sports","attraction"].includes(settled.placeType) ? 140 : 90);
      const maxOff = Math.min(0.0011, Math.max(0.00004, (radiusM / 2) / 111000));
      let scale = Math.min(1, maxOff / Math.max(1e-9, Math.hypot(off.lat, off.lng)));
      agent.lat = anchor.lat + off.lat * scale;
      agent.lng = anchor.lng + off.lng * scale;
      while (scale > 0.02 && !isLand(agent.lat, agent.lng)) {
        scale *= 0.4;
        agent.lat = anchor.lat + off.lat * scale;
        agent.lng = anchor.lng + off.lng * scale;
      }
      if (!isLand(agent.lat, agent.lng)) {
        const snapped = snapToSuitable(anchor.lat, anchor.lng, isLand);
        if (kmBetween(snapped, anchor) < 0.055) { agent.lat = snapped.lat; agent.lng = snapped.lng; }
        else { agent.lat = anchor.lat; agent.lng = anchor.lng; }
      }
      agent.dest = { lat: anchor.lat, lng: anchor.lng };
      agent.placeId = settled.placeId || (atHome ? agent.homePlaceId : null);
      agent.placeType = settled.placeType || (atHome ? "home" : agent.placeType);
    } else if (agent.tripKey === tripKey && agent.segments.length && !snap) {
      // Same trip as before: keep segments and any vehicle seat.
      agent.activity = agent.segment.kind === "wait" ? "wait" : "commute";
      agent.place = nativeTrip ? intent.place : this.travelPlace(agent, settled);
      agent.arriveActivity = settled.activity;
      agent.arrivePlace = settled.place;
      agent.goingTo = settled.place;
    } else {
      this.releaseVehicle(agent);
      const origin = snap ? this.tripOrigin(agent, settled, destPoint) : { lat: agent.lat, lng: agent.lng };
      const segments = this.annotateWalkLegs(this.buildTripSegments(agent, origin, destPoint));
      agent.tripKey = tripKey;
      agent.arriveActivity = settled.activity;
      agent.arrivePlace = settled.place;
      agent.destPlaceId = settled.placeId || null;
      agent.destPlaceType = settled.placeType || null;
      agent.goingTo = settled.place;
      agent.place = nativeTrip ? intent.place : this.travelPlace(agent, settled);
      if (snap) {
        this.placeInTrip(agent, segments, 0.15 + this.hash(agent.id + 7) * 0.7);
      } else {
        agent.segments = segments;
        agent.segmentI = 0;
        agent.segment = segments[0];
        this.beginSegment(agent, agent.segment);
      }
      agent.activity = agent.segment.kind === "wait" ? "wait" : "commute";
    }
    agent.placeType = agent.segment.kind !== "atPlace" ? "transit"
      : (settled.placeType || this.inferPlaceType(agent, settled));
    agent.subActivity = this.subActivityFor(agent, settled);
    agent.nextActivity = "";
    agent.nextPlace = "";
    agent.nextWhen = "";
    agent.laterActivity = "";
    agent.laterPlace = "";
    agent.laterWhen = "";
    agent.outActivity = "";
    agent.outPlace = "";
    agent.outWhen = "";
    agent._lookKey = "";
    agent._planKey = this.planKey(agent);
    agent._planSlot = this.planSlot(agent);
    agent._planWorld = this._worldVersion || 0;
    this.refreshMood(agent);
  }

  anchorOffset(agent) {
    // Deterministic small offset (<= ~40 m) so citizens at the same anchor
    // do not stack on one pixel, while staying inside the place footprint.
    const a = this.hash(agent.id + 733) * Math.PI * 2;
    // Uniform disc (sqrt) not a ring: occupants spread through the
    // footprint instead of forming a donut cluster on the anchor.
    const r = Math.sqrt(this.hash(agent.id + 734)) * 0.0011;
    return { lat: Math.sin(a) * r, lng: Math.cos(a) * r };
  }

  tripOrigin(agent, settled, destPoint) {
    if (String(settled.place).includes("午飯")) return { ...agent.work };
    if (settled.place === this.homeLabel(agent)) return { ...agent.work };
    if (settled.activity === "work" || settled.activity === "school") return { ...agent.home };
    return { ...agent.home };
  }

  inferPlaceType(agent, settled) {
    if (agent.segment.kind !== "atPlace") return "transit";
    const place = String(settled.place || "");
    if (place === this.homeLabel(agent) || ["sleep", "home", "chores"].includes(settled.activity)) return "home";
    if (place === agent.mall) return "mall";
    if (place === agent.market) return "market";
    if (place === agent.park) return "park";
    if (settled.activity === "school") return "secondary_school";
    if (settled.activity === "work") return "office";
    if (settled.activity === "hospital") return "hospital";
    if (settled.activity === "meals") return "restaurant";
    if (settled.activity === "shop") return "mall";
    if (settled.activity === "hospital") return "clinic";
    if (settled.activity === "exercise") return "park";
    return "leisure_venue";
  }

  subActivityFor(agent, settled) {
    const h = hourFloat(this.simTime);
    const day = this.simTime.getDay();
    const weekend = day === 0 || day === 6;
    // Micro-actions rotate every ~45 sim-minutes (plan already
    // replans every 15), so a followed citizen visibly moves through
    // small everyday actions without extra per-frame work.
    const roll = this.dayHash(agent, 921 + Math.floor(h / 0.75));
    const pick = (list) => list[Math.floor(roll * list.length) % list.length];
    if (agent.segment.kind === "wait") return pick(["等車", "排隊等車", "睇班次顯示屏", "碌手機等車", "企喺站牌隔籬等車"]);
    if (agent.segment.kind === "ride") return pick(["乘車中", "碌手機", "聽歌", "望住窗外", "瞓一陣", "讓座俾長者", "捉實扶手"]);
    if (agent.segment.kind === "drive") return pick(["揸緊車", "等燈位", "跟住車流慢慢行"]);
    if (["walkToStop", "walkToDest", "walk"].includes(agent.segment.kind)) {
      if (this.world.rain) return pick(["擔住遮行", "避開水氹行", "行簷篷底"]);
      return pick(["步行中", "急步行", "邊行邊碌手機", "聽住歌行", "拎住外賣行", "推住買餸車行"]);
    }
    const atHome = settled.place === this.homeLabel(agent);
    const month = this.simTime.getMonth() + 1;
    const date = this.simTime.getDate();
    // Seasonal / calendar texture, derived from the simulated date.
    if (settled.activity === "shop" && month === 1 && date >= 15 && roll < 0.3) return "行年宵花市";
    if (settled.activity === "leisure" && month === 2 && date <= 15 && roll < 0.3) return "拜年派利是";
    if (settled.activity === "leisure" && month === 9 && roll < 0.25) return "賞月／食月餅";
    if (settled.activity === "nightlife" && month === 10 && date === 31) return "蘭桂坊萬聖節";
    if (settled.activity === "school" && month >= 4 && month <= 5 && agent.role === "secondary") return "DSE考試／溫書";
    if (settled.activity === "leisure" && month === 9 && agent.role === "university" && roll < 0.3) return "迎新活動";
    if (settled.activity === "meals" && month === 6 && agent.role === "university" && roll < 0.2) return "畢業聚餐";
    if (settled.activity === "exercise" && month >= 6 && month <= 8 && roll < 0.35) return "游水／沙灘";
    if (settled.activity === "meals" && (month === 12 || month === 1) && h >= 18 && roll < 0.25) return "打邊爐";
    if (settled.activity === "shop" && date >= 28 && roll < 0.2) return "出糧購物";
    if (settled.activity === "leisure" && this.world.hot && roll < 0.3) return "商場涼冷氣";
    if (settled.activity === "hospital" && h >= 12 && h < 14) return "探病時間";
    if (settled.activity === "leisure" && h >= 18 && roll < 0.15) return "同朋友食飯";
    if (settled.activity === "meals" && weekend && h >= 18 && roll < 0.12) return "飲宴／聚餐";
    // Street-level life by role and hour.
    if (agent.role === "cleaning" && h >= 4 && h < 7) return "清晨掃街／收垃圾";
    if (agent.role === "construction" && h >= 8 && h < 18) return pick(["地盤工作", "紮棚／吊運", "地盤午膳"]);
    if (agent.role === "gig" && ((h >= 11.5 && h < 14) || (h >= 18 && h < 21))) return "外賣高峰送餐";
    if (/補習社/.test(String(settled.place))) return pick(["上補習班", "做補習功課", "等家長接放學"]);
    if (/接放學/.test(String(settled.place))) return "校門等小朋友放學";
    if (/夜市|廟街/.test(String(settled.place))) return pick(["行夜市", "排隊買串燒", "食宵夜小食", "睇檔口熱鬧"]);
    if (/倒數/.test(String(settled.place))) return pick(["等除夕倒數", "影維港夜景", "同朋友等煙花"]);
    if (/凌晨落貨/.test(String(settled.place))) return pick(["凌晨落貨", "開檔準備", "搬食材入街市"]);
    if (settled.activity === "shop" && h >= 7 && h < 11 && roll < 0.35) return "街市排隊買餸";
    if (settled.activity === "meals" && h >= 12 && h < 14 && !atHome && roll < 0.35) return "茶餐廳排隊等位";
    if (this.world.rain && ["leisure", "outing", "exercise"].includes(settled.activity)) return "落雨轉去室內避雨";
    if (agent.role === "catering" && h >= 5 && h < 8) return "茶餐廳開檔／焗包";
    if (day === 6 && h >= 8 && h < 13 && settled.activity === "leisure" && roll < 0.08) return "賣旗籌款";
    if (agent.role === "retiree" && h >= 6 && h < 10 && settled.activity === "exercise" && roll < 0.1) return "晨運／執紙皮回收";
    switch (settled.activity) {
      case "sleep": return h >= 12 && h < 17 ? "瞓晏覺" : "瞓覺";
      case "home":
        if (h >= 6 && h < 8.5) return pick(["刷牙洗面", "換衫出門", "沖涼", "食早餐"]);
        if (agent.role === "primary" || agent.role === "secondary") {
          return pick(["做功課", "溫書", "打機", "睇電視", "興趣班功課"]);
        }
        if (agent.hasKids && h >= 17 && h < 21) return pick(["陪小朋友", "幫小朋友沖涼", "睇電視", "碌手機"]);
        return pick(["睇電視", "碌手機", "沖涼", "瞓晏覺", "睇書", "聽音樂", "休息",
          "打機", "煲劇", "玩貓狗", "打麻雀", "執屋", "晾衫", "煲水沖茶", "做伸展運動", "同屋企人傾偈", "網購碌手機", "聽收音機"]);
      case "chores":
        return pick(agent.hasKids
          ? ["照顧小朋友", "清潔", "洗衫", "整理屋企", "接送小朋友", "倒垃圾／回收", "陪小朋友做功課", "摺衫", "抹窗"]
          : ["清潔", "洗衫", "照顧長者", "整理屋企", "準備食材", "倒垃圾／回收", "維修家居", "晾衫", "吸塵拖地", "買餸返嚟執雪櫃"]);
      case "meals":
        if (atHome) return h < 10 ? pick(["食早餐", "沖咖啡"]) : pick(["煮飯", "食住家飯", "煲湯", "煮麵"]);
        if (h >= 7 && h < 11) return pick(["飲茶食點心", "茶餐廳早餐", "食腸粉", "食菠蘿包飲奶茶", "食粥配油炸鬼", "買外賣早餐"]);
        if (h >= 11 && h < 15) return pick(["食茶餐廳", "飲茶", "食飯盒", "食快餐", "食米線", "同同事食晏", "食兩餸飯", "買外賣返公司食"]);
        return pick(["食晚飯", "打邊爐", "食燒味飯", "同屋企人食飯", "食大排檔", "食糖水", "宵夜食串燒"]);
      case "work":
        if (atHome) return "在家工作";
        if (agent.role === "gig") return pick(["送外賣", "速遞派件"]);
        if (agent.role === "driver") return pick(["揸車送貨", "等貨", "入油／充電"]);
        if (agent.role === "teacher") return pick(["上堂教書", "改簿", "開會", "備課", "睇住學生小息", "同家長傾電話"]);
        if (agent.role === "medical") return pick(["巡房", "睇症", "交更", "派藥", "寫病歷", "安撫病人家屬"]);
        if (agent.jobTitle === "disney_cast_member") return pick(["招呼遊客", "操作遊樂設施", "巡遊表演準備", "售票驗票"]);
        if (agent.jobTitle === "ocean_park_staff") return pick(["招呼遊客", "照顧動物", "操作纜車", "售票驗票"]);
        if (agent.role === "retail") return pick(["招呼客人", "上架補貨", "收銀", "整理貨架"]);
        if (agent.role === "catering") return pick(["落單", "傳菜", "沖奶茶", "收枱抹枱", "廚房備料"]);
        if (agent.role === "construction") return pick(["地盤工作", "紮棚／吊運", "量度開線", "搬物料"]);
        if (agent.role === "cleaning") return pick(["掃街", "倒垃圾", "抹欄杆", "清洗街道"]);
        if (agent.role === "office" || agent.role === "finance" || agent.role === "professional") return pick(["開會", "處理電郵", "趕報告", "同客開視像會議", "茶水間沖咖啡"]);
        return pick(["工作", "開會", "處理電郵", "趕報告", "同客開視像會議", "茶水間沖咖啡", "覆訊息", "整理文件"]);
      case "school":
        return agent.role === "primary" || agent.role === "secondary"
          ? pick(["上堂", "小息", "考試", "體育堂", "補習", "食小食部", "圖書館借書", "課外活動", "同同學傾專題研習"])
          : pick(["上堂", "溫書", "做project", "圖書館自修", "趕功課", "同同學討論", "食飯堂"]);
      case "shop":
        if (this.world.typhoon >= 8) return "買物資";
        if (h >= 7 && h < 12) return pick(["買餸", "街市買菜", "買早餐"]);
        return pick(["購物", "辦事", "買日用品", "網購取件", "便利店買嘢", "銀行／郵局辦事", "剪頭髮", "格價", "排隊俾錢", "試衫", "買餸煮晚飯", "藥房買嘢"]);
      case "leisure":
        if (weekend && day === 0 && h >= 9 && h < 13) return pick(["返教會", "去廟拜神", "飲茶聚會"]);
        return pick(["行街", "睇戲", "唱K", "探親戚", "約會", "圖書館睇書", "打麻雀", "board game", "海旁散步", "影相打卡", "行市集", "同朋友飲咖啡", "夾公仔"]);
      case "exercise":
        if (h < 9) return pick(["晨運", "耍太極", "跑步", "放狗"]);
        return pick(["做運動", "健身", "瑜伽", "打波", "行山", "游水", "跑步", "踩單車", "打羽毛球", "拉筋熱身"]);
      case "hospital":
        return pick(["覆診", "睇醫生", "牙醫", "中醫", "物理治療", "藥房買藥", "捐血", "等叫籌", "量血壓", "陪屋企人覆診"]);
      case "nightlife":
        return pick(["飲嘢", "唱K", "食宵夜", "打機", "睇波", "同朋友傾偈", "食串燒飲啤酒"]);
      case "outing":
        if (/機場/.test(String(settled.place))) return "機場出入境／送機";
        if (/羅湖|落馬洲|深圳灣|口岸|過關/.test(String(settled.place))) {
          return weekend ? "北上消費" : "過關";
        }
        return pick(["睇活動", "出遊", "聚會", "義工服務", "睇樓", "影相", "排隊入場", "買手信"]);
      case "shelter": {
        // Specific reason from world state + where they actually are.
        const place = String(settled.place || "");
        const inMall = /商場|廣場|中心/.test(place) && !atHome;
        if (this.world.typhoon >= 8) return atHome ? "颱風留家" : "颱風下留喺室內";
        if (this.world.rainstorm >= 3) return atHome ? "黑雨留家" : "黑雨下留喺室內";
        if (this.world.rainstorm === 2) return inMall ? "紅雨，喺商場避雨" : "紅雨避雨";
        if (this.world.rainstorm >= 1) return inMall ? "喺商場避雨" : "簷篷下避雨";
        if (this.world.hot) return inMall ? "酷熱，喺商場避暑" : "酷熱避暑";
        if (this.world.cold) return "寒冷，留喺室內";
        if (this.world.typhoon >= 1) return "颱風訊號下留喺室內";
        return "留喺室內等天氣好轉";
      }
      case "northbound":
        return pick(["深圳食飯購物", "北上飲茶", "深圳商場行街", "北上探親", "深圳按摩／剪頭髮"]);
      case "outbound":
        return pick(["外遊中", "旅行中", "外地探親", "出國公幹／旅行"]);
      default:
        return ACTIVITIES[settled.activity]?.label || "";
    }
  }

  travelPlace(agent, intent) {
    const home = this.homeLabel(agent);
    if (intent.place === home || ["home", "sleep", "shelter"].includes(intent.activity) || String(intent.place).includes("屋企")) {
      return "返屋企途中";
    }
    if (intent.activity === "work") return "返工途中";
    if (intent.activity === "school") return "返學途中";
    return `前往${intent.place}`;
  }

  intentFor(agent, date) {
    return this.withTravel(agent, date, this.rawIntent(agent, date));
  }

  rawIntent(agent, date) {
    // Daily offsets key off the date being asked about (itinerary and
    // lookahead ask about other times), not just the current sim day.
    this._intentDay = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
    const h = hourFloat(date);
    this._intentHour = h;
    const rest = isRestDay(date, this.world);
    const w = this.world;
    const home = { ...agent.home, place: this.homeLabel(agent), activity: h < 6.5 || h >= 24.6 ? "sleep" : "home" };

    if (w.typhoon >= 8 || w.rainstorm >= 3) {
      if (scheduleOf(agent) === "driver" && w.typhoon < 10) {
        return this.spot(agent.work, "shelter", agent.work.name);
      }
      if (h > 7 && h < 11 && w.typhoon === 8 && this.dayHash(agent, 51) < 0.08) {
        return this.spot(this.nudge(agent, POIS.supermarket.lat, POIS.supermarket.lng, 0.03, 51), "shop", "超市 / 街市");
      }
      return { ...home, activity: this.isSleepTime(agent, h, rest, 7.2) ? "sleep" : "shelter", place: `${agent.homeName}室內` };
    }

    if (w.rainstorm === 2 && ["primary", "secondary", "kindergarten"].includes(agent.role) && !rest) {
      // Red rainstorm: EDB suspends classes; students stay home.
      return { ...home, activity: this.isSleepTime(agent, h, rest, 8) ? "sleep" : "home", place: `${agent.homeName}室內（停課）` };
    }
    // Across-the-border states override the Hong Kong routine:
    // multi-day outbound travel first, then northbound day trips.
    // Citizens only -- tourists are already visitors here.
    const crossBorder = this.crossBorderIntent(agent, date, h, rest);
    if (crossBorder) return crossBorder;
    const base = this.roleIntent(agent, h, rest, w);
    const intent = this.maybeFamily(agent, h, rest)
      || this.maybeEvent(agent, h, rest, base)
      || this.maybeFestival(agent, date, h, base)
      || this.maybeHabit(agent, date, h, rest, base)
      || this.maybeNightLife(agent, h, base)
      || this.maybeCityLife(agent, date, h, rest, base)
      || this.maybeDepth(agent, date, h, rest, base)
      || this.maybeRealism(agent, date, h, rest, base)
      || this.maybeVitality(agent, date, h, rest, base)
      || this.maybeErrand(agent, h, rest, base)
      || base;
    return this.maybeCompanion(agent, date, h, rest, intent);
  }

  // Northbound day trips （北上消費） and multi-day outbound travel
  // （外遊）, modelled estimates calibrated to border/outbound
  // statistics (see ACTIVITY_TARGETS comment in data.js). Position
  // and label agree by anchoring at the real crossing point and
  // labelling the citizen as departed -- never a fake Shenzhen or
  // overseas position presented as Hong Kong. Household members
  // share the trip roll/timing so families travel together.
  crossBorderIntent(agent, date, h, rest) {
    if (agent.role === "tourist") return null;
    const key = agent.householdId || agent.id;
    const day = this._intentDay ?? 0;
    const kh = (salt) => this.hash(key * 3.17 + salt * 131.7 + day * 7.31);
    const month = date.getMonth() + 1;
    const dom = date.getDate();
    const xmasNy = (month === 12 && dom >= 24) || (month === 1 && dom <= 2);
    const summer = month === 7 || month === 8;
    const holiday = this.isPublicHoliday() || xmasNy;

    // --- Outbound multi-day travel （外遊） ---
    // A stable trip cycle per household: a 2-4 day trip inside a
    // ~150-day cycle is ~2% of residents abroad on a typical day
    // (resident air departures ~11.7M in 2025). Holiday seasons add
    // a coherent 5-day-block cohort on top.
    if (agent.role !== "helper") {
      const cycle = 150;
      const start = this.hash(key * 5.31 + 4242) * cycle;
      const dur = 2 + Math.floor(this.hash(key * 7.77 + 4243) * 3);
      const pos = ((day % cycle) + cycle) % cycle;
      const inCycleTrip = pos >= start && pos < start + dur;
      const block = Math.floor(day / 5);
      const seasonExtra = xmasNy ? 0.022 : summer ? 0.012 : holiday ? 0.01 : 0;
      const inSeasonTrip = seasonExtra > 0
        && this.hash(key * 9.13 + block * 17.7 + 4244) < seasonExtra;
      if (inCycleTrip || inSeasonTrip) {
        const anchor = kh(4301) < 0.78 ? POIS.airport
          : kh(4301) < 0.9 ? POIS.hzmb : POIS.westKowloon;
        return {
          lat: anchor.lat, lng: anchor.lng, activity: "outbound",
          place: `${anchor.name}出發・外遊中（唔喺香港）`,
          placeType: "absent",
        };
      }
    }

    // --- Northbound day trip （北上消費） ---
    const dow = date.getDay();
    let share = dow === 6 ? 0.045 : dow === 0 ? 0.038 : 0.016;
    if (holiday) share = Math.max(share, 0.055);
    if (xmasNy) share = Math.max(share, 0.05);
    // Weekday eligibility: people at work/school mostly cannot go;
    // retirees, home-makers and students on break can. Weekend
    // shift workers (retail/catering/medical/night) go less.
    let elig = 1;
    if (!rest && !holiday) {
      elig = ["retiree", "home", "university"].includes(agent.role) ? 1
        : agent.role === "helper" || agent.role === "primary" || agent.role === "secondary" ? 0
        : 0.22;
    } else if (["retail", "catering", "medical", "night", "security"].includes(agent.role)) {
      elig = 0.5;
    }
    if (agent.role === "helper" && dow !== 0 && !holiday) elig = 0;
    if (elig <= 0 || kh(4401) >= share * elig) return null;
    const borders = [
      [POIS.loWu, 0.32], [POIS.lokMaChau, 0.59], [POIS.szBay, 0.77],
      [POIS.heungYuenWai, 0.89], [POIS.hzmb, 0.95], [POIS.westKowloon, 1],
    ];
    const roll = kh(4402);
    const border = (borders.find(([, cum]) => roll < cum) || borders[borders.length - 1])[0];
    const departHome = (rest || holiday ? 7.8 : 8.4) + kh(4403) * 2.6;
    const crossAt = departHome + 0.9;
    const returnStart = 18.0 + kh(4404) * 3.6;
    const homeAt = returnStart + 1.1;
    if (h < departHome) {
      return this.spot(agent.home,
        this.isSleepTime(agent, h, rest, departHome - 0.6) ? "sleep" : "home",
        this.homeLabel(agent));
    }
    if (h < crossAt) {
      // Border flow rhythm (modelled estimate): Saturday/holiday
      // mornings and Sunday/holiday evenings queue at the control
      // points; weekday crossings are comparatively smooth.
      const queueOut = (rest || holiday) && h >= 8.5 && h < 11.5;
      const trip = this.commuteSpot(agent, border,
        queueOut ? `${border.name}過關排隊（北上人潮）` : `北上途中（往${border.name}）`);
      trip.arriveActivity = "northbound";
      trip.arrivePlace = `${border.name}過關・北上消費（已離港）`;
      trip.arrivePlaceType = "border";
      return trip;
    }
    if (h < returnStart) {
      return {
        lat: border.lat, lng: border.lng, activity: "northbound",
        place: `${border.name}過關・北上消費（已離港）`,
        placeType: "border",
      };
    }
    if (h < homeAt) {
      const queueBack = (rest || holiday) && h >= 18.5 && h < 21.5;
      const trip = this.commuteSpot(agent, agent.home,
        queueBack ? `${border.name}返港過關排隊` : `北上返港途中（經${border.name}）`);
      trip.arriveActivity = "home";
      trip.arrivePlace = this.homeLabel(agent);
      trip.arrivePlaceType = "home";
      return trip;
    }
    return this.spot(agent.home, h >= 23.2 ? "sleep" : "home", this.homeLabel(agent));
  }

  maybeFestival(agent, date, h, base) {
    // Festival crowds only on the real calendar dates (lunar table in
    // details.js); replaces idle/leisure time, never work/school/sleep.
    if (!base || ["sleep", "work", "school", "shelter"].includes(base.activity)) return null;
    const fest = festivalOn(date, "zh-HK");
    if (!fest || h < fest.hours[0] || h >= fest.hours[1]) return null;
    const bias = agent.role === "tourist" ? 1.6 : agent.age >= 65 ? 0.7 : 1;
    if (this.dayHash(agent, 777) >= fest.share * bias) return null;
    return this.spot(this.nudge(agent, fest.lat, fest.lng, 0.01, 78), "outing", fest.place);
  }

  maybeHabit(agent, date, h, rest, base) {
    // Persistent habits bias idle-time choices (yum cha, after-work
    // run, wet-market shopping, Friday night out, weekend hike).
    if (!base || !["home", "chores"].includes(base.activity)) return null;
    const habits = agent.habits || [];
    const dow = date.getDay();
    if (habits.includes("yumcha") && h >= 8 && h < 11 && this.dayHash(agent, 801) < 0.2) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.014, 81), "meals", `${agent.homeName}茶樓`);
    }
    if (habits.includes("market") && h >= 7.5 && h < 11 && this.dayHash(agent, 802) < 0.18) {
      return this.spot(agent.marketPos, "shop", agent.market);
    }
    if (habits.includes("run") && h >= 18.4 && h < 20.6 && this.dayHash(agent, 803) < 0.16) {
      return this.spot(agent.parkPos, "exercise", agent.park);
    }
    if (habits.includes("earlyBird") && h >= 6.2 && h < 8.6 && this.dayHash(agent, 804) < 0.25) {
      return this.spot(agent.parkPos, "exercise", agent.park);
    }
    if (habits.includes("friday") && dow === 5 && h >= 20.5 && h < 24 && agent.age >= 18
      && this.dayHash(agent, 805) < 0.4) {
      return this.spot(this.nudge(agent, POIS.lkf.lat, POIS.lkf.lng, 0.01, 82), "nightlife", "蘭桂坊 / 酒吧區");
    }
    if (habits.includes("hike") && rest && h >= 8.5 && h < 15 && this.dayHash(agent, 806) < 0.14) {
      return this.spot(this.nudge(agent, 22.428, 114.231, 0.02, 83), "exercise", "麥理浩徑");
    }
    if (habits.includes("cafe") && rest && h >= 14 && h < 17.5 && this.dayHash(agent, 807) < 0.25) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.014, 84), "leisure", `${agent.homeName}咖啡店`);
    }
    if (habits.includes("mahjong") && rest && h >= 14 && h < 18 && agent.age >= 35
      && this.dayHash(agent, 808) < 0.22) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 85), "leisure", `${agent.homeName}麻雀館`);
    }
    return null;
  }

  maybeNightLife(agent, h, base) {
    // Deep-night city: convenience stores, wholesale markets, shift
    // changeovers. Only for people already awake/out at that hour.
    if (h >= 5 || !base || ["sleep", "shelter"].includes(base.activity)) return null;
    if (agent.jobTitle && /批發|街市|清潔|麵包|郵差/.test(agent.jobLabel || "") && h >= 2.5) return base;
    // Only people already out late pop into a convenience store;
    // at-home leisure and nightlife itself stay what they are (the
    // old conversion manufactured ~2% shopping at midnight and ate
    // the post-midnight nightlife share).
    if (["leisure", "shop", "meals"].includes(base.activity)
      && base.place !== this.homeLabel(agent)
      && this.dayHash(agent, 809) < 0.18) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.01, 86),
        "shop", `${agent.homeName}便利店`);
    }
    return null;
  }

  maybeCompanion(agent, date, h, rest, intent) {
    // Follower mirrors the leader's leisure-type intent so couples /
    // friends / family share the same place and segment timing.
    if (!agent.companionLeaderId || this._companionDepth) return intent;
    if (!["home", "chores", "leisure", "shop", "exercise", "meals", "outing"].includes(intent.activity)) return intent;
    const leader = this._agentById?.get(agent.companionLeaderId);
    if (!leader) return intent;
    // Cache leader intents per timestamp: many followers/day-plan
    // rows ask about the same leader at the same time.
    const cacheKey = `${date.getTime()}|${leader.id}`;
    if (!this._leaderIntentCache || this._leaderIntentCache.size > 4000) {
      this._leaderIntentCache = new Map();
    }
    let leaderIntent = this._leaderIntentCache.get(cacheKey);
    if (!leaderIntent) {
      this._companionDepth = 1;
      try { leaderIntent = this.rawIntent(leader, date); } finally { this._companionDepth = 0; }
      this._leaderIntentCache.set(cacheKey, leaderIntent);
    }
    if (!leaderIntent || !["leisure", "shop", "outing", "exercise", "nightlife", "meals"].includes(leaderIntent.activity)) {
      return intent;
    }
    // Weekend leisure togetherness is strongest; weekday evenings less.
    const togetherP = rest ? 0.5 : h >= 18 ? 0.35 : 0.18;
    if (this.dayHash(agent, 810) >= togetherP) return intent;
    return {
      lat: leaderIntent.lat, lng: leaderIntent.lng,
      activity: leaderIntent.activity, place: leaderIntent.place,
      placeId: leaderIntent.placeId || null, placeType: leaderIntent.placeType || null,
    };
  }

  maybeCityLife(agent, date, h, rest, base) {
    // Batch-3 city-life flows. Only replaces idle/leisure time, never
    // work/school/sleep; shares are labelled model estimates.
    if (!base || ["sleep", "work", "school", "shelter"].includes(base.activity)) return null;
    const w = this.world;
    // Pre-typhoon supermarket rush (signal 1/3, afternoon/evening).
    if ((w.typhoon === 1 || w.typhoon === 3) && h >= 14 && h < 21 && agent.age >= 18
      && this.dayHash(agent, 910) < 0.05) {
      return this.spot(agent.mallPos, "shop", "超市（打風前入貨）");
    }
    // Horse racing flows + betting branches.
    const race = racingDay(date, "zh-HK");
    if (race && h >= race.hours[0] && h < race.hours[1] && agent.age >= 18) {
      if (this.dayHash(agent, 911) < 0.006) {
        return this.spot(this.nudge(agent, race.lat, race.lng, 0.008, 91), "outing", race.place);
      }
      if (this.dayHash(agent, 912) < 0.004) {
        return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.01, 92), "leisure", `${agent.homeName}投注站`);
      }
    }
    // Exam season: students to library study rooms in the evening.
    // No secondary-pupil study rooms on public holidays or in the
    // Christmas school break; university students may still revise.
    if (examSeason(date, "zh-HK") && ["secondary", "university"].includes(agent.role)
      && !(agent.role === "secondary" && (this.isPublicHoliday() || this.isSchoolBreak()))
      && h >= 16 && h < 21.5
      && this.dayHash(agent, 913) < (agent.role === "university" ? 0.08 : 0.06)) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.014, 93), "school", `${agent.homeName}圖書館自修室`);
    }
    // After-work wet-market discount rush.
    if (!rest && marketDiscountHour(h) && agent.age >= 25
      && (agent.habits || []).includes("market") && this.dayHash(agent, 914) < 0.16) {
      return this.spot(agent.marketPos, "shop", agent.market);
    }
    // Weekend hiking/camping, weather-gated; wet weather disperses.
    if (rest && h >= 8.5 && h < 15.5 && (agent.hobby === "hike" || (agent.habits || []).includes("hike"))) {
      const flow = hikingFlow(date, w, "zh-HK");
      if (!flow.wet && this.dayHash(agent, 915) < 0.18 * flow.level) {
        return this.spot(this.nudge(agent, 22.428, 114.231, 0.02, 94), "exercise", "麥理浩徑");
      }
      if (flow.wet && this.dayHash(agent, 916) < 0.10) {
        return this.spot(agent.mallPos, "shop", agent.mall);
      }
    }
    // Dawn logistics: awake night/cleaning/market workers only.
    if (h >= 2.5 && h < 6.5 && /清潔|街市|批發|貨車|司機/.test(agent.jobLabel || "")) {
      return this.spot(agent.marketPos, "work", `${agent.market}落貨`);
    }
    return null;
  }

  // Realism batch (owner-approved 2026-12-24, labelled estimates):
  // weather behaviour, payday consumption cycle, weekend island
  // ferry queues. Only replaces idle/leisure time, never
  // work/school/sleep, and shares are small so activity targets hold.
  maybeRealism(agent, date, h, rest, base) {
    if (!base || ["sleep", "work", "school", "shelter", "commute", "wait"].includes(base.activity)) return null;
    const w = this.world;
    const idle = ["home", "chores", "leisure", "exercise", "shop", "outing"].includes(base.activity);
    if (!idle) return null;

    // Weekend island ferry queues: Saturday/Sunday mornings queue
    // at Central piers for Cheung Chau / Lamma / Mui Wo; Sunday
    // evening return queues at the island piers. Full ferries
    // leave people waiting for the next sailing.
    const dow = date.getDay();
    if ((dow === 6 || dow === 0) && agent.role !== "tourist" && h >= 8.5 && h < 11.5
      && this.dayHash(agent, 980) < 0.012) {
      const dest = ["長洲", "南丫島", "梅窩"][Math.floor(this.dayHash(agent, 981) * 3)];
      return this.spot(this.nudge(agent, 22.2866, 114.15, 0.004, 98),
        "wait", `中環碼頭排隊上船（往${dest}，假日人潮）`);
    }
    if (dow === 0 && agent.role !== "tourist" && h >= 16.5 && h < 19.5
      && this.dayHash(agent, 982) < 0.01) {
      const from = ["長洲碼頭", "榕樹灣碼頭", "梅窩碼頭"][Math.floor(this.dayHash(agent, 983) * 3)];
      const coords = { "長洲碼頭": [22.2085, 114.0278], "榕樹灣碼頭": [22.2262, 114.1112], "梅窩碼頭": [22.2653, 113.9968] }[from];
      return this.spot(this.nudge(agent, coords[0], coords[1], 0.004, 99),
        "wait", `${from}排隊返中環（假日人潮）`);
    }

    // Weather behaviour: rain empties parks/streets into malls and
    // home; heat pushes people to air-conditioned malls; cold
    // snaps mean hotpot and staying in. Rainstorm/typhoon extremes
    // are handled earlier in rawIntent.
    const raining = w.rainstorm >= 1 || (w.rainIntensity || 0) > 0.3;
    if (raining && ["exercise", "outing"].includes(base.activity)
      && this.dayHash(agent, 984) < 0.55) {
      return this.dayHash(agent, 985) < 0.5
        ? this.spot(agent.mallPos, "leisure", `${agent.mall}避雨行街`)
        : this.spot(agent.home, "home", this.homeLabel(agent));
    }
    if (w.hot && h >= 11 && h < 17 && ["exercise", "outing", "leisure"].includes(base.activity)
      && base.place !== agent.mall && this.dayHash(agent, 986) < 0.3) {
      return this.spot(agent.mallPos, "leisure", `${agent.mall}涼冷氣`);
    }
    if (w.cold && h >= 17.5 && h < 21.5 && ["leisure", "outing", "exercise"].includes(base.activity)
      && this.dayHash(agent, 987) < 0.3) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 97),
        "meals", `${agent.homeName}打邊爐（天冷）`);
    }

    // Payday consumption cycle (labelled estimate): most salaries
    // land late-month; shopping/dining out lifts around month-end
    // and the first days, and dips mid-month. Small share of idle
    // time only -- this is a rhythm, not a spending claim.
    const dom = date.getDate();
    const paydayWindow = dom >= 28 || dom <= 5;
    if (paydayWindow && agent.age >= 18 && ["home", "chores"].includes(base.activity)
      && h >= 17.5 && h < 21.5 && this.dayHash(agent, 988) < 0.06) {
      return this.dayHash(agent, 989) < 0.55
        ? this.spot(agent.mallPos, "shop", `${agent.mall}出糧購物`)
        : this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.014, 96),
          "meals", `${agent.homeName}出糧食好啲`);
    }
    return null;
  }

  // City vitality flows (owner-approved 2026-12-25, labelled model
  // estimates): school dismissal into tutoring, market and cha
  // chaan teng queues by hour, night-market supper, dawn logistics
  // for awake shift workers, festival countdown crowds. Meal flows
  // only relabel people already eating / out at night, never add a
  // second lunch or dinner (duplicate-main-meal guard); tutoring
  // ends by 19:00 so the 19:30 school share stays calibrated.
  maybeVitality(agent, date, h, rest, base) {
    if (!base || agent.role === "tourist" || ["sleep", "work", "school", "shelter", "commute", "wait"].includes(base.activity)) return null;
    const month = date.getMonth() + 1, dom = date.getDate();
    if (month === 12 && dom === 31 && h >= 20 && agent.age >= 12
      && this.dayHash(agent, 990) < 0.05) {
      return this.spot(this.nudge(agent, 22.293, 114.169, 0.008, 88),
        "outing", "尖沙咀海旁除夕倒數");
    }
    if (!rest && !this.isSchoolBreak() && !this.isPublicHoliday()) {
      if (["primary", "secondary"].includes(agent.role) && h >= 15.5 && h < 19
        && ["home", "leisure", "chores"].includes(base.activity)
        && this.dayHash(agent, 991) < 0.25) {
        return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 89),
          "school", `${agent.homeName}補習社`);
      }
      if (agent.hasKids && h >= 15 && h < 17.5
        && ["home", "chores", "leisure"].includes(base.activity)
        && this.dayHash(agent, 992) < 0.08) {
        return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 90),
          "outing", `${agent.homeName}校門接放學`);
      }
    }
    if (base.activity === "shop" && h >= 7 && h < 11 && agent.age >= 25
      && this.dayHash(agent, 993) < 0.25) {
      return this.spot(agent.marketPos, "shop", `${agent.market}（朝早排隊買餸）`);
    }
    // Lunch queue is a sub-action/note only: relabelling the place
    // would split one lunch into extra meals rows in the day plan.
    // Night-market supper from 22:00 (after the dinner window), only
    // adults already out eating / nightlife (no extra dinner).
    if (h >= 22 && agent.age >= 18
      && ["home", "leisure", "nightlife", "meals"].includes(base.activity)
      && this.dayHash(agent, 995) < 0.035) {
      const temple = this.dayHash(agent, 996) < 0.4
        && Math.hypot(agent.home.lat - 22.306, agent.home.lng - 114.17) < 0.07;
      return temple
        ? this.spot(this.nudge(agent, 22.306, 114.17, 0.005, 92), "meals", "廟街夜市宵夜")
        : this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 93),
          "meals", `${agent.homeName}大排檔宵夜`);
    }
    if (h >= 3 && h < 6.5 && ["catering", "driver", "gig", "cleaning"].includes(agent.role)
      && ["leisure", "shop", "meals", "outing"].includes(base.activity)) {
      return this.spot(agent.marketPos, "work", `${agent.market}凌晨落貨／開檔`);
    }
    return null;
  }

  // Depth layer (owner-approved 2026-12-25, labelled model
  // estimates): congestion reroute/retime, income-and-payday
  // spending, neighbourhood shop rhythm, weather/festival plan
  // changes, and incident reaction chains. Small shares of idle or
  // commuting time only; work/school/sleep are never replaced, so
  // activity targets hold. Deterministic dayHash rolls, no extra
  // per-frame work.
  maybeDepth(agent, date, h, rest, base) {
    if (!base || agent.role === "tourist") return null;
    const w = this.world;
    const incident = w.mtrDelay || w.jam || (w.suspendedLines || []).length
      || (w.closedTunnels || []).length;
    const raining = w.rainstorm >= 1 || (w.rainIntensity || 0) > 0.3;

    // Incident reaction chain + congestion reroute/retime: check
    // phone, message family, switch mode, queue for taxi, or work
    // from home. Commuting citizens only, small share.
    if (incident && ["commute", "wait"].includes(base.activity)
      && this.dayHash(agent, 1101) < 0.16) {
      const stage = this.dayHash(agent, 1102);
      if (stage < 0.3) {
        return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.01, 111),
          "wait", `${agent.homeName}站外睇交通消息，通知屋企人會遲`);
      }
      if (stage < 0.55) {
        return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 112),
          "commute", `${agent.homeName}改搭巴士／小巴避開擠塞`);
      }
      if (stage < 0.75) {
        return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.008, 113),
          "wait", `${agent.homeName}的士站排隊（交通受阻改路）`);
      }
      if (stage < 0.88 && ["office", "finance", "it", "civil"].includes(agent.role)) {
        return this.spot(agent.home, "home", `${agent.homeName}屋企工作（交通受阻）`);
      }
      return this.spot(agent.home, "home", `${agent.homeName}延遲出門等擠塞緩和`);
    }

    if (["sleep", "work", "school", "shelter", "commute", "wait"].includes(base.activity)) return null;
    const idle = ["home", "chores", "leisure", "exercise", "shop", "outing", "meals"].includes(base.activity);
    if (!idle) return null;

    // Weather/festival plan change: festival outdoor plans move
    // indoors when it rains; fine festival evenings draw people out.
    const fest = festivalOn(date, "zh-HK");
    if (fest && h >= fest.hours[0] && h < fest.hours[1] && agent.age >= 12) {
      if (raining && ["outing", "exercise", "leisure"].includes(base.activity)
        && this.dayHash(agent, 1111) < 0.4) {
        return this.spot(agent.mallPos, "leisure", `${agent.mall}（${fest.label}落雨改室內計劃）`);
      }
      if (!raining && h >= 17.5 && h < 21.5 && ["home", "chores"].includes(base.activity)
        && this.dayHash(agent, 1112) < 0.05) {
        return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.02, 114),
          "outing", `${agent.homeName}${fest.label}夜晚出街感受氣氛`);
      }
    }
    if (raining && ["outing", "exercise"].includes(base.activity)
      && this.dayHash(agent, 1113) < 0.25) {
      return this.spot(agent.home, "home", `${agent.homeName}落雨取消戶外計劃留喺屋企`);
    }

    // Income-and-payday spending: payday lifts dining/shopping for
    // higher incomes and essentials for lower incomes; mid-month
    // restraint for lower incomes. Evening idle time only.
    const dom = date.getDate();
    const payday = dom >= 28 || dom <= 5;
    const income = agent.incomeMonthly || 0;
    if (agent.age >= 18 && h >= 17.5 && h < 21.5 && ["home", "chores"].includes(base.activity)) {
      if (payday && income >= 40000 && this.dayHash(agent, 1121) < 0.07) {
        return this.dayHash(agent, 1122) < 0.5
          ? this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.014, 115),
            "meals", `${agent.homeName}出糧食好啲（收入較高）`)
          : this.spot(agent.mallPos, "shop", `${agent.mall}出糧購物（收入較高）`);
      }
      if (payday && income > 0 && income < 18000 && this.dayHash(agent, 1123) < 0.06) {
        return this.spot(agent.marketPos, "shop", `${agent.market}出糧入必需品`);
      }
      if (!payday && dom >= 12 && dom <= 22 && income > 0 && income < 18000
        && this.dayHash(agent, 1124) < 0.05) {
        return this.spot(agent.home, "chores", `${agent.homeName}月中慳住使自己煮`);
      }
    }

    // Neighbourhood shop rhythm: local shops by typical hours --
    // bakery/cha chaan teng mornings, market before close, dai pai
    // dong evenings, convenience late night. Labels carry the
    // open/close rhythm; positions stay in the home neighbourhood.
    if (agent.age >= 12 && ["home", "chores", "leisure"].includes(base.activity)
      && this.dayHash(agent, 1131) < 0.045) {
      const near = (salt, spread = 0.01) =>
        this.nudge(agent, agent.home.lat, agent.home.lng, spread, salt);
      if (h >= 6.5 && h < 9.5) {
        return this.spot(near(116), "meals", `${agent.homeName}麵包舖買早餐（街坊小店開檔）`);
      }
      if (h >= 17 && h < 19.5) {
        return this.spot(agent.marketPos, "shop", `${agent.market}收檔前買餸平啲`);
      }
      if (h >= 19.5 && h < 22.5) {
        return this.spot(near(117), "shop", `${agent.homeName}藥房／雜貨舖買日用品（收舖前）`);
      }
      if (h >= 21 && h < 24) {
        return this.spot(near(118), "meals", `${agent.homeName}大排檔宵夜`);
      }
    }
    return null;
  }  maybeErrand(agent, h, rest, base) {
    // Small daily errands add variety, but only replace idle time at home.
    if (!base || !["home", "chores", "meals", "leisure", "shop", "exercise"].includes(base.activity)) return null;
    const homeLike = ["retiree", "home", "helper"].includes(agent.role);
    const roll = this.dayHash(agent, 61);
    const mall = () => this.nudge(agent, agent.home.lat, agent.home.lng, 0.014, 82);
    if (homeLike && roll < 0.06 && h >= 7.6 && h < 9.6 && !rest) {
      return this.spot(mall(), "meals", `${agent.homeName}茶樓`);
    }
    if (homeLike && roll >= 0.12 && roll < 0.18 && h >= 10 && h < 12) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.016, 83), "shop", `${agent.homeName}街市`);
    }
    if (roll >= 0.24 && roll < 0.29 && h >= 9.4 && h < 11.6) {
      return this.spot(mall(), "shop", `${agent.homeName}便利店`);
    }
    // Clinic errand: each person has their own appointment slot
    // spread over clinic hours (09:00-17:30), not one 14:00-16:24
    // block where the whole city is at the doctor at once.
    const clinicAt = 9 + this.dayHash(agent, 949) * 6.9;
    if (roll >= 0.29 && roll < 0.37 && h >= clinicAt && h < clinicAt + 1.6) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.02, 84), "hospital", `${agent.homeName}診所`);
    }
    if (roll >= 0.37 && roll < 0.39 && h >= 15 && h < 17.2) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.018, 85), "leisure", `${agent.homeName}社區中心`);
    }
    if (roll >= 0.39 && roll < 0.41 && h >= 19.4 && h < 21.6) {
      return this.spot(agent.mallPos, "shop", agent.mall);
    }
    if (roll >= 0.41 && roll < 0.43 && h >= 16.4 && h < 18.2) {
      return this.spot(agent.parkPos, "exercise", agent.park);
    }
    if (roll >= 0.45 && roll < 0.49 && h >= 10 && h < 20) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.02, 86), "outing", `${agent.homeName}探親訪友`);
    }
    if (roll >= 0.43 && roll < 0.45 && h >= 20 && h < 22.2 && agent.hobby === "sport") {
      return this.spot(agent.parkPos, "exercise", agent.park);
    }
    // A&E at night: a very small share of people who are awake.
    if ((h >= 22 || h < 6) && ["home", "leisure"].includes(base.activity)
      && this.dayHash(agent, 952) < 0.004) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.02, 87), "hospital", `${agent.homeName}急症室`);
    }
    return null;
  }

  withTravel(agent, date, dest) {
    // Distant hops (nightlife, tourist sights, night class) need a travel window.
    if (!dest || dest.activity === "commute" || dest.activity === "wait") return dest;
    let prev = dest;
    let start = date;
    let changed = false;
    for (let mins = 15; mins <= 300; mins += 15) {
      const earlier = new Date(date.getTime() - mins * 60000);
      const intent = this.rawIntent(agent, earlier);
      const same = intent.activity === dest.activity && intent.place === dest.place
        && Math.hypot(intent.lat - dest.lat, intent.lng - dest.lng) < 0.004;
      if (!same) {
        prev = intent;
        start = new Date(date.getTime() - (mins - 15) * 60000);
        changed = true;
        break;
      }
      start = earlier;
      prev = intent;
    }
    if (!changed) return dest;
    if ((prev.activity === "commute" || prev.activity === "wait")
      && Math.hypot(prev.lat - dest.lat, prev.lng - dest.lng) < 0.01) {
      return dest;
    }
    const from = { lat: prev.lat, lng: prev.lng };
    const km = Math.hypot(
      (from.lat - dest.lat) * 111,
      (from.lng - dest.lng) * 111 * Math.cos(((from.lat + dest.lat) / 2) * Math.PI / 180),
    );
    if (km < 1.1) return dest;
    const need = this.travelMinutes(agent, from, dest);
    const elapsed = (date.getTime() - start.getTime()) / 60000;
    if (elapsed + 0.01 >= need) return dest;
    const trip = this.commuteSpot(agent, dest, this.travelPlace(agent, dest));
    trip.arriveActivity = dest.activity;
    trip.arrivePlace = dest.place;
    trip.arrivePlaceId = dest.placeId || null;
    trip.arrivePlaceType = dest.placeType || null;
    return trip;
  }

  maybeFamily(agent, h, rest) {
    if (rest || !agent.hasKids || h < 15.6 || h >= 16.7 || this.dayHash(agent, 88) >= 0.45) return null;
    const child = this.householdMembers(agent).find((m) => m.age < 13);
    const school = child?.work
      ? { lat: child.work.lat, lng: child.work.lng }
      : this.nudge(agent, agent.home.lat, agent.home.lng, 0.008, 71);
    if (h < 16.2) return this.commuteSpot(agent, school, "接小朋友放學");
    return this.commuteSpot(agent, agent.home, "接完放學返屋企");
  }

  // Calendar helpers keyed to the date rawIntent is asking about
  // (_intentDay is a UTC day number), not the live sim clock, so
  // lookahead/itinerary queries agree with the live state.
  intentDate() { return new Date((this._intentDay || 0) * 86400000); }

  isXmasEve() {
    const d = this.intentDate();
    return d.getUTCMonth() === 11 && d.getUTCDate() === 24;
  }

  isPublicHoliday() {
    const d = this.intentDate();
    const ymd = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    return HOLIDAYS.has(ymd);
  }

  // School calendar (approximate Hong Kong school year; exact dates
  // vary by school, labelled estimate): Christmas break 24 Dec-1
  // Jan, Lunar New Year break around the public holidays, Easter
  // break, summer holiday mid-Jul to end-Aug. Students follow a
  // rest-day rhythm; exam seasons (Dec/Jun school exams, Apr-early
  // May DSE) are handled by examSeason() in details.js.
  isSchoolBreak() {
    const d = this.intentDate();
    const m = d.getUTCMonth() + 1;
    const dom = d.getUTCDate();
    if ((m === 12 && dom >= 24) || (m === 1 && dom === 1)) return true;
    if ((m === 7 && dom >= 15) || m === 8) return true; // summer
    // Lunar New Year / Easter breaks hug the public holidays:
    // a public holiday in Feb or early Apr implies the school
    // break week around it.
    if (this.isPublicHoliday() && (m === 2 || m === 4)) return true;
    return false;
  }

  // Per-person evening home-by time (bell-shaped, sd ~0.8h) replacing
  // the old synchronised 20:30 hard switch to eveningHome.
  homeBy(agent) { return 20.35 + this.dayOffset(agent, 948, 2.4); }

  roleIntent(agent, h, rest, w) {
    const schedule = scheduleOf(agent);
    if (schedule === "tourist") return this.touristIntent(agent, h, rest);
    if (schedule === "night") return this.nightIntent(agent, h, rest);
    if (schedule === "retiree") return this.retireeIntent(agent, h, rest, w);
    if (schedule === "student") {
      // Christmas school break (approx. 24 Dec-1 Jan; exact dates vary
      // by school): students follow a rest-day rhythm even though
      // 24/27-31 Dec are working days for most adults.
      return this.studentIntent(agent, h, rest || this.isSchoolBreak(), w);
    }
    if (schedule === "home") return this.homeIntent(agent, h, rest, w);
    return this.workerIntent(agent, h, rest, w);
  }

  // Representative event calendar derived from real fixture patterns
  // (race meetings, weekend concerts, exhibitions, annual fixtures).
  // Attendance = venue capacity x realistic occupancy, never above
  // capacity. Outdoor events cancel at typhoon >=8 / black rainstorm.
  eventsToday() {
    const d = this.simTime;
    const key = d.toDateString() + "|" + (this.world.liveEvent?.id || "");
    if (this._eventsKey === key) return this._eventsToday;
    const dow = d.getDay(); const month = d.getMonth() + 1; const date = d.getDate();
    const seed = (n) => this.hash(date * 131 + month * 17 + n);
    const venue = (id) => EVENT_VENUES.find((v) => v.id === id);
    const events = [];
    const add = (v, label, start, end, occupancy, outdoor = false) => {
      if (outdoor && (this.world.typhoon >= 8 || this.world.rainstorm >= 3)) return;
      // A real listed concert at this venue today replaces the
      // representative template (no double crowd).
      if (v && this.world.liveEvent?.venueId === v.id) return;
      events.push({ venue: v, label, start, end, outdoor,
        attendance: Math.min(v.capacity, Math.round(v.capacity * occupancy)) });
    };
    if (dow === 3 && month !== 8) add(venue("happyValley"), "跑馬地夜賽", 18.7, 23, 0.28, true);
    if ((dow === 0 || dow === 6) && month !== 8) add(venue("shaTinRace"), "沙田賽馬日", 12.5, 18, dow === 0 ? 0.42 : 0.3, true);
    if ((dow === 5 || dow === 6) && seed(1) < 0.75) add(venue("kaiTakStadium"), "啟德主場館演唱會（代表性場次）", 19.5, 22.5, 0.88);
    if ((dow === 5 || dow === 6 || dow === 0) && seed(2) < 0.8) add(venue("coliseum"), "紅館演唱會（代表性場次）", 20, 23, 0.92);
    if (dow >= 1 && dow <= 5 && seed(3) < 0.55) add(venue("hkcec"), "會展展覽／會議", 9, 18, 0.55);
    if ((dow === 6 || dow === 0) && seed(4) < 0.5) add(venue("awe"), "亞博展覽／演唱會（代表性場次）", 14, 22, 0.7);
    if (dow === 0 && seed(5) < 0.4) add(venue("westK"), "西九文化活動", 11, 21, 0.5, true);
    if (month === 10 && date === 1) add(venue("harbour"), "國慶煙花匯演", 20, 20.4, 0.9, true);
    if (month === 12 && date === 31) add(venue("harbour"), "除夕倒數煙花", 23.5, 24, 0.95, true);
    if (month === 1 && dow === 0 && date >= 8 && date <= 21) add(venue("victoriaPark"), "香港馬拉松終點", 5, 14, 0.8, true);
    if (month === 4 && (dow === 5 || dow === 6 || dow === 0) && date >= 9 && date <= 19) add(venue("kaiTakStadium"), "香港國際七人欖球賽", 10, 21, 0.74, true);
    if (month === 12 && (dow === 5 || dow === 6 || dow === 0)) add(venue("centralHarbourfront"), "中環海濱冬季活動", 12, 22, 0.55, true);
    this._eventsKey = key;
    this._eventsToday = events;
    return events;
  }

  maybeEvent(agent, h, rest, base) {
    if (base.activity === "sleep" || base.activity === "shelter") return null;
    const w = this.world;
    if (w.liveEvent && this.inLiveEventHours(w.liveEvent, h) && this.hash(agent.id + 21) < this.liveEventShare(w.liveEvent)) {
      const ev = w.liveEvent;
      const startH = ev.startH ?? null, endH = ev.endH ?? null;
      if (startH !== null && h < startH) {
        return this.spot(this.nudge(agent, ev.lat, ev.lng, 0.012, 52), "outing", `${ev.venue}入場人潮`);
      }
      if (endH !== null && h > endH) {
        return this.spot(this.nudge(agent, ev.lat, ev.lng, 0.014, 52), "wait",
          `${ev.station || ev.venue}散場排隊入閘`);
      }
      return this.spot(this.nudge(agent, ev.lat, ev.lng, 0.008, 52), "outing", ev.title);
    }
    // Calendar events: ingress surge 90 min before, event, egress after.
    for (const ev of this.eventsToday()) {
      if (h < ev.start - 1.5 || h > ev.end + 1) continue;
      const share = Math.min(0.05, ev.attendance / HK_POPULATION * 0.9);
      const attendeeBias = agent.role === "tourist" ? 1.8
        : agent.age >= 16 && agent.age <= 45 ? 1.3 : 0.55;
      if (this.dayHash(agent, 61 + ev.venue.capacity % 97) >= share * attendeeBias) continue;
      const phase = h < ev.start ? "入場" : h <= ev.end ? "" : "散場";
      const spread = phase ? 0.012 : 0.005; // inside venue footprint during event
      if (phase === "散場") {
        // Egress wave (modelled estimate): the crowd does not
        // teleport home; it walks to the nearest station in waves
        // over ~45 minutes, queues, then rides. Wave timing is
        // per-person so the station surge builds and clears.
        const wave = this.dayHash(agent, 970 + ev.venue.capacity % 89) * 0.75;
        const sinceEnd = h - ev.end;
        const station = ev.venue.station || ev.venue.name;
        if (sinceEnd < wave) {
          return this.spot(this.nudge(agent, ev.venue.lat, ev.venue.lng, 0.01, 56),
            "outing", `${ev.venue.name}散場人潮`);
        }
        if (sinceEnd < wave + 0.35) {
          return this.spot(this.nudge(agent, ev.venue.lat, ev.venue.lng, 0.014, 57),
            "wait", `${station}散場排隊入閘`);
        }
        // Same-day tourists have no Hong Kong home: agent.home is
        // their border/airport arrival anchor (Shenzhen Bay sits on
        // water in the land mask). Egress sends them back to that
        // crossing to depart, labelled as departed -- never "home"
        // at the anchor (placement intent_not_land, PR #85 CI).
        if (agent.role === "tourist" && agent.tourist?.sameDay) {
          const arrival = agent.tourist.arrivalPoint || agent.home;
          const trip = this.commuteSpot(agent, arrival,
            `前往${arrival.name}（即日來回，已離境）`);
          trip.arriveActivity = "outing";
          trip.arrivePlace = `${arrival.name}（即日來回，已離境）`;
          trip.arrivePlaceType = null;
          return trip;
        }
        const trip = this.commuteSpot(agent, agent.home, `${station}散場返屋企途中`);
        trip.arriveActivity = "home";
        trip.arrivePlace = this.homeLabel(agent);
        trip.arrivePlaceType = "home";
        return trip;
      }
      return this.spot(this.nudge(agent, ev.venue.lat, ev.venue.lng, spread, 56),
        "outing", `${ev.venue.name}${ev.label}${phase}`);
    }
    const funEvents = w.funEvents?.length ? w.funEvents : (w.funEvent ? [w.funEvent] : []);
    const crowdShare = 0.008 * ((w.concertCrowd || 50000) / 50000);
    if (funEvents.includes("kaiTak") && h >= 18 && h <= 23 && this.hash(agent.id) < crowdShare) {
      return this.spot(this.nudge(agent, POIS.kaiTak.lat, POIS.kaiTak.lng, 0.01, 53), "outing", "啟德演唱會");
    }
    if (funEvents.includes("coliseum") && h >= 18 && h <= 23.5 && this.hash(agent.id + 31) < crowdShare * 0.35) {
      return this.spot(this.nudge(agent, POIS.coliseum.lat, POIS.coliseum.lng, 0.008, 57), "outing", "紅館演唱會散場");
    }
    if (funEvents.includes("shaTinRace") && h >= 12 && h <= 18.5 && this.hash(agent.id) < 0.007) {
      return this.spot(this.nudge(agent, POIS.shaTinRace.lat, POIS.shaTinRace.lng, 0.008, 54), "outing", "沙田馬場");
    }
    if (funEvents.includes("harbour") && h >= 19.5 && h <= 22 && this.hash(agent.id) < 0.035) {
      const side = this.hash(agent.id + 9) < 0.5 ? POIS.tst : POIS.central;
      return this.spot(this.nudge(agent, side.lat, side.lng, 0.012, 55), "outing", "維港兩岸");
    }
    return null;
  }

  inLiveEventHours(event, h) {
    if (event.startH != null && event.endH != null) {
      return h >= event.startH - 1.5 && h <= event.endH + 1;
    }
    const text = `${event.title || ""} ${event.venue || ""}`;
    if (/班|工作坊|訓練|研習|課程/.test(text)) return h >= 10 && h <= 21;
    if (/展覽|展/.test(text)) return h >= 11 && h <= 20;
    return h >= 18 && h <= 23;
  }

  liveEventShare(event) {
    // Real listed concert: share from venue capacity x occupancy
    // (modelled estimate), never above capacity.
    if (event.capacity) return Math.min(0.05, event.capacity * 0.9 / HK_POPULATION);
    const text = `${event.title || ""} ${event.venue || ""}`;
    if (/班|工作坊|訓練|研習|課程/.test(text)) return 0.0008;
    if (/啟德|紅館|體育館|博覽館/.test(text) && /演唱會|音樂會/.test(text)) return 0.007;
    if (/演唱會|音樂會|音樂劇/.test(text)) return 0.0032;
    if (/展覽|博覽/.test(text)) return 0.002;
    return 0.0016;
  }

  workerIntent(agent, h, rest, w) {
    const schedule = scheduleOf(agent);
    if (schedule === "retail") return this.retailIntent(agent, h, rest, w);
    if (schedule === "driver") return this.driverIntent(agent, h, rest, w);
    return this.officeIntent(agent, h, rest, w);
  }

  officeIntent(agent, h, rest, w) {
    // Wide per-person wake spread (sd ~1h): the city does not all
    // wake between 06:30 and 07:30.
    const wake = 7.05 + agent.wakeBias * 0.5 + this.dayOffset(agent, 11, 3.0) + (rest ? 1.05 : 0);
    if (this.isSleepTime(agent, h, rest, wake)) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    // Awake deep at night: evening/nightlife logic, not "at home
    // before depart" (that made post-midnight nightlife exactly 0).
    if (h < 5) return this.afterWorkIntent(agent, h, w, rest);
    if (h >= this.homeBy(agent)) return this.afterWorkIntent(agent, h, w, rest);
    // Teachers are off in the Christmas school break like pupils.
    if (agent.role === "teacher" && this.isSchoolBreak() && !rest) {
      return this.afterWorkIntent(agent, h, w, true);
    }
    const depart = Math.max(wake + 0.3, 7.55 + this.dayOffset(agent, 12, 2.2));
    if (h < depart) return this.spot(agent.home, "home", this.homeLabel(agent));
    if (rest) {
      const lieIn = 8.7 + agent.wakeBias * 0.7 + this.dayOffset(agent, 13, 2.0);
      if (h < lieIn + 0.8) return this.spot(agent.home, h < lieIn ? "sleep" : "home", this.homeLabel(agent));
      return this.afterWorkIntent(agent, h, w, rest);
    }
    // Rare day types: a few people work from home, call in sick, leave
    // early, or stay late, instead of everyone following the same script.
    const dayType = this.dayHash(agent, 777);
    if (dayType < 0.03) {
      // Working from home today.
      if (h < 12.3 + this.dayOffset(agent, 14, 0.4)) return this.spot(agent.home, "work", this.homeLabel(agent));
      if (h < 13.4) return this.spot(agent.home, "meals", this.homeLabel(agent));
      if (h < 17.6 + this.dayOffset(agent, 1, 0.7)) return this.spot(agent.home, "work", this.homeLabel(agent));
      return this.afterWorkIntent(agent, h, w, rest);
    }
    if (dayType < 0.045) {
      // Sick day: mostly resting at home.
      return this.spot(agent.home, h < 10.5 ? "sleep" : "home", this.homeLabel(agent));
    }
    let leave = 17.95 + this.dayOffset(agent, 1, 3.3);
    if (dayType < 0.075) leave += 1.3; // overtime
    else if (dayType < 0.095) leave -= 1.8; // half day / early finish
    // Christmas Eve early leave (labelled estimate): most offices
    // let staff go mid-afternoon; construction/cleaning less so.
    // Retail/catering/medical (retailIntent) stay open as usual.
    if (this.isXmasEve()) {
      const earlyShare = agent.role === "construction" ? 0.45
        : agent.role === "cleaning" ? 0.3 : 0.75;
      if (this.dayHash(agent, 951) < earlyShare) {
        leave = Math.min(leave, 15.1 + this.dayOffset(agent, 950, 2.8));
      }
    }
    const toWork = this.commuteHours(agent, agent.home, agent.work);
    const toHome = this.commuteHours(agent, agent.work, agent.home);
    if (h < depart + toWork) return this.commuteSpot(agent, agent.work, "返工途中");
    const lunchStart = 12.35 + this.dayOffset(agent, 14, 2.6);
    const lunchEnd = lunchStart + 0.75 + this.dayOffset(agent, 15, 0.5);
    // Not everyone eats at once: some work through, shop, or stroll.
    // Those going out have a short native travel window each way, so
    // lunch trips count as commute without reviving the snap bug
    // (only people inside their own ~13-minute window are travelling).
    const lunchRoll = this.dayHash(agent, 930);
    const lunch = this.nudge(agent, agent.work.lat, agent.work.lng, 0.008, 56);
    if (h < lunchStart) {
      if (lunchRoll >= 0.36 && h >= lunchStart - 0.22) {
        return this.commuteSpot(agent, lunch, "午飯途中");
      }
      return this.spot(agent.work, "work", agent.work.name);
    }
    if (h < lunchEnd) {
      if (lunchRoll < 0.36) return this.spot(agent.work, "work", agent.work.name);
      if (lunchRoll < 0.48) return this.spot(lunch, "shop", `${agent.work.name}附近`);
      return this.spot(lunch, "meals", `${agent.work.name}附近`);
    }
    if (lunchRoll >= 0.36 && h < lunchEnd + 0.18 && h < leave) {
      return this.commuteSpot(agent, agent.work, "午飯後返工途中");
    }
    if (h < leave) return this.spot(agent.work, "work", agent.work.name);
    if (h < leave + toHome) return this.commuteSpot(agent, agent.home, "放工途中");
    return this.afterWorkIntent(agent, h, w, rest);
  }

  retailIntent(agent, h, rest, w) {
    const wake = 7.05 + agent.wakeBias * 0.5 + this.dayOffset(agent, 21, 2.1) + (rest ? 0.6 : 0);
    if (this.isSleepTime(agent, h, rest, wake)) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    if (h < 5) return this.afterWorkIntent(agent, h, w, rest);
    if (h < wake + 0.7) return this.spot(agent.home, "home", this.homeLabel(agent));
    const shift = this.dayHash(agent, 4);
    // Uniformed/shift titles (police, fire, security, train crew)
    // rotate earlier than shop hours; retail/catering/medical keep
    // the calibrated shop-shift starts.
    const earlyShift = (agent.jobPattern === "shift"
      && !["retail", "catering", "medical"].includes(agent.role))
      || (agent.jobPattern === "weekend" && ["teacher", "finance"].includes(agent.role))
      ? -1.4 : 0;
    const start = (shift < 0.42 ? 8.0 : shift < 0.74 ? 11.0 : 14.5) + earlyShift + this.dayOffset(agent, 22, 0.7);
    const end = (shift < 0.42 ? 17.3 : shift < 0.74 ? 19.6 : 22.2) + earlyShift * 0.6 + this.dayOffset(agent, 23, 0.8);
    const toWork = this.commuteHours(agent, agent.home, agent.work);
    const toHome = this.commuteHours(agent, agent.work, agent.home);
    // Weekend/holiday working is mostly retail, catering and
    // medical shifts; other retail-schedule roles are likelier off.
    const offShare = ["retail", "catering"].includes(agent.role) ? 0.16
      : agent.role === "medical" ? 0.3 : 0.42;
    if (rest && this.dayHash(agent, 953) < offShare) {
      if (h < 10.5) return this.spot(agent.home, h < 9.2 ? "sleep" : "home", this.homeLabel(agent));
      return this.afterWorkIntent(agent, h, w, rest);
    }
    if (h < start) return this.spot(agent.home, "home", this.homeLabel(agent));
    if (h < start + toWork) return this.commuteSpot(agent, agent.work, "返工途中");
    if (h < end) {
      // Meal break mid-shift for most retail/catering/medical staff.
      const mealAt = start + (end - start) * (0.42 + this.dayHash(agent, 931) * 0.2);
      if (h >= mealAt && h < mealAt + 0.55 && this.dayHash(agent, 932) < 0.48) {
        return this.spot(this.nudge(agent, agent.work.lat, agent.work.lng, 0.006, 57), "meals", `${agent.work.name}附近`);
      }
      return this.spot(agent.work, "work", agent.work.name);
    }
    if (h < end + toHome) return this.commuteSpot(agent, agent.home, "放工途中");
    return this.afterWorkIntent(agent, h, w, rest);
  }

  driverIntent(agent, h, rest, w) {
    const wake = 6.5 + agent.wakeBias * 0.5 + this.dayOffset(agent, 31, 1.8) + (rest ? 0.7 : 0);
    if (this.isSleepTime(agent, h, rest, wake)) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    if (h < 5) return this.afterWorkIntent(agent, h, w, rest);
    if (h >= this.homeBy(agent)) return this.afterWorkIntent(agent, h, w, rest);
    const depart = Math.max(wake + 0.3, 7.1 + this.dayOffset(agent, 32, 1.3));
    if (h < depart) return this.spot(agent.home, "home", this.homeLabel(agent));
    const end = 18.4 + this.dayOffset(agent, 6, 2.0);
    const toWork = this.commuteHours(agent, agent.home, agent.work);
    const toHome = this.commuteHours(agent, agent.work, agent.home);
    if (rest && this.hash(agent.id + 8) < 0.52) {
      if (h < 10) return this.spot(agent.home, h < 8.8 ? "sleep" : "home", this.homeLabel(agent));
      return this.afterWorkIntent(agent, h, w, rest);
    }
    if (h < depart + toWork) return this.commuteSpot(agent, agent.work, "返工途中");
    const lunchStart = 12.2 + this.dayOffset(agent, 33, 0.45);
    if (h < lunchStart) return this.spot(agent.work, "work", agent.work.name);
    if (h < lunchStart + 0.9 + this.dayOffset(agent, 34, 0.3)) return this.spot(agent.work, "meals", `${agent.work.name}附近`);
    if (h < end) return this.spot(agent.work, "work", agent.work.name);
    if (h < end + toHome) return this.commuteSpot(agent, agent.home, "放工途中");
    return this.afterWorkIntent(agent, h, w, rest);
  }

  afterWorkIntent(agent, h, w, rest = false) {
    const indoorBias = w.cold || w.hot || w.rainstorm >= 1 || w.rainMax >= 10;
    const dow = this.intentDate().getUTCDay();
    // Fri/Sat night, including the small hours that belong to it.
    const friSatNight = dow === 5 || dow === 6 || (dow === 0 && h < 5);
    const xmasEve = this.isXmasEve();
    // Nightlife is a small share of the whole population (~1-3% late
    // evening, higher Fri/Sat and Christmas Eve), starts staggered
    // from ~20:30 and tapers past midnight instead of ending in a
    // cliff at 01:30 / being exactly zero at 00:30.
    const hh = h < 5 ? h + 24 : h;
    const nightStart = 20.55 + this.dayHash(agent, 954) * 1.1;
    const nightEnd = 24 + (friSatNight || xmasEve ? 2.6 : 1.6);
    let nightShare = (xmasEve && h >= 12) ? 0.12 : friSatNight ? 0.11 : 0.06;
    if (hh < 22) nightShare *= 0.55 + 0.45 * Math.max(0, hh - nightStart);
    if (hh >= 24) nightShare *= Math.max(0.2, 1 - (hh - 24) / 3);
    if (hh >= nightStart && hh < nightEnd && agent.age >= 18
      && this.dayHash(agent, 9) < nightShare) {
      return this.spot(this.nudge(agent, POIS.lkf.lat, POIS.lkf.lng, 0.01, 61), "nightlife", "蘭桂坊 / 酒吧區");
    }
    // People who went out return home staggered through the evening,
    // not in one cliff that floods transport at 22:00-23:00.
    const outUntil = 20.7 + this.dayHash(agent, 933) * 3.1;
    if (h >= outUntil || h < 5) return this.eveningHome(agent, h);
    let roll = this.dayHash(agent, 5);
    roll = Math.max(0.05, Math.min(0.95, roll - this.cityMood(agent) * 0.06));
    if (agent.personality === "homebody" || agent.energy < 35) roll = Math.min(0.92, roll + 0.12);
    if (agent.personality === "outgoing") roll = Math.max(0.08, roll - 0.08);
    if (agent.hobby === "game") roll = Math.min(0.94, roll + 0.08);
    if (agent.hobby === "sport" && !indoorBias) roll = Math.max(0.08, roll - 0.06);
    if (agent.wealth === "high") roll = Math.max(0.08, roll - 0.04);
    if (rest) roll = Math.max(0.05, roll - (h >= 17 ? 0.16 : 0.1)); // weekends: more out, esp. evening
    if (xmasEve) roll = Math.max(0.05, roll - 0.08); // Christmas Eve: more out
    if (rest && h >= 9.5 && h < 19) {
      // Rest-day daytime: exercise peaks morning and late afternoon,
      // not a 20%-of-workers plateau through midday (that put
      // weekend exercise at 13-14% of the whole population).
      const day = this.dayHash(agent, 944);
      const exShare = h < 12 ? 0.1 : h < 16 ? 0.035 : 0.09;
      if (day < 0.22) return this.eveningHome(agent, h);
      if (day < 0.46) return this.spot(agent.mallPos, "shop", agent.mall);
      if (day < 0.68) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.016, 95), "leisure", agent.homeName);
      if (day < 0.68 + exShare) return this.spot(agent.parkPos, "exercise", agent.park);
      if (day < 0.77 + exShare) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.02, 96), "outing", `${agent.homeName}探親訪友`);
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 97), "meals", `${agent.homeName}附近`);
    }
    if (h < 18.7 && roll >= 0.55 && roll < 0.8) {
      // Pre-dinner errands / mall / a little park exercise instead
      // of everyone home (park slice was 12% of workers).
      if (roll < 0.66) return this.spot(agent.mallPos, "shop", agent.mall);
      if (roll < 0.72) return this.spot(agent.parkPos, "exercise", agent.park);
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.016, 95), "leisure", agent.homeName);
    }
    if (h < 18.7 && roll < 0.55) return this.eveningHome(agent, h);
    // Dinner staggered around a 19:00-20:00 peak (per-person start,
    // sd ~1.1h); about half eat at home, more eat out on Xmas Eve.
    const dinnerOut = this.dayHash(agent, 12);
    if (roll < 0.78) {
      const dinnerStart = 19.45 + this.dayOffset(agent, 8, 3.4);
      const dinnerEnd = dinnerStart + 0.6 + this.dayOffset(agent, 18, 0.4);
      if (h < dinnerStart) {
        // Eating out tonight: many are already out (mall / street)
        // in the hour before dinner instead of all waiting at home.
        if (dinnerOut >= 0.52 && h >= dinnerStart - 1.2 && h >= 17.5) {
          return this.spot(agent.mallPos, "shop", agent.mall);
        }
        return this.eveningHome(agent, h);
      }
      if (h < dinnerEnd) {
        if (dinnerOut < (xmasEve ? 0.44 : 0.52)) return this.spot(agent.home, "meals", this.homeLabel(agent));
        const spot = dinnerOut < 0.8 ? agent.mall : agent.market;
        return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 91), "meals", `${spot}附近`);
      }
      return this.eveningHome(agent, h);
    }
    if (h >= 18.4 && h < 21.2 && roll < 0.795) {
      return this.spot(agent.parkPos, "exercise", agent.park);
    }
    if (indoorBias) {
      if (roll < 0.88) return this.spot(agent.mallPos, "shop", agent.mall);
      if (roll < 0.93) return this.spot(agent.mallPos, "leisure", agent.mall);
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.01, 59), "meals", `${agent.mall}附近`);
    }
    if (roll < 0.86) return this.spot(agent.mallPos, "shop", agent.mall);
    if (roll < 0.9) return this.spot(agent.mallPos, "leisure", agent.mall);
    const fun = roll < 0.95 ? POIS.mongKok : POIS.cwb;
    return this.spot(this.nudge(agent, fun.lat, fun.lng, 0.012, 60), this.hash(agent.id + 3) < 0.45 ? "meals" : "leisure", fun.name);
  }

  studentIntent(agent, h, rest, w) {
    const wakeBase = agent.age <= 11 ? 6.95 : agent.age <= 17 ? 7.1 : 8.0;
    const wake = wakeBase + agent.wakeBias * 0.5
      + this.dayOffset(agent, 41, agent.age >= 18 ? 2.2 : 1.9) + (rest ? 0.9 : 0);
    if (this.isSleepTime(agent, h, rest, wake)) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    if (h >= this.homeBy(agent) || h < 5) return this.eveningHome(agent, h);
    const toSchool = this.commuteHours(agent, agent.home, agent.work);
    const toHome = this.commuteHours(agent, agent.work, agent.home);
    const depart = Math.max(wake + 0.12, (agent.age >= 18 ? 8.1 : 7.0) + this.dayOffset(agent, 43, agent.age >= 18 ? 1.8 : 0.7));
    const dismissal = (agent.age <= 11 ? 15.5 : agent.age <= 17 ? 15.95 : 16.3) + this.dayOffset(agent, 44, agent.age >= 18 ? 2.8 : 1.2);
    if (!rest && w.typhoon < 8 && h < depart + toSchool) return this.commuteSpot(agent, agent.work, "返學途中");
    if (!rest && w.typhoon < 3 && h < dismissal) return this.spot(agent.work, "school", agent.work.name);
    if (!rest && h < dismissal + toHome) return this.commuteSpot(agent, agent.home, "放學途中");
    // Evening school is small and staggered, and never runs for
    // primary/secondary pupils on rest days (weekend, public
    // holiday, Christmas break): tutoring centre / night class.
    const tutAt = 17.3 + this.dayHash(agent, 955) * 2.2;
    if (!rest && agent.age >= 9 && h >= tutAt && h < tutAt + 1.1
      && this.hash(agent.id + 11) < 0.035) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 62), "school", `${agent.homeName}補習社`);
    }
    const nightClassAt = 18.4 + this.dayHash(agent, 968) * 1.6;
    if (!rest && agent.age >= 18 && h >= nightClassAt && h < nightClassAt + 1.4
      && this.hash(agent.id + 12) < 0.05) {
      return this.spot(agent.work, "school", `${agent.work.name}夜堂`);
    }
    if (h >= 18.8 && h < 21.0 && this.hash(agent.id + 17) < 0.025) {
      return this.spot(agent.parkPos, "exercise", agent.park);
    }
    if (h < this.homeBy(agent)) {
      // Secondary students often go out again after dinner; younger ones stay home.
      if (rest && this.dayHash(agent, 934) < 0.26) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.01, 64), "leisure", this.homeLabel(agent));
      if (agent.age >= 12 && h >= 18.2 && this.dayHash(agent, 14) < 0.28) {
        const roll = this.dayHash(agent, 15);
        if (roll < 0.18) return this.spot(agent.parkPos, "exercise", agent.park);
        if (roll < 0.58) return this.spot(agent.mallPos, "shop", agent.mall);
        return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 94), "meals", `${agent.homeName}附近`);
      }
      return this.eveningHome(agent, h);
    }
    return this.eveningHome(agent, h);
  }

  retireeIntent(agent, h, rest, w) {
    const wake = 6.5 + agent.wakeBias * 0.5 + this.dayOffset(agent, 51, 2.0) + (rest ? 0.3 : 0);
    if (this.isSleepTime(agent, h, rest, wake)) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    if (h >= this.homeBy(agent) || h < 5) return this.eveningHome(agent, h);
    if (h < 8.5 + this.dayOffset(agent, 52, 1.2)) {
      // Morning exercise is common but not universal among retirees.
      const morning = this.dayHash(agent, 935);
      if (morning < 0.12) return this.spot(agent.parkPos, "exercise", agent.park);
      if (morning < 0.3) return this.spot(agent.home, "meals", this.homeLabel(agent));
      if (morning < 0.44) return this.spot(agent.marketPos, "shop", agent.market);
      if (morning < 0.56) return this.spot(agent.home, "chores", this.homeLabel(agent));
      return this.eveningHome(agent, h);
    }
    if (h < 11.5 + this.dayOffset(agent, 53, 0.45)) {
      // Morning is split between dim sum, the wet market, chores
      // and staying in (chores were zero in raw intent at 09:30).
      const roll = this.dayHash(agent, 21);
      if (roll < 0.18) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.014, 101), "meals", `${agent.homeName}茶樓`);
      if (roll < 0.36) return this.spot(agent.marketPos, "shop", agent.market);
      if (roll < 0.48) return this.spot(agent.mallPos, "leisure", agent.mall);
      if (roll < 0.58) return this.spot(agent.home, "chores", this.homeLabel(agent));
      return this.spot(agent.home, "home", this.homeLabel(agent));
    }
    // Lunch and afternoon nap each have a per-person window, so
    // neither spikes in one synchronised hour.
    const lunchAt = 12.1 + this.dayOffset(agent, 956, 1.7);
    if (h >= lunchAt && h < lunchAt + 0.85 && this.dayHash(agent, 936) < 0.5) {
      return this.spot(agent.home, "meals", this.homeLabel(agent));
    }
    const napAt = 12.9 + this.dayOffset(agent, 947, 1.9);
    if (h >= napAt && h < napAt + 0.85 && this.dayHash(agent, 957) < 0.17) {
      return this.spot(agent.home, "sleep", this.homeLabel(agent));
    }
    if (h < 18) {
      // Afternoon is a mix of resting at home, tea, park, chores
      // and mall time. (The old exercise slice was unreachable:
      // roll < 0.46 sat behind roll < 0.52.)
      const roll = this.dayHash(agent, 23);
      if ((w.hot || w.cold) && roll < 0.7) return this.eveningHome(agent, h);
      if (roll < 0.48) return this.eveningHome(agent, h);
      if (roll < 0.58) return this.spot(agent.mallPos, "leisure", agent.mall);
      if (roll < 0.64) return this.spot(agent.parkPos, "exercise", agent.park);
      if (roll < 0.78) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 107), "meals", `${agent.homeName}附近`);
      if (roll < 0.85) return this.spot(agent.home, "chores", this.homeLabel(agent));
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 67), "leisure", agent.homeName);
    }
    const dinnerAt = 18.3 + this.dayOffset(agent, 958, 2.0);
    if (h >= dinnerAt && h < dinnerAt + 0.8 && this.hash(agent.id + 19) < 0.34) {
      return this.spot(agent.home, "meals", this.homeLabel(agent));
    }
    // Retirees in HK commonly walk the park, sit in the mall, or meet neighbours after dinner.
    if (h >= 18.4 && h < 21.15) {
      const roll = this.dayHash(agent, 17);
      if (roll < 0.045) return this.spot(agent.parkPos, "exercise", agent.park);
      if (roll < 0.3) return this.spot(agent.mallPos, "leisure", agent.mall);
      if (roll < 0.44) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 96), "meals", `${agent.homeName}附近`);
      if (roll < 0.54) return this.spot(agent.marketPos, "shop", agent.market);
      if (roll < 0.62) return this.spot(agent.home, "chores", this.homeLabel(agent));
      return this.eveningHome(agent, h);
    }
    return this.eveningHome(agent, h);
  }

  homeIntent(agent, h, rest) {
    const wake = 6.9 + agent.wakeBias * 0.5 + this.dayOffset(agent, 61, 2.2) + (rest ? 0.6 : 0);
    if (this.isSleepTime(agent, h, rest, wake)) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    if (h >= this.homeBy(agent) || h < 5) return this.eveningHome(agent, h);
    const napAt = 13.0 + this.dayOffset(agent, 969, 1.7);
    if (h >= napAt && h < napAt + 0.8 && this.dayHash(agent, 970) < 0.08) {
      return this.spot(agent.home, "sleep", this.homeLabel(agent));
    }
    if (h < 8.2) {
      // Early morning at home is partly chores (helpers especially),
      // not generic "home" for everyone.
      const choresP = agent.role === "helper" ? 0.34 : 0.18;
      return this.spot(agent.home,
        this.dayHash(agent, 959) < choresP ? "chores" : "home", this.homeLabel(agent));
    }
    if (h < 11) {
      // Home-makers / helpers split the morning: market run,
      // breakfast out, a little exercise, and a large chores share
      // (exercise was 19-25% of helpers; chores were zero).
      const roll = this.dayHash(agent, 22);
      if (roll < 0.18) return this.spot(agent.marketPos, "shop", agent.market);
      if (roll < 0.3) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.014, 103), "meals", `${agent.homeName}茶餐廳`);
      if (roll < 0.38) return this.spot(agent.parkPos, "exercise", agent.park);
      if (roll < 0.6) return this.spot(agent.home, "chores", this.homeLabel(agent));
      return this.spot(agent.home, "home", this.homeLabel(agent));
    }
    const lunchAt = 12.2 + this.dayOffset(agent, 971, 1.6);
    if (h >= lunchAt && h < lunchAt + 0.85 && this.dayHash(agent, 972) < 0.55) {
      return this.spot(agent.home, "meals", this.homeLabel(agent));
    }
    if (h < 15.5) {
      // Chores, errands, or a quiet break at home during the afternoon.
      const roll = this.dayHash(agent, 24);
      if (roll < 0.28) return this.spot(agent.home, "chores", this.homeLabel(agent));
      if (roll < 0.48) return this.eveningHome(agent, h);
      if (roll < 0.62) return this.spot(agent.marketPos, "shop", agent.market);
      if (roll < 0.68) return this.spot(agent.parkPos, "exercise", agent.park);
      if (roll < 0.82) return this.spot(agent.mallPos, "leisure", agent.mall);
      return this.spot(agent.home, "home", this.homeLabel(agent));
    }
    if (!rest && agent.hasKids && h >= 15.9 && h < 16.9 && this.dayHash(agent, 937) < 0.35) return this.spot(this.nudge(agent, agent.work.lat, agent.work.lng, 0.02, 70), "wait", `${agent.work.name}附近`);
    if (h >= 17.5 && h < 20.5 && this.hash(agent.id + 16) < 0.1) {
      return this.spot(agent.marketPos, "shop", agent.market);
    }
    // Dinner has a per-person start; outside it the evening is a
    // little exercise/leisure/chores, not a 26% exercise slice with
    // an unreachable leisure branch behind it.
    const dinnerAt = 18.7 + this.dayOffset(agent, 960, 2.2);
    if (h >= dinnerAt && h < dinnerAt + 0.85) {
      const roll = this.dayHash(agent, 18);
      if (roll < 0.55) return this.spot(agent.home, "meals", this.homeLabel(agent));
      if (roll < 0.8) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.014, 98), "meals", `${agent.homeName}附近`);
      return this.spot(agent.mallPos, "leisure", agent.mall);
    }
    if (h >= 17.8) {
      const roll = this.dayHash(agent, 18);
      if (roll < 0.1) return this.spot(agent.parkPos, "exercise", agent.park);
      if (roll < 0.24) return this.spot(agent.mallPos, "leisure", agent.mall);
      if (roll < 0.36) return this.spot(agent.home, "chores", this.homeLabel(agent));
    }
    return this.eveningHome(agent, h);
  }

  nightIntent(agent, h) {
    // Handover peaks (modelled estimate): hospital / airport /
    // container terminal / security night shifts hand over in
    // clusters around 07:00, 19:00 and 23:00, so their commutes
    // bunch instead of spreading evenly. Workplace type decides.
    const handoverSite = ["hospital", "airport", "warehouse", "security", "transport_hub"]
      .includes(agent.workPlaceType)
      || /護士|保安|機場|碼頭|倉/.test(agent.jobLabel || "");
    const wake = handoverSite
      ? 18.2 + this.dayOffset(agent, 18, 0.55)
      : 18.55 + agent.wakeBias * 0.4 + this.dayOffset(agent, 18, 0.9);
    const shiftEnd = handoverSite
      ? 6.85 + this.dayOffset(agent, 967, 0.55)
      : 6.1 + this.dayOffset(agent, 967, 1.2);
    const toWork = this.commuteHours(agent, agent.home, agent.work);
    const toHome = this.commuteHours(agent, agent.work, agent.home);
    // Shift-appropriate meals, once each (modelled estimate):
    // a main meal at home before the shift (~17:30-18:30), one
    // staggered mid-shift break in the small hours, and only a
    // light breakfast after the shift for a minority -- never a
    // normal lunch+dinner stacked on top of night work.
    const preMeal = wake - 1.05 + this.dayOffset(agent, 968, 0.5);
    const midMeal = 0.6 + this.dayHash(agent, 969) * 2.2;
    if (h >= shiftEnd + toHome && h < preMeal) {
      if (h < shiftEnd + toHome + 0.55 && this.dayHash(agent, 970) < 0.35) {
        return this.spot(agent.home, "meals", `${agent.homeName}早餐（放夜後）`);
      }
      return this.spot(agent.home, "sleep", this.homeLabel(agent));
    }
    if (h >= preMeal && h < wake) return this.spot(agent.home, "meals", `${agent.homeName}晚飯（返夜前）`);
    if (h >= wake && h < wake + toWork) return this.commuteSpot(agent, agent.work, "返夜途中");
    if (h >= midMeal && h < midMeal + 0.75) {
      return this.spot(this.nudge(agent, agent.work.lat, agent.work.lng, 0.004, 71),
        "meals", `${agent.work.name}夜更飯堂`);
    }
    if (h >= wake + toWork || h < shiftEnd) return this.spot(agent.work, "work", agent.work.name);
    return this.commuteSpot(agent, agent.home, "放夜途中");
  }

  initTourist(agent, female) {
    const market = pickWeighted(this.rand, TOURIST_MARKETS, "share");
    const purposeRoll = this.rand();
    const purpose = purposeRoll < 0.62 ? "leisure" : purposeRoll < 0.76 ? "business"
      : purposeRoll < 0.92 ? "vfr" : "transit";
    const sameDay = purpose !== "business" && this.rand() > market.overnight;
    const stayNights = sameDay ? 0
      : Math.max(1, Math.round(market.los * (0.5 + this.rand())));
    const dayInTrip = sameDay ? 0 : Math.floor(this.rand() * (stayNights + 1));
    const family = market.family[Math.floor(this.rand() * market.family.length)];
    const givenPool = female ? market.givenF : market.givenM;
    const given = givenPool[Math.floor(this.rand() * givenPool.length)];
    const cjk = ["mainland", "taiwan", "macao", "korea", "japan"].includes(market.id);
    agent.name = cjk ? `${family}${given}` : `${given} ${family}`;
    agent.origin = market.label;
    agent.tourist = {
      marketId: market.id, origin: market.label, purpose,
      purposeLabel: { leisure: "旅遊", business: "商務／會議", vfr: "探親訪友", transit: "過境" }[purpose],
      sameDay, stayNights, dayInTrip,
      arrivalDayOffset: -dayInTrip,
      departureDayOffset: stayNights - dayInTrip,
      arrivalPoint: market.arrival === "border"
        ? [POIS.loWu, POIS.lokMaChau, POIS.szBay][Math.floor(this.rand() * 3)]
        : market.arrival === "sea" ? { name: "港澳碼頭", lat: 22.2895, lng: 114.1525 }
        : POIS.airport,
      groupTour: market.id === "mainland" && purpose === "leisure" && this.rand() < 0.18,
    };
    // Accommodation: real hotel from registry (capacity-weighted, so
    // TST/Central/Causeway Bay dominate as in reality); VFR stays with
    // relatives; same-day visitors have no hotel.
    if (sameDay) {
      agent.home = { lat: agent.tourist.arrivalPoint.lat, lng: agent.tourist.arrivalPoint.lng };
      agent.homeName = "即日來回（冇酒店）";
      agent.homePlaceId = null; agent.homePlaceType = "hotel";
    } else if (purpose === "vfr") {
      agent.homeName = `${agent.homeName}（親友屋企）`;
    } else if (openRegistry.places.length) {
      const hotel = pickPlace(["hotel"], { near: POIS.tst, radiusKm: 7, roll: this.rand(), decayKm: 4 });
      if (hotel) {
        agent.home = { lat: hotel.lat, lng: hotel.lng };
        agent.homeName = hotel.name;
        agent.homePlaceId = hotel.id;
        agent.homePlaceType = "hotel";
        agent.district = hotel.district || agent.district;
      }
    }
    agent.lat = agent.home.lat; agent.lng = agent.home.lng;
    agent.place = agent.homeName;
    agent.placeId = agent.homePlaceId;
    // Tourists have no citizen job/school.
    agent.work = { name: agent.homeName, lat: agent.home.lat, lng: agent.home.lng };
    agent.workPlaceId = agent.homePlaceId;
    agent.workPlaceType = "hotel";
    agent.householdSize = 1 + Math.floor(this.rand() * 3);
  }

  touristIntent(agent, h, rest) {
    const t = agent.tourist || { purpose: "leisure", sameDay: false, dayInTrip: 1, stayNights: 3 };
    const hotel = { lat: agent.home.lat, lng: agent.home.lng };
    const arrival = t.arrivalPoint || POIS.airport;
    const isArrivalDay = t.dayInTrip === 0;
    const isDepartureDay = t.sameDay || t.dayInTrip >= t.stayNights;
    // Same-day visitors are only in Hong Kong between their entry
    // and exit windows. Outside them they are not here at all:
    // anchored at the arrival point and labelled not-yet-entered /
    // already-departed, activity "outing" (出行). Never "sleep" or
    // "home" -- they have no Hong Kong bed, and labelling the
    // border anchor as sleeping breaks the placement/audit
    // invariants (sameDayTouristSleeping) and reads as people
    // asleep at Lo Wu. Not sightseeing at 03:30 either.
    if (t.sameDay) {
      const entry = 7.6 + this.dayHash(agent, 961) * 2.4;
      const depart = 18.6 + this.dayHash(agent, 943) * 2.2;
      if (h < entry) {
        return this.spot({ lat: arrival.lat, lng: arrival.lng }, "outing",
          `${arrival.name}（即日來回，未入境）`);
      }
      if (h >= depart + 1.4) {
        return this.spot({ lat: arrival.lat, lng: arrival.lng }, "outing",
          `${arrival.name}（即日來回，已離境）`);
      }
      if (h >= depart) {
        return this.spot(this.nudge(agent, arrival.lat, arrival.lng, 0.004, 71),
          "outing", `${arrival.name}離境`);
      }
    } else {
      // Overnight-tourist nightlife (modelled estimate, owner
      // decision 2026-12-24): ~10% of overnight tourists are out
      // on weekend/festival nights, ~5% on weekday nights, from
      // ~21:30 until 02:00-04:00, then back to the hotel to
      // sleep. Same-day visitors never stay overnight (above).
      // The cohort is a stable per-person trait so the same
      // tourists are out before and after midnight; the weekday
      // 5% are a subset of the weekend 10%.
      const dow = this.intentDate().getUTCDay();
      const eveningDow = h < 12 ? (dow + 6) % 7 : dow;
      const festival = !!festivalOn(this.intentDate(), "zh-HK");
      const bigNight = rest || festival || eveningDow === 5 || eveningDow === 6;
      const nightlifeShare = bigNight ? 0.10 : 0.05;
      const nightOwl = this.hash(agent.id * 37.7 + 967 * 131.7) < nightlifeShare;
      const outFrom = 21.2 + this.hash(agent.id + 968 * 131.7) * 1.3;
      const homeBy = 2 + this.hash(agent.id + 969 * 131.7) * 2;
      if (nightOwl && (h >= outFrom || h < homeBy)) {
        // Real bar from the registry near a nightlife hub
        // (Lan Kwai Fong / TST / Wan Chai / Causeway Bay);
        // hub label only as fallback when no registry is loaded.
        const hubs = [POIS.lkf, POIS.tst, POIS.wanChai || POIS.central, POIS.cwb];
        const hub = hubs[Math.floor(this.hash(agent.id + 970 * 131.7) * hubs.length)];
        const venue = this.placeIntent(agent, "nightlife", ["bar"], hub, 971, 1.2);
        if (venue) return venue;
        return this.spot(this.nudge(agent, hub.lat, hub.lng, 0.008, 61),
          "nightlife", `${hub.name}酒吧區`);
      }
      // Overnight tourists sleep first: arrival/departure windows
      // must not override the sleep window (they put ~60% of
      // tourists out shopping/sightseeing at 03:30).
      const wake = (t.purpose === "business" ? 7.7 : 8.6)
        + agent.wakeBias * 0.5 + this.dayOffset(agent, 941, 1.7);
      if (this.isSleepTime(agent, h, false, wake)) {
        return this.spot(hotel, "sleep", agent.homeName);
      }
      if (h < 5) {
        // Still up deep at night and not in the nightlife
        // cohort: back at the hotel.
        return this.spot(hotel, "home", agent.homeName);
      }
      if (isArrivalDay) {
        const entry = 8 + this.dayHash(agent, 963) * 2.2;
        if (h >= entry && h < entry + 1.2) {
          return this.spot(this.nudge(agent, arrival.lat, arrival.lng, 0.004, 71),
            "outing", `${arrival.name}入境`);
        }
        if (h >= entry + 1.2 && h < entry + 2.2) {
          return this.spot(hotel, "home", `${agent.homeName}辦理入住`);
        }
      }
      if (isDepartureDay) {
        const depart = 11 + this.dayHash(agent, 964) * 3.5;
        if (h >= depart) {
          return this.spot(this.nudge(agent, arrival.lat, arrival.lng, 0.004, 71),
            "outing", `${arrival.name}離境`);
        }
        if (h >= depart - 1) {
          return this.spot(hotel, "home", `${agent.homeName}退房`);
        }
      }
      if (h >= 6 && h < wake + 0.55) {
        return this.spot(hotel, "meals", `${agent.homeName}早餐`);
      }
    }
    if (t.purpose === "business" && h >= 9 && h < 17.5) {
      const venues = [
        { name: "香港會議展覽中心", lat: 22.2830, lng: 114.1730 },
        { name: "亞洲國際博覽館", lat: 22.3215, lng: 113.9410 },
        POIS.ifc, POIS.central,
      ];
      const v = venues[Math.floor(this.dayHash(agent, 41) * venues.length)];
      const lunchAt = 12.4 + this.dayOffset(agent, 945, 1.2);
      if (h >= lunchAt && h < lunchAt + 0.85) {
        return this.spot(this.nudge(agent, v.lat, v.lng, 0.006, 73), "meals", `${v.name}附近午餐`);
      }
      return this.spot(this.nudge(agent, v.lat, v.lng, 0.004, 72), "outing", `${v.name}會議`);
    }
    // Coherent sightseeing day (owner report 2026-12-25): one main
    // attraction per day with a realistic dwell, lunch where the
    // tourist already is, and at most one nearby second stop that
    // is reachable in the time left. The old morning/afternoon
    // independent picks teleported Disneyland -> Mong Kok lunch ->
    // Cheung Chau -> Lamma -> TST dinner -> Lo Wu in one day.
    const eligible = ATTRACTIONS.filter((a) => t.purpose !== "vfr" || a.kind !== "theme");
    const pickWeightedSight = (list, salt) => {
      const total = list.reduce((sum, a) => sum + a.weight, 0) || 1;
      let roll = this.dayHash(agent, salt) * total;
      for (const a of list) { roll -= a.weight; if (roll <= 0) return a; }
      return list[0] || null;
    };
    const main = pickWeightedSight(eligible, 31);
    if (!main) return t.sameDay
      ? this.spot({ lat: arrival.lat, lng: arrival.lng }, "outing", `${arrival.name}（即日來回，已離境）`)
      : this.spot(hotel, "home", agent.homeName);
    const mainStart = Math.max(main.open, 9.3 + this.dayHash(agent, 35) * 1.2);
    const dwell = main.dwell || (main.kind === "shop" ? 3 : main.kind === "museum" ? 2.5 : 3.5);
    const mainEnd = Math.min(main.close, mainStart + dwell);
    // Second stop: nearby, open, reachable with time to spare, and
    // never a second island/theme park in the same day.
    const secondCandidates = eligible.filter((a) => a !== main
      && !["island", "theme"].includes(a.kind)
      && !["island", "theme"].includes(main.kind)
      && kmBetween(main, a) < 6
      && this.travelMinutes(agent, main, a) <= 45);
    const second = secondCandidates.length && this.dayHash(agent, 36) < 0.7
      ? pickWeightedSight(secondCandidates, 32) : null;
    const secondStart = second ? Math.max(second.open, mainEnd + this.travelMinutes(agent, main, second) / 60) : 99;
    const secondEnd = second ? Math.min(second.close, secondStart + 2.2, 20.5) : 0;
    const atSight = (a, activity = null) => this.spot(
      this.nudge(agent, a.lat, a.lng, 0.008, 72),
      activity || (a.kind === "shop" ? "shop" : "leisure"), a.name);
    // Lunch once, where they already are (inside the park / near
    // the sight); dinner once, near the last stop or the hotel.
    const lunchAt = Math.max(mainStart + 1.2, 12.1 + this.dayOffset(agent, 945, 1.1));
    if (h >= lunchAt && h < lunchAt + 0.9 && h < mainEnd + 0.9) {
      return this.spot(this.nudge(agent, main.lat, main.lng, 0.006, 73),
        "meals", `${main.name}附近食飯`);
    }
    const dinnerAt = 18.55 + this.dayOffset(agent, 946, 2.0);
    if (h >= dinnerAt && h < dinnerAt + 0.95) {
      const last = second && secondEnd > mainEnd ? second : main;
      const nearLast = h - (second ? secondEnd : mainEnd) < 2.2;
      const food = nearLast || t.sameDay ? last
        : (kmBetween(hotel, POIS.tst) < 4 ? POIS.tst : { name: agent.homeName, ...hotel });
      return this.spot(this.nudge(agent, food.lat, food.lng, 0.006, 75),
        "meals", `${food.name}晚餐`);
    }
    if (h < mainStart) {
      // Before the main sight opens: overnight tourists wait at
      // the hotel; same-day visitors have no hotel -- they are
      // travelling to / waiting at the main sight, never "home"
      // at the border anchor (placement invariant).
      return t.sameDay ? atSight(main, "outing") : this.spot(hotel, "home", agent.homeName);
    }
    if (h < mainEnd) return atSight(main);
    if (second && h >= secondStart && h < secondEnd && secondEnd - secondStart >= 0.75) {
      return atSight(second);
    }
    if (h < 20.9 && second && h >= mainEnd && h < secondStart) {
      // Between stops: withTravel turns this into the travel leg.
      return atSight(second);
    }
    // Evening: stay near the last stop if still out, else hotel.
    const outUntil = 21.3 + this.dayHash(agent, 965) * 2.4;
    const lastEnd = second ? secondEnd : mainEnd;
    if (h < outUntil && h - lastEnd < 2.5 && this.dayHash(agent, 966) < 0.42) {
      const last = second && secondEnd > mainEnd ? second : main;
      if (h < last.close) return atSight(last);
    }
    // Same-day: still in Hong Kong until the departure window
    // above -- stay out near the last stop, never home at anchor.
    if (t.sameDay) return atSight(second && secondEnd > mainEnd ? second : main, "outing");
    return this.spot(hotel, "home", agent.homeName);
  }

  commuteSpot(agent, dest, place) {
    const delayed = this.world.mtrDelay || this.world.jam || this.world.rainstorm >= 2;
    // Some riders are always waiting at stops, even without a delay event.
    const waiting = this.hash(agent.id + 23) < (delayed ? 0.3 : 0.09);
    return {
      lat: dest.lat,
      lng: dest.lng,
      activity: waiting ? "wait" : "commute",
      place,
    };
  }

  // Congestion factor by time of day, direction and live events. Road
  // modes slow in the peaks; rail only slows on a real delay.
  // Incident line matching: suspended/delayed lists may carry line
  // ids (ISL) or names （港島綫） depending on the source feed.
  lineListed(list, nameOrId) {
    if (!list?.length || !nameOrId) return false;
    return list.some((x) => x === nameOrId
      || MTR_LINES[x]?.name === nameOrId
      || MTR_LINES[nameOrId]?.name === x);
  }

  railIncidentFactor(lineName) {
    if (this.lineListed(this.world.suspendedLines, lineName)) return 0;
    const delayed = this.world.delayedLines || [];
    if (delayed.length) return this.lineListed(delayed, lineName) ? 0.5 : 1;
    return this.world.mtrDelay ? 0.5 : 1;
  }

  congestionFactor(mode, from, to, lineName = null) {
    const minuteKey = Math.floor(this.simTime.getTime() / 60000);
    if (this._congestionMinute !== minuteKey) {
      this._congestionMinute = minuteKey;
      this._congestionCache = new Map();
    }
    const inbound = from && to
      ? (((to.lat - 22.285) ** 2 + (to.lng - 114.165) ** 2)
        < ((from.lat - 22.285) ** 2 + (from.lng - 114.165) ** 2) ? 1 : 0)
      : 2;
    const cacheKey = `${mode}|${inbound}|${this.world.jam}|${this.world.rainstorm}|${this.world.mtrDelay}|${lineName || ""}|${(this.world.delayedLines || []).join(",")}|${(this.world.suspendedLines || []).join(",")}|${(this.world.closedTunnels || []).join(",")}`;
    if (this._congestionCache.has(cacheKey)) return this._congestionCache.get(cacheKey);
    const result = this.computeCongestion(mode, inbound, lineName);
    this._congestionCache.set(cacheKey, result);
    return result;
  }

  computeCongestion(mode, inbound, lineName = null) {
    const h = hourFloat(this.simTime);
    const peak = (h >= 7.3 && h < 9.6) || (h >= 17 && h < 19.6);
    let f = 1;
    if (["car", "taxi", "bus", "minibus", "goods"].includes(mode)) {
      if (peak) f *= 0.62;
      else if (h >= 10 && h < 16) f *= 0.85;
      // Inbound in the morning / outbound in the evening is slower.
      if (inbound !== 2 && ((h < 12 && inbound === 1) || (h >= 16 && inbound === 0))) f *= 0.88;
      if (this.world.jam) f *= 0.6;
      if ((this.world.closedTunnels || []).length && ["road", "bus", "minibus", "taxi", "car"].includes(mode)) f *= 0.55;
    if ((mode === "taxi") && h >= 15.7 && h < 16.6) f *= 0.55; // taxi shift change scarcity
      if (this.world.rainstorm >= 2) f *= 0.82;
      else if (this.world.rainstorm >= 1) f *= 0.92;
    }
    if (mode === "mtr" || mode === "lrt") f *= Math.max(0.05, this.railIncidentFactor(lineName));
    if (mode === "ferry" && this.world.typhoon >= 8) f *= 0.05;
    if (mode === "tram" && this.world.typhoon >= 8) f *= 0.3;
    if (mode === "walk" && this.world.rainstorm >= 1) f *= 0.9;
    return f;
  }

  // Cruise speed in km/h for a mode, from the same table used on the map.
  cruiseKmh(mode, agent) {
    const vary = agent ? 0.9 + this.hash(agent.id + 811) * 0.2 : 1;
    switch (mode) {
      case "walk": return agent
        ? agent.walkKmh * walkSpeedFactor(agent, hourFloat(this.simTime), this.world) : 4.6;
      case "car": return 34 * vary;
      case "taxi": return 34 * vary;
      case "goods": return 30 * vary;
      case "bus": return 28 * vary;
      case "minibus": return 36 * vary;
      case "mtr": return 72;
      case "lrt": return 30;
      case "ferry": return 22;
      case "tram": return 16;
      case "fire": case "police": case "ambulance": return 52 * vary;
      default: return 25;
    }
  }

  // Average door-to-door speed including dwell/access, for duration maths.
  avgKmh(mode, agent, from, to) {
    const cruise = this.cruiseKmh(mode, agent) * this.congestionFactor(mode, from, to);
    const dwellFactor = DWELL_FACTOR[mode] || 1;
    return Math.max(3, cruise * dwellFactor);
  }

  // Island zones with no direct inter-island ferry: trips route via
  // Central/Aberdeen piers with a transfer, so Cheung Chau <-> Lamma
  // is ~2h door to door, never a 30-minute hop (owner report).
  islandZone(point) {
    const zones = [
      ["cheungchau", 22.208, 114.028, 55], ["lamma", 22.225, 114.110, 30],
      ["muiwo", 22.265, 113.997, 50], ["pengchau", 22.285, 114.038, 40],
      ["discoverybay", 22.295, 114.010, 25],
    ];
    for (const [id, lat, lng, crossing] of zones) {
      if (kmBetween(point, { lat, lng }) < 3.2) return { id, crossing };
    }
    return null;
  }

  travelMinutes(agent, from, to) {
    const fromIsland = this.islandZone(from);
    const toIsland = this.islandZone(to);
    if (fromIsland?.id !== toIsland?.id && (fromIsland || toIsland)) {
      // Ferry leg(s): wait for sailing + crossing; inter-island adds
      // the hub transfer wait and the second crossing. Plus pier
      // access at both ends. Modelled from published crossings.
      let mins = 25 + (fromIsland?.crossing || 0) + (toIsland?.crossing || 0);
      if (fromIsland && toIsland) mins += 20; // hub transfer
      if (this.world.typhoon >= 8) mins += 120; // ferries suspended
      return mins;
    }
    const km = kmBetween(from, to) * 1.25; // road/rail circuity
    const mode = this.plannedMode(agent, from, to);
    let mins;
    if (mode === "walk") {
      mins = (km / this.avgKmh("walk", agent, from, to)) * 60;
    } else if (["car", "taxi", "goods"].includes(mode)) {
      mins = 4 + (km / this.avgKmh(mode, agent, from, to)) * 60;
    } else {
      const headway = HEADWAY_MINS[mode] || 8;
      // Walk access + average wait + ride + walk egress.
      mins = 10 + headway / 2 + (km / this.avgKmh(mode, agent, from, to)) * 60;
    }
    if (this.world.mtrDelay && (mode === "mtr" || mode === "lrt")) {
      mins += this.world.mtrDelayMins || 12;
    }
    return Math.max(5, Math.round(mins));
  }

  plannedMode(agent, from, dest) {
    const share = this.transportRoll(agent, from, dest);
    if (share === "companyBus" || share === "coach") return "bus";
    if (share === "lightRail") return "lrt";
    return share;
  }

  commuteHours(agent, from, to) {
    return Math.min(2.2, Math.max(0.55, this.travelMinutes(agent, from, to) / 60 + 0.08));
  }

  stampWhen(when, fromDate) {
    const hh = String(when.getHours()).padStart(2, "0");
    const mm = String(when.getMinutes()).padStart(2, "0");
    return ymd(when) === ymd(fromDate) ? `${hh}:${mm}` : `聽朝 ${hh}:${mm}`;
  }

  spot(point, activity, place) {
    return { lat: point.lat, lng: point.lng, activity, place };
  }

  onLand(intent, agent) {
    if (intent.activity === "northbound" || intent.activity === "outbound") return intent;
    // Sleep / home intents must be residential (or valid activity land for tourists);
    // everything else just needs valid land.
    const predicate = ["sleep", "home", "chores"].includes(intent.activity)
      ? (agent ? this.sleepPredicate(agent) : isSleepOk)
      : isActivityOk;
    const p = snapToSuitable(intent.lat, intent.lng, predicate);
    return { ...intent, lat: p.lat, lng: p.lng };
  }

  fillLookahead(agent) {
    const key = this.planKey(agent);
    if (agent._lookKey === key && agent.nextActivity) return;
    if (agent._planKey !== key) this.plan(agent, false);
    if (agent.arriveActivity) {
      const eta = this.travelMinutes(agent, agent, agent.dest);
      const arriveAt = new Date(this.simTime.getTime() + eta * 60000);
      const arrived = { activity: agent.arriveActivity, place: agent.arrivePlace, lat: agent.dest.lat, lng: agent.dest.lng };
      let later = this.onLand(this.nextChange(agent, arriveAt, arrived), agent);
      if (later.activity === "commute" || later.activity === "wait") {
        later = this.arriveAfterHop(agent, later, later.whenDate || arriveAt, arrived);
      }
      later = this.delayIfFar(agent, later, arrived, arriveAt);
      agent.nextActivity = arrived.activity;
      agent.nextPlace = arrived.place;
      agent.nextWhen = this.stampWhen(arriveAt, this.simTime);
      agent.laterActivity = later.activity;
      agent.laterPlace = later.place;
      agent.laterWhen = later.when || "";
    } else {
      const intent = {
        activity: agent.activity,
        place: agent.place,
        lat: agent.dest.lat,
        lng: agent.dest.lng,
      };
      let next = this.onLand(this.nextChange(agent, this.simTime, intent), agent);
      if (next.activity !== "commute" && next.activity !== "wait") {
        next = this.delayIfFar(agent, next, agent, this.simTime);
      }
      let laterFrom = next.whenDate || new Date(this.simTime.getTime() + 20 * 60000);
      if (next.activity === "commute" || next.activity === "wait") {
        const from = { lat: agent.lat, lng: agent.lng };
        const eta = this.travelMinutes(agent, from, next);
        laterFrom = new Date((next.whenDate || laterFrom).getTime() + eta * 60000);
      }
      let later = this.onLand(this.nextChange(agent, laterFrom, next.activity === "commute" || next.activity === "wait"
        ? this.settledIntent(agent, next)
        : next), agent);
      if (later.activity === "commute" || later.activity === "wait") {
        later = this.arriveAfterHop(agent, later, later.whenDate || laterFrom, next);
      }
      later = this.delayIfFar(agent, later, next.activity === "commute" || next.activity === "wait" ? next : next, laterFrom);
      agent.nextActivity = next.activity;
      agent.nextPlace = next.place;
      agent.nextWhen = next.when || "";
      agent.laterActivity = later.activity;
      agent.laterPlace = later.place;
      agent.laterWhen = later.when || "";
    }
    const outing = this.nextOuting(agent, this.simTime);
    agent.outActivity = outing.activity;
    agent.outPlace = outing.place;
    agent.outWhen = outing.when || "";
    agent._lookKey = key;
  }

  delayIfFar(agent, step, fromPoint, fromDate) {
    if (!step?.whenDate || fromPoint?.lat == null || step.lat == null || !fromDate) return step;
    const km = Math.hypot(
      (fromPoint.lat - step.lat) * 111,
      (fromPoint.lng - step.lng) * 111 * Math.cos(((fromPoint.lat + step.lat) / 2) * Math.PI / 180),
    );
    if (km < 1.1) return step;
    const need = this.travelMinutes(agent, fromPoint, step);
    const minWhen = new Date(fromDate.getTime() + need * 60000);
    if (step.whenDate.getTime() + 60000 >= minWhen.getTime()) return step;
    return { ...step, whenDate: minWhen, when: this.stampWhen(minWhen, this.simTime) };
  }

  arriveAfterHop(agent, hop, hopFrom, fromPoint) {
    const hopEta = this.travelMinutes(agent, fromPoint, hop);
    const hopAt = new Date((hopFrom || this.simTime).getTime() + hopEta * 60000);
    const settled = this.settledIntent(agent, hop);
    return {
      ...hop,
      activity: settled.activity,
      place: settled.place,
      when: this.stampWhen(hopAt, this.simTime),
      whenDate: hopAt,
    };
  }

  nextChange(agent, fromDate, current) {
    for (let mins = 15; mins <= 18 * 60; mins += 15) {
      const when = new Date(fromDate.getTime() + mins * 60000);
      const intent = openRegistry.places.length
        ? this.enforceCompatibility(agent, this.intentFor(agent, when))
        : this.intentFor(agent, when);
      if (intent.activity !== current.activity || intent.place !== current.place) {
        const hh = String(when.getHours()).padStart(2, "0");
        const mm = String(when.getMinutes()).padStart(2, "0");
        const stamp = ymd(when) === ymd(fromDate) ? `${hh}:${mm}` : `聽朝 ${hh}:${mm}`;
        return { ...intent, when: stamp, whenDate: when };
      }
    }
    return { ...current, when: "", whenDate: null };
  }

  nextOuting(agent, fromDate) {
    for (let mins = 15; mins <= 18 * 60; mins += 15) {
      const when = new Date(fromDate.getTime() + mins * 60000);
      const intent = openRegistry.places.length
        ? this.enforceCompatibility(agent, this.intentFor(agent, when))
        : this.intentFor(agent, when);
      if (!["home", "sleep", "chores", "shelter", "commute", "wait"].includes(intent.activity)) {
        const hh = String(when.getHours()).padStart(2, "0");
        const mm = String(when.getMinutes()).padStart(2, "0");
        const stamp = ymd(when) === ymd(fromDate) ? `${hh}:${mm}` : `聽朝 ${hh}:${mm}`;
        return { ...intent, when: stamp };
      }
    }
    return { activity: "", place: "", when: "" };
  }

  homeLabel(agent) {
    return `${agent.homeName}屋企`;
  }


  hash(n) {
    // Session seed keeps results stable while browsing but different on every reload.
    const x = Math.sin(n * 12.9898 + this.seed) * 43758.5453;
    return x - Math.floor(x);
  }

  dayHash(agent, salt) {
    // Varies per agent and per calendar day, so routines are not identical every day.
    const day = this._intentDay
      ?? Math.floor(Date.UTC(this.simTime.getFullYear(), this.simTime.getMonth(), this.simTime.getDate()) / 86400000);
    return this.hash(agent.id + salt * 131.7 + day * 7.31);
  }

  // Bell-shaped daily offset in hours, centred on 0 and bounded by
  // +/- spread: most citizens are near the typical time, a few are not.
  // Deterministic for a given citizen and day, so the itinerary card and
  // the live simulation agree with each other.
  dayOffset(agent, salt, spread) {
    const mean = (this.dayHash(agent, salt)
      + this.dayHash(agent, salt + 1000)
      + this.dayHash(agent, salt + 2000)) / 3;
    return (mean - 0.5) * 2 * spread;
  }

  // Bedtime (hour float, may exceed 24 = after midnight) by age/role/
  // day-type, with a wide realistic spread. HK bedtimes are late:
  // working people commonly 23:00-00:00+, mean adult bedtime ~00:55
  // in sleep-survey data, adolescents ~23:24 school nights, children
  // and elderly earlier, weekends later. dayOffset spread 2.3 gives
  // sd ~0.77h (the old 0.5-0.6 spreads had sd ~0.2h, so the whole
  // city fell asleep within minutes of each other at 23:00).
  bedtime(agent, rest) {
    let base;
    if (agent.age <= 10) base = 21.3;
    else if (agent.age <= 13) base = 22.3;
    else if (agent.age <= 17) base = rest ? 24.3 : 23.4;
    else if (agent.age <= 24) base = 24.8;
    else if (agent.role === "retiree") base = 22.6;
    else if (agent.role === "helper") base = 23.6;
    else if (agent.role === "tourist") base = 24.4;
    else if (scheduleOf(agent) === "retail") base = 24.7;
    else if (scheduleOf(agent) === "driver") base = 23.9;
    else if (scheduleOf(agent) === "home") base = 23.9;
    else base = 24.5;
    if (rest && agent.age > 17) base += agent.role === "retiree" ? 0.25 : 0.55;
    // Wider spread (sd ~1.2h) and a lower floor for children and
    // retirees, so evening sleep is small but non-zero (early
    // sleepers) instead of exactly 0.0% at 19:30.
    const bed = base + this.dayOffset(agent, 910, 3.6);
    const floor = agent.age <= 10 ? 19.2 : agent.role === "retiree" ? 19.4 : 20.3;
    return Math.max(floor, Math.min(27.6, bed));
  }

  // True during the citizen's sleep window. Handles bedtimes after
  // midnight: at 00:30 a 00:45-bedtime citizen is still awake
  // (evening home activity), not asleep since 23:00.
  isSleepTime(agent, h, rest, wake) {
    const bed = this.bedtime(agent, rest);
    if (h >= 12) return h >= bed;
    return h < wake && h >= bed - 24;
  }

  // Evening/night at home before bed: mostly 屋企休息, some chores,
  // a little late supper / home entertainment. This is what most of
  // Hong Kong is doing at 23:00 — not sleeping yet.
  eveningHome(agent, h) {
    const roll = this.dayHash(agent, 920 + Math.floor(h));
    const helper = agent.role === "helper";
    const late = h >= 22 || h < 5;
    // Helpers do more chores, but not 16-28% of them at 23:30;
    // everyone else does some chores in the evening too.
    const choresP = helper ? (late ? 0.05 : 0.16) : (late ? 0.02 : 0.07);
    if (roll < choresP) return this.spot(agent.home, "chores", this.homeLabel(agent));
    if (roll < choresP + (helper ? 0.08 : late ? 0.05 : 0.07)) {
      return this.spot(agent.home, "meals", this.homeLabel(agent));
    }
    // Rest-day evenings at home are more leisure (film, games,
    // family) and less plain "home" than weekday evenings.
    const dow = this.intentDate().getUTCDay();
    const restEvening = (dow === 0 || dow === 6 || this.isPublicHoliday())
      && h >= 17.5 && h < 23;
    if (roll < choresP + (late ? 0.26 : 0.2) + (restEvening ? 0.05 : 0)) {
      return this.spot(agent.home, "leisure", this.homeLabel(agent));
    }
    return this.spot(agent.home, "home", this.homeLabel(agent));
  }

  // Correlated daily factor per district, -1..1: some district-days are
  // simply livelier or quieter, so variation is not pure independent noise.
  cityMood(agent) {
    const day = this._intentDay
      ?? Math.floor(Date.UTC(this.simTime.getFullYear(), this.simTime.getMonth(), this.simTime.getDate()) / 86400000);
    const idx = DISTRICTS.findIndex((d) => d.id === agent.districtId);
    const mean = (this.hash(idx * 977.3 + day * 3.17)
      + this.hash(idx * 613.1 + day * 5.71 + 40)
      + this.hash(day * 1.93 + 80)) / 3;
    return (mean - 0.5) * 2;
  }

  nudge(agent, lat, lng, spread, salt) {
    // Stable outing spot near the anchor, capped so a label like a clinic
    // or tea house never lands kilometres away on a hillside. Candidates
    // must be suitable land within a short setback of a road (built-up).
    const cap = Math.min(spread, 0.006);
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < 8; i += 1) {
      const wide = cap * (0.4 + this.hash(agent.id + salt + i * 3 + 5) * 0.6);
      const point = {
        lat: lat + (this.hash(agent.id + salt + i * 7) - 0.5) * wide,
        lng: lng + (this.hash(agent.id + salt + 17 + i * 11) - 0.5) * wide * 1.2,
      };
      if (!isActivityOk(point.lat, point.lng)) continue;
      const roadD = distanceToRoad(point);
      if (roadD > 0.0012) continue;
      const score = Math.hypot(point.lat - lat, point.lng - lng) + roadD;
      if (score < bestScore) { best = point; bestScore = score; }
    }
    return best || snapToSuitable(lat, lng, isActivityOk);
  }

  // ================= Real vehicle system =================
  // Every vehicle on the map is a simulated entity with a purpose: a
  // scheduled bus/minibus/MTR/LRT/ferry service, a citizen's car, a taxi
  // with a state, or a work vehicle. There is no ambient decoration traffic.

  makeVehicle(fields) {
    const path = fields.path;
    const cum = pathCumKm(path);
    const vehicle = {
      id: this.vehicleSeq++,
      kind: fields.kind,
      operator: fields.operator || "",
      routeId: fields.routeId || "",
      routeLabel: fields.routeLabel || "",
      fromName: fields.fromName || "",
      toName: fields.toName || "",
      destName: fields.toName || "",
      path,
      cum,
      totalKm: cum[cum.length - 1] || 0,
      distKm: fields.distKm || 0,
      dirSign: fields.dirSign || 1,
      stops: fields.stops || [],
      speedKmh: 0,
      cruiseKmh: fields.cruiseKmh || this.cruiseKmh(fields.kind),
      capacity: VEHICLE_CAPACITY[fields.kind] || 10,
      realCapacity: fields.realCapacity || REAL_VEHICLE_CAPACITY[fields.kind] || 10,
      baselineLoad: 0,
      routeIdx: fields.routeIdx ?? null,
      passengers: new Set(),
      occupantCount: fields.occupantCount || 0,
      driverId: fields.driverId || null,
      state: fields.state || "inService",
      dwellLeft: 0,
      atStop: null,
      delayMins: 0,
      color: fields.color || "#ffb020",
      heading: 0,
      lat: path[0]?.lat || 0,
      lng: path[0]?.lng || 0,
      nextStopName: "",
      etaMins: null,
      serviceKey: fields.serviceKey || "",
      headwayMins: fields.headwayMins || HEADWAY_MINS[fields.kind] || 10,
      dwellSec: fields.dwellSec ?? 25,
      terminusDwellSec: fields.terminusDwellSec ?? 180,
      emergency: fields.emergency || null,
      stationName: fields.stationName || "",
      incidentType: fields.incidentType || "",
      crew: fields.crew || 0,
      targetPoint: fields.targetPoint || null,
      targetName: fields.targetName || "",
      lightweight: !!fields.lightweight,
      retiring: false,
      _pendingDt: 0,
    };
    this.syncVehiclePosition(vehicle);
    if (vehicle.serviceKey) vehicle.baselineLoad = this.targetLoad(vehicle);
    this.vehicles.push(vehicle);
    this.vehicleMap.set(vehicle.id, vehicle);
    if (vehicle.serviceKey) {
      if (!this.serviceVehicles.has(vehicle.serviceKey)) this.serviceVehicles.set(vehicle.serviceKey, new Set());
      this.serviceVehicles.get(vehicle.serviceKey).add(vehicle);
    }
    return vehicle;
  }

  // Estimated real-person passenger load. Simulated agents aboard are a
  // sample (~1 per 753 people), so an in-service vehicle also carries a
  // baseline load driven by time of day, day type, direction, position
  // along the route and route demand. This is why vehicles no longer
  // show 0 passengers: only depot/terminus-emptying and vacant taxis
  // are legitimately empty, and they are labelled as such.
  demandFactor(kind) {
    const h = hourFloat(this.simTime);
    const day = this.simTime.getDay();
    const weekend = day === 0 || day === 6;
    let f;
    if (h < 5) f = 0.05;
    else if (h < 6.5) f = 0.14;
    else if (h < 9.5) f = weekend ? 0.34 : 0.82;
    else if (h < 12) f = weekend ? 0.48 : 0.40;
    else if (h < 14) f = 0.50;
    else if (h < 17) f = weekend ? 0.52 : 0.38;
    else if (h < 19.5) f = weekend ? 0.50 : 0.80;
    else if (h < 22) f = 0.42;
    else f = 0.18;
    if (kind === "ferry" && weekend && h >= 8 && h < 19) f = Math.max(f, 0.62);
    if (kind === "minibus") f = Math.min(0.98, f * 1.18); // fill-and-go
    if (this.world.typhoon >= 8) f *= 0.35;
    else if (this.world.rainstorm >= 2) f *= 0.8;
    return f;
  }

  targetLoad(vehicle) {
    const cap = vehicle.realCapacity || 10;
    const frac = vehicle.totalKm > 0 ? vehicle.distKm / vehicle.totalKm : 0.5;
    // Load builds from the terminus, peaks mid-route, empties at the end.
    const profile = 0.22 + 0.78 * Math.pow(Math.sin(Math.PI * Math.min(0.98, Math.max(0.02, frac))), 0.65);
    const h = hourFloat(this.simTime);
    const cbd = /中環|金鐘|灣仔|銅鑼灣|尖沙咀|旺角|觀塘|鰂魚涌|九龍灣/.test(vehicle.destName || "");
    let direction = 1;
    // Directional crowding (modelled estimate): peak flow is
    // strongly one-way -- into the CBD/employment centres in the
    // morning, out in the evening; counter-peak trains are much
    // emptier. Rail asymmetry is sharper than road because the
    // peak direction is captive to the line.
    const rail = vehicle.kind === "mtr" || vehicle.kind === "lrt";
    if (h >= 6.5 && h < 9.5) direction = cbd ? (rail ? 1.32 : 1.18) : (rail ? 0.42 : 0.58);
    else if (h >= 17 && h < 19.5) direction = cbd ? (rail ? 0.48 : 0.62) : (rail ? 1.28 : 1.15);
    else if (rail && (h >= 12 && h < 14)) direction = cbd ? 1.08 : 0.9;
    const routeFactor = 0.55 + this.hash(vehicle.id * 3 + (vehicle.routeLabel || "").length * 17) * 0.75;
    const headwayFactor = Math.min(1.25, Math.max(0.6, 9 / Math.max(2, vehicle.headwayMins || 9)));
    const load = cap * this.demandFactor(vehicle.kind) * profile * direction * routeFactor * headwayFactor * 1.55;
    // In-service public transport is never literally empty in this model.
    return Math.max(2, Math.min(cap, load));
  }

  estimatedPassengers(vehicle) {
    // Hard constraint for every kind: never above real capacity.
    const cap = vehicle.realCapacity || 9999;
    if (vehicle.emergency) return Math.min(cap, vehicle.crew || cap);
    if (vehicle.kind === "taxi") {
      return vehicle.state === "occupied" ? Math.min(cap, Math.max(1, vehicle.occupantCount || vehicle.passengers.size)) : 0;
    }
    if (vehicle.kind === "car" || vehicle.kind === "goods") {
      return Math.min(cap, Math.max(1, vehicle.occupantCount || 1));
    }
    if (vehicle.state === "terminus") return Math.round(Math.min(vehicle.baselineLoad || 0, 6));
    // Blend stored load with current time/position target so loads
    // follow the day curve even after time jumps.
    const blended = ((vehicle.baselineLoad || 0) + this.targetLoad(vehicle)) / 2;
    // Hard constraint: never above maximum capacity (minibus = seats).
    return Math.min(vehicle.realCapacity || 9999,
      Math.max(vehicle.passengers.size, Math.round(blended)));
  }

  occupancyStats() {
    const byKind = {};
    for (const v of this.vehicles) {
      if (!v.serviceKey || v.state !== "inService") continue;
      const b = byKind[v.kind] || (byKind[v.kind] = { vehicles: 0, empty: 0, full: 0, loadFactorSum: 0, factors: [] });
      b.vehicles += 1;
      const est = this.estimatedPassengers(v);
      if (est <= 0) b.empty += 1;
      if (est >= (v.realCapacity || 1) * 0.98) b.full += 1;
      const f = est / (v.realCapacity || 1);
      b.loadFactorSum += f;
      b.factors.push(f);
    }
    for (const b of Object.values(byKind)) {
      b.meanLoadFactor = b.vehicles ? +(b.loadFactorSum / b.vehicles).toFixed(3) : 0;
      b.factors.sort((x, y) => x - y);
      b.p90LoadFactor = b.factors.length ? +b.factors[Math.min(b.factors.length - 1, Math.floor(b.factors.length * 0.9))].toFixed(3) : 0;
      b.pctFull = b.vehicles ? +(100 * b.full / b.vehicles).toFixed(1) : 0;
      b.pctZero = b.vehicles ? +(100 * b.empty / b.vehicles).toFixed(1) : 0;
      delete b.loadFactorSum;
      delete b.factors;
    }
    return byKind;
  }

  syncVehiclePosition(vehicle) {
    const pt = pointAtKm(vehicle.path, vehicle.cum, vehicle.distKm, vehicle._pt || (vehicle._pt = {}));
    vehicle.lat = pt.lat;
    vehicle.lng = pt.lng;
    vehicle.heading = pt.heading || 0;
    vehicle.segKm = pt.segKm || 0;
    // Underground vehicles (road tunnel / MTR tunnel) are simulated
    // normally but never drawn on the surface; bridges stay visible.
    vehicle.underground = !!pt.underground;
    vehicle.onBridge = !!((pt.flags || 0) & 16);
    vehicle.onRoadGeometry = !!((pt.flags || 0) & 2);
    // Lightweight bus/minibus services advance on the stop polyline
    // until promoted to road geometry, and a failed road route falls
    // back to a chord: neither carries road flags. On water such a
    // vehicle is in a harbour tunnel (or on a bridge we cannot prove),
    // so it must not be drawn on the sea surface. Road-geometry
    // segments keep their flags, so coastal roads the coarse land
    // mask calls water stay visible, and bridge-flagged segments
    // stay visible everywhere.
    if (!vehicle.underground && !vehicle.onBridge && !(pt.flags || 0)
      && SURFACE_CHECK_KINDS.has(vehicle.kind)
      && !isLand(vehicle.lat, vehicle.lng)) {
      vehicle.underground = true;
    }
    const next = nextStopAfter(vehicle.stops, vehicle.distKm + 0.02);
    vehicle.nextStopName = vehicle.atStop ? vehicle.atStop.name : (next ? next.name : vehicle.destName);
    vehicle.etaMins = vehicle.speedKmh > 1 && next
      ? Math.max(1, Math.round(((next.distKm - vehicle.distKm) / vehicle.speedKmh) * 60))
      : null;
    // Riders are exactly where their vehicle is, whenever it moves
    // (advance, terminus flip, emergency leg, dispatch): syncing
    // only in updateVehicles left a rider behind when a vehicle
    // repositioned after the passenger sync in the same tick
    // (audit passengerPositionMismatch at full scale).
    if (vehicle.passengers?.size && this._agentById) {
      for (const id of vehicle.passengers) {
        const agent = this._agentById.get(id);
        if (!agent) continue;
        agent.lat = vehicle.lat;
        agent.lng = vehicle.lng;
        agent.underground = !!vehicle.underground;
      }
    }
  }

  serviceStops(path, names) {
    const cum = pathCumKm(path);
    if (names) {
      return names.map((stop, i) => ({
        name: stop.name,
        lat: stop.lat,
        lng: stop.lng,
        canonicalIdx: i,
        distKm: cum[Math.min(i, cum.length - 1)] || 0,
      }));
    }
    // Bus/minibus stops roughly every 700 m along the road path.
    const stops = [];
    const total = cum[cum.length - 1] || 0;
    const stepKm = 0.7;
    let canonicalIdx = 0;
    for (let d = 0; d <= total; d += stepKm) {
      const pt = pointAtKm(path, cum, d);
      const near = nearestStation(pt);
      const district = nearestDistrict(pt.lat, pt.lng);
      stops.push({
        name: kmBetween(pt, near) < 0.45 ? `${near.name}站` : `${district.name}巴士站`,
        lat: pt.lat, lng: pt.lng, canonicalIdx: canonicalIdx++, distKm: d,
      });
    }
    if (!stops.length || total - stops[stops.length - 1].distKm > 0.25) {
      const end = path[path.length - 1];
      stops.push({ name: "總站", lat: end.lat, lng: end.lng, canonicalIdx: canonicalIdx, distKm: total });
    }
    return stops;
  }

  // Geometry for a real route: GTFS shape if present, else road-routed
  // stop-to-stop for road modes, station-to-station for rail/ferry.
  // Returns {path, stops:[{name,lat,lng,canonicalIdx,distKm}]}.
  routeGeometry(route) {
    if (route._geometry) return route._geometry;
    const stops = route.stops.map((idx) => openRegistry.stops[idx]);
    let path = null;
    let stopDist = null;
    const railLine = (route.mode === "mtr" || route.mode === "lrt")
      ? openRegistry.railGeometry?.[`${route.mode}:${route.name}:${route.from}>${route.to}`]
      : null;
    if (railLine?.points?.length > 1) {
      // Real OSM track geometry: trains follow the rails (arc-length
      // interpolation), not station-to-station chords. Underground
      // flag per point from the station segment it lies in.
      const sd = railLine.stopDistKm || [];
      let acc = 0;
      path = railLine.points.map(([lat, lng], i) => {
        if (i > 0) acc += kmBetween({ lat: railLine.points[i-1][0], lng: railLine.points[i-1][1] }, { lat, lng });
        let seg = 0;
        while (seg < sd.length - 1 && acc > sd[seg + 1]) seg += 1;
        return {
          lat, lng,
          underground: route.mode === "mtr" && stops[seg + 1]
            ? railSegmentUnderground(route.name, stops[seg].name, stops[seg + 1].name)
            : false,
        };
      });
      stopDist = sd.slice(0, stops.length);
    } else if (route.shape && route.shape.length > 1) {
      path = route.shape.map((pt) => (Array.isArray(pt) ? { lat: pt[0], lng: pt[1] } : pt));
    } else if (["bus", "minibus", "tram"].includes(route.mode)) {
      path = [];
      stopDist = [];
      let acc = 0;
      for (let i = 0; i < stops.length; i += 1) {
        if (i === 0) {
          path.push({ lat: stops[0].lat, lng: stops[0].lng });
          stopDist.push(0);
          continue;
        }
        this._legCache = this._legCache || new Map();
        const legKey = `${stops[i - 1].idx}>${stops[i].idx}`;
        let leg = this._legCache.get(legKey);
        if (!leg) {
          // Every inter-stop leg is map-matched onto the classified
          // road graph. NO straight chords for any bus/minibus/tram
          // route: vehicles follow their actual road route.
          leg = routeOnRoads(snapToRoad(stops[i - 1], 0.01), snapToRoad(stops[i], 0.01));
          if (!leg || leg.length < 3 || !leg.some((pt) => pt.flags !== undefined)) {
            leg = leg && leg.length >= 2 ? leg : [stops[i - 1], stops[i]];
            leg = leg.map((pt) => ({ ...pt, chordFallback: true }));
          }
          if (this._legCache.size > 12000) this._legCache.clear();
          this._legCache.set(legKey, leg);
        }
        const legCum = pathCumKm(leg);
        acc += legCum[legCum.length - 1] || kmBetween(stops[i - 1], stops[i]);
        for (let j = 1; j < leg.length; j += 1) path.push(leg[j]);
        path.push({ lat: stops[i].lat, lng: stops[i].lng });
        stopDist.push(acc);
      }
    } else if (route.mode === "ferry") {
      path = [];
      stopDist = [];
      let acc = 0;
      for (let i = 0; i < stops.length; i += 1) {
        if (i === 0) { path.push({ lat: stops[0].lat, lng: stops[0].lng }); stopDist.push(0); continue; }
        const leg = waterPath(stops[i - 1], stops[i]);
        const legCum = pathCumKm(leg);
        acc += legCum[legCum.length - 1] || kmBetween(stops[i - 1], stops[i]);
        for (let j = 1; j < leg.length; j += 1) path.push(leg[j]);
        stopDist.push(acc);
      }
    } else {
      path = stops.map((st, i) => ({
        lat: st.lat, lng: st.lng,
        underground: route.mode === "mtr" && i > 0
          ? railSegmentUnderground(route.name, stops[i - 1].name, st.name)
          : false,
      }));
    }
    if (!path || path.length < 2) path = stops.map((st) => ({ lat: st.lat, lng: st.lng }));
    const cum = pathCumKm(path);
    const total = cum[cum.length - 1] || 0;
    if (!stopDist) {
      // Project each stop onto the path by nearest vertex distance.
      stopDist = stops.map((st) => {
        let best = 0;
        let bestD = Infinity;
        for (let i = 0; i < path.length; i += 1) {
          const d = kmBetween(st, path[i]);
          if (d < bestD) { bestD = d; best = cum[i]; }
        }
        return best;
      });
      for (let i = 1; i < stopDist.length; i += 1) {
        stopDist[i] = Math.max(stopDist[i], stopDist[i - 1] + 0.01);
      }
      if (stopDist.length) stopDist[stopDist.length - 1] = Math.min(total, Math.max(stopDist[stopDist.length - 1], total - 0.01));
    }
    const geometry = {
      chordLegs: path.filter((pt) => pt.chordFallback).length,
      path,
      stops: stops.map((st, i) => ({
        name: st.name, lat: st.lat, lng: st.lng,
        canonicalIdx: i, distKm: Math.min(total, stopDist[i] || 0),
      })),
    };
    route._geometry = geometry;
    return geometry;
  }

  // Spawn scheduled vehicles for one real route-direction, by headway.
  // Each generated route IS one direction, so vehicles spawn only for
  // that direction and flip to the reverse route at the terminus.
  // A global budget caps instantiated services; citizens whose route
  // cannot be instantiated fall back to walk/taxi in buildTripSegments
  // rather than waiting forever for a vehicle that will never come.
  // Maximum capacity by actual vehicle type (data/capacity-manifest.json).
  capacityFor(route) {
    const C = CAPACITY_BY_TYPE;
    const name = `${route.name || ""} ${route.longName || ""} ${route.from || ""} ${route.to || ""}`;
    switch (route.mode) {
      case "minibus": return this.hash(route.idx * 7) < 0.35 ? C.minibus16 : C.minibus19;
      case "bus":
        if (route.operator === "NLB" || route.operator === "DB" || route.operator === "PI") return C.busSingleDeck;
        if (/機場|Airport|A\d|E\d/.test(name)) return C.busAirport;
        return C.busDoubleDeck;
      case "mtr":
        if (/南港島|South Island/.test(name)) return C.mtrSouthIsland3;
        if (/迪士尼|Disneyland/.test(name)) return C.mtrDisney4;
        if (/機場快|Airport Express/.test(name)) return C.airportExpress;
        if (/東鐵|East Rail/.test(name)) return C.mtrEastRail9;
        if (/屯馬|Tuen Ma/.test(name)) return C.mtrTuenMa8;
        return C.mtrUrban8;
      case "lrt": return this.hash(route.idx * 11) < 0.4 ? C.lrtCoupled : C.lrtSingle;
      case "tram": return route.operator === "PTRAM" ? C.peakTram : C.tram;
      case "ferry":
        if (/長洲|梅窩|Cheung Chau|Mui Wo/.test(name)) return C.ferryOutlying;
        if (/尖沙咀|中環|灣仔|Tsim Sha|Central|Wan Chai/.test(name)) return C.ferryHarbour;
        if (/東龍|塔門|吉澳|kaito|街渡/i.test(name)) return C.ferryKaito;
        return C.ferryFast;
      default: return REAL_VEHICLE_CAPACITY[route.mode] || 10;
    }
  }

  // Realistic fleet size for one route-direction at the current sim
  // time: vehicles = (one-way run time + terminus layover) / headway
  // for the current period. Headways/run times come from GTFS and
  // operator data (MTR per-line frequencies are labelled estimates in
  // data.js). First/last service and service days are respected:
  // outside service hours the target is zero (overnight routes with
  // last > 24:00 keep running). No arbitrary per-mode caps.
  fleetPlan(route, atHour = null) {
    const hour = atHour ?? hourFloat(this.simTime);
    const parseTime = (t) => {
      if (!t) return null;
      const [hh, mm] = t.split(":").map(Number);
      return hh + (mm || 0) / 60;
    };
    if (route.serviceDays && !route.serviceDays[(this.simTime.getDay() + 6) % 7]) {
      return { count: 0, headway: null, oneWayMins: 0, inService: false };
    }
    const first = parseTime(route.first);
    const last = parseTime(route.last);
    const h24 = hour < 4 ? hour + 24 : hour;
    if (first !== null && last !== null && last === first
      && (h24 < first - 0.25 || h24 > first + 1.5)) {
      // Single-trip special routes (first == last in GTFS).
      return { count: 0, headway: null, oneWayMins: 0, inService: false };
    }
    if (first !== null && last !== null && last > first
      && (h24 < first - 0.25 || h24 > last + 0.25)) {
      return { count: 0, headway: null, oneWayMins: 0, inService: false };
    }
    if (route.mode === "ferry" && this.world.typhoon >= 8) {
      return { count: 0, headway: null, oneWayMins: 0, inService: false };
    }
    // Suspended line: no trains are planned at all, citizens reroute
    // in transportRoll/planTransit instead of waiting for a ghost train.
    if (route.mode === "mtr" && this.lineListed(this.world.suspendedLines, route.name)) {
      return { count: 0, headway: null, oneWayMins: 0, inService: false };
    }
    const peak = (hour >= 7.3 && hour < 9.6) || (hour >= 17 && hour < 19.6);
    const late = hour >= 23 || hour < 5.5;
    const evening = hour >= 19.6 && hour < 23;
    const early = hour >= 5.5 && hour < 7.3;
    let headway = (peak ? route.headwayPeakMin : route.headwayOffpeakMin)
      || (route.headwayMins || 12) * (peak ? 0.75 : 1);
    if (evening) headway *= 1.15;
    if (late) headway *= 1.6;
    if (early) headway *= 1.3;
    headway = Math.max(route.mode === "mtr" ? 1.8 : 2, headway);
    // Delayed line runs a thinner service; road incidents thin bus/
    // minibus frequency as vehicles bunch in the jam.
    if (route.mode === "mtr" && this.railIncidentFactor(route.name) < 1) headway *= 1.8;
    if ((route.mode === "bus" || route.mode === "minibus") && this.world.jam) headway *= 1.25;
    if ((route.mode === "bus" || route.mode === "minibus") && (this.world.closedTunnels || []).length) headway *= 1.2;
    // One-way run time: GTFS runMin when present, else stop-polyline
    // length (circuity-adjusted) at the mode's average speed.
    let oneWayMins = route.runMin || 0;
    if (!oneWayMins) {
      const stops = route.stops.map((idx) => openRegistry.stops[idx]).filter(Boolean);
      let km = 0;
      for (let i = 1; i < stops.length; i += 1) km += kmBetween(stops[i - 1], stops[i]);
      km *= route.mode === "ferry" ? 1.05 : 1.22;
      const avg = this.avgKmh(route.mode, null, stops[0], stops[stops.length - 1]);
      oneWayMins = (km / Math.max(6, avg)) * 60;
    }
    // Ferry turnaround is short (modelled estimate, 3 min): the
    // published GTFS journey time already absorbs berthing slack.
    // An 8 min layover doubled single-vessel shuttles whose
    // timetable proves one boat (Sai Wan Ho-Kwun Tong: 15 min
    // crossing, departures offset by exactly 15 min at each end,
    // 30 min headway -> one vessel; 2*(15+8)/30 rounded to 2).
    const layoverMins = route.mode === "mtr" ? 4 : route.mode === "ferry" ? 3 : 5;
    // Fleet builds up after first departure and winds down before
    // last arrival instead of appearing/disappearing all at once.
    let ramp = 1;
    if (first !== null) ramp = Math.min(ramp, Math.max(0.15, (h24 - first + 0.5) / Math.max(0.5, oneWayMins / 60)));
    if (last !== null) ramp = Math.min(ramp, Math.max(0.15, (last + 0.25 - h24 + oneWayMins / 60) / Math.max(0.5, oneWayMins / 60)));
    const count = Math.max(1, Math.round(((oneWayMins + layoverMins) / headway) * ramp));
    // Ferries are one fleet shuttling both directions: the vessel
    // count is round-trip cycle / headway for the PAIR, not a
    // minimum of one per direction. Rounding per direction doubled
    // single-vessel routes (e.g. Sai Wan Ho–Sam Ka Tsuen: 10 min
    // run + 3 layover = 26 min cycle, 30 min headway -> 1 vessel,
    // not 1 each way). count stays the per-direction share so fleet
    // totals sum correctly; pairCount is the integer fleet size.
    const pairCount = route.mode === "ferry"
      ? Math.max(1, Math.round((2 * (oneWayMins + layoverMins) / headway) * ramp))
      : null;
    return {
      count: pairCount !== null ? pairCount / 2 : count,
      pairCount, headway, oneWayMins, inService: true,
    };
  }

  // Lightweight geometry: stop polyline only. Vehicles on it advance
  // by schedule mathematics (position along route + dwell) and are
  // drawn as density at territory zoom. Before a lightweight vehicle
  // is drawn at street zoom, clicked, searched or boarded, its whole
  // service is promoted to the real road/track geometry
  // (promoteService), so no vehicle is ever seen travelling a
  // straight stop-to-stop chord.
  lightGeometry(route) {
    if (route._lightGeometry) return route._lightGeometry;
    const stops = route.stops.map((idx) => openRegistry.stops[idx]).filter(Boolean);
    const path = stops.map((st) => ({ lat: st.lat, lng: st.lng }));
    const cum = pathCumKm(path);
    const total = cum[cum.length - 1] || 0;
    route._lightGeometry = {
      path,
      stops: stops.map((st, i) => ({
        name: st.name, lat: st.lat, lng: st.lng, canonicalIdx: i, distKm: cum[i] || 0,
      })),
      totalKm: total,
    };
    return route._lightGeometry;
  }

  promoteService(serviceKey) {
    const set = this.serviceVehicles.get(serviceKey);
    if (!set || !set.size) return false;
    const sample = [...set][0];
    if (!sample.lightweight) return true;
    const route = openRegistry.routes[sample.routeIdx];
    if (!route) return false;
    const { path, stops } = this.routeGeometry(route);
    const cum = pathCumKm(path);
    const totalKm = cum[cum.length - 1] || 0;
    if (totalKm < 0.2) return false;
    for (const vehicle of set) {
      const frac = vehicle.totalKm > 0 ? vehicle.distKm / vehicle.totalKm : 0;
      // A flipped vehicle travels the reverse direction; reverse the
      // promoted geometry to match its current heading.
      const reversed = vehicle.dirSign === -1;
      vehicle.path = reversed ? [...path].reverse() : path;
      vehicle.cum = pathCumKm(vehicle.path);
      vehicle.totalKm = vehicle.cum[vehicle.cum.length - 1] || totalKm;
      vehicle.stops = reversed
        ? [...stops].reverse().map((st) => ({ ...st, distKm: vehicle.totalKm - st.distKm }))
          .sort((a, b) => a.distKm - b.distKm)
        : stops;
      vehicle.distKm = frac * vehicle.totalKm;
      vehicle.lightweight = false;
      this.syncVehiclePosition(vehicle);
    }
    return true;
  }

  spawnServiceVehicles(route, n, { lightweight = false, atTerminus = false } = {}) {
    const key = `${route.mode}:${route.idx}:1`;
    const plan = this.fleetPlan(route);
    const geom = lightweight ? this.lightGeometry(route) : this.routeGeometry(route);
    const { path, stops } = geom;
    const cum = pathCumKm(path);
    const totalKm = cum[cum.length - 1] || 0;
    if (totalKm < 0.2) return key;
    const colors = { bus: "#ffd166", minibus: "#8ac926", mtr: "#9bd1ff", lrt: "#00a651", ferry: "#22d3ee", tram: "#007a3d" };
    const existing = this.serviceVehicles.get(key)?.size || 0;
    for (let i = 0; i < n; i += 1) {
      const slot = existing + i;
      this.makeVehicle({
        kind: route.mode, routeId: route.id, routeIdx: route.idx, operator: route.operator,
        routeLabel: route.mode === "mtr" ? mtrLineName(route.name)
          : route.mode === "lrt" ? route.name : `${operatorLabel(route.operator)} ${route.name}`.trim(),
        fromName: route.from, toName: route.to,
        path, stops, dirSign: 1,
        // Even headway spacing along the route (schedule phase), with
        // a small deterministic jitter so services are not metronomic.
        distKm: atTerminus ? 0
          : totalKm * (((slot + 0.5) / Math.max(1, existing + n))
            + (this.hash(route.idx * 31 + slot * 7) - 0.5) * 0.02),
        headwayMins: plan.headway || route.headwayMins || 12,
        color: route.color || OPERATOR_COLORS[route.operator] || colors[route.mode] || "#ffb020",
        dwellSec: route.mode === "mtr" ? 32 : route.mode === "ferry" ? 240 : route.mode === "bus" ? 22 : 18,
        terminusDwellSec: route.mode === "mtr" ? 240 : 300,
        serviceKey: key, realCapacity: this.capacityFor(route),
        lightweight,
      });
    }
    return key;
  }

  // Route-direction pair helpers: both directions of a route share
  // ONE vehicle fleet. A vehicle finishing a trip flips at the
  // terminus and departs back as the reverse-direction service, so
  // the fleet total is the sum of the two direction targets and the
  // split between directions drifts as vehicles flip. Managing each
  // direction separately (the old behaviour) meant a sparse route
  // (e.g. GMB 33: 9 min run, 15 min headway, 1 vehicle per
  // direction) showed 0 vehicles one way and 2 the other after a
  // flip, and rebalance/ensureService then spawned a replacement
  // and retired the "excess" -- fleet churn for a normal timetable
  // state. A direction with no vehicle en route right now is not
  // unserved: its next departure is the pair vehicle flipping at
  // the terminus, exactly like the real shuttle.
  routePair(route) {
    const reverse = openRegistry.routes[route.reverseIdx];
    // Only mutual pairs share a fleet; variant routes that pair
    // asymmetrically (same termini, different stopping patterns)
    // keep managing themselves.
    if (!reverse || reverse === route || reverse.mode !== route.mode) return null;
    // Ferries keep the original any-reverse pairing (their
    // pairCount is already a whole-fleet size); other modes only
    // share a fleet on a mutual pair.
    if (route.mode !== "ferry" && reverse.reverseIdx !== route.idx) return null;
    return reverse;
  }

  pairVehicles(route) {
    const out = [];
    for (const r of [route, this.routePair(route)]) {
      if (!r) continue;
      for (const v of this.serviceVehicles.get(`${r.mode}:${r.idx}:1`) || []) out.push(v);
    }
    return out;
  }

  // Total fleet target for the pair at the current time. Ferries
  // already plan pairCount as the whole-fleet size; other modes
  // plan per direction, so the pair total is the sum.
  pairFleetTarget(route) {
    const reverse = this.routePair(route);
    const plan = this.fleetPlan(route);
    const revPlan = reverse ? this.fleetPlan(reverse) : null;
    if (route.mode === "ferry") {
      return {
        plan, revPlan, reverse,
        target: Math.max(
          plan.inService ? plan.pairCount : 0,
          revPlan?.inService ? revPlan.pairCount : 0,
        ),
      };
    }
    return {
      plan, revPlan, reverse,
      target: (plan.inService ? plan.count : 0)
        + (revPlan?.inService ? revPlan.count : 0),
    };
  }

  // Spawn `total` pair vehicles, filling the direction that is
  // furthest below its own target first (ferries alternate, as a
  // single vessel starts in one direction and flips).
  spawnPairVehicles(route, total, { atTerminus = false, promote = false } = {}) {
    const reverse = this.routePair(route);
    if (route.mode === "ferry") {
      const current = this.pairVehicles(route).filter((v) => !v.retiring).length;
      for (let i = 0; i < total; i += 1) {
        const dirRoute = reverse && (current + i) % 2 === 1 ? reverse : route;
        this.spawnServiceVehicles(dirRoute, 1, { atTerminus });
      }
      return;
    }
    const { plan, revPlan } = this.pairFleetTarget(route);
    const wanted = new Map([
      [route, plan.inService ? plan.count : 0],
      ...(reverse ? [[reverse, revPlan.inService ? revPlan.count : 0]] : []),
    ]);
    for (let i = 0; i < total; i += 1) {
      let dirRoute = route;
      let worst = -Infinity;
      for (const [r, want] of wanted) {
        const have = [...(this.serviceVehicles.get(`${r.mode}:${r.idx}:1`) || [])]
          .filter((v) => !v.retiring).length;
        if (want - have > worst) { worst = want - have; dirRoute = r; }
      }
      const lightweight = dirRoute.mode === "bus" || dirRoute.mode === "minibus";
      this.spawnServiceVehicles(dirRoute, 1,
        { lightweight: lightweight && !promote, atTerminus });
    }
  }

  // Ferry pair helpers kept as thin aliases (callers/tests).
  ferryPair(route) { return this.routePair(route); }
  ferryPairVehicles(route) { return this.pairVehicles(route); }
  spawnFerryPair(route, total, opts = {}) { this.spawnPairVehicles(route, total, opts); }

  ensureService(route, { promote = false } = {}) {
    const key = `${route.mode}:${route.idx}:1`;
    const existing = this.serviceVehicles.get(key);
    if (existing && existing.size) {
      if (promote) this.promoteService(key);
      return key;
    }
    const { target, reverse } = this.pairFleetTarget(route);
    const current = this.pairVehicles(route).filter((v) => !v.retiring).length;
    if (target < 1) {
      // Neither direction is in service at this hour. A pair
      // vehicle still finishing its last trip counts as serving.
      return current > 0 ? key : null;
    }
    if (current >= target) {
      // The pair fleet is complete; this direction's next vehicle
      // is currently running the reverse trip and flips at the
      // terminus. Do not spawn a duplicate (the old per-direction
      // check did, inflating sparse-route fleets after every flip).
      if (promote && reverse) this.promoteService(`${reverse.mode}:${reverse.idx}:1`);
      return key;
    }
    this.spawnPairVehicles(route, target - current, { promote });
    if (promote) this.promoteService(key);
    return key;
  }

  // Keep fleet sizes following the time of day: as headways widen
  // after the peak, excess vehicles retire at the terminus (never
  // vanish mid-route, never with simulated passengers aboard); as
  // service builds up, new vehicles depart from the terminus.
  // Managed per direction PAIR (see routePair): only the pair
  // total is compared with the target, never the instantaneous
  // split, which flips legitimately move around.
  rebalanceFleet() {
    this._fleetQueue = 0;
    while (this._fleetQueue != null) this.rebalanceFleetChunk(Infinity);
  }

  rebalanceFleetChunk(limit = null, deadline = Infinity) {
    if (!openRegistry.routes.length) { this._fleetQueue = null; return; }
    const perTick = limit ?? (this.speed >= 60 ? 200 : this.mobilePerf ? 350 : 900);
    const routes = openRegistry.routes;
    const start = this._fleetQueue || 0;
    const end = Math.min(routes.length, start + perTick);
    let ri = start;
    for (; ri < end; ri += 1) {
      if (ri > start && (ri & 15) === 0 && performance.now() >= deadline) break;
      const route = routes[ri];
      const reverse = this.routePair(route);
      // One fleet for the pair, processed once on the lower index.
      if (reverse && route.idx > reverse.idx) continue;
      const { target, plan } = this.pairFleetTarget(route);
      const vehicles = this.pairVehicles(route);
      const current = vehicles.filter((v) => !v.retiring).length;
      if (target > current) {
        this.spawnPairVehicles(route, target - current, { atTerminus: current > 0 });
      } else if (target < current) {
        let excess = current - target;
        const candidates = vehicles
          .filter((v) => !v.retiring && v.passengers.size === 0)
          .sort((a, b) => (b.lightweight - a.lightweight));
        for (const v of candidates) {
          if (excess <= 0) break;
          v.retiring = true;
          excess -= 1;
        }
      }
      for (const v of vehicles) v.headwayMins = plan.headway || v.headwayMins;
    }
    this._fleetQueue = ri >= routes.length ? null : ri;
  }

  // Represented-mass balance: each simulated citizen represents
  // `scale` real people (~753 at the 10k tier), while vehicles are
  // at full scheduled count with aggregate passenger loads. These
  // ratios let the UI show people and vehicles fairly side by side
  // instead of comparing marker counts.
  // Represented people per loaded citizen. Progressive spawn means
  // agents.length can be far below the target tier while the UI is
  // already interactive; percentages use loaded citizens as the
  // denominator, so counts must extrapolate the loaded sample to
  // HK_POPULATION (81% home must read ~610萬, not 263萬).
  representedScale() {
    return HK_POPULATION / Math.max(1, this.agents?.length || 0);
  }

  representedStats() {
    const fleet = this.fleetStats();
    let passengers = 0;
    let publicVehicles = 0;
    for (const kind of ["bus", "minibus", "mtr", "lrt", "tram", "ferry"]) {
      passengers += fleet[kind]?.passengers || 0;
      publicVehicles += fleet[kind]?.vehicles || 0;
    }
    const counts = {};
    for (const a of this.agents) counts[a.activity] = (counts[a.activity] || 0) + 1;
    const travellingCitizens = ((counts.commute || 0) + (counts.wait || 0)) * this.representedScale();
    return {
      citizens: this.agents.length,
      scale: Math.round(this.representedScale()),
      representedPopulation: HK_POPULATION,
      vehicles: this.vehicles.length,
      publicVehicles,
      passengersAboard: Math.round(passengers),
      passengersPerVehicle: publicVehicles ? Math.round(passengers / publicVehicles) : 0,
      travellingRepresented: Math.round(travellingCitizens),
      travellingSharePct: +(100 * travellingCitizens / HK_POPULATION).toFixed(1),
      aboardSharePct: +(100 * passengers / HK_POPULATION).toFixed(1),
      fleet,
    };
  }

  // Simulated fleet in service by mode, for the calibration panel.
  fleetStats() {
    const byKind = {};
    for (const v of this.vehicles) {
      const b = byKind[v.kind] || (byKind[v.kind] = {
        vehicles: 0, lightweight: 0, underground: 0, passengers: 0, capacity: 0,
      });
      b.vehicles += 1;
      if (v.lightweight) b.lightweight += 1;
      if (v.underground) b.underground += 1;
      if (v.serviceKey && v.state === "inService") {
        b.passengers += this.estimatedPassengers(v);
        b.capacity += v.realCapacity || 0;
      }
    }
    for (const b of Object.values(byKind)) {
      b.meanLoadFactor = b.capacity ? +(b.passengers / b.capacity).toFixed(3) : 0;
    }
    return byKind;
  }

  // Chunked fleet build for progressive loading: route-directions
  // in slices with a yield between, then taxis/street/emergency.
  async initVehiclesChunked(yieldFrame) {
    if (this._vehiclesReady || !openRegistry.routes.length) {
      this.initVehicles();
      return;
    }
    this._vehiclesReady = true;
    const routes = openRegistry.routes;
    for (let i = 0; i < routes.length; i += 1) {
      this.ensureService(routes[i]);
      if (i % 160 === 159) await yieldFrame();
    }
    await yieldFrame();
    this.initVehiclesTail();
  }

  initVehicles() {
    if (this._vehiclesReady) return;
    this._vehiclesReady = true;
    if (openRegistry.routes.length) {
      // Every real route-direction at its realistic fleet size
      // (cycle time / headway for the current period). Rail, ferry
      // and tram spawn on full geometry; bus/minibus spawn
      // lightweight and promote to road geometry on demand.
      for (const route of openRegistry.routes) this.ensureService(route);
      this.initVehiclesTail();
      return;
    }
    this.initVehiclesFallback();
  }

  initVehiclesTail() {
    {
      // Purposeful vacant taxis cruising between stands/hotspots,
      // scaled by time of day (full taxi fleet ~18k; this is the
      // individually simulated cruising subset, the rest is in the
      // calibration panel's modelled totals).
      const hour = hourFloat(this.simTime);
      const taxiCount = (hour >= 7.3 && hour < 9.6) || (hour >= 17 && hour < 19.6) ? 180
        : hour >= 23 || hour < 5.5 ? 40 : hour >= 19.6 ? 90 : 120;
      this._taxiPathCache = new Map();
      for (let i = 0; i < taxiCount; i += 1) {
        const stand = TAXI_STANDS[i % TAXI_STANDS.length];
        const target = TAXI_STANDS[Math.floor(this.hash(i * 17 + 3) * TAXI_STANDS.length)];
        const cacheKey = `${stand.name}>${target.name}`;
        let path = this._taxiPathCache.get(cacheKey);
        if (!path) {
          path = routeOnRoads(snapToRoad(stand, 0.01), snapToRoad(target, 0.01));
          this._taxiPathCache.set(cacheKey, path);
        }
        const cum = pathCumKm(path);
        this.makeVehicle({
          kind: "taxi", operator: "的士", routeLabel: "的士（空車）",
          fromName: stand.name, toName: target.name, destName: target.name,
          path, distKm: (cum[cum.length - 1] || 0) * this.hash(i * 29 + 5),
          state: "vacant", color: "#f2f4f7", dwellSec: 0,
          targetPoint: target, targetName: target.name,
        });
      }
      this.spawnStreetLifeVehicles();
      this.spawnEmergencyVehicles();
    }
  }

  initVehiclesFallback() {
    const hour = hourFloat(this.simTime);
    const peak = (hour >= 7.3 && hour < 9.6) || (hour >= 17 && hour < 19.6);
    const spawnService = ({ kind, routeId, operator, routeLabel, fromName, toName, path, stopNames, headway, color, dwellSec, terminusDwellSec }) => {
      if (!path || path.length < 2) return;
      const cum = pathCumKm(path);
      const totalKm = cum[cum.length - 1] || 0;
      if (totalKm < 0.3) return;
      const avg = this.avgKmh(kind, null, path[0], path[path.length - 1]);
      const oneWayMins = (totalKm / Math.max(8, avg)) * 60;
      const effectiveHeadway = peak ? headway * 0.7 : headway;
      const perDirection = Math.max(1, Math.min(13, Math.round(oneWayMins / effectiveHeadway)));
      for (const dirSign of [1, -1]) {
        const dirPath = dirSign === 1 ? path : [...path].reverse();
        const stops = this.serviceStops(dirPath, stopNames
          ? (dirSign === 1 ? stopNames : [...stopNames].reverse().map((st, i, arr) => ({
            ...st, canonicalIdx: arr.length - 1 - i,
          })))
          : null);
        // serviceStops() assigned canonicalIdx in travel order; restore the
        // canonical (from->to) index for the reverse direction.
        if (!stopNames && dirSign === -1) {
          const maxIdx = Math.max(...stops.map((st) => st.canonicalIdx));
          for (const st of stops) st.canonicalIdx = maxIdx - st.canonicalIdx;
        }
        for (let i = 0; i < perDirection; i += 1) {
          this.makeVehicle({
            kind, routeId, operator, routeLabel,
            fromName: dirSign === 1 ? fromName : toName,
            toName: dirSign === 1 ? toName : fromName,
            path: dirPath, stops, dirSign,
            distKm: (totalKm * (i + this.hash(i * 13 + routeId.length)) / perDirection),
            headwayMins: effectiveHeadway,
            color, dwellSec, terminusDwellSec,
            serviceKey: `${kind}:${routeId}:${dirSign}`,
          });
        }
      }
    };

    // MTR trains on each line path (including branches).
    for (const [lineId, line] of Object.entries(MTR_LINES)) {
      for (const ids of mtrPaths(line)) {
        const stops = ids.map((id) => STATIONS[id]).filter(Boolean);
        if (stops.length < 2) continue;
        spawnService({
          kind: "mtr", routeId: lineId, operator: "港鐵", routeLabel: line.name,
          fromName: stops[0].name, toName: stops[stops.length - 1].name,
          path: stops.map((st) => ({ lat: st.lat, lng: st.lng })),
          stopNames: stops, headway: HEADWAY_MINS.mtr, color: line.color,
          dwellSec: 32, terminusDwellSec: 240,
        });
      }
    }
    // Light Rail.
    for (const line of LRT_LINES) {
      const stops = LRT_STOPS[line.id] || [];
      if (stops.length < 2) continue;
      spawnService({
        kind: "lrt", routeId: line.id, operator: "輕鐵", routeLabel: `輕鐵 ${line.id} 線`,
        fromName: stops[0].name, toName: stops[stops.length - 1].name,
        path: stops.map((st) => ({ lat: st.lat, lng: st.lng })),
        stopNames: stops, headway: HEADWAY_MINS.lrt, color: line.color,
        dwellSec: 25, terminusDwellSec: 180,
      });
    }
    // Franchised buses and green minibuses on road geometry.
    const roadService = (route, kind) => {
      const a = TERMINI[route.from] || this.placeByName(route.from);
      const b = TERMINI[route.to] || this.placeByName(route.to);
      if (!a || !b) return;
      const path = routeOnRoads(snapToRoad(a, 0.02), snapToRoad(b, 0.02));
      spawnService({
        kind, routeId: route.id, operator: route.operator,
        routeLabel: `${operatorLabel(route.operator)} ${route.id}`,
        fromName: route.from, toName: route.to, path,
        headway: kind === "bus" ? HEADWAY_MINS.bus : HEADWAY_MINS.minibus,
        color: route.color, dwellSec: kind === "bus" ? 22 : 15,
        terminusDwellSec: 300,
      });
    };
    for (const route of BUS_ROUTES) roadService(route, "bus");
    for (const route of MINIBUS_ROUTES) roadService(route, "minibus");
    // Ferries pier to pier.
    for (const route of FERRY_ROUTES) {
      const a = FERRY_TERMINALS[route.from];
      const b = FERRY_TERMINALS[route.to];
      if (!a || !b) continue;
      spawnService({
        kind: "ferry", routeId: route.id, operator: route.operator,
        routeLabel: `${route.operator} ${a.name} ↔ ${b.name}`,
        fromName: a.name, toName: b.name,
        path: [{ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }],
        stopNames: [a, b], headway: Math.min(route.every || HEADWAY_MINS.ferry, 30),
        color: "#22d3ee", dwellSec: 240, terminusDwellSec: 300,
      });
    }
    // Purposeful vacant taxis cruising between stands/hotspots.
    for (let i = 0; i < 44; i += 1) {
      const stand = TAXI_STANDS[i % TAXI_STANDS.length];
      const target = TAXI_STANDS[Math.floor(this.hash(i * 17 + 3) * TAXI_STANDS.length)];
      const path = routeOnRoads(snapToRoad(stand, 0.01), snapToRoad(target, 0.01));
      const cum = pathCumKm(path);
      this.makeVehicle({
        kind: "taxi", operator: "的士", routeLabel: "的士（空車）",
        fromName: stand.name, toName: target.name, destName: target.name,
        path, distKm: (cum[cum.length - 1] || 0) * this.hash(i * 29 + 5),
        state: "vacant", color: "#f2f4f7", dwellSec: 0,
        targetPoint: target, targetName: target.name,
      });
    }
  }

  // Street-life vehicles with real purposes: school buses (school-run
  // hours), red minibuses (fill-and-go, no official route data so
  // representative corridors, labelled as such), refuse trucks
  // (pre-dawn rounds). All follow road geometry.
  spawnStreetLifeVehicles() {
    const corridors = [
      [POIS.mongKok, POIS.tst], [POIS.cwb, POIS.central], [POIS.mongKok, POIS.kaiTak],
      [POIS.westK, POIS.mongKok], [POIS.central, POIS.wanChai],
    ];
    const add = (kind, label, operator, color, a, b, cap, salt) => {
      const path = routeOnRoads(snapToRoad(a, 0.01), snapToRoad(b, 0.01));
      const cum = pathCumKm(path);
      if (!path || path.length < 2) return;
      this.makeVehicle({
        kind, operator, routeLabel: label,
        fromName: a.name, toName: b.name, destName: b.name,
        path, distKm: (cum[cum.length - 1] || 0) * this.hash(salt),
        state: "inService", color, dwellSec: 12, realCapacity: cap,
        serviceKey: `street:${label}:${salt}`,
        stops: [
          { name: a.name, lat: a.lat, lng: a.lng, canonicalIdx: 0, distKm: 0 },
          { name: b.name, lat: b.lat, lng: b.lng, canonicalIdx: 1, distKm: cum[cum.length - 1] || 0 },
        ],
      });
    };
    corridors.forEach(([a, b], i) => {
      add("bus", "校巴", "校巴", "#facc15", a, b, 60, i * 3 + 1);
      add("minibus", "紅色小巴（代表性路線）", "紅色小巴", "#ef4444", b, a, 16, i * 3 + 2);
      add("goods", "垃圾車（清晨收集）", "食環署", "#84cc16", a, b, 2, i * 3 + 3);
    });
  }

  // Emergency vehicles from real stations (registry fire_station /
  // police / hospital places). Calibration: FSD handles roughly
  // 2,000+ ambulance calls and ~100 fire calls a day territory-wide;
  // the simulated fleet is a sample, so simultaneous active units are
  // kept in the dozens, dispatched station -> scene -> (hospital) ->
  // station, police patrol between calls. Aggregate only, no victim
  // details. Road-graph movement like other vehicles; tunnel hidden.
  spawnEmergencyVehicles() {
    const places = openRegistry.places || [];
    const byType = (t) => places.filter((pl) => pl.type === t && pl.named);
    const fireStations = byType("fire_station");
    const policeStations = byType("police");
    const hospitals = byType("hospital");
    if (!fireStations.length && !policeStations.length) return;
    this._emergencyBases = { fireStations, policeStations, hospitals };
    const pick = (arr, i) => arr[Math.floor(this.hash(i * 37 + arr.length) * arr.length) % arr.length];
    const add = (kind, label, operator, color, station, crew, salt) => {
      if (!station) return;
      const path = [snapToRoad(station, 0.01), snapToRoad(station, 0.01)];
      const v = this.makeVehicle({
        kind, operator, routeLabel: label, fromName: station.name, toName: station.name,
        destName: station.name, path, state: "standby", color, dwellSec: 0,
        realCapacity: crew, crew, emergency: kind, stationName: station.name,
        cruiseKmh: 52, stops: [],
      });
      v.baseStation = station;
      v.phase = "standby";
      v.dwellLeft = 20 + this.hash(salt) * 240;
    };
    for (let i = 0; i < 14; i += 1) add("fire", "消防車", "消防處", "#dc2626", pick(fireStations, i + 1), 6, i + 11);
    for (let i = 0; i < 22; i += 1) add("ambulance", "救護車", "消防處救護", "#f8fafc", pick(fireStations, i + 101), 4, i + 211);
    for (let i = 0; i < 18; i += 1) add("police", "警車", "香港警察", "#2563eb", pick(policeStations, i + 201), 5, i + 311);
  }

  emergencyNextLeg(vehicle) {
    const places = openRegistry.places || [];
    const nearPlace = (from, maxKm = 7) => {
      for (let tries = 0; tries < 24; tries += 1) {
        const pl = places[Math.floor(Math.random() * places.length)];
        if (pl?.named && kmBetween(from, pl) < maxKm && kmBetween(from, pl) > 0.4) return pl;
      }
      return vehicle.baseStation;
    };
    const go = (target, phase, label) => {
      vehicle.path = routeOnRoads({ lat: vehicle.lat, lng: vehicle.lng }, snapToRoad(target, 0.01));
      vehicle.cum = pathCumKm(vehicle.path);
      vehicle.totalKm = vehicle.cum[vehicle.cum.length - 1] || 0;
      vehicle.distKm = 0;
      vehicle.phase = phase;
      vehicle.state = phase;
      vehicle.destName = target.name || label;
      vehicle.dwellLeft = 0;
    };
    const incidents = {
      fire: ["樓宇火警", "交通意外救援", "山火監察", "特別服務"],
      ambulance: ["醫療緊急事故", "交通意外傷者", "市民不適求助"],
      police: ["交通意外", "市民求助", "可疑人物報告", "噪音投訴"],
    };
    if (vehicle.phase === "standby" || vehicle.phase === "patrol") {
      if (vehicle.kind === "police" && Math.random() < 0.45) {
        vehicle.incidentType = "巡邏";
        go(nearPlace(vehicle.baseStation, 5), "patrol", "巡邏");
      } else {
        const scene = nearPlace(vehicle.baseStation);
        vehicle.scenePlace = scene;
        vehicle.incidentType = incidents[vehicle.kind][Math.floor(Math.random() * incidents[vehicle.kind].length)];
        go(scene, "toScene", scene.name);
      }
    } else if (vehicle.phase === "toScene") {
      vehicle.phase = "atScene"; vehicle.state = "atScene";
      vehicle.dwellLeft = vehicle.kind === "fire" ? 900 + Math.random() * 1800
        : vehicle.kind === "police" ? 600 + Math.random() * 1500 : 420 + Math.random() * 600;
    } else if (vehicle.phase === "atScene" && vehicle.kind === "ambulance") {
      const hospitals = this._emergencyBases?.hospitals || [];
      let best = null; let bestD = Infinity;
      for (const h of hospitals) { const d = kmBetween(vehicle, h); if (d < bestD) { bestD = d; best = h; } }
      if (best) { vehicle.incidentType = "送院"; go(best, "toHospital", best.name); }
      else go(vehicle.baseStation, "return", vehicle.baseStation.name);
    } else if (vehicle.phase === "toHospital") {
      vehicle.phase = "atHospital"; vehicle.state = "atHospital";
      vehicle.dwellLeft = 600 + Math.random() * 900;
    } else {
      vehicle.incidentType = vehicle.kind === "police" ? "巡邏" : "回署候命";
      go(vehicle.baseStation, "return", vehicle.baseStation.name);
      if (vehicle.phase === "return" && vehicle.distKm >= vehicle.totalKm - 0.01) vehicle.phase = "standby";
    }
    if (vehicle.phase === "return" && vehicle.totalKm < 0.05) {
      vehicle.phase = "standby"; vehicle.state = "standby";
      vehicle.dwellLeft = 120 + Math.random() * 600;
    }
  }

  placeByName(name) {
    for (const d of DISTRICTS) if (d.name === name) return { lat: d.lat, lng: d.lng };
    for (const poi of Object.values(POIS)) if (poi.name === name) return poi;
    for (const st of Object.values(STATIONS)) if (st.name === name) return st;
    for (const d of DISTRICTS) {
      for (const home of d.homes) if (home.name === name) return home;
    }
    return null;
  }

  vehicleById(id) {
    return this.vehicleMap.get(id) || null;
  }

  releaseVehicle(agent) {
    if (agent.vehicleId) {
      const vehicle = this.vehicleById(agent.vehicleId);
      if (vehicle) {
        vehicle.passengers.delete(agent.id);
        if ((vehicle.kind === "car" || vehicle.kind === "goods") && vehicle.driverId === agent.id) {
          this.removeVehicle(vehicle);
        } else if (vehicle.kind === "taxi" && vehicle.state === "occupied") {
          this.sendTaxiToStand(vehicle);
        }
      }
      agent.vehicleId = null;
    }
  }

  removeVehicle(vehicle) {
    const i = this.vehicles.indexOf(vehicle);
    if (i >= 0) this.vehicles.splice(i, 1);
    this.vehicleMap.delete(vehicle.id);
    if (vehicle.serviceKey) this.serviceVehicles.get(vehicle.serviceKey)?.delete(vehicle);
  }

  boardVehicle(agent, vehicle, seg) {
    vehicle.passengers.add(agent.id);
    agent.vehicleId = vehicle.id;
    agent.lat = vehicle.lat;
    agent.lng = vehicle.lng;
    agent.currentKmh = vehicle.speedKmh;
    seg.vehicleId = vehicle.id;
  }

  // Find a scheduled vehicle the citizen can board (or, when snapping
  // mid-trip, one already between their boarding and alighting stops).
  findBoardableVehicle(seg, midTrip = false) {
    let best = null;
    let bestScore = Infinity;
    for (const vehicle of this.serviceVehicles.get(seg.serviceKey) || []) {
      if (vehicle.state !== "inService") continue;
      const board = vehicle.stops.find((st) => st.canonicalIdx === seg.boardCanonical);
      const alight = vehicle.stops.find((st) => st.canonicalIdx === seg.alightCanonical);
      if (!board || !alight) continue;
      if (midTrip) {
        if (vehicle.distKm < board.distKm - 0.05 || vehicle.distKm > alight.distKm) continue;
        const score = Math.abs(vehicle.distKm - (board.distKm + alight.distKm) / 2);
        if (score < bestScore) { best = vehicle; bestScore = score; }
      } else if (vehicle.atStop && vehicle.atStop.canonicalIdx === seg.boardCanonical) {
        return vehicle;
      }
    }
    return best;
  }

  sendTaxiToStand(vehicle) {
    const stand = TAXI_STANDS.reduce((best, st) => (
      kmBetween(vehicle, st) < kmBetween(vehicle, best) ? st : best
    ), TAXI_STANDS[0]);
    vehicle.state = "toStand";
    vehicle.routeLabel = "的士（空車）";
    vehicle.destName = stand.name;
    vehicle.targetPoint = stand;
    vehicle.targetName = stand.name;
    vehicle.path = routeOnRoads({ lat: vehicle.lat, lng: vehicle.lng }, snapToRoad(stand, 0.01));
    vehicle.cum = pathCumKm(vehicle.path);
    vehicle.totalKm = vehicle.cum[vehicle.cum.length - 1] || 0;
    vehicle.distKm = 0;
    vehicle.stops = [];
    vehicle.atStop = null;
  }

  startRoadVehicle(agent, seg, fraction = 0) {
    // Private car / goods vehicle tied to the driving citizen, or a taxi
    // already carrying the passenger (snap case).
    const kind = seg.mode === "taxi" ? "taxi" : (scheduleOf(agent) === "driver" ? "goods" : "car");
    let vehicle;
    if (kind === "taxi") {
      vehicle = this.vehicles.find((v) => v.kind === "taxi" && v.state === "vacant");
      if (vehicle) {
        vehicle.state = "occupied";
        vehicle.routeLabel = "的士（載客）";
        vehicle.path = seg.path;
        vehicle.cum = pathCumKm(seg.path);
        vehicle.totalKm = vehicle.cum[vehicle.cum.length - 1] || 0;
        vehicle.distKm = fraction * vehicle.totalKm;
        vehicle.destName = agent.goingTo || "目的地";
        vehicle.targetName = vehicle.destName;
        vehicle.stops = [];
        vehicle.atStop = null;
        this.syncVehiclePosition(vehicle);
      }
    }
    if (!vehicle) {
      const cum = pathCumKm(seg.path);
      vehicle = this.makeVehicle({
        kind,
        operator: kind === "taxi" ? "的士" : kind === "goods" ? "貨車" : "私家車",
        routeLabel: kind === "taxi" ? "的士（載客）" : kind === "goods" ? "貨車" : "私家車",
        fromName: agent.place || "", toName: agent.goingTo || "目的地",
        path: seg.path, distKm: fraction * (cum[cum.length - 1] || 0),
        state: kind === "taxi" ? "occupied" : "inService",
        driverId: kind === "taxi" ? null : agent.id,
        // Goods cab seats driver + at most one crew (realCapacity 2);
        // the family-passenger formula is private-car only. Sharing it
        // produced 3 occupants in a 2-seat goods vehicle (CI 18:00).
        occupantCount: kind === "taxi"
          ? 1 + (this.hash(agent.id + 41) < 0.35 ? 1 : 0) + (this.hash(agent.id + 42) < 0.12 ? 1 : 0)
          : kind === "goods"
            ? 1 + (this.hash(agent.id + 44) < 0.25 ? 1 : 0)
            : 1 + (agent.hasKids && this.hash(agent.id + 43) < 0.5 ? 1 : 0)
              + (hourFloat(this.simTime) >= 18 && this.hash(agent.id + 44) < 0.25 ? 1 : 0),
        color: kind === "taxi" ? "#f2f4f7" : kind === "goods" ? "#94a3b8" : "#ff7a59",
        dwellSec: 0,
      });
    }
    seg.vehicleId = vehicle.id;
    agent.vehicleId = vehicle.id;
    vehicle.passengers.add(agent.id);
    agent.lat = vehicle.lat;
    agent.lng = vehicle.lng;
    return vehicle;
  }

  updateVehicles(dtSim, options = {}) {
    if (!this.vehicles.length || dtSim <= 0) return;
    // Rotating, deadline-bound vehicle updates. The old version
    // scanned the whole ~7.5k fleet twice per tick (advance loop +
    // passenger sync) even for vehicles it did not move; combined
    // with citizen scan, background spawn and canvas draw that
    // saturated frames at 25k. Unvisited vehicles accumulate dt
    // from their last-advance timestamp, so schedule maths and
    // total movement are preserved across the rotation.
    const budgetMs = options.budgetMs ?? (this.mobilePerf ? 3 : 5);
    const scanMax = Math.max(200, options.scanMax ?? 3500);
    const deadline = performance.now() + budgetMs;
    this._vehicleFrame = (this._vehicleFrame || 0) + 1;
    const buckets = this.mobilePerf ? 12 : 6;
    const advance = (vehicle, dt) => {
      let remaining = dt;
      let guard = dt > 60 ? 4 : 1000;
      while (remaining > 0 && guard > 0) {
        guard -= 1;
        const step = Math.min(remaining, dt > 60 ? 60 : 30);
        remaining -= step;
        this.advanceVehicle(vehicle, step);
      }
    };
    const syncPassengers = (vehicle) => {
      if (!vehicle.passengers.size) return;
      if (!this._agentById || this._agentById.size !== this.agents.length) {
        this._agentById = new Map(this.agents.map((a) => [a.id, a]));
      }
      for (const id of vehicle.passengers) {
        const agent = this._agentById.get(id);
        if (!agent) continue;
        agent.lat = vehicle.lat;
        agent.lng = vehicle.lng;
        agent.currentKmh = vehicle.speedKmh;
        agent.heading = vehicle.heading;
        agent.underground = !!vehicle.underground;
      }
    };
    const total = this.vehicles.length;
    const scan = Math.min(total, scanMax);
    let scanned = 0;
    for (; scanned < scan; scanned += 1) {
      const vehicle = this.vehicles[(this._vehicleCursor + scanned) % total];
      if (!vehicle) continue;
      const priority = vehicle.passengers.size > 0
        || vehicle.emergency || !vehicle.serviceKey
        || vehicle.id === this.priorityVehicleId;
      vehicle._pendingDt = (vehicle._pendingDt || 0) + dtSim;
      const div = vehicle.lightweight ? buckets : 3;
      if (priority || vehicle.id % div === this._vehicleFrame % div) {
        advance(vehicle, vehicle._pendingDt);
        vehicle._pendingDt = 0;
        syncPassengers(vehicle);
      }
      if ((scanned & 31) === 31 && performance.now() >= deadline) {
        scanned += 1;
        break;
      }
    }
    this._vehicleCursor = (this._vehicleCursor + Math.max(scanned, 1)) % total;
  }
  advanceVehicle(vehicle, dtSim) {
    if (vehicle.dwellLeft > 0) {
      vehicle.dwellLeft -= dtSim;
      vehicle.speedKmh = 0;
      if (vehicle.dwellLeft <= 0) {
        vehicle.atStop = null;
        if (vehicle.state === "terminus") this.flipService(vehicle);
        else if (vehicle.emergency) this.emergencyNextLeg(vehicle);
        this.syncVehiclePosition(vehicle);
      }
      // Still dwelling: position unchanged, no resync needed.
      return;
    }
    const to = vehicle.path[vehicle.path.length - 1];
    const congestion = this.congestionFactor(vehicle.kind, vehicle, to, vehicle.routeLabel);
    let target = vehicle.cruiseKmh * congestion;
    // Expressway-length straight segments allow the higher road limit;
    // short urban segments cap speed like a city street.
    if (ROAD_KINDS.has(vehicle.kind)) {
      const limit = vehicle.segKm > 1.5 ? 100 : vehicle.segKm > 0.8 ? 80 : vehicle.segKm > 0.45 ? 70 : 50;
      target = Math.min(Math.max(target, limit * 0.55 * congestion), limit);
      if (vehicle.emergency) target = Math.min(limit + 10, target * 1.18); // lights/siren, traffic yields
      if (vehicle.kind === "bus") target = Math.min(target, 70);
      if (vehicle.kind === "minibus") target = Math.min(target, 80);
    }
    if ((vehicle.kind === "mtr" || vehicle.kind === "lrt")
      && this.railIncidentFactor(vehicle.routeLabel) < 1) {
      vehicle.delayMins = this.world.mtrDelayMins || 12;
    } else if (vehicle.kind === "mtr" || vehicle.kind === "lrt") {
      vehicle.delayMins = 0;
    }
    // Acceleration / deceleration smoothing (km/h per sim-second).
    const accel = VEHICLE_ACCEL[vehicle.kind] || 7;
    const delta = target - vehicle.speedKmh;
    vehicle.speedKmh += Math.max(-accel * dtSim, Math.min(accel * dtSim, delta));
    vehicle.speedKmh = Math.max(0, vehicle.speedKmh);
    const advanceKm = (vehicle.speedKmh / 3600) * dtSim;
    const nextStop = nextStopAfter(vehicle.stops, vehicle.distKm + 0.005);
    vehicle.distKm += advanceKm;
    if (nextStop && vehicle.distKm >= nextStop.distKm) {
      vehicle.distKm = nextStop.distKm;
      vehicle.atStop = nextStop;
      vehicle.dwellLeft = vehicle.dwellSec;
      vehicle.speedKmh = 0;
      if (vehicle.serviceKey) {
        // Boarding/alighting at this stop moves the load toward the
        // route/time target with churn; capacity caps the estimate.
        const target = this.targetLoad(vehicle);
        const churn = 0.82 + this.hash(vehicle.id * 31 + Math.floor(vehicle.distKm * 10)) * 0.12;
        vehicle.baselineLoad = Math.max(2, Math.min(
          (vehicle.realCapacity || 10) * 1.02,
          (vehicle.baselineLoad || target) * churn + target * (1 - churn + 0.18),
        ));
      }
    }
    if (vehicle.distKm >= vehicle.totalKm - 0.001) {
      vehicle.distKm = vehicle.totalKm;
      vehicle.speedKmh = 0;
      if (vehicle.emergency) {
        this.emergencyNextLeg(vehicle);
      } else if (vehicle.serviceKey) {
        // Terminus: dwell, then depart as the next service in the other
        // direction. No instant ping-pong U-turn.
        vehicle.state = "terminus";
        vehicle.atStop = vehicle.stops[vehicle.stops.length - 1] || null;
        vehicle.dwellLeft = vehicle.terminusDwellSec;
      } else if (vehicle.kind === "taxi") {
        if (vehicle.state === "toPickup") {
          vehicle.state = "atPickup";
          vehicle.dwellLeft = 20;
        } else if (vehicle.state === "occupied") {
          // Passenger alighting is handled by the agent; then head to a stand.
          vehicle.state = "dropoff";
          vehicle.dwellLeft = 15;
        } else {
          // Vacant / toStand arrival: pick the next hotspot and cruise on.
          const targetStand = TAXI_STANDS[Math.floor(Math.random() * TAXI_STANDS.length)];
          vehicle.state = "vacant";
          vehicle.destName = targetStand.name;
          vehicle.targetPoint = targetStand;
          vehicle.targetName = targetStand.name;
          vehicle.path = routeOnRoads({ lat: vehicle.lat, lng: vehicle.lng }, snapToRoad(targetStand, 0.01));
          vehicle.cum = pathCumKm(vehicle.path);
          vehicle.totalKm = vehicle.cum[vehicle.cum.length - 1] || 0;
          vehicle.distKm = 0;
          vehicle.dwellLeft = 30 + Math.random() * 120;
        }
      } else if (vehicle.kind === "car" || vehicle.kind === "goods") {
        vehicle.state = "arrived";
      }
    }
    this.syncVehiclePosition(vehicle);
  }

  flipService(vehicle) {
    if (vehicle.retiring && vehicle.passengers.size === 0) {
      this.serviceVehicles.get(vehicle.serviceKey)?.delete(vehicle);
      this.vehicleMap.delete(vehicle.id);
      const i = this.vehicles.indexOf(vehicle);
      if (i >= 0) this.vehicles.splice(i, 1);
      return;
    }
    vehicle.baselineLoad = Math.max(2, (vehicle.realCapacity || 10) * this.demandFactor(vehicle.kind) * 0.2);
    vehicle.path = [...vehicle.path].reverse();
    vehicle.cum = pathCumKm(vehicle.path);
    vehicle.totalKm = vehicle.cum[vehicle.cum.length - 1] || 0;
    const maxIdx = vehicle.stops.length ? Math.max(...vehicle.stops.map((st) => st.canonicalIdx)) : 0;
    vehicle.stops = [...vehicle.stops].reverse().map((st) => ({
      ...st,
      distKm: vehicle.totalKm - st.distKm,
    }));
    vehicle.stops.sort((a, b) => a.distKm - b.distKm);
    vehicle.dirSign = vehicle.dirSign === 1 ? -1 : 1;
    const [kind, routeId] = vehicle.serviceKey.split(":");
    this.serviceVehicles.get(vehicle.serviceKey)?.delete(vehicle);
    if (vehicle.routeIdx !== null && vehicle.routeIdx !== undefined && openRegistry.routes[vehicle.routeIdx]) {
      // Open-data route-directions: depart back as the real reverse route.
      const reverseIdx = openRegistry.routes[vehicle.routeIdx].reverseIdx;
      vehicle.routeIdx = reverseIdx;
      const reverse = openRegistry.routes[reverseIdx];
      if (reverse) {
        vehicle.routeId = reverse.id;
        vehicle.routeLabel = reverse.mode === "mtr" ? mtrLineName(reverse.name)
          : reverse.mode === "lrt" ? reverse.name : `${operatorLabel(reverse.operator)} ${reverse.name}`.trim();
      }
      vehicle.serviceKey = `${kind}:${reverseIdx}:1`;
    } else {
      vehicle.serviceKey = `${kind}:${routeId}:${vehicle.dirSign}`;
    }
    if (!this.serviceVehicles.has(vehicle.serviceKey)) this.serviceVehicles.set(vehicle.serviceKey, new Set());
    this.serviceVehicles.get(vehicle.serviceKey).add(vehicle);
    const tmp = vehicle.fromName;
    vehicle.fromName = vehicle.toName;
    vehicle.toName = tmp;
    vehicle.destName = vehicle.toName;
    vehicle.distKm = 0;
    vehicle.state = "inService";
    vehicle.atStop = vehicle.stops[0] || null;
    vehicle.dwellLeft = Math.min(60, vehicle.dwellSec + 20);
    void maxIdx;
    this.syncVehiclePosition(vehicle);
  }

  // Vehicle data for the UI: aggregate load plus a small
  // representative sample of the simulated citizens actually aboard
  // (name + destination, click through to their citizen card).
  // Citizens are fictional; emergency vehicles list no one.
  vehicleInfo(vehicle) {
    if (!vehicle) return null;
    const simPassengers = vehicle.passengers.size;
    const passengerSample = vehicle.emergency ? []
      : [...vehicle.passengers].slice(0, 6).map((id) => {
        const a = this._agentById?.get(id)
          || this.agents.find((x) => x.id === id);
        return a ? {
          id: a.id, name: a.name,
          destination: a.goingTo || a.arrivePlace || a.place || vehicle.destName,
        } : null;
      }).filter(Boolean);
    const passengers = this.estimatedPassengers(vehicle);
    const capacity = vehicle.realCapacity || vehicle.capacity;
    const crowding = capacity ? Math.round((passengers / capacity) * 100) : 0;
    const direction = vehicle.kind === "taxi"
      ? (vehicle.state === "occupied" ? `載客往${vehicle.destName}` : vehicle.state === "toPickup" ? "前往接客" : `空車往${vehicle.destName}`)
      : `往${vehicle.destName}`;
    return {
      id: vehicle.id,
      kind: vehicle.kind,
      title: vehicle.routeLabel || operatorLabel(vehicle.operator),
      operator: vehicle.operator,
      routeId: vehicle.routeId,
      direction,
      destName: vehicle.destName,
      nextStop: vehicle.nextStopName || vehicle.destName,
      speedKmh: Math.round(vehicle.speedKmh),
      passengers,
      simPassengers,
      passengerSample,
      capacity,
      capacityDefinition: CAPACITY_DEFINITION[vehicle.kind] || "核定載客量",
      crowdingPct: crowding,
      occupantCount: vehicle.occupantCount || passengers,
      delayMins: vehicle.delayMins || 0,
      etaMins: vehicle.etaMins,
      state: vehicle.state,
      underground: !!vehicle.underground,
      emergency: vehicle.emergency || null,
      stationName: vehicle.stationName || "",
      incidentType: vehicle.incidentType || "",
      crew: vehicle.crew || 0,
      onBridge: !!vehicle.onBridge,
      lat: vehicle.lat,
      lng: vehicle.lng,
    };
  }

  findNearestVehicle(lat, lng, maxDeg = 0.008) {
    let best = null;
    let bestD = maxDeg * maxDeg;
    for (const vehicle of this.vehicles) {
      if (vehicle.underground) continue; // hidden underground: not a surface tap target
      const d = dist2(vehicle, { lat, lng });
      if (d < bestD) { bestD = d; best = vehicle; }
    }
    return best;
  }

  visibleVehicles() {
    return this.vehicles;
  }

  // Build explicit trip segments: walk -> wait -> ride -> walk, each with
  // its own mode, so labels always match where the citizen actually is.
  // Annotate each walk-to-stop segment with the actual next ride leg
  // (mode, route, operator, board/alight stop names) so labels can say
  // exactly which transport the citizen is walking to catch, and so
  // tests can verify the walk really ends at that service's stop.
  annotateWalkLegs(segments) {
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      if (seg.kind !== "walkToStop") continue;
      const ride = segments.slice(i + 1).find((s) => s.kind === "ride" || s.kind === "drive");
      if (!ride) continue;
      seg.nextLeg = {
        mode: ride.mode,
        routeName: ride.routeName || ride.lineName || "",
        operator: ride.operator || "",
        boardName: ride.boardStop?.name || "",
        alightName: ride.alightStop?.name || "",
      };
    }
    return segments;
  }

  buildTripSegments(agent, from, dest) {
    let mode = this.plannedMode(agent, from, dest);
    const km = kmBetween(from, dest);
    const walkSeg = (a, b, kind) => {
      // Short walks use a pavement-offset direct line; longer walks
      // route on the pedestrian graph (footways/streets, never
      // expressways/tunnels).
      const midPt = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
      const crossesForbidden = Array.from({ length: 101 }, (_, i) => i / 100).some((t) => {
        const pt = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
        const edge = nearestEdgeFlags(pt);
        return edge && edge.distDeg < 0.00012 && !(edge.flags & 1) && edge.pedDistDeg > 0.00025;
      });
      const directOk = kmBetween(a, b) < 0.3 && !crossesForbidden;
      let path = directOk ? [a, midPt, b] : routeOnRoads(a, b, "walk");
      const routed = path.some((pt) => pt.flags !== undefined && (pt.flags & 1));
      if (!directOk && !routed) {
        // No pedestrian route exists (disconnected footway graph) and
        // the straight line crosses an expressway/tunnel: take a taxi
        // for this leg instead of walking the carriageway.
        path = routeOnRoads(snapToRoad(a, 0.01), snapToRoad(b, 0.01));
        const cum2 = pathCumKm(path);
        const dist2 = cum2[cum2.length - 1] || kmBetween(a, b);
        return {
          kind: "drive", mode: "taxi", path, cum: cum2, distKm: 0, totalKm: dist2,
          estMins: Math.max(2, (dist2 / 28) * 60),
        };
      }
      const cum = pathCumKm(path);
      const distKm = cum[cum.length - 1] || 0;
      return {
        kind, mode: "walk", path, cum, distKm: 0, totalKm: distKm,
        estMins: Math.max(1, (distKm / agent.walkKmh) * 60),
      };
    };
    const segments = [];
    const finishWalk = (a) => {
      if (kmBetween(a, dest) > 0.08) segments.push(walkSeg(a, dest, "walkToDest"));
    };
    agent.mode = mode === "mtr" || mode === "lrt" ? "rail" : mode === "bus" || mode === "minibus" ? "bus" : mode === "ferry" ? "ferry" : mode === "car" || mode === "taxi" ? "road" : "walk";
    agent.isMinibus = mode === "minibus";
    agent.busRoute = ""; agent.busOperator = ""; agent.busDest = "";
    agent.lrtLine = ""; agent.railLines = []; agent.ferryLine = "";
    agent.fromSta = ""; agent.toSta = ""; agent.fromPier = ""; agent.toPier = "";
    agent.taxiFare = "";

    if (mode === "walk" || km < 0.35) {
      agent.mode = "walk";
      segments.push(walkSeg(from, dest, "walk"));
      return segments;
    }
    if (mode === "car" || mode === "taxi") {
      const pickup = snapToRoad(from, 0.01);
      const drop = snapToRoad(dest, 0.01);
      const path = routeOnRoads(pickup, drop);
      if (!path.some((pt) => pt.flags !== undefined)) {
        // No road route exists (Cheung Chau, Lamma, border facility):
        // a taxi cannot drive there. Fall through to ferry/transit
        // planning instead of travelling a straight chord over sea.
        mode = "ferry";
      } else {
      if (kmBetween(from, pickup) > 0.06) segments.push(walkSeg(from, pickup, "walkToStop"));
      const cum = pathCumKm(path);
      const totalKm = cum[cum.length - 1] || 0;
      if (mode === "taxi") {
        agent.taxiFare = `約 HK$${Math.max(27, Math.round(27 + totalKm * 9.5))}`;
        segments.push({ kind: "wait", mode: "taxi", stop: pickup, estMins: 4 });
      }
      segments.push({
        kind: mode === "car" ? "drive" : "ride", mode, path, cum, totalKm,
        routeName: mode === "taxi" ? "的士" : "私家車", boardStop: pickup, alightStop: drop,
        estMins: Math.max(2, (totalKm / this.avgKmh(mode, agent, from, dest)) * 60),
      });
      finishWalk(drop);
      return segments;
      }
    }
    // Real open-data transit: plan over actual routes/stops/headways.
    // Citizens walk to a real stop, wait, board a scheduled vehicle,
    // ride with position = vehicle position, alight and walk on.
    if (openRegistry.routes.length && ["bus", "minibus", "mtr", "lrt", "ferry"].includes(mode)) {
      const modeSets = {
        bus: ["bus"], minibus: ["minibus"], mtr: ["mtr"],
        lrt: ["lrt"], ferry: ["ferry"],
      };
      let legs = planTransit(from, dest, { modes: modeSets[mode] });
      const legSuspended = (ls) => (ls || []).some((l) => l.route.mode === "mtr"
        && this.lineListed(this.world.suspendedLines, l.route.name));
      if (legSuspended(legs)) {
        // Suspended line in the itinerary: replan on surface modes.
        legs = planTransit(from, dest, { modes: ["bus", "minibus", "tram", "ferry", "lrt"] });
        if (legSuspended(legs)) legs = null;
      }
      if (!legs) {
        // No direct service in the chosen mode: try the wider network
        // rather than inventing a route or fake stops.
        legs = planTransit(from, dest, { modes: ["mtr", "lrt", "bus", "minibus", "tram", "ferry"] });
        if (legSuspended(legs)) {
          legs = planTransit(from, dest, { modes: ["bus", "minibus", "tram", "ferry", "lrt"] });
          if (legSuspended(legs)) legs = null;
        }
      }
      if (legs && legs.length) {
        let cursor = from;
        let serviceOk = true;
        for (const leg of legs) {
          const route = leg.route;
          if (!this.ensureService(route, { promote: true })) { serviceOk = false; break; }
          if (kmBetween(cursor, leg.boardStop) > 0.08) {
            segments.push(walkSeg(cursor, leg.boardStop, "walkToStop"));
          }
          segments.push({
            kind: "wait", mode: route.mode, stop: leg.boardStop,
            estMins: Math.max(1, ((route.headwayMins || 10) / 2)
              * (route.mode === "mtr" && this.railIncidentFactor(route.name) < 1 ? 2.2 : 1)
              * ((route.mode === "bus" || route.mode === "minibus") && this.world.jam ? 1.6 : 1)),
          });
          const rideKm = Math.max(0.3, kmBetween(leg.boardStop, leg.alightStop) * 1.15);
          segments.push({
            kind: "ride", mode: route.mode,
            serviceKey: `${route.mode}:${route.idx}:1`,
            boardStop: leg.boardStop, alightStop: leg.alightStop,
            boardCanonical: leg.boardIdx, alightCanonical: leg.alightIdx,
            routeName: route.name, operator: route.operator,
            estMins: Math.max(2, (rideKm / this.avgKmh(route.mode, agent, from, dest)) * 60),
          });
          cursor = leg.alightStop;
          if (route.mode === "bus" || route.mode === "minibus") {
            agent.busRoute = route.name;
            agent.busOperator = route.operator;
            agent.busDest = route.to;
            agent.isMinibus = route.mode === "minibus";
          } else if (route.mode === "mtr") {
            agent.railLines = [...(agent.railLines || []), route.name];
            agent.fromSta = leg.boardStop.name;
            agent.toSta = leg.alightStop.name;
          } else if (route.mode === "lrt") {
            agent.lrtLine = route.name;
            agent.fromSta = leg.boardStop.name;
            agent.toSta = leg.alightStop.name;
          } else if (route.mode === "ferry") {
            agent.ferryLine = route.operator;
            agent.fromPier = leg.boardStop.name;
            agent.toPier = leg.alightStop.name;
          }
        }
        if (serviceOk) {
          agent.mode = legs.some((l) => l.route.mode === "mtr" || l.route.mode === "lrt") ? "rail"
            : legs.some((l) => l.route.mode === "ferry") ? "ferry" : "bus";
          finishWalk(cursor);
          return segments;
        }
        segments.length = 0; // fall through to walk/taxi below
      }
      // No real transit path: walk short trips, otherwise taxi. Never
      // fabricate a bus/MTR ride that does not exist.
      if (km < 2.5) {
        agent.mode = "walk";
        segments.push(walkSeg(from, dest, "walk"));
        return segments;
      }
      const pickup = snapToRoad(from, 0.01);
      const drop = snapToRoad(dest, 0.01);
      const path = routeOnRoads(pickup, drop);
      if (!path.some((pt) => pt.flags !== undefined)) {
        mode = "ferry"; // road-disconnected: ferry planning below
      } else {
      if (kmBetween(from, pickup) > 0.06) segments.push(walkSeg(from, pickup, "walkToStop"));
      const cum = pathCumKm(path);
      const totalKm = cum[cum.length - 1] || 0;
      agent.mode = "road";
      agent.taxiFare = `約 HK$${Math.max(27, Math.round(27 + totalKm * 9.5))}`;
      segments.push({ kind: "wait", mode: "taxi", stop: pickup, estMins: 4 });
      segments.push({
        kind: "ride", mode: "taxi", path, cum, totalKm, routeName: "的士", boardStop: pickup, alightStop: drop,
        estMins: Math.max(2, (totalKm / this.avgKmh("taxi", agent, from, dest)) * 60),
      });
      finishWalk(drop);
      return segments;
      }
    }
    if (mode === "ferry") {
      const ferry = this.pickFerryRoute(from, dest, hourFloat(this.simTime), agent);
      // Legacy fallback segments only board a real vehicle when the
      // fallback fleet spawned one under this key. With the open-data
      // registry loaded, vehicles run under registry route keys, so a
      // legacy key would wait forever for a ghost service -- skip to
      // the MTR/taxi planning below instead.
      const ferryRoute = ferry && FERRY_ROUTES.find((r) => (r.from === ferry.from && r.to === ferry.to) || (r.from === ferry.to && r.to === ferry.from));
      const ferryDir = ferryRoute && ferryRoute.from === ferry.from ? 1 : -1;
      if (ferry && this.serviceVehicles.get(`ferry:${ferryRoute?.id}:${ferryDir}`)?.size) {
        agent.ferryLine = ferry.operator;
        agent.fromPier = ferry.fromName;
        agent.toPier = ferry.toName;
        const a = FERRY_TERMINALS[ferry.from];
        const b = FERRY_TERMINALS[ferry.to];
        const route = FERRY_ROUTES.find((r) => (r.from === ferry.from && r.to === ferry.to) || (r.from === ferry.to && r.to === ferry.from));
        const dirSign = route && route.from === ferry.from ? 1 : -1;
        if (kmBetween(from, a) > 0.08) segments.push(walkSeg(from, a, "walkToStop"));
        segments.push({ kind: "wait", mode: "ferry", stop: a, estMins: Math.min(route?.every || 20, 30) / 2 });
        segments.push({
          kind: "ride", mode: "ferry", routeName: ferry.operator || "", operator: ferry.operator || "", serviceKey: `ferry:${route?.id}:${dirSign}`,
          boardStop: a, alightStop: b, boardCanonical: dirSign === 1 ? 0 : 1, alightCanonical: dirSign === 1 ? 1 : 0,
          estMins: Math.max(5, (kmBetween(a, b) / this.avgKmh("ferry", agent, a, b)) * 60),
        });
        finishWalk(b);
        return segments;
      }
    }
    if (mode === "bus" || mode === "minibus") {
      const route = mode === "bus" ? this.pickBusRoute(from, dest, agent) : this.pickMinibusRoute(from, dest, agent);
      if (route) {
        agent.busRoute = route.id;
        agent.busOperator = route.operator;
        agent.busDest = route.to;
        const vehicle = this.vehicles.find((v) => v.kind === mode && v.routeId === route.id);
        if (vehicle) {
          // Board/alight at the stops nearest the trip ends, in whichever
          // direction serves origin before destination.
          const canonical = [...vehicle.stops].sort((x, y) => x.canonicalIdx - y.canonicalIdx);
          const nearestStop = (point) => canonical.reduce((best, st) => (
            kmBetween(point, st) < kmBetween(point, best) ? st : best
          ), canonical[0]);
          const board = nearestStop(from);
          const alight = nearestStop(dest);
          const dirSign = alight.canonicalIdx > board.canonicalIdx ? 1 : -1;
          // Ghost-service guard (see ferry above): only ride the
          // legacy key when a fallback vehicle actually runs under it.
          if (board.canonicalIdx !== alight.canonicalIdx
            && this.serviceVehicles.get(`${mode}:${route.id}:${dirSign}`)?.size) {
            if (kmBetween(from, board) > 0.08) segments.push(walkSeg(from, board, "walkToStop"));
            segments.push({ kind: "wait", mode, stop: board, estMins: (HEADWAY_MINS[mode] || 9) / 2 });
            const rideKm = Math.abs(alight.distKm - board.distKm) || km;
            segments.push({
              kind: "ride", mode, routeName: route.id, operator: route.operator || "", serviceKey: `${mode}:${route.id}:${dirSign}`,
              boardStop: board, alightStop: alight,
              boardCanonical: board.canonicalIdx, alightCanonical: alight.canonicalIdx,
              estMins: Math.max(3, (rideKm / this.avgKmh(mode, agent, from, dest)) * 60),
            });
            finishWalk(alight);
            return segments;
          }
        }
      }
    }
    if (mode === "lrt") {
      const line = this.pickLrtLine(from, dest, agent);
      const stops = line ? LRT_STOPS[line.id] : null;
      if (stops && stops.length > 1) {
        agent.lrtLine = line.id;
        agent.railLines = [`輕鐵 ${line.id}`];
        const nearestIdx = (point) => stops.reduce((best, st, i) => (
          kmBetween(point, st) < kmBetween(point, stops[best]) ? i : best
        ), 0);
        const bi = nearestIdx(from);
        const ai = nearestIdx(dest);
        const dirSign = ai > bi ? 1 : -1;
        // Ghost-service guard (see ferry above).
        if (bi !== ai && this.serviceVehicles.get(`lrt:${line.id}:${dirSign}`)?.size) {
          agent.fromSta = stops[bi].name;
          agent.toSta = stops[ai].name;
          if (kmBetween(from, stops[bi]) > 0.08) segments.push(walkSeg(from, stops[bi], "walkToStop"));
          segments.push({ kind: "wait", mode: "lrt", stop: stops[bi], estMins: HEADWAY_MINS.lrt / 2 });
          segments.push({
            kind: "ride", mode: "lrt", routeName: line.id, serviceKey: `lrt:${line.id}:${dirSign}`,
            boardStop: stops[bi], alightStop: stops[ai], boardCanonical: bi, alightCanonical: ai,
            estMins: Math.max(3, (kmBetween(stops[bi], stops[ai]) / this.avgKmh("lrt", agent, from, dest)) * 60),
          });
          finishWalk(stops[ai]);
          return segments;
        }
      }
    }
    // MTR (default rail): walk to station, wait on platform, ride each
    // line leg aboard a train, walk from the arrival station.
    const fromSt = nearestStation(from);
    const toSt = nearestStation(dest);
    agent.fromSta = fromSt.name;
    agent.toSta = toSt.name;
    const legs = this.mtrLegs(fromSt.id, toSt.id);
    // Multi-leg MTR journeys (two or more transfers) exceed the
    // open-data planner's one-transfer search and land here. Each
    // leg must resolve to a real registry route-direction with
    // trains actually serving it: the legacy `mtr:<line>:<dir>` key
    // matches no vehicle once the registry fleet is running, so
    // citizens waited for a ghost train and invariants reported
    // "no vehicle serves mtr:TML:1" (2026-12-25, agent #9289,
    // TML+KTL+TKL). Suspended lines and unresolvable legs fall
    // through to the walk fallback rather than inventing a train.
    const resolved = legs.length && !legs.some((leg) => this.lineListed(this.world.suspendedLines, leg.lineName))
      ? legs.map((leg) => this.resolveRegistryMtrLeg(leg))
      : [];
    if (legs.length && resolved.every(Boolean)) {
      agent.mode = "rail";
      agent.railLines = legs.map((leg) => leg.lineName);
      // Walk to the registry boarding stop itself, not the legacy
      // station coordinate (they differ by up to ~90 m, which breaks
      // the walk-ends-at-boarding-stop invariant).
      if (kmBetween(from, resolved[0].boardStop) > 0.08) segments.push(walkSeg(from, resolved[0].boardStop, "walkToStop"));
      legs.forEach((leg, i) => {
        const svc = resolved[i];
        segments.push({ kind: "wait", mode: "mtr", stop: svc.boardStop, estMins: HEADWAY_MINS.mtr / 2 });
        segments.push({
          kind: "ride", mode: "mtr", serviceKey: svc.serviceKey,
          boardStop: svc.boardStop, alightStop: svc.alightStop,
          boardCanonical: svc.boardCanonical, alightCanonical: svc.alightCanonical,
          lineName: leg.lineName, routeName: leg.lineId,
          estMins: Math.max(2, (leg.km / this.avgKmh("mtr", agent, from, dest)) * 60),
        });
      });
      finishWalk(resolved[resolved.length - 1].alightStop);
      return segments;
    }
    if (legs.length && !openRegistry.routes.length
      && legs.every((leg) => this.serviceVehicles.get(`mtr:${leg.lineId}:${leg.dirSign}`)?.size)) {
      // No open-data registry: the fallback fleet runs under the
      // legacy line keys, so those segments board real trains.
      agent.mode = "rail";
      agent.railLines = legs.map((leg) => leg.lineName);
      if (kmBetween(from, fromSt) > 0.08) segments.push(walkSeg(from, fromSt, "walkToStop"));
      for (const leg of legs) {
        segments.push({ kind: "wait", mode: "mtr", stop: leg.board, estMins: HEADWAY_MINS.mtr / 2 });
        segments.push({
          kind: "ride", mode: "mtr", serviceKey: `mtr:${leg.lineId}:${leg.dirSign}`,
          boardStop: leg.board, alightStop: leg.alight,
          boardCanonical: leg.boardIdx, alightCanonical: leg.alightIdx,
          lineName: leg.lineName,
          estMins: Math.max(2, (leg.km / this.avgKmh("mtr", agent, from, dest)) * 60),
        });
      }
      finishWalk(toSt);
      return segments;
    }
    // Fallback: walk the whole way rather than inventing a vehicle.
    agent.mode = "walk";
    segments.push(walkSeg(from, dest, "walk"));
    return segments;
  }

  // Map a legacy MTR graph leg (line id + station names) onto the
  // open-data registry route-direction that serves board before
  // alight, and make sure its fleet is running. Registry route
  // names are the line ids (TML/KTL/TKL/...); stop names match the
  // legacy station table except the 茘/荔 variant (茘景/茘枝角 in
  // GTFS, 荔景/荔枝角 in the legacy table). Branch routes (EAL
  // Lo Wu/Lok Ma Chau, TKL Po Lam/LOHAS Park) are picked by which
  // one contains both stations in travel order.
  resolveRegistryMtrLeg(leg) {
    if (!openRegistry.routes.length) return null;
    const norm = (name) => String(name || "").replace(/茘/g, "荔");
    const boardName = norm(leg.board?.name);
    const alightName = norm(leg.alight?.name);
    let best = null;
    for (const route of openRegistry.routes) {
      if (route.mode !== "mtr" || route.name !== leg.lineId) continue;
      const names = route.stops.map((idx) => norm(openRegistry.stops[idx]?.name));
      const boardCanonical = names.indexOf(boardName);
      const alightCanonical = names.indexOf(alightName);
      if (boardCanonical < 0 || alightCanonical <= boardCanonical) continue;
      if (!best || route.stops.length < best.route.stops.length) {
        best = { route, boardCanonical, alightCanonical };
      }
    }
    if (!best) return null;
    if (!this.ensureService(best.route, { promote: true })) return null;
    return {
      serviceKey: `mtr:${best.route.idx}:1`,
      boardStop: openRegistry.stops[best.route.stops[best.boardCanonical]],
      alightStop: openRegistry.stops[best.route.stops[best.alightCanonical]],
      boardCanonical: best.boardCanonical,
      alightCanonical: best.alightCanonical,
    };
  }

  mtrLegs(fromId, toId) {
    const ids = mtrRoute(fromId, toId);
    if (!ids || ids.length < 2) return [];
    const legs = [];
    let legStart = 0;
    const lineFor = (a, b) => {
      for (const [lineId, line] of Object.entries(MTR_LINES)) {
        for (const stations of mtrPaths(line)) {
          const ia = stations.indexOf(a);
          const ib = stations.indexOf(b);
          if (ia >= 0 && ib >= 0 && Math.abs(ia - ib) === 1) {
            return { lineId, lineName: line.name, stations, ia, ib };
          }
        }
      }
      return null;
    };
    let current = lineFor(ids[0], ids[1]);
    if (!current) return [];
    for (let i = 1; i < ids.length - 1; i += 1) {
      const next = lineFor(ids[i], ids[i + 1]);
      if (!next || next.lineId !== current.lineId) {
        legs.push({ ...current, fromIdx: legStart, toIdx: i });
        legStart = i;
        current = next;
        if (!current) return legs.map((leg) => this.finishLeg(leg, ids)).filter(Boolean);
      }
    }
    legs.push({ ...current, fromIdx: legStart, toIdx: ids.length - 1 });
    return legs.map((leg) => this.finishLeg(leg, ids)).filter(Boolean);
  }

  finishLeg(leg, ids) {
    const boardId = ids[leg.fromIdx];
    const alightId = ids[leg.toIdx];
    const boardIdx = leg.stations.indexOf(boardId);
    const alightIdx = leg.stations.indexOf(alightId);
    if (boardIdx < 0 || alightIdx < 0 || boardIdx === alightIdx) return null;
    let km = 0;
    for (let i = leg.fromIdx; i < leg.toIdx; i += 1) {
      km += kmBetween(STATIONS[ids[i]], STATIONS[ids[i + 1]]);
    }
    return {
      lineId: leg.lineId, lineName: leg.lineName,
      board: STATIONS[boardId], alight: STATIONS[alightId],
      boardIdx, alightIdx, dirSign: alightIdx > boardIdx ? 1 : -1, km,
    };
  }

  transportRollBase(agent, from, dest) {
    // Deterministic per person and destination so the duration estimate,
    // the itinerary card and the live trip all choose the same mode.
    const key = agent.id * 3.7 + Math.round(dest.lat * 200) + Math.round(dest.lng * 200) * 1.3;
    const roll = this.hash(key + 31) * 100;
    const km = kmBetween(from, dest);
    const crossing = (from.lat > 22.293) !== (dest.lat > 22.293);
    const isIsland = from.lng < 114.10 || dest.lng < 114.10;
    const hour = hourFloat(this.simTime);
    const lastTrainGone = hour >= 0.55 && hour < 5.6;
    const wet = this.world.rainstorm >= 2 || this.world.typhoon >= 3;
    // Short trips in the same neighbourhood are walked far more often than
    // the census average; heavy rain pushes walkers onto transit/taxis.
    if (km < 1.2 && roll < (wet ? 30 : 62)) return "walk";
    if (km < 3 && roll < (wet ? 18 : 40)) return "walk";
    if ((crossing || isIsland) && roll >= 99.2) return "ferry";
    if (roll < 43.2) return lastTrainGone ? (agent.wealth === "low" ? "bus" : "taxi") : "mtr";
    if (roll < 68.2) return "bus";
    if (roll < 75.3) return "car";
    if (roll < 80.9) return "minibus";
    if (roll < 83.3) return "companyBus";
    if (roll < 85.0) return lastTrainGone ? "bus" : "lightRail";
    if (roll < 86.4) return "taxi";
    if (roll < 87.2) return "coach";
    if (roll < 88.0) return "ferry";
    return lastTrainGone ? "bus" : "mtr";
  }

  // Incident propagation to citizens: mode choice reacts to the same
  // world state that slows/stops vehicles, so people reroute instead
  // of boarding suspended lines or sitting in a closed-tunnel jam.
  transportRoll(agent, from, dest) {
    const base = this.transportRollBase(agent, from, dest);
    const roll = this.hash(agent.id * 7.3 + Math.round(dest.lat * 100) + 913) * 100;
    const suspended = (this.world.suspendedLines || []).length > 0;
    const delayed = this.world.mtrDelay || (this.world.delayedLines || []).length > 0;
    const roadBad = this.world.jam || (this.world.closedTunnels || []).length > 0;
    if (base === "ferry" && this.world.typhoon >= 8) return roll < 70 ? "mtr" : "bus";
    if ((base === "mtr" || base === "lightRail") && suspended) {
      return roll < 55 ? "bus" : roll < 75 ? "taxi" : roll < 90 ? "minibus" : "walk";
    }
    if ((base === "mtr" || base === "lightRail") && delayed && roll < 35) {
      return roll < 20 ? "bus" : "taxi";
    }
    if (["bus", "minibus", "car", "taxi", "companyBus", "coach"].includes(base) && roadBad && roll < 40) {
      return "mtr";
    }
    if (base === "walk" && this.world.rainstorm >= 3 && roll < 60) return "bus";
    return base;
  }

  pickBusRoute(from, dest, agent) {
    // Choose a real route whose served districts cover both ends of the trip.
    const nearDistricts = (point) => {
      const list = [];
      for (const d of DISTRICTS) {
        const km = Math.hypot(d.lat - point.lat, d.lng - point.lng) * 111;
        if (km < 4) list.push(d.id);
      }
      return list;
    };
    const fromD = nearDistricts(from);
    const toD = nearDistricts(dest);
    const score = (route) => {
      let s = 0;
      if (route.via.some((id) => fromD.includes(id))) s += 2;
      if (route.via.some((id) => toD.includes(id))) s += 2;
      if (route.via.some((id) => fromD.includes(id) && toD.includes(id))) s += 3;
      return s;
    };
    const ranked = BUS_ROUTES.map((r) => ({ r, s: score(r) })).filter((x) => x.s > 0);
    if (!ranked.length) {
      const pick = BUS_ROUTES[Math.floor(this.hash(agent.id + 411) * BUS_ROUTES.length)];
      return pick;
    }
    ranked.sort((a, b) => b.s - a.s);
    const top = ranked.filter((x) => x.s === ranked[0].s);
    return top[Math.floor(this.hash(agent.id + 412) * top.length) % top.length].r;
  }

  pickMinibusRoute(from, dest, agent) {
    // Short feeder trips: pick a route whose served district is near the origin.
    const nearDistricts = (point) => DISTRICTS
      .filter((d) => Math.hypot(d.lat - point.lat, d.lng - point.lng) * 111 < 4)
      .map((d) => d.id);
    const fromD = nearDistricts(from);
    const toD = nearDistricts(dest);
    const scored = MINIBUS_ROUTES.map((r) => {
      let s = 0;
      if (r.via.some((id) => fromD.includes(id))) s += 2;
      if (r.via.some((id) => toD.includes(id))) s += 2;
      if (r.via.some((id) => fromD.includes(id) && toD.includes(id))) s += 3;
      return { r, s };
    }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
    if (!scored.length) {
      return MINIBUS_ROUTES[Math.floor(this.hash(agent.id + 421) * MINIBUS_ROUTES.length) % MINIBUS_ROUTES.length];
    }
    const top = scored.filter((x) => x.s === scored[0].s);
    return top[Math.floor(this.hash(agent.id + 422) * top.length) % top.length].r;
  }

  pickLrtLine(from, dest, agent) {
    // Light Rail only exists in Tuen Mun / Yuen Long; fall back to a plausible line.
    const inNT = (p) => p.lng < 114.06 || p.lat > 22.38;
    if (!inNT(from) && !inNT(dest)) return LRT_LINES[0];
    const midLat = (from.lat + dest.lat) / 2;
    const midLng = (from.lng + dest.lng) / 2;
    let best = LRT_LINES[0];
    let bestD = Infinity;
    for (const line of LRT_LINES) {
      // Compare against the midpoint of the real route endpoints.
      const anchor = line.id === "507" ? { lat: 22.372, lng: 113.965 } : { lat: 22.425, lng: 114.030 };
      const d = Math.hypot(anchor.lat - midLat, anchor.lng - midLng);
      if (d < bestD) {
        bestD = d;
        best = line;
      }
    }
    return best;
  }

  pickFerryRoute(from, dest, hour, agent) {
    // Only routes that actually reduce the trip make sense; otherwise walk to the MTR.
    let best = null;
    let bestScore = Infinity;
    for (const route of FERRY_ROUTES) {
      const a = FERRY_TERMINALS[route.from];
      const b = FERRY_TERMINALS[route.to];
      if (!a || !b) continue;
      const direct = Math.hypot(from.lat - dest.lat, from.lng - dest.lng) || 1e-6;
      const toA = Math.hypot(from.lat - a.lat, from.lng - a.lng)
        + Math.hypot(dest.lat - b.lat, dest.lng - b.lng);
      const toB = Math.hypot(from.lat - b.lat, from.lng - b.lng)
        + Math.hypot(dest.lat - a.lat, dest.lng - a.lng);
      const useA = toA <= toB;
      const pierDetour = useA ? toA : toB;
      // Reject trips where walking to the piers dwarfs the crossing itself.
      if (pierDetour > direct * 2.6) continue;
      const score = pierDetour / direct;
      if (score < bestScore) {
        bestScore = score;
        best = {
          operator: route.operator,
          from: useA ? route.from : route.to,
          to: useA ? route.to : route.from,
          fromName: useA ? a.name : b.name,
          toName: useA ? b.name : a.name,
        };
      }
    }
    return best;
  }

  beginSegment(agent, seg) {
    if (!seg) return;
    agent.segment = seg;
    if (seg.kind === "wait") {
      agent.lat = seg.stop.lat;
      agent.lng = seg.stop.lng;
      agent.currentKmh = 0;
      agent.activity = "wait";
      if (seg.mode === "taxi") this.dispatchTaxi(agent, seg);
    } else if (seg.kind === "drive" || (seg.kind === "ride" && seg.mode === "taxi" && !seg.serviceKey)) {
      this.startRoadVehicle(agent, seg, 0);
      agent.activity = "commute";
    } else if (seg.kind === "ride") {
      agent.activity = "commute";
    } else {
      agent.activity = "commute";
      agent.currentKmh = agent.walkKmh;
    }
  }

  dispatchTaxi(agent, seg) {
    // Assign the nearest vacant taxi; it drives to the pickup point.
    let best = null;
    let bestKm = Infinity;
    for (const vehicle of this.vehicles) {
      if (vehicle.kind !== "taxi" || vehicle.state !== "vacant") continue;
      const d = kmBetween(vehicle, seg.stop);
      if (d < bestKm) { bestKm = d; best = vehicle; }
    }
    if (!best) {
      best = this.makeVehicle({
        kind: "taxi", operator: "的士", routeLabel: "的士（空車）",
        fromName: "的士站", toName: "接客點",
        path: routeOnRoads(snapToRoad(TAXI_STANDS[0], 0.01), snapToRoad(seg.stop, 0.01)),
        state: "vacant", color: "#f2f4f7", dwellSec: 0,
      });
    }
    seg.taxiId = best.id;
    best.state = "toPickup";
    best.routeLabel = "的士（前往接客）";
    best.destName = "接客點";
    best.targetPoint = seg.stop;
    best.targetName = "接客點";
    best.path = routeOnRoads({ lat: best.lat, lng: best.lng }, snapToRoad(seg.stop, 0.01));
    best.cum = pathCumKm(best.path);
    best.totalKm = best.cum[best.cum.length - 1] || 0;
    best.distKm = 0;
    best.stops = [];
    best.atStop = null;
    best.dwellLeft = 0;
  }

  nextSegment(agent) {
    agent.segmentI += 1;
    if (agent.segmentI >= agent.segments.length) {
      this.arrive(agent);
      return;
    }
    this.beginSegment(agent, agent.segments[agent.segmentI]);
  }

  move(agent, dtSim) {
    const seg = agent.segment;
    if (!seg || seg.kind === "atPlace") {
      agent.currentKmh = 0;
      return;
    }
    if (seg.kind === "walk" || seg.kind === "walkToStop" || seg.kind === "walkToDest") {
      agent.underground = false;
      // Brisk-walk ceiling: rushing children with the late habit
      // otherwise stack factors to 6.8 km/h, beyond walking.
      const speed = Math.min(6, agent.walkKmh
        * walkSpeedFactor(agent, hourFloat(this.simTime), this.world)
        * this.congestionFactor("walk", agent, agent.dest));
      agent.currentKmh = speed;
      seg.distKm = (seg.distKm || 0) + (speed / 3600) * dtSim;
      const cum = seg.cum || pathCumKm(seg.path);
      seg.cum = cum;
      const total = cum[cum.length - 1] || 0;
      if (seg.distKm >= total) {
        const end = seg.path[seg.path.length - 1];
        agent.lat = end.lat;
        agent.lng = end.lng;
        this.nextSegment(agent);
      } else {
        const pt = pointAtKm(seg.path, cum, seg.distKm);
        agent.lat = pt.lat;
        agent.lng = pt.lng;
        agent.heading = pt.heading || 0;
        agent.underground = !!pt.underground; // pedestrian subway/underpass
      }
      return;
    }
    if (seg.kind === "wait") {
      agent.currentKmh = 0;
      agent.underground = false;
      agent.activity = "wait";
      // No service is coming (last departure gone, full vehicles, or
      // a boardable vehicle never materialises): after a generous
      // multiple of the expected wait the citizen gives up and takes
      // a taxi, instead of waiting forever and inflating the city's
      // commute/wait share without bound.
      seg.waitMins = (seg.waitMins || 0) + dtSim / 60;
      if (seg.mode !== "taxi" && seg.waitMins > Math.max(20, (seg.estMins || 5) * 3)) {
        const dest = agent.dest || { lat: agent.lat, lng: agent.lng };
        const path = routeOnRoads(snapToRoad(agent, 0.01), snapToRoad(dest, 0.01));
        if (path.some((pt) => pt.flags !== undefined)) {
          const cum = pathCumKm(path);
          const totalKm = cum[cum.length - 1] || kmBetween(agent, dest);
          agent.segments = [{
            kind: "drive", mode: "taxi", path, cum, totalKm,
            estMins: Math.max(2, (totalKm / 28) * 60),
          }];
          agent.segmentI = 0;
          agent.mode = "road";
          this.beginSegment(agent, agent.segments[0]);
        } else {
          this.arrive(agent);
        }
        return;
      }
      seg.waitCheck = (seg.waitCheck || 0) + dtSim;
      if (seg.waitCheck < 2) return;
      seg.waitCheck = 0;
      const ride = agent.segments[agent.segmentI + 1];
      if (seg.mode === "taxi") {
        const taxi = this.vehicleById(seg.taxiId);
        if (taxi && (taxi.state === "atPickup" || taxi.distKm >= taxi.totalKm - 0.01)) {
          // Board the taxi and ride the next segment in it.
          agent.segmentI += 1;
          const rideSeg = agent.segments[agent.segmentI];
          rideSeg.vehicleId = taxi.id;
          agent.vehicleId = taxi.id;
          taxi.passengers.add(agent.id);
          taxi.occupantCount = 1 + (this.hash(agent.id + 41) < 0.35 ? 1 : 0);
          taxi.state = "occupied";
          taxi.routeLabel = "的士（載客）";
          taxi.path = rideSeg.path;
          taxi.cum = pathCumKm(rideSeg.path);
          taxi.totalKm = taxi.cum[taxi.cum.length - 1] || 0;
          taxi.distKm = 0;
          taxi.destName = agent.goingTo || "目的地";
          taxi.dwellLeft = 0;
          agent.segment = rideSeg;
          agent.activity = "commute";
          agent.lat = taxi.lat;
          agent.lng = taxi.lng;
        }
        return;
      }
      if (ride && ride.kind === "ride" && ride.serviceKey) {
        const vehicle = this.findBoardableVehicle(ride, false);
        if (vehicle && vehicle.passengers.size < vehicle.capacity) {
          agent.segmentI += 1;
          agent.segment = ride;
          this.boardVehicle(agent, vehicle, ride);
          agent.activity = "commute";
        }
        // Full vehicle: stay waiting for the next service (crowding feedback).
      }
      return;
    }
    if (seg.kind === "ride" || seg.kind === "drive") {
      const vehicle = this.vehicleById(agent.vehicleId || seg.vehicleId);
      if (!vehicle) {
        // Vehicle vanished (should not happen): fall back to waiting.
        agent.segment = { kind: "wait", mode: seg.mode, stop: { lat: agent.lat, lng: agent.lng }, estMins: 5 };
        return;
      }
      agent.lat = vehicle.lat;
      agent.lng = vehicle.lng;
      agent.underground = !!vehicle.underground;
      agent.currentKmh = vehicle.speedKmh;
      agent.activity = "commute";
      // A ride far beyond its estimate means the alight condition
      // can never fire (vehicle flipped/retired past the stop):
      // alight at the planned stop instead of riding forever.
      seg.rideMins = (seg.rideMins || 0) + dtSim / 60;
      if (seg.serviceKey && seg.rideMins > (seg.estMins || 10) * 2.5 + 20) {
        vehicle.passengers.delete(agent.id);
        agent.vehicleId = null;
        if (seg.alightStop) { agent.lat = seg.alightStop.lat; agent.lng = seg.alightStop.lng; }
        this.nextSegment(agent);
        return;
      }
      if (seg.serviceKey) {
        const alight = vehicle.stops.find((st) => st.canonicalIdx === seg.alightCanonical);
        const arrived = (vehicle.atStop && vehicle.atStop.canonicalIdx === seg.alightCanonical)
          || (alight && vehicle.distKm >= alight.distKm - 0.001 && vehicle.state === "terminus")
          || (alight && vehicle.distKm > alight.distKm + 0.05);
        if (arrived) {
          vehicle.passengers.delete(agent.id);
          agent.vehicleId = null;
          if (alight) { agent.lat = alight.lat; agent.lng = alight.lng; }
          this.nextSegment(agent);
        }
      } else if (vehicle.state === "arrived" || vehicle.state === "dropoff" || vehicle.distKm >= vehicle.totalKm - 0.001) {
        const end = vehicle.path[vehicle.path.length - 1];
        agent.lat = end.lat;
        agent.lng = end.lng;
        if (vehicle.kind === "taxi") {
          vehicle.passengers.delete(agent.id);
          agent.vehicleId = null;
          this.sendTaxiToStand(vehicle);
        } else {
          // Park the car: it leaves the moving-vehicle layer.
          agent.vehicleId = null;
          this.removeVehicle(vehicle);
        }
        this.nextSegment(agent);
      }
    }
  }

  arrive(agent) {
    agent.activity = agent.arriveActivity || "home";
    agent.place = agent.arrivePlace || agent.place;
    agent.placeId = agent.destPlaceId || agent.placeId;
    agent.placeType = agent.destPlaceType || agent.placeType;
    agent.arriveActivity = "";
    agent.arrivePlace = "";
    agent.segments = [];
    agent.segmentI = 0;
    agent.tripKey = "";
    agent.segment = { kind: "atPlace", mode: "walk" };
    agent.currentKmh = 0;
    agent._lookKey = "";
    // Snap onto the typed anchor exactly as plan() does for at-place time.
    this.plan(agent, false);
  }

  railDelayed(agent) {
    if (agent.mode !== "rail") return false;
    if (!this.world.mtrDelay && !(this.world.delayedLines || []).length) return false;
    if (this.world.mtrDelay && !(this.world.delayedLines || []).length) return true;
    const names = agent.railLines || [];
    return (this.world.delayedLines || []).some((line) => names.includes(line) || names.includes(MTR_LINES[line]?.name));
  }

  refreshMood(agent) {
    const h = hourFloat(this.simTime);
    // Meters drift gradually toward an activity/time baseline with a
    // little noise (an Ornstein-Uhlenbeck style random walk), instead of
    // jumping straight to a formula value at every replan.
    const moodVar = (this.hash(agent.id + 91) - 0.5) * 26;
    const energyVar = (this.hash(agent.id + 92) - 0.5) * 24;
    const hungerVar = (this.hash(agent.id + 93) - 0.5) * 20;
    let moodTarget = 62 + moodVar + this.cityMood(agent) * 4;
    if (this.world.rainstorm >= 2 || this.world.typhoon >= 8) moodTarget -= 12;
    if (this.railDelayed(agent) || (this.world.jam && agent.mode === "road")) moodTarget -= 10;
    if (agent.activity === "work" && h > 19) moodTarget -= 6;
    if (agent.activity === "leisure" || agent.activity === "meals") moodTarget += 8;
    if (agent.activity === "sleep") moodTarget += 4;
    const energyTarget = agent.activity === "sleep"
      ? 92 + energyVar * 0.4
      : 80 - Math.max(0, h - 8) * 3 + energyVar;
    const hungerTarget = (agent.activity === "meals" || agent.activity === "meals")
      ? 18 + Math.abs(hungerVar) * 0.5
      : Math.abs(h - 13) * 8 + Math.abs(h - 20) * 4 + hungerVar;
    // Noise is keyed to the citizen and the current quarter-hour slot so
    // repeated calls within a slot do not make the meters jitter.
    const slot = Math.floor(h * 4);
    const drift = (value, target, salt, pull = 0.35) => {
      const noise = (this.hash(agent.id + salt + slot * 17.3) - 0.5) * 6;
      const next = (value ?? target) + (target - (value ?? target)) * pull + noise;
      return Math.round(next * 100) / 100;
    };
    agent.mood = Math.max(18, Math.min(96, drift(agent.mood, moodTarget, 9100)));
    agent.energy = Math.max(15, Math.min(95, drift(agent.energy, energyTarget, 9200, agent.activity === "sleep" ? 0.5 : 0.3)));
    agent.hunger = Math.max(10, Math.min(95, drift(agent.hunger, hungerTarget, 9300, 0.45)));
  }

  pickLine(agent, lines, salt = 0) {
    if (!lines.length) return "";
    // 10-minute slots plus a session seed keep the same person's wording from repeating.
    const slot = Math.floor(hourFloat(this.simTime) * 6);
    const roll = this.hash(agent.id + salt + slot * 13 + Math.floor(this.hash(agent.id + salt) * 97));
    return lines[Math.floor(roll * lines.length)];
  }

  traitSummary(agent) {
    const marital = { single: "未婚", married: "已婚", divorced: "離婚", widowed: "喪偶" }[agent.marital] || "未婚";
    const education = {
      primary: "小學程度", secondary: "中學程度", university: "大學程度", postgrad: "碩士或以上",
    }[agent.education] || "中學程度";
    const parts = [marital, education];
    if (agent.hasKids) parts.push("有小朋友");
    if (agent.origin) parts.push(`來自${agent.origin}`);
    return parts.join(" · ");
  }

  ritualFor(agent) {
    // One small personal ritual per person, picked by their own hash so it never repeats.
    const pool = [
      "朝早習慣飲杯奶茶先出門",
      "放假會去茶樓飲早茶",
      "每晚臨瞓前會睇一集劇",
      "習慣行樓梯唔搭電梯",
      "得閒會去街市買餸自己煮",
      "出門前一定檢查門窗",
      "鍾意邊行邊聽收音機",
      "每朝會落樓下買份報紙",
      "習慣帶保溫杯出街",
      "放假會去公園坐一陣",
    ];
    return this.pickLine(agent, pool, 71);
  }

  thoughtFor(agent) {
    const h = hourFloat(this.simTime);
    const lines = [];
    if (this.world.typhoon >= 8) {
      lines.push("八號風球，今日邊都唔好去。", "颱風天，留喺屋企最穩陣。", "風大雨大，公司如果冇開就最好。", "窗外啲樹搖到咁，今晚唔出街。", "等風球落咗先再算出門。");
    } else if (this.world.rainstorm >= 2) {
      lines.push("落大雨，今日留喺室內算。", "雨咁大，出去一定濕晒。", "黑雨唔好出街，等雨停先算。", "地鐵如果延誤就麻煩。", "雨聲咁大，今晚早啲瞓。");
    } else if (this.world.rainstorm >= 1) {
      lines.push("落緊雨，出門記得帶遮。", "天氣濕濕哋，唔想喺街度行。", "路面濕，行路要小心。", "落雨天最啱飲熱嘢。");
      if (agent.hobby === "sport") lines.push("落雨，跑步取消，改為留喺室內。", "落雨打唔到波，今晚打機算。", "球場濕晒，今日休息。");
      if (agent.hobby === "hike") lines.push("落雨山路滑，今日唔行山。", "山上面霧大，改期再去。");
    }
    if (agent.activity !== "sleep") {
      if (this.world.cold) lines.push("今日凍，想飲杯熱嘢。", "風大，出門要著多件。");
      if (this.world.hot) lines.push("今日好熱，想匿喺商場。", "出汗出到唔想行。");
    }
    if (this.railDelayed(agent) || (this.world.jam && agent.mode === "road")) {
      lines.push("架車又延誤，今日實遲到。", "前面塞住，心情都差埋。", "等咗好耐都未上車。", "廣播又話稍後到達。", "呢班車唔知等到幾時。");
    }
    if (agent.hasKids && h >= 15.4 && h < 16.8) {
      lines.push("要去接小朋友放學，今日唔OT。", "放學時間到，要快啲去學校。", "接完小朋友先再諗食咩。", "書包咁重，要幫佢拎。");
    }
    if (h < 7.2 && agent.activity !== "sleep") {
      lines.push("朝早趕時間，希望唔好遲到。", "未醒透，要飲杯咖啡。");
    } else if (h >= 12 && h < 14 && (agent.activity === "work" || agent.activity === "school")) {
      lines.push("就快食晏，等陣去茶餐廳。", "晏晝想食快啲，下晝仲有嘢做。");
    } else if (h >= 18 && h < 20) {
      lines.push("放工高峰，街上開始多人。", "今晚食咩好呢。");
    } else if (h >= 23) {
      lines.push("夜深喇，差唔多要收。", "聽朝仲要早起。");
    }
    if (agent.activity === "work") {
      lines.push("做完呢單嘢先抖下。", "今日工作仲有少少未完。", "希望快啲放工。", "封郵件覆完先走。", "今日客人幾多。");
      if (h < 17) lines.push("下晝仲有個會。", "晏晝行程仲未完。");
      if (h > 19) lines.push("夜班好攰，頂住先。", "OT 完都唔知仲有冇車。", "夜更靜，做得快啲。");
    } else if (agent.activity === "school") {
      lines.push("今日堂口好多，聽完先算。", "放咗學想去打機。", "聽日仲有測驗，要溫書。", "小息想去小食部。", "功課未做完，今晚要趕。");
    } else if (agent.activity === "sleep") {
      lines.push("好眼瞓，聽朝先再諗。", "今日夠鐘收工，瞓覺要緊。", "關燈，聽日再算。", "瞓飽先有精神。");
    } else if (agent.activity === "meals" || agent.activity === "meals") {
      lines.push("食飽先有力繼續。", "呢餐要醫肚先得。", "附近有間茶餐廳幾好食。", "想食碗雲吞麵。", "今晚煮定聽朝帶飯。", "叫外賣都得，懶得出去。");
    } else if (agent.activity === "shop") {
      lines.push("順便買定今晚餸。", "商場行兩圈就返。", "睇下有冇減價先。", "廁紙同米都要補貨。", "街市呢排菜貴咗。", "買完就返屋企煮飯。");
    } else if (agent.activity === "nightlife") {
      lines.push("今晚出嚟鬆一鬆。", "同朋友飲杯嘢先返。", "蘭桂坊呢排都幾多人。", "飲完呢杯就走，聽朝仲要返工。");
    } else if (agent.activity === "exercise") {
      lines.push("郁下先冇咁攰。", "跑完步成個人醒晒。", "公園今晚幾多人行。", "做完運動沖個涼就舒服。");
    } else if (agent.activity === "leisure") {
      lines.push("難得得閒，周圍行下。", "今日想慢慢過。", "附近商場冷氣夠。", "坐低飲杯嘢先。");
    } else if (agent.activity === "commute" || agent.activity === "wait") {
      lines.push("希望架車快啲到。", "呢程車日日都迫。", "戴住耳機就冇咁悶。", "企到腳軟，希望有位坐。", "轉車唔好錯過。", "前面仲有幾多站。");
    } else if (agent.activity === "home") {
      lines.push("返到屋企先真正收工。", "今晚想早啲休息。", "屋企仲有衫未洗。", "煲劇煲到一半。", "聽日行程要執一執。");
    } else if (agent.activity === "shelter") {
      lines.push("留喺室內等天氣好返。", "而家出街唔安全。", "屋企儲定乾糧就安心啲。");
    } else if (agent.activity === "outing") {
      lines.push("今晚呢場活動幾多人。", "希望唔好落雨。", "散場陣一定迫。");
    } else if (agent.activity === "hospital") {
      lines.push("睇完醫生就返。", "希望排隊唔好太耐。", "身體要緊，早啲檢查。");
    } else if (agent.activity === "chores") {
      lines.push("屋企仲有家務未做完。", "做完呢輪就可以休息。", "照顧屋企人都係日常。");
    }
    if (agent.energy < 40) {
      lines.push("今日有啲攰，食完飯都係返屋企算。", "體力唔夠，今晚唔好再出去。", "好想即刻沖涼瞓覺。", "對眼開始撐唔住。", "今日消耗太大。");
    }
    if (agent.hunger > 70) {
      lines.push("肚餓，想快啲搵嘢食。", "個肚已經咕咕聲。", "不如買個飯盒醫肚。", "見到茶餐廳就想入去。", "再不食就冇力。");
    }
    if (agent.personality === "outgoing") {
      lines.push("放工之後想出去行下、見下人。", "今晚約人食飯都幾好。", "一個人喺屋企好悶。", "不如約朋友飲茶。", "街上熱鬧啲先有氣氛。");
    }
    if (agent.personality === "homebody") {
      lines.push("返到屋企最舒服，今晚唔想再出街。", "喺屋企煲劇就夠。", "出街人多，不如留喺屋企。", "自己煮，清靜啲。", "今晚唔想應酬。");
    }
    if (agent.personality === "diligent") {
      lines.push("今日行程排得密，跟住做就得。", "做完手先放心休息。", "早啲出門就唔使趕。", "手尾跟埋先收工。");
    }
    if (agent.personality === "lazy") {
      lines.push("如果可以，今日想廢喺屋企。", "唔想郁，能坐就唔企。", "可唔可以遲啲先出門。", "今日能拖就拖。");
    }
    if (agent.hobby === "karaoke" && h >= 19) lines.push("今晚想搵人唱K。", "把聲痕，想去唱兩首。", "新歌未練熟，想再唱多次。");
    if (agent.hobby === "game" && h >= 20) lines.push("返到屋企開機打兩鋪。", "今晚想打機打到眼瞓。", "朋友叫我上線。");
    if (agent.hobby === "hike" && h < 12 && this.world.rainstorm < 1) lines.push("天氣唔錯，得閒想行山。", "聽日如果放晴就去行山。");
    if (agent.hobby === "sport" && this.world.rainstorm < 1) lines.push("放工想去球場郁下。", "今晚有波睇，想早啲返。");
    if (agent.role === "tourist") lines.push("香港夜景幾靚，想再行多轉。", "聽日想去第二個景點。", "想再食多次蛋撻。", "地鐵圖要睇清楚先唔會搭錯。");
    if (agent.role === "retiree") lines.push("朝早去公園行下就夠。", "街市買餸都係日常。", "得閒飲茶都幾好。", "夜晚早啲瞓，朝早先有精神。");
    if (scheduleOf(agent) === "night") lines.push("夜更時間亂，瞓醒先再算。", "天未光就要出門。", "夜更放工，街上仲好靜。");
    if (scheduleOf(agent) === "student") lines.push("今日書簿要執齊。", "放咗學想快啲返屋企。");
    if (agent.role === "university") lines.push("今晚可能要趕功課。", "堂完想去圖書館一陣。");
    if (agent.role === "retail" || agent.role === "catering") lines.push("舖頭今晚應該都幾忙。", "收舖之後先真正放工。");
    if (agent.role === "driver") lines.push("今晚路面希望順啲。", "交更之後就可以收工。");
    if (agent.role === "helper" || agent.role === "home") lines.push("屋企仲有家務未做完。", "買完餸就返去煮飯。");
    if (agent.role === "teacher") lines.push("聽日仲有簿要改。", "放咗學想快啲返屋企休息。");
    if (agent.role === "medical") lines.push("交更之後先真正收工。", "今日病房幾忙。");
    if (agent.role === "finance") lines.push("今晚可能仲要覆市。", "中環放工，街上開始多人。");
    if (agent.role === "construction") lines.push("地盤今日幾曬。", "收工想沖涼休息。");
    if (agent.role === "civil") lines.push("文件跟完先走得。", "今日窗口幾多人。");
    if (agent.role === "it") lines.push("個系統仲有嘢要睇。", "放工前想交低手尾。");
    if (agent.role === "cleaning") lines.push("做完呢層就可以收。", "朝早開工，夜晚想早啲返。");
    if (agent.role === "security") lines.push("夜更要醒定啲。", "交更之後就可以返屋企。");
    if (agent.wealth === "low") lines.push("呢排使費要慳啲。", "今晚自己煮，平啲。");
    if (agent.wealth === "high" && h >= 19) lines.push("今晚想食餐好啲。");
    if (!lines.length) lines.push("跟住平時節奏過一日。", "今日都算平平淡淡。", "冇咩特別，照舊過。", "一步一步嚟就得。");
    return this.pickLine(agent, lines, 41);
  }

  journeySummary(agent) {
    if (agent.activity !== "commute" && agent.activity !== "wait") return "";
    const seg = agent.segment || {};
    const dest0 = agent.goingTo || agent.arrivePlace || "目的地";
    if (seg.kind === "walkToStop") return walkToStopLabel(seg.nextLeg, dest0, "zh-HK");
    if (seg.kind === "walkToDest") return `落咗車，步行去${dest0}`;
    if (seg.kind === "wait") return `等緊車，目的地係${dest0}`;
    const dest = agent.goingTo || agent.arrivePlace || "目的地";
    if (agent.mode === "ferry") {
      const from = agent.fromPier || "碼頭";
      const to = agent.toPier || "對岸碼頭";
      const op = agent.ferryLine || "渡輪";
      return this.pickLine(agent, [
        `搭${op}由${from}去${to}`,
        `${from}上船，經${to}去${dest}`,
        `坐${op}過海，之後去${dest}`,
        `${from} → ${to}，搭${op}`,
        `喺${from}等船，過海去${dest}`,
        `渡輪途中，${to}落船再轉去${dest}`,
      ], 48);
    }
    if (agent.activity === "wait") {
      return this.pickLine(agent, [
        `喺站頭等緊車，準備去${dest}`,
        `等緊下一班，目的地係${dest}`,
        `月台候車中，之後去${dest}`,
        `企喺站頭，等車去${dest}`,
        `未上車，目的地仍然係${dest}`,
        `睇住班次，準備去${dest}`,
      ], 43);
    }
    if (agent.mode === "walk") {
      return this.pickLine(agent, [
        `步行前往${dest}`,
        `行路去${dest}`,
        `慢慢行去${dest}`,
        `沿路行去${dest}`,
        `唔搭車，直接行去${dest}`,
        `行緊路，目的地${dest}`,
      ], 44);
    }
    if (agent.mode === "road") {
      const ride = agent.transitPref === "car" || scheduleOf(agent) === "driver" ? "揸車" : "搭的士";
      return this.pickLine(agent, [
        `${ride}前往${dest}`,
        `${ride}去${dest}，希望唔好塞車`,
        `沿路${ride}，目的地${dest}`,
        `${ride}出發，而家去${dest}`,
        `路面行緊，${ride}去${dest}`,
        `${ride}中，下一站${dest}`,
      ], 45);
    }
    if (agent.mode === "bus") {
      const op = agent.isMinibus ? "小巴" : (agent.busOperator || "巴士");
      const no = agent.busRoute || "";
      const label = no ? `${op} ${no}` : "巴士";
      const dest2 = agent.busDest || dest;
      return this.pickLine(agent, [
        `搭緊${label}去${dest2}`,
        `等${label}，準備去${dest2}`,
        `坐${label}，之後去${dest2}`,
        `${label}途中，目的地${dest2}`,
        `上咗${label}，往${dest2}`,
        `轉${label}去${dest2}`,
      ], 46);
    }
    if (agent.lrtLine) {
      return this.pickLine(agent, [
        `搭輕鐵 ${agent.lrtLine} 線`,
        `輕鐵 ${agent.lrtLine} 線途中`,
        `坐輕鐵去${dest}`,
        `等緊輕鐵，之後去${dest}`,
      ], 49);
    }
    const lines = (agent.railLines || []).slice(0, 2).join(" → ") || "港鐵";
    const from = agent.fromSta || "附近站";
    const to = agent.toSta || "目的地站";
    return this.pickLine(agent, [
      `步行去${from} → ${lines} → ${to}`,
      `入${from}搭${lines}，喺${to}出閘`,
      `港鐵路線：${from} → ${lines} → ${to}`,
      `由${from}出發，經${lines}去${to}`,
      `搭${lines}，${from}上車、${to}落車`,
      `而家經${lines}，由${from}去${to}`,
    ], 47);
  }

  visibleAgents() {
    let pool = this.agents;
    // Citizens abroad are absent from the Hong Kong map (they still
    // count in the activity distribution and citizen card); only
    // show their crossing-point anchor when explicitly filtered.
    if (this.filter !== "outbound") pool = pool.filter((a) => a.activity !== "outbound");
    if (this.filter !== "northbound") pool = pool.filter((a) => a.activity !== "northbound");
    if (this.filter) pool = pool.filter((a) => a.activity === this.filter);
        if (this.incomeFilter) pool = pool.filter((a) => a.incomeBand === this.incomeFilter);
    if (this.jobFilter) {
      pool = pool.filter((a) => a.occupationGroup === this.jobFilter
        || a.jobTitle === this.jobFilter || a.role === this.jobFilter);
    }
    return pool;
  }

  // Job-title distribution for the calibration panel: counts by
  // title, parent role, occupation group and industry.
  jobStats() {
    const byTitle = {}; const byRole = {}; const byGroup = {}; const byIndustry = {};
    let employed = 0;
    for (const a of this.agents) {
      // Foreign domestic helpers are employed (elementary occupations
      // in C&SD terms) even though they keep the helper role label.
      if (a.role === "helper") {
        employed += 1;
        byGroup.elementary = (byGroup.elementary || 0) + 1;
        byIndustry.other_services = (byIndustry.other_services || 0) + 1;
        continue;
      }
      if (!a.jobTitle) continue;
      employed += 1;
      byTitle[a.jobTitle] = (byTitle[a.jobTitle] || 0) + 1;
      byRole[a.role] = (byRole[a.role] || 0) + 1;
      byGroup[a.occupationGroup] = (byGroup[a.occupationGroup] || 0) + 1;
      byIndustry[a.industry] = (byIndustry[a.industry] || 0) + 1;
    }
    const median = (xs) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b);
      return s[Math.floor(s.length / 2)]; };
    const wageAgents = this.agents.filter((a) => a.jobTitle && a.incomeMonthly);
    const incomeByGroup = {};
    for (const a of wageAgents) (incomeByGroup[a.occupationGroup] ||= []).push(a.incomeMonthly);
    for (const k of Object.keys(incomeByGroup)) incomeByGroup[k] = median(incomeByGroup[k]);
    return { employed, byTitle, byRole, byGroup, byIndustry,
      incomeMedian: median(wageAgents.map((a) => a.incomeMonthly)), incomeByGroup };
  }

  stats() {
    const counts = {};
    for (const key of Object.keys(ACTIVITIES)) counts[key] = 0;
    const district = {};
    for (const d of DISTRICTS) district[d.id] = 0;
    let out = 0;
    let commute = 0;
    let sleep = 0;
    let homeBound = 0;
    for (const a of this.agents) {
      counts[a.activity] = (counts[a.activity] || 0) + 1;
      // Cache the district per ~1km cell on the agent: stats() runs
      // every few seconds (and for the today line) and nearestDistrict
      // scans all 18 districts per citizen.
      const cell = `${Math.round(a.lat * 100)}:${Math.round(a.lng * 100)}`;
      if (a._districtCell !== cell) {
        a._districtCell = cell;
        a._districtId = nearestDistrict(a.lat, a.lng).id;
      }
      district[a._districtId] += ["northbound", "outbound"].includes(a.activity) ? 0
        : ["sleep", "home", "chores"].includes(a.activity) ? 0.3 : 1;
      const atHome = ["sleep", "home", "chores", "shelter"].includes(a.activity)
        || ((a.activity === "meals" || a.activity === "work") && String(a.place).includes("屋企"));
      if (atHome) homeBound += 1;
      if (!atHome) out += 1;
      if (a.activity === "commute" || a.activity === "wait") commute += 1;
      if (["sleep", "home", "chores"].includes(a.activity)) sleep += 1;
    }
    const scale = this.representedScale();
    const representedCounts = {};
    for (const [k, n] of Object.entries(counts)) representedCounts[k] = Math.round(n * scale);
    return {
      counts,
      representedCounts,
      district,
      people: HK_POPULATION,
      out: Math.round(out * scale),
      atHome: Math.round(homeBound * scale),
      commute: Math.round(commute * scale),
      sleep: Math.round(sleep * scale),
      agentCount: this.agents.length,
      vehicleCount: this.vehicles.length,
      scale,
    };
  }

  findNearest(lat, lng, maxDeg = 0.008) {
    let best = null;
    let bestD = maxDeg * maxDeg;
    for (const a of this.visibleAgents()) {
      if (a.segment && (a.segment.kind === "ride" || a.segment.kind === "drive")) continue;
      const d = dist2(a, { lat, lng });
      if (d < bestD) {
        bestD = d;
        best = a;
      }
    }
    return best;
  }

  randomAgent() {
    // Spread picks across districts so repeated taps do not keep landing in the same area.
    const pool = this.agents;
    if (!pool.length) return null;
    const d = DISTRICTS[Math.floor(Math.random() * DISTRICTS.length)];
    const local = pool.filter((a) => a.districtId === d.id);
    if (local.length && Math.random() < 0.7) return local[Math.floor(Math.random() * local.length)];
    return pool[Math.floor(Math.random() * pool.length)];
  }
}

export function activityLabel(id) {
  return ACTIVITIES[id]?.label || id;
}

export function roleLabel(id) {
  return roleById(id)?.label || id;
}
