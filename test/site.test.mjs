import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ratingVelocity, downloadsPerMonth, revenuePerMonth, formatRange, shortNumber, DOWNLOADS_PER_RATING, GROSSING_CURVE } from '../lib/estimate.mjs';
import { climbPoints, velocityPoints, isIncumbent, risingList, sentimentGap } from '../lib/rising.mjs';
import { parseReviewsFeed, summarizeReviews, reviewsUrl } from '../lib/reviews.mjs';
import { validateTeardown, tx } from '../lib/teardown.mjs';
import { openStore } from '../lib/store.mjs';
import { createCollector } from '../lib/collector.mjs';
import { collectDaily } from '../collect.mjs';
import { buildSite } from '../build.mjs';
import { draftPost, writeDailyDraft } from '../daily.mjs';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 2, 12);

test('rating velocity: newest vs oldest point in the window; resets and single points give null', () => {
  const s = [{ t: NOW - 10 * DAY, count: 1000 }, { t: NOW - 3 * DAY, count: 1100 }, { t: NOW, count: 1300 }];
  assert.deepEqual(ratingVelocity(s), { perDay: 30, delta: 300, days: 10, from: 1000, to: 1300 });
  assert.equal(ratingVelocity(s, { windowDays: 5 }).perDay, 200 / 3, 'window drops the old point');
  assert.equal(ratingVelocity([{ t: NOW, count: 5 }]), null);
  assert.equal(ratingVelocity([{ t: NOW - DAY, count: 500 }, { t: NOW, count: 10 }]), null, 'count reset');
  assert.equal(ratingVelocity([{ t: NOW - 3_600_000, count: 1 }, { t: NOW, count: 9 }]), null, 'under half a day');
});

test('downloads = ratings/day × 30 × K, as a range', () => {
  assert.deepEqual(downloadsPerMonth(10), { low: 10 * 30 * DOWNLOADS_PER_RATING.low, mid: 10 * 30 * DOWNLOADS_PER_RATING.mid, high: 10 * 30 * DOWNLOADS_PER_RATING.high });
  assert.deepEqual(downloadsPerMonth(0), { low: 0, mid: 0, high: 0 });
  assert.equal(downloadsPerMonth(-1), null);
  assert.equal(downloadsPerMonth(NaN), null);
});

test('revenue follows the power law, falls with rank, scales by country', () => {
  const r1 = revenuePerMonth(1);
  assert.equal(r1.low, GROSSING_CURVE.low.a * 30);
  assert.equal(r1.high, GROSSING_CURVE.high.a * 30);
  const r10 = revenuePerMonth(10);
  assert.equal(r10.mid, Math.round(GROSSING_CURVE.mid.a * 10 ** -GROSSING_CURVE.mid.b * 30));
  assert.ok(r10.low < r10.mid && r10.mid < r10.high);
  assert.ok(revenuePerMonth(50).mid < r10.mid);
  assert.equal(revenuePerMonth(10, 'jp').mid, Math.round(GROSSING_CURVE.mid.a * 10 ** -GROSSING_CURVE.mid.b * 0.6 * 30));
  assert.equal(revenuePerMonth(0), null);
  assert.equal(revenuePerMonth(10, 'xx'), null);
  assert.equal(formatRange({ low: 4000, high: 15000 }), '4k–15k');
  assert.equal(formatRange({ low: 240000, high: 1500000 }, { money: true }), '$240k–$1.5M');
  assert.equal(shortNumber(999), '999');
  assert.equal(formatRange(null), '–');
});

