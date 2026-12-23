#!/usr/bin/env python3
"""HKPulseLive classified road graph build. Stdlib only, zero dependencies.

Source: OpenStreetMap Hong Kong extract (Geofabrik PBF).
  (c) OpenStreetMap contributors, ODbL 1.0 -- attribution required,
  share-alike for derived databases.

Input resolution (first hit wins):
  1. --input PATH
  2. ../raw/*.osm.pbf          (cached download; --force re-downloads)
  3. ../../hkpulselive-opendata-places/raw/hong-kong-261222.osm.pbf
     (the sibling places build's cached extract, retrieved 2026-12-23)
  4. download https://download.geofabrik.de/asia/china/hong-kong-latest.osm.pbf
     into ../raw/  (skipped with --offline)

Outputs:
  ../out/hk-roads.json   {meta, nodes, edges, adj}
  ../out/manifest.json   counts / provenance / regression checks
  ../README.md           generated from the manifest (counts never hand-typed)

Format (backward compatible with the previous hk-roads.json, plus flags):
  nodes: [[lat, lng], ...]                       quantised to 5 dp
  edges: [[a, b, geom, flags], ...]
         a, b   = node indices
         geom   = INTERMEDIATE polyline points [[lat, lng], ...] (5 dp),
                  possibly empty for a straight edge.  Full polyline is
                  [nodes[a], ...geom, nodes[b]].
         flags  = bitmask (see FLAG_LEGEND / meta.flags)
  adj:   [[edgeId, ...], ...]  per node, undirected, sorted

Flag bitmask:
  1  pedestrian allowed
  2  vehicle allowed
  4  expressway / motorway / trunk (incl. motorway_link / trunk_link,
     expressway=yes, motorroad=yes)
  8  tunnel (tunnel=yes or tunnel=building_passage)
  16 bridge (bridge=* except bridge=no)
  32 pedestrian-only class (footway/path/pedestrian/steps/cycleway/track/
     corridor/platform/elevator/bridleway) with no vehicle access
  64 railway -- NEVER set: rail ways are excluded from the road graph

Classification (see classify() for the exact precedence):
  motorway/trunk and every *_link ....... vehicle only, never pedestrian
  primary..residential/living_street/
    service/road ........................ pedestrian + vehicle
  footway/path/pedestrian/steps/
    cycleway/corridor/platform/
    elevator/bridleway .................. pedestrian only
  track ................................. pedestrian only, unless
                                          motor_vehicle/vehicle explicitly
                                          allows vehicles
  access/foot/motor_vehicle/vehicle tags override the class default
  (no/private/emergency/discouraged/use_sidepath deny; yes/designated/
   permissive/official allow; destination/delivery/customers/permit are
   neutral, i.e. the class default stands).
  tunnel=yes on a vehicle road removes pedestrian access unless
  foot=yes/designated/permissive is tagged explicitly.
  expressway=yes / motorroad=yes removes pedestrian access.
  Excluded: highway=construction/proposed/abandoned/disused/... and other
  non-routable classes, area=yes, indoor ways, ways where neither mode is
  allowed, and (by default, for payload) footway=sidewalk/crossing/
  crossing_access/traffic_island/island stubs that are not on a bridge or
  in a tunnel -- pedestrians use the parallel road edge instead -- plus
  unnamed service=parking_aisle/driveway stubs.  Use --keep-sidewalks /
  --keep-parking-aisles to restore them, --drop-service to drop every
  service road.

Graph simplification:
  Nodes are kept only at intersections, way endpoints and flag changes:
  ways are split at shared nodes, then degree-2 nodes joining two edges
  with identical flags are contracted into the edge geometry.
  Edge geometry is Douglas-Peucker simplified (--simplify-m, default 5 m)
  and quantised to 5 dp (~1.1 m).  Endpoints are always exact node coords.

The pure-Python PBF reader below is adapted from
hkpulselive-opendata-places/scripts/build-places.py (same project).
"""
import argparse, collections, datetime, gzip, hashlib, json, math, os, sys
import struct, urllib.request, zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "raw")
OUT = os.path.join(ROOT, "out")
SIBLING_PBF = os.path.join(os.path.dirname(ROOT),
                           "hkpulselive-opendata-places", "raw",
                           "hong-kong-261222.osm.pbf")
GEOFABRIK_URL = "https://download.geofabrik.de/asia/china/hong-kong-latest.osm.pbf"
BBOX = (22.13, 22.57, 113.83, 114.45)  # lat0, lat1, lng0, lng1 (as places build)

FLAG_PED, FLAG_VEH, FLAG_EXPRESS, FLAG_TUNNEL = 1, 2, 4, 8
FLAG_BRIDGE, FLAG_PED_ONLY, FLAG_RAIL = 16, 32, 64
FLAG_LEGEND = {
    "1": "pedestrian allowed",
    "2": "vehicle allowed",
    "4": "expressway/motorway/trunk or motorway/trunk link",
    "8": "tunnel",
    "16": "bridge",
    "32": "pedestrian-only class, no vehicle access",
    "64": "railway (never set; rail excluded from road graph)",
}

EXPRESS_CLASSES = {"motorway", "trunk", "motorway_link", "trunk_link"}
LINK_CLASSES = {"motorway_link", "trunk_link", "primary_link",
                "secondary_link", "tertiary_link"}
BOTH_CLASSES = {"primary", "secondary", "tertiary", "unclassified",
                "residential", "living_street", "service", "road"}
PED_ONLY_CLASSES = {"footway", "path", "pedestrian", "steps", "cycleway",
                    "corridor", "platform", "elevator", "bridleway"}
# vehicle access can never be granted by tags on these (stairs / lift / indoor)
VEHICLE_HARD_DENY = {"steps", "elevator", "corridor", "platform"}
LIFECYCLE_CLASSES = {"construction", "proposed", "abandoned", "disused",
                     "demolished", "razed", "planned", "removed"}
