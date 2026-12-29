// Letrar — Desafio de completar a letra (musicask)
// 5-round lyric-completion challenge per artist with audio preview, progressive
// word-level fuzzy matching, hints, personal/artist records, and Feed/Chat/Link sharing.

import { esc, safeUrl, avatarInner } from './dom.js';
import * as Storage from './storage.js';
import { searchArtists, lookupArtistSongs } from './api.js';
import { getArtistImage } from './lastfm.js';
import { globalAudio } from './audio.js';
import { ICONS } from './icons.js';
import { animateSpring, reducedMotion, swapContent, popIcon, growFrom } from './motion.js';
import { showToast } from './profile.js';
import { attachMentionAutocomplete, mentionedIds } from './mentions.js';
import { publicOrigin } from './appPromo.js';
import { fetchLyrics } from './lyricPicker.js';
import { getPersonalMusicProfile } from './recommendations.js';
import {
  LETRAR_CHALLENGE_ID,
  LETRAR_ROUNDS,
  pickLyricChallenge,
  evaluateLineGuess,
  computeLetrarRoundScore,
  summarizeLetrarRun,
  buildLetrarShareText,
} from './letrarCore.js';

export { LETRAR_CHALLENGE_ID };

const FALLBACK_ARTISTS = [
  'Arctic Monkeys',
  'The Weeknd',
  'Radiohead',
  'Taylor Swift',
  'Frank Ocean',
  'Lana Del Rey',
];

