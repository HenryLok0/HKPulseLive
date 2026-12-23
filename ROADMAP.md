# HKPulseLive roadmap

A public, honest roadmap for the miniature Hong Kong. Items move
between sections as they land; nothing here is a promise with a date.
The guiding principle throughout: **simulated, not tracked** — every
citizen is fictional, every estimate is labelled, and realism comes
from real Hong Kong open data, not from watching real people.

Live site: <https://hkpulselive.henrylok.me/>

## Done

- **Core simulation.** 10,000 simulated citizens (auto-scaled by device
  and FPS, with manual tiers) plus a density heat layer; exactly 15
  activity categories with home sub-activities; individual routines,
  occupations calibrated to census/labour-force data, and a tourist
  overlay calibrated to 2025 visitor arrivals by origin.
- **Open-data foundation.** All-Hong-Kong places registry (residential
  estates including Housing Authority/HOS coverage, malls, schools
  from the Education Bureau register, hospitals/clinics, LCSD
  facilities, FEHD markets, and classified buildings) and transport
  generated from real routes, stops and headways (Transport Department
  GTFS, MTR/Light Rail, bus, green minibus, ferry, tram) — no handful
  of hardcoded places.
- **Real vehicle system.** Buses, minibuses, MTR, Light Rail, ferries,
  trams, private cars, taxis, work and emergency vehicles run actual
  trips; citizens walk to the stop, wait, board and alight. Vehicles
  are clickable and show aggregate data only. No decorative ambient
  traffic.
- **Geometry truthfulness.** All transport follows its actual route
  geometry (rail track geometry, road-graph map-matched bus/minibus
  routes, ferry fairways) — never straight-line point-to-point.
  Position and label always agree; place occupants stay inside the
  place footprint and on land; pedestrians use pavements, not
  carriageways, expressways or tunnels; tunnel traffic is hidden with
  a dashed alignment instead of driving on the sea.
- **Realistic speeds and loads.** One km/h speed model shared by trip
  times and on-map movement; vehicle capacities by type as hard caps,
  typical loads calibrated to 2024 patronage.
- **Live Hong Kong data.** Observatory weather and warnings applied to
  the simulation, plus connected public feeds (MTR/Light Rail, KMB,
  Citybus, Transport Department journey times and traffic news, AQHI,
  Hospital Authority A&E waits) with labelled fallbacks when a feed
  fails.
- **Events and city life.** Real event calendar sources with venue
  capacities and ingress/egress crowds (no fabricated named events),
  daily rhythm and district character, sunrise/sunset lighting,
  seasonal texture, street-level life and a city-moments feed.
- **Interface.** Phone bottom-sheet layout, iPad floating panel and
  landscape split view, unified search (citizens, places, districts,
  routes, stations, live vehicles, events), 3D follow mode with
  ground-anchored vehicles, citizen/vehicle cards, activity panel.
- **Transparency.** Report-mismatch button capturing reproducible
  state, calibration panel against published benchmarks, data-freshness
  panel, in-app changelog.
- **Sharing and scenarios.** Seeded shareable links, time replay/scrub,
  what-if scenarios (typhoon T8, MTR suspension, tunnel closure,
  concert egress), district comparison.
- **Language and accessibility.** Traditional Chinese, Simplified
  Chinese and English; larger text, higher contrast, reduced motion,
  keyboard/screen-reader labelling.
- **Performance and offline.** Lazy-loaded split datasets with a
  genuine loading progress to 100%, PWA offline cache, custom dark
  basemap with real 3D building heights.
- **Open reuse.** Static snapshot API (`api/`), embeddable
  「而家香港做緊咩」 card (`embed.html`), data-licence inventory,
  community corrections process, contribution guide and this roadmap.

## Now

- **Activate CI and weekly data updates.** Move the workflow files
  from `docs/workflows/` to `.github/workflows/` (needs the repository
  owner's `workflows` permission) so checks and the weekly open-data
  refresh run automatically; enable branch protection requiring the
  checks.
- **Real-browser verification.** Screenshot QA across phone/iPad/
  desktop widths and a Cloudflare Pages check (second-load speed, no
  duplicate preload downloads, follow mode, vehicle clicking,
  rush-hour density and FPS) on real devices.
- **Snapshot regeneration routine.** Keep `api/*.json` snapshots and
  the embed card regenerated on a regular cadence so their
  `generated` dates stay honest and recent.

## Next

- **Deeper live-data fusion.** More DATA.GOV.HK feeds driving
  behaviour where they genuinely change the city (traffic speeds,
  parking vacancy, border waiting times, beach water quality), each
  with a labelled fallback and a freshness entry.
- **Longitudinal citizens.** The same fictional citizens living across
  days — weekly rhythms, payday and festival effects — rather than a
  fresh city every midnight.
- **Guided tours and classroom mode.** Curated walks through a Hong
  Kong day for first-time visitors and teachers, plus a city-postcard
  share image.
- **Exploration layer.** Achievements for discovering districts,
  routes and city moments; a 15-minute living-circle view for any
  point on the map.
- **Daily Pulse briefing.** A short generated morning/evening summary
  of the simulated city and tomorrow's forecast, clearly labelled as
  simulation.

## Later

- **Underground, sea and sky Hong Kong.** MTR concourses, harbour
  traffic and flight paths as first-class layers, without breaking
  the position/label invariants.
- **Microclimate and comfort.** District-level heat, air quality and
  walkability; climate-adaptation what-ifs towards 2050.
- **Economy and housing texture.** Small-shop economy, living costs
  and housing-type character by district, calibrated to published
  statistics and labelled as modelled.
- **Historical comparison.** 1997 / 2003 / 2030 city snapshots using
  the same engine, clearly framed as reconstruction and projection.
- **Research export.** Anonymised, aggregate CSV export of simulated
  statistics for teaching and research, with the calibration
  benchmarks attached.
- **Performance frontier.** WebGPU rendering evaluation and a
  low-end-device mode that keeps the city truthful at lower citizen
  counts.

## Not planned

- Tracking or identifying any real person, ever.
- A native iOS/Android app or true home-screen widget for now — the
  PWA install and embed card cover the honest version of this (see
  `docs/widget-guide.md`).
- Fabricated named events, invented statistics, or unlabelled
  estimates presented as live counts.
