# HK Pulse Live

A live miniature Hong Kong: thousands of simulated citizens and a
real transport network, driven by Hong Kong open data.

**[▶ Open the live site](https://hkpulselive.henrylok.me/)** ·
[Seeded moments](#try-a-seeded-moment) ·
[Open data used](docs/open-data.md) ·
[Contributing](CONTRIBUTING.md)

[![CI](https://github.com/HenryLok0/HKPulseLive/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/HenryLok0/HKPulseLive/actions/workflows/ci.yml)

| At a glance | |
| --- | --- |
| Citizens | Thousands simulated (customisable, min. 3,000), representing ~7.53M people |
| Transport | 9,624 stops · 3,697 route-directions (bus, minibus, MTR, Light Rail, tram, ferry) |
| Places | 160,000+ registry entries from OSM and government registers |
| Languages | 繁體中文（香港）· 简体中文 · English, auto-detected from the browser |
| Privacy | Fictional citizens only — nobody real is tracked; no accounts or analytics |

![HK Pulse Live illustrative cover graphic — coloured dots over a stylised Hong Kong map. An illustration generated from site assets, not a screenshot.](assets/og-cover.svg)

*Illustrative graphic, not a screenshot. Everyone shown is a fictional
simulated citizen; the simulation does not track real people.*

## Try a seeded moment

Seeded links reopen the same fictional city moment every time:

- [Morning rush hour](https://hkpulselive.henrylok.me/?seed=20261224&t=2026-12-24T08%3A30%3A00%2B08%3A00&lat=22.3193&lng=114.1694&z=12)
- [Typhoon Signal No. 8 (simulated)](https://hkpulselive.henrylok.me/?seed=20261224&t=2026-12-24T14%3A00%3A00%2B08%3A00&lat=22.3193&lng=114.1694&z=11&sc=%E5%85%AB%E8%99%9F%E9%A2%A8%E7%90%83)
- [Festival night](https://hkpulselive.henrylok.me/?seed=20261224&t=2026-12-24T20%3A30%3A00%2B08%3A00&lat=22.2936&lng=114.1694&z=13)
- [Deep night](https://hkpulselive.henrylok.me/?seed=20261224&t=2026-12-24T03%3A00%3A00%2B08%3A00&lat=22.3193&lng=114.1694&z=12)
- [Morning market](https://hkpulselive.henrylok.me/?seed=20261224&t=2026-12-24T07%3A30%3A00%2B08%3A00&lat=22.3289&lng=114.1622&z=14)

## Features

- **Citizens with lives.** 21 roles and 100 job titles (nurse, bus
  driver, market vendor, kindergarten teacher, …); age, sex, marital
  status, education and household structure from census data. Tap any
  citizen for what they are doing now / next / later, where they
  live, and who their household is.
- **Households that follow Hong Kong naming rules.** Surname and
  kinship conventions, maiden names, grandparents and helpers
  modelled as labelled estimates; relations shown relative to the
  selected citizen.
- **Real transport.** Franchised bus, minibus, MTR, Light Rail,
  tram and ferry routes, stops and headways from Transport
  Department GTFS, MTR and operator open data. Citizens walk to the
  stop, wait, board and alight; vehicles follow real route geometry
  (never straight lines across the harbour). Tap a vehicle for
  route, next stop, speed and crowding — aggregate data only, never
  individual passengers.
![Bar chart of route-directions by mode: bus 2,366, green minibus 1,167, ferry 104, MTR 24, Light Rail 22, tram and Peak Tram 14, across 9,624 stops.](assets/readme-transport.svg)

- **Live data.** Hong Kong Observatory weather and warnings, MTR and
  bus arrival estimates, traffic journey times and events, refreshed
  in the background with a data-freshness panel.
- **Explore.** Unified search (citizens, places, districts, routes,
  stations, vehicles, events), 3D street-level follow, what-if
  scenarios (Typhoon Signal No. 8, line suspension, tunnel closure,
  concert egress — always labelled as simulation), time replay,
  district comparison, guided tours and a city daily report.
- **Time accelerator.** 1x, 10x, 60x, 10 minutes/second and
  1 hour/second, plus seeded shareable links that encode seed,
  simulated time, map view and selection.
- **Share cards.** Citizen story and city moment cards as PNG
  images, with simulated date/time and site URL. No personal data.
- **Installable and offline.** PWA with standalone display and an
  offline shell; first-use onboarding; low-end device mode.
- **Languages and accessibility.** Traditional Chinese (Hong Kong
  Cantonese), Simplified Chinese and English; large text,
  colour-blind-safe palette with label/shape redundancy, keyboard
  navigation, visible focus, reduced-motion support and 44px touch
  targets.
- **Runs on phone, tablet and desktop.** Adaptive citizen counts
  and rendering quality per device; customisable population.

## How it works

HKPulseLive is a purely static site — no backend, no build step, no
accounts, no analytics, no trackers.

```mermaid
flowchart LR
    A[Hong Kong open data<br/>GTFS · census · registers · OSM] --> B[Build-time registries<br/>places · routes · roads]
    B --> C[Citizen simulation<br/>households · jobs · routines]
    D[Live feeds<br/>weather · arrivals · events] --> C
    C --> E[Map rendering<br/>people · vehicles · labels agree]
```

![Line chart of the modelled weekday rhythm: sleeping peaks around 04:00, working and school through the day, commuting peaks in the morning and evening. Modelled estimates, not measured counts.](assets/readme-day-rhythm.svg)

**Data sources.** Weather and warnings from the Hong Kong
Observatory; routes, stops and headways from Transport Department
DATA.GOV.HK GTFS, MTR and bus/minibus operator open data; places
and buildings from OpenStreetMap and government registers (Housing
Authority, Education Bureau, Hospital Authority, LCSD); population,
detector traffic speed, rainfall, FEHD licensed restaurants and
facilities, cycle tracks and hiking trails, beach water quality,
tide and water-suspension notices (on-demand city layers, sampled
or historical where labelled); population, occupation and
mode-share structure from the 2021 Population Census
(for example MTR 43%, franchised bus 25%, walking 10.5%, private car
7.1%, minibus 5.6%, ferry 0.8% of trips). The full inventory —
every dataset, provider, licence, refresh cadence, and which numbers
are modelled estimates rather than open data — is in
[docs/open-data.md](docs/open-data.md).

**Calibration honesty.** Where an official figure exists, the
simulation is calibrated to it and the calibration panel shows
simulated vs target side by side. Where none exists — surname
frequencies, household surname choices, activity-by-hour curves,
passenger loads — values are labelled estimates in code and docs,
never presented as measured counts. Individual vehicle positions
are simulated from timetables, not live GPS.

**Privacy.** Nothing is sent automatically. Client errors are kept
in a local-only log on the visitor's device (error message, coarse
device class, app version, simulated time) that the visitor can
copy or turn into a prefilled GitHub issue draft after reviewing
it. Corrections work the same way: a prefilled draft, submitted by
the visitor, or not at all.

Deep dives: [open data used](docs/open-data.md) ·
[how it works](docs/how-it-works.md) ·
[calibration detail](docs/calibration.md) ·
[data pipeline](docs/data-pipeline.md) ·
[development history](docs/development-history.md) ·
[operations](docs/operations.md)

## Run locally

ES modules require an HTTP server; do not open `index.html` by
double-clicking it.

```bash
git clone https://github.com/HenryLok0/HKPulseLive.git
cd HKPulseLive
python -m http.server 8080
```

Then open <http://localhost:8080>. Any static server works.
Node.js is needed only for the test suites and data pipeline.

## Hosting

Any static host works — no build step, output directory is the
repository root. The live site runs on Cloudflare Pages; see
[operations](docs/operations.md) for deployment and headers.

## Project structure

```text
index.html / embed.html   App shell and embeddable card
css/ · js/                Styles; UI, simulation engine, rendering, live APIs
data/                     Generated registries + provenance manifests
assets/ · scripts/        Icons/cover; data pipeline and QA
tests/ · docs/            Validation suites; guides and licences
```

## Tests

```bash
for f in js/*.js tests/*.mjs scripts/*.mjs; do node --check "$f"; done
node tests/validate-layout.mjs      # breakpoints, aria, touch targets
node tests/validate-activity.mjs    # activity-by-hour calibration
node tests/validate-invariants.mjs  # full-population invariants (slow)
```

The full suite (geometry, placement, fleet, jobs, households, i18n,
performance, reliability, security, loading) runs in tiered
[GitHub Actions CI](https://github.com/HenryLok0/HKPulseLive/actions/workflows/ci.yml):
fast checks on every pull request, full simulation suites when code
or data changes, screenshot regression for UI changes. See
[CONTRIBUTING.md](CONTRIBUTING.md) for the complete list.

## Data regeneration and weekly updates

Generated datasets under `data/` are built by `scripts/` from public
sources and ship with provenance manifests. The pipeline runs
locally or on a weekly schedule that opens a pull request for human
review — it never pushes `main` and never auto-merges.

Details: [data pipeline](docs/data-pipeline.md).

## Licensing and attribution

Code is all-rights-reserved unless otherwise stated; see
[`LICENSE`](LICENSE). Data licences are listed separately there and
in [docs/data-licences.md](docs/data-licences.md) and
[docs/open-data.md](docs/open-data.md): OpenStreetMap
data is ODbL (share-alike for derived data), government data is used
under DATA.GOV.HK terms with department attribution, and transport
operator data is attributed to its operators. Third-party components
include Leaflet (BSD-2), MapLibre GL (BSD-3) and OFL fonts. Map
data © OpenStreetMap contributors.

## FAQ

**Are the citizens real people?** No — every dot is fictional, and
nobody real is tracked. The same FAQ appears in the site's about
panel in all three interface languages.

**Why don't vehicle counts match the street exactly?** Public
transport runs to real headways on real routes (roughly 7,300
vehicles in service at peak), but each position is simulated from
the timetable, not live GPS. Cars and taxis are estimated from
licensing and trip-share data.

**How do I report something wrong?** Use the report link on a
citizen or vehicle card: it opens a prefilled GitHub issue draft
with place/route, simulated time and app version. You review before
submitting; nothing is sent automatically. See
[community corrections](docs/community-corrections.md).

**How is privacy protected?** See *Privacy* above — no analytics,
trackers or accounts, and nothing leaves your device automatically.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, the honesty rules
that keep the simulation truthful, tests and the pull-request
process. Issue and PR templates are in `docs/templates/`.
