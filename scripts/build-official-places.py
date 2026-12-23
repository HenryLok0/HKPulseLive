#!/usr/bin/env python3
"""Build authoritative HK official-register places for HKPulseLive.

Sources (all public open data, retrieved 2026-12-23, cached in ../raw/):
  EDB  School Location and Information (SCH_LOC_EDB.csv) via DATA.GOV.HK
  UGC  Geo-referenced data of UGC-funded institutions (EN+TC CSV)
  EDB/Yearbook list of other degree-awarding institutions + VTC member
       campuses, coordinates matched by name to OSM places registry
       (../hkpulselive-opendata-places/out/places-{poi,buildings}.json)
  HA   Hospital Authority hospitals / specialist outpatient / family
       medicine clinic JSON lists
  LCSD sports centres JSON, swimming pools GeoJSON, CSDI Libraries and
       Parks/Zoos/Gardens GeoJSON
  FEHD Public Market Information XML
Zero dependencies. Re-runnable: downloads only files missing from raw/.
Coordinates are never invented: records without official coordinates and
without an OSM name match are listed as unmatched in out/manifest.json.
"""
import csv, gzip, json, math, os, re, sys, urllib.request
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW, OUT = os.path.join(ROOT, "raw"), os.path.join(ROOT, "out")
PLACES = os.path.join(os.path.dirname(ROOT), "hkpulselive-opendata-places", "out")
RETRIEVED = "2026-12-23"

DOWNLOADS = {  # raw filename -> source URL
    "SCH_LOC_EDB.csv": "https://www.edb.gov.hk/attachment/en/student-parents/sch-info/sch-search/sch-location-info/SCH_LOC_EDB.csv",
    "ugc_en.csv": "https://www.ugcs.gov.hk/datagovhk/UGC-Funded-Institutions_EN.csv",
    "ugc_tc.csv": "https://www.ugcs.gov.hk/datagovhk/UGC-Funded-Institutions_TC.csv",
    "ha_facility-hosp.json": "https://www.ha.org.hk/opendata/facility-hosp.json",
    "ha_facility-sop.json": "https://www.ha.org.hk/opendata/facility-sop.json",
    "ha_facility-fmc.json": "https://www.ha.org.hk/opendata/facility-fmc.json",
    "lcsd_sports_centres.json": "https://www.lcsd.gov.hk/datagovhk/facility/facility-sc.json",
    "lcsd_swimming_pools.json": "https://www.lcsd.gov.hk/datagovhk/facility/facility-swimming-pools.json",
    "csdi_libraries.geojson": "https://portal.csdi.gov.hk/csdi-webpage/file-api?dataset_id=lcsd_rcd_1629267205214_44807&format=geojson",
    "csdi_parks.geojson": "https://portal.csdi.gov.hk/csdi-webpage/file-api?dataset_id=lcsd_rcd_1629267205215_19292&format=geojson",
    "fehd_marketInfo.xml": "https://www.fehd.gov.hk/english/pleasant_environment/tidy_market/marketInfo.xml",
    "vtc_members_location_en.html": "https://cpe.vtc.edu.hk/en/members-location.html",
    "edb_postsecondary_en.html": "https://www.edb.gov.hk/en/edu-system/postsecondary/index.html",
}

TYPES = ["kindergarten", "primary_school", "secondary_school", "special_school",
         "university", "college", "hospital", "clinic", "library", "sports",
         "park", "market"]
TYPE_ZH = ["幼稚園", "小學", "中學", "特殊學校", "大學", "大專院校", "醫院",
           "診所", "圖書館", "體育設施", "公園", "街市"]
# classes array reused verbatim from places files; index per type:
CLASS_OF = {"kindergarten": "education", "primary_school": "education",
            "secondary_school": "education", "special_school": "education",
            "university": "education", "college": "education",
            "hospital": "healthcare", "clinic": "healthcare",
            "library": "institutional", "sports": "institutional",
            "park": "institutional", "market": "retail"}
