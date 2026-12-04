// Fluid X-style custom video player + client-side video metadata/poster extraction
import { esc, safeUrl } from './dom.js';
import { globalAudio } from './audio.js';
import { reducedMotion } from './motion.js';

export const MAX_VIDEO_BYTES = 30 * 1024 * 1024; // 30 MB
const ALLOWED_VIDEO_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'video/x-m4v',
]);

const SVG_PLAY = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`;
const SVG_PAUSE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`;
const SVG_VOL_ON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;
const SVG_VOL_OFF = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;
const SVG_FULLSCREEN = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>`;

export function formatVideoTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

/**
 * Validate a picked video file and extract width, height, duration and first-frame JPEG poster.
 * @param {File} file
 * @returns {Promise<{ file: File, previewUrl: string, posterDataUrl: string, width: number, height: number, duration: number }>}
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
        } catch { /* tainted or unsupported codec */ }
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
 * Render the custom X-style video player HTML for a post or chat message.
 * @param {{ url: string, poster?: string, width?: number, height?: number, duration?: number }} video
 * @param {{ context?: 'feed'|'chat' }} opts
 */
export function renderVideoPlayerHtml(video, { context = 'feed' } = {}) {
  const src = safeUrl(video?.url || '');
  if (!src) return '';
  const poster = safeUrl(video?.poster || '');
  const w = Number(video?.width) || 0;
  const h = Number(video?.height) || 0;
  // Clamp aspect ratio so ultra-tall videos don't take over the entire viewport
  let ratioStyle = '';
  if (w > 0 && h > 0) {
    const clamped = Math.max(0.62, Math.min(2.1, w / h));
    ratioStyle = `aspect-ratio:${clamped.toFixed(3)};`;
  }
  const dur = Number(video?.duration) > 0 ? formatVideoTime(video.duration) : '0:00';
  const isFeed = context === 'feed';

  return `
    <div class="rm-video-player is-${context} is-paused is-muted" data-rm-video="1" data-autoplay="${isFeed ? '1' : '0'}" style="${ratioStyle}" onclick="event.stopPropagation()">
      <video
        class="rm-video-el"
        src="${src}"
        ${poster ? `poster="${poster}"` : ''}
        playsinline
        webkit-playsinline
        preload="metadata"
        ${isFeed ? 'muted loop' : 'muted'}
      ></video>

      <button type="button" class="rm-video-center-play" data-rm-action="toggle" aria-label="Reproduzir vídeo">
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
          <button type="button" class="rm-video-btn" data-rm-action="mute" aria-label="Som">
            ${SVG_VOL_OFF}
          </button>
          <button type="button" class="rm-video-btn" data-rm-action="fullscreen" aria-label="Tela cheia" title="Tela cheia">
            ${SVG_FULLSCREEN}
          </button>
        </div>
      </div>
    </div>`;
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
      }, 2200));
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

  v.addEventListener('play', () => {
    syncPlayerUI(wrap);
    if (!v.muted) {
      try { globalAudio.pause(); } catch { /* ignore */ }
      pauseOtherVideos(v, true);
    }
    revealControls(wrap, true);
  });
  v.addEventListener('pause', () => {
    syncPlayerUI(wrap);
    clearTimeout(hideTimers.get(wrap));
    wrap.classList.add('show-controls');
  });
  v.addEventListener('ended', () => {
    syncPlayerUI(wrap);
    wrap.classList.add('show-controls');
  });
  v.addEventListener('volumechange', () => {
    syncPlayerUI(wrap);
    if (!v.muted && !v.paused) {
      try { globalAudio.pause(); } catch { /* ignore */ }
      pauseOtherVideos(v, true);
    }
  });
  v.addEventListener('timeupdate', () => updateProgressUI(wrap));
  v.addEventListener('loadedmetadata', () => updateProgressUI(wrap));
  v.addEventListener('progress', () => updateProgressUI(wrap));

  viewportObserver?.observe(wrap);
  syncPlayerUI(wrap);
}

function scanAndBind(root = document) {
  root.querySelectorAll?.('[data-rm-video="1"]').forEach(bindVideoElement);
}

export function initVideoPlayers() {
  if (initialized) return;
  initialized = true;

  // Pause audible videos when global music player starts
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
        if (!v) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.62) {
          if (wrap.dataset.autoplay === '1' && wrap.dataset.userPaused !== '1' && !reducedMotion()) {
            // Autoplay muted in feed like X
            if (v.paused) {
              v.muted = true;
              v.play().catch(() => {});
            }
          }
        } else if (!v.paused) {
          v.pause();
        }
      });
    }, { threshold: [0, 0.25, 0.62] });
  }

  // Click delegation for play/pause, mute, fullscreen
  document.addEventListener('click', (e) => {
    const wrap = e.target.closest?.('[data-rm-video="1"]');
    if (!wrap) return;
    bindVideoElement(wrap);
    const v = wrap.querySelector('.rm-video-el');
    if (!v) return;

    const actionEl = e.target.closest('[data-rm-action]');
    const action = actionEl?.dataset.rmAction;

    if (action === 'mute') {
      e.stopPropagation();
      v.muted = !v.muted;
      if (!v.muted && v.paused) {
        wrap.dataset.userPaused = '0';
        v.play().catch(() => {});
      }
      revealControls(wrap, true);
      return;
    }

    if (action === 'fullscreen') {
      e.stopPropagation();
      try {
        if (document.fullscreenElement === wrap) {
          document.exitFullscreen?.();
        } else if (wrap.requestFullscreen) {
          wrap.requestFullscreen();
        } else if (v.webkitEnterFullscreen) {
          v.webkitEnterFullscreen();
        }
      } catch { /* ignore */ }
      return;
    }

    if (action === 'seek-wrap' || e.target.closest('[data-rm-scrub]')) {
      e.stopPropagation();
      return;
    }

    // Tapping the video or play/pause button toggles playback
    e.stopPropagation();
    if (v.paused || v.ended) {
      wrap.dataset.userPaused = '0';
      // In chat, tapping play unmutes right away so the user hears the clip immediately
      if (wrap.classList.contains('is-chat') && v.muted) v.muted = false;
      pauseOtherVideos(v, false);
      v.play().catch(() => {
        v.muted = true;
        v.play().catch(() => {});
      });
    } else {
      wrap.dataset.userPaused = '1';
      v.pause();
    }
    revealControls(wrap, true);
  });

  // Scrubber input delegation
  document.addEventListener('input', (e) => {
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

  // Auto-bind any newly rendered video players in feed or chat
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