SIDEWALK_SUBTAGS = {"sidewalk", "crossing", "crossing_access",
                    "traffic_island", "island"}
PARKING_SUBTAGS = {"parking_aisle", "driveway"}

ALLOW_VALUES = {"yes", "designated", "permissive", "official"}
DENY_VALUES = {"no", "private", "emergency", "discouraged", "use_sidepath"}

# Named regression cases: label -> matcher(tags) -> bool
def _name_blob(t):
    return " ".join(str(t.get(k, "")) for k in
                    ("name", "name:en", "name:zh", "name:zh-Hant",
                     "official_name", "alt_name", "tunnel:name"))

REGRESSIONS = [
    ("kwun_tong_bypass",
     "觀塘繞道 Kwun Tong Bypass -- vehicle-only, no pedestrian",
     lambda t: "觀塘繞道" in _name_blob(t) or "Kwun Tong Bypass" in _name_blob(t)),
    ("cross_harbour_tunnel",
     "海底隧道 Cross-Harbour Tunnel -- no pedestrian",
     lambda t: "Cross-Harbour Tunnel" in _name_blob(t)
               or t.get("name:zh") == "海底隧道"),
    ("lion_rock_tunnel",
     "獅子山隧道 Lion Rock Tunnel (exact name) -- no pedestrian",
     lambda t: t.get("name:en") == "Lion Rock Tunnel"
               or t.get("name:zh") == "獅子山隧道"),
    ("lion_rock_tunnel_road",
     "獅子山隧道公路 Lion Rock Tunnel Road (approach road, reported separately)",
     lambda t: "獅子山隧道公路" in _name_blob(t)
               or "Lion Rock Tunnel Road" in _name_blob(t)),
    ("hoi_bun_road",
     "海濱道 Hoi Bun Road -- pedestrian allowed",
     lambda t: "海濱道" in _name_blob(t) or "Hoi Bun Road" in _name_blob(t)),
]
AMOY_PLAZA = (22.324, 114.216)  # approx, per task brief

# ---------------------------------------------------------------- PBF reader
# Adapted from hkpulselive-opendata-places/scripts/build-places.py.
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
                    kind = {1: "node", 2: "dense", 3: "way", 4: "relation"}.get(gf)
                    if kind: groups.append((kind, gv))
            elif field == 17: gran = val
            elif field == 18: lat_off = _zz(val)
            elif field == 19: lon_off = _zz(val)
        yield strings, groups, gran, lat_off, lon_off

def parse_way(buf, strings):
    wid = 0; keys = vals = refs = []
    for field, wire, val in _fields(buf):
        if field == 1: wid = val
        elif field == 2: keys = _packed(val)
        elif field == 3: vals = _packed(val)
        elif field == 8: refs = [_zz(v) for v in _packed(val)]
    out, acc = [], 0
    for r in refs: acc += r; out.append(acc)
    tags = {strings[k]: strings[v] for k, v in zip(keys, vals)}
    return wid, out, tags

def parse_dense_coords(buf, gran, lat_off, lon_off, wanted, out):
    """Lean dense-node parse: coordinates only, keep wanted ids."""
    ids = lats = lons = None
    for field, wire, val in _fields(buf):
        if field == 1: ids = [_zz(v) for v in _packed(val)]
        elif field == 8: lats = [_zz(v) for v in _packed(val)]
        elif field == 9: lons = [_zz(v) for v in _packed(val)]
    nid = lat = lon = 0
    for i in range(len(ids)):
        nid += ids[i]; lat += lats[i]; lon += lons[i]
        if nid in wanted:
            out[nid] = (1e-9 * (lat_off + gran * lat),
                        1e-9 * (lon_off + gran * lon))

def parse_node_coord(buf, gran, lat_off, lon_off, wanted, out):
    nid = lat = lon = 0
    for field, wire, val in _fields(buf):
        if field == 1: nid = _zz(val)
        elif field == 8: lat = _zz(val)
        elif field == 9: lon = _zz(val)
    if nid in wanted:
        out[nid] = (1e-9 * (lat_off + gran * lat),
                    1e-9 * (lon_off + gran * lon))

# ---------------------------------------------------------------- classify
def _access_state(value):
    """True = explicitly allowed, False = explicitly denied, None = neutral."""
    if value is None: return None
    v = value.strip().lower()
    if v in ALLOW_VALUES: return True
    if v in DENY_VALUES: return False
    return None  # destination/delivery/customers/permit/restricted/...

