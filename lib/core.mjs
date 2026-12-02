// Pure logic: feed parsing, rank changes, movers, publishers, insights. No I/O.

export const CHARTS = {
  free: { feed: 'topfreeapplications', en: 'Top Free', zh: '免费榜' },
  paid: { feed: 'toppaidapplications', en: 'Top Paid', zh: '付费榜' },
  grossing: { feed: 'topgrossingapplications', en: 'Top Grossing', zh: '畅销榜' },
};

export const COUNTRIES = {
  us: ['United States', '美国'], cn: ['China', '中国'], jp: ['Japan', '日本'], gb: ['United Kingdom', '英国'],
  de: ['Germany', '德国'], fr: ['France', '法国'], kr: ['South Korea', '韩国'], tw: ['Taiwan', '台湾'],
  hk: ['Hong Kong', '香港'], sg: ['Singapore', '新加坡'], au: ['Australia', '澳大利亚'], ca: ['Canada', '加拿大'],
  br: ['Brazil', '巴西'], in: ['India', '印度'], id: ['Indonesia', '印度尼西亚'], my: ['Malaysia', '马来西亚'],
  th: ['Thailand', '泰国'], vn: ['Vietnam', '越南'], ph: ['Philippines', '菲律宾'], mx: ['Mexico', '墨西哥'],
  es: ['Spain', '西班牙'], it: ['Italy', '意大利'], ru: ['Russia', '俄罗斯'], tr: ['Türkiye', '土耳其'],
  sa: ['Saudi Arabia', '沙特阿拉伯'], ae: ['UAE', '阿联酋'],
};

// App Store genre ids (0 = all apps).
export const GENRES = {
  0: ['All apps', '全部'], 6014: ['Games', '游戏'], 6000: ['Business', '商务'], 6017: ['Education', '教育'],
  6016: ['Entertainment', '娱乐'], 6015: ['Finance', '财务'], 6023: ['Food & Drink', '美食佳饮'],
  6013: ['Health & Fitness', '健康健美'], 6012: ['Lifestyle', '生活'], 6020: ['Medical', '医疗'],
  6011: ['Music', '音乐'], 6010: ['Navigation', '导航'], 6009: ['News', '新闻'], 6008: ['Photo & Video', '摄影与录像'],
  6007: ['Productivity', '效率'], 6006: ['Reference', '参考'], 6024: ['Shopping', '购物'], 6005: ['Social Networking', '社交'],
  6004: ['Sports', '体育'], 6003: ['Travel', '旅游'], 6002: ['Utilities', '工具'], 6001: ['Weather', '天气'],
  6027: ['Graphics & Design', '图形和设计'], 6026: ['Developer Tools', '开发者工具'], 6018: ['Books', '图书'],
};

export function feedUrl(country, chart, genre = 0, limit = 200) {
  const c = CHARTS[chart];
  if (!c || !COUNTRIES[country]) throw new Error('unknown chart or country');
  return `https://itunes.apple.com/${country}/rss/${c.feed}/limit=${limit}${Number(genre) ? `/genre=${Number(genre)}` : ''}/json`;
}

/** Parses Apple's legacy iTunes RSS JSON into ranked apps. */
export function parseFeed(json) {
  const entries = json?.feed?.entry;
  const list = Array.isArray(entries) ? entries : entries ? [entries] : [];
  return list.map((e, i) => {
    const artistHref = e['im:artist']?.attributes?.href || '';
    const images = e['im:image'] || [];
    const price = e['im:price']?.attributes || {};
    return {
      rank: i + 1,
      id: String(e.id?.attributes?.['im:id'] || ''),
      name: e['im:name']?.label || '',
      artist: e['im:artist']?.label || '',
      artistId: (artistHref.match(/\/id(\d+)/) || [])[1] || null,
      icon: (images[images.length - 1] || images[0])?.label || '',
      price: Number(price.amount || 0),
      currency: price.currency || 'USD',
      genre: e.category?.attributes?.label || '',
      genreId: Number(e.category?.attributes?.['im:id'] || 0),
      url: e.link?.attributes?.href || '',
      released: e['im:releaseDate']?.label || null,
    };
  }).filter((a) => a.id);
}

/**
 * Adds change info to `current` (array of {id, rank}) compared with `previous` ranks (Map id→rank).
 * change > 0 = moved up. isNew = not in the previous chart. previous=null → no comparison yet.
 */
export function withChanges(current, previous) {
  return current.map((a) => {
    if (!previous) return { ...a, change: null, isNew: false };
    const before = previous.get(a.id);
    return { ...a, change: before ? before - a.rank : null, isNew: !before };
  });
}

