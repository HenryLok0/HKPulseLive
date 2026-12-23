/* Agent-based city simulation. Each particle is a fictional resident, not a real person. */

import {
  ACTIVITIES, AGENT_COUNT_DESKTOP, AGENT_COUNT_MOBILE, DISTRICTS, FERRY_ROUTES,
  FERRY_TERMINALS, BUS_ROUTES, MINIBUS_ROUTES, LRT_LINES, LRT_STOPS,
  HEADWAY_MINS, SPEED_KMH, TAXI_STANDS, TERMINI, VEHICLE_CAPACITY,
  HK_POPULATION,
  GIVEN_F, GIVEN_M, HOLIDAYS, JOB_SITES, POIS, ROLES, STATION_LIST, STATIONS, SURNAMES, UNIVERSITIES, WORKPLACES,
  MTR_LINES, mtrPaths,
} from "./data.js?v=20261223c";
import {
  isActivityOk, isLand, isSleepOk, safePoint, snapToSuitable,
} from "./land.js?v=20261223c";
import { distanceToRoad, routeOnRoads, snapToRoad } from "./roads.js?v=20261223c";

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
function pointAtKm(path, cum, km) {
  if (!path.length) return { lat: 0, lng: 0 };
  const total = cum[cum.length - 1];
  const d = Math.max(0, Math.min(total, km));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i += 1;
  const seg = cum[i] - cum[i - 1] || 1e-9;
  const k = (d - cum[i - 1]) / seg;
  return {
    lat: path[i - 1].lat + (path[i].lat - path[i - 1].lat) * k,
    lng: path[i - 1].lng + (path[i].lng - path[i - 1].lng) * k,
    segKm: seg,
    heading: Math.atan2(path[i].lng - path[i - 1].lng, path[i].lat - path[i - 1].lat),
  };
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
  return roleById(agent.role)?.schedule || agent.role;
}

function pickAge(rand, role) {
  const min = role.ageMin ?? 18;
  const max = role.ageMax ?? 63;
  return min + Math.floor(rand() * (max - min + 1));
}

