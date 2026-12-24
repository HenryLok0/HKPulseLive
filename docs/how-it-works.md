# How it works: households, mobile performance, reliability, security

## Household naming and relations

Households are formed first (structure, ages, kinship links), then
names are assigned per household in `js/household.js`, following Hong
Kong naming practice:

- Children take the **father's surname** in the great majority of
  cases. Modelled probabilities (labelled estimates — no official
  surname-frequency or surname-choice table is published): both
  parents present 94% father / 4% mother / 2% double surname
  （父母雙姓）; mother only 85% absent father's / 12% mother's / 3%
  double; father only 97% father's / 3% double. Siblings share one
  surname choice, except rare half/step-sibling households (~0.5% of
  multi-child households).
- **Mothers keep their maiden surname** (Hong Kong women do not
  change surname on marriage), drawn independently from the weighted
  population distribution, so couples share a surname only at the
  population coincidence rate (~3%). Paternal grandparents
  （爺爺嫲嫲） share the father's family surname (grandmother keeps
  her own maiden surname); maternal grandparents （公公婆婆） carry
  the mother's family surname.
- **Domestic helpers** carry origin-country names (modelled origin
  shares: Philippines 56%, Indonesia 42%, other 2%), unrelated to
  the employer family. **Flatmates** are labelled 室友 (roommates),
  never family, with unrelated surnames.
- Surname frequencies are weighted to common Hong Kong surnames
  （陳李張黃何林梁吳劉鄭王…; 陳 ≈ 7–8%), not uniform. Given names
  are age-cohort aware; no duplicate given or full names inside a
  household.
- Composition is plausible: parents 18–45 years older than children,
  partners within 15 years, grandparents 40+ years older than
  grandchildren. Structures include nuclear, single-parent,
  grandparent-headed, three-generation, couple, elderly couple,
  parent + adult child, adult siblings, flatmates and single-person.
- Citizen cards show relations **relative to the selected citizen**
  （父親／母親／哥哥／姐姐／弟弟／妹妹／爺爺／嫲嫲／公公／婆婆／
  伴侶／室友／家務助理…), reciprocal by construction, in zh-HK,
  zh-CN and English. `tests/validate-households.mjs` asserts the
  rates and reciprocity.

## Mobile smoothness

- **Viewport culling + hard marker budgets** (`js/perf.js`): only
  citizens/vehicles in or near the viewport are considered; per-frame
  caps by zoom and device (phone: territory 900 citizens/700
  vehicles, district 1,400/900, street 1,800/700; desktop higher).
  Selected/followed/companion/household citizens always draw; the
  rest are ranked by represented-population weight with stable
  jitter, so thinning never breaks people/vehicle fairness.
  Territory zoom draws population-weighted density cells instead of
  individual markers.
- **Render resolution scaling**: canvas backing store caps
  devicePixelRatio at 2, stepping down (1.5 → 1.25 → 1; lower in
  low-end mode) under sustained load and recovering with hysteresis.
  DOM text/UI is never scaled, so it stays crisp.
- **Cheap effects**: pre-rendered glow and vehicle sprites, batched
  canvas state by colour, no per-frame gradient/shadow creation in
  hot paths; vehicle shape redundancy (rail/tram diamond, ferry
  triangle, road square, bus circle) so colour is never the only
  channel.
- **Simulation/render separation**: citizen movement is time-sliced
  across frames (priority citizens move every frame; total simulated
  movement is preserved), map redraws are coalesced through
  `requestAnimationFrame`, touch handlers are passive, taps give
  immediate visual feedback and card content fills on the next frame.
  Panel numbers refresh at reduced frequency; panels animate with
  transforms, not layout.
- **Adaptive quality**: an FPS monitor degrades marker budget, glow/
  heat detail and resolution after sustained low FPS and recovers
  after sustained headroom, with cooldowns against oscillation. A
  manual citizen-count tier is always respected; low-end mode starts
  degraded and forces the 6,000 tier only when the tier is automatic.
- **Measurement**: `node scripts/bench-frame.mjs` reports tick and
  marker-selection frame-time distributions at 6k/10k/20k tiers on a
  phone-sized viewport, markers before/after at three zooms, and a
  sustained-run drift/heap proxy. It is a **Node simulation — no
  canvas paint, no GPU, no real phone** — so real iPhone/Android FPS
  and thermals remain unverified until the manual checklist below is
  run on physical devices.

