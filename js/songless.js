// Songless (0,1s) — inspired by playdaily.org/songless
// 5-song run (1/5 → 5/5) in Free Mode: Random (curated hits) or pick any Artist.
// Fixed Heardle/Songless steps: 0.1s → 1s → 2s → 4s → 8s → 15s, with community-adaptive fair scoring
// and 3 share channels available ONLY at the end of the 5-song run (zero emojis).

import { esc, safeUrl, jsArg, avatarInner } from './dom.js';
import * as Storage from './storage.js';
import * as sb from './supabase.js';
import { searchTracks, searchArtists, lookupArtistSongs } from './api.js';
import { getArtistImage } from './lastfm.js';
import { globalAudio, playAttr, playIcon } from './audio.js';
import { ICONS } from './icons.js';
import { animateSpring, reducedMotion, swapContent, popIcon, growFrom } from './motion.js';
import { showToast } from './profile.js';
import { attachMentionAutocomplete, mentionedIds } from './mentions.js';
import { publicOrigin } from './appPromo.js';
import {
  SONGLESS_STEPS,
  SONGLESS_MAX_TRIES,
  SONGLESS_RUN_LENGTH,
  SONGLESS_MAX_POINTS,
  formatStepSec,
  normalizeSonglessText,
  buildTrackKey,
  normalizeTrackStats,
  computeTrackFairness,
  calculateSonglessPoints,
  evaluateGuess,
  summarizeSonglessRun,
  buildSonglessShareText,
} from './songlessCore.js';

export const SONGLESS_CHALLENGE_ID = Storage.SONGLESS_CHALLENGE_ID;
export { formatStepSec };

const LOCAL_STATS_KEY = 'rmsn_songless_track_stats_v1';
const VOLUME_STORAGE_KEY = 'rmsn_songless_vol_v1';
const RECORDS_PREVIEW_COUNT = 5;

