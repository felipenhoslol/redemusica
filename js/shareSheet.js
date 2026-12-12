// Share Sheet modal: WhatsApp, X (Twitter), Instagram, Telegram, Copy Link, and native Web Share
import { esc } from './dom.js';
import { ICONS } from './icons.js';
import { growFrom, popIcon } from './motion.js';
import { showToast } from './profile.js';

const SHARE_ICONS = {
  whatsapp: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path></svg>`,
  x: `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>`,
  instagram: `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="5" ry="5"></rect><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"></path><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"></line></svg>`,
  telegram: `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>`,
  copy: `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`,
  more: `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line></svg>`
};

async function copyText(str) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(str);
      return true;
    } catch { /* fallback below */ }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;top:0;left:0;';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return true;
  } catch {
    return false;
  }
}

/**
 * Open a clean share options sheet (WhatsApp, X, Instagram, Telegram, Copy Link, Native Share).
 * @param {{ title?: string, text?: string, url: string }} opts
 */
export function openShareSheet({ title = 'Compartilhar', text = '', url = '' } = {}) {
  if (!url) return;
  document.getElementById('rm-share-sheet')?.remove();

  const shareText = text || title || 'Olha isso na rede de música sem nome';
  const canNativeShare = typeof navigator.share === 'function';

  const root = document.createElement('div');
  root.id = 'rm-share-sheet';
  root.className = 'app-dialog share-sheet-dialog';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="app-dialog-panel share-sheet-panel" role="dialog" aria-modal="true" aria-labelledby="share-sheet-title">
      <div class="share-sheet-grip" aria-hidden="true"></div>
      <div class="app-dialog-head">
        <button type="button" class="photo-editor-icon" data-close aria-label="Fechar">${ICONS.close}</button>
        <h2 id="share-sheet-title">Compartilhar</h2>
        <span style="width:40px;" aria-hidden="true"></span>
      </div>
      <div class="app-dialog-body share-sheet-body">
        <div class="share-sheet-preview">
          <div class="share-sheet-preview-title">${esc(title)}</div>
          <div class="share-sheet-preview-url">${esc(url)}</div>
        </div>
        <div class="share-sheet-grid">
          <button type="button" class="share-opt-btn is-wpp" data-share-dest="whatsapp">
            <span class="share-opt-icon">${SHARE_ICONS.whatsapp}</span>
            <span>WhatsApp</span>
          </button>
          <button type="button" class="share-opt-btn is-x" data-share-dest="x">
            <span class="share-opt-icon">${SHARE_ICONS.x}</span>
            <span>X</span>
          </button>
          <button type="button" class="share-opt-btn is-insta" data-share-dest="instagram">
            <span class="share-opt-icon">${SHARE_ICONS.instagram}</span>
            <span>Instagram</span>
          </button>
          <button type="button" class="share-opt-btn is-tg" data-share-dest="telegram">
            <span class="share-opt-icon">${SHARE_ICONS.telegram}</span>
            <span>Telegram</span>
          </button>
          <button type="button" class="share-opt-btn is-copy" data-share-dest="copy">
            <span class="share-opt-icon">${SHARE_ICONS.copy}</span>
            <span>Copiar link</span>
          </button>
          ${canNativeShare ? `
            <button type="button" class="share-opt-btn is-more" data-share-dest="native">
              <span class="share-opt-icon">${SHARE_ICONS.more}</span>
              <span>Mais apps</span>
            </button>` : ''}
        </div>
      </div>
    </div>`;

  document.body.appendChild(root);

  const close = () => {
    document.removeEventListener('keydown', onKey);
    root.classList.remove('open');
    setTimeout(() => root.remove(), 200);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  root.addEventListener('click', async (e) => {
    const t = e.target.closest('button, [data-close]');
    if (!t) return;
    if (t.hasAttribute('data-close')) { close(); return; }
    const dest = t.dataset.shareDest;
    if (!dest) return;
    popIcon(t);

    if (dest === 'whatsapp') {
      const msg = `${shareText}\n${url}`;
      window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
      close();
    } else if (dest === 'x') {
      window.open(`https://x.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(url)}`, '_blank', 'noopener,noreferrer');
      close();
    } else if (dest === 'telegram') {
      window.open(`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(shareText)}`, '_blank', 'noopener,noreferrer');
      close();
    } else if (dest === 'instagram') {
      await copyText(url);
      showToast('Link copiado! Cole nos Stories ou DM do Instagram.');
      window.open('https://www.instagram.com/', '_blank', 'noopener,noreferrer');
      close();
    } else if (dest === 'copy') {
      const ok = await copyText(url);
      if (ok) {
        t.classList.add('is-copied');
        const label = t.querySelector('span:last-child');
        if (label) label.textContent = 'Copiado!';
        showToast('Link copiado!');
        setTimeout(close, 360);
      } else {
        showToast(url);
      }
    } else if (dest === 'native' && canNativeShare) {
      try {
        await navigator.share({ title, text: shareText, url });
        close();
      } catch { /* user cancelled native share */ }
    }
  });

  growFrom(root.querySelector('.app-dialog-panel'));
  requestAnimationFrame(() => root.classList.add('open'));
}
