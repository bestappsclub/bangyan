// Rankeye web app (no framework). Hash routes: #/charts #/movers #/publishers #/app/<id> #/watch #/search/<q>
(() => {
'use strict';

const I18N = {
  zh: {
    navCharts: '榜单', navMovers: '排名异动', navPublishers: '发行商', navWatch: '竞品监控', search: '搜索 App 名称…',
    csv: '导出 CSV', updated: '更新于 {t}', compared: '对比 {t}', noCompare: '首次抓取，明天起显示排名变化',
    rank: '排名', change: '变化', app: 'App', genre: '分类', price: '价格', free: '免费', new: '新上榜', streak: '连续第一 {n} 天',
    up: '上升最多', down: '下降最多', entered: '新进榜', dropped: '跌出榜', insights: '榜单解读', none: '暂无',
    publisherApps: '{n} 个 App · 最好 #{b}', watch: '+ 监控', watching: '✓ 监控中', unwatch: '取消监控',
    rating: '评分', ratings: '{n} 个评分', version: '版本', size: '大小', released: '上架', updatedOn: '更新',
    history: '排名走势（近 30 天）', notes: '更新说明', screenshots: '截图', events: '动态', noHistory: '还没有这个 App 的排名记录。',
    evVersion: '发布新版本 {from} → {to}', evRank: '{chart} 排名 {from} → {to}', out: '榜外',
    watchEmpty: '还没有监控的 App。打开任意 App，点“+ 监控”。', watchList: '监控列表', results: '“{q}” 的搜索结果',
    loading: '加载中…', error: '出错了：{e}', openStore: '在 App Store 查看',
    foot: '数据来自 Apple 公开的 App Store 榜单和 iTunes 接口，每 3 小时更新。排名是相对位置，不代表下载量或收入；榜眼不提供下载、收入估算。',
  },
  en: {
    navCharts: 'Top Charts', navMovers: 'Rank Movers', navPublishers: 'Publishers', navWatch: 'Watchlist', search: 'Search apps…',
    csv: 'Export CSV', updated: 'Updated {t}', compared: 'vs {t}', noCompare: 'First snapshot — rank changes appear tomorrow',
    rank: 'Rank', change: 'Change', app: 'App', genre: 'Category', price: 'Price', free: 'Free', new: 'NEW', streak: '#1 for {n} days',
    up: 'Biggest climbs', down: 'Biggest falls', entered: 'New entries', dropped: 'Dropped out', insights: 'Insights', none: 'None yet',
    publisherApps: '{n} apps · best #{b}', watch: '+ Watch', watching: '✓ Watching', unwatch: 'Unwatch',
    rating: 'Rating', ratings: '{n} ratings', version: 'Version', size: 'Size', released: 'Released', updatedOn: 'Updated',
    history: 'Rank history (30 days)', notes: 'Release notes', screenshots: 'Screenshots', events: 'Activity', noHistory: 'No chart history for this app yet.',
    evVersion: 'New version {from} → {to}', evRank: '{chart} rank {from} → {to}', out: 'out',
    watchEmpty: 'No apps watched yet. Open any app and tap “+ Watch”.', watchList: 'Watchlist', results: 'Results for “{q}”',
    loading: 'Loading…', error: 'Something went wrong: {e}', openStore: 'View on the App Store',
    foot: 'Data: Apple’s public App Store charts and iTunes APIs, refreshed every 3 hours. Ranks are relative positions, not downloads or revenue; Rankeye doesn’t estimate either.',
  },
};

const state = {
  lang: localStorage.getItem('lang') || (/^zh/i.test(navigator.language) ? 'zh' : 'en'),
  country: localStorage.getItem('country') || 'us',
  chart: localStorage.getItem('chart') || 'free',
  genre: localStorage.getItem('genre') || '0',
  meta: null,
};
const t = (k, o = {}) => (I18N[state.lang][k] || k).replace(/\{(\w+)\}/g, (_, x) => o[x] ?? '');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (id) => document.getElementById(id);
const view = $('view');
const label = (pair) => (Array.isArray(pair) ? pair[state.lang === 'zh' ? 1 : 0] : pair);
const when = (ms) => new Date(ms).toLocaleString(state.lang === 'zh' ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const money = (v, cur) => (v ? new Intl.NumberFormat(state.lang === 'zh' ? 'zh-CN' : 'en-US', { style: 'currency', currency: cur || 'USD' }).format(v) : t('free'));
const query = () => `country=${state.country}&chart=${state.chart}&genre=${state.genre}&lang=${state.lang}`;

async function api(path, opts) {
  const res = await fetch(path, opts);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || res.status);
  return body;
}

/* ── chrome ── */
function paintChrome() {
  document.documentElement.lang = state.lang === 'zh' ? 'zh-CN' : 'en';
  document.querySelectorAll('[data-k]').forEach((el) => { el.textContent = t(el.dataset.k); });
  $('q').placeholder = t('search');
  $('lang').textContent = state.lang === 'zh' ? 'EN' : '中文';
  $('csv').textContent = t('csv');
  $('foot').textContent = t('foot');
  const m = state.meta;
  if (!m) return;
  $('country').innerHTML = Object.entries(m.countries).map(([k, v]) => `<option value="${k}" ${k === state.country ? 'selected' : ''}>${esc(label(v))}</option>`).join('');
  $('genre').innerHTML = Object.entries(m.genres).sort((a, b) => (a[0] === '0' ? -1 : b[0] === '0' ? 1 : label(a[1]).localeCompare(label(b[1]))))
    .map(([k, v]) => `<option value="${k}" ${k === String(state.genre) ? 'selected' : ''}>${esc(label(v))}</option>`).join('');
  $('chartSeg').innerHTML = Object.entries(m.charts).map(([k, v]) => `<button data-chart="${k}" class="${k === state.chart ? 'on' : ''}">${esc(state.lang === 'zh' ? v.zh : v.en)}</button>`).join('');
}

function setFilter(k, v) {
  state[k] = v;
  localStorage.setItem(k, v);
  paintChrome();
  route();
}
$('country').onchange = (e) => setFilter('country', e.target.value);
$('genre').onchange = (e) => setFilter('genre', e.target.value);
$('chartSeg').onclick = (e) => { const c = e.target.dataset.chart; if (c) setFilter('chart', c); };
$('lang').onclick = () => { state.lang = state.lang === 'zh' ? 'en' : 'zh'; localStorage.setItem('lang', state.lang); paintChrome(); route(); };
$('searchForm').onsubmit = (e) => { e.preventDefault(); const q = $('q').value.trim(); if (q) location.hash = `#/search/${encodeURIComponent(q)}`; };
$('csv').onclick = (e) => { e.preventDefault(); location.href = `/api/charts?${query()}&format=csv`; };

/* ── shared bits ── */
function changeBadge(a) {
  if (a.isNew) return `<span class="tag">${t('new')}</span>`;
  if (a.change === null || a.change === undefined) return '<span class="chg flat">—</span>';
  if (a.change > 0) return `<span class="chg up">▲ ${a.change}</span>`;
  if (a.change < 0) return `<span class="chg down">▼ ${-a.change}</span>`;
  return '<span class="chg flat">—</span>';
}
const appCell = (a) => `<div class="appcell"><img loading="lazy" src="${esc(a.icon)}" alt=""><div style="min-width:0"><div class="t">${esc(a.name)}</div><div class="s">${esc(a.artist || '')}</div></div></div>`;
const mini = (a, right = '') => `<a class="mini" href="#/app/${a.id}"><img loading="lazy" src="${esc(a.icon || '')}" alt=""><div style="min-width:0;flex:1"><div class="t">${esc(a.name || a.id)}</div><div class="muted">${right}</div></div></a>`;
const loading = () => { view.innerHTML = `<div class="loading">${t('loading')}</div>`; };
const showError = (e) => { view.innerHTML = `<div class="empty">${esc(t('error', { e: e.message }))}</div>`; };
function stamp(d) {
  $('stamp').textContent = d.takenAt ? `${t('updated', { t: when(d.takenAt) })} · ${d.comparedTo ? t('compared', { t: when(d.comparedTo) }) : t('noCompare')}` : '';
}

/* ── views ── */
async function chartsView() {
  loading();
  const d = await api(`/api/charts?${query()}`);
  stamp(d);
  view.innerHTML = `
    ${d.insights.length ? `<div class="card insights"><b>💡 ${t('insights')}</b><ul>${d.insights.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
    <div class="card"><table class="table"><thead><tr><th>${t('rank')}</th><th>${t('change')}</th><th>${t('app')}</th><th class="hide-sm">${t('genre')}</th><th class="hide-sm">${t('price')}</th></tr></thead>
    <tbody>${d.apps.map((a) => `<tr data-id="${a.id}">
      <td class="rank">${a.rank}</td>
      <td>${changeBadge(a)}${a.rank === 1 && d.topDays >= 2 ? ` <span class="tag streak">${t('streak', { n: d.topDays })}</span>` : ''}</td>
      <td>${appCell(a)}</td><td class="hide-sm muted">${esc(a.genre)}</td><td class="hide-sm muted">${money(a.price, a.currency)}</td></tr>`).join('')}</tbody></table></div>`;
  view.querySelector('tbody').onclick = (e) => { const tr = e.target.closest('tr'); if (tr) location.hash = `#/app/${tr.dataset.id}`; };
}

async function moversView() {
  loading();
  const d = await api(`/api/movers?${query()}`);
  stamp(d);
  const col = (title, list, right) => `<div class="card"><h3>${title}</h3>${list.length ? list.map((a) => mini(a, right(a))).join('') : `<div class="muted" style="padding:8px">${d.comparedTo ? t('none') : t('noCompare')}</div>`}</div>`;
  view.innerHTML = `<div class="grid4">
    ${col('📈 ' + t('up'), d.up, (a) => `#${a.rank} <span class="chg up">▲ ${a.change}</span>`)}
    ${col('📉 ' + t('down'), d.down, (a) => `#${a.rank} <span class="chg down">▼ ${-a.change}</span>`)}
    ${col('✨ ' + t('entered'), d.entered, (a) => `#${a.rank}`)}
    ${col('👋 ' + t('dropped'), d.dropped, (a) => `#${a.previousRank} → ${t('out')}`)}</div>`;
}

async function publishersView() {
  loading();
  const d = await api(`/api/publishers?${query()}`);
  stamp(d);
  view.innerHTML = `<div class="pubs">${d.publishers.map((p, i) => `<div class="card pub">
    <div style="display:flex;justify-content:space-between;gap:8px"><b>${i + 1}. ${esc(p.artist)}</b><span class="muted">${t('publisherApps', { n: p.apps.length, b: p.best })}</span></div>
    <div class="icons">${p.apps.slice(0, 12).map((a) => `<a href="#/app/${a.id}" title="#${a.rank} ${esc(a.name)}"><img loading="lazy" src="${esc(a.icon)}" alt=""></a>`).join('')}</div></div>`).join('')}</div>`;
}

function historyChart(history) {
  const colors = { free: '#4f46e5', paid: '#0891b2', grossing: '#db2777' };
  const series = Object.entries(history);
  if (!series.length) return `<div class="muted">${t('noHistory')}</div>`;
  const all = series.flatMap(([, s]) => s);
  const t0 = Math.min(...all.map((p) => p.t)), t1 = Math.max(...all.map((p) => p.t));
  const maxRank = Math.max(10, ...all.map((p) => p.rank));
  const W = 720, H = 220, L = 36, B = 22;
  const x = (tt) => L + (t1 === t0 ? (W - L) / 2 : ((tt - t0) / (t1 - t0)) * (W - L - 8));
  const y = (r) => 8 + ((r - 1) / (maxRank - 1)) * (H - B - 16);
  const ticks = [1, Math.round(maxRank / 2), maxRank];
  const lines = series.map(([key, s]) => {
    const [chart, genre] = key.split(':');
    const c = colors[chart] || '#888';
    const dash = genre !== '0' ? 'stroke-dasharray="5 4"' : '';
    const pts = s.map((p) => `${x(p.t).toFixed(1)},${y(p.rank).toFixed(1)}`).join(' ');
    return `<polyline fill="none" stroke="${c}" stroke-width="2.2" ${dash} points="${pts}"/>${s.length === 1 ? `<circle cx="${x(s[0].t)}" cy="${y(s[0].rank)}" r="4" fill="${c}"/>` : ''}`;
  }).join('');
  const legend = series.map(([key]) => {
    const [chart, genre] = key.split(':');
    const c = state.meta.charts[chart];
    return `<span><i style="background:${colors[chart]}"></i>${esc(state.lang === 'zh' ? c.zh : c.en)}${genre !== '0' ? ' · ' + esc(label(state.meta.genres[genre] || genre)) : ''}</span>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img">
    ${ticks.map((r) => `<line x1="${L}" x2="${W}" y1="${y(r)}" y2="${y(r)}" stroke="currentColor" opacity=".08"/><text x="4" y="${y(r) + 4}" font-size="11" fill="currentColor" opacity=".55">#${r}</text>`).join('')}
    ${lines}
    <text x="${L}" y="${H - 4}" font-size="11" fill="currentColor" opacity=".55">${when(t0)}</text>
    <text x="${W}" y="${H - 4}" font-size="11" fill="currentColor" opacity=".55" text-anchor="end">${when(t1)}</text>
  </svg><div class="legend">${legend}</div>`;
}

function eventText(e) {
  const d = e.detail || {};
  if (e.kind === 'version') return t('evVersion', { from: d.from, to: d.to });
  const c = state.meta.charts[d.chart];
  return t('evRank', { chart: c ? (state.lang === 'zh' ? c.zh : c.en) : d.chart, from: d.from ?? t('out'), to: d.to ?? t('out') });
}

async function appView(id) {
  loading();
  $('stamp').textContent = '';
  const d = await api(`/api/apps/${id}?country=${state.country}`);
  const a = d.app;
  const watching = d.watchedIn.includes(state.country);
  const date = (s) => (s ? new Date(s).toLocaleDateString(state.lang === 'zh' ? 'zh-CN' : 'en-US') : '—');
  view.innerHTML = `
    <div class="card apphead">
      <img src="${esc(a.icon)}" alt="">
      <div style="flex:1;min-width:0">
        <h1>${esc(a.name)}</h1>
        <div class="muted">${esc(a.artist)} · ${esc(a.genre)}</div>
        <div class="stats">
          <div><span class="muted">${t('rating')}</span><b>${a.rating ? '★ ' + a.rating.toFixed(1) : '—'}</b><span class="muted">${a.rating_count ? t('ratings', { n: a.rating_count.toLocaleString() }) : ''}</span></div>
          <div><span class="muted">${t('price')}</span><b>${money(a.price, a.currency)}</b></div>
          <div><span class="muted">${t('version')}</span><b>${esc(a.version || '—')}</b><span class="muted">${t('updatedOn')} ${date(a.version_date)}</span></div>
          <div><span class="muted">${t('size')}</span><b>${a.size ? (a.size / 1_048_576).toFixed(0) + ' MB' : '—'}</b></div>
          <div><span class="muted">${t('released')}</span><b>${date(a.released)}</b></div>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        <button id="watchBtn" class="${watching ? '' : 'primary'}">${watching ? t('watching') : t('watch')}</button>
        ${a.url ? `<a class="btn ghost" target="_blank" rel="noopener" href="${esc(a.url)}">${t('openStore')}</a>` : ''}
      </div>
    </div>
    <div class="card section"><h2>${t('history')}</h2>${historyChart(d.history)}</div>
    ${d.events.length ? `<div class="card section"><h2>${t('events')}</h2>${d.events.map((e) => `<div class="event"><span class="muted" style="width:120px">${when(e.at)}</span><span>${esc(eventText(e))}</span></div>`).join('')}</div>` : ''}
    ${a.notes ? `<div class="card section"><h2>${t('notes')}</h2><div class="notes">${esc(a.notes)}</div></div>` : ''}
    ${a.screenshots?.length ? `<div class="card section"><h2>${t('screenshots')}</h2><div class="shots">${a.screenshots.map((s) => `<img loading="lazy" src="${esc(s)}" alt="">`).join('')}</div></div>` : ''}`;
  $('watchBtn').onclick = async () => {
    await api('/api/watch', { method: watching ? 'DELETE' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, country: state.country }) });
    appView(id);
  };
}

async function watchView() {
  loading();
  $('stamp').textContent = '';
  const d = await api('/api/watch');
  view.innerHTML = d.watch.length ? `<div class="grid4" style="grid-template-columns:1fr 2fr">
    <div class="card"><h3>${t('watchList')}</h3>${d.watch.map((w) => mini(w, `${esc(label(state.meta.countries[w.country]))} · v${esc(w.version || '?')}`)).join('')}</div>
    <div class="card"><h3>${t('events')}</h3>${d.events.length ? d.events.map((e) => `<a class="event" href="#/app/${e.app_id}"><img src="${esc(e.icon || '')}" alt=""><div><b>${esc(e.name || e.app_id)}</b> · ${esc(eventText(e))}<div class="muted">${when(e.at)}</div></div></a>`).join('') : `<div class="muted" style="padding:8px">${t('none')}</div>`}</div></div>`
    : `<div class="empty">${t('watchEmpty')}</div>`;
}

async function searchView(q) {
  loading();
  $('stamp').textContent = '';
  $('q').value = q;
  const d = await api(`/api/search?q=${encodeURIComponent(q)}&country=${state.country}`);
  view.innerHTML = `<h3>${esc(t('results', { q }))}</h3><div class="card">${d.results.length ? d.results.map((a) => mini(a, `${esc(a.artist)} · ${esc(a.genre)}${a.rating ? ' · ★ ' + a.rating.toFixed(1) : ''}`)).join('') : `<div class="empty">${t('none')}</div>`}</div>`;
}

/* ── router ── */
async function route() {
  const [, page, arg] = (location.hash || '#/charts').split('/');
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#/${page}`));
  $('filters').classList.toggle('hide', !['charts', 'movers', 'publishers'].includes(page));
  try {
    if (page === 'movers') await moversView();
    else if (page === 'publishers') await publishersView();
    else if (page === 'app' && arg) await appView(arg);
    else if (page === 'watch') await watchView();
    else if (page === 'search' && arg) await searchView(decodeURIComponent(arg));
    else await chartsView();
    window.scrollTo(0, 0);
  } catch (e) {
    showError(e);
  }
}
window.addEventListener('hashchange', route);

api('/api/meta').then((m) => { state.meta = m; paintChrome(); route(); }).catch(showError);
paintChrome();
})();
