// Music API service: iTunes Search API + rich link previews (Last.fm lives in lastfm.js)
import { esc, safeUrl, safeHttpUrl, jsArg, avatarInner } from './dom.js';
import { dedupeTracks, relevantArtists, rankTracks, rankAlbums, albumKind, cleanAlbumTitle, organizeAlbums } from './musicResults.js';

/**
 * Format milliseconds to mm:ss
 * @param {number} ms 
 * @returns {string}
 */
export function formatDuration(ms) {
  if (!ms || isNaN(ms)) return "--:--";
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/**
 * Upgrade low-res iTunes artwork to HD
 * @param {string} url 
 * @param {number} size 
 * @returns {string}
 */
export function getHighResArtwork(url, size = 600) {
  if (!url) return '';
  return url
    .replace(/\/\d+x\d+bb\./, `/${size}x${size}bb.`)
    .replace(/\/\d+x\d+bf\./, `/${size}x${size}bb.`);
}

/**
 * Fetch helper for Apple iTunes API with multiple resilient fallbacks
 * @param {string} term 
 * @param {number} limit 
 * @returns {Promise<any>}
 */
async function fetchItunesData(term, limit = 25, entity = 'song') {
  const cleanTerm = term.trim();
  const directUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(cleanTerm)}&entity=${entity}&limit=${limit}&country=BR`;
  return fetchItunesUrl(directUrl);
}

// No media=music in the search URL: with an iPhone User-Agent, /search?media=music answers
// 301 → musics://… (the Music app), which fetch and <script> both refuse, so every music search
// failed on iPhone. The entity alone (song/album/musicArtist) gives the same results with a 200.
// Fallback chain kept: fetch with a time limit → JSONP (?callback=, no CORS) → public proxies.
// Whatever worked last is tried first next time.
const ITUNES_TIMEOUT_MS = 6000;

/** Abort signal that fires after ms. AbortSignal.timeout only exists from Safari 16; without it a
 *  stuck request on older iPhones never ends (search spinner forever). */
export function timeoutSignal(ms) {
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}
let itunesPreferJsonp = false;

function itunesJsonp(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const cb = `__itunes_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const script = document.createElement('script');
    const cleanup = () => { clearTimeout(timer); delete window[cb]; script.remove(); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('iTunes JSONP timeout')); }, timeoutMs);
    window[cb] = (data) => { cleanup(); resolve(data); };
    script.onerror = () => { cleanup(); reject(new Error('iTunes JSONP error')); };
    script.src = `${url}&callback=${cb}`;
    document.head.appendChild(script);
  });
}

