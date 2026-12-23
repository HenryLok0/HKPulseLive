# HK Pulse Live

A live simulation map of Hong Kong's population. Public real-time data
drives a city that "breathes": you can see what simulated citizens are
doing now, what they will do next, speed up time, or manually raise a
Typhoon Signal No. 8.

> **Important — simulated, not tracked.** This site **does not track any
> real person**. Everyone on the map is a fictional simulated citizen,
> generated to convey the rhythm of a Hong Kong day. A browser cannot
> simulate 7.53 million independent individuals, so the simulation runs
> 10,000 representative citizens (automatically fewer on phones and
> low-power devices); each one represents roughly 753 people, and the
> statistics are scaled up by population share. Vehicle passenger loads,
> crowd levels and similar figures are likewise modelled estimates, not
> real-time counts.

Live site: <https://hkpulselive.henrylok.me/>

## Features

### Simulation

- 10,000 simulated citizens across Hong Kong plus a population-density
  heat layer. Activity distribution uses a fixed set of 15 categories,
  with life at home broken down into sub-activities such as resting,
  cooking and housework.
- Tap any dot to see what that citizen is doing "now / next / later".
  Tap any vehicle to see aggregate data only — route, next stop, speed,
  crowding — never individual passengers.
- 3D street-level follow mode (MapLibre), rotatable to look around.
- Follow a random citizen, or use unified search (see below) to find
  citizens, places, districts, routes, stations, live vehicles and
  today's events.
- Favourite citizens and jump back to following them at any time.
- Time accelerator: 1x, 10x, 60x, 10 minutes/second, 1 hour/second.
- City daily report: busiest/quietest districts, activity distribution,
  and the immediate effects of weather and traffic.

### Transport and citizen identity

- 21 citizen roles with 98 specific job titles inside the 14 employed
  roles (nurse, bus driver, market vendor, kindergarten teacher, …);
  age, sex, marital status, education and household composition are
  generated from Hong Kong census structure. Search by job title, or
  filter the map by occupation group.
- Mode share is calibrated to the 2021 Population Census, Table 6.21:
  MTR 43%, franchised bus 25%, walking 10.5%, private car 7.1%,
  minibus 5.6%, ferry 0.8%.
- 12 real ferry routes (Star Ferry, New World First Ferry, Hong Kong &
  Kowloon Ferry, Discovery Bay Transportation Services) and 16 piers.
- A real vehicle system: buses, minibuses, MTR, Light Rail and ferries
  run to headways; citizens walk to the stop, wait, board and alight.
  Private cars travel with their driver; taxis have vacant / en route
  to pickup / occupied states. Every vehicle on the map is on a trip or
  a scheduled service — there is no decorative ambient traffic.
- All speeds are modelled in realistic km/h (walking, private car, bus,
  minibus, MTR, Light Rail, ferry). Trip times and on-map movement
  share one speed model that includes station dwell, acceleration and
  peak-hour congestion.
- Position and label always agree: home, mall, market and park anchors
  are fixed coordinates, and a citizen labelled "on the MTR" is always
  aboard a train moving along the railway.
- Each citizen has an individual routine, habits, inner monologue and
  small daily rituals. The full day's itinerary is generated from the
  moment they wake up, rather than being re-recorded minute by minute.
- Homes are restricted to residential areas — never landfills, vehicle
  depots or container terminals.

### Events and live data

- Simulated incidents: typhoon signals No. 1 to No. 10, amber/red/black
  rainstorm warnings, MTR delays, cross-harbour congestion, concerts,
  horse racing, fireworks and public holidays.
- Real Hong Kong Observatory warnings are applied to the simulation
  automatically when issued.
- Connected public APIs: Hong Kong Observatory, MTR, Light Rail, KMB,
  Citybus, Transport Department journey times and special traffic news,
  AQHI, and Hospital Authority accident & emergency waiting times.
- Day/night map switching, plus rain and typhoon particles.

### Interface

- Phone-first: the bottom card takes roughly two-fifths of the screen
  and can be pulled up to reveal the full itinerary.
