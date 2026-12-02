import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed, withChanges, movers, publishers, daysAtTop, insights, toCSV, feedUrl } from '../lib/core.mjs';
import { openStore } from '../lib/store.mjs';
import { createCollector, fromLookup } from '../lib/collector.mjs';
import { createApp } from '../server.mjs';
import http from 'node:http';

const entry = (id, name, artist = 'Acme', artistId = '9', genre = ['Games', '6014'], price = '0.00') => ({
  'im:name': { label: name }, id: { attributes: { 'im:id': id } },
  'im:artist': { label: artist, attributes: { href: `https://apps.apple.com/us/developer/x/id${artistId}?uo=2` } },
  'im:image': [{ label: 'small.png' }, { label: 'big.png' }], 'im:price': { attributes: { amount: price, currency: 'USD' } },
  category: { attributes: { 'im:id': genre[1], label: genre[0] } }, link: { attributes: { href: `https://apps.apple.com/app/id${id}` } },
  'im:releaseDate': { label: '2026-01-01T00:00:00-07:00' },
});
const feed = (...entries) => ({ feed: { entry: entries } });

test('feed URLs and parsing', () => {
  assert.equal(feedUrl('us', 'grossing', 6014), 'https://itunes.apple.com/us/rss/topgrossingapplications/limit=200/genre=6014/json');
  assert.equal(feedUrl('jp', 'free'), 'https://itunes.apple.com/jp/rss/topfreeapplications/limit=200/json');
  assert.throws(() => feedUrl('xx', 'free'));
  const apps = parseFeed(feed(entry('1', 'A'), entry('2', 'B', 'Other', '7', ['Social Networking', '6005'], '2.99')));
  assert.deepEqual(apps.map((a) => [a.rank, a.id, a.artistId, a.icon, a.price, a.genreId]), [[1, '1', '9', 'big.png', 0, 6014], [2, '2', '7', 'big.png', 2.99, 6005]]);
  assert.equal(parseFeed(feed(entry('5', 'Solo')))[0].name, 'Solo', 'single entry');
  assert.deepEqual(parseFeed({ feed: {} }), []);
});

test('rank changes, movers and drop-outs', () => {
  const prev = new Map([['a', 1], ['b', 2], ['c', 3], ['gone', 4]]);
  const now = [{ id: 'b', rank: 1 }, { id: 'a', rank: 2 }, { id: 'new', rank: 3 }, { id: 'c', rank: 4 }];
  const ch = withChanges(now, prev);
  assert.deepEqual(ch.map((a) => [a.id, a.change, a.isNew]), [['b', 1, false], ['a', -1, false], ['new', null, true], ['c', -1, false]]);
  assert.deepEqual(withChanges(now, null)[0], { id: 'b', rank: 1, change: null, isNew: false }, 'no comparison yet');
  const m = movers(now, prev);
  assert.deepEqual(m.up.map((a) => a.id), ['b']);
  assert.deepEqual(m.down.map((a) => a.id), ['a', 'c']);
  assert.deepEqual(m.entered.map((a) => a.id), ['new']);
  assert.deepEqual(m.dropped, [{ id: 'gone', previousRank: 4 }]);
});

test('publishers rank by presence', () => {
  const p = publishers([
    { id: '1', rank: 1, artist: 'Big', artistId: '1' }, { id: '2', rank: 150, artist: 'Many', artistId: '2' },
    { id: '3', rank: 151, artist: 'Many', artistId: '2' }, { id: '4', rank: 5, artist: 'Big', artistId: '1' },
  ]);
  assert.equal(p[0].artist, 'Big');
  assert.equal(p[0].apps.length, 2);
  assert.equal(p[0].best, 1);
});

test('#1 streak counts days and stops at a gap or a different leader', () => {
  const day = 86_400_000, now = 1_800_000_000_000;
  const h = [0, 0.5, 1, 1.5, 2, 3].map((d) => ({ takenAt: now - d * day, topId: 'x' }));
  assert.equal(daysAtTop(h, 'x'), 4, 'day 0 to day 3');
  assert.equal(daysAtTop([{ takenAt: now, topId: 'x' }, { takenAt: now - 5 * day, topId: 'x' }], 'x'), 1, 'gap breaks the streak');
  assert.equal(daysAtTop([{ takenAt: now, topId: 'y' }], 'x'), 0);
  assert.equal(daysAtTop([{ takenAt: now, topId: 'x' }, { takenAt: now - day, topId: 'y' }], 'x'), 1);
});

