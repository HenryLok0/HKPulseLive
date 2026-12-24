/* Road-following routes so simulated people walk streets instead of
 * cutting through blocks. The generated graph (scripts/build-roads.py,
 * from OpenStreetMap) carries per-edge access flags so pedestrians are
 * never routed onto expressways, vehicular tunnels or railways, and
 * vehicles never onto pedestrian-only paths:
 *   1 pedestrian allowed · 2 vehicle allowed · 4 expressway/motorway
 *   8 tunnel · 16 bridge · 32 pedestrian-only
 * Legacy graphs without flags are treated as both-allowed (documented
 * fallback only; shipped data always carries flags). */

let GRAPH = null;
const nearestCache = new Map();
const routeCache = new Map();
// Phone: A* failure retries (160k-expansion near-optimal searches)
// are the single-plan spikes that freeze startup/tick on Safari.
// Cap retry work on phones; a rare failed route falls back as
// before (hidden on water / taxi), desktop keeps full retries.
let routeRetryCap = 160000;
let routeCandidateCap = 1200;
export function setRouteRetryCap(cap) {
  routeRetryCap = cap;
  // Component-retry candidate pairs are O(n^2): 1200x1200 pairs to
  // sort was a >1s single-plan spike. Phones search fewer snaps.
  routeCandidateCap = cap < 160000 ? 120 : 1200;
}

// Spatial grid over road nodes so nearestNode() does not linear-scan every
// node for every route (initial planning routes thousands of citizens).
// Cells are ~440 m; search expands ring by ring and only stops once the
// best node found is closer than anything an unsearched cell could contain,
// so the result is the exact nearest node, same as the old linear scan.
const GRID_CELL = 0.004;
let nodeGrid = null;
let edgeGrid = null; // edge ids by grid cell overlapped by segment bbox
let nodePed = null; // node has a pedestrian-allowed incident edge
let nodeVeh = null;
let compSizePed = null; // connected-component size per node, per mode
let compSizeVeh = null;
let compIdPed = null; // connected-component id per node, per mode
let compIdVeh = null;
export const EDGE_FLAGS = { PED: 1, VEH: 2, EXPRESSWAY: 4, TUNNEL: 8, BRIDGE: 16, PED_ONLY: 32 };
function edgeFlags(edge) { return edge.length > 3 ? edge[3] : (EDGE_FLAGS.PED | EDGE_FLAGS.VEH); }
function edgeAllowed(edge, mode) {
  const f = edgeFlags(edge);
  return mode === "walk" ? (f & EDGE_FLAGS.PED) !== 0 : (f & EDGE_FLAGS.VEH) !== 0;
}

// Named real crossings missing from the OSM extract (clipped at the
// boundary): without them cross-border bus legs and taxi routes to
// the port fall back to straight chords. Each connector joins the
// nearest graph nodes to the two ends of the real bridge alignment.
const BRIDGE_CONNECTORS = [
  // Shenzhen Bay Bridge: Hong Kong landing to Shenzhen Bay Port.
  [[22.46786, 113.98133], [22.49135, 113.94711]],
];
function addBridgeConnectors() {
  if (!GRAPH || GRAPH._bridged || !GRAPH.adj) return;
  GRAPH._bridged = true;
  const nearest = ([lat, lng]) => {
    let best = -1; let bestD = Infinity;
    GRAPH.nodes.forEach((n, i) => {
      const d = Math.hypot(n[0] - lat, n[1] - lng);
      if (d < bestD) { bestD = d; best = i; }
    });
    return bestD < 0.003 ? best : -1;
  };
  for (const [a, b] of BRIDGE_CONNECTORS) {
    const ia = nearest(a); const ib = nearest(b);
    if (ia < 0 || ib < 0 || ia === ib) continue;
    const geom = [];
    for (let t = 1; t < 8; t += 1) {
      geom.push([a[0] + (b[0] - a[0]) * (t / 8), a[1] + (b[1] - a[1]) * (t / 8)]);
    }
    const id = GRAPH.edges.length;
    GRAPH.edges.push([ia, ib, geom, EDGE_FLAGS.VEH | EDGE_FLAGS.EXPRESSWAY | EDGE_FLAGS.BRIDGE]);
    GRAPH.adj[ia].push(id);
    GRAPH.adj[ib].push(id);
  }
}