/** Biggest climbers, fallers, new entries and drop-outs between two snapshots. */
export function movers(current, previous, { limit = 20 } = {}) {
  if (!previous) return { up: [], down: [], entered: [], dropped: [] };
  const changed = withChanges(current, previous);
  const nowIds = new Set(current.map((a) => a.id));
  return {
    up: changed.filter((a) => a.change > 0).sort((a, b) => b.change - a.change || a.rank - b.rank).slice(0, limit),
    down: changed.filter((a) => a.change < 0).sort((a, b) => a.change - b.change || a.rank - b.rank).slice(0, limit),
    entered: changed.filter((a) => a.isNew).sort((a, b) => a.rank - b.rank).slice(0, limit),
    dropped: [...previous.entries()].filter(([id]) => !nowIds.has(id)).sort((a, b) => a[1] - b[1]).slice(0, limit)
      .map(([id, rank]) => ({ id, previousRank: rank })),
  };
}

/** Publishers ranked by presence in the chart: apps listed, best rank, and a weighted score. */
export function publishers(apps) {
  const by = new Map();
  for (const a of apps) {
    const key = a.artistId || a.artist;
    if (!key) continue;
    const p = by.get(key) || { artist: a.artist, artistId: a.artistId, apps: [], best: Infinity, score: 0 };
    p.apps.push({ id: a.id, name: a.name, rank: a.rank, icon: a.icon });
    p.best = Math.min(p.best, a.rank);
    p.score += 201 - a.rank; // a top spot is worth more than several low ones
    by.set(key, p);
  }
  return [...by.values()].sort((a, b) => b.score - a.score || a.best - b.best);
}

/**
 * Days an app has held #1, counting back from the newest snapshot.
 * history: [{takenAt (ms), topId}] newest first. A gap in snapshots longer than 2 days ends the streak.
 */
export function daysAtTop(history, appId) {
  if (!history.length || history[0].topId !== appId) return 0;
  let oldest = history[0].takenAt;
  for (let i = 1; i < history.length; i++) {
    const h = history[i];
    if (h.topId !== appId || oldest - h.takenAt > 2 * 86_400_000) break;
    oldest = h.takenAt;
  }
  return Math.max(1, Math.round((history[0].takenAt - oldest) / 86_400_000) + 1);
}

/** Plain-language observations about a chart (rules, no AI). */
export function insights(apps, previous, { lang = 'en', topDays = 0 } = {}) {
  const zh = lang === 'zh';
  const out = [];
  if (!apps.length) return out;
  const top = apps[0];
  if (topDays >= 2) out.push(zh ? `「${top.name}」已连续 ${topDays} 天排第 1。` : `${top.name} has been #1 for ${topDays} days in a row.`);
  if (previous) {
    const m = movers(apps.slice(0, 50), previous);
    const newTop20 = m.entered.filter((a) => a.rank <= 20);
    if (newTop20.length) out.push(zh ? `新进前 20：${newTop20.map((a) => `「${a.name}」(#${a.rank})`).join('、')}。` : `New in the top 20: ${newTop20.map((a) => `${a.name} (#${a.rank})`).join(', ')}.`);
    const jump = m.up[0];
    if (jump && jump.change >= 10) out.push(zh ? `涨幅最大：「${jump.name}」上升 ${jump.change} 位到 #${jump.rank}。` : `Biggest climb: ${jump.name}, up ${jump.change} to #${jump.rank}.`);
  }
  const pubs = publishers(apps.slice(0, 100));
  const lead = pubs[0];
  if (lead && lead.apps.length >= 3) out.push(zh ? `「${lead.artist}」在前 100 有 ${lead.apps.length} 个 App，最好 #${lead.best}。` : `${lead.artist} has ${lead.apps.length} apps in the top 100 (best #${lead.best}).`);
  const games = apps.slice(0, 100).filter((a) => a.genreId === 6014 || /games?|游戏/i.test(a.genre)).length;
  if (games) out.push(zh ? `前 100 里有 ${games} 个游戏。` : `${games} of the top 100 are games.`);
  return out;
}

export function toCSV(apps) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['rank', 'change', 'new', 'name', 'publisher', 'genre', 'price', 'currency', 'app_id', 'url'];
  return [head.join(','), ...apps.map((a) => [a.rank, a.change ?? '', a.isNew ? 'yes' : '', a.name, a.artist, a.genre, a.price, a.currency, a.id, a.url].map(esc).join(','))].join('\n');
}
