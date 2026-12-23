# Data licences and attribution

HKPulseLive is built from public data. This inventory lists every
dataset family the site uses, who provides it, under what terms, and
how it must be attributed. It is the reference for the attribution
shown on the site, in the embed card and in the static snapshot API
(`api/`). Record counts and retrieval dates for each generated dataset
live in its `data/*-manifest.json` file; this page is about rights,
not counts.

> **Simulated, not tracked.** No dataset here contains personal data
> about identifiable individuals, and the simulation never tracks real
> people. If a future dataset would change that, it does not belong in
> this project.

## Inventory

| Dataset | Provider | Licence / terms | Attribution required |
| --- | --- | --- | --- |
| Government open data generally (registries, live feeds, statistics) | HKSAR Government departments and public bodies, via [DATA.GOV.HK](https://data.gov.hk/en/) | DATA.GOV.HK terms and conditions: free use, including commercial use, conditional on identifying the source and giving proper attribution to the Government, the relevant organisations and DATA.GOV.HK. See <https://data.gov.hk/en/terms-and-conditions> | "Source: [department/organisation], HKSAR Government, via DATA.GOV.HK" (per-dataset wording below) |
| Public transport routes, stops and headways (GTFS) | Transport Department (TD), via DATA.GOV.HK | DATA.GOV.HK terms (above) | "Transport Department, HKSAR Government, via DATA.GOV.HK" |
| Traffic speeds, journey times, special traffic news, roadworks | Transport Department, via DATA.GOV.HK | DATA.GOV.HK terms | "Transport Department, HKSAR Government, via DATA.GOV.HK" |
| Weather, warnings, tides | Hong Kong Observatory (HKO) open data API | HKO open data terms via DATA.GOV.HK; attribution to HKO | "Hong Kong Observatory" |
| Air quality (AQHI) | Environmental Protection Department, via DATA.GOV.HK | DATA.GOV.HK terms | "Environmental Protection Department, HKSAR Government, via DATA.GOV.HK" |
| School locations and information (kindergartens, primary, secondary, special schools) | Education Bureau (EDB), via DATA.GOV.HK | DATA.GOV.HK terms | "Education Bureau, HKSAR Government, via DATA.GOV.HK" |
| UGC-funded institution locations | University Grants Committee (UGC), via DATA.GOV.HK | DATA.GOV.HK terms | "University Grants Committee, via DATA.GOV.HK" |
| Hospitals, specialist outpatient and family medicine clinics; A&E waiting times | Hospital Authority (HA) open data | DATA.GOV.HK terms | "Hospital Authority, via DATA.GOV.HK" |
| Libraries, sports centres, swimming pools, parks | Leisure and Cultural Services Department (LCSD), via DATA.GOV.HK and the CSDI Portal | DATA.GOV.HK / CSDI terms | "Leisure and Cultural Services Department, HKSAR Government, via DATA.GOV.HK / CSDI" |
| Public markets | Food and Environmental Hygiene Department (FEHD), via DATA.GOV.HK | DATA.GOV.HK terms | "Food and Environmental Hygiene Department, HKSAR Government, via DATA.GOV.HK" |
| Public housing estates, Home Ownership Scheme courts, HA shopping centres | Hong Kong Housing Authority (HA), via DATA.GOV.HK | DATA.GOV.HK terms | "Hong Kong Housing Authority, via DATA.GOV.HK" |
| Census, labour force, employment and population statistics (calibration benchmarks) | Census and Statistics Department (C&SD) | Government publications; reproduced for calibration with source cited (see `api/calibration.json`) | "Census and Statistics Department, HKSAR Government" with publication and table named |
| Transport patronage statistics (calibration benchmarks) | Transport Department, *Annual Transport Digest*; MTR Corporation annual report | Government / company publications; figures reproduced for calibration with source cited | "Transport Department, Annual Transport Digest" / "MTR Corporation Annual Report", with year |
| Visitor arrival statistics (tourist calibration) | Hong Kong Tourism Board (HKTB) | HKTB published statistics; reproduced for calibration with source cited | "Hong Kong Tourism Board" with period |
| Event listings (LCSD/URBTIX, HKTB, venue calendars) | LCSD, HKTB and venue operators | Published listings; factual event data (name, venue, time, capacity) reused with source named. No fabricated named events where no source exists — representative templates are labelled as such | Source named per event where shown |
| MTR and Light Rail lines, stations, next-train and service information | MTR Corporation (MTRCL) open data via DATA.GOV.HK | DATA.GOV.HK terms; MTR names and marks remain MTRCL's | "MTR Corporation, via DATA.GOV.HK" |
| Bus routes, stops and ETA (KMB, Citybus, Long Win, New Lantao Bus) | Respective franchised bus operators, via DATA.GOV.HK / operator APIs | DATA.GOV.HK terms where via the portal; operator API terms otherwise | Operator named, "via DATA.GOV.HK" where applicable |
| Green minibus routes, stops and ETA | Green minibus operators / Transport Department, via DATA.GOV.HK | DATA.GOV.HK terms | "Transport Department / green minibus operators, via DATA.GOV.HK" |
| Ferry routes, piers and timetables (Star Ferry, New World First Ferry, Hong Kong & Kowloon Ferry, Discovery Bay Transportation Services, others) | Respective ferry operators / Transport Department, via DATA.GOV.HK | DATA.GOV.HK terms where via the portal; operator terms otherwise | Operator named, "via DATA.GOV.HK" where applicable |
| Tram and Peak Tram routes and stops | Hong Kong Tramways / Peak Tramways, via DATA.GOV.HK | DATA.GOV.HK terms | Operator named, "via DATA.GOV.HK" |
| Places, buildings, road and rail geometry, district boundaries (base geography) | OpenStreetMap contributors | [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/): share-alike for derivative databases, attribution required | "© OpenStreetMap contributors" |
| Basemap tiles | OpenStreetMap standard tiles (fallback: Esri World Street Map) | OSM tile usage policy / Esri terms; data ODbL | "© OpenStreetMap contributors" ("Tiles © Esri" on fallback) |
| Simulation output: citizens, activity shares, loads, snapshots (`api/*.json`, embed card) | HKPulseLive | Reusable with attribution to HKPulseLive and the simulated-snapshot label retained (see `api/README.md`) | "HKPulseLive — simulated snapshot, not real-time counts" plus the underlying attributions above |

## Notes

- **DATA.GOV.HK terms in brief.** Government open data may be used
  free of charge, including commercially, provided the source is
  identified and proper attribution is given to the Government, the
  relevant organisations and DATA.GOV.HK. The authoritative text is
  the DATA.GOV.HK terms and conditions page; if this summary and the
  official terms ever disagree, the official terms win.
- **ODbL share-alike.** The generated places/road/rail registries
  derived from OpenStreetMap are derivative databases under the ODbL.
  Anyone redistributing them must do so under the ODbL with
  attribution to OpenStreetMap contributors. Mixing OSM geometry with
  government registers does not remove either obligation: attribute
  both.
- **Operator names and liveries.** Route and operator names are used
  factually to identify real services. That does not imply endorsement
  by any operator, and operator logos/trade dress are not reproduced
  beyond factual identification.
- **Benchmarks are quotations, not our statistics.** Figures in
  `api/calibration.json` belong to their publishers (C&SD, TD, MTRCL,
  HKTB). Quote them as those publishers' statistics, with the
  publication and period named — not as HKPulseLive measurements.
- **Snapshots keep their labels.** Reusing `api/*.json` or the embed
  card means keeping the "simulated snapshot" labelling and generation
  date visible. Stripping the label to present simulated shares as
  live counts is a misuse of the data, whatever the licence allows.
- **Keeping this inventory current.** Adding a dataset means adding a
  row here and a manifest in `data/` in the same commit (see
  `CONTRIBUTING.md`). If a provider changes its terms, update this
  page and the in-site attribution together.