const HEADPHONES_ICON = ICONS.headphones;
const SKIP_ICON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 4 15 12 5 20 5 4"></polygon><line x1="19" y1="5" x2="19" y2="19"></line></svg>`;
const COPY_ICON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`;
const SCALE_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18"></path><path d="M5 7h14"></path><path d="M3 14l2-7 2 7a2 2 0 0 1-4 0z"></path><path d="M17 14l2-7 2 7a2 2 0 0 1-4 0z"></path></svg>`;
const SHUFFLE_ICON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"></polyline><line x1="4" y1="20" x2="21" y2="3"></line><polyline points="21 16 21 21 16 21"></polyline><line x1="15" y1="15" x2="21" y2="21"></line><line x1="4" y1="4" x2="9" y2="9"></line></svg>`;
const VOL_ON_ICON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>`;
const VOL_OFF_ICON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;

function readSavedVolume() {
  try {
    const v = Number(localStorage.getItem(VOLUME_STORAGE_KEY));
    if (Number.isFinite(v) && v >= 0 && v <= 1) return v;
  } catch { /* ignore */ }
  return 0.75;
}

let songlessVolume = readSavedVolume();
let songlessPrevVolume = songlessVolume > 0.05 ? songlessVolume : 0.75;
let showAllRecords = false;

function applySonglessVolume(vol) {
  const clamped = Math.max(0, Math.min(1, Number(vol) || 0));
  songlessVolume = clamped;
  if (clamped > 0.05) songlessPrevVolume = clamped;
  try { localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped)); } catch { /* ignore */ }
  if (run?.audio) {
    run.audio.volume = clamped;
    run.audio.muted = clamped === 0;
  }
  const btn = document.getElementById('sl-vol-btn');
  if (btn) btn.innerHTML = clamped === 0 ? VOL_OFF_ICON : VOL_ON_ICON;
  const slider = document.getElementById('sl-vol-slider');
  if (slider) slider.value = String(Math.round(clamped * 100));
}

const RANDOM_POOL = [
  { song: 'Blinding Lights', artist: 'The Weeknd' },
  { song: 'Last Nite', artist: 'The Strokes' },
  { song: 'Do I Wanna Know?', artist: 'Arctic Monkeys' },
  { song: 'Smells Like Teen Spirit', artist: 'Nirvana' },
  { song: 'Get Lucky', artist: 'Daft Punk' },
  { song: 'The Less I Know the Better', artist: 'Tame Impala' },
  { song: 'Creep', artist: 'Radiohead' },
  { song: 'Bohemian Rhapsody', artist: 'Queen' },
  { song: 'Dreams', artist: 'Fleetwood Mac' },
  { song: 'Tempo Perdido', artist: 'Legião Urbana' },
  { song: 'Azul da Cor do Mar', artist: 'Tim Maia' },
  { song: 'Feel Good Inc.', artist: 'Gorillaz' },
  { song: 'Billie Jean', artist: 'Michael Jackson' },
  { song: 'Redbone', artist: 'Childish Gambino' },
  { song: 'Nights', artist: 'Frank Ocean' },
  { song: 'See You Again', artist: 'Tyler, The Creator' },
  { song: 'HUMBLE.', artist: 'Kendrick Lamar' },
  { song: 'bad guy', artist: 'Billie Eilish' },
  { song: 'Back to Black', artist: 'Amy Winehouse' },
  { song: 'Anna Júlia', artist: 'Los Hermanos' },
  { song: 'Mas Que Nada', artist: 'Jorge Ben Jor' },
  { song: 'Mania de Você', artist: 'Rita Lee' },
  { song: 'Burguesinha', artist: 'Seu Jorge' },
  { song: 'Construção', artist: 'Chico Buarque' },
  { song: 'Só os Loucos Sabem', artist: 'Charlie Brown Jr.' },
  { song: 'Reptilia', artist: 'The Strokes' },
  { song: '505', artist: 'Arctic Monkeys' },
  { song: 'Karma Police', artist: 'Radiohead' },
  { song: 'One More Time', artist: 'Daft Punk' },
  { song: 'Borderline', artist: 'Tame Impala' },
  { song: 'Starboy', artist: 'The Weeknd' },
  { song: 'Pink + White', artist: 'Frank Ocean' },
  { song: 'EARFQUAKE', artist: 'Tyler, The Creator' },
  { song: 'Money Trees', artist: 'Kendrick Lamar' },
  { song: 'Kill Bill', artist: 'SZA' },
  { song: 'Video Games', artist: 'Lana Del Rey' },
  { song: 'Nobody', artist: 'Mitski' },
  { song: 'There Is a Light That Never Goes Out', artist: 'The Smiths' },
  { song: 'Friday I\'m in Love', artist: 'The Cure' },
  { song: 'Wonderwall', artist: 'Oasis' },
  { song: 'Yellow', artist: 'Coldplay' },
  { song: 'Misery Business', artist: 'Paramore' },
  { song: 'Hey Ya!', artist: 'Outkast' },
  { song: 'Flashing Lights', artist: 'Kanye West' },
  { song: 'Smooth Operator', artist: 'Sade' },
  { song: 'Superstition', artist: 'Stevie Wonder' },
  { song: 'Purple Rain', artist: 'Prince' },
  { song: 'Heroes', artist: 'David Bowie' },
  { song: 'Wish You Were Here', artist: 'Pink Floyd' },
  { song: 'Take on Me', artist: 'a-ha' },
  { song: 'Mr. Brightside', artist: 'The Killers' },
  { song: 'Seven Nation Army', artist: 'The White Stripes' },
  { song: 'Pumped Up Kicks', artist: 'Foster the People' },
  { song: 'Kids', artist: 'MGMT' },
  { song: 'Sweater Weather', artist: 'The Neighbourhood' },
  { song: 'Come As You Are', artist: 'Nirvana' },
  { song: 'Evidências', artist: 'Chitãozinho & Xororó' },
  { song: 'Lanterna dos Afogados', artist: 'Os Paralamas do Sucesso' },
  { song: 'Exagerado', artist: 'Cazuza' },
  { song: 'Aquarela', artist: 'Toquinho' },
];

// Active state
let selectedArtist = null; // { id, name, photo, tracks[] } or null (random)
let pendingBanner = null;  // { artist, artistId, solvedCount, totalRounds, totalPoints, by }
let recentTrackKeys = [];
let run = null;            // active 5-song run state
let lastFinalResult = null; // final run snapshot (ONLY set when all 5 songs finish)
let guessSearchTimer = null;
let guessSearchToken = 0;
let guessResultsCache = [];
let artistSearchTimer = null;
let artistSearchToken = 0;
let artistResultsCache = [];

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function readLocalTrackStatsMap() {
  try { return JSON.parse(localStorage.getItem(LOCAL_STATS_KEY) || '{}') || {}; }
  catch { return {}; }
}

function writeLocalTrackStats(trackKey, stats) {
  try {
    const map = readLocalTrackStatsMap();
    map[trackKey] = stats;
    const keys = Object.keys(map);
    if (keys.length > 200) delete map[keys[0]];
    localStorage.setItem(LOCAL_STATS_KEY, JSON.stringify(map));
  } catch { /* ignore */ }
}

function recordLocalTrackStats(trackKey, solved, stepIndex) {
  const map = readLocalTrackStatsMap();
  const prev = normalizeTrackStats(map[trackKey]);
  const next = {
    plays: prev.plays + 1,
    solves: prev.solves + (solved ? 1 : 0),
    fails: prev.fails + (solved ? 0 : 1),
    steps: [...prev.steps],
  };
  if (solved && stepIndex >= 0 && stepIndex < SONGLESS_MAX_TRIES) {
    next.steps[stepIndex] = (next.steps[stepIndex] || 0) + 1;
  }
  writeLocalTrackStats(trackKey, next);
  return next;
}

async function loadTrackFairness(trackKey) {
  const localRaw = readLocalTrackStatsMap()[trackKey];
  const remoteRaw = await sb.fetchSonglessTrackStats(trackKey).catch(() => null);
  const remote = normalizeTrackStats(remoteRaw);
  const local = normalizeTrackStats(localRaw);
  const chosen = remote.plays >= local.plays ? remote : local;
  return { stats: chosen, fairness: computeTrackFairness(chosen) };
}

function hydrateArtistPhotos(scope) {
  if (!scope) return;
  scope.querySelectorAll('[data-sl-artist-photo]').forEach(async (el) => {
    const name = el.dataset.slArtistPhoto;
    if (!name) return;
    const url = safeUrl(await getArtistImage(name).catch(() => ''));
    if (!url || !el.isConnected) return;
    const img = new Image();
    img.alt = '';
    img.decoding = 'async';
    img.onload = () => {
      if (!el.isConnected) return;
      el.replaceChildren(img);
    };
    img.src = url;
  });
}

export function setPendingSonglessBanner(banner) {
  if (!banner || typeof banner !== 'object') {
    pendingBanner = null;
    return;
  }
  pendingBanner = {
    artist: typeof banner.artist === 'string' ? banner.artist.trim().slice(0, 80) : '',
    artistId: typeof banner.artistId === 'string' ? banner.artistId.trim().slice(0, 32) : '',
    solvedCount: Math.max(0, Math.round(Number(banner.solvedCount) || 0)),
    totalRounds: Math.max(1, Math.round(Number(banner.totalRounds) || SONGLESS_RUN_LENGTH)),
    totalPoints: Math.max(0, Math.round(Number(banner.totalPoints ?? banner.points) || 0)),
    by: typeof banner.by === 'string' ? banner.by.trim().slice(0, 40) : '',
  };
  if (pendingBanner.artist) {
    selectedArtist = { id: pendingBanner.artistId || '', name: pendingBanner.artist, photo: '', tracks: null };
  }
}

export function cleanupSongless() {
  clearTimeout(guessSearchTimer);
  clearTimeout(artistSearchTimer);
  stopSnippetPlayback();
  if (run?.audio) {
    try {
      run.audio.pause();
      run.audio.removeAttribute('src');
      run.audio.load();
    } catch { /* ignore */ }
  }
  run = null;
}

function stopSnippetPlayback() {
  if (!run) return;
  if (run.rafId) {
    cancelAnimationFrame(run.rafId);
    run.rafId = 0;
  }
  if (run.stopTimer) {
    clearTimeout(run.stopTimer);
    run.stopTimer = 0;
  }
  if (run.audio) {
    try { run.audio.pause(); } catch { /* ignore */ }
  }
  run.playing = false;
  updatePlaybackUi(0);
}

function updatePlaybackUi(progressRatio = 0) {
  const playBtn = document.getElementById('sl-play-btn');
  const head = document.getElementById('sl-playhead');
  const stepSec = run ? SONGLESS_STEPS[run.stepIndex] : SONGLESS_STEPS[0];
  if (playBtn) {
    playBtn.classList.toggle('is-playing', Boolean(run?.playing));
    playBtn.innerHTML = run?.playing
      ? `${ICONS.pause}<span>Tocando ${esc(formatStepSec(stepSec))}</span>`
      : `${ICONS.play}<span>Ouvir ${esc(formatStepSec(stepSec))}</span>`;
  }
  if (head) {
    const clamped = Math.max(0, Math.min(1, progressRatio));
    head.style.transform = `scaleX(${clamped.toFixed(4)})`;
  }
}

async function resolvePoolTrack(entry) {
  const results = await searchTracks(`${entry.song} ${entry.artist}`, 6).catch(() => []);
  const normSong = normalizeSonglessText(entry.song);
  const normArtist = normalizeSonglessText(entry.artist);
  const exact = results.find(t =>
    t.previewUrl &&
    normalizeSonglessText(t.title).includes(normSong) &&
    normalizeSonglessText(t.artist).includes(normArtist.split(' ')[0])
  );
  const fallback = results.find(t => t.previewUrl);
  return exact || fallback || null;
}

async function resolveRandomRunTracks(count = SONGLESS_RUN_LENGTH) {
  const fresh = RANDOM_POOL.filter(c => !recentTrackKeys.includes(buildTrackKey(c.artist, c.song)));
  const candidates = shuffle(fresh.length >= count + 4 ? fresh : RANDOM_POOL);
  const resolved = [];
  const usedKeys = new Set();

  // Resolve in small parallel batches until we have `count` valid previews
  for (let i = 0; i < candidates.length && resolved.length < count; i += 5) {
    const batch = candidates.slice(i, i + 5);
    const tracks = await Promise.all(batch.map(c => resolvePoolTrack(c)));
    for (const t of tracks) {
      if (!t || resolved.length >= count) continue;
      const key = buildTrackKey(t.artist, t.title);
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      resolved.push(t);
    }
  }
  if (resolved.length < count) {
    throw new Error('Não foi possível carregar 5 músicas agora. Tente novamente.');
  }
  resolved.forEach(t => {
    recentTrackKeys = [buildTrackKey(t.artist, t.title), ...recentTrackKeys].slice(0, 30);
  });
  return resolved;
}

async function resolveArtistRunTracks(artist, count = SONGLESS_RUN_LENGTH) {
  if (!artist?.name) throw new Error('Escolha um artista primeiro.');
  if (!Array.isArray(artist.tracks) || !artist.tracks.length) {
    let artistId = artist.id;
    if (!artistId) {
      const matches = await searchArtists(artist.name, 5).catch(() => []);
      const exact = matches.find(m => m.name.toLowerCase() === artist.name.toLowerCase()) || matches[0];
      if (exact?.id) {
        artistId = exact.id;
        artist.id = exact.id;
        artist.name = exact.name;
      }
    }
    const raw = await lookupArtistSongs(artistId, artist.name, 140);
    const seen = new Set();
    artist.tracks = raw.filter(t => {
      if (!t?.previewUrl || !t?.title) return false;
      const n = normalizeSonglessText(t.title);
      if (!n || seen.has(n)) return false;
      seen.add(n);
      return true;
    });
    if (!artist.photo) {
      artist.photo = await getArtistImage(artist.name).catch(() => '');
    }
  }
  if (artist.tracks.length < count) {
    throw new Error(`${artist.name} tem menos de ${count} prévias disponíveis no momento.`);
  }
  const fresh = artist.tracks.filter(t => !recentTrackKeys.includes(buildTrackKey(t.artist, t.title)));
  const pool = fresh.length >= count ? fresh : artist.tracks;
  const picked = shuffle(pool).slice(0, count);
  picked.forEach(t => {
    recentTrackKeys = [buildTrackKey(t.artist, t.title), ...recentTrackKeys].slice(0, 30);
  });
  return picked;
}

function primeAudio(audioEl, url, timeoutMs = 2400) {
  return new Promise((resolve) => {
    if (!audioEl || !url) { resolve(); return; }
    let doneFlag = false;
    const finish = () => {
      if (doneFlag) return;
      doneFlag = true;
      clearTimeout(timer);
      audioEl.removeEventListener('canplaythrough', finish);
      audioEl.removeEventListener('canplay', finish);
      audioEl.removeEventListener('error', finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    audioEl.addEventListener('canplaythrough', finish, { once: true });
    audioEl.addEventListener('canplay', finish, { once: true });
    audioEl.addEventListener('error', finish, { once: true });
    audioEl.preload = 'auto';
    audioEl.playsInline = true;
    audioEl.volume = songlessVolume;
    audioEl.muted = songlessVolume === 0;
    audioEl.src = url;
    try { audioEl.load(); } catch { finish(); }
  });
}

function getQuickArtists() {
  const out = [];
  const seen = new Set();
  const add = (name, photo = '', id = '') => {
    const clean = String(name || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ id: String(id || ''), name: clean, photo: photo || '' });
  };
  try {
    const me = Storage.getActiveUser();
    const quizStats = Storage.getSpeedQuizStats(me?.id);
    Object.values(quizStats?.byArtist || {}).forEach(rec => add(rec.theme, rec.artistPhoto || '', rec.artistId || ''));
    (me?.musicStats?.topArtistsMonth || []).forEach(a => add(a?.name, a?.imageUrl || '', ''));
  } catch { /* ignore */ }
  return out.slice(0, 6);
}

function renderQuickArtistsHtml(list) {
  if (!list.length) return '';
  return `
    <div class="sq-quick-grid">
      ${list.map((a, idx) => `
        <button type="button" class="sq-quick-artist" onclick="window._pickSonglessQuickArtist(${idx})">
          <span class="sq-quick-photo" ${a.photo ? '' : `data-sl-artist-photo="${esc(a.name)}"`}>
            ${a.photo ? `<img src="${safeUrl(a.photo)}" alt="">` : ICONS.music}
          </span>
          <span class="sq-quick-name">${esc(a.name)}</span>
        </button>`).join('')}
    </div>`;
}

function renderRunProgressBarsHtml(results, currentIndex, total = SONGLESS_RUN_LENGTH) {
  return `
    <div class="sl-run-dots" aria-label="Progresso da partida">
      ${Array.from({ length: total }, (_, i) => {
    const r = results[i];
    const cls = r
      ? (r.solved ? 'is-hit' : 'is-miss')
      : (i === currentIndex ? 'is-current' : '');
    return `<span class="sl-run-dot ${cls}"></span>`;
  }).join('')}
    </div>`;
}

function renderOverviewHtml(overview) {
  const { artistRecords = [], recentAttempts = [], totalAttempts = 0 } = overview || {};
  if (!artistRecords.length && !recentAttempts.length) return '';

  const visibleRecords = showAllRecords ? artistRecords : artistRecords.slice(0, RECORDS_PREVIEW_COUNT);
  const hasMore = artistRecords.length > RECORDS_PREVIEW_COUNT;

  const recordsHtml = artistRecords.length ? `
    <div class="sq-section sq-record-box">
      <div class="sq-section-head">
        <h3>${ICONS.trophy} <span>${artistRecords.length === 1 ? 'Recorde' : 'Recordes'}</span></h3>
        <span class="sq-section-count">${artistRecords.length} ${artistRecords.length === 1 ? 'modo' : 'modos'}</span>
      </div>
      <div class="sq-leaderboard sq-records-list">
        ${visibleRecords.map((rec, idx) => {
    const photoUrl = safeUrl(rec.artistPhoto || '');
    const playArg = rec.isRandom ? '' : rec.artist;
    return `
            <div class="sq-attempt-row sq-record-row${idx === 0 && artistRecords.length > 1 ? ' is-overall-best' : ''}${rec.isMe ? ' is-me' : ''}">
              <div class="sq-record-avatars">
                <button type="button" class="sq-record-user-avatar" onclick="window._goToProfile(${jsArg(rec.userId)})" title="${esc(rec.name)}" aria-label="Perfil de ${esc(rec.name)}">
                  ${avatarInner(rec.avatar, rec.name)}
                </button>
                <button type="button" class="sq-record-artist-avatar" ${!rec.isRandom && !photoUrl ? `data-sl-artist-photo="${esc(rec.artist)}"` : ''} onclick="window._playSonglessFromHistory(${jsArg(playArg)}, ${jsArg(rec.artistId)}, ${jsArg(photoUrl)})" title="Jogar ${esc(rec.artist)}" aria-label="Jogar ${esc(rec.artist)}">
                  ${rec.isRandom ? SHUFFLE_ICON : (photoUrl ? `<img src="${photoUrl}" alt="${esc(rec.artist)}">` : ICONS.music)}
                </button>
              </div>
              <div class="sq-record-meta">
                <button type="button" class="sq-record-user-name" onclick="window._goToProfile(${jsArg(rec.userId)})">
                  <strong>${esc(rec.name)}</strong>
                </button>
                <button type="button" class="sq-attempt-artist-link sq-record-artist-btn" onclick="window._playSonglessFromHistory(${jsArg(playArg)}, ${jsArg(rec.artistId)}, ${jsArg(photoUrl)})">
                  ${esc(rec.artist)}
                </button>
              </div>
              <div class="sq-lb-score">
                <strong>${rec.solvedCount}/${rec.totalRounds} acertos</strong>
                <small>${rec.totalPoints} pts</small>
              </div>
              <div class="sq-record-actions">
                <button type="button" class="sq-row-play-btn" title="Jogar ${esc(rec.artist)}" aria-label="Jogar ${esc(rec.artist)}" onclick="window._playSonglessFromHistory(${jsArg(playArg)}, ${jsArg(rec.artistId)}, ${jsArg(photoUrl)})">
                  ${ICONS.play}
                </button>
              </div>
            </div>`;
  }).join('')}
      </div>
      ${hasMore ? `
        <button type="button" class="sq-expand-records-btn" onclick="window._toggleSonglessRecords()">
          ${showAllRecords ? 'Mostrar menos' : `Ver todos (${artistRecords.length})`}
        </button>` : ''}
    </div>` : '';

  const attemptsHtml = recentAttempts.length ? `
    <div class="sq-section">
      <div class="sq-section-head">
        <h3><span>Histórico</span></h3>
        <span class="sq-section-count">${totalAttempts} ${totalAttempts === 1 ? 'partida' : 'partidas'}</span>
      </div>
      <div class="sq-leaderboard">
        ${recentAttempts.map((item, idx) => {
    const playArg = item.isRandom ? '' : item.artist;
    const photoUrl = safeUrl(item.artistPhoto || '');
    return `
            <div class="sq-attempt-row sq-record-row sl-history-row${item.isMe ? ' is-me' : ''}" role="button" tabindex="0" onclick="window._openSonglessHistoryDetail(${idx})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window._openSonglessHistoryDetail(${idx});}" title="Ver músicas desta partida">
              <div class="sq-record-avatars">
                <button type="button" class="sq-record-user-avatar" onclick="event.stopPropagation();window._goToProfile(${jsArg(item.userId)})" title="${esc(item.name)}" aria-label="Perfil de ${esc(item.name)}">
                  ${avatarInner(item.avatar, item.name)}
                </button>
                <button type="button" class="sq-record-artist-avatar" ${!item.isRandom && !photoUrl ? `data-sl-artist-photo="${esc(item.artist)}"` : ''} onclick="event.stopPropagation();window._playSonglessFromHistory(${jsArg(playArg)}, ${jsArg(item.artistId)}, ${jsArg(photoUrl)})" title="Jogar ${esc(item.artist)}" aria-label="Jogar ${esc(item.artist)}">
                  ${item.isRandom ? SHUFFLE_ICON : (photoUrl ? `<img src="${photoUrl}" alt="${esc(item.artist)}">` : ICONS.music)}
                </button>
              </div>
              <div class="sq-record-meta">
                <strong class="sl-history-name">${esc(item.name)}</strong>
                <span class="sq-attempt-artist">${esc(item.artist)}</span>
              </div>
              <div class="sq-lb-score">
                <strong>${item.solvedCount}/${item.totalRounds} acertos</strong>
                <small>${item.totalPoints} pts</small>
              </div>
              <div class="sq-record-actions">
                ${item.isMe ? `<button type="button" class="sq-row-share-btn" title="Compartilhar resultado" aria-label="Compartilhar resultado" onclick="event.stopPropagation();window._shareSavedSongless(${jsArg({
      artist: item.isRandom ? '' : item.artist,
      artistId: item.artistId,
      artistPhoto: item.artistPhoto,
      solvedCount: item.solvedCount,
      totalRounds: item.totalRounds,
      totalPoints: item.totalPoints,
      maxPoints: item.maxPoints,
      adaptedCount: item.adaptedCount,
      statuses: item.statuses,
      tracks: item.tracks,
    })})">${ICONS.share}</button>` : ''}
                <span class="sl-history-chevron" aria-hidden="true">${ICONS.chevronRight}</span>
              </div>
            </div>`;
  }).join('')}
      </div>
    </div>` : '';

  window._slRecentAttempts = recentAttempts;
  return `${recordsHtml}${attemptsHtml}`;
}

