# HKPulseLive static snapshot API

HKPulseLive is a purely static site — there is no backend server. What
this folder offers is therefore not a live API but three **static JSON
snapshot endpoints**: plain files served alongside the site, regenerated
when the underlying data or calibration changes. They exist so other
sites, classrooms and curious developers can reuse the headline numbers
without scraping the map.

> **Simulated, not tracked.** Every figure here describes fictional
> simulated citizens (10,000 representatives scaled to a 7.53 million
> population), never real, tracked people. Snapshot values are labelled
> with their generation date; treat anything dated in the past as a
> sample to regenerate, not as current data.

Live site: <https://hkpulselive.henrylok.me/>

## Endpoints

All paths are relative to the site root.

| Endpoint | What it contains |
| --- | --- |
| `api/activity.json` | The 15 activity categories (Traditional Chinese and English labels, display colours) with illustrative population shares for a typical weekday evening. Shares sum to approximately 100. Simulated snapshot — regenerate. |
| `api/districts.json` | Hong Kong's 18 districts (Chinese and English names, region), rounded approximate resident populations at census scale, and an illustrative simulated evening activity index (0–100). Populations are approximate, not official statistics. |
| `api/calibration.json` | The real-world benchmarks the simulation is calibrated against: 2021 Census modal share, 2024 public transport patronage, 2025 visitor arrivals by origin, and the simulation's population scale — each with its source publication. |

### Common schema

Every endpoint returns the same envelope:

```json
{
  "generated": "2026-12-23",
  "source": "Provenance and honesty note for the figures.",
  "licence": "Reuse terms for this snapshot.",
  "attribution": "HKPulseLive — https://hkpulselive.henrylok.me/",
  "schema": { "data.categories[].sharePercent": "Field-by-field documentation." },
  "data": { "snapshotLabel": "Simulated snapshot, 2026-12-23 — regenerate", "...": "..." }
}
```

- `generated` — ISO date (`YYYY-MM-DD`) the snapshot was generated.
  **Check this date before quoting any number.** If it is not recent,
  the figures are a sample, not the current state of the simulation.
- `source` — where the numbers came from and what they do not mean.
- `licence` — reuse terms (see also `docs/data-licences.md`).
- `schema` — documentation for every field under `data`, shipped inside
  the file so the endpoint is self-describing.
- `data.snapshotLabel` — a human-readable label. If you display these
  figures, display the label (or your own equivalent wording) with them.

Field names are stable within a snapshot generation; new fields may be
added, but existing fields will not silently change meaning. If a field
must change meaning, `generated` changes and the change is noted in the
in-app changelog.

## Embedding the card

`embed.html` at the site root is a standalone, iframe-able card
（「而家香港做緊咩」) that reads `api/activity.json` and
`api/districts.json` by relative path, refreshes every 60 seconds, and
loads no external resources. Embed it like this:

```html
<iframe
  src="https://hkpulselive.henrylok.me/embed.html"
  title="而家香港做緊咩 — HKPulseLive"
  width="420" height="520"
  style="border:0; border-radius:14px; max-width:100%;"
  loading="lazy">
</iframe>
```

Adjust `height` to your layout; the card itself is fluid up to 420px
wide. The card carries its own attribution and a link back to the main
site — please do not crop those out (see Attribution below).

## Fetching the JSON directly

```js
const res = await fetch("https://hkpulselive.henrylok.me/api/activity.json");
const snapshot = await res.json();
console.log(snapshot.generated, snapshot.data.snapshotLabel);
```

### CORS and static hosting

These are static files on a static host (Cloudflare Pages). There is no
API key, no rate limit contract and no uptime guarantee — it is a
hobby-scale open-data project. Cross-origin `fetch` from a browser
depends on the host sending `Access-Control-Allow-Origin` headers for
`api/*.json`; if your origin is blocked, either proxy the file through
your own server, or use the iframe embed above, which needs no CORS.
Do not poll faster than once a minute: the snapshot only changes when
it is regenerated, so aggressive polling gains nothing. Cache
responsibly and re-check `generated` rather than assuming freshness.

## Attribution

If you reuse these figures or embed the card, attribute them visibly:

> Data: HKPulseLive (https://hkpulselive.henrylok.me/) — simulated
> snapshot, not real-time counts. Underlying open data: HKSAR
> Government via DATA.GOV.HK, © OpenStreetMap contributors, © CARTO.

The full inventory of underlying datasets, providers and licences is in
[`docs/data-licences.md`](../docs/data-licences.md). Benchmark figures
in `calibration.json` belong to their original publishers (Census and
Statistics Department, Transport Department, MTR Corporation, Hong Kong
Tourism Board) and should be credited to them when quoted as statistics.

## Regeneration

Snapshots are regenerated by hand (or by the weekly data-update
workflow) whenever the simulation's calibration or activity model
changes materially:

1. Re-run the simulation statistics for the reference context named in
   each file (currently a typical weekday evening, 19:30 HKT).
2. Update `sharePercent` / `activityIndex` values, keeping the 15
   category ids and 18 district ids unchanged.
3. Set `generated` to the regeneration date and update
   `data.snapshotLabel` to match.
4. Validate that each file still parses as JSON and that activity
   shares sum to approximately 100.
5. Bump the site's `?v=` cache version if the main site's assets
   changed in the same commit (see `CONTRIBUTING.md`).

Until a snapshot is regenerated, its `generated` date and
`snapshotLabel` say so honestly — that labelling is part of the format,
not decoration.
