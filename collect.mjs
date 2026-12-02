#!/usr/bin/env node
// Daily collection for the static site (run once a day, e.g. from cron or a GitHub Action):
//   node collect.mjs
// 1. Snapshots the free/paid/grossing charts (Apple's public iTunes RSS) for COUNTRIES × GENRES.
// 2. Snapshots userRatingCount (iTunes Lookup) for every tracked app: chart apps + watchlist + teardown apps.
// 3. Refreshes the newest reviews (customer-review RSS) of teardown apps once a week.
// Env: DB_PATH (default rankeye.db), COUNTRIES (default "us"), GENRES (default "0").
import { readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHARTS } from './lib/core.mjs';
import { openStore } from './lib/store.mjs';
import { createCollector } from './lib/collector.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url));

export function teardownIds(dir = join(ROOT, 'teardowns')) {
  try {
    return readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).map((f) => f.replace('.json', ''));
  } catch {
    return [];
  }
}

/** Runs one daily collection. Returns a summary. */
export async function collectDaily({ store, collector, countries = ['us'], genres = [0], teardowns = teardownIds(), log = console.log }) {
  const summary = { charts: 0, rated: 0 };
  for (const country of countries) {
    const ids = new Set(country === 'us' ? teardowns : []);
    for (const chart of Object.keys(CHARTS)) for (const genre of genres) {
      try {
        const apps = await collector.fetchChart(country, chart, genre);
        apps.forEach((a) => ids.add(a.id));
        summary.charts++;
      } catch (e) {
        log(`chart ${country}:${chart}:${genre} failed: ${e.message}`);
      }
    }
    for (const w of store.watchList()) if (w.country === country) ids.add(w.id);
    summary.rated += await collector.snapshotRatings([...ids], country);
    if (country === 'us' && teardowns.length) summary.reviews = await collector.refreshReviews(teardowns, country);
  }
  store.prune();
  return summary;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const store = openStore(process.env.DB_PATH || join(ROOT, 'rankeye.db'));
  const collector = createCollector(store, { log: console.log });
  const countries = (process.env.COUNTRIES || 'us').split(',').map((s) => s.trim()).filter(Boolean);
  const genres = (process.env.GENRES || '0').split(',').map(Number);
  const s = await collectDaily({ store, collector, countries, genres });
  store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  store.db.close();
  console.log(`done: ${s.charts} charts, ${s.rated} rating snapshots, ${s.reviews || 0} review pages`);
}