test('insights and CSV', () => {
  const apps = Array.from({ length: 30 }, (_, i) => ({ id: String(i), rank: i + 1, name: `App ${i}`, artist: i < 4 ? 'Studio' : `P${i}`, artistId: i < 4 ? 's' : String(i), genre: 'Games', genreId: 6014 }));
  const prev = new Map(apps.filter((a) => a.id !== '3').map((a) => [a.id, a.rank === 20 ? 2 : a.rank]));
  prev.set('19', 40);
  const zh = insights(apps, prev, { lang: 'zh', topDays: 5 });
  assert.ok(zh.some((s) => s.includes('连续 5 天')));
  assert.ok(zh.some((s) => s.includes('新进前 20') && s.includes('App 3')));
  assert.ok(zh.some((s) => s.includes('上升 20 位')), zh.join('|'));
  assert.ok(zh.some((s) => s.includes('「Studio」') && s.includes('4 个')));
  const csv = toCSV([{ rank: 1, change: 2, isNew: false, name: 'Hello, "World"', artist: 'A', genre: 'G', price: 0, currency: 'USD', id: '1', url: 'u' }]);
  assert.equal(csv.split('\n')[1], '1,2,,"Hello, ""World""",A,G,0,USD,1,u');
});

test('lookup mapping', () => {
  const d = fromLookup({ trackId: 42, trackName: 'X', artistName: 'Y', artistId: 7, primaryGenreName: 'Games', primaryGenreId: 6014, price: 0,
    version: '2.0', averageUserRating: 4.5, userRatingCount: 10, fileSizeBytes: '1048576', screenshotUrls: ['a', 'b'] });
  assert.equal(d.id, '42'); assert.equal(d.artistId, '7'); assert.equal(d.size, 1048576); assert.deepEqual(d.screenshots, ['a', 'b']);
});

test('end to end: server with a fake Apple', async () => {
  const store = openStore();
  let round = 0;
  const fakeFetch = async (url) => {
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url.includes('/rss/')) {
      return ok(round === 0 ? feed(entry('1', 'One'), entry('2', 'Two'), entry('3', 'Three')) : feed(entry('3', 'Three'), entry('1', 'One'), entry('4', 'Four')));
    }
    if (url.includes('/lookup')) {
      const ids = new URL(url).searchParams.get('id').split(',');
      return ok({ results: ids.map((id) => ({ wrapperType: 'software', trackId: Number(id), trackName: `App ${id}`, artistName: 'Acme', artistId: 9, version: round === 0 ? '1.0' : '1.1', releaseNotes: 'Fixes' })) });
    }
    if (url.includes('/search')) return ok({ results: [{ wrapperType: 'software', trackId: 99, trackName: 'Found', artistName: 'Z' }] });
    throw new Error('unexpected ' + url);
  };
  const collector = createCollector(store, { fetchImpl: fakeFetch });
  const server = http.createServer(createApp({ store, collector }));
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (p) => (await fetch(base + p)).json();
  try {
    let c = await get('/api/charts?country=us&chart=free');
    assert.deepEqual(c.apps.map((a) => a.id), ['1', '2', '3']);
    assert.equal(c.comparedTo, null);

    // Watch app 1, then a day later the chart changes and a new version ships.
    const w = await fetch(base + '/api/watch', { method: 'POST', body: JSON.stringify({ id: '1', country: 'us' }) });
    assert.equal(w.status, 200);
    store.db.prepare('UPDATE snapshots SET taken_at = taken_at - ?').run(25 * 3_600_000);
    store.db.prepare('UPDATE apps SET looked_up_at = 0').run();
    round = 1;
    c = await get('/api/charts?country=us&chart=free&lang=zh');
    assert.deepEqual(c.apps.map((a) => [a.id, a.change, a.isNew]), [['3', 2, false], ['1', -1, false], ['4', null, true]]);
    assert.ok(c.comparedTo);

    const m = await get('/api/movers?country=us&chart=free');
    assert.deepEqual(m.dropped.map((d) => d.id), ['2']);
    assert.deepEqual(m.entered.map((d) => d.id), ['4']);

    const app = await get('/api/apps/1?country=us');
    assert.equal(app.app.version, '1.1');
    assert.ok(app.events.some((e) => e.kind === 'version' && e.detail.to === '1.1'), 'version update recorded for watched app');
    assert.equal(app.history['free:0'].length, 2);

    const csv = await (await fetch(base + '/api/charts?country=us&chart=free&format=csv')).text();
    assert.ok(csv.includes('rank,change,new,name'));
    assert.equal((await fetch(base + '/api/charts?country=xx')).status, 400);
    assert.equal((await get('/api/search?q=found')).results[0].name, 'Found');
    assert.equal((await fetch(base + '/../server.mjs')).status, 200, 'path traversal falls back to the app shell');
    const shell = await (await fetch(base + '/%2e%2e/server.mjs')).text();
    assert.ok(!shell.includes('createApp'), 'never serves files outside public/');
  } finally {
    server.close();
  }
});
