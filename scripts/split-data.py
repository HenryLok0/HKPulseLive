#!/usr/bin/env python3
"""Split large generated data files into <=~2.5MB parts for hosting/push limits.

The build scripts emit single files (places-*.json, hk-roads.json). The
shipped site loads parts instead:
  data/places-residential-1..3.json, places-poi-1..2.json,
  places-buildings-1..2.json  (same header, records sliced, count = part size)
  data/hk-roads-1..6.json     (meta in part 1; nodes/edges/adj sliced,
                               loaders concatenate each array in order)
Concatenating the parts reproduces the original data exactly.
Run from repo root after regenerating data: python3 scripts/split-data.py
"""
import json
import math
import os

ROOT = os.path.join(os.path.dirname(__file__), "..", "data")
MAX_PART_BYTES = 2_500_000


def dump(obj, path):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, separators=(",", ":"), ensure_ascii=False)
    print(path, os.path.getsize(path))


def split_places(name):
    src = os.path.join(ROOT, f"{name}.json")
    data = json.load(open(src, encoding="utf-8"))
    records = data.pop("records")
    total = os.path.getsize(src)
    parts = max(1, math.ceil(total / MAX_PART_BYTES))
    per = math.ceil(len(records) / parts)
    for i in range(parts):
        chunk = records[i * per:(i + 1) * per]
        dump({**data, "count": len(chunk), "records": chunk},
             os.path.join(ROOT, f"{name}-{i + 1}.json"))
    os.remove(src)
    print(name, "records", len(records), "parts", parts)


def split_roads(parts=6):
    src = os.path.join(ROOT, "hk-roads.json")
    data = json.load(open(src, encoding="utf-8"))
    arrays = {k: data[k] for k in ("nodes", "edges", "adj")}
    for i in range(parts):
        part = {}
        if i == 0:
            part["meta"] = data["meta"]
        for key, arr in arrays.items():
            per = math.ceil(len(arr) / parts)
            part[key] = arr[i * per:(i + 1) * per]
        dump(part, os.path.join(ROOT, f"hk-roads-{i + 1}.json"))
    os.remove(src)
    print("hk-roads", {k: len(v) for k, v in arrays.items()}, "parts", parts)


if __name__ == "__main__":
    for name in ("places-residential", "places-poi", "places-buildings"):
        split_places(name)
    split_roads()