function buildNodeGrid() {
  addBridgeConnectors();
  nodePed = new Uint8Array(GRAPH.nodes.length);
  nodeVeh = new Uint8Array(GRAPH.nodes.length);
  for (const edge of GRAPH.edges) {
    const f = edgeFlags(edge);
    if (f & EDGE_FLAGS.PED) { nodePed[edge[0]] = 1; nodePed[edge[1]] = 1; }
    if (f & EDGE_FLAGS.VEH) { nodeVeh[edge[0]] = 1; nodeVeh[edge[1]] = 1; }
  }
  // Component sizes: the graph contains many disconnected fragments
  // (service-road stubs, tunnel-portal fragments of 2 nodes).
  // Snapping a route endpoint onto a fragment makes A* fail and the
  // caller fall back to a straight chord -- the cross-harbour
  // buses-on-water bug. Snap candidates in tiny fragments are
  // deprioritised in nearestNode/nearestNodes below.
  const componentSizes = (flag) => {
    const size = new Int32Array(GRAPH.nodes.length);
    const compId = new Int32Array(GRAPH.nodes.length).fill(-1);
    let nextComp = 0;
    const seen = new Uint8Array(GRAPH.nodes.length);
    for (let start = 0; start < GRAPH.nodes.length; start += 1) {
      if (seen[start]) continue;
      const members = [];
      const stack = [start];
      seen[start] = 1;
      while (stack.length) {
        const cur = stack.pop();
        members.push(cur);
        for (const edgeId of GRAPH.adj[cur] || []) {
          const edge = GRAPH.edges[edgeId];
          if (!(edgeFlags(edge) & flag)) continue;
          const nb = edge[0] === cur ? edge[1] : edge[0];
          if (!seen[nb]) { seen[nb] = 1; stack.push(nb); }
        }
      }
      for (const m of members) { size[m] = members.length; compId[m] = nextComp; }
      nextComp += 1;
    }
    return { size, compId };
  };
  ({ size: compSizePed, compId: compIdPed } = componentSizes(EDGE_FLAGS.PED));
  ({ size: compSizeVeh, compId: compIdVeh } = componentSizes(EDGE_FLAGS.VEH));
  // Edge spatial index for exact distance-to-road: measuring only
  // edges incident to the nearest node condemns vehicles mid-way
  // along long bridge/tunnel edges whose endpoints are kilometres
  // away (Shenzhen Bay Bridge bus measured 1.1 km "off road").
  edgeGrid = new Map();
  GRAPH.edges.forEach((edge, id) => {
    const geom = [GRAPH.nodes[edge[0]], ...(edge[2] || []), GRAPH.nodes[edge[1]]];
    const cells = new Set();
    for (let i = 0; i < geom.length - 1; i += 1) {
      const [alat, alng] = geom[i];
      const [blat, blng] = geom[i + 1];
      const steps = Math.max(1, Math.ceil(Math.hypot(blat - alat, blng - alng) / (GRID_CELL / 2)));
      for (let t = 0; t <= steps; t += 1) {
        const lat = alat + (blat - alat) * (t / steps);
        const lng = alng + (blng - alng) * (t / steps);
        cells.add(`${Math.floor(lat / GRID_CELL)},${Math.floor(lng / GRID_CELL)}`);
      }
    }
    for (const key of cells) {
      if (!edgeGrid.has(key)) edgeGrid.set(key, []);
      edgeGrid.get(key).push(id);
    }
  });
  nodeGrid = new Map();
  for (let i = 0; i < GRAPH.nodes.length; i += 1) {
    const key = `${Math.floor(GRAPH.nodes[i][0] / GRID_CELL)},${Math.floor(GRAPH.nodes[i][1] / GRID_CELL)}`;
    if (!nodeGrid.has(key)) nodeGrid.set(key, []);
    nodeGrid.get(key).push(i);
  }
}