// ──────────────────────────────────────────
// MAIN ENTRY POINT (MODO LIVRE · 5 MÚSICAS)
// ──────────────────────────────────────────

export function renderSonglessChallenge(container = document.getElementById('questions-grid')) {
  if (!container) return;
  cleanupSongless();

  const stats = Storage.getSonglessStats();
  const overview = Storage.getSonglessOverview();

  const bannerHtml = pendingBanner ? `
    <div class="sl-challenge-banner">
      <div class="sl-banner-icon" aria-hidden="true">${HEADPHONES_ICON}</div>
      <div class="sl-banner-body">
        <strong>${pendingBanner.by ? `${esc(pendingBanner.by)} compartilhou no Songless` : 'Desafio Songless'}</strong>
        <span>${pendingBanner.solvedCount}/${pendingBanner.totalRounds} acertos · ${pendingBanner.totalPoints} pts${pendingBanner.artist ? ` · ${esc(pendingBanner.artist)}` : ''}</span>
      </div>
      <button type="button" class="sq-banner-dismiss" onclick="window._dismissSonglessBanner()" aria-label="Fechar">${ICONS.close}</button>
    </div>` : '';

  container.innerHTML = `
    <div class="sl-wrap" id="sl-root">
      ${bannerHtml}
      <div class="sl-card">
        <div class="sl-topbar">
          <div class="sl-title-group">
            <span class="sl-kicker">${HEADPHONES_ICON}<span>Songless</span></span>
            <span class="sl-sub-chip">${SONGLESS_RUN_LENGTH} músicas · 0,5s</span>
          </div>
          <div class="sl-stats-mini">
            ${stats.bestPoints > 0 ? `<span class="sl-pts-chip">Recorde ${stats.bestPoints} pts</span>` : ''}
          </div>
        </div>

        <div id="sl-stage-host"></div>
      </div>
      <div id="sl-overview-host">${renderOverviewHtml(overview)}</div>
    </div>`;

  const host = document.getElementById('sl-stage-host');
  if (host) renderFreeLobby(host);
  hydrateArtistPhotos(container);
}

function renderFreeLobby(host) {
  const quickArtists = getQuickArtists();
  window._slQuickArtists = quickArtists;

  host.innerHTML = `
    <div class="sl-free-lobby">
      <p class="sl-free-desc">
        Partida de <strong>${SONGLESS_RUN_LENGTH} músicas</strong> começando em <strong>0,5s</strong>. Até <strong>1s</strong> vale <strong>1000 pts</strong>; acima de 1s perde pontos — e intros difíceis adaptam automaticamente para ficar justo.
      </p>

      <button type="button" class="sq-start-btn" onclick="window._startSonglessFree('random')">
        ${SHUFFLE_ICON}<span>Jogar Aleatório (${SONGLESS_RUN_LENGTH} músicas)</span>
      </button>

      ${selectedArtist ? `
        <button type="button" class="sl-free-choice" onclick="window._startSonglessFree('artist')">
          <span class="sl-free-choice-icon" ${selectedArtist.photo ? '' : `data-sl-artist-photo="${esc(selectedArtist.name)}"`}>
            ${selectedArtist.photo ? `<img src="${safeUrl(selectedArtist.photo)}" alt="">` : ICONS.music}
          </span>
          <span class="sl-free-choice-meta">
            <strong>Jogar ${esc(selectedArtist.name)}</strong>
            <span>Nova partida de ${SONGLESS_RUN_LENGTH} músicas deste artista</span>
          </span>
          <span class="sl-free-choice-arrow">${ICONS.chevronRight}</span>
        </button>` : ''}

      <div class="sl-artist-picker">
        <label class="sq-search-field">
          ${ICONS.search}
          <input
            id="sl-artist-search-input"
            type="search"
            autocomplete="off"
            placeholder="Ou digite um artista para jogar..."
            oninput="window._searchSonglessArtist(this.value)"
          >
        </label>
        <div id="sl-artist-results">
          ${renderQuickArtistsHtml(quickArtists)}
        </div>
      </div>
    </div>`;

  hydrateArtistPhotos(host);
}

