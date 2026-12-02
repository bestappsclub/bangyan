// SQLite storage (node:sqlite, no dependencies).
import { DatabaseSync } from 'node:sqlite';

export function openStore(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS apps (
      id TEXT PRIMARY KEY, name TEXT, artist TEXT, artist_id TEXT, icon TEXT, genre TEXT, genre_id INTEGER,
      price REAL, currency TEXT, url TEXT, released TEXT,
      version TEXT, rating REAL, rating_count INTEGER, notes TEXT, version_date TEXT, size INTEGER,
      description TEXT, screenshots TEXT, age_rating TEXT, looked_up_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY, country TEXT, chart TEXT, genre INTEGER, taken_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS snapshots_key ON snapshots (country, chart, genre, taken_at);
    CREATE TABLE IF NOT EXISTS ranks (
      snapshot_id INTEGER, rank INTEGER, app_id TEXT, PRIMARY KEY (snapshot_id, rank)
    );
    CREATE INDEX IF NOT EXISTS ranks_app ON ranks (app_id);
    CREATE TABLE IF NOT EXISTS watch (
      app_id TEXT, country TEXT, added_at INTEGER, PRIMARY KEY (app_id, country)
    );
    CREATE TABLE IF NOT EXISTS rating_snapshots (
      app_id TEXT, country TEXT, day TEXT, taken_at INTEGER, rating_count INTEGER, rating REAL,
      PRIMARY KEY (app_id, country, day)
    );
    CREATE TABLE IF NOT EXISTS reviews_cache (
      app_id TEXT, country TEXT, fetched_at INTEGER, reviews TEXT, PRIMARY KEY (app_id, country)
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY, app_id TEXT, country TEXT, at INTEGER, kind TEXT, detail TEXT
    );
  `);

  const upsertBasic = db.prepare(`
    INSERT INTO apps (id, name, artist, artist_id, icon, genre, genre_id, price, currency, url, released)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, artist=excluded.artist, artist_id=COALESCE(excluded.artist_id, apps.artist_id),
      icon=excluded.icon, genre=excluded.genre, genre_id=excluded.genre_id, price=excluded.price, currency=excluded.currency, url=excluded.url`);

  const api = {
    db,

    saveSnapshot(country, chart, genre, apps, takenAt = Date.now()) {
      db.exec('BEGIN');
      try {
        const { lastInsertRowid } = db.prepare('INSERT INTO snapshots (country, chart, genre, taken_at) VALUES (?, ?, ?, ?)').run(country, chart, Number(genre), takenAt);
        const insRank = db.prepare('INSERT INTO ranks (snapshot_id, rank, app_id) VALUES (?, ?, ?)');
        for (const a of apps) {
          upsertBasic.run(a.id, a.name, a.artist, a.artistId, a.icon, a.genre, a.genreId, a.price, a.currency, a.url, a.released);
          insRank.run(lastInsertRowid, a.rank, a.id);
        }
        db.exec('COMMIT');
        return Number(lastInsertRowid);
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },

    latestSnapshot(country, chart, genre) {
      return db.prepare('SELECT * FROM snapshots WHERE country=? AND chart=? AND genre=? ORDER BY taken_at DESC LIMIT 1').get(country, chart, Number(genre)) || null;
    },

    /** The snapshot to compare against: about a day before `snap` (at least 20 h older). */
    comparisonSnapshot(snap) {
      if (!snap) return null;
      return db.prepare('SELECT * FROM snapshots WHERE country=? AND chart=? AND genre=? AND taken_at <= ? ORDER BY taken_at DESC LIMIT 1')
        .get(snap.country, snap.chart, snap.genre, snap.taken_at - 20 * 3_600_000) || null;
    },

    chartApps(snapshotId) {
      return db.prepare(`SELECT r.rank, a.id, a.name, a.artist, a.artist_id AS artistId, a.icon, a.genre, a.genre_id AS genreId,
        a.price, a.currency, a.url, a.rating, a.rating_count AS ratingCount
        FROM ranks r JOIN apps a ON a.id = r.app_id WHERE r.snapshot_id = ? ORDER BY r.rank`).all(snapshotId);
    },

    rankMap(snapshotId) {
      return new Map(db.prepare('SELECT app_id, rank FROM ranks WHERE snapshot_id = ?').all(snapshotId).map((r) => [r.app_id, r.rank]));
    },

    /** [{takenAt, topId}] newest first, for the #1 streak. */
    topHistory(country, chart, genre, days = 120) {
      return db.prepare(`SELECT s.taken_at AS takenAt, r.app_id AS topId FROM snapshots s JOIN ranks r ON r.snapshot_id = s.id AND r.rank = 1
        WHERE s.country=? AND s.chart=? AND s.genre=? AND s.taken_at >= ? ORDER BY s.taken_at DESC`)
        .all(country, chart, Number(genre), Date.now() - days * 86_400_000);
    },

    /** Rank over time for one app on every chart it appeared in (for one country). */
    appHistory(appId, country, days = 30) {
      const rows = db.prepare(`SELECT s.chart, s.genre, s.taken_at AS t, r.rank FROM ranks r JOIN snapshots s ON s.id = r.snapshot_id
        WHERE r.app_id = ? AND s.country = ? AND s.taken_at >= ? ORDER BY s.taken_at`).all(appId, country, Date.now() - days * 86_400_000);
      const series = {};
      for (const r of rows) (series[`${r.chart}:${r.genre}`] ||= []).push({ t: r.t, rank: r.rank });
      return series;
    },

    app(id) {
      const a = db.prepare('SELECT * FROM apps WHERE id = ?').get(String(id));
      if (a?.screenshots) a.screenshots = JSON.parse(a.screenshots);
      return a || null;
    },

    staleAppIds(ids, maxAgeMs) {
      const cutoff = Date.now() - maxAgeMs;
      const q = db.prepare('SELECT looked_up_at FROM apps WHERE id = ?');
      return ids.filter((id) => (q.get(id)?.looked_up_at || 0) < cutoff);
    },

    /** Saves iTunes Lookup details. Returns the previous version (for update detection). */
    saveDetails(d) {
      const prev = db.prepare('SELECT version FROM apps WHERE id = ?').get(d.id)?.version || null;
      db.prepare(`INSERT INTO apps (id, name, artist, artist_id, icon, genre, genre_id, price, currency, url, released, version, rating, rating_count,
          notes, version_date, size, description, screenshots, age_rating, looked_up_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, artist=excluded.artist, artist_id=excluded.artist_id,
          icon=COALESCE(apps.icon, excluded.icon), genre=excluded.genre, genre_id=excluded.genre_id, price=excluded.price, currency=excluded.currency,
          url=excluded.url, released=excluded.released, version=excluded.version, rating=excluded.rating, rating_count=excluded.rating_count,
          notes=excluded.notes, version_date=excluded.version_date, size=excluded.size, description=excluded.description,
          screenshots=excluded.screenshots, age_rating=excluded.age_rating, looked_up_at=excluded.looked_up_at`)
        .run(d.id, d.name, d.artist, d.artistId, d.icon, d.genre, d.genreId, d.price, d.currency, d.url, d.released, d.version, d.rating,
          d.ratingCount, d.notes, d.versionDate, d.size, d.description, JSON.stringify(d.screenshots || []), d.ageRating, Date.now());
      return prev;
    },

    watchList() {
      return db.prepare(`SELECT w.app_id AS id, w.country, w.added_at AS addedAt, a.name, a.artist, a.icon, a.version, a.rating
        FROM watch w LEFT JOIN apps a ON a.id = w.app_id ORDER BY w.added_at DESC`).all();
    },
    isWatched(appId) {
      return db.prepare('SELECT country FROM watch WHERE app_id = ?').all(String(appId)).map((r) => r.country);
    },
    addWatch(appId, country) {
      db.prepare('INSERT OR IGNORE INTO watch (app_id, country, added_at) VALUES (?, ?, ?)').run(String(appId), country, Date.now());
    },
    removeWatch(appId, country) {
      db.prepare('DELETE FROM watch WHERE app_id = ? AND country = ?').run(String(appId), country);
    },
    addEvent(appId, country, kind, detail, at = Date.now()) {
      db.prepare('INSERT INTO events (app_id, country, at, kind, detail) VALUES (?, ?, ?, ?, ?)').run(String(appId), country, at, kind, JSON.stringify(detail));
    },
    events({ appId, limit = 100 } = {}) {
      const rows = appId
        ? db.prepare('SELECT e.*, a.name, a.icon FROM events e LEFT JOIN apps a ON a.id = e.app_id WHERE e.app_id = ? ORDER BY e.at DESC LIMIT ?').all(String(appId), limit)
        : db.prepare('SELECT e.*, a.name, a.icon FROM events e LEFT JOIN apps a ON a.id = e.app_id ORDER BY e.at DESC LIMIT ?').all(limit);
      return rows.map((r) => ({ ...r, detail: JSON.parse(r.detail) }));
    },

    /** One rating-count point per app, country and UTC day (a later lookup the same day replaces it). */
    saveRatingSnapshot(appId, country, ratingCount, rating, takenAt = Date.now()) {
      if (ratingCount == null) return;
      const day = new Date(takenAt).toISOString().slice(0, 10);
      db.prepare(`INSERT INTO rating_snapshots (app_id, country, day, taken_at, rating_count, rating) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(app_id, country, day) DO UPDATE SET taken_at=excluded.taken_at, rating_count=excluded.rating_count, rating=excluded.rating`)
        .run(String(appId), country, day, takenAt, Number(ratingCount), rating ?? null);
    },

    /** [{t, count, rating}] oldest first. */
    ratingSeries(appId, country, days = 60) {
      return db.prepare(`SELECT taken_at AS t, rating_count AS count, rating FROM rating_snapshots
        WHERE app_id = ? AND country = ? AND taken_at >= ? ORDER BY taken_at`).all(String(appId), country, Date.now() - days * 86_400_000);
    },

    saveReviews(appId, country, reviews, at = Date.now()) {
      db.prepare(`INSERT INTO reviews_cache (app_id, country, fetched_at, reviews) VALUES (?, ?, ?, ?)
        ON CONFLICT(app_id, country) DO UPDATE SET fetched_at=excluded.fetched_at, reviews=excluded.reviews`).run(String(appId), country, at, JSON.stringify(reviews));
    },
    reviews(appId, country = 'us') {
      const r = db.prepare('SELECT fetched_at AS fetchedAt, reviews FROM reviews_cache WHERE app_id = ? AND country = ?').get(String(appId), country);
      return r ? { fetchedAt: r.fetchedAt, reviews: JSON.parse(r.reviews) } : null;
    },

    /** Snapshot to measure a climb against: the newest one at least `days` older, else the oldest one at least 20 h older. */
    riseBaseline(snap, days = 7) {
      if (!snap) return null;
      const q = 'SELECT * FROM snapshots WHERE country=? AND chart=? AND genre=? AND taken_at <= ?';
      return db.prepare(`${q} ORDER BY taken_at DESC LIMIT 1`).get(snap.country, snap.chart, snap.genre, snap.taken_at - days * 86_400_000)
        || db.prepare(`${q} ORDER BY taken_at ASC LIMIT 1`).get(snap.country, snap.chart, snap.genre, snap.taken_at - 20 * 3_600_000) || null;
    },

    /** Keeps snapshots for `days`; older rank rows go too. */
    prune(days = 400) {
      const cutoff = Date.now() - days * 86_400_000;
      db.prepare('DELETE FROM ranks WHERE snapshot_id IN (SELECT id FROM snapshots WHERE taken_at < ?)').run(cutoff);
      db.prepare('DELETE FROM snapshots WHERE taken_at < ?').run(cutoff);
      db.prepare('DELETE FROM rating_snapshots WHERE taken_at < ?').run(cutoff);
    },
  };
  return api;
}