// The 6 parts are latitude bands (part 1 = HK Island/south, part 6 =
// northern New Territories) with global node/edge ids, and spawn-time
// planning + vehicle init route citizens/buses in every band. Loading
// a subset would snap uncovered citizens to a far-away band edge and
// fall back to straight-line paths there -- exactly the sea/mountain/
// tunnel-surface artefacts the classified graph exists to prevent --
// so loadRoads() deliberately still resolves only with the full graph.
// Repeat visits are made fast by the service worker + immutable HTTP
// cache instead of by deferring bands. onProgress(fraction) is called
// as each part lands so the boot bar can move within its roads share.
// Compact schema (scripts/compact-data.py): node coordinates are flat
// delta ints at 1e-5 degrees, edges are [deltaA, b-a, flags, flat geom
// delta ints], and adjacency is rebuilt from the edges. Old schema
// (plain nodes/edges/adj) is still accepted.
export function decodeRoadsPart(part) {
  if (!part?.q) return part;
  const q = part.q;
  const nodes = [];
  let lat = 0; let lng = 0;
  for (let i = 0; i < part.nodes.length; i += 2) {
    lat += part.nodes[i]; lng += part.nodes[i + 1];
    nodes.push([lat / q, lng / q]);
  }
  const edges = [];
  let a = 0;
  for (const [da, db, flags, gd] of part.edges) {
    a += da;
    const geom = [];
    let glat = 0; let glng = 0;
    for (let i = 0; i < gd.length; i += 2) {
      glat += gd[i]; glng += gd[i + 1];
      geom.push([glat / q, glng / q]);
    }
    edges.push([a, a + db, geom, flags]);
  }
  return { meta: part.meta, nodes, edges, adj: null };
}

export function buildAdjacency(nodes, edges, offset = 0) {
  const adj = Array.from({ length: nodes }, () => []);
  edges.forEach((edge, i) => {
    const id = offset + i;
    if (adj[edge[0]]) adj[edge[0]].push(id);
    if (adj[edge[1]]) adj[edge[1]].push(id);
  });
  return adj;
}

let roadsPromise = null;
export function loadRoads(onProgress = () => {}) {
  if (GRAPH) {
    onProgress(1);
    return Promise.resolve();
  }
  if (!roadsPromise) {
    let done = 0;
    // Bands are latitude slices; the initial viewport (whole city,
    // centred ~22.35) needs the middle bands first for routing near
    // the centre, outer bands stream right behind. All bands still
    // land before spawn planning (correctness over partial graphs).
    const bandOrder = [3, 4, 2, 5, 1, 6];
    const partsByBand = new Array(7);
    roadsPromise = Promise.all(bandOrder.map(async (i, rank) => {
      const res = await fetch(`data/hk-roads-${i}.json?v=20261224z`,
        { priority: rank < 3 ? "high" : "low" });
      if (!res.ok) throw new Error(`data/hk-roads-${i}.json ${res.status}`);
      const part = decodeRoadsPart(await res.json());
      partsByBand[i] = part;
      done += 1;
      onProgress(done / 6);
      return part;
    })).then(() => {
      const parts = [1, 2, 3, 4, 5, 6].map((i) => partsByBand[i]);
      // Graph ships split into 6 parts (scripts/split-data.py);
      // concatenating nodes/edges/adj in part order reproduces the
      // original graph exactly.
      const nodes = parts.flatMap((p) => p.nodes);
      const edges = parts.flatMap((p) => p.edges);
      GRAPH = {
        meta: parts[0].meta,
        nodes,
        edges,
        // Compact parts ship no adjacency; rebuild it from the edges
        // (identical membership to the shipped lists).
        adj: parts[0].adj
          ? parts.flatMap((p) => p.adj)
          : buildAdjacency(nodes.length, edges),
      };
      nearestCache.clear();
      routeCache.clear();
      tunnelCache = null;
      buildNodeGrid();
    }).catch((err) => {
      roadsPromise = null; // allow a retry after a transient failure
      throw err;
    });
  }
  return roadsPromise;
}

