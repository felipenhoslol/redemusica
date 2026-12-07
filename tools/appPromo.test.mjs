// Reading the app version out of a GitHub release: `node --test tools/appPromo.test.mjs`
import { test } from 'node:test';
import assert from 'node:assert/strict';

// motion.js touches the DOM on import: the bare minimum for it to load in Node
globalThis.window = { matchMedia: () => ({ matches: false }) };
globalThis.CSS = { supports: () => true };
globalThis.document = { createElement: () => ({}), head: { appendChild() {} } };
const { parseRelease, freshCache, fetchLatest, shouldApplyOta } = await import('../js/appPromo.js');

const rel = (body, assets = [{ name: 'rede-de-musica.apk', size: 7 * 1048576 + 400000 }]) => ({ body, assets });
const BODY = 'App.\n\n<!-- app-version {"version":"1.0.42","versionCode":42,"minVersionCode":30} -->\n';
const SHA256 = 'a'.repeat(64);
const BODY_WITH_SUM = `App.\n\n<!-- app-version {"version":"1.0.42","versionCode":42,"minVersionCode":30,"bundleChecksum":"${SHA256}"} -->\n`;

test('reads version, codes, checksum and size from the release written by android.yml', () => {
  assert.deepEqual(parseRelease(rel(BODY)), {
    version: '1.0.42', versionCode: 42, minVersionCode: 30, sizeMB: '7,4',
    url: 'https://github.com/felipenhoslol/redemusica/releases/latest/download/rede-de-musica.apk'
  });
  assert.deepEqual(parseRelease(rel(BODY_WITH_SUM, [
    { name: 'rede-de-musica.apk', size: 7 * 1048576 + 400000 },
    { name: 'web-bundle.zip', size: 420000 }
  ])), {
    version: '1.0.42', versionCode: 42, minVersionCode: 30, sizeMB: '7,4',
    url: 'https://github.com/felipenhoslol/redemusica/releases/latest/download/rede-de-musica.apk',
    bundleUrl: 'https://github.com/felipenhoslol/redemusica/releases/latest/download/web-bundle.zip',
    checksum: SHA256
  });
});

test('no APK, no marker or a broken marker means no promo', () => {
  assert.equal(parseRelease(rel(BODY, [])), null);
  assert.equal(parseRelease(rel('just notes')), null);
  assert.equal(parseRelease(rel('<!-- app-version {"versionCode":"x"} -->')), null);
  assert.equal(parseRelease(rel('<!-- app-version {oops} -->')), null);
  assert.equal(parseRelease(null), null);
});

test('cache: a found release lasts 30 min, "no release" 10 min, old formats are ignored', () => {
  const at = 1e12, info = { versionCode: 42 };
  const raw = (o) => JSON.stringify(o);
  assert.deepEqual(freshCache(raw({ at, info }), at + 29 * 60e3), { at, info });
  assert.equal(freshCache(raw({ at, info }), at + 31 * 60e3), undefined);
  assert.deepEqual(freshCache(raw({ at, info: null }), at + 9 * 60e3), { at, info: null });
  assert.equal(freshCache(raw({ at, info: null }), at + 11 * 60e3), undefined);
  assert.equal(freshCache('null'), undefined); // what the old code stored when there was no release
  assert.equal(freshCache(raw(info)), undefined);
  assert.equal(freshCache(null), undefined);
  assert.equal(freshCache('{oops'), undefined);
});

test('fetchLatest refetches past a stale "null" and caches the result with a timestamp', async () => {
  const saved = { rmsn_app_latest: 'null' };
  globalThis.sessionStorage = { getItem: (k) => saved[k] ?? null, setItem: (k, v) => { saved[k] = v; } };
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: true, json: async () => rel(BODY) }; };
  const info = await fetchLatest();
  assert.equal(calls, 1);
  assert.equal(info.versionCode, 42);
  const c = JSON.parse(saved.rmsn_app_latest);
  assert.equal(c.info.versionCode, 42);
  assert.equal(typeof c.at, 'number');
});

test('shouldApplyOta compares commit, builtAt and requires checksum', () => {
  const remote = { version: '1.0.0-abc1234', commit: 'abc1234', builtAt: 2000, checksum: SHA256, bundleUrl: 'https://example.com/web-bundle.zip' };
  assert.equal(shouldApplyOta({ versionCode: 32 }, remote), true);
  assert.equal(shouldApplyOta({ commit: 'old9999', builtAt: 1000 }, remote), true);
  assert.equal(shouldApplyOta({ commit: 'abc1234', builtAt: 1000 }, remote), false);
  assert.equal(shouldApplyOta({ commit: 'newer11', builtAt: 3000 }, remote), false);
  assert.equal(shouldApplyOta({ commit: 'old9999' }, { ...remote, checksum: '' }), false);
  assert.equal(shouldApplyOta({ commit: 'old9999' }, { version: '1.0.0' }), false);
});
