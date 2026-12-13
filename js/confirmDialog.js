// Reusable in-app confirmation dialog (replaces native browser confirm/alert).
import { esc } from './dom.js';
import { ICONS } from './icons.js';
import { growFrom } from './motion.js';

/**
 * Shows a styled in-app confirmation modal matching the site's dark/purple aesthetic.
 * Resolves to `true` if confirmed, `false` if cancelled/dismissed.
 */
export function appConfirm({
  title = 'Confirmar ação',
  message = '',
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  danger = true
} = {}) {
  return new Promise((resolve) => {
    document.getElementById('rm-confirm-dialog')?.remove();

    const root = document.createElement('div');
    root.id = 'rm-confirm-dialog';
    root.className = 'app-dialog rm-confirm-dialog';
    root.innerHTML = `
      <div class="app-dialog-scrim" data-cancel></div>
      <div class="app-dialog-panel rm-confirm-panel" role="alertdialog" aria-modal="true" aria-labelledby="rm-confirm-title" aria-describedby="rm-confirm-msg">
        <div class="app-dialog-head">
          <h2 id="rm-confirm-title">${esc(title)}</h2>
          <button type="button" class="photo-editor-icon" data-cancel aria-label="Fechar">${ICONS.close}</button>
        </div>
        <div class="rm-confirm-body">
          <p id="rm-confirm-msg">${esc(message)}</p>
          <div class="rm-confirm-actions">
            <button type="button" class="doodle-btn doodle-btn-secondary" data-cancel>${esc(cancelLabel)}</button>
            <button type="button" class="doodle-btn ${danger ? 'doodle-btn-danger' : 'doodle-btn-primary'}" data-confirm>${esc(confirmLabel)}</button>
          </div>
        </div>
      </div>`;

    document.body.appendChild(root);

    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey);
      root.classList.remove('open');
      setTimeout(() => root.remove(), 180);
      resolve(ok);
    };

    const onKey = (e) => {
      if (e.key === 'Escape') finish(false);
    };
    document.addEventListener('keydown', onKey);

    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-confirm]')) { finish(true); return; }
      if (e.target.closest('[data-cancel]')) { finish(false); return; }
    });

    growFrom(root.querySelector('.app-dialog-panel'));
    requestAnimationFrame(() => {
      root.classList.add('open');
      root.querySelector('[data-confirm]')?.focus({ preventScroll: true });
    });
  });
}