export function roadsLoaded() {
  return GRAPH !== null;
}

// Test/QA injection of an already-parsed graph (same shape as parts).
export function setRoadsGraph(graph) {
  GRAPH = graph;
  nearestCache.clear();
  routeCache.clear();
  tunnelCache = null;
  buildNodeGrid();
}

function dist(a, b) {
  return Math.hypot(a.lat - b.lat, a.lng - b.lng);
}

function nearestNode(point, mode = "vehicle") {
  const eligible = mode === "walk" ? nodePed : nodeVeh;
  const key = `${mode}:${point.lat.toFixed(4)},${point.lng.toFixed(4)}`;
  if (nearestCache.has(key)) return nearestCache.get(key);
  let best = 0;
  let bestD = Infinity;
  const compSize = mode === "walk" ? compSizePed : compSizeVeh;
  const consider = (i) => {
    if (eligible && !eligible[i]) return;
    if (compSize && compSize[i] < 20) return; // disconnected fragment
    const d = (GRAPH.nodes[i][0] - point.lat) ** 2 + (GRAPH.nodes[i][1] - point.lng) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  };
  if (!nodeGrid) {
    for (let i = 0; i < GRAPH.nodes.length; i += 1) consider(i);
  } else {
    const cx = Math.floor(point.lat / GRID_CELL);
    const cy = Math.floor(point.lng / GRID_CELL);
    for (let ring = 0; ; ring += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        for (let dy = -ring; dy <= ring; dy += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const cell = nodeGrid.get(`${cx + dx},${cy + dy}`);
          if (cell) for (const i of cell) consider(i);
        }
      }
      if (bestD !== Infinity) {
        // Distance from the point to outside the searched square of cells.
        // No unsearched node can be closer than this.
        const bound = Math.min(
          point.lat - (cx - ring) * GRID_CELL,
          (cx + ring + 1) * GRID_CELL - point.lat,
          point.lng - (cy - ring) * GRID_CELL,
          (cy + ring + 1) * GRID_CELL - point.lng,
        );
        if (bestD <= bound * bound) break;
      }
      // Safety net for points far outside the road network: if the rings
      // have covered a huge empty area without finding a node, fall back
      // to the linear scan rather than expanding forever.
      if (ring > 250) {
        for (let i = 0; i < GRAPH.nodes.length; i += 1) consider(i);
        break;
      }
    }
  }
  if (nearestCache.size > 8000) {
    let evict = 2000;
    for (const k of nearestCache.keys()) { nearestCache.delete(k); if (--evict <= 0) break; }
  }
  nearestCache.set(key, best);
  return best;
}

