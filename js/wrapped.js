// Wrapped Sem Nome: 7-chapter art-directed Stories experience using the user's own album covers,
// distinct per-slide moods, choreographed reveal animations, dedicated Achievements story, Feed card & Story PNG.
import { esc, safeUrl, cssUrl, avatarInner } from './dom.js';
import { ICONS } from './icons.js';
import * as Storage from './storage.js';
import * as sb from './supabase.js';
import { globalAudio } from './audio.js';
import { animateSpring, reducedMotion, popIcon } from './motion.js';
import {
  getUserTitles,
  extractQuizRuns,
  extractSonglessRuns,
  titleIcon,
  ACHIEVEMENT_TITLES,
  getClosestAchievement,
  setTitlesEnabled
} from './titles.js';
import { openShareSheet } from './shareSheet.js';
import { publicOrigin } from './appPromo.js';
import { renderWrappedStory, downloadCanvas, storyFilename } from './storyImage.js';
import { showToast } from './profile.js';
import { getArtistImage } from './lastfm.js';

const DISMISS_KEY = 'rmsn_wrapped_dismissed_v1';
const SEEN_KEY = 'rmsn_wrapped_seen_v1';

const VOL_ON_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;
const VOL_OFF_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;

const PERIOD_LABELS = { year: 'neste ano', all: 'na rede', month: 'neste mês', '30d': 'nos últimos 30 dias' };

let cachedActiveEdition = undefined;

function readDismissed() {
  try { return JSON.parse(localStorage.getItem(DISMISS_KEY) || '{}'); } catch { return {}; }
}
function markDismissed(editionId) {
  const m = readDismissed();
  m[editionId] = true;
  try { localStorage.setItem(DISMISS_KEY, JSON.stringify(m)); } catch { /* ignore */ }
}
function readSeen() {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}'); } catch { return {}; }
}
function markSeen(editionId) {
  if (!editionId) return;
  const m = readSeen();
  if (m[editionId]) return;
  m[editionId] = true;
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(m)); } catch { /* ignore */ }
}

export function getWrappedMenuEntry() {
  if (!cachedActiveEdition || !cachedActiveEdition.is_active) return null;
  const id = cachedActiveEdition.id;
  return {
    edition: cachedActiveEdition,
    isNew: !readSeen()[id]
  };
}

export function wrappedNewTagHtml(entry) {
  return entry?.isNew ? '<span class="wrapped-new-tag">novo</span>' : '';
}

function inPeriod(iso, period, now = new Date()) {
  if (period === 'all' || !iso) return true;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return true;
  if (period === 'year') {
    return new Date(t).getFullYear() === now.getFullYear();
  }
  if (period === '30d') return (now.getTime() - t) <= 30 * 86400000;
  if (period === 'month') {
    const d = new Date(t);
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }
  return true;
}

