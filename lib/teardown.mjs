// Teardown JSON: schema, validation and the offline Markdown extraction used to seed it. Pure, no I/O.
// A text field is either a plain string (shown in both languages) or {zh, en}.

export const VERDICTS = ['yes', 'maybe', 'no'];

/** Field list (also written to teardowns/schema.json by tools/seed-teardowns.mjs). */
export const SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Rankeye teardown',
  type: 'object',
  required: ['id', 'name', 'url', 'sources', 'updated'],
  $defs: {
    text: { oneOf: [{ type: 'string' }, { type: 'object', properties: { zh: { type: 'string' }, en: { type: 'string' } } }] },
    texts: { type: 'array', items: { $ref: '#/$defs/text' } },
  },
  properties: {
    id: { type: 'string', pattern: '^\\d{6,12}$', description: 'App Store id of the app we tore down' },
    name: { type: 'string' },
    publisher: { type: ['string', 'null'] },
    url: { type: 'string', description: 'App Store URL' },
    category: { type: ['string', 'null'] },
    summary: { $ref: '#/$defs/text', description: 'One line: what it is' },
    audience: { $ref: '#/$defs/text', description: "Who it's for" },
    replaced: { $ref: '#/$defs/text', description: 'What it replaced (what people did before)' },
    acquisition: { $ref: '#/$defs/texts', description: 'How users arrive' },
    monetization: {
      type: 'object',
      properties: {
        model: { enum: ['subscription', 'one-time', 'iap', 'ads', 'free', 'mixed', 'unknown'] },
        prices: { type: 'array', items: { type: 'object', properties: { product: { type: 'string' }, price: { type: 'string' } } } },
        note: { $ref: '#/$defs/text' },
      },
    },
    reviews: {
      type: 'object',
      description: 'Review quotes, summarized (short, paraphrased or ≤ 120 chars)',
      properties: { likes: { $ref: '#/$defs/texts' }, complaints: { $ref: '#/$defs/texts' }, quotes: { type: 'array', items: { type: 'string' } } },
    },
    competitors: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, id: { type: ['string', 'null'] } } } },
    smallTeam: { type: 'object', properties: { verdict: { enum: VERDICTS }, why: { $ref: '#/$defs/text' } } },
    googlePlay: {
      type: 'object', description: "Manual: Android version, only when the app's official site or App Store description links it (never scraped from Google Play)",
      required: ['id', 'source', 'checked'],
      properties: { id: { type: 'string', description: 'Package id' }, source: { type: 'string', description: 'Official page that links it' }, checked: { type: 'string' } },
    },
    ads: { type: 'object', description: 'Manual: ad evidence we saw ourselves (never scraped)', properties: { evidence: { type: ['string', 'null'] }, checked: { type: ['string', 'null'] } } },
    ours: {
      type: 'object',
      description: 'Optional private notes; never present in public exports',
      required: ['folder'],
      properties: {
        folder: { type: 'string' },
        name: { type: ['string', 'null'] },
        angle: { $ref: '#/$defs/text' },
        status: { type: ['string', 'null'] },
        lessons: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, file: { type: 'string' } } } },
      },
    },
    sources: { type: 'array', items: { type: 'object', required: ['label', 'date'], properties: { label: { type: 'string' }, url: { type: 'string' }, path: { type: 'string' }, date: { type: 'string' } } } },
    reviewed: { type: 'boolean', description: 'true once a person has checked the generated text' },
    updated: { type: 'string', description: 'YYYY-MM-DD' },
  },
};

