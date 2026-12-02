// Download and revenue estimates (pure math, no I/O). Every number here is an assumption,
// documented in docs/estimates.md; the site always shows the results as a range labelled 估算/estimate.

/**
 * Downloads per new rating. Only a small share of people who download an iOS app ever rate it.
 * We assume 1 rating per 40–150 downloads (mid 80). This is an uncalibrated prior: see docs/estimates.md.
 */
export const DOWNLOADS_PER_RATING = { low: 40, mid: 80, high: 150 };

/**
 * US top-grossing (all apps, iPhone) daily gross revenue ≈ A × rank^-b (a power law, the shape used by
 * Garg & Telang 2013 for rank → demand). low/high bracket the plausible curve; revenue is before Apple's cut.
 */
export const GROSSING_CURVE = {
  low: { a: 800_000, b: 1.0 },
  mid: { a: 1_400_000, b: 0.92 },
  high: { a: 2_500_000, b: 0.85 },
};

/** Rough size of each store's grossing chart relative to the US (1.0). Unknown countries return null. */
export const COUNTRY_REVENUE_SCALE = {
  us: 1, cn: 0.85, jp: 0.6, kr: 0.25, gb: 0.15, de: 0.15, au: 0.08, ca: 0.08, fr: 0.08, tw: 0.06,
  hk: 0.04, it: 0.04, es: 0.03, br: 0.03, sg: 0.02, sa: 0.03, ae: 0.02, mx: 0.02, ru: 0.02, tr: 0.01,
  in: 0.01, id: 0.01, my: 0.01, th: 0.01, vn: 0.005, ph: 0.005,
};

const DAY = 86_400_000;

/**
 * New ratings per day from a series of daily snapshots [{t (ms), count}], oldest first or any order.
 * Uses the newest point and the oldest point within `windowDays` of it. Returns null when there are
 * fewer than two points, less than 0.5 day between them, or the count went down (a rating reset).
 */
export function ratingVelocity(series, { windowDays = 30 } = {}) {
  const pts = (series || []).filter((p) => Number.isFinite(p?.count) && Number.isFinite(p?.t)).sort((a, b) => a.t - b.t);
  if (pts.length < 2) return null;
  const last = pts[pts.length - 1];
  const first = pts.find((p) => last.t - p.t <= windowDays * DAY);
  const days = (last.t - first.t) / DAY;
  if (!first || days < 0.5) return null;
  const delta = last.count - first.count;
  if (delta < 0) return null;
  return { perDay: delta / days, delta, days, from: first.count, to: last.count };
}

/** Monthly downloads range from new ratings per day. */
export function downloadsPerMonth(ratingsPerDay, k = DOWNLOADS_PER_RATING) {
  if (!Number.isFinite(ratingsPerDay) || ratingsPerDay < 0) return null;
  const m = ratingsPerDay * 30;
  return { low: Math.round(m * k.low), mid: Math.round(m * k.mid), high: Math.round(m * k.high) };
}

/** Monthly gross revenue range (USD) from a top-grossing rank in a country. */
export function revenuePerMonth(rank, country = 'us', curve = GROSSING_CURVE) {
  const scale = COUNTRY_REVENUE_SCALE[country];
  if (!Number.isInteger(rank) || rank < 1 || rank > 200 || scale == null) return null;
  const day = (c) => c.a * rank ** -c.b * scale;
  return { low: Math.round(day(curve.low) * 30), mid: Math.round(day(curve.mid) * 30), high: Math.round(day(curve.high) * 30) };
}

/** Short number: 1234 → "1.2k", 3_400_000 → "3.4M". Two significant figures. */
export function shortNumber(n) {
  if (n == null || !Number.isFinite(n)) return '–';
  const abs = Math.abs(n);
  const units = [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']];
  for (const [v, u] of units) if (abs >= v) return `${trim(n / v)}${u}`;
  return String(Math.round(n));
}
const trim = (x) => (Math.abs(x) >= 10 ? String(Math.round(x)) : String(Number(x.toFixed(1))));

/** Range text, e.g. "4k–15k" or "$240k–$1.5M". */
export function formatRange(r, { money = false } = {}) {
  if (!r) return '–';
  const f = (v) => `${money ? '$' : ''}${shortNumber(v)}`;
  return r.low === r.high ? f(r.low) : `${f(r.low)}–${f(r.high)}`;
}
