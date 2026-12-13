// Profile module — render, edit, follow, pin, showcase, sub-tabs
import { esc, safeUrl, cssUrl, jsArg, avatarInner, isImageAvatar } from './dom.js';
import * as Storage from './storage.js';
import { ICONS } from './icons.js';
import { renderPostCard } from './feed.js';
import { openSearchModalForFeaturedSong } from './ui.js';
import { getArtistImage } from './lastfm.js';
import { searchArtists, searchAlbums } from './api.js';
import { presenceOf, fetchReviewsBy, fetchPostsBy, fetchRankingsBy } from './sync.js';
import { mergeRatings } from './ratings.js';
import { openRankingView } from './rankingCard.js';
import { mountTabIndicator, tabDirection, animatePanel } from './tabs.js';
import { bindSwipeTabs } from './swipeTabs.js';
import { growFrom, stagger, animateSpring, reducedMotion, swapPanels, transitionExit } from './motion.js';
import { BIO_FONTS, bioFont, bioFontStyle } from './bioFonts.js';
import { adminBadge } from './badges.js';
import { profileTitlesHtml } from './titles.js';
import { vinylStage, playAttr, playIcon, playClass } from './audio.js';

// ──────────────────────────────────────────
// DOMINANT COLOR EXTRACTION (VINYL WALL CARDS)
// ──────────────────────────────────────────

const CURATED_DARK_TINTS = [
  { bg: '#231830', border: '#38264D' }, // deep plum
  { bg: '#181E30', border: '#27314E' }, // midnight indigo
  { bg: '#261B18', border: '#3D2B26' }, // warm espresso
  { bg: '#2B1822', border: '#452536' }, // dusty burgundy
  { bg: '#162520', border: '#243D35' }, // deep forest
  { bg: '#1B222C', border: '#2C3747' }, // slate dusk
  { bg: '#282016', border: '#403323' }, // dark umber
  { bg: '#1F192B', border: '#332947' }, // obsidian violet
];

const artworkTintCache = new Map();

function fallbackTintFor(seed) {
  const s = String(seed || 'vinyl');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return CURATED_DARK_TINTS[Math.abs(h) % CURATED_DARK_TINTS.length];
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return [h * 360, s * 100, l * 100];
}

function hslCss(h, s, l) {
  return `hsl(${Math.round(h)} ${Math.round(s)}% ${Math.round(l)}%)`;
}

function extractDominantTint(url) {
  if (!url) return Promise.resolve(null);
  if (artworkTintCache.has(url)) return Promise.resolve(artworkTintCache.get(url));
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 12;
        canvas.height = 12;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 12, 12);
        const { data } = ctx.getImageData(0, 0, 12, 12);
        let rSum = 0, gSum = 0, bSum = 0, wSum = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const [, sat, lum] = rgbToHsl(r, g, b);
          // Favor mid-tone chromatic pixels over pure white/black corners
          const weight = (lum > 10 && lum < 88 ? 1 : 0.25) * (0.35 + sat / 100);
          rSum += r * weight;
          gSum += g * weight;
          bSum += b * weight;
          wSum += weight;
        }
        if (!wSum) { artworkTintCache.set(url, null); resolve(null); return; }
        const [h, s] = rgbToHsl(rSum / wSum, gSum / wSum, bSum / wSum);
        const clampedSat = s < 8 ? 10 : Math.min(42, Math.max(24, s * 0.65));
        const tint = {
          bg: hslCss(h, clampedSat, 17),
          border: hslCss(h, clampedSat, 26),
        };
        artworkTintCache.set(url, tint);
        resolve(tint);
      } catch {
        artworkTintCache.set(url, null);
        resolve(null);
      }
    };
    img.onerror = () => { artworkTintCache.set(url, null); resolve(null); };
    img.src = url;
  });
}

function hydrateVinylWallTints(root) {
  root?.querySelectorAll?.('[data-vw-tint-src]').forEach(card => {
    const url = card.dataset.vwTintSrc;
    if (!url) return;
    extractDominantTint(url).then(tint => {
      if (!tint || !card.isConnected) return;
      card.style.setProperty('--vw-bg', tint.bg);
      card.style.setProperty('--vw-border', tint.border);
    });
  });
}

const hiResArtwork = (url) => (typeof url === 'string' && url
  ? url.replace(/100x100bb|60x60bb/, '600x600bb')
  : '');

// ──────────────────────────────────────────
// VINYL WALL BLOCK RESOLUTION & RENDER
// ──────────────────────────────────────────

function resolveVinylWallBlocks(user, isMe) {
  if (Array.isArray(user.vinylWall)) {
    return user.vinylWall;
  }
  const blocks = [];
  const topArtists = (user.topArtistsMonth || (user.topArtist ? [user.topArtist] : [])).slice(0, 5);
  if (topArtists.length || isMe) {
    blocks.push({ id: 'auto_artists', type: 'artists' });
  }
  (user.songShowcase || []).slice(0, 8).forEach((song, idx) => {
    blocks.push({
      id: `auto_song_${song.id || idx}`,
      type: 'music',
      track: song,
      size: idx % 2 === 0 ? 'compact' : 'tall',
    });
  });

  // Recent photo posts from this user as mixed-media art tiles
  const recentPhotos = Storage.getFeedPosts('all')
    .filter(p => p.authorId === user.id && (p.imageUrl || (Array.isArray(p.images) && p.images[0])))
    .slice(0, 2);
  recentPhotos.forEach((p, idx) => {
    const imgUrl = p.imageUrl || p.images?.[0];
    if (imgUrl) {
      blocks.push({
        id: `auto_photo_${p.id || idx}`,
        type: 'photo',
        imageUrl: imgUrl,
        caption: (p.text || '').trim().slice(0, 64),
        size: idx % 2 === 0 ? 'tall' : 'compact',
      });
    }
  });

  // Fill with Top Tracks from Last.fm if showcase is still sparse
  const musicCount = blocks.filter(b => b.type === 'music').length;
  if (musicCount < 3 && Array.isArray(user.topTracksMonth)) {
    user.topTracksMonth.slice(0, 3 - musicCount).forEach((t, idx) => {
      if (!t?.title) return;
      blocks.push({
        id: `auto_toptrack_${idx}`,
        type: 'music',
        track: {
          id: t.id || `top_${idx}_${t.title}`,
          title: t.title,
          artist: t.artist || '',
          artwork: t.artwork || '',
          previewUrl: t.previewUrl || '',
        },
        size: idx % 2 === 0 ? 'compact' : 'tall',
      });
    });
  }

  return blocks;
}

// ──────────────────────────────────────────
// VINYL WALL STATE, 2D FLIP & PRESS-AND-HOLD DRAG-AND-DROP
// ──────────────────────────────────────────

let vinylEditMode = false;
let vinylActiveUserId = null;

function ensureMaterializedWall() {
  const cur = Storage.getActiveUser();
  if (!cur) return [];
  if (Array.isArray(cur.vinylWall)) return [...cur.vinylWall];
  const resolved = resolveVinylWallBlocks(cur, true).map((b, i) => ({
    ...b,
    id: b.id?.startsWith('auto_') ? `vw_${Date.now()}_${i}` : (b.id || `vw_${Date.now()}_${i}`),
  }));
  Storage.setVinylWall(resolved);
  return resolved;
}

function flipMasonry(container, mutate) {
  if (!container) { mutate(); return; }
  const before = new Map();
  container.querySelectorAll('.vw-card[data-vw-id]').forEach(el => {
    const r = el.getBoundingClientRect();
    before.set(el.dataset.vwId, { left: r.left, top: r.top });
  });
  mutate();
  if (reducedMotion() || !before.size) return;
  container.querySelectorAll('.vw-card[data-vw-id]').forEach(el => {
    if (el.classList.contains('is-drag-placeholder')) return;
    const prev = before.get(el.dataset.vwId);
    if (!prev) return;
    const next = el.getBoundingClientRect();
    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
      animateSpring(el, [
        { transform: `translate3d(${dx}px, ${dy}px, 0)` },
        { transform: 'translate3d(0, 0, 0)' }
      ], 'smooth');
    }
  });
}

function minusBtnHtml(idx, editMode) {
  if (!editMode) return '';
  return `<button type="button" class="vw-remove-minus" aria-label="Remover bloco" title="Remover" onclick="event.stopPropagation();window._vwRemoveAt(${idx})"><span aria-hidden="true">−</span></button>`;
}

function vinylMusicCardHtml(block, idx, editMode) {
  const t = block.track || {};
  const art = hiResArtwork(t.artwork);
  const safeArt = safeUrl(art);
  const tint = artworkTintCache.get(safeArt) || fallbackTintFor(`${t.title || ''}|${t.artist || ''}`);
  const sizeClass = block.size === 'compact' ? ' vw-card-compact' : ' vw-card-tall';
  const playAction = editMode ? '' : `onclick="window._playTrack(${jsArg(t)})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window._playTrack(${jsArg(t)});}"`;
  return `
    <article class="vw-card vw-card-music${sizeClass}" data-vw-idx="${idx}" data-vw-id="${esc(block.id)}"
      style="--vw-bg:${tint.bg};--vw-border:${tint.border};"
      ${safeArt ? `data-vw-tint-src="${esc(safeArt)}"` : ''}>
      ${minusBtnHtml(idx, editMode)}
      <div class="vw-cover-wrap" ${editMode ? '' : 'role="button" tabindex="0"'} ${playAction}
        aria-label="Tocar ${esc(t.title || 'música')}">
        ${safeArt
          ? `<img class="vw-cover" src="${safeArt}" alt="${esc(t.title || '')}" loading="lazy" decoding="async" draggable="false">`
          : `<div class="vw-cover vw-cover-fallback">${ICONS.disc}</div>`}
      </div>
      <div class="vw-music-footer">
        <div class="vw-music-meta">
          <div class="vw-music-title" title="${esc(t.title || '')}">${esc(t.title || 'Sem título')}</div>
          <div class="vw-music-artist" title="${esc(t.artist || '')}">${esc(t.artist || 'Artista')}</div>
        </div>
        <button type="button" class="vw-play-btn${playClass(t)}" ${playAttr(t)}
          ${editMode ? 'tabindex="-1"' : `onclick="event.stopPropagation();window._playTrack(${jsArg(t)})"`}
          aria-label="Reproduzir ${esc(t.title || 'música')}" title="Tocar / Pausar">
          ${playIcon(t)}
        </button>
      </div>
    </article>`;
}

function vinylArtistSingleCardHtml(block, idx, editMode) {
  const a = block.artist || {};
  const name = a.name || 'Artista';
  const img = safeUrl(a.imageUrl);
  const tint = artworkTintCache.get(img) || fallbackTintFor(`artist|${name}`);
  const clickAttr = editMode ? '' : `role="button" tabindex="0" onclick="window._searchArtistInCatalog(${jsArg(name)})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window._searchArtistInCatalog(${jsArg(name)});}"`;
  return `
    <article class="vw-card vw-card-artist-single" data-vw-idx="${idx}" data-vw-id="${esc(block.id)}"
      style="--vw-bg:${tint.bg};--vw-border:${tint.border};"
      ${img ? `data-vw-tint-src="${esc(img)}"` : ''} ${clickAttr} aria-label="Artista ${esc(name)}">
      ${minusBtnHtml(idx, editMode)}
      <div class="vw-artist-single-photo-wrap">
        ${artistPhotoHtml({ name, imageUrl: a.imageUrl }, 'vw-artist-single-photo')}
        <div class="vw-artist-single-scrim" aria-hidden="true"></div>
        <span class="vw-artist-badge">Artista</span>
      </div>
      <div class="vw-artist-single-body">
        <div class="vw-artist-single-name" title="${esc(name)}">${esc(name)}</div>
        ${a.genre ? `<div class="vw-artist-single-genre">${esc(a.genre)}</div>` : `<div class="vw-artist-single-genre">Ver discografia</div>`}
      </div>
    </article>`;
}

function vinylAlbumCardHtml(block, idx, editMode) {
  const al = block.album || {};
  const title = al.title || 'Álbum';
  const artist = al.artist || '';
  const art = safeUrl(hiResArtwork(al.artwork));
  const tint = artworkTintCache.get(art) || fallbackTintFor(`album|${title}|${artist}`);
  const clickAttr = editMode ? '' : `role="button" tabindex="0" onclick="window._searchAlbumInCatalog(${jsArg(title)}, ${jsArg(artist)})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window._searchAlbumInCatalog(${jsArg(title)}, ${jsArg(artist)});}"`;
  return `
    <article class="vw-card vw-card-album" data-vw-idx="${idx}" data-vw-id="${esc(block.id)}"
      style="--vw-bg:${tint.bg};--vw-border:${tint.border};"
      ${art ? `data-vw-tint-src="${esc(art)}"` : ''} ${clickAttr} aria-label="Álbum ${esc(title)}">
      ${minusBtnHtml(idx, editMode)}
      <div class="vw-cover-wrap">
        ${art
          ? `<img class="vw-cover" src="${art}" alt="${esc(title)}" loading="lazy" decoding="async" draggable="false">`
          : `<div class="vw-cover vw-cover-fallback">${ICONS.disc}</div>`}
        <span class="vw-album-pill">Álbum</span>
      </div>
      <div class="vw-music-footer vw-album-footer">
        <div class="vw-music-meta">
          <div class="vw-music-title" title="${esc(title)}">${esc(title)}</div>
          <div class="vw-music-artist" title="${esc(artist)}">${esc(artist)}${al.year ? ` · ${esc(al.year)}` : ''}</div>
        </div>
      </div>
    </article>`;
}

