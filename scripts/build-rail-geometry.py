#!/usr/bin/env python3
"""HKPulseLive real MTR + Light Rail track geometry build. Stdlib only.

Trains used to interpolate station-to-station straight chords. This build
extracts the real railway alignments from OpenStreetMap so a train can be
placed by arc length along the actual track (tunnels, viaducts, the
Disneyland / South Island / Tseung Kwan O curves, Light Rail street
alignments, ...).

Source: OpenStreetMap Hong Kong extract (Geofabrik PBF).
  (c) OpenStreetMap contributors, ODbL 1.0 -- attribution required,
  share-alike for derived databases.
  https://download.geofabrik.de/asia/china/hong-kong-latest.osm.pbf

Inputs:
  data/transit.json   route-directions (mode mtr/lrt) + stop sequence.
                      Note 42 MTR/LRT stops have null lat/lng there, so
                      station anchors cannot come from transit.json alone.
  OSM PBF             resolved as: --input PATH, else
                      ../../hkpulselive-opendata-places/raw/*.osm.pbf
                      (the sibling places build's cached extract,
                      hong-kong-261222.osm.pbf, retrieved 2026-12-23),
                      else ../raw/*.osm.pbf. No download is attempted;
                      fetch the Geofabrik extract above and pass --input
                      to refresh.

Method:
  1. Parse railway=subway/light_rail/rail ways into a node graph over
     shared OSM nodes. service=yard/siding/spur ways are kept but heavily
     penalised (depots/sidings are not running lines, yet some termini
     platforms and short running stretches are tagged that way, and
     excluding them disconnects e.g. TCL westbound at Lai King and the
     LRT termini at Tin Yat / Yau Oi); crossovers are penalised lightly.
  2. Parse type=route, route=subway/light_rail relations whose ref is one
     of the transit.json MTR line codes / LRT route numbers. For each
     transit route-direction, pick the relation whose stop-name sequence
     best aligns (contiguous, fuzzy on name variants such as 茘景/荔景)
     with the transit stop sequence. That covers exact directions, the
     705/706 halves of the Tin Shui Wai circular relations, and short
     workings such as TKL 康城>調景嶺 (a subsequence of 康城>北角).
     Relation stop members are public_transport=stop_position nodes that
     sit ON the track, so they are exact anchors even for the 42 stops
     whose transit.json coordinates are null.
  3. Between consecutive station anchors, run A* over the track graph.
     Edge cost = length. A way that is a member of the chosen route
     relation costs its length (the relation defines the running line,
     whatever its service tag); other ways are multiplied up, more so
     for crossovers, sidings/yards, and the wrong railway type for the
     mode -- so the path follows that line's own running track (correct
     direction track, no Racecourse branch, no depot loop) while still
     being able to bridge small OSM gaps.
  4. Missing anchors (e.g. a terminus stop absent from its relation) are
     filled from stop nodes of other relations with the same ref, then by
     snapping the transit.json coordinate to the nearest track node.
     Only if a segment still cannot be routed is that segment emitted as
     a straight chord and listed under fallbackSegments / the manifest.
  5. Each inter-station segment is Douglas-Peucker simplified
     (--simplify-m, default 12 m) with station anchors always kept, and
     coordinates quantised to 5 dp, matching the rest of the site data.

Outputs:
  data/rail-geometry.json
    {"meta": {...},
     "lines": {"<mode>:<routeName>:<from>><to>":
                 {"points": [[lat, lng], ...],
                  "stopDistKm": [arc-length km of each stop, monotonic,
                                 first 0, last = total length],
                  "source": "osm-route-relation" | "osm-track-graph" |
                            "chord-fallback",
                  "pointCount": n, "lengthKm": km,
                  "fallbackSegments": [...]  # only when non-empty
                 }}}
    Keys match transit.json mtr/lrt route-directions exactly. To place a
    train between stops i and i+1 at fraction f, interpolate along points
    at arc length stopDistKm[i] + f * (stopDistKm[i+1] - stopDistKm[i]).
  data/rail-manifest.json
    Per-line source, relation id, point counts, track km vs station-chord
    km, max deviation of the polyline from the station chords, station
    projection distances, approximated (chord) segments, provenance and
    ODbL attribution.

The pure-Python PBF reader is adapted from scripts/build-roads.py /
build-places.py (same project); no osmium/ogr2ogr/GDAL is required.
"""
import argparse, collections, datetime, gzip, hashlib, heapq, json, math
import os, re, struct, sys, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.dirname(HERE)                       # .../hkpulselive-opendata/src
WORKSPACE = os.path.dirname(os.path.dirname(SRC))  # ~/workspace
SIBLING_RAW = os.path.join(WORKSPACE, "hkpulselive-opendata-places", "raw")
GEOFABRIK_URL = ("https://download.geofabrik.de/asia/china/"
                 "hong-kong-latest.osm.pbf")
# Sibling cache provenance, as recorded by build-roads.py.
SIBLING_RETRIEVED = "2026-12-23"

TRACK_TYPES = {"subway", "light_rail", "rail"}
# Non-relation ways with these service tags are penalised, not excluded
# (see module docstring): factor multiplies the non-relation factor.
SERVICE_FACTOR = {"crossover": 2.0, "siding": 4.0, "spur": 4.0,
                  "yard": 10.0}
