# Pull request template

> **Maintainer note:** this file is the canonical pull request
> template. When repository permissions allow writing to `.github/`,
> copy the fenced block below to `.github/pull_request_template.md`.
> Until then, authors copy the fields into the PR description by hand.
> See `CONTRIBUTING.md` for the full process.

```markdown
## Summary

<!-- What does this change, and why? One focused topic per PR. -->

## Linked issue

<!-- Fixes #123, or "none". For mismatch fixes, link the issue that
carries the captured seed/time so reviewers can replay the case. -->

## Type of change

<!-- Delete the ones that do not apply:
- Bug fix (position/label mismatch, geometry, routing)
- Data regeneration (pipeline output + manifest)
- New feature
- Interface / language / accessibility
- Documentation only
- Performance
-->

## Honesty check

- [ ] Simulated values are labelled as simulated (with date for
      snapshots); no modelled estimate is presented as a measured count.
- [ ] No new statistic is invented: every figure cites its publication,
      or is explicitly labelled an estimate with its basis.
- [ ] Nothing implies a real person is tracked; vehicles still show
      aggregate data only.
- [ ] New dataset/provider? `docs/data-licences.md` updated and a
      `data/*-manifest.json` added/updated in this PR.

## Simulation invariants

- [ ] Position and label agree (place occupants inside the footprint,
      on land; "on the MTR" aboard a train on rail geometry).
- [ ] All transport follows actual route geometry — no straight-line
      point-to-point movement introduced.
- [ ] Pedestrians stay off carriageways/expressways/tunnels/railways;
      tunnel traffic stays hidden.
- [ ] Vehicle loads respect capacity as a hard cap.
- [ ] Activity categories remain exactly 15.
- [ ] Mismatch fix? A named regression case was added to the tests.

## Cache version

- [ ] `?v=` bumped everywhere (index.html, js fetch/import URLs,
      service worker) — or this PR touches no versioned assets.
      New value: `?v=________`

## Tests run

<!-- Be honest: what passed, what timed out, what you could not check.
Example:
- node --check on js/engine.js — pass
- node tests/validate-geometry.mjs — pass
- node tests/validate-layout.mjs — pass
- node tests/validate-invariants.mjs — timed out at 240s locally,
  no assertion failure; needs CI
- Real-browser visual check — not done (no browser available)
-->

- [ ] `node --check` on every touched JS file
- [ ] `node tests/validate-geometry.mjs`
- [ ] `node tests/validate-layout.mjs`
- [ ] `node tests/validate-placement.mjs` (if data/placement touched)
- [ ] `node tests/validate-invariants.mjs` (or timeout noted above)
- [ ] JSON files touched still parse (e.g. `api/*.json`)

## Screenshots / preview

<!-- For interface changes: phone, iPad and desktop widths if you can.
Note the Cloudflare Pages preview URL if one was generated. -->

## Notes for reviewers

<!-- Trade-offs, known limitations, follow-ups deliberately left out. -->
```
