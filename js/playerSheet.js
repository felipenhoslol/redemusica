// Expanded Now-Playing Sheet (tap the mini player bar to scrub progress, view artist/album info, post or share)
import { esc, safeUrl } from './dom.js';
import { ICONS } from './icons.js';
import { globalAudio } from './audio.js';
import { animateSpring, reducedMotion, popIcon } from './motion.js';
import { openShareSheet } from './shareSheet.js';
import { publicOrigin } from './appPromo.js';

const CHEVRON_DOWN = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>`;
const VOL_ICON = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;

function hiResArt(url) {
  if (!url) return '';
  return String(url).replace(/\/\d+x\d+bb\./i, '/600x600bb.');
}

function formatTime(sec) {
  if (!sec || !Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

let sheetEl = null;
let draggingSeek = false;

export function openPlayerSheet() {
  const track = globalAudio.getCurrentTrack?.();
  if (!track) return;

  if (sheetEl && sheetEl.isConnected) {
    renderSheetBody(track);
    return;
  }

  document.getElementById('rm-player-sheet')?.remove();

  const root = document.createElement('div');
  root.id = 'rm-player-sheet';
  root.className = 'app-dialog player-sheet-dialog';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="app-dialog-panel player-sheet-panel" role="dialog" aria-modal="true" aria-label="Tocando agora">
      <div class="player-sheet-handle" aria-hidden="true"><span></span></div>
      <div class="player-sheet-head">
        <button type="button" class="photo-editor-icon" data-close aria-label="Recolher player">${CHEVRON_DOWN}</button>
        <div class="player-sheet-kicker">Tocando agora</div>
        <button type="button" class="photo-editor-icon" data-ps-share aria-label="Compartilhar música">${ICONS.share}</button>
      </div>
      <div class="player-sheet-body" id="player-sheet-body"></div>
    </div>`;

  document.body.appendChild(root);
  sheetEl = root;

  renderSheetBody(track);

  const close = () => {
    document.removeEventListener('keydown', onKey);
    root.classList.remove('open');
    setTimeout(() => {
      if (sheetEl === root) sheetEl = null;
      root.remove();
    }, 220);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  // Swipe down on top handle/header to close smoothly
  const panel = root.querySelector('.player-sheet-panel');
  const dragZone = root.querySelector('.player-sheet-handle');
  let startY = 0;
  let dy = 0;
  const onTouchStart = (e) => {
    if (e.touches.length !== 1) return;
    startY = e.touches[0].clientY;
    dy = 0;
  };
  const onTouchMove = (e) => {
    if (!startY) return;
    dy = Math.max(0, e.touches[0].clientY - startY);
    if (dy > 4 && panel) {
      panel.style.transition = 'none';
      panel.style.transform = `translate3d(0, ${dy}px, 0)`;
    }
  };
  const onTouchEnd = () => {
    if (!startY) return;
    startY = 0;
    if (dy > 90) {
      if (panel) {
        panel.style.transition = '';
        panel.style.transform = '';
      }
      close();
    } else if (panel) {
      panel.style.transition = '';
      panel.style.transform = '';
    }
    dy = 0;
  };
  dragZone?.addEventListener('touchstart', onTouchStart, { passive: true });
  dragZone?.addEventListener('touchmove', onTouchMove, { passive: true });
  dragZone?.addEventListener('touchend', onTouchEnd, { passive: true });

  root.addEventListener('click', (e) => {
    const t = e.target.closest('button, [data-close]');
    if (!t) return;
    if (t.hasAttribute('data-close')) { close(); return; }
    const cur = globalAudio.getCurrentTrack?.();
    if (!cur) return;

    if (t.hasAttribute('data-ps-share')) {
      const q = [cur.title, cur.artist].filter(Boolean).join(' — ');
      openShareSheet({
        title: q || 'Música',
        text: `Ouvindo ${q} na rede de música sem nome`,
        url: `${publicOrigin()}/`
      });
      return;
    }
    if (t.hasAttribute('data-ps-artist')) {
      close();
      import('./search.js').then(s => {
        if (cur.artistId && s.openArtist) s.openArtist(cur.artistId, cur.artist || '');
        else s.openSearch(cur.artist || '', 'artistas');
      }).catch(() => {});
      return;
    }
    if (t.hasAttribute('data-ps-album')) {
      close();
      const q = cur.album ? `${cur.album} ${cur.artist || ''}`.trim() : `${cur.title || ''} ${cur.artist || ''}`.trim();
      import('./search.js').then(s => s.openSearch(q, 'albuns')).catch(() => {});
      return;
    }
    if (t.hasAttribute('data-ps-post')) {
      close();
      window._composeNew?.();
      setTimeout(() => window._setCreatorSong?.(cur), 90);
      return;
    }
    if (t.hasAttribute('data-ps-prev')) { popIcon(t); window._prevTrack?.(); return; }
    if (t.hasAttribute('data-ps-play')) { popIcon(t); window._togglePlayerPlay?.(); return; }
    if (t.hasAttribute('data-ps-next')) { popIcon(t); window._nextTrack?.(); return; }
  });

  if (!reducedMotion() && panel) {
    animateSpring(panel, [
      { transform: 'translate3d(0, 48px, 0)', opacity: 0.4 },
      { transform: 'translate3d(0, 0, 0)', opacity: 1 }
    ], 'smooth');
  }
  requestAnimationFrame(() => root.classList.add('open'));
}

