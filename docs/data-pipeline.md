# Data pipeline, sources and licensing detail

## Live data sources

- Hong Kong Observatory open data API
- MTR / Light Rail Next Train
- KMB ETA, Citybus ETA
- Transport Department journey times and special traffic news
- data.gov.hk AQHI
- Hospital Authority A&E waiting times
- Immigration Department control-point waiting times (some browsers may
  fall back to an advisory because of cross-origin restrictions)
- Population structure referenced to the 2021 Population Census main
  results

Basemap: © OpenStreetMap contributors (keyless OSM standard tiles, darkened with a CSS filter; automatic fallback to Esri World Street Map tiles if OSM tiles fail). CARTO dark_all was dropped because it now serves "API KEY REQUIRED" watermark tiles without a key.

## Cache versioning

JS, CSS and data files (`hk-roads-*.json`, `places-*.json`,
`hk-districts.geojson`; large datasets are split into parts by
`scripts/split-data.py` and reassembled by the loader) are served with
a one-year `immutable` cache via `_headers`, distinguished by the `?v=`
version query string (for example `?v=20261223g`). After changing any
JS, CSS or such data file you **must** bump every `?v=` version string
in sync: `index.html` (including preload/modulepreload links), module
imports, the data-fetch URLs inside `js/land.js` and `js/roads.js`, and
the imports in `tests/validate-placement.mjs`. Skip the bump and
returning visitors keep using the stale cached files. HTML itself is
revalidated on every load, so a new version string takes effect
immediately. `data/events.json` is loaded with `cache: "no-store"` and
is unaffected.


### Regenerating the data

Most producers write to an `out/` directory outside the shipped site
and name their manifest `out/manifest.json`, so copy each producer's
outputs into `data/` under the shipped names immediately after running
it, before the next producer overwrites the manifest:

```bash
node scripts/build-transit.mjs --force   # TD GTFS (fortnightly) + MTR CSVs (monthly)
cp out/transit.json data/transit.json
cp out/manifest.json data/transit-manifest.json

python3 scripts/build-places.py --refresh  # HA + HKHS + OSM (monthly / on source update)
cp ../out/places-residential.json ../out/places-poi.json ../out/places-buildings.json data/
cp ../out/manifest.json data/places-manifest.json

python3 scripts/build-official-places.py   # EDB and other official registers
cp ../out/official-places.json data/official-places.json
cp ../out/manifest.json data/official-manifest.json

python3 scripts/build-roads.py --out-dir ../out  # OSM classified road graph
cp ../out/hk-roads.json data/hk-roads.json
cp ../out/manifest.json data/roads-manifest.json

python3 scripts/build-rail-geometry.py     # OSM rail geometry, writes data/ directly
node scripts/build-open-data.mjs           # merge manifests
python3 scripts/split-data.py              # split large files into shipped parts
```

Raw download caches live outside the shipped site. After regenerating,
bump the `?v=` version strings in `index.html` and every module (see
"Cache versioning").

### Weekly automatic data updates

`.github/workflows/data-update.yml` re-runs the pipeline above every
Monday (03:17 UTC / 11:17 HKT) and on manual dispatch. If `data/`
changed, it opens a pull request with the diff stat and changed-file
list for human review. It never pushes to `main` and never auto-merges;
a failed download or parse fails the run loudly rather than proposing
stale or partial data, and no duplicate PR is opened while a previous
weekly update is still awaiting review. The `?v=` cache-version bump
remains a required manual step before merging such a PR, and the PR
body says so as a checklist.

### Licensing and attribution

- Transport Department / DATA.GOV.HK, Housing Authority, Education
  Bureau and other government open data: used under the DATA.GOV.HK
  terms, with attribution.
- MTR open data: © MTR Corporation Limited.
- OpenStreetMap: © OpenStreetMap contributors, ODbL 1.0; attribution
  required and derived databases are share-alike.