WEIGHT = {"kindergarten": 6, "primary_school": 30, "secondary_school": 40,
          "special_school": 15, "university": 200, "college": 80,
          "hospital": 100, "clinic": 20, "library": 25, "sports": 30,
          "park": 40, "market": 35}
SOURCES = ["edb", "ugc", "tertiary+osm", "ha", "lcsd", "lcsd-csdi", "fehd"]
HK_BBOX = (22.13, 22.57, 113.82, 114.45)  # lat min/max, lng min/max

# Other degree-awarding institutions (EDB / HK Yearbook 2024 ch.12: 22 local
# degree-awarding institutions = 8 UGC + HKAPA + HKMU + THEi + 11 colleges)
# and VTC main campuses (VTC Centres & Locations page). Coordinates come
# from OSM name matching only; unmatched entries are reported, not placed.
TERTIARY = [  # id, nameZh, nameEn, type, match keywords (zh/en)
    ("hkmu", "香港都會大學", "Hong Kong Metropolitan University", "university", ["香港都會大學"]),
    ("shue-yan", "香港樹仁大學", "Hong Kong Shue Yan University", "university", ["香港樹仁大學"]),
    ("hang-seng", "香港恒生大學", "The Hang Seng University of Hong Kong", "university", ["香港恒生大學"]),
    ("saint-francis", "聖方濟各大學", "Saint Francis University", "university", ["聖方濟各大學"]),
    ("hkapa", "香港演藝學院", "Hong Kong Academy for Performing Arts", "college", ["香港演藝學院"]),
    ("centennial", "明德學院", "Centennial College", "college", ["明德學院"]),
    ("gratia", "宏恩基督教學院", "Gratia Christian College", "college", ["宏恩基督教學院", "Gratia Christian College"]),
    ("chu-hai", "香港珠海學院", "Hong Kong Chu Hai College", "college", ["香港珠海學院"]),
    ("hkct", "港專學院", "HKCT Institute of Higher Education", "college", ["港專賽馬會本科校園"]),
    ("nang-yan", "香港能仁專上學院", "Hong Kong Nang Yan College of Higher Education", "college", ["香港能仁專上學院"]),
    ("tung-wah", "東華學院", "Tung Wah College", "college", ["東華學院"]),
    ("uow", "香港伍倫貢學院", "UOW College Hong Kong", "college", ["伍倫貢學院", "UOW College"]),
    ("yew-chung", "耀中幼教學院", "Yew Chung College of Early Childhood Education", "college", ["耀中幼教學院"]),
    ("thei-chai-wan", "香港高等教育科技學院（柴灣校園）", "Technological and Higher Education Institute of Hong Kong (Chai Wan)", "college", ["香港高等教育科技學院（柴灣校園）"]),
    ("thei-tsing-yi", "香港高等教育科技學院（青衣校園）", "Technological and Higher Education Institute of Hong Kong (Tsing Yi)", "college", ["香港高等科技教育學院", "香港高等教育科技學院（青衣"]),
    ("hkdi", "香港知專設計學院", "Hong Kong Design Institute", "college", ["香港知專設計學院"]),
    ("ive-chai-wan", "香港專業教育學院（柴灣）", "Hong Kong Institute of Vocational Education (Chai Wan)", "college", ["香港專業教育學院 (柴灣)"]),
    ("ive-haking-wong", "香港專業教育學院（黃克競）", "Hong Kong Institute of Vocational Education (Haking Wong)", "college", ["香港專業教育學院 (黃克競)"]),
    ("ive-kwai-chung", "香港專業教育學院（葵涌）", "Hong Kong Institute of Vocational Education (Kwai Chung)", "college", ["香港專業教育學院 (葵涌)"]),
    ("ive-kwun-tong", "香港專業教育學院（觀塘）", "Hong Kong Institute of Vocational Education (Kwun Tong)", "college", ["香港專業教育學院 (觀塘)"]),
    ("ive-lee-wai-lee", "香港專業教育學院（李惠利）", "Hong Kong Institute of Vocational Education (Lee Wai Lee)", "college", ["香港專業教育學院 (李惠利)"]),
    ("ive-morrison-hill", "香港專業教育學院（摩理臣山）", "Hong Kong Institute of Vocational Education (Morrison Hill)", "college", ["香港專業教育學院 (摩理臣山)"]),
    ("ive-sha-tin", "香港專業教育學院（沙田）", "Hong Kong Institute of Vocational Education (Sha Tin)", "college", ["香港專業教育學院 (沙田)"]),
    ("ive-tsing-yi", "香港專業教育學院（青衣）", "Hong Kong Institute of Vocational Education (Tsing Yi)", "college", ["香港專業教育學院 (青衣)"]),
    ("ive-tuen-mun", "香港專業教育學院（屯門）", "Hong Kong Institute of Vocational Education (Tuen Mun)", "college", ["香港專業教育學院 (屯門)"]),
]


