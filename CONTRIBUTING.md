# Contributing to HKPulseLive

Thanks for helping make the miniature Hong Kong more truthful. This
guide covers local setup, the rules that keep the simulation honest,
and how changes get reviewed.

> **The one rule above all others — simulated, not tracked.** Everyone
> on the map is a fictional simulated citizen. Never add a feature,
> dataset or label that implies a real person is being tracked, and
> never present a modelled estimate (passenger loads, crowd levels,
> activity shares) as a measured count. Label simulated values as
> simulated, with their date where a snapshot is involved.

Live site: <https://hkpulselive.henrylok.me/>

## Development setup

HKPulseLive is a purely static site: no build step, no bundler, no
backend. ES modules require an HTTP server — do not open `index.html`
by double-clicking it.

```bash
git clone https://github.com/HenryLok0/HKPulseLive.git
cd HKPulseLive
python -m http.server 8080
```

Then open <http://localhost:8080>. Any static server works
(`npx serve`, `php -S localhost:8080`, …). Node.js is needed only for
the test suites and the data pipeline scripts.

Project layout (see `README.md` for the full tour):

```
index.html          Layout, SEO/OG tags, about overlay
embed.html          Standalone embeddable card (no external resources)
api/                Static JSON snapshot endpoints + their README
css/app.css         All styles, incl. phone/iPad and reduced-motion queries
js/                 Simulation engine, rendering, data, live API wrappers
data/               Generated registries + *-manifest.json provenance files
scripts/            Build-time open-data pipeline + screenshot QA
tests/              Node validation suites
docs/               Licences, corrections process, templates, guides
```

## The `?v=` cache-bump rule

JS, CSS and data files are served with long-lived immutable caching,
keyed by a `?v=` version query (for example `css/app.css?v=20261223g`).
**Whenever you change any versioned asset, bump the `?v=` value
everywhere it appears** — `index.html` (stylesheet, preloads, module
scripts), the `fetch()`/`import` URLs inside `js/`, and the service
worker cache name in `sw.js` — to a new value (date plus a letter
suffix, e.g. `20261224b`). The preload URLs must match the
`fetch()`/`import` URLs exactly, including `?v=`, or the browser
downloads everything twice. Forgetting the bump means returning
visitors keep running the old code against new data, which produces
exactly the kind of position/label mismatches this project works hard
to prevent. Reviewers will check for the bump; CI cannot fully check
it for you.

## Data pipeline

Generated datasets under `data/` are built by the scripts in
`scripts/` from public sources — Transport Department GTFS, MTR CSVs,
bus/minibus operator APIs, Housing Authority estate data,
Education Bureau / Hospital Authority / LCSD / FEHD registers via
DATA.GOV.HK, and OpenStreetMap extracts. Rules:

- **Never hand-edit a generated file.** Fix the script or the source
  mapping, then regenerate. Large datasets are split into parts by
  `scripts/split-data.py` (each part small enough to push) and
  reassembled by the loader; keep that mechanism intact.
- **Every dataset ships a manifest.** Each `data/*-manifest.json`
  records the source, retrieval date, licence, record counts and
  validation results. If you add or regenerate a dataset, update its
  manifest in the same commit, and add a row to
  `docs/data-licences.md` if the provider is new.
- **Do not invent precise statistics.** If a figure is an estimate,
  label it as one, with its basis. If a source does not publish a
  breakdown (for example, MTR patronage by individual line), say so —
  do not fabricate it.
- **Weekly refresh.** A scheduled workflow re-runs the pipeline and
  opens a pull request with the regenerated data (workflow files live
  in `docs/workflows/` until they can be moved to `.github/workflows/`;
  see the activation note in `README.md`). Data PRs still need a human
  to eyeball the manifest diff before merging.

## Tests

Run the suites before opening a pull request:

```bash
node tests/validate-geometry.mjs    # tunnels hidden, rail/road geometry
node tests/validate-layout.mjs      # responsive breakpoints, aria, touch targets
node tests/validate-i18n.mjs        # Cantonese UI residual-English sweep
node tests/validate-households.mjs  # HK naming/kinship invariants
node tests/validate-perf.mjs        # marker budgets, adaptive quality
node tests/validate-reliability.mjs # onboarding, error-log privacy, PWA
node tests/validate-security.mjs    # CSP origins, SRI, workflow pins
node tests/validate-placement.mjs   # home/intent placement (needs data/)
node tests/validate-invariants.mjs  # position/label, rail/road geometry,
                                    # speed limits, loads, vehicle aggregates
node scripts/qa-screenshots.mjs     # optional responsive screenshots
```