// ──────────────────────────────────────────
// 5-SONG RUN ENGINE (1/5 → 5/5)
// ──────────────────────────────────────────

function setOverviewVisible(show) {
  const ov = document.getElementById('sl-overview-host');
  if (!ov) return;
  if (show) {
    ov.hidden = false;
    ov.innerHTML = renderOverviewHtml(Storage.getSonglessOverview());
    hydrateArtistPhotos(ov);
  } else {
    ov.hidden = true;
  }
}

async function startRun(host, { artist = null } = {}) {
  cleanupSongless();
  lastFinalResult = null;
  setOverviewVisible(false);
  try { globalAudio.pause(); } catch { /* ignore */ }

  host.innerHTML = `
    <div class="sl-loading" aria-busy="true">
      <div class="sl-loading-spinner"></div>
      <span>Preparando ${SONGLESS_RUN_LENGTH} músicas…</span>
    </div>`;

  let tracks;
  try {
    tracks = artist
      ? await resolveArtistRunTracks(artist, SONGLESS_RUN_LENGTH)
      : await resolveRandomRunTracks(SONGLESS_RUN_LENGTH);
  } catch (err) {
    host.innerHTML = `
      <div class="sl-error-box">
        <p>${esc(err?.message || 'Não foi possível carregar as músicas.')}</p>
        <button type="button" class="sq-start-btn" onclick="window._retrySonglessRound()">Tentar de novo</button>
        <button type="button" class="sl-text-link" onclick="window._backToSonglessFreeLobby()">Voltar</button>
      </div>`;
    return;
  }

  if (!host.isConnected) return;

  run = {
    artistObj: artist || null,
    tracks,
    roundIndex: 0,
    results: [],       // completed per-song results (0..5)
    audio: new Audio(),
    fairness: null,
    trackKey: '',
    stepIndex: 0,
    attempts: [],
    selectedGuess: null,
    playing: false,
    roundFinished: false,
    rafId: 0,
    stopTimer: 0,
  };

  await loadCurrentRound(host);
}

async function loadCurrentRound(host) {
  if (!run || !host) return;
  stopSnippetPlayback();
  const target = run.tracks[run.roundIndex];
  if (!target) return;

  host.innerHTML = `
    <div class="sl-loading" aria-busy="true">
      <div class="sl-loading-spinner"></div>
      <span>Carregando música ${run.roundIndex + 1}/${run.tracks.length}…</span>
    </div>`;

  const trackKey = buildTrackKey(target.artist, target.title);
  const [fairInfo] = await Promise.all([
    loadTrackFairness(trackKey),
    primeAudio(run.audio, target.previewUrl, 2500),
  ]);

  if (!run || !host.isConnected) return;

  run.trackKey = trackKey;
  run.fairness = fairInfo.fairness;
  run.stepIndex = 0;
  run.attempts = [];
  run.selectedGuess = null;
  run.roundFinished = false;
  run.playing = false;

  renderActiveRound(host);
}

function renderActiveRound(host) {
  if (!run || !host) return;
  const { artistObj, tracks, roundIndex, results, stepIndex, attempts, fairness, selectedGuess } = run;
  const totalRounds = tracks.length;
  const accumulatedPts = results.reduce((sum, r) => sum + (r.points || 0), 0);

  const curSec = SONGLESS_STEPS[stepIndex];
  const curPts = calculateSonglessPoints({ solved: true, stepIndex, graceStep: fairness.graceStep });
  const isLastStep = stepIndex >= SONGLESS_MAX_TRIES - 1;
  const nextSec = !isLastStep ? SONGLESS_STEPS[stepIndex + 1] : null;
  const nextPts = !isLastStep ? calculateSonglessPoints({ solved: true, stepIndex: stepIndex + 1, graceStep: fairness.graceStep }) : 0;
  const ptsDiff = curPts - nextPts;

  const modeLabel = artistObj?.name ? artistObj.name : 'Aleatório';

  const skipLabel = isLastStep
    ? 'Desistir desta música'
    : ptsDiff === 0
      ? `Mais tempo → ${formatStepSec(nextSec)} (sem perda)`
      : `Mais tempo → ${formatStepSec(nextSec)} (-${ptsDiff} pts)`;

  const attemptsHtml = SONGLESS_STEPS.map((sec, i) => {
    const a = attempts[i];
    const isCurrent = i === stepIndex;
    const cls = a ? `is-${a.status}` : (isCurrent ? 'is-current' : 'is-future');
    const icon = a
      ? (a.status === 'hit' ? ICONS.check : a.status === 'artist' ? ICONS.music : a.status === 'skip' ? SKIP_ICON : ICONS.close)
      : (isCurrent ? ICONS.play : '');
    const text = a
      ? a.label
      : (isCurrent ? `Tentativa ${i + 1} · ouvindo ${formatStepSec(sec)}` : formatStepSec(sec));
    return `
      <div class="sl-attempt-slot ${cls}">
        <span class="sl-slot-step">${esc(formatStepSec(sec))}</span>
        <span class="sl-slot-text">${esc(text)}</span>
        <span class="sl-slot-icon" aria-hidden="true">${icon}</span>
      </div>`;
  }).join('');

  const totalVisualUnits = [10, 14, 15, 19, 21, 21];
  const unlockedPct = totalVisualUnits.slice(0, stepIndex + 1).reduce((a, b) => a + b, 0);
  const gracePct = totalVisualUnits.slice(0, fairness.graceStep + 1).reduce((a, b) => a + b, 0);

  host.innerHTML = `
    <div class="sl-stage" id="sl-stage">
      <div class="sl-stage-head">
        <div class="sl-stage-left">
          <button type="button" class="sq-nav-back-btn" onclick="window._backToSonglessFreeLobby()" aria-label="Sair da partida" title="Sair">
            ${ICONS.chevronLeft}
          </button>
          <div class="sl-stage-heading">
            <span class="sl-stage-mode">${esc(modeLabel)}</span>
            <span class="sl-run-counter">Música <strong>${roundIndex + 1}/${totalRounds}</strong> · ${accumulatedPts} pts acumulados</span>
          </div>
        </div>
        <div class="sl-stage-points${stepIndex > fairness.graceStep ? ' is-losing' : ''}">
          <strong>+${curPts} pts</strong>
          <span>${stepIndex <= fairness.graceStep ? `sem perda até ${formatStepSec(fairness.graceSec)}` : 'perdendo pontos'}</span>
        </div>
      </div>

      ${renderRunProgressBarsHtml(results, roundIndex, totalRounds)}

      ${fairness.adapted ? `
        <div class="sl-fairness-pill" title="A comunidade precisou de mais tempo nesta música, então a pontuação foi adaptada automaticamente.">
          ${SCALE_ICON}
          <span><strong>Pontuação adaptada:</strong> ${esc(fairness.reason)}</span>
        </div>` : ''}

      <div class="sl-attempts" id="sl-attempts">
        ${attemptsHtml}
      </div>

      <div class="sl-timeline-wrap">
        <div class="sl-timeline-track" aria-label="Linha do tempo do áudio desbloqueado">
          <div class="sl-timeline-unlocked" style="width:${unlockedPct}%">
            <div class="sl-timeline-playhead" id="sl-playhead"></div>
          </div>
          <div class="sl-timeline-grace-mark" style="left:${gracePct}%" title="Limite sem perda: ${esc(formatStepSec(fairness.graceSec))}"></div>
          <div class="sl-timeline-dividers">
            ${totalVisualUnits.map((w, i) => `
              <span class="sl-seg${i <= stepIndex ? ' is-open' : ''}${i > fairness.graceStep ? ' is-penalty' : ''}" style="width:${w}%">
                <em>${esc(formatStepSec(SONGLESS_STEPS[i]))}</em>
              </span>`).join('')}
          </div>
        </div>
      </div>

      <div class="sl-audio-controls">
        <button type="button" class="sl-play-btn" id="sl-play-btn" onclick="window._toggleSonglessPlay()">
          ${ICONS.play}<span>Ouvir ${esc(formatStepSec(curSec))}</span>
        </button>
        <button type="button" class="sl-skip-btn${isLastStep ? ' is-giveup' : ''}" onclick="window._skipSonglessStep()">
          ${SKIP_ICON}<span>${esc(skipLabel)}</span>
        </button>
      </div>

      <div class="sl-volume-row">
        <button type="button" class="sl-vol-btn" id="sl-vol-btn" onclick="window._toggleSonglessMute()" aria-label="Alternar som" title="Som">
          ${songlessVolume === 0 ? VOL_OFF_ICON : VOL_ON_ICON}
        </button>
        <input
          type="range"
          id="sl-vol-slider"
          class="sl-vol-slider"
          min="0"
          max="100"
          value="${Math.round(songlessVolume * 100)}"
          aria-label="Volume do Songless"
          oninput="window._setSonglessVolume(this.value)"
        >
      </div>

      <div class="sl-guess-box">
        ${selectedGuess ? `
          <div class="sl-selected-chip">
            ${selectedGuess.artwork ? `<img src="${safeUrl(selectedGuess.artwork)}" alt="">` : ''}
            <span class="sl-selected-meta">
              <strong>${esc(selectedGuess.title)}</strong>
              <span>${esc(selectedGuess.artist)}</span>
            </span>
            <button type="button" class="sl-clear-sel" onclick="window._clearSonglessSelection()" aria-label="Limpar">${ICONS.close}</button>
          </div>` : `
          <label class="sq-search-field sl-guess-field">
            ${ICONS.search}
            <input
              id="sl-guess-input"
              type="search"
              autocomplete="off"
              placeholder="${artistObj?.name ? `Buscar música de ${esc(artistObj.name)}...` : 'Digite a música ou artista...'}"
              oninput="window._searchSonglessGuess(this.value)"
            >
          </label>
          <div class="sl-guess-dropdown" id="sl-guess-dropdown" hidden></div>`}

        <button type="button" class="sq-start-btn sl-submit-btn" id="sl-submit-btn" ${selectedGuess ? '' : 'disabled'} onclick="window._submitSonglessGuess()">
          ${ICONS.check}<span>Chutar</span>
        </button>
      </div>
    </div>`;

  if (!reducedMotion()) {
    const stageEl = document.getElementById('sl-stage');
    if (stageEl) animateSpring(stageEl, [{ opacity: 0.7 }, { opacity: 1 }], 'smooth');
  }
}

