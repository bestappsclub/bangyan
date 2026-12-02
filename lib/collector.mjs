// Fetches Apple's public charts and app details into the store.
import { CHARTS, feedUrl, parseFeed } from './core.mjs';
import { reviewsUrl, parseReviewsFeed } from './reviews.mjs';

const UA = 'Rankeye/1.0 (app chart tracker)';

async function getJSON(url, fetchImpl = fetch) {
  const res = await fetchImpl(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

/** Maps an iTunes Lookup/Search result to our app fields. */
export function fromLookup(r) {
  return {
    id: String(r.trackId),
    name: r.trackName,
    artist: r.artistName,
    artistId: r.artistId ? String(r.artistId) : null,
    icon: r.artworkUrl512 || r.artworkUrl100 || '',
    genre: r.primaryGenreName || '',
    genreId: Number(r.primaryGenreId || 0),
    price: Number(r.price || 0),
    currency: r.currency || 'USD',
    url: r.trackViewUrl || '',
    released: r.releaseDate || null,
    version: r.version || null,
    rating: r.averageUserRating ?? null,
    ratingCount: r.userRatingCount ?? null,
    notes: r.releaseNotes || '',
    versionDate: r.currentVersionReleaseDate || null,
    size: r.fileSizeBytes ? Number(r.fileSizeBytes) : null,
    description: r.description || '',
    screenshots: (r.screenshotUrls || []).slice(0, 8),
    ageRating: r.trackContentRating || r.contentAdvisoryRating || null,
  };
}

export function createCollector(store, { fetchImpl = fetch, log = () => {} } = {}) {
  const inflight = new Map();

  /** Fetches one chart now and stores a snapshot. Records rank events for watched apps. */
  async function fetchChart(country, chart, genre = 0) {
    const key = `${country}:${chart}:${genre}`;
    if (inflight.has(key)) return inflight.get(key);
    const job = (async () => {
      const before = store.latestSnapshot(country, chart, genre);
      const prevRanks = before ? store.rankMap(before.id) : null;
      const apps = parseFeed(await getJSON(feedUrl(country, chart, genre), fetchImpl));
      if (!apps.length) throw new Error(`empty chart ${key}`);
      store.saveSnapshot(country, chart, genre, apps);
      // Watched apps: note big rank moves on the main charts.
      if (prevRanks && Number(genre) === 0) {
        for (const w of store.watchList().filter((x) => x.country === country)) {
          const now = apps.find((a) => a.id === w.id)?.rank ?? null;
          const was = prevRanks.get(w.id) ?? null;
          if (now !== was && (now === null || was === null || Math.abs(now - was) >= 10)) {
            store.addEvent(w.id, country, 'rank', { chart, from: was, to: now });
          }
        }
      }
      log(`chart ${key}: ${apps.length} apps`);
      return apps;
    })().finally(() => inflight.delete(key));
    inflight.set(key, job);
    return job;
  }

  /** Looks up details for apps not refreshed within `maxAgeMs`. Records version updates for watched apps. */
  async function enrich(ids, country = 'us', maxAgeMs = 24 * 3_600_000) {
    const stale = store.staleAppIds([...new Set(ids)], maxAgeMs);
    const watched = new Set(store.watchList().map((w) => w.id));
    for (let i = 0; i < stale.length; i += 150) {
      const chunk = stale.slice(i, i + 150);
      const json = await getJSON(`https://itunes.apple.com/lookup?id=${chunk.join(',')}&country=${country}`, fetchImpl);
      for (const r of json.results || []) {
        if (r.wrapperType !== 'software' && r.kind !== 'software') continue;
        const d = fromLookup(r);
        const prev = store.saveDetails(d);
        if (watched.has(d.id) && prev && d.version && prev !== d.version) {
          store.addEvent(d.id, country, 'version', { from: prev, to: d.version, notes: (d.notes || '').slice(0, 500) });
        }
      }
    }
    return stale.length;
  }

  /**
   * Daily rating snapshot: iTunes Lookup for every id (150 per request), saving details and today's
   * userRatingCount. Returns how many apps were stored.
   */
  async function snapshotRatings(ids, country = 'us', { takenAt = Date.now() } = {}) {
    const list = [...new Set(ids.map(String))].filter((id) => /^\d+$/.test(id));
    let saved = 0;
    for (let i = 0; i < list.length; i += 150) {
      const chunk = list.slice(i, i + 150);
      try {
        const json = await getJSON(`https://itunes.apple.com/lookup?id=${chunk.join(',')}&country=${country}`, fetchImpl);
        for (const r of json.results || []) {
          if (r.wrapperType !== 'software' && r.kind !== 'software') continue;
          const d = fromLookup(r);
          store.saveDetails(d);
          store.saveRatingSnapshot(d.id, country, d.ratingCount, d.rating, takenAt);
          saved++;
        }
      } catch (e) {
        log(`rating lookup failed (${country}, ${chunk.length} ids): ${e.message}`);
      }
      if (i + 150 < list.length) await new Promise((r) => setTimeout(r, 400));
    }
    return saved;
  }

  /** Most recent reviews (one RSS page, up to 50) for apps whose cache is older than `maxAgeMs`. */
  async function refreshReviews(ids, country = 'us', maxAgeMs = 7 * 86_400_000) {
    let n = 0;
    for (const id of ids) {
      const cached = store.reviews(id, country);
      if (cached && Date.now() - cached.fetchedAt < maxAgeMs) continue;
      try {
        store.saveReviews(id, country, parseReviewsFeed(await getJSON(reviewsUrl(id, country), fetchImpl)));
        n++;
      } catch (e) {
        log(`reviews ${id} failed: ${e.message}`);
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    return n;
  }

  /** Returns the latest snapshot, fetching first if it's older than `maxAgeMs` (or missing). */
  async function ensureFresh(country, chart, genre = 0, maxAgeMs = 3 * 3_600_000) {
    const snap = store.latestSnapshot(country, chart, genre);
    if (!snap || Date.now() - snap.taken_at > maxAgeMs) await fetchChart(country, chart, genre);
    return store.latestSnapshot(country, chart, genre);
  }

  async function search(term, country = 'us') {
    const json = await getJSON(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=${country}&entity=software&limit=25`, fetchImpl);
    return (json.results || []).map(fromLookup);
  }

  /** Scheduled run: every configured chart, then details for watched apps. */
  async function collectAll({ countries, genres }) {
    const results = [];
    for (const country of countries) for (const chart of Object.keys(CHARTS)) for (const genre of genres) {
      try {
        await fetchChart(country, chart, genre);
        results.push(`${country}:${chart}:${genre}`);
      } catch (e) {
        log(`collect failed ${country}:${chart}:${genre}: ${e.message}`);
      }
      await new Promise((r) => setTimeout(r, 400)); // be polite to Apple
    }
    const byCountry = new Map();
    for (const w of store.watchList()) byCountry.set(w.country, [...(byCountry.get(w.country) || []), w.id]);
    for (const [country, ids] of byCountry) await enrich(ids, country, 3 * 3_600_000).catch((e) => log(`enrich failed: ${e.message}`));
    store.prune();
    return results;
  }

  return { fetchChart, enrich, ensureFresh, search, collectAll, snapshotRatings, refreshReviews };
}