function astar(start, goal, mode = "vehicle", cap = 9000, weight = 4) {
  // Binary heap keyed by f-score, replacing the linear scan for the
  // minimum on every pop.
  const heapF = [0];
  const heapNode = [start];
  const heapPush = (f, node) => {
    heapF.push(f);
    heapNode.push(node);
    let i = heapF.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heapF[parent] <= heapF[i]) break;
      [heapF[parent], heapF[i]] = [heapF[i], heapF[parent]];
      [heapNode[parent], heapNode[i]] = [heapNode[i], heapNode[parent]];
      i = parent;
    }
  };
  const heapPop = () => {
    const top = heapNode[0];
    const lastF = heapF.pop();
    const lastNode = heapNode.pop();
    if (heapF.length) {
      heapF[0] = lastF;
      heapNode[0] = lastNode;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < heapF.length && heapF[left] < heapF[smallest]) smallest = left;
        if (right < heapF.length && heapF[right] < heapF[smallest]) smallest = right;
        if (smallest === i) break;
        [heapF[smallest], heapF[i]] = [heapF[i], heapF[smallest]];
        [heapNode[smallest], heapNode[i]] = [heapNode[i], heapNode[smallest]];
        i = smallest;
      }
    }
    return top;
  };
  const came = new Map();
  const gScore = new Map([[start, 0]]);
  const seen = new Set();
  const goalLat = GRAPH.nodes[goal][0];
  const goalLng = GRAPH.nodes[goal][1];
  while (heapF.length) {
    const cur = heapPop();
    if (cur === goal) break;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const curLat = GRAPH.nodes[cur][0];
    const curLng = GRAPH.nodes[cur][1];
    for (const edgeId of GRAPH.adj[cur]) {
      if (!edgeAllowed(GRAPH.edges[edgeId], mode)) continue;
      const [a, b] = GRAPH.edges[edgeId];
      const nb = a === cur ? b : a;
      const step = Math.hypot(curLat - GRAPH.nodes[nb][0], curLng - GRAPH.nodes[nb][1]);
      const tentative = (gScore.get(cur) || 0) + step;
      if (tentative < (gScore.get(nb) ?? Infinity)) {
        came.set(nb, [cur, edgeId]);
        gScore.set(nb, tentative);
        const h = Math.hypot(GRAPH.nodes[nb][0] - goalLat, GRAPH.nodes[nb][1] - goalLng);
        heapPush(tentative + h * weight, nb); // weighted A*: near-optimal, far fewer expansions on 165k-node graph
      }
    }
    if (seen.size > cap) break;
  }
  if (!came.has(goal) && start !== goal) return null;
  const path = [];
  let cur = goal;
  const rev = [];
  while (cur !== start) {
    const prev = came.get(cur);
    if (!prev) break;
    rev.push(prev);
    cur = prev[0];
  }
  rev.reverse();
  for (const [from, edgeId] of rev) {
    const [a, b, geom] = GRAPH.edges[edgeId];
    // Most edges ship without intermediate geometry (geom=[]); the
    // edge endpoints are the geometry. Emitting node coordinates for
    // every traversed edge keeps the path continuous and carries the
    // tunnel/bridge flags along the whole route -- without this,
    // vehicles appeared to cut chords and tunnel segments lost
    // their tunnel flag.
    // Edge geometry convention is [nodes[a], ...geom, nodes[b]]:
    // geom holds intermediate points only. Emitting geom alone
    // dropped both endpoints and chorded across the gap -- the
    // Western Harbour Tunnel edge's geom clusters at the south
    // portal, so vehicles travelled a straight line to the north
    // portal node of the next edge, off the tunnel alignment.
    const raw = [GRAPH.nodes[a], ...(geom || []), GRAPH.nodes[b]];
    const line = a === from ? raw : [...raw].reverse();
    for (const [lat, lng] of line) path.push({ lat, lng, flags: edgeFlags(GRAPH.edges[edgeId]) });
  }
  return path;
}

export function snapToRoad(point, maxDeg = 0.0045, mode = "vehicle") {
  if (!GRAPH) return point;
  const id = nearestNode(point, mode);
  const road = { lat: GRAPH.nodes[id][0], lng: GRAPH.nodes[id][1] };
  return dist(point, road) <= maxDeg ? road : point;
}

export function distanceToRoad(point) {
  if (!GRAPH) return 0;
  const id = nearestNode(point);
  return dist(point, { lat: GRAPH.nodes[id][0], lng: GRAPH.nodes[id][1] });
}