- Side panels are drawers; only one opens at a time, and tapping the
  map closes them. On iPad, selecting a citizen or vehicle opens the
  floating detail panel immediately.
- "Add to Home Screen" support, opening as a standalone app.
- Respects the system "reduce motion" setting.

### Feedback, transparency and calibration

- **Calibration panel.** Shows how the simulation's headline numbers
  compare with the real-world benchmarks they are calibrated against:
  population and mode share (2021 Census), transport patronage and
  peak load factors, visitor arrivals, and similar reference values,
  each with its source. Simulated values are labelled as simulated.
- **Data freshness panel.** Lists every data source the site uses —
  build-time registries and live feeds alike — with when it was last
  retrieved or updated, so stale or fallback data is visible rather
  than silent. Live feeds that fail fall back to labelled estimates.
- **In-app changelog.** A "What's new" view inside the site summarises
  recent changes for visitors, without needing to read this repository.

### Sharing, time replay, scenarios and district comparison

- **Shareable links.** The URL encodes the simulation seed, simulated
  time, map view (centre/zoom/pitch/bearing) and current selection, so
  a link reopens the same city moment for whoever receives it. Because
  citizens are simulated from the seed, the shared view shows the same
  fictional people — no real person's data is ever in a link.
- **Time replay / scrub.** Scrub backwards and forwards through the
  simulated day to replay how the morning peak built up or how an
  incident unfolded, then return to "now" with one tap.
- **What-if scenarios.** One-tap counterfactuals layered on the live
  simulation: Typhoon Signal No. 8 (T8), an MTR line suspension, a
  cross-harbour tunnel closure, and concert-egress crowds at a major
  venue. Each scenario shows its knock-on effects — mode shift,
  crowding, people heading home early — and can be compared against
  the normal situation or cleared to return to baseline. Scenarios are
  clearly labelled as hypothetical and never presented as real alerts.
- **District comparison.** Pick two districts and compare them side by
  side: population present, activity mix, busiest places, transport
  crowding and how each district's rhythm differs across the day.

### Language and accessibility

- **Language switch: Traditional Chinese (zh-HK), Simplified Chinese
  (zh-CN) and English.** Interface text, panels and citizen cards
  follow the selected language; Hong Kong place names keep their
  official Chinese names alongside romanisation where available.
- **Accessibility options.** Larger text, higher contrast, reduced
  motion (also honouring the operating-system setting), and full
  keyboard/screen-reader labelling of key controls. Touch targets are
  at least 44px on coarse-pointer devices.

### Performance, offline use and map style

- **Progressive loading.** Basemap, core data and the first ~2,000
  citizens render first and the city becomes interactive; remaining
  citizens grow in the background with honest progress, unnamed
  buildings stream in on idle, and the non-essential panels
  (More/Explore/calibration/tours/classroom, ~146 KB of JS) are
  dynamic-imported after interactive or on first tap. A loading
  progress indicator runs to a genuine 100%.
- **Compact data encoding.** Generated datasets ship quantised
  integer deltas inside JSON (`scripts/compact-data.py`; the GitHub
  connector cannot push binary files, so no .bin): road node/edge
  geometry, place coordinates and transit stop lists. Decoders in
  `js/roads.js` / `js/opendata.js` reproduce the original data
  exactly (verified record-by-record; adjacency is rebuilt from
  edges). Core boot payload measured 2026-12-23 with
  `scripts/measure-boot.mjs`: 17.8 MB raw / 4.13 MB gzip / 3.79 MB
  brotli, ~200 ms JSON parse locally, down from ~26 MB raw / ~6.2 MB
  gzip. **Performance budget: core brotli <= 4.2 MB** (asserted by
  `tests/validate-loading.mjs`); deferred payload is ~0.53 MB brotli.
  Throttled-transfer estimates (parallel HTTP/2, brotli): ~6.1 s at
  5 Mbps, ~1.5 s at 20 Mbps, ~0.3 s at 100 Mbps, plus parse/spawn.
  These are local simulations, not real-device measurements.
  Cloudflare serves brotli/gzip automatically; `_headers` gives
  versioned JS/CSS/data a one-year immutable cache and HTML
  revalidation, and the service worker makes repeat visits
  near-instant (cache-first versioned assets, stale-while-revalidate
  data, network-first shell).
