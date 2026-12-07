// App Android: o anúncio no site (só em navegadores Android) e o aviso de versão nova dentro do app.
// A versão vem da última Release do GitHub (gerada por .github/workflows/android.yml): a API tem CORS
// liberado, e o corpo da Release traz {"version","versionCode","minVersionCode"} num comentário.
// Sem Release (ou sem rede), nada aparece.

import { esc } from './dom.js';
import { animateSpring, reducedMotion } from './motion.js';

const REPO = 'felipenhoslol/redemusica';
const APK_NAME = 'rede-de-musica.apk';
const BUNDLE_NAME = 'web-bundle.zip';
export const APK_URL = `https://github.com/${REPO}/releases/latest/download/${APK_NAME}`;
export const BUNDLE_URL = `https://github.com/${REPO}/releases/latest/download/${BUNDLE_NAME}`;
export const DOWNLOAD_PAGE = 'https://redemusicasemnome.vercel.app/baixar.html';
const NEW_DAYS = 14;
const KEY_SEEN = 'rmsn_app_promo_seen';   // a janela já foi fechada ou usada
const KEY_FIRST = 'rmsn_app_item_first';  // quando o item "Baixar app" apareceu pela primeira vez (para a etiqueta NOVO)
const KEY_OTA_DONE = 'rmsn_app_ota_ready'; // versão OTA já baixada e pronta para aplicar

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* modo privado: a janela pode voltar, sem problema */ } }
};

export const PUBLIC_ORIGIN = 'https://redemusicasemnome.vercel.app';
export const isNativeApp = () => !!window.Capacitor?.isNativePlatform?.();
export const publicOrigin = () => (isNativeApp() ? PUBLIC_ORIGIN : location.origin);
export const isAndroidWeb = () => /Android/i.test(navigator.userAgent) && !isNativeApp();
const otaPlugin = () => (isNativeApp() ? window.Capacitor?.Plugins?.CapacitorUpdater || null : null);

/** Parse a GitHub "latest release" response into the version info, or null if it isn't a usable app release. */
export function parseRelease(rel) {
  const apk = rel?.assets?.find(a => a.name === APK_NAME);
  const bundle = rel?.assets?.find(a => a.name === BUNDLE_NAME);
  const m = /<!--\s*app-version\s*(\{[^}]*\})\s*-->/.exec(rel?.body || '');
  if (!apk || !m) return null;
  let meta;
  try { meta = JSON.parse(m[1]); } catch { return null; }
  const versionCode = Number(meta.versionCode);
  if (!Number.isInteger(versionCode) || versionCode < 1) return null;
  return {
    version: String(meta.version || versionCode),
    versionCode,
    minVersionCode: Number.isInteger(meta.minVersionCode) ? meta.minVersionCode : 1,
    sizeMB: (apk.size / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 }),
    url: APK_URL,
    ...(bundle ? { bundleUrl: BUNDLE_URL } : {})
  };
}

const KEY_LATEST = 'rmsn_app_latest';
const TTL_FOUND = 30 * 60e3;  // a new release's version/size shows up within half an hour
const TTL_NONE = 10 * 60e3;   // "no release yet" is rechecked sooner (the API allows 60 calls/hour per IP)

/** The cached {at, info} if it is still fresh, else undefined (info may be null: "no release yet"). */
export function freshCache(raw, now = Date.now()) {
  let c;
  try { c = JSON.parse(raw); } catch { return undefined; }
  if (!c || typeof c.at !== 'number' || !('info' in c)) return undefined; // old format ("null" or a bare info)
  return now - c.at < (c.info ? TTL_FOUND : TTL_NONE) ? c : undefined;
}

let latest = null;
/** Latest app version (cached in sessionStorage, see the TTLs above). */
export function fetchLatest() {
  if (latest) return latest;
  latest = (async () => {
    try {
      const c = freshCache(sessionStorage.getItem(KEY_LATEST));
      if (c) return c.info;
    } catch { /* sem sessionStorage: busca de novo */ }
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
      const info = res.ok ? parseRelease(await res.json()) : null;
      try { sessionStorage.setItem(KEY_LATEST, JSON.stringify({ at: Date.now(), info })); } catch { /* ok */ }
      return info;
    } catch { return null; } // network error: not cached, the next load tries again
  })();
  return latest;
}

let latestNow = null; // the resolved value, for the menu (drawn synchronously)

/** "Baixar app" item for the me-sheet: empty outside Android browsers or without a release. */
export function appMenuItemHtml(icon) {
  if (!isAndroidWeb() || !latestNow) return '';
  let first = Number(store.get(KEY_FIRST));
  if (!first) { first = Date.now(); store.set(KEY_FIRST, String(first)); }
  const isNew = Date.now() - first < NEW_DAYS * 864e5;
  return `<button type="button" class="me-sheet-item" data-go="app">${icon}<span>Baixar app</span>${isNew ? '<span class="app-new-tag">NOVO</span>' : ''}</button>`;
}

export const openDownloadPage = () => { location.href = DOWNLOAD_PAGE; };