test('rising: climb and velocity points, incumbents filtered', () => {
  assert.equal(climbPoints(10, 20), 10);
  assert.equal(climbPoints(40, 80), 10);
  assert.equal(climbPoints(20, 10), 0, 'a fall scores 0');
  assert.ok(Math.abs(climbPoints(201, null)) < 1e-9 && climbPoints(1, null) > 70, 'off chart counts as 201');
  assert.equal(velocityPoints(9), 20);
  assert.equal(velocityPoints(0), 0);
  assert.ok(isIncumbent({ artist: 'Google LLC', ratingCount: 5 }));
  assert.ok(isIncumbent({ artist: 'Tiny', ratingCount: 150_000 }));
  assert.ok(isIncumbent({ artist: 'Tiny', ratingCount: 30_000, released: '2015-01-01' }, { now: NOW }));
  assert.ok(!isIncumbent({ artist: 'Tiny', ratingCount: 30_000, released: '2026-01-01' }, { now: NOW }));
  const apps = [
    { id: 'a', name: 'Indie climber', artist: 'Tiny', ratingCount: 900, ranks: { free: 10 }, prevRanks: { free: 80 }, ratingsPerDay: 9 },
    { id: 'b', name: 'Big', artist: 'Meta Platforms, Inc.', ratingCount: 9e6, ranks: { free: 1 }, prevRanks: { free: 50 } },
    { id: 'c', name: 'Flat', artist: 'Tiny', ratingCount: 100, ranks: { free: 30 }, prevRanks: { free: 30 } },
    { id: 'd', name: 'New entry', artist: 'Small', ratingCount: 50, ranks: { grossing: 100 }, prevRanks: { grossing: null } },
  ];
  const r = risingList(apps, { now: NOW });
  assert.deepEqual(r.map((a) => a.id), ['a', 'd']);
  assert.equal(r[0].score, 50);
  assert.deepEqual(r[0].bestClimb, { chart: 'free', from: 80, to: 10, points: 30 });
  assert.deepEqual(risingList(apps, { now: NOW, includeIncumbents: true }).map((a) => a.id), ['b', 'a', 'd']);
  assert.equal(sentimentGap({ rank: 1, rating: 3, ratingCount: 100 }), 200);
  assert.equal(sentimentGap({ rank: 1, rating: 4.5, ratingCount: 100 }), 0);
  assert.equal(sentimentGap({ rank: 1, rating: 3, ratingCount: 10 }), 0);
});

const review = (rating, title, text = '', updated = '2026-11-30T00:00:00-07:00') => ({
  'im:rating': { label: String(rating) }, title: { label: title }, content: { label: text }, id: { label: title }, updated: { label: updated },
});

test('reviews: parse single and many entries, rule-based summary', () => {
  assert.equal(reviewsUrl('1', 'us'), 'https://itunes.apple.com/us/rss/customerreviews/page=1/id=1/sortby=mostrecent/json');
  assert.equal(parseReviewsFeed({ feed: { entry: review(5, 'Solo') } }).length, 1, 'one review is an object');
  assert.deepEqual(parseReviewsFeed({ feed: {} }), []);
  const rs = parseReviewsFeed({ feed: { entry: [review(1, 'Took my money', 'charged after the trial'), review(2, 'Crashes', 'it crashes on launch'), review(5, 'Love it'), review(1, 'Too expensive', 'weekly subscription')] } });
  const s = summarizeReviews(rs);
  assert.equal(s.count, 4);
  assert.equal(s.average, 2.25);
  assert.equal(s.lowShare, 0.75);
  assert.equal(s.themes[0].key, 'price');
  assert.equal(s.themes[0].count, 2);
  assert.ok(s.themes.some((t) => t.key === 'bugs'));
  assert.deepEqual(s.highQuotes, ['Love it']);
  assert.equal(s.newest, '2026-11-30');
  assert.equal(summarizeReviews([]), null);
});

const goodTeardown = () => ({
  id: '6761751034', name: 'DanceHit', url: 'https://apps.apple.com/app/id6761751034', updated: '2026-12-02',
  audience: { zh: '想让照片跳舞的人', en: 'People who want photos to dance' }, acquisition: ['TikTok'],
  smallTeam: { verdict: 'yes', why: 'on device' }, reviews: { quotes: ['Too expensive'] },
  sources: [{ label: 'App Store listing', url: 'https://apps.apple.com/app/id6761751034', date: '2026-11-23' }],
  googlePlay: { id: 'com.example.dance', source: 'https://example.com/', checked: '2026-12-02' },
});

test('teardown validation and language pick', () => {
  assert.deepEqual(validateTeardown(goodTeardown()), []);
  assert.deepEqual(validateTeardown({ ...goodTeardown(), ours: { name: 'x' } }), ['ours.folder is required when ours is present']);
  assert.deepEqual(validateTeardown({ ...goodTeardown(), googlePlay: { id: 'not a package', source: 'x', checked: '' } }), ['googlePlay.id must be a package id', 'googlePlay needs source URL and checked date']);
  const bad = { ...goodTeardown(), id: 'x', url: 'http://example.com', sources: [{ label: 'a' }], smallTeam: { verdict: 'perhaps' } };
  const errs = validateTeardown(bad);
  assert.equal(errs.length, 4, errs.join('; '));
  assert.equal(tx({ zh: '中', en: 'en' }, 'zh'), '中');
  assert.equal(tx({ en: 'only en' }, 'zh'), 'only en');
  assert.equal(tx('plain', 'en'), 'plain');
});

