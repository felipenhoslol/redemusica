// Títulos (Badges): Coroas dinâmicas de #1 da rede + Conquistas permanentes difíceis.
// Visual minimalista inspirado na bandeja de ícones do Discord (ícones compactos + tooltip + modal limpo).
import { esc, jsArg, avatarInner } from './dom.js';
import { ICONS } from './icons.js';
import * as Storage from './storage.js';
import { enterFrom, growFrom, popIcon, reducedMotion } from './motion.js';

export const CROWN_TITLES = [
  { id: 'crown_feed',     label: 'pessoa feed',     desc: '#1 em posts publicados',              icon: 'feed',        tone: 'purple' },
  { id: 'crown_like',     label: 'pessoa like',     desc: '#1 em curtidas recebidas',            icon: 'heartFilled', tone: 'rose' },
  { id: 'crown_critic',   label: 'nerd de critica', desc: '#1 em álbuns e faixas avaliados',     icon: 'star',        tone: 'sky' },
  { id: 'crown_quiz',     label: 'doente',          desc: '#1 menor tempo (10/10) no Relâmpago', icon: 'bolt',        tone: 'amber' },
  { id: 'crown_songless', label: 'ear dog',         desc: '#1 pontuação no Songless',            icon: 'headphones',  tone: 'emerald' },
  { id: 'crown_famous',   label: 'famoso',          desc: '#1 em seguidores na rede',            icon: 'crown',       tone: 'gold' },
];

export const ACHIEVEMENT_TITLES = [
  { id: 'ach_feed_30',   label: 'mora no feed',      desc: '30 ou mais posts publicados',                   icon: 'feed',        tone: 'muted' },
  { id: 'ach_likes_50',  label: 'hit da rede',       desc: '50 ou mais curtidas recebidas',                 icon: 'heartFilled', tone: 'muted' },
  { id: 'ach_poet',      label: 'poeta',             desc: '10 ou mais trechos de letras postados',         icon: 'quote',       tone: 'muted' },
  { id: 'ach_30_done',   label: 'zerou 30 dias',     desc: 'Completou 30/30 no Desafio de 30 Dias',         icon: 'check',       tone: 'muted' },
  { id: 'ach_quiz_fast', label: 'dedo rápido',       desc: '10/10 no Quiz Relâmpago em menos de 15s',       icon: 'bolt',        tone: 'muted' },
  { id: 'ach_quiz_10s',  label: 'recordista',        desc: '10/10 no Quiz Relâmpago em menos de 10s',       icon: 'fire',        tone: 'muted' },
  { id: 'ach_sl_5000',   label: 'ouvido absoluto',   desc: '5000 pts perfeitos no Songless (5/5 de 1ª)',    icon: 'headphones',  tone: 'muted' },
  { id: 'ach_sl_legend', label: 'lenda do songless', desc: '5000 pts perfeitos em 5+ artistas no Songless', icon: 'crown',       tone: 'muted' },
  { id: 'ach_games_3',   label: 'mestre dos jogos',  desc: 'Gabaritou 3+ artistas (Relâmpago ou Songless)', icon: 'sparkles',    tone: 'muted' },
  { id: 'ach_critic_50', label: 'crítico pesado',    desc: '50 ou mais faixas/álbuns avaliados',            icon: 'star',        tone: 'muted' },
  { id: 'ach_picky',     label: 'exigente',          desc: '30+ avaliações com média abaixo de 3.0★',       icon: 'edit',        tone: 'muted' },
  { id: 'ach_2016',      label: 'viajante de 2016',  desc: 'Encontrou o modo secreto YouTube 2016',         icon: 'disc',        tone: 'muted', secret: true },
];

const ALL_TITLE_MAP = new Map([...CROWN_TITLES, ...ACHIEVEMENT_TITLES].map(t => [t.id, t]));

