// Pull-to-refresh for the Feed (touch & mobile app): rubber-band pull at top triggers server sync
import { SPRINGS, reducedMotion } from './motion.js';

const THRESHOLD = 66;
const MAX_PULL = 112;

export function bindFeedPullToRefresh(feedTab, onRefresh) {
  if (!feedTab || feedTab._ptrBound) return;
  feedTab._ptrBound = true;

  let indicator = feedTab.querySelector('.ptr-indicator');
  if (!indicator) {
    indicator = document.createElement('div');
    indicator.className = 'ptr-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    indicator.innerHTML = `<span class="ptr-spinner"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"></path><polyline points="21 3 21 9 15 9"></polyline></svg></span>`;
    feedTab.prepend(indicator);
  }

  let pulling = false;
  let refreshing = false;
  let startY = 0;
  let startX = 0;
  let pullDist = 0;
  let armed = false;

  const isAtTop = () => {
    const winTop = window.scrollY || document.documentElement.scrollTop || 0;
    const elTop = feedTab.scrollTop || 0;
    return winTop <= 1 && elTop <= 1;
  };

  const setVisual = (dist, spinning = false) => {
    const p = Math.min(1, dist / THRESHOLD);
    indicator.style.transform = `translate3d(-50%, ${Math.round(dist - 44)}px, 0) scale(${(0.72 + 0.28 * p).toFixed(3)})`;
    indicator.style.opacity = String(Math.min(1, p * 1.15).toFixed(3));
    indicator.classList.toggle('is-armed', p >= 1);
    indicator.classList.toggle('is-spinning', spinning);
    const svg = indicator.querySelector('svg');
    if (svg) {
      svg.style.transform = spinning ? '' : `rotate(${Math.round(p * 260)}deg)`;
    }
  };

  const reset = () => {
    indicator.classList.remove('is-spinning', 'is-armed');
    const svg = indicator.querySelector('svg');
    if (svg) svg.style.transform = '';
    if (!reducedMotion()) {
      indicator.animate(
        [{ transform: indicator.style.transform || 'translate3d(-50%, 0, 0)', opacity: +(indicator.style.opacity || 0) },
         { transform: 'translate3d(-50%, -44px, 0) scale(0.72)', opacity: 0 }],
        { duration: SPRINGS.snappy.duration, easing: SPRINGS.snappy.easing }
      );
    }
    indicator.style.transform = 'translate3d(-50%, -44px, 0) scale(0.72)';
    indicator.style.opacity = '0';
  };

  feedTab.addEventListener('touchstart', (e) => {
    if (refreshing || !feedTab.classList.contains('active') || document.body.classList.contains('composing')) return;
    if (e.touches.length !== 1 || !isAtTop()) return;
    if (e.target.closest('input, textarea, .modal-overlay.active, .rm-video-lightbox')) return;
    startY = e.touches[0].clientY;
    startX = e.touches[0].clientX;
    pullDist = 0;
    armed = false;
    pulling = true;
  }, { passive: true });

  feedTab.addEventListener('touchmove', (e) => {
    if (!pulling || refreshing) return;
    const dy = e.touches[0].clientY - startY;
    const dx = Math.abs(e.touches[0].clientX - startX);
    if (dy <= 0 || !isAtTop()) {
      if (pullDist > 0) { pullDist = 0; setVisual(0, false); }
      return;
    }
    // Horizontal swipe belongs to swipeTabs
    if (pullDist === 0 && dx > dy * 0.9) { pulling = false; return; }
    // Rubber-band curve
    pullDist = Math.min(MAX_PULL, dy * 0.52);
    if (pullDist > 6) {
      setVisual(pullDist, false);
      const nowArmed = pullDist >= THRESHOLD;
      if (nowArmed && !armed) {
        armed = true;
        navigator.vibrate?.(10);
      } else if (!nowArmed && armed) {
        armed = false;
      }
    }
  }, { passive: true });

  const finishPull = async () => {
    if (!pulling) return;
    pulling = false;
    if (pullDist >= THRESHOLD && !refreshing) {
      refreshing = true;
      setVisual(THRESHOLD, true);
      try {
        await Promise.resolve(onRefresh?.());
      } catch { /* ignore */ }
      setTimeout(() => {
        refreshing = false;
        pullDist = 0;
        reset();
      }, 260);
    } else if (pullDist > 0) {
      pullDist = 0;
      reset();
    }
  };

  feedTab.addEventListener('touchend', finishPull, { passive: true });
  feedTab.addEventListener('touchcancel', finishPull, { passive: true });
}
