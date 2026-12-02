// "在涨" rising list: rank climb + rating velocity, minus big incumbents. Pure logic, no I/O.

/** Publishers whose apps an indie team can't learn much from (matched case-insensitively, as a substring). */
export const BIG_PUBLISHERS = [
  'Google', 'Meta Platforms', 'WhatsApp', 'Instagram', 'Facebook', 'Apple', 'Microsoft', 'Amazon', 'Netflix', 'Disney',
  'ByteDance', 'TikTok', 'Tencent', 'Alibaba', 'Spotify', 'Uber', 'Snap, Inc', 'X Corp', 'OpenAI', 'Anthropic',
  'PayPal', 'Walmart', 'Temu', 'Whaleco', 'SHEIN', 'Roblox', 'Supercell', 'King', 'Electronic Arts', 'Activision',
  'Epic Games', 'Take-Two', 'Zynga', 'Playrix', 'Dream Games', 'Scopely', 'MiHoYo', 'COGNOSPHERE', 'NetEase',
  'Warner Bros', 'Paramount', 'Peacock', 'Hulu', 'YouTube', 'LinkedIn', 'Pinterest', 'Reddit', 'Discord', 'Telegram',
  'DoorDash', 'Instacart', 'Airbnb', 'Booking.com', 'Expedia', 'Duolingo', 'Capital One', 'Chase', 'Bank of America',
  'Nintendo', 'Niantic', 'Square Enix', 'BANDAI', 'Sony', 'Ubisoft', 'Moon Active', 'Playtika', 'Wells Fargo', 'Coinbase', 'Robinhood', 'Block, Inc', 'Cash App', 'Venmo', 'McDonald', 'Starbucks', 'Samsung',
];

export const INCUMBENT_RULES = {
  maxRatings: 100_000, // more ratings than this = an incumbent, whoever made it
  oldYears: 4, // older than this ...
  oldMaxRatings: 20_000, // ... and with this many ratings = an incumbent
};

/** True when the app is a big incumbent: a big publisher, a huge rating count, or old and well established. */
export function isIncumbent(app, { now = Date.now(), rules = INCUMBENT_RULES, publishers = BIG_PUBLISHERS } = {}) {
  const artist = (app.artist || '').toLowerCase();
  if (artist && publishers.some((p) => artist.includes(p.toLowerCase()))) return true;
  const count = Number(app.ratingCount || 0);
  if (count >= rules.maxRatings) return true;
  const released = app.released ? Date.parse(app.released) : NaN;
  if (Number.isFinite(released) && now - released > rules.oldYears * 365.25 * 86_400_000 && count >= rules.oldMaxRatings) return true;
  return false;
}

/**
 * Climb points for one chart. prevRank null/undefined = not on the chart before (treated as rank 201).
 * log2(prev / now) × 10: going 80 → 40 or 20 → 10 both score 10. A fall scores 0.
 */
export function climbPoints(rank, prevRank) {
  if (!rank) return 0;
  const before = prevRank || 201;
  return Math.max(0, Math.log2(before / rank) * 10);
}

/** Velocity points: 20 × log10(1 + new ratings per day), so 9/day = 20 and 99/day = 40. */
export function velocityPoints(perDay) {
  return perDay > 0 ? 20 * Math.log10(1 + perDay) : 0;
}

/**
 * Builds the rising list.
 * apps: [{id, name, artist, ratingCount, released, ranks: {free?, paid?, grossing?}, prevRanks: {...}, ratingsPerDay?}]
 * Returns apps with {score, climb, velocity, incumbent, bestClimb} sorted by score; incumbents dropped unless includeIncumbents.
 */
export function risingList(apps, { includeIncumbents = false, limit = 50, now = Date.now(), minScore = 1 } = {}) {
  const out = [];
  for (const a of apps) {
    let climb = 0;
    let bestClimb = null;
    for (const chart of Object.keys(a.ranks || {})) {
      const r = a.ranks[chart];
      const p = a.prevRanks?.[chart] ?? null;
      const pts = climbPoints(r, p);
      climb += pts;
      if (pts > 0 && (!bestClimb || pts > bestClimb.points)) bestClimb = { chart, from: p, to: r, points: pts };
    }
    const velocity = velocityPoints(a.ratingsPerDay);
    const incumbent = isIncumbent(a, { now });
    const score = Math.round((climb + velocity) * 10) / 10;
    if (score < minScore) continue;
    if (incumbent && !includeIncumbents) continue;
    out.push({ ...a, score, climb: Math.round(climb * 10) / 10, velocity: Math.round(velocity * 10) / 10, incumbent, bestClimb });
  }
  return out.sort((x, y) => y.score - x.score || String(x.name).localeCompare(String(y.name))).slice(0, limit);
}

/**
 * Sentiment gap: a high chart rank with unhappy users is an opening.
 * (5 − rating) × (101 − rank), only for rank ≤ 100, rating < 4.0 and at least 50 ratings.
 */
export function sentimentGap({ rank, rating, ratingCount }) {
  if (!rank || rank > 100 || rating == null || rating >= 4 || (ratingCount || 0) < 50) return 0;
  return Math.round((5 - rating) * (101 - rank) * 10) / 10;
}