- **PWA offline cache.** A service worker caches the app shell and
  versioned data so the installed app reopens instantly and keeps
  working offline, clearly labelling anything that could not be
  refreshed. Cache invalidation follows the `?v=` versioning rule
  described below.
- **Dark map style with 3D building heights.** The basemap uses
  keyless OpenStreetMap tiles darkened by a filter tuned for the
  simulation's glow markers (with an Esri tile fallback), with
  extruded buildings using real height data where available (capped
  for legibility; see "3D follow view" below).

## Local preview

ES modules require an HTTP server; do not open `index.html` by
double-clicking it.

```bash
python -m http.server 8080
```

Then open http://localhost:8080

## Free hosting

This is a purely static site with no backend.

### Cloudflare Pages (currently used)

1. Connect the GitHub repository.
2. Framework preset: None.
3. Build command: leave empty. Output directory: `/` or `.`
4. Point the custom domain at `hkpulselive.pages.dev`.

Every push to `main` redeploys automatically.

### GitHub Pages

1. Settings → Pages → Deploy from branch → `main` / root.
2. Wait a minute or two for the public URL.

### Vercel / Netlify

Import the repository, framework "Other", build command empty, publish
directory `.`.

## Project structure

```
index.html          Layout, SEO/OG tags, about overlay
manifest.json       PWA manifest (Add to Home Screen)
css/app.css         All styles, incl. phone/iPad and reduced-motion queries
js/app.js           UI bindings, cards, search, favourites, city report
js/engine.js        Population generation, routines, trip segments,
                    real vehicle system, statistics
js/data.js          Districts, occupations, stations, POIs, constants
js/land.js          Land mask, water, residential-area restrictions
js/roads.js         Road graph and A* routing
js/render.js        Leaflet/MapLibre layers, particles, 3D follow
js/apis.js          Public API wrappers and normalisation
js/opendata.js      Generated open-data registry loading and rules
data/               District boundaries, roads, places, transit,
                    manifests (see "Open-data foundation")
assets/             App icons and social-sharing cover
scripts/            Build-time open-data pipeline + screenshot QA
tests/              Node validation suites (geometry, invariants,
                    placement, layout)
.github/workflows/  CI and the weekly open-data update (see below)
```

## Tests and CI

```bash
node tests/validate-geometry.mjs    # tunnels hidden, rail/road geometry
node tests/validate-layout.mjs      # responsive breakpoints, aria, touch targets
node tests/validate-placement.mjs   # home/intent placement (needs data/)
node tests/validate-invariants.mjs  # position/label, rail/road geometry,
                                    # speed limits, loads, vehicle aggregates
node scripts/qa-screenshots.mjs     # optional responsive screenshots
                                    # (390/820/1180/1440px widths; prints
                                    # SKIP and exits 0 without a browser
                                    # driver installed)
```


> **Activation note:** the workflow files currently live in
> `docs/workflows/` because the GitHub App used to push this change does
> not hold the `workflows` permission (GitHub returns 403 for
> `.github/workflows/*`). To activate CI and the weekly data update,
> move both files to `.github/workflows/` (repository owner, one
> commit) or grant the app the workflows permission and re-push.

GitHub Actions (`.github/workflows/ci.yml`, pending activation as above) runs on pushes to `main`
and on pull requests:

- **checks** (blocking): `node --check` on every file in `js/`,
  `tests/` and `scripts/`, then the geometry and layout suites.
- **invariants**: the placement and full-population invariant suites as
  a separate job with a generous timeout (the suite has no
  reduced-scale mode). It reports pass/fail on the PR; it is not
  allowed to fail silently.
- **screenshots** (best effort, `continue-on-error`): captures the four
  layout widths via `scripts/qa-screenshots.mjs` and uploads them as a
  build artifact for visual review.