function toggleSnippetPlay() {
  if (!run || run.roundFinished) return;
  if (run.playing) {
    stopSnippetPlayback();
    return;
  }
  const { audio, stepIndex } = run;
  const maxSec = SONGLESS_STEPS[stepIndex];
  try { globalAudio.pause(); } catch { /* ignore */ }

  stopSnippetPlayback();
  run.playing = true;
  updatePlaybackUi(0);

  try { audio.currentTime = 0; } catch { /* ignore */ }
  const startedPerf = performance.now();
  const playPromise = audio.play();
  if (playPromise?.catch) {
    playPromise.catch(() => {
      stopSnippetPlayback();
      showToast('Toque novamente para ativar o som.');
    });
  }

  const endPlayback = () => {
    if (!run) return;
    stopSnippetPlayback();
  };

  run.stopTimer = setTimeout(endPlayback, Math.round(maxSec * 1000) + 25);

  const tick = (now) => {
    if (!run || !run.playing) return;
    const elapsedSec = Math.max(audio.currentTime || 0, (now - startedPerf) / 1000);
    const ratio = Math.min(1, elapsedSec / maxSec);
    updatePlaybackUi(ratio);
    if (elapsedSec >= maxSec) {
      endPlayback();
      return;
    }
    run.rafId = requestAnimationFrame(tick);
  };
  run.rafId = requestAnimationFrame(tick);
}

function handleSkipStep() {
  if (!run || run.roundFinished) return;
  stopSnippetPlayback();
  const stepSec = SONGLESS_STEPS[run.stepIndex];
  const isLast = run.stepIndex >= SONGLESS_MAX_TRIES - 1;
  run.attempts.push({
    status: 'skip',
    label: isLast ? 'Desistiu' : `Pulou (${formatStepSec(stepSec)})`,
    stepSec,
  });
  run.selectedGuess = null;
  if (isLast) {
    completeCurrentRound(false, -1);
    return;
  }
  run.stepIndex += 1;
  const host = document.getElementById('sl-stage-host');
  if (host) renderActiveRound(host);
}

function handleSubmitGuess() {
  if (!run || run.roundFinished || !run.selectedGuess) return;
  stopSnippetPlayback();
  const target = run.tracks[run.roundIndex];
  const guess = run.selectedGuess;
  const stepIndex = run.stepIndex;
  const stepSec = SONGLESS_STEPS[stepIndex];
  const verdict = evaluateGuess(guess, target);

  if (verdict === 'correct') {
    run.attempts.push({
      status: 'hit',
      label: `${guess.title} — ${guess.artist}`,
      stepSec,
    });
    completeCurrentRound(true, stepIndex);
    return;
  }

  const status = verdict === 'artist' ? 'artist' : 'miss';
  run.attempts.push({
    status,
    label: status === 'artist'
      ? `Artista certo · ${guess.title}`
      : `${guess.title} — ${guess.artist}`,
    stepSec,
  });
  run.selectedGuess = null;

  if (stepIndex >= SONGLESS_MAX_TRIES - 1) {
    completeCurrentRound(false, -1);
    return;
  }

  run.stepIndex += 1;
  const host = document.getElementById('sl-stage-host');
  if (host) renderActiveRound(host);
}

async function completeCurrentRound(solved, solvedStepIndex) {
  if (!run || run.roundFinished) return;
  run.roundFinished = true;
  stopSnippetPlayback();

  const target = run.tracks[run.roundIndex];
  const trackKey = run.trackKey;
  const localUpdated = recordLocalTrackStats(trackKey, solved, solvedStepIndex);
  let effectiveFairness = run.fairness;

  const remoteUpdated = await sb.recordSonglessTrackAttempt({
    trackKey,
    song: target.title,
    artist: target.artist,
    solved,
    stepIndex: solvedStepIndex,
  }).catch(() => null);

  const mergedStats = normalizeTrackStats(remoteUpdated || localUpdated);
  if (remoteUpdated) writeLocalTrackStats(trackKey, mergedStats);
  const postFairness = computeTrackFairness(mergedStats);
  if (postFairness.graceStep > effectiveFairness.graceStep) {
    effectiveFairness = postFairness;
  }

  const seconds = solved ? SONGLESS_STEPS[solvedStepIndex] : SONGLESS_STEPS[SONGLESS_MAX_TRIES - 1];
  const points = calculateSonglessPoints({
    solved,
    stepIndex: solvedStepIndex,
    graceStep: effectiveFairness.graceStep,
  });

  const roundResult = {
    solved,
    stepIndex: solved ? solvedStepIndex : -1,
    seconds,
    points,
    adapted: effectiveFairness.adapted,
    graceSec: effectiveFairness.graceSec,
    track: target,
    title: target.title,
    artist: target.artist,
    artwork: target.artwork || target.artworkThumb || '',
    previewUrl: target.previewUrl || '',
  };
  run.results.push(roundResult);

  const host = document.getElementById('sl-stage-host');
  if (!host || !host.isConnected) return;

  const isLastRound = run.roundIndex >= run.tracks.length - 1;
  if (isLastRound) {
    finishRun(host);
  } else {
    renderBetweenRoundCard(host, roundResult);
  }
}

function renderBetweenRoundCard(host, roundResult) {
  if (!run) return;
  const { results, tracks, roundIndex } = run;
  const totalRounds = tracks.length;
  const accumulatedPts = results.reduce((sum, r) => sum + (r.points || 0), 0);
  const art = safeUrl(roundResult.artwork || '');
  const trackObj = {
    title: roundResult.title,
    artist: roundResult.artist,
    artwork: art,
    previewUrl: roundResult.previewUrl,
  };
  const headline = roundResult.solved
    ? (roundResult.stepIndex === 0 ? 'Acertou em 0,5s!' : `Acertou em ${formatStepSec(roundResult.seconds)}!`)
    : 'Não acertou esta música';

  host.innerHTML = `
    <div class="sl-result sl-between-round" id="sl-between-round">
      <div class="sl-stage-head">
        <span class="sl-run-counter">Música <strong>${roundIndex + 1}/${totalRounds}</strong> concluída</span>
        <span class="sl-pts-chip">${accumulatedPts} pts no total</span>
      </div>

      ${renderRunProgressBarsHtml(results, -1, totalRounds)}

      <div class="sl-result-head">
        <span class="sl-result-badge ${roundResult.solved ? 'is-win' : 'is-loss'}">
          ${roundResult.solved ? ICONS.check : ICONS.close}
          <span>${esc(headline)}</span>
        </span>
        <div class="sl-result-points">+${roundResult.points} <span>pts</span></div>
        ${roundResult.adapted ? `
          <div class="sl-fairness-pill">
            ${SCALE_ICON}
            <span>Pontuação adaptada (sem perda até ${esc(formatStepSec(roundResult.graceSec))})</span>
          </div>` : ''}
      </div>

      <div class="sl-reveal-card">
        ${art ? `<img class="sl-reveal-art" src="${art}" alt="">` : `<span class="sl-reveal-art sl-reveal-art-fallback">${ICONS.music}</span>`}
        <div class="sl-reveal-meta">
          <strong>${esc(roundResult.title)}</strong>
          <span>${esc(roundResult.artist)}</span>
        </div>
        <button type="button" class="daily-lyric-play" ${playAttr(trackObj)} onclick="window._playTrack(${jsArg(trackObj)})" aria-label="Ouvir ${esc(roundResult.title)}">
          ${playIcon(trackObj)}
        </button>
      </div>

      <button type="button" class="sq-start-btn" onclick="window._nextSonglessRound()">
        <span>Próxima música (${roundIndex + 2}/${totalRounds})</span>${ICONS.chevronRight}
      </button>
    </div>`;

  if (!reducedMotion()) {
    const el = document.getElementById('sl-between-round');
    if (el) animateSpring(el, [{ opacity: 0, transform: 'translate3d(0,10px,0)' }, { opacity: 1, transform: 'none' }], 'smooth');
  }
}