// ─── Bottom sheet (same shape as the me-sheet, with a spring) ───
function openSheet({ title, text, button, href, onAction, blocking = false, onDone }) {
  const root = document.createElement('div');
  root.className = 'app-promo';
  const actionHtml = onAction
    ? `<button type="button" class="app-promo-btn" data-action>${esc(button)}</button>`
    : `<a class="app-promo-btn" href="${esc(href)}" data-done${isNativeApp() ? ' target="_blank" rel="noopener"' : ''}>${esc(button)}</a>`;
  root.innerHTML = `
    <div class="app-promo-scrim"${blocking ? '' : ' data-close'}></div>
    <div class="app-promo-panel" role="dialog" aria-modal="true" aria-labelledby="app-promo-title">
      <div class="app-promo-grip" aria-hidden="true"></div>
      <img class="app-promo-cat" src="assets/favicon.svg" alt="" width="56" height="56">
      <h2 id="app-promo-title">${esc(title)}</h2>
      <p>${esc(text)}</p>
      ${actionHtml}
      ${blocking ? '' : '<button type="button" class="app-promo-later" data-close>Agora não</button>'}
    </div>`;
  document.body.appendChild(root);
  const panel = root.querySelector('.app-promo-panel');
  const scrim = root.querySelector('.app-promo-scrim');
  if (!reducedMotion()) {
    animateSpring(panel, [{ transform: 'translateY(100%)' }, { transform: 'none' }], 'drawer');
    scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
  }
  const close = () => {
    document.removeEventListener('keydown', onKey);
    onDone?.();
    if (reducedMotion()) return root.remove();
    scrim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-in', fill: 'forwards' });
    const a = animateSpring(panel, [{ transform: 'none' }, { transform: 'translateY(100%)' }], 'snappy', { fill: 'forwards' });
    a ? (a.onfinish = () => root.remove()) : root.remove();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) close();
    else if (e.target.closest('[data-action]')) onAction?.(close);
    else if (e.target.closest('[data-done]') && !blocking) close(); // the link still downloads / opens
  });
  if (!blocking) document.addEventListener('keydown', onKey);
  root.querySelector('.app-promo-btn').focus({ preventScroll: true });
}

/** Call once the app has started. */
export async function initAppPromo() {
  if (isNativeApp()) {
    // Confirma ao CapacitorUpdater que o bundle atual abriu sem travar (evita rollback automático)
    try { await otaPlugin()?.notifyAppReady?.(); } catch { /* ok */ }
    return checkForUpdate();
  }
  if (!isAndroidWeb()) return;
  latestNow = await fetchLatest();
  if (!latestNow || store.get(KEY_SEEN)) return;
  openSheet({
    title: 'rede de música sem nome agora é app',
    text: `Instale o APK (${latestNow.sizeMB} MB) e abra a rede direto da tela inicial.`,
    button: 'Baixar APK',
    href: latestNow.url,
    onDone: () => store.set(KEY_SEEN, '1')
  });
}

// Inside the app: the bundled www/app-version.json says which web version this is (tools/build-app.mjs)
async function checkForUpdate() {
  let current;
  try { current = await (await fetch('app-version.json', { cache: 'no-store' })).json(); } catch { return; }
  const info = await fetchLatest();
  if (!info) return;

  // Versão nativa do APK (build.gradle versionCode) vs versão web (app-version.json)
  let nativeCode = current.versionCode;
  try {
    const appInfo = await window.Capacitor?.Plugins?.App?.getInfo?.();
    const parsed = Number(appInfo?.build);
    if (Number.isInteger(parsed) && parsed > 0) nativeCode = parsed;
  } catch { /* fallback para app-version.json */ }

  // 1. Atualização nativa obrigatória (mudança de plugin/Android): precisa de novo APK
  if (nativeCode < info.minVersionCode) {
    openSheet({
      title: 'Atualize o app para continuar',
      text: `Esta versão não funciona mais com a rede. Baixe a ${info.version} (${info.sizeMB} MB).`,
      button: 'Atualizar',
      href: DOWNLOAD_PAGE,
      blocking: true
    });
    return;
  }

  if (!(info.versionCode > current.versionCode)) return;

  // 2. Auto-atualização OTA silenciosa em segundo plano (sem baixar APK)
  const ota = otaPlugin();
  if (ota && info.bundleUrl) {
    try {
      let bundle = null;
      const listed = await ota.list?.().catch(() => null);
      const existing = listed?.bundles?.find(b => b.version === info.version);
      if (existing) {
        bundle = existing;
      } else {
        bundle = await ota.download({ url: info.bundleUrl, version: info.version });
      }
      if (!bundle?.id) return;
      await ota.next({ id: bundle.id });
      if (store.get(KEY_OTA_DONE) === String(info.versionCode)) return;
      openSheet({
        title: 'Atualização pronta',
        text: `A versão ${info.version} já foi baixada. Aplique agora ou ela será ativada na próxima vez que abrir o app.`,
        button: 'Aplicar agora',
        onAction: async (close) => {
          store.set(KEY_OTA_DONE, String(info.versionCode));
          try { await ota.set({ id: bundle.id }); } catch { close(); }
        },
        onDone: () => store.set(KEY_OTA_DONE, String(info.versionCode))
      });
    } catch { /* erro de rede no download do bundle: tenta de novo na próxima abertura */ }
    return;
  }

  // 3. Fallback para APKs antigos (antes do CapacitorUpdater): oferece o novo APK uma única vez
  if (store.get('rmsn_app_update_seen') === String(info.versionCode)) return;
  openSheet({
    title: 'Versão nova do app',
    text: `A versão ${info.version} já saiu (${info.sizeMB} MB) — agora com auto-atualização sem precisar baixar APK de novo.`,
    button: 'Atualizar',
    href: DOWNLOAD_PAGE,
    blocking: false,
    onDone: () => store.set('rmsn_app_update_seen', String(info.versionCode))
  });
}
