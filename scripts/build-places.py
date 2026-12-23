#!/usr/bin/env python3
"""HKPulseLive PLACES open-data build. Stdlib only.

Sources (cached in ../raw/, downloaded only if missing; --refresh to re-fetch):
  - Housing Authority open data API (prh-estates, hos-courts, shopping-centres,
    flatted-factory) in tc + en.
  - Hong Kong Housing Society estates/projects JSON via data.gov.hk listing
    (no coordinates in source; matched to OSM by name, unmatched reported).
  - OpenStreetMap Hong Kong extract (Geofabrik PBF), parsed locally with a
    stdlib protobuf/PBF reader. (c) OpenStreetMap contributors, ODbL.

Outputs in ../out/: places-residential.json, places-poi.json,
places-buildings.json, manifest.json. README.md is written by hand from the
manifest (counts are never hand-typed into data files).

Record schema (compact arrays; vocabularies in each file header):
  [id, nameZh, nameEn, typeIdx, classIdx, districtIdx, lat, lng, weight,
   sourceIdx, named(0/1)]
Unnamed classified buildings/POIs are KEPT with a generated
"<district><type label>" nameZh and named=0.
"""
import argparse, collections, datetime, gzip, hashlib, json, math, os, re
import struct, sys, urllib.request, zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "raw"); OUT = os.path.join(ROOT, "out")
BBOX = (22.13, 22.57, 113.83, 114.45)  # lat0, lat1, lng0, lng1
RETRIEVED = datetime.date.today().isoformat()

HA_DATASETS = ["prh-estates", "hos-courts", "shopping-centres", "flatted-factory"]
HKHS_IDS = ["4_5", "9", "1", "6", "2", "7", "10", "3", "8"]
GEOFABRIK_URL = "https://download.geofabrik.de/asia/china/hong-kong-latest.osm.pbf"

DISTRICTS = [  # (zh, en, centre lat, centre lng) - 18 districts
    ("中西區", "Central and Western", 22.286, 114.150),
    ("灣仔區", "Wan Chai", 22.277, 114.175),
    ("東區", "Eastern", 22.284, 114.225),
    ("南區", "Southern", 22.247, 114.158),
    ("油尖旺區", "Yau Tsim Mong", 22.321, 114.169),
    ("深水埗區", "Sham Shui Po", 22.330, 114.162),
    ("九龍城區", "Kowloon City", 22.328, 114.191),
    ("黃大仙區", "Wong Tai Sin", 22.342, 114.193),
    ("觀塘區", "Kwun Tong", 22.312, 114.226),
    ("荃灣區", "Tsuen Wan", 22.371, 114.113),
    ("屯門區", "Tuen Mun", 22.391, 113.977),
    ("元朗區", "Yuen Long", 22.444, 114.022),
    ("北區", "North", 22.496, 114.138),
    ("大埔區", "Tai Po", 22.451, 114.164),
    ("西貢區", "Sai Kung", 22.382, 114.270),
    ("沙田區", "Sha Tin", 22.387, 114.195),
    ("葵青區", "Kwai Tsing", 22.355, 114.128),
    ("離島區", "Islands", 22.262, 113.945),
]
DISTRICT_ZH = {d[0].rstrip("區"): i for i, d in enumerate(DISTRICTS)}
DISTRICT_ZH.update({d[0]: i for i, d in enumerate(DISTRICTS)})

TYPE_ZH = {
    "public_estate": "公共屋邨", "hos_court": "居屋屋苑", "hkhs_estate": "房協屋邨",
    "private_estate": "私人屋苑", "residential_building": "住宅大廈",
    "village_house": "村屋", "neighbourhood": "地區",
    "mall": "商場", "market": "街市", "supermarket": "超級市場", "shop": "商店",
    "restaurant": "餐廳", "cafe": "咖啡店", "bar": "酒吧",
    "kindergarten": "幼稚園", "primary_school": "小學", "secondary_school": "中學",
    "school": "學校", "university": "大學／大專", "library": "圖書館",
    "hospital": "醫院", "clinic": "診所", "pharmacy": "藥房",
    "park": "公園", "playground": "遊樂場", "sports": "體育設施", "beach": "泳灘",
    "office": "辦公室", "commercial_building": "商業大廈",
    "industrial_building": "工業大廈", "warehouse": "倉庫", "hotel": "酒店",
    "government": "政府設施", "police": "警署", "fire_station": "消防局",
    "religious": "宗教場所", "cinema": "戲院", "theatre": "劇院",
    "museum": "博物館", "attraction": "景點", "transport_hub": "交通樞紐",
    "pier": "碼頭", "community": "社區設施", "elderly_care": "安老設施",
    "childcare": "幼兒設施", "service": "服務設施", "fuel": "油站",
    "parking": "停車場", "other_building": "建築物", "farm": "農地",
}
# default weight (capacity proxy units) for point POIs with no area/levels
TYPE_WEIGHT = {
    "restaurant": 3, "cafe": 2, "bar": 2, "shop": 3, "supermarket": 12,
    "pharmacy": 2, "clinic": 4, "kindergarten": 6, "primary_school": 30,
    "secondary_school": 40, "school": 30, "university": 200, "library": 15,
    "hospital": 150, "mall": 80, "market": 25, "hotel": 40, "office": 10,
    "park": 20, "playground": 4, "sports": 20, "beach": 20, "museum": 20,
    "attraction": 15, "cinema": 15, "theatre": 15, "religious": 8,
    "government": 20, "police": 10, "fire_station": 10, "community": 10,
    "elderly_care": 15, "childcare": 5, "service": 4, "fuel": 4,
    "parking": 10, "transport_hub": 40, "pier": 15, "neighbourhood": 100,
    "private_estate": 100, "public_estate": 200, "hos_court": 100,
    "hkhs_estate": 80, "residential_building": 20, "village_house": 1,
    "commercial_building": 40, "industrial_building": 40, "warehouse": 15,
    "other_building": 5, "farm": 5,
}