function vinylReviewCardHtml(block, idx, editMode) {
  const r = block.review || {};
  const t = r.track || {};
  const art = safeUrl(hiResArtwork(t.artwork));
  const tint = artworkTintCache.get(art) || fallbackTintFor(`review|${t.title || r.text || ''}`);
  const score = Number(r.rating) > 0 ? Number(r.rating).toFixed(1) : '';
  const openAttr = (!editMode && r.postId)
    ? `role="button" tabindex="0" onclick="window._openPostView(${jsArg(r.postId)})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window._openPostView(${jsArg(r.postId)});}"`
    : '';
  return `
    <article class="vw-card vw-card-review" data-vw-idx="${idx}" data-vw-id="${esc(block.id)}"
      style="--vw-bg:${tint.bg};--vw-border:${tint.border};"
      ${art ? `data-vw-tint-src="${esc(art)}"` : ''} ${openAttr}>
      ${minusBtnHtml(idx, editMode)}
      <div class="vw-review-head">
        ${art
          ? `<img class="vw-review-cover" src="${art}" alt="${esc(t.title || '')}" loading="lazy" decoding="async" draggable="false">`
          : `<span class="vw-review-cover vw-review-cover-empty">${ICONS.disc}</span>`}
        <div class="vw-review-meta">
          <div class="vw-review-title">${esc(t.title || 'Review')}</div>
          ${t.artist ? `<div class="vw-review-artist">${esc(t.artist)}</div>` : ''}
        </div>
      </div>
      ${score ? `<div class="vw-review-score">${ICONS.star}<span>${score}</span></div>` : ''}
      ${r.text ? `<p class="vw-review-text">“${esc(r.text)}”</p>` : ''}
      ${t.previewUrl && !editMode ? `
        <button type="button" class="vw-play-btn vw-review-play${playClass(t)}" ${playAttr(t)}
          onclick="event.stopPropagation();window._playTrack(${jsArg(t)})"
          aria-label="Reproduzir ${esc(t.title || 'música')}">${playIcon(t)}</button>` : ''}
    </article>`;
}

function vinylPhotoCardHtml(block, idx, editMode) {
  const src = safeUrl(block.imageUrl);
  if (!src) return '';
  const sizeClass = block.size === 'compact' ? ' vw-photo-square' : ' vw-photo-tall';
  return `
    <article class="vw-card vw-card-photo${sizeClass}" data-vw-idx="${idx}" data-vw-id="${esc(block.id)}"
      ${editMode ? '' : `data-zoom-src="${esc(src)}" role="button" tabindex="0"`}
      aria-label="${esc(block.caption || 'Ver imagem do mural')}">
      ${minusBtnHtml(idx, editMode)}
      <img class="vw-photo-img" src="${src}" alt="${esc(block.caption || '')}" loading="lazy" decoding="async" draggable="false">
      ${block.caption ? `<div class="vw-photo-caption">${esc(block.caption)}</div>` : ''}
    </article>`;
}

function vinylGifCardHtml(block, idx, editMode) {
  const src = safeUrl(block.gifUrl || block.imageUrl);
  if (!src) return '';
  return `
    <article class="vw-card vw-card-photo vw-card-gif" data-vw-idx="${idx}" data-vw-id="${esc(block.id)}"
      ${editMode ? '' : `data-zoom-src="${esc(src)}" role="button" tabindex="0"`}
      aria-label="${esc(block.caption || 'GIF do mural')}">
      ${minusBtnHtml(idx, editMode)}
      <img class="vw-photo-img" src="${src}" alt="${esc(block.caption || 'GIF')}" loading="lazy" decoding="async" draggable="false">
      <span class="vw-gif-badge" aria-hidden="true">GIF</span>
      ${block.caption ? `<div class="vw-photo-caption">${esc(block.caption)}</div>` : ''}
    </article>`;
}

function vinylArtistsCardHtml(block, idx, user, isMe, editMode) {
  const topArtists = (user.topArtistsMonth || (user.topArtist ? [user.topArtist] : [])).slice(0, 4);
  if (!topArtists.length) {
    if (!isMe) return '';
    return `
      <article class="vw-card vw-card-artists vw-card-artists-empty" data-vw-idx="${idx}" data-vw-id="${esc(block.id)}">
        ${minusBtnHtml(idx, editMode)}
        <div class="vw-artists-head">
          <span class="vw-artists-kicker">Top Artistas</span>
        </div>
        <p class="vw-artists-empty-text">Conecte seu Last.fm ou escolha seus artistas favoritos.</p>
        ${!editMode ? `<button type="button" class="doodle-btn doodle-btn-primary doodle-btn-sm vw-artists-cta" onclick="window._openSpotifyModal()">
          ${ICONS.lastfm}<span>Conectar</span>
        </button>` : ''}
      </article>`;
  }
  return `
    <article class="vw-card vw-card-artists" data-vw-idx="${idx}" data-vw-id="${esc(block.id)}">
      ${minusBtnHtml(idx, editMode)}
      <div class="vw-artists-head">
        <span class="vw-artists-kicker">Top Artistas</span>
        ${isMe && !editMode ? `<button type="button" class="vw-artists-sync" onclick="window._openSpotifyModal()" title="Atualizar Top Artistas" aria-label="Atualizar Top Artistas">${ICONS.edit}</button>` : ''}
      </div>
      <div class="vw-artists-grid" data-count="${topArtists.length}">
        ${topArtists.map(a => `
          <button type="button" class="vw-artist-tile" ${editMode ? 'tabindex="-1"' : `onclick="window._searchArtistInCatalog(${jsArg(a.name)})"`} title="Ver músicas de ${esc(a.name)}">
            ${artistPhotoHtml(a, 'vw-artist-photo')}
            <span class="vw-artist-name">${esc(a.name)}</span>
          </button>`).join('')}
      </div>
    </article>`;
}

function buildMasonryColumnsHtml(blocks, user, isMe, editMode, dragId = null) {
  const rendered = blocks.map((b, idx) => {
    let html = '';
    let weight = 1;
    if (b.type === 'music') {
      html = vinylMusicCardHtml(b, idx, editMode);
      weight = b.size === 'compact' ? 0.92 : 1.32;
    } else if (b.type === 'artist') {
      html = vinylArtistSingleCardHtml(b, idx, editMode);
      weight = 1.24;
    } else if (b.type === 'album') {
      html = vinylAlbumCardHtml(b, idx, editMode);
      weight = 1.32;
    } else if (b.type === 'review') {
      html = vinylReviewCardHtml(b, idx, editMode);
      weight = 1.18;
    } else if (b.type === 'photo') {
      html = vinylPhotoCardHtml(b, idx, editMode);
      weight = b.size === 'compact' ? 1.02 : 1.38;
    } else if (b.type === 'gif') {
      html = vinylGifCardHtml(b, idx, editMode);
      weight = 1.08;
    } else if (b.type === 'artists') {
      html = vinylArtistsCardHtml(b, idx, user, isMe, editMode);
      weight = 1.24;
    }
    if (!html) return null;
    if (dragId && b.id === dragId) {
      html = html.replace('class="vw-card ', 'class="vw-card is-drag-placeholder ');
    }
    return { html, weight };
  }).filter(Boolean);

  const left = [], right = [];
  let hLeft = 0, hRight = 0;
  rendered.forEach(item => {
    if (hLeft <= hRight) { left.push(item.html); hLeft += item.weight; }
    else { right.push(item.html); hRight += item.weight; }
  });
  return { count: rendered.length, left, right };
}

function blockWeight(b) {
  if (!b) return 1;
  if (b.type === 'music') return b.size === 'compact' ? 0.92 : 1.32;
  if (b.type === 'artist') return 1.24;
  if (b.type === 'album') return 1.32;
  if (b.type === 'review') return 1.18;
  if (b.type === 'photo') return b.size === 'compact' ? 1.02 : 1.38;
  if (b.type === 'gif') return 1.08;
  if (b.type === 'artists') return 1.24;
  return 1;
}

// Single global drag state so switching profiles never leaks window pointer listeners
let vwDrag = null;

function ensureGlobalVwDragListeners() {
  if (window._vwGlobalDragListeners) return;
  window._vwGlobalDragListeners = true;

  const stopTouchScroll = (e) => { if (vwDrag?.dragging) e.preventDefault(); };
  window.addEventListener('touchmove', stopTouchScroll, { passive: false });

  window.addEventListener('pointermove', (e) => {
    if (!vwDrag || e.pointerId !== vwDrag.pointerId) return;
    vwDrag.onMove(e);
  });
  window.addEventListener('pointerup', (e) => {
    if (!vwDrag || e.pointerId !== vwDrag.pointerId) return;
    vwDrag.onEnd();
  });
  window.addEventListener('pointercancel', (e) => {
    if (!vwDrag || e.pointerId !== vwDrag.pointerId) return;
    vwDrag.onEnd();
  });
}