function finishRun(host) {
  if (!run) return;
  const { artistObj, results } = run;
  const summary = summarizeSonglessRun(results);

  const tracks = results.map(r => ({
    title: r.title,
    artist: r.artist,
    artwork: r.artwork || '',
    solved: Boolean(r.solved),
  }));

  const finalResult = {
    mode: 'free',
    solvedCount: summary.solvedCount,
    totalRounds: summary.totalRounds,
    totalPoints: summary.totalPoints,
    maxPoints: summary.maxPoints,
    adaptedCount: summary.adaptedCount,
    statuses: summary.statuses,
    artist: artistObj?.name || '',
    artistId: artistObj?.id || '',
    artistPhoto: artistObj?.photo || '',
    tracks,
    rounds: results,
    postedToFeed: false,
  };

  Storage.recordSonglessResult(finalResult);
  lastFinalResult = finalResult;
  pendingBanner = null;
  cleanupSongless();

  renderFinalRunScreen(host, finalResult);
  setOverviewVisible(true);
}

function renderFinalRunScreen(host, result) {
  const stats = Storage.getSonglessStats();
  const modeLabel = result.artist ? result.artist : 'Aleatório';

  host.innerHTML = `
    <div class="sl-result" id="sl-result">
      <div class="sl-result-head">
        <span class="sl-result-badge ${result.solvedCount > 0 ? 'is-win' : 'is-loss'}">
          ${ICONS.trophy}
          <span>Partida concluída · ${esc(modeLabel)}</span>
        </span>
        <div class="sl-result-points">${result.totalPoints} <span>/ ${result.maxPoints} pts</span></div>
        <div class="sl-result-ratio"><strong>${result.solvedCount}/${result.totalRounds}</strong> acertos</div>
        ${renderRunProgressBarsHtml(result.rounds, -1, result.totalRounds)}
        ${result.adaptedCount > 0 ? `
          <div class="sl-fairness-pill">
            ${SCALE_ICON}
            <span>Pontuação adaptada em ${result.adaptedCount} ${result.adaptedCount === 1 ? 'música difícil' : 'músicas difíceis'}</span>
          </div>` : ''}
      </div>

      <div class="sq-share-row">
        <button type="button" class="sq-share-btn" onclick="window._copySonglessResult(this)">
          ${COPY_ICON}<span>Copiar</span>
        </button>
        <button type="button" class="sq-share-btn" onclick="window._openSonglessChatShare()">
          ${ICONS.chat}<span>Chat</span>
        </button>
        <button type="button" class="sq-share-btn is-accent" id="sl-share-post-btn" onclick="window._openSonglessPostModal()">
          ${ICONS.send}<span>Postar</span>
        </button>
      </div>

      <div class="sl-free-result-actions">
        <button type="button" class="sq-start-btn" onclick="window._startSonglessFree(${jsArg(result.artist ? 'artist' : 'random')})">
          ${ICONS.refresh}<span>Jogar de novo${result.artist ? ` (${esc(result.artist)})` : ''}</span>
        </button>
        <button type="button" class="sq-change-artist-btn is-wide" onclick="window._backToSonglessFreeLobby()">
          ${ICONS.search}<span>Trocar artista / modo</span>
        </button>
      </div>

      <div class="sl-final-breakdown">
        ${result.rounds.map((r, idx) => {
    const art = safeUrl(r.artwork || '');
    const trackObj = { title: r.title, artist: r.artist, artwork: art, previewUrl: r.previewUrl };
    return `
            <div class="sq-breakdown-row ${r.solved ? 'is-hit' : 'is-miss'}">
              <span class="sq-bd-num">${idx + 1}</span>
              ${art ? `<img class="sq-bd-art" src="${art}" alt="" loading="lazy">` : `<span class="sq-bd-art sq-option-art-fallback">${ICONS.music}</span>`}
              <div class="sq-bd-info">
                <strong>${esc(r.title)}</strong>
                <span class="sl-bd-sub">${esc(r.artist)} · ${r.solved ? `${esc(formatStepSec(r.seconds))} · ${r.points} pts` : 'Não acertou'}</span>
              </div>
              <span class="sq-bd-status" aria-label="${r.solved ? 'Acertou' : 'Errou'}">${r.solved ? ICONS.check : ICONS.close}</span>
              <button type="button" class="sq-bd-play" ${playAttr(trackObj)} onclick="window._playTrack(${jsArg(trackObj)})" aria-label="Ouvir ${esc(r.title)}">
                ${playIcon(trackObj)}
              </button>
            </div>`;
  }).join('')}
      </div>

      ${stats.gamesPlayed > 0 ? `
        <div class="sl-mini-stats-bar">
          <div><strong>${stats.gamesPlayed}</strong><span>Partidas</span></div>
          <div><strong>${stats.solvedCount}</strong><span>Acertos</span></div>
          <div><strong>${stats.bestPoints}</strong><span>Recorde</span></div>
        </div>` : ''}
    </div>`;

  if (!reducedMotion()) {
    const el = document.getElementById('sl-result');
    if (el) animateSpring(el, [{ opacity: 0, transform: 'translate3d(0,12px,0)' }, { opacity: 1, transform: 'none' }], 'smooth');
  }
}

// ──────────────────────────────────────────
// AUTOCOMPLETE SEARCH (GUESS & ARTIST)
// ──────────────────────────────────────────

function onGuessInput(raw) {
  clearTimeout(guessSearchTimer);
  const dd = document.getElementById('sl-guess-dropdown');
  if (!dd || !run) return;
  const q = String(raw || '').trim();
  const token = ++guessSearchToken;

  if (q.length < 2) {
    dd.hidden = true;
    dd.innerHTML = '';
    return;
  }

  if (run.artistObj?.tracks?.length) {
    const normQ = normalizeSonglessText(q);
    const matches = run.artistObj.tracks
      .filter(t => normalizeSonglessText(`${t.title} ${t.artist}`).includes(normQ))
      .slice(0, 7);
    guessResultsCache = matches;
    paintGuessDropdown(dd, matches);
    return;
  }

  dd.hidden = false;
  dd.innerHTML = `<div class="sl-dd-status">Buscando…</div>`;

  guessSearchTimer = setTimeout(async () => {
    const found = await searchTracks(q, 7).catch(() => []);
    if (token !== guessSearchToken || !dd.isConnected) return;
    guessResultsCache = found;
    paintGuessDropdown(dd, found);
  }, 240);
}

function paintGuessDropdown(dd, list) {
  if (!list.length) {
    dd.hidden = false;
    dd.innerHTML = `<div class="sl-dd-status">Nenhuma música encontrada</div>`;
    return;
  }
  dd.hidden = false;
  dd.innerHTML = list.map((t, idx) => `
    <button type="button" class="sl-dd-row" onclick="window._pickSonglessGuess(${idx})">
      ${t.artwork ? `<img src="${safeUrl(t.artwork)}" alt="">` : `<span class="sl-dd-fallback">${ICONS.music}</span>`}
      <span class="sl-dd-meta">
        <strong>${esc(t.title)}</strong>
        <span>${esc(t.artist)}</span>
      </span>
    </button>`).join('');
}

function onArtistSearchInput(raw) {
  clearTimeout(artistSearchTimer);
  const resEl = document.getElementById('sl-artist-results');
  if (!resEl) return;
  const q = String(raw || '').trim();
  const token = ++artistSearchToken;

  if (!q) {
    resEl.innerHTML = renderQuickArtistsHtml(window._slQuickArtists || []);
    hydrateArtistPhotos(resEl);
    return;
  }

  if (q.length < 2) {
    resEl.innerHTML = `<div class="sq-search-status">Continue digitando para buscar…</div>`;
    return;
  }

  resEl.innerHTML = `<div class="sq-search-status">Buscando…</div>`;
  artistSearchTimer = setTimeout(async () => {
    const list = await searchArtists(q, 8).catch(() => []);
    if (token !== artistSearchToken || !resEl.isConnected) return;
    artistResultsCache = list;
    if (!list.length) {
      resEl.innerHTML = `<div class="sq-search-status">Nenhum artista encontrado</div>`;
      return;
    }
    resEl.innerHTML = `
      <div class="sq-artist-list">
        ${list.map((a, idx) => `
          <button type="button" class="sq-artist-row" onclick="window._chooseSonglessArtist(${idx})">
            <span class="sq-artist-row-photo" data-sl-artist-photo="${esc(a.name)}">${ICONS.music}</span>
            <span class="sq-artist-row-info">
              <strong>${esc(a.name)}</strong>
              ${a.genre ? `<span>${esc(a.genre)}</span>` : ''}
            </span>
            <span class="sq-artist-row-arrow" aria-hidden="true">${ICONS.chevronRight}</span>
          </button>`).join('')}
      </div>`;
    hydrateArtistPhotos(resEl);
  }, 220);
}

// ──────────────────────────────────────────
// 3 SHARE FLOWS (ONLY AT FINAL RUN SCREEN, ZERO EMOJIS)
// ──────────────────────────────────────────

function buildShareUrl(res) {
  const me = Storage.getActiveUser();
  const params = new URLSearchParams();
  if (res.artist) params.set('artist', res.artist);
  if (res.artistId) params.set('artistId', res.artistId);
  params.set('hits', String(res.solvedCount || 0));
  params.set('total', String(res.totalRounds || SONGLESS_RUN_LENGTH));
  params.set('pts', String(res.totalPoints || 0));
  if (me?.handle) params.set('by', me.handle);
  return `${publicOrigin()}/desafio/songless?${params.toString()}`;
}