# ---------------------------------------------------------------- download
def fetch(url, dest, refresh=False):
    if os.path.exists(dest) and not refresh:
        return False
    req = urllib.request.Request(url, headers={"User-Agent": "HKPulseLive-places-build/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r, open(dest + ".part", "wb") as f:
        while True:
            chunk = r.read(1 << 20)
            if not chunk: break
            f.write(chunk)
    os.replace(dest + ".part", dest)
    return True

def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""): h.update(chunk)
    return h.hexdigest()

# ---------------------------------------------------------------- PBF reader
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
    """Yield (strings, groups, granularity, lat_off, lon_off); groups = list of
    (kind, raw_bytes) with kind in node/dense/way/relation."""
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
            if field == 1:  # stringtable
                for sf, sw, sv in _fields(val):
                    if sf == 1: strings.append(sv.decode("utf-8", "replace"))
            elif field == 2:  # primitivegroup
                for gf, gw, gv in _fields(val):
                    kind = {1: "node", 2: "dense", 3: "way", 4: "relation"}.get(gf)
                    if kind: groups.append((kind, gv))
            elif field == 17: gran = val
            elif field == 18: lat_off = _zz(val)
            elif field == 19: lon_off = _zz(val)
        yield strings, groups, gran, lat_off, lon_off

def _tags(strings, keys, vals):
    return {strings[k]: strings[v] for k, v in zip(keys, vals)}

def parse_dense(buf, strings, gran, lat_off, lon_off):
    ids = lats = lons = kv = None
    for field, wire, val in _fields(buf):
        if field == 1: ids = [_zz(v) for v in _packed(val)]
        elif field == 8: lats = [_zz(v) for v in _packed(val)]
        elif field == 9: lons = [_zz(v) for v in _packed(val)]
        elif field == 10: kv = _packed(val)
    out = []
    nid = lat = lon = 0; kvi = 0
    for i in range(len(ids)):
        nid += ids[i]; lat += lats[i]; lon += lons[i]
        tags = {}
        if kv is not None:
            while kvi < len(kv) and kv[kvi] != 0:
                tags[strings[kv[kvi]]] = strings[kv[kvi + 1]]; kvi += 2
            kvi += 1
        out.append((nid, 1e-9 * (lat_off + gran * lat),
                    1e-9 * (lon_off + gran * lon), tags))
    return out

def parse_node(buf, strings, gran, lat_off, lon_off):
    nid = lat = lon = 0; keys = vals = []
    for field, wire, val in _fields(buf):
        if field == 1: nid = _zz(val)
        elif field == 2: keys = _packed(val)
        elif field == 3: vals = _packed(val)
        elif field == 8: lat = _zz(val)
        elif field == 9: lon = _zz(val)
    return nid, 1e-9 * (lat_off + gran * lat), 1e-9 * (lon_off + gran * lon), \
        _tags(strings, keys, vals)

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

# ---------------------------------------------------------------- classify
MICRO_AMENITY = {
    "bench", "waste_basket", "bicycle_parking", "vending_machine", "atm",
    "post_box", "telephone", "clock", "drinking_water", "fountain",
    "recycling", "toilets", "shower", "charging_station", "grit_bin",
    "letter_box", "parking_entrance", "parking_space", "motorcycle_parking",
    "bicycle_rental", "car_sharing", "taxi", "shelter", "hunting_stand",
    "bbq", "waste_disposal", "water_point", "sanitary_dump_station",
    "compressed_air", "vehicle_inspection", "parcel_locker", "public_bookcase",
    "give_box", "luggage_locker", "payment_terminal", "photo_booth",
    "ticket_validator", "weighbridge", "loading_dock", "watering_place",
    "animal_boarding", "animal_breeding", "animal_shelter", "game_feeding",
    "kitchen", "public_bath", "dressing_room", "coworking_space",
}
AMENITY_TYPE = {
    "restaurant": ("restaurant", "retail"), "fast_food": ("restaurant", "retail"),
    "food_court": ("restaurant", "retail"), "cafe": ("cafe", "retail"),
    "bar": ("bar", "retail"), "pub": ("bar", "retail"),
    "biergarten": ("bar", "retail"), "nightclub": ("bar", "retail"),
    "ice_cream": ("cafe", "retail"),
    "kindergarten": ("kindergarten", "education"),
    "childcare": ("childcare", "education"),
    "school": ("school", "education"), "university": ("university", "education"),
    "college": ("university", "education"), "library": ("library", "institutional"),
    "hospital": ("hospital", "healthcare"), "clinic": ("clinic", "healthcare"),
    "doctors": ("clinic", "healthcare"), "dentist": ("clinic", "healthcare"),
    "pharmacy": ("pharmacy", "healthcare"),
    "police": ("police", "institutional"),
    "fire_station": ("fire_station", "institutional"),
    "marketplace": ("market", "retail"),
    "place_of_worship": ("religious", "institutional"),
    "cinema": ("cinema", "retail"), "theatre": ("theatre", "institutional"),
    "arts_centre": ("museum", "institutional"),
    "bus_station": ("transport_hub", "transport"),
    "ferry_terminal": ("pier", "transport"),
    "townhall": ("government", "institutional"),
    "courthouse": ("government", "institutional"),
    "public_building": ("government", "institutional"),
    "post_office": ("service", "commercial"), "bank": ("service", "commercial"),
    "bureau_de_change": ("service", "commercial"),
    "community_centre": ("community", "institutional"),
    "social_centre": ("community", "institutional"),
    "social_facility": ("elderly_care", "healthcare"),
    "nursing_home": ("elderly_care", "healthcare"),
    "fuel": ("fuel", "commercial"), "parking": ("parking", "transport"),
    "conference_centre": ("commercial_building", "commercial"),
    "events_venue": ("commercial_building", "commercial"),
    "exhibition_centre": ("museum", "institutional"),
    "crematorium": ("government", "institutional"),
    "funeral_hall": ("service", "commercial"),
    "grave_yard": ("religious", "institutional"),
    "monastery": ("religious", "institutional"),
    "prep_school": ("school", "education"),
    "language_school": ("school", "education"),
    "music_school": ("school", "education"),
    "driving_school": ("school", "education"),
    "research_institute": ("university", "education"),
    "planetarium": ("museum", "institutional"),
    "casino": ("bar", "retail"), "gambling": ("bar", "retail"),
    "brothel": ("service", "commercial"), "stripclub": ("bar", "retail"),
    "swingerclub": ("bar", "retail"),
    "veterinary": ("clinic", "healthcare"),
    "healthcare": ("clinic", "healthcare"),
    "waste_transfer_station": ("industrial_building", "industrial"),
    "prison": ("government", "institutional"),
    "customs": ("government", "institutional"),
    "ranger_station": ("government", "institutional"),
    "lifeguard": ("beach", "other"), "lifeboat_station": ("pier", "transport"),
    "boat_rental": ("pier", "transport"), "boat_storage": ("warehouse", "industrial"),
    "car_rental": ("service", "commercial"), "car_wash": ("service", "commercial"),
    "car_repair": ("service", "commercial"), "motorcycle_repair": ("service", "commercial"),
    "studio": ("office", "commercial"), "dojo": ("sports", "commercial"),
    "dancing_school": ("school", "commercial"), "training": ("school", "commercial"),
    "toy_library": ("library", "institutional"), "archive": ("library", "institutional"),
    "refugee_site": ("community", "institutional"),
    "slaughterhouse": ("industrial_building", "industrial"),
    "market": ("market", "retail"), "food_bank": ("community", "institutional"),
}
SHOP_TYPE = {
    "mall": ("mall", "retail"), "department_store": ("mall", "retail"),
    "supermarket": ("supermarket", "retail"),
    "convenience": ("shop", "retail"),
}
LEISURE_TYPE = {
    "park": ("park", "other"), "garden": ("park", "other"),
    "nature_reserve": ("park", "other"), "common": ("park", "other"),
    "playground": ("playground", "other"),
    "sports_centre": ("sports", "institutional"), "stadium": ("sports", "institutional"),
    "pitch": ("sports", "other"), "track": ("sports", "other"),
    "swimming_pool": ("sports", "institutional"),
    "fitness_centre": ("sports", "commercial"), "golf_course": ("sports", "other"),
    "marina": ("pier", "transport"), "beach_resort": ("beach", "other"),
    "water_park": ("sports", "commercial"), "ice_rink": ("sports", "institutional"),
    "sports_hall": ("sports", "institutional"), "fitness_station": ("sports", "other"),
    "amusement_arcade": ("attraction", "commercial"), "slipway": ("pier", "transport"),
    "resort": ("hotel", "commercial"), "social_club": ("community", "institutional"),
    "sauna": ("sports", "commercial"), "playing_fields": ("sports", "other"),
    "bathing_place": ("beach", "other"), "recreation_ground": ("park", "other"),
    "picnic_table": None, "bleachers": None, "bird_hide": None, "firepit": None,
    "horse_riding": ("sports", "other"), "fishing": ("park", "other"),
    "dog_park": ("park", "other"), "outdoor_seating": None,
}
TOURISM_TYPE = {
    "hotel": ("hotel", "commercial"), "hostel": ("hotel", "commercial"),
    "guest_house": ("hotel", "commercial"), "motel": ("hotel", "commercial"),
    "apartment": ("hotel", "commercial"), "chalet": ("hotel", "commercial"),
    "museum": ("museum", "institutional"), "gallery": ("museum", "institutional"),
    "attraction": ("attraction", "other"), "theme_park": ("attraction", "commercial"),
    "zoo": ("attraction", "institutional"), "aquarium": ("attraction", "institutional"),
    "viewpoint": ("attraction", "other"), "artwork": None, "information": None,
    "picnic_site": ("park", "other"), "camp_site": ("park", "other"),
    "camp_pitch": ("park", "other"), "yes": ("attraction", "other"),
}
BUILDING_TYPE = {
    "residential": ("residential_building", "residential"),
    "apartments": ("residential_building", "residential"),
    "house": ("village_house", "residential"),
    "detached": ("village_house", "residential"),
    "semidetached_house": ("village_house", "residential"),
    "terrace": ("village_house", "residential"),
    "bungalow": ("village_house", "residential"),
    "dormitory": ("residential_building", "residential"),
    "commercial": ("commercial_building", "commercial"),
    "office": ("office", "commercial"),
    "retail": ("mall", "retail"), "supermarket": ("supermarket", "retail"),
    "kiosk": ("shop", "retail"),
    "industrial": ("industrial_building", "industrial"),
    "warehouse": ("warehouse", "industrial"),
    "manufacture": ("industrial_building", "industrial"),
    "factory": ("industrial_building", "industrial"),
    "hotel": ("hotel", "commercial"),
    "school": ("school", "education"), "kindergarten": ("kindergarten", "education"),
    "university": ("university", "education"), "college": ("university", "education"),
    "hospital": ("hospital", "healthcare"),
    "church": ("religious", "institutional"), "mosque": ("religious", "institutional"),
    "temple": ("religious", "institutional"), "cathedral": ("religious", "institutional"),
    "chapel": ("religious", "institutional"), "shrine": ("religious", "institutional"),
    "government": ("government", "institutional"),
    "public": ("government", "institutional"), "civic": ("government", "institutional"),
    "fire_station": ("fire_station", "institutional"),
    "police": ("police", "institutional"),
    "transportation": ("transport_hub", "transport"),
    "train_station": ("transport_hub", "transport"),
    "parking": ("parking", "transport"), "garage": ("parking", "transport"),
    "garages": ("parking", "transport"), "carport": ("parking", "transport"),
    "stadium": ("sports", "institutional"), "sports_hall": ("sports", "institutional"),
    "sports_centre": ("sports", "institutional"),
    "warehouse_": ("warehouse", "industrial"),
    "greenhouse": ("other_building", "other"), "barn": ("warehouse", "industrial"),
    "stable": ("other_building", "other"), "shed": ("other_building", "other"),
    "hut": ("other_building", "other"), "roof": ("other_building", "other"),
    "service": ("other_building", "other"), "construction": ("other_building", "other"),
    "ruins": ("other_building", "other"), "container": ("other_building", "other"),
    "transformer_tower": ("other_building", "other"),
    "digester": ("industrial_building", "industrial"),
    "silo": ("warehouse", "industrial"), "storage_tank": ("warehouse", "industrial"),
    "water_tower": ("other_building", "other"),
    "grandstand": ("sports", "institutional"), "pavilion": ("park", "other"),
    "boathouse": ("other_building", "other"), "hangar": ("warehouse", "industrial"),
    "farm": ("other_building", "other"), "farm_auxiliary": ("other_building", "other"),
    "presbytery": ("religious", "institutional"),
    "monastery": ("religious", "institutional"),
    "gatehouse": ("other_building", "other"), "guardhouse": ("other_building", "other"),
    "toilets": ("other_building", "other"), "bunker": ("other_building", "other"),
    "bridge": ("other_building", "other"), "tower": ("other_building", "other"),
    "booth": ("other_building", "other"), "castle": ("attraction", "other"),
    "fort": ("attraction", "other"), "museum": ("museum", "institutional"),
    "theatre": ("theatre", "institutional"), "cinema": ("cinema", "retail"),
    "library": ("library", "institutional"), "market": ("market", "retail"),
}
HEALTHCARE_TYPE = {
    "hospital": ("hospital", "healthcare"), "clinic": ("clinic", "healthcare"),
    "doctor": ("clinic", "healthcare"), "dentist": ("clinic", "healthcare"),
    "pharmacy": ("pharmacy", "healthcare"), "centre": ("clinic", "healthcare"),
    "rehabilitation": ("clinic", "healthcare"), "nurse": ("clinic", "healthcare"),
    "alternative": ("clinic", "healthcare"), "laboratory": ("clinic", "healthcare"),
    "blood_donation": ("clinic", "healthcare"), "dialysis": ("clinic", "healthcare"),
    "optometrist": ("clinic", "healthcare"), "psychotherapist": ("clinic", "healthcare"),
    "physiotherapist": ("clinic", "healthcare"), "speech_therapist": ("clinic", "healthcare"),
    "occupational_therapist": ("clinic", "healthcare"),
    "podiatrist": ("clinic", "healthcare"), "audiologist": ("clinic", "healthcare"),
    "blood_bank": ("clinic", "healthcare"), "vaccination_centre": ("clinic", "healthcare"),
    "hospice": ("elderly_care", "healthcare"),
    "midwife": ("clinic", "healthcare"), "birthing_centre": ("clinic", "healthcare"),
    "counselling": ("clinic", "healthcare"),
}
RELEVANT_KEYS = {"building", "amenity", "shop", "leisure", "tourism", "office",
                 "healthcare", "landuse", "place", "natural", "man_made",
                 "railway", "aeroway", "public_transport", "building:part"}

def has_name(tags):
    return any(tags.get(k) for k in ("name:zh-Hant", "name:zh", "name", "name:en"))

def classify(tags):
    """Return (type, class) or (None, reject_reason) or (None, None) if the
    element carries no place-relevant tag at all."""
    if "building:part" in tags and "building" not in tags:
        return None, "building_part_layer"
    amenity = tags.get("amenity")
    if amenity:
        if amenity in MICRO_AMENITY: return None, "micro_amenity_not_a_place"
        if amenity in AMENITY_TYPE:
            t, c = AMENITY_TYPE[amenity]
            if t == "school": t = school_level(tags)
            if t == "elderly_care" and tags.get("social_facility") in (
                    "group_home", "assisted_living", "nursing_home", "shelter"):
                pass
            return t, c
        # unknown amenity: still a place if named or a building
        if has_name(tags) or "building" in tags:
            return "community", "institutional"
        return None, "unknown_amenity_unnamed"
    shop = tags.get("shop")
    if shop:
        if shop in ("vacant", "no"): return None, "vacant_shop"
        return SHOP_TYPE.get(shop, ("shop", "retail"))
    hc = tags.get("healthcare")
    if hc and hc != "no":
        return HEALTHCARE_TYPE.get(hc, ("clinic", "healthcare"))
    leisure = tags.get("leisure")
    if leisure:
        if leisure in LEISURE_TYPE:
            v = LEISURE_TYPE[leisure]
            return v if v else (None, "micro_leisure_not_a_place")
        return ("sports", "other") if has_name(tags) else (None, "unknown_leisure_unnamed")
    tourism = tags.get("tourism")
    if tourism:
        if tourism in TOURISM_TYPE:
            v = TOURISM_TYPE[tourism]
            return v if v else (None, "micro_tourism_not_a_place")
        return ("attraction", "other") if has_name(tags) else (None, "unknown_tourism_unnamed")
    office = tags.get("office")
    if office:
        if office == "government": return "government", "institutional"
        return "office", "commercial"
    if tags.get("railway") in ("station", "halt") or \
       tags.get("public_transport") == "station" or \
       tags.get("aeroway") in ("terminal", "aerodrome"):
        return "transport_hub", "transport"
    if tags.get("man_made") == "pier":
        return "pier", "transport"
    building = tags.get("building")
    if building and building != "no":
        if building == "retail" and re.search(r"街市|市場|market",
                                              (tags.get("name:zh") or "") + (tags.get("name") or ""), re.I):
            return "market", "retail"
        t, c = BUILDING_TYPE.get(building, ("other_building", "other"))
        if t == "school": t = school_level(tags)
        return t, c
    landuse = tags.get("landuse")
    if landuse:
        if not has_name(tags): return None, "unnamed_landuse_no_anchor_name"
        return {
            "residential": ("private_estate", "residential"),
            "commercial": ("commercial_building", "commercial"),
            "retail": ("mall", "retail"),
            "industrial": ("industrial_building", "industrial"),
            "institutional": ("government", "institutional"),
            "education": ("school", "education"),
            "religious": ("religious", "institutional"),
            "cemetery": ("religious", "other"),
            "recreation_ground": ("park", "other"),
            "village_green": ("park", "other"), "grass": ("park", "other"),
            "meadow": ("park", "other"), "forest": ("park", "other"),
            "allotments": ("park", "other"), "military": ("government", "institutional"),
            "prison": ("government", "institutional"), "civic": ("government", "institutional"),
            "police": ("police", "institutional"), "healthcare": ("clinic", "healthcare"),
            "railway": ("transport_hub", "transport"), "garages": ("parking", "transport"),
            "quarry": ("industrial_building", "industrial"),
            "landfill": ("industrial_building", "industrial"),
            "farmland": ("farm", "other"), "farmyard": ("farm", "other"),
            "orchard": ("farm", "other"), "plant_nursery": ("shop", "retail"),
        }.get(landuse, (None, "landuse_not_a_place"))
    place = tags.get("place")
    if place:
        if place in ("neighbourhood", "suburb", "village", "hamlet", "quarter",
                     "town", "city", "island", "borough", "district",
                     "locality", "square", "isolated_dwelling"):
            return ("neighbourhood", "residential") if has_name(tags) else \
                   (None, "unnamed_place")
        return None, "place_not_a_place_anchor"
    natural = tags.get("natural")
    if natural == "beach": return "beach", "other"
    if natural == "peak": return "attraction", "other"
    for k in ("natural", "man_made", "railway", "aeroway", "public_transport"):
        if k in tags: return None, f"{k}_not_a_place_anchor"
    if RELEVANT_KEYS & tags.keys():
        return None, "relevant_tag_not_a_place"
    return None, None

def school_level(tags):
    blob = " ".join(tags.get(k, "") for k in
                    ("name:zh-Hant", "name:zh", "name", "name:en", "operator"))
    isced = tags.get("isced:level", "")
    if "幼稚園" in blob or "kindergarten" in blob.lower(): return "kindergarten"
    primary = bool(re.search(r"小學|小学|primary", blob, re.I)) or "1" in isced
    secondary = bool(re.search(r"中學|中学|secondary|書院|college", blob, re.I)) or \
        any(x in isced for x in ("2", "3"))
    if primary and not secondary: return "primary_school"
    if secondary and not primary: return "secondary_school"
    if primary and secondary: return "school"
    return "school"

# ---------------------------------------------------------------- geometry
def polygon_area_centroid(coords):
    """coords [(lat,lng)]; returns (area_m2, clat, clng) equirect approx."""
    if len(coords) < 3:
        lat = sum(c[0] for c in coords) / len(coords)
        lng = sum(c[1] for c in coords) / len(coords)
        return 0.0, lat, lng
    lat0 = coords[0][0]
    kx = 111320.0 * math.cos(math.radians(lat0)); ky = 110540.0
    pts = [(c[1] * kx, c[0] * ky) for c in coords]
    a = cx = cy = 0.0
    for i in range(len(pts)):
        x1, y1 = pts[i]; x2, y2 = pts[(i + 1) % len(pts)]
        cross = x1 * y2 - x2 * y1
        a += cross; cx += (x1 + x2) * cross; cy += (y1 + y2) * cross
    if abs(a) < 1e-9:
        lat = sum(c[0] for c in coords) / len(coords)
        lng = sum(c[1] for c in coords) / len(coords)
        return 0.0, lat, lng
    a *= 0.5; cx /= 6 * a; cy /= 6 * a
    return abs(a), cy / ky, cx / kx

def point_in_ring(lat, lng, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        yi, xi = ring[i]; yj, xj = ring[j]
        if (yi > lat) != (yj > lat):
            x = xi + (lat - yi) / (yj - yi) * (xj - xi)
            if lng < x: inside = not inside
        j = i
    return inside

def stitch_rings(way_coords):
    """Join way coordinate lists into rings by shared endpoints."""
    segs = [list(c) for c in way_coords if len(c) >= 2]
    rings = []
    while segs:
        ring = segs.pop()
        progressed = True
        while progressed and ring[0] != ring[-1]:
            progressed = False
            for i, s in enumerate(segs):
                if s[0] == ring[-1]: ring += s[1:]
                elif s[-1] == ring[-1]: ring += list(reversed(s))[1:]
                elif s[-1] == ring[0]: ring = s[:-1] + ring
                elif s[0] == ring[0]: ring = list(reversed(s))[:-1] + ring
                else: continue
                segs.pop(i); progressed = True; break
        rings.append(ring)
    return rings

class DistrictIndex:
    """Point-in-polygon over OSM admin boundary relations, cached on a
    ~170 m grid (cell centre tested); nearest-centre fallback."""
    def __init__(self, polygons):  # polygons: {district_idx: [ring,...]}
        self.polygons = polygons
        self.bbox = {}
        for idx, rings in polygons.items():
            lats = [p[0] for r in rings for p in r]; lngs = [p[1] for r in rings for p in r]
            self.bbox[idx] = (min(lats), max(lats), min(lngs), max(lngs))
        self.cache = {}
        self.method_counts = collections.Counter()

    def lookup(self, lat, lng):
        cell = (round(lat / 0.0015), round(lng / 0.0015))
        if cell in self.cache:
            self.method_counts["pip_grid_cache"] += 1
            return self.cache[cell]
        clat, clng = cell[0] * 0.0015, cell[1] * 0.0015
        found = None
        cands = [i for i, b in self.bbox.items()
                 if b[0] <= clat <= b[1] and b[2] <= clng <= b[3]]
        cands.sort(key=lambda i: (self.bbox[i][1] - self.bbox[i][0]) *
                                 (self.bbox[i][3] - self.bbox[i][2]))
        for i in cands:
            if any(point_in_ring(clat, clng, r) for r in self.polygons[i]):
                found = i; break
        if found is None:
            # exact point retry (coastline cells), then nearest centre
            for i in cands:
                if any(point_in_ring(lat, lng, r) for r in self.polygons[i]):
                    found = i; break
        if found is None:
            found = min(range(18), key=lambda i: (DISTRICTS[i][2] - lat) ** 2 +
                        (DISTRICTS[i][3] - lng) ** 2)
            self.method_counts["nearest_centre_fallback"] += 1
        else:
            self.method_counts["pip"] += 1
        self.cache[cell] = found
        return found

# ---------------------------------------------------------------- records
def names_from_tags(tags):
    zh = tags.get("name:zh-Hant") or tags.get("name:zh") or ""
    name = tags.get("name") or ""
    en = tags.get("name:en") or ""
    if not zh and name and re.search(r"[一-鿿]", name): zh = name
    if not en and name and not re.search(r"[一-鿿]", name): en = name
    if not zh: zh = en or name
    return zh.strip(), en.strip()

def levels_from_tags(tags, typ):
    for k in ("building:levels", "levels"):
        v = tags.get(k)
        if v:
            m = re.search(r"[\d.]+", v)
            if m:
                try: return max(1.0, min(120.0, float(m.group())))
                except ValueError: pass
    h = tags.get("height")
    if h:
        m = re.search(r"[\d.]+", h)
        if m:
            try: return max(1.0, min(120.0, float(m.group()) / 3.0))
            except ValueError: pass
    return {"residential_building": 12, "village_house": 3, "mall": 4,
            "commercial_building": 15, "industrial_building": 10,
            "office": 15, "hotel": 15, "warehouse": 3,
            "other_building": 3}.get(typ, 3)

def weight_for(typ, area_m2, levels):
    if area_m2 and area_m2 > 0:
        if typ in ("park", "beach", "playground", "sports", "neighbourhood",
                   "private_estate"):
            w = area_m2 / 800.0
        elif typ in ("residential_building", "village_house"):
            w = area_m2 * levels / 350.0   # ~flats/10 proxy
        else:
            w = area_m2 * levels / 500.0
        return max(1, min(2000, round(w)))
    return TYPE_WEIGHT.get(typ, 5)

def norm_name(s):
    return re.sub(r"[\s\-·・()（）/]", "", (s or "").lower())

def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-") or "x"

# ---------------------------------------------------------------- main build
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true", help="re-download raw sources")
    ap.add_argument("--probe", action="store_true", help="print OSM boundary/tag stats only")
    args = ap.parse_args()
    os.makedirs(RAW, exist_ok=True); os.makedirs(OUT, exist_ok=True)
    sources_meta = []

    # ---- fetch (cache-first)
    for ds in HA_DATASETS:
        for lang in ("tc", "en"):
            url = f"https://data.housingauthority.gov.hk/psi/rest/criteriafilter/{ds}/{lang}/json"
            fetch(url, os.path.join(RAW, f"ha_{ds}_{lang}.json"), args.refresh)
    for hid in HKHS_IDS:
        fetch(f"https://www.hkhs.com/api/json?type=ha&id={hid}",
              os.path.join(RAW, f"hkhs_{hid}.json"), args.refresh)
    fetch("https://data.gov.hk/en-data/api/3/action/package_show?id=hkhs-hkhs-hkhs-estates-and-projects",
          os.path.join(RAW, "hkhs_package.json"), args.refresh)
    pbf_candidates = sorted(f for f in os.listdir(RAW) if f.endswith(".osm.pbf"))
    if pbf_candidates and not args.refresh:
        pbf_path = os.path.join(RAW, pbf_candidates[-1])
    else:
        pbf_path = os.path.join(RAW, "hong-kong-latest.osm.pbf")
        fetch(GEOFABRIK_URL, pbf_path, args.refresh)
    print("PBF:", pbf_path, os.path.getsize(pbf_path), flush=True)

    rejected = collections.Counter()
    stats = collections.Counter()
    tag_value_counts = collections.defaultdict(collections.Counter)

    # ---- OSM pass 1: nodes, candidate ways, relations of interest
    node_coords = {}          # id -> packed int (lat_e7, lng_e7)
    osm_records = []          # dicts
    boundary_relations = []   # (rid, members, tags)
    relation_candidates = []  # (rid, members, tags, type, class)
    water_relations = []
    needed_way_ids = set()

    def pack(lat, lng):
        return (int(round(lat * 1e7)) + 900000000) << 32 | \
               (int(round(lng * 1e7)) + 1800000000)
    def unpack(v):
        return ((v >> 32) - 900000000) / 1e7, ((v & 0xFFFFFFFF) - 1800000000) / 1e7

    for strings, groups, gran, lat_off, lon_off in pbf_blocks(pbf_path):
        for kind, buf in groups:
            if kind in ("dense", "node"):
                nodes = parse_dense(buf, strings, gran, lat_off, lon_off) \
                    if kind == "dense" else [parse_node(buf, strings, gran, lat_off, lon_off)]
                for nid, lat, lng, tags in nodes:
                    stats["osm_nodes"] += 1
                    node_coords[nid] = pack(lat, lng)
                    if not tags: continue
                    for k in ("building", "amenity", "shop", "leisure", "tourism",
                              "office", "healthcare", "place"):
                        if k in tags: tag_value_counts[k][tags[k]] += 1
                    typ, cls_or_reason = classify(tags)
                    if typ is None:
                        if cls_or_reason: rejected[cls_or_reason] += 1
                        continue
                    if not (BBOX[0] <= lat <= BBOX[1] and BBOX[2] <= lng <= BBOX[3]):
                        rejected["outside_hk_bbox"] += 1; continue
                    zh, en = names_from_tags(tags)
                    osm_records.append(dict(
                        id=f"osm:node/{nid}", nameZh=zh, nameEn=en, type=typ,
                        cls=cls_or_reason, lat=lat, lng=lng, area=0.0,
                        levels=levels_from_tags(tags, typ), source="osm",
                        named=bool(zh), tags=tags, geom="node"))
            elif kind == "way":
                wid, refs, tags = parse_way(buf, strings)
                stats["osm_ways"] += 1
                if not tags: continue
                for k in ("building", "amenity", "shop", "leisure", "tourism",
                          "office", "healthcare", "landuse", "place", "natural"):
                    if k in tags: tag_value_counts[k][tags[k]] += 1
                if tags.get("natural") == "water" or \
                   tags.get("landuse") in ("reservoir", "basin"):
                    needed_way_ids.add(wid)
                    water_relations.append(("way", wid, tags))
                    continue
                typ, cls_or_reason = classify(tags)
                if typ is None:
                    if cls_or_reason: rejected[cls_or_reason] += 1
                    continue
                coords, missing = [], 0
                for r in refs:
                    v = node_coords.get(r)
                    if v is None: missing += 1
                    else: coords.append(unpack(v))
                if len(coords) < 1 or missing > len(refs) // 2:
                    rejected["missing_geometry_nodes"] += 1; continue
                closed = len(refs) >= 4 and refs[0] == refs[-1]
                if closed:
                    area, clat, clng = polygon_area_centroid(coords)
                else:
                    area = 0.0
                    clat = sum(c[0] for c in coords) / len(coords)
                    clng = sum(c[1] for c in coords) / len(coords)
                if not (BBOX[0] <= clat <= BBOX[1] and BBOX[2] <= clng <= BBOX[3]):
                    rejected["outside_hk_bbox"] += 1; continue
                zh, en = names_from_tags(tags)
                osm_records.append(dict(
                    id=f"osm:way/{wid}", nameZh=zh, nameEn=en, type=typ,
                    cls=cls_or_reason, lat=clat, lng=clng, area=area,
                    levels=levels_from_tags(tags, typ), source="osm",
                    named=bool(zh), tags=tags, geom="way"))
            elif kind == "relation":
                rid, members, tags = parse_relation(buf, strings)
                stats["osm_relations"] += 1
                if tags.get("boundary") == "administrative":
                    boundary_relations.append((rid, members, tags))
                    continue
                if tags.get("natural") == "water" or \
                   tags.get("landuse") in ("reservoir", "basin"):
                    water_relations.append(("relation", rid, tags, members))
                    for mt, mid, role in members:
                        if mt == 1: needed_way_ids.add(mid)
                    continue
                if tags.get("type") not in ("multipolygon", "site", "building"):
                    if RELEVANT_KEYS & tags.keys():
                        rejected["relation_type_not_place_geometry"] += 1
                    continue
                typ, cls_or_reason = classify(tags)
                if typ is None:
                    if cls_or_reason: rejected[cls_or_reason] += 1
                    continue
                relation_candidates.append((rid, members, tags, typ, cls_or_reason))
                for mt, mid, role in members:
                    if mt == 1: needed_way_ids.add(mid)
    print("pass1:", dict(stats), "candidate records:", len(osm_records),
          "boundary rels:", len(boundary_relations),
          "relation candidates:", len(relation_candidates), flush=True)
    for rid, members, tags in boundary_relations:
        print("  boundary", rid, tags.get("admin_level"), tags.get("name:zh"),
              tags.get("name"), tags.get("name:en"))
    if args.probe:
        for k, c in tag_value_counts.items():
            print(k, c.most_common(40))
        print("rejected so far:", dict(rejected))
        return

    # district boundary relations: pick admin_level with 18 HK districts
    by_level = collections.defaultdict(list)
    for rid, members, tags in boundary_relations:
        zh = (tags.get("name:zh") or tags.get("name") or "").strip()
        idx = DISTRICT_ZH.get(zh) or DISTRICT_ZH.get(zh.rstrip("區"))
        if idx is not None:
            by_level[tags.get("admin_level")].append((idx, rid, members, tags))
    district_level = max(by_level, key=lambda lv: len(by_level[lv])) if by_level else None
    district_relations = by_level.get(district_level, [])
    print("district admin_level:", district_level, "matched:", len(district_relations))
    for idx, rid, members, tags in district_relations:
        for mt, mid, role in members:
            if mt == 1 and role in ("outer", ""): needed_way_ids.add(mid)

    # ---- OSM pass 2: geometry for needed ways only
    way_geometry = {}
    for strings, groups, gran, lat_off, lon_off in pbf_blocks(pbf_path):
        for kind, buf in groups:
            if kind != "way": continue
            # cheap id peek: field 1 varint
            wid = None
            for field, wire, val in _fields(buf):
                if field == 1: wid = val; break
            if wid not in needed_way_ids: continue
            _, refs, _ = parse_way(buf, strings)
            coords = [unpack(node_coords[r]) for r in refs if r in node_coords]
            if len(coords) >= 2: way_geometry[wid] = coords
    print("needed ways:", len(needed_way_ids), "geometry found:", len(way_geometry),
          flush=True)
    del node_coords

    # district polygons
    district_polygons = {}
    for idx, rid, members, tags in district_relations:
        outer = [way_geometry[mid] for mt, mid, role in members
                 if mt == 1 and role in ("outer", "") and mid in way_geometry]
        rings = [r for r in stitch_rings(outer) if len(r) >= 4]
        if rings: district_polygons[idx] = rings
    print("district polygons:", {DISTRICTS[i][0]: len(r) for i, r in
                                  sorted(district_polygons.items())})
    district_index = DistrictIndex(district_polygons) if district_polygons else None

    def district_of(lat, lng):
        if district_index: return district_index.lookup(lat, lng)
        return min(range(18), key=lambda i: (DISTRICTS[i][2] - lat) ** 2 +
                   (DISTRICTS[i][3] - lng) ** 2)

    # water polygons (natural=water / reservoir / basin) for land check
    water_rings = []
    for item in water_relations:
        if item[0] == "way":
            g = way_geometry.get(item[1])
            if g and len(g) >= 4: water_rings.append(g)
        else:
            outer = [way_geometry[mid] for mt, mid, role in item[3]
                     if mt == 1 and role in ("outer", "") and mid in way_geometry]
            water_rings += [r for r in stitch_rings(outer) if len(r) >= 4]
    water_bbox = []
    for r in water_rings:
        lats = [p[0] for p in r]; lngs = [p[1] for p in r]
        area = polygon_area_centroid(r)[0]
        water_bbox.append((min(lats), max(lats), min(lngs), max(lngs), r, area))
    print("water rings:", len(water_rings))

    def in_water(lat, lng):
        # Only small/medium water bodies count: large natural=water polygons
        # are sea/harbour areas whose rings enclose land (holes not modelled),
        # so they false-positive on coastal land (e.g. HA estate in Stanley).
        for la0, la1, lo0, lo1, ring, area in water_bbox:
            if area <= 2_000_000 and la0 <= lat <= la1 and lo0 <= lng <= lo1 and \
               point_in_ring(lat, lng, ring):
                return True
        return False

    # relation candidate records (multipolygon/site/building)
    for rid, members, tags, typ, cls in relation_candidates:
        outer = [way_geometry[mid] for mt, mid, role in members
                 if mt == 1 and role in ("outer", "") and mid in way_geometry]
        if not outer:
            rejected["relation_missing_outer_geometry"] += 1; continue
        rings = stitch_rings(outer)
        total_area = 0.0; wlat = wlng = 0.0
        for ring in rings:
            if len(ring) >= 4:
                area, clat, clng = polygon_area_centroid(ring)
            else:
                area = 0.0
                clat = sum(c[0] for c in ring) / len(ring)
                clng = sum(c[1] for c in ring) / len(ring)
            w = max(area, 1.0)
            total_area += area; wlat += clat * w; wlng += clng * w
        wsum = sum(max(polygon_area_centroid(r)[0] if len(r) >= 4 else 0.0, 1.0)
                   for r in rings)
        clat, clng = wlat / wsum, wlng / wsum
        if not (BBOX[0] <= clat <= BBOX[1] and BBOX[2] <= clng <= BBOX[3]):
            rejected["outside_hk_bbox"] += 1; continue
        zh, en = names_from_tags(tags)
        osm_records.append(dict(
            id=f"osm:relation/{rid}", nameZh=zh, nameEn=en, type=typ, cls=cls,
            lat=clat, lng=clng, area=total_area,
            levels=levels_from_tags(tags, typ), source="osm",
            named=bool(zh), tags=tags, geom="relation"))

    # ---- Housing Authority records
    def ha_rows(ds, lang):
        with open(os.path.join(RAW, f"ha_{ds}_{lang}.json"), encoding="utf-8") as f:
            return json.load(f).get("data", [])
    def first_num(s):
        if s is None: return None
        txt = str(s).strip()
        try: return float(txt.replace(",", ""))
        except ValueError: pass
        m = re.search(r"\d{1,3}(?:[ ,]\d{3})+|\d+(?:\.\d+)?", txt)
        if not m: return None
        try: return float(m.group().replace(" ", "").replace(",", ""))
        except ValueError: return None
    ha_records = []; ha_coverage = {}; ha_unmatched = []
    HA_TYPE = {"prh-estates": ("public_estate", "residential"),
               "hos-courts": ("hos_court", "residential"),
               "shopping-centres": ("mall", "retail"),
               "flatted-factory": ("industrial_building", "industrial")}
    for ds in HA_DATASETS:
        tc, en = ha_rows(ds, "tc"), ha_rows(ds, "en")
        included = 0
        for i, row in enumerate(tc):
            def g(r, *keys):
                for k in keys:
                    if r.get(k) not in (None, ""): return r[k]
                return ""
            lat = first_num(g(row, "Map_Latitude", "map_latitude"))
            lng = first_num(g(row, "Map_Longitude", "map_longitude"))
            name_zh = str(g(row, "Estate_Name", "estate_name")).strip()
            name_en = str(g(en[i], "Estate_Name", "estate_name")).strip() if i < len(en) else ""
            dist_zh = str(g(row, "District_Name", "district_name")).strip()
            if not name_zh:
                rejected["ha_missing_name"] += 1; continue
            if lat is None or lng is None or not (
                    BBOX[0] <= lat <= BBOX[1] and BBOX[2] <= lng <= BBOX[3]):
                # e.g. shopping centre with 0.0/0.0 coords: try OSM name match
                match = next((o for o in osm_records if o["named"] and
                              norm_name(o["nameZh"]) == norm_name(name_zh)), None)
                if match is None:
                    rejected["ha_invalid_coordinates_no_osm_match"] += 1
                    ha_unmatched.append(name_zh); continue
                lat, lng = match["lat"], match["lng"]
                rejected["ha_coordinates_from_osm_name_match"] += 1
            typ, cls = HA_TYPE[ds]
            flats = first_num(g(row, "No_of_Rental_Flats", "no_of_rental_flats",
                                "No_of_Flats", "no_of_flats"))
            lettable = first_num(g(row, "total_lettable_area"))
            if flats: weight = max(1, round(flats / 10))
            elif lettable: weight = max(1, round(lettable / 50))
            else: weight = TYPE_WEIGHT.get(typ, 50)
            ha_records.append(dict(
                id=f"ha:{ds}:{slug(name_en) or i}", nameZh=name_zh, nameEn=name_en,
                type=typ, cls=cls, lat=lat, lng=lng, area=0.0, levels=0,
                source="ha", named=True, weight=weight,
                district_hint=DISTRICT_ZH.get(dist_zh), tags={}))
            included += 1
        ha_coverage[ds] = {"source_total": len(tc), "included": included}
    print("HA:", ha_coverage, flush=True)

    # ---- HKHS: name-match onto OSM residential records (no coords in source)
    hkhs_rows = []
    for hid in HKHS_IDS:
        with open(os.path.join(RAW, f"hkhs_{hid}.json"), encoding="utf-8") as f:
            for row in json.load(f):
                row["_scheme_id"] = hid; hkhs_rows.append(row)
    osm_by_name = collections.defaultdict(list)
    for r in osm_records:
        if r["named"]:
            osm_by_name[norm_name(r["nameZh"])].append(r)
            if r["nameEn"]: osm_by_name[norm_name(r["nameEn"])].append(r)
    hkhs_matched = 0; hkhs_unmatched = []; hkhs_matched_ids = set()
    for row in hkhs_rows:
        zh = (row.get("name_tc") or "").strip()
        en = (row.get("name_en") or "").strip()
        zh_clean = re.sub(r"\(.*?\)|（.*?）", "", zh).strip()
        cands = osm_by_name.get(norm_name(zh), []) + osm_by_name.get(norm_name(en), []) + \
            osm_by_name.get(norm_name(zh_clean), [])
        if not cands and len(norm_name(zh_clean)) >= 3:
            key = norm_name(zh_clean)
            cands = [o for o in osm_records if o["named"] and o["cls"] == "residential"
                     and (key in norm_name(o["nameZh"]) or
                          norm_name(o["nameZh"]) in key)
                     and abs(len(norm_name(o["nameZh"])) - len(key)) <= 4]
        # prefer residential/estate-like candidates
        cands = sorted({id(c): c for c in cands}.values(),
                       key=lambda c: 0 if c["cls"] == "residential" else 1)
        flats = first_num(row.get("totalflat_tc"))
        if cands and cands[0]["cls"] == "residential":
            c = cands[0]
            c["type"] = "hkhs_estate"; c["source"] = "hkhs+osm"
            c["id"] = f"hkhs:{slug(en)}"
            if flats: c["weight"] = max(1, round(flats / 10))
            if c["id"] not in hkhs_matched_ids:
                hkhs_matched_ids.add(c["id"]); hkhs_matched += 1
            else:
                rejected["hkhs_multiple_rows_same_osm_record"] += 1
        else:
            rejected["hkhs_no_coordinates_no_osm_name_match"] += 1
            hkhs_unmatched.append(zh or en)
    print(f"HKHS: {len(hkhs_rows)} rows, matched {hkhs_matched}, "
          f"unmatched {len(hkhs_unmatched)}", flush=True)

    # ---- assemble, water check, district, labels, weights
    all_records = ha_records + osm_records
    kept = []; water_examples = []
    for r in all_records:
        # Only unnamed building-like anchors are dropped as obvious water
        # points; named sites (parks with lakes, depots, estates) have real
        # centroids that can fall inside a pond/lake part of the site.
        if r["source"] == "osm" and not r["named"] and r["type"] in (
                "other_building", "residential_building", "village_house",
                "commercial_building", "industrial_building", "warehouse",
                "parking", "office", "mall", "hotel") and \
           in_water(r["lat"], r["lng"]):
            rejected["inside_water_polygon"] += 1
            if len(water_examples) < 25:
                water_examples.append([r["id"], r["nameZh"], r["type"],
                                       round(r["lat"], 5), round(r["lng"], 5)])
            continue
        r["district"] = r.get("district_hint")
        if r["district"] is None:
            r["district"] = district_of(r["lat"], r["lng"])
        if not r["named"]:
            addr = ""
            t = r.get("tags") or {}
            street = t.get("addr:street:zh") or t.get("addr:street") or ""
            houseno = t.get("addr:housenumber") or ""
            if street: addr = f"（{street}{houseno}號）" if houseno else f"（{street}）"
            r["nameZh"] = f"{DISTRICTS[r['district']][0]}{TYPE_ZH.get(r['type'], '建築物')}{addr}"
        if "weight" not in r:
            r["weight"] = weight_for(r["type"], r["area"], r["levels"])
        kept.append(r)
    print("after water/district:", len(kept), flush=True)

    # ---- dedupe: HA/HKHS priority, then named, then area
    def priority(r):
        src = 0 if r["source"] == "ha" else 1 if r["source"] == "hkhs+osm" else 2
        return (src, 0 if r["named"] else 1, -r["area"])
    kept.sort(key=priority)
    # estate/mall name shield: OSM records duplicating an HA/HKHS name nearby
    shield = [r for r in kept if r["source"] in ("ha", "hkhs+osm")]
    shield_by_name = collections.defaultdict(list)
    for r in shield:
        shield_by_name[norm_name(r["nameZh"])].append(r)
        if r["nameEn"]: shield_by_name[norm_name(r["nameEn"])].append(r)
    def dist_m(a, b):
        return math.hypot((a["lat"] - b["lat"]) * 110540,
                          (a["lng"] - b["lng"]) * 102000)
    POI_DEDUPE_TYPES = {"school", "primary_school", "secondary_school",
        "kindergarten", "university", "hospital", "clinic", "mall", "market",
        "hotel", "park", "sports", "religious", "government", "library",
        "museum", "theatre", "cinema", "police", "fire_station", "community",
        "elderly_care", "transport_hub", "supermarket"}
    final = []
    grid = collections.defaultdict(list)  # 30 m cells, named same type
    unnamed_grid = collections.defaultdict(list)
    for r in kept:
        if r["source"] == "osm" and r["named"]:
            dup = False
            for key in {norm_name(r["nameZh"]), norm_name(r["nameEn"])} - {""}:
                for s in shield_by_name.get(key, []):
                    radius = 800 if s["type"] in ("public_estate", "hos_court",
                                                  "hkhs_estate") else 300
                    if dist_m(r, s) <= radius:
                        rejected["duplicate_of_ha_or_hkhs"] += 1; dup = True; break
                if dup: break
            if dup: continue
        cell = (int(r["lat"] * 110540 // 30), int(r["lng"] * 102000 // 30))
        dup = False
        if r["named"]:
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for o in grid.get((cell[0] + dx, cell[1] + dy), []):
                        if o["type"] == r["type"] and \
                           norm_name(o["nameZh"]) == norm_name(r["nameZh"]) and \
                           dist_m(o, r) <= 30:
                            dup = True; break
                    if dup: break
                if dup: break
            if dup:
                rejected["duplicate_same_name_type_30m"] += 1; continue
            grid[cell].append(r)
        else:
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for o in unnamed_grid.get((cell[0] + dx, cell[1] + dy), []):
                        if o["type"] == r["type"] and dist_m(o, r) <= 10 and \
                           (o.get("geom") == "node") != (r.get("geom") == "node"):
                            dup = True; break
                    if dup: break
                if dup: break
            if dup:
                rejected["duplicate_unnamed_node_vs_polygon_10m"] += 1; continue
            # unnamed POI geometry inside/near a named POI of same type is the
            # same place (e.g. building=school inside amenity=school campus);
            # residential/commercial blocks are exempt (distinct blocks).
            if r["type"] in POI_DEDUPE_TYPES:
                for dx in (-2, -1, 0, 1, 2):
                    for dy in (-2, -1, 0, 1, 2):
                        for o in grid.get((cell[0] + dx, cell[1] + dy), []):
                            if o["type"] == r["type"] and dist_m(o, r) <= 40:
                                dup = True; break
                        if dup: break
                    if dup: break
                if dup:
                    rejected["duplicate_unnamed_near_named_same_type_40m"] += 1
                    continue
            unnamed_grid[cell].append(r)
        final.append(r)
    print("final:", len(final), "rejected:", dict(rejected), flush=True)

    # ---- split + write
    RES_TYPES = {"public_estate", "hos_court", "hkhs_estate", "private_estate",
                 "residential_building", "village_house", "neighbourhood"}
    splits = {"places-residential.json": [], "places-poi.json": [],
              "places-buildings.json": []}
    for r in final:
        if r["type"] in RES_TYPES:
            splits["places-residential.json"].append(r)
        elif r["named"]:
            splits["places-poi.json"].append(r)
        else:
            splits["places-buildings.json"].append(r)

    types_vocab = sorted({r["type"] for r in final})
    class_vocab = sorted({r["cls"] for r in final})
    source_vocab = sorted({r["source"] for r in final})
    header = {
        "schema": ["id", "nameZh", "nameEn", "typeIdx", "classIdx", "districtIdx",
                   "lat", "lng", "weight", "sourceIdx", "named"],
        "types": types_vocab, "typeZh": [TYPE_ZH.get(t, t) for t in types_vocab],
        "classes": class_vocab,
        "districts": [[d[0], d[1]] for d in DISTRICTS],
        "sources": source_vocab,
        "attribution": "© OpenStreetMap contributors (ODbL); Housing Authority; "
                       "Hong Kong Housing Society via data.gov.hk",
        "generated": RETRIEVED,
    }
    file_meta = {}
    for fname, recs in splits.items():
        recs.sort(key=lambda r: (r["district"], r["type"], r["nameZh"], r["id"]))
        rows = [[r["id"], r["nameZh"], r["nameEn"], types_vocab.index(r["type"]),
                 class_vocab.index(r["cls"]), r["district"],
                 round(r["lat"], 5), round(r["lng"], 5), int(r["weight"]),
                 source_vocab.index(r["source"]), 1 if r["named"] else 0]
                for r in recs]
        payload = dict(header); payload["count"] = len(rows); payload["records"] = rows
        path = os.path.join(OUT, fname)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        raw_size = os.path.getsize(path)
        gz_size = len(gzip.compress(open(path, "rb").read(), compresslevel=9))
        file_meta[fname] = {"records": len(rows), "bytes": raw_size,
                            "gzip_bytes": gz_size}
        print(fname, file_meta[fname])

    by_type = collections.Counter(r["type"] for r in final)
    by_district = collections.Counter(DISTRICTS[r["district"]][0] for r in final)
    by_source = collections.Counter(r["source"] for r in final)
    named_count = sum(1 for r in final if r["named"])

    def raw_meta(fname):
        p = os.path.join(RAW, fname)
        return {"file": fname, "bytes": os.path.getsize(p), "sha256": sha256(p),
                "cached_mtime": datetime.date.fromtimestamp(
                    os.path.getmtime(p)).isoformat()}

    manifest = {
        "generated": RETRIEVED,
        "total_records": len(final), "named_records": named_count,
        "unnamed_typed_records": len(final) - named_count,
        "by_type": dict(sorted(by_type.items(), key=lambda kv: -kv[1])),
        "by_district": {DISTRICTS[i][0]: by_district.get(DISTRICTS[i][0], 0)
                        for i in range(18)},
        "by_source": dict(by_source),
        "files": file_meta,
        "rejected_by_reason": dict(sorted(rejected.items(), key=lambda kv: -kv[1])),
        "osm_element_totals": dict(stats),
        "district_assignment": {
            "method": "point-in-polygon over OSM boundary=administrative "
                      f"admin_level={district_level} relations, cached on a "
                      "~170m grid (cell centre); HA records use HA district; "
                      "nearest district centre fallback",
            "district_polygons_found": len(district_polygons),
            "lookup_counts": dict(district_index.method_counts) if district_index else {},
        },
        "water_rejected_examples": water_examples,
        "water_check": "rejected if centroid inside a <=2km2 OSM natural=water / "
                       "landuse=reservoir|basin polygon (pier/beach exempt); "
                       "sea/coastline NOT checked",
        "ha_coverage": ha_coverage, "ha_unmatched_invalid_coordinates": ha_unmatched,
        "hkhs_coverage": {"source_total": len(hkhs_rows), "matched_to_osm": hkhs_matched,
                          "unmatched_no_coordinates": hkhs_unmatched},
        "weight_definition": "capacity proxy units: HA/HKHS estates = flats/10; "
            "HA malls = lettable m2/50; residential buildings = footprint*levels/350; "
            "other buildings = footprint*levels/500; parks/estates land = area/800; "
            "point POIs = per-type default; clamped 1..2000",
        "sources": [
            {"name": "Housing Authority open data API",
             "urls": [f"https://data.housingauthority.gov.hk/psi/rest/criteriafilter/{ds}/{lang}/json"
                      for ds in HA_DATASETS for lang in ("tc", "en")],
             "spec": "https://data.housingauthority.gov.hk/dataset/hahdweb/ha_hahdweb_dataspec.pdf",
             "licence": "Hong Kong Government open data (data.gov.hk terms); "
                        "attribute Housing Authority",
             "raw": [raw_meta(f"ha_{ds}_{lang}.json") for ds in HA_DATASETS
                     for lang in ("tc", "en")]},
            {"name": "Hong Kong Housing Society estates and projects",
             "urls": [f"https://www.hkhs.com/api/json?type=ha&id={i}" for i in HKHS_IDS],
             "listing": "https://data.gov.hk/en-data/dataset/hkhs-hkhs-hkhs-estates-and-projects",
             "licence": "data.gov.hk terms; attribute Hong Kong Housing Society; "
                        "source has names/addresses/flats but NO coordinates",
             "raw": [raw_meta(f"hkhs_{i}.json") for i in HKHS_IDS]},
            {"name": "OpenStreetMap Hong Kong extract (Geofabrik)",
             "urls": [GEOFABRIK_URL,
                      "https://download.geofabrik.de/asia/china/hong-kong.html"],
             "licence": "ODbL 1.0 — © OpenStreetMap contributors; attribution "
                        "required, share-alike for derived databases",
             "raw": [raw_meta(os.path.basename(pbf_path))]},
            {"name": "CSDI / Lands Department Building dataset",
             "urls": ["https://data.gov.hk/en-data/dataset/hk-landsd-openmap-landsd-building",
                      "https://portal.csdi.gov.hk/geoportal/?datasetId=landsd_rcd_1637211194312_35158"],
             "licence": "not obtained",
             "status": "BLOCKED/not used: data.gov.hk metadata exposes only the "
                       "CSDI geoportal link, no direct unauthenticated download; "
                       "OSM building footprints used instead"},
        ],
    }
    for src in manifest["sources"]:
        src.setdefault("retrieved", RETRIEVED)
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    print(json.dumps({k: manifest[k] for k in
                      ("total_records", "named_records", "unnamed_typed_records",
                       "by_source")}, ensure_ascii=False))
    print("by_type:", dict(sorted(by_type.items(), key=lambda kv: -kv[1])))

if __name__ == "__main__":
    main()