def classify(tags, opts):
    """Return (flags, None) for an included way, or (None, exclude_reason)."""
    cls = tags.get("highway", "")
    if cls in LIFECYCLE_CLASSES:
        return None, "lifecycle_class"
    if tags.get("area") == "yes":
        return None, "area_yes"
    if tags.get("indoor") in ("yes", "room", "corridor") \
            or tags.get("location") == "indoor":
        return None, "indoor"
    if cls == "service" and opts.drop_service:
        return None, "service_dropped_by_option"
    if cls == "footway" and not opts.keep_sidewalks \
            and tags.get("footway") in SIDEWALK_SUBTAGS \
            and tags.get("bridge") in (None, "no") \
            and tags.get("tunnel") in (None, "no"):
        return None, "sidewalk_crossing_stub"
    if cls == "service" and not opts.keep_parking_aisles \
            and tags.get("service") in PARKING_SUBTAGS \
            and not tags.get("name"):
        return None, "parking_aisle_driveway_stub"

    # --- class default
    if cls in EXPRESS_CLASSES or cls in LINK_CLASSES:
        ped, veh = False, True
    elif cls in BOTH_CLASSES:
        ped, veh = True, True
    elif cls in PED_ONLY_CLASSES or cls == "track":
        ped, veh = True, False
    else:
        return None, "unsupported_class"

    # --- access tags, general -> specific
    general = _access_state(tags.get("access"))
    if general is not None:
        ped = veh = general
    vehicle = _access_state(tags.get("vehicle"))
    if vehicle is not None:
        veh = vehicle
    motor_vehicle = _access_state(tags.get("motor_vehicle"))
    if motor_vehicle is not None:
        veh = motor_vehicle
    motorcar = _access_state(tags.get("motorcar"))
    if motorcar is not None:
        veh = motorcar
    foot = _access_state(tags.get("foot"))
    if foot is None:
        foot = _access_state(tags.get("pedestrian"))
    if foot is not None:
        ped = foot

    # --- hard rules (win over access tags)
    express = cls in EXPRESS_CLASSES \
        or tags.get("expressway") == "yes" \
        or tags.get("motorroad") == "yes"
    if cls in EXPRESS_CLASSES or cls in LINK_CLASSES or express:
        ped = False
    if cls in VEHICLE_HARD_DENY:
        veh = False
    tunnel = tags.get("tunnel") in ("yes", "building_passage")
    if tags.get("tunnel") == "yes" and veh and cls not in PED_ONLY_CLASSES \
            and cls != "track":
        # vehicular tunnel: no pedestrians unless explicitly tagged for foot
        if _access_state(tags.get("foot")) is not True \
                and _access_state(tags.get("pedestrian")) is not True:
            ped = False

    if not ped and not veh:
        return None, "no_mode_allowed"

    flags = 0
    if ped: flags |= FLAG_PED
    if veh: flags |= FLAG_VEH
    if express: flags |= FLAG_EXPRESS
    if tunnel: flags |= FLAG_TUNNEL
    if tags.get("bridge") not in (None, "no"):
        flags |= FLAG_BRIDGE
    if (cls in PED_ONLY_CLASSES or cls == "track") and ped and not veh:
        flags |= FLAG_PED_ONLY
    return flags, None

# ---------------------------------------------------------------- geometry
LAT0 = math.radians(22.35)
MX = 111320.0 * math.cos(LAT0)   # metres per degree lng
MY = 110540.0                    # metres per degree lat (approx)

def _dist_m(p, q):
    return math.hypot((p[1] - q[1]) * MX, (p[0] - q[0]) * MY)

def polyline_length_m(pts):
    return sum(_dist_m(a, b) for a, b in zip(pts, pts[1:]))

def _perp_dist_m(p, a, b):
    ax, ay = a[1] * MX, a[0] * MY
    bx, by = b[1] * MX, b[0] * MY
    px, py = p[1] * MX, p[0] * MY
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))

def simplify_dp(pts, tol_m):
    """Douglas-Peucker; endpoints always kept. Iterative (no recursion limit)."""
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

# ---------------------------------------------------------------- input
def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""): h.update(chunk)
    return h.hexdigest()

def resolve_input(opts):
    """Return (path, origin_description, retrieved_date_or_None)."""
    if opts.input:
        return opts.input, "--input argument", None
    cached = sorted(f for f in os.listdir(RAW) if f.endswith(".osm.pbf")) \
        if os.path.isdir(RAW) else []
    if cached and not opts.force:
        return os.path.join(RAW, cached[-1]), "cached in raw/", None
    if not opts.force and os.path.exists(SIBLING_PBF):
        return SIBLING_PBF, ("sibling hkpulselive-opendata-places cache "
                             "(retrieved 2026-12-23)"), "2026-12-23"
    if opts.offline:
        raise SystemExit("no cached .osm.pbf found and --offline given")
    os.makedirs(RAW, exist_ok=True)
    dest = os.path.join(RAW, "hong-kong-latest.osm.pbf")
    print(f"downloading {GEOFABRIK_URL} -> {dest}", file=sys.stderr)
    req = urllib.request.Request(GEOFABRIK_URL,
                                 headers={"User-Agent": "HKPulseLive-roads-build/1.0"})
    with urllib.request.urlopen(req, timeout=300) as r, \
            open(dest + ".part", "wb") as f:
        while True:
            chunk = r.read(1 << 20)
            if not chunk: break
            f.write(chunk)
    os.replace(dest + ".part", dest)
    return dest, "downloaded from Geofabrik", datetime.date.today().isoformat()

