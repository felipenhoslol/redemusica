// Speed Quiz ("Quiz Relâmpago") — 10 songs of a chosen artist, 3 options/round, precision timer & 3 share flows
import { esc, safeUrl, jsArg, avatarInner } from './dom.js';
import * as Storage from './storage.js';
import { searchArtists, lookupArtistSongs } from './api.js';
import { getArtistImage } from './lastfm.js';
import { globalAudio, playAttr, playIcon } from './audio.js';
import { ICONS } from './icons.js';
import { animateSpring, reducedMotion, swapContent, popIcon } from './motion.js';
import { showToast, openModal, closeModal } from './profile.js';
import { attachMentionAutocomplete, mentionedIds } from './mentions.js';
import { publicOrigin } from './appPromo.js';

export const SPEED_QUIZ_CHALLENGE_ID = Storage.SPEED_QUIZ_CHALLENGE_ID;

const TOTAL_ROUNDS = 10;
const OPTIONS_PER_ROUND = 3;

const BOLT_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>`;
const VOLUME_ON_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;
const VOLUME_OFF_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;
const LINK_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>`;

let selectedArtist = null; // { id, name, genre, photo }
let pickingArtist = false;
let artistSearchTimer = null;
let artistSearchToken = 0;
let artistResultsCache = [];
let pendingBanner = null; // { score, total, timeMs, theme, artistId, by }
let activeSession = null;
let lastResultSnapshot = null;

export function formatQuizTime(timeMs) {
  const ms = Math.max(0, Number(timeMs) || 0);
  return `${(ms / 1000).toFixed(2)}s`;
}

export function setPendingQuizBanner(banner) {
  if (!banner || typeof banner !== 'object') {
    pendingBanner = null;
    return;
  }
  const score = Math.max(0, Math.min(20, Math.round(Number(banner.score) || 0)));
  const total = Math.max(1, Math.min(20, Math.round(Number(banner.total) || 10)));
  const timeMs = Math.max(0, Math.round(Number(banner.timeMs) || 0));
  const theme = typeof banner.theme === 'string' ? banner.theme.trim().slice(0, 60) : '';
  const artistId = typeof banner.artistId === 'string' ? banner.artistId.trim().slice(0, 32) : '';
  const by = typeof banner.by === 'string' ? banner.by.trim().slice(0, 32) : '';

  pendingBanner = timeMs > 0 ? { score, total, timeMs, theme, artistId, by } : null;
  if (theme) {
    selectedArtist = { id: artistId || '', name: theme, genre: '', photo: '' };
    pickingArtist = false;
    hydrateSelectedArtistPhoto();
  }
}

async function hydrateSelectedArtistPhoto() {
  const cur = selectedArtist;
  if (!cur || cur.photo) return;
  const url = await getArtistImage(cur.name).catch(() => '');
  if (!url || selectedArtist !== cur) return;
  cur.photo = url;
  const imgHost = document.getElementById('sq-hero-artist-photo');
  if (imgHost && imgHost.isConnected) {
    imgHost.innerHTML = `<img src="${safeUrl(url)}" alt="${esc(cur.name)}">`;
  }
}

function hydrateArtistListPhotos(scope) {
  if (!scope) return;
  scope.querySelectorAll('[data-sq-artist-photo]').forEach(async (el) => {
    const name = el.dataset.sqArtistPhoto;
    if (!name) return;
    const url = safeUrl(await getArtistImage(name).catch(() => ''));
    if (!url || !el.isConnected) return;
    const img = new Image();
    img.alt = '';
    img.decoding = 'async';
    img.onload = () => {
      if (!el.isConnected) return;
      el.replaceChildren(img);
      if (!reducedMotion()) animateSpring(img, [{ opacity: 0 }, { opacity: 1 }], 'smooth');
    };
    img.src = url;
  });
}

function getSuggestedArtists() {
  const out = [];
  const seen = new Set();
  const add = (name, photo = '', id = '', best = null) => {
    const clean = String(name || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ id: String(id || ''), name: clean, photo: photo || '', best });
  };

  try {
    const me = Storage.getActiveUser();
    const stats = Storage.getSpeedQuizStats(me?.id);
    // Played artists first (with your record on each artist)
    Object.values(stats?.byArtist || {})
      .sort((a, b) => (b.bestScore - a.bestScore) || (a.bestTimeMs - b.bestTimeMs))
      .forEach(rec => add(rec.theme, '', rec.artistId || '', rec));
    // Then profile Top Artists
    (me?.musicStats?.topArtistsMonth || []).forEach(a => {
      const rec = Storage.getArtistSpeedQuizBest(a?.name, '', me?.id);
      add(a?.name, a?.imageUrl, '', rec);
    });
  } catch { /* ignore */ }

  return out.slice(0, 6);
}

function normalizeTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .replace(/\b(remaster(?:ed)?|live|version|edit|radio|bonus|deluxe|feat\.?|ft\.?)\b.*$/gi, '')
    .replace(/[^a-z0-9\u00c0-\u024f]+/gi, ' ')
    .trim();
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function dedupeQuizPool(tracks) {
  const seenIds = new Set();
  const seenTitles = new Set();
  const out = [];
  for (const t of tracks) {
    if (!t?.previewUrl || !t?.title) continue;
    const norm = normalizeTitle(t.title);
    if (!norm || norm.length < 2) continue;
    const id = String(t.id || t.previewUrl);
    if (seenIds.has(id) || seenTitles.has(norm)) continue;
    seenIds.add(id);
    seenTitles.add(norm);
    out.push({
      id,
      title: String(t.title).trim(),
      artist: String(t.artist || '').trim(),
      album: String(t.album || '').trim(),
      artwork: t.artwork || t.artworkThumb || '',
      artworkThumb: t.artworkThumb || t.artwork || '',
      previewUrl: t.previewUrl,
      normTitle: norm,
    });
  }
  return out;
}

async function buildArtistQuizRounds(artist) {
  if (!artist?.name) throw new Error('Escolha um artista primeiro.');

  // Resolve artistId if missing (e.g. from quick chip or legacy link)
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

  const rawTracks = await lookupArtistSongs(artistId, artist.name, 140);
  const pool = dedupeQuizPool(rawTracks);

  if (pool.length < TOTAL_ROUNDS) {
    throw new Error(`${artist.name} tem menos de ${TOTAL_ROUNDS} prévias disponíveis no momento.`);
  }

  const targets = shuffle(pool).slice(0, TOTAL_ROUNDS);
  return targets.map((target) => {
    const distractors = shuffle(
      pool.filter(item => item.id !== target.id && item.normTitle !== target.normTitle)
    ).slice(0, OPTIONS_PER_ROUND - 1);
    const options = shuffle([target, ...distractors]);
    const correctIndex = options.findIndex(o => o.id === target.id);
    return { target, options, correctIndex };
  });
}

