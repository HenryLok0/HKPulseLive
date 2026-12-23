# Community corrections

HKPulseLive aims to be a miniature Hong Kong that follows real Hong
Kong data — which means when the city or the data changes, or when we
get something wrong, corrections from people who know their own
neighbourhood are gold. This page describes how to report a problem
and how reports are reviewed.

> **Simulated, not tracked.** Citizens on the map are fictional.
> Corrections are about places, routes, labels and calibration — never
> about a real person's whereabouts. Please do not submit personal
> data about yourself or anyone else.

## What can be corrected

- **Position/label mismatches** — a citizen or vehicle drawn somewhere
  that contradicts its label (for example, labelled "at a mall" but
  shown on a hillside or in the sea; labelled "on the MTR" but not on
  the railway; walking on an expressway or driving on water).
- **Place data** — a missing, closed, renamed or mis-located estate,
  mall, school, hospital, park, market, restaurant or other place; a
  place assigned to the wrong district.
- **Transport data** — a missing or wrong route, stop, pier or station;
  wrong headways; a ferry route that should exist but does not.
- **Calibration** — a benchmark that has been superseded by a newer
  official publication (census, patronage, visitor arrivals), with a
  link to the source.
- **Interface and language** — layout problems on phone/iPad/desktop,
  accessibility issues, or Cantonese/Chinese/English wording that
  reads wrong.

## How to report

### 1. In-app report button (preferred for mismatches)

Tap the citizen or vehicle that looks wrong, then use the
**report-mismatch button** on its card. It captures the state needed
to reproduce the problem — citizen/vehicle, place, activity,
simulated time, map view and simulation seed — so the case can be
replayed and turned into a regression test. Copy that captured state
into your report (step 2 or 3); a screenshot alone is helpful but
rarely sufficient, because the simulation is seeded and time-based.

### 2. GitHub issue (preferred for everything else)

Open an issue in the repository using the fields in
[`issue-template.md`](issue-template.md): what you saw, where, when
(simulated time and seed if relevant), what you expected, and your
source if you are correcting data. A link to an official source
(DATA.GOV.HK dataset, operator page, government publication) makes a
data correction much faster to verify.

### 3. Email

If you do not use GitHub, email the report instead:
henrylok@muse.ai with the subject
line `HKPulseLive correction: <short summary>` and the same fields as
the issue template. (Maintainer: replace the bracketed placeholder
with a real mailbox, or remove this section, before linking this page
publicly. Do not publish a personal address you do not want harvested.)

## Review steps

1. **Triage.** The report is labelled (mismatch / place / transport /
   calibration / interface) and checked for the information needed to
   reproduce it. Missing seed/time for a mismatch? We will ask.
2. **Reproduce.** Using the captured seed, simulated time and view, we
   replay the moment. Mismatches that reproduce become named
   regression cases in the test suites before any fix is attempted.
3. **Verify against source.** Data corrections are checked against the
   authoritative source — the DATA.GOV.HK register, the operator, or
   the official publication — not against another map. If the official
   source itself is wrong, see "Fixing it upstream" below.
4. **Fix at the right layer.** Generated data is never hand-edited;
   the pipeline script or source mapping is fixed and the dataset
   regenerated, with its `data/*-manifest.json` updated in the same
   commit (see `CONTRIBUTING.md`).
5. **Test and ship.** Relevant suites pass (geometry, placement,
   invariants, layout), the `?v=` cache version is bumped if assets
   changed, and the fix goes through a reviewed pull request.
6. **Close the loop.** The issue is closed with a note saying what
   changed and in which version, or why no change was made (for
   example, the behaviour is intentional and labelled as simulated).

## Fixing it upstream (OpenStreetMap and government data)

Much of the base geography comes from OpenStreetMap, and the registers
come from government departments. Fixing an error at its source helps
everyone, not just this site:

- **OpenStreetMap:** if a building, road, path or place is wrong or
  missing in OSM, consider editing OSM directly (a free account and
  the in-browser iD editor are enough for most fixes) or leaving an
  OSM Note for local mappers. Follow OSM's good-practice guidelines:
  map what is on the ground, cite your source, and do not copy from
  copyrighted maps. Our pipeline picks up OSM improvements on the next
  regeneration. Tell us the OSM changeset or note link in your issue
  so we can track it.
- **Government registers:** if an EDB/HA/LCSD/FEHD/TD record is wrong,
  the department that publishes it is the only party that can correct
  the register. We can work around a known error locally (documented
  in the manifest), but please also report it to the department via
  DATA.GOV.HK's feedback channel or 1823, and link that report in the
  issue.

## Ground rules

- **No unauthenticated writes.** Corrections arrive as reports
  (in-app capture, GitHub issue, email) and are applied by maintainers
  through reviewed pull requests. There is no public endpoint that
  writes to the repository or the datasets, and there will not be one:
  it would let anyone vandalise the city data for every visitor.
- **Sources over assertions.** "This mall closed in 2025" plus a link
  beats the same sentence alone. Unsourced corrections may still be
  right, but they queue behind sourced ones.
- **Simulated ≠ wrong.** A fictional citizen having lunch at 15:00 is
  the simulation being a simulation. A citizen labelled "having
  lunch" while standing in the harbour is a bug. Reports that keep
  that distinction get fixed fastest.
- **Be kind.** Maintainers and fellow reporters are volunteers; Hong
  Kong is big and the dataset is bigger. Corrections in Cantonese,
  Chinese or English are all welcome.