// The k nearest eligible nodes, exact (ring expansion stops only
// once no unsearched cell can contain a closer node than the kth).
function nearestNodes(point, mode = "vehicle", k = 10) {
  const eligible = mode === "walk" ? nodePed : nodeVeh;
  const compSize = mode === "walk" ? compSizePed : compSizeVeh;
  const found = [];
  const consider = (i) => {
    if (eligible && !eligible[i]) return;
    if (compSize && compSize[i] < 20) return;
    const d = (GRAPH.nodes[i][0] - point.lat) ** 2 + (GRAPH.nodes[i][1] - point.lng) ** 2;
    found.push([d, i]);
  };
  if (!nodeGrid) {
    for (let i = 0; i < GRAPH.nodes.length; i += 1) consider(i);
  } else {
    const cx = Math.floor(point.lat / GRID_CELL);
    const cy = Math.floor(point.lng / GRID_CELL);
    for (let ring = 0; ring <= 60; ring += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        for (let dy = -ring; dy <= ring; dy += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const cell = nodeGrid.get(`${cx + dx},${cy + dy}`);
          if (cell) for (const i of cell) consider(i);
        }
      }
      if (found.length >= k) {
        found.sort((a, b) => a[0] - b[0]);
        const bound = Math.min(
          point.lat - (cx - ring) * GRID_CELL,
          (cx + ring + 1) * GRID_CELL - point.lat,
          point.lng - (cy - ring) * GRID_CELL,
          (cy + ring + 1) * GRID_CELL - point.lng,
        );
        if (found[k - 1][0] <= bound * bound) break;
      }
    }
    if (!found.length) for (let i = 0; i < GRAPH.nodes.length; i += 1) consider(i);
  }
  found.sort((a, b) => a[0] - b[0]);
  return found.slice(0, k).map(([, i]) => i);
}