function bindVinylWallDrag(host) {
  if (host._vwDragBound) return;
  host._vwDragBound = true;
  ensureGlobalVwDragListeners();

  // Never let browser image-drag or mobile long-press context menu steal the drag gesture
  host.addEventListener('dragstart', (e) => {
    if (host.dataset.isMe === '1' && vinylEditMode) e.preventDefault();
  });
  host.addEventListener('contextmenu', (e) => {
    if (host.dataset.isMe === '1' && vinylEditMode && e.target.closest('.vw-card')) e.preventDefault();
  });

  host.addEventListener('pointerdown', (e) => {
    if (vwDrag) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target.closest('.vw-remove-minus, .vw-toolbar, button.vw-edit-btn, button.vw-add-btn, button.vw-done-btn')) return;
    if (!vinylEditMode && e.target.closest('button')) return;
    const card = e.target.closest('.vw-card[data-vw-idx]');
    if (!card || host.dataset.isMe !== '1') return;

    const isTouch = e.pointerType === 'touch';
    const startX = e.clientX;
    const startY = e.clientY;
    let lastX = startX;
    let lastY = startY;
    let pressTimer = 0;
    let scrollRaf = 0;
    let lastSwapAt = 0;
    let dragging = false;
    let dragBlocks = null;
    let dragId = null;
    let dragIdx = -1;
    let ghost = null;
    let ghostOrigLeft = 0;
    let ghostOrigTop = 0;

    if (vinylEditMode) card.classList.add('is-pressing');

    const stopAutoScroll = () => {
      if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
    };

    // Move existing live DOM cards between the 2 columns — ZERO innerHTML rebuild, ZERO image flicker!
    const reorderDomInPlace = () => {
      const grid = host.querySelector('.vinyl-wall-grid');
      if (!grid || !dragBlocks) return;
      const cols = grid.querySelectorAll('.vinyl-wall-col');
      if (cols.length < 2) return;
      const byId = new Map();
      grid.querySelectorAll('.vw-card[data-vw-id]').forEach(el => byId.set(el.dataset.vwId, el));

      flipMasonry(grid, () => {
        let hLeft = 0, hRight = 0;
        dragBlocks.forEach((b, idx) => {
          const el = byId.get(b.id);
          if (!el) return;
          el.dataset.vwIdx = String(idx);
          const rm = el.querySelector('.vw-remove-minus');
          if (rm) rm.setAttribute('onclick', `event.stopPropagation();window._vwRemoveAt(${idx})`);
          const w = blockWeight(b);
          if (hLeft <= hRight) { cols[0].appendChild(el); hLeft += w; }
          else { cols[1].appendChild(el); hRight += w; }
        });
      });
    };

    const hitTestSwap = (cx, cy) => {
      if (!dragging || !dragBlocks) return;
      const now = Date.now();
      if (now - lastSwapAt < 230) return; // cooldown kills ping-pong oscillation completely

      const grid = host.querySelector('.vinyl-wall-grid');
      if (!grid) return;
      const cards = [...grid.querySelectorAll('.vw-card[data-vw-idx]')];
      let targetIdx = -1;
      for (const c of cards) {
        const i = Number(c.dataset.vwIdx);
        if (i === dragIdx || c.dataset.vwId === dragId) continue;
        const r = c.getBoundingClientRect();
        // Inner 76% core hit box so brushing an edge never causes erratic jumps
        const padX = Math.min(18, r.width * 0.12);
        const padY = Math.min(18, r.height * 0.12);
        if (cx >= r.left + padX && cx <= r.right - padX && cy >= r.top + padY && cy <= r.bottom - padY) {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx === -1 || targetIdx === dragIdx) return;
      const [moved] = dragBlocks.splice(dragIdx, 1);
      dragBlocks.splice(targetIdx, 0, moved);
      dragIdx = targetIdx;
      lastSwapAt = now;
      reorderDomInPlace();
      navigator.vibrate?.(6);
    };

    const runAutoScroll = () => {
      if (!dragging) { scrollRaf = 0; return; }
      const edge = 84;
      const vh = window.innerHeight;
      let delta = 0;
      if (lastY < edge) delta = -Math.round(((edge - lastY) / edge) * 14);
      else if (lastY > vh - edge) delta = Math.round(((lastY - (vh - edge)) / edge) * 14);
      if (delta) {
        window.scrollBy(0, delta);
        hitTestSwap(lastX, lastY);
      }
      scrollRaf = requestAnimationFrame(runAutoScroll);
    };

    const beginDrag = () => {
      clearTimeout(pressTimer);
      pressTimer = 0;
      let liveCard = card;
      if (!vinylEditMode) {
        vinylEditMode = true;
        const u = Storage.getActiveUser();
        if (u) renderVinylWall(host, u, true);
        liveCard = host.querySelector(`.vw-card[data-vw-id="${CSS.escape(card.dataset.vwId || '')}"]`) || card;
      }
      liveCard.classList.remove('is-pressing');
      dragBlocks = ensureMaterializedWall();
      const id = liveCard.dataset.vwId;
      dragIdx = dragBlocks.findIndex(b => b.id === id);
      if (dragIdx === -1) dragIdx = Number(liveCard.dataset.vwIdx);
      if (dragIdx < 0 || dragIdx >= dragBlocks.length) { vwDrag = null; return; }
      dragId = dragBlocks[dragIdx].id;
      liveCard.dataset.vwId = dragId;
      dragging = true;
      if (vwDrag) vwDrag.dragging = true;
      navigator.vibrate?.(14);

      const rect = liveCard.getBoundingClientRect();
      ghostOrigLeft = rect.left;
      ghostOrigTop = rect.top;
      ghost = liveCard.cloneNode(true);
      ghost.classList.remove('is-drag-placeholder', 'is-pressing');
      ghost.classList.add('vw-drag-ghost');
      ghost.style.width = `${rect.width}px`;
      ghost.style.height = `${rect.height}px`;
      ghost.style.left = `${ghostOrigLeft}px`;
      ghost.style.top = `${ghostOrigTop}px`;
      ghost.style.transform = `translate3d(${lastX - startX}px, ${lastY - startY}px, 0) scale(1.04)`;
      document.body.appendChild(ghost);

      liveCard.classList.add('is-drag-placeholder');
      document.body.classList.add('vw-is-dragging');
      scrollRaf = requestAnimationFrame(runAutoScroll);
    };

    const onMove = (ev) => {
      lastX = ev.clientX;
      lastY = ev.clientY;
      const dx = lastX - startX;
      const dy = lastY - startY;
      const dist = Math.hypot(dx, dy);

      if (!dragging) {
        // Mouse in edit mode: start dragging immediately once moved >= 5px (zero lag!)
        if (!isTouch && vinylEditMode && dist >= 5) {
          beginDrag();
          return;
        }
        // Touch or non-edit mode: cancel hold if user clearly intends to scroll
        const wobbleLimit = isTouch ? 16 : 10;
        if (dist > wobbleLimit) {
          clearTimeout(pressTimer);
          pressTimer = 0;
          card.classList.remove('is-pressing');
          vwDrag = null;
        }
        return;
      }

      if (ghost) {
        ghost.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(1.04)`;
      }
      hitTestSwap(lastX, lastY);
    };

    const onEnd = () => {
      clearTimeout(pressTimer);
      pressTimer = 0;
      stopAutoScroll();
      card.classList.remove('is-pressing');
      document.body.classList.remove('vw-is-dragging');
      const wasDragging = dragging;
      dragging = false;
      vwDrag = null;
      if (!wasDragging) return;

      const finalBlocks = dragBlocks;
      const finalId = dragId;
      const g = ghost;
      ghost = null;
      if (finalBlocks) Storage.setVinylWall(finalBlocks);

      const targetCard = finalId ? host.querySelector(`.vw-card[data-vw-id="${CSS.escape(finalId)}"]`) : null;
      if (g && targetCard && !reducedMotion()) {
        const dest = targetCard.getBoundingClientRect();
        g.style.transition = 'transform 180ms cubic-bezier(0.2, 0.9, 0.25, 1), opacity 180ms ease';
        g.style.transform = `translate3d(${dest.left - ghostOrigLeft}px, ${dest.top - ghostOrigTop}px, 0) scale(1)`;
        setTimeout(() => {
          g.remove();
          targetCard.classList.remove('is-drag-placeholder');
        }, 185);
      } else {
        g?.remove();
        targetCard?.classList.remove('is-drag-placeholder');
      }
    };

    vwDrag = { pointerId: e.pointerId, dragging: false, onMove, onEnd };
    const holdMs = vinylEditMode ? (isTouch ? 150 : 110) : (isTouch ? 380 : 320);
    pressTimer = setTimeout(() => {
      pressTimer = 0;
      if (vwDrag && card.isConnected) beginDrag();
    }, holdMs);
  });
}

function renderVinylWall(el, user, isMe) {
  if (!isMe) vinylEditMode = false;
  if (vinylActiveUserId !== user.id) {
    vinylEditMode = false;
    vinylActiveUserId = user.id;
  }
  el.dataset.isMe = isMe ? '1' : '0';

  const editMode = isMe && vinylEditMode;
  const blocks = resolveVinylWallBlocks(user, isMe);
  const { count, left, right } = buildMasonryColumnsHtml(blocks, user, isMe, editMode);

  const toolbarHtml = isMe ? `
    <div class="vw-toolbar">
      ${editMode ? `
        <button type="button" class="vw-add-btn" onclick="window._openWallAddModal()">
          ${ICONS.plus}<span>Adicionar</span>
        </button>
        <button type="button" class="vw-done-btn" onclick="window._toggleWallEditMode(false)">
          ${ICONS.check}<span>Concluir</span>
        </button>
      ` : `
        <button type="button" class="vw-edit-btn" onclick="window._toggleWallEditMode(true)">
          ${ICONS.gridEdit}<span>Editar</span>
        </button>
      `}
    </div>
    ${editMode ? `<div class="vw-edit-hint">Segure e arraste um bloco para mudar a posição</div>` : ''}` : '';

  if (!count) {
    el.innerHTML = `
      ${toolbarHtml}
      <div class="vw-empty">
        <div class="vw-empty-icon">${ICONS.vinylWall}</div>
        <div class="vw-empty-title">${isMe ? 'Seu Vinyl Wall está vazio' : 'Mural ainda vazio'}</div>
        <p class="vw-empty-sub">${isMe ? 'Toque em Editar ou Adicionar acima para montar seu mural com artistas, músicas, reviews, fotos ou GIFs.' : 'Este perfil ainda não adicionou blocos ao mural.'}</p>
      </div>`;
    return;
  }

  el.innerHTML = `
    ${toolbarHtml}
    <div class="vinyl-wall-grid${editMode ? ' is-editing' : ''}">
      <div class="vinyl-wall-col">${left.join('')}</div>
      <div class="vinyl-wall-col">${right.join('')}</div>
    </div>`;

  hydrateArtistImages(el, user.id);
  hydrateVinylWallTints(el);
  if (isMe) bindVinylWallDrag(el, user);
}

// ──────────────────────────────────────────
// PROFILE RENDER
// ──────────────────────────────────────────

// Music match with someone else's profile: one line under the follower counts, only when there is enough data
function matchLineHtml(user) {
  const match = Storage.calculateMusicalAffinity(Storage.getActiveUserId(), user.id);
  if (!match.hasEnoughData) return '';
  return `
    <button type="button" class="profile-match-line is-clickable" onclick="window._openAffinityBreakdown(${jsArg(user.id)})" title="Ver detalhes da sintonia musical">
      ${ICONS.sparkles}
      <span><strong>${Number(match.percentage) || 0}%</strong> de sintonia musical</span>
      <span class="profile-match-chevron" aria-hidden="true">${ICONS.chevronRight}</span>
    </button>`;
}

export function openAffinityBreakdownModal(targetUserId) {
  const me = Storage.getActiveUser();
  const other = Storage.getUserById(targetUserId);
  if (!me || !other) return;

  const data = Storage.calculateMusicalAffinity(me.id, other.id);
  document.getElementById('rm-affinity-dialog')?.remove();

  const pct = data.hasEnoughData ? (Number(data.percentage) || 0) : 0;
  const bd = data.breakdown || { artists: 0, genres: 0, tracks: 0, ratings: null, ratingCount: 0 };
  const labelFor = (p) => p >= 80 ? 'Sintonia altíssima' : p >= 60 ? 'Ótima sintonia' : p >= 40 ? 'Gosto parecido' : 'Universos diferentes';

  const rowHtml = (label, value, sub, chips = [], chipAction = '') => `
    <div class="aff-aspect">
      <div class="aff-aspect-head">
        <span class="aff-aspect-label">${esc(label)}</span>
        <span class="aff-aspect-val">${esc(value)}</span>
      </div>
      <div class="aff-bar-track"><div class="aff-bar-fill" style="--w:${Math.min(100, Math.max(4, Number(sub) || 0))}%"></div></div>
      ${chips.length ? `
        <div class="aff-chips">
          ${chips.slice(0, 8).map(c => chipAction
            ? `<button type="button" class="aff-chip is-link" data-aff-go="${chipAction}" data-aff-q="${esc(c)}">${esc(c)}</button>`
            : `<span class="aff-chip">${esc(c)}</span>`).join('')}
        </div>` : ''}
    </div>`;

  const root = document.createElement('div');
  root.id = 'rm-affinity-dialog';
  root.className = 'app-dialog affinity-dialog';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="app-dialog-panel affinity-panel" role="dialog" aria-modal="true" aria-labelledby="aff-title">
      <div class="app-dialog-head">
        <button type="button" class="photo-editor-icon" data-close aria-label="Fechar">${ICONS.close}</button>
        <h2 id="aff-title">Sintonia musical</h2>
        <span style="width:40px;" aria-hidden="true"></span>
      </div>
      <div class="app-dialog-body affinity-body">
        <div class="aff-hero">
          <div class="aff-avatars">
            <span class="aff-av">${avatarInner(me.avatar, me.name)}</span>
            <span class="aff-av is-second">${avatarInner(other.avatar, other.name)}</span>
          </div>
          <div class="aff-score-num">${pct}%</div>
          <div class="aff-score-sub">${esc(labelFor(pct))} entre você e ${esc(other.name)}</div>
        </div>

        ${data.hasEnoughData ? `
          <div class="aff-aspects">
            ${rowHtml(
              'Artistas em comum',
              data.sharedArtists?.length ? `${data.sharedArtists.length} ${data.sharedArtists.length === 1 ? 'artista' : 'artistas'}` : 'Nenhum ainda',
              bd.artists,
              data.sharedArtists || [],
              'artistas'
            )}
            ${rowHtml(
              'Músicas em comum',
              data.sharedTracks?.length ? `${data.sharedTracks.length} ${data.sharedTracks.length === 1 ? 'música' : 'músicas'}` : 'Nenhuma ainda',
              bd.tracks,
              data.sharedTracks || [],
              'musicas'
            )}
            ${rowHtml(
              'Gêneros compatíveis',
              data.sharedGenres?.length ? `${data.sharedGenres.length} ${data.sharedGenres.length === 1 ? 'gênero' : 'gêneros'}` : `${bd.genres}%`,
              bd.genres,
              (data.sharedGenres || []).map(g => g.charAt(0).toUpperCase() + g.slice(1))
            )}
            ${bd.ratings != null ? rowHtml(
              'Avaliações entre vocês',
              `★ ${data.avgRating} (${bd.ratingCount})`,
              bd.ratings
            ) : ''}
          </div>
        ` : `<p class="account-hint" style="text-align:center;">${esc(data.reason || 'Respondam mais desafios ou adicionem músicas ao mural para calcular a sintonia.')}</p>`}

        <div class="aff-footer">
          <button type="button" class="doodle-btn doodle-btn-primary aff-compare-btn" data-aff-compare="${esc(other.id)}">
            ${ICONS.compare}<span>Comparar listas com ${esc(other.name.split(' ')[0])}</span>
          </button>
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

  root.addEventListener('click', (e) => {
    const t = e.target.closest('button, [data-close]');
    if (!t) return;
    if (t.hasAttribute('data-close')) { close(); return; }
    if (t.dataset.affGo && t.dataset.affQ) {
      close();
      import('./search.js').then(s => s.openSearch(t.dataset.affQ, t.dataset.affGo)).catch(() => {});
      return;
    }
    if (t.dataset.affCompare) {
      close();
      window._compareWith?.(t.dataset.affCompare);
    }
  });

  growFrom(root.querySelector('.app-dialog-panel'));
  requestAnimationFrame(() => {
    root.classList.add('open');
    if (!reducedMotion()) {
      root.querySelectorAll('.aff-bar-fill').forEach((bar, i) => {
        animateSpring(bar, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], 'smooth', { delay: 60 + i * 55 });
      });
    }
  });
}

window._openAffinityBreakdown = (uid) => openAffinityBreakdownModal(uid);

export function renderProfileView(container, targetUserId, subTab = 'mural') {
  const user = Storage.getUserById(targetUserId) || Storage.getActiveUser();
  const activeUser = Storage.getActiveUser();
  const isMe = user.id === activeUser.id;
  const following = Storage.isFollowing(user.id);
  const followers = Storage.getFollowers(user.id);
  const followingList = Storage.getFollowing(user.id);
  const presence = isMe ? { online: true, known: true, label: 'online' } : presenceOf(user);

  // Normalize legacy tab ids cleanly
  const normalizedTab = subTab === 'playlists' || subTab === 'avaliados' ? 'musicas'
    : subTab === 'salvos' ? 'posts'
    : subTab;

  const handleDisplay = user.handle || `@${(user.name || 'usuario').toLowerCase().replace(/\s+/g, '')}`;

  // Banner: the user's image, or a subtle dark tint
  const bannerStyle = user.bannerUrl && cssUrl(user.bannerUrl)
    ? `background-image:url(${cssUrl(user.bannerUrl)});background-size:cover;background-position:center;`
    : `background:linear-gradient(135deg, color-mix(in srgb, var(--accent) 18%, var(--surface)), var(--surface));`;

  const avatarMarkup = avatarInner(user.avatar, user.name);

  const avatarHtml = `
    <div class="profile-avatar-wrap" ${isMe ? 'onclick="window._editAvatar()" title="Alterar foto de perfil"'
      : isImageAvatar(user.avatar) ? `data-zoom-src="${esc(safeUrl(user.avatar))}" role="button" tabindex="0" aria-label="Ver foto de perfil maior"` : ''}>
      <div class="profile-main-avatar">
        ${avatarMarkup}
      </div>
      ${isMe ? `
        <div class="avatar-edit-overlay">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>
        </div>` : ''}
    </div>`;

  const wrappedEntry = isMe ? window._wrappedMenuEntry?.() : null;
  const menuItemsHtml = isMe ? `
    <button type="button" class="profile-menu-item" onclick="window._closeProfileMenu();window._openProfileEdit()">${ICONS.edit}<span>Editar perfil</span></button>
    <button type="button" class="profile-menu-item" onclick="window._closeProfileMenu();window._openWallEditor()">${ICONS.gridEdit}<span>Editar mural</span></button>
    ${wrappedEntry ? `<button type="button" class="profile-menu-item" onclick="window._closeProfileMenu();window._openWrapped?.()">${ICONS.wrapped}<span>Meu Wrapped</span>${wrappedEntry.isNew ? '<span class="wrapped-new-tag">novo</span>' : ''}</button>` : ''}
    ${user.handle ? `<button type="button" class="profile-menu-item" onclick="window._closeProfileMenu();window._copyProfileLink(${jsArg(user.handle)})">${ICONS.share}<span>Copiar link</span></button>` : ''}
    <button type="button" class="profile-menu-item" onclick="window._closeProfileMenu();window._openMeSheet ? window._openMeSheet() : window._openDisplayModal?.()">${ICONS.gear}<span>Configurações</span></button>
  ` : `
    ${user.handle ? `<button type="button" class="profile-menu-item" onclick="window._closeProfileMenu();window._copyProfileLink(${jsArg(user.handle)})">${ICONS.share}<span>Copiar link</span></button>` : ''}
    <button type="button" class="profile-menu-item" onclick="window._closeProfileMenu();window._compareFromProfile(${jsArg(user.id)})">${ICONS.compare}<span>Comparar desafios</span></button>
    ${following ? `<button type="button" class="profile-menu-item" onclick="window._closeProfileMenu();window._openDMWith(${jsArg(user.id)})">${ICONS.chat}<span>Enviar mensagem</span></button>` : ''}
  `;

  container.innerHTML = `
    <div class="profile-wrap profile-equals">
      <!-- EQUALS Top Bar: < | @username + badge | ••• -->
      <header class="profile-topbar">
        <button type="button" class="profile-topbar-btn" onclick="window._profileGoBack()" aria-label="Voltar" title="Voltar">
          ${ICONS.chevronLeft}
        </button>
        <div class="profile-topbar-center">
          <span class="profile-topbar-handle">${esc(handleDisplay)}</span>${adminBadge(user.id)}
        </div>
        <div class="profile-topbar-menu-wrap">
          <button type="button" class="profile-topbar-btn" id="profile-topbar-menu-btn" onclick="window._toggleProfileMenu(event)"
            aria-label="Opções do perfil" aria-haspopup="menu" aria-expanded="false" title="Mais opções">
            ${ICONS.dotsHorizontal}
          </button>
          <div class="profile-topbar-dropdown" id="profile-topbar-menu" role="menu" hidden>
            ${menuItemsHtml}
          </div>
        </div>
      </header>

      <!-- Clickable Banner (no giant button) -->
      <div class="profile-banner${isMe ? ' is-editable' : ''}" style="${bannerStyle}"${isMe
        ? ' onclick="window._editBanner()" role="button" tabindex="0" aria-label="Alterar banner do perfil" title="Toque para alterar o banner" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();window._editBanner();}"'
        : (user.bannerUrl && safeUrl(user.bannerUrl) ? ` data-zoom-src="${esc(safeUrl(user.bannerUrl))}" role="button" tabindex="0" aria-label="Ver banner maior"` : '')}>
      </div>

      <!-- Compact Profile Summary -->
      <div class="profile-info-card">
        <div class="profile-top-row">
          ${avatarHtml}
          <div class="profile-action-row">
            ${user.handle ? `
              <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm profile-icon-action" onclick="window._copyProfileLink(${jsArg(user.handle)}, this)"
                title="Copiar link do perfil" aria-label="Copiar link do perfil">${ICONS.share}</button>` : ''}
            ${!isMe ? `
              <button type="button" class="doodle-btn doodle-btn-follow${following ? ' following' : ''}" id="follow-btn-${user.id}" data-follow-id="${user.id}"
                onclick="window._toggleFollow('${user.id}')">
                ${following ? 'Seguindo' : 'Seguir'}
              </button>
              <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm profile-icon-action" data-dm-id="${user.id}" onclick="window._openDMWith('${user.id}')"
                title="Mandar mensagem" aria-label="Mandar mensagem"${following ? '' : ' hidden'}>
                ${ICONS.chat}
              </button>
              <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm profile-compare-btn" onclick="window._compareFromProfile('${user.id}')"
                title="Comparar desafios" aria-label="Comparar desafios">${ICONS.compare}<span>Comparar</span></button>
            ` : `
              <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm profile-icon-action profile-menu-btn" onclick="window._openMeSheet()"
                title="Configurações" aria-label="Configurações: playlists, exibição, conta e sair" aria-haspopup="dialog">${ICONS.gear}</button>
            `}
          </div>
        </div>

        <div class="profile-details">
          <div class="profile-identity">
            <div class="profile-name">${esc(user.name)}${adminBadge(user.id)}
              ${presence.known ? `<span class="profile-presence${presence.online ? ' online' : ''}"><i aria-hidden="true"></i>${esc(presence.online ? 'Online' : presence.label.replace(/^visto/, 'Visto'))}</span>` : ''}
            </div>
          </div>
          <div class="profile-stats-row" data-stats-user="${user.id}">
            <div class="profile-stat" onclick="window._showFollowList('${user.id}', 'following')">
              <strong data-stat="following">${followingList.length}</strong><span>seguindo</span>
            </div>
            <div class="profile-stat" onclick="window._showFollowList('${user.id}', 'followers')">
              <strong data-stat="followers">${followers.length}</strong><span>seguidores</span>
            </div>
          </div>
          ${isMe ? '' : matchLineHtml(user)}
          ${profileTitlesHtml(user.id, isMe)}
          ${user.bio ? `<div class="profile-bio" style="${bioFontStyle(user.bioFont)}">${esc(user.bio)}</div>` : ''}
          ${buildSocialsHtml(user, isMe)}
        </div>

        <!-- 4 Icon Tabs (Mural, Posts/Reviews, Respostas/Reposts, Músicas/Playlists) -->
        <div class="profile-subtabs profile-icon-tabs" role="tablist" aria-label="Seções do perfil">
          <button type="button" role="tab" class="profile-subtab-btn active" data-profile-tab="mural"
            aria-label="Mural (Vinyl Wall)" title="Mural" aria-selected="true"
            onclick="window._switchProfileTab('mural', this)">${ICONS.vinylWall}</button>
          <button type="button" role="tab" class="profile-subtab-btn" data-profile-tab="posts"
            aria-label="Posts e Reviews" title="Posts e Reviews" aria-selected="false"
            onclick="window._switchProfileTab('posts', this)">${ICONS.feed}</button>
          <button type="button" role="tab" class="profile-subtab-btn" data-profile-tab="respostas"
            aria-label="Respostas e Reposts" title="Respostas e Reposts" aria-selected="false"
            onclick="window._switchProfileTab('respostas', this)">${ICONS.repost}</button>
          <button type="button" role="tab" class="profile-subtab-btn" data-profile-tab="musicas"
            aria-label="Avaliações" title="Avaliações" aria-selected="false"
            onclick="window._switchProfileTab('musicas', this)">${ICONS.disc}</button>
        </div>
      </div>

      <!-- Sub-tab content (swipe horizontal suave no mobile/app) -->
      <div class="profile-swipe-stage" id="profile-swipe-stage">
        <div id="profile-tab-mural"     class="profile-subtab-content"></div>
        <div id="profile-tab-posts"     class="profile-subtab-content" style="display:none;"></div>
        <div id="profile-tab-respostas" class="profile-subtab-content" style="display:none;"></div>
        <div id="profile-tab-musicas"   class="profile-subtab-content" style="display:none;"></div>
      </div>
    </div>`;

  // Topbar ••• menu handlers (with smooth exit transition)
  window._closeProfileMenu = () => {
    const m = document.getElementById('profile-topbar-menu');
    const b = document.getElementById('profile-topbar-menu-btn');
    if (b) b.setAttribute('aria-expanded', 'false');
    if (!m || m.hidden) return;
    if (reducedMotion()) { m.hidden = true; m.classList.remove('open'); return; }
    m.classList.remove('open');
    transitionExit(m, {
      to: { opacity: 0, transform: 'translate3d(0, -6px, 0) scale(0.96)' },
      duration: 130,
      onDone: () => { if (!m.classList.contains('open')) m.hidden = true; }
    });
  };
  window._toggleProfileMenu = (e) => {
    e?.stopPropagation?.();
    const m = document.getElementById('profile-topbar-menu');
    const b = document.getElementById('profile-topbar-menu-btn');
    if (!m) return;
    const willOpen = m.hidden || !m.classList.contains('open');
    if (!willOpen) { window._closeProfileMenu(); return; }
    m.getAnimations?.().forEach(a => a.cancel());
    m.hidden = false;
    m.classList.add('open');
    if (b) b.setAttribute('aria-expanded', 'true');
    if (!reducedMotion()) {
      animateSpring(m, [
        { opacity: 0, transform: 'translate3d(0, -6px, 0) scale(0.96)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
      ], 'snappy');
    }
  };
  if (!window._profileMenuDocListener) {
    window._profileMenuDocListener = true;
    document.addEventListener('click', (e) => {
      if (!e.target.closest?.('.profile-topbar-menu-wrap')) window._closeProfileMenu?.();
    });
  }

  // Open on the preserved sub-tab (default: mural)
  const shownTab = container.querySelector(`.profile-subtab-btn[data-profile-tab="${normalizedTab}"]`) ? normalizedTab : 'mural';
  if (shownTab !== 'mural') {
    container.querySelectorAll('.profile-subtab-btn').forEach(b => {
      const on = b.dataset.profileTab === shownTab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    container.querySelectorAll('.profile-subtab-content').forEach(c => { c.style.display = c.id === `profile-tab-${shownTab}` ? 'block' : 'none'; });
  }
  mountTabIndicator(container.querySelector('.profile-subtabs'), { key: 'profile-tabs' });

  loadProfileTab(shownTab, user.id, { initialSub: subTab });

  const PROFILE_TAB_ORDER = ['mural', 'posts', 'respostas', 'musicas'];
  let activeProfileSubtab = shownTab;

  window._switchProfileTab = (tabId, btn, { swiped = false } = {}) => {
    const buttons = [...container.querySelectorAll('.profile-subtab-btn')];
    const targetBtn = btn || buttons.find(b => b.dataset.profileTab === tabId);
    const prevBtn = buttons.find(b => b.classList.contains('active'));
    if (!targetBtn || prevBtn === targetBtn) return;
    const prevTabId = prevBtn?.dataset.profileTab;
    const direction = tabDirection(buttons.indexOf(prevBtn), buttons.indexOf(targetBtn));
    activeProfileSubtab = tabId;
    buttons.forEach(b => { b.classList.remove('active'); b.setAttribute('aria-selected', 'false'); });
    targetBtn.classList.add('active');
    targetBtn.setAttribute('aria-selected', 'true');
    const outEl = prevTabId ? document.getElementById(`profile-tab-${prevTabId}`) : null;
    const inEl = document.getElementById(`profile-tab-${tabId}`);
    // Ensure any other stray panels are hidden cleanly
    container.querySelectorAll('.profile-subtab-content').forEach(c => {
      if (c !== outEl && c !== inEl) {
        c.getAnimations?.().forEach(a => a.cancel());
        c.style.display = 'none';
      }
    });
    if (swiped) {
      // Swipe gesture itself animates the stage; swap immediately so there's no double animation
      if (outEl) outEl.style.display = 'none';
      if (inEl) { inEl.style.display = 'block'; loadProfileTab(tabId, user.id); }
      return;
    }
    swapPanels(outEl, inEl, {
      direction,
      onBeforeEnter: () => loadProfileTab(tabId, user.id)
    });
  };

  // Horizontal swipe across Mural ⇄ Posts ⇄ Respostas ⇄ Músicas
  const swipeStage = container.querySelector('#profile-swipe-stage');
  if (swipeStage) {
    bindSwipeTabs(swipeStage, {
      tabs: PROFILE_TAB_ORDER,
      current: () => activeProfileSubtab,
      onSwitch: (nextTab) => {
        const nextBtn = container.querySelector(`.profile-subtab-btn[data-profile-tab="${nextTab}"]`);
        window._switchProfileTab(nextTab, nextBtn, { swiped: true });
      }
    });
  }

  window._toggleWallEditMode = (force) => {
    vinylEditMode = typeof force === 'boolean' ? force : !vinylEditMode;
    const muralEl = document.getElementById('profile-tab-mural');
    const u = Storage.getActiveUser();
    if (muralEl && u && u.id === user.id) {
      renderVinylWall(muralEl, u, true);
      if (!reducedMotion()) {
        const bar = muralEl.querySelector('.vw-edit-bar, .vw-toolbar');
        if (bar) animateSpring(bar, [{ opacity: 0.6, transform: 'translate3d(0, -6px, 0) scale(0.97)' }, { opacity: 1, transform: 'none' }], 'snappy');
        if (vinylEditMode) {
          muralEl.querySelectorAll('.vw-remove-minus').forEach((b, i) => {
            animateSpring(b, [{ opacity: 0, transform: 'scale(0.45)' }, { opacity: 1, transform: 'scale(1)' }], 'pop', { delay: Math.min(i * 22, 180) });
          });
          muralEl.querySelectorAll('.vw-card').forEach((c, i) => {
            animateSpring(c, [{ transform: 'scale(0.975)' }, { transform: 'scale(1)' }], 'snappy', { delay: Math.min(i * 18, 140) });
          });
        }
      }
    }
  };

  window._searchAlbumInCatalog = (title, artist) => {
    const q = [title, artist].filter(Boolean).join(' ').trim();
    if (!q) return;
    import('./search.js').then(s => s.openSearch(q, 'albuns')).catch(() => {});
  };

  window._vwRemoveAt = (idx) => {
    const muralEl = document.getElementById('profile-tab-mural');
    const grid = muralEl?.querySelector('.vinyl-wall-grid');
    const blocks = ensureMaterializedWall();
    if (idx < 0 || idx >= blocks.length) return;
    blocks.splice(idx, 1);
    Storage.setVinylWall(blocks);
    const u = Storage.getActiveUser();
    if (muralEl && u) {
      if (grid) {
        flipMasonry(grid, () => {
          const { count, left, right } = buildMasonryColumnsHtml(blocks, u, true, true);
          if (!count) { renderVinylWall(muralEl, u, true); return; }
          const cols = grid.querySelectorAll('.vinyl-wall-col');
          if (cols[0]) cols[0].innerHTML = left.join('');
          if (cols[1]) cols[1].innerHTML = right.join('');
        });
        hydrateArtistImages(grid, u.id);
        hydrateVinylWallTints(grid);
      } else {
        renderVinylWall(muralEl, u, true);
      }
    }
    showToast('Bloco removido do mural.');
  };

  window._openWallAddModal = () => renderWallAddModal();

  window._openWallEditor = () => {
    const muralBtn = container.querySelector('.profile-subtab-btn[data-profile-tab="mural"]');
    if (muralBtn && !muralBtn.classList.contains('active')) {
      window._switchProfileTab('mural', muralBtn);
    }
    window._toggleWallEditMode(true);
  };
}

// What the person is playing now and the last few songs, straight from Last.fm

function buildSocialsHtml(user, isMe) {
  const insta = user.instagram || user.socials?.instagram || '';
  const twitter = user.twitter || user.x || user.socials?.twitter || user.socials?.x || '';
  const lastfm = user.lastfm || user.socials?.lastfm || (user.musicService === 'lastfm' ? user.spotifyUsername : '') || '';

  const hasAny = Boolean(insta || twitter || lastfm);

  if (!hasAny && !isMe) return '';

  if (!hasAny && isMe) {
    return `
      <div class="profile-socials-row">
        <button type="button" class="profile-social-add-btn" onclick="window._openProfileEdit()">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
          <span>Adicionar redes sociais</span>
        </button>
      </div>`;
  }

  const instaClean = insta.replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/\/$/, '');
  const twitterClean = twitter.replace(/^@/, '').replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//, '').replace(/\/$/, '');
  const lastfmClean = lastfm.replace(/^@/, '').replace(/^https?:\/\/(www\.)?last\.fm\/user\//, '').replace(/\/$/, '');

  return `
    <div class="profile-socials-row">
      ${instaClean ? `
        <a href="https://instagram.com/${encodeURIComponent(instaClean)}" target="_blank" rel="noopener noreferrer" class="profile-social-pill instagram" title="Instagram de ${esc(user.name || '')}">
          ${ICONS.instagram}
          <span>@${esc(instaClean)}</span>
        </a>` : ''}

      ${twitterClean ? `
        <a href="https://x.com/${encodeURIComponent(twitterClean)}" target="_blank" rel="noopener noreferrer" class="profile-social-pill x-twitter" title="X (Twitter) de ${esc(user.name || '')}">
          ${ICONS.twitter}
          <span>@${esc(twitterClean)}</span>
        </a>` : ''}

      ${lastfmClean ? `
        <a href="https://www.last.fm/user/${encodeURIComponent(lastfmClean)}" target="_blank" rel="noopener noreferrer" class="profile-social-pill lastfm" title="Perfil Last.fm de ${esc(user.name || '')}">
          ${ICONS.lastfm}
          <span>${esc(lastfmClean)}</span>
        </a>` : ''}

      ${isMe ? `
        <button type="button" class="profile-social-edit-icon" onclick="window._openProfileEdit()" title="Editar redes sociais">
          ${ICONS.edit || '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>'}
        </button>` : ''}
    </div>`;
}

// Stored images that are generic stock photos (old seed data) count as "no photo"
const hasRealArtistPhoto = (url) => Boolean(url) && !/images\.unsplash\.com|\/images\/artist\/(\/|d41d8cd98f00b204e9800998ecf8427e)/.test(url);

// Artist photo, or an initial placeholder that hydrateArtistImages() swaps for the real photo
function artistPhotoHtml(artist, className) {
  const initial = esc((artist.name || '?').trim()[0] || '?');
  if (hasRealArtistPhoto(artist.imageUrl)) {
    return `<img class="${className}" src="${safeUrl(artist.imageUrl)}" alt="${esc(artist.name)}" loading="lazy" decoding="async" data-fallback-initial="${initial}" onerror="window._artistPhotoFailed(this)">`;
  }
  return `<span class="${className} artist-photo-fallback" data-artist-img="${esc(artist.name)}" aria-hidden="true">${initial}</span>`;
}

// A stored photo URL that stopped working falls back to the initial
window._artistPhotoFailed = (img) => {
  const span = document.createElement('span');
  span.className = `${img.className} artist-photo-fallback`;
  span.textContent = img.dataset.fallbackInitial || '?';
  img.replaceWith(span);
};

// Vitrine: up to 5 songs the person picked; other profiles only show what was picked
function buildShowcaseHtml(user, isMe) {
  const showcase = user.songShowcase || [];
  if (!isMe && !showcase.length) return '';
  const slots = isMe ? Array.from({ length: 5 }, (_, i) => showcase[i] || null) : showcase.slice(0, 5);
  const html = slots.map(song => song ? `
    <div class="showcase-slot" role="button" tabindex="0" title="${esc(song.title)} — ${esc(song.artist)}" onclick="window._playTrack(${jsArg(song)})">
      ${song.artwork ? `<img src="${safeUrl(song.artwork)}" alt="${esc(song.title)}" loading="lazy" decoding="async">` : `<span class="showcase-slot-add">${ICONS.music}</span>`}
      ${isMe ? `<button type="button" class="showcase-remove" onclick="event.stopPropagation();window._removeShowcase(${jsArg(song.id)})" aria-label="Tirar ${esc(song.title)} da vitrine" title="Tirar da vitrine">${ICONS.close}</button>` : ''}
    </div>` : `
    <button type="button" class="showcase-slot showcase-slot-empty" onclick="window._addToShowcase()" aria-label="Adicionar música à vitrine">
      <span class="showcase-slot-add">+</span>
    </button>`).join('');
  return `
    <section class="top5 showcase" aria-label="Vitrine de músicas">
      <div class="top5-head"><h3>Vitrine</h3></div>
      <div class="song-showcase-grid">${html}</div>
    </section>`;
}

function buildTopArtistsMonthHtml(user, isMe) {
  const topArtists = (user.topArtistsMonth || (user.topArtist ? [user.topArtist] : [])).slice(0, 5);
  const isLastFm = (user.musicService || 'lastfm') === 'lastfm';

  if (!topArtists.length) {
    if (!isMe) return '';
    return `
      <section class="top5 top5-empty">
        <div class="top5-head"><h3>Top 5 artistas</h3></div>
        <p>Conecte seu Last.fm para mostrar seus artistas mais ouvidos aqui.</p>
        <button class="doodle-btn doodle-btn-primary doodle-btn-sm" onclick="window._openSpotifyModal()">Conectar Last.fm</button>
      </section>`;
  }

  return `
    <section class="top5" aria-label="Top 5 artistas">
      <div class="top5-head">
        <h3>Top 5 artistas</h3>
        ${isMe ? `<button type="button" class="top5-edit" onclick="window._openSpotifyModal()">${isLastFm ? 'Atualizar' : 'Editar'}</button>` : ''}
      </div>
      <div class="top5-row">
        ${topArtists.map(a => `
          <button type="button" class="top5-item" onclick="window._searchArtistInCatalog(${jsArg(a.name)})" title="Ver músicas de ${esc(a.name)}">
            ${artistPhotoHtml(a, 'top5-photo')}
            <span class="top5-name">${esc(a.name)}</span>
          </button>`).join('')}
      </div>
    </section>`;
}

// Top tracks synced from Last.fm (cover + 30s preview when found on iTunes)

/**
 * Replace initial placeholders with real artist photos and remember them on the user,
 * so the next render shows the photo immediately.
 * @param {HTMLElement} root
 * @param {string} userId
 */
export async function hydrateArtistImages(root, userId) {
  const slots = [...root.querySelectorAll('[data-artist-img]')];
  if (!slots.length) return;

  const found = {};
  await Promise.all(slots.map(async slot => {
    const name = slot.dataset.artistImg;
    const url = await getArtistImage(name);
    if (!url || !slot.isConnected) return;
    found[name.toLowerCase()] = url;
    const img = document.createElement('img');
    img.className = slot.className.replace('artist-photo-fallback', '').trim();
    img.alt = name;
    img.src = url;
    img.onerror = () => img.replaceWith(slot);
    slot.replaceWith(img);
  }));

  if (!Object.keys(found).length) return;
  const user = Storage.getUserById(userId);
  if (!user?.topArtistsMonth?.length) return;
  const topArtistsMonth = user.topArtistsMonth.map(a => {
    const url = found[(a.name || '').toLowerCase()];
    return url ? { ...a, imageUrl: url } : a;
  });
  Storage.updateUser(userId, { topArtistsMonth, topArtist: topArtistsMonth[0] });
}


function renderPlaylistsGridHtml(userPlaylists, isMe) {
  if (!userPlaylists.length) {
    return `
      <div class="empty-state" style="padding:36px 20px;text-align:center;">
        <div style="font-size:2rem;color:var(--purple-light);margin-bottom:8px;display:flex;justify-content:center;">${ICONS.playlist}</div>
        <div class="empty-state-title" style="font-size:var(--fs-name);margin-bottom:6px;">Nenhuma playlist criada</div>
        <p style="font-size:var(--fs-detail);color:var(--muted);margin-bottom:14px;">${isMe ? 'Crie suas próprias playlists de músicas e compartilhe com a comunidade.' : 'Este usuário ainda não criou nenhuma playlist.'}</p>
        ${isMe ? `
          <button class="doodle-btn doodle-btn-primary doodle-btn-sm" onclick="window.switchTab('playlists');window._openCreatePlaylistModal();">
            ${ICONS.plus} Criar Playlist
          </button>` : ''}
      </div>`;
  }

  return `
    <div class="profile-playlists-grid">
      ${userPlaylists.map(pl => {
        const songs = pl.songs || [];
        const songsWithArt = songs.filter(s => !!s.artwork);
        let coverHtml = '';
        if (pl.coverUrl) {
          coverHtml = `<img src="${safeUrl(pl.coverUrl)}" alt="${esc(pl.title)}" style="width:100%;height:100%;object-fit:cover;">`;
        } else if (songsWithArt.length >= 4) {
          coverHtml = `
            <div style="display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;width:100%;height:100%;">
              <img alt="" src="${safeUrl(songsWithArt[0].artwork)}" style="width:100%;height:100%;object-fit:cover;">
              <img alt="" src="${safeUrl(songsWithArt[1].artwork)}" style="width:100%;height:100%;object-fit:cover;">
              <img alt="" src="${safeUrl(songsWithArt[2].artwork)}" style="width:100%;height:100%;object-fit:cover;">
              <img alt="" src="${safeUrl(songsWithArt[3].artwork)}" style="width:100%;height:100%;object-fit:cover;">
            </div>`;
        } else if (songsWithArt.length > 0) {
          coverHtml = `<img alt="" src="${safeUrl(songsWithArt[0].artwork)}" style="width:100%;height:100%;object-fit:cover;">`;
        } else {
          coverHtml = `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,var(--hover),var(--surface));color:var(--purple-light);font-size:1.8rem;">${ICONS.playlist}</div>`;
        }

        return `
          <div class="profile-playlist-card" onclick="window._goToSharedPlaylist('${pl.id}')">
            <div class="profile-playlist-cover">
              ${coverHtml}
              ${songs.length > 0 ? `
                <button type="button" class="vw-play-btn profile-playlist-play" title="Tocar Playlist" aria-label="Tocar ${esc(pl.title)}" onclick="event.stopPropagation();window._playEntirePlaylist('${pl.id}')">
                  ${ICONS.play}
                </button>` : ''}
            </div>
            <div class="profile-playlist-body">
              <div class="profile-playlist-title">${esc(pl.title)}</div>
              ${pl.description ? `<div class="profile-playlist-desc">${esc(pl.description)}</div>` : ''}
              <div class="profile-playlist-meta">
                <span>${songs.length} ${songs.length === 1 ? 'música' : 'músicas'}</span>
                <span>${esc(pl.createdAt || '')}</span>
              </div>
            </div>
          </div>`;
      }).join('')}
    </div>`;
}

function loadProfileTab(tabId, userId, opts = {}) {
  const el = document.getElementById(`profile-tab-${tabId}`);
  if (!el) return;

  const activeUser = Storage.getActiveUser();
  const isMe = userId === activeUser.id;
  const user = Storage.getUserById(userId);
  if (!user) return;

  if (tabId === 'mural') {
    renderVinylWall(el, user, isMe);
    return;
  }

  if (tabId === 'posts') {
    let mode = opts.initialSub === 'salvos' && isMe ? 'salvos' : (el.dataset.postsMode || 'posts');
    const drawPosts = () => {
      el.dataset.postsMode = mode;
      const pillBar = isMe ? `
        <div class="profile-subfilter-bar">
          <button type="button" class="pill-btn${mode === 'posts' ? ' active' : ''}" data-posts-mode="posts">Posts e Reviews</button>
          <button type="button" class="pill-btn${mode === 'salvos' ? ' active' : ''}" data-posts-mode="salvos">Salvos</button>
        </div>` : '';

      if (mode === 'salvos' && isMe) {
        const saved = Storage.getUserBookmarkedPosts();
        el.innerHTML = `${pillBar}${saved.length
          ? `<div class="feed-posts-list">${saved.map(p => renderPostCard(p, { isMyProfile: isMe })).join('')}</div>`
          : `<div class="empty-state"><div class="empty-state-title">Nada salvo ainda</div></div>`}`;
      } else {
        const allPosts = Storage.getFeedPosts('all');
        const pinnedId = user.pinnedPostId;
        const userPosts = allPosts.filter(p => p.authorId === userId);
        const sorted = [...userPosts].sort((a, b) => (a.id === pinnedId ? -1 : b.id === pinnedId ? 1 : 0));
        el.innerHTML = `${pillBar}${sorted.length
          ? `<div class="feed-posts-list">${sorted.map(p => renderPostCard(p, { isMyProfile: isMe })).join('')}</div>`
          : `<div class="empty-state"><div class="empty-state-title">Sem posts ainda</div></div>`}`;
      }

      el.querySelectorAll('[data-posts-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
          mode = btn.dataset.postsMode;
          drawPosts();
        });
      });
    };
    drawPosts();
    return;
  }

  if (tabId === 'respostas') {
    const allPosts = Storage.getFeedPosts('all');
    const reposts = allPosts
      .filter(p => Array.isArray(p.reposts) && p.reposts.includes(userId))
      .map(p => ({ ...p, isRepost: true, reposterName: isMe ? 'Você' : (user.name || 'Alguém') }));

    const replies = [];
    allPosts.forEach(p => {
      (p.comments || []).forEach(c => {
        if (c.authorId === userId) {
          const parentAuthor = Storage.getUserById(p.authorId);
          replies.push({ comment: c, post: p, parentAuthor });
        }
      });
    });

    let filter = el.dataset.respFilter || 'tudo';
    const drawResp = () => {
      el.dataset.respFilter = filter;
      const showReposts = filter === 'tudo' || filter === 'reposts';
      const showReplies = filter === 'tudo' || filter === 'respostas';

      const pillBar = (reposts.length && replies.length) ? `
        <div class="profile-subfilter-bar">
          <button type="button" class="pill-btn${filter === 'tudo' ? ' active' : ''}" data-resp-filter="tudo">Tudo</button>
          <button type="button" class="pill-btn${filter === 'reposts' ? ' active' : ''}" data-resp-filter="reposts">Reposts (${reposts.length})</button>
          <button type="button" class="pill-btn${filter === 'respostas' ? ' active' : ''}" data-resp-filter="respostas">Respostas (${replies.length})</button>
        </div>` : '';

      const repliesHtml = showReplies && replies.length ? `
        <div class="profile-replies-list">
          ${replies.map(({ comment: c, post: p, parentAuthor }) => `
            <article class="profile-reply-item" role="button" tabindex="0" onclick="window._openPostView(${jsArg(p.id)})"
              onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window._openPostView(${jsArg(p.id)});}">
              <div class="profile-reply-context">
                Respondendo a <strong>${esc(parentAuthor?.handle || parentAuthor?.name || 'alguém')}</strong>
                ${p.text ? ` · “${esc(p.text.slice(0, 64))}${p.text.length > 64 ? '…' : ''}”` : ''}
              </div>
              <div class="profile-reply-body">${c.text ? esc(c.text) : (c.song ? `<span style="display:inline-flex;align-items:center;gap:5px;vertical-align:middle;">${ICONS.music}<span>${esc(c.song.title)}</span></span>` : (c.gifUrl ? 'GIF' : 'Imagem'))}</div>
              <div class="profile-reply-meta">${esc(c.createdAt || '')}</div>
            </article>`).join('')}
        </div>` : '';

      const repostsHtml = showReposts && reposts.length
        ? `<div class="feed-posts-list">${reposts.map(p => renderPostCard(p, { isMyProfile: isMe })).join('')}</div>`
        : '';

      const combined = `${repostsHtml}${repliesHtml}`;
      el.innerHTML = `${pillBar}${combined || `<div class="empty-state"><div class="empty-state-title">Sem respostas ou reposts ainda</div></div>`}`;

      el.querySelectorAll('[data-resp-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
          filter = btn.dataset.respFilter;
          drawResp();
        });
      });
    };
    drawResp();
    return;
  }

  if (tabId === 'musicas') {
    delete el.dataset.ratingsInit;
    renderRatingsList(el, userId);
  }
}

// ──────────────────────────────────────────
// VINYL WALL EDITOR MODAL (⊞ Editar)
// ──────────────────────────────────────────

function compressWallImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const maxDim = 760;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

const VW_GIPHY_KEY = 'sXpGFDGZs0Dv1mmNFvYaGUvYwKX0PWIh';
const VW_FALLBACK_GIFS = [
  { title: 'Disco de Vinil', url: 'https://media.giphy.com/media/ule4akeEDWA0g/giphy.gif' },
  { title: 'Gato Dançando', url: 'https://media.giphy.com/media/Q5Ra0QQUpPYdlFmFrj/200.gif' },
  { title: 'Vibing Music', url: 'https://media.giphy.com/media/zU7nqukycyxBm/200.gif' },
  { title: 'Fones Ouvindo', url: 'https://media.giphy.com/media/l41lI4bYmcsPJX9G8/giphy.gif' },
  { title: 'Dança Disco', url: 'https://media.giphy.com/media/blSTtZehjAZ8I/200.gif' },
  { title: 'Guitarra Rock', url: 'https://media.giphy.com/media/sBikoeGRyOrK0/200.gif' },
];

let pendingReviewTrack = null;
let vinylTrackPickPurpose = 'music'; // 'music' | 'review'

export function renderWallAddModal(initialCategory = 'artista') {
  const modal = document.getElementById('vinyl-wall-modal');
  if (!modal) return;
  const user = Storage.getActiveUser();
  if (!user) return;

  const titleEl = modal.querySelector('.modal-header h3');
  if (titleEl) titleEl.textContent = 'Adicionar ao Mural';

  let category = initialCategory;
  let artistResults = [];
  let artistTimer = 0;
  let gifTimer = 0;
  let reviewScore = 4.5;

  const appendBlock = (block, msg) => {
    const blocks = ensureMaterializedWall();
    if (blocks.length >= 16) {
      showToast('Mural cheio (máx. 16 blocos). Remova um antes de adicionar.');
      return false;
    }
    blocks.unshift(block);
    Storage.setVinylWall(blocks);
    const muralEl = document.getElementById('profile-tab-mural');
    const u = Storage.getActiveUser();
    if (muralEl && u) renderVinylWall(muralEl, u, true);
    if (msg) showToast(msg);
    closeModal('vinyl-wall-modal');
    return true;
  };

  window._onVinylWallTrackPicked = (track) => {
    if (vinylTrackPickPurpose === 'review') {
      vinylTrackPickPurpose = 'music';
      pendingReviewTrack = track;
      renderWallAddModal('review');
      return;
    }
    const blocks = ensureMaterializedWall();
    if (blocks.length >= 16) { showToast('Mural cheio (máx. 16 blocos).'); return; }
    blocks.unshift({
      id: `vw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'music',
      track,
      size: blocks.length % 2 === 0 ? 'tall' : 'compact',
    });
    Storage.setVinylWall(blocks);
    const muralEl = document.getElementById('profile-tab-mural');
    const u = Storage.getActiveUser();
    if (muralEl && u) renderVinylWall(muralEl, u, true);
    showToast(`Adicionado ao mural: ${track.title}`);
  };

  const CATEGORIES = [
    ['artista', 'Artista', ICONS.profile],
    ['album',   'Álbum',   ICONS.disc],
    ['musica',  'Música',  ICONS.music],
    ['review',  'Review',  ICONS.star],
    ['foto',    'Foto',    ICONS.image],
    ['gif',     'GIF',     ICONS.sparkles],
  ];
  let albumResults = [];
  let albumTimer = null;

  const drawBody = () => {
    const body = modal.querySelector('.modal-body');
    if (!body) return;

    const tabsHtml = `
      <div class="vw-add-tabs" role="tablist" aria-label="Tipo de bloco">
        ${CATEGORIES.map(([id, label, icon]) => `
          <button type="button" role="tab" class="vw-add-tab${category === id ? ' active' : ''}"
            aria-selected="${category === id}" onclick="window._vwSetAddCat('${id}')">
            ${icon}<span>${label}</span>
          </button>`).join('')}
      </div>`;

    let panelHtml = '';

    if (category === 'artista') {
      const hasTopCard = resolveVinylWallBlocks(Storage.getActiveUser(), true).some(b => b.type === 'artists');
      panelHtml = `
        <div class="vw-add-panel">
          <div class="vw-add-search-row">
            <input id="vw-artist-search" class="doodle-input" type="search" placeholder="Buscar artista (ex: Frank Ocean, Björk...)" autocomplete="off">
          </div>
          ${!hasTopCard ? `
            <button type="button" class="doodle-btn doodle-btn-secondary doodle-btn-sm vw-add-full-btn" onclick="window._vwAddTopArtistsCard()">
              ${ICONS.crown}<span>Adicionar card “Top Artistas”</span>
            </button>` : ''}
          <div id="vw-artist-results" class="vw-add-results">
            <div class="vw-add-hint">Digite o nome de um artista para adicionar o card ao mural.</div>
          </div>
        </div>`;
    } else if (category === 'album') {
      panelHtml = `
        <div class="vw-add-panel">
          <div class="vw-add-search-row">
            <input id="vw-album-search" class="doodle-input" type="search" placeholder="Buscar álbum (ex: Blonde, Abbey Road, IGOR...)" autocomplete="off">
          </div>
          <div id="vw-album-results" class="vw-add-results">
            <div class="vw-add-hint">Digite o nome de um álbum para adicionar a capa ao mural.</div>
          </div>
        </div>`;
    } else if (category === 'musica') {
      panelHtml = `
        <div class="vw-add-panel vw-add-music-panel">
          <p class="vw-add-hint">Escolha qualquer música ou álbum do catálogo para adicionar como card colorido no seu mural.</p>
          <button type="button" class="doodle-btn doodle-btn-primary vw-add-full-btn" onclick="window._vwPickMusicBlock()">
            ${ICONS.search}<span>Buscar Música ou Álbum</span>
          </button>
        </div>`;
    } else if (category === 'review') {
      const myPostsWithReview = Storage.getFeedPosts('all')
        .filter(p => p.authorId === user.id && (p.song || p.rating) && (p.text || p.rating))
        .slice(0, 8);
      const picked = pendingReviewTrack;

      panelHtml = `
        <div class="vw-add-panel">
          <div class="vw-review-compose">
            <div class="vw-ed-section-label">Criar card de review</div>
            <button type="button" class="doodle-btn doodle-btn-secondary doodle-btn-sm vw-add-full-btn" onclick="window._vwPickReviewTrack()">
              ${ICONS.disc}<span>${picked ? `${esc(picked.title)} — ${esc(picked.artist)}` : 'Escolher música / álbum'}</span>
            </button>
            <div class="review-presets-grid" role="group" aria-label="Nota do review">
              ${[0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0].map(p => `
                <button type="button" class="review-preset-btn${reviewScore === p ? ' active' : ''}" onclick="window._vwSetReviewScore(${p})">${p.toFixed(1)}</button>`).join('')}
            </div>
            <textarea id="vw-review-text" class="doodle-input" rows="2" maxlength="160" placeholder="Escreva sua opinião curta sobre essa música ou álbum..." style="resize:none;"></textarea>
            <button type="button" class="doodle-btn doodle-btn-primary doodle-btn-sm vw-add-full-btn" onclick="window._vwSaveCustomReview()">
              ${ICONS.check}<span>Adicionar Review ao Mural</span>
            </button>
          </div>

          ${myPostsWithReview.length ? `
            <div class="vw-ed-section-label" style="margin-top:4px;">Ou escolha um review já postado</div>
            <div class="vw-add-results">
              ${myPostsWithReview.map((p, idx) => `
                <button type="button" class="vw-add-pick-row" onclick="window._vwPickExistingReview(${idx})">
                  ${p.song?.artwork ? `<img class="vw-ed-thumb" src="${safeUrl(p.song.artwork)}" alt="">` : `<span class="vw-ed-thumb vw-ed-thumb-icon">${ICONS.star}</span>`}
                  <div class="vw-ed-info">
                    <div class="vw-ed-title">${esc(p.song?.title || 'Post')} ${p.rating ? `· ★ ${Number(p.rating).toFixed(1)}` : ''}</div>
                    <div class="vw-ed-sub">${esc((p.text || p.song?.artist || '').slice(0, 80))}</div>
                  </div>
                </button>`).join('')}
            </div>` : ''}
        </div>`;

      window._vwPickExistingReview = (idx) => {
        const p = myPostsWithReview[idx];
        if (!p) return;
        appendBlock({
          id: `vw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          type: 'review',
          review: {
            postId: p.id,
            rating: p.rating || 0,
            text: (p.text || '').trim().slice(0, 160),
            track: p.song || { title: 'Review', artist: '' },
          },
        }, 'Review adicionado ao mural!');
      };
    } else if (category === 'album') {
      const inp = body.querySelector('#vw-album-search');
      const resBox = body.querySelector('#vw-album-results');
      inp?.focus();
      inp?.addEventListener('input', () => {
        clearTimeout(albumTimer);
        const q = inp.value.trim();
        if (q.length < 2) {
          if (resBox) resBox.innerHTML = '<div class="vw-add-hint">Digite pelo menos 2 letras para buscar.</div>';
          return;
        }
        if (resBox) resBox.innerHTML = '<div class="vw-add-hint rm-loading-inline"><span class="rm-loader-bars" aria-hidden="true"><i></i><i></i><i></i></span><span>Buscando álbuns…</span></div>';
        albumTimer = setTimeout(async () => {
          try {
            albumResults = (await searchAlbums(q, 12)) || [];
            if (!resBox?.isConnected) return;
            if (!albumResults.length) {
              resBox.innerHTML = '<div class="vw-add-hint">Nenhum álbum encontrado.</div>';
              return;
            }
            resBox.innerHTML = albumResults.map((al, i) => `
              <button type="button" class="vw-add-pick-row" onclick="window._vwPickAlbum(${i})">
                ${al.artwork ? `<img class="vw-ed-thumb" src="${safeUrl(al.artwork)}" alt="">` : `<span class="vw-ed-thumb vw-ed-thumb-icon">${ICONS.disc}</span>`}
                <div class="vw-ed-info">
                  <div class="vw-ed-title">${esc(al.title)}</div>
                  <div class="vw-ed-sub">${esc(al.artist || '')}${al.year ? ` · ${esc(al.year)}` : ''}</div>
                </div>
              </button>`).join('');
          } catch {
            if (resBox?.isConnected) resBox.innerHTML = '<div class="vw-add-hint">Erro ao buscar álbuns.</div>';
          }
        }, 280);
      });
      window._vwPickAlbum = (i) => {
        const al = albumResults[i];
        if (!al) return;
        appendBlock({
          id: `vw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          type: 'album',
          album: { id: al.id, title: al.title, artist: al.artist || '', artwork: al.artwork || '', year: al.year || '' },
        }, `Álbum adicionado: ${al.title}`);
      };
    } else if (category === 'foto') {
      panelHtml = `
        <div class="vw-add-panel">
          <div class="vw-photo-form-row">
            <label class="doodle-btn doodle-btn-secondary doodle-btn-sm vw-file-label">
              ${ICONS.image}<span>Escolher do dispositivo</span>
              <input type="file" id="vw-photo-file" accept="image/*" hidden>
            </label>
            <select id="vw-photo-size" class="doodle-input vw-size-select" aria-label="Formato">
              <option value="tall">Vertical (4:5)</option>
              <option value="compact">Quadrado (1:1)</option>
            </select>
          </div>
          <input id="vw-photo-url" class="doodle-input" placeholder="Ou cole a URL da imagem (https://...)" autocomplete="off">
          <input id="vw-photo-caption" class="doodle-input" placeholder="Legenda opcional" maxlength="64" autocomplete="off">
          <button type="button" class="doodle-btn doodle-btn-primary vw-add-full-btn" onclick="window._vwSavePhoto()">
            ${ICONS.check}<span>Adicionar Foto ao Mural</span>
          </button>
        </div>`;
    } else if (category === 'gif') {
      panelHtml = `
        <div class="vw-add-panel">
          <input id="vw-gif-search" class="doodle-input" type="search" placeholder="Buscar GIF no Giphy (ex: vinyl, dance, cat...)" autocomplete="off">
          <div id="vw-gif-grid" class="vw-gif-picker-grid">
            <div class="vw-add-hint">Carregando GIFs…</div>
          </div>
        </div>`;
    }

    body.innerHTML = `<div class="vw-ed-wrap">${tabsHtml}${panelHtml}</div>`;

    if (category === 'artista') {
      const inp = body.querySelector('#vw-artist-search');
      const resBox = body.querySelector('#vw-artist-results');
      inp?.focus();
      inp?.addEventListener('input', () => {
        clearTimeout(artistTimer);
        const q = inp.value.trim();
        if (q.length < 2) {
          if (resBox) resBox.innerHTML = '<div class="vw-add-hint">Digite pelo menos 2 letras para buscar.</div>';
          return;
        }
        if (resBox) resBox.innerHTML = '<div class="vw-add-hint">Buscando artistas…</div>';
        artistTimer = setTimeout(async () => {
          try {
            artistResults = (await searchArtists(q, 10)) || [];
            if (!resBox?.isConnected) return;
            if (!artistResults.length) {
              resBox.innerHTML = '<div class="vw-add-hint">Nenhum artista encontrado.</div>';
              return;
            }
            resBox.innerHTML = artistResults.map((a, i) => `
              <button type="button" class="vw-add-pick-row" onclick="window._vwPickArtist(${i})">
                <span class="vw-ed-thumb vw-ed-thumb-round" data-artist-img="${esc(a.name)}">${esc((a.name || '?')[0])}</span>
                <div class="vw-ed-info">
                  <div class="vw-ed-title">${esc(a.name)}</div>
                  <div class="vw-ed-sub">${esc(a.genre || 'Artista')}</div>
                </div>
              </button>`).join('');
            hydrateArtistImages(resBox, user.id);
          } catch {
            if (resBox?.isConnected) resBox.innerHTML = '<div class="vw-add-hint">Erro ao buscar artistas.</div>';
          }
        }, 280);
      });
    } else if (category === 'album') {
      const inp = body.querySelector('#vw-album-search');
      const resBox = body.querySelector('#vw-album-results');
      inp?.focus();
      inp?.addEventListener('input', () => {
        clearTimeout(albumTimer);
        const q = inp.value.trim();
        if (q.length < 2) {
          if (resBox) resBox.innerHTML = '<div class="vw-add-hint">Digite pelo menos 2 letras para buscar.</div>';
          return;
        }
        if (resBox) resBox.innerHTML = '<div class="vw-add-hint rm-loading-inline"><span class="rm-loader-bars" aria-hidden="true"><i></i><i></i><i></i></span><span>Buscando álbuns…</span></div>';
        albumTimer = setTimeout(async () => {
          try {
            albumResults = (await searchAlbums(q, 12)) || [];
            if (!resBox?.isConnected) return;
            if (!albumResults.length) {
              resBox.innerHTML = '<div class="vw-add-hint">Nenhum álbum encontrado.</div>';
              return;
            }
            resBox.innerHTML = albumResults.map((al, i) => `
              <button type="button" class="vw-add-pick-row" onclick="window._vwPickAlbum(${i})">
                ${al.artwork ? `<img class="vw-ed-thumb" src="${safeUrl(al.artwork)}" alt="">` : `<span class="vw-ed-thumb vw-ed-thumb-icon">${ICONS.disc}</span>`}
                <div class="vw-ed-info">
                  <div class="vw-ed-title">${esc(al.title)}</div>
                  <div class="vw-ed-sub">${esc(al.artist || '')}${al.year ? ` · ${esc(al.year)}` : ''}</div>
                </div>
              </button>`).join('');
          } catch {
            if (resBox?.isConnected) resBox.innerHTML = '<div class="vw-add-hint">Erro ao buscar álbuns.</div>';
          }
        }, 280);
      });
      window._vwPickAlbum = (i) => {
        const al = albumResults[i];
        if (!al) return;
        appendBlock({
          id: `vw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          type: 'album',
          album: { id: al.id, title: al.title, artist: al.artist || '', artwork: al.artwork || '', year: al.year || '' },
        }, `Álbum adicionado: ${al.title}`);
      };
    } else if (category === 'foto') {
      const fileInput = body.querySelector('#vw-photo-file');
      fileInput?.addEventListener('change', async () => {
        const f = fileInput.files?.[0];
        if (!f) return;
        try {
          const dataUrl = await compressWallImage(f);
          const urlInput = body.querySelector('#vw-photo-url');
          if (urlInput) urlInput.value = dataUrl;
          showToast('Imagem carregada! Toque em "Adicionar Foto ao Mural".');
        } catch {
          showToast('Não foi possível ler essa imagem.');
        }
      });
    } else if (category === 'gif') {
      const inp = body.querySelector('#vw-gif-search');
      const grid = body.querySelector('#vw-gif-grid');
      const loadGifs = async (q = '') => {
        if (!grid?.isConnected) return;
        grid.innerHTML = '<div class="vw-add-hint">Buscando GIFs…</div>';
        try {
          const endpoint = q
            ? `https://api.giphy.com/v1/gifs/search?api_key=${VW_GIPHY_KEY}&q=${encodeURIComponent(q)}&limit=18&rating=g`
            : `https://api.giphy.com/v1/gifs/trending?api_key=${VW_GIPHY_KEY}&limit=18&rating=g`;
          const res = await fetch(endpoint);
          const json = await res.json();
          const list = (json?.data || []).map(g => ({
            title: g.title || 'GIF',
            url: g.images?.fixed_width?.url || g.images?.downsized?.url || '',
          })).filter(g => g.url);
          renderGifs(list.length ? list : VW_FALLBACK_GIFS);
        } catch {
          renderGifs(VW_FALLBACK_GIFS);
        }
      };
      const renderGifs = (list) => {
        if (!grid?.isConnected) return;
        grid.innerHTML = list.map(g => `
          <button type="button" class="vw-gif-pick" onclick="window._vwPickGif(${jsArg(g.url)}, ${jsArg(g.title)})" title="${esc(g.title)}">
            <img src="${safeUrl(g.url)}" alt="${esc(g.title)}" loading="lazy" decoding="async">
          </button>`).join('');
      };
      loadGifs('');
      inp?.addEventListener('input', () => {
        clearTimeout(gifTimer);
        gifTimer = setTimeout(() => loadGifs(inp.value.trim()), 320);
      });
    }
  };

  window._vwSetAddCat = (cat) => {
    category = cat;
    drawBody();
  };

  window._vwPickArtist = async (i) => {
    const a = artistResults[i];
    if (!a) return;
    let imageUrl = '';
    try { imageUrl = (await getArtistImage(a.name)) || ''; } catch { /* fallback initial */ }
    appendBlock({
      id: `vw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'artist',
      artist: { id: a.id, name: a.name, genre: a.genre || '', imageUrl },
    }, `Artista adicionado: ${a.name}`);
  };

  window._vwAddTopArtistsCard = () => {
    appendBlock({ id: `vw_artists_${Date.now()}`, type: 'artists' }, 'Card Top Artistas adicionado!');
  };

  window._vwPickMusicBlock = () => {
    vinylTrackPickPurpose = 'music';
    closeModal('vinyl-wall-modal');
    window._addToVinylWall?.();
  };

  window._vwPickReviewTrack = () => {
    vinylTrackPickPurpose = 'review';
    closeModal('vinyl-wall-modal');
    window._addToVinylWall?.();
  };

  window._vwSetReviewScore = (val) => {
    reviewScore = val;
    const prevText = document.getElementById('vw-review-text')?.value || '';
    drawBody();
    const ta = document.getElementById('vw-review-text');
    if (ta) ta.value = prevText;
  };

  window._vwSaveCustomReview = () => {
    const text = (document.getElementById('vw-review-text')?.value || '').trim().slice(0, 160);
    if (!pendingReviewTrack && !text) {
      showToast('Escolha uma música ou escreva sua opinião.');
      return;
    }
    const track = pendingReviewTrack || { title: 'Review', artist: '' };
    pendingReviewTrack = null;
    appendBlock({
      id: `vw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'review',
      review: { rating: reviewScore, text, track },
    }, 'Review adicionado ao mural!');
  };

  window._vwSavePhoto = () => {
    const raw = document.getElementById('vw-photo-url')?.value?.trim() || '';
    const src = safeUrl(raw);
    if (!src) { showToast('Escolha uma imagem ou cole um link válido.'); return; }
    const caption = (document.getElementById('vw-photo-caption')?.value || '').trim().slice(0, 64);
    const size = document.getElementById('vw-photo-size')?.value === 'compact' ? 'compact' : 'tall';
    appendBlock({
      id: `vw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'photo',
      imageUrl: src,
      caption,
      size,
    }, 'Foto adicionada ao mural!');
  };

  window._vwPickGif = (url, title) => {
    const src = safeUrl(url);
    if (!src) return;
    appendBlock({
      id: `vw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'gif',
      gifUrl: src,
      caption: '',
    }, `GIF adicionado ao mural!`);
  };

  drawBody();
  openModal('vinyl-wall-modal');
}

export const renderWallEditorModal = renderWallAddModal;

// Ratings this person gave across the site (posts, challenges, albums, artists, tracks), newest first.
const RATINGS_PAGE = 20;
const ratingOriginLabel = (item) => {
  if (item.source === 'post') return 'Post';
  if (item.source === 'challenge') return 'Desafio';
  if (item.source === 'album') return `Álbum · ${item.itemCount || 0} faixas`;
  if (item.source === 'artist') return `Artista · ${item.itemCount || 0} itens`;
  if (item.source === 'track') return item.albumTitle ? `Faixa · ${item.albumTitle}` : 'Faixa';
  if (item.source === 'album_item') return 'Álbum';
  if (item.source === 'ep') return 'EP';
  if (item.source === 'single') return 'Single';
  return 'Avaliação';
};

function ratingRowHtml(item) {
  const s = item.song;
  const cover = s.artwork
    ? `<img class="search-cover${item.kind === 'artist' ? ' rating-cover-round' : ''}" src="${safeUrl(s.artwork)}" alt="" loading="lazy">`
    : `<span class="search-cover search-cover-empty${item.kind === 'artist' ? ' rating-cover-round' : ''}"${item.kind === 'artist' ? ` data-artist-img="${esc(s.title)}"` : ''} aria-hidden="true">${item.kind === 'artist' ? ICONS.profile : (item.kind === 'playlist' ? ICONS.playlist : ICONS.disc)}</span>`;
  const titleAttr = item.ranking ? 'Ver ranking completo' : item.kind === 'song' ? 'Ouvir prévia' : (item.kind === 'playlist' ? 'Ver playlist' : 'Ver post');
  return `
    <div class="search-row rating-row" role="button" tabindex="0" data-rating-id="${esc(item.id)}"
      onkeydown="if(event.key==='Enter')this.click()" title="${titleAttr}">
      ${cover}
      <div class="search-row-text">
        <div class="search-row-title">${esc(s.title)}</div>
        <div class="search-row-sub">${esc(s.artist || 'Artista desconhecido')}</div>
      </div>
      <span class="rating-origin">${esc(ratingOriginLabel(item))}</span>
      <span class="rating-value" aria-label="Nota ${item.rating.toFixed(1)}">${ICONS.star}${item.rating.toFixed(1)}</span>
    </div>`;
}

const normSearch = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function renderRatingsList(el, userId) {
  const isMe = userId === Storage.getActiveUser()?.id;
  let shown = RATINGS_PAGE;
  let filter = 'tudo';
  let query = '';
  let items = [];

  const isOtherKind = (it) => it.kind !== 'song' && it.kind !== 'album' && it.kind !== 'artist';
  const matchesQuery = (it, qNorm) => {
    if (!qNorm) return true;
    const s = it.song || {};
    const scoreDot = it.rating.toFixed(1);
    const scoreComma = scoreDot.replace('.', ',');
    return normSearch(s.title).includes(qNorm)
      || normSearch(s.artist).includes(qNorm)
      || normSearch(it.albumTitle).includes(qNorm)
      || normSearch(ratingOriginLabel(it)).includes(qNorm)
      || scoreDot.includes(qNorm)
      || scoreComma.includes(qNorm);
  };
  const matchesFilter = (it) => {
    if (filter === 'tudo') return true;
    if (filter === 'musicas') return it.kind === 'song';
    if (filter === 'albuns') return it.kind === 'album';
    if (filter === 'artistas') return it.kind === 'artist';
    if (filter === 'outros') return isOtherKind(it);
    return true;
  };

  const ensureShell = () => {
    if (!items.length) {
      delete el.dataset.ratingsInit;
      el.innerHTML = `<div class="empty-state"><div class="empty-state-title">Sem avaliações ainda</div></div>`;
      return null;
    }
    let resultsArea = el.dataset.ratingsInit === '1' ? el.querySelector('.rating-results-area') : null;
    if (!resultsArea) {
      el.dataset.ratingsInit = '1';
      el.innerHTML = `
        <label class="search-bar rating-search-bar">
          ${ICONS.search}
          <input type="search" class="rating-search-input" placeholder="Pesquisar música, álbum ou artista avaliado…" autocomplete="off" value="${esc(query)}">
          <button type="button" class="search-clear" data-rating-clear aria-label="Limpar pesquisa"${query ? '' : ' hidden'}>${ICONS.close}</button>
        </label>
        <div class="rating-results-area"></div>`;
      const input = el.querySelector('.rating-search-input');
      const clearBtn = el.querySelector('[data-rating-clear]');
      resultsArea = el.querySelector('.rating-results-area');

      input?.addEventListener('input', () => {
        query = input.value;
        shown = RATINGS_PAGE;
        if (clearBtn) clearBtn.hidden = !query;
        drawResults();
      });
      input?.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && input.value) {
          e.preventDefault();
          input.value = '';
          query = '';
          shown = RATINGS_PAGE;
          if (clearBtn) clearBtn.hidden = true;
          drawResults();
        }
      });
      clearBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        if (input) { input.value = ''; input.focus(); }
        query = '';
        shown = RATINGS_PAGE;
        clearBtn.hidden = true;
        drawResults();
      });

      resultsArea?.addEventListener('click', (e) => {
        const pill = e.target.closest('[data-rating-filter]');
        if (pill) {
          const pillsNow = [...resultsArea.querySelectorAll('[data-rating-filter]')];
          const fromIdx = pillsNow.findIndex(b => b.classList.contains('active'));
          const toIdx = pillsNow.indexOf(pill);
          const nextFilter = pill.dataset.ratingFilter;
          if (nextFilter === filter) return;
          filter = nextFilter;
          shown = RATINGS_PAGE;
          drawResults(tabDirection(fromIdx, toIdx));
          return;
        }
        if (e.target.closest('.rating-more')) {
          const from = shown;
          shown += RATINGS_PAGE;
          drawResults();
          stagger([...resultsArea.querySelectorAll('.rating-row')].slice(from));
          return;
        }
        const row = e.target.closest('.rating-row');
        if (!row) return;
        const item = items.find(i => i.id === row.dataset.ratingId);
        if (!item) return;
        if (item.ranking) {
          const own = isMe && Boolean(Storage.getRanking(item.ranking.key, userId));
          const posted = own && Boolean(item.ranking.postedUpdatedAt && item.ranking.postedUpdatedAt === item.ranking.updatedAt);
          openRankingView(item.ranking, { own, posted });
        } else if (item.kind === 'song') {
          const s = item.song;
          window._playTrack?.({ title: s.title, artist: s.artist, artwork: s.artwork, previewUrl: s.previewUrl });
        } else if (item.kind === 'playlist' && item.playlistId && Storage.getPlaylistById(item.playlistId)) {
          window._goToSharedPlaylist?.(item.playlistId);
        } else if (item.postId) {
          window._openPostView?.(item.postId);
        }
      });
    }
    return resultsArea;
  };

  const drawResults = (animateDir = 0) => {
    const resultsArea = ensureShell();
    if (!resultsArea) return;
    const qNorm = normSearch(query.trim());
    const byQuery = items.filter(it => matchesQuery(it, qNorm));
    const counts = {
      tudo: byQuery.length,
      musicas: byQuery.filter(i => i.kind === 'song').length,
      albuns: byQuery.filter(i => i.kind === 'album').length,
      artistas: byQuery.filter(i => i.kind === 'artist').length,
      outros: byQuery.filter(isOtherKind).length
    };
    const totalCounts = {
      musicas: items.filter(i => i.kind === 'song').length,
      albuns: items.filter(i => i.kind === 'album').length,
      artistas: items.filter(i => i.kind === 'artist').length,
      outros: items.filter(isOtherKind).length
    };
    const pills = [
      ['tudo', 'Tudo'],
      ['musicas', 'Músicas'],
      ['albuns', 'Álbuns'],
      ['artistas', 'Artistas'],
      ['outros', 'Outros']
    ].filter(([k]) => k === 'tudo' || totalCounts[k] > 0);
    if (filter !== 'tudo' && !pills.some(([k]) => k === filter)) filter = 'tudo';
    const filtered = byQuery.filter(matchesFilter);
    const emptyMsg = qNorm
      ? `Nenhuma avaliação encontrada para “${esc(query.trim())}”`
      : 'Nada nessa categoria ainda';

    resultsArea.innerHTML = `
      ${pills.length > 2 ? `<div class="rating-filters">${pills.map(([k, label]) => `
        <button type="button" class="pill-btn${filter === k ? ' active' : ''}" data-rating-filter="${k}">${label} <span>${counts[k]}</span></button>`).join('')}
      </div>` : ''}
      <div class="rating-list-wrap">
        ${filtered.length ? `<div class="rating-list">${filtered.slice(0, shown).map(ratingRowHtml).join('')}</div>`
          : `<div class="empty-state"><div class="empty-state-title">${emptyMsg}</div></div>`}
        ${filtered.length > shown ? '<button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm rating-more">Ver mais</button>' : ''}
      </div>`;

    const filtersBar = resultsArea.querySelector('.rating-filters');
    if (filtersBar) mountTabIndicator(filtersBar, { key: 'profile-rating-filters', variant: 'pill' });
    if (animateDir) animatePanel(resultsArea.querySelector('.rating-list-wrap'), animateDir);

    hydrateArtistImages(resultsArea, userId);
  };

  const draw = () => drawResults();

  const withPlaylist = (p) => (!p.playlist && p.playlistId
    ? { ...p, playlist: Storage.getPlaylistById(p.playlistId) || null }
    : p);

  const build = (remoteReviews, remotePosts, remoteRankings) => {
    const allPosts = [...Storage.getFeedPosts('all'), ...remotePosts];
    const seenPosts = new Set();
    const dedupedPosts = allPosts.filter(p => !seenPosts.has(p.id) && seenPosts.add(p.id)).map(withPlaylist);
    const allReviews = [...remoteReviews, ...Storage.getLocalReviewsBy(userId)];
    const allRankings = [...remoteRankings, ...Storage.getUserRankings(userId)];
    items = mergeRatings(dedupedPosts, allReviews, userId, allRankings);
  };
  build([], [], []);
  draw();
  Promise.all([fetchReviewsBy(userId), fetchPostsBy(userId), fetchRankingsBy(userId)]).then(([remoteReviews, remotePosts, remoteRankings]) => {
    if ((!remoteReviews.length && !remotePosts.length && !remoteRankings.length) || !el.isConnected) return;
    const before = items.map(i => `${i.id}:${i.rating}`).join();
    build(remoteReviews, remotePosts, remoteRankings);
    if (items.map(i => `${i.id}:${i.rating}`).join() !== before) draw();
  });
}

