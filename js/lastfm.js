// Last.fm client (top artists / top tracks of a user, global chart) + real artist photos (Deezer).
// Last.fm sends CORS headers, so it is called directly; Deezer does not, so it is called via JSONP.
import { LASTFM_API_KEY } from './config.js';
import { searchTracks, timeoutSignal } from './api.js';

const LASTFM_URL = 'https://ws.audioscrobbler.com/2.0/';
const REQUEST_TIMEOUT_MS = 10000;
const CACHE_TTL_MS = 5 * 60 * 1000;

export const LASTFM_PERIODS = {
  '1month': 'do mês',
  '3month': 'dos últimos 3 meses',
  '12month': 'do ano',
  'overall': 'de todos os tempos'
};

export class LastFmError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LastFmError';
    this.code = code;
  }
}

// Last.fm error codes → messages the user can act on
const ERROR_MESSAGES = {
  6: (p) => `O usuário "${p.user || ''}" não existe no Last.fm. Confira o nome (é o que aparece em last.fm/user/…).`,
  10: () => 'A chave da API do Last.fm é inválida. Confira LASTFM_API_KEY em js/config.js.',
  26: () => 'A chave da API do Last.fm foi suspensa. Gere outra em last.fm/api/account/create.',
  29: () => 'O Last.fm limitou as requisições por agora. Tente de novo em alguns minutos.',
  11: () => 'O Last.fm está fora do ar no momento. Tente de novo em alguns minutos.',
  16: () => 'O Last.fm não conseguiu responder agora. Tente de novo em instantes.',
  17: (p) => `O perfil "${p.user || ''}" é privado no Last.fm. Deixe o histórico público nas configurações de privacidade do Last.fm.`,
  33: () => 'O Last.fm passou a exigir assinatura Pro na chave da API.'
};

const responseCache = new Map(); // url → { at, data }

/**
 * Normalize what the user typed: accepts "nome", "@nome" or a profile URL.
 * @param {string} raw
 * @returns {string}
 */
