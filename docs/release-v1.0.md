# HKPulseLive v1.0 release notes

A live miniature Hong Kong: thousands of simulated citizens and a
real transport network, driven by Hong Kong open data.

**Live site:** <https://hkpulselive.henrylok.me/>

> **Simulated, not tracked.** Everyone on the map is a fictional
> simulated citizen generated from census structure and open data.
> The browser runs 6,000–20,000 representative citizens (10,000 by
> default, fewer on phones/low-power devices); statistics are scaled
> by population share and labelled as estimates.

## Highlights

- **Citizens with lives**: 21 roles, 98 job titles, age/sex/marital/
  education/household structure from the census, daily routines,
  habits, companions and a "now / next / later" story per citizen.
- **Households that make sense**: Hong Kong naming rules — children
  usually take the father's surname (mother's or double surname as
  labelled minority estimates), mothers keep their maiden surname,
  paternal/maternal grandparents distinguished （爺爺嫲嫲／公公婆婆）,
  domestic helpers carry origin-country names, flatmates are
  roommates not family. Relations are shown relative to the
  selected citizen and are reciprocal.
- **Real transport**: franchised bus, minibus, MTR, Light Rail and
  ferry routes/stops/headways from Transport Department GTFS, MTR
  and operator open data; citizens walk, wait, board and alight;
  vehicles follow real geometry (never straight lines across the
  harbour). Peak public-transport fleet is calibrated to roughly
  7,300 vehicles in service.
- **Live data**: Hong Kong Observatory weather/warnings, MTR and
  bus ETAs, traffic journey times, events — refreshed in the
  background, with a data-freshness panel.
- **Explore**: unified search, 3D street-level follow, what-if
  scenarios (Typhoon Signal No. 8, line suspension, tunnel closure,
  concert egress), time replay, district comparison, seeded
  shareable links and demo scenarios (rush hour, typhoon, festival
  night, deep night, morning market).
- **Mobile smoothness**: viewport culling, per-frame marker budgets,
  territory density view, dynamic render resolution, pre-rendered
  sprites and adaptive quality with hysteresis; low-end mode.
- **Reliability**: first-use onboarding, installable PWA with
  offline shell, citizen/city share cards, one-tap correction
  drafts (GitHub issue, user-reviewed), and a privacy-preserving
  local error log — no analytics, no trackers, nothing sent
  automatically.
- **Accessibility**: zh-HK / zh-CN / English, large text,
  colour-blind-safe palette with label redundancy, keyboard
  navigation, focus-visible, reduced-motion respect, 44px touch
  targets.
- **Security**: Content-Security-Policy and security headers for
  Cloudflare Pages, SRI on pinned Leaflet/MapLibre, SHA-pinned
  GitHub Actions, documented licences (code all-rights-reserved for
  now; OSM ODbL and DATA.GOV.HK terms listed separately).

## Data sources

Hong Kong Observatory; Transport Department DATA.GOV.HK GTFS;
MTR, KMB, Citybus and green-minibus operator open data; Housing
Authority, Education Bureau, Hospital Authority and LCSD registers;
OpenStreetMap contributors (ODbL); 2021 Population Census structure.
See `docs/data-licences.md`.

## Known limitations

- Individual vehicle positions are simulated from timetables, not
  live GPS; passenger loads and crowd levels are modelled estimates.
- Surname/household probabilities are labelled estimates (no
  official surname-frequency table is published).
- Real-device FPS/thermal behaviour needs physical phone testing;
  local benchmarks are Node simulations, stated as such.
- The social preview ships as SVG; a PNG can be generated with
  `scripts/make-og-image.py` and committed from a normal checkout.