function copySonglessResult(btn) {
  if (!lastFinalResult) return;
  const text = buildSonglessShareText({
    artistLabel: lastFinalResult.artist,
    solvedCount: lastFinalResult.solvedCount,
    totalRounds: lastFinalResult.totalRounds,
    totalPoints: lastFinalResult.totalPoints,
    maxPoints: lastFinalResult.maxPoints,
    adaptedCount: lastFinalResult.adaptedCount,
    url: buildShareUrl(lastFinalResult),
  });
  const flash = () => {
    if (btn && btn.dataset.copied !== '1') {
      const orig = btn.innerHTML;
      btn.dataset.copied = '1';
      btn.classList.add('is-done');
      swapContent(btn, `${ICONS.check}<span>Copiado</span>`);
      popIcon(btn);
      setTimeout(() => {
        if (!btn.isConnected) return;
        delete btn.dataset.copied;
        btn.classList.remove('is-done');
        swapContent(btn, orig);
      }, 1800);
    }
    showToast('Resultado copiado!');
  };
  const fallback = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      flash();
    } catch {
      showToast('Não foi possível copiar.');
    }
  };
  if (!navigator.clipboard?.writeText) { fallback(); return; }
  navigator.clipboard.writeText(text).then(flash, fallback);
}

function openSonglessChatShare() {
  if (!lastFinalResult) return;
  document.getElementById('songless-share-dialog')?.remove();

  const me = Storage.getActiveUser();
  const following = Storage.getFollowing(me.id);
  const contacts = Storage.getAllUsers().filter(u =>
    u.id !== me.id && (following.includes(u.id) || Storage.getChatMessages(me.id, u.id).length > 0)
  );
  const sentIds = new Set();
  let filterTerm = '';

  const root = document.createElement('div');
  root.id = 'songless-share-dialog';
  root.className = 'app-dialog';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="app-dialog-panel" role="dialog" aria-modal="true" aria-labelledby="sl-chat-title">
      <div class="app-dialog-head">
        <button type="button" class="photo-editor-icon" data-close aria-label="Fechar">${ICONS.close}</button>
        <h2 id="sl-chat-title">Enviar no Chat</h2>
        <span style="width:36px;"></span>
      </div>
      <div class="app-dialog-body">
        <div class="sq-share-modal-wrap">
          <div class="sq-share-preview-chip">
            ${HEADPHONES_ICON}
            <span><strong>${lastFinalResult.solvedCount}/${lastFinalResult.totalRounds} acertos</strong> · <strong>${lastFinalResult.totalPoints} pts</strong>${lastFinalResult.artist ? ` · ${esc(lastFinalResult.artist)}` : ''}</span>
          </div>
          ${contacts.length > 3 ? `<input type="text" class="doodle-input" id="sl-chat-filter" placeholder="Buscar conversa...">` : ''}
          <div class="sq-share-contacts-list" id="sl-chat-contacts"></div>
        </div>
      </div>
    </div>`;

  document.body.appendChild(root);

  const draw = () => {
    const q = filterTerm.trim().toLowerCase();
    const list = q ? contacts.filter(u => u.name.toLowerCase().includes(q) || (u.handle || '').toLowerCase().includes(q)) : contacts;
    const el = root.querySelector('#sl-chat-contacts');
    if (!el) return;
    el.innerHTML = list.length ? list.map(u => {
      const sent = sentIds.has(u.id);
      return `
        <div class="sq-share-contact-row">
          <div class="sq-share-contact-avatar">${avatarInner(u.avatar, u.name)}</div>
          <div class="sq-share-contact-meta">
            <strong>${esc(u.name)}</strong>
            <span>${esc(u.handle || '')}</span>
          </div>
          <button type="button" class="doodle-btn ${sent ? 'doodle-btn-secondary' : 'doodle-btn-primary'} doodle-btn-sm" data-send-id="${esc(u.id)}" ${sent ? 'disabled' : ''}>
            ${sent ? 'Enviado' : 'Enviar'}
          </button>
        </div>`;
    }).join('') : `<div class="sq-share-empty">${contacts.length ? 'Ninguém encontrado.' : 'Siga alguém para enviar no chat.'}</div>`;
  };

  const close = () => {
    document.removeEventListener('keydown', onKey);
    root.classList.remove('open');
    setTimeout(() => root.remove(), 200);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  root.querySelector('#sl-chat-filter')?.addEventListener('input', (e) => {
    filterTerm = e.target.value || '';
    draw();
  });

  root.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close]');
    if (closeBtn) { close(); return; }
    const sendBtn = e.target.closest('[data-send-id]');
    if (!sendBtn || !lastFinalResult) return;
    const contactId = sendBtn.dataset.sendId;
    if (sentIds.has(contactId)) return;
    const invite = {
      kind: 'songless',
      title: lastFinalResult.artist ? `Songless · ${lastFinalResult.artist}` : 'Songless · Aleatório',
      artist: lastFinalResult.artist || '',
      artistId: lastFinalResult.artistId || '',
      solvedCount: lastFinalResult.solvedCount,
      totalRounds: lastFinalResult.totalRounds,
      totalPoints: lastFinalResult.totalPoints,
      maxPoints: lastFinalResult.maxPoints,
      statuses: lastFinalResult.statuses,
      adaptedCount: lastFinalResult.adaptedCount,
    };
    Storage.sendMessage(
      me.id,
      contactId,
      `Fiz ${lastFinalResult.solvedCount}/${lastFinalResult.totalRounds} acertos (${lastFinalResult.totalPoints} pts) no Songless!`,
      null, '', '', null, null, null, invite
    );
    sentIds.add(contactId);
    sendBtn.disabled = true;
    sendBtn.classList.remove('doodle-btn-primary');
    sendBtn.classList.add('doodle-btn-secondary');
    sendBtn.textContent = 'Enviado';
    popIcon(sendBtn);
    const targetUser = Storage.getUserById(contactId);
    import('./chat.js').then(c => c.refreshChatFromServer?.()).catch(() => { });
    showToast(`Enviado para ${targetUser?.name || 'o chat'}!`);
  });

  draw();
  growFrom(root.querySelector('.app-dialog-panel'));
  requestAnimationFrame(() => root.classList.add('open'));
}

function renderPostTracksStripHtml(tracks = []) {
  if (!Array.isArray(tracks) || !tracks.length) return '';
  return `
    <div class="post-sl-tracks">
      ${tracks.slice(0, 5).map(t => {
    const art = safeUrl(t.artwork || '');
    const cls = t.solved ? 'is-hit' : 'is-miss';
    return `
          <div class="post-sl-track ${cls}" title="${esc(t.title)}${t.artist ? ` — ${esc(t.artist)}` : ''} (${t.solved ? 'Acertou' : 'Errou'})">
            <div class="post-sl-track-art">
              ${art ? `<img src="${art}" alt="${esc(t.title)}" loading="lazy" decoding="async">` : `<span class="post-sl-track-fb">${ICONS.music}</span>`}
              <span class="post-sl-track-mark" aria-label="${t.solved ? 'Acertou' : 'Errou'}">${t.solved ? ICONS.check : ICONS.close}</span>
            </div>
            <span class="post-sl-track-name">${esc(t.title)}</span>
          </div>`;
  }).join('')}
    </div>`;
}

async function openSonglessPostModal() {
  if (!lastFinalResult || lastFinalResult.postedToFeed) return;
  document.getElementById('songless-post-dialog')?.remove();

  if (lastFinalResult.artist && !lastFinalResult.artistPhoto) {
    const img = await getArtistImage(lastFinalResult.artist).catch(() => '');
    if (img) lastFinalResult.artistPhoto = img;
  }

  const res = lastFinalResult;
  const label = res.artist ? res.artist : 'Aleatório';
  const artistPhoto = safeUrl(res.artistPhoto || '');
  const tracks = Array.isArray(res.tracks) ? res.tracks : [];

  const root = document.createElement('div');
  root.id = 'songless-post-dialog';
  root.className = 'app-dialog';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="app-dialog-panel" role="dialog" aria-modal="true" aria-labelledby="sl-post-title">
      <div class="app-dialog-head">
        <button type="button" class="photo-editor-icon" data-close aria-label="Fechar">${ICONS.close}</button>
        <h2 id="sl-post-title">Postar no Feed</h2>
        <button type="button" class="photo-editor-save" data-publish>Publicar</button>
      </div>
      <div class="app-dialog-body">
        <div class="sq-post-modal-wrap">
          <textarea id="sl-post-text" class="doodle-input sq-post-textarea" rows="3" maxlength="500" placeholder="Escreva algo sobre sua partida…"></textarea>
          <div class="post-songless">
            <div class="post-sl-top">
              ${artistPhoto ? `
                <div class="post-sl-artist-photo">
                  <img src="${artistPhoto}" alt="${esc(label)}">
                </div>` : `
                <div class="post-sl-icon" aria-hidden="true">${HEADPHONES_ICON}</div>`}
              <div class="post-sl-info">
                <div class="post-sq-kicker">Songless · ${esc(label)}</div>
                <div class="post-sq-metrics">
                  <strong>${res.solvedCount}<span>/${res.totalRounds} acertos</span></strong>
                  <span class="post-sq-dot" aria-hidden="true">·</span>
                  <strong class="is-time">${res.totalPoints} pts</strong>
                </div>
              </div>
            </div>
            ${renderPostTracksStripHtml(tracks)}
          </div>
        </div>
      </div>
    </div>`;

  document.body.appendChild(root);
  const textarea = root.querySelector('#sl-post-text');
  if (textarea) attachMentionAutocomplete(textarea);

  const close = () => {
    document.removeEventListener('keydown', onKey);
    root.classList.remove('open');
    setTimeout(() => root.remove(), 200);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  const publish = () => {
    if (!lastFinalResult || lastFinalResult.postedToFeed) return;
    const text = (textarea?.value || '').trim();
    Storage.createPost({
      text,
      mentions: mentionedIds(text),
      songless: {
        mode: 'free',
        artist: res.artist,
        artistId: res.artistId,
        artistPhoto: res.artistPhoto || '',
        solvedCount: res.solvedCount,
        totalRounds: res.totalRounds,
        totalPoints: res.totalPoints,
        maxPoints: res.maxPoints,
        adaptedCount: res.adaptedCount,
        statuses: res.statuses,
        tracks,
      },
    });
    lastFinalResult.postedToFeed = true;
    close();
    const btn = document.getElementById('sl-share-post-btn');
    if (btn) {
      btn.disabled = true;
      btn.classList.add('is-done');
      swapContent(btn, `${ICONS.check}<span>Postado</span>`);
      popIcon(btn);
    }
    window._onSpeedQuizPosted?.();
    showToast('Publicado no Feed!');
  };

  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) close();
    else if (e.target.closest('[data-publish]')) publish();
  });

  growFrom(root.querySelector('.app-dialog-panel'));
  requestAnimationFrame(() => root.classList.add('open'));
  setTimeout(() => textarea?.focus({ preventScroll: true }), 40);
}

