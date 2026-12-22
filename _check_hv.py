"""Check Happy Valley / Tai Hang coordinates against OSM to find the hillside bug."""

import json
import time
import urllib.request

POINTS = {
    "跑馬地 anchor (data)": (22.276, 114.192),
    "跑馬地 馬場": (22.2705, 114.1845),
    "跑馬地 成和道": (22.2723, 114.1861),
    "跑馬地 藍塘道": (22.2690, 114.1900),
    "大坑 anchor (data)": (22.270, 114.184),
    "大坑 浣紗街": (22.2773, 114.1864),
    "銅鑼灣": (22.280, 114.184),
    "灣仔": (22.277, 114.173),
    "黃泥涌道": (22.2730, 114.1880),
    "司徒拔道": (22.2660, 114.1780),
}

for name, (lat, lng) in POINTS.items():
    url = f"https://nominatim.openstreetmap.org/reverse?lat={lat}&lon={lng}&format=json&zoom=18"
    req = urllib.request.Request(url, headers={"User-Agent": "HKPulseLive-check/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            d = json.loads(r.read().decode())
        print(f"{name:22} {lat},{lng} -> {d.get('display_name', '')[:100]}")
    except Exception as e:
        print(name, "ERR", e)
    time.sleep(1.2)
