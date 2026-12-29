// Personal music recommendations & search relevance boost based on the user's site activity + Last.fm.
import * as Storage from './storage.js';
import { fetchLastFmUserTop, lastFmUserOf } from './lastfm.js';
import { normalize } from './musicResults.js';

const LFM_CACHE_MS = 10 * 60 * 1000;
let lfmCache = { user: '', at: 0, tracks: [], artists: [] };

const trackKey = (t) => `${normalize(t?.title || '')}|${normalize(t?.artist || '')}`;

function cleanTrack(raw, source = '') {
  if (!raw || !raw.title) return null;
  const title = String(raw.title || '').trim();
  const artist = String(raw.artist || '').trim();
  if (!title) return null;
  return {
    id: String(raw.id || `rec_${normalize(title)}_${normalize(artist)}`).slice(0, 120),
    title,
    artist,
    album: String(raw.album || '').trim(),
    artwork: String(raw.artwork || '').trim(),
    previewUrl: String(raw.previewUrl || '').trim(),
    durationMs: Number(raw.durationMs) || 0,
    _source: source
  };
}

/**
 * Collects the active user's favorite artists (normalized) and recommended tracks synchronously
 * from local posts, comments, challenges, profile wall/showcase, rankings and cached Last.fm stats.
 */
export function getPersonalMusicProfile(limit = 12) {
  const user = Storage.getActiveUser?.();
  if (!user) return { tracks: [], artists: new Set() };

  const byKey = new Map();
  const artists = new Map();

  const bumpArtist = (name, weight = 1) => {
    const k = normalize(name || '');
    if (!k) return;
    artists.set(k, (artists.get(k) || 0) + weight);
  };

  const addTrack = (raw, weight = 1, source = '') => {
    const t = cleanTrack(raw, source);
    if (!t) return;
    bumpArtist(t.artist, weight);
    const k = trackKey(t);
    const prev = byKey.get(k);
    if (!prev) {
      byKey.set(k, { track: t, score: weight });
    } else {
      prev.score += weight;
      if (!prev.track.artwork && t.artwork) prev.track.artwork = t.artwork;
      if (!prev.track.previewUrl && t.previewUrl) prev.track.previewUrl = t.previewUrl;
      if (!prev.track.album && t.album) prev.track.album = t.album;
    }
  };

  // 1. Cached Last.fm top tracks & artists on profile
  if (Array.isArray(user.topTracksMonth)) {
    user.topTracksMonth.forEach((t, idx) => addTrack(t, Math.max(1.5, 4 - idx * 0.25), 'lastfm'));
  }
  if (Array.isArray(user.topArtistsMonth)) {
    user.topArtistsMonth.forEach((a, idx) => bumpArtist(typeof a === 'string' ? a : a?.name, Math.max(1, 4 - idx * 0.3)));
  }
  if (lfmCache.tracks.length && lfmCache.user === (lastFmUserOf(user) || '')) {
    lfmCache.tracks.forEach((t, idx) => addTrack(t, Math.max(1.5, 4.2 - idx * 0.25), 'lastfm'));
    lfmCache.artists.forEach((a, idx) => bumpArtist(a?.name || a, Math.max(1, 3.5 - idx * 0.3)));
  }

  // 2. Active user's posts & comments
  const posts = Storage.getFeedPosts?.() || [];
  let postHits = 0;
  for (const p of posts) {
    if (p.authorId === user.id) {
      const recency = Math.max(1, 3.5 - postHits * 0.12);
      if (p.song) { addTrack(p.song, recency, 'post'); postHits++; }
      if (p.lyrics?.song) { addTrack(p.lyrics.song, recency, 'post'); postHits++; }
    }
    if (Array.isArray(p.comments)) {
      for (const c of p.comments) {
        if (c.userId === user.id && c.song) addTrack(c.song, 2, 'post');
      }
    }
  }

  // 3. Profile featured song, showcase, vinyl wall
  if (user.featuredSong) addTrack(user.featuredSong, 4, 'perfil');
  if (Array.isArray(user.songShowcase)) {
    user.songShowcase.forEach(t => addTrack(t, 3, 'perfil'));
  }
  if (Array.isArray(user.vinylWall)) {
    user.vinylWall.forEach(b => {
      if (b?.type === 'music' && b.track) addTrack(b.track, 3, 'perfil');
      else if (b?.type === 'artist' && b.artist?.name) bumpArtist(b.artist.name, 3);
      else if (b?.type === 'album' && b.album?.artist) bumpArtist(b.album.artist, 2.5);
    });
  }

  // 4. Challenges (30-day & custom)
  const challenges = Storage.getAllChallenges?.() || [];
  for (const ch of challenges) {
    const ans = Storage.getChallengeAnswers?.(ch.id, user.id) || {};
    Object.values(ans).forEach(s => addTrack(s, 2.2, 'desafio'));
  }

  // 5. Star rankings (high-rated album tracks & favorite artists)
  const rankings = Storage.getUserRankings?.(user.id) || [];
  for (const r of rankings) {
    if (r.mode === 'artist' && r.subject?.title) bumpArtist(r.subject.title, 2.5);
    if (r.mode === 'album' && Array.isArray(r.items)) {
      bumpArtist(r.subject?.artist, 2);
      r.items.filter(it => Number(it.rating) >= 4).slice(0, 6).forEach(it => {
        addTrack({
          id: it.id,
          title: it.title,
          artist: it.artist || r.subject?.artist || '',
          album: r.subject?.title || '',
          artwork: it.artwork || r.subject?.artwork || '',
          previewUrl: it.previewUrl || ''
        }, Number(it.rating) >= 4.5 ? 3 : 2, 'ranking');
      });
    }
  }

  const ranked = [...byKey.values()]
    .sort((a, b) => {
      const artBonusA = a.track.artwork ? 0.35 : 0;
      const artBonusB = b.track.artwork ? 0.35 : 0;
      return (b.score + artBonusB) - (a.score + artBonusA);
    })
    .slice(0, limit)
    .map(x => x.track);

  return { tracks: ranked, artists: new Set(artists.keys()), artistWeights: artists };
}