async function fetchJson(url) {
  const res = await fetch(url, { signal: timeoutSignal(ITUNES_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = (await res.text()).trim();
  if (!text) throw new Error('empty');
  return JSON.parse(text);
}

const validItunes = (data) => data && Array.isArray(data.results) ? data : null;

async function fetchItunesUrl(directUrl) {
  const direct = async () => validItunes(await fetchJson(directUrl));
  const jsonp = async () => validItunes(await itunesJsonp(directUrl));
  const order = itunesPreferJsonp ? [['jsonp', jsonp], ['direct', direct]] : [['direct', direct], ['jsonp', jsonp]];
  for (const [name, attempt] of order) {
    try {
      const data = await attempt();
      if (data) { itunesPreferJsonp = name === 'jsonp'; return data; }
    } catch (err) {
      console.warn(`iTunes (${name}) falhou:`, err?.message || err);
    }
  }

  // Last resort: public CORS proxies
  const proxies = [
    `https://api.allorigins.win/raw?url=${encodeURIComponent(directUrl)}`,
    `https://corsproxy.io/?${encodeURIComponent(directUrl)}`
  ];
  for (const proxy of proxies) {
    try {
      const data = validItunes(await fetchJson(proxy));
      if (data) return data;
    } catch (e) {
      console.warn('Proxy do iTunes falhou:', e?.message || e);
    }
  }

  return null;
}

/**
 * Search songs on iTunes
 * @param {string} query 
 * @param {number} limit
 * @returns {Promise<Array>}
 */
export async function searchTracks(query, limit = 25) {
  if (!query || query.trim().length === 0) return [];

  const cleanQuery = query.trim();
  // Ask for more so deduping + relevance ranking can surface exact matches buried by covers/tributes
  const fetchLimit = Math.min(Math.max(limit * 3, 40), 200);
  const data = await fetchItunesData(cleanQuery, fetchLimit);

  if (!data || !Array.isArray(data.results) || data.results.length === 0) {
    return [];
  }

  const deduped = dedupeTracks(data.results.filter(item => item.wrapperType === 'track' || item.kind === 'song').map(toTrack));
  return rankTracks(deduped, cleanQuery).slice(0, limit);
}

function toTrack(item) {
  return {
    id: item.trackId ? String(item.trackId) : `custom_${Date.now()}_${Math.random()}`,
    title: item.trackName || 'Sem título',
    artist: item.artistName || 'Artista desconhecido',
    artistId: item.artistId ? String(item.artistId) : '',
    album: item.collectionName || '',
    albumId: item.collectionId ? String(item.collectionId) : '',
    artwork: getHighResArtwork(item.artworkUrl100 || item.artworkUrl60, 600),
    artworkThumb: item.artworkUrl100 || item.artworkUrl60 || '',
    previewUrl: item.previewUrl || '',
    duration: formatDuration(item.trackTimeMillis),
    durationMs: item.trackTimeMillis || 0,
    releaseYear: item.releaseDate ? new Date(item.releaseDate).getFullYear() : '',
    genre: item.primaryGenreName || 'Música',
    itunesUrl: item.trackViewUrl || ''
  };
}

/** Artists on iTunes (no photos there: callers fill them with getArtistImage). */
export async function searchArtists(query, limit = 20) {
  if (!query?.trim()) return [];
  const data = await fetchItunesData(query, Math.min(limit * 2, 200), 'musicArtist');
  const artists = (data?.results || []).filter(r => r.artistId).map(r => ({
    id: String(r.artistId),
    name: r.artistName,
    genre: r.primaryGenreName || ''
  }));
  return relevantArtists(artists, query).slice(0, limit);
}

function toAlbum(r) {
  return {
    id: String(r.collectionId),
    title: cleanAlbumTitle(r.collectionName),
    kind: albumKind(r.collectionName),
    artist: r.artistName,
    artwork: getHighResArtwork(r.artworkUrl100 || r.artworkUrl60, 400),
    year: r.releaseDate ? new Date(r.releaseDate).getFullYear() : '',
    released: r.releaseDate || '',
    trackCount: r.trackCount || 0,
    genre: r.primaryGenreName || ''
  };
}

export async function searchAlbums(query, limit = 24) {
  if (!query?.trim()) return [];
  const cleanQuery = query.trim();
  const [directData, songAlbums] = await Promise.all([
    fetchItunesData(cleanQuery, Math.min(Math.max(limit * 2, 40), 200), 'album'),
    searchAlbumsBySongs(cleanQuery, 40).catch(() => [])
  ]);
  const seen = new Set();
  const merged = [];
  for (const al of [
    ...((directData?.results || []).filter(r => r.collectionId).map(toAlbum)),
    ...songAlbums
  ]) {
    if (!al?.id || seen.has(al.id)) continue;
    seen.add(al.id);
    merged.push(al);
  }
  return rankAlbums(merged, cleanQuery).slice(0, limit);
}

/** Albums of the songs that match: iTunes' album search misses some (Pink Floyd's The Dark Side of the Moon, small artists' records). */
export async function searchAlbumsBySongs(query, limit = 100) {
  if (!query?.trim()) return [];
  const data = await fetchItunesData(query, limit, 'song');
  const seen = new Set();
  return (data?.results || []).filter(r => r.collectionId && !seen.has(r.collectionId) && seen.add(r.collectionId))
    .map(r => toAlbum({ ...r, artistName: r.collectionArtistName || r.artistName }));
}

/** An artist's most popular songs, albums and singles/EPs (the whole catalog, not just the first 24). */
const ITUNES_LOOKUP_MAX = 200;
export const RECENT_LOOKUP_TIMEOUT_MS = 4000;

// iTunes lookup stops at 200 releases, counting ones the artist is only featured on: big catalogs
// (Taylor Swift, Anitta) lost their newest singles/EPs. When the first page is full, the newest 200 are merged in.
async function lookupReleases(artistId) {
  const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(artistId)}&entity=album&limit=${ITUNES_LOOKUP_MAX}&country=BR`;
  const first = (await fetchItunesUrl(url))?.results || [];
  const releases = first.filter(r => r.wrapperType === 'collection');
  if (first.length < ITUNES_LOOKUP_MAX) return releases; // the artist row may count toward the cap
  const seen = new Set(releases.map(r => r.collectionId));
  // Extra only: a slow fallback chain (iPhone: JSONP, proxies) must not hold the artist screen
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(resolve, RECENT_LOOKUP_TIMEOUT_MS, null); });
  const page = await Promise.race([fetchItunesUrl(`${url}&sort=recent`).catch(() => null), late]);
  clearTimeout(timer);
  const recent = (page?.results || [])
    .filter(r => r.wrapperType === 'collection' && !seen.has(r.collectionId));
  return [...releases, ...recent];
}

export async function lookupArtist(artistId) {
  const [songs, albums] = await Promise.all([
    fetchItunesUrl(`https://itunes.apple.com/lookup?id=${encodeURIComponent(artistId)}&entity=song&limit=25&country=BR`),
    lookupReleases(artistId)
  ]);
  return {
    songs: dedupeTracks((songs?.results || []).filter(r => r.wrapperType === 'track').map(toTrack)),
    // Lookup also lists other artists' releases they appear on ("Starboy (feat. Daft Punk)"): keep only theirs
    ...organizeAlbums(albums.filter(r => r.wrapperType === 'collection' && String(r.artistId) === String(artistId)).map(toAlbum))
  };
}