// Optically balanced 24x24 badge icon set (consistent ~16x16 visual bounds & 2.1 stroke weight)
// so every badge looks identical in size inside the Discord tray, Feed tags, Modal & Wrapped.
const BADGE_ICONS = {
  feed:        `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>`,
  heartFilled: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19.5 6.8a4.6 4.6 0 0 0-6.5 0L12 7.8l-1-1a4.6 4.6 0 0 0-6.5 6.5l1 1L12 20.5l6.5-6.2 1-1a4.6 4.6 0 0 0 0-6.5z"/></svg>`,
  star:        `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 3.5 14.7 9 20.8 9.9 16.4 14.1 17.4 20.2 12 17.3 6.6 20.2 7.6 14.1 3.2 9.9 9.3 9 12 3.5"/></svg>`,
  bolt:        `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 3.5 5 13.5 11.5 13.5 10.5 20.5 19 10.5 12.5 10.5 13 3.5"/></svg>`,
  headphones:  `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="4" y="14" width="3.5" height="6" rx="1.5"/><rect x="16.5" y="14" width="3.5" height="6" rx="1.5"/></svg>`,
  crown:       `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 18.5h16"/><path d="M4 15.5 5.5 7l4.5 4.2L12 5.5l2 5.7L18.5 7 20 15.5H4z"/></svg>`,
  quote:       `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 11h4.5v5.5A2.5 2.5 0 0 1 7 19H6"/><path d="M5 11V8.5A3.5 3.5 0 0 1 8.5 5H9"/><path d="M14.5 11H19v5.5a2.5 2.5 0 0 1-2.5 2.5h-1"/><path d="M14.5 11V8.5A3.5 3.5 0 0 1 18 5h.5"/></svg>`,
  check:       `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><polyline points="8.5 12.2 11 14.7 15.8 9.5"/></svg>`,
  fire:        `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.5 3.5c.6 2.8 2.4 4.6 4 6.2a6.5 6.5 0 1 1-10.2 7.8c-.7-1.1-.9-2.5-.3-3.8.5 1.1 1.4 1.6 2.3 1.4.2-1.8-.3-3.1.8-5.1.8-1.5 2.1-3.2 3.4-6.5z"/></svg>`,
  sparkles:    `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 14 9.5 20 11.5 14 13.5 12 19.5 10 13.5 4 11.5 10 9.5 12 3.5z"/></svg>`,
  edit:        `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.5 4.5 19.5 8.5 9 19H5v-4L15.5 4.5z"/><path d="M13 7l4 4"/></svg>`,
  disc:        `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.6"/></svg>`,
};

export function titleIcon(name) {
  return BADGE_ICONS[name] || BADGE_ICONS.crown;
}