const entry = (id, name, artist = 'Tiny Studio') => ({
  'im:name': { label: name }, id: { attributes: { 'im:id': id } },
  'im:artist': { label: artist, attributes: { href: `https://apps.apple.com/us/developer/x/id9${id}` } },
  'im:image': [{ label: `https://example.com/${id}.png` }], 'im:price': { attributes: { amount: '0.00', currency: 'USD' } },
  category: { attributes: { 'im:id': '6002', label: 'Utilities' } }, link: { attributes: { href: `https://apps.apple.com/us/app/id${id}` } },
  'im:releaseDate': { label: '2026-06-01T00:00:00-07:00' },
});

/** Fake Apple: charts, lookups with rating counts that grow by `grow` per call, empty reviews. */
function fakeApple(chartsByCall, counts) {
  const call = 0;
  return async (url) => {
    const body = (() => {
      if (url.includes('/rss/top')) {
        const chart = url.match(/top(free|paid|grossing)/)[1];
        return { feed: { entry: chartsByCall[Math.min(call, chartsByCall.length - 1)][chart].map(([id, name, artist]) => entry(id, name, artist)) } };
      }
      if (url.includes('/lookup')) {
        const ids = new URL(url).searchParams.get('id').split(',');
        return { results: ids.map((id) => ({ kind: 'software', trackId: Number(id), trackName: `App ${id}`, artistName: id === '300' ? 'Google LLC' : 'Tiny Studio', userRatingCount: counts(id), averageUserRating: 3.5, trackViewUrl: `https://apps.apple.com/us/app/id${id}`, releaseDate: '2026-06-01T00:00:00Z' })) };
      }
      if (url.includes('customerreviews')) return { feed: { entry: [review(1, 'Too expensive', 'weekly subscription'), review(5, 'Great')] } };
      return {};
    })();
    return { ok: true, json: async () => body };
  };
}

async function seededStore(dir) {
  const store = openStore(':memory:');
  const day0 = { free: [['100', 'Alpha'], ['200', 'Bravo'], ['300', 'Big', 'Google LLC']], paid: [['400', 'Paid one']], grossing: [['200', 'Bravo'], ['500', 'Gross']] };
  const day7 = { free: [['300', 'Big', 'Google LLC'], ['200', 'Bravo'], ['100', 'Alpha'], ['600600', 'Newcomer']], paid: [['400', 'Paid one']], grossing: [['500', 'Gross'], ['200', 'Bravo']] };
  const counts = (id, call) => 1000 + (id === '600600' ? 500 : 20) * call;
  // Day 0, then move it 7 days into the past; day 7 is collected "now".
  await collectDaily({ store, collector: createCollector(store, { fetchImpl: fakeApple([day0], (id) => counts(id, 0)) }), teardowns: ['6761751034'], log: () => {} });
  store.db.prepare('UPDATE snapshots SET taken_at = taken_at - ?').run(7 * DAY);
  for (const r of store.db.prepare('SELECT app_id, taken_at FROM rating_snapshots').all()) {
    const t = r.taken_at - 7 * DAY;
    store.db.prepare('UPDATE rating_snapshots SET taken_at = ?, day = ? WHERE app_id = ?').run(t, new Date(t).toISOString().slice(0, 10), r.app_id);
  }
  await collectDaily({ store, collector: createCollector(store, { fetchImpl: fakeApple([day7], (id) => counts(id, 1)) }), teardowns: ['6761751034'], log: () => {} });
  mkdirSync(join(dir, 'teardowns'), { recursive: true });
  writeFileSync(join(dir, 'teardowns', '6761751034.json'), JSON.stringify(goodTeardown()));
  writeFileSync(join(dir, 'teardowns', '600600.json'), JSON.stringify({ ...goodTeardown(), id: '600600', url: 'https://apps.apple.com/app/id600600', name: 'Newcomer', googlePlay: undefined }));
  writeFileSync(join(dir, 'teardowns', 'schema.json'), '{}');
  return store;
}