/** Strict catalog songs for a single artist (never mixes in other artists). */
export async function lookupArtistSongs(artistId, artistName = '', limit = 120) {
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const targetName = norm(artistName);
  const matchesArtist = (item) => {
    if (artistId && String(item.artistId) === String(artistId)) return true;
    if (!artistId && targetName) {
      const itemArtist = norm(item.artistName);
      return itemArtist === targetName || itemArtist.startsWith(`${targetName} &`) || itemArtist.startsWith(`${targetName},`);
    }
    return false;
  };

  let raw = [];
  if (artistId) {
    const data = await fetchItunesUrl(`https://itunes.apple.com/lookup?id=${encodeURIComponent(artistId)}&entity=song&limit=${Math.min(limit, 200)}&country=BR`);
    raw = (data?.results || []).filter(r => r.wrapperType === 'track' && matchesArtist(r));
  }
  if (raw.length < 15 && artistName?.trim()) {
    const searchData = await fetchItunesData(artistName.trim(), Math.min(limit, 200), 'song');
    const extra = (searchData?.results || []).filter(r => (r.wrapperType === 'track' || r.kind === 'song') && matchesArtist(r));
    raw = [...raw, ...extra];
  }
  return dedupeTracks(raw.map(toTrack));
}

/** Album info plus its tracklist, in order. */
export async function lookupAlbum(albumId) {
  const data = await fetchItunesUrl(`https://itunes.apple.com/lookup?id=${encodeURIComponent(albumId)}&entity=song&limit=200&country=BR`);
  const results = data?.results || [];
  const info = results.find(r => r.wrapperType === 'collection');
  return {
    album: info ? toAlbum(info) : null,
    tracks: results.filter(r => r.wrapperType === 'track')
      .sort((a, b) => (a.discNumber - b.discNumber) || (a.trackNumber - b.trackNumber))
      .map(r => ({ ...toTrack(r), trackNumber: r.trackNumber }))
  };
}

// Last.fm: see lastfm.js

// ──────────────────────────────────────────
// RICH LINK & OPEN GRAPH PREVIEW RESOLVER
// ──────────────────────────────────────────

const linkMetadataCache = new Map();

// "Does this link's preview have an image?" survives reloads, so the slot reserves the right box next time
// shortcut: grows by one entry per distinct link, never pruned; prune if it ever gets big
const LINK_IMG_KEY = 'rmsn_link_img_v1';
const linkHasImage = (url) => { try { return JSON.parse(localStorage.getItem(LINK_IMG_KEY) || '{}')[url]; } catch { return undefined; } };
function rememberLink(url, result) {
  linkMetadataCache.set(url, result);
  try {
    const all = JSON.parse(localStorage.getItem(LINK_IMG_KEY) || '{}');
    all[url] = !!result.image;
    localStorage.setItem(LINK_IMG_KEY, JSON.stringify(all));
  } catch {}
}
// Links first shown as a slot with a cover that then got no image: later renders keep the empty cover (same height)
const linkEmptyCover = new Set();
const normalizeLink = (rawUrl) => /^https?:\/\//.test(rawUrl) ? rawUrl : 'https://' + rawUrl;
const linkDomain = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