function normKey(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function primaryArtistOf(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  return clean.split(/\s+(?:feat\.?|ft\.?)\s+/i)[0].trim() || clean;
}

function parseLyricSong(raw) {
  const s = String(raw || '').trim();
  if (!s) return { title: '', artist: '' };
  const parts = s.split(/\s+[—–-]\s+/);
  if (parts.length >= 2) {
    return { title: parts[0].trim(), artist: parts.slice(1).join(' - ').trim() };
  }
  return { title: s, artist: '' };
}

function validHttps(u) {
  return typeof u === 'string' && /^https:\/\//i.test(u.trim()) ? u.trim() : '';
}

function computePeakPeriod(posts) {
  const buckets = { night: 0, morning: 0, afternoon: 0, evening: 0 };
  let total = 0;
  for (const p of posts || []) {
    const t = Date.parse(p?.createdAtIso || '');
    if (!Number.isFinite(t)) continue;
    const h = new Date(t).getHours();
    total++;
    if (h < 6) buckets.night++;
    else if (h < 12) buckets.morning++;
    else if (h < 18) buckets.afternoon++;
    else buckets.evening++;
  }
  if (!total) return '';
  const best = Object.entries(buckets).sort((a, b) => b[1] - a[1])[0][0];
  return {
    night: 'coruja da madrugada',
    morning: 'manhã no play',
    afternoon: 'tarde musical',
    evening: 'noite no fone'
  }[best] || '';
}

/**
 * Pure computation of a user's Wrapped Sem Nome recap (exported for unit tests).
 * Guarantees topArtist, topArtistCount, topSong, topArtistArt, and favoriteCovers stay accurate & matched.
 */
export function computeUserWrappedStats({ user, edition, posts = [], rankings = [], challenge30 = {}, quizStats = {}, songlessStats = {}, followers = [], following = [], otherUsers = [], affinityWith = () => null, messagesWith = () => [], titlesInfo = null, now = new Date() }) {
  const period = edition?.period || 'year';
  const myPostsAll = posts.filter(p => p.authorId === user.id);
  const periodPosts = myPostsAll.filter(p => inPeriod(p.createdAtIso, period, now));
  const usedPosts = periodPosts.length ? periodPosts : myPostsAll;

  let likesReceived = 0;
  let commentsReceived = 0;
  let songsPostedCount = 0;
  let lyricsPostedCount = 0;
  let topPost = null;
  let topPostLikes = -1;

  const postArtists = new Map(); // key -> { display, count, art }
  const allArtists = new Map();  // key -> { display, count, art }
  const songFreq = new Map();    // key -> { count, postCount, song, artistKey }

  // Buckets for favorite album covers (ordered by love/preference so backdrops look like the user's record shelf)
  const ratedCovers = [];  // { url, rating }
  const postCovers = [];
  const wallCovers = [];
  const ch30Covers = [];

  const bumpMap = (map, rawArtist, artUrl = '') => {
    const display = primaryArtistOf(rawArtist);
    const key = normKey(display);
    if (!key || key === 'aleatorio') return '';
    const prev = map.get(key) || { display, count: 0, art: '' };
    prev.count += 1;
    const cleanArt = validHttps(artUrl);
    if (cleanArt && !prev.art) prev.art = cleanArt;
    map.set(key, prev);
    return key;
  };

  const bumpSong = (songObj, fromPost = true) => {
    const title = String(songObj?.title || '').trim();
    const artist = primaryArtistOf(songObj?.artist || '');
    if (!title) return;
    const sk = `${normKey(title)}||${normKey(artist)}`;
    const prev = songFreq.get(sk) || {
      count: 0,
      postCount: 0,
      artistKey: normKey(artist),
      song: { title, artist, artwork: '', previewUrl: '' }
    };
    prev.count += 1;
    if (fromPost) prev.postCount += 1;
    const art = validHttps(songObj?.artwork || '');
    const preview = validHttps(songObj?.previewUrl || '');
    if (art && !prev.song.artwork) prev.song.artwork = art;
    if (preview && !prev.song.previewUrl) prev.song.previewUrl = preview;
    if (artist && !prev.song.artist) prev.song.artist = artist;
    songFreq.set(sk, prev);
  };

  for (const p of usedPosts) {
    const lk = Array.isArray(p.likes) ? p.likes.length : 0;
    const cm = Array.isArray(p.comments) ? p.comments.length : 0;
    likesReceived += lk;
    commentsReceived += cm;
    if (lk > topPostLikes && (p.text || p.song?.title || p.lyrics)) {
      topPostLikes = lk;
      topPost = {
        text: (p.text || p.lyrics || p.song?.title || '').slice(0, 120),
        likes: lk,
        songTitle: p.song?.title || ''
      };
    }

    let postHadMusic = false;
    if (p.song && (p.song.title || p.song.artist)) {
      postHadMusic = true;
      bumpMap(postArtists, p.song.artist, p.song.artwork);
      bumpMap(allArtists, p.song.artist, p.song.artwork);
      bumpSong(p.song, true);
      if (validHttps(p.song.artwork)) postCovers.push(validHttps(p.song.artwork));
    }

    if (typeof p.lyrics === 'string' && p.lyrics.trim()) {
      lyricsPostedCount++;
      if (p.lyricsSong) {
        const parsed = parseLyricSong(p.lyricsSong);
        if (!postHadMusic) postHadMusic = true;
        if (parsed.artist) {
          bumpMap(postArtists, parsed.artist, p.lyricsArt);
          bumpMap(allArtists, parsed.artist, p.lyricsArt);
        }
        if (parsed.title) {
          bumpSong({ title: parsed.title, artist: parsed.artist, artwork: p.lyricsArt || '' }, true);
        }
        if (validHttps(p.lyricsArt)) postCovers.push(validHttps(p.lyricsArt));
      }
    }

    if (postHadMusic) songsPostedCount++;

    if (p.ranking?.subject) {
      const rArt = p.ranking.mode === 'artist' ? p.ranking.subject.title : p.ranking.subject.artist;
      const rCover = p.ranking.subject.artwork || p.ranking.subject.cover || p.ranking.items?.[0]?.artwork || p.ranking.items?.[0]?.cover || '';
      if (rArt) {
        bumpMap(postArtists, rArt, rCover);
        bumpMap(allArtists, rArt, rCover);
      }
      if (validHttps(rCover)) postCovers.push(validHttps(rCover));
    }
    if (p.speedQuiz?.theme) {
      bumpMap(postArtists, p.speedQuiz.theme, p.speedQuiz.artistPhoto);
      bumpMap(allArtists, p.speedQuiz.theme, p.speedQuiz.artistPhoto);
    }
    if (p.songless?.artist && normKey(p.songless.artist) !== 'aleatorio') {
      bumpMap(postArtists, p.songless.artist, p.songless.artistPhoto);
      bumpMap(allArtists, p.songless.artist, p.songless.artistPhoto);
    }
  }

  Object.values(challenge30 || {}).forEach(s => {
    if (!s) return;
    const ak = bumpMap(allArtists, s.artist, s.artwork);
    if (ak && postArtists.has(ak) && !postArtists.get(ak).art && validHttps(s.artwork)) {
      postArtists.get(ak).art = validHttps(s.artwork);
    }
    bumpSong(s, false);
    if (validHttps(s.artwork)) ch30Covers.push(validHttps(s.artwork));
  });

  if (Array.isArray(user.vinylWall)) {
    user.vinylWall.forEach(b => {
      if (b?.type === 'music' && b.track) {
        const ak = bumpMap(allArtists, b.track.artist, b.track.artwork);
        if (ak && postArtists.has(ak) && !postArtists.get(ak).art && validHttps(b.track.artwork)) {
          postArtists.get(ak).art = validHttps(b.track.artwork);
        }
        bumpSong(b.track, false);
        if (validHttps(b.track.artwork)) wallCovers.push(validHttps(b.track.artwork));
      } else if (b?.type === 'artist' && b.artist?.name) {
        const ak = bumpMap(allArtists, b.artist.name, b.artist.image);
        if (ak && postArtists.has(ak) && !postArtists.get(ak).art && validHttps(b.artist.image)) {
          postArtists.get(ak).art = validHttps(b.artist.image);
        }
        if (validHttps(b.artist.image)) wallCovers.push(validHttps(b.artist.image));
      } else if (b?.type === 'album' && b.album?.artist) {
        const ak = bumpMap(allArtists, b.album.artist, b.album.artwork);
        if (ak && postArtists.has(ak) && !postArtists.get(ak).art && validHttps(b.album.artwork)) {
          postArtists.get(ak).art = validHttps(b.album.artwork);
        }
        if (validHttps(b.album.artwork)) wallCovers.push(validHttps(b.album.artwork));
      }
    });
  }

  // Also gather album/track covers from profile showcase & top tracks
  if (Array.isArray(user.songShowcase)) {
    user.songShowcase.forEach(t => {
      if (validHttps(t?.artwork)) wallCovers.push(validHttps(t.artwork));
    });
  }
  if (Array.isArray(user.topTracksMonth)) {
    user.topTracksMonth.forEach(t => {
      if (validHttps(t?.artwork)) wallCovers.push(validHttps(t.artwork));
    });
  }

  let ratingSum = 0;
  let ratingCount = 0;
  let topRated = null;
  const ratingHistogram = [0, 0, 0, 0, 0]; // buckets for 1★..5★

  const addRating = (rv, title, artist, cover) => {
    const val = Number(rv) || 0;
    if (val <= 0) return;
    ratingSum += val;
    ratingCount++;
    const bucket = Math.max(0, Math.min(4, Math.ceil(val) - 1));
    ratingHistogram[bucket]++;
    const cleanCover = validHttps(cover);
    if (cleanCover && val >= 4) ratedCovers.push({ url: cleanCover, rating: val });
    if (!topRated || val > topRated.rating || (val === topRated.rating && cleanCover && !topRated.cover)) {
      topRated = {
        title: String(title || '').trim(),
        artist: String(artist || '').trim(),
        rating: val,
        cover: cleanCover
      };
    }
  };

  // Include star ratings given directly on posts (reviews)
  for (const p of usedPosts) {
    if (Number(p.rating) > 0) {
      addRating(
        p.rating,
        p.song?.title || p.text?.slice(0, 60) || 'avaliação',
        p.song?.artist || '',
        p.song?.artwork || ''
      );
    }
  }

  for (const r of rankings || []) {
    const rArtist = r?.subject?.artist || (r?.mode === 'artist' ? r?.subject?.title : '');
    const rCover = r?.subject?.artwork || r?.subject?.cover || r?.items?.[0]?.artwork || r?.items?.[0]?.cover || '';
    if (rArtist) {
      const ak = bumpMap(allArtists, rArtist, rCover);
      if (ak && postArtists.has(ak) && !postArtists.get(ak).art && validHttps(rCover)) {
        postArtists.get(ak).art = validHttps(rCover);
      }
    }
    if (validHttps(rCover)) ratedCovers.push({ url: validHttps(rCover), rating: 4.5 });
    for (const it of r?.items || []) {
      addRating(
        it?.rating,
        it?.title || r?.subject?.title || '',
        rArtist,
        it?.artwork || it?.cover || rCover
      );
    }
  }

  const pickTopArtist = (map) => {
    let best = null;
    let bestKey = '';
    for (const [k, entry] of map.entries()) {
      if (!best || entry.count > best.count || (entry.count === best.count && entry.art && !best.art)) {
        best = entry;
        bestKey = k;
      }
    }
    return best ? { key: bestKey, ...best } : null;
  };

  const postedTop = pickTopArtist(postArtists);
  const overallTop = pickTopArtist(allArtists);
  const chosenArtist = postedTop || overallTop;

  let topArtist = chosenArtist?.display || '';
  let topArtistCount = chosenArtist?.count || 0;
  const topArtistFromPosts = Boolean(postedTop);
  const topArtistKey = chosenArtist?.key || '';

  if (!topArtist && Array.isArray(user.topArtistsMonth) && user.topArtistsMonth[0]?.name) {
    topArtist = user.topArtistsMonth[0].name;
  }

  const allSongs = [...songFreq.values()];
  const rankSong = (a, b) =>
    (b.postCount - a.postCount)
    || (b.count - a.count)
    || ((b.song.artwork ? 1 : 0) - (a.song.artwork ? 1 : 0))
    || ((b.song.previewUrl ? 1 : 0) - (a.song.previewUrl ? 1 : 0));

  const songsOfTopArtist = topArtistKey ? allSongs.filter(s => s.artistKey === topArtistKey).sort(rankSong) : [];
  const songsRankedAll = [...allSongs].sort(rankSong);
  const topSongEntry = songsOfTopArtist[0] || songsRankedAll[0] || null;
  const topSong = topSongEntry ? { ...topSongEntry.song, count: topSongEntry.count } : null;

  const topArtistArt = validHttps(
    chosenArtist?.art
    || songsOfTopArtist.find(s => s.song.artwork)?.song.artwork
    || (topArtistKey && allArtists.get(topArtistKey)?.art)
    || (!topArtistKey ? topSong?.artwork : '')
  );

  // Build deduplicated favoriteCovers interleaving albums posted AND albums on profile (up to 16 unique covers)
  const seenCovers = new Set();
  const favoriteCovers = [];
  const addCover = (u) => {
    const clean = validHttps(u);
    if (!clean || seenCovers.has(clean) || favoriteCovers.length >= 16) return;
    seenCovers.add(clean);
    favoriteCovers.push(clean);
  };
  addCover(topArtistArt);
  const maxInterleave = Math.max(postCovers.length, wallCovers.length);
  for (let i = 0; i < maxInterleave; i++) {
    if (postCovers[i]) addCover(postCovers[i]);
    if (wallCovers[i]) addCover(wallCovers[i]);
  }
  const sortedRatedUrls = [...ratedCovers].sort((a, b) => b.rating - a.rating).map(x => x.url);
  sortedRatedUrls.forEach(addCover);
  ch30Covers.forEach(addCover);

  const ratedAlbumCovers = [...new Set(sortedRatedUrls.filter(Boolean))].slice(0, 10);

  const bgPreviewSong = songsOfTopArtist.find(s => s.song.previewUrl)?.song
    || songsRankedAll.find(s => s.song.previewUrl)?.song
    || topSong;

  const avgStars = ratingCount > 0 ? (ratingSum / ratingCount).toFixed(1) : null;
  const criticStyle = !avgStars ? ''
    : Number(avgStars) < 3.0 ? 'crítico sem filtro'
    : Number(avgStars) < 3.8 ? 'olhar exigente'
    : Number(avgStars) < 4.4 ? 'equilibrado'
    : 'coração generoso';

  const ch30Keys = Object.keys(challenge30 || {});
  const ch30Count = ch30Keys.length;
  // Exact 30-day presence map (1..30) for visual streak grid
  const ch30Set = new Set(ch30Keys.map(k => Number(k)).filter(n => n >= 1 && n <= 30));
  const challenge30Days = Array.from({ length: 30 }, (_, i) => (ch30Set.size ? ch30Set.has(i + 1) : i < ch30Count));

  const quizData = extractQuizRuns(quizStats, myPostsAll);
  const bestQuiz = quizData.fastestPerfect || quizData.bestOverall;
  const quizBestLabel = bestQuiz ? `${bestQuiz.score}/${bestQuiz.total || 10} em ${(bestQuiz.timeMs / 1000).toFixed(1)}s` : '';
  const quizBestRecord = bestQuiz ? {
    score: bestQuiz.score,
    total: bestQuiz.total || 10,
    timeMs: bestQuiz.timeMs,
    timeSec: (bestQuiz.timeMs / 1000).toFixed(1),
    artist: bestQuiz.artist || ''
  } : null;

  const slData = extractSonglessRuns(songlessStats, myPostsAll);
  const bestSl = slData.best;
  const songlessBestLabel = bestSl ? `${bestSl.score}/${bestSl.total || 5} · ${bestSl.points || 0} pts` : '';
  const songlessBestRecord = bestSl ? {
    points: bestSl.points || 0,
    score: bestSl.score || 0,
    total: bestSl.total || 5,
    artist: bestSl.artist || ''
  } : null;

  const challengesTotal = ch30Count + quizData.gamesPlayed + slData.gamesPlayed;

  let topMatch = null;
  const interactionsByUser = new Map(); // uid -> { likes, comments, reposts, messages }
  const ensureInt = (uid) => {
    if (!uid || uid === user.id || /^user_me$/.test(uid)) return null;
    if (!interactionsByUser.has(uid)) interactionsByUser.set(uid, { likes: 0, comments: 0, reposts: 0, messages: 0 });
    return interactionsByUser.get(uid);
  };

  // Count mutual likes, comments, and reposts across all posts
  for (const p of posts || []) {
    if (!p?.authorId) continue;
    const isMine = p.authorId === user.id;
    const likes = Array.isArray(p.likes) ? p.likes : [];
    const reposts = Array.isArray(p.reposts) ? p.reposts : [];
    const comments = Array.isArray(p.comments) ? p.comments : [];

    if (isMine) {
      likes.forEach(uid => { const e = ensureInt(uid); if (e) e.likes++; });
      reposts.forEach(uid => { const e = ensureInt(uid); if (e) e.reposts++; });
      comments.forEach(c => { const e = ensureInt(c?.userId || c?.authorId); if (e) e.comments++; });
    } else {
      const e = ensureInt(p.authorId);
      if (e) {
        if (likes.includes(user.id)) e.likes++;
        if (reposts.includes(user.id)) e.reposts++;
        comments.forEach(c => { if ((c?.userId || c?.authorId) === user.id) e.comments++; });
      }
    }
  }

  const userById = new Map();
  for (const o of otherUsers || []) {
    if (!o || o.id === user.id || /^user_me$/.test(o.id)) continue;
    userById.set(o.id, o);
    const aff = affinityWith(o.id);
    if (aff?.hasEnoughData && (!topMatch || aff.percentage > topMatch.percentage)) {
      topMatch = { id: o.id, name: o.name, handle: o.handle || '', avatar: o.avatar, percentage: aff.percentage, sharedArtists: aff.sharedArtists || [] };
    }
    const msgs = messagesWith(o.id);
    if (Array.isArray(msgs) && msgs.length) {
      const e = ensureInt(o.id);
      if (e) e.messages += msgs.length;
    }
  }

  let topInteraction = null;
  for (const [uid, c] of interactionsByUser.entries()) {
    const o = userById.get(uid);
    if (!o) continue;
    const total = c.likes + c.comments + c.reposts + c.messages;
    if (total <= 0) continue;
    if (!topInteraction || total > topInteraction.total) {
      topInteraction = {
        id: o.id,
        name: o.name,
        handle: o.handle || '',
        avatar: o.avatar,
        total,
        likes: c.likes,
        comments: c.comments,
        reposts: c.reposts,
        messages: c.messages,
      };
    }
  }

  let persona = 'ouvinte da rede';
  if (ratingCount >= 20 && avgStars && Number(avgStars) < 3.2) persona = 'crítico sem filtro';
  else if (lyricsPostedCount >= 5) persona = 'poeta do feed';
  else if (quizData.gamesPlayed + slData.gamesPlayed >= 10) persona = 'viciado em desafios';
  else if (topArtist && topArtistCount >= 3 && songsPostedCount > 0 && (topArtistCount / songsPostedCount) >= 0.45) persona = `fã fiel de ${topArtist.toLowerCase()}`;
  else if (songsPostedCount >= 8) persona = 'garimpeiro musical';
  else if (usedPosts.length >= 10) persona = 'morador do feed';

  const peakPeriod = computePeakPeriod(usedPosts);

  const crowns = titlesInfo?.crowns || [];
  const achievements = titlesInfo?.achievements || [];
  const earnedIds = new Set([...crowns, ...achievements].map(t => t.id));
  const closestAchievement = getClosestAchievement(titlesInfo?.metrics, earnedIds);

  return {
    editionId: edition?.id || String(now.getFullYear()),
    title: edition?.title || `wrapped sem nome · ${now.getFullYear()}`,
    subtitle: edition?.subtitle || 'tudo o que você ouviu e viveu neste ano',
    periodLabel: PERIOD_LABELS[period] || 'neste ano',
    user: { id: user.id, name: user.name, handle: user.handle || '', avatar: user.avatar },
    postsCount: usedPosts.length,
    songsPostedCount,
    lyricsPostedCount,
    likesReceived,
    commentsReceived,
    topPost,
    topArtist,
    topArtistCount,
    topArtistFromPosts,
    topArtistArt,
    favoriteCovers,
    ratedAlbumCovers,
    topSong,
    bgPreviewSong,
    avgStars,
    criticStyle,
    ratingHistogram,
    topRated,
    rankingsCount: (rankings || []).length,
    ratedItemsCount: ratingCount,
    challenge30Count: ch30Count,
    challenge30Days,
    quizGamesCount: quizData.gamesPlayed,
    songlessGamesCount: slData.gamesPlayed,
    challengesTotal,
    quizBestLabel,
    quizBestRecord,
    songlessBestLabel,
    songlessBestRecord,
    followersCount: (followers || []).length,
    followingCount: (following || []).length,
    topMatch,
    topInteraction,
    persona,
    peakPeriod,
    crowns,
    achievements,
    totalAchievementsCount: ACHIEVEMENT_TITLES.length,
    closestAchievement,
    titleLabels: [...crowns, ...achievements].map(t => t.label),
  };
}

function buildLiveWrappedData(edition) {
  const user = Storage.getActiveUser();
  if (!user) return null;
  return computeUserWrappedStats({
    user,
    edition,
    posts: Storage.getFeedPosts('all'),
    rankings: Storage.getUserRankings(user.id),
    challenge30: Storage.getChallengeAnswers('classic_30', user.id),
    quizStats: Storage.getSpeedQuizStats(user.id),
    songlessStats: Storage.getSonglessStats(user.id),
    followers: Storage.getFollowers(user.id),
    following: Storage.getFollowing(user.id),
    otherUsers: Storage.getAllUsers(),
    affinityWith: (otherId) => Storage.calculateMusicalAffinity(user.id, otherId),
    messagesWith: (otherId) => Storage.getChatMessages(user.id, otherId),
    titlesInfo: getUserTitles(user.id),
  });
}

// ──────────────────────────────────────────
// TOP-OF-FEED ANNOUNCEMENT BANNER
// ──────────────────────────────────────────

export async function getActiveWrappedEdition(force = false) {
  if (!force && cachedActiveEdition !== undefined) {
    setTitlesEnabled(Boolean(cachedActiveEdition?.is_active));
    return cachedActiveEdition;
  }
  if (!sb.isSupabaseConfigured()) {
    cachedActiveEdition = null;
    if (setTitlesEnabled(false)) window._refreshTitlesUI?.();
    return null;
  }
  cachedActiveEdition = (await sb.fetchActiveWrappedEdition()) || null;
  const changed = setTitlesEnabled(Boolean(cachedActiveEdition?.is_active));
  if (changed) window._refreshTitlesUI?.();
  return cachedActiveEdition;
}

export async function mountWrappedBanner(host, { force = false } = {}) {
  if (!host) return;
  const ed = await getActiveWrappedEdition(force);
  if (!host.isConnected) return;
  if (!ed || !ed.is_active) {
    host.innerHTML = '';
    host.hidden = true;
    return;
  }
  const dismissed = readDismissed()[ed.id];
  if (dismissed) {
    host.innerHTML = '';
    host.hidden = true;
    return;
  }

  host.hidden = false;
  host.innerHTML = `
    <div class="wrapped-banner" role="region" aria-label="Wrapped Sem Nome disponível">
      <button type="button" class="wrapped-banner-main" data-wb-open>
        <span class="wrapped-banner-ico" aria-hidden="true">${ICONS.wrapped}</span>
        <span class="wrapped-banner-copy">
          <span class="wrapped-banner-kicker">chegou agora</span>
          <strong>${esc(ed.title || 'wrapped sem nome')}</strong>
          <span class="wrapped-banner-sub">${esc(ed.subtitle || 'seu resumo musical do ano')}</span>
        </span>
        <span class="wrapped-banner-cta">abrir</span>
      </button>
      <button type="button" class="wrapped-banner-close" data-wb-dismiss aria-label="Fechar aviso">${ICONS.close}</button>
    </div>`;

  const bannerEl = host.querySelector('.wrapped-banner');
  if (bannerEl && !reducedMotion()) {
    animateSpring(bannerEl, [{ opacity: 0, transform: 'translate3d(0, -8px, 0)' }, { opacity: 1, transform: 'none' }], 'snappy');
  }

  host.onclick = (e) => {
    const t = e.target.closest('[data-wb-open], [data-wb-dismiss]');
    if (!t) return;
    if (t.hasAttribute('data-wb-dismiss')) {
      markDismissed(ed.id);
      host.innerHTML = '';
      host.hidden = true;
      return;
    }
    if (t.hasAttribute('data-wb-open')) {
      openWrappedStories(ed);
    }
  };
}

export async function refreshWrappedBanner(force = true) {
  const host = document.getElementById('wrapped-banner-host');
  if (host) {
    await mountWrappedBanner(host, { force });
  } else {
    await getActiveWrappedEdition(force);
  }
}

// ──────────────────────────────────────────
// FULLSCREEN 8-CHAPTER STORIES EXPERIENCE (LIVING GPU BACKDROPS)
// ──────────────────────────────────────────

/** Slide 0: 3-column infinite moving marquee of the user's posted & profile albums */
function albumMarqueeBackdropHtml(covers) {
  if (!covers.length) return `<div class="ws-bg-mesh is-intro"></div>`;
  const makeCol = (offset, dirClass) => {
    const base = [];
    for (let i = 0; i < 6; i++) base.push(covers[(i + offset) % covers.length]);
    const doubled = [...base, ...base];
    return `
      <div class="ws-mq-col ${dirClass}">
        <div class="ws-mq-track">
          ${doubled.map(u => `<img src="${safeUrl(u)}" alt="" loading="eager" decoding="async">`).join('')}
        </div>
      </div>`;
  };
  return `
    <div class="ws-bg-marquee" aria-hidden="true">
      ${makeCol(0, 'is-up')}
      ${makeCol(2, 'is-down')}
      ${makeCol(4, 'is-up-slow')}
    </div>
    <div class="ws-bg-scrim is-intro"></div>`;
}

/** Slide 1: Subtle breathing equalizer bars + drifting watermark */
function eqBackdropHtml(coverUrl, count) {
  const clean = safeUrl(coverUrl || '');
  const heights = [38, 66, 48, 82, 54, 92, 44, 74, 60, 86, 42, 70, 56, 88, 46, 62];
  return `
    ${clean ? `<img class="ws-bg-bleed is-feed is-kenburns" src="${clean}" alt="" aria-hidden="true">` : ''}
    <div class="ws-bg-eq" aria-hidden="true">
      ${heights.map((h, i) => `<i style="--eq-h:${h}%;--eq-d:${(i * 0.17).toFixed(2)}s;--eq-dur:${(2.4 + (i % 4) * 0.45).toFixed(2)}s"></i>`).join('')}
    </div>
    <div class="ws-bg-watermark" aria-hidden="true">${count}</div>
    <div class="ws-bg-scrim is-feed"></div>`;
}

function bleedBackdropHtml(coverUrl, variant = 'sound') {
  const clean = safeUrl(coverUrl || '');
  if (!clean) return `<div class="ws-bg-mesh is-${variant}"></div>`;
  return `
    <img class="ws-bg-bleed is-${variant} is-kenburns" src="${clean}" alt="" aria-hidden="true">
    <div class="ws-bg-scrim is-${variant}"></div>`;
}

/** Slide 4: Blurred top-rated cover + slow horizontal scrolling strip of rated albums */
function ratingsBackdropHtml(coverUrl, stripCovers) {
  const clean = safeUrl(coverUrl || '');
  const list = stripCovers && stripCovers.length ? stripCovers : [];
  const stripHtml = list.length ? (() => {
    const base = [];
    for (let i = 0; i < 6; i++) base.push(list[i % list.length]);
    const doubled = [...base, ...base];
    return `
      <div class="ws-bg-hstrip" aria-hidden="true">
        <div class="ws-bg-hstrip-track">
          ${doubled.map(u => `<img src="${safeUrl(u)}" alt="" loading="eager" decoding="async">`).join('')}
        </div>
      </div>`;
  })() : '';
  return `
    ${clean ? `<img class="ws-bg-bleed is-ratings is-kenburns" src="${clean}" alt="" aria-hidden="true">` : `<div class="ws-bg-mesh is-ratings"></div>`}
    ${stripHtml}
    <div class="ws-bg-scrim is-ratings"></div>`;
}

function formatInteractionDetail(inter) {
  if (!inter) return '';
  const bits = [];
  if (inter.messages > 0) bits.push(`${inter.messages} ${inter.messages === 1 ? 'mensagem' : 'mensagens'}`);
  if (inter.likes > 0) bits.push(`${inter.likes} ${inter.likes === 1 ? 'curtida' : 'curtidas'}`);
  if (inter.comments > 0) bits.push(`${inter.comments} ${inter.comments === 1 ? 'comentário' : 'comentários'}`);
  if (inter.reposts > 0) bits.push(`${inter.reposts} ${inter.reposts === 1 ? 'repost' : 'reposts'}`);
  return bits.slice(0, 3).join(' · ');
}

export function openWrappedStories(edition = null) {
  const yr = new Date().getFullYear();
  const activeEd = edition || cachedActiveEdition || {
    id: String(yr),
    title: `wrapped sem nome · ${yr}`,
    subtitle: 'tudo o que você ouviu e viveu neste ano',
    period: 'year'
  };
  const data = buildLiveWrappedData(activeEd);
  if (!data) return;
  markSeen(activeEd.id);

  document.getElementById('rm-wrapped-stories')?.remove();

  globalAudio.pause?.();
  let bgAudio = null;
  let muted = false;
  if (data.bgPreviewSong?.previewUrl) {
    bgAudio = new Audio(data.bgPreviewSong.previewUrl);
    bgAudio.loop = true;
    bgAudio.volume = 0.26;
    bgAudio.play().catch(() => {});
  }

  const firstName = (data.user.name || 'você').split(' ')[0].toLowerCase();

  const buildSlides = () => {
    const art = safeUrl(data.topArtistArt || '');
    const covers = data.favoriteCovers || [];
    const secondCover = covers.find(c => c !== art) || covers[0] || art;

    const artistCountLine = data.topArtist && data.topArtistCount > 0
      ? (data.topArtistFromPosts
        ? `apareceu ${data.topArtistCount} ${data.topArtistCount === 1 ? 'vez' : 'vezes'} nos seus posts`
        : `${data.topArtistCount} ${data.topArtistCount === 1 ? 'registro' : 'registros'} no seu perfil`)
      : 'continue postando músicas para mapear seu top 1';

    return [
      // 0: INTRO — Seamless 3-column moving marquee of albums posted & on profile
      {
        mood: 'intro',
        backdrop: albumMarqueeBackdropHtml(covers),
        html: `
          <div class="ws-slide ws-layout-cover">
            <span class="ws-eyebrow" data-reveal="wipe">${esc(data.title)}</span>
            <h2 class="ws-display ws-mask-wrap" data-reveal="mask"><span>oi,<br>${esc(firstName)}.</span></h2>
            <p class="ws-lead" data-reveal="up">
              seu ano na rede: <strong>${esc(data.persona)}</strong>${data.peakPeriod ? ` · ${esc(data.peakPeriod)}` : ''}.
            </p>
            ${data.bgPreviewSong?.title ? `
              <div class="ws-track-note" data-reveal="up">
                ${ICONS.music}
                <span>${esc(data.bgPreviewSong.title)}${data.bgPreviewSong.artist ? ` · ${esc(data.bgPreviewSong.artist)}` : ''}</span>
              </div>` : ''}
            <span class="ws-tap-hint" data-reveal="up">toque para avançar</span>
          </div>`
      },

      // 1: FEED & MÚSICAS — Deep warm plum + breathing equalizer bars + watermark + live count-up
      {
        mood: 'feed',
        backdrop: eqBackdropHtml(secondCover, data.postsCount),
        html: `
          <div class="ws-slide ws-layout-ledger">
            <div class="ws-ledger-top">
              <span class="ws-eyebrow" data-reveal="wipe">posts & músicas</span>
              <div class="ws-giant" data-count-to="${data.postsCount}" data-reveal="pop">${data.postsCount}</div>
              <p class="ws-lead" data-reveal="up"><strong>${data.postsCount === 1 ? 'post publicado' : 'posts publicados'}</strong> ${esc(data.periodLabel)}.</p>
            </div>
            <div class="ws-ledger-rows">
              <div class="ws-ledger-row" data-reveal="up">
                <span>músicas postadas</span>
                <strong data-count-to="${data.songsPostedCount}">${data.songsPostedCount}</strong>
              </div>
              <div class="ws-ledger-row" data-reveal="up">
                <span>curtidas recebidas</span>
                <strong data-count-to="${data.likesReceived}">${data.likesReceived}</strong>
              </div>
              ${data.lyricsPostedCount > 0 ? `
                <div class="ws-ledger-row" data-reveal="up">
                  <span>trechos de letras</span>
                  <strong data-count-to="${data.lyricsPostedCount}">${data.lyricsPostedCount}</strong>
                </div>` : ''}
            </div>
            ${data.topPost ? `<blockquote class="ws-pullquote" data-reveal="up">“${esc(data.topPost.text)}”</blockquote>` : ''}
          </div>`
      },

      // 2: ARTISTA MAIS POSTADO — Ken Burns full-bleed album backdrop + Spinning Vinyl sliding out of sleeve!
      {
        mood: 'sound',
        backdrop: bleedBackdropHtml(art || secondCover, 'sound'),
        html: `
          <div class="ws-slide ws-layout-vinyl">
            <span class="ws-eyebrow" data-reveal="wipe">${data.topArtistFromPosts ? 'artista mais postado' : 'artista destaque'}</span>
            <div class="ws-vinyl-stage" data-reveal="pop">
              <div class="ws-vinyl-disc" data-vinyl-disc aria-hidden="true">
                <div class="ws-vinyl-spin">
                  <span class="ws-vinyl-label" ${art ? `style="background-image:${cssUrl(art)}"` : ''}></span>
                </div>
              </div>
              ${art
                ? `<img class="ws-vinyl-sleeve" src="${art}" alt="${esc(data.topArtist || '')}">`
                : `<div class="ws-vinyl-sleeve ws-cover-empty">${ICONS.disc}</div>`}
            </div>
            <h3 class="ws-artist-hero" data-reveal="wipe">${esc(data.topArtist || 'gosto eclético')}</h3>
            <p class="ws-lead" data-reveal="up">${esc(artistCountLine)}${data.topSong?.title ? ` · destaque: <strong>${esc(data.topSong.title)}</strong>` : ''}.</p>
          </div>`
      },

      // 3: DESAFIOS & JOGOS — PlayStation/Duolingo visual Bento (30-day dot grid + Quiz & Songless spotlight cards!)
      {
        mood: 'games',
        backdrop: `
          <div class="ws-bg-arcade-grid" aria-hidden="true"></div>
          <div class="ws-bg-scrim is-games"></div>`,
        html: `
          <div class="ws-slide ws-layout-bento">
            <div class="ws-bento-head">
              <span class="ws-eyebrow" data-reveal="wipe">desafios & jogos</span>
              <div class="ws-bento-total" data-reveal="up">
                <strong data-count-to="${data.challengesTotal}">${data.challengesTotal}</strong>
                <span>${data.challengesTotal === 1 ? 'jogada no total' : 'jogadas no total'}</span>
              </div>
            </div>

            <div class="ws-bento-card is-30days" data-reveal="pop">
              <div class="ws-bc-top">
                <span class="ws-bc-label">${ICONS.fire} 30 dias</span>
                <strong class="ws-bc-big">${data.challenge30Count}<span>/30</span></strong>
              </div>
              <div class="ws-dot-grid" aria-label="${data.challenge30Count} de 30 dias completos">
                ${(data.challenge30Days || []).map((filled, i) => `
                  <i class="ws-day-dot${filled ? ' is-on' : ''}" data-dot-idx="${i}"></i>`).join('')}
              </div>
            </div>

            <div class="ws-bento-pair">
              <div class="ws-bento-card is-quiz" data-reveal="pop">
                <span class="ws-bc-label is-amber">${titleIcon('bolt')} relâmpago</span>
                ${data.quizBestRecord ? `
                  <div class="ws-bc-hero">${esc(data.quizBestRecord.timeSec)}<span>s</span></div>
                  <div class="ws-bc-chips">
                    <span class="ws-bc-pill is-amber">${data.quizBestRecord.score}/${data.quizBestRecord.total}</span>
                    ${data.quizBestRecord.artist ? `<span class="ws-bc-sub">${esc(data.quizBestRecord.artist)}</span>` : ''}
                  </div>` : `
                  <div class="ws-bc-hero is-empty">—</div>
                  <span class="ws-bc-sub">ainda sem tempo</span>`}
              </div>

              <div class="ws-bento-card is-songless" data-reveal="pop">
                <span class="ws-bc-label is-emerald">${ICONS.headphones} songless</span>
                ${data.songlessBestRecord ? `
                  <div class="ws-bc-hero" data-count-to="${data.songlessBestRecord.points}">${data.songlessBestRecord.points}</div>
                  <div class="ws-sl-bars" aria-hidden="true">
                    ${Array.from({ length: Math.min(5, data.songlessBestRecord.total || 5) }, (_, i) =>
                      `<i class="${i < data.songlessBestRecord.score ? 'is-hit' : ''}"></i>`).join('')}
                  </div>
                  <span class="ws-bc-sub">${esc(data.songlessBestRecord.artist || `${data.songlessBestRecord.score}/${data.songlessBestRecord.total} acertos`)}</span>` : `
                  <div class="ws-bc-hero is-empty">—</div>
                  <span class="ws-bc-sub">ainda sem pontos</span>`}
              </div>
            </div>
          </div>`
      },

      // 4: RANKINGS & CRÍTICA — Letterboxd Star Histogram + Highest Rating + scrolling rated-albums strip
      {
        mood: 'ratings',
        backdrop: ratingsBackdropHtml(data.topRated?.cover || secondCover || '', data.ratedAlbumCovers?.length ? data.ratedAlbumCovers : covers),
        html: (() => {
          if (!data.ratedItemsCount) {
            return `
              <div class="ws-slide ws-layout-ratings-empty">
                <span class="ws-eyebrow" data-reveal="wipe">seu lado crítico</span>
                <div class="ws-empty-stars" data-reveal="pop" aria-hidden="true">★ ★ ★ ★ ★</div>
                <h3 class="ws-display-sm" data-reveal="up">zero críticas.<br>só vibe.</h3>
                <p class="ws-lead" data-reveal="up">
                  você ainda não avaliou nenhum álbum ou faixa nos rankings — seus ouvidos ficaram no modo livre.
                </p>
                <p class="ws-footnote" data-reveal="up">
                  quando quiser, monte seu primeiro ranking por estrelas na aba de desafios.
                </p>
              </div>`;
          }
          const hist = data.ratingHistogram || [0, 0, 0, 0, 0];
          const maxH = Math.max(1, ...hist);
          const peakIdx = hist.reduce((best, v, i) => (v > hist[best] ? i : best), 4);
          return `
            <div class="ws-slide ws-layout-ratings">
              <span class="ws-eyebrow" data-reveal="wipe">seu lado crítico</span>
              <div class="ws-rate-hero" data-reveal="pop">
                <div class="ws-rate-avg">
                  <span class="ws-rate-star" aria-hidden="true">★</span>
                  <strong>${esc(data.avgStars)}</strong>
                </div>
                <div class="ws-rate-meta">
                  <strong>${data.ratedItemsCount} ${data.ratedItemsCount === 1 ? 'avaliação' : 'avaliações'}</strong>
                  <span>${data.rankingsCount} ${data.rankingsCount === 1 ? 'ranking' : 'rankings'}${data.criticStyle ? ` · ${esc(data.criticStyle)}` : ''}</span>
                </div>
              </div>

              <div class="ws-hist" role="img" aria-label="Distribuição de notas de 1 a 5 estrelas">
                ${hist.map((cnt, i) => {
                  const pct = Math.max(cnt > 0 ? 14 : 6, Math.round((cnt / maxH) * 100));
                  const isPeak = cnt > 0 && i === peakIdx;
                  return `
                    <div class="ws-hist-col${isPeak ? ' is-peak' : ''}">
                      <span class="ws-hist-val">${cnt || ''}</span>
                      <div class="ws-hist-bar-wrap">
                        <i class="ws-hist-bar" data-bar-pct="${pct}"></i>
                      </div>
                      <span class="ws-hist-lbl">${i + 1}★</span>
                    </div>`;
                }).join('')}
              </div>

              ${data.topRated?.title ? `
                <div class="ws-masterpiece" data-reveal="up">
                  ${data.topRated.cover ? `<img src="${safeUrl(data.topRated.cover)}" alt="">` : `<span class="ws-mp-empty">${ICONS.disc}</span>`}
                  <div class="ws-mp-info">
                    <small>avaliação mais alta</small>
                    <strong>${esc(data.topRated.title)}</strong>
                    ${data.topRated.artist ? `<span class="ws-mp-artist">${esc(data.topRated.artist)}</span>` : ''}
                    <span class="ws-mp-stars">${'★'.repeat(Math.round(data.topRated.rating))} <b>${data.topRated.rating.toFixed(1)}</b></span>
                  </div>
                </div>` : ''}
            </div>`;
        })()
      },

      // 5: CONEXÕES — Sintonia Musical + Pessoa com Quem Mais Interagiu!
      {
        mood: 'community',
        backdrop: `
          <div class="ws-bg-orbits" aria-hidden="true">
            <span class="ws-orbit is-a"></span>
            <span class="ws-orbit is-b"></span>
          </div>
          <div class="ws-bg-scrim is-community"></div>`,
        html: (() => {
          const sameDuo = data.topMatch && data.topInteraction && data.topMatch.id === data.topInteraction.id;
          if (data.topMatch && data.topInteraction) {
            return `
              <div class="ws-slide ws-layout-connections">
                <span class="ws-eyebrow" data-reveal="wipe">suas conexões</span>
                <div class="ws-conn-hero" data-reveal="pop">
                  <div class="ws-match-pair">
                    <span class="ws-av" data-reveal="from-left">${avatarInner(data.user.avatar, data.user.name)}</span>
                    <span class="ws-av is-second" data-reveal="from-right">${avatarInner(data.topMatch.avatar, data.topMatch.name)}</span>
                  </div>
                  <div class="ws-conn-pct" data-count-to="${data.topMatch.percentage}" data-count-suffix="%">${data.topMatch.percentage}%</div>
                  <div class="ws-conn-who">maior sintonia com <strong>${esc(data.topMatch.name)}</strong>${sameDuo ? ' <span class="ws-duo-tag">dupla inseparável</span>' : ''}</div>
                  ${data.topMatch.sharedArtists.length ? `<div class="ws-conn-sub">em comum: ${esc(data.topMatch.sharedArtists.slice(0, 3).join(', '))}</div>` : ''}
                </div>

                <div class="ws-inter-card" data-reveal="up">
                  <span class="ws-inter-av">${avatarInner(data.topInteraction.avatar, data.topInteraction.name)}</span>
                  <div class="ws-inter-info">
                    <small>quem você mais interagiu</small>
                    <strong>${esc(data.topInteraction.name)}</strong>
                    <span>${esc(formatInteractionDetail(data.topInteraction))}</span>
                  </div>
                  <div class="ws-inter-num">
                    <strong data-count-to="${data.topInteraction.total}">${data.topInteraction.total}</strong>
                    <small>vezes</small>
                  </div>
                </div>
              </div>`;
          }
          if (data.topInteraction) {
            return `
              <div class="ws-slide ws-layout-center">
                <span class="ws-eyebrow" data-reveal="wipe">quem você mais interagiu</span>
                <div class="ws-match-pair">
                  <span class="ws-av" data-reveal="from-left">${avatarInner(data.user.avatar, data.user.name)}</span>
                  <span class="ws-av is-second" data-reveal="from-right">${avatarInner(data.topInteraction.avatar, data.topInteraction.name)}</span>
                </div>
                <div class="ws-giant" data-count-to="${data.topInteraction.total}" data-reveal="pop">${data.topInteraction.total}</div>
                <p class="ws-lead" data-reveal="up">interações com <strong>${esc(data.topInteraction.name)}</strong></p>
                <p class="ws-footnote" data-reveal="up">${esc(formatInteractionDetail(data.topInteraction))}</p>
              </div>`;
          }
          if (data.topMatch) {
            return `
              <div class="ws-slide ws-layout-center">
                <span class="ws-eyebrow" data-reveal="wipe">maior sintonia musical</span>
                <div class="ws-match-pair">
                  <span class="ws-av" data-reveal="from-left">${avatarInner(data.user.avatar, data.user.name)}</span>
                  <span class="ws-av is-second" data-reveal="from-right">${avatarInner(data.topMatch.avatar, data.topMatch.name)}</span>
                </div>
                <div class="ws-giant" data-count-to="${data.topMatch.percentage}" data-count-suffix="%" data-reveal="pop">${data.topMatch.percentage}%</div>
                <p class="ws-lead" data-reveal="up">com <strong>${esc(data.topMatch.name)}</strong></p>
                ${data.topMatch.sharedArtists.length ? `<p class="ws-footnote" data-reveal="up">em comum: ${esc(data.topMatch.sharedArtists.slice(0, 3).join(', '))}</p>` : ''}
              </div>`;
          }
          return `
            <div class="ws-slide ws-layout-center">
              <span class="ws-eyebrow" data-reveal="wipe">sua comunidade</span>
              <div class="ws-giant" data-count-to="${data.followersCount}" data-reveal="pop">${data.followersCount}</div>
              <p class="ws-lead" data-reveal="up"><strong>${data.followersCount === 1 ? 'seguidor' : 'seguidores'}</strong> acompanhando o que você escuta.</p>
              <p class="ws-footnote" data-reveal="up">seguindo ${data.followingCount} ${data.followingCount === 1 ? 'pessoa' : 'pessoas'} na rede</p>
            </div>`;
        })()
      },

      // 6: DEDICATED ACHIEVEMENTS & TITLES STORY — Large, self-explanatory, prestigious Trophy Spotlight!
      {
        mood: 'trophies',
        backdrop: `
          <div class="ws-bg-trophies" aria-hidden="true"></div>
          <div class="ws-bg-scrim is-trophies"></div>`,
        html: (() => {
          const allEarned = [
            ...data.crowns.map(c => ({ ...c, isCrown: true })),
            ...data.achievements.map(a => ({ ...a, isCrown: false }))
          ];
          const heroBadge = allEarned[0] || null;
          const restBadges = allEarned.slice(1, 4);
          const extraCount = Math.max(0, allEarned.length - 4);
          const introLine = data.crowns.length && data.achievements.length
            ? 'coroas #1 são exclusivas de quem lidera a rede · conquistas ficam pra sempre no seu perfil.'
            : data.crowns.length
              ? 'coroas #1 aparecem ao lado do seu nome no feed enquanto você segurar o recorde.'
              : 'insígnias permanentes conquistadas pelo que você fez na rede.';

          return `
            <div class="ws-slide ws-layout-trophies">
              <div class="ws-trophy-head">
                <span class="ws-eyebrow" data-reveal="wipe">suas conquistas</span>
                <h3 class="ws-trophy-title" data-reveal="up">
                  ${allEarned.length
                    ? `${allEarned.length} ${allEarned.length === 1 ? 'título conquistado' : 'títulos conquistados'}`
                    : 'sua estante está aberta'}
                </h3>
                <p class="ws-trophy-intro" data-reveal="up">${esc(allEarned.length ? introLine : 'conquistas são raras e ficam pra sempre no seu perfil.')}</p>
              </div>

              ${heroBadge ? `
                <div class="ws-trophy-hero is-tone-${esc(heroBadge.isCrown ? heroBadge.tone : 'purple')}${heroBadge.isCrown ? ' is-crown' : ''}" data-reveal="pop">
                  <span class="ws-th-ico" aria-hidden="true">${titleIcon(heroBadge.icon)}</span>
                  <div class="ws-th-body">
                    <span class="ws-th-kicker">${heroBadge.isCrown ? 'coroa #1 da rede' : 'conquista permanente'}</span>
                    <strong class="ws-th-name">${esc(heroBadge.label)}</strong>
                    <p class="ws-th-desc">${esc(heroBadge.desc)}</p>
                  </div>
                </div>

                ${restBadges.length ? `
                  <div class="ws-trophy-list">
                    ${restBadges.map(b => `
                      <div class="ws-trophy-item is-tone-${esc(b.isCrown ? b.tone : 'purple')}" data-reveal="up">
                        <span class="ws-ti-ico" aria-hidden="true">${titleIcon(b.icon)}</span>
                        <div class="ws-ti-body">
                          <div class="ws-ti-top">
                            <strong>${esc(b.label)}</strong>
                            ${b.isCrown ? `<span class="ws-ti-tag">#1</span>` : ''}
                          </div>
                          <span>${esc(b.desc)}</span>
                        </div>
                      </div>`).join('')}
                  </div>` : ''}
                ${extraCount > 0 ? `<p class="ws-trophy-more" data-reveal="up">+${extraCount} ${extraCount === 1 ? 'título no seu perfil' : 'títulos no seu perfil'} · ${data.achievements.length}/${data.totalAchievementsCount} conquistas</p>` : ''}
              ` : (data.closestAchievement ? `
                <div class="ws-next-goal-hero" data-reveal="pop">
                  <div class="ws-ng-top">
                    <span class="ws-th-ico" aria-hidden="true">${titleIcon(data.closestAchievement.icon)}</span>
                    <div>
                      <span class="ws-th-kicker">próxima conquista</span>
                      <strong class="ws-ng-name">${esc(data.closestAchievement.label)}</strong>
                    </div>
                  </div>
                  <p class="ws-th-desc">${esc(data.closestAchievement.desc)}</p>
                  <div class="ws-prog-meta">
                    <span>seu progresso</span>
                    <strong>${data.closestAchievement.cur} / ${data.closestAchievement.target}</strong>
                  </div>
                  <div class="ws-bar-track"><i data-fill-pct="${data.closestAchievement.pct}"></i></div>
                </div>` : `
                <p class="ws-lead" data-reveal="up">jogue desafios, avalie álbuns e poste letras para desbloquear suas primeiras insígnias.</p>`)}
            </div>`;
        })()
      },

      // 7: FINAL COLLECTIBLE POSTER — Spacious 2x2 metrics, larger artwork, clean readable hierarchy
      {
        mood: 'summary',
        backdrop: bleedBackdropHtml(art || covers[0] || '', 'summary'),
        html: `
          <div class="ws-slide ws-slide-final">
            <div class="ws-poster" data-reveal="pop">
              <div class="ws-poster-top">
                <span class="ws-poster-brand">${esc(data.title)}</span>
                <span class="ws-poster-handle">${esc(data.user.handle || data.user.name)}</span>
              </div>
              <div class="ws-poster-hero">
                ${art ? `<img class="ws-poster-art" src="${art}" alt="">` : `<div class="ws-poster-art ws-cover-empty">${ICONS.disc}</div>`}
                <div class="ws-poster-id">
                  <span class="ws-poster-role">${data.topArtist ? 'artista destaque' : 'seu perfil'}</span>
                  <strong>${esc(data.topArtist || data.user.name)}</strong>
                  <span class="ws-poster-sub">${esc(data.persona)}</span>
                </div>
              </div>
              <div class="ws-poster-metrics">
                <div><strong>${data.postsCount}</strong><span>posts</span></div>
                <div><strong>${data.songsPostedCount}</strong><span>músicas</span></div>
                <div><strong>${data.challengesTotal}</strong><span>desafios</span></div>
                <div><strong>${data.rankingsCount}</strong><span>rankings</span></div>
              </div>
              ${(data.topMatch || data.topInteraction) ? `
                <div class="ws-poster-lines">
                  ${data.topMatch ? `
                    <div class="ws-poster-line">
                      <span>maior sintonia</span>
                      <strong>${esc(data.topMatch.name)} · ${data.topMatch.percentage}%</strong>
                    </div>` : ''}
                  ${data.topInteraction ? `
                    <div class="ws-poster-line">
                      <span>mais interagiu</span>
                      <strong>${esc(data.topInteraction.name)} · ${data.topInteraction.total}×</strong>
                    </div>` : ''}
                </div>` : ''}
              ${data.titleLabels.length ? `
                <div class="ws-poster-tags">
                  ${data.crowns.map(t => `<span class="ws-ptag is-crown">${esc(t.label)}</span>`).join('')}
                  ${data.achievements.slice(0, 3).map(t => `<span class="ws-ptag">${esc(t.label)}</span>`).join('')}
                </div>` : ''}
            </div>
            <div class="ws-final-actions" data-reveal="up">
              <button type="button" class="doodle-btn doodle-btn-primary ws-btn-full" data-ws-post>
                Postar no Feed
              </button>
              <div class="ws-final-row">
                <button type="button" class="ws-ghost-btn" data-ws-download>
                  ${ICONS.download}<span class="ws-dl-label">Salvar imagem</span>
                </button>
                <button type="button" class="ws-ghost-btn" data-ws-share>
                  ${ICONS.share}<span>Compartilhar</span>
                </button>
              </div>
            </div>
          </div>`
      }
    ];
  };

  let idx = 0;
  let slides = buildSlides();
  const activeRafs = new Set();

  const stopCounters = () => {
    activeRafs.forEach(id => cancelAnimationFrame(id));
    activeRafs.clear();
  };

  const animateCount = (el, target, suffix = '') => {
    const end = Math.max(0, Number(target) || 0);
    if (reducedMotion() || end <= 0) { el.textContent = `${end}${suffix}`; return; }
    const dur = Math.min(720, Math.max(380, 340 + end * 12));
    const start = performance.now();
    el.textContent = `0${suffix}`;
    const tick = (now) => {
      const p = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = `${Math.round(end * eased)}${suffix}`;
      if (p < 1) {
        const id = requestAnimationFrame(tick);
        activeRafs.add(id);
      } else {
        el.textContent = `${end}${suffix}`;
      }
    };
    const id = requestAnimationFrame(tick);
    activeRafs.add(id);
  };

  const runChoreography = (container) => {
    stopCounters();
    const reduce = reducedMotion();
    const easeOut = 'cubic-bezier(0.23, 1, 0.32, 1)';

    // Staggered reveal per element type (GPU-only transform, opacity, clip-path)
    const nodes = container.querySelectorAll('[data-reveal]');
    nodes.forEach((el, i) => {
      if (reduce) return;
      const kind = el.dataset.reveal;
      const delay = Math.min(420, i * 65);
      if (kind === 'wipe') {
        el.animate([
          { opacity: 0, clipPath: 'inset(0 100% 0 0)' },
          { opacity: 1, clipPath: 'inset(0 0 0 0)' }
        ], { duration: 420, delay, easing: easeOut, fill: 'both' });
      } else if (kind === 'mask') {
        const span = el.firstElementChild || el;
        span.animate([
          { opacity: 0, transform: 'translate3d(0, 65%, 0)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' }
        ], { duration: 480, delay, easing: easeOut, fill: 'both' });
      } else if (kind === 'pop') {
        el.animate([
          { opacity: 0, transform: 'translate3d(0, 12px, 0) scale(0.93)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
        ], { duration: 420, delay, easing: easeOut, fill: 'both' });
      } else if (kind === 'from-left') {
        el.animate([
          { opacity: 0, transform: 'translate3d(-26px, 0, 0) scale(0.94)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
        ], { duration: 440, delay, easing: easeOut, fill: 'both' });
      } else if (kind === 'from-right') {
        el.animate([
          { opacity: 0, transform: 'translate3d(26px, 0, 0) scale(0.94)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
        ], { duration: 440, delay, easing: easeOut, fill: 'both' });
      } else {
        el.animate([
          { opacity: 0, transform: 'translate3d(0, 14px, 0)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' }
        ], { duration: 380, delay, easing: easeOut, fill: 'both' });
      }
    });

    // Vinyl disc slides out of sleeve on Slide 2
    const disc = container.querySelector('[data-vinyl-disc]');
    if (disc && !reduce) {
      disc.animate([
        { opacity: 0, transform: 'translate3d(-28%, 0, 0) rotate(-32deg)' },
        { opacity: 1, transform: 'translate3d(26%, 0, 0) rotate(0deg)' }
      ], { duration: 640, delay: 170, easing: easeOut, fill: 'both' });
    }

    // Progress bars fill cleanly via scaleX (GPU-only)
    container.querySelectorAll('[data-fill-pct]').forEach((bar, i) => {
      const pct = Math.max(0, Math.min(100, Number(bar.dataset.fillPct) || 0)) / 100;
      if (reduce) {
        bar.style.transform = `scaleX(${pct})`;
        return;
      }
      bar.animate([
        { transform: 'scaleX(0)' },
        { transform: `scaleX(${pct})` }
      ], { duration: 560, delay: 180 + i * 70, easing: easeOut, fill: 'both' });
    });

    // Vertical histogram bars grow cleanly via scaleY (Letterboxd style, GPU-only)
    container.querySelectorAll('[data-bar-pct]').forEach((bar, i) => {
      const pct = Math.max(0.05, Math.min(100, Number(bar.dataset.barPct) || 0) / 100);
      if (reduce) {
        bar.style.transform = `scaleY(${pct})`;
        return;
      }
      bar.animate([
        { transform: 'scaleY(0.04)' },
        { transform: `scaleY(${pct})` }
      ], { duration: 520, delay: 160 + i * 65, easing: easeOut, fill: 'both' });
    });

    // 30-day matrix lit dots pop in like dominoes (GPU-only)
    container.querySelectorAll('.ws-day-dot.is-on').forEach((dot, i) => {
      if (reduce) return;
      dot.animate([
        { opacity: 0.25, transform: 'scale(0.86)' },
        { opacity: 1, transform: 'scale(1)' }
      ], { duration: 260, delay: 160 + i * 20, easing: easeOut, fill: 'both' });
    });

    // Live number count-up
    container.querySelectorAll('[data-count-to]').forEach(el => {
      animateCount(el, el.dataset.countTo, el.dataset.countSuffix || '');
    });
  };

  const root = document.createElement('div');
  root.id = 'rm-wrapped-stories';
  root.className = 'app-dialog wrapped-stories-dialog';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="wrapped-story-stage" data-mood="intro" role="dialog" aria-modal="true" aria-label="Wrapped Sem Nome">
      <div class="ws-backdrop" id="ws-backdrop" aria-hidden="true"></div>
      <div class="ws-progress" aria-hidden="true">
        ${slides.map((_, i) => `<div class="ws-prog-seg" data-seg="${i}"><i></i></div>`).join('')}
      </div>
      <div class="ws-topbar">
        <div class="ws-top-left">
          <button type="button" class="ws-icon-btn ws-back-btn" data-ws-prev aria-label="Voltar slide" hidden>${ICONS.chevronLeft}</button>
          <span class="ws-top-handle">${esc(data.user.handle || data.user.name)}</span>
        </div>
        <div class="ws-topbar-btns">
          ${bgAudio ? `<button type="button" class="ws-icon-btn" data-ws-mute aria-label="Mutar música">${VOL_ON_ICON}</button>` : ''}
          <button type="button" class="ws-icon-btn" data-close aria-label="Fechar">${ICONS.close}</button>
        </div>
      </div>
      <div class="ws-viewport" id="ws-viewport"></div>
      <div class="ws-nav-zones">
        <button type="button" class="ws-nav-zone is-prev" data-ws-prev aria-label="Anterior"></button>
        <button type="button" class="ws-nav-zone is-next" data-ws-next aria-label="Próximo"></button>
      </div>
    </div>`;

  document.body.appendChild(root);

  const stage = root.querySelector('.wrapped-story-stage');
  const backdropEl = root.querySelector('#ws-backdrop');
  const viewport = root.querySelector('#ws-viewport');
  const navZones = root.querySelector('.ws-nav-zones');
  const backBtn = root.querySelector('.ws-back-btn');

  const renderSlide = (dir = 0) => {
    slides = buildSlides();
    const s = slides[idx];
    if (stage) stage.dataset.mood = s.mood;
    if (backdropEl) {
      backdropEl.innerHTML = s.backdrop || '';
      if (!reducedMotion()) {
        backdropEl.animate(
          [{ opacity: 0.25, transform: 'scale(1.04)' }, { opacity: 1, transform: 'scale(1)' }],
          { duration: 380, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
        );
      }
    }
    viewport.innerHTML = s.html;
    root.querySelectorAll('.ws-prog-seg').forEach((seg, i) => {
      seg.classList.toggle('is-done', i < idx);
      seg.classList.toggle('is-active', i === idx);
    });
    if (navZones) navZones.hidden = idx === slides.length - 1;
    if (backBtn) backBtn.hidden = idx !== slides.length - 1;
    runChoreography(viewport);
  };

  // Hydrate missing topArtist cover from artist catalog photo so Slide 2 & final slide always match topArtist
  if (!data.topArtistArt && data.topArtist) {
    getArtistImage(data.topArtist).then(url => {
      const clean = safeUrl(url || '');
      if (!clean || !root.isConnected) return;
      data.topArtistArt = clean;
      if (!data.favoriteCovers.includes(clean)) data.favoriteCovers.unshift(clean);
      if (idx === 0 || idx === 2 || idx === slides.length - 1) renderSlide(0);
    }).catch(() => {});
  }

  // Hydrate missing topRated photo (e.g., artist-mode ranking item without cover)
  if (data.topRated && !data.topRated.cover && (data.topRated.artist || data.topRated.title)) {
    getArtistImage(data.topRated.artist || data.topRated.title).then(url => {
      const clean = safeUrl(url || '');
      if (!clean || !root.isConnected) return;
      data.topRated.cover = clean;
      if (idx === 4) renderSlide(0);
    }).catch(() => {});
  }

  const go = (delta) => {
    const next = idx + delta;
    if (next < 0 || next >= slides.length) return;
    idx = next;
    renderSlide(delta >= 0 ? 1 : -1);
  };

  const close = () => {
    stopCounters();
    document.removeEventListener('keydown', onKey);
    document.getElementById('rm-wrapped-post-dialog')?.remove();
    if (bgAudio) { try { bgAudio.pause(); bgAudio.src = ''; } catch { /* ignore */ } }
    root.classList.remove('open');
    setTimeout(() => root.remove(), 220);
  };

  const onKey = (e) => {
    if (document.getElementById('rm-wrapped-post-dialog')) return;
    if (e.target && e.target.closest?.('input, textarea, [contenteditable]')) return;
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); go(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
  };
  document.addEventListener('keydown', onKey);

  const openPostComposer = () => {
    document.getElementById('rm-wrapped-post-dialog')?.remove();
    const artUrl = safeUrl(data.topArtistArt || '');
    const metaParts = [`${data.postsCount} posts`];
    if (data.songsPostedCount > 0) metaParts.push(`${data.songsPostedCount} músicas`);
    if (data.challengesTotal > 0) metaParts.push(`${data.challengesTotal} desafios`);
    if (data.rankingsCount > 0) metaParts.push(`${data.rankingsCount} rankings`);

    const dlg = document.createElement('div');
    dlg.id = 'rm-wrapped-post-dialog';
    dlg.className = 'app-dialog ws-post-dialog';
    dlg.innerHTML = `
      <div class="app-dialog-scrim" data-wp-close></div>
      <div class="app-dialog-panel ws-post-panel" role="dialog" aria-modal="true" aria-labelledby="ws-post-dlg-title">
        <div class="bt-head">
          <div class="bt-head-title">
            <h2 id="ws-post-dlg-title">Postar Wrapped no Feed</h2>
          </div>
          <button type="button" class="photo-editor-icon" data-wp-close aria-label="Fechar">${ICONS.close}</button>
        </div>
        <div class="ws-post-body">
          <textarea
            id="ws-post-textarea"
            class="doodle-input ws-post-textarea"
            rows="3"
            maxlength="500"
            placeholder="Escreva uma legenda para o seu Wrapped..."
          >${esc(`meu ${data.title}`)}</textarea>
          <div class="post-wrapped ws-post-preview">
            ${artUrl ? `<img class="pw-cover" src="${artUrl}" alt="">` : `<span class="pw-cover pw-cover-empty">${ICONS.disc}</span>`}
            <div class="pw-body">
              <div class="pw-kicker">${esc(data.title)} · ${esc(data.persona)}</div>
              <div class="pw-main">${esc(data.topArtist || data.user.name)}</div>
              <div class="pw-meta">${esc(metaParts.join(' · '))}</div>
            </div>
          </div>
          <div class="ws-post-actions">
            <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" data-wp-close>Cancelar</button>
            <button type="button" class="doodle-btn doodle-btn-primary doodle-btn-sm" data-wp-confirm>Publicar</button>
          </div>
        </div>
      </div>`;

    document.body.appendChild(dlg);
    const ta = dlg.querySelector('#ws-post-textarea');
    const closeComposer = () => {
      document.removeEventListener('keydown', onDlgKey);
      dlg.classList.remove('open');
      setTimeout(() => dlg.remove(), 180);
    };
    const publish = () => {
      const btn = dlg.querySelector('[data-wp-confirm]');
      if (btn) btn.disabled = true;
      const customText = String(ta?.value || '').trim().slice(0, 500);
      const wrappedPayload = {
        editionId: data.editionId,
        title: data.title,
        periodLabel: data.periodLabel,
        posts: data.postsCount,
        songsPosted: data.songsPostedCount,
        challengesTotal: data.challengesTotal,
        rankingsCount: data.rankingsCount,
        likes: data.likesReceived,
        followers: data.followersCount,
        topArtist: data.topArtist,
        topArtistCount: data.topArtistCount,
        topSong: data.topSong?.title || '',
        topSongArt: data.topArtistArt || '',
        persona: data.persona,
        challenge30: data.challenge30Count,
        quizBest: data.quizBestLabel,
        songlessBest: data.songlessBestLabel,
        topMatchName: data.topMatch?.name || '',
        topMatchPct: data.topMatch?.percentage || 0,
        titles: data.titleLabels.slice(0, 6),
      };
      Storage.createPost({
        text: customText,
        wrapped: wrappedPayload,
      });
      showToast('Wrapped postado no Feed!');
      closeComposer();
      close();
      window.switchTab?.('feed');
      window._refreshFeedAfterPost?.();
    };
    const onDlgKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeComposer(); }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
        e.preventDefault();
        publish();
      }
    };
    document.addEventListener('keydown', onDlgKey);

    dlg.addEventListener('click', (e) => {
      const el = e.target.closest('button, [data-wp-close]');
      if (!el) return;
      if (el.hasAttribute('data-wp-close')) { closeComposer(); return; }
      if (el.hasAttribute('data-wp-confirm')) { publish(); }
    });

    requestAnimationFrame(() => {
      dlg.classList.add('open');
      if (ta) {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    });
  };

  let tx = 0;
  let ty = 0;
  viewport.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    tx = e.touches[0].clientX;
    ty = e.touches[0].clientY;
  }, { passive: true });
  viewport.addEventListener('touchend', (e) => {
    if (!tx) return;
    const dx = e.changedTouches[0].clientX - tx;
    const dy = e.changedTouches[0].clientY - ty;
    tx = 0;
    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      go(dx < 0 ? 1 : -1);
    }
  }, { passive: true });

  root.addEventListener('click', async (e) => {
    const t = e.target.closest('button, [data-close]');
    if (!t) return;
    if (t.hasAttribute('data-close')) { close(); return; }
    if (t.hasAttribute('data-ws-prev')) { go(-1); return; }
    if (t.hasAttribute('data-ws-next')) { go(1); return; }
    if (t.hasAttribute('data-ws-mute') && bgAudio) {
      muted = !muted;
      bgAudio.muted = muted;
      if (!muted && bgAudio.paused) bgAudio.play().catch(() => {});
      t.innerHTML = muted ? VOL_OFF_ICON : VOL_ON_ICON;
      popIcon(t);
      return;
    }
    if (t.hasAttribute('data-ws-post')) {
      popIcon(t);
      openPostComposer();
      return;
    }
    if (t.hasAttribute('data-ws-download')) {
      const lbl = t.querySelector('.ws-dl-label');
      t.disabled = true;
      if (lbl) lbl.textContent = 'Gerando…';
      try {
        const canvas = await renderWrappedStory(data);
        await downloadCanvas(canvas, storyFilename('wrapped', data.editionId));
        showToast('Imagem pronta!');
      } catch {
        showToast('Não foi possível gerar a imagem agora.');
      } finally {
        t.disabled = false;
        if (lbl) lbl.textContent = 'Salvar imagem';
      }
      return;
    }
    if (t.hasAttribute('data-ws-share')) {
      const handle = data.user.handle ? `/${data.user.handle.replace(/^@?/, '@')}` : '/';
      openShareSheet({
        title: data.title,
        text: `Meu ${data.title} na rede de música sem nome: ${data.postsCount} posts, ${data.songsPostedCount} músicas postadas, ${data.challengesTotal} desafios${data.topArtist ? ` e ${data.topArtist} no topo` : ''}!`,
        url: `${publicOrigin()}${handle}`
      });
    }
  });

  renderSlide(0);
  requestAnimationFrame(() => root.classList.add('open'));
}

window._openWrapped = (ed) => openWrappedStories(ed || null);
window._wrappedMenuEntry = getWrappedMenuEntry;