const COPY_ICON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`;

// ──────────────────────────────────────────
// MODULE STATE
// ──────────────────────────────────────────

let activeContainer = null;
let pendingBanner = null;
let selectedArtist = null; // { id: string, name: string, photo: string }
let screen = 'setup'; // 'setup' | 'loading' | 'playing' | 'result'
let asyncToken = 0;

let searchDebounceTimer = null;
let searchToken = 0;
let searchQuery = '';
let searchResults = [];

let activeAudio = null;
let audioPlaying = false;
let gameState = null;
let lastResult = null;

const artistPhotoCache = new Map();
const normName = (s) => String(s || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

const cleanSongKey = (title) => String(title || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/\s*(\([^()]*\)|\[[^[\]]*\])/g, '')
  .replace(/\s*-\s*(remaster|live|ao vivo|mono|stereo|single|radio edit|deluxe|acoustic|explicit|clean).*$/i, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

function shuffle(arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

// ──────────────────────────────────────────
// PUBLIC LIFECYCLE & BANNER API
// ──────────────────────────────────────────

/**
 * Stores an incoming challenge invite shown as a banner on the Setup screen.
 * @param {{ artistName?: string, artistId?: string, fromName?: string, score?: number, solved?: number } | null} banner
 */
export function setPendingLetrarBanner(banner) {
  if (!banner || !banner.artistName) {
    pendingBanner = null;
    return;
  }
  pendingBanner = {
    artistName: String(banner.artistName || '').trim(),
    artistId: String(banner.artistId || '').trim(),
    fromName: String(banner.fromName || '').trim(),
    score: banner.score != null && Number.isFinite(Number(banner.score)) ? Number(banner.score) : null,
    solved: banner.solved != null && Number.isFinite(Number(banner.solved)) ? Number(banner.solved) : null,
  };
  selectedArtist = {
    id: pendingBanner.artistId,
    name: pendingBanner.artistName,
    photo: artistPhotoCache.get(normName(pendingBanner.artistName)) || '',
  };
}

function stopPreviewAudio() {
  audioPlaying = false;
  if (!activeAudio) return;
  try {
    activeAudio.onended = null;
    activeAudio.onpause = null;
    activeAudio.onplay = null;
    activeAudio.onerror = null;
    activeAudio.pause();
    activeAudio.removeAttribute('src');
    activeAudio.load?.();
  } catch { /* ignore */ }
  activeAudio = null;
}

/**
 * Stops preview audio, cancels in-flight async operations, and restores body class.
 */
export function cleanupLetrar() {
  asyncToken += 1;
  searchToken += 1;
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }
  stopPreviewAudio();
  document.body.classList.remove('quiz-playing');
  if (screen === 'playing' || screen === 'loading') {
    screen = 'setup';
    gameState = null;
  }
}

// ──────────────────────────────────────────
// ARTIST PHOTOS & QUICK CHIPS
// ──────────────────────────────────────────

async function fetchArtistPhotoCached(name) {
  const key = normName(name);
  if (!key) return '';
  if (artistPhotoCache.has(key)) return artistPhotoCache.get(key);
  try {
    const url = await getArtistImage(name);
    const clean = safeUrl(url || '');
    artistPhotoCache.set(key, clean);
    return clean;
  } catch {
    return '';
  }
}

function hydrateArtistPhotos(root, token) {
  if (!root) return;
  const targets = root.querySelectorAll('[data-lt-photo-artist]');
  targets.forEach((el) => {
    const name = el.dataset.ltPhotoArtist;
    if (!name) return;
    fetchArtistPhotoCached(name).then((url) => {
      if (token !== asyncToken || !url || !el.isConnected) return;
      if (el.tagName === 'IMG') {
        el.src = url;
        el.hidden = false;
      } else {
        el.innerHTML = `<img src="${url}" alt="${esc(name)}" loading="lazy" decoding="async">`;
      }
      if (selectedArtist && normName(selectedArtist.name) === normName(name) && !selectedArtist.photo) {
        selectedArtist.photo = url;
      }
    });
  });
}

function buildQuickArtists() {
  const seen = new Set();
  const list = [];

  const pushArtist = (rawName) => {
    const name = String(rawName || '').trim();
    const key = normName(name);
    if (!key || seen.has(key)) return;
    seen.add(key);
    list.push({
      id: '',
      name,
      photo: artistPhotoCache.get(key) || '',
    });
  };

  try {
    const profile = getPersonalMusicProfile(20);
    if (Array.isArray(profile?.tracks)) {
      for (const t of profile.tracks) {
        if (list.length >= 6) break;
        if (t?.artist) {
          const primary = String(t.artist).split(/\s*(?:&|,|\bfeat\.?|\bft\.?)\s*/i)[0].trim();
          pushArtist(primary);
        }
      }
    }
    const me = Storage.getActiveUser?.();
    if (Array.isArray(me?.topArtistsMonth)) {
      for (const a of me.topArtistsMonth) {
        if (list.length >= 6) break;
        pushArtist(typeof a === 'string' ? a : a?.name);
      }
    }
    if (Array.isArray(me?.vinylWall)) {
      for (const b of me.vinylWall) {
        if (list.length >= 6) break;
        if (b?.type === 'artist' && b.artist?.name) pushArtist(b.artist.name);
        else if (b?.type === 'album' && b.album?.artist) pushArtist(b.album.artist);
      }
    }
  } catch { /* ignore */ }

  for (const fallback of FALLBACK_ARTISTS) {
    if (list.length >= 6) break;
    pushArtist(fallback);
  }

  return list.slice(0, 6);
}

function getArtistLeaderboardEntries(artistName) {
  if (!artistName) return [];
  try {
    const raw = Storage.getLetrarLeaderboard?.(artistName);
    if (!Array.isArray(raw)) return [];
    return raw.map((entry) => {
      const user = entry?.userId ? Storage.getUserById?.(entry.userId) : null;
      return {
        userId: entry.userId || user?.id || '',
        name: entry.name || entry.userName || user?.name || 'Jogador',
        avatar: entry.avatar || user?.avatar || '',
        score: Number(entry.bestScore ?? entry.totalScore ?? entry.score ?? 0) || 0,
        solved: Number(entry.bestSolved ?? entry.solvedCount ?? entry.solved ?? 0) || 0,
        totalRounds: Number(entry.totalRounds) || LETRAR_ROUNDS,
      };
    });
  } catch {
    return [];
  }
}

// ──────────────────────────────────────────
// SETUP SCREEN RENDERING
// ──────────────────────────────────────────

function renderBannerHtml() {
  if (!pendingBanner) return '';
  const from = pendingBanner.fromName || 'Um amigo';
  const details = [];
  if (pendingBanner.score != null) details.push(`${pendingBanner.score} pts`);
  if (pendingBanner.solved != null) details.push(`${pendingBanner.solved}/${LETRAR_ROUNDS} linhas`);

  return `
    <div class="lt-challenge-banner">
      <div class="lt-banner-icon" aria-hidden="true">${ICONS.trophy}</div>
      <div class="lt-selected-info">
        <strong>${esc(from)} te desafiou em ${esc(pendingBanner.artistName)}</strong>
        <span>${details.length ? esc(details.join(' · ')) : 'Aceite o desafio e tente superar!'}</span>
      </div>
      <button type="button" class="lt-start-btn" data-lt-action="accept-banner">
        ${ICONS.play}<span>Aceitar</span>
      </button>
    </div>`;
}

function renderSelectedArtistHtml() {
  if (!selectedArtist) return '';
  const photo = safeUrl(selectedArtist.photo || artistPhotoCache.get(normName(selectedArtist.name)) || '');
  return `
    <div class="lt-selected-artist">
      ${photo
        ? `<img class="lt-selected-avatar" src="${photo}" alt="${esc(selectedArtist.name)}">`
        : `<div class="lt-selected-avatar" data-lt-photo-artist="${esc(selectedArtist.name)}" style="display:grid;place-items:center;color:var(--text-2);overflow:hidden;">${ICONS.music}</div>`}
      <div class="lt-selected-info">
        <strong>${esc(selectedArtist.name)}</strong>
        <span>${LETRAR_ROUNDS} músicas · completar a linha da letra</span>
      </div>
      <button type="button" class="lt-start-btn" id="lt-start-btn" data-lt-action="start">
        ${ICONS.play}<span>Começar Letrar</span>
      </button>
    </div>`;
}

function renderRecordsCardHtml() {
  if (!selectedArtist?.name) return '';
  const entries = getArtistLeaderboardEntries(selectedArtist.name).slice(0, 5);
  return `
    <div class="lt-records-card">
      <div class="lt-records-head">
        <h3>Recordes · ${esc(selectedArtist.name)}</h3>
        <span>${entries.length ? `Top ${entries.length}` : 'Sem recordes'}</span>
      </div>
      ${entries.length ? entries.map((r, i) => `
        <div class="lt-record-row">
          <span class="lt-record-rank">${i + 1}</span>
          <div class="lt-record-user">
            <span class="lt-record-avatar">${avatarInner(r.avatar, r.name)}</span>
            <span class="lt-record-name">${esc(r.name)}</span>
          </div>
          <span class="lt-record-score">${r.score} pts · ${r.solved}/${r.totalRounds}</span>
        </div>
      `).join('') : `
        <p class="lt-sub" style="font-size:0.84rem;">Ninguém completou ${esc(selectedArtist.name)} ainda. Seja o primeiro!</p>
      `}
    </div>`;
}

function renderDropdownHtml(results) {
  if (!results.length) {
    return `<div style="padding:12px 10px;font-size:0.84rem;color:var(--text-2);">Nenhum artista encontrado.</div>`;
  }
  return results.map((a, idx) => {
    const cached = safeUrl(artistPhotoCache.get(normName(a.name)) || '');
    return `
      <button type="button" class="lt-dd-row" data-lt-action="pick-search-artist" data-idx="${idx}">
        <span class="lt-dd-avatar" ${cached ? '' : `data-lt-photo-artist="${esc(a.name)}"`}>
          ${cached ? `<img src="${cached}" alt="" loading="lazy" decoding="async">` : ICONS.music}
        </span>
        <span class="lt-dd-meta">
          <strong class="lt-dd-name">${esc(a.name)}</strong>
          ${a.genre ? `<span class="lt-dd-sub">${esc(a.genre)}</span>` : ''}
        </span>
      </button>`;
  }).join('');
}

function renderSetupScreen(container) {
  document.body.classList.remove('quiz-playing');
  stopPreviewAudio();

  const quickArtists = buildQuickArtists();
  if (!selectedArtist && quickArtists.length) {
    selectedArtist = { ...quickArtists[0] };
  }

  const creditUser = (Storage.getAllUsers?.() || []).find(
    (u) => String(u?.handle || '').replace(/^@/, '').toLowerCase() === 'minorbutmajor'
  );
  const creditHtml = creditUser
    ? `<button type="button" class="lt-credit-link" onclick="window._openUserProfile && window._openUserProfile(${jsArg(creditUser.id)})">@minorbutmajor</button>`
    : `<span class="lt-credit-link">@minorbutmajor</span>`;

  const token = asyncToken;
  container.innerHTML = `
    <div class="lt-shell">
      <div class="lt-setup">
        <div class="lt-hero">
          <span class="lt-kicker">${ICONS.quote}<span>Novo desafio · letras de cor</span></span>
          <h1 class="lt-title">Letrar</h1>
          <p class="lt-sub">Leia o contexto da letra e complete o verso sem ver o título da música.</p>
          <p class="lt-credit">Ideia sugerida por ${creditHtml}</p>
        </div>

        ${renderBannerHtml()}

        <div class="lt-search-box" id="lt-search-box">
          <span class="lt-search-icon" aria-hidden="true">${ICONS.search}</span>
          <input
            type="search"
            id="lt-artist-search"
            class="lt-search-input"
            placeholder="Buscar artista…"
            autocomplete="off"
            spellcheck="false"
            value="${esc(searchQuery)}"
          >
          <div class="lt-dropdown" id="lt-artist-dropdown" hidden></div>
        </div>

        <div class="lt-quick-chips" id="lt-quick-chips">
          ${quickArtists.map((a, idx) => {
            const isActive = selectedArtist && normName(selectedArtist.name) === normName(a.name);
            const photo = safeUrl(a.photo || artistPhotoCache.get(normName(a.name)) || '');
            return `
              <button
                type="button"
                class="lt-chip ${isActive ? 'is-active' : ''}"
                data-lt-action="pick-quick-artist"
                data-name="${esc(a.name)}"
                data-idx="${idx}"
              >
                ${photo
                  ? `<img src="${photo}" alt="" loading="lazy" decoding="async">`
                  : `<img src="" alt="" hidden data-lt-photo-artist="${esc(a.name)}">`}
                <span>${esc(a.name)}</span>
              </button>`;
          }).join('')}
        </div>

        <div id="lt-selected-slot">${renderSelectedArtistHtml()}</div>
        <div id="lt-records-slot">${renderRecordsCardHtml()}</div>
      </div>
    </div>`;

  bindSetupInteractions(container);
  hydrateArtistPhotos(container, token);
}

function updateSelectedArtistSlots(container) {
  const selectedSlot = container.querySelector('#lt-selected-slot');
  const recordsSlot = container.querySelector('#lt-records-slot');
  if (selectedSlot) selectedSlot.innerHTML = renderSelectedArtistHtml();
  if (recordsSlot) recordsSlot.innerHTML = renderRecordsCardHtml();

  const chips = container.querySelectorAll('.lt-chip');
  const activeKey = normName(selectedArtist?.name || '');
  chips.forEach((chip) => {
    chip.classList.toggle('is-active', normName(chip.dataset.name) === activeKey);
  });

  hydrateArtistPhotos(selectedSlot, asyncToken);
}

function bindSetupInteractions(container) {
  const input = container.querySelector('#lt-artist-search');
  const dropdown = container.querySelector('#lt-artist-dropdown');

  if (input && dropdown) {
    input.addEventListener('input', () => {
      searchQuery = input.value || '';
      if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
      const q = searchQuery.trim();
      if (q.length < 2) {
        searchResults = [];
        dropdown.innerHTML = '';
        dropdown.hidden = true;
        return;
      }
      const myToken = ++searchToken;
      searchDebounceTimer = setTimeout(async () => {
        try {
          const found = await searchArtists(q, 8);
          if (myToken !== searchToken || !dropdown.isConnected) return;
          searchResults = Array.isArray(found) ? found : [];
          dropdown.innerHTML = renderDropdownHtml(searchResults);
          dropdown.hidden = false;
          hydrateArtistPhotos(dropdown, asyncToken);
        } catch {
          if (myToken !== searchToken || !dropdown.isConnected) return;
          searchResults = [];
          dropdown.innerHTML = renderDropdownHtml([]);
          dropdown.hidden = false;
        }
      }, 280);
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        dropdown.hidden = true;
      }
    });
  }
}

// ──────────────────────────────────────────
// PRELOADING 5 VALID LYRIC ROUNDS
// ──────────────────────────────────────────

function renderLoadingScreen(container, artistName) {
  container.innerHTML = `
    <div class="lt-shell">
      <div class="rm-loading-box">
        <span class="rm-loader-bars" aria-hidden="true"><i></i><i></i><i></i></span>
        <span>Preparando ${LETRAR_ROUNDS} músicas e letras…</span>
        ${artistName ? `<span style="font-size:0.82rem;color:var(--text-2);">${esc(artistName)}</span>` : ''}
      </div>
    </div>`;
}

async function startLetrarGame(artistInput) {
  const container = activeContainer;
  if (!container || !artistInput?.name) return;

  const startBtn = container.querySelector('#lt-start-btn');
  if (startBtn) startBtn.disabled = true;

  globalAudio.pause?.();
  stopPreviewAudio();

  const token = ++asyncToken;
  screen = 'loading';
  renderLoadingScreen(container, artistInput.name);

  const artist = {
    id: String(artistInput.id || '').trim(),
    name: String(artistInput.name || '').trim(),
    photo: safeUrl(artistInput.photo || artistPhotoCache.get(normName(artistInput.name)) || ''),
  };

  try {
    // Resolve artist ID if missing, and hydrate artist photo in parallel
    const [resolvedPhoto, resolvedArtistList] = await Promise.all([
      artist.photo ? Promise.resolve(artist.photo) : fetchArtistPhotoCached(artist.name),
      artist.id ? Promise.resolve([]) : searchArtists(artist.name, 5).catch(() => []),
    ]);
    if (token !== asyncToken) return;

    if (resolvedPhoto) artist.photo = resolvedPhoto;
    if (!artist.id && Array.isArray(resolvedArtistList) && resolvedArtistList.length) {
      const targetKey = normName(artist.name);
      const exact = resolvedArtistList.find((a) => normName(a.name) === targetKey) || resolvedArtistList[0];
      if (exact?.id) artist.id = String(exact.id);
    }

    const rawTracks = await lookupArtistSongs(artist.id, artist.name, 60);
    if (token !== asyncToken) return;

    // Deduplicate by cleaned title and prefer tracks with previewUrl (shuffled within each bucket)
    const seenTitles = new Set();
    const withPreview = [];
    const withoutPreview = [];

    for (const t of Array.isArray(rawTracks) ? rawTracks : []) {
      if (!t?.title) continue;
      const key = cleanSongKey(t.title);
      if (!key || seenTitles.has(key)) continue;
      seenTitles.add(key);
      if (t.previewUrl) withPreview.push(t);
      else withoutPreview.push(t);
    }

    const candidates = [...shuffle(withPreview), ...shuffle(withoutPreview)].slice(0, 32);
    const validRounds = [];
    const runSalt = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    // Check tracks in parallel batches of 4 until we collect LETRAR_ROUNDS (5) valid rounds
    for (let i = 0; i < candidates.length && validRounds.length < LETRAR_ROUNDS; i += 4) {
      const batch = candidates.slice(i, i + 4);
      const results = await Promise.all(
        batch.map(async (track, offset) => {
          try {
            const lyrics = await fetchLyrics(track);
            if (!lyrics) return null;
            const challenge = pickLyricChallenge(lyrics, {
              seed: `${track.id || track.title}:${runSalt}:${i + offset}`,
            });
            if (!challenge) return null;
            return { track, challenge };
          } catch {
            return null;
          }
        })
      );
      if (token !== asyncToken) return;

      for (const item of results) {
        if (item && validRounds.length < LETRAR_ROUNDS) {
          validRounds.push(item);
        }
      }
    }

    if (token !== asyncToken) return;

    if (validRounds.length < 2) {
      showToast('Poucas letras disponíveis para este artista. Tente outro!');
      screen = 'setup';
      renderSetupScreen(container);
      return;
    }

    pendingBanner = null;
    selectedArtist = { ...artist };

    gameState = {
      artist,
      currentIndex: 0,
      totalScore: 0,
      rounds: validRounds.map(({ track, challenge }) => ({
        track,
        challenge,
        revealed: new Set(),
        initialsHint: false,
        songHint: false,
        wordsRevealed: 0,
        wrongAttempts: 0,
        status: 'active', // 'active' | 'solved' | 'skipped'
        score: 0,
        feedback: null, // { type: 'ok' | 'err' | 'info', text: string }
      })),
    };

    screen = 'playing';
    document.body.classList.add('quiz-playing');
    renderActiveStage(container);
  } catch {
    if (token !== asyncToken) return;
    showToast('Erro ao carregar músicas. Tente novamente!');
    screen = 'setup';
    renderSetupScreen(container);
  }
}

// ──────────────────────────────────────────
// ACTIVE GAME STAGE
// ──────────────────────────────────────────

function currentRound() {
  if (!gameState) return null;
  return gameState.rounds[gameState.currentIndex] || null;
}

function updateAudioUi() {
  const bar = activeContainer?.querySelector('.lt-audio-bar');
  const btn = activeContainer?.querySelector('.lt-audio-btn');
  const status = activeContainer?.querySelector('.lt-audio-status');
  const round = currentRound();
  if (!bar || !btn || !status || !round) return;

  const hasPreview = Boolean(round.track?.previewUrl);
  bar.classList.toggle('is-playing', audioPlaying);
  btn.disabled = !hasPreview;
  btn.innerHTML = audioPlaying ? ICONS.pause : ICONS.play;
  btn.setAttribute('aria-label', audioPlaying ? 'Pausar trecho' : 'Ouvir trecho da música');
  status.textContent = !hasPreview
    ? 'Prévia indisponível'
    : (audioPlaying ? 'Trecho tocando' : 'Ouvir trecho da música');
}

function playRoundAudio() {
  const round = currentRound();
  const url = safeUrl(round?.track?.previewUrl || '');
  if (!url) return;
  if (activeAudio && activeAudio.dataset?.ltSrc === url && audioPlaying) {
    updateAudioUi();
    return;
  }
  toggleRoundAudio();
}

function toggleRoundAudio() {
  const round = currentRound();
  const url = safeUrl(round?.track?.previewUrl || '');
  if (!url) return;

  if (activeAudio && audioPlaying) {
    activeAudio.pause();
    audioPlaying = false;
    updateAudioUi();
    return;
  }

  globalAudio.pause?.();

  if (!activeAudio || activeAudio.dataset?.ltSrc !== url) {
    stopPreviewAudio();
    const audio = new Audio(url);
    audio.loop = true;
    audio.volume = 0.85;
    audio.dataset.ltSrc = url;
    audio.onplay = () => {
      if (activeAudio !== audio) return;
      audioPlaying = true;
      updateAudioUi();
    };
    audio.onpause = () => {
      if (activeAudio !== audio) return;
      audioPlaying = false;
      updateAudioUi();
    };
    audio.onerror = () => {
      if (activeAudio !== audio) return;
      audioPlaying = false;
      updateAudioUi();
      showToast('Não foi possível tocar o trecho desta música.');
    };
    activeAudio = audio;
  }

  activeAudio.play().then(() => {
    audioPlaying = true;
    updateAudioUi();
  }).catch(() => {
    audioPlaying = false;
    updateAudioUi();
  });
}

function renderWordSlotsHtml(round) {
  return round.challenge.words.map((w, idx) => {
    if (round.revealed.has(idx)) {
      return `<span class="lt-word-slot is-revealed" data-slot-idx="${idx}">${esc(w.raw)}</span>`;
    }
    if (round.status === 'skipped') {
      return `<span class="lt-word-slot is-missed" data-slot-idx="${idx}">${esc(w.raw)}</span>`;
    }
    if (round.initialsHint) {
      const masked = `${w.raw[0] || ''}${'_'.repeat(Math.max(1, w.clean.length - 1))}`;
      return `<span class="lt-word-slot is-initial" data-slot-idx="${idx}">${esc(masked)}</span>`;
    }
    const blanks = '_'.repeat(Math.max(2, Math.min(8, w.clean.length)));
    return `<span class="lt-word-slot" data-slot-idx="${idx}">${blanks}</span>`;
  }).join('');
}

function renderMysteryCardHtml(round) {
  const revealed = round.songHint || round.status !== 'active';
  const art = safeUrl(round.track.artwork || '');
  const artHtml = art ? `<img src="${art}" alt="">` : ICONS.disc;
  if (!revealed) {
    return `
      <div class="lt-mystery-card">
        <div class="lt-mystery-art">${artHtml}</div>
        <div class="lt-mystery-meta">
          <strong>Título oculto</strong>
          <span>${esc(round.track.artist)} · complete o verso ou peça dica</span>
        </div>
      </div>`;
  }
  return `
    <div class="lt-mystery-card is-revealed">
      <div class="lt-mystery-art">${artHtml}</div>
      <div class="lt-mystery-meta">
        <strong>${esc(round.track.title)}</strong>
        <span>${esc(round.track.artist)}</span>
      </div>
    </div>`;
}

function renderActiveStage(container, { newlyRevealed = [], keepFocus = false } = {}) {
  const round = currentRound();
  if (!gameState || !round) return;

  const isActive = round.status === 'active';
  const isLast = gameState.currentIndex >= gameState.rounds.length - 1;
  const hasPreview = Boolean(round.track?.previewUrl);

  const dotsHtml = gameState.rounds.map((r, idx) => {
    let cls = 'lt-dot';
    if (r.status === 'solved') cls += ' is-done';
    else if (r.status === 'skipped') cls += ' is-miss';
    else if (idx === gameState.currentIndex) cls += ' is-now';
    return `<span class="${cls}" aria-label="Rodada ${idx + 1}"></span>`;
  }).join('');

  const feedbackHtml = round.feedback
    ? `<div class="lt-feedback is-${esc(round.feedback.type)}">${esc(round.feedback.text)}</div>`
    : `<div class="lt-feedback"></div>`;

  container.innerHTML = `
    <div class="lt-shell">
      <div class="lt-stage">
        <div class="lt-topbar">
          <button type="button" class="lt-back-btn" data-lt-action="quit" aria-label="Sair do desafio">
            ${ICONS.close}
          </button>
          <div class="lt-progress-dots" role="status" aria-label="Rodada ${gameState.currentIndex + 1} de ${gameState.rounds.length}">
            ${dotsHtml}
          </div>
          <div class="lt-score-pill">${gameState.totalScore} pts</div>
        </div>

        ${renderMysteryCardHtml(round)}

        ${!isActive && hasPreview ? `
          <div class="lt-audio-bar ${audioPlaying ? 'is-playing' : ''}">
            <button type="button" class="lt-audio-btn" data-lt-action="toggle-audio" aria-label="${audioPlaying ? 'Pausar trecho' : 'Ouvir trecho da música'}">
              ${audioPlaying ? ICONS.pause : ICONS.play}
            </button>
            <div class="lt-audio-meta">
              <span class="lt-audio-status">${audioPlaying ? 'Trecho tocando' : 'Ouvir trecho da música'}</span>
            </div>
            <div class="lt-eq" aria-hidden="true"><i></i><i></i><i></i></div>
          </div>
        ` : ''}

        <div class="lt-lyric-card">
          ${round.challenge.contextLines.map((line) => `<p class="lt-ctx-line">${esc(line)}</p>`).join('')}
          <div class="lt-target-wrap">
            <div class="lt-word-slots" id="lt-word-slots">
              ${renderWordSlotsHtml(round)}
            </div>
          </div>
        </div>

        ${isActive ? `
          <form class="lt-guess-form" id="lt-guess-form" autocomplete="off">
            <input
              type="text"
              class="lt-guess-input"
              id="lt-guess-input"
              placeholder="Digite o resto da linha…"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
            >
            <button type="submit" class="doodle-btn doodle-btn-primary lt-guess-submit">Enviar</button>
          </form>
          ${feedbackHtml}
          <div class="lt-hints-row">
            <button type="button" class="lt-hint-btn" data-lt-action="hint-initials" ${round.initialsHint ? 'disabled' : ''}>
              <span>Iniciais</span>
              <span class="lt-cost">-150</span>
            </button>
            <button type="button" class="lt-hint-btn" data-lt-action="hint-song" ${round.songHint ? 'disabled' : ''}>
              <span>Revelar música</span>
              <span class="lt-cost">-250</span>
            </button>
            <button type="button" class="lt-hint-btn" data-lt-action="hint-word">
              <span>+1 palavra</span>
              <span class="lt-cost">-200</span>
            </button>
            <button type="button" class="lt-skip-btn" data-lt-action="skip">
              <span>Pular</span>
              <span class="lt-cost">0 pts</span>
            </button>
          </div>
        ` : `
          ${feedbackHtml}
          <button type="button" class="lt-next-btn" data-lt-action="next">
            <span>${isLast ? 'Ver resultado' : 'Próxima rodada'}</span>
            ${ICONS.chevronRight}
          </button>
        `}
      </div>
    </div>`;

  // Pop newly revealed slots smoothly
  if (newlyRevealed.length && !reducedMotion()) {
    newlyRevealed.forEach((idx, i) => {
      const slot = container.querySelector(`[data-slot-idx="${idx}"]`);
      if (slot) {
        animateSpring(
          slot,
          [{ transform: 'scale(0.86)' }, { transform: 'scale(1)' }],
          'pop',
          { delay: i * 30 }
        );
      }
    });
  }

  if (keepFocus && isActive) {
    const input = container.querySelector('#lt-guess-input');
    input?.focus({ preventScroll: true });
  }
}

function finalizeSolvedRound(round) {
  round.status = 'solved';
  round.score = computeLetrarRoundScore({
    solved: true,
    initialsHint: round.initialsHint,
    songHint: round.songHint,
    wordsRevealed: round.wordsRevealed,
    wrongAttempts: round.wrongAttempts,
  });
  gameState.totalScore += round.score;
}

function handleGuessSubmit(form) {
  const round = currentRound();
  if (!round || round.status !== 'active' || !activeContainer) return;

  const input = form.querySelector('#lt-guess-input');
  const guessText = (input?.value || '').trim();
  if (!guessText) {
    input?.focus({ preventScroll: true });
    return;
  }

  const res = evaluateLineGuess(round.challenge.words, round.revealed, guessText);

  if (res.newlyRevealed.length > 0) {
    round.revealed = new Set(res.allRevealed);
    if (res.complete) {
      finalizeSolvedRound(round);
      round.feedback = { type: 'ok', text: `Na mosca! +${round.score} pts` };
      renderActiveStage(activeContainer, { newlyRevealed: res.newlyRevealed });
      playRoundAudio();
    } else {
      const count = res.newlyRevealed.length;
      round.feedback = {
        type: 'ok',
        text: count === 1 ? '1 palavra certa!' : `${count} palavras certas!`,
      };
      renderActiveStage(activeContainer, { newlyRevealed: res.newlyRevealed, keepFocus: true });
    }
    return;
  }

  // Wrong attempt
  round.wrongAttempts += 1;
  round.feedback = {
    type: 'err',
    text: 'Nenhuma palavra nova acertada — tente de novo ou peça uma dica',
  };

  const fb = activeContainer.querySelector('.lt-feedback');
  if (fb) {
    fb.className = 'lt-feedback is-err';
    fb.textContent = round.feedback.text;
  }
  if (input) {
    input.select?.();
    if (!reducedMotion()) {
      animateSpring(
        input,
        [
          { transform: 'translateX(0)' },
          { transform: 'translateX(-6px)' },
          { transform: 'translateX(5px)' },
          { transform: 'translateX(-3px)' },
          { transform: 'translateX(0)' },
        ],
        'snappy'
      );
    }
  }
}

function handleHintInitials() {
  const round = currentRound();
  if (!round || round.status !== 'active' || round.initialsHint || !activeContainer) return;
  round.initialsHint = true;
  round.feedback = { type: 'info', text: 'Iniciais reveladas (-150 pts).' };
  renderActiveStage(activeContainer, { keepFocus: true });
}

function handleHintSong() {
  const round = currentRound();
  if (!round || round.status !== 'active' || round.songHint || !activeContainer) return;
  round.songHint = true;
  round.feedback = { type: 'info', text: 'Música revelada (-250 pts).' };
  renderActiveStage(activeContainer, { keepFocus: true });
}

function handleHintWord() {
  const round = currentRound();
  if (!round || round.status !== 'active' || !activeContainer) return;

  const nextIdx = round.challenge.words.findIndex((_, idx) => !round.revealed.has(idx));
  if (nextIdx === -1) return;

  round.revealed.add(nextIdx);
  round.wordsRevealed += 1;

  if (round.revealed.size >= round.challenge.words.length) {
    finalizeSolvedRound(round);
    round.feedback = { type: 'ok', text: `Linha completa! +${round.score} pts` };
    renderActiveStage(activeContainer, { newlyRevealed: [nextIdx] });
    playRoundAudio();
  } else {
    round.feedback = { type: 'info', text: '1 palavra revelada (-200 pts).' };
    renderActiveStage(activeContainer, { newlyRevealed: [nextIdx], keepFocus: true });
  }
}

function handleSkipRound() {
  const round = currentRound();
  if (!round || round.status !== 'active' || !activeContainer) return;
  round.status = 'skipped';
  round.score = 0;
  round.feedback = { type: 'err', text: 'Rodada pulada — 0 pts.' };
  renderActiveStage(activeContainer);
  playRoundAudio();
}

function handleNextRound() {
  if (!gameState || !activeContainer) return;
  stopPreviewAudio();
  if (gameState.currentIndex + 1 < gameState.rounds.length) {
    gameState.currentIndex += 1;
    renderActiveStage(activeContainer, { keepFocus: true });
  } else {
    finishLetrarGame();
  }
}

// ──────────────────────────────────────────
// RESULT SCREEN & SHARING
// ──────────────────────────────────────────

function finishLetrarGame() {
  if (!gameState || !activeContainer) return;
  stopPreviewAudio();
  document.body.classList.remove('quiz-playing');

  const { artist, rounds } = gameState;
  const summary = summarizeLetrarRun(
    rounds.map((r) => ({
      solved: r.status === 'solved',
      score: r.score,
      trackTitle: r.track.title,
    })),
    artist.name
  );

  // Check if user beat their previous personal best for this artist
  let isPersonalBest = false;
  try {
    const me = Storage.getActiveUser?.();
    const prevEntries = getArtistLeaderboardEntries(artist.name);
    const myPrev = me ? prevEntries.find((e) => e.userId === me.id) : null;
    if (summary.totalScore > 0 && (!myPrev || summary.totalScore > myPrev.score)) {
      isPersonalBest = true;
    }
  } catch { /* ignore */ }

  // Persist run if Storage.saveLetrarResult is wired
  try {
    Storage.saveLetrarResult?.(summary, {
      artistId: artist.id || '',
      artistPhoto: artist.photo || '',
    });
  } catch { /* ignore */ }

  lastResult = {
    summary,
    artist: { ...artist },
    rounds: rounds.map((r) => ({
      track: r.track,
      targetLine: r.challenge.targetLine,
      solved: r.status === 'solved',
      score: r.score,
    })),
    isPersonalBest,
    postedToFeed: false,
  };

  gameState = null;
  screen = 'result';
  renderResultScreen(activeContainer);
}

function renderResultScreen(container) {
  if (!lastResult) {
    screen = 'setup';
    renderSetupScreen(container);
    return;
  }

  const { summary, artist, rounds, isPersonalBest, postedToFeed } = lastResult;

  container.innerHTML = `
    <div class="lt-shell">
      <div class="lt-result">
        <div class="lt-result-hero">
          ${isPersonalBest ? `<span class="lt-kicker">${ICONS.trophy}<span>Novo recorde pessoal</span></span>` : ''}
          <div class="lt-result-score">${summary.totalScore} pts</div>
          <p class="lt-result-sub">${summary.solvedCount}/${summary.totalRounds} linhas completas · ${esc(artist.name)}</p>
        </div>

        <div class="lt-result-grid">
          ${rounds.map((r) => {
            const art = safeUrl(r.track.artwork || '');
            return `
              <div class="lt-res-row ${r.solved ? '' : 'is-miss'}">
                ${art
                  ? `<img class="lt-res-cover" src="${art}" alt="${esc(r.track.title)}" loading="lazy" decoding="async">`
                  : `<span class="lt-res-cover" style="display:grid;place-items:center;color:var(--text-2);">${ICONS.music}</span>`}
                <div class="lt-res-meta">
                  <strong class="lt-res-title">${esc(r.track.title)}</strong>
                  <span class="lt-res-line">${esc(r.targetLine)}</span>
                </div>
                <span class="lt-res-pts">${r.solved ? `+${r.score} pts` : 'Pulou'}</span>
              </div>`;
          }).join('')}
        </div>

        <div class="lt-result-actions">
          <button type="button" class="is-primary" id="lt-share-post-btn" data-lt-action="post-feed" ${postedToFeed ? 'disabled' : ''}>
            ${postedToFeed ? ICONS.check : ICONS.send}
            <span>${postedToFeed ? 'Postado no Feed' : 'Postar no Feed'}</span>
          </button>
          <button type="button" data-lt-action="share-chat">
            ${ICONS.chat}<span>Enviar no Chat</span>
          </button>
          <button type="button" data-lt-action="copy-link">
            ${COPY_ICON}<span>Copiar link</span>
          </button>
          <button type="button" data-lt-action="play-again">
            ${ICONS.refresh}<span>Jogar de novo</span>
          </button>
          <button type="button" data-lt-action="change-artist">
            ${ICONS.search}<span>Trocar artista</span>
          </button>
        </div>
      </div>
    </div>`;
}

function buildLetrarShareUrl(result) {
  const { artist, summary } = result;
  return `${publicOrigin()}/desafio/letrar?artist=${encodeURIComponent(artist.name)}&score=${summary.totalScore}&solved=${summary.solvedCount}`;
}

function copyLetrarLink(btn) {
  if (!lastResult) return;
  const url = buildLetrarShareUrl(lastResult);

  const flash = () => {
    if (btn && btn.dataset.copied !== '1') {
      const orig = btn.innerHTML;
      btn.dataset.copied = '1';
      swapContent(btn, `${ICONS.check}<span>Copiado</span>`);
      popIcon(btn);
      setTimeout(() => {
        if (!btn.isConnected) return;
        delete btn.dataset.copied;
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
      showToast('Não foi possível copiar o link.');
    }
  };

  if (!navigator.clipboard?.writeText) {
    fallback();
    return;
  }
  navigator.clipboard.writeText(url).then(flash, fallback);
}

async function openLetrarPostComposer() {
  if (!lastResult || lastResult.postedToFeed) return;
  document.getElementById('letrar-post-dialog')?.remove();

  if (lastResult.artist.name && !lastResult.artist.photo) {
    const img = await fetchArtistPhotoCached(lastResult.artist.name);
    if (img) lastResult.artist.photo = img;
  }

  const { artist, summary } = lastResult;
  const artistPhoto = safeUrl(artist.photo || '');

  const dotsHtml = summary.roundsSummary.map((r) => (
    `<span class="lt-dot ${r.solved ? 'is-done' : 'is-miss'}"></span>`
  )).join('');

  const root = document.createElement('div');
  root.id = 'letrar-post-dialog';
  root.className = 'app-dialog';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="app-dialog-panel" role="dialog" aria-modal="true" aria-labelledby="lt-post-title">
      <div class="app-dialog-head">
        <button type="button" class="photo-editor-icon" data-close aria-label="Fechar">${ICONS.close}</button>
        <h2 id="lt-post-title">Postar no Feed</h2>
        <button type="button" class="photo-editor-save" data-publish>Publicar</button>
      </div>
      <div class="app-dialog-body">
        <div class="sq-post-modal-wrap">
          <textarea id="lt-post-text" class="doodle-input sq-post-textarea" rows="3" maxlength="500" placeholder="Escreva algo sobre sua partida…"></textarea>
          <div class="post-letrar">
            <div class="post-letrar-head">
              <div class="post-letrar-avatar">
                ${artistPhoto ? `<img src="${artistPhoto}" alt="${esc(artist.name)}">` : ICONS.quote}
              </div>
              <div class="post-letrar-info">
                <strong>Letrar · ${esc(artist.name)}</strong>
                <span>${summary.solvedCount}/${summary.totalRounds} linhas completas</span>
              </div>
              <span class="post-letrar-score">${summary.totalScore} pts</span>
            </div>
            <div class="post-letrar-dots">
              ${dotsHtml}
            </div>
          </div>
        </div>
      </div>
    </div>`;

  document.body.appendChild(root);
  const textarea = root.querySelector('#lt-post-text');
  if (textarea) attachMentionAutocomplete(textarea);

  const close = () => {
    document.removeEventListener('keydown', onKey);
    root.classList.remove('open');
    setTimeout(() => root.remove(), 200);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  const publish = () => {
    if (!lastResult || lastResult.postedToFeed) return;
    const text = (textarea?.value || '').trim();
    Storage.createPost({
      text,
      mentions: mentionedIds(text),
      letrar: {
        artistId: artist.id || '',
        artistName: artist.name,
        artistPhoto: artist.photo || '',
        totalScore: summary.totalScore,
        maxScore: summary.maxScore,
        solvedCount: summary.solvedCount,
        totalRounds: summary.totalRounds,
        roundsSummary: summary.roundsSummary,
      },
    });
    lastResult.postedToFeed = true;
    close();
    const btn = document.getElementById('lt-share-post-btn');
    if (btn) {
      btn.disabled = true;
      swapContent(btn, `${ICONS.check}<span>Postado no Feed</span>`);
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

function openLetrarChatShare() {
  if (!lastResult) return;
  document.getElementById('letrar-share-dialog')?.remove();

  const me = Storage.getActiveUser?.();
  if (!me) return;

  const following = Storage.getFollowing?.(me.id) || [];
  const contacts = (Storage.getAllUsers?.() || []).filter((u) =>
    u.id !== me.id && (following.includes(u.id) || (Storage.getChatMessages?.(me.id, u.id) || []).length > 0)
  );
  const sentIds = new Set();
  let filterTerm = '';

  const { artist, summary } = lastResult;

  const root = document.createElement('div');
  root.id = 'letrar-share-dialog';
  root.className = 'app-dialog';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="app-dialog-panel" role="dialog" aria-modal="true" aria-labelledby="lt-chat-title">
      <div class="app-dialog-head">
        <button type="button" class="photo-editor-icon" data-close aria-label="Fechar">${ICONS.close}</button>
        <h2 id="lt-chat-title">Enviar no Chat</h2>
        <span style="width:36px;"></span>
      </div>
      <div class="app-dialog-body">
        <div class="sq-share-modal-wrap">
          <div class="sq-share-preview-chip">
            ${ICONS.quote}
            <span><strong>${summary.solvedCount}/${summary.totalRounds} linhas</strong> · <strong>${summary.totalScore} pts</strong> · ${esc(artist.name)}</span>
          </div>
          ${contacts.length > 3 ? `<input type="text" class="doodle-input" id="lt-chat-filter" placeholder="Buscar conversa…">` : ''}
          <div class="sq-share-contacts-list" id="lt-chat-contacts"></div>
        </div>
      </div>
    </div>`;

  document.body.appendChild(root);

  const draw = () => {
    const q = filterTerm.trim().toLowerCase();
    const list = q
      ? contacts.filter((u) => (u.name || '').toLowerCase().includes(q) || (u.handle || '').toLowerCase().includes(q))
      : contacts;
    const el = root.querySelector('#lt-chat-contacts');
    if (!el) return;
    el.innerHTML = list.length ? list.map((u) => {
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

  root.querySelector('#lt-chat-filter')?.addEventListener('input', (e) => {
    filterTerm = e.target.value || '';
    draw();
  });

  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) { close(); return; }
    const sendBtn = e.target.closest('[data-send-id]');
    if (!sendBtn || !lastResult) return;
    const contactId = sendBtn.dataset.sendId;
    if (!contactId || sentIds.has(contactId)) return;

    const invite = {
      type: 'letrar',
      kind: 'letrar',
      title: `Letrar · ${artist.name}`,
      artistName: artist.name,
      artistId: artist.id || '',
      artistPhoto: artist.photo || '',
      score: summary.totalScore,
      totalScore: summary.totalScore,
      maxScore: summary.maxScore,
      solved: summary.solvedCount,
      solvedCount: summary.solvedCount,
      totalRounds: summary.totalRounds,
      roundsSummary: summary.roundsSummary,
    };

    const msgText = buildLetrarShareText({
      artistName: artist.name,
      totalScore: summary.totalScore,
      solvedCount: summary.solvedCount,
      totalRounds: summary.totalRounds,
      roundsSummary: summary.roundsSummary,
    });

    Storage.sendMessage(me.id, contactId, msgText, null, '', '', null, null, null, invite);
    sentIds.add(contactId);
    sendBtn.disabled = true;
    sendBtn.classList.remove('doodle-btn-primary');
    sendBtn.classList.add('doodle-btn-secondary');
    sendBtn.textContent = 'Enviado';
    popIcon(sendBtn);
    const targetUser = Storage.getUserById?.(contactId);
    import('./chat.js').then((c) => c.refreshChatFromServer?.()).catch(() => {});
    showToast(`Enviado para ${targetUser?.name || 'o chat'}!`);
  });

  draw();
  growFrom(root.querySelector('.app-dialog-panel'));
  requestAnimationFrame(() => root.classList.add('open'));
}

window._openLetrarChatShare = openLetrarChatShare;

// ──────────────────────────────────────────
// DELEGATED EVENTS & ENTRYPOINT
// ──────────────────────────────────────────

function ensureDelegatedEvents(container) {
  if (container.dataset.ltBound === '1') return;
  container.dataset.ltBound = '1';

  container.addEventListener('click', (e) => {
    const actionEl = e.target.closest('[data-lt-action]');
    const dropdown = container.querySelector('#lt-artist-dropdown');

    // Close search dropdown on outside click
    if (dropdown && !dropdown.hidden && !e.target.closest('#lt-search-box')) {
      dropdown.hidden = true;
    }

    if (!actionEl) return;
    const action = actionEl.dataset.ltAction;

    switch (action) {
      case 'accept-banner': {
        if (!pendingBanner) return;
        const target = {
          id: pendingBanner.artistId || '',
          name: pendingBanner.artistName,
          photo: artistPhotoCache.get(normName(pendingBanner.artistName)) || '',
        };
        selectedArtist = target;
        startLetrarGame(target);
        break;
      }
      case 'pick-search-artist': {
        const idx = Number(actionEl.dataset.idx);
        const picked = searchResults[idx];
        if (!picked) return;
        selectedArtist = {
          id: String(picked.id || ''),
          name: picked.name,
          photo: artistPhotoCache.get(normName(picked.name)) || '',
        };
        searchQuery = '';
        searchResults = [];
        const input = container.querySelector('#lt-artist-search');
        if (input) input.value = '';
        if (dropdown) {
          dropdown.innerHTML = '';
          dropdown.hidden = true;
        }
        updateSelectedArtistSlots(container);
        break;
      }
      case 'pick-quick-artist': {
        const name = actionEl.dataset.name;
        if (!name) return;
        selectedArtist = {
          id: '',
          name,
          photo: artistPhotoCache.get(normName(name)) || '',
        };
        updateSelectedArtistSlots(container);
        break;
      }
      case 'start': {
        if (selectedArtist?.name) startLetrarGame(selectedArtist);
        break;
      }
      case 'quit': {
        cleanupLetrar();
        screen = 'setup';
        renderSetupScreen(container);
        break;
      }
      case 'toggle-audio': {
        toggleRoundAudio();
        break;
      }
      case 'hint-initials': {
        handleHintInitials();
        break;
      }
      case 'hint-song': {
        handleHintSong();
        break;
      }
      case 'hint-word': {
        handleHintWord();
        break;
      }
      case 'skip': {
        handleSkipRound();
        break;
      }
      case 'next': {
        handleNextRound();
        break;
      }
      case 'post-feed': {
        openLetrarPostComposer();
        break;
      }
      case 'share-chat': {
        openLetrarChatShare();
        break;
      }
      case 'copy-link': {
        copyLetrarLink(actionEl);
        break;
      }
      case 'play-again': {
        if (lastResult?.artist?.name) {
          startLetrarGame(lastResult.artist);
        } else if (selectedArtist?.name) {
          startLetrarGame(selectedArtist);
        }
        break;
      }
      case 'change-artist': {
        lastResult = null;
        screen = 'setup';
        renderSetupScreen(container);
        break;
      }
      default:
        break;
    }
  });

  container.addEventListener('submit', (e) => {
    const form = e.target.closest('#lt-guess-form');
    if (!form) return;
    e.preventDefault();
    handleGuessSubmit(form);
  });
}

/**
 * Renders the Letrar challenge UI (Setup, Active Game Stage, or Result) into `container`.
 * @param {HTMLElement} container
 */
export function renderLetrarChallenge(container) {
  if (!container) return;
  activeContainer = container;
  ensureDelegatedEvents(container);

  if (screen === 'playing' && gameState) {
    document.body.classList.add('quiz-playing');
    renderActiveStage(container);
    return;
  }

  if (screen === 'result' && lastResult) {
    document.body.classList.remove('quiz-playing');
    renderResultScreen(container);
    return;
  }

  screen = 'setup';
  renderSetupScreen(container);
}