# Preferred railway types per mode; other types remain routable at a
# penalty so an oddly tagged stretch cannot disconnect a line.
PREFERRED_TYPES = {"mtr": {"subway", "rail"}, "lrt": {"light_rail"}}
NON_RELATION_FACTOR = 3.0
WRONG_TYPE_FACTOR = 5.0
# A routed segment longer than this vs its station chord is treated as a
# routing failure (wrong branch / depot loop) and chorded instead.
MAX_SEGMENT_RATIO = 3.0
MAX_SEGMENT_EXCESS_M = 2000.0

# ---------------------------------------------------------------- PBF reader
# Adapted from scripts/build-roads.py (itself adapted from build-places.py).
def _varint(buf, pos):
    result = 0; shift = 0
    while True:
        b = buf[pos]; pos += 1
        result |= (b & 0x7F) << shift
        if not b & 0x80: return result, pos
        shift += 7

def _fields(buf):
    pos, n = 0, len(buf)
    while pos < n:
        key, pos = _varint(buf, pos)
        field, wire = key >> 3, key & 7
        if wire == 0:
            val, pos = _varint(buf, pos); yield field, wire, val
        elif wire == 2:
            ln, pos = _varint(buf, pos)
            yield field, wire, buf[pos:pos + ln]; pos += ln
        elif wire == 5:
            yield field, wire, buf[pos:pos + 4]; pos += 4
        elif wire == 1:
            yield field, wire, buf[pos:pos + 8]; pos += 8
        else:
            raise ValueError(f"bad wire type {wire}")

def _packed(buf):
    pos, n, out = 0, len(buf), []
    while pos < n:
        v, pos = _varint(buf, pos); out.append(v)
    return out

def _zz(v): return (v >> 1) ^ -(v & 1)

def pbf_blocks(path):
    """Yield (strings, groups, granularity, lat_off, lon_off)."""
    with open(path, "rb") as f:
        data = f.read()
    pos, n = 0, len(data)
    while pos < n:
        hlen = struct.unpack(">I", data[pos:pos + 4])[0]; pos += 4
        header = data[pos:pos + hlen]; pos += hlen
        btype, dsize = None, None
        for field, wire, val in _fields(header):
            if field == 1: btype = val.decode()
            elif field == 3: dsize = val
        blob = data[pos:pos + dsize]; pos += dsize
        if btype != "OSMData":
            continue
        raw = None
        for field, wire, val in _fields(blob):
            if field == 1: raw = val
            elif field == 3: raw = zlib.decompress(val)
        strings, groups = [], []
        gran, lat_off, lon_off = 100, 0, 0
        for field, wire, val in _fields(raw):
            if field == 1:
                for sf, sw, sv in _fields(val):
                    if sf == 1: strings.append(sv.decode("utf-8", "replace"))
            elif field == 2:
                for gf, gw, gv in _fields(val):
                    kind = {1: "node", 2: "dense", 3: "way",
                            4: "relation"}.get(gf)
                    if kind: groups.append((kind, gv))
            elif field == 17: gran = val
            elif field == 18: lat_off = _zz(val)
            elif field == 19: lon_off = _zz(val)
        yield strings, groups, gran, lat_off, lon_off

def _tags(strings, keys, vals):
    return {strings[k]: strings[v] for k, v in zip(keys, vals)}

def parse_way(buf, strings):
    wid = 0; keys = vals = refs = []
    for field, wire, val in _fields(buf):
        if field == 1: wid = val
        elif field == 2: keys = _packed(val)
        elif field == 3: vals = _packed(val)
        elif field == 8: refs = [_zz(v) for v in _packed(val)]
    out, acc = [], 0
    for r in refs: acc += r; out.append(acc)
    return wid, out, _tags(strings, keys, vals)

def parse_relation(buf, strings):
    rid = 0; keys = vals = roles = memids = types = []
    for field, wire, val in _fields(buf):
        if field == 1: rid = val
        elif field == 2: keys = _packed(val)
        elif field == 3: vals = _packed(val)
        elif field == 8: roles = _packed(val)
        elif field == 9: memids = [_zz(v) for v in _packed(val)]
        elif field == 10: types = _packed(val)
    members, acc = [], 0
    for i in range(len(memids)):
        acc += memids[i]
        members.append((types[i] if i < len(types) else 0, acc,
                        strings[roles[i]] if i < len(roles) else ""))
    return rid, members, _tags(strings, keys, vals)

def parse_nodes(buf_list, strings, gran, lat_off, lon_off,
                wanted_coords, wanted_tags, coords, node_tags):
    """Collect coords for wanted_coords and tags for wanted_tags."""
    for kind, buf in buf_list:
        if kind == "dense":
            ids = lats = lons = kv = None
            for field, wire, val in _fields(buf):
                if field == 1: ids = [_zz(v) for v in _packed(val)]
                elif field == 8: lats = [_zz(v) for v in _packed(val)]
                elif field == 9: lons = [_zz(v) for v in _packed(val)]
                elif field == 10: kv = _packed(val)
            nid = lat = lon = 0; kvi = 0
            for i in range(len(ids)):
                nid += ids[i]; lat += lats[i]; lon += lons[i]
                if kv is not None:
                    start = kvi
                    while kvi < len(kv) and kv[kvi] != 0:
                        kvi += 2
                    if nid in wanted_tags:
                        node_tags[nid] = {
                            strings[kv[j]]: strings[kv[j + 1]]
                            for j in range(start, kvi, 2)}
                    kvi += 1
                if nid in wanted_coords:
                    coords[nid] = (1e-9 * (lat_off + gran * lat),
                                   1e-9 * (lon_off + gran * lon))
        elif kind == "node":
            nid = lat = lon = 0; keys = vals = []
            for field, wire, val in _fields(buf):
                if field == 1: nid = _zz(val)
                elif field == 2: keys = _packed(val)
                elif field == 3: vals = _packed(val)
                elif field == 8: lat = _zz(val)
                elif field == 9: lon = _zz(val)
            if nid in wanted_coords:
                coords[nid] = (1e-9 * (lat_off + gran * lat),
                               1e-9 * (lon_off + gran * lon))
            if nid in wanted_tags:
                node_tags[nid] = _tags(strings, keys, vals)

