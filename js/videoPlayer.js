// Fluid X / Threads-style custom video player + fullscreen lightbox viewer
import { esc, safeUrl } from './dom.js';
import { globalAudio } from './audio.js';
import { animateSpring, reducedMotion } from './motion.js';

export const MAX_VIDEO_BYTES = 30 * 1024 * 1024; // 30 MB
const VIDEO_VOL_KEY = 'rmsn_video_vol_v1';
const ALLOWED_VIDEO_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'video/x-m4v',
]);

function getSavedVideoVolume() {
  try {
    const v = Number(localStorage.getItem(VIDEO_VOL_KEY));
    if (Number.isFinite(v) && v >= 0 && v <= 1) return v;
  } catch { /* ignore */ }
  return 0.85;
}

let savedVideoVolume = getSavedVideoVolume();
let prevNonZeroVolume = savedVideoVolume > 0.05 ? savedVideoVolume : 0.85;

function setSavedVideoVolume(vol) {
  const clamped = Math.max(0, Math.min(1, Number(vol) || 0));
  savedVideoVolume = clamped;
  if (clamped > 0.05) prevNonZeroVolume = clamped;
  try { localStorage.setItem(VIDEO_VOL_KEY, String(clamped)); } catch { /* ignore */ }
}

const SVG_PLAY = `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`;
const SVG_PAUSE = `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`;
const SVG_VOL_ON = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;
const SVG_VOL_OFF = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;
const SVG_EXPAND = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>`;
const SVG_CLOSE = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;

export function formatVideoTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

/**
 * Validate a picked video file and extract width, height, duration and first-frame JPEG poster.
 */
export function prepareVideoFile(file) {
  return new Promise((resolve, reject) => {
    if (!file) { reject(new Error('Nenhum vídeo selecionado.')); return; }
    const type = (file.type || '').toLowerCase();
    const isVideoExt = /\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(file.name || '');
    if (!type.startsWith('video/') && !isVideoExt) {
      reject(new Error('Formato não suportado. Envie MP4, WebM ou MOV.'));
      return;
    }
    if (type && !ALLOWED_VIDEO_TYPES.has(type) && !isVideoExt) {
      reject(new Error('Formato de vídeo não suportado. Use MP4, WebM ou MOV.'));
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      reject(new Error('Vídeo muito grande. O limite é 30 MB.'));
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'auto';
    v.muted = true;
    v.playsInline = true;
    v.crossOrigin = 'anonymous';

    let settled = false;
    const finish = (meta) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      v.removeAttribute('src');
      try { v.load(); } catch { /* ignore */ }
      resolve({ file, previewUrl, ...meta });
    };

    const captureFrame = () => {
      const w = v.videoWidth || 0;
      const h = v.videoHeight || 0;
      const dur = Number.isFinite(v.duration) ? Math.round(v.duration * 10) / 10 : 0;
      let posterDataUrl = '';
      if (w > 0 && h > 0) {
        try {
          const maxW = 720;
          const scale = w > maxW ? maxW / w : 1;
          const cw = Math.max(1, Math.round(w * scale));
          const ch = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(v, 0, 0, cw, ch);
          posterDataUrl = canvas.toDataURL('image/jpeg', 0.78);
        } catch { /* ignore */ }
      }
      finish({ posterDataUrl, width: w, height: h, duration: dur });
    };

    const timer = setTimeout(() => {
      finish({
        posterDataUrl: '',
        width: v.videoWidth || 0,
        height: v.videoHeight || 0,
        duration: Number.isFinite(v.duration) ? Math.round(v.duration * 10) / 10 : 0,
      });
    }, 4500);

    v.onloadeddata = () => {
      if (v.duration > 0.4) {
        try { v.currentTime = Math.min(0.25, v.duration / 4); } catch { captureFrame(); }
      } else {
        captureFrame();
      }
    };
    v.onseeked = captureFrame;
    v.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      URL.revokeObjectURL(previewUrl);
      reject(new Error('Não foi possível ler este vídeo. Tente MP4 ou WebM.'));
    };

    v.src = previewUrl;
  });
}

/**
 * Render the custom X/Threads-style inline video player HTML for a post or chat message.
 */
export function renderVideoPlayerHtml(video, { context = 'feed' } = {}) {
  const src = safeUrl(video?.url || '');
  if (!src) return '';
  const poster = safeUrl(video?.poster || '');
  const w = Number(video?.width) || 0;
  const h = Number(video?.height) || 0;
  let ratioStyle = '';
  if (w > 0 && h > 0) {
    const clamped = Math.max(0.62, Math.min(2.1, w / h));
    ratioStyle = `aspect-ratio:${clamped.toFixed(3)};`;
  }
  const dur = Number(video?.duration) > 0 ? formatVideoTime(video.duration) : '0:00';
  const isFeed = context === 'feed';

  return `
    <div class="rm-video-player is-${context} is-paused is-muted" data-rm-video="1" data-autoplay="${isFeed ? '1' : '0'}" style="${ratioStyle}">
      <video
        class="rm-video-el"
        src="${src}"
        ${poster ? `poster="${poster}"` : ''}
        playsinline
        webkit-playsinline
        preload="metadata"
        muted
        loop
      ></video>

      <button type="button" class="rm-video-center-play" data-rm-action="expand" aria-label="Ampliar e reproduzir vídeo">
        <span class="rm-video-center-icon">${SVG_PLAY}</span>
      </button>

      <div class="rm-video-badge-dur" data-rm-dur-badge>${esc(dur)}</div>

      <button type="button" class="rm-video-mute-pill" data-rm-action="mute" aria-label="Ativar ou silenciar som" title="Som">
        ${SVG_VOL_OFF}
      </button>

      <div class="rm-video-controls" data-rm-controls>
        <div class="rm-video-progress-wrap" data-rm-action="seek-wrap">
          <div class="rm-video-progress-bg">
            <div class="rm-video-progress-buf" data-rm-buf></div>
            <div class="rm-video-progress-fill" data-rm-fill></div>
          </div>
          <input type="range" class="rm-video-scrub" data-rm-scrub min="0" max="1000" value="0" step="1" aria-label="Progresso do vídeo">
        </div>
        <div class="rm-video-bar">
          <button type="button" class="rm-video-btn" data-rm-action="toggle" aria-label="Play/Pause">
            ${SVG_PLAY}
          </button>
          <span class="rm-video-time" data-rm-time>0:00 / ${esc(dur)}</span>
          <span class="rm-video-spacer"></span>
          <div class="rm-video-vol-wrap">
            <button type="button" class="rm-video-btn" data-rm-action="mute" aria-label="Som">
              ${SVG_VOL_OFF}
            </button>
            <input type="range" class="rm-video-vol" data-rm-vol min="0" max="100" value="0" aria-label="Volume do vídeo">
          </div>
          <button type="button" class="rm-video-btn" data-rm-action="expand" aria-label="Ampliar vídeo" title="Ampliar">
            ${SVG_EXPAND}
          </button>
        </div>
      </div>
    </div>`;
}

// ──────────────────────────────────────────
// EXPANDED LIGHTBOX PLAYER (X / THREADS STYLE)
// ──────────────────────────────────────────

let activeLightbox = null;

function closeVideoLightbox() {
  if (!activeLightbox) return;
  const { root, sourceWrap, lbVideo, onKey } = activeLightbox;
  activeLightbox = null;

  document.removeEventListener('keydown', onKey);

  // Move the exact same <video> element back into its inline card (zero re-buffer!)
  if (lbVideo && sourceWrap && sourceWrap.isConnected) {
    sourceWrap.insertBefore(lbVideo, sourceWrap.firstChild);
    lbVideo.muted = true;
    syncPlayerUI(sourceWrap);
    updateProgressUI(sourceWrap);
    if (sourceWrap.dataset.autoplay === '1' && sourceWrap.dataset.userPaused !== '1' && !reducedMotion()) {
      lbVideo.play().catch(() => { });
    } else {
      try { lbVideo.pause(); } catch { /* ignore */ }
    }
  } else {
    try { lbVideo?.pause(); } catch { /* ignore */ }
  }

  root.classList.remove('open');
  setTimeout(() => root.remove(), reducedMotion() ? 0 : 180);
}

function openVideoLightbox(sourceWrap) {
  const inlineV = sourceWrap?.querySelector('.rm-video-el');
  if (!inlineV) return;

  if (activeLightbox) closeVideoLightbox();

  // Pause other videos and global music player so sound is exclusive
  pauseOtherVideos(inlineV, false);
  try { globalAudio.pause(); } catch { /* ignore */ }

  const root = document.createElement('div');
  root.className = 'rm-video-lightbox';
  root.id = 'rm-video-lightbox';
  root.innerHTML = `
    <div class="rm-vlb-scrim" data-close></div>
    <div class="rm-vlb-stage">
      <button type="button" class="rm-vlb-close" data-close aria-label="Fechar vídeo">${SVG_CLOSE}</button>
      <div class="rm-video-player is-lightbox is-paused show-controls" data-rm-video="1" data-autoplay="0">
        <button type="button" class="rm-video-center-play" data-rm-action="toggle" aria-label="Reproduzir ou pausar">
          <span class="rm-video-center-icon">${SVG_PLAY}</span>
        </button>

        <div class="rm-video-controls" data-rm-controls>
          <div class="rm-video-progress-wrap" data-rm-action="seek-wrap">
            <div class="rm-video-progress-bg">
              <div class="rm-video-progress-buf" data-rm-buf></div>
              <div class="rm-video-progress-fill" data-rm-fill></div>
            </div>
            <input type="range" class="rm-video-scrub" data-rm-scrub min="0" max="1000" value="0" step="1" aria-label="Progresso do vídeo">
          </div>
          <div class="rm-video-bar">
            <button type="button" class="rm-video-btn" data-rm-action="toggle" aria-label="Play/Pause">
              ${SVG_PLAY}
            </button>
            <span class="rm-video-time" data-rm-time>0:00 / 0:00</span>
            <span class="rm-video-spacer"></span>
            <div class="rm-video-vol-wrap">
              <button type="button" class="rm-video-btn" data-rm-action="mute" aria-label="Som">
                ${SVG_VOL_ON}
              </button>
              <input type="range" class="rm-video-vol" data-rm-vol min="0" max="100" value="${Math.round(savedVideoVolume * 100)}" aria-label="Volume do vídeo">
            </div>
          </div>
        </div>
      </div>
    </div>`;

  document.body.appendChild(root);
  const stageEl = root.querySelector('.rm-vlb-stage');
  const lbWrap = root.querySelector('.rm-video-player');
  // Move the live <video> element into the lightbox (no second decoder, no re-download!)
  lbWrap.insertBefore(inlineV, lbWrap.firstChild);

  const onKey = (e) => {
    if (e.key === 'Escape') closeVideoLightbox();
    else if (e.key === ' ' && activeLightbox) {
      e.preventDefault();
      if (inlineV.paused) inlineV.play().catch(() => { });
      else inlineV.pause();
    }
  };
  document.addEventListener('keydown', onKey);

  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]') || e.target === stageEl) {
      e.stopPropagation();
      closeVideoLightbox();
    }
  });

  activeLightbox = { root, sourceWrap, lbVideo: inlineV, onKey };

  // Clear any stale error state and play WITH SOUND inside the user click gesture
  lbWrap.classList.remove('has-error');
  lbWrap.querySelector('.rm-video-error')?.remove();
  inlineV.muted = savedVideoVolume === 0;
  inlineV.volume = savedVideoVolume > 0 ? savedVideoVolume : prevNonZeroVolume;
  inlineV.play().catch(() => {
    inlineV.muted = true;
    inlineV.play().catch(() => { });
  });
  syncPlayerUI(lbWrap);
  updateProgressUI(lbWrap);

  requestAnimationFrame(() => {
    root.classList.add('open');
    if (!reducedMotion()) {
      animateSpring(lbWrap, [
        { opacity: 0.4, transform: 'scale(0.94)' },
        { opacity: 1, transform: 'scale(1)' },
      ], 'smooth');
    }
  });
}

// ──────────────────────────────────────────
// GLOBAL DELEGATED CONTROLLER + AUTOPLAY OBSERVER
// ──────────────────────────────────────────

let initialized = false;
let viewportObserver = null;
const boundVideos = new WeakSet();
const hideTimers = new WeakMap();

function syncPlayerUI(wrap) {
  const v = wrap?.querySelector('.rm-video-el');
  if (!v) return;
  const playing = !v.paused && !v.ended;
  wrap.classList.toggle('is-playing', playing);
  wrap.classList.toggle('is-paused', !playing);
  wrap.classList.toggle('is-muted', v.muted || v.volume === 0);

  const toggleBtn = wrap.querySelector('.rm-video-bar [data-rm-action="toggle"]');
  if (toggleBtn) toggleBtn.innerHTML = playing ? SVG_PAUSE : SVG_PLAY;

  const muteIcon = (v.muted || v.volume === 0) ? SVG_VOL_OFF : SVG_VOL_ON;
  wrap.querySelectorAll('[data-rm-action="mute"]').forEach(b => { b.innerHTML = muteIcon; });

  const volSlider = wrap.querySelector('[data-rm-vol]');
  if (volSlider && document.activeElement !== volSlider) {
    volSlider.value = String((v.muted || v.volume === 0) ? 0 : Math.round((v.volume ?? savedVideoVolume) * 100));
  }
}

function updateProgressUI(wrap) {
  const v = wrap?.querySelector('.rm-video-el');
  if (!v) return;
  const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
  const cur = v.currentTime || 0;
  const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;

  const fill = wrap.querySelector('[data-rm-fill]');
  if (fill) fill.style.width = `${pct.toFixed(2)}%`;

  const scrub = wrap.querySelector('[data-rm-scrub]');
  if (scrub && document.activeElement !== scrub) {
    scrub.value = String(Math.round(pct * 10));
  }

  const timeEl = wrap.querySelector('[data-rm-time]');
  if (timeEl && dur > 0) {
    timeEl.textContent = `${formatVideoTime(cur)} / ${formatVideoTime(dur)}`;
  }

  const badge = wrap.querySelector('[data-rm-dur-badge]');
  if (badge && dur > 0) {
    const remaining = Math.max(0, dur - cur);
    badge.textContent = !v.paused ? formatVideoTime(remaining) : formatVideoTime(dur);
  }

  const buf = wrap.querySelector('[data-rm-buf]');
  if (buf && dur > 0 && v.buffered?.length) {
    try {
      const end = v.buffered.end(v.buffered.length - 1);
      buf.style.width = `${Math.min(100, (end / dur) * 100).toFixed(1)}%`;
    } catch { /* ignore */ }
  }
}

function revealControls(wrap, autoHide = true) {
  if (!wrap) return;
  wrap.classList.add('show-controls');
  clearTimeout(hideTimers.get(wrap));
  if (autoHide) {
    const v = wrap.querySelector('.rm-video-el');
    if (v && !v.paused) {
      hideTimers.set(wrap, setTimeout(() => {
        wrap.classList.remove('show-controls');
      }, 2400));
    }
  }
}

function pauseOtherVideos(exceptVideo, onlyAudible = false) {
  document.querySelectorAll('.rm-video-el').forEach(other => {
    if (other === exceptVideo) return;
    if (onlyAudible) {
      if (!other.muted) other.muted = true;
    } else if (!other.paused) {
      other.pause();
    }
  });
}

function bindVideoElement(wrap) {
  const v = wrap?.querySelector('.rm-video-el');
  if (!v || boundVideos.has(v)) return;
  boundVideos.add(v);

  // Always resolve the CURRENT parent player (inline OR lightbox when moved)
  const host = () => v.closest('[data-rm-video="1"]') || wrap;

  v.addEventListener('play', () => {
    const h = host();
    h.classList.remove('has-error');
    h.querySelector('.rm-video-error')?.remove();
    syncPlayerUI(h);
    if (!v.muted) {
      try { globalAudio.pause(); } catch { /* ignore */ }
      pauseOtherVideos(v, true);
    }
    revealControls(h, true);
  });
  v.addEventListener('playing', () => {
    const h = host();
    h.classList.remove('has-error');
    h.querySelector('.rm-video-error')?.remove();
    syncPlayerUI(h);
  });
  v.addEventListener('pause', () => {
    const h = host();
    syncPlayerUI(h);
    clearTimeout(hideTimers.get(h));
    h.classList.add('show-controls');
  });
  v.addEventListener('ended', () => {
    const h = host();
    syncPlayerUI(h);
    h.classList.add('show-controls');
  });
  v.addEventListener('volumechange', () => {
    const h = host();
    syncPlayerUI(h);
    if (!v.muted && !v.paused) {
      try { globalAudio.pause(); } catch { /* ignore */ }
      pauseOtherVideos(v, true);
    }
  });
  v.addEventListener('timeupdate', () => updateProgressUI(host()));
  v.addEventListener('loadedmetadata', () => updateProgressUI(host()));
  v.addEventListener('progress', () => updateProgressUI(host()));
  v.addEventListener('error', () => {
    const h = host();
    if (!h || h.querySelector('.rm-video-error')) return;
    h.classList.add('has-error');
    const src = safeUrl(v.currentSrc || v.getAttribute('src') || '');
    const errEl = document.createElement('div');
    errEl.className = 'rm-video-error';
    errEl.innerHTML = `
      <span>Não foi possível reproduzir este vídeo neste navegador.</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
        <button type="button" class="rm-video-error-link" style="border:0;cursor:pointer;background:rgba(255,255,255,0.14);" data-rm-action="retry">Tentar de novo</button>
        ${src ? `<a class="rm-video-error-link" href="${src}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Abrir vídeo</a>` : ''}
      </div>`;
    h.appendChild(errEl);
  });

  if (!wrap.classList.contains('is-lightbox')) {
    viewportObserver?.observe(wrap);
  }
  syncPlayerUI(wrap);
}

function scanAndBind(root = document) {
  root.querySelectorAll?.('[data-rm-video="1"]').forEach(bindVideoElement);
}

export function initVideoPlayers() {
  if (initialized) return;
  initialized = true;

  try {
    globalAudio.on?.('play', () => {
      document.querySelectorAll('.rm-video-el').forEach(v => {
        if (!v.muted) v.muted = true;
      });
    });
  } catch { /* ignore */ }

  if ('IntersectionObserver' in window) {
    viewportObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        const wrap = entry.target;
        const v = wrap.querySelector('.rm-video-el');
        if (!v || activeLightbox) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.62) {
          if (wrap.dataset.autoplay === '1' && wrap.dataset.userPaused !== '1' && !reducedMotion()) {
            if (v.paused) {
              v.muted = true;
              v.play().catch(() => { });
            }
          }
        } else if (!v.paused) {
          v.pause();
        }
      });
    }, { threshold: [0, 0.25, 0.62] });
  }

  // Click delegation for inline & lightbox players
  document.addEventListener('click', (e) => {
    const wrap = e.target.closest?.('[data-rm-video="1"]');
    if (!wrap) return;
    bindVideoElement(wrap);
    const v = wrap.querySelector('.rm-video-el');
    if (!v) return;

    const isLightbox = wrap.classList.contains('is-lightbox');
    const actionEl = e.target.closest('[data-rm-action]');
    const action = actionEl?.dataset.rmAction;

    if (action === 'retry') {
      e.stopPropagation();
      wrap.classList.remove('has-error');
      wrap.querySelector('.rm-video-error')?.remove();
      try { v.load(); } catch { /* ignore */ }
      v.play().catch(() => { });
      return;
    }

    if (action === 'seek-wrap' || e.target.closest('[data-rm-scrub]') || e.target.closest('[data-rm-vol]')) {
      e.stopPropagation();
      return;
    }

    if (action === 'mute') {
      e.stopPropagation();
      if (v.muted || v.volume === 0) {
        const vol = savedVideoVolume > 0.05 ? savedVideoVolume : prevNonZeroVolume;
        v.muted = false;
        v.volume = vol;
        setSavedVideoVolume(vol);
      } else {
        v.muted = true;
      }
      if (!v.muted && v.paused) {
        wrap.dataset.userPaused = '0';
        v.play().catch(() => { });
      }
      syncPlayerUI(wrap);
      revealControls(wrap, true);
      return;
    }

    if (action === 'expand' && !isLightbox) {
      e.stopPropagation();
      openVideoLightbox(wrap);
      return;
    }

    if (action === 'toggle') {
      e.stopPropagation();
      if (v.paused || v.ended) {
        wrap.dataset.userPaused = '0';
        v.muted = false;
        v.volume = 1;
        pauseOtherVideos(v, false);
        v.play().catch(() => {
          v.muted = true;
          v.play().catch(() => { });
        });
      } else {
        wrap.dataset.userPaused = '1';
        v.pause();
      }
      revealControls(wrap, true);
      return;
    }

    // Clicking the video surface itself:
    // - Inline (Feed / Chat): opens the expanded X/Threads lightbox WITH SOUND!
    // - Inside Lightbox: toggles controls visibility (or plays if paused)
    e.stopPropagation();
    if (!isLightbox) {
      openVideoLightbox(wrap);
    } else if (v.paused || v.ended) {
      v.play().catch(() => { });
      revealControls(wrap, true);
    } else if (wrap.classList.contains('show-controls')) {
      clearTimeout(hideTimers.get(wrap));
      wrap.classList.remove('show-controls');
    } else {
      revealControls(wrap, true);
    }
  });

  // Scrubber & volume slider input delegation
  document.addEventListener('input', (e) => {
    const volSlider = e.target.closest?.('[data-rm-vol]');
    if (volSlider) {
      const wrap = volSlider.closest('[data-rm-video="1"]');
      const v = wrap?.querySelector('.rm-video-el');
      if (!v) return;
      const vol = Math.max(0, Math.min(1, (Number(volSlider.value) || 0) / 100));
      v.volume = vol;
      v.muted = vol === 0;
      setSavedVideoVolume(vol);
      if (!v.muted && v.paused) {
        wrap.dataset.userPaused = '0';
        v.play().catch(() => { });
      }
      syncPlayerUI(wrap);
      revealControls(wrap, true);
      return;
    }
    const scrub = e.target.closest?.('[data-rm-scrub]');
    if (!scrub) return;
    const wrap = scrub.closest('[data-rm-video="1"]');
    const v = wrap?.querySelector('.rm-video-el');
    if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
    v.currentTime = (Number(scrub.value) / 1000) * v.duration;
    updateProgressUI(wrap);
    revealControls(wrap, true);
  });

  // Show controls gently on hover (desktop)
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const wrap = e.target.closest?.('[data-rm-video="1"]');
    if (wrap) revealControls(wrap, true);
  }, { passive: true });

  const mo = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches?.('[data-rm-video="1"]')) bindVideoElement(node);
        else if (node.querySelector) scanAndBind(node);
      }
    }
  });
  mo.observe(document.body, { childList: true, subtree: true });
  scanAndBind(document);
}