## Reliability, privacy and accessibility

- **Onboarding**: a 3-step first-use intro (tap a citizen, follow a
  vehicle, search), shown once, dismissible, replayable from the
  about panel; trilingual and keyboard accessible.
- **Installable PWA**: manifest with 192/512/maskable icons and
  screenshot, standalone display, offline shell verified by test;
  native install prompt where available, iOS Safari
  Share → Add to Home Screen instructions where it is not.
- **Error monitoring without tracking**: client errors are captured
  into a local-only log （錯誤紀錄 in the about panel) with a fixed
  field whitelist — error message (emails and URL queries stripped),
  top stack lines, coarse device class (phone/tablet/desktop + OS +
  browser family, never the full user-agent), app version, simulated
  time and path without query. **Not collected**: identity, cookies,
  storage contents, location, or anything else; **nothing is sent
  automatically** — the user can copy the log or open a prefilled
  GitHub issue draft and review it before submitting. No analytics,
  no trackers, no email.
- **Share cards**: citizen story card and city moment card (canvas
  PNG, download or Web Share sheet), carrying simulated date/time,
  the site URL and a "simulated, not tracked" label; no personal
  data.
- **Community corrections**: citizen/vehicle cards carry a
  「回報唔夾」 link that opens a prefilled GitHub issue draft
  (kind/name/ID, simulated time, app version) for the user to review
  before submitting. See `docs/community-corrections.md`.
- **Accessibility**: colour-blind-safe palette (checked under
  deuteranopia/protanopia/tritanopia simulation) with label/shape
  redundancy, large-text mode, keyboard navigation
  (`/` search, `Space` pause, `f` follow, `[`/`]` panels, `?` help,
  `Esc` close), visible focus, reduced-motion respect, ≥44px touch
  targets.
- **Weekly data auto-update**: `docs/workflows/data-update.yml`
  regenerates `data/` weekly and opens a PR for review (never pushes
  `main`, never auto-merges). The same pipeline runs locally:
  `node scripts/update-data.mjs --dry-run` lists steps and checks
  tools without writing; `--diff-summary` summarises `data/`
  checksums; a bare run executes the pipeline. Workflows and issue/
  PR templates live in `docs/` because the automation GitHub App
  cannot write `.github/`; exact one-time move commands are in
  `docs/public-readiness.md`.

## Security and licensing

- `_headers` (Cloudflare Pages) sets a Content-Security-Policy
  allowing exactly the origins the code loads from (unpkg for pinned
  Leaflet/MapLibre, Google Fonts, OSM/Esri/OpenFreeMap tiles,
  DATA.GOV.HK and transport/weather live APIs), plus
  `X-Content-Type-Options: nosniff`, `Referrer-Policy`,
  `Permissions-Policy` (camera/microphone/geolocation denied), and
  `frame-ancestors 'self'` for the app — `embed.html` is
  intentionally embeddable and carries its own minimal rule. Cache
  rules are preserved. `tests/validate-security.mjs` fails if code
  gains an origin the CSP does not allow.
- Leaflet 1.9.4 and MapLibre GL 4.7.1 load from unpkg with
  Subresource Integrity hashes and `crossorigin="anonymous"`.
- Google Fonts is retained for IBM Plex Sans / Noto Sans TC / Share
  Tech Mono: loading it contacts Google servers (the request carries
  the visitor IP and user-agent, as with any CDN). Self-hosting the
  font binaries are not committed to this repository; the privacy
  note also lives in `LICENSE`.
- GitHub Actions are pinned to commit SHAs with least-privilege
  permissions and no `pull_request_target`.
- `LICENSE`: code is all-rights-reserved unless otherwise stated
  (the owner can switch to MIT later if reuse is wanted); data
  licences are listed separately — OpenStreetMap ODbL share-alike
  for derived data, DATA.GOV.HK terms with department attribution,
  transport-operator attribution, Esri/OpenFreeMap attribution —
  plus third-party components (Leaflet BSD-2, MapLibre BSD-3, fonts
  OFL). The top-bar/about GitHub icon links to the repository root;
  while the repository is private that link 404s for public
  visitors, by design, until the owner makes it public.