# ---------------------------------------------------------------- geometry
LAT0 = math.radians(22.35)
MX = 111320.0 * math.cos(LAT0)   # metres per degree lng
MY = 110540.0                    # metres per degree lat (approx)

def dist_m(p, q):
    return math.hypot((p[1] - q[1]) * MX, (p[0] - q[0]) * MY)

def polyline_length_m(pts):
    return sum(dist_m(a, b) for a, b in zip(pts, pts[1:]))

def _perp_dist_m(p, a, b):
    ax, ay = a[1] * MX, a[0] * MY
    bx, by = b[1] * MX, b[0] * MY
    px, py = p[1] * MX, p[0] * MY
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy)
                     / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))

def simplify_dp(pts, tol_m):
    """Douglas-Peucker; endpoints always kept. Iterative."""
    n = len(pts)
    if n <= 2 or tol_m <= 0:
        return list(pts)
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        i, j = stack.pop()
        if j <= i + 1:
            continue
        worst, worst_d = -1, tol_m
        for k in range(i + 1, j):
            d = _perp_dist_m(pts[k], pts[i], pts[j])
            if d > worst_d:
                worst, worst_d = k, d
        if worst >= 0:
            keep[worst] = True
            stack.append((i, worst)); stack.append((worst, j))
    return [p for p, k in zip(pts, keep) if k]

def q5(x):
    return round(x, 5)

# ---------------------------------------------------------------- names
def norm_name(name):
    if not name:
        return ""
    s = name.replace("（", "(").replace("）", ")").replace("茘", "荔")
    s = re.sub(r"\s+", "", s)
    for suffix in ("輕鐵站", "站"):
        if s.endswith(suffix) and len(s) > len(suffix):
            s = s[: -len(suffix)]
            break
    return s

def names_match(a, b):
    """Equal after normalisation, tolerating U+FFFD corruption in OSM
    name:zh (e.g. one ISL stop is tagged '��后' for 天后)."""
    a, b = norm_name(a), norm_name(b)
    if a == b:
        return True
    if len(a) == len(b) and ("�" in a or "�" in b):
        return all(x == y or x == "�" or y == "�" for x, y in zip(a, b))
    return False

def stop_node_name(tags):
    for key in ("name:zh-Hant", "name:zh", "name"):
        if tags.get(key):
            # 'name' is usually '<zh> <en>'; keep the zh head.
            return tags[key].split(" ")[0] if key == "name" else tags[key]
    return ""

# ---------------------------------------------------------------- input
def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

def resolve_pbf(opts):
    """Return (path, origin_description, retrieved_date_or_None)."""
    if opts.input:
        return opts.input, "--input argument", None
    if os.path.isdir(SIBLING_RAW):
        cached = sorted(f for f in os.listdir(SIBLING_RAW)
                        if f.endswith(".osm.pbf"))
        if cached:
            return (os.path.join(SIBLING_RAW, cached[-1]),
                    "sibling hkpulselive-opendata-places cache",
                    SIBLING_RETRIEVED)
    local_raw = os.path.join(SRC, "raw")
    if os.path.isdir(local_raw):
        cached = sorted(f for f in os.listdir(local_raw)
                        if f.endswith(".osm.pbf"))
        if cached:
            return os.path.join(local_raw, cached[-1]), "cached in raw/", None
    raise SystemExit(
        "no OSM extract found; download " + GEOFABRIK_URL +
        " and pass --input PATH")

def extract_date(path):
    """Geofabrik dated extracts are named ...-YYMMDD.osm.pbf."""
    m = re.search(r"-(\d{2})(\d{2})(\d{2})\.osm\.pbf$", os.path.basename(path))
    if m:
        return f"20{m.group(1)}-{m.group(2)}-{m.group(3)}"
    return None

