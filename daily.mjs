#!/usr/bin/env node
// Picks today's top rising app (incumbents excluded) and writes a draft X post (zh + en) to drafts/.
// It never posts anything. Links go in the first reply, not the post (non-Premium posts with links get ~no reach).
//   node daily.mjs            Env: DB_PATH, COUNTRY (us), SITE_URL (for the teardown/rising link)
import { mkdirSync, writeFileSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './lib/store.mjs';
import { formatRange } from './lib/estimate.mjs';
import { loadTeardowns, risingView } from './lib/site.mjs';
import { tx } from './lib/teardown.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const CHART = { free: ['免费榜', 'Top Free'], paid: ['付费榜', 'Top Paid'], grossing: ['畅销榜', 'Top Grossing'] };

/** Draft text for one rising app. Pure. */
export function draftPost(app, { teardown = null, siteUrl = '', date }) {
  const b = app.bestClimb;
  const moveZh = b ? `${CHART[b.chart][0]}${b.from ? ` #${b.from}` : '榜外'} → #${b.to}` : '';
  const moveEn = b ? `${CHART[b.chart][1]} ${b.from ? `#${b.from}` : 'off-chart'} → #${b.to}` : '';
  const perDay = app.ratingsPerDay == null ? null : app.ratingsPerDay >= 10 ? Math.round(app.ratingsPerDay) : app.ratingsPerDay;
  const dl = app.downloads ? formatRange(app.downloads) : null;
  const rev = app.revenue ? formatRange(app.revenue, { money: true }) : null;
  const zh = [
    `今天美区涨得最快的独立 App：「${app.name}」`,
    moveZh && `📈 ${moveZh}`,
    perDay != null && `每天新增约 ${perDay} 条评分${dl ? `，估算月下载 ${dl}` : ''}`,
    rev && `估算月流水 ${rev}（按畅销榜排名推算）`,
    teardown ? '拆解（给谁用、怎么收钱、差评在骂什么）见回复。' : '值不值得做？见回复。',
    '数字均为估算。',
  ].filter(Boolean).join('\n');
  const name = app.name.length > 60 ? `${app.name.slice(0, 59)}…` : app.name;
  let enLines = [
    ['head', `Fastest-rising indie app on the US App Store today: ${name}`],
    ['move', moveEn && `📈 ${moveEn}`],
    ['rate', perDay != null && `~${perDay} new ratings/day${dl ? `, est. ${dl} downloads/mo` : ''}`],
    ['rev', rev && `Est. revenue ${rev}/mo (from grossing rank)`],
    ['cta', teardown ? 'Teardown (who it serves, how it charges, what reviewers hate) in the reply.' : 'Worth building? More in the reply.'],
    ['label', 'All numbers are estimates.'],
  ].filter(([, v]) => v);
  // Over 280 characters: drop the revenue line, then the move line (never the "estimates" label).
  const joinEn = () => enLines.map(([, v]) => v).join('\n');
  for (const drop of ['rev', 'move']) if (joinEn().length > 280) enLines = enLines.filter(([k]) => k !== drop);
  const en = joinEn();
  const base = siteUrl ? `${siteUrl.replace(/\/$/, '')}/` : '';
  const page = teardown ? `teardowns/${teardown.id}.html` : 'rising.html';
  const summary = teardown ? tx(teardown.summary, 'en') : '';
  return `# X draft ${date}: ${app.name}

Status: DRAFT, not posted. App Store id ${app.id}, score ${app.score}.

## 中文 (${[...zh].length} chars)

${zh}

回复：${base}${page}

## English (${en.length} chars)

${en}

Reply: ${base}en/${page}
${summary ? `\nContext: ${summary}\n` : ''}`;
}

export function writeDailyDraft({ store, teardownDir = join(ROOT, 'teardowns'), outDir = join(ROOT, 'drafts'), country = 'us', siteUrl = '', now = Date.now() }) {
  const rv = risingView(store, country, { now });
  const top = rv.indie[0];
  if (!top) return null;
  const { teardowns } = loadTeardowns(teardownDir);
  const teardown = teardowns.find((t) => t.id === top.id) || null;
  const date = new Date(now).toISOString().slice(0, 10);
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `${date}-x.md`);
  writeFileSync(file, draftPost(top, { teardown, siteUrl, date }));
  return { file, app: top };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const dbPath = process.env.DB_PATH || join(ROOT, 'rankeye.db');
  if (!existsSync(dbPath)) { console.log(`no database at ${dbPath}; run node collect.mjs first`); process.exit(1); }
  const cfgPath = join(ROOT, 'site.config.json');
  const cfg = existsSync(cfgPath) ? JSON.parse(readFileSync(cfgPath, 'utf8')) : {};
  const store = openStore(dbPath);
  const r = writeDailyDraft({ store, country: process.env.COUNTRY || cfg.country || 'us', siteUrl: process.env.SITE_URL || cfg.siteUrl || '' });
  store.db.close();
  console.log(r ? `draft: ${r.file} (${r.app.name})` : 'no rising app yet: need two days of snapshots');
}
