#!/usr/bin/env python3
"""Compact the generated data files in place (text-safe encoding).

The GitHub connector cannot push binary files, so instead of .bin we
ship quantised integer deltas inside JSON, which gzip/brotli then
compress well:

- roads: node coordinates as flat delta ints (1e-5 deg, ~1.1 m),
  edges as [deltaA, b-a, flags, flat geom delta ints]; the adjacency
  lists are dropped and rebuilt by the loader from the edges.
- places: records sorted by (type, district, lat) so coordinates can
  be delta-encoded; duplicate nameEn dropped (decoder falls back).
- transit: stop coordinates quantised, route stop lists delta-encoded.

Idempotent: files already carrying "q" are skipped. Decoders live in
js/roads.js and js/opendata.js and also accept the old schema.
"""
import glob
import json
import os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
Q = 100000


def dump(path, obj):
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, separators=(",", ":"), ensure_ascii=False)


def compact_roads(path):
    with open(path, encoding="utf-8") as fh:
        d = json.load(fh)
    if d.get("q"):
        return
    nodes = []
    plat = plng = 0
    for lat, lng in d["nodes"]:
        a, b = round(lat * Q), round(lng * Q)
        nodes += [a - plat, b - plng]
        plat, plng = a, b
    edges = []
    pa = 0
    for a, b, geom, flags in d["edges"]:
        gd = []
        plat = plng = 0
        for lat, lng in geom:
            x, y = round(lat * Q), round(lng * Q)
            gd += [x - plat, y - plng]
            plat, plng = x, y
        edges.append([a - pa, b - a, flags, gd])
        pa = a
    out = {"q": Q, "nodes": nodes, "edges": edges}
    if d.get("meta"):
        out["meta"] = d["meta"]
    dump(path, out)


def compact_places(path):
    with open(path, encoding="utf-8") as fh:
        d = json.load(fh)
    if d.get("q") or not d.get("records"):
        return
    recs = sorted(d["records"], key=lambda r: (r[3], r[5], r[6], r[7]))
    plat = plng = 0
    for r in recs:
        if r[2] == r[1]:
            r[2] = ""
        a, b = round(r[6] * Q), round(r[7] * Q)
        r[6], r[7] = a - plat, b - plng
        plat, plng = a, b
    d["records"] = recs
    d["q"] = Q
    d["schema"] = ["qlat" if x == "lat" else "qlng" if x == "lng" else x
                   for x in d["schema"]]
    dump(path, d)


def compact_transit(path):
    with open(path, encoding="utf-8") as fh:
        d = json.load(fh)
    if d.get("q"):
        return
    for s in d["stops"]:
        if isinstance(s[2], (int, float)):
            s[2] = round(s[2] * Q)
        if isinstance(s[3], (int, float)):
            s[3] = round(s[3] * Q)
    for r in d["routes"]:
        stops = r["stops"]
        if stops:
            r["stops"] = [stops[0]] + [stops[i] - stops[i - 1]
                                        for i in range(1, len(stops))]
    d["q"] = Q
    dump(path, d)


if __name__ == "__main__":
    for i in range(1, 7):
        compact_roads(os.path.join(ROOT, f"data/hk-roads-{i}.json"))
    for path in sorted(glob.glob(os.path.join(ROOT, "data/places-*.json"))):
        if "manifest" not in path:
            compact_places(path)
    compact_transit(os.path.join(ROOT, "data/transit.json"))
    print("compacted")
