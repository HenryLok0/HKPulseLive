# Visual regression in CI

Logic tests cannot see a missing 3D ground or a vanished top bar.
The screenshots CI job therefore also runs
`scripts/visual-regression.mjs`, which captures four fixed scenes
(fixed seed, simulated time and view) and checks them two ways:

| Scene | Viewport | Catches |
| --- | --- | --- |
| `desktop-territory` | 1440×900, whole Hong Kong | blank map, missing top actions |
| `phone-territory` | 390×844, whole Hong Kong | phone top bar / thumb bar breakage |
| `desktop-3d-street` | 1440×900, following a citizen in 3D | missing 3D ground, blank 3D canvas |
| `desktop-citizen-card` | 1440×900, citizen selected | empty/broken citizen card |

1. **DOM assertions** (always active): search button, settings
   button and GitHub link visible in the viewport; 3D canvas
   present at real size in the 3D scene; citizen card visible with
   content in the card scene.
2. **Baseline signature comparison**: each capture is reduced to a
   coarse 48-column grid of mean cell colours and compared with
   `tests/visual-baselines.json`. The threshold is deliberately
   loose (fail when over 22% of cells change a lot, or over 35% of
   the top strip), so live weather text, citizen movement and tile
   noise do not flake, while a missing ground or top bar does fail.

The job runs only when UI files change on a pull request
(`index.html`, `embed.html`, `css/**`, `js/**`, `assets/**`,
`manifest.json`, `sw.js`, the screenshot/visual scripts, the
baseline, or the CI workflow), plus nightly and manual runs. The
single required `checks` gate includes it when it runs; docs-only
PRs skip it legitimately.

## Why a text signature, not baseline PNGs

Baseline PNGs are binary. This repo's contribution path (GitHub App
snapshot pushes) only carries UTF-8 text, so PNG baselines cannot be
committed through it. The signature JSON is text: small, diffable in
review, and sufficient at this threshold. The actual PNG captures
are uploaded as the `qa-screenshots` CI artifact (7-day retention)
for human review.

## Updating the baseline (manual, never automatic)

CI never overwrites the baseline and the workflow stays read-only.
When a visual change is intentional:

1. Run the CI workflow manually (Actions → CI → Run workflow) with
   `update_visual_baselines` ticked, on the branch with the change.
2. Download the `qa-screenshots` artifact and **look at**
   `visual-*.png`. Confirm the new look is intended.
3. Commit the artifact's `visual-baselines.json` as
   `tests/visual-baselines.json` in the same PR as the visual
   change.

Locally the same flow is:

```sh
npm i --no-save puppeteer-core   # plus Chrome/Chromium
node scripts/visual-regression.mjs --update   # writes baseline + PNGs
node scripts/visual-regression.mjs            # compare mode
node scripts/visual-regression.mjs --self-test
```

Until the first baseline is committed, compare mode says so in the
log and only the DOM assertions gate — a missing baseline (or a
scene missing from it) is never itself a failure, so the first
gated run passes as long as the app renders. `--update` refuses to
write a baseline when any capture or DOM assertion failed, so a
broken render cannot be recorded as the reference. Generate the
first baseline from `main` after the 3D-ground fix (PR #61) is
merged, so the baseline records the correct ground, not the bug.

Capture robustness notes: headless Chrome runs WebGL through
SwiftShader software rendering (no GPU in CI), readiness is polled
from the DOM assertions rather than `networkidle` (live
ETA/weather polling never goes idle), and first-visit overlays
(onboarding, tour, changelog) are preset as already seen so they
cannot cover the UI under test.

## Activation

The canonical workflow lives in `docs/workflows/ci.yml` because the
GitHub App cannot write `.github/workflows/`. After merging, the
owner copies it over `.github/workflows/ci.yml` (same step as
previous workflow updates) for the gated visual job to take effect.