export class PulseEngine {
  constructor(options = {}) {
    // Fresh seed per page load so every visit produces a different population.
    this.rand = mulberry32((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
    this.seed = Math.random() * Math.PI * 2;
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
    };
    this.filter = null;
    this.vehicles = [];
    this.vehicleMap = new Map();
    this.serviceVehicles = new Map();
    this.vehicleSeq = 1;
    this.quality = 1;
    this.scale = 1;
    this.planCursor = 0;
    this._intentDay = null;
    // The loading screen can defer spawning and drive spawnChunked() so the
    // progress bar paints between batches instead of freezing on one
    // long synchronous constructor call.
    if (!options.deferSpawn) this.spawn();
  }

  spawnCount() {
    const mobile = window.innerWidth < 800;
    // Low-end devices get a smaller population so animation stays smooth.
    const cores = navigator.hardwareConcurrency || 4;
    const lowPower = cores <= 4 || (navigator.deviceMemory && navigator.deviceMemory <= 4);
    let count = mobile ? AGENT_COUNT_MOBILE : AGENT_COUNT_DESKTOP;
    if (lowPower) count = Math.round(count * (mobile ? 0.6 : 0.55));
    this.scale = HK_POPULATION / count;
    return count;
  }

  createAgent(i) {
    const role = pickWeighted(this.rand, ROLES);
    const district = pickWeighted(this.rand, DISTRICTS, "pop");
    const female = this.rand() < (role.female ?? 0.51);
    const givenPool = female ? GIVEN_F : GIVEN_M;
    const hood = district.homes[Math.floor(this.rand() * district.homes.length)];
    const home = this.pickHome(hood);
    const age = pickAge(this.rand, role);
    let wealth = ["low", "mid", "high"][Math.floor(this.rand() * 3)];
    if (["finance", "civil"].includes(role.id) && this.rand() < 0.42) wealth = "high";
    if (["cleaning", "helper", "catering", "security"].includes(role.id) && this.rand() < 0.48) wealth = "low";
    const workBase = this.pickWorkplace(role, district, hood);
    // Workplaces must be on land and outside hard no-go zones, but can be in
    // commercial / industrial districts that are not suitable for homes.
    const workPos = safePoint(this.rand, workBase.lat, workBase.lng, 0.004, isActivityOk);
    const work = { name: workBase.name, lat: workPos.lat, lng: workPos.lng };
    const marital = this.pickMarital(age, role);
    // Typed place anchors near the home estate: shopping happens at the
    // mall anchor, market trips at the market anchor, exercise at the park
    // anchor -- never at a fresh random point that could be sea or hillside.
    const mallPos = this.anchorNear(hood, 0.005);
    const marketPos = this.anchorNear(hood, 0.004);
    const parkPos = this.anchorNear(hood, 0.006);
    const agent = {
      id: i + 1,
      name: `${SURNAMES[Math.floor(this.rand() * SURNAMES.length)]}${givenPool[Math.floor(this.rand() * givenPool.length)]}`,
      gender: female ? "女" : "男",
      age,
      role: role.id,
      roleLabel: role.label,
      district: district.name,
      districtId: district.id,
      homeName: hood.name,
      park: hood.park,
      market: hood.market,
      mall: hood.mall,
      mallPos,
      marketPos,
      parkPos,
      householdId: null,
      householdSize: 1,
      represents: 0,
      home,
      work: { name: work.name, lat: work.lat, lng: work.lng },
      lat: home.lat,
      lng: home.lng,
      dest: { ...home },
      activity: "home",
      nextActivity: "work",
      laterActivity: "home",
      place: hood.name,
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
      transitPref: role.schedule === "driver" ? "car"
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

  formHouseholds() {
    // Group citizens from the same estate into households that share one
    // fixed home anchor, so family members really live at the same address.
    const groups = new Map();
    for (const agent of this.agents) {
      if (agent.role === "tourist") continue;
      const key = `${agent.districtId}|${agent.homeName}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(agent);
    }
    let hid = 1;
    for (const members of groups.values()) {
      let i = 0;
      while (i < members.length) {
        const size = Math.min(members.length - i, 1 + Math.floor(this.hash(hid * 37 + i) * 4));
        const home = members[i].home;
        for (let j = i; j < i + size; j += 1) {
          members[j].home = { lat: home.lat, lng: home.lng };
          members[j].householdId = hid;
          members[j].householdSize = size;
        }
        hid += 1;
        i += size;
      }
    }
  }

  finishSpawn(replan = true) {
    this.formHouseholds();
    const byDistrict = {};
    for (const agent of this.agents) byDistrict[agent.districtId] = (byDistrict[agent.districtId] || 0) + 1;
    for (const agent of this.agents) {
      const pop = (DISTRICTS.find((d) => d.id === agent.districtId)?.pop || 300) * 1000;
      agent.represents = Math.max(400, Math.round(pop / byDistrict[agent.districtId]));
    }
    this.initVehicles();
    if (replan) this.replanAll(true);
  }

  spawn() {
    const count = this.spawnCount();
    this.agents = [];
    for (let i = 0; i < count; i += 1) this.agents.push(this.createAgent(i));
    this.finishSpawn();
  }

  // Same population as spawn(), but yields to the browser between batches
  // and reports 0..1 progress so the loading bar can reach a real 100%.
  async spawnChunked(onProgress = () => {}) {
    const count = this.spawnCount();
    this.agents = [];
    // Time-sliced batches: work for ~12 ms, then yield a frame so the
    // progress bar paints. Fast devices finish in far fewer frames than a
    // fixed batch size, slow devices still stay responsive.
    const runSliced = async (total, work, report) => {
      let i = 0;
      while (i < total) {
        const deadline = performance.now() + 12;
        while (i < total) {
          const stop = Math.min(total, i + 32);
          for (; i < stop; i += 1) work(i);
          if (performance.now() >= deadline) break;
        }
        report(i / total);
        if (i < total) {
          // Let the progress bar paint before the next slice.
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
      }
    };
    await runSliced(count, (j) => this.agents.push(this.createAgent(j)), (frac) => onProgress(frac * 0.6));
    this.finishSpawn(false);
    onProgress(0.7);
    // Initial planning is the other expensive half; slice it too so the
    // bar keeps moving instead of freezing near the end.
    await runSliced(count, (j) => this.plan(this.agents[j], true), (frac) => onProgress(0.7 + frac * 0.3));
    onProgress(1);
    return count;
  }

  pickWorkplace(role, district, hood) {
    const pick = (list) => list[Math.floor(this.rand() * list.length)];
    if (role.work === "primary") return pick(district.primary);
    if (role.work === "secondary") return pick(district.secondary);
    if (role.work === "university") return pick(UNIVERSITIES);
    if (role.work === "school") return pick([...district.primary, ...district.secondary]);
    if (role.work === "home") return { name: hood.name, lat: hood.lat, lng: hood.lng };
    if (role.work === "hotel") return POIS.tst;
    return pick(JOB_SITES[role.work] || WORKPLACES);
  }

  setWorld(partial) {
    this.world = { ...this.world, ...partial };
    this._worldVersion = (this._worldVersion || 0) + 1;
  }

  planSlot(agent) {
    const mins = hourFloat(this.simTime) * 60;
    return Math.floor((mins + (agent.planPhase || 0)) / 15)
      + Math.floor(this.simTime.getTime() / 86400000) * 96;
  }

  setSpeed(speed) {
    this.speed = speed;
  }

  tick(dtSec) {
    if (this.paused) return;
    const step = dtSec * this.speed;
    this.simTime = new Date(this.simTime.getTime() + step * 1000);
    const n = this.agents.length;
    if (this.speed >= 600) {
      // Large clock jumps cannot be walked in real time, so snap everyone
      // to the new slot; vehicles keep running their services.
      this.updateVehicles(Math.min(step, 3600));
      for (const agent of this.agents) {
        if (agent._planSlot !== this.planSlot(agent) || agent._planWorld !== (this._worldVersion || 0)) this.plan(agent, true);
        this.recordHistory(agent);
      }
      return;
    }
    this._frame = (this._frame || 0) + 1;
    this.updateVehicles(step);
    const budget = this.speed > 20 ? n : Math.min(n, 90);
    let planned = 0;
    for (let i = 0; i < n; i += 1) {
      const agent = this.agents[(this.planCursor + i) % n];
      if ((agent._planSlot !== this.planSlot(agent) || agent._planWorld !== (this._worldVersion || 0)) && planned < budget) {
        this.plan(agent, false);
        planned += 1;
      }
      this.move(agent, step);
      // Trail history does not need every frame for every citizen.
      if ((agent.id + this._frame) % 24 === 0) this.recordHistory(agent);
    }
    this.planCursor = (this.planCursor + Math.max(planned, 32)) % n;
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
      const intent = this.intentFor(agent, when);
      const activity = intent.arriveActivity || intent.activity;
      const place = intent.arriveActivity ? intent.arrivePlace : intent.place;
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
    return `${ymd(t)}-${slot}-${this.world.typhoon}-${this.world.rainstorm}-${fun}-${this.world.liveEvent?.id || ""}-${this.world.holiday}-${this.world.mtrDelay}-${this.world.jam}-${lines}`;
  }

  settledIntent(agent, intent) {
    if (intent.arriveActivity) {
      return { activity: intent.arriveActivity, place: intent.arrivePlace };
    }
    if (intent.activity !== "commute" && intent.activity !== "wait") {
      return { activity: intent.activity, place: intent.place };
    }
    const place = String(intent.place);
    if (place.includes("返學")) return { activity: "school", place: agent.work.name };
    if (place.includes("返工") || place.includes("返夜")) return { activity: "work", place: agent.work.name };
    if (place.includes("返屋企") || place.includes("放工") || place.includes("放學") || place.includes("放夜")) {
      return { activity: "home", place: this.homeLabel(agent) };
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
    const intent = this.onLand(this.intentFor(agent, this.simTime), agent);
    const settled = this.settledIntent(agent, intent);
    // Home-makers / helpers / retirees spend part of the day on chores and
    // care work at home instead of generic "at home".
    const hour = hourFloat(this.simTime);
    if (settled.activity === "home" && ["helper", "home", "retiree"].includes(agent.role)
      && hour >= 8 && hour < 19.5 && this.dayHash(agent, 913) < 0.45) {
      settled.activity = "chores";
    }
    agent.dest = { lat: intent.lat, lng: intent.lng };
    const nativeTrip = intent.activity === "commute" || intent.activity === "wait";
    const destPoint = nativeTrip ? { lat: intent.lat, lng: intent.lng } : agent.dest;
    const far = kmBetween(agent, destPoint) > 0.25;
    const traveling = nativeTrip || far;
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
      const atHome = ["sleep", "home", "chores", "shelter"].includes(settled.activity)
        || (settled.activity === "meals" && settled.place === this.homeLabel(agent))
        || (settled.activity === "work" && settled.place === this.homeLabel(agent));
      const anchor = atHome && agent.role !== "tourist" ? agent.home : destPoint;
      const off = this.anchorOffset(agent);
      const predicate = atHome ? this.sleepPredicate(agent) : isActivityOk;
      const placed = predicate(anchor.lat + off.lat, anchor.lng + off.lng)
        ? { lat: anchor.lat + off.lat, lng: anchor.lng + off.lng }
        : snapToSuitable(anchor.lat, anchor.lng, predicate);
      agent.lat = placed.lat;
      agent.lng = placed.lng;
      agent.dest = { lat: anchor.lat, lng: anchor.lng };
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
      const segments = this.buildTripSegments(agent, origin, destPoint);
      agent.tripKey = tripKey;
      agent.arriveActivity = settled.activity;
      agent.arrivePlace = settled.place;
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
    agent.placeType = this.inferPlaceType(agent, settled);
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
    const r = 0.00012 + this.hash(agent.id + 734) * 0.00022;
    return { lat: Math.sin(a) * r, lng: Math.cos(a) * r };
  }

  tripOrigin(agent, settled, destPoint) {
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
    if (settled.activity === "school") return "school";
    if (settled.activity === "work") return "work";
    if (settled.activity === "hospital") return "hospital";
    return "venue";
  }

  subActivityFor(agent, settled) {
    const h = hourFloat(this.simTime);
    const roll = this.dayHash(agent, 921 + Math.floor(h / 3));
    const pick = (list) => list[Math.floor(roll * list.length) % list.length];
    if (agent.segment.kind === "wait") return "等車";
    if (agent.segment.kind === "ride" || agent.segment.kind === "drive") return "乘車中";
    if (agent.segment.kind === "walkToStop" || agent.segment.kind === "walkToDest" || agent.segment.kind === "walk") return "步行中";
    switch (settled.activity) {
      case "sleep": return h >= 12 && h < 17 ? "瞓晏覺" : "瞓覺";
      case "home":
        if (agent.role === "primary" || agent.role === "secondary") return pick(["做功課", "溫書", "打機", "睇電視"]);
        return pick(["睇電視", "碌手機", "沖涼", "瞓晏覺", "睇書", "聽音樂", "休息"]);
      case "chores":
        return agent.hasKids ? pick(["照顧小朋友", "清潔", "洗衫", "整理屋企"])
          : pick(["清潔", "洗衫", "照顧長者", "整理屋企", "準備食材"]);
      case "meals":
        return settled.place === this.homeLabel(agent)
          ? pick(["煮飯", "食住家飯", "煲湯", "煮麵"])
          : pick(["食茶餐廳", "飲茶", "食飯盒", "食快餐"]);
      case "work":
        return settled.place === this.homeLabel(agent) ? "在家工作" : "工作";
      case "shop":
        return this.world.typhoon >= 8 ? "買物資" : pick(["買餸", "購物", "辦事", "買日用品"]);
      case "outing":
        if (/機場/.test(String(settled.place))) return "機場出入境";
        if (/羅湖|落馬洲|深圳灣|口岸|過關/.test(String(settled.place))) return "過關";
        return pick(["睇活動", "出遊", "聚會"]);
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
    const rest = isRestDay(date, this.world);
    const w = this.world;
    const home = { ...agent.home, place: this.homeLabel(agent), activity: h < 6.5 || h >= 23.2 ? "sleep" : "home" };

    if (w.typhoon >= 8 || w.rainstorm >= 3) {
      if (scheduleOf(agent) === "driver" && w.typhoon < 10) {
        return this.spot(agent.work, "shelter", agent.work.name);
      }
      if (h > 7 && h < 11 && w.typhoon === 8 && this.dayHash(agent, 51) < 0.08) {
        return this.spot(this.nudge(agent, POIS.supermarket.lat, POIS.supermarket.lng, 0.03, 51), "shop", "超市 / 街市");
      }
      return { ...home, activity: h < 7 || h > 22 ? "sleep" : "shelter", place: `${agent.homeName}室內` };
    }

    const base = this.roleIntent(agent, h, rest, w);
    return this.maybeFamily(agent, h, rest)
      || this.maybeEvent(agent, h, rest, base)
      || this.maybeErrand(agent, h, rest, base)
      || base;
  }

  maybeErrand(agent, h, rest, base) {
    // Small daily errands add variety, but only replace idle time at home.
    if (!base || !["home", "chores", "meals", "leisure", "shop", "exercise"].includes(base.activity)) return null;
    const homeLike = ["retiree", "home", "helper"].includes(agent.role);
    const roll = this.dayHash(agent, 61);
    const mall = () => this.nudge(agent, agent.home.lat, agent.home.lng, 0.014, 82);
    if (homeLike && roll < 0.22 && h >= 7.6 && h < 9.6 && !rest) {
      return this.spot(mall(), "meals", `${agent.homeName}茶樓`);
    }
    if (homeLike && roll >= 0.22 && roll < 0.34 && h >= 10 && h < 12) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.016, 83), "shop", `${agent.homeName}街市`);
    }
    if (roll >= 0.34 && roll < 0.42 && h >= 9.4 && h < 11.6) {
      return this.spot(mall(), "shop", `${agent.homeName}便利店`);
    }
    if (roll >= 0.42 && roll < 0.48 && h >= 14 && h < 16.4) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.02, 84), "hospital", `${agent.homeName}診所`);
    }
    if (roll >= 0.48 && roll < 0.56 && h >= 15 && h < 17.2) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.018, 85), "leisure", `${agent.homeName}社區中心`);
    }
    if (roll >= 0.56 && roll < 0.63 && h >= 19.4 && h < 21.6) {
      return this.spot(agent.mallPos, "shop", agent.mall);
    }
    if (roll >= 0.63 && roll < 0.69 && h >= 16.4 && h < 18.2) {
      return this.spot(agent.parkPos, "exercise", agent.park);
    }
    if (roll >= 0.69 && roll < 0.74 && h >= 20 && h < 22.2 && agent.hobby === "sport") {
      return this.spot(agent.parkPos, "exercise", agent.park);
    }
    return null;
  }

  withTravel(agent, date, dest) {
    // Distant hops (nightlife, tourist sights, night class) need a travel window.
    if (!dest || dest.activity === "commute" || dest.activity === "wait") return dest;
    let prev = dest;
    let start = date;
    let changed = false;
    for (let mins = 15; mins <= 180; mins += 15) {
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
    return trip;
  }

  maybeFamily(agent, h, rest) {
    if (rest || !agent.hasKids || h < 15.45 || h >= 16.8) return null;
    const school = this.nudge(agent, agent.home.lat, agent.home.lng, 0.008, 71);
    if (h < 16.15) return this.commuteSpot(agent, school, "接小朋友放學");
    return this.commuteSpot(agent, agent.home, "接完放學返屋企");
  }

  roleIntent(agent, h, rest, w) {
    const schedule = scheduleOf(agent);
    if (schedule === "tourist") return this.touristIntent(agent, h, rest);
    if (schedule === "night") return this.nightIntent(agent, h, rest);
    if (schedule === "retiree") return this.retireeIntent(agent, h, rest, w);
    if (schedule === "student") return this.studentIntent(agent, h, rest, w);
    if (schedule === "home") return this.homeIntent(agent, h, rest, w);
    return this.workerIntent(agent, h, rest, w);
  }

  maybeEvent(agent, h, rest, base) {
    if (base.activity === "sleep" || base.activity === "shelter") return null;
    const w = this.world;
    if (w.liveEvent && this.inLiveEventHours(w.liveEvent, h) && this.hash(agent.id + 21) < this.liveEventShare(w.liveEvent)) {
      return this.spot(this.nudge(agent, w.liveEvent.lat, w.liveEvent.lng, 0.008, 52), "outing", w.liveEvent.title);
    }
    const funEvents = w.funEvents?.length ? w.funEvents : (w.funEvent ? [w.funEvent] : []);
    const crowdShare = 0.008 * ((w.concertCrowd || 50000) / 50000);
    if (funEvents.includes("kaiTak") && h >= 18 && h <= 23 && this.hash(agent.id) < crowdShare) {
      return this.spot(this.nudge(agent, POIS.kaiTak.lat, POIS.kaiTak.lng, 0.01, 53), "outing", "啟德演唱會");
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
    const text = `${event.title || ""} ${event.venue || ""}`;
    if (/班|工作坊|訓練|研習|課程/.test(text)) return h >= 10 && h <= 21;
    if (/展覽|展/.test(text)) return h >= 11 && h <= 20;
    return h >= 18 && h <= 23;
  }

  liveEventShare(event) {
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
    const wake = 6.7 + agent.wakeBias * 0.6 + this.dayOffset(agent, 11, 0.45);
    if (h < wake) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    const depart = Math.max(wake + 0.35, 7.4 + this.dayOffset(agent, 12, 0.55));
    if (h < depart) return this.spot(agent.home, "home", this.homeLabel(agent));
    if (rest) {
      const lieIn = 8.4 + agent.wakeBias * 0.7 + this.dayOffset(agent, 13, 0.8);
      if (h < lieIn + 0.8) return this.spot(agent.home, h < lieIn ? "sleep" : "home", this.homeLabel(agent));
      return this.afterWorkIntent(agent, h, w);
    }
    // Rare day types: a few people work from home, call in sick, leave
    // early, or stay late, instead of everyone following the same script.
    const dayType = this.dayHash(agent, 777);
    if (dayType < 0.03) {
      // Working from home today.
      if (h < 12.3 + this.dayOffset(agent, 14, 0.4)) return this.spot(agent.home, "work", this.homeLabel(agent));
      if (h < 13.4) return this.spot(agent.home, "meals", this.homeLabel(agent));
      if (h < 17.6 + this.dayOffset(agent, 1, 0.7)) return this.spot(agent.home, "work", this.homeLabel(agent));
      return this.afterWorkIntent(agent, h, w);
    }
    if (dayType < 0.045) {
      // Sick day: mostly resting at home.
      return this.spot(agent.home, h < 10.5 || h >= 22 ? "sleep" : "home", this.homeLabel(agent));
    }
    let leave = 18.0 + this.dayOffset(agent, 1, 1.05);
    if (dayType < 0.075) leave += 1.3; // overtime
    else if (dayType < 0.095) leave -= 1.8; // half day / early finish
    const toWork = this.commuteHours(agent, agent.home, agent.work);
    const toHome = this.commuteHours(agent, agent.work, agent.home);
    if (h < depart + toWork) return this.commuteSpot(agent, agent.work, "返工途中");
    const lunchStart = 12.3 + this.dayOffset(agent, 14, 0.45);
    const lunchEnd = lunchStart + 0.95 + this.dayOffset(agent, 15, 0.35);
    if (h < lunchStart) return this.spot(agent.work, "work", agent.work.name);
    if (h < lunchEnd) {
      const lunch = this.nudge(agent, agent.work.lat, agent.work.lng, 0.008, 56);
      return this.spot(lunch, "meals", `${agent.work.name}附近`);
    }
    if (h < leave) return this.spot(agent.work, "work", agent.work.name);
    if (h < leave + toHome) return this.commuteSpot(agent, agent.home, "放工途中");
    if (h >= 23.4 + this.dayOffset(agent, 16, 0.6)) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    return this.afterWorkIntent(agent, h, w);
  }

  retailIntent(agent, h, rest, w) {
    const wake = 6.8 + agent.wakeBias * 0.6 + this.dayOffset(agent, 21, 0.45);
    if (h < wake) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    if (h < wake + 0.7) return this.spot(agent.home, "home", this.homeLabel(agent));
    const shift = this.dayHash(agent, 4);
    const start = (shift < 0.42 ? 8.0 : shift < 0.74 ? 11.0 : 14.5) + this.dayOffset(agent, 22, 0.35);
    const end = (shift < 0.42 ? 17.3 : shift < 0.74 ? 19.6 : 22.2) + this.dayOffset(agent, 23, 0.45);
    const toWork = this.commuteHours(agent, agent.home, agent.work);
    const toHome = this.commuteHours(agent, agent.work, agent.home);
    if (rest && shift < 0.22) {
      if (h < 10) return this.spot(agent.home, h < 8.6 ? "sleep" : "home", this.homeLabel(agent));
      return this.afterWorkIntent(agent, h, w);
    }
    if (h < start) return this.spot(agent.home, "home", this.homeLabel(agent));
    if (h < start + toWork) return this.commuteSpot(agent, agent.work, "返工途中");
    if (h < end) return this.spot(agent.work, "work", agent.work.name);
    if (h < end + toHome) return this.commuteSpot(agent, agent.home, "放工途中");
    if (h >= 23.6 + this.dayOffset(agent, 24, 0.5)) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    return this.afterWorkIntent(agent, h, w);
  }

  driverIntent(agent, h, rest, w) {
    const wake = 6.2 + agent.wakeBias * 0.5 + this.dayOffset(agent, 31, 0.4);
    if (h < wake) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    const depart = Math.max(wake + 0.3, 6.8 + this.dayOffset(agent, 32, 0.4));
    if (h < depart) return this.spot(agent.home, "home", this.homeLabel(agent));
    const end = 18.3 + this.dayOffset(agent, 6, 1.0);
    const toWork = this.commuteHours(agent, agent.home, agent.work);
    const toHome = this.commuteHours(agent, agent.work, agent.home);
    if (rest && this.hash(agent.id + 8) < 0.45) {
      if (h < 9.5) return this.spot(agent.home, h < 8 ? "sleep" : "home", this.homeLabel(agent));
      return this.afterWorkIntent(agent, h, w);
    }
    if (h < depart + toWork) return this.commuteSpot(agent, agent.work, "返工途中");
    const lunchStart = 12.2 + this.dayOffset(agent, 33, 0.45);
    if (h < lunchStart) return this.spot(agent.work, "work", agent.work.name);
    if (h < lunchStart + 0.9 + this.dayOffset(agent, 34, 0.3)) return this.spot(agent.work, "meals", `${agent.work.name}附近`);
    if (h < end) return this.spot(agent.work, "work", agent.work.name);
    if (h < end + toHome) return this.commuteSpot(agent, agent.home, "放工途中");
    if (h >= 23.1 + this.dayOffset(agent, 35, 0.55)) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    return this.afterWorkIntent(agent, h, w);
  }

  afterWorkIntent(agent, h, w) {
    const indoorBias = w.cold || w.hot || w.rainstorm >= 1 || w.rainMax >= 10;
    if (h >= 21.2 && h < 23.2 && this.dayHash(agent, 9) < 0.14) {
      return this.spot(this.nudge(agent, POIS.lkf.lat, POIS.lkf.lng, 0.01, 61), "nightlife", "蘭桂坊 / 酒吧區");
    }
    if (h < 22.05) {
      let roll = this.dayHash(agent, 5);
      // A livelier district-day pulls more people out in the evening.
      roll = Math.max(0.05, Math.min(0.95, roll - this.cityMood(agent) * 0.06));
      if (agent.personality === "homebody" || agent.energy < 35) roll = Math.min(0.92, roll + 0.12);
      if (agent.personality === "outgoing") roll = Math.max(0.08, roll - 0.08);
      if (agent.hobby === "game") roll = Math.min(0.94, roll + 0.08);
      if (agent.hobby === "sport" && !indoorBias) roll = Math.max(0.08, roll - 0.06);
      if (agent.wealth === "high") roll = Math.max(0.08, roll - 0.04);
      if (h < 18.7 && roll < 0.78) return this.spot(agent.home, "home", this.homeLabel(agent));
      // Dinner is staggered 18:00-20:00, and about 60% eat at home.
      const dinnerOut = this.dayHash(agent, 12);
      if (roll < 0.66) {
        const dinnerStart = 19.0 + this.dayOffset(agent, 8, 0.95);
        const dinnerEnd = dinnerStart + 0.65 + this.dayOffset(agent, 18, 0.25);
        if (h < dinnerStart) return this.spot(agent.home, "home", this.homeLabel(agent));
        if (h < dinnerEnd) {
          if (dinnerOut < 0.6) return this.spot(agent.home, "meals", this.homeLabel(agent));
          const spot = dinnerOut < 0.84 ? agent.mall : agent.market;
          return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 91), "meals", `${spot}附近`);
        }
        return this.spot(agent.home, "home", this.homeLabel(agent));
      }
      if (h >= 19.0 && h < 21.45 && roll < 0.685) {
        return this.spot(agent.parkPos, "exercise", agent.park);
      }
      if (indoorBias) {
        if (roll < 0.92) return this.spot(agent.mallPos, "shop", agent.mall);
        return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.01, 59), "meals", `${agent.mall}附近`);
      }
      if (roll < 0.84) {
        return this.spot(agent.mallPos, "shop", agent.mall);
      }
      const fun = roll < 0.94 ? POIS.mongKok : POIS.cwb;
      return this.spot(this.nudge(agent, fun.lat, fun.lng, 0.012, 60), this.hash(agent.id + 3) < 0.5 ? "meals" : "leisure", fun.name);
    }
    return this.spot(agent.home, h >= 23.0 ? "sleep" : "home", this.homeLabel(agent));
  }

  studentIntent(agent, h, rest, w) {
    const wake = 7.0 + agent.wakeBias * 0.5 + this.dayOffset(agent, 41, 0.4);
    const bed = (agent.age <= 10 ? 20.35 : agent.age <= 13 ? 21.4 : 22.6) + this.dayOffset(agent, 42, 0.5);
    if (h < wake || h >= bed) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    const toSchool = this.commuteHours(agent, agent.home, agent.work);
    const toHome = this.commuteHours(agent, agent.work, agent.home);
    const depart = Math.max(wake + 0.15, 7.15 + this.dayOffset(agent, 43, 0.35));
    const dismissal = 15.8 + this.dayOffset(agent, 44, 0.4);
    if (!rest && w.typhoon < 8 && h < depart + toSchool) return this.commuteSpot(agent, agent.work, "返學途中");
    if (!rest && w.typhoon < 3 && h < dismissal) return this.spot(agent.work, "school", agent.work.name);
    if (!rest && h < dismissal + toHome) return this.commuteSpot(agent, agent.home, "放學途中");
    if (!rest && h >= 17.4 && h < 21.3 && this.hash(agent.id + 11) < 0.028) {
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 62), "school", `${agent.homeName}補習社`);
    }
    if (!rest && agent.age >= 18 && h >= 18.6 && h < 21.6 && this.hash(agent.id + 12) < 0.07) {
      return this.spot(agent.work, "school", `${agent.work.name}夜堂`);
    }
    if (h >= 18.8 && h < 21.0 && this.hash(agent.id + 17) < 0.035) {
      return this.spot(agent.parkPos, "exercise", agent.park);
    }
    if (h < 20.5) {
      // Secondary students often go out again after dinner; younger ones stay home.
      if (rest) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.01, 64), "leisure", this.homeLabel(agent));
      if (agent.age >= 12 && h >= 18.2 && this.dayHash(agent, 14) < 0.32) {
        const roll = this.dayHash(agent, 15);
        if (roll < 0.28) return this.spot(agent.parkPos, "exercise", agent.park);
        if (roll < 0.62) return this.spot(agent.mallPos, "shop", agent.mall);
        return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 94), "meals", `${agent.homeName}附近`);
      }
      return this.spot(agent.home, "home", this.homeLabel(agent));
    }
    return this.spot(agent.home, "home", this.homeLabel(agent));
  }

  retireeIntent(agent, h, rest, w) {
    const bed = 21.65 + this.dayOffset(agent, 13, 0.75);
    const wake = 6.2 + agent.wakeBias * 0.6 + this.dayOffset(agent, 51, 0.5);
    if (h < wake || h >= bed) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    if (h < 8.5 + this.dayOffset(agent, 52, 0.5)) return this.spot(agent.parkPos, "exercise", agent.park);
    if (h < 11.5 + this.dayOffset(agent, 53, 0.45)) {
      // Morning is split between dim sum, the wet market, and staying in.
      const roll = this.dayHash(agent, 21);
      if (roll < 0.34) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.014, 101), "meals", `${agent.homeName}茶樓`);
      if (roll < 0.62) return this.spot(agent.marketPos, "shop", agent.market);
      if (roll < 0.8) return this.spot(agent.mallPos, "leisure", agent.mall);
      return this.spot(agent.home, "home", this.homeLabel(agent));
    }
    if (h < 13.4) return this.spot(agent.home, "meals", this.homeLabel(agent));
    if (h < 15.1 && this.hash(agent.id + 14) < 0.38) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    if (h < 18) {
      // Afternoon is a mix of resting at home, tea, park, and mall time.
      const roll = this.dayHash(agent, 23);
      if (w.hot || w.cold || roll < 0.34) return this.spot(agent.home, "home", this.homeLabel(agent));
      if (roll < 0.56) return this.spot(agent.mallPos, "leisure", agent.mall);
      if (roll < 0.74) return this.spot(agent.parkPos, "exercise", agent.park);
      if (roll < 0.88) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 107), "meals", `${agent.homeName}附近`);
      return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 67), "leisure", agent.homeName);
    }
    if (h < 19.5 && this.hash(agent.id + 19) < 0.34) return this.spot(agent.home, "meals", this.homeLabel(agent));
    // Retirees in HK commonly walk the park, sit in the mall, or meet neighbours after dinner.
    if (h >= 18.4 && h < 21.15) {
      const roll = this.dayHash(agent, 17);
      if (roll < 0.12) return this.spot(agent.parkPos, "exercise", agent.park);
      if (roll < 0.4) return this.spot(agent.mallPos, "leisure", agent.mall);
      if (roll < 0.6) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.012, 96), "meals", `${agent.homeName}附近`);
      if (roll < 0.76) return this.spot(agent.marketPos, "shop", agent.market);
      return this.spot(agent.home, "home", this.homeLabel(agent));
    }
    return this.spot(agent.home, "home", this.homeLabel(agent));
  }

  homeIntent(agent, h, rest) {
    const wake = 6.5 + agent.wakeBias * 0.6 + this.dayOffset(agent, 61, 0.5);
    if (h < wake || h >= 22.8 + this.dayOffset(agent, 62, 0.6)) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    if (h >= 13.2 && h < 14.8 && this.hash(agent.id + 15) < 0.16) {
      return this.spot(agent.home, "sleep", this.homeLabel(agent));
    }
    if (h < 8.2) return this.spot(agent.home, "home", this.homeLabel(agent));
    if (h < 11) {
      // Home-makers also split the morning: market run, breakfast out, or chores at home.
      const roll = this.dayHash(agent, 22);
      if (roll < 0.38) return this.spot(agent.marketPos, "shop", agent.market);
      if (roll < 0.6) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.014, 103), "meals", `${agent.homeName}茶餐廳`);
      if (roll < 0.78) return this.spot(agent.parkPos, "exercise", agent.park);
      return this.spot(agent.home, "home", this.homeLabel(agent));
    }
    if (h < 15.5) {
      // Chores, errands, or a quiet break at home during the afternoon.
      const roll = this.dayHash(agent, 24);
      if (roll < 0.42) return this.spot(agent.home, "home", this.homeLabel(agent));
      if (roll < 0.64) return this.spot(agent.marketPos, "shop", agent.market);
      if (roll < 0.8) return this.spot(agent.parkPos, "exercise", agent.park);
      return this.spot(agent.mallPos, "leisure", agent.mall);
    }
    if (!rest && h < 17.5) return this.spot(this.nudge(agent, agent.work.lat, agent.work.lng, 0.02, 70), "wait", `${agent.work.name}附近`);
    if (h < 21.35 && this.hash(agent.id + 16) < 0.28) {
      return this.spot(agent.marketPos, "shop", agent.market);
    }
    if (h >= 18.2 && h < 21.55) {
      const roll = this.dayHash(agent, 18);
      if (roll < 0.5) return this.spot(agent.home, "meals", this.homeLabel(agent));
      if (roll < 0.68) return this.spot(this.nudge(agent, agent.home.lat, agent.home.lng, 0.014, 98), "meals", `${agent.homeName}附近`);
      if (roll < 0.78) return this.spot(agent.parkPos, "exercise", agent.park);
      if (roll < 0.92) return this.spot(agent.mallPos, "leisure", agent.mall);
    }
    return this.spot(agent.home, "home", this.homeLabel(agent));
  }

  nightIntent(agent, h) {
    const wake = 18.55 + agent.wakeBias * 0.4 + this.dayOffset(agent, 18, 0.55);
    const toWork = this.commuteHours(agent, agent.home, agent.work);
    const toHome = this.commuteHours(agent, agent.work, agent.home);
    if (h >= 6.3 + toHome && h < wake) return this.spot(agent.home, "sleep", this.homeLabel(agent));
    if (h >= wake && h < wake + toWork) return this.commuteSpot(agent, agent.work, "返夜途中");
    if (h >= wake + toWork || h < 6.3) return this.spot(agent.work, "work", agent.work.name);
    return this.commuteSpot(agent, agent.home, "放夜途中");
  }

  touristIntent(agent, h) {
    const wake = 8.2 + agent.wakeBias * 0.7 + this.dayOffset(agent, 71, 0.7);
    if (h < wake || h >= 22.8 + this.dayOffset(agent, 72, 0.8)) return this.spot(POIS.tst, "sleep", "尖沙咀酒店");
    if (h < wake + 0.9) return this.spot(POIS.tst, "home", "尖沙咀酒店");
    const sights = [POIS.peak, POIS.disney, POIS.oceanPark, POIS.cwb, POIS.westK, POIS.tst, POIS.mongKok];
    const meals = [POIS.tst, POIS.cwb, POIS.mongKok, POIS.westK];
    const morning = sights[Math.floor(this.dayHash(agent, 31) * sights.length)];
    const afternoon = sights[Math.floor(this.dayHash(agent, 32) * sights.length)];
    const dinner = meals[Math.floor(this.dayHash(agent, 33) * meals.length)];
    const nightSpots = [POIS.tst, POIS.cwb, POIS.westK, POIS.mongKok, POIS.peak];
    const night = nightSpots[Math.floor(this.dayHash(agent, 34) * nightSpots.length)];
    if (h < 12.3) return this.spot(this.nudge(agent, morning.lat, morning.lng, 0.01, 72), "leisure", morning.name);
    if (h < 13.7) return this.spot(this.nudge(agent, morning.lat, morning.lng, 0.008, 73), "meals", `${morning.name}附近`);
    if (h < 17.8) return this.spot(this.nudge(agent, afternoon.lat, afternoon.lng, 0.01, 74), "leisure", afternoon.name);
    if (h < 21.55) return this.spot(this.nudge(agent, dinner.lat, dinner.lng, 0.01, 75), "meals", dinner.name);
    return this.spot(this.nudge(agent, night.lat, night.lng, 0.01, 76), "leisure", night.name);
  }

  commuteSpot(agent, dest, place) {
    const delayed = this.world.mtrDelay || this.world.jam || this.world.rainstorm >= 2;
    // Some riders are always waiting at stops, even without a delay event.
    const waiting = this.hash(agent.id + 23) < (delayed ? 0.35 : 0.12);
    return {
      lat: dest.lat,
      lng: dest.lng,
      activity: waiting ? "wait" : "commute",
      place,
    };
  }

  // Congestion factor by time of day, direction and live events. Road
  // modes slow in the peaks; rail only slows on a real delay.
  congestionFactor(mode, from, to) {
    const minuteKey = Math.floor(this.simTime.getTime() / 60000);
    if (this._congestionMinute !== minuteKey) {
      this._congestionMinute = minuteKey;
      this._congestionCache = new Map();
    }
    const inbound = from && to
      ? (Math.hypot(to.lat - 22.285, to.lng - 114.165) < Math.hypot(from.lat - 22.285, from.lng - 114.165) ? 1 : 0)
      : 2;
    const cacheKey = `${mode}|${inbound}|${this.world.jam}|${this.world.rainstorm}|${this.world.mtrDelay}`;
    if (this._congestionCache.has(cacheKey)) return this._congestionCache.get(cacheKey);
    const result = this.computeCongestion(mode, inbound);
    this._congestionCache.set(cacheKey, result);
    return result;
  }

  computeCongestion(mode, inbound) {
    const h = hourFloat(this.simTime);
    const peak = (h >= 7.3 && h < 9.6) || (h >= 17 && h < 19.6);
    let f = 1;
    if (["car", "taxi", "bus", "minibus", "goods"].includes(mode)) {
      if (peak) f *= 0.62;
      else if (h >= 10 && h < 16) f *= 0.85;
      // Inbound in the morning / outbound in the evening is slower.
      if (inbound !== 2 && ((h < 12 && inbound === 1) || (h >= 16 && inbound === 0))) f *= 0.88;
      if (this.world.jam) f *= 0.6;
      if (this.world.rainstorm >= 2) f *= 0.82;
      else if (this.world.rainstorm >= 1) f *= 0.92;
    }
    if ((mode === "mtr" || mode === "lrt") && this.world.mtrDelay) f *= 0.5;
    if (mode === "walk" && this.world.rainstorm >= 1) f *= 0.9;
    return f;
  }

  // Cruise speed in km/h for a mode, from the same table used on the map.
  cruiseKmh(mode, agent) {
    const vary = agent ? 0.9 + this.hash(agent.id + 811) * 0.2 : 1;
    switch (mode) {
      case "walk": return agent ? agent.walkKmh : 4.6;
      case "car": return 34 * vary;
      case "taxi": return 34 * vary;
      case "goods": return 30 * vary;
      case "bus": return 28 * vary;
      case "minibus": return 36 * vary;
      case "mtr": return 72;
      case "lrt": return 30;
      case "ferry": return 22;
      default: return 25;
    }
  }

  // Average door-to-door speed including dwell/access, for duration maths.
  avgKmh(mode, agent, from, to) {
    const cruise = this.cruiseKmh(mode, agent) * this.congestionFactor(mode, from, to);
    const dwellFactor = { bus: 0.72, minibus: 0.8, mtr: 0.62, lrt: 0.75, ferry: 0.9 }[mode] || 1;
    return Math.max(3, cruise * dwellFactor);
  }

  travelMinutes(agent, from, to) {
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
      const intent = this.intentFor(agent, when);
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
      const intent = this.intentFor(agent, when);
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
      targetPoint: fields.targetPoint || null,
      targetName: fields.targetName || "",
    };
    this.syncVehiclePosition(vehicle);
    this.vehicles.push(vehicle);
    this.vehicleMap.set(vehicle.id, vehicle);
    if (vehicle.serviceKey) {
      if (!this.serviceVehicles.has(vehicle.serviceKey)) this.serviceVehicles.set(vehicle.serviceKey, new Set());
      this.serviceVehicles.get(vehicle.serviceKey).add(vehicle);
    }
    return vehicle;
  }

  syncVehiclePosition(vehicle) {
    const pt = pointAtKm(vehicle.path, vehicle.cum, vehicle.distKm);
    vehicle.lat = pt.lat;
    vehicle.lng = pt.lng;
    vehicle.heading = pt.heading || 0;
    vehicle.segKm = pt.segKm || 0;
    const next = vehicle.stops.find((st) => st.distKm > vehicle.distKm + 0.02);
    vehicle.nextStopName = vehicle.atStop ? vehicle.atStop.name : (next ? next.name : vehicle.destName);
    vehicle.etaMins = vehicle.speedKmh > 1 && next
      ? Math.max(1, Math.round(((next.distKm - vehicle.distKm) / vehicle.speedKmh) * 60))
      : null;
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

  initVehicles() {
    if (this.vehicles.length) return;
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
        routeLabel: `${route.operator} ${route.id}`,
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
        occupantCount: 1 + (agent.hasKids && String(agent.place).includes("接") ? 1 : 0),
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

  updateVehicles(dtSim) {
    if (!this.vehicles.length || dtSim <= 0) return;
    // Sub-step so dwell/stop logic stays correct at high time acceleration.
    let remaining = dtSim;
    while (remaining > 0) {
      const step = Math.min(remaining, 30);
      remaining -= step;
      for (const vehicle of [...this.vehicles]) this.advanceVehicle(vehicle, step);
    }
    // Riders' positions are exactly their vehicle's position.
    for (const vehicle of this.vehicles) {
      for (const id of vehicle.passengers) {
        const agent = this.agents[id - 1];
        if (!agent || agent.id !== id) continue;
        agent.lat = vehicle.lat;
        agent.lng = vehicle.lng;
        agent.currentKmh = vehicle.speedKmh;
        agent.heading = vehicle.heading;
      }
    }
  }

  advanceVehicle(vehicle, dtSim) {
    if (vehicle.dwellLeft > 0) {
      vehicle.dwellLeft -= dtSim;
      vehicle.speedKmh = 0;
      if (vehicle.dwellLeft <= 0) {
        vehicle.atStop = null;
        if (vehicle.state === "terminus") this.flipService(vehicle);
      }
      this.syncVehiclePosition(vehicle);
      return;
    }
    const from = { lat: vehicle.lat, lng: vehicle.lng };
    const to = vehicle.path[vehicle.path.length - 1];
    let target = vehicle.cruiseKmh * this.congestionFactor(vehicle.kind, from, to);
    // Expressway-length straight segments allow the higher road limit;
    // short urban segments cap speed like a city street.
    if (["car", "taxi", "goods", "bus", "minibus"].includes(vehicle.kind)) {
      const limit = vehicle.segKm > 1.5 ? 100 : vehicle.segKm > 0.8 ? 80 : vehicle.segKm > 0.45 ? 70 : 50;
      target = Math.min(Math.max(target, limit * 0.55 * this.congestionFactor(vehicle.kind, from, to)), limit);
      if (vehicle.kind === "bus") target = Math.min(target, 70);
      if (vehicle.kind === "minibus") target = Math.min(target, 80);
    }
    if ((vehicle.kind === "mtr" || vehicle.kind === "lrt") && this.world.mtrDelay) {
      vehicle.delayMins = this.world.mtrDelayMins || 12;
    } else if (vehicle.kind === "mtr" || vehicle.kind === "lrt") {
      vehicle.delayMins = 0;
    }
    // Acceleration / deceleration smoothing (km/h per sim-second).
    const accel = { mtr: 3.2, lrt: 2.6, bus: 4.5, minibus: 5.5, ferry: 0.8 }[vehicle.kind] || 7;
    const delta = target - vehicle.speedKmh;
    vehicle.speedKmh += Math.max(-accel * dtSim, Math.min(accel * dtSim, delta));
    vehicle.speedKmh = Math.max(0, vehicle.speedKmh);
    const advanceKm = (vehicle.speedKmh / 3600) * dtSim;
    const nextStop = vehicle.stops.find((st) => st.distKm > vehicle.distKm + 0.005);
    vehicle.distKm += advanceKm;
    if (nextStop && vehicle.distKm >= nextStop.distKm) {
      vehicle.distKm = nextStop.distKm;
      vehicle.atStop = nextStop;
      vehicle.dwellLeft = vehicle.dwellSec;
      vehicle.speedKmh = 0;
    }
    if (vehicle.distKm >= vehicle.totalKm - 0.001) {
      vehicle.distKm = vehicle.totalKm;
      vehicle.speedKmh = 0;
      if (vehicle.serviceKey) {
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
    vehicle.serviceKey = `${kind}:${routeId}:${vehicle.dirSign}`;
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

  // Aggregate-only vehicle data for the UI. Never includes passenger lists.
  vehicleInfo(vehicle) {
    if (!vehicle) return null;
    const passengers = vehicle.passengers.size;
    const crowding = vehicle.capacity ? Math.round((passengers / vehicle.capacity) * 100) : 0;
    const direction = vehicle.kind === "taxi"
      ? (vehicle.state === "occupied" ? `載客往${vehicle.destName}` : vehicle.state === "toPickup" ? "前往接客" : `空車往${vehicle.destName}`)
      : `往${vehicle.destName}`;
    return {
      id: vehicle.id,
      kind: vehicle.kind,
      title: vehicle.routeLabel || vehicle.operator,
      operator: vehicle.operator,
      routeId: vehicle.routeId,
      direction,
      destName: vehicle.destName,
      nextStop: vehicle.nextStopName || vehicle.destName,
      speedKmh: Math.round(vehicle.speedKmh),
      passengers,
      capacity: vehicle.capacity,
      crowdingPct: crowding,
      occupantCount: vehicle.occupantCount || passengers,
      delayMins: vehicle.delayMins || 0,
      etaMins: vehicle.etaMins,
      state: vehicle.state,
      lat: vehicle.lat,
      lng: vehicle.lng,
    };
  }

  findNearestVehicle(lat, lng, maxDeg = 0.008) {
    let best = null;
    let bestD = maxDeg * maxDeg;
    for (const vehicle of this.vehicles) {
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
  buildTripSegments(agent, from, dest) {
    const mode = this.plannedMode(agent, from, dest);
    const km = kmBetween(from, dest);
    const walkSeg = (a, b, kind) => {
      const path = routeOnRoads(a, b);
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
      if (kmBetween(from, pickup) > 0.06) segments.push(walkSeg(from, pickup, "walkToStop"));
      const path = routeOnRoads(pickup, drop);
      const cum = pathCumKm(path);
      const totalKm = cum[cum.length - 1] || 0;
      if (mode === "taxi") {
        agent.taxiFare = `約 HK$${Math.max(27, Math.round(27 + totalKm * 9.5))}`;
        segments.push({ kind: "wait", mode: "taxi", stop: pickup, estMins: 4 });
      }
      segments.push({
        kind: mode === "car" ? "drive" : "ride", mode, path, cum, totalKm,
        estMins: Math.max(2, (totalKm / this.avgKmh(mode, agent, from, dest)) * 60),
      });
      finishWalk(drop);
      return segments;
    }
    if (mode === "ferry") {
      const ferry = this.pickFerryRoute(from, dest, hourFloat(this.simTime), agent);
      if (ferry) {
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
          kind: "ride", mode: "ferry", serviceKey: `ferry:${route?.id}:${dirSign}`,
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
          if (board.canonicalIdx !== alight.canonicalIdx) {
            const dirSign = alight.canonicalIdx > board.canonicalIdx ? 1 : -1;
            if (kmBetween(from, board) > 0.08) segments.push(walkSeg(from, board, "walkToStop"));
            segments.push({ kind: "wait", mode, stop: board, estMins: (HEADWAY_MINS[mode] || 9) / 2 });
            const rideKm = Math.abs(alight.distKm - board.distKm) || km;
            segments.push({
              kind: "ride", mode, serviceKey: `${mode}:${route.id}:${dirSign}`,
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
        if (bi !== ai) {
          const dirSign = ai > bi ? 1 : -1;
          agent.fromSta = stops[bi].name;
          agent.toSta = stops[ai].name;
          if (kmBetween(from, stops[bi]) > 0.08) segments.push(walkSeg(from, stops[bi], "walkToStop"));
          segments.push({ kind: "wait", mode: "lrt", stop: stops[bi], estMins: HEADWAY_MINS.lrt / 2 });
          segments.push({
            kind: "ride", mode: "lrt", serviceKey: `lrt:${line.id}:${dirSign}`,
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
    if (legs.length) {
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

  transportRoll(agent, from, dest) {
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
      const speed = agent.walkKmh * this.congestionFactor("walk", agent, agent.dest);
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
      }
      return;
    }
    if (seg.kind === "wait") {
      agent.currentKmh = 0;
      agent.activity = "wait";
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
      agent.currentKmh = vehicle.speedKmh;
      agent.activity = "commute";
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
    if (seg.kind === "walkToStop") return `步行去車站，準備去${dest0}`;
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
    if (!this.filter) return this.agents;
    return this.agents.filter((a) => a.activity === this.filter);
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
      const here = nearestDistrict(a.lat, a.lng);
      district[here.id] += ["sleep", "home", "chores"].includes(a.activity) ? 0.3 : 1;
      const atHome = ["sleep", "home", "chores", "shelter"].includes(a.activity)
        || ((a.activity === "meals" || a.activity === "work") && String(a.place).includes("屋企"));
      if (atHome) homeBound += 1;
      if (!atHome) out += 1;
      if (a.activity === "commute" || a.activity === "wait") commute += 1;
      if (["sleep", "home", "chores"].includes(a.activity)) sleep += 1;
    }
    return {
      counts,
      district,
      people: HK_POPULATION,
      out: Math.round(out * this.scale),
      atHome: Math.round(homeBound * this.scale),
      commute: Math.round(commute * this.scale),
      sleep: Math.round(sleep * this.scale),
      agentCount: this.agents.length,
      vehicleCount: this.vehicles.length,
      scale: this.scale,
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
