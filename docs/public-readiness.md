# Public-readiness checklist (maintainer)

Everything in the repository is prepared; the steps below need the
repository owner because they change GitHub/Cloudflare/search-engine
settings. The repository stays **private** until the owner makes it
public — no automation should change visibility, rewrite history or
merge pull requests on the owner's behalf.

## 1. Make the repository public (owner only)

GitHub → repository → Settings → General → Danger Zone →
"Change repository visibility" → Public. Before flipping, re-check
that no personal email or secret is in current files (the security
test suite scans for this), and decide separately whether old Git
history needs rewriting — that is a deliberate, disruptive choice,
not a default.

Note: the website's GitHub icon links to the repository root. While
the repository is private that link returns 404 for public visitors;
it starts working the moment the repository is public.

## 2. Description and topics (paste into GitHub)

Description:

> A live miniature Hong Kong: 10,000 simulated citizens and real
> transport, driven by Hong Kong open data. Simulated, not tracked.

Website: `https://hkpulselive.henrylok.me/`

Topics:

```text
hong-kong, open-data, simulation, city-simulation, data-visualization,
leaflet, maplibre, pwa, public-transport, census, cantonese, javascript
```

## 3. Move workflows and templates into `.github/` (owner only)

The GitHub App used for automated changes cannot write to
`.github/workflows/` (403), so canonical copies live in `docs/`:

```bash
mkdir -p .github/workflows .github/ISSUE_TEMPLATE
cp docs/workflows/ci.yml .github/workflows/ci.yml
cp docs/workflows/data-update.yml .github/workflows/data-update.yml
cp docs/templates/data-error.md .github/ISSUE_TEMPLATE/data-error.md
cp docs/templates/bug-report.md .github/ISSUE_TEMPLATE/bug-report.md
cp docs/templates/feature-suggestion.md .github/ISSUE_TEMPLATE/feature-suggestion.md
cp docs/templates/pull-request.md .github/pull_request_template.md
git add .github && git commit -m "Enable workflows and templates" && git push
```

Then in Settings → Actions → General: allow actions, and set
workflow permissions to read-only by default (the weekly data
workflow declares its own write permissions in-file). Add branch
protection on `main` requiring the CI checks before merge.

## 4. Social preview image

The repository ships `assets/og-cover.svg` (1200×630) and the OG /
Twitter meta tags point at it. Some platforms prefer a raster PNG;
binary files are not committed through automation, so generate and
commit the PNG from a normal checkout if wanted:

```bash
python3 scripts/make-og-image.py   # writes assets/og-cover.png + icons
git add assets/og-cover.png assets/icon-*.png
git commit -m "Add raster social preview and PWA icons" && git push
```

Only after the PNG is actually in the repository should the
`og:image` / `twitter:image` meta tags in `index.html` switch from
`.svg` to `.png` (and `og:image:type` to `image/png`). GitHub's own
social preview (Settings → General → Social preview) can upload the
same PNG.

## 5. Tag v1.0

Release notes are prepared in `docs/release-v1.0.md`. After the
public-readiness PR is merged and deployed:

```bash
git checkout main && git pull
node scripts/data-checksums.mjs        # refresh data snapshot manifest
git tag -a v1.0 -m "HKPulseLive v1.0"
git push origin v1.0
```

Then GitHub → Releases → "Draft a new release" → choose tag `v1.0`,
paste the notes from `docs/release-v1.0.md`, publish.

## 6. Search engines (owner verifies ownership)

`robots.txt` allows all crawlers and points at
`https://hkpulselive.henrylok.me/sitemap.xml`; `sitemap.xml` lists
the home page and embed page; `index.html` carries the canonical URL
`https://hkpulselive.henrylok.me/`. To submit:

- **Google Search Console** (<https://search.google.com/search-console>):
  add a URL-prefix property for `https://hkpulselive.henrylok.me/`,
  verify ownership (HTML file upload to the site root, or a DNS TXT
  record on the domain), then Sitemaps → submit `sitemap.xml`.
- **Bing Webmaster Tools** (<https://www.bing.com/webmasters>):
  add the site (it can import the Search Console property), verify,
  then submit the same sitemap.

Verification proves ownership to the search engine, so only the
owner can do it. No analytics or trackers are added for SEO.

## 7. Owner-only settings, in order

Do these **before** making the repository public, in this order:

1. **Email privacy** — GitHub (top-right avatar) → Settings →
   Emails: tick "Keep my email addresses private" and "Block
   command line pushes that expose my email". This affects future
   commits only; old commit author metadata does not change.
2. **Actions permissions** — repository → Settings → Actions →
   General: under "Workflow permissions" choose "Read repository
   contents and packages permissions" (the weekly data workflow
   declares its own write permissions in-file). Under "Fork pull
   request workflows" require approval for first-time contributors.
3. **Branch protection** — repository → Settings → Branches →
   "Add branch protection rule" (or Rules → Rulesets → New branch
   ruleset): branch name pattern `main`; require a pull request
   before merging; require status checks to pass and select the CI
   `checks` job (add `invariants` if desired); block force pushes;
   do not allow bypassing for administrators unless wanted.
4. **Description, topics, website** — repository home page → gear
   icon beside "About": paste the description, website and topics
   from section 2 above.
5. **Make public** — section 1 above. Immediately after: open the
   repository in a private/incognito window, confirm the README,
   licence and GitHub icon link work logged-out, and check the
   Actions tab shows CI running on `main`.
6. **Tag and release v1.0** — section 5 above (Releases → "Draft a
   new release" → "Choose a tag" → type `v1.0` → "Create new tag
   on publish", target `main`, paste `docs/release-v1.0.md`).
7. **Social preview** — repository → Settings → General → Social
   preview → upload `assets/og-cover.png` (generate it first per
   section 4 if it is not in the repository).
8. **Search engines** — section 6 above.
9. **Cloudflare** — Cloudflare dashboard → Workers & Pages →
   the HKPulseLive project → Settings → Builds: confirm production
   branch is `main`; Security → WAF: review rate-limiting rules;
   open the live site and confirm `_headers` security headers are
   present in the response.
10. **Real-device test** — `docs/operations.md` manual checklist on
    a real iPhone/iPad/Android: load time, pan/zoom smoothness,
    tap targets, orientation, ten minutes of use for heat.

Licence: `LICENSE` currently reserves code rights while listing
data licences separately (owner decision 2026-12-24: keep as is for
now). Switching the code to MIT later is a one-file change if reuse
by others is wanted. Git history is likewise left untouched by
owner decision; the old history still contains a personal email
address from before PR #9 removed it from current files, so making
the repository public exposes that address to anyone who clones and
greps the history.