def ensure_raw():
    os.makedirs(RAW, exist_ok=True)
    for name, url in DOWNLOADS.items():
        path = os.path.join(RAW, name)
        if not os.path.exists(path) or os.path.getsize(path) == 0:
            print("downloading", url)
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=60) as r, open(path, "wb") as f:
                f.write(r.read())


def load_places():
    poi = json.load(open(os.path.join(PLACES, "places-poi.json"), encoding="utf-8"))
    bld = json.load(open(os.path.join(PLACES, "places-buildings.json"), encoding="utf-8"))
    return poi, poi["records"] + bld["records"]


class NearestDistrict:
    """District of the nearest OSM POI record (for sources with coordinates
    but no district field: HA, UGC). POIs are dense across HK."""
    def __init__(self, records):
        self.grid = defaultdict(list)
        for r in records:
            self.grid[(round(r[6] * 50), round(r[7] * 50))].append(r)

    def lookup(self, lat, lng):
        best, bd = None, 1e9
        cy, cx = round(lat * 50), round(lng * 50)
        for dy in range(-2, 3):
            for dx in range(-2, 3):
                for r in self.grid.get((cy + dy, cx + dx), []):
                    d = (r[6] - lat) ** 2 + (r[7] - lng) ** 2
                    if d < bd:
                        best, bd = r, d
        return best[5] if best else None


