// Rankeye server: JSON API + static web app + chart collector every 3 hours.
//   node server.mjs            → http://localhost:8899
// Env: PORT, DB_PATH, COUNTRIES (e.g. "us,cn,jp"), GENRES (e.g. "0,6014"), NO_SCHEDULE=1
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHARTS, COUNTRIES, GENRES, withChanges, movers, publishers, daysAtTop, insights, toCSV } from './lib/core.mjs';
import { openStore } from './lib/store.mjs';
import { createCollector } from './lib/collector.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

export function createApp({ store, collector }) {
  const json = (res, body, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const fail = (res, status, message) => json(res, { error: message }, status);

  function params(url) {
    const country = url.searchParams.get('country') || 'us';
    const chart = url.searchParams.get('chart') || 'free';
    const genre = Number(url.searchParams.get('genre') || 0);
    if (!COUNTRIES[country] || !CHARTS[chart] || !GENRES[genre]) throw Object.assign(new Error('Unknown country, chart or genre.'), { status: 400 });
    return { country, chart, genre, lang: url.searchParams.get('lang') === 'zh' ? 'zh' : 'en' };
  }

  async function chartData({ country, chart, genre }) {
    const snap = await collector.ensureFresh(country, chart, genre);
    const prev = store.comparisonSnapshot(snap);
    const apps = withChanges(store.chartApps(snap.id), prev ? store.rankMap(prev.id) : null);
    const history = store.topHistory(country, chart, genre);
    return { snap, prev, apps, topDays: apps[0] ? daysAtTop(history, apps[0].id) : 0 };
  }

  async function body(req) {
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 10_000) throw Object.assign(new Error('Body too large.'), { status: 413 }); }
    try { return raw ? JSON.parse(raw) : {}; } catch { throw Object.assign(new Error('Body must be JSON.'), { status: 400 }); }
  }

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://local');
    const path = url.pathname;
    try {
      if (path === '/api/meta') {
        return json(res, { charts: CHARTS, countries: COUNTRIES, genres: GENRES });
      }
      if (path === '/api/charts') {
        const p = params(url);
        const { snap, prev, apps, topDays } = await chartData(p);
        if (url.searchParams.get('format') === 'csv') {
          res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${p.country}-${p.chart}-${p.genre}.csv"` });
          return res.end('﻿' + toCSV(apps));
        }
        return json(res, { ...p, takenAt: snap.taken_at, comparedTo: prev?.taken_at ?? null, topDays, apps,
          insights: insights(apps, prev ? store.rankMap(prev.id) : null, { lang: p.lang, topDays }) });
      }
      if (path === '/api/movers') {
        const p = params(url);
        const snap = await collector.ensureFresh(p.country, p.chart, p.genre);
        const prev = store.comparisonSnapshot(snap);
        const current = store.chartApps(snap.id);
        const m = movers(current, prev ? store.rankMap(prev.id) : null, { limit: 25 });
        m.dropped = m.dropped.map((d) => ({ ...d, ...(store.app(d.id) || {}) }));
        return json(res, { ...p, takenAt: snap.taken_at, comparedTo: prev?.taken_at ?? null, ...m });
      }
      if (path === '/api/publishers') {
        const p = params(url);
        const snap = await collector.ensureFresh(p.country, p.chart, p.genre);
        return json(res, { ...p, takenAt: snap.taken_at, publishers: publishers(store.chartApps(snap.id)).slice(0, 50) });
      }
      const appMatch = path.match(/^\/api\/apps\/(\d+)$/);
      if (appMatch && req.method === 'GET') {
        const id = appMatch[1];
        const country = COUNTRIES[url.searchParams.get('country')] ? url.searchParams.get('country') : 'us';
        await collector.enrich([id], country, 6 * 3_600_000).catch(() => {});
        const app = store.app(id);
        if (!app) return fail(res, 404, 'App not found.');
        return json(res, { app, country, history: store.appHistory(id, country, Number(url.searchParams.get('days') || 30)),
          watchedIn: store.isWatched(id), events: store.events({ appId: id, limit: 30 }) });
      }
      if (path === '/api/search') {
        const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
        const country = COUNTRIES[url.searchParams.get('country')] ? url.searchParams.get('country') : 'us';
        if (!q) return json(res, { results: [] });
        return json(res, { results: await collector.search(q, country) });
      }
      if (path === '/api/watch' && req.method === 'GET') {
        return json(res, { watch: store.watchList(), events: store.events({ limit: 100 }) });
      }
      if (path === '/api/watch' && (req.method === 'POST' || req.method === 'DELETE')) {
        const b = await body(req);
        const id = String(b.id || '');
        const country = COUNTRIES[b.country] ? b.country : 'us';
        if (!/^\d+$/.test(id)) return fail(res, 400, 'Missing app id.');
        if (req.method === 'POST') {
          store.addWatch(id, country);
          await collector.enrich([id], country, 0).catch(() => {});
        } else store.removeWatch(id, country);
        return json(res, { ok: true, watchedIn: store.isWatched(id) });
      }
      if (path.startsWith('/api/')) return fail(res, 404, 'Not found.');

      // Static files (single-page app).
      const file = normalize(join(PUBLIC, path === '/' ? 'index.html' : path));
      if (!file.startsWith(PUBLIC)) return fail(res, 403, 'Forbidden.');
      try {
        const data = await readFile(file);
        res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
        return res.end(data);
      } catch {
        const data = await readFile(join(PUBLIC, 'index.html'));
        res.writeHead(200, { 'content-type': TYPES['.html'] });
        return res.end(data);
      }
    } catch (e) {
      const status = e.status || (/HTTP \d+|fetch failed|aborted|timeout/i.test(e.message) ? 502 : 500);
      return fail(res, status, status === 502 ? 'Apple’s chart service didn’t answer. Try again in a minute.' : e.message);
    }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const store = openStore(process.env.DB_PATH || join(ROOT, 'rankeye.db'));
  const log = (m) => console.log(new Date().toISOString(), m);
  const collector = createCollector(store, { log });
  const port = Number(process.env.PORT || 8899);
  http.createServer(createApp({ store, collector })).listen(port, () => log(`Rankeye on http://localhost:${port}`));
  if (!process.env.NO_SCHEDULE) {
    const config = {
      countries: (process.env.COUNTRIES || 'us,cn,jp,gb,sg').split(',').filter((c) => COUNTRIES[c]),
      genres: (process.env.GENRES || '0,6014').split(',').map(Number).filter((g) => GENRES[g]),
    };
    const run = () => collector.collectAll(config).then((r) => log(`collected ${r.length} charts`)).catch((e) => log(`collect error ${e.message}`));
    setTimeout(run, 2_000);
    setInterval(run, 3 * 3_600_000);
  }
}
