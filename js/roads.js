/* Road-following routes so simulated people walk streets instead of cutting through blocks. */

let GRAPH = null;
const nearestCache = new Map();
const routeCache = new Map();

// Spatial grid over road nodes so nearestNode() does not linear-scan every
// node for every route (initial planning routes thousands of citizens).
// Cells are ~440 m; search expands ring by ring and only stops once the
// best node found is closer than anything an unsearched cell could contain,
// so the result is the exact nearest node, same as the old linear scan.
const GRID_CELL = 0.004;
let nodeGrid = null;

function buildNodeGrid() {
  nodeGrid = new Map();
  for (let i = 0; i < GRAPH.nodes.length; i += 1) {
    const key = `${Math.floor(GRAPH.nodes[i][0] / GRID_CELL)},${Math.floor(GRAPH.nodes[i][1] / GRID_CELL)}`;
    if (!nodeGrid.has(key)) nodeGrid.set(key, []);
    nodeGrid.get(key).push(i);
  }
}

export async function loadRoads() {
  GRAPH = await fetch("data/hk-roads.json?v=20261223b").then((r) => r.json());
  nearestCache.clear();
  routeCache.clear();
  buildNodeGrid();
}

function dist(a, b) {
  return Math.hypot(a.lat - b.lat, a.lng - b.lng);
}

function nearestNode(point) {
  const key = `${point.lat.toFixed(4)},${point.lng.toFixed(4)}`;
  if (nearestCache.has(key)) return nearestCache.get(key);
  let best = 0;
  let bestD = Infinity;
  const consider = (i) => {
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
  nearestCache.set(key, best);
  return best;
}

function astar(start, goal) {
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
      const [a, b] = GRAPH.edges[edgeId];
      const nb = a === cur ? b : a;
      const step = Math.hypot(curLat - GRAPH.nodes[nb][0], curLng - GRAPH.nodes[nb][1]);
      const tentative = (gScore.get(cur) || 0) + step;
      if (tentative < (gScore.get(nb) ?? Infinity)) {
        came.set(nb, [cur, edgeId]);
        gScore.set(nb, tentative);
        const h = Math.hypot(GRAPH.nodes[nb][0] - goalLat, GRAPH.nodes[nb][1] - goalLng);
        heapPush(tentative + h, nb);
      }
    }
    if (seen.size > 4000) break;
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
    const [a, , geom] = GRAPH.edges[edgeId];
    const line = a === from ? geom : [...geom].reverse();
    for (const [lat, lng] of line) path.push({ lat, lng });
  }
  return path;
}

export function snapToRoad(point, maxDeg = 0.0045) {
  if (!GRAPH) return point;
  const id = nearestNode(point);
  const road = { lat: GRAPH.nodes[id][0], lng: GRAPH.nodes[id][1] };
  return dist(point, road) <= maxDeg ? road : point;
}

export function distanceToRoad(point) {
  if (!GRAPH) return 0;
  const id = nearestNode(point);
  return dist(point, { lat: GRAPH.nodes[id][0], lng: GRAPH.nodes[id][1] });
}

export function routeOnRoads(from, to) {
  if (!GRAPH) return [to];
  const key = `${from.lat.toFixed(4)},${from.lng.toFixed(4)}>${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;
  if (routeCache.has(key)) return routeCache.get(key).map((p) => ({ ...p }));
  const start = nearestNode(from);
  const goal = nearestNode(to);
  const mid = astar(start, goal) || [];
  const path = [{ lat: from.lat, lng: from.lng }, ...mid, { lat: to.lat, lng: to.lng }];
  routeCache.set(key, path);
  return path.map((p) => ({ ...p }));
}
