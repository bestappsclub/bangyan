#!/usr/bin/env node
// Makes a preview database: a copy of a real one plus SIMULATED history (rank snapshots 1 and 7 days
// earlier, rating counts 7 days earlier), so the rising list and estimates have something to show
// before two real days of data exist. Build with SAMPLE=1 so every page says it's sample data.
//   node tools/sample-db.mjs --from rankeye.db --out /tmp/sample.db
import { copyFileSync, rmSync } from 'node:fs';
import { CHARTS } from '../lib/core.mjs';
import { openStore } from '../lib/store.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };

/** Deterministic pseudo-random in [0, 1) from a string. */
export function rand(seed) {
  let h = 2166136261;
  for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}

/** Adds simulated history before the latest snapshots of `country`. */
export function addSampleHistory(store, country = 'us', now = Date.now()) {
  for (const chart of Object.keys(CHARTS)) {
    const snap = store.latestSnapshot(country, chart, 0);
    if (!snap) continue;
    const apps = store.chartApps(snap.id);
    for (const daysAgo of [7, 1]) {
      const shifted = apps.map((a) => {
        const r = rand(`${a.id}:${chart}`);
        // A few apps climbed a lot (they were far down or off the chart), most moved a little.
        const before = r < 0.12 ? a.rank + Math.round(30 + r * 900) : a.rank + Math.round((rand(`${a.id}:${daysAgo}`) - 0.5) * 10);
        return { ...a, released: null, sort: before * (daysAgo === 1 ? 0.5 : 1) + a.rank * (daysAgo === 1 ? 0.5 : 0) };
      }).filter((a) => a.sort <= 200).sort((x, y) => x.sort - y.sort).map((a, i) => ({ ...a, rank: i + 1 }));
      store.saveSnapshot(country, chart, 0, shifted, snap.taken_at - daysAgo * 86_400_000);
    }
  }
  const rows = store.db.prepare('SELECT app_id, rating_count, rating, taken_at FROM rating_snapshots WHERE country = ?').all(country);
  for (const r of rows) {
    const growth = rand(`g:${r.app_id}`) < 0.15 ? 0.05 + rand(`h:${r.app_id}`) * 0.25 : rand(`h:${r.app_id}`) * 0.02;
    store.saveRatingSnapshot(r.app_id, country, Math.round(r.rating_count / (1 + growth)), r.rating, r.taken_at - 7 * 86_400_000);
  }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const from = arg('--from', 'rankeye.db');
  const out = arg('--out', 'sample.db');
  for (const s of ['', '-wal', '-shm']) rmSync(out + s, { force: true });
  const src = openStore(from);
  src.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  src.db.close();
  copyFileSync(from, out);
  const store = openStore(out);
  addSampleHistory(store);
  console.log(`sample database with simulated history: ${out}`);
}
