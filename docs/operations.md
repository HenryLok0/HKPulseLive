# Operations: backup, device testing, public readiness

## Backup and restore

- **Code**: the Git repository is the backup. Tag each release
  (`git tag -a v1.0 -m "HKPulseLive v1.0" && git push origin v1.0`)
  and publish release notes from `docs/release-v1.0.md`. Restore by
  checking out the tag and redeploying the static files.
- **Data**: `docs/data-checksums.json` records SHA-256 checksums of
  every shipped `data/` file. Regenerate after each data update
  (`node scripts/data-checksums.mjs`), verify a restore with
  `node scripts/data-checksums.mjs --verify`, and regenerate data
  from sources with `node scripts/update-data.mjs` if needed.
- **Changelog discipline**: bumping `APP_VERSION` requires a
  changelog entry and a consistent `?v=` everywhere;
  `tests/validate-reliability.mjs` enforces both.

## Manual real-device checklist (owner)

Automated layout/perf tests are structural proxies. Before calling
mobile performance verified, run on physical devices:

| Device | Browser | Checks |
| --- | --- | --- |
| iPhone (recent) | Safari | load time, pan/zoom smoothness, tap citizen/vehicle, follow + 3D, install to home screen, offline reopen |
| iPhone (older/low-end) | Safari | low-end mode, 6,000 tier, sustained 10 min: FPS feel, heat, battery drain |
| Android phone | Chrome | same as iPhone, plus install prompt |
| iPad portrait + landscape | Safari | split-screen, rotation with card open, touch targets |
| Desktop | Chrome/Firefox | keyboard navigation, focus visibility, large text |

Pass criteria: no horizontal scrolling; tap feedback immediate;
cards open without covering map controls; sustained panning stays
smooth without the device getting hot; onboarding shows once;
error log stays empty during normal use; share card downloads;
GitHub icon opens the repository (after it is made public).
Record device, OS, browser, tier and any jank/heat observations in
the PR or release notes. **Real-device FPS/thermal is unverified
until this is done.**

## Public readiness

Repository description/topics to paste, workflow/template move
commands, social-preview PNG generation, v1.0 tagging and
Google Search Console / Bing submission steps are collected in
`docs/public-readiness.md`. Making the repository public, moving
files into `.github/`, tagging and search-engine verification are
owner-only actions.