def main():
    ensure_raw()
    os.makedirs(OUT, exist_ok=True)
    poi, osm_records = load_places()
    districts, classes = poi["districts"], poi["classes"]
    dist_by_en = {en.upper(): i for i, (zh, en) in enumerate(districts)}
    dist_by_zh = {zh.replace("區", ""): i for i, (zh, en) in enumerate(districts)}
    dist_by_zh.update({"油尖": 4, "旺角": 4, "粉嶺": 12, "FANLING": 12})
    nearest = NearestDistrict(poi["records"])
    records, manifest_sources = [], {}

    def add(rid, zh, en, typ, dist_idx, lat, lng, source):
        lat, lng = round(float(lat), 5), round(float(lng), 5)
        assert HK_BBOX[0] <= lat <= HK_BBOX[1] and HK_BBOX[2] <= lng <= HK_BBOX[3], (rid, lat, lng)
        assert dist_idx is not None and 0 <= dist_idx <= 17, (rid, dist_idx)
        records.append([rid, zh, en, TYPES.index(typ), classes.index(CLASS_OF[typ]),
                        dist_idx, lat, lng, WEIGHT[typ], SOURCES.index(source), 1])

    # ---- 1. EDB schools -------------------------------------------------
    rows = list(csv.DictReader(open(os.path.join(RAW, "SCH_LOC_EDB.csv"), encoding="utf-8-sig")))
    def edb_type(r):
        if "Special" in r["ENGLISH CATEGORY"]:
            return "special_school"
        if "KINDERGARTEN" in r["SCHOOL LEVEL"]:
            return "kindergarten"
        return "primary_school" if r["SCHOOL LEVEL"] == "PRIMARY" else "secondary_school"
    groups = defaultdict(list)
    for r in rows:  # collapse AM/PM/whole-day + primary/secondary-section rows
        zh = re.sub(r"[（(](小學部|中學部|幼稚園部)[）)]$", "", r["中文名稱"].strip())
        en = re.sub(r"\s*\((PRIMARY|SECONDARY) SECTION\)$", "", r["ENGLISH NAME"].strip(), flags=re.I).title()
        groups[(edb_type(r), zh, en, r["中文地址"].strip(), r["DISTRICT"])].append(r)
    prefix = {"kindergarten": "kg", "primary_school": "pri",
              "secondary_school": "sec", "special_school": "special"}
    sessions = Counter()
    for (typ, zh, en, addr, dist), rs in sorted(groups.items()):
        rs.sort(key=lambda r: r["SCHOOL NO."])
        sessions[(typ, "+".join(sorted({r["SESSION"] for r in rs})))] += 1
        add(f"edb-{prefix[typ]}-{rs[0]['SCHOOL NO.']}", zh, en, typ,
            dist_by_en[dist], rs[0]["LATITUDE"], rs[0]["LONGITUDE"], "edb")
    manifest_sources["edb"] = {
        "dataset": "EDB School Location and Information (DATA.GOV.HK hk-edb-schinfo-school-location-and-information)",
        "url": DOWNLOADS["SCH_LOC_EDB.csv"], "retrieved": RETRIEVED,
        "licence": "DATA.GOV.HK open data terms; attribution: Education Bureau",
        "source_rows": len(rows), "included_premises": len(groups),
        "unmatched": [], "note": "Rows are per session (A.M./P.M./WHOLE DAY/EVENING) "
        "and per section for special schools; collapsed to premises by "
        "type+name+address+district. Coordinates/district/session are EDB's own. "
        "As-at date per DATA.GOV.HK: 30 Nov 2026 (monthly update).",
        "by_type": dict(Counter(k[0] for k in groups)),
        "session_combinations": {f"{t}:{s}": n for (t, s), n in sorted(sessions.items())}}

    # ---- 2. UGC universities (official coordinates) ---------------------
    ugc_en = list(csv.DictReader(open(os.path.join(RAW, "ugc_en.csv"), encoding="utf-8-sig")))
    ugc_tc = list(csv.DictReader(open(os.path.join(RAW, "ugc_tc.csv"), encoding="utf-8-sig")))
    for i, (e, t) in enumerate(zip(ugc_en, ugc_tc)):
        lat, lng = float(e["Latitude"]), float(e["Longitude"])
        # PolyU (Hung Hom) is in Kowloon City District; nearest-POI lookup
        # crosses the Yau Tsim Mong border, so override by address locality.
        dist = 6 if "Polytechnic" in e["Facility Name"] else nearest.lookup(lat, lng)
        add(f"ugc-{i+1}", t["設施名稱"], e["Facility Name"], "university",
            dist, lat, lng, "ugc")
    manifest_sources["ugc"] = {
        "dataset": "Geo-referenced data of UGC-funded institutions (DATA.GOV.HK hk-ugc-ugc-institution-location)",
        "url": DOWNLOADS["ugc_en.csv"], "retrieved": RETRIEVED,
        "licence": "DATA.GOV.HK open data terms; attribution: University Grants Committee",
        "source_rows": len(ugc_en), "included_premises": len(ugc_en), "unmatched": [],
        "note": "Main campus point per institution; district derived from nearest OSM POI, except PolyU (Hung Hom, Kowloon City) overridden by address locality."}

    # ---- 3. Other tertiary (official list, OSM-matched coordinates) -----
    osm_types = poi["types"]
    unmatched_tertiary = []
    for rid, zh, en, typ, kws in TERTIARY:
        hits = [r for r in osm_records
                if any(k.lower() in (r[1] + " " + r[2]).lower() for k in kws)]
        hits.sort(key=lambda r: (osm_types[r[3]] != "university", len(r[1]) + len(r[2])))
        if not hits:
            unmatched_tertiary.append(f"{zh} ({en})")
            continue
        r = hits[0]
        add(f"tertiary-{rid}", zh, en, typ, r[5], r[6], r[7], "tertiary+osm")
    manifest_sources["tertiary+osm"] = {
        "dataset": "Other degree-awarding institutions (EDB post-secondary overview / "
                   "HK Yearbook 2024 ch.12: HKAPA, HKMU, THEi + 11 post-secondary colleges) "
                   "+ VTC member campuses (HKDI, IVE x9) from VTC Centres & Locations page",
        "url": DOWNLOADS["vtc_members_location_en.html"], "retrieved": RETRIEVED,
        "licence": "Institution list: EDB/VTC official pages; coordinates © OpenStreetMap contributors (ODbL) via places registry name match",
        "source_rows": len(TERTIARY),
        "included_premises": len(TERTIARY) - len(unmatched_tertiary),
        "unmatched": unmatched_tertiary,
        "note": "CSPE self-financing institutions contacts CSV (cspe.edu.hk) could not be "
                "downloaded (connection closed without response, retried); list above is "
                "from EDB/Yearbook instead. Sub-degree-only providers, Youth College, "
                "HTI/CCI/ICI and Pro-Act centres not included."}

    # ---- 4. Hospital Authority ------------------------------------------
    hosp = json.load(open(os.path.join(RAW, "ha_facility-hosp.json"), encoding="utf-8"))
    sop = json.load(open(os.path.join(RAW, "ha_facility-sop.json"), encoding="utf-8"))
    fmc = json.load(open(os.path.join(RAW, "ha_facility-fmc.json"), encoding="utf-8"))
    for i, h in enumerate(hosp):
        add(f"ha-hosp-{i+1}", h["institution_tc"], h["institution_eng"], "hospital",
            nearest.lookup(h["latitude"], h["longitude"]),
            h["latitude"], h["longitude"], "ha")
    clinics, seen = [], set()
    for c in sop + fmc:
        key = (c["institution_tc"], c["latitude"], c["longitude"])
        if key not in seen:
            seen.add(key); clinics.append(c)
    for i, c in enumerate(clinics):
        add(f"ha-clinic-{i+1}", c["institution_tc"], c["institution_eng"], "clinic",
            nearest.lookup(c["latitude"], c["longitude"]),
            c["latitude"], c["longitude"], "ha")
    manifest_sources["ha"] = {
        "dataset": "List of HA Hospitals/Institutions/Specialist Outpatient Clinics/Family Medicine Clinics (DATA.GOV.HK hospital-hadata-health-care-facilities)",
        "url": DOWNLOADS["ha_facility-hosp.json"], "retrieved": RETRIEVED,
        "licence": "DATA.GOV.HK open data terms; attribution: Hospital Authority",
        "source_rows": {"hospitals_institutions": len(hosp), "specialist_outpatient": len(sop),
                        "family_medicine": len(fmc)},
        "included_premises": len(hosp) + len(clinics), "unmatched": [],
        "note": f"Clinics deduplicated across SOP+FMC lists to {len(clinics)} unique "
                "name+coordinate premises. District derived from nearest OSM POI. "
                "Private hospitals/clinics not in this register."}

    # ---- 5. LCSD sports centres + swimming pools ------------------------
    def dms(s):
        p = [float(x) for x in str(s).split("-")]
        return p[0] + p[1] / 60 + (p[2] / 3600 if len(p) > 2 else 0)
    sports = json.load(open(os.path.join(RAW, "lcsd_sports_centres.json"), encoding="utf-8"))
    sports_fallback = []
    for i, s in enumerate(sports):
        lat, lng = dms(s["Latitude"]), dms(s["Longitude"])
        if not (HK_BBOX[0] <= lat <= HK_BBOX[1] and HK_BBOX[2] <= lng <= HK_BBOX[3]):
            # e.g. Sham Shui Po Sports Centre source longitude "144-14-90" (typo):
            # fall back to OSM name match, never guess-correct the typo.
            hits = [r for r in osm_records if s["Name_cn"] in r[1] or s["Name_en"].lower() in r[2].lower()]
            if not hits:
                sports_fallback.append(f"{s['Name_cn']} ({s['Name_en']}): invalid source "
                                       f"coords {s['Latitude']}/{s['Longitude']}, no OSM match — excluded")
                continue
            lat, lng = hits[0][6], hits[0][7]
            sports_fallback.append(f"{s['Name_cn']} ({s['Name_en']}): invalid source coords "
                                   f"{s['Latitude']}/{s['Longitude']}, OSM name-matched instead")
        add(f"lcsd-sc-{i+1}", s["Name_cn"], s["Name_en"], "sports",
            dist_by_zh[s["District_cn"].replace("區", "")], lat, lng, "lcsd")
    pools = json.load(open(os.path.join(RAW, "lcsd_swimming_pools.json"), encoding="utf-8"))["features"]
    for i, f in enumerate(pools):
        p, (lng, lat) = f["properties"], f["geometry"]["coordinates"]
        add(f"lcsd-pool-{i+1}", p["NAME_TC"], p["NAME_EN"].title(), "sports",
            dist_by_en[p["SEARCH01_EN"]], lat, lng, "lcsd")
    manifest_sources["lcsd"] = {
        "dataset": "LCSD Sports Centres + Swimming Pools (DATA.GOV.HK hk-lcsd-facility-facility-sc / -swimming-pools)",
        "url": DOWNLOADS["lcsd_sports_centres.json"], "retrieved": RETRIEVED,
        "licence": "DATA.GOV.HK open data terms; attribution: Leisure and Cultural Services Department",
        "source_rows": {"sports_centres": len(sports), "swimming_pools": len(pools)},
        "included_premises": len(sports) + len(pools) - sum("excluded" in x for x in sports_fallback),
        "unmatched": sports_fallback,
        "note": "Sports centre coordinates are DMS strings in source, converted to decimal."}

    # ---- 6. LCSD libraries + parks via CSDI -----------------------------
    libs = json.load(open(os.path.join(RAW, "csdi_libraries.geojson"), encoding="utf-8"))["features"]
    static = [f for f in libs if f["properties"]["LibraryTypeEN"] != "MOBILE LIBRARY"]
    for i, f in enumerate(static):
        p, (lng, lat) = f["properties"], f["geometry"]["coordinates"]
        add(f"lcsd-lib-{i+1}", p["NameTC"], p["NameEN"], "library",
            dist_by_en[p["DistrictEN"]], lat, lng, "lcsd-csdi")
    parks = json.load(open(os.path.join(RAW, "csdi_parks.geojson"), encoding="utf-8"))["features"]
    for i, f in enumerate(parks):
        p, (lng, lat) = f["properties"], f["geometry"]["coordinates"]
        add(f"lcsd-park-{i+1}", p["NameTC"], p["NameEN"], "park",
            dist_by_en.get(p["DistrictEN"], dist_by_zh.get(p["DistrictEN"])), lat, lng, "lcsd-csdi")
    manifest_sources["lcsd-csdi"] = {
        "dataset": "LCSD Libraries + Parks, Zoos and Gardens via CSDI Portal GeoJSON "
                   "(lcsd_rcd_1629267205214_44807 / lcsd_rcd_1629267205215_19292)",
        "url": DOWNLOADS["csdi_libraries.geojson"], "retrieved": RETRIEVED,
        "licence": "CSDI / DATA.GOV.HK open data terms; attribution: Leisure and Cultural Services Department",
        "source_rows": {"libraries_all": len(libs), "parks": len(parks)},
        "included_premises": len(static) + len(parks),
        "unmatched": [],
        "note": f"Libraries: {len(static)} static/self-service included; "
                f"{len(libs)-len(static)} mobile-library stops excluded (not fixed premises). "
                "Parks dataset covers major parks/zoos/gardens only (124), not every LCSD "
                "sitting-out area/playground — OSM park layer remains the fuller source."}

    # ---- 7. FEHD public markets -----------------------------------------
    root = ET.parse(os.path.join(RAW, "fehd_marketInfo.xml")).getroot()
    markets = {}
    for m in root.findall("Market"):  # one row per stall commodity; dedupe
        markets.setdefault((m.findtext("Market_c"), m.findtext("Address_c")), m)
    for i, m in enumerate(markets.values()):
        lat, lng = [float(x) for x in m.findtext("Coordinate").split(",")]
        add(f"fehd-market-{i+1}", m.findtext("Market_c"),
            m.findtext("Market_e").title(), "market",
            dist_by_zh[m.findtext("District_c").replace("區", "")], lat, lng, "fehd")
    manifest_sources["fehd"] = {
        "dataset": "FEHD Public Market Information (DATA.GOV.HK hk-fehd-fehdmsms-market-information)",
        "url": DOWNLOADS["fehd_marketInfo.xml"], "retrieved": RETRIEVED,
        "licence": "DATA.GOV.HK open data terms; attribution: Food and Environmental Hygiene Department",
        "source_rows": len(root.findall("Market")), "included_premises": len(markets),
        "unmatched": [],
        "note": "Source has one row per stall commodity type; deduplicated to unique "
                "market+address. FEHD district 油尖/旺角 mapped to Yau Tsim Mong."}

    records.sort(key=lambda r: (r[3], r[5], r[1]))
    assert len({r[0] for r in records}) == len(records), "duplicate ids"
    payload = {
        "schema": poi["schema"], "types": TYPES, "typeZh": TYPE_ZH,
        "classes": classes, "districts": districts, "sources": SOURCES,
        "attribution": "Education Bureau; University Grants Committee; Hospital Authority; "
                       "Leisure and Cultural Services Department; Food and Environmental "
                       "Hygiene Department (via DATA.GOV.HK / CSDI); tertiary coordinates "
                       "© OpenStreetMap contributors (ODbL)",
        "generated": RETRIEVED, "count": len(records), "records": records}
    out_path = os.path.join(OUT, "official-places.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    raw_bytes = os.path.getsize(out_path)
    gz_bytes = len(gzip.compress(open(out_path, "rb").read(), 9))

    by_type = Counter(TYPES[r[3]] for r in records)
    by_district = {districts[i][0]: sum(1 for r in records if r[5] == i) for i in range(18)}
    manifest = {
        "generated": RETRIEVED, "count": len(records),
        "payload_bytes": raw_bytes, "payload_gzip_bytes": gz_bytes,
        "counts_by_type": {t: by_type.get(t, 0) for t in TYPES},
        "counts_by_district_zh": by_district,
        "weights": WEIGHT,
        "sources": manifest_sources,
        "validation": "JSON loads; all coords inside HK bbox "
                      f"{HK_BBOX}; districtIdx 0-17; ids unique (asserted in script)"}
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    print(json.dumps({k: manifest[k] for k in
                      ("count", "payload_bytes", "payload_gzip_bytes", "counts_by_type")},
                     ensure_ascii=False, indent=1))
    print("unmatched tertiary:", unmatched_tertiary)


if __name__ == "__main__":
    main()