Requiring these checks before merge is a repository setting, not
something a workflow file can enforce: the repository owner can enable
it under Settings → Branches → Branch protection rules → "Require
status checks to pass".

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

## Open-data foundation (2026-12-23)

Places and transport no longer rely on a handful of hardcoded entries.
They are versioned datasets in `data/`, generated by a build-time
open-data pipeline; the browser only loads the generated files and
never calls the source APIs one by one. Sources, retrieval dates,
licences and record counts are recorded in
`data/open-data-manifest.json`.

- **Transport** (`scripts/build-transit.mjs`): the Transport
  Department's DATA.GOV.HK GTFS headway dataset (franchised bus, green
  minibus, ferry, tram, Peak Tram, MTR Bus, residents' services,
  cross-boundary bus) plus MTR Corporation open-data CSVs (heavy-rail
  lines/stations, Light Rail routes/stops). Every route-direction has
  its real stop sequence, stop coordinates, headways (peak/off-peak),
  first/last departures and journey time; the Sam Ka Tsuen （三家村） ↔
  Sai Wan Ho （西灣河） ferry is included and asserted by a regression
  test. Where the MTR CSVs have no coordinates or timetable, station
  coordinates are interpolated from known stations on the same line
  (marked approx) and headways use clearly labelled assumed defaults —
  never passed off as an official timetable.
- **Places** (`scripts/build-places.py`): Housing Authority open data
  (public rental estates, Home Ownership Scheme estates, shopping
  centres, factory buildings), the Hong Kong Housing Society, and a
  full OpenStreetMap extract of Hong Kong (private estates, residential
  buildings, village houses, malls, restaurants, schools, hospitals,
  parks, offices, industrial buildings and every other classified
  building and POI, **including unnamed but classified buildings**,
  retained as anchors labelled "district + building class"). Building
  classification (residential / commercial / retail / industrial /
  education / medical / transport, etc.) is kept in the data and used
  to enforce activity/place compatibility. The CSDI building dataset
  has no direct unauthenticated download link, so OSM footprints are
  used instead; this is recorded in the manifest.
- **Schools and official registers** (`scripts/build-official-places.py`):
  Education Bureau lists of kindergartens, primary, secondary and
  special schools, plus universities, post-secondary institutions and
  VTC campuses from official sources. Students attend a real school of
  the right level for their age (primary near home, secondary over a
  wider area, university territory-wide); teachers work at real
  schools. Categories with official registers — hospitals, libraries,
  markets and similar — likewise prefer the official source. Schools
  that could not be geocoded are listed in the manifest; coordinates
  are never invented for them.
- **Road graph** (`scripts/build-roads.py`): a flagged road graph built
  from OpenStreetMap road classification and access tags (pedestrian /
  vehicle / expressway / tunnel / bridge / pedestrian-only).
  Pedestrians use pavements, streets and pedestrian facilities only and
  **never walk on expressways, vehicular tunnels or railways** (the
  Kwun Tong Bypass regression case); vehicles never use
  pedestrian-only paths. Pedestrians walk on a pavement offset beside
  the carriageway, entering it only briefly when crossing.
