/* Build a simplified road graph: keep junctions and collapse degree-2 chains. */
import fs from "fs";

const raw = JSON.parse(fs.readFileSync("data/hk-roads-raw.json", "utf8"));
const osmToLocal = new Map();
const nodes = [];
const adjSets = [];

function localId(osmId, lat, lng) {
  if (osmToLocal.has(osmId)) return osmToLocal.get(osmId);
  const id = nodes.length;
  osmToLocal.set(osmId, id);
  nodes.push([lat, lng]);
  adjSets.push(new Set());
  return id;
}

function link(a, b) {
  if (a === b) return;
  adjSets[a].add(b);
  adjSets[b].add(a);
}

for (const way of raw.elements) {
  const ids = way.nodes || [];
  const geom = way.geometry || [];
  if (ids.length < 2 || ids.length !== geom.length) continue;
  let prev = null;
  for (let i = 0; i < ids.length; i += 1) {
    const id = localId(ids[i], geom[i].lat, geom[i].lon);
    if (prev !== null) link(prev, id);
    prev = id;
  }
}

const keep = new Set();
for (let i = 0; i < nodes.length; i += 1) {
  if (adjSets[i].size !== 2) keep.add(i);
}

const simpleNodes = [];
const simpleIndex = new Map();
function simpleId(oldId) {
  if (simpleIndex.has(oldId)) return simpleIndex.get(oldId);
  const id = simpleNodes.length;
  simpleIndex.set(oldId, id);
  simpleNodes.push([Number(nodes[oldId][0].toFixed(5)), Number(nodes[oldId][1].toFixed(5))]);
  return id;
}

const edges = [];
const seen = new Set();
for (const start of keep) {
  for (const next of adjSets[start]) {
    let prev = start;
    let cur = next;
    const geom = [nodes[start], nodes[next]];
    while (!keep.has(cur)) {
      const nbrs = [...adjSets[cur]];
      const ahead = nbrs[0] === prev ? nbrs[1] : nbrs[0];
      if (ahead === undefined) break;
      prev = cur;
      cur = ahead;
      geom.push(nodes[cur]);
    }
    const a = simpleId(start);
    const b = simpleId(cur);
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (seen.has(key) || a === b) continue;
    seen.add(key);
    const slim = geom.filter((_, i) => i === 0 || i === geom.length - 1 || i % 3 === 0)
      .map(([lat, lng]) => [Number(lat.toFixed(5)), Number(lng.toFixed(5))]);
    edges.push([a, b, slim]);
  }
}

const adj = Array.from({ length: simpleNodes.length }, () => []);
edges.forEach((edge, i) => {
  adj[edge[0]].push(i);
  adj[edge[1]].push(i);
});

fs.writeFileSync("data/hk-roads.json", JSON.stringify({ nodes: simpleNodes, edges, adj }));
console.log("nodes", simpleNodes.length, "edges", edges.length);