function preloadImage(url, timeoutMs = 1100) {
  if (!url) return Promise.resolve();
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(resolve, timeoutMs);
    const done = () => { clearTimeout(timer); resolve(); };
    img.onload = done;
    img.onerror = done;
    img.src = url;
  });
}

function primeAudioBuffer(audioEl, url, timeoutMs = 1700) {
  return new Promise((resolve) => {
    if (!audioEl || !url) { resolve(); return; }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      audioEl.removeEventListener('canplay', finish);
      audioEl.removeEventListener('loadeddata', finish);
      audioEl.removeEventListener('error', finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    audioEl.addEventListener('canplay', finish, { once: true });
    audioEl.addEventListener('loadeddata', finish, { once: true });
    audioEl.addEventListener('error', finish, { once: true });
    audioEl.preload = 'auto';
    audioEl.src = url;
    try { audioEl.load(); } catch { finish(); }
  });
}

function seekPastIntro(audioEl) {
  if (!audioEl) return;
  const applySeek = () => {
    try {
      if (Number.isFinite(audioEl.duration) && audioEl.duration > 8 && audioEl.currentTime < 1.5) {
        audioEl.currentTime = 2.2;
      }
    } catch { /* ignore */ }
  };
  if (audioEl.readyState >= 1) applySeek();
  else audioEl.addEventListener('loadedmetadata', applySeek, { once: true });
}

export function cleanupSpeedQuiz() {
  if (activeSession) {
    if (activeSession.rafId) cancelAnimationFrame(activeSession.rafId);
    [activeSession.audioA, activeSession.audioB, ...(activeSession.warmers || [])].forEach(a => {
      if (!a) return;
      try {
        a.pause();
        a.removeAttribute('src');
        a.load();
      } catch { /* ignore */ }
    });
    activeSession = null;
  }
  document.body.classList.remove('quiz-playing');
}

function renderOverviewHtml(overview) {
  const { topRecord, recentAttempts, totalAttempts } = overview;
  if (!topRecord && !recentAttempts.length) return '';

  const recordHtml = topRecord ? `
    <div class="sq-section sq-record-box">
      <div class="sq-section-head">
        <h3>${ICONS.trophy} <span>Recorde</span></h3>
        <button type="button" class="sq-inline-play-btn" onclick="window._pickSpeedQuizArtistDirect(${jsArg(topRecord.artist)}, ${jsArg(topRecord.artistId)})">
          ${BOLT_ICON}<span>Jogar ${esc(topRecord.artist)}</span>
        </button>
      </div>
      <div class="sq-attempt-row is-record${topRecord.isMe ? ' is-me' : ''}">
        <button type="button" class="sq-attempt-user" onclick="window._goToProfile(${jsArg(topRecord.userId)})">
          <span class="sq-lb-avatar">${avatarInner(topRecord.avatar, topRecord.name)}</span>
          <span class="sq-lb-user">
            <strong>${esc(topRecord.name)}</strong>
            <span class="sq-attempt-artist">${esc(topRecord.artist)}</span>
          </span>
        </button>
        <div class="sq-lb-score">
          <strong>${topRecord.score}/${topRecord.total} acertos</strong>
          <small>${esc(formatQuizTime(topRecord.timeMs))}</small>
        </div>
        ${topRecord.isMe ? `<button type="button" class="sq-row-share-btn" title="Compartilhar resultado" aria-label="Compartilhar resultado" onclick="window._shareSavedSpeedQuiz(${jsArg({ score: topRecord.score, total: topRecord.total, timeMs: topRecord.timeMs, theme: topRecord.artist, artistId: topRecord.artistId })})">${ICONS.share}</button>` : ''}
      </div>
    </div>` : '';

  const attemptsHtml = recentAttempts.length ? `
    <div class="sq-section">
      <div class="sq-section-head">
        <h3><span>Tentativas</span></h3>
        <span class="sq-section-count">${totalAttempts} ${totalAttempts === 1 ? 'tentativa' : 'tentativas'}</span>
      </div>
      <div class="sq-leaderboard">
        ${recentAttempts.map(item => `
          <div class="sq-attempt-row${item.isMe ? ' is-me' : ''}">
            <button type="button" class="sq-attempt-user" onclick="window._goToProfile(${jsArg(item.userId)})">
              <span class="sq-lb-avatar">${avatarInner(item.avatar, item.name)}</span>
              <span class="sq-lb-user">
                <strong>${esc(item.name)}</strong>
                <span class="sq-attempt-artist-link" onclick="event.stopPropagation();window._pickSpeedQuizArtistDirect(${jsArg(item.artist)}, ${jsArg(item.artistId)})">${esc(item.artist)}</span>
              </span>
            </button>
            <div class="sq-lb-score">
              <strong>${item.score}/${item.total} acertos</strong>
              <small>${esc(formatQuizTime(item.timeMs))}</small>
            </div>
            ${item.isMe ? `<button type="button" class="sq-row-share-btn" title="Compartilhar resultado" aria-label="Compartilhar resultado" onclick="window._shareSavedSpeedQuiz(${jsArg({ score: item.score, total: item.total, timeMs: item.timeMs, theme: item.artist, artistId: item.artistId })})">${ICONS.share}</button>` : ''}
          </div>`).join('')}
      </div>
    </div>` : '';

  return `${recordHtml}${attemptsHtml}`;
}

function renderArtistLeaderboardHtml(artistName, artistId = '') {
  if (!artistName) return '';
  const leaderboard = Storage.getFriendsSpeedQuizLeaderboard(artistName, artistId);
  return `
    <div class="sq-section">
      <div class="sq-section-head">
        <h3>${ICONS.trophy} <span>Ranking · ${esc(artistName)}</span></h3>
      </div>
      ${leaderboard.length ? `
        <div class="sq-leaderboard">
          ${leaderboard.slice(0, 10).map((row, i) => `
            <div class="sq-lb-row${row.isMe ? ' is-me' : ''}" onclick="window._goToProfile(${jsArg(row.userId)})">
              <span class="sq-lb-rank">${i + 1}º</span>
              <span class="sq-lb-avatar">${avatarInner(row.avatar, row.name)}</span>
              <span class="sq-lb-user">
                <strong>${esc(row.name)}</strong>
                <span>${row.gamesPlayed} ${row.gamesPlayed === 1 ? 'tentativa' : 'tentativas'}</span>
              </span>
              <span class="sq-lb-score">
                <strong>${row.bestScore}/10 acertos</strong>
                <small>${esc(formatQuizTime(row.bestTimeMs))}</small>
              </span>
            </div>`).join('')}
        </div>` : `
        <div class="sq-lb-empty">Sem tempos registrados em ${esc(artistName)} ainda.</div>`}
    </div>`;
}

function renderSuggestedGridHtml(suggestions) {
  if (!suggestions.length) return '';
  return `
    <div class="sq-quick-grid">
      ${suggestions.map((a, idx) => `
        <button type="button" class="sq-quick-artist" onclick="window._pickSuggestedSpeedArtist(${idx})">
          <span class="sq-quick-photo" ${a.photo ? '' : `data-sq-artist-photo="${esc(a.name)}"`}>
            ${a.photo ? `<img src="${safeUrl(a.photo)}" alt="">` : ICONS.music}
          </span>
          <span class="sq-quick-name">${esc(a.name)}</span>
          ${a.best?.bestTimeMs > 0
            ? `<span class="sq-quick-time">${a.best.bestScore}/10 · ${esc(formatQuizTime(a.best.bestTimeMs))}</span>`
            : ''}
        </button>`).join('')}
    </div>`;
}

// ──────────────────────────────────────────
// LOBBY VIEW (ARTIST SPOTLIGHT, LOW TEXT)
// ──────────────────────────────────────────

export function renderSpeedQuizChallenge(container = document.getElementById('questions-grid')) {
  if (!container) return;
  cleanupSpeedQuiz();

  const banner = pendingBanner;
  const showPicker = !selectedArtist || pickingArtist;
  const suggestions = showPicker ? getSuggestedArtists() : [];
  const overview = showPicker ? Storage.getSpeedQuizOverview() : null;
  const artistRecord = (!showPicker && selectedArtist)
    ? Storage.getArtistSpeedQuizBest(selectedArtist.name, selectedArtist.id)
    : null;

  const bannerHtml = banner ? `
    <div class="sq-challenge-banner">
      <div class="sq-challenge-banner-icon" aria-hidden="true">${BOLT_ICON}</div>
      <div class="sq-challenge-banner-body">
        <strong>${banner.by ? `${esc(banner.by)} desafiou você` : 'Meta para bater'}</strong>
        <span>${banner.score}/${banner.total} em ${esc(formatQuizTime(banner.timeMs))}${banner.theme ? ` · ${esc(banner.theme)}` : ''}</span>
      </div>
      <button type="button" class="sq-banner-dismiss" onclick="window._dismissSpeedQuizBanner()" aria-label="Fechar">${ICONS.close}</button>
    </div>` : '';

  const recordBadgeHtml = (!showPicker && artistRecord?.bestTimeMs > 0)
    ? `<span class="sq-best-chip">${ICONS.trophy}<span>${artistRecord.bestScore}/10 · ${esc(formatQuizTime(artistRecord.bestTimeMs))}</span></span>`
    : (showPicker && overview?.myAttempts > 0)
      ? `<span class="sq-best-chip is-muted">${overview.myAttempts} ${overview.myAttempts === 1 ? 'tentativa' : 'tentativas'}</span>`
      : `<span class="sq-best-chip is-muted">10 músicas</span>`;

  const pickerHtml = `
    <div class="sq-picker-wrap">
      <label class="sq-search-field">
        ${ICONS.search}
        <input
          id="sq-artist-search-input"
          type="search"
          autocomplete="off"
          placeholder="Escolher artista..."
          oninput="window._searchSpeedQuizArtist(this.value)"
        >
        ${selectedArtist ? `<button type="button" class="sq-search-cancel" onclick="window._cancelSpeedQuizPicker()">Voltar</button>` : ''}
      </label>
      <div class="sq-artist-results" id="sq-artist-results">
        ${renderSuggestedGridHtml(suggestions)}
      </div>
    </div>`;

  const spotlightHtml = selectedArtist ? `
    <div class="sq-artist-hero">
      <div class="sq-artist-hero-photo" id="sq-hero-artist-photo">
        ${selectedArtist.photo
          ? `<img src="${safeUrl(selectedArtist.photo)}" alt="${esc(selectedArtist.name)}">`
          : ICONS.music}
      </div>
      <div class="sq-artist-hero-name">${esc(selectedArtist.name)}</div>
      ${artistRecord?.bestTimeMs > 0
        ? `<div class="sq-artist-hero-best">Recorde: <strong>${artistRecord.bestScore}/10</strong> · <strong>${esc(formatQuizTime(artistRecord.bestTimeMs))}</strong> · ${artistRecord.gamesPlayed} ${artistRecord.gamesPlayed === 1 ? 'tentativa' : 'tentativas'}</div>`
        : ''}
      <button type="button" class="sq-change-artist-btn" onclick="window._openSpeedQuizPicker()">
        ${ICONS.search}<span>Trocar artista</span>
      </button>
    </div>

    <button type="button" class="sq-start-btn" id="sq-start-btn" onclick="window._startSpeedQuiz()">
      ${BOLT_ICON}
      <span id="sq-start-btn-label">Começar</span>
    </button>
    <div class="sq-preload-bar" id="sq-preload-bar" hidden>
      <div class="sq-preload-fill" id="sq-preload-fill"></div>
    </div>
    ${artistRecord?.bestTimeMs > 0 ? `
      <div class="sq-share-row sq-lobby-share-row">
        <button type="button" class="sq-share-btn" onclick="window._shareCurrentArtistRecord('link', this)">
          ${LINK_ICON}
          <span>Link</span>
        </button>
        <button type="button" class="sq-share-btn" onclick="window._shareCurrentArtistRecord('chat', this)">
          ${ICONS.chat}
          <span>Chat</span>
        </button>
        <button type="button" class="sq-share-btn is-accent" id="sq-share-post-btn" onclick="window._shareCurrentArtistRecord('post', this)">
          ${ICONS.send}
          <span>Postar</span>
        </button>
      </div>` : ''}` : '';

  const leaderboardHtml = (!showPicker && selectedArtist)
    ? renderArtistLeaderboardHtml(selectedArtist.name, selectedArtist.id)
    : renderOverviewHtml(overview);

  container.innerHTML = `
    <div class="sq-wrap" id="sq-root">
      ${bannerHtml}
      <div class="sq-lobby-card">
        <div class="sq-lobby-bar">
          <span class="sq-kicker">${BOLT_ICON}<span>Quiz Relâmpago</span></span>
          ${recordBadgeHtml}
        </div>
        ${showPicker ? pickerHtml : spotlightHtml}
      </div>
      ${leaderboardHtml}
    </div>`;

  window._sqSuggested = suggestions;
  if (showPicker) {
    hydrateArtistListPhotos(container.querySelector('#sq-artist-results'));
    if (pickingArtist) {
      setTimeout(() => document.getElementById('sq-artist-search-input')?.focus(), 20);
    }
  } else {
    hydrateSelectedArtistPhoto();
  }
}

// ──────────────────────────────────────────
// ARTIST SEARCH & SELECTION
// ──────────────────────────────────────────

function onSearchArtistInput(rawQuery) {
  clearTimeout(artistSearchTimer);
  const resultsEl = document.getElementById('sq-artist-results');
  if (!resultsEl) return;

  const q = String(rawQuery || '').trim();
  const token = ++artistSearchToken;

  if (!q) {
    const suggestions = window._sqSuggested || [];
    resultsEl.innerHTML = renderSuggestedGridHtml(suggestions);
    hydrateArtistListPhotos(resultsEl);
    return;
  }

  resultsEl.innerHTML = `<div class="sq-search-status">Buscando...</div>`;

  artistSearchTimer = setTimeout(async () => {
    const list = await searchArtists(q, 8).catch(() => []);
    if (token !== artistSearchToken || !resultsEl.isConnected) return;
    artistResultsCache = list;

    if (!list.length) {
      resultsEl.innerHTML = `<div class="sq-search-status">Nenhum artista encontrado</div>`;
      return;
    }

    resultsEl.innerHTML = `
      <div class="sq-artist-list">
        ${list.map((a, idx) => {
          const rec = Storage.getArtistSpeedQuizBest(a.name, a.id);
          return `
          <button type="button" class="sq-artist-row" onclick="window._chooseSpeedQuizArtist(${idx})">
            <span class="sq-artist-row-photo" data-sq-artist-photo="${esc(a.name)}">${ICONS.music}</span>
            <span class="sq-artist-row-info">
              <strong>${esc(a.name)}</strong>
              ${rec?.bestTimeMs > 0
                ? `<span class="sq-quick-time" style="margin-top:0;">Seu tempo: ${rec.bestScore}/10 · ${esc(formatQuizTime(rec.bestTimeMs))}</span>`
                : (a.genre ? `<span>${esc(a.genre)}</span>` : '')}
            </span>
            <span class="sq-artist-row-arrow" aria-hidden="true">${ICONS.chevronRight}</span>
          </button>`;
        }).join('')}
      </div>`;
    hydrateArtistListPhotos(resultsEl);
  }, 220);
}

function selectArtist(artistObj) {
  if (!artistObj?.name) return;
  selectedArtist = {
    id: String(artistObj.id || ''),
    name: String(artistObj.name).trim(),
    genre: String(artistObj.genre || ''),
    photo: String(artistObj.photo || ''),
  };
  pickingArtist = false;
  renderSpeedQuizChallenge();
}

// ──────────────────────────────────────────
// GAMEPLAY ENGINE (10 ROUNDS, ZERO LAG)
// ──────────────────────────────────────────

async function startSpeedQuiz() {
  const root = document.getElementById('sq-root');
  const startBtn = document.getElementById('sq-start-btn');
  const startLabel = document.getElementById('sq-start-btn-label');
  const bar = document.getElementById('sq-preload-bar');
  const fill = document.getElementById('sq-preload-fill');
  if (!root || !selectedArtist || startBtn?.disabled) return;

  const artist = { ...selectedArtist };

  try { globalAudio.pause(); } catch { /* ignore */ }

  const audioA = new Audio();
  const audioB = new Audio();
  [audioA, audioB].forEach(a => {
    a.preload = 'auto';
    a.playsInline = true;
    a.volume = 0.85;
  });

  if (startBtn) startBtn.disabled = true;
  if (startLabel) startLabel.textContent = 'Carregando…';
  if (bar) bar.hidden = false;
  if (fill) fill.style.transform = 'scaleX(0.2)';

  let rounds;
  try {
    rounds = await buildArtistQuizRounds(artist);
    if (artist.id && selectedArtist && selectedArtist.name === artist.name) {
      selectedArtist.id = artist.id;
    }
  } catch (err) {
    if (startBtn) startBtn.disabled = false;
    if (startLabel) startLabel.textContent = 'Começar';
    if (bar) bar.hidden = true;
    showToast(err?.message || 'Erro ao carregar músicas deste artista.');
    return;
  }

  if (!root.isConnected) return;
  if (fill) fill.style.transform = 'scaleX(0.62)';

  const coverUrls = new Set();
  rounds.forEach(r => r.options.forEach(opt => {
    if (opt.artworkThumb || opt.artwork) coverUrls.add(opt.artworkThumb || opt.artwork);
  }));

  const warmers = rounds.slice(2, 5).map(r => {
    const w = new Audio();
    w.preload = 'auto';
    w.src = r.target.previewUrl;
    try { w.load(); } catch { /* ignore */ }
    return w;
  });

  await Promise.all([
    primeAudioBuffer(audioA, rounds[0].target.previewUrl, 1800),
    primeAudioBuffer(audioB, rounds[1]?.target.previewUrl, 1400),
    ...Array.from(coverUrls).slice(0, 18).map(u => preloadImage(u, 900)),
  ]);

  if (!root.isConnected) return;
  if (fill) fill.style.transform = 'scaleX(1)';

  cleanupSpeedQuiz();
  document.body.classList.add('quiz-playing');

  const session = {
    artist,
    rounds,
    roundIndex: 0,
    score: 0,
    answers: [],
    audioA,
    audioB,
    activeAudioKey: 'A',
    warmers,
    muted: false,
    locked: false,
    startPerfMs: 0,
    roundStartPerfMs: 0,
    lastCentis: -1,
    rafId: 0,
    stageEl: null,
    timerTextNode: null,
    banner: pendingBanner,
  };
  activeSession = session;

  mountGameplayStage(root, session);
}

function getActiveAudio(session) {
  return session.activeAudioKey === 'A' ? session.audioA : session.audioB;
}

function getStandbyAudio(session) {
  return session.activeAudioKey === 'A' ? session.audioB : session.audioA;
}

function playRoundAudio(session, audioEl, track) {
  if (!audioEl || !track?.previewUrl) return;
  if (!audioEl.src || !audioEl.src.includes(track.previewUrl.slice(-24))) {
    audioEl.src = track.previewUrl;
  }
  audioEl.muted = session.muted;
  audioEl.volume = 0.85;
  seekPastIntro(audioEl);
  const p = audioEl.play();
  if (p?.catch) {
    p.catch(() => {
      const hint = document.getElementById('sq-audio-hint');
      if (hint) hint.hidden = false;
    });
  }
}

function renderRoundOptionsHtml(round) {
  return round.options.map((opt, idx) => {
    const thumb = safeUrl(opt.artworkThumb || opt.artwork || '');
    return `
      <button type="button" class="sq-option-btn" data-opt-idx="${idx}" onclick="window._answerSpeedQuiz(${idx})">
        ${thumb
          ? `<img class="sq-option-art" src="${thumb}" alt="" decoding="async">`
          : `<span class="sq-option-art sq-option-art-fallback">${ICONS.music}</span>`}
        <span class="sq-option-meta">
          <strong class="sq-option-title">${esc(opt.title)}</strong>
          ${opt.album ? `<span class="sq-option-artist">${esc(opt.album)}</span>` : ''}
        </span>
        <span class="sq-option-state" aria-hidden="true"></span>
      </button>`;
  }).join('');
}

function mountGameplayStage(root, session) {
  const dotsHtml = Array.from({ length: TOTAL_ROUNDS }, (_, i) =>
    `<span class="sq-dot${i === 0 ? ' is-current' : ''}" data-dot="${i}"></span>`
  ).join('');

  const artistPhoto = safeUrl(session.artist.photo || '');

  root.innerHTML = `
    <div class="sq-stage" id="sq-stage">
      <div class="sq-stage-topbar">
        <button type="button" class="sq-icon-btn" onclick="window._quitSpeedQuiz()" aria-label="Sair" title="Sair">
          ${ICONS.close}
        </button>
        <div class="sq-round-pill">
          <strong id="sq-round-num">1/${TOTAL_ROUNDS}</strong>
        </div>
        <div class="sq-timer-pill" aria-live="off">
          <span class="sq-timer-dot" aria-hidden="true"></span>
          <span class="sq-timer-val" id="sq-timer-val">0.00s</span>
        </div>
        <button type="button" class="sq-icon-btn" id="sq-mute-btn" onclick="window._toggleSpeedQuizMute()" aria-label="Som" title="Som">
          ${VOLUME_ON_ICON}
        </button>
      </div>

      <div class="sq-dots" id="sq-dots" aria-hidden="true">${dotsHtml}</div>

      <div class="sq-visualizer-box">
        <button type="button" class="sq-disc-pulse" id="sq-replay-btn" onclick="window._replaySpeedQuizClip()" aria-label="Repetir trecho" title="Repetir trecho">
          ${artistPhoto ? `<img class="sq-disc-bg" src="${artistPhoto}" alt="">` : ''}
          <span class="sq-eq-bars" aria-hidden="true">
            <i></i><i></i><i></i><i></i>
          </span>
        </button>
        <div class="sq-stage-artist">${esc(session.artist.name)}</div>
        <button type="button" class="sq-audio-hint" id="sq-audio-hint" hidden onclick="window._replaySpeedQuizClip()">
          Ativar som
        </button>
      </div>

      <div class="sq-options-list" id="sq-options-list">
        ${renderRoundOptionsHtml(session.rounds[0])}
      </div>
    </div>`;

  const stageEl = document.getElementById('sq-stage');
  const timerEl = document.getElementById('sq-timer-val');
  session.stageEl = stageEl;
  session.timerTextNode = timerEl?.firstChild || null;

  if (stageEl && !reducedMotion()) {
    animateSpring(stageEl, [
      { opacity: 0, transform: 'translate3d(0, 12px, 0) scale(0.985)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
    ], 'smooth');
  }

  const now = performance.now();
  session.startPerfMs = now;
  session.roundStartPerfMs = now;
  playRoundAudio(session, getActiveAudio(session), session.rounds[0].target);

  const tick = (ts) => {
    if (activeSession !== session || !session.stageEl?.isConnected) {
      cleanupSpeedQuiz();
      return;
    }
    const elapsed = Math.max(0, ts - session.startPerfMs);
    const centis = Math.floor(elapsed / 10);
    if (centis !== session.lastCentis && session.timerTextNode) {
      session.lastCentis = centis;
      session.timerTextNode.nodeValue = `${(centis / 100).toFixed(2)}s`;
    }
    session.rafId = requestAnimationFrame(tick);
  };
  session.rafId = requestAnimationFrame(tick);
}

function answerRound(optionIdx) {
  const session = activeSession;
  if (!session || session.locked) return;
  const round = session.rounds[session.roundIndex];
  if (!round || optionIdx < 0 || optionIdx >= round.options.length) return;

  session.locked = true;
  const tapPerf = performance.now();
  const isLastRound = session.roundIndex >= TOTAL_ROUNDS - 1;

  let finalTimeMs = 0;
  if (isLastRound) {
    finalTimeMs = Math.max(100, Math.round(tapPerf - session.startPerfMs));
    if (session.rafId) {
      cancelAnimationFrame(session.rafId);
      session.rafId = 0;
    }
    if (session.timerTextNode) {
      session.timerTextNode.nodeValue = formatQuizTime(finalTimeMs);
    }
  }

  const isCorrect = optionIdx === round.correctIndex;
  if (isCorrect) session.score += 1;

  session.answers.push({
    target: round.target,
    chosen: round.options[optionIdx],
    correct: isCorrect,
    roundMs: Math.max(50, Math.round(tapPerf - session.roundStartPerfMs)),
  });

  const dot = document.querySelector(`#sq-dots [data-dot="${session.roundIndex}"]`);
  if (dot) {
    dot.classList.remove('is-current');
    dot.classList.add(isCorrect ? 'is-hit' : 'is-miss');
  }

  const listEl = document.getElementById('sq-options-list');
  const buttons = listEl ? [...listEl.querySelectorAll('.sq-option-btn')] : [];
  const chosenBtn = buttons[optionIdx];
  if (chosenBtn) {
    chosenBtn.classList.add(isCorrect ? 'is-correct' : 'is-wrong');
    const stateSpan = chosenBtn.querySelector('.sq-option-state');
    if (stateSpan) stateSpan.innerHTML = isCorrect ? ICONS.check : ICONS.close;
    if (!reducedMotion()) {
      animateSpring(chosenBtn, [{ transform: 'scale(0.97)' }, { transform: 'scale(1)' }], 'press');
    }
  }
  if (!isCorrect && buttons[round.correctIndex]) {
    buttons[round.correctIndex].classList.add('is-correct-hint');
  }

  const prevAudio = getActiveAudio(session);
  try { prevAudio.pause(); } catch { /* ignore */ }

  if (isLastRound) {
    setTimeout(() => {
      if (activeSession !== session) return;
      finishSpeedQuiz(session, finalTimeMs);
    }, 170);
    return;
  }

  const nextIndex = session.roundIndex + 1;
  const nextRound = session.rounds[nextIndex];
  const nextAudio = getStandbyAudio(session);
  session.activeAudioKey = session.activeAudioKey === 'A' ? 'B' : 'A';
  playRoundAudio(session, nextAudio, nextRound.target);

  const upcoming = session.rounds[nextIndex + 1];
  if (upcoming?.target?.previewUrl) {
    primeAudioBuffer(prevAudio, upcoming.target.previewUrl, 2000);
  }
  const warmTarget = session.rounds[nextIndex + 3];
  if (warmTarget?.target?.previewUrl) {
    const w = new Audio();
    w.preload = 'auto';
    w.src = warmTarget.target.previewUrl;
    try { w.load(); } catch { /* ignore */ }
    session.warmers.push(w);
  }

  setTimeout(() => {
    if (activeSession !== session || !session.stageEl?.isConnected) return;
    session.roundIndex = nextIndex;
    session.roundStartPerfMs = performance.now();

    const numEl = document.getElementById('sq-round-num');
    if (numEl) numEl.textContent = `${nextIndex + 1}/${TOTAL_ROUNDS}`;

    const nextDot = document.querySelector(`#sq-dots [data-dot="${nextIndex}"]`);
    if (nextDot) nextDot.classList.add('is-current');

    const optsContainer = document.getElementById('sq-options-list');
    if (optsContainer) {
      optsContainer.innerHTML = renderRoundOptionsHtml(nextRound);
      if (!reducedMotion()) {
        animateSpring(optsContainer, [
          { opacity: 0.35, transform: 'translate3d(14px, 0, 0)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
        ], 'snappy');
      }
    }
    session.locked = false;
  }, 140);
}

// ──────────────────────────────────────────
// RESULTS VIEW & 3 SHARE FLOWS
// ──────────────────────────────────────────

function finishSpeedQuiz(session, finalTimeMs) {
  const root = document.getElementById('sq-root');
  const summary = {
    score: session.score,
    total: TOTAL_ROUNDS,
    timeMs: finalTimeMs,
    theme: session.artist.name,
    artistId: session.artist.id || '',
    artistPhoto: session.artist.photo || '',
    answers: session.answers,
    banner: session.banner,
  };
  cleanupSpeedQuiz();
  pendingBanner = null;

  const { stats, artistBest, isNewBest } = Storage.recordSpeedQuizResult({
    score: summary.score,
    total: summary.total,
    timeMs: summary.timeMs,
    theme: summary.theme,
    artistId: summary.artistId,
    artistPhoto: summary.artistPhoto,
  });

  lastResultSnapshot = { ...summary, stats, artistBest, isNewBest, postedToFeed: false };
  if (!root) return;
  renderResultsScreen(root, lastResultSnapshot);
}

function buildShareUrl(result) {
  const me = Storage.getActiveUser();
  const params = new URLSearchParams();
  params.set('score', String(result.score));
  params.set('time', String(result.timeMs));
  if (result.theme) params.set('theme', result.theme);
  if (result.artistId) params.set('artistId', result.artistId);
  if (me?.handle) params.set('by', me.handle);
  return `${publicOrigin()}/desafio/relampago?${params.toString()}`;
}

function renderChallengeOutcomeHtml(result) {
  const b = result.banner;
  if (!b || !b.timeMs) return '';
  const won = result.score > b.score || (result.score === b.score && result.timeMs < b.timeMs);
  const tied = result.score === b.score && result.timeMs === b.timeMs;
  const who = b.by ? esc(b.by) : 'o desafio';
  return `
    <div class="sq-versus-banner ${won ? 'is-win' : 'is-try'}">
      ${won
        ? `Você bateu <strong>${who}</strong> (${b.score}/${b.total} · ${esc(formatQuizTime(b.timeMs))})`
        : tied
          ? `Empate com <strong>${who}</strong>!`
          : `Meta de <strong>${who}</strong>: ${b.score}/${b.total} · ${esc(formatQuizTime(b.timeMs))}`}
    </div>`;
}

function renderResultsScreen(root, result) {
  const { score, total, timeMs, theme, artistId, artistPhoto, artistBest, stats, isNewBest, answers } = result;
  const timeFormatted = formatQuizTime(timeMs);
  const recScore = artistBest ? artistBest.bestScore : stats.bestScore;
  const recTime = artistBest ? artistBest.bestTimeMs : stats.bestTimeMs;
  const bestFormatted = formatQuizTime(recTime);
  const photoUrl = safeUrl(artistPhoto || '');

  root.innerHTML = `
    <div class="sq-results" id="sq-results">
      <div class="sq-results-card">
        <div class="sq-results-head">
          <div class="sq-results-artist-chip">
            ${photoUrl ? `<img src="${photoUrl}" alt="">` : ''}
            <span>${esc(theme)}</span>
          </div>
          ${isNewBest ? `<span class="sq-record-pill">${ICONS.trophy}<span>Novo recorde em ${esc(theme)}!</span></span>` : ''}
          <div class="sq-results-hero">
            <div class="sq-hero-metric">
              <span class="sq-hero-label">Acertos</span>
              <strong class="sq-hero-score">${score}<span>/${total}</span></strong>
            </div>
            <div class="sq-hero-sep" aria-hidden="true"></div>
            <div class="sq-hero-metric">
              <span class="sq-hero-label">Tempo</span>
              <strong class="sq-hero-time">${esc(timeFormatted)}</strong>
            </div>
          </div>
          <div class="sq-best-line">
            Seu recorde em ${esc(theme)}: <strong>${recScore}/10</strong> · <strong>${esc(bestFormatted)}</strong>
          </div>
        </div>

        ${renderChallengeOutcomeHtml(result)}

        <div class="sq-share-row">
          <button type="button" class="sq-share-btn" id="sq-share-link-btn" onclick="window._shareSpeedQuizLink(this)">
            ${LINK_ICON}
            <span>Link</span>
          </button>
          <button type="button" class="sq-share-btn" id="sq-share-chat-btn" onclick="window._openSpeedQuizChatShare()">
            ${ICONS.chat}
            <span>Chat</span>
          </button>
          <button type="button" class="sq-share-btn is-accent" id="sq-share-post-btn" onclick="window._shareSpeedQuizPost(this)">
            ${ICONS.send}
            <span>Postar</span>
          </button>
        </div>

        <div class="sq-results-actions">
          <button type="button" class="sq-start-btn" onclick="window._startSpeedQuiz()">
            ${ICONS.refresh}
            <span>Jogar de novo</span>
          </button>
          <button type="button" class="sq-change-artist-btn is-wide" onclick="window._openSpeedQuizPicker()">
            ${ICONS.search}<span>Trocar artista</span>
          </button>
        </div>
      </div>

      ${renderArtistLeaderboardHtml(theme, artistId)}

      <div class="sq-section">
        <div class="sq-breakdown-list">
          ${answers.map((ans, idx) => {
            const t = ans.target;
            const art = safeUrl(t.artworkThumb || t.artwork || '');
            return `
              <div class="sq-breakdown-row ${ans.correct ? 'is-hit' : 'is-miss'}">
                <span class="sq-bd-num">${idx + 1}</span>
                ${art ? `<img class="sq-bd-art" src="${art}" alt="" loading="lazy">` : `<span class="sq-bd-art sq-option-art-fallback">${ICONS.music}</span>`}
                <div class="sq-bd-info">
                  <strong>${esc(t.title)}</strong>
                  ${!ans.correct ? `<span>marcou "${esc(ans.chosen.title)}"</span>` : ''}
                </div>
                <span class="sq-bd-time">${(ans.roundMs / 1000).toFixed(1)}s</span>
                <span class="sq-bd-status" aria-label="${ans.correct ? 'Acertou' : 'Errou'}">${ans.correct ? ICONS.check : ICONS.close}</span>
                <button type="button" class="sq-bd-play" ${playAttr(t)} onclick="window._playTrack(${jsArg(t)})" aria-label="Ouvir ${esc(t.title)}">
                  ${playIcon(t)}
                </button>
              </div>`;
          }).join('')}
        </div>
      </div>
    </div>`;

  const resEl = document.getElementById('sq-results');
  if (resEl && !reducedMotion()) {
    animateSpring(resEl, [
      { opacity: 0, transform: 'translate3d(0, 14px, 0) scale(0.985)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
    ], 'smooth');
  }
}

// ──────────────────────────────────────────
// SHARE FLOWS: LINK, CHAT, POST
// ──────────────────────────────────────────

function copyQuizLink(btn) {
  if (!lastResultSnapshot) return;
  const url = buildShareUrl(lastResultSnapshot);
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
    showToast('Link copiado!');
  };
  const fallback = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      flash();
    } catch {
      showToast(url);
    }
  };
  if (!navigator.clipboard?.writeText) { fallback(); return; }
  navigator.clipboard.writeText(url).then(flash, fallback);
}

function openQuizChatShareModal() {
  if (!lastResultSnapshot) return;
  const body = document.getElementById('speed-quiz-share-modal-body');
  if (!body) return;

  const me = Storage.getActiveUser();
  const following = Storage.getFollowing(me.id);
  const contacts = Storage.getAllUsers().filter(u =>
    u.id !== me.id && (following.includes(u.id) || Storage.getChatMessages(me.id, u.id).length > 0)
  );

  let filterTerm = '';
  const sentIds = new Set();

  const drawContacts = () => {
    const q = filterTerm.trim().toLowerCase();
    const list = q
      ? contacts.filter(u => u.name.toLowerCase().includes(q) || (u.handle || '').toLowerCase().includes(q))
      : contacts;

    const rowsHtml = list.length ? list.map(u => {
      const sent = sentIds.has(u.id);
      return `
        <div class="sq-share-contact-row">
          <div class="sq-share-contact-avatar">${avatarInner(u.avatar, u.name)}</div>
          <div class="sq-share-contact-meta">
            <strong>${esc(u.name)}</strong>
            <span>${esc(u.handle || '')}</span>
          </div>
          <button
            type="button"
            class="doodle-btn ${sent ? 'doodle-btn-secondary' : 'doodle-btn-primary'} doodle-btn-sm"
            ${sent ? 'disabled' : ''}
            onclick="window._sendSpeedQuizToContact(${jsArg(u.id)}, this)"
          >
            ${sent ? 'Enviado ✓' : 'Enviar'}
          </button>
        </div>`;
    }).join('') : `
      <div class="sq-share-empty">
        ${contacts.length ? 'Ninguém encontrado.' : 'Siga alguém para enviar no chat.'}
      </div>`;

    const listContainer = document.getElementById('sq-share-contacts-list');
    if (listContainer) listContainer.innerHTML = rowsHtml;
  };

  const { score, total, timeMs, theme } = lastResultSnapshot;
  body.innerHTML = `
    <div class="sq-share-modal-wrap">
      <div class="sq-share-preview-chip">
        ${BOLT_ICON}
        <span><strong>${esc(theme)}</strong> · <strong>${score}/${total}</strong> em <strong>${esc(formatQuizTime(timeMs))}</strong></span>
      </div>
      ${contacts.length > 3 ? `
        <input
          type="text"
          class="doodle-input"
          placeholder="Buscar conversa..."
          oninput="window._filterSpeedQuizContacts(this.value)"
        >` : ''}
      <div class="sq-share-contacts-list" id="sq-share-contacts-list"></div>
    </div>`;

  window._filterSpeedQuizContacts = (val) => {
    filterTerm = val || '';
    drawContacts();
  };

  window._sendSpeedQuizToContact = (contactId, btn) => {
    if (!lastResultSnapshot || sentIds.has(contactId)) return;
    const { score: s, total: tot, timeMs: tMs, theme: th, artistId: aId } = lastResultSnapshot;
    const invite = {
      kind: 'speed_quiz',
      title: `Quiz · ${th}`,
      score: s,
      total: tot,
      timeMs: tMs,
      theme: th,
      ...(aId ? { artistId: aId } : {}),
    };
    Storage.sendMessage(
      me.id,
      contactId,
      `Fiz ${s}/${tot} em ${formatQuizTime(tMs)} no Quiz de ${th}!`,
      null,
      '',
      '',
      null,
      null,
      null,
      invite
    );
    sentIds.add(contactId);
    if (btn) {
      btn.disabled = true;
      btn.classList.remove('doodle-btn-primary');
      btn.classList.add('doodle-btn-secondary');
      btn.textContent = 'Enviado ✓';
      popIcon(btn);
    }
    const targetUser = Storage.getUserById(contactId);
    import('./chat.js').then(c => c.refreshChatFromServer?.()).catch(() => {});
    showToast(`Enviado para ${targetUser?.name || 'o chat'}!`);
  };

  drawContacts();
  openModal('speed-quiz-share-modal');
}

async function openQuizPostModal() {
  if (!lastResultSnapshot || lastResultSnapshot.postedToFeed) return;
  const body = document.getElementById('speed-quiz-post-modal-body');
  if (!body) return;

  if (!lastResultSnapshot.artistPhoto && lastResultSnapshot.theme) {
    const img = await getArtistImage(lastResultSnapshot.theme).catch(() => '');
    if (img) lastResultSnapshot.artistPhoto = img;
  }

  const { score, total, timeMs, theme, artistPhoto } = lastResultSnapshot;
  const formatted = formatQuizTime(timeMs);
  const photo = safeUrl(artistPhoto || '');

  body.innerHTML = `
    <div class="sq-post-modal-wrap">
      <textarea
        id="sq-post-text-input"
        class="doodle-input sq-post-textarea"
        rows="3"
        maxlength="500"
        placeholder="Escreva o texto do seu post..."
        onkeydown="if(event.key==='Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing){event.preventDefault();window._confirmSpeedQuizPost();}"
      ></textarea>

      <div class="post-speed-quiz sq-post-preview">
        <div class="post-sq-art">
          ${photo ? `<img src="${photo}" alt="${esc(theme)}">` : `<span class="post-sq-art-fallback">${ICONS.music}</span>`}
          <span class="post-sq-art-bolt" aria-hidden="true">${BOLT_ICON}</span>
        </div>
        <div class="post-sq-info">
          <div class="post-sq-kicker">Quiz Relâmpago</div>
          <div class="post-sq-artist">${esc(theme || 'Artista')}</div>
          <div class="post-sq-metrics">
            <strong>${score}<span>/${total}</span></strong>
            <span class="post-sq-dot" aria-hidden="true">·</span>
            <strong class="is-time">${esc(formatted)}</strong>
          </div>
        </div>
      </div>

      <div class="sq-post-modal-actions">
        <button type="button" class="doodle-btn doodle-btn-secondary" onclick="closeDoodleModal('speed-quiz-post-modal')">
          Cancelar
        </button>
        <button type="button" class="sq-post-submit-btn" onclick="window._confirmSpeedQuizPost()">
          ${ICONS.send}
          <span>Publicar</span>
        </button>
      </div>
    </div>`;

  const textarea = document.getElementById('sq-post-text-input');
  if (textarea) attachMentionAutocomplete(textarea);
  openModal('speed-quiz-post-modal');
  setTimeout(() => textarea?.focus(), 40);
}

function confirmQuizPost() {
  if (!lastResultSnapshot || lastResultSnapshot.postedToFeed) return;
  const { score, total, timeMs, theme, artistId, artistPhoto } = lastResultSnapshot;
  const text = (document.getElementById('sq-post-text-input')?.value || '').trim();

  Storage.createPost({
    text,
    mentions: mentionedIds(text),
    speedQuiz: {
      score,
      total,
      timeMs,
      theme,
      ...(artistId ? { artistId } : {}),
      ...(artistPhoto ? { artistPhoto } : {}),
    },
  });

  lastResultSnapshot.postedToFeed = true;
  closeModal('speed-quiz-post-modal');

  const btn = document.getElementById('sq-share-post-btn');
  if (btn) {
    btn.disabled = true;
    btn.classList.add('is-done');
    swapContent(btn, `${ICONS.check}<span>Postado</span>`);
    popIcon(btn);
  }
  window._onSpeedQuizPosted?.();
  showToast('Publicado no Feed!');
}

// ──────────────────────────────────────────
// GLOBAL WINDOW HANDLERS
// ──────────────────────────────────────────

window._searchSpeedQuizArtist = (val) => onSearchArtistInput(val);

window._chooseSpeedQuizArtist = (idx) => {
  const picked = artistResultsCache[idx];
  if (!picked) return;
  const rowPhotoImg = document.querySelectorAll('.sq-artist-row-photo img')[idx];
  selectArtist({
    id: picked.id,
    name: picked.name,
    genre: picked.genre || '',
    photo: rowPhotoImg?.src || '',
  });
};

window._pickSuggestedSpeedArtist = (idx) => {
  const list = window._sqSuggested || [];
  const picked = list[idx];
  if (!picked) return;
  const chipImg = document.querySelectorAll('.sq-quick-photo img')[idx];
  selectArtist({
    id: picked.id || '',
    name: picked.name,
    photo: chipImg?.src || picked.photo || '',
  });
};

window._pickSpeedQuizArtistDirect = (name, artistId = '') => {
  if (!name) return;
  selectArtist({ id: artistId || '', name, photo: '' });
};

window._openSpeedQuizPicker = () => {
  pickingArtist = true;
  renderSpeedQuizChallenge();
};

window._cancelSpeedQuizPicker = () => {
  pickingArtist = false;
  renderSpeedQuizChallenge();
};

window._dismissSpeedQuizBanner = () => {
  pendingBanner = null;
  renderSpeedQuizChallenge();
};

window._startSpeedQuiz = () => startSpeedQuiz();
window._answerSpeedQuiz = (idx) => answerRound(idx);

window._quitSpeedQuiz = () => {
  cleanupSpeedQuiz();
  renderSpeedQuizChallenge();
};

window._toggleSpeedQuizMute = () => {
  if (!activeSession) return;
  activeSession.muted = !activeSession.muted;
  [activeSession.audioA, activeSession.audioB].forEach(a => {
    if (a) a.muted = activeSession.muted;
  });
  const btn = document.getElementById('sq-mute-btn');
  if (btn) {
    swapContent(btn, activeSession.muted ? VOLUME_OFF_ICON : VOLUME_ON_ICON);
  }
};

window._replaySpeedQuizClip = () => {
  if (!activeSession) return;
  const round = activeSession.rounds[activeSession.roundIndex];
  const audioEl = getActiveAudio(activeSession);
  if (!audioEl || !round) return;
  const hint = document.getElementById('sq-audio-hint');
  if (hint) hint.hidden = true;
  try {
    audioEl.currentTime = Number.isFinite(audioEl.duration) && audioEl.duration > 8 ? 2.2 : 0;
    audioEl.muted = activeSession.muted;
    audioEl.play().catch(() => {});
  } catch { /* ignore */ }
};

window._shareSpeedQuizLink = (btn) => copyQuizLink(btn);
window._openSpeedQuizChatShare = () => openQuizChatShareModal();
window._shareSpeedQuizPost = () => openQuizPostModal();
window._confirmSpeedQuizPost = () => confirmQuizPost();

window._shareCurrentArtistRecord = (channel, btn) => {
  if (!selectedArtist) return;
  const rec = Storage.getArtistSpeedQuizBest(selectedArtist.name, selectedArtist.id);
  if (!rec || !(rec.bestTimeMs > 0)) return;
  lastResultSnapshot = {
    score: rec.bestScore,
    total: TOTAL_ROUNDS,
    timeMs: rec.bestTimeMs,
    theme: selectedArtist.name,
    artistId: selectedArtist.id || rec.artistId || '',
    artistPhoto: selectedArtist.photo || rec.artistPhoto || '',
    postedToFeed: false,
  };
  if (channel === 'link') copyQuizLink(btn);
  else if (channel === 'chat') openQuizChatShareModal();
  else if (channel === 'post') openQuizPostModal();
};

window._shareSavedSpeedQuiz = (item) => {
  if (!item || !(Number(item.timeMs) > 0)) return;
  const rec = Storage.getArtistSpeedQuizBest(item.theme, item.artistId);
  lastResultSnapshot = {
    score: Number(item.score) || 0,
    total: Number(item.total) || TOTAL_ROUNDS,
    timeMs: Number(item.timeMs),
    theme: item.theme || '',
    artistId: item.artistId || rec?.artistId || '',
    artistPhoto: rec?.artistPhoto || '',
    postedToFeed: false,
  };
  const body = document.getElementById('speed-quiz-post-modal-body');
  if (!body) { openQuizPostModal(); return; }
  body.innerHTML = `
    <div class="sq-post-modal-wrap">
      <div class="sq-share-preview-chip">
        ${BOLT_ICON}
        <span><strong>${esc(lastResultSnapshot.theme)}</strong> · <strong>${lastResultSnapshot.score}/${lastResultSnapshot.total}</strong> em <strong>${esc(formatQuizTime(lastResultSnapshot.timeMs))}</strong></span>
      </div>
      <div class="sq-share-row">
        <button type="button" class="sq-share-btn" onclick="window._shareSpeedQuizLink(this)">
          ${LINK_ICON}<span>Link</span>
        </button>
        <button type="button" class="sq-share-btn" onclick="closeDoodleModal('speed-quiz-post-modal');window._openSpeedQuizChatShare()">
          ${ICONS.chat}<span>Chat</span>
        </button>
        <button type="button" class="sq-share-btn is-accent" onclick="window._shareSpeedQuizPost()">
          ${ICONS.send}<span>Postar</span>
        </button>
      </div>
    </div>`;
  openModal('speed-quiz-post-modal');
};
