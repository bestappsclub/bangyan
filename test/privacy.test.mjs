// Fails if the built site or the repo content contains private data, and (for the public site) if it
// mentions the author's own projects. The word lists aren't stored here in plain text: generic terms are
// base64, and project names are built at test time from private notes that only exist locally.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSite } from '../build.mjs';
import { findPrivate, scrubText } from '../lib/scrub.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const walk = (dir) => readdirSync(dir).flatMap((f) => (f === '.git' ? [] : statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
const read = (f) => readFileSync(f, 'utf8');

const GENERIC = ['Q2xvbmU=', 'RXhwbG9yZU1lQXBw', '5oiR5Lus5YGa55qE', 'T3VyIHZlcnNpb24=', 'bGVhcm5Lbm93bGVkZ2ViYXNl', 'REVTSUdOLm1k']
  .map((b) => Buffer.from(b, 'base64').toString('utf8'));

/** Local-only: our project names from the private teardown notes (empty in the public repo). */
async function ownNames() {
  const tool = join(ROOT, 'tools', 'export-public.mjs');
  if (!existsSync(tool)) return [];
  const { ourNames } = await import(pathToFileURL(tool));
  const dir = join(ROOT, 'teardowns');
  return ourNames(readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).map((f) => JSON.parse(read(join(dir, f)))));
}

function denyHits(files, base, names) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const own = names.length ? new RegExp(`(^|[^A-Za-z])(${names.map(esc).join('|')})(?=[^A-Za-z]|$)`, 'g') : null;
  const hits = [];
  for (const f of files) {
    const text = read(f);
    for (const w of GENERIC) if (text.includes(w)) hits.push(`${f.slice(base.length)}: generic term #${GENERIC.indexOf(w)}`);
    if (own) for (const m of text.matchAll(own)) hits.push(`${f.slice(base.length)}: own name "${m[2]}"`);
  }
  return [...new Set(hits)];
}

const privateHits = (files, base) => files.flatMap((f) => findPrivate(read(f)).map((h) => `${f.slice(base.length)}: ${h.name} "${h.match}"`));

test('scrub patterns catch private data and leave public facts alone', () => {
  const bad = 'mail a@b.co, call +65 8123 4567 or 9123 4567, see /Users/someone/dev/x, DEVELOPMENT_TEAM: ABCDE12345, ASC 1234567890, key sk-ant-abcdefghijklmnopqrstu, ghp_abcdefghijklmnopqrstuvwxyz12, api_key=abcd1234efgh5678';
  const names = new Set(findPrivate(bad).map((x) => x.name));
  for (const n of ['email', 'phone', 'local path', 'Apple team id', 'ASC record id', 'API key or token', 'secret assignment']) assert.ok(names.has(n), n);
  assert.deepEqual(findPrivate(scrubText(bad)), []);
  // The real team id is checked by hash (see lib/scrub.mjs), so it never appears in this file.
  assert.equal(findPrivate(String.fromCharCode(70, 50, 85, 56, 71, 78, 89, 82, 53, 83))[0]?.name, 'Apple team id');
  const ok = 'App Store id 6758021281, NurseFirst 6262 6262, Icon60x45@2x.png, ABCDEFGHIJ, $14.99/week, 2026-12-02, 21,786 ratings, com.example.app';
  assert.deepEqual(findPrivate(ok), []);
});

test('the public site has no private data and no mention of the site author’s projects', async () => {
  // In the private project the local teardowns still hold private notes; the export test below covers
  // the public site there. In the public repo the teardowns are the exported ones, so build them here.
  if (existsSync(join(ROOT, 'tools', 'export-public.mjs'))) return;
  const out = mkdtempSync(join(tmpdir(), 'bangyan-public-'));
  buildSite({ store: null, outDir: out });
  const files = walk(out);
  assert.ok(!existsSync(join(out, 'lessons')), 'no lesson pages in public mode');
  assert.deepEqual(privateHits(files, out), []);
  assert.deepEqual(denyHits(files, out, await ownNames()), []);
});

test('the private site (local only) has no private data either', async () => {
  const hook = join(ROOT, 'lib', 'ours.mjs');
  if (!existsSync(hook)) return;
  const out = mkdtempSync(join(tmpdir(), 'rankeye-private-'));
  buildSite({ store: null, outDir: out, ours: await import(pathToFileURL(hook)) });
  assert.deepEqual(privateHits(walk(out), out), []);
});

test('repo content (lessons, teardowns, docs) has no private data', () => {
  const files = ['lessons', 'teardowns', 'docs'].flatMap((d) => (existsSync(join(ROOT, d)) ? walk(join(ROOT, d)) : []));
  assert.deepEqual(privateHits(files, ROOT), []);
});

test('the public export (local only) has no private data and no mention of the site author’s projects', async () => {
  const tool = join(ROOT, 'tools', 'export-public.mjs');
  if (!existsSync(tool)) return; // inside the public repo the export is what you're looking at; the tests above cover it
  const { execFileSync } = await import('node:child_process');
  const dest = mkdtempSync(join(tmpdir(), 'bangyan-export-'));
  execFileSync(process.execPath, [tool, dest]);
  const files = walk(dest);
  assert.ok(files.length > 50);
  // This test file carries fake samples of each private pattern on purpose.
  assert.deepEqual(privateHits(files.filter((f) => !f.endsWith('privacy.test.mjs')), dest), []);
  assert.deepEqual(denyHits(files, dest, await ownNames()), []);
  const out = join(dest, 'dist');
  execFileSync(process.execPath, [join(dest, 'build.mjs')], { cwd: dest, env: { ...process.env, OUT_DIR: out, DB_PATH: join(dest, 'none.db') } });
  assert.ok(!existsSync(join(out, 'lessons')), 'no lesson pages in public mode');
  assert.deepEqual(privateHits(walk(out), out), []);
  assert.deepEqual(denyHits(walk(out), out, await ownNames()), []);
});