Also run `node --check` on every JS file you touched. The invariants
suite is slow on a small machine; if it times out locally without an
assertion failure, say so in the PR rather than claiming a pass.

CI is tiered so small changes stay quick. Every pull request runs the
fast checks (syntax, geometry, layout, i18n, households, perf,
reliability, security; about two minutes). The full-population
suites (placement, invariants, calibration; about nine minutes) run
on a pull request only when it touches simulation code or data
(`js/`, `data/`, `tests/`, `scripts/`) — a docs- or README-only PR
skips them — and screenshot QA runs only when UI files change. The
full suite always runs on push to `main`, nightly, and on manual
dispatch, so nothing escapes it for long. The single required status
check is the `checks` gate job, which passes when the fast checks
pass and each heavy job either passed or was legitimately skipped.

Simulation invariants your change must not break (the suites encode
most of these):

- Position and label always agree: a citizen labelled "at a mall" is
  inside that mall's footprint, on land; "on the MTR" means aboard a
  train on the railway geometry.
- All transport follows its actual route geometry — never straight-line
  point-to-point movement, for any mode.
- Pedestrians walk beside roads, not on carriageways (briefly crossing
  is fine), and never on expressways, in vehicular tunnels, or on
  railways. Vehicles and citizens are hidden inside tunnels.
- Vehicle passenger loads respect real maximum capacity by vehicle
  type as a hard cap, with typical loads calibrated to published
  patronage. Vehicles show aggregate data only, never passengers.
- Activity distribution stays at exactly 15 top-level categories;
  detail belongs in sub-activities.

New bug fixes for position/label mismatches should come with a named
regression case in the relevant suite, following the existing examples
(for instance the Amoy Plaza footprint and Sam Ka Tsuen–Sai Wan Ho
ferry cases).

## Reporting a mismatch

If you spot a citizen or vehicle in the wrong place or with the wrong
label on the live site, file a GitHub issue using the templates in
`docs/templates/` (place/route data error, bug, feature suggestion;
they move to `.github/ISSUE_TEMPLATE/` — see
`docs/public-readiness.md`), including the simulated date/time, a
shareable link if you have one, and a screenshot if helpful. The full
process — including how corrections to underlying place data are
handled — is in `docs/community-corrections.md`.

## Pull request process

1. Branch from `main`; keep the change focused (one topic per PR).
2. Bump `?v=` if you touched versioned assets (see above).
3. Run the tests; note honestly in the PR what passed, what timed out,
   and what you could not check (for example, no real-browser visual
   check).
4. Use the template in `docs/templates/pull-request.md`. Link the issue it fixes,
   if any.
5. Do not merge your own PR without review unless you are the
   repository owner; data-regeneration PRs in particular need a second
   pair of eyes on the manifest diff.
6. After merge, the site redeploys automatically from `main`
   (Cloudflare Pages). Check the live site once it is up.

## Code style

- Vanilla ES modules, no framework, no build step. Match the style of
  the file you are editing: two-space indentation, double quotes,
  semicolons, descriptive names.
- Comments explain *why*, especially where a modelling choice trades
  realism against performance or where a number comes from a specific
  publication (cite it).
- Interface text is Hong Kong Cantonese (zh-HK) first, with zh-CN and
  English via the language switch; documentation and code comments are
  in English. Hong Kong place names keep their official Chinese names
  alongside romanisation where available.
- Respect the existing accessibility behaviour: reduced-motion
  support, keyboard/screen-reader labels, ≥44px touch targets on
  coarse pointers, and the phone/iPad layouts.
- No external resources in `embed.html`; keep the embed card
  self-contained.
- Never commit secrets, API keys or personal data (including email
  addresses). Live feeds used by the site are public, keyless
  endpoints. New external origins must be added to the CSP in
  `_headers` in the same PR; `tests/validate-security.mjs` enforces
  this. No analytics or trackers, ever.

## Licence and attribution

The code is currently all-rights-reserved (see `LICENSE`); the owner
may switch it to an open-source licence such as MIT later. By
contributing you agree your contribution is released under the same
terms as the project, including any future licence switch by the
owner. Data contributions must be compatible with the
licences in `docs/data-licences.md` — in particular, OpenStreetMap
data is ODbL and government data carries DATA.GOV.HK attribution
requirements. If you are unsure whether a source may be reused, ask in
an issue before building on it.