export function routeOnRoads(from, to, mode = "vehicle") {
  if (!GRAPH) return [to];
  const key = `${mode}:${from.lat.toFixed(4)},${from.lng.toFixed(4)}>${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;
  if (routeCache.has(key)) return routeCache.get(key).map((p) => ({ ...p }));
  const start = nearestNode(from, mode);
  const goal = nearestNode(to, mode);
  let usedStart = start;
  let usedGoal = goal;
  let mid = astar(start, goal, mode);
  if (!mid) {
    // Retry with next-nearest snap candidates at both ends before
    // giving up on road geometry (fragment snap, see above).
    const starts = nearestNodes(from, mode);
    const goals = nearestNodes(to, mode);
    const pairs = [];
    for (const a of starts) for (const b of goals) {
      if (a === start && b === goal) continue;
      pairs.push([Math.hypot(GRAPH.nodes[a][0] - from.lat, GRAPH.nodes[a][1] - from.lng)
        + Math.hypot(GRAPH.nodes[b][0] - to.lat, GRAPH.nodes[b][1] - to.lng), a, b]);
    }
    pairs.sort((x, y) => x[0] - y[0]);
    for (const [, a, b] of pairs.slice(0, 8)) {
      mid = astar(a, b, mode);
      if (mid) { usedStart = a; usedGoal = b; break; }
    }
  }
  if (!mid) {
    // Border/airport facility roads can form a sizeable component
    // disconnected from the main network (Lo Wu station roads):
    // snapping there makes every A* fail and the caller travels a
    // straight chord across the territory (taxi Lo Wu -> West
    // Kowloon measured ~1 km off road). Retry with snap candidates
    // that share a component, nearest first, so the route joins the
    // connected network near the facility instead.
    const compId = mode === "walk" ? compIdPed : compIdVeh;
    if (compId) {
      const starts = nearestNodes(from, mode, routeCandidateCap);
      const goals = nearestNodes(to, mode, routeCandidateCap);
      const pairs = [];
      for (const a of starts) for (const b of goals) {
        if (compId[a] !== compId[b] || compId[a] < 0) continue;
        pairs.push([Math.hypot(GRAPH.nodes[a][0] - from.lat, GRAPH.nodes[a][1] - from.lng)
          + Math.hypot(GRAPH.nodes[b][0] - to.lat, GRAPH.nodes[b][1] - to.lng), a, b]);
      }
      pairs.sort((x, y) => x[0] - y[0]);
      for (const [, a, b] of pairs.slice(0, 12)) {
        // Facility-to-city routes are long; the default expansion
        // cap can exhaust before reaching the goal even on the
        // connected network, so retry near-optimal with a big cap.
        mid = astar(a, b, mode) || astar(a, b, mode, routeRetryCap, 1.5);
        if (mid) { usedStart = a; usedGoal = b; break; }
      }
    }
  }
  // Long cross-territory routes (Shenzhen border to south Lantau)
  // exhaust the default expansion cap and fell back to a straight
  // chord across hills and sea. Retry near-optimal with a cap that
  // covers the whole vehicle graph; this only runs on failure.
  if (!mid) mid = astar(start, goal, mode, routeRetryCap, 1.5);
  if (!mid && mode === "walk") mid = astar(start, goal, mode, Math.min(60000, routeRetryCap), 1.2);
  mid = mid || []; // retry harder before any straight fallback
  // Vehicle paths start/end at the snapped road nodes, not at the
  // exact place point: a place >440 m from the nearest vehicle road
  // (airport terminal, border crossing, village) otherwise gives a
  // long off-road connector segment the vehicle visibly travels.
  // Walking paths keep exact endpoints (access to the door).
  let path = mode === "walk" || !mid.length
    ? [{ lat: from.lat, lng: from.lng }, ...mid, { lat: to.lat, lng: to.lng }]
    : [{ lat: GRAPH.nodes[usedStart][0], lng: GRAPH.nodes[usedStart][1] }, ...mid,
       { lat: GRAPH.nodes[usedGoal][0], lng: GRAPH.nodes[usedGoal][1] }];
  if (mode === "walk") path = pavementOffset(path);
  // Partial eviction: clearing all 6,000 routes at once made the
  // next minutes re-run A* for everything (GC + CPU spike).
  if (routeCache.size > 6000) {
    let evict = 1500;
    for (const k of routeCache.keys()) { routeCache.delete(k); if (--evict <= 0) break; }
  }
  routeCache.set(key, path);
  return path.map((p) => ({ ...p }));
}

// Nearest edge access flags to a point (for reality-conformance audits:
// a walking citizen must be on a pedestrian-allowed edge, a vehicle on a
// vehicle-allowed edge). Returns null when no graph is loaded.
export function nearestEdgeFlags(point) {
  if (!GRAPH) return null;
  const id = nearestNode(point, "vehicle");
  let best = null;
  let bestD = Infinity;
  let pedD = Infinity;
  let vehD = Infinity;
  const considerEdge = (edgeId) => {
    const edge = GRAPH.edges[edgeId];
    // Most edges ship without intermediate geometry; their endpoints
    // ARE the geometry (same convention as astar). Skipping them made
    // distance-to-road measure to the nearest geometry-bearing edge,
    // condemning vehicles exactly on a plain edge.
    const geom = [GRAPH.nodes[edge[0]], ...(edge[2] || []), GRAPH.nodes[edge[1]]];
    for (let i = 0; i < geom.length - 1; i += 1) {
      const [alat, alng] = geom[i];
      const [blat, blng] = geom[i + 1];
      const abLat = blat - alat; const abLng = blng - alng;
      const t = Math.max(0, Math.min(1,
        ((point.lat - alat) * abLat + (point.lng - alng) * abLng)
        / (abLat * abLat + abLng * abLng || 1e-12)));
      const d = Math.hypot(point.lat - (alat + abLat * t), point.lng - (alng + abLng * t));
      const f = edgeFlags(edge);
      if (f & EDGE_FLAGS.PED) pedD = Math.min(pedD, d);
      if (f & EDGE_FLAGS.VEH) vehD = Math.min(vehD, d);
      if (d < bestD) { bestD = d; best = f; }
    }
  };
  const seen = new Set();
  const considerNode = (nodeId) => {
    for (const edgeId of GRAPH.adj[nodeId] || []) {
      if (seen.has(edgeId)) continue;
      seen.add(edgeId);
      considerEdge(edgeId);
    }
  };
  considerNode(id);
  const pedId = nearestNode(point, "walk");
  if (pedId !== id) considerNode(pedId);
  // Exact nearest edge via the edge grid, expanding ring by ring
  // until no unsearched cell can contain a closer edge.
  if (edgeGrid) {
    const cx = Math.floor(point.lat / GRID_CELL);
    const cy = Math.floor(point.lng / GRID_CELL);
    for (let ring = 0; ring <= 40; ring += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        for (let dy = -ring; dy <= ring; dy += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const cell = edgeGrid.get(`${cx + dx},${cy + dy}`);
          if (cell) for (const edgeId of cell) {
            if (seen.has(edgeId)) continue;
            seen.add(edgeId);
            considerEdge(edgeId);
          }
        }
      }
      if (bestD !== Infinity) {
        const bound = Math.min(
          point.lat - (cx - ring) * GRID_CELL,
          (cx + ring + 1) * GRID_CELL - point.lat,
          point.lng - (cy - ring) * GRID_CELL,
          (cy + ring + 1) * GRID_CELL - point.lng,
        );
        if (bestD <= bound) break;
      }
    }
  }
  return best === null ? null : { flags: best, distDeg: bestD, pedDistDeg: pedD, vehDistDeg: vehD };
}

export function roadGraphStats() {
  if (!GRAPH) return null;
  let ped = 0; let veh = 0; let expressway = 0; let tunnel = 0; let pedOnly = 0;
  for (const edge of GRAPH.edges) {
    const f = edgeFlags(edge);
    if (f & EDGE_FLAGS.PED) ped += 1;
    if (f & EDGE_FLAGS.VEH) veh += 1;
    if (f & EDGE_FLAGS.EXPRESSWAY) expressway += 1;
    if (f & EDGE_FLAGS.TUNNEL) tunnel += 1;
    if (f & EDGE_FLAGS.PED_ONLY) pedOnly += 1;
  }
  return {
    nodes: GRAPH.nodes.length, edges: GRAPH.edges.length,
    pedEdges: ped, vehEdges: veh, expresswayEdges: expressway,
    tunnelEdges: tunnel, pedOnlyEdges: pedOnly,
    classified: GRAPH.edges.some((e) => e.length > 3),
  };
}

// Pedestrians walk on the pavement beside the carriageway, never along
// it. Footway/path geometry (pedestrian-only edges) is used as-is; where
// only a road centreline exists, offset the walking line to the left of
// travel by a pavement offset. Endpoints stay exact (access/crossing),
// and junction transitions are smoothed by averaging segment normals.
export const PAVEMENT_OFFSET_M = 4.5;
export function pavementOffset(path) {
  if (!path || path.length < 3) return path;
  const out = path.map((pt) => ({ lat: pt.lat, lng: pt.lng, flags: pt.flags }));
  for (let i = 1; i < path.length - 1; i += 1) {
    const flags = path[i].flags;
    if (flags !== undefined && (flags & EDGE_FLAGS.PED_ONLY)) continue; // real footway
    const a = path[i - 1]; const b = path[i + 1];
    const dLat = b.lat - a.lat; const dLng = b.lng - a.lng;
    const len = Math.hypot(dLat, dLng) || 1e-9;
    // Left of travel direction.
    const nLat = -dLng / len; const nLng = dLat / len;
    const mLat = PAVEMENT_OFFSET_M / 111000;
    const mLng = PAVEMENT_OFFSET_M / (111000 * Math.cos(path[i].lat * Math.PI / 180));
    out[i] = { lat: path[i].lat + nLat * mLat, lng: path[i].lng + nLng * mLng, flags: path[i].flags };
  }
  return out;
}

// Vehicular tunnel alignments (OSM tunnel=yes, vehicle-allowed) for
// faint dashed context rendering: tunnels are drawn as tunnels, and
// vehicles inside them are not drawn on the surface at all. Bridges
// (flag 16) are surface infrastructure and stay fully visible.
let tunnelCache = null;
export function tunnelAlignments() {
  if (!GRAPH) return [];
  if (tunnelCache) return tunnelCache;
  tunnelCache = [];
  for (const edge of GRAPH.edges) {
    const f = edgeFlags(edge);
    if ((f & EDGE_FLAGS.TUNNEL) && (f & EDGE_FLAGS.VEH)) {
      tunnelCache.push([GRAPH.nodes[edge[0]], ...(edge[2] || []), GRAPH.nodes[edge[1]]]);
    }
  }
  return tunnelCache;
}