// ──────────────────────────────────────────
// GLOBAL HANDLERS
// ──────────────────────────────────────────

window._dismissSonglessBanner = () => {
  pendingBanner = null;
  renderSonglessChallenge();
};

window._startSonglessFree = (kind) => {
  const host = document.getElementById('sl-stage-host');
  if (!host) return;
  if (kind === 'artist' && selectedArtist) {
    startRun(host, { artist: selectedArtist });
  } else {
    startRun(host, { artist: null });
  }
};

window._retrySonglessRound = () => {
  const host = document.getElementById('sl-stage-host');
  if (!host) return;
  startRun(host, { artist: selectedArtist });
};

window._nextSonglessRound = () => {
  if (!run) return;
  run.roundIndex += 1;
  const host = document.getElementById('sl-stage-host');
  if (host) loadCurrentRound(host);
};

window._backToSonglessFreeLobby = () => {
  cleanupSongless();
  const host = document.getElementById('sl-stage-host');
  if (host) renderFreeLobby(host);
  setOverviewVisible(true);
};

window._setSonglessVolume = (pct) => {
  applySonglessVolume((Number(pct) || 0) / 100);
};

window._toggleSonglessMute = () => {
  applySonglessVolume(songlessVolume > 0 ? 0 : songlessPrevVolume);
};

window._toggleSonglessRecords = () => {
  showAllRecords = !showAllRecords;
  setOverviewVisible(true);
};

window._playSonglessFromHistory = (artistName, artistId = '', photo = '') => {
  const host = document.getElementById('sl-stage-host');
  if (!host) return;
  if (artistName) {
    selectedArtist = { id: artistId || '', name: artistName, photo: photo || '', tracks: null };
    startRun(host, { artist: selectedArtist });
  } else {
    startRun(host, { artist: null });
  }
};

function openHistoryDetailModal(item) {
  if (!item) return;
  document.getElementById('songless-history-dialog')?.remove();

  const tracks = Array.isArray(item.tracks) ? item.tracks : [];
  const playArg = item.isRandom ? '' : item.artist;
  const photoUrl = safeUrl(item.artistPhoto || '');

  const root = document.createElement('div');
  root.id = 'songless-history-dialog';
  root.className = 'app-dialog';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="app-dialog-panel" role="dialog" aria-modal="true" aria-labelledby="sl-hist-title">
      <div class="app-dialog-head">
        <button type="button" class="photo-editor-icon" data-close aria-label="Fechar">${ICONS.close}</button>
        <h2 id="sl-hist-title">${esc(item.artist)}</h2>
        <span style="width:36px;"></span>
      </div>
      <div class="app-dialog-body">
        <div class="sl-hist-modal-wrap">
          <div class="sl-hist-modal-head">
            <div class="sq-record-avatars">
              <button type="button" class="sq-record-user-avatar" onclick="window._goToProfile(${jsArg(item.userId)})" title="${esc(item.name)}">
                ${avatarInner(item.avatar, item.name)}
              </button>
              <span class="sq-record-artist-avatar" ${!item.isRandom && !photoUrl ? `data-sl-artist-photo="${esc(item.artist)}"` : ''}>
                ${item.isRandom ? SHUFFLE_ICON : (photoUrl ? `<img src="${photoUrl}" alt="">` : ICONS.music)}
              </span>
            </div>
            <div class="sl-hist-modal-meta">
              <strong>${esc(item.name)}</strong>
              <span>${item.solvedCount}/${item.totalRounds} acertos · ${item.totalPoints} pts</span>
            </div>
          </div>

          ${tracks.length ? `
            <div class="sl-final-breakdown">
              ${tracks.map((t, idx) => {
    const art = safeUrl(t.artwork || '');
    const trackObj = { title: t.title, artist: t.artist || '', artwork: art };
    return `
                  <div class="sq-breakdown-row ${t.solved ? 'is-hit' : 'is-miss'}">
                    <span class="sq-bd-num">${idx + 1}</span>
                    ${art ? `<img class="sq-bd-art" src="${art}" alt="" loading="lazy">` : `<span class="sq-bd-art sq-option-art-fallback">${ICONS.music}</span>`}
                    <div class="sq-bd-info">
                      <strong>${esc(t.title)}</strong>
                      ${t.artist ? `<span class="sl-bd-sub">${esc(t.artist)}</span>` : ''}
                    </div>
                    <span class="sq-bd-status" aria-label="${t.solved ? 'Acertou' : 'Errou'}">${t.solved ? ICONS.check : ICONS.close}</span>
                    <button type="button" class="sq-bd-play" ${playAttr(trackObj)} onclick="window._playTrack(${jsArg(trackObj)})" aria-label="Ouvir ${esc(t.title)}">
                      ${playIcon(trackObj)}
                    </button>
                  </div>`;
  }).join('')}
            </div>` : `
            <div class="sq-lb-empty">As músicas desta partida anterior não foram salvas.</div>`}

          <button type="button" class="sq-start-btn" data-play-same>
            ${ICONS.play}<span>Jogar ${esc(item.artist)}</span>
          </button>
        </div>
      </div>
    </div>`;

  document.body.appendChild(root);
  hydrateArtistPhotos(root);

  const close = () => {
    document.removeEventListener('keydown', onKey);
    root.classList.remove('open');
    setTimeout(() => root.remove(), 200);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) close();
    else if (e.target.closest('[data-play-same]')) {
      close();
      window._playSonglessFromHistory?.(playArg, item.artistId || '', photoUrl);
    }
  });

  growFrom(root.querySelector('.app-dialog-panel'));
  requestAnimationFrame(() => root.classList.add('open'));
}

window._openSonglessHistoryDetail = (idx) => {
  const item = (window._slRecentAttempts || [])[idx];
  if (item) openHistoryDetailModal(item);
};

window._shareSavedSongless = (item) => {
  if (!item) return;
  lastFinalResult = {
    mode: 'free',
    artist: item.artist || '',
    artistId: item.artistId || '',
    artistPhoto: item.artistPhoto || '',
    solvedCount: Number(item.solvedCount) || 0,
    totalRounds: Number(item.totalRounds) || SONGLESS_RUN_LENGTH,
    totalPoints: Number(item.totalPoints) || 0,
    maxPoints: Number(item.maxPoints) || (SONGLESS_RUN_LENGTH * SONGLESS_MAX_POINTS),
    adaptedCount: Number(item.adaptedCount) || 0,
    statuses: Array.isArray(item.statuses) ? item.statuses : [],
    tracks: Array.isArray(item.tracks) ? item.tracks : [],
    postedToFeed: false,
  };
  openSonglessPostModal();
};

window._searchSonglessArtist = (val) => onArtistSearchInput(val);

window._chooseSonglessArtist = (idx) => {
  const picked = artistResultsCache[idx];
  if (!picked) return;
  const rowImg = document.querySelectorAll('#sl-artist-results .sq-artist-row-photo img')[idx];
  selectedArtist = { id: picked.id || '', name: picked.name, photo: rowImg?.src || '', tracks: null };
  const host = document.getElementById('sl-stage-host');
  if (host) startRun(host, { artist: selectedArtist });
};

window._pickSonglessQuickArtist = (idx) => {
  const picked = (window._slQuickArtists || [])[idx];
  if (!picked) return;
  const chipImg = document.querySelectorAll('#sl-artist-results .sq-quick-photo img')[idx];
  selectedArtist = { id: picked.id || '', name: picked.name, photo: chipImg?.src || picked.photo || '', tracks: null };
  const host = document.getElementById('sl-stage-host');
  if (host) startRun(host, { artist: selectedArtist });
};

window._toggleSonglessPlay = () => toggleSnippetPlay();
window._skipSonglessStep = () => handleSkipStep();
window._searchSonglessGuess = (val) => onGuessInput(val);

window._pickSonglessGuess = (idx) => {
  if (!run) return;
  const picked = guessResultsCache[idx];
  if (!picked) return;
  run.selectedGuess = picked;
  const host = document.getElementById('sl-stage-host');
  if (host) renderActiveRound(host);
};

window._clearSonglessSelection = () => {
  if (!run) return;
  run.selectedGuess = null;
  const host = document.getElementById('sl-stage-host');
  if (host) renderActiveRound(host);
  setTimeout(() => document.getElementById('sl-guess-input')?.focus(), 20);
};

window._submitSonglessGuess = () => handleSubmitGuess();
window._copySonglessResult = (btn) => copySonglessResult(btn);
window._openSonglessChatShare = () => openSonglessChatShare();
window._openSonglessPostModal = () => openSonglessPostModal();