- **Occupations and workplaces**: 98 specific job titles sit inside
  the 14 employed roles; title weights are shares within the parent
  role (summing to 100 per role), so the calibrated parent mix does
  not move. Each title maps to one of the 9 official occupation
  groups and 21 industries (C&SD General Household Survey 2025, see
  `data/jobs-manifest.json`), a workplace place type and a schedule
  pattern (office / shift / early / night / weekend). Workplaces are
  matched by title to real place types (kindergarten teachers →
  kindergartens, nurses → hospitals/clinics, market vendors → markets,
  police/firefighters → their stations, bus drivers → depots/transport
  hubs, domestic helpers → the employer's home). Within-role title
  shares are labelled estimates — no official title-level table is
  published — and the calibration panel compares the simulated
  occupation-group mix against the GHS benchmark. Open data contains no employer–employee
  matching, so a workplace is "a real place of the right type in the
  right district", never claimed to be the person's real employer.
- **Passenger loads**: simulated citizens are a sample (about 1 person
  representing 753), so in-service public transport carries an
  additional baseline load modelled by route, direction, time of day,
  day of week, headway and position along the route; boarding and
  alighting at stops change the load. The vehicle card shows
  "estimated passengers (simulated)" alongside real vehicle capacity
  (minibus 19, bus about 110, 8-car MTR train about 2,000, ferry about
  350, tram about 115; see the detailed capacity table under
  "Visitors, carrying capacity, events and city life"). An in-service
  vehicle never shows 0 passengers; empty states are limited to
  labelled cases such as terminus set-down and vacant/en-route taxis.
- **Position/label consistency**: citizen state stores only `place_id`,
  trip segment and `vehicle_id`; coordinates and labels are derived
  from that state, and an activity/place compatibility matrix is
  enforced on every transition (eating only at a restaurant/mall/home,
  shopping only at a mall/market/supermarket, sleeping only at one's
  own home, working at the workplace or explicitly WFH, school at a
  school, medical care at a hospital/clinic; on the street, only
  walking/waiting/commuting labels). An activity starts on arrival;
  before that the label is "on the way". People inside a mall stand
  within the mall footprint/validated radius and on land (the Amoy
  Plaza （淘大商場） regression case). `window.__hkpulseAudit()` scans
  every citizen and reports violations; in normal operation it must
  return 0.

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

### Known limitations

- The GTFS feed has no route shapes (`shapes.txt` returns 403), so
  bus/minibus route geometry is generated by routing between stops on
  the road graph. MTR/Light Rail track geometry comes from OSM route
  relations plus the track graph (`data/rail-geometry.json`,
  regenerable with `scripts/build-rail-geometry.py`); every
  bus/minibus/tram inter-stop leg is map-matched onto the classified
  road graph rather than drawn as a straight chord.
- 42 MTR/Light Rail station coordinates are missing from the CSVs and
  are filled in by interpolation along the line / station-name matching
  (approx).
- Red minibuses and taxis have no official route data; taxis are
  simulated trip-by-trip, and red minibuses use representative routes.
- Passenger loads and crowding are simulated estimates, not real-time
  counts. Headways follow weekday patterns; public-holiday services are
  not fully separated.
- CSDI building data could not be downloaded directly, so place
  footprints follow OpenStreetMap.

### 3D follow view

When the camera is pitched, vehicles are drawn as ground-anchored
footprints at real size (bus 11 m, MTR train 80 m, taxi 4.7 m, etc.):
the four footprint corners are projected through MapLibre (pitch,
bearing and perspective foreshortening), extruded by vehicle height,
depth-sorted far-to-near and given a ground shadow, with the contact
point on the road surface — never a flat sticker floating in the air.
Citizens outdoors stand on the ground (dot, short stem and ground
contact); citizens indoors are not drawn as floating dots and are
shown through the follow card instead. The follow camera defaults to
zoom 15.8 / pitch 52° (phone: 15.4 / 48°); building heights are capped
at 70 m with 0.52 opacity so translucent towers do not fill the screen.
Known limitation: the canvas overlay has no depth buffer, so buildings
cannot truly occlude vehicles. The projection maths is covered by
automated tests (ground anchoring, vertical offset under pitch,
heading rotation).

### DATA.GOV.HK dataset inventory

On 2026-12-23 the DATA.GOV.HK catalogue was audited systematically
(CKAN API: 20 categories, 449 datasets screened, 121 assessed in
detail). The inventory is in `data/datagov-inventory.json`: 26
integrated live, 41 build-time registries, 21 statistical calibrations,
8 display layers and 25 rejected with reasons. Live feeds in use:
Hong Kong Observatory weather/warnings (including UV), Environmental
Protection Department AQHI, MTR/Light Rail/KMB/Citybus arrivals,
Transport Department journey times and special traffic news,
Immigration Department control-point waiting times (labelled as
time-of-day estimates when cross-origin restrictions apply), and
Hospital Authority A&E waits. All fail soft: the simulation keeps
running offline and labels simulated/stale values. Verified candidates
queued for integration: Transport Department segment speeds on major
roads, green minibus / New Lantao Bus / ferry ETAs, car-park vacancy,
Observatory `warningInfo` / Very Hot Weather Warning, and road-works
GeoJSON. Licence: DATA.GOV.HK Terms and Conditions v1.2, with
attribution to the Government and the relevant organisations.

### Visitors, carrying capacity, events and city life

- **Visitors**: modelled from Hong Kong Tourism Board / Census and
  Statistics Department figures for 2025 — 49.89 million visitor
  arrivals (46.5% overnight, 53.5% same-day; overnight visitors stayed
  3.1 nights on average), implying roughly 270,000 visitors in Hong
  Kong on a typical day. Origin mix (Mainland 75.8%, Taiwan 3.2%,
  Philippines 2.7%, Macao 2.4%, USA 2.1%, South Korea 1.9%, Japan 1.5%,
  etc.), purpose (leisure / business & meetings / visiting friends and
  relatives / transit), length of stay, entry point (control points,
  airport, ferry terminals), hotels (real hotels from the places
  registry, capacity-weighted) and sightseeing itineraries (opening
  hours, popularity-weighted) are all data-modelled, with names drawn
  from common names of each origin. Benchmarks:
  `data/tourist-manifest.json`.
- **Carrying capacity**: maximum capacity follows the actual vehicle
  type — double-decker bus 136, single-decker 70, minibus 16/19 seats,
  MTR urban lines 8 cars 2,496, East Rail 9 cars 2,845, South Island
  Line 3 cars 936, Light Rail single car 245 / coupled pair 490, tram
  115, Peak Tram 210, ferries 100–1,300 by route — with the definition
  (seats, or seats plus standing at design density) shown on the
  vehicle card. Simulated passengers never exceed the cap, and
  minibuses never exceed their seat count. Sources: Transport
  Department *Transport in Hong Kong* annual digest, MTR / Legislative
  Council loading papers, and ferry operators' vessel data; see
  `data/capacity-manifest.json`. Typical loads are calibrated by
  headway, direction, time of day and position along the route
  (busiest mid-route); tests report mean / p90 / % full / % zero.
- **Events**: a representative events calendar generated from real
  fixture patterns (Wednesday night racing at Happy Valley, Sunday
  racing at Sha Tin, weekend concerts at Kai Tak / Hong Kong Coliseum,
  exhibitions at HKCEC, National Day and New Year's Eve fireworks, the
  marathon, the Rugby Sevens), with venue capacity and expected
  attendance (capacity × occupancy rate, never above capacity),
  ingress/egress crowds, and outdoor events cancelled under Typhoon
  Signal No. 8. No specific concert, artist or date is fabricated.
  Venues and sources: `data/events-manifest.json`.
- **City life**: real sunrise/sunset times drive map lighting, dusk
  window lights, neon glow, the 20:00 Symphony of Lights, December
  Christmas lights, fog/heat/rainstorm ambience and typhoon quiet.
  Street life includes peak-hour queues, construction cranes and bamboo
  scaffolding, dai pai dong / night-market glow, ferry-pier cues,
  school buses, red minibuses (representative routes; no official route
  data), early-morning refuse collection, the taxi shift-change dip
  around 16:00, delivery peaks, Saturday flag days and dawn street
  sweeping. Seasonal texture includes Lunar New Year flower markets,
  New Year visits and red packets, Mid-Autumn Festival, Lan Kwai Fong
  Halloween, DSE exam season, university orientation, graduation
  dinners, summer swimming, winter hotpot, pay-day shopping, sheltering
  from heat in malls and from rain under canopies, and hospital
  visiting hours. The "neighbourhood pulse" and "city moments" panels
  are derived live from simulation state. Ambient sound is off by
  default and fully synthesised (filtered noise plus tram bells); no
  recordings are used.

### Tunnels, track geometry, search and emergency vehicles (2026-12-23 fixes)

- **Vehicles are hidden in tunnels.** The road graph's tunnel flag (OSM
  `tunnel=yes`) and the MTR underground-segment classification set
  `vehicle.underground`; in tunnel/underground sections no marker is
  drawn (including the follow and selection rings), the card and banner
  say "in tunnel / underground", and the vehicle reappears on exit.
  Tunnel alignments are shown as faint dashed lines, with an aggregate
  "about N vehicles in tunnel" count for the three cross-harbour
  tunnels. Bridges (bridge flag) and ferries remain visible. Citizens
  in pedestrian tunnels are hidden the same way.