const isText = (v) => typeof v === 'string' || (v && typeof v === 'object' && !Array.isArray(v) && (typeof v.zh === 'string' || typeof v.en === 'string'));
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns a list of problems (empty = valid). */
export function validateTeardown(t) {
  const errs = [];
  if (!t || typeof t !== 'object') return ['not an object'];
  if (!/^\d{6,12}$/.test(t.id || '')) errs.push('id must be an App Store id');
  if (!t.name) errs.push('name is required');
  if (!/^https:\/\/apps\.apple\.com\//.test(t.url || '')) errs.push('url must be an apps.apple.com link');
  if (t.ours != null && !t.ours.folder) errs.push('ours.folder is required when ours is present');
  if (!DATE.test(t.updated || '')) errs.push('updated must be YYYY-MM-DD');
  for (const k of ['summary', 'audience', 'replaced']) if (t[k] != null && !isText(t[k])) errs.push(`${k} must be text`);
  for (const k of ['acquisition']) if (t[k] != null && !(Array.isArray(t[k]) && t[k].every(isText))) errs.push(`${k} must be a list of text`);
  if (t.smallTeam && !VERDICTS.includes(t.smallTeam.verdict)) errs.push('smallTeam.verdict must be yes/maybe/no');
  if (!Array.isArray(t.sources) || !t.sources.length) errs.push('sources need at least one entry');
  else t.sources.forEach((s, i) => { if (!s.label || !DATE.test(s.date || '')) errs.push(`sources[${i}] needs label and YYYY-MM-DD date`); });
  if (t.googlePlay != null) {
    const g = t.googlePlay;
    if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/.test(g.id || '')) errs.push('googlePlay.id must be a package id');
    if (!/^https?:\/\//.test(g.source || '') || !DATE.test(g.checked || '')) errs.push('googlePlay needs source URL and checked date');
  }
  if (t.reviews?.quotes?.some((q) => typeof q !== 'string' || q.length > 160)) errs.push('review quotes must be short strings');
  return errs;
}

/** Clean App Store URL for an app id in a country (no tracking parameters). */
export const appStoreUrl = (id, country = 'us') => `https://apps.apple.com/${country}/app/id${id}`;
/** Google Play URL for a package id. */
export const googlePlayUrl = (pkg) => `https://play.google.com/store/apps/details?id=${encodeURIComponent(pkg)}`;

/** Picks the language: {zh, en} → that language (falling back to the other), string → itself. */
export function tx(v, lang) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  return v[lang] || v[lang === 'zh' ? 'en' : 'zh'] || '';
}

// ---------- Markdown extraction (used by tools/seed-teardowns.mjs) ----------

/** Splits Markdown into [{level, title, body}] by headings. Text before the first heading has level 0. */
export function sections(md) {
  const out = [{ level: 0, title: '', body: [] }];
  for (const line of String(md).split(/\r?\n/)) {
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) out.push({ level: h[1].length, title: h[2].trim(), body: [] });
    else out[out.length - 1].body.push(line);
  }
  return out.map((s) => ({ ...s, body: s.body.join('\n') }));
}

/** Strips Markdown emphasis, links and code ticks. */
export function plain(s) {
  return String(s)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|\s)\*([^*]+)\*/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Top-level bullet or numbered items of a block (continuation lines are dropped). */
export function bullets(body) {
  return String(body).split(/\r?\n/).map((l) => l.match(/^(?:[-*]|\d+[.)])\s+(.*)$/)).filter(Boolean).map((m) => plain(m[1])).filter(Boolean);
}

/** Bullets under the first heading matching `re`, or under a bold lead-in bullet ("- **What users like:** ..."). */
export function listUnder(md, re) {
  for (const s of sections(md)) if (s.level && re.test(s.title)) {
    const b = bullets(s.body);
    if (b.length) return b;
  }
  // "- **What users complain about** (recent reviews):" followed by an indented list
  const lines = String(md).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*[-*]\s+\*\*([^*]+)\*\*:?\s*(.*)$/);
    if (!m || !re.test(m[1])) continue;
    const items = [];
    for (let j = i + 1; j < lines.length && /^\s{2,}\S|^\s*$/.test(lines[j]); j++) {
      const it = lines[j].match(/^\s+(?:[-*]|\d+[.)])\s+(.*)$/);
      if (it) items.push(plain(it[1]));
    }
    if (items.length) return items;
    const rest = plain(m[2]);
    if (rest) return rest.split(/;\s+/).map((x) => x.trim()).filter((x) => x.length > 2);
  }
  return [];
}

/** First sentence (≤ max chars). */
export function firstSentence(s, max = 220) {
  const t = plain(s);
  const m = t.match(/^(.+?[.。!?！？])(\s|$)/);
  const out = m ? m[1] : t;
  return out.length > max ? `${out.slice(0, max - 1).trimEnd()}…` : out;
}

/** Drops the note author's own plan/build sections, keeping the research about the app. */
export function researchOnly(md) {
  const ours = /\bour\b|plan|built|build|tech|left|later|next|architecture|screens|decision|debug|how .* works|locali[sz]ation|languages|not done|roadmap|status|test|我们|计划|技术/i;
  return sections(md).filter((s) => !(s.level && ours.test(s.title))).map((s) => (s.level ? `${'#'.repeat(s.level)} ${s.title}\n${s.body}` : s.body)).join('\n');
}