/**
 * Fetches fresh Last.fm top tracks (cached 10 min) and returns the merged personal recommendations.
 */
export async function fetchPersonalRecommendations(limit = 12) {
  const user = Storage.getActiveUser?.();
  const lfmUser = user ? lastFmUserOf(user) : '';
  if (lfmUser && (lfmCache.user !== lfmUser || Date.now() - lfmCache.at > LFM_CACHE_MS)) {
    try {
      const data = await fetchLastFmUserTop(lfmUser);
      if (data) {
        lfmCache = {
          user: lfmUser,
          at: Date.now(),
          tracks: Array.isArray(data.topTracks) ? data.topTracks : [],
          artists: Array.isArray(data.topArtists) ? data.topArtists : []
        };
      }
    } catch { /* fallback to local profile data */ }
  }
  return getPersonalMusicProfile(limit);
}

/**
 * Gently boosts search results that match artists the user listens to / posts,
 * while keeping exact title matches on top.
 */
export function boostPersonalTracks(tracks, query = '') {
  if (!Array.isArray(tracks) || tracks.length <= 1) return tracks || [];
  const { artists } = getPersonalMusicProfile(20);
  if (!artists.size) return tracks;
  const qNorm = normalize(query);

  return tracks
    .map((t, idx) => {
      const titleNorm = normalize(t.title);
      const artistNorm = normalize(t.artist);
      const isExactTitle = qNorm && titleNorm === qNorm;
      const isPersonalArtist = artistNorm && [...artists].some(a => a === artistNorm || artistNorm.includes(a) || a.includes(artistNorm));
      // Keep original iTunes/rankTracks order strongly, give a clear boost to personal artists among similar matches
      let score = (tracks.length - idx);
      if (isExactTitle) score += 20;
      if (isPersonalArtist) score += 12;
      return { t, score, idx };
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .map(x => x.t);
}
