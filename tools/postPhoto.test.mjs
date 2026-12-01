// Guards the post photo box (js/feed.js) and its width/height through sync (js/sync.js):
// run with `node --test tools/postPhoto.test.mjs`
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

// Bare-minimum browser stand-ins so feed.js and sync.js can load in Node
const store = new Map();
const el = () => ({
  innerHTML: '', style: {}, value: '', dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  addEventListener() {}, removeEventListener() {}, setAttribute() {}, getAttribute: () => null, removeAttribute() {},
  querySelector: () => el(), querySelectorAll: () => [], appendChild() {}, append() {}, remove() {}, focus() {},
  closest: () => null, contains: () => false, getBoundingClientRect: () => ({}), insertAdjacentElement() {}, insertAdjacentHTML() {},
});
globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.location ??= { hash: '', pathname: '/', search: '', origin: 'http://localhost', href: 'http://localhost/' };
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear(), key: () => null, length: 0 };
globalThis.sessionStorage = globalThis.localStorage;
globalThis.document = {
  visibilityState: 'hidden', getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
  createElement: el, addEventListener() {}, removeEventListener() {}, body: el(), head: el(), documentElement: el(), activeElement: null,
};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.IntersectionObserver = globalThis.MutationObserver = globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.requestAnimationFrame = fn => setTimeout(fn, 0);
globalThis.Audio = class { addEventListener() {} pause() {} play() { return Promise.resolve(); } };
try { globalThis.navigator ??= {}; } catch {}

// Fake Supabase (as in sync.test.mjs): `answer[table](st)` decides what a finished query returns
const answer = {};
const query = (table) => {
  const st = { table, ops: [] };
  const p = new Proxy(() => {}, {
    get(_, k) {
      if (k === 'then') return (res, rej) => Promise.resolve(answer[table]?.(st) ?? { data: [], error: null }).then(res, rej);
      return (...a) => { st.ops.push([k, a]); return p; };
    }
  });
  return p;
};
const db = { from: query, rpc: () => query('rpc'), channel: () => query('channel'), removeChannel() {}, storage: { from: () => query('storage') } };
globalThis.supabase = { createClient: () => db };
store.set('rmsn_active_v5', 'user_me');
store.set('rmsn_users_v5', JSON.stringify([{ id: 'user_me', name: 'eu', handle: '@eu' }]));

// Every picked photo "decodes" as 900x1600
globalThis.Image = class { set src(u) { this.naturalWidth = 900; this.naturalHeight = 1600; queueMicrotask(() => this.onload?.()); } };

const { postPhotoStyle, creatorImageSize, renderPostCreator } = await import('../js/feed.js');
const Sync = await import('../js/sync.js');
after(() => Sync.stopSync());

test('postPhotoStyle: a caixa segue o formato da foto e estreita até caber na altura máxima', () => {
  assert.equal(postPhotoStyle({ width: 900, height: 1100 }),
    'aspect-ratio: 900 / 1100; width: min(100%, calc(var(--post-photo-max) * 900 / 1100)); min-height: 0');
  assert.match(postPhotoStyle({ width: 1600, height: 900 }), /^aspect-ratio: 1600 \/ 900;/);
});

test('postPhotoStyle: foto mais alta que 3:4 fica numa caixa 3:4 (estilo Threads/X)', () => {
  assert.match(postPhotoStyle({ width: 600, height: 1800 }), /^aspect-ratio: 3 \/ 4; width: min\(100%, calc\(var\(--post-photo-max\) \* 3 \/ 4\)\)/);
});

test('postPhotoStyle: foto mais larga que 2:1 fica numa caixa 2:1 (contida, sem cortar)', () => {
  assert.equal(postPhotoStyle({ width: 4000, height: 1000 }),
    'aspect-ratio: 2 / 1; width: min(100%, calc(var(--post-photo-max) * 2 / 1)); min-height: 0');
  assert.match(postPhotoStyle({ width: 2000, height: 1000 }), /^aspect-ratio: 2000 \/ 1000;/);
});

test('composer: o tamanho da foto some ao tirá-la e depois de publicar (não acumula data URLs)', async () => {
  renderPostCreator(el());
  const tick = () => new Promise(r => setTimeout(r, 0));
  window._setPostCreatorImage('data:image/jpeg;base64,AAA', { quiet: true });
  window._setPostCreatorImage('data:image/jpeg;base64,BBB', { quiet: true });
  await tick();
  assert.deepEqual(creatorImageSize('data:image/jpeg;base64,AAA'), { width: 900, height: 1600 });
  window._removeCreatorImage(0);
  assert.deepEqual(creatorImageSize('data:image/jpeg;base64,AAA'), {});
  assert.deepEqual(creatorImageSize('data:image/jpeg;base64,BBB'), { width: 900, height: 1600 });
  window._pendingCreatorImages = []; window._removeCreatorImage(); // what _submitPost does after publishing
  assert.deepEqual(creatorImageSize('data:image/jpeg;base64,BBB'), {});
  window._setPostCreatorImage('data:image/jpeg;base64,CCC', { quiet: true });
  window._removeCreatorImage(); // removed before it decoded: the late size is not kept
  await tick();
  assert.deepEqual(creatorImageSize('data:image/jpeg;base64,CCC'), {});
});

test('postPhotoStyle: sem dimensões (posts antigos) deixa o CSS dimensionar pela imagem natural', () => {
  assert.equal(postPhotoStyle({}), '');
  assert.equal(postPhotoStyle({ width: 800 }), '');
  assert.equal(postPhotoStyle({ width: 0, height: 600 }), '');
});

test('sync: largura/altura vão no corpo do post e voltam na leitura', () => {
  const body = Sync.toBody({ text: 'oi', imageUrl: 'https://x/a.jpg', width: 900, height: 1600 });
  assert.equal(body.width, 900);
  assert.equal(body.height, 1600);
  const post = Sync.fromRow({ id: 'p1', author_id: 'user_me', created_at: '2026-11-12T00:00:00Z', body });
  assert.equal(post.width, 900);
  assert.equal(post.height, 1600);
});

test('sync: post sem dimensões (ou com lixo) não ganha width/height', () => {
  const body = Sync.toBody({ text: 'oi' });
  assert.equal('width' in body, false);
  const post = Sync.fromRow({ id: 'p2', author_id: 'user_me', created_at: '2026-11-12T00:00:00Z', body: { width: 'x', height: -3 } });
  assert.equal('width' in post, false);
});

test('sync: a consulta leve do feed pede width/height e o post chega com eles', async () => {
  let select = '';
  answer.posts = (st) => {
    const sel = st.ops.find(([k]) => k === 'select')?.[1][0] || '';
    if (sel.includes('author_id')) {
      select = sel;
      return { data: [{ id: 'p3', author_id: 'user_me', edited: false, created_at: '2026-11-12T00:00:00Z', text: 'foto',
        width: 1200, height: 1200, post_likes: [], post_reposts: [], post_comments: [] }], error: null };
    }
    return { data: sel.includes('url:body->>imageUrl') ? [{ id: 'p3', url: 'https://x/q.jpg' }] : [], error: null };
  };
  await Sync.startSync('user_me', {});
  const post = await Sync.fetchPostById('p3');
  assert.match(select, /width:body->width, height:body->height/);
  assert.equal(post.width, 1200);
  assert.equal(post.height, 1200);
  assert.equal(post.imageUrl, 'https://x/q.jpg');
});
