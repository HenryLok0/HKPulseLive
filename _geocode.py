"""Geocode venue names from data.js via Nominatim so labels match real places."""

import json
import re
import time
import urllib.parse
import urllib.request

src = open("js/data.js", encoding="utf-8").read()

names = set()
for key in ("park", "market", "mall"):
    for m in re.finditer(rf'{key}: "([^"]+)"', src):
        names.add(m.group(1))

# Skip generic labels that are not a real single venue.
skip = {"街市", "超市", "梅窩", "正街", "西貢苑一帶", "大坑蓮花宮一帶", "翠屏河一帶", "城門河畔"}
names = sorted(n for n in names if n not in skip)
print("venues:", len(names))

results = {}
for i, name in enumerate(names, 1):
    q = f"{name}, Hong Kong"
    url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
        {"q": q, "format": "json", "limit": 1, "countrycodes": "hk"}
    )
    req = urllib.request.Request(url, headers={"User-Agent": "HKPulseLive-geocode/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            data = json.loads(r.read().decode())
        if data:
            results[name] = {
                "lat": round(float(data[0]["lat"]), 5),
                "lng": round(float(data[0]["lon"]), 5),
                "found": data[0].get("display_name", "")[:70],
            }
        else:
            results[name] = None
    except Exception as e:
        results[name] = {"error": str(e)[:60]}
    if i % 20 == 0:
        print(i, "/", len(names))
    time.sleep(1.1)

ok = {k: v for k, v in results.items() if v and "lat" in v}
print("resolved:", len(ok), "of", len(names))
with open("_venues.json", "w", encoding="utf-8") as f:
    json.dump(results, f, ensure_ascii=False, indent=1)

for k, v in list(results.items()):
    if not v or "lat" not in v:
        print("MISS", k)
