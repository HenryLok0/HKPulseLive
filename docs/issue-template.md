# Issue template

> **Maintainer note:** this file is the canonical issue template. When
> repository permissions allow writing to `.github/`, copy it to
> `.github/ISSUE_TEMPLATE/bug-report.md` (and split the data-correction
> section into `.github/ISSUE_TEMPLATE/data-correction.md` if desired),
> keeping the front matter below. Until then, reporters copy the fields
> into a new issue by hand. See `docs/community-corrections.md` for the
> full corrections process.

```markdown
---
name: Bug report / data correction
about: Report a position/label mismatch, wrong place or transport data,
  stale calibration, or an interface problem
title: "[mismatch|place|transport|calibration|interface] "
labels: ""
assignees: ""
---

## What kind of report is this?

<!-- Delete the ones that do not apply:
- Position/label mismatch (citizen or vehicle in the wrong place)
- Place data (missing / closed / renamed / mis-located place)
- Transport data (route, stop, pier, station, headway)
- Calibration (a newer official benchmark exists)
- Interface / language / accessibility
- Feature suggestion
-->

## What did you see?

<!-- Describe it plainly. Example: "Citizen labelled 喺商場食飯
(at a mall, eating) but drawn in the sea near Kwun Tong waterfront." -->

## What did you expect instead?

<!-- Example: "Inside the mall footprint, on land." -->

## Reproduction details (mismatches: please include all of these)

- In-app report capture (paste the report-mismatch button output):
- Simulation seed / shareable link:
- Simulated date and time:
- Citizen or vehicle (name / route, if shown):
- Place and activity labels shown:
- Map location (district, nearest landmark, or coordinates):
- Screenshot (optional, but helpful):

## Source (data corrections: please include at least one)

<!-- Link to the authoritative source: DATA.GOV.HK dataset, operator
page, government publication, OpenStreetMap changeset/note.
Unsourced corrections queue behind sourced ones. -->

## Your device (interface reports)

- Device and screen size:
- Browser and version:
- Orientation (portrait / landscape / split-screen):
- Language setting (zh-HK / zh-CN / English):

## Anything else?

<!-- Remember: citizens are fictional and simulated, not tracked.
Please do not include personal data about yourself or anyone else. -->
```