export function normalizeLastFmUsername(raw) {
  return String(raw || '')
    .trim()
    .replace(/^https?:\/\/(www\.)?last\.fm\/(\w{2}\/)?user\//i, '')
    .replace(/^@/, '')
    .replace(/[/?#].*$/, '');
}

/**
 * Last.fm usernames: 2–15 chars, starting with a letter; letters, digits, "_" and "-".
 * @param {string} username
 */
export function isValidLastFmUsername(username) {
  return /^[A-Za-z][A-Za-z0-9_-]{1,14}$/.test(username);
}

async function callLastFm(method, params = {}, { ttl = CACHE_TTL_MS } = {}) {
  if (!LASTFM_API_KEY) {
    throw new LastFmError('nokey', 'A integração com o Last.fm ainda não está configurada: falta a chave da API em js/config.js.');
  }

  const query = new URLSearchParams({ method, format: 'json', api_key: LASTFM_API_KEY, ...params });
  const url = `${LASTFM_URL}?${query}`;

  const cached = responseCache.get(url);
  if (cached && Date.now() - cached.at < ttl) return cached.data;

  let json;
  try {
    const res = await fetch(url, { signal: timeoutSignal(REQUEST_TIMEOUT_MS) });
    json = await res.json().catch(() => null);
    if (!json) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw new LastFmError('network', timedOut
      ? 'O Last.fm demorou demais para responder. Tente de novo.'
      : 'Não foi possível falar com o Last.fm. Verifique sua conexão.');
  }

  if (json.error) {
    const msg = ERROR_MESSAGES[json.error]?.(params) || json.message || 'Erro desconhecido do Last.fm.';
    throw new LastFmError(json.error, msg);
  }

  responseCache.set(url, { at: Date.now(), data: json });
  return json;
}

// Last.fm returns a single object instead of an array when there is only one item
const asArray = (v) => (Array.isArray(v) ? v : v ? [v] : []);

// ──────────────────────────────────────────
// ARTIST PHOTOS
// ──────────────────────────────────────────

const ARTIST_IMG_CACHE_KEY = 'rmsn_artist_images_v1';
const artistImageMemo = new Map(); // lowercased name → Promise<string>

function readImageCache() {
  try { return JSON.parse(localStorage.getItem(ARTIST_IMG_CACHE_KEY)) || {}; }
  catch { return {}; }
}

function writeImageCache(name, url) {
  try {
    const all = readImageCache();
    all[name] = url;
    localStorage.setItem(ARTIST_IMG_CACHE_KEY, JSON.stringify(all));
  } catch { /* cache is optional */ }
}

function jsonp(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const cbName = `__dz_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const script = document.createElement('script');
    const cleanup = () => { clearTimeout(timer); delete window[cbName]; script.remove(); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('JSONP timeout')); }, timeoutMs);
    window[cbName] = (data) => { cleanup(); resolve(data); };
    script.onerror = () => { cleanup(); reject(new Error('JSONP load error')); };
    script.src = `${url}${url.includes('?') ? '&' : '?'}output=jsonp&callback=${cbName}`;
    document.head.appendChild(script);
  });
}

// Deezer's placeholder for artists/covers without a photo: empty hash (/images/artist//) or the MD5 of "" (d41d8cd9…)
const isDeezerPlaceholder = (url) => !url || /\/images\/(artist|cover)\/(\/|d41d8cd98f00b204e9800998ecf8427e)/.test(url);

async function lookupArtistImage(name) {
  // 1) Deezer: real artist photos
  try {
    const res = await jsonp(`https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=5`);
    const list = Array.isArray(res?.data) ? res.data : [];
    const exact = list.find(a => a.name?.toLowerCase() === name.toLowerCase());
    const pick = exact || list[0];
    const url = pick?.picture_xl || pick?.picture_big || '';
    if (!isDeezerPlaceholder(url)) return url;
  } catch (err) {
    console.warn('Deezer artist image lookup failed:', err.message);
  }

  // 2) Fallback: an album cover from the artist on iTunes
  try {
    const tracks = await searchTracks(name, 5);
    const match = tracks.find(t => t.artist.toLowerCase() === name.toLowerCase());
    if (match?.artwork) return match.artwork;
  } catch { /* ignore */ }

  return '';
}

/**
 * Photo URL for an artist ('' when none is found). Cached in memory and in localStorage.
 * @param {string} name
 * @returns {Promise<string>}
 */
export function getArtistImage(name) {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return Promise.resolve('');
  if (artistImageMemo.has(key)) return artistImageMemo.get(key);

  const cached = readImageCache()[key];
  const usable = cached !== undefined && !(cached && isDeezerPlaceholder(cached));
  const promise = usable
    ? Promise.resolve(cached)
    : lookupArtistImage(name).then(url => { writeImageCache(key, url); return url; });

  artistImageMemo.set(key, promise);
  return promise;
}

// ──────────────────────────────────────────
// USER TOP ARTISTS / TRACKS
// ──────────────────────────────────────────

/**
 * Sync a Last.fm profile: top 5 artists (with photos) and top 5 tracks (with covers and previews).
 * Tries the last month first and widens the period when the user has no scrobbles in it.
 * @param {string} rawUsername
 * @returns {Promise<{username:string, profileUrl:string, period:string, periodLabel:string, topArtist:object|null, topArtistsMonth:Array, topTracksMonth:Array}>}
 */
export async function fetchLastFmUserTop(rawUsername) {
  const username = normalizeLastFmUsername(rawUsername);
  if (!username) throw new LastFmError('input', 'Digite seu nome de usuário do Last.fm.');
  if (!isValidLastFmUsername(username)) {
    throw new LastFmError('input', `"${username}" não parece um usuário do Last.fm: use 2 a 15 letras, números, "_" ou "-", começando por letra.`);
  }

  // Confirms the user exists (error 6) and gives the canonical spelling and profile link
  const info = await callLastFm('user.getinfo', { user: username });
  const canonical = info.user?.name || username;

  let period = null;
  let rawArtists = [];
  for (const p of Object.keys(LASTFM_PERIODS)) {
    const json = await callLastFm('user.gettopartists', { user: canonical, period: p, limit: 5 });
    rawArtists = asArray(json.topartists?.artist);
    if (rawArtists.length) { period = p; break; }
  }
  if (!period) {
    throw new LastFmError('empty', `O perfil "${canonical}" existe, mas ainda não tem músicas registradas (scrobbles) no Last.fm.`);
  }

  const tracksJson = await callLastFm('user.gettoptracks', { user: canonical, period, limit: 5 });
  const rawTracks = asArray(tracksJson.toptracks?.track);

  const [topArtists, topTracks] = await Promise.all([
    Promise.all(rawArtists.slice(0, 5).map(async (a, i) => ({
      rank: i + 1,
      name: a.name,
      playcount: parseInt(a.playcount, 10) || 0,
      url: a.url || `https://www.last.fm/music/${encodeURIComponent(a.name)}`,
      imageUrl: await getArtistImage(a.name)
    }))),
    Promise.all(rawTracks.slice(0, 5).map(async (t, i) => {
      const artist = t.artist?.name || t.artist?.['#text'] || '';
      let match = null;
      try {
        const results = await searchTracks(`${t.name} ${artist}`, 3);
        match = results.find(r => r.artist.toLowerCase() === artist.toLowerCase()) || results[0] || null;
      } catch { /* cover and preview are optional */ }
      return {
        rank: i + 1,
        id: match?.id || `lfm_${canonical}_${i}`,
        title: t.name,
        artist,
        playcount: parseInt(t.playcount, 10) || 0,
        artwork: match?.artwork || '',
        previewUrl: match?.previewUrl || '',
        duration: match?.duration || '',
        url: t.url || ''
      };
    }))
  ]);

  return {
    username: canonical,
    profileUrl: info.user?.url || `https://www.last.fm/user/${encodeURIComponent(canonical)}`,
    period,
    periodLabel: LASTFM_PERIODS[period],
    topArtist: topArtists[0] || null,
    topArtistsMonth: topArtists,
    topTracksMonth: topTracks
  };
}