- **MTR/Light Rail follow real track.** `data/rail-geometry.json` (OSM,
  ODbL) holds ordered track polylines for 46 route-directions; trains
  move by arc length along the track, with station stops and ordering
  following `stopDistKm`.
- **Buses/minibuses follow real roads.** Every inter-stop leg is routed
  on the classified road graph (no more short straight-line hops); any
  graph-gap fallback is flagged `chordFallback` and counted in QA
  rather than silently drawing a chord across the harbour or through
  buildings.
- **Unified search.** Search covers citizens, places (the full Hong
  Kong registry), districts, MTR/Light Rail/bus/minibus/ferry/tram
  routes, stations/stops/piers, vehicles currently in service
  (including fire engines, police cars and ambulances) and today's
  events. Results are grouped; a route shows the full-line highlight
  plus its live vehicles.
- **iPad tap-to-card.** At 1024–1279 px, selecting a citizen or vehicle
  opens the floating detail panel immediately — no extra tap on "live
  info" — and rotation/resizing does not lose the card.
- **"Random citizen" never jumps back.** A follow-generation token
  stops a stale asynchronous 3D-follow completion from snapping the
  camera back to the previous person; a manual random pick also cancels
  cinema auto-rotation.
- **Emergency vehicles.** Fire engines and ambulances depart from real
  fire stations, police cars from real police stations (places
  registry); incident locations are real places. Ambulances convey
  patients to the nearest hospital after scene work, then return to
  station; police patrol or return after handling an incident. They
  have red/blue flashing lights, dedicated colours and legend entries,
  and their cards show unit, mission, status and crew as aggregate
  data only — no casualty information. Active units number in the
  dozens at a time (a sample model, not a count of the territory-wide
  fleet).

