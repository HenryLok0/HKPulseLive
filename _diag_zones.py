"""Diagnose which zone contains each test point, to tune the polygons."""

import json
import re
import subprocess

cur = open("js/land.js", encoding="utf-8").read()
data = open("js/data.js", encoding="utf-8").read()


def extract(src, name):
    m = re.search(rf"const {name} = (\[[\s\S]*?\n\]);", src)
    text = re.sub(r"//.*", "", m.group(1))
    text = re.sub(r"([{,\s])([A-Za-z_][A-Za-z0-9_]*)\s*:", r'\1"\2":', text)
    text = re.sub(r",(\s*[\]\}])", r"\1", text)
    return json.loads(text)


ZONES = extract(cur, "NO_HOME_ZONES")


def in_ring(lng, lat, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        hit = ((yi > lat) != (yj > lat)) and (
            lng < ((xj - xi) * (lat - yi)) / ((yj - yi) or 1e-12) + xi
        )
        if hit:
            inside = not inside
        j = i
    return inside


def in_poly(lat, lng, poly):
    ring = [[p[1], p[0]] for p in poly]
    return in_ring(lng, lat, ring)


POINTS = {
    "成和道": (22.2723, 114.1861),
    "藍塘道": (22.2690, 114.1900),
    "黃泥涌道": (22.2730, 114.1880),
    "新村街": (22.2760, 114.1880),
    "禮頓山": (22.2755, 114.1860),
    "跑馬地馬場": (22.2705, 114.1845),
    "山頂纜車站": (22.2759, 114.1455),
    "太平山頂": (22.2711, 114.1497),
    "金馬倫山": (22.2660, 114.1780),
    "聶歌信山": (22.2600, 114.1750),
    "中環": (22.2819, 114.1582),
    "灣仔": (22.2772, 114.1730),
}

print(f"{'point':12} {'inside zones':30} coords")
for name, (lat, lng) in POINTS.items():
    inside = [str(i) for i, z in enumerate(ZONES) if in_poly(lat, lng, z["poly"])]
    print(f"{name:12} {','.join(inside) if inside else '-':30} {lat},{lng}")