test('daily collect, static build and X draft (offline)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rankeye-site-'));
  const store = await seededStore(dir);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM snapshots').get().n, 6);
  assert.ok(store.reviews('6761751034'), 'teardown reviews cached');
  const series = store.ratingSeries('200', 'us', 30);
  assert.equal(series.length, 2);

  const out = join(dir, 'dist');
  const r = buildSite({ store, teardownDir: join(dir, 'teardowns'), outDir: out });
  assert.equal(r.teardowns, 2);
  for (const f of ['index.html', 'charts.html', 'rising.html', 'method.html', 'teardowns/index.html', 'teardowns/6761751034.html', 'en/index.html', 'en/teardowns/6761751034.html', 'assets/site.css', '.nojekyll']) {
    assert.ok(existsSync(join(out, f)), f);
  }
  const html = (f) => readFileSync(join(out, f), 'utf8');
  for (const f of r.written.filter((x) => x.endsWith('.html'))) {
    assert.doesNotMatch(html(f), /(href|src)="\/(?!\/)/, `${f} uses only relative paths`);
  }
  assert.match(html('index.html'), /lang="zh-CN"/);
  assert.match(html('en/index.html'), /lang="en"/);
  assert.match(html('index.html'), /hreflang="en">English</);
  assert.match(html('en/index.html'), /hreflang="zh">中文</);
  const rising = html('rising.html');
  assert.match(rising, /App 600600/);
  assert.match(rising, /class="incumbent" hidden/, 'Google app hidden by default');
  assert.match(html('charts.html'), /估算/);
  const td = html('teardowns/6761751034.html');
  assert.doesNotMatch(td, /class="ours/, 'public build has no private section');
  assert.match(td, /<a class="btn store" href="https:\/\/apps\.apple\.com\/us\/app\/id6761751034"[^>]*>.*App Store 下载<\/a>/);
  assert.match(td, /<a class="btn play" href="https:\/\/play\.google\.com\/store\/apps\/details\?id=com\.example\.dance"/);
  assert.match(html('en/teardowns/6761751034.html'), /Get on the App Store/);
  assert.doesNotMatch(html('teardowns/600600.html'), /btn play/, 'no Google Play button without the field');
  for (const f of ['index.html', 'charts.html', 'rising.html', 'teardowns/index.html', 'teardowns/6761751034.html']) assert.match(html(f), /数据来自美区 App Store（iOS）/, f);
  assert.match(html('en/charts.html'), /Data: US App Store \(iOS\)/);
  assert.match(html('charts.html'), /class="aslink" href="https:\/\/apps\.apple\.com\/us\/app\/id100"/, 'App Store link on chart rows');
  assert.match(rising, /class="aslink" href="https:\/\/apps\.apple\.com\/us\/app\/id600600"/, 'App Store link on rising rows');
  assert.match(html('teardowns/index.html'), /class="cardlinks"><a class="aslink" href="https:\/\/apps\.apple\.com\/us\/app\/id6761751034"/);
  for (const f of r.written.filter((x) => x.endsWith('.html'))) assert.doesNotMatch(html(f), /apps\.apple\.com[^"]*[?&](uo|at|ct|mt|pt)=/, `${f}: no tracking params`);
  assert.ok(!existsSync(join(out, 'lessons')), 'public build has no lesson pages');
  assert.match(td, /价格\/订阅\/付费墙/, 'review themes from the RSS cache');
  assert.match(html('en/teardowns/6761751034.html'), /People who want photos to dance/);
  assert.match(html('en/teardowns/6761751034.html'), /href="\.\.\/\.\.\/teardowns\/6761751034\.html"/, 'language switch');

  const d = writeDailyDraft({ store, teardownDir: join(dir, 'teardowns'), outDir: join(dir, 'drafts'), siteUrl: 'https://example.com/rankeye' });
  assert.equal(d.app.id, '600600');
  const text = readFileSync(d.file, 'utf8');
  assert.match(text, /DRAFT, not posted/);
  assert.match(text, /## 中文/);
  assert.match(text, /## English/);
  assert.match(text, /估算/);
  assert.match(text, /https:\/\/example\.com\/rankeye\/en\/teardowns\/600600\.html/);
  assert.deepEqual(readdirSync(join(dir, 'drafts')), [`${new Date().toISOString().slice(0, 10)}-x.md`]);
});

test('draft post stays within X limits', () => {
  const app = { id: '1', name: 'A fairly long app name for testing', score: 40, ratingsPerDay: 123.4, downloads: { low: 1e5, high: 4e5 }, revenue: { low: 2e5, high: 1e6 }, bestClimb: { chart: 'free', from: null, to: 12 } };
  const text = draftPost(app, { date: '2026-12-02' });
  const en = text.split('## English')[1].split('\n\n')[1];
  assert.ok(en.length <= 280, `${en.length} chars`);
  assert.match(text, /免费榜榜外 → #12/);
  assert.match(text, /~123 new ratings\/day/);
});