# ---------------------------------------------------------------- routing
def route_segment(adj, coords, start, goal, relation_ways, mode):
    """A* over the track graph. Returns (node_id_path, length_m,
    non_relation_m, wrong_type_m) or None."""
    if start == goal:
        return [start], 0.0, 0.0, 0.0
    if start not in adj or goal not in adj:
        return None
    preferred = PREFERRED_TYPES[mode]
    goal_xy = coords[goal]
    # heap entries: (f, g, node); prev: node -> (parent, way_id, len_m)
    best = {start: 0.0}
    prev = {}
    heap = [(dist_m(coords[start], goal_xy), 0.0, start)]
    settled = set()
    while heap:
        f, g, u = heapq.heappop(heap)
        if u in settled:
            continue
        settled.add(u)
        if u == goal:
            break
        for v, length, way_id, railway, service in adj[u]:
            if relation_ways is not None and way_id in relation_ways:
                factor = 1.0
            else:
                factor = NON_RELATION_FACTOR
                factor *= SERVICE_FACTOR.get(service, 1.0)
                if railway not in preferred:
                    factor *= WRONG_TYPE_FACTOR
            ng = g + length * factor
            if ng < best.get(v, math.inf) - 1e-9:
                best[v] = ng
                prev[v] = (u, way_id, length, railway)
                heapq.heappush(
                    heap, (ng + dist_m(coords[v], goal_xy), ng, v))
    if goal not in prev and goal != start:
        return None
    path = [goal]
    total = non_rel = wrong = 0.0
    u = goal
    while u != start:
        parent, way_id, length, railway = prev[u]
        total += length
        if relation_ways is not None and way_id not in relation_ways:
            non_rel += length
        if railway not in preferred:
            wrong += length
        u = parent
        path.append(u)
    path.reverse()
    return path, total, non_rel, wrong

