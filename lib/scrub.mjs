// Private-data patterns: what must never reach the public site or repo. Used to scrub lesson text
// before it's copied in, and by the test that scans dist/.
import { createHash } from 'node:crypto';

// Our Apple Developer team id, stored only as a SHA-256 so this public file doesn't contain it.
const TEAM_ID_SHA256 = new Set(['f2003155bcf118608d95305f2b04302acbec21b71634372ac9ed01cb3ddf794d']);
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

export const PRIVATE_PATTERNS = [
  { name: 'email', re: /[A-Za-z0-9._%+-]+@(?![^\s@]*\.(?:png|jpe?g|gif|svg|webp|pdf)\b)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, sub: '[email]' },
  { name: 'phone', re: /\+\d{1,3}[ -]?\d{2,4}[ -]?\d{3,4}[ -]?\d{3,4}\b|\b[89]\d{3}[ -]?\d{4}\b(?![\d.,%])/g, sub: '[phone]' },
  { name: 'local path', re: /(?:\/Users|\/home|\/private\/tmp|\/private\/var)\/[^\s)`'"<>]*/g, sub: '[path]' },
  { name: 'Apple team id', re: /DEVELOPMENT_TEAM:?\s*[A-Z0-9]{10}\b|\b[A-Z0-9]{10}\b/g, sub: '[team id]', keep: (m) => /DEVELOPMENT_TEAM/.test(m) || TEAM_ID_SHA256.has(sha256(m)) },
  { name: 'ASC record id', re: /\bASC(?:\s*(?:app|id|record))?[\s:：#]*\d{9,10}\b/gi, sub: 'ASC [id]' },
  { name: 'API key or token', re: /\b(?:sk-(?:ant-)?[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[abp]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g, sub: '[token]' },
  { name: 'secret assignment', re: /\b(?:api[_-]?key|secret|token|password|passwd)\s*[:=]\s*['"]?[A-Za-z0-9_\-+/=]{12,}/gi, sub: '[secret]' },
];

/** Replaces every private pattern with a placeholder. */
export function scrubText(text) {
  let s = String(text ?? '');
  for (const p of PRIVATE_PATTERNS) s = s.replace(p.re, (m) => (!p.keep || p.keep(m) ? p.sub : m));
  return s;
}

/** Deep-scrubs every string in a JSON-like value. */
export function scrubDeep(v) {
  if (typeof v === 'string') return scrubText(v);
  if (Array.isArray(v)) return v.map(scrubDeep);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrubDeep(x)]));
  return v;
}

/** [{name, match}] for every private pattern found (empty = clean). */
export function findPrivate(text) {
  const out = [];
  for (const p of PRIVATE_PATTERNS) for (const m of String(text).matchAll(p.re)) if (!p.keep || p.keep(m[0])) out.push({ name: p.name, match: m[0] });
  return out;
}