/** Prices from Markdown tables and inline "$4.99 a week" text. Returns [{product, price}]. */
export function prices(md) {
  const out = [];
  const seen = new Set();
  const add = (product, price) => {
    const k = `${product}|${price}`;
    if (!seen.has(k) && out.length < 8) { seen.add(k); out.push({ product, price }); }
  };
  for (const line of String(md).split(/\r?\n/)) {
    const cells = line.split('|').map((c) => plain(c)).filter(Boolean);
    const last = cells[cells.length - 1] || '';
    if (line.trim().startsWith('|') && cells.length >= 2 && /^[^a-z]*[$€£¥]\s?\d/i.test(last) && last.length <= 40
      && !/[$€£¥]\d/.test(cells[0]) && !/^-+$/.test(cells[0]) && !/^:?-+:?$/.test(last)) {
      add(cells[0], cells[cells.length - 1]);
    }
  }
  if (!out.length) {
    const re = /([$€£¥]\s?\d+(?:[.,]\d{2})?)\s*(?:\/|per |a |an )?\s*(week|month|year|wk|mo|yr|lifetime|周|月|年)?/gi;
    for (const m of String(md).matchAll(re)) add(m[2] ? `per ${m[2].toLowerCase()}` : 'price', m[1].replace(/\s/g, ''));
  }
  return out;
}

/** Monetization model from prices and wording. */
export function monetizationModel(md, priceList) {
  const s = String(md).toLowerCase();
  const sub = /subscription|weekly|yearly|per (week|month|year)|\/(week|month|year)|订阅/.test(s) || priceList.some((p) => /week|month|year/i.test(p.product));
  const once = /one-time|lifetime|buy once|买断|paid app|upfront/.test(s);
  const ads = /\bads?\b.*(revenue|banner|interstitial|rewarded)|ad-supported|广告变现/.test(s);
  const kinds = [sub && 'subscription', once && 'one-time', ads && 'ads'].filter(Boolean);
  if (kinds.length > 1) return 'mixed';
  if (kinds.length) return kinds[0];
  if (/coins?|gems?|in-app purchase|内购/.test(s)) return 'iap';
  if (/\bfree\b/.test(s)) return 'free';
  return 'unknown';
}

/** Short quoted phrases ("…" or “…”) from a block, ≤ 120 chars, max n. */
export function quotes(text, n = 3) {
  const out = [];
  for (const m of String(text).matchAll(/["“]([^"”\n]{12,120})["”]/g)) {
    const q = m[1].trim();
    if (!out.includes(q)) out.push(q);
    if (out.length >= n) break;
  }
  return out;
}

/** All YYYY-MM-DD dates in a text, newest first. */
export function dates(text) {
  return [...new Set(String(text).match(/\b20\d{2}-\d{2}-\d{2}\b/g) || [])].sort().reverse();
}

/** "Similar apps: A, B and C." or a competitors section → [{name, id}] */
export function competitors(md) {
  const fromList = listUnder(md, /similar|competitor|alternatives|竞品|对手/i);
  let names = fromList;
  if (names.length === 1 || !names.length) {
    const m = String(md).match(/(?:similar apps|competitors|alternatives|竞品)[^:：\n]*[:：]\s*([^\n]+)/i);
    if (m) names = plain(m[1]).replace(/^[*\s]+/, '').replace(/\.$/, '').split(/,\s*|、|\band\b|\s+和\s+/).map((x) => x.trim());
  }
  return names
    .map((n) => plain(n).replace(/^[*\s]+|[*\s]+$/g, '').replace(/\s*[(（].*$/, '').replace(/[.:：].*$/, '').trim())
    .filter((n) => n.length > 1 && n.length <= 40 && !/^(all|the|they|both|most)\b/i.test(n))
    .slice(0, 6)
    .map((name) => ({ name, id: null }));
}

/** Small-team verdict from what an implementation needs (backend, cloud AI, content ops). */
export function smallTeamVerdict({ hasBackend, needsCloudAI, hasContentOps }) {
  if (hasBackend && hasContentOps) return 'maybe';
  if (needsCloudAI && hasBackend) return 'maybe';
  return 'yes';
}