// ──────────────────────────────────────────
// LAST.FM USER OF A PROFILE
// ──────────────────────────────────────────

/** The Last.fm username saved on a profile ('' when there is none). */
export function lastFmUserOf(user) {
  const raw = user?.lastfm || user?.socials?.lastfm || (user?.musicService === 'lastfm' ? user?.spotifyUsername : '') || '';
  const name = normalizeLastFmUsername(raw);
  return isValidLastFmUsername(name) ? name : '';
}

// ──────────────────────────────────────────
// RECOMMENDATIONS (similar tracks)
// ──────────────────────────────────────────

const songKey = (title, artist) => `${title}|${artist}`.toLowerCase().replace(/\s*[([].*?[)\]]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Songs similar to a set of seed songs (e.g. a playlist), with iTunes cover and preview.
 * Uses Last.fm's track.getSimilar; falls back to other songs by the same artists on iTunes.
 * @param {Array<{title:string, artist:string}>} seeds
 * @param {number} limit
 */
export async function fetchSimilarTracks(seeds, limit = 10) {
  const exclude = new Set(seeds.map(s => songKey(s.title, s.artist)));
  const picked = [...seeds].sort(() => Math.random() - 0.5).slice(0, 6);
  const scores = new Map(); // key → { title, artist, score }

  if (LASTFM_API_KEY) {
    await Promise.all(picked.map(async (seed) => {
      try {
        const json = await callLastFm('track.getsimilar', { track: seed.title, artist: seed.artist, limit: 15, autocorrect: 1 }, { ttl: 30 * 60 * 1000 });
        asArray(json.similartracks?.track).forEach((t, i) => {
          const artist = t.artist?.name || '';
          const key = songKey(t.name, artist);
          if (!t.name || exclude.has(key)) return;
          const entry = scores.get(key) || { title: t.name, artist, score: 0 };
          entry.score += (Number(t.match) || 0) + 1 / (i + 2); // songs similar to several seeds rise to the top
          scores.set(key, entry);
        });
      } catch { /* one seed failing shouldn't sink the rest */ }
    }));
  }

  // Keep the mix varied: at most 2 songs per artist
  const perArtist = {};
  let ranked = [...scores.values()].sort((a, b) => b.score - a.score).filter(t => {
    const a = t.artist.toLowerCase();
    perArtist[a] = (perArtist[a] || 0) + 1;
    return perArtist[a] <= 2;
  }).slice(0, limit);

  if (ranked.length) {
    const resolved = await Promise.all(ranked.map(async (t) => {
      try {
        const results = await searchTracks(`${t.title} ${t.artist}`, 4);
        const match = results.find(r => r.artist.toLowerCase() === t.artist.toLowerCase()) || results[0];
        return match && !exclude.has(songKey(match.title, match.artist)) ? match : null;
      } catch { return null; }
    }));
    const seen = new Set();
    ranked = resolved.filter(t => t && !seen.has(t.id) && seen.add(t.id));
    if (ranked.length >= Math.min(4, limit)) return ranked.slice(0, limit);
  }

  // Fallback: more from the playlist's artists
  const artists = [...new Set(picked.map(s => s.artist).filter(Boolean))].slice(0, 4);
  const extra = (await Promise.all(artists.map(a => searchTracks(a, 12).catch(() => []))))
    .flatMap(list => list.filter(t => !exclude.has(songKey(t.title, t.artist))).slice(0, 4));
  const seen = new Set(ranked.map(t => t.id));
  return [...ranked, ...extra.filter(t => !seen.has(t.id) && seen.add(t.id))].slice(0, limit);
}

// ──────────────────────────────────────────
// GLOBAL CHART (feed "Em alta" & search "Em alta no mundo")
// ──────────────────────────────────────────

const DEEZER_WORLDWIDE_PLAYLIST = '3155776842'; // Deezer official Top Worldwide chart
let trendingCache = null; // { at, tracks }

const formatDurationSec = (sec) => {
  const n = Number(sec);
  if (!n || !Number.isFinite(n)) return '';
  return `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
};

const validCover = (...urls) => urls.find(u => typeof u === 'string' && /^https:\/\//.test(u) && !isDeezerPlaceholder(u)) || '';

async function resolveTrackCover(title, artist) {
  try {
    const cleanTitle = String(title || '').replace(/\s*[([].*?[)\]]/g, '').trim() || title;
    const hits = await searchTracks(`${cleanTitle} ${artist}`, 3);
    const exact = hits.find(r => r.artist.toLowerCase() === String(artist || '').toLowerCase() && r.artwork);
    const pick = exact || hits.find(r => r.artwork);
    if (pick?.artwork) return pick;
  } catch { /* try Deezer / artist photo next */ }

  if (typeof document !== 'undefined' && document.head) {
    try {
      const res = await jsonp(`https://api.deezer.com/search/track?q=${encodeURIComponent(`${title} ${artist}`)}&limit=5`);
      const list = Array.isArray(res?.data) ? res.data : [];
      const pick = list.find(t => validCover(t.album?.cover_big, t.album?.cover_medium)) || list[0];
      const artwork = validCover(pick?.album?.cover_big, pick?.album?.cover_medium, pick?.artist?.picture_big);
      if (artwork) {
        return {
          id: pick.id ? `dz_${pick.id}` : '',
          artwork,
          previewUrl: pick.preview || '',
          duration: formatDurationSec(pick.duration)
        };
      }
    } catch { /* fall back to artist image */ }
  }

  const artistImg = await getArtistImage(artist).catch(() => '');
  return artistImg ? { artwork: artistImg } : null;
}