## Explore panel (batches 2 + 3)

The **探索 (Explore)** button opens guided tours, real-ETA fusion (live MTR/LRT/KMB/Citybus/GMB APIs where openly available, labelled 真實 ETA; timetable estimates labelled 模擬推算), toggleable live city layers (traffic cameras, weather radar, AQHI, roadworks, car-park vacancy, border waiting) plus modelled topic layers, longitudinal citizen life with household/social circle and optional Cantonese narration (device zh-HK voice only, off by default), 15-minute living circles, urban-planning what-ifs, era comparison (1997/2003 reconstructions, 2030 projection — labelled approximations), carbon/walkability estimates, a daily Hong Kong Pulse briefing, tomorrow forecast, anomaly detection, personalised commute (stored locally only), city postcards, achievements, classroom mode, TV/ambient mode, low-end device mode, research CSV export, and city-topic views: underground city, sea & sky traffic, microclimate, climate adaptation, ecology, housing/small-shop economy, caring city, language landscape and food map. Modelled district values are labelled estimates calibrated to cited open data, not per-building measurements.

Public static API snapshots live under `api/` (see `api/README.md`); `embed.html` is an embeddable 「而家香港做緊咩」 card. Community corrections: see `docs/community-corrections.md`. Mobile widgets: static hosting cannot ship native iOS/Android widgets — see `docs/widget-guide.md` for the PWA/home-screen equivalent. Governance: `CONTRIBUTING.md`, `ROADMAP.md`, `docs/data-licences.md`.

## SEO

Canonical domain: <https://hkpulselive.henrylok.me/> (verified against this README and `index.html`).

