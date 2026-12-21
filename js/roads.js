/* Road-following routes so simulated people walk streets instead of cutting through blocks. */

let GRAPH = null;
const nearestCache = new Map();
const routeCache = new Map();

export async function loadRoads() {
  GRAPH = await fetch("data/hk-roads.json").then((r) => r.json());
}

function dist(a, b) {
  return Math.hypot(a.lat - b.lat, a.lng - b.lng);
}

function nearestNode(point) {
  const key = `${point.lat.toFixed(4)},${point.lng.toFixed(4)}`;
  if (nearestCache.has(key)) return nearestCache.get(key);
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < GRAPH.nodes.length; i += 1) {
    const d = (GRAPH.nodes[i][0] - point.lat) ** 2 + (GRAPH.nodes[i][1] - point.lng) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  nearestCache.set(key, best);
  return best;
}

function astar(start, goal) {
  const open = [[0, start]];
  const came = new Map();
  const gScore = new Map([[start, 0]]);
  const seen = new Set();
  while (open.length) {
    let bestI = 0;
    for (let i = 1; i < open.length; i += 1) if (open[i][0] < open[bestI][0]) bestI = i;
    const [, cur] = open[bestI];
    open[bestI] = open[open.length - 1];
    open.pop();
    if (cur === goal) break;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const edgeId of GRAPH.adj[cur]) {
      const [a, b] = GRAPH.edges[edgeId];
      const nb = a === cur ? b : a;
      const step = dist(
        { lat: GRAPH.nodes[cur][0], lng: GRAPH.nodes[cur][1] },
        { lat: GRAPH.nodes[nb][0], lng: GRAPH.nodes[nb][1] },
      );
      const tentative = (gScore.get(cur) || 0) + step;
      if (tentative < (gScore.get(nb) ?? Infinity)) {
        came.set(nb, [cur, edgeId]);
        gScore.set(nb, tentative);
        const h = dist(
          { lat: GRAPH.nodes[nb][0], lng: GRAPH.nodes[nb][1] },
          { lat: GRAPH.nodes[goal][0], lng: GRAPH.nodes[goal][1] },
        );
        open.push([tentative + h, nb]);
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