async function fetchDeezerGlobalChart(maxItems = 15) {
  if (typeof document === 'undefined' || !document.head) return [];
  const endpoints = [
    `https://api.deezer.com/playlist/${DEEZER_WORLDWIDE_PLAYLIST}/tracks?limit=${maxItems}`,
    `https://api.deezer.com/chart/0/tracks?limit=${maxItems}`
  ];
  for (const endpoint of endpoints) {
    try {
      const res = await jsonp(endpoint);
      const rows = Array.isArray(res?.data) ? res.data : Array.isArray(res?.tracks?.data) ? res.tracks.data : [];
      const valid = rows.filter(t => t?.title && t?.artist?.name);
      if (!valid.length) continue;
      return await Promise.all(valid.slice(0, maxItems).map(async (t, i) => {
        let artwork = validCover(t.album?.cover_big, t.album?.cover_xl, t.album?.cover_medium, t.artist?.picture_big, t.artist?.picture_medium);
        let previewUrl = typeof t.preview === 'string' && /^https:\/\//.test(t.preview) ? t.preview : '';
        if (!artwork) {
          const extra = await resolveTrackCover(t.title, t.artist.name);
          if (extra?.artwork) artwork = extra.artwork;
          if (!previewUrl && extra?.previewUrl) previewUrl = extra.previewUrl;
        }
        return {
          rank: i + 1,
          id: t.id ? `dz_${t.id}` : `trend_${i}`,
          title: t.title_short || t.title,
          artist: t.artist.name,
          album: t.album?.title || '',
          artwork,
          previewUrl,
          duration: formatDurationSec(t.duration),
          url: t.link || ''
        };
      }));
    } catch { /* try next endpoint */ }
  }
  return [];
}

