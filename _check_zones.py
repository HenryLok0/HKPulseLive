"""Verify the new NO_HOME_ZONES do not swallow real residential areas."""

import json
import re
import subprocess

orig = subprocess.check_output(
    ["C:\\Program Files\\Git\\cmd\\git.exe", "show", "HEAD:js/land.js"],
    encoding="utf-8",
)
cur = open("js/land.js", encoding="utf-8").read()
data = open("js/data.js", encoding="utf-8").read()
districts = json.load(open("data/hk-districts.geojson", encoding="utf-8"))


def extract(src, name):
    m = re.search(rf"const {name} = (\[[\s\S]*?\n\]);", src)
    text = re.sub(r"//.*", "", m.group(1))
    # JS object keys are unquoted; JSON requires quoted keys.
    text = re.sub(r"([{,\s])([A-Za-z_][A-Za-z0-9_]*)\s*:", r'\1"\2":', text)
    text = re.sub(r",(\s*[\]\}])", r"\1", text)
    return json.loads(text)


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


def in_geom(lng, lat, geom):
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    for poly in polys:
        if not in_ring(lng, lat, poly[0]):
            continue
        hole = any(in_ring(lng, lat, poly[h]) for h in range(1, len(poly)))
        if not hole:
            return True
    return False


def is_land(lat, lng):
    return any(in_geom(lng, lat, f["geometry"]) for f in districts["features"])


WATER = extract(cur, "WATER")
FORCE_LAND = extract(cur, "FORCE_LAND")
NO_HOME = extract(cur, "NO_HOME")
ZONES = extract(cur, "NO_HOME_ZONES")


def in_any_poly(lat, lng, polys):
    return any(in_poly(lat, lng, p) for p in polys)


def is_residential(lat, lng):
    if in_any_poly(lat, lng, [z["poly"] for z in ZONES]):
        return False
    for z in NO_HOME:
        if (lat - z["lat"]) ** 2 + (lng - z["lng"]) ** 2 < z["r"] ** 2:
            return False
    return True


# Real neighbourhoods and key landmarks that MUST stay residential.
MUST_BE_OK = {
    "跑馬地 成和道": (22.2723, 114.1861),
    "跑馬地 藍塘道": (22.2690, 114.1900),
    "跑馬地 黃泥涌道": (22.2730, 114.1880),
    "大坑 浣紗街": (22.2773, 114.1864),
    "大坑 新村街": (22.2760, 114.1880),
    "銅鑼灣": (22.2802, 114.1840),
    "灣仔": (22.2772, 114.1730),
    "中環": (22.2819, 114.1582),
    "上環": (22.2866, 114.1500),
    "北角": (22.2915, 114.2004),
    "天后": (22.2824, 114.1917),
    "炮台山": (22.2880, 114.1936),
    "西灣河": (22.2821, 114.2218),
    "香港仔": (22.248, 114.155),
    "尖沙咀": (22.2974, 114.1722),
    "旺角": (22.3193, 114.1694),
    "深水埗": (22.3307, 114.1622),
    "沙田": (22.3826, 114.1878),
    "荃灣": (22.3736, 114.1178),
    "屯門": (22.395, 113.973),
    "元朗": (22.4462, 114.0349),
    "將軍澳": (22.3074, 114.2598),
    "上水": (22.501, 114.128),
    "東涌": (22.289, 113.941),
    "跑馬地馬場周邊街道": (22.2722, 114.1855),    "禮頓山": (22.2755, 114.1860),
}

# Points that SHOULD be excluded (hillside / country park / racecourse).
SHOULD_BE_EXCLUDED = {
    "太平山頂": (22.2711, 114.1497),
    "山頂纜車站": (22.2759, 114.1455),
    "聶歌信山": (22.2620, 114.1980),
    "渣甸山": (22.2640, 114.1960),
    "跑馬地馬場內圈": (22.2730, 114.1850),
    "金馬倫山": (22.2660, 114.1780),}

bad = 0
print("MUST stay residential (homes should be allowed):")
for name, (lat, lng) in MUST_BE_OK.items():
    ok = is_residential(lat, lng)
    if not ok:
        bad += 1
    print(f"  {name:16} {'OK' if ok else 'BLOCKED <<< BUG'}")

print("\nSHOULD be excluded (hills / parks):")
for name, (lat, lng) in SHOULD_BE_EXCLUDED.items():
    excluded = not is_residential(lat, lng)
    if not excluded:
        bad += 1
    print(f"  {name:16} {'OK (excluded)' if excluded else 'NOT EXCLUDED <<< BUG'}")

print(f"\nproblems: {bad}")
