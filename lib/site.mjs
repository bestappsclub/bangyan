// View models for the static site and the daily draft: store + teardowns → plain data. No HTML here.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHARTS, withChanges } from './core.mjs';
import { ratingVelocity, downloadsPerMonth, revenuePerMonth } from './estimate.mjs';
import { risingList, sentimentGap, isIncumbent } from './rising.mjs';
import { summarizeReviews } from './reviews.mjs';
import { validateTeardown } from './teardown.mjs';

const DAY = 86_400_000;

/** Reads teardowns/<id>.json (skipping schema.json and invalid files, which are reported). */
export function loadTeardowns(dir) {
  const out = [];
  const errors = [];
  let files = [];
  try { files = readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)); } catch { /* no folder yet */ }
  for (const f of files) {
    try {
      const t = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      const errs = validateTeardown(t);
      if (errs.length) errors.push(`${f}: ${errs.join('; ')}`);
      else out.push(t);
    } catch (e) {
      errors.push(`${f}: ${e.message}`);
    }
  }
  return { teardowns: out.sort((a, b) => a.name.localeCompare(b.name)), errors };
}

/** Estimates for one app from its rating history (and grossing rank, if any). */
export function appEstimates(store, appId, country, grossingRank = null) {
  const v = ratingVelocity(store.ratingSeries(appId, country, 45));
  return {
    ratingsPerDay: v ? Math.round(v.perDay * 10) / 10 : null,
    ratingDays: v ? Math.round(v.days * 10) / 10 : 0,
    downloads: v ? downloadsPerMonth(v.perDay) : null,
    revenue: grossingRank ? revenuePerMonth(grossingRank, country) : null,
  };
}

/** One chart with rank changes and estimates. null when there's no snapshot yet. */
export function chartView(store, country, chart, { limit = 100 } = {}) {
  const snap = store.latestSnapshot(country, chart, 0);
  if (!snap) return null;
  const prev = store.comparisonSnapshot(snap);
  const apps = withChanges(store.chartApps(snap.id), prev ? store.rankMap(prev.id) : null).slice(0, limit);
  return {
    country, chart, takenAt: snap.taken_at, comparedAt: prev?.taken_at || null,
    apps: apps.map((a) => ({ ...a, ...appEstimates(store, a.id, country, chart === 'grossing' ? a.rank : null) })),
  };
}

/** Rising list input: every app on today's charts with ranks, baseline ranks and rating velocity. */
export function risingView(store, country = 'us', { now = Date.now(), baselineDays = 7 } = {}) {
  const byId = new Map();
  let baselineAt = null;
  let latestAt = null;
  for (const chart of Object.keys(CHARTS)) {
    const snap = store.latestSnapshot(country, chart, 0);
    if (!snap) continue;
    latestAt = Math.max(latestAt || 0, snap.taken_at);
    const base = store.riseBaseline(snap, baselineDays);
    if (base) baselineAt = Math.min(baselineAt ?? Infinity, base.taken_at);
    const prev = base ? store.rankMap(base.id) : null;
    for (const a of store.chartApps(snap.id)) {
      const e = byId.get(a.id) || { ...store.app(a.id), ...a, ranks: {}, prevRanks: {} };
      e.ranks[chart] = a.rank;
      if (prev) e.prevRanks[chart] = prev.get(a.id) ?? null;
      byId.set(a.id, e);
    }
  }
  const apps = [...byId.values()].map((a) => {
    const est = appEstimates(store, a.id, country, a.ranks.grossing || null);
    const pick = ({ id, name, artist, icon, genre, url, rating, ratingCount, released, ranks, prevRanks }) =>
      ({ id, name, artist, icon, genre, url, rating, ratingCount: ratingCount ?? a.rating_count ?? null, released, ranks, prevRanks });
    return { ...pick(a), ...est };
  });
  const hasBaseline = baselineAt != null;
  // Without a baseline there's no climb to measure; rating velocity alone needs ≥ 2 daily snapshots.
  const list = hasBaseline || apps.some((a) => a.ratingsPerDay != null) ? risingList(apps, { includeIncumbents: true, limit: 200, now }) : [];
  const gaps = apps.map((a) => ({ ...a, gap: sentimentGap({ rank: a.ranks.free || a.ranks.grossing, rating: a.rating, ratingCount: a.ratingCount }) }))
    .filter((a) => a.gap > 0).sort((x, y) => y.gap - x.gap).slice(0, 15);
  return {
    country, latestAt, baselineAt, baselineDays: hasBaseline ? Math.round((latestAt - baselineAt) / DAY * 10) / 10 : 0,
    all: list, indie: list.filter((a) => !a.incumbent), gaps,
    incumbentCount: apps.filter((a) => isIncumbent(a, { now })).length,
  };
}

/** Teardown + live data (rating count, estimates, review summary). */
export function teardownView(store, t, country = 'us') {
  const app = store?.app(t.id) || null;
  const cached = store?.reviews(t.id, country) || null;
  return {
    ...t,
    live: app ? { rating: app.rating, ratingCount: app.rating_count, version: app.version, icon: app.icon, price: app.price, genre: app.genre } : null,
    estimates: store ? appEstimates(store, t.id, country) : null,
    reviewSummary: cached ? { ...summarizeReviews(cached.reviews), fetchedAt: cached.fetchedAt } : null,
  };
}