function renderSheetBody(track) {
  if (!sheetEl) return;
  const body = sheetEl.querySelector('#player-sheet-body');
  if (!body || !track) return;

  const isPlaying = globalAudio.getIsPlaying?.() || false;
  const art = safeUrl(hiResArt(track.artwork));
  const curTime = globalAudio.audio?.currentTime || 0;
  const durTime = globalAudio.audio?.duration || 30;
  const pct = durTime > 0 ? Math.min(100, Math.max(0, (curTime / durTime) * 100)) : 0;
  const vol = Math.round((globalAudio.volume ?? 0.8) * 100);

  body.innerHTML = `
    <div class="ps-art-stage">
      ${art
        ? `<img class="ps-art" src="${art}" alt="${esc(track.title || '')}">`
        : `<div class="ps-art ps-art-fallback">${ICONS.disc}</div>`}
    </div>

    <div class="ps-meta">
      <div class="ps-title">${esc(track.title || 'Sem título')}</div>
      <button type="button" class="ps-artist-link" data-ps-artist>${esc(track.artist || 'Artista desconhecido')}</button>
      ${track.album ? `<button type="button" class="ps-album-link" data-ps-album>${ICONS.disc}<span>${esc(track.album)}</span></button>` : ''}
    </div>

    <div class="ps-progress-wrap">
      <div class="ps-slider-track" id="ps-slider-track">
        <div class="ps-slider-fill" id="ps-slider-fill" style="width:${pct.toFixed(2)}%"><span class="ps-slider-thumb" aria-hidden="true"></span></div>
        <input type="range" class="ps-range" id="ps-seek-range" min="0" max="100" step="0.2" value="${pct.toFixed(1)}" aria-label="Posição da música">
      </div>
      <div class="ps-times">
        <span id="ps-time-cur">${formatTime(curTime)}</span>
        <span id="ps-time-dur">${formatTime(durTime)}</span>
      </div>
    </div>

    <div class="ps-controls">
      <button type="button" class="ps-ctrl-btn" data-ps-prev aria-label="Faixa anterior">${ICONS.skipBack}</button>
      <button type="button" class="ps-play-btn" id="ps-play-btn" data-ps-play aria-label="${isPlaying ? 'Pausar' : 'Reproduzir'}">${isPlaying ? ICONS.pause : ICONS.play}</button>
      <button type="button" class="ps-ctrl-btn" data-ps-next aria-label="Próxima faixa">${ICONS.skipForward}</button>
    </div>

    <div class="ps-vol-row">
      <button type="button" class="ps-vol-btn" id="ps-vol-mute" aria-label="Mutar / Desmutar">${VOL_ICON}</button>
      <input type="range" class="ps-vol-range" id="ps-vol-range" min="0" max="1" step="0.02" value="${(vol / 100).toFixed(2)}" aria-label="Volume">
      <span class="ps-vol-pct" id="ps-vol-pct">${vol}%</span>
    </div>

    <div class="ps-actions">
      <button type="button" class="ps-action-pill" data-ps-artist>${ICONS.profile}<span>Ver artista</span></button>
      ${track.album ? `<button type="button" class="ps-action-pill" data-ps-album>${ICONS.disc}<span>Ver álbum</span></button>` : ''}
      <button type="button" class="ps-action-pill is-accent" data-ps-post>${ICONS.edit}<span>Postar</span></button>
    </div>`;

  const seekRange = body.querySelector('#ps-seek-range');
  const fillEl = body.querySelector('#ps-slider-fill');
  const curEl = body.querySelector('#ps-time-cur');

  const applySeek = (val) => {
    const clamped = Math.max(0, Math.min(100, Number(val) || 0));
    if (fillEl) fillEl.style.width = `${clamped}%`;
    const dur = globalAudio.audio?.duration || 30;
    if (curEl) curEl.textContent = formatTime((clamped / 100) * dur);
    globalAudio.seekToPercent?.(clamped);
  };

  seekRange?.addEventListener('pointerdown', () => { draggingSeek = true; });
  seekRange?.addEventListener('pointerup', () => { draggingSeek = false; });
  seekRange?.addEventListener('pointercancel', () => { draggingSeek = false; });
  seekRange?.addEventListener('input', () => applySeek(seekRange.value));
  seekRange?.addEventListener('change', () => { draggingSeek = false; applySeek(seekRange.value); });

  const volRange = body.querySelector('#ps-vol-range');
  const volPct = body.querySelector('#ps-vol-pct');
  const volMuteBtn = body.querySelector('#ps-vol-mute');
  volRange?.addEventListener('input', () => {
    const v = parseFloat(volRange.value);
    if (!Number.isNaN(v)) {
      window._setPlayerVolume?.(v);
      if (volPct) volPct.textContent = `${Math.round(v * 100)}%`;
    }
  });
  volMuteBtn?.addEventListener('click', () => {
    window._toggleMute?.();
    const nextV = globalAudio.volume ?? 0;
    if (volRange) volRange.value = String(nextV);
    if (volPct) volPct.textContent = `${Math.round(nextV * 100)}%`;
  });
}

export function syncPlayerSheet(event, data) {
  if (!sheetEl || !sheetEl.isConnected) return;
  if (event === 'trackchange') {
    if (data) renderSheetBody(data);
    return;
  }
  if (event === 'play') {
    const btn = sheetEl.querySelector('#ps-play-btn');
    if (btn) { btn.innerHTML = ICONS.pause; btn.setAttribute('aria-label', 'Pausar'); }
    return;
  }
  if (event === 'pause') {
    const btn = sheetEl.querySelector('#ps-play-btn');
    if (btn) { btn.innerHTML = ICONS.play; btn.setAttribute('aria-label', 'Reproduzir'); }
    return;
  }
  if (event === 'timeupdate' && !draggingSeek) {
    const pct = data?.progress || 0;
    const fill = sheetEl.querySelector('#ps-slider-fill');
    const range = sheetEl.querySelector('#ps-seek-range');
    const cur = sheetEl.querySelector('#ps-time-cur');
    const dur = sheetEl.querySelector('#ps-time-dur');
    if (fill) fill.style.width = `${pct}%`;
    if (range) range.value = pct;
    if (cur) cur.textContent = data?.formattedCurrentTime || '0:00';
    if (dur) dur.textContent = data?.formattedDuration || '0:00';
  }
}