# ---------------------------------------------------------------- build
def build(opts):
    transit_path = opts.transit or os.path.join(SRC, "data", "transit.json")
    with open(transit_path, encoding="utf-8") as f:
        transit = json.load(f)
    stops = transit["stops"]
    routes = [r for r in transit["routes"] if r["mode"] in ("mtr", "lrt")]
    needed_refs = {r["name"] for r in routes}
    print(f"transit route-directions: {len(routes)} "
          f"({collections.Counter(r['mode'] for r in routes)})",
          file=sys.stderr)

    pbf_path, origin, retrieved = resolve_pbf(opts)
    print(f"input: {pbf_path} ({origin})", file=sys.stderr)

    # ---- pass 1: track ways + relevant route relations
    track_ways = {}          # wid -> (refs, railway, service)
    relations = []           # {id, ref, route, from, to, stop_nodes, way_ids}
    way_stats = collections.Counter()
    for strings, groups, gran, la, lo in pbf_blocks(pbf_path):
        for kind, buf in groups:
            if kind == "way":
                wid, refs, tags = parse_way(buf, strings)
                railway = tags.get("railway")
                if railway in TRACK_TYPES:
                    service = tags.get("service")
                    way_stats[(railway, service)] += 1
                    if len(refs) >= 2:
                        track_ways[wid] = (refs, railway, service)
            elif kind == "relation":
                rid, members, tags = parse_relation(buf, strings)
                if (tags.get("type") == "route"
                        and tags.get("route") in ("subway", "light_rail")
                        and tags.get("ref") in needed_refs):
                    relations.append({
                        "id": rid,
                        "ref": tags["ref"],
                        "route": tags["route"],
                        "from": tags.get("from", ""),
                        "to": tags.get("to", ""),
                        "stop_nodes": [mid for ty, mid, role in members
                                       if ty == 0 and "stop" in role],
                        "way_ids": {mid for ty, mid, role in members
                                    if ty == 1 and role == ""},
                    })
    print(f"track ways kept: {len(track_ways)}  "
          f"route relations: {len(relations)}", file=sys.stderr)

    # ---- pass 2: coordinates for track nodes, tags for relation stops
    wanted_coords = set()
    for refs, _, _ in track_ways.values():
        wanted_coords.update(refs)
    wanted_tags = set()
    for rel in relations:
        wanted_tags.update(rel["stop_nodes"])
    wanted_coords |= wanted_tags
    coords, node_tags = {}, {}
    for strings, groups, gran, la, lo in pbf_blocks(pbf_path):
        parse_nodes(groups, strings, gran, la, lo,
                    wanted_coords, wanted_tags, coords, node_tags)
    print(f"node coords resolved: {len(coords)}/{len(wanted_coords)}  "
          f"stop tags: {len(node_tags)}/{len(wanted_tags)}",
          file=sys.stderr)

    for rel in relations:
        rel["stop_names"] = [stop_node_name(node_tags.get(nid, {}))
                             for nid in rel["stop_nodes"]]
    # Pool of stop nodes per ref+name, for filling missing anchors.
    stop_pool = collections.defaultdict(list)   # (ref, norm_name) -> [nid]
    for rel in relations:
        for nid, name in zip(rel["stop_nodes"], rel["stop_names"]):
            if nid in coords:
                stop_pool[(rel["ref"], norm_name(name))].append(nid)

    # ---- track graph adjacency: node -> [(nbr, len_m, way_id, type, svc)]
    adj = collections.defaultdict(list)
    for wid, (refs, railway, service) in track_ways.items():
        for a, b in zip(refs, refs[1:]):
            if a == b or a not in coords or b not in coords:
                continue
            length = dist_m(coords[a], coords[b])
            adj[a].append((b, length, wid, railway, service))
            adj[b].append((a, length, wid, railway, service))
    print(f"track graph nodes: {len(adj)}", file=sys.stderr)

    # Nearest-track-node index (grid) for coordinate snapping fallback.
    grid = collections.defaultdict(list)
    for nid in adj:
        lat, lng = coords[nid]
        grid[(int(lat / 0.01), int(lng / 0.01))].append(nid)

    def nearest_track_node(pt, mode, max_m=600.0):
        preferred = PREFERRED_TYPES[mode]
        best_nid, best_d = None, max_m
        ci, cj = int(pt[0] / 0.01), int(pt[1] / 0.01)
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for nid in grid.get((ci + di, cj + dj), ()):
                    if not any(e[3] in preferred for e in adj[nid]):
                        continue
                    d = dist_m(pt, coords[nid])
                    if d < best_d:
                        best_nid, best_d = nid, d
        return best_nid, (best_d if best_nid is not None else None)

    # ---- per route-direction
    lines = {}
    manifest_lines = {}
    totals = collections.Counter()
    for route in routes:
        mode, name = route["mode"], route["name"]
        key = f"{mode}:{name}:{route['from']}>{route['to']}"
        stop_rows = [stops[i] for i in route["stops"]]
        stop_names = [row[1] for row in stop_rows]
        stop_coords = [(row[2], row[3]) if row[2] is not None else None
                       for row in stop_rows]
        n = len(stop_names)

        # Choose the best-aligning relation of the same ref.
        want_route = "subway" if mode == "mtr" else "light_rail"
        best = None   # (score_tuple, relation, offset, matched_indices)
        for rel in relations:
            if rel["ref"] != name or rel["route"] != want_route:
                continue
            rel_names = rel["stop_names"]
            for offset in range(-(n - 1), len(rel_names)):
                matched = [i for i in range(n)
                           if 0 <= offset + i < len(rel_names)
                           and names_match(stop_names[i],
                                           rel_names[offset + i])]
                if not matched:
                    continue
                from_to = (norm_name(rel["from"]).startswith(
                               norm_name(route["from"]))
                           and norm_name(rel["to"]).startswith(
                               norm_name(route["to"])))
                score = (len(matched), 1 if from_to else 0,
                         -abs(len(rel_names) - n), -rel["id"])
                if best is None or score > best[0]:
                    best = (score, rel, offset, set(matched))
        relation = best[1] if best else None
        offset = best[2] if best else 0
        matched = best[3] if best else set()
        relation_ways = relation["way_ids"] if relation else None

        # Anchors: OSM track node id per stop, or None.
        anchors = [None] * n
        anchor_source = [None] * n
        if relation:
            for i in matched:
                nid = relation["stop_nodes"][offset + i]
                if nid in adj:
                    anchors[i] = nid
                    anchor_source[i] = "relation-stop"
        # Fill gaps from same-ref relation stop pool, then by snapping.
        for i in range(n):
            if anchors[i] is not None:
                continue
            candidates = [nid for nid in
                          stop_pool.get((name, norm_name(stop_names[i])), [])
                          if nid in adj]
            if candidates:
                if stop_coords[i] is not None:
                    ref_pt = stop_coords[i]
                else:
                    neighbour = next(
                        (anchors[j] for j in
                         sorted(range(n), key=lambda j: abs(j - i))
                         if anchors[j] is not None), None)
                    ref_pt = coords[neighbour] if neighbour else None
                anchors[i] = (min(candidates,
                                  key=lambda nid: dist_m(ref_pt, coords[nid]))
                              if ref_pt else candidates[0])
                anchor_source[i] = "same-ref-stop-pool"
            elif stop_coords[i] is not None:
                nid, d = nearest_track_node(stop_coords[i], mode)
                if nid is not None:
                    anchors[i] = nid
                    anchor_source[i] = f"snapped-{d:.0f}m"
        # Anchor coordinate per stop (OSM anchor, else transit coord,
        # else interpolated between known neighbours for chord purposes).
        anchor_pts = []
        for i in range(n):
            if anchors[i] is not None:
                anchor_pts.append(coords[anchors[i]])
            elif stop_coords[i] is not None:
                anchor_pts.append(stop_coords[i])
            else:
                anchor_pts.append(None)
        known = [i for i, p in enumerate(anchor_pts) if p is not None]
        for i in range(n):
            if anchor_pts[i] is None and known:
                prev_i = max([j for j in known if j < i], default=known[0])
                next_i = min([j for j in known if j > i], default=known[-1])
                if prev_i == next_i:
                    anchor_pts[i] = anchor_pts[prev_i]
                else:
                    t = (i - prev_i) / (next_i - prev_i)
                    a, b = anchor_pts[prev_i], anchor_pts[next_i]
                    anchor_pts[i] = (a[0] + t * (b[0] - a[0]),
                                     a[1] + t * (b[1] - a[1]))
                if anchor_source[i] is None:
                    anchor_source[i] = "interpolated"

        # Route each inter-station segment over the track graph.
        def route_one(i, anch):
            """Route segment i given an anchors list. Returns dict with
            raw points, source and lengths; chord when unroutable."""
            a_pt = coords[anch[i]] if anch[i] is not None else anchor_pts[i]
            b_pt = (coords[anch[i + 1]] if anch[i + 1] is not None
                    else anchor_pts[i + 1])
            chord_m = dist_m(a_pt, b_pt)
            seg = {"pts": None, "source": None, "chord_m": chord_m,
                   "non_rel_m": 0.0, "wrong_m": 0.0, "reason": None}
            if anch[i] is not None and anch[i + 1] is not None:
                routed = route_segment(adj, coords, anch[i], anch[i + 1],
                                       relation_ways, mode)
                if routed is not None:
                    path, length_m, non_rel_m, wrong_m = routed
                    seg["non_rel_m"], seg["wrong_m"] = non_rel_m, wrong_m
                    if (length_m <= MAX_SEGMENT_RATIO * chord_m
                            + MAX_SEGMENT_EXCESS_M):
                        seg["pts"] = [coords[nid] for nid in path]
                        seg["source"] = ("relation"
                                         if relation_ways is not None
                                         and non_rel_m == 0
                                         else "track-graph")
                    else:
                        seg["reason"] = (f"chord: routed {length_m:.0f}m "
                                         f"vs chord {chord_m:.0f}m")
                else:
                    seg["reason"] = "chord: no track path"
            else:
                seg["reason"] = "chord: missing anchor"
            if seg["pts"] is None:
                seg["pts"] = [a_pt, b_pt]
                seg["source"] = "chord"
            seg["length_m"] = polyline_length_m(seg["pts"])
            return seg

        segments = [route_one(i, anchors) for i in range(n - 1)]

        # Repair suspicious detours. Occasionally a relation stop node
        # sits on a track the graph cannot reach directly from the
        # previous stop (junction flyover gap), and A* excursions over a
        # crossover and back -- e.g. TKL 調景嶺>將軍澳 routed 2.09 km for
        # a 0.87 km chord. For such segments, retry alternative anchors
        # for the endpoint stops from other same-ref relations (the
        # opposite-direction platform of the same station, within
        # 400 m), accepting a change only when the affected segments
        # shorten by far more than a per-anchor penalty -- so genuine
        # LRT terminus loops (元朗, 屯門碼頭) and curved alignments
        # (康城>將軍澳) are kept.
        original_anchors = list(anchors)
        for _ in range(3):
            suspicious = [i for i, seg in enumerate(segments)
                          if seg["source"] != "chord"
                          and seg["length_m"] > 1.6 * seg["chord_m"] + 300
                          and seg["length_m"] - seg["chord_m"] > 400]
            if not suspicious:
                break
            improved = False
            for i in suspicious:
                affected = [j for j in (i - 1, i, i + 1)
                            if 0 <= j < n - 1]
                current_total = sum(segments[j]["length_m"]
                                    for j in affected)
                cand = []
                for stop_i in (i, i + 1):
                    pool = {anchors[stop_i]}
                    for nid in stop_pool.get(
                            (name, norm_name(stop_names[stop_i])), []):
                        if (nid in adj and anchors[stop_i] is not None
                                and dist_m(coords[nid],
                                           coords[anchors[stop_i]]) <= 400):
                            pool.add(nid)
                    cand.append(sorted(pool))
                best_alt = None   # (evaluated_total, anch, new_segments)
                for a0 in cand[0]:
                    for a1 in cand[1]:
                        if a0 == anchors[i] and a1 == anchors[i + 1]:
                            continue
                        anch = list(anchors)
                        anch[i], anch[i + 1] = a0, a1
                        new_segs = {j: route_one(j, anch) for j in affected}
                        if any(new_segs[j]["source"] == "chord"
                               for j in affected):
                            continue
                        penalty = 700 * sum(
                            1 for stop_i in (i, i + 1)
                            if anch[stop_i] != original_anchors[stop_i])
                        total = (sum(new_segs[j]["length_m"]
                                     for j in affected) + penalty)
                        if best_alt is None or total < best_alt[0]:
                            best_alt = (total, anch, new_segs)
                if best_alt is not None and best_alt[0] < current_total - 200:
                    _, anchors, new_segs = best_alt
                    for j, seg in new_segs.items():
                        segments[j] = seg
                    for stop_i in (i, i + 1):
                        if anchors[stop_i] != original_anchors[stop_i]:
                            anchor_source[stop_i] = "alt-anchor-repair"
                            anchor_pts[stop_i] = coords[anchors[stop_i]]
                    improved = True
            if not improved:
                break

        # Assemble simplified points, stats and fallback list.
        points = []            # simplified [lat, lng] tuples
        stop_dist_m = []
        fallback_segments = []
        segment_stats = []
        chord_total_m = 0.0
        max_deviation_m = 0.0
        for i, seg in enumerate(segments):
            a_pt, b_pt = anchor_pts[i], anchor_pts[i + 1]
            chord_m = seg["chord_m"]
            chord_total_m += chord_m
            if seg["source"] == "chord":
                fallback_segments.append({
                    "from": stop_names[i], "to": stop_names[i + 1],
                    "reason": seg["reason"],
                    "chordKm": round(chord_m / 1000, 3)})
            seg_pts = simplify_dp(seg["pts"], opts.simplify_m)
            # Deviation of the (simplified) alignment from the chord.
            deviation = max((_perp_dist_m(p, a_pt, b_pt) for p in seg_pts),
                            default=0.0)
            max_deviation_m = max(max_deviation_m, deviation)
            segment_stats.append({
                "from": stop_names[i], "to": stop_names[i + 1],
                "source": seg["source"],
                "lengthKm": round(polyline_length_m(seg_pts) / 1000, 3),
                "chordKm": round(chord_m / 1000, 3),
                "maxDeviationM": round(deviation, 1),
                "nonRelationKm": round(seg["non_rel_m"] / 1000, 3),
                "wrongTypeKm": round(seg["wrong_m"] / 1000, 3),
            })
            if i == 0:
                points.extend(seg_pts)
                stop_dist_m.append(0.0)
            else:
                points.extend(seg_pts[1:])
            # Arc length up to this segment's end anchor. Recomputed from
            # the assembled points below once quantised; store index.
            stop_dist_m.append(len(points) - 1)  # point index, for now

        # Quantise + dedupe consecutive points, tracking anchor indices.
        qpoints, anchor_index = [], []
        index_map = {}
        for idx, p in enumerate(points):
            qp = (q5(p[0]), q5(p[1]))
            if qpoints and qp == qpoints[-1]:
                index_map[idx] = len(qpoints) - 1
            else:
                index_map[idx] = len(qpoints)
                qpoints.append(qp)
        anchor_index = [index_map[0]] + [index_map[i]
                                         for i in stop_dist_m[1:]]
        cumulative = [0.0]
        for a, b in zip(qpoints, qpoints[1:]):
            cumulative.append(cumulative[-1] + dist_m(a, b))
        total_m = cumulative[-1] if cumulative else 0.0
        stop_dist_km = [round(cumulative[idx] / 1000, 4)
                        for idx in anchor_index]
        # Enforce strictly increasing (guards a zero-length segment after
        # quantisation); the nudge is 0.1 m, far below display precision.
        for i in range(1, len(stop_dist_km)):
            if stop_dist_km[i] <= stop_dist_km[i - 1]:
                stop_dist_km[i] = round(stop_dist_km[i - 1] + 0.0001, 4)
        if stop_dist_km:
            stop_dist_km[0] = 0.0

        chord_km = chord_total_m / 1000
        length_km = total_m / 1000
        fallback_km = sum(s["chordKm"] for s in fallback_segments)
        if fallback_segments and fallback_km > 0.5 * max(length_km, 1e-9):
            source = "chord-fallback"
        elif relation is not None and len(matched) >= max(2, n - 1):
            source = "osm-route-relation"
        else:
            source = "osm-track-graph"

        # Station distances: transit.json coord -> this stop's OSM
        # anchor on the polyline (anchor distance), and -> nearest point
        # anywhere on the polyline (projection). Large values are
        # transit.json coordinate errors (bus-stop matches, e.g.
        # 鍾屋村 is ~7.8 km from its LRT station), not geometry errors:
        # the anchor is the relation stop_position node on the track.
        proj, anchor_d = [], []
        for i in range(n):
            if stop_coords[i] is None:
                continue
            d = min((_perp_dist_m(stop_coords[i], a, b)
                     for a, b in zip(qpoints, qpoints[1:])),
                    default=None)
            if d is not None:
                proj.append((stop_names[i], d))
            anchor_d.append((stop_names[i],
                             dist_m(stop_coords[i], anchor_pts[i])))
        max_proj = max((d for _, d in proj), default=None)
        max_anchor_d = max((d for _, d in anchor_d), default=None)
        over_150 = [nm for nm, d in anchor_d if d > 150]

        lines[key] = {
            "points": [[lat, lng] for lat, lng in qpoints],
            "stopDistKm": stop_dist_km,
            "source": source,
            "pointCount": len(qpoints),
            "lengthKm": round(length_km, 3),
        }
        if fallback_segments:
            lines[key]["fallbackSegments"] = fallback_segments
        manifest_lines[key] = {
            "mode": mode, "name": name,
            "from": route["from"], "to": route["to"],
            "stops": n,
            "source": source,
            "osmRelationId": relation["id"] if relation else None,
            "osmRelationFromTo": ([relation["from"], relation["to"]]
                                  if relation else None),
            "relationStopsMatched": len(matched),
            "anchorSources": dict(collections.Counter(
                s.split("-")[0] if s and s.startswith("snapped") else s
                for s in anchor_source)),
            "pointCount": len(qpoints),
            "lengthKm": round(length_km, 3),
            "chordKm": round(chord_km, 3),
            "lengthVsChord": (round(length_km / chord_km, 3)
                              if chord_km else None),
            "maxDeviationFromChordM": round(max_deviation_m, 1),
            "maxStationProjectionM": (round(max_proj, 1)
                                      if max_proj is not None else None),
            "maxStationAnchorDistanceM": (round(max_anchor_d, 1)
                                          if max_anchor_d is not None
                                          else None),
            "stationsAnchorOver150m": over_150,
            "stopsWithoutTransitCoords":
                [stop_names[i] for i in range(n)
                 if stop_coords[i] is None],
            "fallbackSegments": fallback_segments,
            "segments": segment_stats,
        }
        totals["routes"] += 1
        totals["points"] += len(qpoints)
        totals[f"source:{source}"] += 1
        totals["fallbackSegments"] += len(fallback_segments)
        print(f"{key}: {source} rel={relation['id'] if relation else '-'} "
              f"matched={len(matched)}/{n} pts={len(qpoints)} "
              f"len={length_km:.2f}km chord={chord_km:.2f}km "
              f"maxDev={max_deviation_m:.0f}m "
              f"maxProj={max_proj:.0f}m" if max_proj is not None else
              f"{key}: {source} pts={len(qpoints)} len={length_km:.2f}km",
              file=sys.stderr)

    # ---- validation (fail loudly; never ship silently broken geometry)
    errors = validate(transit, routes, lines)
    if errors:
        raise SystemExit("VALIDATION FAILED:\n" + "\n".join(errors[:50]))

    generated = datetime.date.today().isoformat()
    meta = {
        "generated": generated,
        "source": "OpenStreetMap Hong Kong extract (Geofabrik), "
                  "route relations + railway track graph",
        "sourceUrl": GEOFABRIK_URL,
        "licence": "ODbL 1.0 -- (c) OpenStreetMap contributors; "
                   "attribution required, share-alike for derived databases",
        "extractFile": os.path.basename(pbf_path),
        "extractDate": extract_date(pbf_path),
        "retrieved": retrieved,
        "keyFormat": "<mode>:<routeName>:<from>><to>, matching "
                     "transit.json mtr/lrt route-directions exactly",
        "points": "[lat, lng] quantised to 5 decimal places, ordered in "
                  "travel direction, station anchors included",
        "stopDistKm": "arc-length km along points of each stop in "
                      "transit.json stop order; monotonic increasing, "
                      "first 0, last = lengthKm",
        "simplifyM": opts.simplify_m,
        "routes": totals["routes"],
        "pointsTotal": totals["points"],
    }
    out_dir = opts.out_dir or os.path.join(SRC, "data")
    os.makedirs(out_dir, exist_ok=True)
    geometry = {"meta": meta, "lines": lines}
    payload = json.dumps(geometry, ensure_ascii=False,
                         separators=(",", ":")).encode("utf-8")
    geometry_path = os.path.join(out_dir, "rail-geometry.json")
    with open(geometry_path, "wb") as f:
        f.write(payload)
    gzip_bytes = len(gzip.compress(payload, compresslevel=9))

    manifest = {
        "generated": generated,
        "source": {
            "name": "OpenStreetMap Hong Kong extract (Geofabrik)",
            "url": GEOFABRIK_URL,
            "inputFile": os.path.basename(pbf_path),
            "inputOrigin": origin,
            "extractDate": extract_date(pbf_path),
            "retrieved": retrieved,
            "inputBytes": os.path.getsize(pbf_path),
            "inputSha256": sha256(pbf_path),
            "licence": meta["licence"],
            "attribution": "(c) OpenStreetMap contributors",
        },
        "method": ("Per route-direction: best-aligning OSM route relation "
                   "(ref = MTR line code / LRT route number) supplies "
                   "stop_position anchors on the track and preferred "
                   "ways; A* over the railway=subway/light_rail/rail "
                   "track graph (service=yard/siding/spur and other "
                   "non-relation ways penalised; relation ways cost "
                   "their length) routes "
                   "each inter-station segment; Douglas-Peucker "
                   f"simplification at {opts.simplify_m} m with station "
                   "anchors kept. Chord fallback is per segment only "
                   "and listed in fallbackSegments."),
        "options": {"simplifyM": opts.simplify_m},
        "osmCounts": {
            "trackWaysKept": len(track_ways),
            "trackWaysByTypeAndService": {
                f"{k[0]}:{k[1]}": v for k, v in sorted(
                    way_stats.items(), key=lambda kv: str(kv[0]))},
            "routeRelationsConsidered": len(relations),
            "trackGraphNodes": len(adj),
        },
        "payload": {"rail-geometry.jsonBytes": len(payload),
                    "rail-geometry.jsonGzipBytes": gzip_bytes},
        "totals": dict(totals),
        "lines": manifest_lines,
        "validation": "passed (see validate() in "
                      "scripts/build-rail-geometry.py)",
    }
    manifest_path = os.path.join(out_dir, "rail-manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(json.dumps({"totals": dict(totals), "payload": manifest["payload"]},
                     ensure_ascii=False, indent=1))
    return manifest