- `index.html` carries a descriptive bilingual title/description, canonical URL, robots meta, Open Graph + Twitter cards (`assets/og-cover.svg`, 1200×630), theme-color, favicon/apple-touch-icon, JSON-LD `WebApplication` structured data (zh-HK/en, free offer, author), a single `<h1>`, landmarks and a `<noscript>` description for crawlers/no-JS visitors. No analytics or trackers are added for SEO.
- `robots.txt` allows crawling and points to `sitemap.xml` (home + embed page). Language variants are switched in-app without separate URLs, so no `hreflang` alternates are declared; add them only if localised URLs are introduced.
- `manifest.json` includes name, description, icons and a wide screenshot for installability.
- To update the social preview image, replace `assets/og-cover.svg` (1200×630; run `scripts/make-og-image.py` for a raster PNG from a normal checkout — the Muse GitHub connector cannot push binary files, so SVG is what ships in-repo) and bump the `?v=` cache version as usual. To update the sitemap, edit `sitemap.xml` `<lastmod>` when pages change.
- Submitting to search engines (site owner): verify the domain in [Google Search Console](https://search.google.com/search-console) and [Bing Webmaster Tools](https://www.bing.com/webmasters), then submit `https://hkpulselive.henrylok.me/sitemap.xml` in each. Re-submit after major content changes; check coverage/indexing reports there.

## Activity-by-hour calibration

Activity shares are calibrated against target curves for all 15
categories x 24 hours (weekday and weekend), derived from Hong Kong
sleep surveys (late bedtimes: at 23:00 most adults are still awake at
home; sleep peaks 03:00-05:00), Census/GHS labour structure, school
hours, MTR/bus patronage-by-hour profiles and retail/catering hours.
There is no official HK time-use table at this granularity, so the
targets in `js/data.js` (`ACTIVITY_TARGETS`) are labelled estimates.
`tests/validate-activity.mjs` asserts checkpoint hours
(00/03/06/08/10/13/18/20/23) stay within tolerance bands. The
calibration panel shows simulated vs target for the current hour.

## Realistic fleet quantities, layered simulation

Every route-direction runs a realistic fleet size:
vehicles = (one-way run time + terminus layover) / headway for the
current period (peak/off-peak/evening/late), from Transport
Department GTFS and operator headways; MTR per-line frequencies are
labelled estimates from published service levels (e.g. Tsuen Wan
Line ~14 trains per direction at peak). First/last service and
service days are respected, and the fleet rebalances every 15
simulated minutes as headways change. At 08:00 roughly 7,300 public
transport vehicles are in service (bus ~4,700, minibus ~2,100,
MTR ~278, LRT ~110, tram ~83, ferry ~75); by 03:00 only overnight
routes remain (~46).

Bus/minibus vehicles spawn lightweight (schedule mathematics along
the route, aggregate loads, bucketed updates) and are promoted to
full road geometry before they are drawn at street zoom, clicked,
searched or boarded, so no vehicle is ever seen on a stop-to-stop
chord. Territory zoom draws load-weighted density; street zoom
draws individual vehicles. `tests/validate-fleet.mjs` checks named
cases (Tsuen Wan Line peak, frequent bus, sparse minibus, overnight)
and tick performance.

## People/vehicle fairness

10,000 simulated citizens represent ~7.53M people (one dot ~753
people at the standard tier), while vehicles run at full scheduled
count. Fairness is represented mass, not marker count: citizen
markers are weighted by represented population, vehicle prominence
by passengers aboard, and the calibration panel shows citizens,
represented population, vehicles in service, represented passengers
aboard and travelling share side by side. The 「平衡顯示」 toggle
(default on) keeps people density dominant; turning it off shows
every vehicle marker prominently for comparison.

## Cantonese UI labels

The Cantonese (zh-HK) UI is swept for stray English: Tram is 電車
(电车 in Simplified Chinese, Tram in English), ETA is 預計到站，
AQHI is 空氣質素健康指數， FPS is 幀率， speeds are 公里／小時.
Deliberately kept: proper names and abbreviations Hongkongers
genuinely use (DSE, OT, 紅Van, 3D, HK$, IFC, DATA.GOV.HK, GTFS, OSM,
route numbers, and API in the developer-docs link).
`tests/validate-i18n.mjs` scans for leftover English outside the
allowlist.
