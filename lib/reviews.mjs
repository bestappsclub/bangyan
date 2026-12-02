// App Store customer reviews: feed parsing and a rule-based summary (no AI). Pure, no I/O.

export const reviewsUrl = (id, country = 'us', page = 1) =>
  `https://itunes.apple.com/${country}/rss/customerreviews/page=${page}/id=${id}/sortby=mostrecent/json`;

/** Parses the customer-review RSS JSON. A single review comes back as an object, not an array. */
export function parseReviewsFeed(json) {
  const e = json?.feed?.entry;
  const list = Array.isArray(e) ? e : e ? [e] : [];
  return list
    .filter((x) => x?.['im:rating'])
    .map((x) => ({
      id: x.id?.label || '',
      rating: Number(x['im:rating']?.label || 0),
      title: (x.title?.label || '').trim(),
      text: (x.content?.label || '').trim(),
      version: x['im:version']?.label || null,
      updated: x.updated?.label || null,
    }));
}

export const THEMES = [
  { key: 'price', zh: '价格/订阅/付费墙', en: 'Price, subscription, paywall', re: /price|pric(ey|ing)|expensive|subscri|paywall|pay ?wall|charg|refund|trial|money|\$\d|costs?\b|weekly|scam/i },
  { key: 'ads', zh: '广告太多', en: 'Too many ads', re: /\bads?\b|advert|commercial/i },
  { key: 'bugs', zh: '闪退/出错', en: 'Crashes and bugs', re: /crash|bug|glitch|freez|broken|doesn'?t work|not working|won'?t (open|load|work)|stopped working|error/i },
  { key: 'data', zh: '数据丢失/同步', en: 'Lost data, sync', re: /\blost\b|lose|sync|backup|deleted|disappear|gone\b/i },
  { key: 'accuracy', zh: '不准', en: 'Inaccurate results', re: /inaccurat|accura|wrong|incorrect|not correct/i },
  { key: 'account', zh: '注册/登录', en: 'Sign-up and login', re: /log ?in|sign ?(up|in)|account|password|verification/i },
  { key: 'support', zh: '客服不回', en: 'No support reply', re: /support|customer service|no (reply|response)|contact/i },
  { key: 'wish', zh: '想要新功能', en: 'Feature requests', re: /wish|please add|would (love|be nice)|should (add|have)|feature request|hope (you|they)/i },
];

/**
 * Summary of recent reviews: average, share of 1–2★, complaint themes among 1–3★ reviews, and short
 * titles as quotes (the reviewer's own headline, ≤ 80 chars). Returns null for no reviews.
 */
export function summarizeReviews(reviews, { quotes = 3 } = {}) {
  if (!reviews?.length) return null;
  const n = reviews.length;
  const avg = reviews.reduce((s, r) => s + r.rating, 0) / n;
  const low = reviews.filter((r) => r.rating <= 3);
  const themes = THEMES.map((t) => ({ key: t.key, zh: t.zh, en: t.en, count: low.filter((r) => t.re.test(`${r.title} ${r.text}`)).length }))
    .filter((t) => t.count > 0).sort((a, b) => b.count - a.count);
  const pick = (list) => [...new Set(list.map((r) => r.title.replace(/\s+/g, ' ')).filter((t) => t.length >= 4 && t.length <= 80))].slice(0, quotes);
  return {
    count: n,
    average: Math.round(avg * 100) / 100,
    lowShare: Math.round((reviews.filter((r) => r.rating <= 2).length / n) * 100) / 100,
    themes,
    lowQuotes: pick(low.sort((a, b) => a.rating - b.rating)),
    highQuotes: pick(reviews.filter((r) => r.rating >= 4)),
    newest: reviews.map((r) => r.updated).filter(Boolean).sort().reverse()[0]?.slice(0, 10) || null,
  };
}