/**
 * Extract first HTTP/HTTPS/WWW URL found in text
 * @param {string} text 
 * @returns {string|null}
 */
export function extractFirstUrl(text) {
  if (!text) return null;
  const match = text.match(/(https?:\/\/[^\s]+|www\.[a-zA-Z0-9-]+\.[a-zA-Z0-9-.~:/?#[\]@!$&'()*+,;=%]+)/i);
  if (!match) return null;
  let url = match[0];
  if (url.toLowerCase().startsWith('www.')) url = 'https://' + url;
  url = url.replace(/[.,;:!?)]+$/, '');
  return url;
}

/**
 * Fetch rich metadata (Open Graph / Twitter Card) for any URL
 * @param {string} rawUrl 
 * @returns {Promise<object>}
 */
const linkMetadataInflight = new Map(); // url → Promise: a link shown in many cards is fetched once

export function fetchLinkMetadata(rawUrl) {
  if (!rawUrl || !rawUrl.trim()) return Promise.resolve(null);
  let url = rawUrl.trim();
  if (!url.startsWith('http://') && !url.startsWith('https://')) url = 'https://' + url;
  if (linkMetadataCache.has(url)) return Promise.resolve(linkMetadataCache.get(url));
  if (!linkMetadataInflight.has(url)) {
    linkMetadataInflight.set(url, loadLinkMetadata(url).finally(() => linkMetadataInflight.delete(url)));
  }
  return linkMetadataInflight.get(url);
}

async function loadLinkMetadata(url) {

  let domain = '';
  try {
    const u = new URL(url);
    domain = u.hostname.replace(/^www\./, '');
  } catch {
    domain = url.split('/')[0];
  }

  // 1. Try Microlink Open Graph API
  try {
    const res = await fetch(`https://api.microlink.io?url=${encodeURIComponent(url)}`);
    if (res.ok) {
      const json = await res.json();
      if (json.status === 'success' && json.data) {
        const d = json.data;
        const result = {
          url: url,
          title: d.title || domain,
          description: d.description || '',
          image: d.image?.url || d.logo?.url || '',
          siteName: d.publisher || domain,
          favicon: `https://www.google.com/s2/favicons?domain=${domain}&sz=32`
        };
        rememberLink(url, result);
        return result;
      }
    }
  } catch (e) {
    console.warn('Microlink error, using client fallback:', e);
  }

  // 2. Client-side domain-specific fallback
  let image = '';
  let title = domain;
  let description = url;

  if (domain.includes('youtube.com') || domain.includes('youtu.be')) {
    const ytMatch = url.match(/(?:youtu\.be\/|v\/|u\/\w\/|embed\/|watch\?v=)([^#&?]*)/);
    if (ytMatch && ytMatch[1]) {
      image = `https://img.youtube.com/vi/${ytMatch[1]}/hqdefault.jpg`;
      title = 'Vídeo no YouTube';
      description = `Assista agora no YouTube`;
    }
  }

  const fallback = {
    url: url,
    title: title,
    description: description,
    image: image || '',
    siteName: domain,
    favicon: `https://www.google.com/s2/favicons?domain=${domain}&sz=32`
  };
  rememberLink(url, fallback);
  return fallback;
}

/**
 * Placeholder for a link preview still loading: same element and box as the real card
 * (cover unless we know there is no image, header, a title and a description line, footer).
 * @param {string} rawUrl
 * @param {boolean|undefined} hasImage from the cache; unknown reserves the cover (the common case)
 */
export function linkSlotHtml(rawUrl, hasImage) {
  const url = safeHttpUrl(normalizeLink(rawUrl));
  if (!url) return '';
  const domain = linkDomain(url);
  return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" class="auto-link-slot rich-link-card is-skeleton" data-url="${encodeURIComponent(rawUrl)}" onclick="event.stopPropagation();" aria-busy="true">${richLinkInner({ url, siteName: domain }, hasImage !== false, true)}</a>`;
}

/**
 * Inside of the card. `withCover` keeps the 140px cover even without an image (empty placeholder)
 * so content arriving in a slot never changes its height.
 */
function richLinkInner(linkData, withCover = !!linkData.image, skeleton = false) {
  let domain = linkData.siteName || '';
  try {
    domain = domain || new URL(linkData.url).hostname.replace(/^www\./, '');
  } catch {}
  const cover = !withCover ? '' : linkData.image
    ? `<div class="rich-link-cover"><img src="${safeUrl(linkData.image)}" alt="${esc(linkData.title || '')}" loading="lazy" decoding="async" onerror="this.style.display='none'"></div>`
    : '<div class="rich-link-cover is-empty"></div>';
  const text = skeleton
    ? '<div class="rich-link-title skeleton-line">&nbsp;</div><div class="rich-link-desc skeleton-line">&nbsp;</div>'
    : `<div class="rich-link-title">${esc(linkData.title || domain)}</div>
        ${linkData.description ? `<div class="rich-link-desc">${esc(linkData.description)}</div>` : ''}`;
  return `
      ${cover}
      <div class="rich-link-body">
        <div class="rich-link-header">
          <img src="${safeUrl(linkData.favicon || `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`)}" class="rich-link-favicon" alt="" onerror="this.style.display='none'">
          <span class="rich-link-domain">${esc(domain)}</span>
        </div>
        ${text}
        <div class="rich-link-footer">
          <span>Abrir link</span>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="7" y1="17" x2="17" y2="7"></line><polyline points="7 7 17 7 17 17"></polyline></svg>
        </div>
      </div>`;
}

/** The preview arrived: fill the slot in place (same box, no outerHTML), or close it when there is nothing to show. */
function fillLinkSlot(slot, linkData, { animateSpring, toggleCollapse }) {
  if (!linkData) {
    const a = toggleCollapse(slot, false, 'block');
    if (a) a.finished.then(() => slot.remove(), () => {}); // rejected = a later toggle took over
    else slot.remove();
    return;
  }
  const withCover = !!slot.querySelector('.rich-link-cover');
  if (withCover && !linkData.image) linkEmptyCover.add(linkData.url);
  const cleanHref = safeHttpUrl(linkData.url);
  if (!cleanHref) { slot.remove(); return; }
  slot.innerHTML = richLinkInner(linkData, withCover);
  slot.href = cleanHref;
  slot.classList.remove('auto-link-slot', 'is-skeleton');
  slot.removeAttribute('aria-busy');
  for (const child of slot.children) animateSpring(child, [{ opacity: 0 }, { opacity: 1 }], 'smooth');
}

/**
 * Render HTML card for a rich link preview or auto-resolves URL
 * @param {object|string} linkOrUrl 
 * @returns {string}
 */
export function renderRichLinkCard(linkOrUrl) {
  if (!linkOrUrl) return '';

  let linkData = typeof linkOrUrl === 'object' ? linkOrUrl : null;
  const rawUrl = typeof linkOrUrl === 'string' ? linkOrUrl : linkData?.url;

  if (!rawUrl) return '';

  const normalized = normalizeLink(rawUrl);
  if (!linkData) linkData = linkMetadataCache.get(rawUrl) || linkMetadataCache.get(normalized) || null;

  if (!linkData) {
    // Schedule asynchronous auto-fetch for this slot
    setTimeout(async () => {
      const fetched = await fetchLinkMetadata(rawUrl);
      // lazy: motion.js needs a DOM, and api.js is also loaded by DOM-less tests; if it fails, fill without motion
      const motion = await import('./motion.js').catch(() => ({ animateSpring: () => null, toggleCollapse: () => null }));
      document.querySelectorAll(`.auto-link-slot[data-url="${encodeURIComponent(rawUrl)}"]`).forEach(el => fillLinkSlot(el, fetched, motion));
    }, 10);

    return linkSlotHtml(rawUrl, linkHasImage(normalized));
  }

  const cleanHref = safeHttpUrl(linkData.url);
  if (!cleanHref) return '';

  return `
    <a href="${esc(cleanHref)}" target="_blank" rel="noopener noreferrer" class="rich-link-card" onclick="event.stopPropagation();">${richLinkInner(linkData, !!linkData.image || linkEmptyCover.has(linkData.url))}
    </a>`;
}