/**
 * Global top tracks with album cover and 30s preview (Deezer Top Worldwide → Last.fm → iTunes-enriched fallback).
 * Note: Last.fm gated chart.gettoptracks behind Last.fm Pro (error 33), so Deezer's public chart is tried first.
 * @param {number} limit
 */
export async function fetchLastFmTrendingTracks(limit = 6) {
  if (trendingCache && Date.now() - trendingCache.at < CACHE_TTL_MS && trendingCache.tracks.length >= limit) {
    return trendingCache.tracks.slice(0, limit);
  }

  const maxFetch = Math.max(limit, 10);
  let tracks = await fetchDeezerGlobalChart(maxFetch);

  if (!tracks.length) {
    let rawList = [];
    try {
      const json = await callLastFm('chart.gettoptracks', { limit: maxFetch });
      rawList = asArray(json.tracks?.track).map(t => ({
        title: t.name,
        artist: t.artist?.name || 'Artista',
        playcount: t.playcount ? Number(t.playcount).toLocaleString('pt-BR') : '',
        listeners: t.listeners ? Number(t.listeners).toLocaleString('pt-BR') : '',
        url: t.url || ''
      }));
    } catch { /* error 33 (Pro Required) or offline: enrich fallback list below */ }

    const base = rawList.length ? rawList : getFallbackTrendingTracks();
    tracks = await Promise.all(base.slice(0, maxFetch).map(async (t, i) => {
      const match = await resolveTrackCover(t.title, t.artist);
      return {
        rank: i + 1,
        id: match?.id || t.id || `trend_${i}`,
        title: t.title,
        artist: t.artist,
        playcount: t.playcount || '',
        listeners: t.listeners || '',
        artwork: match?.artwork || t.artwork || '',
        previewUrl: match?.previewUrl || t.previewUrl || '',
        duration: match?.duration || t.duration || '',
        url: t.url || ''
      };
    }));
  }

  if (tracks.some(t => t.artwork)) {
    trendingCache = { at: Date.now(), tracks };
  }
  return tracks.slice(0, limit);
}

function getFallbackTrendingTracks() {
  return [
    { rank: 1, id: 'fb_tr1', title: 'Espresso', artist: 'Sabrina Carpenter', artwork: '', previewUrl: '', duration: '2:55' },
    { rank: 2, id: 'fb_tr2', title: 'Birds of a Feather', artist: 'Billie Eilish', artwork: '', previewUrl: '', duration: '3:18' },
    { rank: 3, id: 'fb_tr3', title: 'Good Luck, Babe!', artist: 'Chappell Roan', artwork: '', previewUrl: '', duration: '3:38' },
    { rank: 4, id: 'fb_tr4', title: 'Fortnight', artist: 'Taylor Swift', artwork: '', previewUrl: '', duration: '3:48' },
    { rank: 5, id: 'fb_tr5', title: 'Too Sweet', artist: 'Hozier', artwork: '', previewUrl: '', duration: '4:11' }
  ];
}