function normArtistKey(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/**
 * Normalizes every Speed Quiz attempt from real Storage.getSpeedQuizStats() shapes
 * (byArtist, history, bestScore/bestTimeMs) plus feed posts as fallback.
 */
export function extractQuizRuns(quizStats, userPosts = []) {
  const runs = [];
  const push = (score, total, timeMs, artist = '') => {
    const sc = Number(score) || 0;
    const tot = Math.max(1, Number(total) || 10);
    const tm = Number(timeMs) || 0;
    if (sc > 0 && tm > 0) runs.push({ score: sc, total: tot, timeMs: tm, artist: String(artist || '').trim() });
  };

  if (quizStats && typeof quizStats === 'object') {
    Object.values(quizStats.byArtist || {}).forEach(r => {
      if (!r || typeof r !== 'object') return;
      push(r.bestScore ?? r.score, r.total ?? 10, r.bestTimeMs ?? r.timeMs, r.theme || r.artist);
    });
    (quizStats.history || []).forEach(h => {
      if (!h || typeof h !== 'object') return;
      push(h.score, h.total ?? 10, h.timeMs, h.theme || h.artist);
    });
    (quizStats.attempts || []).forEach(a => {
      if (!a || typeof a !== 'object') return;
      push(a.score ?? a.bestScore, a.total ?? 10, a.timeMs ?? a.bestTimeMs, a.theme || a.artist);
    });
    if (quizStats.bestScore > 0 && quizStats.bestTimeMs > 0) {
      push(quizStats.bestScore, 10, quizStats.bestTimeMs, quizStats.bestTheme);
    }
    if (quizStats.best?.score > 0 && quizStats.best?.timeMs > 0) {
      push(quizStats.best.score, quizStats.best.total ?? 10, quizStats.best.timeMs, quizStats.best.theme);
    }
  }

  for (const p of userPosts || []) {
    const sq = p?.speedQuiz;
    if (sq && typeof sq === 'object' && sq.timeMs > 0) {
      push(sq.score, sq.total ?? 10, sq.timeMs, sq.theme);
    }
  }

  let bestOverall = null;
  let fastestPerfect = null;
  const perfectArtists = new Set();

  for (const r of runs) {
    if (!bestOverall || r.score > bestOverall.score || (r.score === bestOverall.score && r.timeMs < bestOverall.timeMs)) {
      bestOverall = r;
    }
    if (r.score >= r.total) {
      const ak = normArtistKey(r.artist) || '__geral__';
      perfectArtists.add(ak);
      if (!fastestPerfect || r.timeMs < fastestPerfect.timeMs) {
        fastestPerfect = r;
      }
    }
  }

  const gamesPlayed = Math.max(
    Number(quizStats?.gamesPlayed) || 0,
    (quizStats?.history || []).length,
    Object.values(quizStats?.byArtist || {}).reduce((s, r) => s + (Number(r?.gamesPlayed) || 1), 0),
    (userPosts || []).filter(p => p?.speedQuiz?.timeMs > 0).length
  );

  return { runs, bestOverall, fastestPerfect, perfectArtists, gamesPlayed };
}

/**
 * Normalizes every Songless attempt from real Storage.getSonglessStats() shapes
 * (byArtist, history, bestPoints/totalPoints) plus feed posts as fallback.
 */
export function extractSonglessRuns(songlessStats, userPosts = []) {
  const runs = [];
  const push = (points, score, total, artist = '') => {
    const pts = Number(points) || 0;
    const sc = Number(score) || 0;
    const tot = Math.max(1, Number(total) || 5);
    if (pts > 0 || sc > 0) runs.push({ points: pts, score: sc, total: tot, artist: String(artist || '').trim() });
  };

  if (songlessStats && typeof songlessStats === 'object') {
    Object.values(songlessStats.byArtist || {}).forEach(r => {
      if (!r || typeof r !== 'object') return;
      push(r.bestPoints ?? r.totalPoints ?? r.points, r.bestSolved ?? r.solvedCount ?? r.score, r.totalRounds ?? r.total ?? 5, r.theme || r.artist);
    });
    Object.values(songlessStats.byMode || {}).forEach(r => {
      if (!r || typeof r !== 'object') return;
      push(r.bestPoints ?? r.totalPoints ?? r.points, r.bestSolved ?? r.solvedCount ?? r.score, r.totalRounds ?? r.total ?? 5, r.theme || r.artist);
    });
    (songlessStats.history || []).forEach(h => {
      if (!h || typeof h !== 'object') return;
      push(h.totalPoints ?? h.points, h.solvedCount ?? h.score, h.totalRounds ?? h.total ?? 5, h.artist || 'Aleatório');
    });
    (songlessStats.attempts || []).forEach(a => {
      if (!a || typeof a !== 'object') return;
      push(a.totalPoints ?? a.points, a.solvedCount ?? a.score, a.totalRounds ?? a.total ?? 5, a.artist || a.theme);
    });
    if (songlessStats.bestPoints > 0) {
      push(songlessStats.bestPoints, songlessStats.bestPoints >= 5000 ? 5 : 0, 5, '');
    }
    if (songlessStats.best && (songlessStats.best.points > 0 || songlessStats.best.score > 0)) {
      push(songlessStats.best.points, songlessStats.best.score, songlessStats.best.total ?? 5, '');
    }
  }

  for (const p of userPosts || []) {
    const sl = p?.songless;
    if (sl && typeof sl === 'object' && (sl.totalPoints > 0 || sl.solvedCount > 0)) {
      push(sl.totalPoints ?? sl.points, sl.solvedCount ?? sl.score, sl.totalRounds ?? 5, sl.artist || 'Aleatório');
    }
  }

  let best = null;
  const perfect5000Artists = new Set();
  const solvedAllArtists = new Set();

  for (const r of runs) {
    if (!best || r.points > best.points || (r.points === best.points && r.score > best.score)) {
      best = r;
    }
    const ak = normArtistKey(r.artist) || '__aleatorio__';
    if (r.score >= r.total) solvedAllArtists.add(ak);
    if (r.points >= r.total * 1000) perfect5000Artists.add(ak);
  }

  // Distinct named artists with 5000 pts (excludes generic 'aleatorio' / unnamed)
  const namedPerfect5000 = [...perfect5000Artists].filter(a => a && a !== '__aleatorio__' && a !== 'aleatorio').length;
  const totalPoints = Math.max(Number(songlessStats?.totalPoints) || 0, best?.points || 0);
  const hasPerfect5000 = perfect5000Artists.size > 0 || (Number(songlessStats?.bestPoints) || 0) >= 5000;
  const gamesPlayed = Math.max(
    Number(songlessStats?.gamesPlayed) || 0,
    (songlessStats?.history || []).length,
    Object.values(songlessStats?.byArtist || {}).reduce((s, r) => s + (Number(r?.gamesPlayed) || 1), 0),
    (userPosts || []).filter(p => p?.songless).length
  );

  return { runs, best, perfect5000Artists, namedPerfect5000, solvedAllArtists, hasPerfect5000, totalPoints, gamesPlayed };
}

/**
 * Pure computation of #1 crown winners, per-user achievements, and achievement holders list.
 */
export function computeTitleStandings(snap) {
  const rawUsers = (snap.users || []).filter(u => u && u.id);
  const realUsers = rawUsers.filter(u => !/^user_me$/.test(u.id));
  const users = realUsers.length ? realUsers : rawUsers;
  const posts = snap.posts || [];

  const postsByUser = new Map();
  const postCount = new Map();
  const likeCount = new Map();
  const lyricsCount = new Map();
  for (const p of posts) {
    if (!p?.authorId) continue;
    if (!postsByUser.has(p.authorId)) postsByUser.set(p.authorId, []);
    postsByUser.get(p.authorId).push(p);
    postCount.set(p.authorId, (postCount.get(p.authorId) || 0) + 1);
    const likes = Array.isArray(p.likes) ? p.likes.length : 0;
    likeCount.set(p.authorId, (likeCount.get(p.authorId) || 0) + likes);
    if (typeof p.lyrics === 'string' && p.lyrics.trim()) {
      lyricsCount.set(p.authorId, (lyricsCount.get(p.authorId) || 0) + 1);
    }
  }

  const metricsByUser = new Map();
  for (const u of users) {
    const uid = u.id;
    const uPosts = postsByUser.get(uid) || [];
    const rankings = snap.rankingsOf(uid) || [];
    let ratedItems = 0;
    let ratingSum = 0;
    let ratingCount = 0;
    for (const r of rankings) {
      for (const it of r?.items || []) {
        ratedItems++;
        const rv = Number(it?.rating);
        if (rv > 0) { ratingSum += rv; ratingCount++; }
      }
    }
    const avgRating = ratingCount > 0 ? ratingSum / ratingCount : null;
    const followers = (snap.followersOf(uid) || []).length;
    const ch30 = Number(snap.challenge30CountOf(uid)) || 0;
    const quizData = extractQuizRuns(snap.quizStatsOf(uid), uPosts);
    const slData = extractSonglessRuns(snap.songlessStatsOf(uid), uPosts);

    const masteredArtists = new Set();
    quizData.perfectArtists.forEach(a => { if (a !== '__geral__') masteredArtists.add(a); });
    slData.solvedAllArtists.forEach(a => { if (a !== '__aleatorio__' && a !== 'aleatorio') masteredArtists.add(a); });
    const masteredCount = Math.max(masteredArtists.size, quizData.perfectArtists.size, slData.solvedAllArtists.size);

    metricsByUser.set(uid, {
      posts: postCount.get(uid) || 0,
      likes: likeCount.get(uid) || 0,
      lyricsPosts: lyricsCount.get(uid) || 0,
      ratedItems,
      ratingCount,
      avgRating,
      rankingCount: rankings.length,
      followers,
      ch30,
      bestQuiz: quizData.fastestPerfect || quizData.bestOverall,
      fastestPerfectQuiz: quizData.fastestPerfect,
      bestSl: slData.best,
      slPerfect5000Count: slData.perfect5000Artists.size,
      slNamedPerfect5000: slData.namedPerfect5000,
      slSolvedAllCount: slData.solvedAllArtists.size,
      hasSlPerfect5000: slData.hasPerfect5000,
      slTotalPoints: slData.totalPoints,
      masteredArtistsCount: masteredCount,
      easterEgg2016: u.easterEgg2016 === true,
    });
  }

  const pickMax = (extract) => {
    let bestUid = null;
    let bestVal = 0;
    for (const [uid, m] of metricsByUser.entries()) {
      const v = extract(m);
      if (v > bestVal) { bestVal = v; bestUid = uid; }
    }
    return bestUid ? { userId: bestUid, value: bestVal } : null;
  };

  // #1 Quiz Relâmpago ("doente"): fastest 10/10 across the network!
  let bestQuizHolder = null;
  for (const [uid, m] of metricsByUser.entries()) {
    const fp = m.fastestPerfectQuiz;
    if (!fp) continue;
    if (!bestQuizHolder || fp.timeMs < bestQuizHolder.timeMs) {
      bestQuizHolder = { userId: uid, score: fp.score, total: fp.total, timeMs: fp.timeMs, artist: fp.artist || '' };
    }
  }
  if (!bestQuizHolder) {
    for (const [uid, m] of metricsByUser.entries()) {
      const q = m.bestQuiz;
      if (!q || q.score <= 0) continue;
      if (!bestQuizHolder
        || q.score > bestQuizHolder.score
        || (q.score === bestQuizHolder.score && q.timeMs < bestQuizHolder.timeMs)) {
        bestQuizHolder = { userId: uid, score: q.score, total: q.total, timeMs: q.timeMs, artist: q.artist || '' };
      }
    }
  }

  // #1 Songless ("ear dog"): highest score, breaking 5000-pt ties by 5000-pt artists -> 5/5 artists -> total points
  let bestSlHolder = null;
  for (const [uid, m] of metricsByUser.entries()) {
    const sl = m.bestSl;
    if (!sl || (sl.points <= 0 && sl.score <= 0)) continue;
    const cand = {
      userId: uid,
      points: sl.points,
      score: sl.score,
      total: sl.total,
      perfectCount: m.slPerfect5000Count,
      solvedAllCount: m.slSolvedAllCount,
      totalPoints: m.slTotalPoints,
    };
    const isBetter = !bestSlHolder
      || cand.points > bestSlHolder.points
      || (cand.points === bestSlHolder.points && cand.perfectCount > bestSlHolder.perfectCount)
      || (cand.points === bestSlHolder.points && cand.perfectCount === bestSlHolder.perfectCount && cand.solvedAllCount > bestSlHolder.solvedAllCount)
      || (cand.points === bestSlHolder.points && cand.perfectCount === bestSlHolder.perfectCount && cand.solvedAllCount === bestSlHolder.solvedAllCount && cand.totalPoints > bestSlHolder.totalPoints);
    if (isBetter) bestSlHolder = cand;
  }

  const holders = {
    crown_feed:     pickMax(m => m.posts),
    crown_like:     pickMax(m => m.likes),
    crown_critic:   pickMax(m => m.ratedItems),
    crown_quiz:     bestQuizHolder,
    crown_songless: bestSlHolder,
    crown_famous:   pickMax(m => m.followers),
  };

  const achievementHolders = {};
  ACHIEVEMENT_TITLES.forEach(a => { achievementHolders[a.id] = []; });

  const byUser = new Map();
  for (const u of users) {
    const uid = u.id;
    const m = metricsByUser.get(uid);
    const crowns = CROWN_TITLES.filter(t => holders[t.id]?.userId === uid);
    const achievements = [];
    const unlock = (id) => {
      const def = ALL_TITLE_MAP.get(id);
      if (def) {
        achievements.push(def);
        achievementHolders[id].push(uid);
      }
    };

    if (m.posts >= 30) unlock('ach_feed_30');
    if (m.likes >= 50) unlock('ach_likes_50');
    if (m.lyricsPosts >= 10) unlock('ach_poet');
    if (m.ch30 >= 30) unlock('ach_30_done');
    if (m.fastestPerfectQuiz && m.fastestPerfectQuiz.timeMs < 15000) unlock('ach_quiz_fast');
    if (m.fastestPerfectQuiz && m.fastestPerfectQuiz.timeMs < 10000) unlock('ach_quiz_10s');
    if (m.hasSlPerfect5000) unlock('ach_sl_5000');
    if (m.slNamedPerfect5000 >= 5) unlock('ach_sl_legend');
    if (m.masteredArtistsCount >= 3) unlock('ach_games_3');
    if (m.ratedItems >= 50) unlock('ach_critic_50');
    if (m.ratingCount >= 30 && m.avgRating !== null && m.avgRating < 3.0) unlock('ach_picky');
    if (m.easterEgg2016) unlock('ach_2016');

    const all = [...crowns, ...achievements];
    const equippedId = u.equippedTitle && all.some(t => t.id === u.equippedTitle) ? u.equippedTitle : (crowns[0]?.id || achievements[0]?.id || null);
    byUser.set(uid, {
      crowns,
      achievements,
      all,
      primaryCrown: (crowns.find(c => c.id === u.equippedTitle) || crowns[0] || null),
      equipped: equippedId ? ALL_TITLE_MAP.get(equippedId) : null,
      metrics: m,
    });
  }

  return { holders, achievementHolders, byUser };
}

let cacheStandings = null;
let cacheTs = 0;
let titlesReleased = false; // stays hidden until an Admin publishes a Wrapped edition

export function areTitlesEnabled() {
  return titlesReleased;
}

export function setTitlesEnabled(enabled) {
  const next = Boolean(enabled);
  if (next === titlesReleased) return false;
  titlesReleased = next;
  return true;
}

export function getTitleStandings(force = false) {
  const now = Date.now();
  if (!force && cacheStandings && now - cacheTs < 2500) return cacheStandings;
  const users = Storage.getAllUsers();
  const posts = Storage.getFeedPosts('all');
  cacheStandings = computeTitleStandings({
    users,
    posts,
    followersOf: (uid) => Storage.getFollowers(uid),
    rankingsOf: (uid) => Storage.getUserRankings(uid),
    challenge30CountOf: (uid) => Object.keys(Storage.getChallengeAnswers('classic_30', uid) || {}).length,
    quizStatsOf: (uid) => Storage.getSpeedQuizStats(uid),
    songlessStatsOf: (uid) => Storage.getSonglessStats(uid),
  });
  cacheTs = now;
  return cacheStandings;
}

export function invalidateTitlesCache() {
  cacheStandings = null;
  cacheTs = 0;
}

export function getUserTitles(userId) {
  const st = getTitleStandings();
  return st.byUser.get(userId) || { crowns: [], achievements: [], all: [], primaryCrown: null, equipped: null, metrics: null };
}

/** Discord-like compact inline tag next to author name in Feed (only for active #1 holders, once Wrapped is live). */
export function crownBadgeHtml(userId) {
  if (!titlesReleased) return '';
  const info = getUserTitles(userId);
  const crown = info.primaryCrown;
  if (!crown) return '';
  return `<button type="button" class="badge-tag-inline is-tone-${esc(crown.tone)}" aria-label="${esc(crown.label)} — ${esc(crown.desc)}" onclick="event.stopPropagation();window._openTitlesModal(${jsArg(userId)},${jsArg(crown.id)})"><span class="badge-tag-ico" aria-hidden="true">${titleIcon(crown.icon)}</span><span class="badge-tag-txt">${esc(crown.label)}</span><span class="badge-tip" role="tooltip">${esc(crown.desc)}</span></button>`;
}

/**
 * Discord-style compact icon badge tray on Profile (hidden until Wrapped is published in Admin).
 */
export function profileTitlesHtml(userId, isMe = false) {
  if (!titlesReleased) return '';
  const info = getUserTitles(userId);
  if (!info.all.length && !isMe) return '';

  if (!info.all.length && isMe) {
    return `
      <div class="badge-tray-wrap">
        <button type="button" class="badge-tray-empty" onclick="window._openTitlesModal(${jsArg(userId)})">
          <span class="badge-tag-ico" aria-hidden="true">${ICONS.crown}</span>
          <span>títulos</span>
        </button>
      </div>`;
  }

  const MAX_INLINE = 6;
  const visible = info.all.slice(0, MAX_INLINE);
  const extra = info.all.length - visible.length;
  const crownIds = new Set(info.crowns.map(c => c.id));
  const featured = info.equipped || info.primaryCrown;

  return `
    <div class="badge-tray-wrap">
      ${featured ? `
        <button type="button" class="badge-featured-tag is-tone-${esc(featured.tone)}${crownIds.has(featured.id) ? ' is-crown' : ''}"
          onclick="window._openTitlesModal(${jsArg(userId)},${jsArg(featured.id)})">
          <span class="badge-tag-ico" aria-hidden="true">${titleIcon(featured.icon)}</span>
          <span>${esc(featured.label)}</span>
        </button>` : ''}
      <div class="badge-tray" role="list" aria-label="Insígnias conquistadas">
        ${visible.map(t => {
          const isCrown = crownIds.has(t.id);
          return `
            <button type="button" class="badge-slot is-tone-${esc(t.tone)}${isCrown ? ' is-crown' : ''}" role="listitem"
              aria-label="${esc(t.label)}: ${esc(t.desc)}"
              onclick="window._openTitlesModal(${jsArg(userId)},${jsArg(t.id)})">
              <span class="badge-slot-ico" aria-hidden="true">${titleIcon(t.icon)}</span>
              <span class="badge-tip" role="tooltip">
                <strong>${esc(t.label)}${isCrown ? ' · #1' : ''}</strong>
                <small>${esc(t.desc)}</small>
              </span>
            </button>`;
        }).join('')}
        ${extra > 0 ? `
          <button type="button" class="badge-slot is-more" aria-label="Mais ${extra} títulos"
            onclick="window._openTitlesModal(${jsArg(userId)})">+${extra}</button>` : ''}
      </div>
    </div>`;
}

function formatHolderStat(crownId, h) {
  if (!h) return 'livre';
  if (crownId === 'crown_feed') return `${h.value} ${h.value === 1 ? 'post' : 'posts'}`;
  if (crownId === 'crown_like') return `${h.value} curtidas`;
  if (crownId === 'crown_critic') return `${h.value} notas`;
  if (crownId === 'crown_quiz') return `${h.score}/${h.total} · ${(h.timeMs / 1000).toFixed(1)}s`;
  if (crownId === 'crown_songless') {
    return h.perfectCount > 1 ? `${h.points} pts · ${h.perfectCount}×` : `${h.points} pts`;
  }
  if (crownId === 'crown_famous') return `${h.value} seg.`;
  return '';
}

function progressHintFor(achId, m) {
  if (!m) return '';
  if (achId === 'ach_feed_30') return `${Math.min(30, m.posts)}/30 posts`;
  if (achId === 'ach_likes_50') return `${Math.min(50, m.likes)}/50 curtidas`;
  if (achId === 'ach_poet') return `${Math.min(10, m.lyricsPosts)}/10 letras`;
  if (achId === 'ach_30_done') return `${Math.min(30, m.ch30)}/30 músicas`;
  if (achId === 'ach_quiz_fast') return m.fastestPerfectQuiz ? `melhor 10/10: ${(m.fastestPerfectQuiz.timeMs / 1000).toFixed(1)}s` : 'sem 10/10 ainda';
  if (achId === 'ach_quiz_10s') return m.fastestPerfectQuiz ? `melhor 10/10: ${(m.fastestPerfectQuiz.timeMs / 1000).toFixed(1)}s` : 'sem 10/10 ainda';
  if (achId === 'ach_sl_5000') return m.bestSl ? `melhor: ${m.bestSl.points} pts` : 'sem partida ainda';
  if (achId === 'ach_sl_legend') return `${Math.min(5, m.slNamedPerfect5000)}/5 artistas com 5000 pts`;
  if (achId === 'ach_games_3') return `${Math.min(3, m.masteredArtistsCount)}/3 artistas`;
  if (achId === 'ach_critic_50') return `${Math.min(50, m.ratedItems)}/50 avaliações`;
  if (achId === 'ach_picky') {
    const avg = m.avgRating !== null ? `média ${m.avgRating.toFixed(1)}★` : 'sem média';
    return `${Math.min(30, m.ratingCount)}/30 notas · ${avg}`;
  }
  return '';
}

export function getClosestAchievement(metrics, earnedIds = new Set()) {
  if (!metrics) return null;
  const candidates = [
    { id: 'ach_poet',      cur: metrics.lyricsPosts || 0,       target: 10, unit: 'letras' },
    { id: 'ach_30_done',   cur: metrics.ch30 || 0,              target: 30, unit: 'no 30 dias' },
    { id: 'ach_feed_30',   cur: metrics.posts || 0,             target: 30, unit: 'posts' },
    { id: 'ach_likes_50',  cur: metrics.likes || 0,             target: 50, unit: 'curtidas' },
    { id: 'ach_critic_50', cur: metrics.ratedItems || 0,        target: 50, unit: 'avaliações' },
    { id: 'ach_games_3',   cur: metrics.masteredArtistsCount || 0, target: 3, unit: 'artistas gabaritados' },
    { id: 'ach_sl_legend', cur: metrics.slNamedPerfect5000 || 0, target: 5, unit: 'artistas com 5000 pts' },
  ].filter(c => !earnedIds.has(c.id) && c.cur < c.target);
  if (!candidates.length) return null;
  candidates.sort((a, b) => (b.cur / b.target) - (a.cur / a.target));
  const best = candidates[0];
  const def = ALL_TITLE_MAP.get(best.id);
  return def ? { ...def, cur: best.cur, target: best.target, unit: best.unit, pct: Math.min(99, Math.round((best.cur / best.target) * 100)) } : null;
}

export function openTitlesModal(targetUserId, focusId = null) {
  const me = Storage.getActiveUser();
  const user = Storage.getUserById(targetUserId) || me;
  if (!user) return;
  const isMe = me && user.id === me.id;
  let activeTab = focusId && ACHIEVEMENT_TITLES.some(a => a.id === focusId) ? 'ach' : 'crowns';
  let selectedAchId = activeTab === 'ach' ? focusId : null;

  document.getElementById('rm-titles-dialog')?.remove();

  const renderContent = (root, animate = false) => {
    const standings = getTitleStandings(true);
    const info = standings.byUser.get(user.id) || { crowns: [], achievements: [], all: [], equipped: null, metrics: null };
    const myInfo = me ? (standings.byUser.get(me.id) || { achievements: [], metrics: null }) : null;
    const earnedSet = new Set(info.all.map(t => t.id));
    const myEarnedSet = new Set((myInfo?.all || []).map(t => t.id));
    const body = root.querySelector('#titles-modal-body');
    if (!body) return;

    root.querySelectorAll('[data-ttab]').forEach(b => {
      b.classList.toggle('is-active', b.dataset.ttab === activeTab);
    });
    if (animate && !reducedMotion()) {
      enterFrom(body, { opacity: 0, transform: 'translate3d(0, 6px, 0)' }, 'snappy');
    }

    if (activeTab === 'crowns') {
      body.innerHTML = `
        <p class="bt-intro">
          <strong>coroas #1</strong> ficam ao lado do nome no feed e mudam de dono assim que alguém da rede bater o recorde.
        </p>
        <div class="bt-list">
          ${CROWN_TITLES.map(t => {
            const h = standings.holders[t.id];
            const holder = h ? Storage.getUserById(h.userId) : null;
            const owned = h?.userId === user.id;
            const equipped = info.equipped?.id === t.id;
            return `
              <div class="bt-row${owned ? ' is-owned' : ''}">
                <span class="bt-ico is-tone-${esc(t.tone)}" aria-hidden="true">${titleIcon(t.icon)}</span>
                <div class="bt-info">
                  <div class="bt-name"><strong>${esc(t.label)}</strong></div>
                  <div class="bt-sub">${esc(t.desc)}${isMe && owned && h ? ` · ${esc(formatHolderStat(t.id, h))}` : ''}</div>
                </div>
                <div class="bt-right">
                  ${isMe && owned ? `
                    <button type="button" class="bt-equip${equipped ? ' is-on' : ''}" data-equip-title="${esc(t.id)}">
                      ${equipped ? 'ativo' : 'usar'}
                    </button>` : (holder ? `
                    <button type="button" class="bt-holder" data-go-profile="${esc(holder.id)}" title="${esc(holder.name)}">
                      <span class="bt-holder-av">${avatarInner(holder.avatar, holder.name)}</span>
                      <span class="bt-holder-meta">
                        <strong>${esc(holder.name.split(' ')[0])}</strong>
                        <small>${esc(formatHolderStat(t.id, h))}</small>
                      </span>
                    </button>` : `<span class="bt-free">livre</span>`)}
                </div>
              </div>`;
          }).join('')}
        </div>`;
    } else {
      const selAch = selectedAchId ? ACHIEVEMENT_TITLES.find(a => a.id === selectedAchId) : null;
      let detailHtml = '';
      if (selAch) {
        const holderIds = standings.achievementHolders?.[selAch.id] || [];
        const holderUsers = holderIds.map(id => Storage.getUserById(id)).filter(Boolean);
        const targetOwned = earnedSet.has(selAch.id);
        const iOwn = myEarnedSet.has(selAch.id);
        const hiddenSecret = selAch.secret && !targetOwned && !iOwn;
        const equipped = info.equipped?.id === selAch.id;
        const prog = !hiddenSecret ? progressHintFor(selAch.id, (isMe ? info.metrics : myInfo?.metrics)) : '';
        detailHtml = `
          <div class="bt-detail">
            <div class="bt-detail-head">
              <span class="bt-ico is-tone-${targetOwned ? 'purple' : 'muted'}" aria-hidden="true">${titleIcon(selAch.icon)}</span>
              <div class="bt-info">
                <div class="bt-name"><strong>${esc(hiddenSecret ? '???' : selAch.label)}</strong></div>
                <div class="bt-sub">${esc(hiddenSecret ? 'descubra o segredo escondido no site' : selAch.desc)}</div>
              </div>
              ${isMe && targetOwned ? `
                <button type="button" class="bt-equip${equipped ? ' is-on' : ''}" data-equip-title="${esc(selAch.id)}">
                  ${equipped ? 'ativo' : 'usar'}
                </button>` : ''}
            </div>
            ${prog ? `<div class="bt-detail-prog">seu progresso: <strong>${esc(prog)}</strong></div>` : ''}
            <div class="bt-detail-who">
              <span class="bt-detail-lbl">${holderUsers.length ? `quem já conseguiu (${holderUsers.length})` : 'ninguém desbloqueou ainda'}</span>
              ${holderUsers.length ? `
                <div class="bt-who-list">
                  ${holderUsers.map(u => `
                    <button type="button" class="bt-who-chip" data-go-profile="${esc(u.id)}">
                      <span class="bt-holder-av">${avatarInner(u.avatar, u.name)}</span>
                      <span>${esc(u.name.split(' ')[0])}</span>
                    </button>`).join('')}
                </div>` : ''}
            </div>
          </div>`;
      }

      body.innerHTML = `
        <p class="bt-intro">
          <strong>conquistas permanentes</strong> ficam pra sempre no seu perfil. toque em qualquer uma para ver seu progresso e quem já desbloqueou.
        </p>
        ${detailHtml}
        <div class="bt-ach-grid">
          ${ACHIEVEMENT_TITLES.map(t => {
            const owned = earnedSet.has(t.id);
            const iOwn = myEarnedSet.has(t.id);
            const equipped = info.equipped?.id === t.id;
            const hiddenSecret = t.secret && !owned && !iOwn;
            const holdersList = (standings.achievementHolders?.[t.id] || [])
              .map(id => Storage.getUserById(id))
              .filter(Boolean);
            const selected = selectedAchId === t.id;
            return `
              <button type="button" class="bt-ach-tile${owned ? ' is-owned' : ' is-locked'}${equipped ? ' is-equipped' : ''}${selected ? ' is-selected' : ''}"
                data-inspect-ach="${esc(t.id)}">
                <div class="bt-ach-top">
                  <span class="bt-ico is-tone-${owned ? 'purple' : 'muted'}" aria-hidden="true">${titleIcon(t.icon)}</span>
                  ${equipped ? `<span class="bt-ach-state">ativo</span>` : ''}
                </div>
                <strong>${esc(hiddenSecret ? '???' : t.label)}</strong>
                <small>${esc(hiddenSecret ? 'conquista secreta' : t.desc)}</small>
                <div class="bt-ach-foot">
                  ${holdersList.length ? `
                    <span class="bt-mini-stack" aria-hidden="true">
                      ${holdersList.slice(0, 3).map(u => `<span class="bt-mini-av">${avatarInner(u.avatar, u.name)}</span>`).join('')}
                    </span>
                    <span class="bt-ach-cnt">${holdersList.length} ${holdersList.length === 1 ? 'pessoa' : 'pessoas'}</span>`
                    : `<span class="bt-ach-cnt">ninguém ainda</span>`}
                </div>
              </button>`;
          }).join('')}
        </div>`;
    }
  };

  const root = document.createElement('div');
  root.id = 'rm-titles-dialog';
  root.className = 'app-dialog titles-dialog';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="app-dialog-panel titles-panel" role="dialog" aria-modal="true" aria-labelledby="titles-dialog-title">
      <div class="bt-head">
        <div class="bt-head-title">
          <h2 id="titles-dialog-title">títulos</h2>
          <span>${esc(user.handle || user.name)}</span>
        </div>
        <button type="button" class="photo-editor-icon" data-close aria-label="Fechar">${ICONS.close}</button>
      </div>
      <div class="bt-tabs" role="tablist">
        <button type="button" role="tab" class="bt-tab" data-ttab="crowns">#1 da rede</button>
        <button type="button" role="tab" class="bt-tab" data-ttab="ach">conquistas</button>
      </div>
      <div class="app-dialog-body titles-modal-body" id="titles-modal-body"></div>
    </div>`;

  document.body.appendChild(root);
  renderContent(root);

  const close = () => {
    document.removeEventListener('keydown', onKey);
    root.classList.remove('open');
    setTimeout(() => root.remove(), 180);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  root.addEventListener('click', (e) => {
    const t = e.target.closest('button, [data-close]');
    if (!t) return;
    if (t.hasAttribute('data-close')) { close(); return; }
    if (t.dataset.ttab && t.dataset.ttab !== activeTab) {
      activeTab = t.dataset.ttab;
      renderContent(root, true);
      return;
    }
    if (t.dataset.inspectAch) {
      selectedAchId = selectedAchId === t.dataset.inspectAch ? null : t.dataset.inspectAch;
      renderContent(root, true);
      root.querySelector('.titles-modal-body')?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (t.dataset.goProfile) {
      close();
      window._goToProfile?.(t.dataset.goProfile);
      return;
    }
    if (t.dataset.equipTitle && isMe) {
      popIcon(t);
      Storage.updateUser(me.id, { equippedTitle: t.dataset.equipTitle });
      invalidateTitlesCache();
      renderContent(root);
      window._refreshProfile?.();
      import('./profile.js').then(p => p.showToast('Título ativo atualizado!')).catch(() => {});
    }
  });

  if (!reducedMotion()) growFrom(root.querySelector('.app-dialog-panel'));
  requestAnimationFrame(() => root.classList.add('open'));
}

window._openTitlesModal = (uid, focusId) => openTitlesModal(uid, focusId || null);