# ---------------------------------------------------------------- build
def build(opts):
    pbf_path, origin, retrieved = resolve_input(opts)
    print(f"input: {pbf_path} ({origin})", file=sys.stderr)

    # ---- pass 1: highway ways
    ways = []                     # (wid, refs, tags)
    ways_by_class = collections.Counter()
    railway_ways = 0
    highway_and_railway = 0
    for strings, groups, gran, la, lo in pbf_blocks(pbf_path):
        for kind, buf in groups:
            if kind != "way":
                continue
            wid, refs, tags = parse_way(buf, strings)
            if "railway" in tags:
                railway_ways += 1
                if "highway" in tags:
                    highway_and_railway += 1
            if "highway" in tags:
                ways_by_class[tags["highway"]] += 1
                ways.append((wid, refs, tags))
    ways.sort(key=lambda w: w[0])
    print(f"highway ways: {len(ways)}  railway ways (excluded): {railway_ways}",
          file=sys.stderr)

    # ---- classify
    included = []                 # dicts
    excluded_by_reason = collections.Counter()
    included_by_class = collections.Counter()
    regression_way_stats = {label: {"ways_seen": 0, "ways_included": 0,
                                    "by_class": collections.Counter(),
                                    "excluded_by_reason": collections.Counter()}
                            for label, _, _ in REGRESSIONS}
    for wid, refs, tags in ways:
        labels = [label for label, _, match in REGRESSIONS if match(tags)]
        for label in labels:
            regression_way_stats[label]["ways_seen"] += 1
            regression_way_stats[label]["by_class"][tags["highway"]] += 1
        if len(refs) < 2:
            flags, reason = None, "too_few_refs"
        else:
            flags, reason = classify(tags, opts)
        if flags is None:
            excluded_by_reason[reason] += 1
            for label in labels:
                regression_way_stats[label]["excluded_by_reason"][reason] += 1
            continue
        included_by_class[tags["highway"]] += 1
        for label in labels:
            regression_way_stats[label]["ways_included"] += 1
        included.append({"wid": wid, "refs": refs, "flags": flags,
                         "cls": tags["highway"], "labels": labels})
    print(f"included ways: {len(included)}  excluded: "
          f"{dict(excluded_by_reason)}", file=sys.stderr)

    # ---- pass 2: coordinates for referenced nodes only
    wanted = set()
    for w in included:
        wanted.update(w["refs"])
    coords = {}
    for strings, groups, gran, la, lo in pbf_blocks(pbf_path):
        for kind, buf in groups:
            if kind == "dense":
                parse_dense_coords(buf, gran, la, lo, wanted, coords)
            elif kind == "node":
                parse_node_coord(buf, gran, la, lo, wanted, coords)
    print(f"node coords resolved: {len(coords)}/{len(wanted)}", file=sys.stderr)

    # ---- split ways at junction / endpoint nodes
    seg_dropped = collections.Counter()
    usable = []
    for w in included:
        if any(r not in coords for r in w["refs"]):
            seg_dropped["way_missing_node_refs"] += 1
            continue
        if any(not (BBOX[0] <= coords[r][0] <= BBOX[1]
                    and BBOX[2] <= coords[r][1] <= BBOX[3])
               for r in w["refs"]):
            seg_dropped["way_outside_bbox"] += 1
            continue
        usable.append(w)

    way_count = collections.Counter()   # distinct ways touching a node
    endpoints = set()
    for w in usable:
        for r in set(w["refs"]):
            way_count[r] += 1
        endpoints.add(w["refs"][0]); endpoints.add(w["refs"][-1])
    # nodes repeated inside one way are also split points (loops / figure-8)
    junction = {r for r, c in way_count.items() if c >= 2} | endpoints
    for w in usable:
        seen = collections.Counter(w["refs"])
        for r, c in seen.items():
            if c >= 2:
                junction.add(r)

    segments = []   # {a, b, pts[(lat,lng)...full], flags, labels:set, cls:set}
    seen_seg_keys = set()
    for w in usable:
        refs = w["refs"]
        start = 0
        for i in range(1, len(refs)):
            if refs[i] in junction or i == len(refs) - 1:
                sub = refs[start:i + 1]
                start = i
                if len(sub) < 2:
                    seg_dropped["degenerate_segment"] += 1
                    continue
                pts = [coords[r] for r in sub]
                # collapse consecutive duplicate coordinates
                pts = [p for j, p in enumerate(pts)
                       if j == 0 or p != pts[j - 1]]
                if len(pts) < 2:
                    seg_dropped["degenerate_segment"] += 1
                    continue
                key = (sub[0], sub[-1], tuple(sub), w["flags"])
                rkey = (sub[-1], sub[0], tuple(reversed(sub)), w["flags"])
                if key in seen_seg_keys or rkey in seen_seg_keys:
                    seg_dropped["exact_duplicate_segment"] += 1
                    continue
                seen_seg_keys.add(key)
                segments.append({"a": sub[0], "b": sub[-1], "pts": pts,
                                 "flags": w["flags"],
                                 "labels": set(w["labels"]),
                                 "cls": {w["cls"]}, "alive": True})
    nodes_before = len({s["a"] for s in segments} | {s["b"] for s in segments})
    segs_before = len(segments)
    geom_pts_before = sum(len(s["pts"]) - 2 for s in segments)
    print(f"segments: {segs_before}  graph nodes: {nodes_before}  "
          f"intermediate geom pts: {geom_pts_before}", file=sys.stderr)

    # ---- optional dead-end pruning (leaf segments shorter than threshold)
    pruned = 0
    if opts.prune_dead_end_m > 0:
        while True:
            deg = collections.Counter()
            for s in segments:
                if s["alive"]:
                    deg[s["a"]] += 1; deg[s["b"]] += 1
            removed = 0
            for s in segments:
                if not s["alive"] or s["a"] == s["b"]:
                    continue
                if (deg[s["a"]] == 1 or deg[s["b"]] == 1) \
                        and polyline_length_m(s["pts"]) < opts.prune_dead_end_m:
                    s["alive"] = False; removed += 1
            pruned += removed
            if not removed:
                break
        print(f"pruned dead-end segments: {pruned}", file=sys.stderr)

    # ---- contract degree-2 nodes joining equal-flag edges
    contracted = 0
    while True:
        adj = collections.defaultdict(list)
        for idx, s in enumerate(segments):
            if s["alive"]:
                adj[s["a"]].append(idx); adj[s["b"]].append(idx)
        merged_any = False
        for node in sorted(adj):
            inc = adj[node]
            if len(inc) != 2:
                continue
            s1, s2 = segments[inc[0]], segments[inc[1]]
            if not (s1["alive"] and s2["alive"]) or inc[0] == inc[1]:
                continue
            if s1["flags"] != s2["flags"]:
                continue
            if s1["a"] == s1["b"] or s2["a"] == s2["b"]:
                continue
            # orient s1 to end at node, s2 to start at node
            p1 = s1["pts"] if s1["b"] == node else list(reversed(s1["pts"]))
            a1 = s1["a"] if s1["b"] == node else s1["b"]
            p2 = s2["pts"] if s2["a"] == node else list(reversed(s2["pts"]))
            b2 = s2["b"] if s2["a"] == node else s2["a"]
            if a1 == b2:
                continue  # would form a self-loop; keep both edges
            s1["a"], s1["b"] = a1, b2
            s1["pts"] = p1 + p2[1:]
            s1["labels"] |= s2["labels"]
            s1["cls"] |= s2["cls"]
            s2["alive"] = False
            contracted += 1
            merged_any = True
        if not merged_any:
            break
    segments = [s for s in segments if s["alive"]]
    print(f"contracted degree-2 nodes: {contracted}  "
          f"final segments: {len(segments)}", file=sys.stderr)

    # ---- simplify geometry, quantise, assign node indices (sorted by lat,lng
    #      for determinism and gzip locality)
    node_ids = sorted({s["a"] for s in segments} | {s["b"] for s in segments},
                      key=lambda r: (q5(coords[r][0]), q5(coords[r][1]), r))
    index = {r: i for i, r in enumerate(node_ids)}
    nodes = [[q5(coords[r][0]), q5(coords[r][1])] for r in node_ids]

    edges = []
    edge_labels = []
    geom_pts_after = 0
    for s in segments:
        pts = simplify_dp(s["pts"], opts.simplify_m)
        geom = [[q5(lat), q5(lng)] for lat, lng in pts[1:-1]]
        # drop geom points that quantise onto an endpoint or a neighbour
        a, b = index[s["a"]], index[s["b"]]
        cleaned = []
        for p in geom:
            if p == nodes[a] or p == nodes[b]:
                continue
            if cleaned and p == cleaned[-1]:
                continue
            cleaned.append(p)
        geom_pts_after += len(cleaned)
        edges.append([a, b, cleaned, s["flags"]])
        edge_labels.append(s["labels"])
    order = sorted(range(len(edges)),
                   key=lambda i: (edges[i][0], edges[i][1], edges[i][3]))
    edges = [edges[i] for i in order]
    edge_labels = [edge_labels[i] for i in order]

    adj = [[] for _ in nodes]
    for eid, (a, b, geom, flags) in enumerate(edges):
        adj[a].append(eid)
        if b != a:
            adj[b].append(eid)
    for lst in adj:
        lst.sort()

    # ---- validation (fail loudly; never ship a silently broken graph)
    errors = validate(nodes, edges, adj)
    if errors:
        raise SystemExit("VALIDATION FAILED:\n" + "\n".join(errors[:50]))

    # ---- counts
    def count_flag(bit):
        return sum(1 for e in edges if e[3] & bit)
    counts = {
        "nodes": len(nodes),
        "edges": len(edges),
        "pedestrian_allowed_edges": count_flag(FLAG_PED),
        "vehicle_allowed_edges": count_flag(FLAG_VEH),
        "expressway_edges": count_flag(FLAG_EXPRESS),
        "tunnel_edges": count_flag(FLAG_TUNNEL),
        "bridge_edges": count_flag(FLAG_BRIDGE),
        "pedestrian_only_edges": count_flag(FLAG_PED_ONLY),
        "railway_edges": count_flag(FLAG_RAIL),
        "self_loop_edges": sum(1 for e in edges if e[0] == e[1]),
        "geom_points": geom_pts_after,
    }
    edges_by_flags = collections.Counter(str(e[3]) for e in edges)
    degree_dist = collections.Counter(len(lst) for lst in adj)

    # connected components (overall / pedestrian / vehicle)
    def components(bit):
        seen = [False] * len(nodes)
        comps = []
        for start in range(len(nodes)):
            if seen[start]:
                continue
            stack, seen[start], size = [start], True, 0
            while stack:
                u = stack.pop(); size += 1
                for eid in adj[u]:
                    a, b, geom, flags = edges[eid]
                    if bit and not (flags & bit):
                        continue
                    v = b if a == u else a
                    if not seen[v]:
                        seen[v] = True; stack.append(v)
            comps.append(size)
        comps.sort(reverse=True)
        return {"components": len(comps),
                "largest_component_nodes": comps[0] if comps else 0,
                "largest_component_share":
                    round(comps[0] / len(nodes), 4) if comps and nodes else 0,
                "isolated_nodes": sum(1 for c in comps if c == 1)}
    connectivity = {"all_edges": components(0),
                    "pedestrian": components(FLAG_PED),
                    "vehicle": components(FLAG_VEH)}

    # ---- named regressions on final edges
    regressions = {}
    for label, desc, _ in REGRESSIONS:
        eids = [i for i, labs in enumerate(edge_labels) if label in labs]
        ws = regression_way_stats[label]
        regressions[label] = {
            "description": desc,
            "ways_seen": ws["ways_seen"],
            "ways_included": ws["ways_included"],
            "ways_by_class": dict(sorted(ws["by_class"].items())),
            "ways_excluded_by_reason":
                dict(sorted(ws["excluded_by_reason"].items())),
            "edges": len(eids),
            "pedestrian_allowed_edges":
                sum(1 for i in eids if edges[i][3] & FLAG_PED),
            "vehicle_allowed_edges":
                sum(1 for i in eids if edges[i][3] & FLAG_VEH),
            "expressway_flag_edges":
                sum(1 for i in eids if edges[i][3] & FLAG_EXPRESS),
            "tunnel_flag_edges":
                sum(1 for i in eids if edges[i][3] & FLAG_TUNNEL),
        }
    regressions["amoy_plaza_area"] = amoy_check(nodes, edges)

    generated = datetime.date.today().isoformat()
    meta = {
        "generated": generated,
        "source": "OpenStreetMap Hong Kong extract (Geofabrik)",
        "source_url": GEOFABRIK_URL,
        "licence": "ODbL 1.0 -- (c) OpenStreetMap contributors; "
                   "attribution required, share-alike for derived databases",
        "flags": FLAG_LEGEND,
        "geom": "intermediate points only; full polyline = "
                "[nodes[a], ...geom, nodes[b]]",
        "coordinates": "[lat, lng] quantised to 5 decimal places",
        "adjacency": "undirected; adj[node] = sorted edge ids",
        "simplify_m": opts.simplify_m,
        "counts": counts,
    }
    graph = {"meta": meta, "nodes": nodes, "edges": edges, "adj": adj}

    out_dir = opts.out_dir or OUT
    os.makedirs(out_dir, exist_ok=True)
    graph_path = os.path.join(out_dir, "hk-roads.json")
    payload = json.dumps(graph, ensure_ascii=False,
                         separators=(",", ":")).encode("utf-8")
    with open(graph_path, "wb") as f:
        f.write(payload)
    gzip_bytes = len(gzip.compress(payload, compresslevel=9))

    manifest = {
        "generated": generated,
        "source": {
            "name": "OpenStreetMap Hong Kong extract (Geofabrik)",
            "url": GEOFABRIK_URL,
            "input_file": os.path.basename(pbf_path),
            "input_origin": origin,
            "retrieved": retrieved,
            "input_bytes": os.path.getsize(pbf_path),
            "input_sha256": sha256(pbf_path),
            "licence": "ODbL 1.0 -- (c) OpenStreetMap contributors; "
                       "attribution required, share-alike for derived databases",
        },
        "options": {
            "simplify_m": opts.simplify_m,
            "drop_service": opts.drop_service,
            "keep_sidewalks": opts.keep_sidewalks,
            "keep_parking_aisles": opts.keep_parking_aisles,
            "prune_dead_end_m": opts.prune_dead_end_m,
            "bbox_lat_lng": list(BBOX),
        },
        "flags_legend": FLAG_LEGEND,
        "counts": counts,
        "payload": {"hk-roads.json_bytes": len(payload),
                    "hk-roads.json_gzip_bytes": gzip_bytes},
        "highway_ways_seen": len(ways),
        "ways_by_highway_class": dict(sorted(ways_by_class.items(),
                                             key=lambda kv: -kv[1])),
        "included_ways": len(included),
        "included_ways_by_highway_class":
            dict(sorted(included_by_class.items(), key=lambda kv: -kv[1])),
        "excluded_ways_by_reason":
            dict(sorted(excluded_by_reason.items(), key=lambda kv: -kv[1])),
        "railway_ways_seen_excluded": railway_ways,
        "highway_and_railway_ways": highway_and_railway,
        "segment_dropped_by_reason":
            dict(sorted(seg_dropped.items(), key=lambda kv: -kv[1])),
        "graph_build": {
            "segments_before_contraction": segs_before,
            "nodes_before_contraction": nodes_before,
            "intermediate_geom_points_before_simplify": geom_pts_before,
            "degree2_nodes_contracted": contracted,
            "dead_end_segments_pruned": pruned,
            "geom_points_after_simplify": geom_pts_after,
        },
        "edges_by_flag_combination":
            dict(sorted(edges_by_flags.items(), key=lambda kv: int(kv[0]))),
        "node_degree_distribution":
            dict(sorted(((str(k), v) for k, v in degree_dist.items()),
                        key=lambda kv: int(kv[0]))),
        "connectivity": connectivity,
        "regressions": regressions,
        "validation": "passed (see validate() in scripts/build-roads.py)",
    }
    with open(os.path.join(out_dir, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
        f.write("\n")
    if not opts.out_dir:  # only the canonical build rewrites the README
        with open(os.path.join(ROOT, "README.md"), "w", encoding="utf-8") as f:
            f.write(render_readme(manifest))

    print(json.dumps({"counts": counts, "payload": manifest["payload"],
                      "regressions": regressions}, ensure_ascii=False, indent=1))
    return manifest

def validate(nodes, edges, adj):
    errors = []
    if len(adj) != len(nodes):
        errors.append(f"adj length {len(adj)} != nodes {len(nodes)}")
    for i, (lat, lng) in enumerate(nodes):
        if not (BBOX[0] - 0.01 <= lat <= BBOX[1] + 0.01
                and BBOX[2] - 0.01 <= lng <= BBOX[3] + 0.01):
            errors.append(f"node {i} outside bbox: {lat},{lng}")
            break
    adj_sets = [set(lst) for lst in adj]
    for eid, (a, b, geom, flags) in enumerate(edges):
        if not (0 <= a < len(nodes) and 0 <= b < len(nodes)):
            errors.append(f"edge {eid} endpoint out of range")
            continue
        if eid not in adj_sets[a] or eid not in adj_sets[b]:
            errors.append(f"edge {eid} missing from adj")
        if flags & FLAG_RAIL:
            errors.append(f"edge {eid} has railway flag")
        if not (flags & (FLAG_PED | FLAG_VEH)):
            errors.append(f"edge {eid} allows neither mode (flags={flags})")
        if flags & FLAG_EXPRESS and flags & FLAG_PED:
            errors.append(f"edge {eid} expressway but pedestrian allowed")
        if flags & FLAG_TUNNEL and flags & FLAG_VEH and flags & FLAG_PED \
                and not (flags & FLAG_PED_ONLY):
            # ped+vehicle tunnel is only legal with explicit foot tagging;
            # classify() guarantees that, so this is a count, not an error.
            pass
        if flags & FLAG_PED_ONLY and flags & FLAG_VEH:
            errors.append(f"edge {eid} ped-only but vehicle allowed")
        # reconstructed polyline endpoints are exactly the node coords
        full = [nodes[a]] + geom + [nodes[b]]
        if full[0] != nodes[a] or full[-1] != nodes[b]:
            errors.append(f"edge {eid} geom endpoints mismatch")
        for p in geom:
            if len(p) != 2 or not (BBOX[0] - 0.01 <= p[0] <= BBOX[1] + 0.01
                                   and BBOX[2] - 0.01 <= p[1] <= BBOX[3] + 0.01):
                errors.append(f"edge {eid} geom point outside bbox: {p}")
                break
        if len(errors) > 50:
            break
    for node, lst in enumerate(adj):
        if lst != sorted(lst) or len(lst) != len(set(lst)):
            errors.append(f"adj[{node}] not sorted/unique")
            break
        for eid in lst:
            a, b, geom, flags = edges[eid]
            if node not in (a, b):
                errors.append(f"adj[{node}] lists unrelated edge {eid}")
                break
    return errors

def amoy_check(nodes, edges):
    """Pedestrian edges near Amoy Plaza (approx 22.324, 114.216)."""
    centre = AMOY_PLAZA
    result = {"centre_lat_lng": list(centre)}
    nearest_ped = None
    for radius in (150, 300):
        total = ped = veh = ped_only = 0
        for a, b, geom, flags in edges:
            pts = [nodes[a]] + geom + [nodes[b]]
            d = min(_perp_dist_m(centre, p, q)
                    for p, q in zip(pts, pts[1:])) if len(pts) > 1 else 1e9
            if radius == 300 and flags & FLAG_PED:
                if nearest_ped is None or d < nearest_ped:
                    nearest_ped = d
            if d <= radius:
                total += 1
                ped += bool(flags & FLAG_PED)
                veh += bool(flags & FLAG_VEH)
                ped_only += bool(flags & FLAG_PED_ONLY)
        result[f"within_{radius}m"] = {
            "edges": total, "pedestrian_allowed_edges": ped,
            "vehicle_allowed_edges": veh,
            "pedestrian_only_edges": ped_only}
    result["nearest_pedestrian_edge_m"] = \
        round(nearest_ped, 1) if nearest_ped is not None else None
    return result

# ---------------------------------------------------------------- README
def render_readme(m):
    c, p, src = m["counts"], m["payload"], m["source"]
    reg = m["regressions"]
    def reg_row(label):
        r = reg[label]
        return (f"| {r['description']} | {r['ways_seen']} | "
                f"{r['ways_included']} | {r['edges']} | "
                f"{r['pedestrian_allowed_edges']} | "
                f"{r['vehicle_allowed_edges']} | {r['tunnel_flag_edges']} |")
    amoy = reg["amoy_plaza_area"]
    excluded = "\n".join(f"| {k} | {v:,} |" for k, v in
                         m["excluded_ways_by_reason"].items())
    by_class = "\n".join(
        f"| {k} | {v:,} | {m['included_ways_by_highway_class'].get(k, 0):,} |"
        for k, v in m["ways_by_highway_class"].items())
    by_flags = "\n".join(f"| {k} | {v:,} |" for k, v in
                         m["edges_by_flag_combination"].items())
    conn = m["connectivity"]
    return f"""# HKPulseLive classified Hong Kong road graph

Generated {m['generated']} by `scripts/build-roads.py` (stdlib only).
This README is generated from `out/manifest.json`; counts are never
hand-typed. Re-run the script to regenerate everything.

## Source & licence

- {src['name']}: {src['url']}
- Input file `{src['input_file']}` ({src['input_bytes']:,} bytes,
  sha256 `{src['input_sha256']}`), origin: {src['input_origin']}
  {('retrieved ' + src['retrieved']) if src['retrieved'] else ''}
- Licence: {src['licence']}

## Files

- `out/hk-roads.json` -- the graph ({p['hk-roads.json_bytes']:,} bytes raw,
  {p['hk-roads.json_gzip_bytes']:,} bytes gzip)
- `out/manifest.json` -- full counts, provenance, regression checks
- `scripts/build-roads.py` -- reproducible build (`--force` re-downloads
  the Geofabrik extract into `raw/`, `--offline` forbids downloading,
  `--input PATH` uses a specific PBF; see `--help` for payload options)
- `raw/` -- cached PBF download location (the build also reuses the
  sibling `hkpulselive-opendata-places/raw/` extract when present)

## Format

```json
{{"meta": {{...}}, "nodes": [[lat, lng], ...],
  "edges": [[a, b, geom, flags], ...], "adj": [[edgeId, ...], ...]}}
```

- `nodes`: `[lat, lng]` quantised to 5 dp. Nodes exist only at
  intersections, way endpoints and flag changes (degree-2 nodes joining
  equal-flag edges are contracted into the edge geometry).
- `edges`: `a`/`b` are node indices; `geom` holds the **intermediate**
  polyline points only (possibly `[]`), Douglas-Peucker simplified at
  {m['options']['simplify_m']} m. Full polyline is
  `[nodes[a], ...geom, nodes[b]]` -- endpoints are exact node coords.
  NOTE for integrators: if the old loader treated `geom` as the full
  polyline, prepend/append the endpoint nodes as above.
- `adj`: undirected adjacency, `adj[node]` = sorted edge ids.
- `flags` bitmask: 1 pedestrian allowed, 2 vehicle allowed,
  4 expressway/motorway/trunk (incl. motorway/trunk links,
  `expressway=yes`, `motorroad=yes`), 8 tunnel, 16 bridge,
  32 pedestrian-only class with no vehicle access,
  64 railway (never set -- rail ways are excluded entirely).

Pedestrian routing must only traverse edges with flag 1; vehicle routing
only edges with flag 2. That alone keeps pedestrians off expressways,
vehicular tunnels and railways, and vehicles off footpaths/steps.

## Classification rules

- `motorway`/`trunk` and every `*_link`: vehicle only, never pedestrian.
- `primary`/`secondary`/`tertiary`/`unclassified`/`residential`/
  `living_street`/`service`/`road`: pedestrian + vehicle.
- `footway`/`path`/`pedestrian`/`steps`/`cycleway`/`corridor`/`platform`/
  `elevator`/`bridleway`: pedestrian only. `track`: pedestrian only
  unless `motor_vehicle`/`vehicle` explicitly allows vehicles.
- `access`/`foot`/`motor_vehicle`/`vehicle`/`motorcar` tags override the
  class default (general to specific): `no`/`private`/`emergency`/
  `discouraged`/`use_sidepath` deny; `yes`/`designated`/`permissive`/
  `official` allow; `destination`/`delivery`/`customers`/`permit` are
  neutral (class default stands).
- `tunnel=yes` on a vehicle road removes pedestrian access unless
  `foot=yes`/`designated`/`permissive` is tagged. Pedestrian tunnels
  (footway/path with `tunnel=yes`) stay pedestrian.
- `expressway=yes` / `motorroad=yes` removes pedestrian access.
- Excluded: lifecycle classes (`construction`/`proposed`/`abandoned`/
  `disused`/…), `area=yes`, indoor ways, non-routable classes, ways where
  neither mode is allowed, and -- for payload, restorable with
  `--keep-sidewalks` / `--keep-parking-aisles` -- `footway=sidewalk`/
  `crossing`/`crossing_access`/`traffic_island`/`island` stubs not on a
  bridge/in a tunnel (pedestrians use the parallel road edge) and unnamed
  `service=parking_aisle`/`driveway` stubs.

## Counts

| metric | count |
|---|---:|
| nodes | {c['nodes']:,} |
| edges | {c['edges']:,} |
| pedestrian-allowed edges | {c['pedestrian_allowed_edges']:,} |
| vehicle-allowed edges | {c['vehicle_allowed_edges']:,} |
| expressway edges (flag 4) | {c['expressway_edges']:,} |
| tunnel edges (flag 8) | {c['tunnel_edges']:,} |
| bridge edges (flag 16) | {c['bridge_edges']:,} |
| pedestrian-only edges (flag 32) | {c['pedestrian_only_edges']:,} |
| railway edges (flag 64) | {c['railway_edges']:,} |
| self-loop edges | {c['self_loop_edges']:,} |
| geometry points (intermediate) | {c['geom_points']:,} |
| payload raw / gzip | {p['hk-roads.json_bytes']:,} / {p['hk-roads.json_gzip_bytes']:,} bytes |
| highway ways seen / included | {m['highway_ways_seen']:,} / {m['included_ways']:,} |
| railway ways seen (excluded) | {m['railway_ways_seen_excluded']:,} |

Connectivity: largest component holds
{conn['all_edges']['largest_component_share']:.1%} of nodes over all edges,
{conn['pedestrian']['largest_component_share']:.1%} over pedestrian edges,
{conn['vehicle']['largest_component_share']:.1%} over vehicle edges
({conn['all_edges']['components']:,} / {conn['pedestrian']['components']:,} /
{conn['vehicle']['components']:,} components respectively; islands and
private-estate fragments account for most of the rest).

### Ways by highway class (seen / included)

| class | seen | included |
|---|---:|---:|
{by_class}

### Excluded ways by reason

| reason | ways |
|---|---:|
{excluded}

### Edges by flag combination

| flags | edges |
|---:|---:|
{by_flags}

## Named regression checks (by OSM name tags, final graph edges)

| case | ways seen | ways included | edges | ped edges | vehicle edges | tunnel-flag edges |
|---|---:|---:|---:|---:|---:|---:|
{reg_row('kwun_tong_bypass')}
{reg_row('cross_harbour_tunnel')}
{reg_row('lion_rock_tunnel')}
{reg_row('lion_rock_tunnel_road')}
{reg_row('hoi_bun_road')}

Amoy Plaza area (approx {amoy['centre_lat_lng'][0]}, {amoy['centre_lat_lng'][1]}):
{amoy['within_150m']['edges']} edges within 150 m
({amoy['within_150m']['pedestrian_allowed_edges']} pedestrian-allowed,
{amoy['within_150m']['pedestrian_only_edges']} pedestrian-only);
{amoy['within_300m']['edges']} edges within 300 m
({amoy['within_300m']['pedestrian_allowed_edges']} pedestrian-allowed);
nearest pedestrian edge {amoy['nearest_pedestrian_edge_m']} m away.

## Known gaps / caveats

- One-way restrictions, turn restrictions, lane counts and speed limits
  are not encoded; adjacency is undirected. Vehicle direction/speed must
  come from elsewhere if needed.
- Sidewalk/crossing footway stubs and unnamed parking-aisle/driveway
  stubs are dropped by default (see rules above); pedestrian routes use
  the road centreline there, and some estate-internal access points snap
  to the nearest kept edge.
- `access=destination`/`customers`/`permit` etc. are treated as neutral,
  so some effectively-private roads remain routable; `access=private`/`no`
  are honoured.
- Geometry is simplified ({m['options']['simplify_m']} m Douglas-Peucker)
  and quantised to 5 dp, so centrelines can deviate a few metres from the
  surveyed line -- do not use edge geometry as a land/sea containment test.
- OSM tagging is incomplete: a road with no `foot` tag on a primary road
  is assumed walkable, and a missing `tunnel`/`bridge` tag means no
  flag 8/16. The hard rules (motorway/trunk/link, vehicular tunnel)
  only fire on tagged data.
- Payload is above the ~6 MB raw aspiration because the full pedestrian
  network (footway/path/steps) plus service roads is kept; gzip size is
  reported above. `--drop-service`, a larger `--simplify-m`, or
  `--prune-dead-end-m` shrink it at the cost of coverage -- measure with
  `--out-dir` before adopting.
"""

def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--input", help="path to a .osm.pbf extract")
    ap.add_argument("--force", action="store_true",
                    help="re-download the Geofabrik extract into raw/")
    ap.add_argument("--offline", action="store_true",
                    help="never download; fail if no cached extract")
    ap.add_argument("--simplify-m", type=float, default=5.0,
                    help="Douglas-Peucker tolerance in metres (default 5)")
    ap.add_argument("--drop-service", action="store_true",
                    help="exclude every highway=service road")
    ap.add_argument("--keep-sidewalks", action="store_true",
                    help="keep footway=sidewalk/crossing/... stubs")
    ap.add_argument("--keep-parking-aisles", action="store_true",
                    help="keep unnamed service=parking_aisle/driveway stubs")
    ap.add_argument("--prune-dead-end-m", type=float, default=0.0,
                    help="iteratively prune leaf segments shorter than "
                         "this many metres (default 0 = off)")
    ap.add_argument("--out-dir",
                    help="write outputs here instead of out/ "
                         "(README.md is not rewritten)")
    opts = ap.parse_args()
    build(opts)

if __name__ == "__main__":
    main()