def validate(transit, routes, lines):
    errors = []
    expected = {f"{r['mode']}:{r['name']}:{r['from']}>{r['to']}"
                for r in routes}
    if set(lines) != expected:
        errors.append(f"key mismatch: missing={sorted(expected - set(lines))} "
                      f"extra={sorted(set(lines) - expected)}")
    for route in routes:
        key = f"{route['mode']}:{route['name']}:{route['from']}>{route['to']}"
        line = lines.get(key)
        if line is None:
            continue
        pts, dists = line["points"], line["stopDistKm"]
        if line["pointCount"] != len(pts):
            errors.append(f"{key}: pointCount != len(points)")
        if len(pts) < len(route["stops"]):
            errors.append(f"{key}: points {len(pts)} < stops "
                          f"{len(route['stops'])}")
        if len(dists) != len(route["stops"]):
            errors.append(f"{key}: stopDistKm length != stops")
            continue
        if dists[0] != 0.0:
            errors.append(f"{key}: first stopDistKm != 0")
        if any(b <= a for a, b in zip(dists, dists[1:])):
            errors.append(f"{key}: stopDistKm not strictly increasing")
        total_km = polyline_length_m([tuple(p) for p in pts]) / 1000
        if abs(dists[-1] - total_km) > 0.01:
            errors.append(f"{key}: last stopDistKm {dists[-1]} vs "
                          f"polyline {total_km:.3f} km")
        if line["source"] not in ("osm-route-relation", "osm-track-graph",
                                  "chord-fallback"):
            errors.append(f"{key}: bad source {line['source']}")
        for lat, lng in pts:
            if not (22.1 <= lat <= 22.6 and 113.8 <= lng <= 114.5):
                errors.append(f"{key}: point outside HK bbox {lat},{lng}")
                break
    return errors

def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--input", help="path to a .osm.pbf extract")
    ap.add_argument("--transit", help="path to transit.json "
                    "(default data/transit.json beside this script's tree)")
    ap.add_argument("--out-dir", help="write outputs here instead of data/")
    ap.add_argument("--simplify-m", type=float, default=12.0,
                    help="Douglas-Peucker tolerance in metres (default 12)")
    opts = ap.parse_args()
    build(opts)

if __name__ == "__main__":
    main()
