# 榜眼 Bangyan

What's worth building on the App Store: a static site with US top charts, **download and revenue estimates** (ranges, always labelled 估算/estimate), a 「在涨」 **rising list** that hides big incumbents, and **teardowns** of individual apps (who it's for, what it replaced, how users arrive, how it charges, what reviews say, competitors, whether a small team can build it). Chinese first, English under `/en/`.

Live: https://bestappsclub.github.io/bangyan/

Zero dependencies: Node ≥ 22.5 with the built-in `node:sqlite`.

```
node collect.mjs     # charts (iTunes RSS) + daily rating counts (iTunes Lookup) + weekly review RSS
node build.mjs       # static site → dist/ (relative links only)
node daily.mjs       # drafts/<date>-x.md: today's top riser as a zh + en X post (never posts)
npm test             # offline, fake Apple feeds
node server.mjs      # optional live chart tracker at http://localhost:8899
```

## How the numbers are made
All from Apple's public endpoints. Method and coefficients: [docs/estimates.md](docs/estimates.md) (also on the site's 估算方法 page).
- Downloads/month ≈ new ratings per day × 30 × K (K = 40–150, not yet calibrated).
- Revenue/month ≈ A × top-grossing rank^−b, a power law with low/mid/high curves; gross before Apple's cut.
- Rising = log rank climb + rating velocity, comparing with ~7 days earlier; incumbents (big publishers, ≥100k ratings, or old and established) are hidden by default.

## Teardowns
One JSON per app in `teardowns/<appId>.json`. Fields that weren't found say 「待补」; unchecked teardowns are labelled as such. Ad evidence is entered by hand only (no ad-library or TikTok scraping). The schema is in `lib/teardown.mjs` (`SCHEMA`, `validateTeardown`).

## Daily job
`.github/workflows/daily.yml` runs at 01:00 UTC and on manual dispatch: restore `rankeye.db` from the orphan `data` branch → `npm test` → collect → build → X draft → force-push the database back to `data` as a single commit (so the repo doesn't grow) → deploy `dist/` to GitHub Pages. Drafts are kept as a 30-day run artifact and are not part of the site. `actions/cache` isn't used for the history because it's evicted after 7 idle days.

## Privacy
`test/privacy.test.mjs` fails the build if the site or the repo content contains emails, phone numbers, local file paths, account or record ids, or tokens.

## Preview before history exists
`node tools/sample-db.mjs --from rankeye.db --out /tmp/sample.db && DB_PATH=/tmp/sample.db SAMPLE=1 OUT_DIR=/tmp/site node build.mjs` adds simulated history; every page then carries a "sample data" banner.