// ──────────────────────────────────────────
// PROFILE EDIT MODAL
// ──────────────────────────────────────────

function featuredEditRowHtml(user) {
  const song = user.featuredSong;
  return `
    <button type="button" class="doodle-btn doodle-btn-secondary doodle-btn-sm" onclick="window._editFeaturedSong()" style="max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
      ${song ? `Alterar: ${esc(song.title)} — ${esc(song.artist)}` : '+ Escolher Música'}
    </button>
    ${song ? `<button type="button" class="doodle-btn doodle-btn-danger doodle-btn-sm" onclick="window._removeFeaturedSong()">Remover</button>` : ''}`;
}

/** Refresh just the "Música em Destaque" row of the open edit modal (keeps what was typed in the other fields). */
export function refreshFeaturedEditRow() {
  const row = document.getElementById('edit-featured-row');
  if (row) row.innerHTML = featuredEditRowHtml(Storage.getActiveUser());
}

export function renderProfileEditModal() {
  const user = Storage.getActiveUser();
  const modal = document.getElementById('profile-edit-modal');
  if (!modal) return;

  modal.querySelector('.modal-body').innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;">

      <!-- BASIC INFO -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div>
          <label class="form-label">Nome</label>
          <input id="edit-name" class="doodle-input" value="${esc(user.name || '')}" placeholder="Seu nome">
        </div>
        <div>
          <label class="form-label">Handle</label>
          <input id="edit-handle" class="doodle-input" value="${esc(user.handle || '')}" placeholder="@voce">
        </div>
      </div>

      <div>
        <label class="form-label" for="edit-bio">Bio</label>
        <textarea id="edit-bio" class="doodle-input bio-edit-input" rows="3" maxlength="500" placeholder="Fale sobre você e o que anda ouvindo" style="${bioFontStyle(user.bioFont)}"
          oninput="document.getElementById('bio-count').textContent = this.value.length + '/500'">${esc(user.bio || '')}</textarea>
        <div class="bio-edit-foot">
          <div class="bio-font-picker" role="radiogroup" aria-label="Fonte da bio">
            ${BIO_FONTS.map(f => `
              <button type="button" role="radio" class="bio-font-chip${bioFont(user.bioFont).id === f.id ? ' active' : ''}" aria-checked="${bioFont(user.bioFont).id === f.id}"
                data-bio-font="${f.id}" style="${bioFontStyle(f.id)}" onclick="window._pickBioFont('${f.id}')">${f.label}</button>`).join('')}
          </div>
          <span id="bio-count" class="bio-count">${(user.bio || '').length}/500</span>
        </div>
      </div>

      <!-- REDES SOCIAIS -->
      <div style="border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:10px;">
        <div style="font-size:var(--fs-detail);font-weight:800;color:var(--white);display:flex;align-items:center;gap:6px;">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="color:var(--purple-light);"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
          <span>Redes Sociais & Perfis de Música</span>
        </div>

        <div>
          <label class="form-label" style="display:flex;align-items:center;gap:6px;font-size:var(--fs-detail);">
            Instagram (usuário ou link)
          </label>
          <input id="edit-instagram" class="doodle-input" value="${esc(user.instagram || user.socials?.instagram || '')}" placeholder="@usuario ou https://instagram.com/usuario">
        </div>

        <div>
          <label class="form-label" style="display:flex;align-items:center;gap:6px;font-size:var(--fs-detail);">
            X / Twitter (usuário ou link)
          </label>
          <input id="edit-twitter" class="doodle-input" value="${esc(user.twitter || user.x || user.socials?.twitter || '')}" placeholder="@usuario ou https://x.com/usuario">
        </div>

        <div>
          <label class="form-label" style="display:flex;align-items:center;gap:6px;font-size:var(--fs-detail);">
            Last.fm (usuário ou link)
          </label>
          <input id="edit-lastfm" class="doodle-input" value="${esc(user.lastfm || user.socials?.lastfm || (user.musicService === 'lastfm' ? user.spotifyUsername : '') || '')}" placeholder="usuario_lastfm">
        </div>
      </div>

      <div class="profile-edit-photos">
        <button type="button" class="doodle-btn doodle-btn-secondary" onclick="window._editAvatar()">${ICONS.image} Foto de perfil</button>
        <button type="button" class="doodle-btn doodle-btn-secondary" onclick="window._editBanner()">${ICONS.image} Banner</button>
      </div>

      <div style="display:flex;gap:8px;justify-content:flex-end;padding-top:6px;">
        <button type="button" class="doodle-btn doodle-btn-ghost" onclick="window._closeProfileEdit()">Cancelar</button>
        <button type="button" class="doodle-btn doodle-btn-primary" onclick="window._saveProfileEdit()">Salvar Alterações</button>
      </div>
    </div>`;

  openModal('profile-edit-modal');

  let pickedBioFont = bioFont(user.bioFont).id;
  window._pickBioFont = (id) => {
    pickedBioFont = bioFont(id).id;
    document.querySelectorAll('.bio-font-chip').forEach(b => {
      const on = b.dataset.bioFont === pickedBioFont;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
    });
    const input = document.getElementById('edit-bio');
    if (input) input.setAttribute('style', bioFontStyle(pickedBioFont));
  };

  window._saveProfileEdit = () => {
    const instaVal = document.getElementById('edit-instagram')?.value?.trim() || '';
    const twitVal = document.getElementById('edit-twitter')?.value?.trim() || '';
    const lastfmVal = document.getElementById('edit-lastfm')?.value?.trim() || '';

    const updates = {
      name:                 document.getElementById('edit-name')?.value?.trim() || user.name,
      handle:               document.getElementById('edit-handle')?.value?.trim() || user.handle,
      bio:                  (document.getElementById('edit-bio')?.value?.trim() || '').slice(0, 500),
      bioFont:              pickedBioFont,
      instagram:            instaVal,
      twitter:              twitVal,
      lastfm:               lastfmVal,
      socials: {
        instagram: instaVal,
        twitter: twitVal,
        lastfm: lastfmVal
      },
    };
    Storage.updateUser(user.id, updates);
    closeModal('profile-edit-modal');
    showToast('Perfil atualizado!');
    window._refreshSidebarUser?.();
    window._refreshProfile?.();
  };

  window._closeProfileEdit = () => closeModal('profile-edit-modal');
}

// ──────────────────────────────────────────
// FOLLOW LIST MODAL
// ──────────────────────────────────────────

export function renderFollowListModal(userId, mode) {
  const ids = mode === 'following' ? Storage.getFollowing(userId) : Storage.getFollowers(userId);
  renderPeopleListModal(mode === 'following' ? 'Seguindo' : 'Seguidores', ids);
}

/** A list of people (with follow buttons) in the shared modal: followers, who liked, who reposted... */
export function renderPeopleListModal(title, ids, emptyText = 'Ninguém aqui ainda.') {
  const modal = document.getElementById('follow-list-modal');
  if (!modal) return;

  modal.querySelector('.modal-header h3').textContent = title;
  const users = ids.map(id => Storage.getUserById(id)).filter(Boolean);

  modal.querySelector('.modal-body').innerHTML = users.length ? users.map(u => `
    <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:var(--border);cursor:pointer;" onclick="closeModal('follow-list-modal');window._goToProfile('${u.id}')">
      <div class="post-author-avatar" style="overflow:hidden;">${avatarInner(u.avatar, u.name)}</div>
      <div>
        <div style="font-size:var(--fs-detail);font-weight:800;color:var(--white)">${esc(u.name)}${adminBadge(u.id)}</div>
        <div style="font-size:var(--fs-detail);color:var(--muted)">${esc(u.handle || '')}</div>
      </div>
      ${u.id !== Storage.getActiveUserId() ? `
        <button class="doodle-btn doodle-btn-follow doodle-btn-sm${Storage.isFollowing(u.id) ? ' following' : ''}" data-follow-id="${u.id}" style="margin-left:auto;" onclick="event.stopPropagation();window._toggleFollow('${u.id}')">
          ${Storage.isFollowing(u.id) ? 'Seguindo' : 'Seguir'}
        </button>` : ''}
    </div>`).join('') :
    `<div class="empty-state"><div class="empty-state-sub">${esc(emptyText)}</div></div>`;

  openModal('follow-list-modal');
}

/**
 * Bring the open profile's follow numbers, follow button and message button in line with the
 * latest follow graph (after a sync or a follow click), without re-rendering the page.
 */
export function refreshProfileFollowState() {
  const row = document.querySelector('[data-stats-user]');
  if (!row) return;
  const userId = row.dataset.statsUser;
  const following = row.querySelector('[data-stat="following"]');
  const followers = row.querySelector('[data-stat="followers"]');
  if (following) following.textContent = Storage.getFollowing(userId).length;
  if (followers) followers.textContent = Storage.getFollowers(userId).length;
  const isFollowing = Storage.isFollowing(userId);
  document.querySelectorAll(`.profile-action-row [data-follow-id="${userId}"]`).forEach(btn => {
    btn.textContent = isFollowing ? 'Seguindo' : 'Seguir';
    btn.classList.toggle('following', isFollowing);
  });
  document.querySelectorAll(`[data-dm-id="${userId}"]`).forEach(btn => { btn.hidden = !isFollowing; });
}

// helpers re-exported for app.js
const modalCloseTimers = new WeakMap();

export function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  const prevTimer = modalCloseTimers.get(modal);
  if (prevTimer) { clearTimeout(prevTimer); modalCloseTimers.delete(modal); }
  modal.classList.remove('closing');
  // Modais e diálogos dividem o mesmo z-index: ir para o fim do body põe este por cima do que já estava aberto
  document.body.appendChild(modal);
  void modal.offsetWidth; // nó recém-movido: sem isso o fade de entrada não roda
  growFrom(modal.querySelector('.modal-box'));
  modal.classList.add('active');
}
export function closeModal(id) {
  const modal = document.getElementById(id);
  if (!modal || !modal.classList.contains('active')) return;
  if (reducedMotion()) {
    modal.classList.remove('active', 'closing');
    return;
  }
  modal.classList.add('closing');
  modal.classList.remove('active');
  const prevTimer = modalCloseTimers.get(modal);
  if (prevTimer) clearTimeout(prevTimer);
  const finish = () => {
    modal.classList.remove('closing');
    modalCloseTimers.delete(modal);
  };
  modal.addEventListener('transitionend', (ev) => {
    if (ev.target === modal) finish();
  }, { once: true });
  modalCloseTimers.set(modal, setTimeout(finish, 220));
}
// One toast at a time: a new message replaces the visible one's text instead of stacking
let liveToast = null;
let liveToastTimer = 0;
export function showToast(msg) {
  const c = document.getElementById('toast-container');
  if (!c) return;
  if (liveToast?.isConnected) {
    clearTimeout(liveToastTimer);
    liveToast.getAnimations?.().forEach(a => a.cancel());
    liveToast.style.opacity = '1';
    liveToast.textContent = msg;
  } else {
    liveToast = document.createElement('div');
    liveToast.className = 'toast';
    liveToast.textContent = msg;
    c.appendChild(liveToast);
  }
  const t = liveToast;
  liveToastTimer = setTimeout(() => {
    if (!t.isConnected) return;
    transitionExit(t, {
      to: { opacity: 0, transform: 'translate3d(0, 8px, 0) scale(0.96)' },
      duration: 160,
      onDone: () => { if (liveToast === t) liveToast = null; t.remove(); }
    });
  }, 2400);
}

window.openModal = openModal;
window.closeModal = closeModal;
window.closeDoodleModal = closeModal;
window.openDoodleModal = openModal;
window.showToast = showToast;
