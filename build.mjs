#!/usr/bin/env node
// Static export: node build.mjs → dist/ (Chinese at the root, English under dist/en/).
// Every link is relative, so dist/ deploys as-is to GitHub Pages or Vercel (no config, no server).
// Env: DB_PATH (default rankeye.db), OUT_DIR (default dist), COUNTRY (default us), REPO_URL, SAMPLE=1 (adds a "sample data" banner),
// PUBLIC=1 (or "public": true in site.config.json) for the public site.
import { mkdirSync, rmSync, writeFileSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { scrubDeep } from './lib/scrub.mjs';
import { fileURLToPath } from 'node:url';
import { CHARTS, COUNTRIES } from './lib/core.mjs';
import { openStore } from './lib/store.mjs';
import { formatRange, shortNumber, DOWNLOADS_PER_RATING, GROSSING_CURVE } from './lib/estimate.mjs';
import { INCUMBENT_RULES } from './lib/rising.mjs';
import { tx, appStoreUrl, googlePlayUrl } from './lib/teardown.mjs';
import { loadTeardowns, chartView, risingView, teardownView } from './lib/site.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url));

export const T = {
  zh: {
    site: '榜眼', tagline: '值得做的 App：看榜、看涨、看拆解。下载和收入给估算区间，每篇拆解讲清楚给谁用、怎么收钱、评论里在骂什么。',
    nav: { index: '首页', charts: '榜单', rising: '在涨', teardowns: '拆解', method: '估算方法' },
    free: '免费榜', paid: '付费榜', grossing: '畅销榜',
    est: '估算', estNote: '估算：区间来自公开数据 + 我们写明的系数，不是真实后台数据。', sample: '示例数据：用于预览页面，排名历史和评分增量是模拟的。',
    rank: '排名', app: 'App', change: '变化', ratings: '评分数', perDay: '新评分/天', dl: '月下载（估算）', rev: '月流水（估算）',
    noData: '还没有快照。运行 node collect.mjs 后再 build。', accumulating: '数据积累中：排名变化需要两天以上快照，下载估算需要两天以上的评分快照。',
    updated: '更新于', compared: '对比', new: '新', risingTitle: '在涨', risingIntro: (d) => `过去 ${d} 天排名上升 + 评分增长最快的 App。默认去掉大厂和老牌头部。`,
    showBig: '也显示大厂/头部', score: '热度分', climb: '排名上升', from: '从', to: '到', notOnChart: '榜外',
    gapsTitle: '口碑缺口', gapsIntro: '排名靠前但评分低于 4.0：用户在用，但不满意。', gap: '缺口分',
    tdTitle: '拆解', tdIntro: '每篇：给谁用、替代了什么、用户从哪来、怎么收钱、评论里说什么、对手、小团队能不能做。',
    search: '搜索 App / 分类', who: '给谁用', replaced: '替代了什么', acquisition: '用户从哪来', money: '怎么收钱',
    reviews: '评论里说什么', likes: '喜欢', complaints: '抱怨', quotes: '原话标题', competitors: '对手', small: '小团队能做吗',
    verdict: { yes: '能', maybe: '能，但有运营/后端成本', no: '难' }, sources: '来源',
    ads: '广告证据（人工记录）', adsNone: '暂未记录。', unknown: '待补', unreviewed: '自动整理，未人工复核', reviewed: '已人工复核',
    recent: (n, d) => `最近 ${n} 条美区评论（${d}）`, lowShare: '1–2 星占比', avg: '平均', themes: '低分评论主题',
    model: { subscription: '订阅', 'one-time': '买断', iap: '内购', ads: '广告', free: '免费', mixed: '混合', unknown: '未知' },
    getApp: 'App Store 下载', gpSource: '安卓版来源（官网）', viewAll: '看全部', topRising: '今天涨得最快', latestTd: '拆解', tdBadge: '有拆解', storeLink: 'App Store',
    methodTitle: '估算方法', lang: 'English', langHref: 'en/', charts: '榜单', none: '暂无', count: (n) => `${n} 篇`,
  },
  en: {
    site: 'Rankeye', tagline: "What's worth building on the App Store: charts, risers, download and revenue estimates, and teardowns of who each app serves, how it charges and what reviewers complain about.",
    nav: { index: 'Home', charts: 'Charts', rising: 'Rising', teardowns: 'Teardowns', method: 'Method' },
    free: 'Top Free', paid: 'Top Paid', grossing: 'Top Grossing',
    est: 'estimate', estNote: 'Estimates: ranges from public data and the coefficients we publish, not real dashboard numbers.', sample: 'Sample data: for previewing the pages; rank history and rating growth are simulated.',
    rank: 'Rank', app: 'App', change: 'Change', ratings: 'Ratings', perDay: 'New ratings/day', dl: 'Downloads/mo (est.)', rev: 'Revenue/mo (est.)',
    noData: 'No snapshots yet. Run node collect.mjs, then build.', accumulating: 'Collecting: rank changes need two days of snapshots, download estimates two days of rating snapshots.',
    updated: 'Updated', compared: 'compared with', new: 'NEW', risingTitle: 'Rising', risingIntro: (d) => `Apps with the biggest rank climb and rating growth over the last ${d} days. Big incumbents are hidden by default.`,
    showBig: 'Show incumbents too', score: 'Score', climb: 'Climb', from: 'from', to: 'to', notOnChart: 'off chart',
    gapsTitle: 'Sentiment gaps', gapsIntro: 'High on the chart but rated under 4.0: people use it and are unhappy.', gap: 'Gap',
    tdTitle: 'Teardowns', tdIntro: "Each one: who it's for, what it replaced, how users arrive, how it charges, what reviews say, competitors, whether a small team can do it.",
    search: 'Search app or category', who: "Who it's for", replaced: 'What it replaced', acquisition: 'How users arrive', money: 'How it charges',
    reviews: 'What reviews say', likes: 'Likes', complaints: 'Complaints', quotes: 'Review headlines', competitors: 'Competitors', small: 'Can a small team do it?',
    verdict: { yes: 'Yes', maybe: 'Yes, with ops or backend cost', no: 'Hard' }, sources: 'Sources',
    ads: 'Ad evidence (recorded by hand)', adsNone: 'None recorded yet.', unknown: 'To fill', unreviewed: 'Auto-extracted, not reviewed yet', reviewed: 'Reviewed by a person',
    recent: (n, d) => `${n} most recent US reviews (${d})`, lowShare: '1–2★ share', avg: 'Average', themes: 'Low-star themes',
    model: { subscription: 'Subscription', 'one-time': 'One-time', iap: 'In-app purchases', ads: 'Ads', free: 'Free', mixed: 'Mixed', unknown: 'Unknown' },
    getApp: 'Get on the App Store', gpSource: 'Android version listed on the official site', viewAll: 'View all', topRising: 'Rising fastest today', latestTd: 'Teardowns', tdBadge: 'Teardown', storeLink: 'App Store',
    methodTitle: 'How we estimate', lang: '中文', langHref: '../', charts: 'Charts', none: 'None', count: (n) => `${n} teardowns`,
  },
};

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');
const fmtTime = (ms) => (ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '');

export function layout({ lang, rel, title, active, body, sample, alt, t: strings }) {
  const t = strings || T[lang];
  const nav = Object.entries({ index: 'index.html', charts: 'charts.html', rising: 'rising.html', teardowns: 'teardowns/index.html', method: 'method.html' })
    .map(([k, href]) => `<a href="${rel}${href}"${k === active ? ' aria-current="page"' : ''}>${t.nav[k]}</a>`).join('');
  const other = lang === 'zh' ? `${rel}en/${alt}` : `${rel}../${alt}`;
  return `<!doctype html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${t.site}</title>
<meta name="description" content="${esc(t.tagline)}">
<link rel="stylesheet" href="${rel}${lang === 'en' ? '../' : ''}assets/site.css">
<link rel="icon" href="${rel}${lang === 'en' ? '../' : ''}assets/icon.svg">
</head>
<body>
<header class="top"><div class="wrap">
<a class="brand" href="${rel}index.html"><img src="${rel}${lang === 'en' ? '../' : ''}assets/icon.svg" alt="" width="26" height="26">${t.site}</a>
<nav>${nav}</nav>
<a class="lang" href="${other}" hreflang="${lang === 'zh' ? 'en' : 'zh'}">${T[lang].lang}</a>
</div></header>
${sample ? `<div class="banner">${esc(t.sample)}</div>` : ''}
<main class="wrap">
<p class="datasrc">${esc(t.dataLabel || '')}</p>
${body}
</main>
<footer class="wrap"><p>${esc(t.estNote)} <a href="${rel}method.html">${t.nav.method}</a></p><p>Data: Apple iTunes RSS + Lookup (public). Not affiliated with Apple.</p></footer>
<script src="${rel}${lang === 'en' ? '../' : ''}assets/site.js"></script>
</body>
</html>
`;
}

const icon = (src, size = 40) => (src ? `<img class="icon" src="${esc(src)}" alt="" width="${size}" height="${size}" loading="lazy">` : `<span class="icon ph" style="width:${size}px;height:${size}px"></span>`);
const changeCell = (a, t) => (a.isNew ? `<span class="chg new">${t.new}</span>` : a.change > 0 ? `<span class="chg up">▲${a.change}</span>` : a.change < 0 ? `<span class="chg down">▼${-a.change}</span>` : '<span class="chg">–</span>');
const estTag = (t) => `<span class="tag est">${t.est}</span>`;

const AS_ICON = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="8" cy="8" r="7.2"/><path d="M5.3 11.6 8.9 5.2M10.7 11.6 7.1 5.2M4.4 9.4h7.2"/></svg>';
/** Small App Store link for table rows and cards. */
const asLink = (id, ctx) => `<a class="aslink" href="${esc(appStoreUrl(id, ctx.country))}" rel="noopener" title="App Store" aria-label="App Store">${AS_ICON}<span>App Store</span></a>`;

function appCell(a, ctx) {
  const { tdIds, rel, t } = ctx;
  const td = tdIds.has(a.id) ? ` <a class="tag built" href="${rel}teardowns/${a.id}.html">${t.tdBadge}</a>` : '';
  return `<div class="appcell">${icon(a.icon)}<div><a href="${esc(appStoreUrl(a.id, ctx.country))}" rel="noopener">${esc(a.name)}</a>${td}<small>${esc(a.artist || '')}${a.genre ? ` · ${esc(a.genre)}` : ''} ${asLink(a.id, ctx)}</small></div></div>`;
}

function chartTable(view, ctx) {
  const { t } = ctx;
  const g = view.chart === 'grossing';
  const rows = view.apps.map((a) => `<tr><td class="num">${a.rank}</td><td>${changeCell(a, t)}</td><td>${appCell(a, ctx)}</td>
<td class="num">${a.ratingCount != null ? shortNumber(a.ratingCount) : '–'}</td><td class="num">${a.ratingsPerDay ?? '–'}</td>
<td class="num">${formatRange(a.downloads)}</td>${g ? `<td class="num">${formatRange(a.revenue, { money: true })}</td>` : ''}</tr>`).join('\n');
  return `<div class="tablewrap"><table><thead><tr><th>${t.rank}</th><th>${t.change}</th><th>${t.app}</th><th>${t.ratings}</th><th>${t.perDay}</th><th>${t.dl} ${estTag(t)}</th>${g ? `<th>${t.rev} ${estTag(t)}</th>` : ''}</tr></thead>
<tbody>${rows}</tbody></table></div>`;
}

function chartsPage(views, ctx) {
  const { t } = ctx;
  const tabs = Object.keys(CHARTS).map((c, i) => `<button role="tab" data-tab="${c}" aria-selected="${i === 0}">${t[c]}</button>`).join('');
  const panels = Object.keys(CHARTS).map((c, i) => {
    const v = views[c];
    const meta = v ? `<p class="meta">${t.updated} ${fmtTime(v.takenAt)}${v.comparedAt ? ` · ${t.compared} ${fmtTime(v.comparedAt)}` : ''}</p>` : '';
    return `<section role="tabpanel" data-panel="${c}"${i ? ' hidden' : ''}>${meta}${v ? chartTable(v, ctx) : `<p class="empty">${t.noData}</p>`}</section>`;
  }).join('\n');
  return `<h1>${t.charts} · ${esc(COUNTRIES[ctx.country]?.[ctx.lang === 'zh' ? 1 : 0] || ctx.country)}</h1>
<p class="lead">${t.estNote}</p>
<div class="tabs" role="tablist">${tabs}</div>${panels}`;
}

function rankMove(a, t) {
  const b = a.bestClimb;
  if (!b) return '';
  return `${t[b.chart]} ${b.from ? `#${b.from}` : t.notOnChart} → #${b.to}`;
}

function risingRows(list, ctx, { compact = false } = {}) {
  const { t } = ctx;
  return list.map((a) => `<tr class="${a.incumbent ? 'incumbent' : ''}"${a.incumbent ? ' hidden' : ''}><td class="num idx"></td><td>${appCell(a, ctx)}</td>
<td class="nowrap">${esc(rankMove(a, t)) || '–'}</td><td class="num">${a.ratingsPerDay ?? '–'}</td>${compact ? '' : `<td class="num">${formatRange(a.downloads)}</td><td class="num">${formatRange(a.revenue, { money: true })}</td>`}<td class="num strong">${a.score}</td></tr>`).join('\n');
}

function risingTable(list, ctx, opts = {}) {
  const { t } = ctx;
  return `<div class="tablewrap"><table class="rising"><thead><tr><th>#</th><th>${t.app}</th><th>${t.climb}</th><th>${t.perDay}</th>${opts.compact ? '' : `<th>${t.dl} ${estTag(t)}</th><th>${t.rev} ${estTag(t)}</th>`}<th>${t.score}</th></tr></thead>
<tbody>${risingRows(list, ctx, opts)}</tbody></table></div>`;
}

function risingPage(rv, ctx) {
  const { t } = ctx;
  if (!rv.all.length) return `<h1>${t.risingTitle}</h1><p class="empty">${rv.latestAt ? t.accumulating : t.noData}</p>`;
  const gaps = rv.gaps.length ? `<h2>${t.gapsTitle}</h2><p class="lead">${t.gapsIntro}</p><div class="tablewrap"><table><thead><tr><th>${t.rank}</th><th>${t.app}</th><th>★</th><th>${t.ratings}</th><th>${t.gap}</th></tr></thead><tbody>
${rv.gaps.map((a) => `<tr><td class="num">${a.ranks.free ? `${t.free} #${a.ranks.free}` : `${t.grossing} #${a.ranks.grossing}`}</td><td>${appCell(a, ctx)}</td><td class="num">${a.rating?.toFixed(1) ?? '–'}</td><td class="num">${shortNumber(a.ratingCount)}</td><td class="num strong">${a.gap}</td></tr>`).join('\n')}
</tbody></table></div>` : '';
  return `<h1>${t.risingTitle}</h1>
<p class="lead">${t.risingIntro(rv.baselineDays || '–')}</p>
<p class="meta">${t.updated} ${fmtTime(rv.latestAt)}${rv.baselineAt ? ` · ${t.compared} ${fmtTime(rv.baselineAt)}` : ''}</p>
<label class="toggle"><input type="checkbox" id="show-incumbents"> ${t.showBig} (${rv.all.length - rv.indie.length})</label>
${risingTable(rv.all, ctx)}
${gaps}`;
}

const list = (items, t) => (items?.length ? `<ul>${items.map((x) => `<li>${esc(tx(x, t.lang))}</li>`).join('')}</ul>` : `<p class="muted">${t.unknown}</p>`);
const para = (v, t) => (v ? `<p>${esc(tx(v, t.lang))}</p>` : `<p class="muted">${t.unknown}</p>`);

function teardownPage(v, ctx) {
  const { t } = ctx;
  const m = v.monetization || {};
  const rs = v.reviewSummary;
  const prices = m.prices?.length ? `<table class="mini"><tbody>${m.prices.map((p) => `<tr><td>${esc(p.product)}</td><td class="num">${esc(p.price)}</td></tr>`).join('')}</tbody></table>` : '';
  const live = v.live ? `<p class="meta">★ ${v.live.rating?.toFixed?.(2) ?? '–'} · ${shortNumber(v.live.ratingCount)} ${t.ratings} · v${esc(v.live.version || '')}</p>` : '';
  const est = v.estimates?.downloads ? `<p class="meta">${t.dl}: ${formatRange(v.estimates.downloads)} ${estTag(t)} · ${t.perDay}: ${v.estimates.ratingsPerDay}</p>` : '';
  const reviewData = rs?.count ? `<div class="card"><h3>${t.recent(rs.count, day(rs.fetchedAt))}</h3>
<p>${t.avg} ★${rs.average} · ${t.lowShare} ${Math.round(rs.lowShare * 100)}%</p>
${rs.themes.length ? `<p><b>${t.themes}</b>: ${rs.themes.slice(0, 5).map((x) => `${esc(x[t.lang])} (${x.count})`).join(' · ')}</p>` : ''}
${rs.lowQuotes.length ? `<p><b>${t.quotes}</b>: ${rs.lowQuotes.map((q) => `“${esc(q)}”`).join(' ')}</p>` : ''}</div>` : '';
  const comps = v.competitors?.length ? `<ul>${v.competitors.map((c) => `<li>${c.id ? `<a href="https://apps.apple.com/app/id${esc(c.id)}">${esc(c.name)}</a>` : esc(c.name)}</li>`).join('')}</ul>` : `<p class="muted">${t.unknown}</p>`;
  const sources = `<ul class="sources">${v.sources.map((s) => `<li>${s.url ? `<a href="${esc(s.url)}" rel="noopener">${esc(s.label)}</a>` : esc(s.label)} · ${esc(s.date)}</li>`).join('')}${rs?.count ? `<li>App Store customer reviews RSS · ${day(rs.fetchedAt)}</li>` : ''}</ul>`;
  return `<p class="crumbs"><a href="index.html">${t.tdTitle}</a></p>
<div class="tdhead">${icon(v.live?.icon, 72)}<div><div class="titlerow"><h1>${esc(v.name)}</h1><div class="getapp"><a class="btn store" href="${esc(appStoreUrl(v.id, ctx.country))}" rel="noopener">${AS_ICON}${t.getApp}</a>${v.googlePlay ? `<a class="btn play" href="${esc(googlePlayUrl(v.googlePlay.id))}" rel="noopener" title="${esc(`${t.gpSource}: ${v.googlePlay.source} (${v.googlePlay.checked})`)}">Google Play</a>` : ''}</div></div><p class="meta">${esc(v.publisher || '')}${v.category ? ` · ${esc(v.category)}` : ''}</p>${live}${est}
<p><span class="tag ${v.reviewed ? 'ok' : 'warn'}">${v.reviewed ? t.reviewed : t.unreviewed}</span></p></div></div>
${v.summary ? `<p class="lead">${esc(tx(v.summary, ctx.lang))}</p>` : ''}
${ctx.ours ? ctx.ours.section(v, ctx) : ''}
<div class="grid2">
<section class="card"><h2>${t.who}</h2>${para(v.audience, t)}</section>
<section class="card"><h2>${t.replaced}</h2>${para(v.replaced, t)}</section>
<section class="card"><h2>${t.acquisition}</h2>${list(v.acquisition, t)}</section>
<section class="card"><h2>${t.money}</h2><p><b>${t.model[m.model || 'unknown']}</b></p>${prices}${m.note ? para(m.note, t) : ''}</section>
</div>
<section class="card"><h2>${t.reviews}</h2>
<div class="grid2"><div><h3>${t.likes}</h3>${list(v.reviews?.likes, t)}</div><div><h3>${t.complaints}</h3>${list(v.reviews?.complaints, t)}</div></div>
${v.reviews?.quotes?.length ? `<p class="quotes">${v.reviews.quotes.map((q) => `“${esc(q)}”`).join(' ')}</p>` : ''}
${reviewData}</section>
<div class="grid2">
<section class="card"><h2>${t.competitors}</h2>${comps}</section>
<section class="card"><h2>${t.small}</h2><p><b>${t.verdict[v.smallTeam?.verdict] || t.unknown}</b></p>${v.smallTeam?.why ? para(v.smallTeam.why, t) : ''}</section>
</div>
<section class="card"><h2>${t.ads}</h2>${v.ads?.evidence ? `<p>${esc(v.ads.evidence)} · ${esc(v.ads.checked || '')}</p>` : `<p class="muted">${t.adsNone}</p>`}</section>
<section class="card"><h2>${t.sources}</h2>${sources}<p class="meta">${t.updated} ${esc(v.updated)}</p></section>`;
}

function tdCard(v, ctx, rel = '') {
  const { t } = ctx;
  return `<div class="tdcard" data-q="${esc(`${v.name} ${v.category || ''} ${ctx.ours ? ctx.ours.searchText(v) : ''}`.toLowerCase())}"><a class="cover" href="${rel}${v.id}.html" aria-label="${esc(v.name)}"></a>${icon(v.live?.icon, 48)}<div><b>${esc(v.name)}</b><small>${esc(v.category || '')}${v.monetization?.model && v.monetization.model !== 'unknown' ? ` · ${t.model[v.monetization.model]}` : ''}</small>${ctx.ours ? ctx.ours.cardLine(v, ctx) : ''}<small class="cardlinks">${asLink(v.id, ctx)}${v.googlePlay ? ` <a class="aslink" href="${esc(googlePlayUrl(v.googlePlay.id))}" rel="noopener">Google Play</a>` : ''}</small></div></div>`;
}

function teardownIndex(views, ctx) {
  const { t } = ctx;
  return `<h1>${t.tdTitle} <small class="muted">${t.count(views.length)}</small></h1><p class="lead">${t.tdIntro}</p>
<input type="search" id="td-search" placeholder="${esc(t.search)}" aria-label="${esc(t.search)}">
<div class="tdgrid">${[...views].sort((a, b) => (b.reviewed - a.reviewed) || (!!b.live?.icon - !!a.live?.icon) || a.name.localeCompare(b.name)).map((v) => tdCard(v, ctx)).join('\n')}</div>`;
}

function indexPage({ rv, views, ctx, charts }) {
  const { t } = ctx;
  const top = rv.indie.slice(0, 8);
  const rankTd = (a, b) => (b.reviewed - a.reviewed) || (!!b.live?.icon - !!a.live?.icon) || (ctx.ours ? ctx.ours.compare(a, b) : 0) || a.name.localeCompare(b.name);
  const built = [...views].sort(rankTd).slice(0, 12);
  const gross = charts.grossing?.apps.slice(0, 5) || [];
  return `<section class="hero"><h1>${t.site}</h1><p>${t.tagline}</p></section>
<h2>${t.topRising} <a class="more" href="rising.html">${t.viewAll} →</a></h2>
${top.length ? risingTable(top, ctx, { compact: true }) : `<p class="empty">${rv.latestAt ? t.accumulating : t.noData}</p>`}
<h2>${t.latestTd} <a class="more" href="teardowns/index.html">${t.viewAll} (${views.length}) →</a></h2>
<div class="tdgrid">${built.map((v) => tdCard(v, ctx, 'teardowns/')).join('\n')}</div>
<h2>${t.grossing} <a class="more" href="charts.html">${t.viewAll} →</a></h2>
${gross.length ? `<div class="tablewrap"><table><thead><tr><th>${t.rank}</th><th>${t.app}</th><th>${t.rev} ${estTag(t)}</th></tr></thead><tbody>${gross.map((a) => `<tr><td class="num">${a.rank}</td><td>${appCell(a, ctx)}</td><td class="num">${formatRange(a.revenue, { money: true })}</td></tr>`).join('')}</tbody></table></div>` : `<p class="empty">${t.noData}</p>`}`;
}

function methodPage(ctx) {
  const zh = ctx.lang === 'zh';
  const k = DOWNLOADS_PER_RATING;
  const c = GROSSING_CURVE;
  const r = INCUMBENT_RULES;
  const body = zh ? `
<h1>估算方法</h1>
<p class="lead">所有下载和收入数字都是<b>估算</b>，以区间显示。我们没有第三方样本面板，只用 Apple 公开数据加下面写明的系数。系数还没有用真实的后台数据校准过。</p>
<h2>月下载 ≈ 新增评分 × 系数</h2>
<p>每天用 iTunes Lookup 记一次美区 <code>userRatingCount</code>。新增评分/天 = 两次快照的差 ÷ 天数（最多看 30 天；评分数变少视为重置，不估算）。</p>
<p>月下载 = 新增评分/天 × 30 × K。K 取 <b>${k.low}–${k.high}</b>（中值 ${k.mid}）：只有很小一部分下载的人会去打分。会弹系统评分框的 App 偏低端，不弹的偏高端。</p>
<h2>月流水 ≈ 畅销榜排名的幂律曲线</h2>
<p>美区畅销榜（全部 App，iPhone）日流水 ≈ A × 排名<sup>−b</sup>（Garg &amp; Telang 2013 用的同一种形状）。低：A=$${shortNumber(c.low.a)}, b=${c.low.b}；高：A=$${shortNumber(c.high.a)}, b=${c.high.b}。月流水 = 日流水 × 30，是苹果分成前的总额。其他国家乘一个粗略比例（日本 0.6、英国 0.15 等）。只在 App 进了畅销榜前 100 时显示。</p>
<h2>在涨</h2>
<p>热度分 = 排名上升分 + 评分增速分。排名上升分 = Σ log2(之前排名 ÷ 现在排名) × 10（不在榜按 201 算，下降算 0）；评分增速分 = 20 × log10(1 + 新增评分/天)。比较的是约 7 天前的快照；不够 7 天就用最早的一次（至少 20 小时前）。</p>
<p>默认去掉大厂和头部：发行商在大厂名单里，或评分数 ≥ ${shortNumber(r.maxRatings)}，或上架超过 ${r.oldYears} 年且评分数 ≥ ${shortNumber(r.oldMaxRatings)}。</p>
<h2>口碑缺口</h2>
<p>(5 − 评分) × (101 − 排名)，只看前 100、评分 &lt; 4.0、评分数 ≥ 50 的 App。</p>
<h2>拆解</h2>
<p>拆解由规则从调研笔记整理，加上 Apple 公开的评论 RSS 规则统计，不调用联网大模型。没人复核过的拆解标「自动整理，未人工复核」，缺的字段写「待补」。广告证据只人工填写，不抓 Meta 广告库或 TikTok。</p>`
    : `
<h1>How we estimate</h1>
<p class="lead">Every download and revenue number is an <b>estimate</b>, shown as a range. We have no third-party panel: only Apple's public data and the coefficients below, which haven't yet been calibrated against real dashboard data.</p>
<h2>Downloads/month ≈ new ratings × a coefficient</h2>
<p>Once a day we record the US <code>userRatingCount</code> from iTunes Lookup. New ratings/day = difference between snapshots ÷ days (up to 30 days; a falling count means a reset and gives no estimate).</p>
<p>Downloads/month = new ratings/day × 30 × K, with K = <b>${k.low}–${k.high}</b> (mid ${k.mid}): only a small share of people who download an app rate it. Apps that show the system rating prompt sit at the low end.</p>
<h2>Revenue/month ≈ a power law on the top-grossing rank</h2>
<p>US top grossing (all apps, iPhone) daily revenue ≈ A × rank<sup>−b</sup> (the shape Garg &amp; Telang 2013 used). Low: A=$${shortNumber(c.low.a)}, b=${c.low.b}; high: A=$${shortNumber(c.high.a)}, b=${c.high.b}. Monthly = daily × 30, gross before Apple's cut. Other countries use a rough scale (Japan 0.6, UK 0.15, …). Shown only for apps in the top-grossing 100.</p>
<h2>Rising</h2>
<p>Score = climb points + rating-velocity points. Climb = Σ log2(previous rank ÷ rank) × 10 (off chart counts as 201, a fall as 0); velocity = 20 × log10(1 + new ratings/day). We compare with the snapshot about 7 days earlier, or the oldest one at least 20 hours old.</p>
<p>Incumbents are hidden by default: a big publisher, ≥ ${shortNumber(r.maxRatings)} ratings, or older than ${r.oldYears} years with ≥ ${shortNumber(r.oldMaxRatings)} ratings.</p>
<h2>Sentiment gap</h2>
<p>(5 − rating) × (101 − rank), for top-100 apps rated under 4.0 with at least 50 ratings.</p>
<h2>Teardowns</h2>
<p>Teardowns are extracted by rules from research notes, plus a rule-based count over Apple's public review RSS. No network LLM. Unchecked teardowns are labelled "auto-extracted, not reviewed yet" and missing fields say "to fill". Ad evidence is filled in by hand only; we don't scrape Meta's Ad Library or TikTok.</p>`;
  return body;
}

const CSS = `:root{--bg:#fbfaf7;--fg:#1d1d1f;--muted:#6b6b70;--line:#e6e3dc;--card:#fff;--accent:#c2410c;--accent-soft:#fff3eb;--up:#15803d;--down:#b91c1c;--ok:#166534;--warn:#92400e}
@media (prefers-color-scheme:dark){:root{--bg:#141414;--fg:#f2f2f2;--muted:#a1a1a6;--line:#2c2c2e;--card:#1c1c1e;--accent:#fb923c;--accent-soft:#2a1d14;--up:#4ade80;--down:#f87171;--ok:#86efac;--warn:#fcd34d}}
*{box-sizing:border-box}body{margin:0;overflow-wrap:anywhere;background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Noto Sans SC","Segoe UI",sans-serif}
a{color:inherit}a:hover{color:var(--accent)}.wrap{max-width:1080px;margin:0 auto;padding:0 16px}
.top{border-bottom:1px solid var(--line);background:var(--card);position:sticky;top:0;z-index:5}.top .wrap{display:flex;align-items:center;gap:20px;height:56px}
.brand{display:flex;gap:8px;align-items:center;font-weight:700;text-decoration:none;font-size:17px}nav{display:flex;gap:16px;overflow-x:auto;flex:1;min-width:0;scrollbar-width:none}nav a{text-decoration:none;color:var(--muted);white-space:nowrap}nav a[aria-current]{color:var(--fg);font-weight:600}
.lang{text-decoration:none;font-size:13px;border:1px solid var(--line);border-radius:999px;padding:2px 10px;white-space:nowrap}
.banner{background:var(--accent-soft);color:var(--accent);text-align:center;padding:6px 16px;font-size:13px}
h1{font-size:28px;line-height:1.25;margin:28px 0 8px}h2{font-size:19px;margin:28px 0 10px;display:flex;align-items:baseline;gap:12px}h3{font-size:15px;margin:12px 0 6px}
.more{font-size:13px;font-weight:400;color:var(--muted);margin-left:auto;text-decoration:none}.lead{color:var(--muted);max-width:760px}.meta{color:var(--muted);font-size:13px;margin:4px 0}.muted{color:var(--muted)}
.hero{padding:16px 0 4px}.hero h1{font-size:34px}.hero p{font-size:17px;color:var(--muted);max-width:640px}
.tablewrap{overflow-x:auto;border:1px solid var(--line);border-radius:12px;background:var(--card)}table{border-collapse:collapse;width:100%;font-size:14px}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle}th{font-size:12px;color:var(--muted);font-weight:500;white-space:nowrap;background:var(--card)}tr:last-child td{border-bottom:0}
.rising tbody{counter-reset:row}.rising tbody tr:not([hidden]){counter-increment:row}.idx::before{content:counter(row)}.nowrap{white-space:nowrap}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.strong{font-weight:700}
.appcell{display:flex;gap:10px;align-items:center;min-width:220px}.appcell a{text-decoration:none;font-weight:600}.appcell small{display:block;color:var(--muted);font-size:12px}
.icon{border-radius:22%;flex:none;border:1px solid var(--line);background:var(--line)}.ph{display:inline-block}
.chg{font-size:12px;color:var(--muted);white-space:nowrap}.chg.up{color:var(--up)}.chg.down{color:var(--down)}.chg.new{color:var(--accent);font-weight:700}
.tag{display:inline-block;font-size:11px;border-radius:6px;padding:1px 6px;font-weight:600;text-decoration:none;vertical-align:middle}.tag.est{background:var(--line);color:var(--muted)}
.tag.built{background:var(--accent);color:#fff}.tag.ok{background:#dcfce7;color:var(--ok)}.tag.warn{background:#fef3c7;color:var(--warn)}
@media (prefers-color-scheme:dark){.tag.ok{background:#14301f}.tag.warn{background:#33270f}.tag.built{color:#111}}
.tabs{display:flex;gap:6px;margin:14px 0}.tabs button{font:inherit;border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:999px;padding:5px 14px;cursor:pointer}.tabs button[aria-selected=true]{background:var(--fg);color:var(--bg)}
.toggle{display:inline-flex;gap:6px;align-items:center;margin:6px 0 12px;font-size:14px}
.empty{padding:28px;border:1px dashed var(--line);border-radius:12px;color:var(--muted);text-align:center}
.tdgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}.tdcard{display:flex;gap:10px;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--card);text-decoration:none}
.datasrc{margin:14px 0 -14px;font-size:12.5px;color:var(--muted)}
.aslink{display:inline-flex;align-items:center;gap:3px;font-size:11px;color:var(--muted);text-decoration:none;border:1px solid var(--line);border-radius:999px;padding:0 6px;margin-left:4px;vertical-align:1px;white-space:nowrap}.aslink:hover{color:var(--accent);border-color:var(--accent)}
.titlerow{display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px}.getapp{display:flex;gap:8px;flex-wrap:wrap}
.btn{display:inline-flex;align-items:center;gap:6px;font-weight:600;font-size:14px;text-decoration:none;border-radius:10px;padding:8px 14px;white-space:nowrap}.btn.store{background:#0a84ff;color:#fff}.btn.store:hover{background:#0060df;color:#fff}.btn.store svg{width:16px;height:16px}.btn.play{border:1px solid var(--line);background:var(--card);color:var(--fg)}
.tdcard{position:relative}.tdcard .cover{position:absolute;inset:0;border-radius:12px}.tdcard .cardlinks{position:relative;margin-top:4px}.tdcard .cardlinks .aslink{margin-left:0}
.tdcard small{display:block;color:var(--muted);font-size:12px}.tdcard .ourname{color:var(--accent)}.tdcard[hidden]{display:none}
#td-search{width:100%;max-width:420px;font:inherit;padding:8px 12px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--fg);margin:6px 0 14px}
.tdhead{display:flex;gap:16px;align-items:flex-start;margin-top:8px}.tdhead>div{min-width:0}.tdhead h1{margin:0 0 4px}.crumbs{margin:18px 0 0;font-size:13px;color:var(--muted)}
.card{border:1px solid var(--line);border-radius:12px;background:var(--card);padding:4px 16px 12px;margin:12px 0}.card h2{margin:12px 0 6px;font-size:16px}.card.accent{border-color:var(--accent);background:var(--accent-soft)}
.grid2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}.grid2 .card{margin:0}.grid2+.card,.card+.grid2{margin-top:12px}
.lesson{max-width:760px}.lesson h1{font-size:26px}.lesson h2{display:block}.lesson li.sub{margin-left:20px;list-style:circle}.lesson pre{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px}.lesson pre code{background:none;padding:0}blockquote{margin:8px 0;padding:4px 12px;border-left:3px solid var(--line);color:var(--muted)}
.takeaway{border-top:1px solid var(--line);margin-top:8px}.takeaway h3{font-size:14px}.takeaway ul{margin:4px 0}
.mini td{border:0;padding:2px 8px 2px 0}.quotes{color:var(--muted);font-style:italic}.sources{font-size:13px}code{font-size:12.5px;background:var(--line);padding:1px 5px;border-radius:5px}
footer{color:var(--muted);font-size:12.5px;padding:28px 16px 40px;border-top:1px solid var(--line);margin-top:40px}
@media (max-width:700px){.grid2{grid-template-columns:minmax(0,1fr)}.tdhead .icon{width:56px;height:56px}h1{font-size:24px}.hero h1{font-size:28px}.top .wrap{gap:12px}.brand span{display:none}}`;

const JS = `(()=>{const q=(s)=>document.querySelectorAll(s);
q('.tabs button').forEach((b)=>b.addEventListener('click',()=>{q('.tabs button').forEach((x)=>x.setAttribute('aria-selected',x===b));q('[data-panel]').forEach((p)=>{p.hidden=p.dataset.panel!==b.dataset.tab});}));
const cb=document.getElementById('show-incumbents');if(cb){const f=()=>q('tr.incumbent').forEach((r)=>{r.hidden=!cb.checked});cb.addEventListener('change',f);f();}
const s=document.getElementById('td-search');if(s)s.addEventListener('input',()=>{const v=s.value.trim().toLowerCase();q('.tdcard').forEach((c)=>{c.hidden=v&&!c.dataset.q.includes(v)});});})();`;

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#c2410c"/><path d="M14 46h8V30h-8zm14 0h8V18h-8zm14 0h8V36h-8z" fill="#fff"/></svg>`;

/** Writes the site. Returns the list of files written (relative to outDir). */
export function buildSite({ store, teardownDir = join(ROOT, 'teardowns'), ours = null, outDir = join(ROOT, 'dist'), country = 'us', repoUrl = null, sample = false, now = Date.now(), log = () => {} }) {
  const { teardowns, errors } = loadTeardowns(teardownDir);
  errors.forEach((e) => log(`teardown skipped: ${e}`));
  const charts = Object.fromEntries(Object.keys(CHARTS).map((c) => [c, store ? chartView(store, country, c) : null]));
  const rv = store ? risingView(store, country, { now }) : { all: [], indie: [], gaps: [], latestAt: null };
  // Public mode (no `ours` hook): any private notes on a teardown are dropped before rendering.
  const publicView = (t) => ({ ...t, ours: undefined, sources: (t.sources || []).filter((x) => !x.path) });
  const views = teardowns.map((t) => teardownView(store, scrubDeep(ours ? t : publicView(t)), country));
  const hook = ours ? ours.prepare({ views, esc, layout }) : null;
  const tdIds = new Set(teardowns.map((t) => t.id));
  rmSync(outDir, { recursive: true, force: true });
  const written = [];
  const write = (rel, content) => {
    const p = join(outDir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
    written.push(rel);
  };
  write('assets/site.css', CSS);
  write('assets/site.js', JS);
  write('assets/icon.svg', ICON);
  write('.nojekyll', '');
  for (const lang of ['zh', 'en']) {
    const base = lang === 'zh' ? '' : 'en/';
    const cc = COUNTRIES[country] ? country : 'us';
    const dataLabel = lang === 'zh' ? `数据来自${cc === 'us' ? '美区' : `${COUNTRIES[cc][1]}区`} App Store（iOS）` : `Data: ${cc === 'us' ? 'US' : COUNTRIES[cc][0]} App Store (iOS)`;
    const t = { ...T[lang], ...(hook?.strings[lang] || {}), lang, dataLabel };
    const page = (path, title, active, body) => {
      const depth = path.split('/').length - 1;
      const rel = '../'.repeat(depth);
      const ctx = { t, lang, rel, root: lang === 'en' ? `${rel}../` : rel, tdIds, country, repoUrl, ours: hook };
      write(`${base}${path}`, layout({ lang, rel, title, active, body: typeof body === 'function' ? body(ctx) : body, sample, alt: path, t }));
    };
    page('index.html', t.site, 'index', (ctx) => indexPage({ rv, views, ctx, charts }));
    page('charts.html', t.charts, 'charts', (ctx) => chartsPage(charts, ctx));
    page('rising.html', t.risingTitle, 'rising', (ctx) => risingPage(rv, ctx));
    page('method.html', t.methodTitle, 'method', (ctx) => methodPage(ctx));
    page('teardowns/index.html', t.tdTitle, 'teardowns', (ctx) => teardownIndex(views, ctx));
    for (const v of views) page(`teardowns/${v.id}.html`, v.name, 'teardowns', (ctx) => teardownPage(v, ctx));
    if (hook) hook.writePages({ lang, t, write, sample });
  }
  write('data/rising.json', JSON.stringify({ generatedAt: now, country, baselineDays: rv.baselineDays, indie: rv.indie.slice(0, 50).map(({ id, name, artist, score, ranks, prevRanks, ratingsPerDay, downloads, revenue }) => ({ id, name, artist, score, ranks, prevRanks, ratingsPerDay, downloads, revenue })) }, null, 1));
  return { written, teardowns: views.length, rising: rv.indie.length, errors };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const dbPath = process.env.DB_PATH || join(ROOT, 'rankeye.db');
  const store = existsSync(dbPath) ? openStore(dbPath) : null;
  if (!store) console.log(`no database at ${dbPath}: building teardowns only (run node collect.mjs for charts)`);
  const cfgPath = join(ROOT, 'site.config.json');
  const cfg = existsSync(cfgPath) ? JSON.parse(readFileSync(cfgPath, 'utf8')) : {};
  // Private mode adds the optional lib/ours.mjs hook; public mode ("public": true or PUBLIC=1) never loads it.
  const isPublic = process.env.PUBLIC === '1' || cfg.public === true;
  const hookPath = join(ROOT, 'lib', 'ours.mjs');
  const ours = !isPublic && existsSync(hookPath) ? await import(hookPath) : null;
  const r = buildSite({
    store, ours, outDir: process.env.OUT_DIR || join(ROOT, 'dist'), country: process.env.COUNTRY || cfg.country || 'us',
    repoUrl: process.env.REPO_URL ?? cfg.repoUrl ?? null, sample: process.env.SAMPLE === '1', log: console.log,
  });
  store?.db.close();
  console.log(`wrote ${r.written.length} files (${ours ? 'private' : 'public'} mode): ${r.teardowns} teardowns, ${r.rising} rising apps${r.errors.length ? `, ${r.errors.length} invalid teardowns skipped` : ''}`);
}
