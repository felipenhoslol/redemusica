// UI Controller — modals, search, music ask grid, compare, notifications, global search
import { animateSpring, swapContent, reducedMotion } from './motion.js';
import { appendBelowFold } from './keptTabs.js';
import { esc, safeUrl, jsArg, avatarInner, isImageAvatar, searchKeyboard } from './dom.js';
import * as storage from './storage.js';
import { relativeTime } from './sync.js';
import { auth, needsEmailConfirmation, markEmailReminderSeen } from './auth.js';
import { sendVerificationLink } from './supabase.js';
import { globalAudio, playAttr, playIcon, playClass } from './audio.js';
import { openPlayerSheet, syncPlayerSheet } from './playerSheet.js';
import { searchTracks, searchArtists, lookupArtist, lookupAlbum } from './api.js';
import { getArtistImage } from './lastfm.js';
import { getPersonalMusicProfile, fetchPersonalRecommendations, boostPersonalTracks } from './recommendations.js';
import { renderProfileView, renderFollowListModal, openModal, closeModal, showToast } from './profile.js';
import { ICONS, renderRatingStars, getStarSVG } from './icons.js';
import { RANKING_CHALLENGE_ID } from './ranking.js';
import { SPEED_QUIZ_CHALLENGE_ID } from './storage.js';
import { storyButtonHtml, runStoryButton, renderChallengeStory, storyFilename } from './storyImage.js';

let currentSearchTarget = { type: 'question', id: null, challengeId: null };
let searchDebounceTimer = null;
let currentReviewRating = 4.0;

// ──────────────────────────────────────────
// MODAL HELPERS (re-exported for compat)
// ──────────────────────────────────────────

export function openDoodleModal(modalId) {
  openModal(modalId);
}

export function closeDoodleModal(modalId) {
  closeModal(modalId);
}

export function showDoodleToast(msg) { showToast(msg); }
export { showToast, openModal, closeModal };

window.openDoodleModal = openDoodleModal;
window.closeDoodleModal = closeDoodleModal;
window.showDoodleToast = showDoodleToast;
window.globalAudio = globalAudio;

// ──────────────────────────────────────────
// SEARCH MODAL
// ──────────────────────────────────────────

export function openSearchModalForQuestion(challengeId, questionId) {
  currentSearchTarget = { type: 'question', id: questionId, challengeId };
  const challenge = storage.getAllChallenges().find(c => c.id === challengeId) || storage.getActiveChallenge();
  const q = challenge.questions.find(item => String(item.id) === String(questionId));

  const titleEl = document.getElementById('search-modal-title');
  const noteRow = document.getElementById('search-modal-note-row');
  if (titleEl) titleEl.textContent = `Item ${q ? q.id : ''}: ${q ? q.title : 'Buscar Música'}`;
  if (noteRow) noteRow.style.display = 'block';

  resetSearchModal();
  openDoodleModal('search-modal');
}
window.openSearchModalForQuestion = openSearchModalForQuestion;

export function openSearchModalForFeed() {
  currentSearchTarget = { type: 'feed' };
  const titleEl = document.getElementById('search-modal-title');
  const noteRow = document.getElementById('search-modal-note-row');
  if (titleEl) titleEl.innerHTML = 'Anexar Música ao Post';
  if (noteRow) noteRow.style.display = 'none';

  resetSearchModal();
  openDoodleModal('search-modal');
}

export function openSearchModalForLyrics() {
  currentSearchTarget = { type: 'lyrics' };
  const titleEl = document.getElementById('search-modal-title');
  const noteRow = document.getElementById('search-modal-note-row');
  if (titleEl) titleEl.innerHTML = 'Selecionar Música da Letra (iTunes)';
  if (noteRow) noteRow.style.display = 'none';

  resetSearchModal();
  openDoodleModal('search-modal');
}

export function openSearchModalForFeaturedSong() {
  currentSearchTarget = { type: 'profile' };
  const titleEl = document.getElementById('search-modal-title');
  const noteRow = document.getElementById('search-modal-note-row');
  if (titleEl) titleEl.innerHTML = 'Música em Destaque';
  if (noteRow) noteRow.style.display = 'none';

  resetSearchModal();
  openDoodleModal('search-modal');
}

export function openSearchModalForChat() {
  currentSearchTarget = { type: 'chat' };
  const titleEl = document.getElementById('search-modal-title');
  const noteRow = document.getElementById('search-modal-note-row');
  if (titleEl) titleEl.innerHTML = 'Enviar Música no Chat';
  if (noteRow) noteRow.style.display = 'none';

  resetSearchModal();
  openDoodleModal('search-modal');
}

export function openSearchModalForShowcase() {
  currentSearchTarget = { type: 'showcase' };
  const titleEl = document.getElementById('search-modal-title');
  const noteRow = document.getElementById('search-modal-note-row');
  if (titleEl) titleEl.innerHTML = 'Adicionar à Vitrine';
  if (noteRow) noteRow.style.display = 'none';

  resetSearchModal();
  openDoodleModal('search-modal');
}

export function openSearchModalForVinylWall() {
  currentSearchTarget = { type: 'vinylWall' };
  const titleEl = document.getElementById('search-modal-title');
  const noteRow = document.getElementById('search-modal-note-row');
  if (titleEl) titleEl.innerHTML = 'Adicionar Música ao Mural';
  if (noteRow) noteRow.style.display = 'none';

  resetSearchModal();
  openDoodleModal('search-modal');
}

export function openSearchModalForPlaylist(playlistId) {
  currentSearchTarget = { type: 'playlist', playlistId };
  const titleEl = document.getElementById('search-modal-title');
  const noteRow = document.getElementById('search-modal-note-row');
  if (titleEl) titleEl.innerHTML = 'Adicionar Música à Playlist';
  if (noteRow) noteRow.style.display = 'block';

  resetSearchModal();
  openDoodleModal('search-modal');
}

export function openSearchModalForComment(postId) {
  currentSearchTarget = { type: 'comment', postId };
  const titleEl = document.getElementById('search-modal-title');
  const noteRow = document.getElementById('search-modal-note-row');
  if (titleEl) titleEl.innerHTML = 'Anexar Música ao Comentário';
  if (noteRow) noteRow.style.display = 'none';

  resetSearchModal();
  openDoodleModal('search-modal');
}


function renderModalRecommendations() {
  const results = document.getElementById('search-results');
  const input = document.getElementById('search-input');
  if (!results) return;
  const mySeq = ++searchModalSeq;
  const paintRecs = (tracks) => {
    if (!tracks.length) { results.innerHTML = MODAL_HINT; return; }
    modalTracks.clear();
    results.innerHTML = `
      <div class="msearch-section">Recomendadas para você <span class="msearch-tip">com base no que você posta e ouve</span></div>
      ${tracks.map(t => modalTrackRow(t)).join('')}`;
  };
  paintRecs(getPersonalMusicProfile(10).tracks);
  fetchPersonalRecommendations(10).then(({ tracks }) => {
    if (mySeq !== searchModalSeq || (input && input.value.trim().length >= 2)) return;
    if (tracks.length) paintRecs(tracks);
  }).catch(() => {});
}

function resetSearchModal() {
  const input = document.getElementById('search-input');
  modalView = null;
  modalLastQuery = '';
  if (input) { input.value = ''; input.focus(); }
  renderModalRecommendations();
}

// ─── Modal music search: songs + artists, and drill into an artist or album ───

let modalView = null;          // null (results) | { type: 'artist'|'album', id, name, back }
let modalLastQuery = '';
const modalTracks = new Map(); // row key → track (rows carry only the key)

function modalTrackRow(t, { number } = {}) {
  const key = `t${modalTracks.size}`;
  modalTracks.set(key, t);
  return `
    <div class="search-result-item" role="button" tabindex="0" data-pick="${key}">
      ${number != null ? `<span class="msearch-no">${number}</span>` : ''}
      ${t.artwork ? `<img class="search-result-cover" src="${safeUrl(t.artwork)}" alt="" loading="lazy" decoding="async" onerror="this.style.visibility='hidden'">` : '<span class="search-result-cover"></span>'}
      <div class="msearch-text">
        <div class="search-result-title">${esc(t.title)}</div>
        <div class="search-result-artist">
          ${t.artistId ? `<button type="button" class="msearch-link" data-m-artist="${esc(t.artistId)}" data-m-artist-name="${esc(t.artist)}">${esc(t.artist)}</button>` : esc(t.artist)}
          ${t.album ? ` · ${t.albumId ? `<button type="button" class="msearch-link" data-m-album="${esc(t.albumId)}">${esc(t.album)}</button>` : esc(t.album)}` : ''}
          ${t.duration && t.duration !== '--:--' ? ` · ${esc(t.duration)}` : ''}
        </div>
      </div>
      ${t.previewUrl ? `<button type="button" class="msearch-play" data-preview="${key}" ${playAttr(t)} aria-label="Ouvir prévia de ${esc(t.title)}">${playIcon(t)}</button>` : ''}
    </div>`;
}

const modalMsg = (text, color = 'var(--muted)') => {
  const isBusy = /^(Buscando|Carregando)/i.test(String(text || ''));
  return `<div class="${isBusy ? 'rm-loading-box' : ''}" style="padding:20px;text-align:center;color:${color}">${isBusy ? `<span class="rm-loader-bars" aria-hidden="true"><i></i><i></i><i></i></span>` : ''}<span>${text}</span></div>`;
};
const MODAL_HINT = modalMsg('Digite o nome da música ou do artista.');


function modalBackBar(title) {
  return `
    <div class="msearch-head">
      <button type="button" class="msearch-back" data-m-back aria-label="Voltar">${ICONS.chevronLeft}</button>
      <strong>${esc(title)}</strong>
    </div>`;
}

export function initSearchModal() {
  const input = document.getElementById('search-input');
  if (!input) return;

  input.addEventListener('input', () => {
    clearTimeout(searchDebounceTimer);
    const q = input.value.trim();
    if (q.length < 2) {
      modalView = null;
      renderModalRecommendations();
      return;
    }
    searchDebounceTimer = setTimeout(() => { modalView = null; performSearch(q); }, 380);
  });

  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { clearTimeout(searchDebounceTimer); modalView = null; performSearch(input.value.trim()); }
    if (e.key === 'Escape') closeDoodleModal('search-modal');
  });

  const results = document.getElementById('search-results');
  searchKeyboard(input, results?.closest('.modal-body'));
  results?.addEventListener('click', (e) => {
    const t = e.target.closest('[data-preview], [data-m-artist], [data-m-album], [data-m-back], [data-m-more], [data-pick]');
    if (!t) return;
    if (t.dataset.preview) { window._previewTrack(modalTracks.get(t.dataset.preview)); return; }
    if (t.dataset.mArtist) { openModalView({ type: 'artist', id: t.dataset.mArtist, name: t.dataset.mArtistName, back: modalView }); return; }
    if (t.dataset.mAlbum) { openModalView({ type: 'album', id: t.dataset.mAlbum, back: modalView }); return; }
    if (t.hasAttribute('data-m-back')) {
      modalView = modalView?.back || null;
      if (modalView) openModalView(modalView); else performSearch(modalLastQuery);
      return;
    }
    if (t.hasAttribute('data-m-more')) { performSearch(modalLastQuery, 50); return; }
    const track = modalTracks.get(t.dataset.pick);
    if (track) window._selectTrackFromModal(track);
  });
  results?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-pick]')) { e.preventDefault(); e.target.click(); }
  });
}

let searchModalSeq = 0; // only the latest modal search may write results

async function performSearch(query, limit = 20) {
  const container = document.getElementById('search-results');
  if (!container || !query) return;
  const mySeq = ++searchModalSeq;
  modalLastQuery = query;
  modalView = null;

  container.innerHTML = modalMsg('Buscando...');

  try {
    const [rawTracks, artists] = await Promise.all([
      searchTracks(query, limit),
      searchArtists(query, 6).catch(() => [])
    ]);
    if (mySeq !== searchModalSeq) return;
    const tracks = boostPersonalTracks(rawTracks || [], query);
    if (!tracks?.length && !artists.length) {
      container.innerHTML = modalMsg('Nenhuma música encontrada.');
      return;
    }
    modalTracks.clear();
    container.innerHTML = `
      ${artists.length ? `
        <div class="msearch-section">Artistas</div>
        <div class="msearch-artists">
          ${artists.map(a => `
            <button type="button" class="msearch-artist" data-m-artist="${esc(a.id)}" data-m-artist-name="${esc(a.name)}">
              <span class="msearch-artist-photo" data-m-photo="${esc(a.name)}">${esc((a.name || '?')[0])}</span>
              <span class="msearch-artist-name">${esc(a.name)}</span>
            </button>`).join('')}
        </div>` : ''}
      ${tracks.length ? `<div class="msearch-section">Músicas <span class="msearch-tip">toque numa música para escolher</span></div>${tracks.map(t => modalTrackRow(t)).join('')}` : ''}
      ${tracks.length >= limit && limit < 50 ? `<button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm msearch-more" data-m-more>Ver mais músicas</button>` : ''}`;
    hydrateModalArtistPhotos(container);
  } catch (e) {
    if (mySeq !== searchModalSeq) return;
    container.innerHTML = modalMsg('Erro ao buscar. Tente novamente.', 'var(--pink)');
  }
}

function hydrateModalArtistPhotos(scope) {
  scope.querySelectorAll('[data-m-photo]').forEach(async el => {
    try {
      const url = await getArtistImage(el.dataset.mPhoto);
      if (url && el.isConnected) el.innerHTML = `<img src="${safeUrl(url)}" alt="" loading="lazy" decoding="async">`;
    } catch { /* keep the initial */ }
  });
}

async function openModalView(view) {
  const container = document.getElementById('search-results');
  if (!container) return;
  const mySeq = ++searchModalSeq;
  modalView = view;
  container.innerHTML = modalBackBar(view.name || (view.type === 'album' ? 'Álbum' : 'Artista')) + modalMsg('Carregando...');
  container.closest('.modal-body')?.scrollTo?.(0, 0);
  try {
    if (view.type === 'artist') {
      const { songs, albums, singles } = await lookupArtist(view.id);
      const albumGroup = (title, list) => list.length ? `
          <div class="msearch-section">${title}</div>
          <div class="msearch-albums">
            ${list.map(al => `
              <button type="button" class="msearch-album" data-m-album="${esc(al.id)}">
                ${al.artwork ? `<img src="${safeUrl(al.artwork)}" alt="" loading="lazy" decoding="async">` : '<span></span>'}
                <span class="msearch-album-title">${esc(al.title)}</span>
                <span class="msearch-album-sub">${esc(al.year || '')}</span>
              </button>`).join('')}
          </div>` : '';
      if (mySeq !== searchModalSeq) return;
      modalTracks.clear();
      container.innerHTML = `
        ${modalBackBar(view.name || songs[0]?.artist || 'Artista')}
        ${songs.length ? `<div class="msearch-section">Mais tocadas</div>${songs.map(t => modalTrackRow(t)).join('')}` : modalMsg('Nenhuma música encontrada.')}
        ${albumGroup('Álbuns', albums)}
        ${albumGroup('Singles e EPs', singles)}`;
    } else {
      const { album, tracks } = await lookupAlbum(view.id);
      if (mySeq !== searchModalSeq) return;
      modalTracks.clear();
      view.name = album?.title || 'Álbum';
      container.innerHTML = `
        ${modalBackBar(view.name)}
        ${album ? `
          <div class="msearch-album-head">
            ${album.artwork ? `<img src="${safeUrl(album.artwork)}" alt="">` : ''}
            <div><strong>${esc(album.title)}</strong><span>${esc(album.artist)}${album.year ? ` · ${esc(album.year)}` : ''}</span></div>
          </div>` : ''}
        ${tracks.length ? tracks.map((t, i) => modalTrackRow(t, { number: t.trackNumber || i + 1 })).join('') : modalMsg('Nenhuma faixa encontrada.')}`;
    }
  } catch {
    if (mySeq !== searchModalSeq) return;
    container.innerHTML = modalBackBar(view.name || '') + modalMsg('Erro ao carregar. Tente novamente.', 'var(--pink)');
  }
}

window._previewTrack = (track) => {
  if (track.previewUrl) {
    window._playTrack(track);
  }
};

window._selectTrackFromModal = (track) => {
  closeDoodleModal('search-modal');
  const target = currentSearchTarget;

  if (target.type === 'question') {
    const noteEl = document.getElementById('search-modal-note');
    const note = noteEl ? noteEl.value.trim() : '';
    storage.saveChallengeAnswer(target.challengeId, target.id, track, note);
    showToast(`${track.title} salvo!`);
    // Re-render grid if visible
    const grid = document.getElementById('questions-grid');
    if (grid) renderMusicAskGrid(grid);
    if (window._refreshCompareView) window._refreshCompareView();

  } else if (target.type === 'feed') {
    window._setCreatorSong?.(track);
    showToast(`Música anexada: ${track.title}`);

  } else if (target.type === 'lyrics') {
    window._setCreatorLyricsSong?.(track);
    showToast(`Música da letra: ${track.title}`);

  } else if (target.type === 'profile') {
    storage.setFeaturedSong(track);
    showToast(`Destaque: ${track.title}`);
    window._refreshProfile?.();
    import('./profile.js').then(m => m.refreshFeaturedEditRow());

  } else if (target.type === 'chat') {
    import('./chat.js').then(m => {
      m.attachSongToChat(track);
      showToast(`Música "${track.title}" anexada ao chat!`);
    });

  } else if (target.type === 'showcase') {
    const ok = storage.addToShowcase(track);
    showToast(ok ? `Adicionado à vitrine: ${track.title}` : 'Vitrine cheia (máx. 5)');
    window._refreshProfile?.();

  } else if (target.type === 'vinylWall') {
    window._onVinylWallTrackPicked?.(track);

  } else if (target.type === 'playlist') {
    const noteEl = document.getElementById('search-modal-note');
    const note = noteEl ? noteEl.value.trim() : '';
    storage.addSongToPlaylist(target.playlistId, track, note);
    showToast(`"${track.title}" adicionada à playlist!`);
    window._refreshPlaylistDetails?.(target.playlistId);
    window._refreshPlaylists?.();

  } else if (target.type === 'comment') {
    window._setCommentSong?.(target.postId, track);
    showToast(`Música "${track.title}" anexada ao comentário!`);
  }
};

// ──────────────────────────────────────────
// MUSIC ASK GRID — Challenge view
// ──────────────────────────────────────────

/** @param {boolean} [firstDraw] the tab's first visit: questions below the fold come after the first frame */
export function renderMusicAskGrid(container, challengeId, userId, firstDraw = false) {
  const cid = challengeId || storage.getActiveChallengeId();
  const uid = userId || storage.getActiveUserId();
  const challenge = storage.getAllChallenges().find(c => c.id === cid) || storage.getActiveChallenge();
  const questions = challenge?.questions || [];
  const answers = storage.getChallengeAnswers(cid, uid);
  const isMe = uid === storage.getActiveUserId();

  if (!questions.length) {
    container.innerHTML = `<div class="empty-state"><div class="empty-state-title">Nenhuma questão neste desafio.</div></div>`;
    return;
  }

  const cards = questions.map(q => {
    const ans = answers[q.id];
    const hasAns = !!ans;
    const myReview = hasAns ? storage.getSongReviews(uid, cid, q.id)[storage.getActiveUserId()] : null;

    return `
      <div class="q-card${hasAns ? ' answered' : ''}" onclick="${isMe ? `window._openQuestion('${cid}',${q.id})` : ''}">
        <div class="q-card-cover">
          ${hasAns && ans.artwork ? `<img src="${safeUrl(ans.artwork)}" alt="${esc(ans.title)}" loading="lazy" decoding="async">` : `<span style="color:var(--dimmed);display:flex;align-items:center;justify-content:center;">${ICONS.music}</span>`}
        </div>
        ${hasAns ? `<div class="q-card-answered-badge">${ICONS.check}</div>` : ''}
        <div class="q-card-info">
          <div class="q-number">${q.id}.</div>
          <div class="q-title">${esc(q.title)}</div>
          ${hasAns ? `<div style="font-size:var(--fs-detail);color:var(--white);font-weight:800">${esc(ans.title)}</div>
                      <div style="font-size:var(--fs-detail);color:var(--muted)">${esc(ans.artist)}</div>` : ''}
        </div>
        ${hasAns ? `
          <div class="q-card-actions">
            <button class="doodle-btn doodle-btn-ghost doodle-btn-sm" onclick="event.stopPropagation();window._openReview('${uid}','${cid}','${q.id}')" title="${myReview ? `Avaliado com nota ${myReview.rating.toFixed(1)}★ (Clique para editar)` : 'Avaliar música'}" style="${myReview ? 'color:var(--star);' : 'color:var(--purple-light);'}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="${myReview ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
              </svg>
            </button>
            <button class="doodle-btn doodle-btn-ghost doodle-btn-sm" onclick="event.stopPropagation();window._playTrack(${jsArg(ans)})" title="Ouvir música" ${playAttr(ans)}>${playIcon(ans)}</button>
            ${isMe ? `<button class="doodle-btn doodle-btn-ghost doodle-btn-sm q-card-remove" onclick="event.stopPropagation();window._removeAnswer('${cid}', ${jsArg(q.id)})" title="Tirar esta música" aria-label="Tirar a música da questão ${q.id}">
              ${ICONS.trash}
            </button>` : ''}
          </div>` : ''}
      </div>`;
  });
  const nowCount = firstDraw ? 8 : cards.length;

  // All 30 answered: the story image (only for your own Desafio das 30 Músicas)
  const done = isMe && cid === 'classic_30' && questions.every(q => answers[q.id]);
  const doneHtml = done ? `<div class="challenge-done"><span class="challenge-done-text"><span class="ui-icon" aria-hidden="true">${ICONS.check}</span>Desafio concluído</span>${storyButtonHtml('window._downloadChallengeStory(this)')}</div>` : '';

  const viewMode = (() => { try { return localStorage.getItem('rmsn_challenge_view_v1') || 'grid'; } catch { return 'grid'; } })();
  const answeredCount = questions.filter(q => answers[q.id]).length;
  const toolbarHtml = `
    <div class="challenge-view-bar">
      <span class="challenge-view-progress">${answeredCount}/${questions.length} respondidas</span>
      <div class="view-mode-toggle" role="group" aria-label="Modo de visualização">
        <button type="button" class="view-mode-btn${viewMode === 'grid' ? ' active' : ''}" data-view-mode="grid" aria-pressed="${viewMode === 'grid'}" onclick="window._setChallengeViewMode('grid', this)" title="Grade">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>
          <span>Grade</span>
        </button>
        <button type="button" class="view-mode-btn${viewMode === 'list' ? ' active' : ''}" data-view-mode="list" aria-pressed="${viewMode === 'list'}" onclick="window._setChallengeViewMode('list', this)" title="Lista">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>
          <span>Lista</span>
        </button>
      </div>
    </div>`;

  container.innerHTML = `${doneHtml}${toolbarHtml}<div class="questions-grid${viewMode === 'list' ? ' is-list-view' : ''}">${cards.slice(0, nowCount).join('')}</div>`;
  if (nowCount < cards.length) appendBelowFold(container.querySelector('.questions-grid'), cards.slice(nowCount).join(''));
}

window._setChallengeViewMode = (mode, btn) => {
  const next = mode === 'list' ? 'list' : 'grid';
  try { localStorage.setItem('rmsn_challenge_view_v1', next); } catch { /* ignore */ }
  const wrap = btn?.closest('#questions-grid') || document.getElementById('questions-grid');
  if (!wrap) return;
  wrap.querySelectorAll('.view-mode-btn').forEach(b => {
    const on = b.dataset.viewMode === next;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  const grid = wrap.querySelector('.questions-grid');
  if (!grid) return;
  grid.classList.toggle('is-list-view', next === 'list');
  if (!reducedMotion()) {
    animateSpring(grid, [{ opacity: 0.72, transform: 'translate3d(0, 6px, 0)' }, { opacity: 1, transform: 'none' }], 'snappy');
  }
};

window._downloadChallengeStory = (btn) => {
  const cid = 'classic_30';
  const answers = storage.getChallengeAnswers(cid);
  const questions = storage.getAllChallenges().find(c => c.id === cid)?.questions || [];
  runStoryButton(btn, () => renderChallengeStory(questions.map(q => answers[q.id]), storage.getActiveUser()?.handle),
    storyFilename('challenge'), showToast);
};

window._removeAnswer = (challengeId, questionId) => {
  const ans = storage.getChallengeAnswers(challengeId)[questionId];
  if (!ans) return;
  storage.removeChallengeAnswer(challengeId, questionId);
  showToast(`"${ans.title}" saiu do desafio.`);
  const grid = document.getElementById('questions-grid');
  if (grid) renderMusicAskGrid(grid, challengeId);
  window._refreshCompareView?.();
  window._refreshChallenges?.();
};

window._openQuestion = (challengeId, questionId) => {
  openSearchModalForQuestion(challengeId, questionId);
};

window._postAnswer = (challengeId, questionId) => {
  const challenge = storage.getAllChallenges().find(c => c.id === challengeId);
  const question = challenge?.questions?.find(q => String(q.id) === String(questionId));
  const ans = storage.getChallengeAnswers(challengeId)[questionId];
  if (!ans || !question) return;

  storage.createPost({
    text: `Minha resposta para: "${question.title}"`,
    tag: '#desafio',
    song: ans,
    rating: 0
  });
  showToast('Postado no feed!');
};

// ──────────────────────────────────────────
// COMPARE VIEW (MULTI-CHALLENGE & BATTLE UI)
// ──────────────────────────────────────────

// Who the comparison opens with (set by the "Comparar desafios" button on a profile)
let compareWithNext = null;
export function openCompareWith(userId) { compareWithNext = userId; }

export function renderCompareView(container) {
  const users = storage.getAllUsers();
  const activeUser = storage.getActiveUser();
  const allChallenges = storage.getAllChallenges();

  let selectedChallengeId = storage.getActiveChallengeId() || allChallenges[0]?.id || 'classic_30';
  // People you follow (plus any user explicitly opened via openCompareWith)
  const getOthers = () => {
    const allUsers = storage.getAllUsers();
    const followingSet = new Set(storage.getFollowing(activeUser.id));
    const list = allUsers.filter(u => u.id !== activeUser.id && followingSet.has(u.id));
    if (compareWithNext && compareWithNext !== activeUser.id && !list.some(u => u.id === compareWithNext)) {
      const target = allUsers.find(u => u.id === compareWithNext);
      if (target) list.unshift(target);
    }
    return list;
  };
  let others = getOthers();
  const answered = (u) => Object.keys(storage.getChallengeAnswers(selectedChallengeId, u.id)).length > 0;
  let compareUserId = (others.find(u => u.id === compareWithNext) || others.find(answered) || others[0])?.id;
  compareWithNext = null;
  let activeFilter = 'all'; // 'all' | 'both' | 'my' | 'theirs' | 'reviewed'

  function getAvatarMarkup(user, size = 44) {
    if (!user) return `<div class="compare-user-avatar" style="width:${size}px;height:${size}px;">U</div>`;
    const isImg = isImageAvatar(user.avatar);
    if (isImg) {
      return `<div class="compare-user-avatar" style="width:${size}px;height:${size}px;"><img src="${safeUrl(user.avatar)}" alt="${esc(user.name)}"></div>`;
    }
    return `<div class="compare-user-avatar" style="width:${size}px;height:${size}px;">${esc(user.avatar || user.name?.[0] || 'U')}</div>`;
  }

  function buildHtml() {
    const currentChallenge = allChallenges.find(c => c.id === selectedChallengeId) || allChallenges[0];
    const questions = currentChallenge?.questions || [];
    const compareUser = storage.getUserById(compareUserId);

    const myAnswers = storage.getChallengeAnswers(selectedChallengeId, activeUser.id);
    const theirAnswers = storage.getChallengeAnswers(selectedChallengeId, compareUserId);

    // Challenges Selector Pills
    const challengesPillsHtml = allChallenges.map(c => {
      const qCount = c.questions?.length || 0;
      const isActive = c.id === selectedChallengeId;
      const icon = c.id.includes('30') ? ICONS.fire : (c.id.includes('10') ? ICONS.star : (c.id.includes('night') ? ICONS.moon : ICONS.disc));
      return `
        <button type="button" class="compare-challenge-pill${isActive ? ' active' : ''}" onclick="window._setCompareChallenge('${c.id}')">
          <span>${icon}</span>
          <span>${esc(c.title)}</span>
          <span class="compare-challenge-pill-count">${qCount}</span>
        </button>
      `;
    }).join('');

    // User Selection Strip (compact horizontal chips — never pushes the comparison down)
    const selectorHtml = others.map(u => {
      const uAnswers = storage.getChallengeAnswers(selectedChallengeId, u.id);
      const uCount = Object.keys(uAnswers).length;
      const totalQ = questions.length || 1;
      const affinityData = storage.calculateMusicalAffinity(activeUser.id, u.id);
      const isSelected = compareUserId === u.id;

      const metaText = affinityData.hasEnoughData
        ? `${uCount}/${totalQ} · ${affinityData.percentage}%`
        : `${uCount}/${totalQ}`;

      return `
        <button type="button" class="compare-user-card${isSelected ? ' selected' : ''}" onclick="window._setCompareUser(${jsArg(u.id)})" aria-pressed="${isSelected}">
          ${getAvatarMarkup(u, 32)}
          <span class="compare-user-info">
            <span class="compare-user-name">${esc(u.name)}</span>
            <span class="compare-user-meta-inline">${metaText}</span>
          </span>
        </button>
      `;
    }).join('');

    // If no compare user
    if (!compareUser) {
      container.innerHTML = `
        <div class="compare-wrap">
          <div class="page-header">
            <div>
              <div class="page-title" style="display:flex;align-items:center;gap:8px;">
                ${ICONS.compare}
                <span>Comparar Listas</span>
              </div>
              <div class="page-sub">Selecione uma lista e um usuário para comparar respostas</div>
            </div>
          </div>
          <div class="compare-challenges-bar">${challengesPillsHtml}</div>
          <div class="compare-selector">${selectorHtml}</div>
          <div class="empty-state"><div class="empty-state-sub">Siga alguém para comparar os desafios. Dá para abrir a comparação pelo perfil da pessoa.</div></div>
        </div>`;
      return;
    }

    // Compute Stats for Selected Pair
    const bothAnswered = questions.filter(q => myAnswers[q.id] && theirAnswers[q.id]);
    const myAnsweredCount = Object.keys(myAnswers).length;
    const theirAnsweredCount = Object.keys(theirAnswers).length;
    const reviewedByMe = questions.filter(q => theirAnswers[q.id] && storage.getSongReviews(compareUserId, selectedChallengeId, q.id)[activeUser.id]);
    
    // Average rating given
    let totalRatings = 0;
    let ratingCount = 0;
    reviewedByMe.forEach(q => {
      const rev = storage.getSongReviews(compareUserId, selectedChallengeId, q.id)[activeUser.id];
      if (rev && rev.rating) { totalRatings += rev.rating; ratingCount++; }
    });
    const avgRating = ratingCount > 0 ? (totalRatings / ratingCount).toFixed(1) : '—';
    const totalQ = questions.length || 1;
    const affinityData = storage.calculateMusicalAffinity(activeUser.id, compareUserId);

    // Filter questions
    let filteredQuestions = questions;
    if (activeFilter === 'both') {
      filteredQuestions = questions.filter(q => myAnswers[q.id] && theirAnswers[q.id]);
    } else if (activeFilter === 'my') {
      filteredQuestions = questions.filter(q => myAnswers[q.id]);
    } else if (activeFilter === 'theirs') {
      filteredQuestions = questions.filter(q => theirAnswers[q.id]);
    } else if (activeFilter === 'reviewed') {
      filteredQuestions = questions.filter(q => {
        const rev1 = theirAnswers[q.id] && storage.getSongReviews(compareUserId, selectedChallengeId, q.id)[activeUser.id];
        const rev2 = myAnswers[q.id] && storage.getSongReviews(activeUser.id, selectedChallengeId, q.id)[compareUserId];
        return rev1 || rev2;
      });
    }

    // Render Question Battle Cards
    const battleCardsHtml = filteredQuestions.map(q => {
      const mySong = myAnswers[q.id];
      const theirSong = theirAnswers[q.id];

      const myReview = theirSong ? storage.getSongReviews(compareUserId, selectedChallengeId, q.id)[activeUser.id] : null;
      const theirReview = mySong ? storage.getSongReviews(activeUser.id, selectedChallengeId, q.id)[compareUserId] : null;

      // My Side
      let mySideHtml = '';
      if (mySong) {
        const mySelfReview = storage.getSongReviews(activeUser.id, selectedChallengeId, q.id)[activeUser.id];
        mySideHtml = `
          <div class="compare-choice-box">
            <div class="compare-choice-header">
              <span>Sua Escolha</span>
              <span style="color:var(--purple-light);">#${q.id}</span>
            </div>
            <div class="compare-song-stage">
              <div class="compare-song-cover-wrap" onclick="window._playTrack(${jsArg(mySong)})" title="Ouvir música">
                ${mySong.artwork ? `<img src="${safeUrl(mySong.artwork)}" alt="${esc(mySong.title)}">` : '<div style="width:100%;height:100%;background:var(--purple-dark);"></div>'}
                <div class="compare-song-play-overlay${playClass(mySong)}" ${playAttr(mySong)}>${playIcon(mySong)}</div>
              </div>
              <div class="compare-song-details">
                <button type="button" class="compare-song-title" onclick="window._compareSearch(${jsArg(`${mySong.title} ${mySong.artist || ''}`.trim())}, 'musicas')" title="Pesquisar ${esc(mySong.title)}">${esc(mySong.title)}</button>
                <button type="button" class="compare-song-artist" onclick="window._compareSearch(${jsArg(mySong.artist || mySong.title)}, 'artistas')" title="Pesquisar ${esc(mySong.artist)}">${esc(mySong.artist)}</button>
              </div>
            </div>

            <!-- Self Rating / Note -->
            ${mySelfReview ? `
              <div class="compare-review-pill-btn" onclick="window._openReview('${activeUser.id}','${selectedChallengeId}','${q.id}')" title="Editar sua nota / comentário">
                <div style="display:flex;align-items:center;gap:5px;">
                  <span style="color:var(--star);display:inline-flex;align-items:center;">${ICONS.star}</span>
                  <span style="font-weight:800;color:var(--star);font-size:var(--fs-detail);">${mySelfReview.rating.toFixed(1)}</span>
                  <span style="font-size:var(--fs-detail);color:var(--muted);">(Sua nota)</span>
                  ${mySelfReview.comment ? `<span style="font-size:var(--fs-detail);color:var(--white);font-style:italic;opacity:0.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:90px;">"${esc(mySelfReview.comment)}"</span>` : ''}
                </div>
                <span style="font-size:var(--fs-detail);color:var(--muted);display:flex;align-items:center;">${ICONS.edit}</span>
              </div>
            ` : `
              <button type="button" class="compare-rate-now-btn" style="border-style:dashed;color:var(--purple-light);border-color:var(--border);background:transparent;" onclick="window._openReview('${activeUser.id}','${selectedChallengeId}','${q.id}')">
                ${ICONS.star} <span>Dar sua nota</span>
              </button>
            `}

            <!-- Received Rating from Friend (if any) -->
            ${theirReview ? `
              <div class="compare-received-badge-pill" title="${esc(compareUser.name)}: \"${esc(theirReview.comment || '')}\"">
                <span>Nota de ${esc(compareUser.name.split(' ')[0])}:</span>
                <span style="font-weight:800;color:var(--star);display:inline-flex;align-items:center;gap:2px;">${ICONS.star} ${theirReview.rating.toFixed(1)}</span>
                ${theirReview.comment ? `<span style="font-size:var(--fs-detail);opacity:0.8;font-style:italic;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:90px;">"${esc(theirReview.comment)}"</span>` : ''}
              </div>
            ` : ''}
          </div>
        `;
      } else {
        mySideHtml = `
          <div class="compare-choice-box empty">
            <div style="font-size:var(--fs-detail);color:var(--muted);margin-bottom:6px;">Você ainda não respondeu este item</div>
            <button type="button" class="compare-add-song-btn" onclick="window._openQuestion('${selectedChallengeId}','${q.id}')">
              ${ICONS.plus} <span>Escolher Música</span>
            </button>
          </div>
        `;
      }

      // Their Side
      let theirSideHtml = '';
      if (theirSong) {
        theirSideHtml = `
          <div class="compare-choice-box">
            <div class="compare-choice-header">
              <button type="button" class="compare-user-link" onclick="window._goToProfile?.(${jsArg(compareUser.id)})" title="Ver perfil de ${esc(compareUser.name)}">${esc(compareUser.name)}</button>
              <span style="color:var(--purple-light);">#${q.id}</span>
            </div>
            <div class="compare-song-stage">
              <div class="compare-song-cover-wrap" onclick="window._playTrack(${jsArg(theirSong)})" title="Ouvir música">
                ${theirSong.artwork ? `<img src="${safeUrl(theirSong.artwork)}" alt="${esc(theirSong.title)}">` : '<div style="width:100%;height:100%;background:var(--purple-dark);"></div>'}
                <div class="compare-song-play-overlay${playClass(theirSong)}" ${playAttr(theirSong)}>${playIcon(theirSong)}</div>
              </div>
              <div class="compare-song-details">
                <button type="button" class="compare-song-title" onclick="window._compareSearch(${jsArg(`${theirSong.title} ${theirSong.artist || ''}`.trim())}, 'musicas')" title="Pesquisar ${esc(theirSong.title)}">${esc(theirSong.title)}</button>
                <button type="button" class="compare-song-artist" onclick="window._compareSearch(${jsArg(theirSong.artist || theirSong.title)}, 'artistas')" title="Pesquisar ${esc(theirSong.artist)}">${esc(theirSong.artist)}</button>
              </div>
            </div>
            ${myReview ? `
              <div class="compare-review-pill-btn" onclick="window._openReview('${compareUserId}','${selectedChallengeId}','${q.id}')" title="Editar sua avaliação">
                <div style="display:flex;align-items:center;gap:5px;">
                  <span style="color:var(--star);display:inline-flex;align-items:center;">${ICONS.star}</span>
                  <span style="font-weight:800;color:var(--star);font-size:var(--fs-detail);">${myReview.rating.toFixed(1)}</span>
                  ${myReview.comment ? `<span style="font-size:var(--fs-detail);color:var(--white);font-style:italic;opacity:0.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:130px;">"${esc(myReview.comment)}"</span>` : ''}
                </div>
                <span style="font-size:var(--fs-detail);color:var(--muted);display:flex;align-items:center;">${ICONS.edit}</span>
              </div>
            ` : `
              <button type="button" class="compare-rate-now-btn" onclick="window._openReview('${compareUserId}','${selectedChallengeId}','${q.id}')">
                ${ICONS.star} <span>Avaliar Música</span>
              </button>
            `}
          </div>
        `;
      } else {
        theirSideHtml = `
          <div class="compare-choice-box empty">
            <div style="font-size:var(--fs-detail);color:var(--muted);">${esc(compareUser.name)} ainda não respondeu este item</div>
          </div>
        `;
      }

      const sameTrack = Boolean(mySong && theirSong && (mySong.title || '').toLowerCase().trim() === (theirSong.title || '').toLowerCase().trim());
      const sameArtist = !sameTrack && Boolean(mySong && theirSong && mySong.artist && theirSong.artist && mySong.artist.toLowerCase().trim() === theirSong.artist.toLowerCase().trim());
      const matchBadge = sameTrack
        ? `<span class="compare-match-pill is-exact">${ICONS.sparkles} Mesma música!</span>`
        : (sameArtist ? `<span class="compare-match-pill">${ICONS.music} Mesmo artista</span>` : '');

      return `
        <div class="compare-battle-card${sameTrack ? ' is-match-exact' : (sameArtist ? ' is-match-artist' : '')}">
          <div class="compare-q-header">
            <div class="compare-q-title-wrap">
              <span class="compare-q-badge">DIA ${q.id}</span>
              <div>
                <div class="compare-q-title">${esc(q.title)}</div>
                ${q.subtitle ? `<div class="compare-q-sub">${esc(q.subtitle)}</div>` : ''}
              </div>
            </div>
            ${matchBadge}
          </div>
          <div class="compare-q-grid">
            ${mySideHtml}
            ${theirSideHtml}
          </div>
        </div>
      `;
    }).join('');

    container.innerHTML = `
      <div class="compare-wrap">
        <!-- Page Header -->
        <div class="page-header compare-page-header" style="margin-bottom:0;">
          <div>
            <div class="page-title" style="display:flex;align-items:center;gap:8px;">
              ${ICONS.compare}
              <span>Comparar Listas</span>
            </div>
            <div class="page-sub">Compare escolhas musicais, avalie músicas e descubra sua sintonia</div>
          </div>
          <button type="button" class="doodle-btn doodle-btn-secondary doodle-btn-sm" onclick="window.switchTab?.('desafios')">
            ${ICONS.chevronLeft}<span>Desafios</span>
          </button>
        </div>

        <!-- Challenge Selection Pills -->
        <div style="display:flex;flex-direction:column;gap:6px;">
          <label class="form-label" style="font-size:var(--fs-detail);color:var(--muted);">Desafio</label>
          <div class="compare-challenges-bar">${challengesPillsHtml}</div>
        </div>

        <!-- Friends Selection Grid -->
        <div style="display:flex;flex-direction:column;gap:6px;">
          <label class="form-label" style="font-size:var(--fs-detail);color:var(--muted);">Comparar com</label>
          <div class="compare-selector">${selectorHtml}</div>
        </div>

        <!-- Matchup Insights Header -->
        <div class="compare-battle-header">
          <div class="battle-pair-col">
            <div class="battle-avatars-wrap">
              ${getAvatarMarkup(activeUser, 44)}
              <button type="button" class="battle-avatar-item target" onclick="window._goToProfile?.(${jsArg(compareUser.id)})" title="Ver perfil de ${esc(compareUser.name)}" aria-label="Ver perfil de ${esc(compareUser.name)}" style="padding:0;cursor:pointer;">
                ${isImageAvatar(compareUser.avatar)
                  ? `<img src="${safeUrl(compareUser.avatar)}" alt="${esc(compareUser.name)}">`
                  : `<span>${esc(compareUser.avatar || compareUser.name?.[0] || 'U')}</span>`}
              </button>
            </div>
            <div>
              <div style="font-size:var(--fs-detail);font-weight:800;color:var(--white);display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span>Você</span>
                <span style="color:var(--purple-light);">${ICONS.compare}</span>
                <button type="button" class="compare-user-link is-head" onclick="window._goToProfile?.(${jsArg(compareUser.id)})" title="Ver perfil de ${esc(compareUser.name)}">${esc(compareUser.name)}</button>
              </div>
              ${affinityData.hasEnoughData ? `
                <button type="button" class="compare-affinity-trigger" onclick="window._openAffinityBreakdown(${jsArg(compareUserId)})" title="Ver detalhes da sintonia">
                  <span class="compare-affinity-top">
                    ${ICONS.sparkles}
                    <span>${affinityData.percentage}% de Sintonia Musical</span>
                    <span class="compare-affinity-more">Ver detalhes</span>
                  </span>
                  <span class="compare-affinity-bar" aria-hidden="true"><i style="--w:${affinityData.percentage}%"></i></span>
                </button>
                <div class="compare-affinity-sub">
                  ${affinityData.sharedArtists.length > 0
                    ? `Artistas em comum: ${esc(affinityData.sharedArtists.slice(0, 3).join(', '))}${affinityData.sharedArtists.length > 3 ? ` +${affinityData.sharedArtists.length - 3}` : ''}`
                    : (affinityData.sharedGenres.length > 0 ? `Gêneros compatíveis: ${esc(affinityData.sharedGenres.slice(0, 2).join(', '))}` : 'Calculado por histórico e respostas')}
                </div>
              ` : `
                <div style="font-size:var(--fs-detail);color:var(--muted);margin-top:2px;">
                  <span>Respondam mais músicas para calcular a sintonia</span>
                </div>
              `}
            </div>
          </div>

          <div class="battle-stats-row">
            <div class="battle-stat-chip">
              <span class="battle-stat-value">${bothAnswered.length}</span>
              <span class="battle-stat-label">Em Comum</span>
            </div>
            <div class="battle-stat-chip">
              <span class="battle-stat-value" style="color:var(--star);">${ICONS.star} ${avgRating}</span>
              <span class="battle-stat-label">Média Notas</span>
            </div>
            <div class="battle-stat-chip">
              <span class="battle-stat-value">${myAnsweredCount}/${totalQ}</span>
              <span class="battle-stat-label">Suas</span>
            </div>
            <div class="battle-stat-chip">
              <span class="battle-stat-value">${theirAnsweredCount}/${totalQ}</span>
              <span class="battle-stat-label">${esc(compareUser.name.split(' ')[0])}</span>
            </div>
          </div>
        </div>

        <!-- Filter Bar -->
        <div class="compare-filter-bar">
          <button type="button" class="compare-filter-btn${activeFilter === 'all' ? ' active' : ''}" onclick="window._setCompareFilter('all')">
            Todas (${questions.length})
          </button>
          <button type="button" class="compare-filter-btn${activeFilter === 'both' ? ' active' : ''}" onclick="window._setCompareFilter('both')">
            Ambos Responderam (${bothAnswered.length})
          </button>
          <button type="button" class="compare-filter-btn${activeFilter === 'my' ? ' active' : ''}" onclick="window._setCompareFilter('my')">
            Apenas Você (${myAnsweredCount})
          </button>
          <button type="button" class="compare-filter-btn${activeFilter === 'theirs' ? ' active' : ''}" onclick="window._setCompareFilter('theirs')">
            Apenas ${esc(compareUser.name.split(' ')[0])} (${theirAnsweredCount})
          </button>
          <button type="button" class="compare-filter-btn${activeFilter === 'reviewed' ? ' active' : ''}" onclick="window._setCompareFilter('reviewed')">
            Avaliadas (${reviewedByMe.length})
          </button>
        </div>

        <!-- Questions Battle Cards List -->
        <div class="compare-battle-list">
          ${battleCardsHtml || '<div style="padding:32px 20px;text-align:center;color:var(--muted);background:var(--bg-card);border-radius:8px;">Nenhuma música encontrada com este filtro.</div>'}
        </div>
      </div>
    `;
  }

  const animateCompareTransition = (kind = 'list', dir = 0) => {
    if (reducedMotion()) return;
    if (kind === 'pair') {
      const head = container.querySelector('.compare-battle-header');
      if (head) animateSpring(head, [{ opacity: 0.5, transform: 'translate3d(0, 8px, 0) scale(0.985)' }, { opacity: 1, transform: 'none' }], 'snappy');
      const bar = container.querySelector('.compare-affinity-bar i');
      if (bar) animateSpring(bar, [{ clipPath: 'inset(0 100% 0 0 round 999px)' }, { clipPath: 'inset(0 0% 0 0 round 999px)' }], 'smooth', { delay: 60 });
    }
    const list = container.querySelector('.compare-battle-list');
    if (list && dir) {
      animateSpring(list, [{ opacity: 0.45, transform: `translate3d(${dir * 16}px, 0, 0)` }, { opacity: 1, transform: 'none' }], 'snappy');
    }
    const cards = [...container.querySelectorAll('.compare-battle-card')].slice(0, 8);
    cards.forEach((c, i) => {
      animateSpring(c, [
        { opacity: 0, transform: 'translate3d(0, 10px, 0) scale(0.985)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
      ], 'snappy', { delay: Math.min(i * 32, 220) });
    });
  };

  const FILTER_ORDER = ['all', 'both', 'my', 'theirs', 'reviewed'];

  // Global window handlers for interaction
  window._setCompareChallenge = (cId) => {
    const prevIdx = allChallenges.findIndex(c => c.id === selectedChallengeId);
    const nextIdx = allChallenges.findIndex(c => c.id === cId);
    selectedChallengeId = cId;
    buildHtml();
    animateCompareTransition('pair', nextIdx >= prevIdx ? 1 : -1);
  };

  window._setCompareUser = (uId) => {
    const prevIdx = others.findIndex(u => u.id === compareUserId);
    const nextIdx = others.findIndex(u => u.id === uId);
    compareUserId = uId;
    buildHtml();
    animateCompareTransition('pair', nextIdx >= prevIdx ? 1 : -1);
  };

  window._setCompareFilter = (filterKey) => {
    const prevIdx = FILTER_ORDER.indexOf(activeFilter);
    const nextIdx = FILTER_ORDER.indexOf(filterKey);
    activeFilter = filterKey;
    buildHtml();
    animateCompareTransition('list', nextIdx >= prevIdx ? 1 : -1);
  };

  const scrollSelectedChip = () => {
    requestAnimationFrame(() => {
      container.querySelector('.compare-user-card.selected')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' });
    });
  };

  window._compareSearch = (query, tab = 'tudo') => {
    const q = String(query || '').trim();
    if (!q) return;
    import('./search.js').then(s => s.openSearch(q, tab)).catch(() => {});
  };

  window._refreshCompareView = () => {
    others = getOthers();
    if (compareWithNext) {
      const target = others.find(u => u.id === compareWithNext);
      if (target) compareUserId = target.id;
      compareWithNext = null;
      activeFilter = 'all';
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    buildHtml();
    scrollSelectedChip();
    animateCompareTransition('pair', 0);
  };

  buildHtml();
  scrollSelectedChip();
  animateCompareTransition('pair', 0);
}

window._openReview = (targetUserId, challengeId, questionId) => {
  renderReviewModal(targetUserId, challengeId, questionId);
};

// ──────────────────────────────────────────
// REVIEW MODAL
// ──────────────────────────────────────────

function renderReviewModal(targetUserId, challengeId, questionId) {
  const activeUser = storage.getActiveUser();
  const isSelf = targetUserId === activeUser.id;
  const targetUser = storage.getUserById(targetUserId);
  const challenge = storage.getAllChallenges().find(c => c.id === challengeId);
  const qObj = challenge?.questions?.find(q => String(q.id) === String(questionId));
  const ans = storage.getChallengeAnswers(challengeId, targetUserId)[questionId];
  const existingReview = storage.getSongReviews(targetUserId, challengeId, questionId)[activeUser.id];

  let currentReviewRating = existingReview?.rating || (ans?.rating || 4.5);

  const modal = document.getElementById('review-modal');
  if (!modal) return;

  const renderModalContent = () => {
    modal.querySelector('.modal-header h3').textContent = isSelf ? `Minha Nota: ${ans?.title || 'Música'}` : `Avaliar: ${ans?.title || 'Música'}`;
    modal.querySelector('.modal-body').innerHTML = `
      <div style="display:flex;flex-direction:column;gap:14px;">
        ${ans ? `
          <div style="display:flex;gap:12px;align-items:center;background:var(--bg-input);border:1px solid var(--border);border-radius:10px;padding:12px;">
            ${ans.artwork ? `<img alt="" src="${safeUrl(ans.artwork)}" style="width:52px;height:52px;border-radius:8px;object-fit:cover;flex-shrink:0;">` : ''}
            <div style="flex:1;min-width:0;">
              <div style="font-weight:800;font-size:var(--fs-text);color:var(--white);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(ans.title)}</div>
              <div style="font-size:var(--fs-detail);color:var(--purple-light);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(ans.artist)}</div>
              <div style="font-size:var(--fs-detail);color:var(--muted);margin-top:2px;">
                ${isSelf ? `Sua escolha para: <strong>${esc(qObj?.title || 'este item')}</strong>` : `Resposta de <strong>${esc(targetUser?.name || 'Usuário')}</strong>`}
              </div>
            </div>
            <button type="button" class="doodle-btn doodle-btn-primary doodle-btn-sm" style="width:34px;height:34px;padding:0;border-radius:50%;display:flex;align-items:center;justify-content:center;flex-shrink:0;" onclick="window._playTrack(${jsArg(ans)})" title="Ouvir música" ${playAttr(ans)}>
              ${playIcon(ans)}
            </button>
          </div>` : ''}

        <!-- Rating Box -->
        <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:10px;padding:14px;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
            <label class="form-label" style="font-weight:800;color:var(--white);margin:0;font-size:var(--fs-detail);">${isSelf ? 'Sua Nota Pessoal:' : 'Sua Nota para a Música:'}</label>
            <span style="font-size:var(--fs-detail);font-weight:800;color:var(--star);background:color-mix(in srgb, var(--star) 12%, transparent);border:1px solid color-mix(in srgb, var(--star) 30%, transparent);padding:2px 10px;border-radius:12px;display:inline-flex;align-items:center;gap:4px;">
              ${ICONS.star} ${currentReviewRating.toFixed(1)}
            </span>
          </div>

          <!-- Interactive 5 Stars with Half-Star Click Zones -->
          <div id="review-stars-row" style="display:flex;gap:0;align-items:center;justify-content:center;padding:8px 0;">
            ${[1, 2, 3, 4, 5].map(n => {
              const fill = currentReviewRating >= n ? 1 : (currentReviewRating >= n - 0.5 ? 0.5 : 0);
              return `
                <div class="review-star" title="Nota ${n}">
                  ${getStarSVG(fill, 32)}
                  <div onclick="window._setReviewRating(${n - 0.5})" style="position:absolute;top:0;left:0;width:50%;height:100%;z-index:2;" title="Nota ${n - 0.5}"></div>
                  <div onclick="window._setReviewRating(${n})" style="position:absolute;top:0;right:0;width:50%;height:100%;z-index:2;" title="Nota ${n}.0"></div>
                </div>`;
            }).join('')}
          </div>

          <!-- Quick Rating Presets (5x2 grid) -->
          <div class="review-presets-grid" role="group" aria-label="Notas rápidas">
            ${[0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0].map(p => `
              <button type="button" class="review-preset-btn${currentReviewRating === p ? ' active' : ''}" aria-pressed="${currentReviewRating === p}" onclick="window._setReviewRating(${p})">
                ${p.toFixed(1)}
              </button>
            `).join('')}
          </div>
        </div>

        <!-- Non-resizable Fixed Textarea -->
        <div>
          <label class="form-label" style="font-weight:800;color:var(--white);margin-bottom:6px;display:block;">Opinião / Comentário (opcional):</label>
          <textarea id="review-comment" class="doodle-input" rows="3" placeholder="O que você achou da escolha desta música..." style="resize:none !important;width:100% !important;box-sizing:border-box !important;min-height:80px !important;max-height:80px !important;font-size:var(--fs-detail);padding:8px 12px;border-radius:8px;line-height:1.4;">${esc(existingReview?.comment || '')}</textarea>
        </div>

        <!-- Action Buttons -->
        <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:4px;">
          <button class="doodle-btn doodle-btn-secondary" onclick="closeDoodleModal('review-modal')">Cancelar</button>
          <button class="doodle-btn doodle-btn-primary" onclick="window._submitReview('${targetUserId}','${challengeId}','${questionId}')">Salvar Avaliação</button>
        </div>
      </div>`;
  };

  window._setReviewRating = (val) => {
    currentReviewRating = val;
    renderModalContent();
  };

  window._submitReview = (tUserId, cId, qId) => {
    const comment = document.getElementById('review-comment')?.value || '';
    storage.saveSongReview(tUserId, cId, qId, currentReviewRating, comment, ans);
    closeDoodleModal('review-modal');
    showToast(`Avaliação salva: ${currentReviewRating.toFixed(1)} estrelas`);
    // Redraw in place: re-rendering from scratch would jump back to the first person in the list
    if (document.getElementById('compare-view-content')) window._refreshCompareView?.();
    const challengeGrid = document.getElementById('musicask-grid');
    if (challengeGrid) renderMusicAskGrid(challengeGrid, cId, tUserId);
  };

  renderModalContent();
  openDoodleModal('review-modal');
}

// ──────────────────────────────────────────
// CHALLENGE PILLS
// ──────────────────────────────────────────

// The ranking, speed quiz, songless & letrar challenges have no 30-day questions: they never become the stored active challenge (Comparar reads that)
let specialChallengeMode = null; // 'ranking' | 'speed_quiz' | 'songless' | 'letrar' | null
export const isRankingView = () => specialChallengeMode === 'ranking';
export const isSpeedQuizView = () => specialChallengeMode === 'speed_quiz';
export const isSonglessView = () => specialChallengeMode === 'songless';
export const isLetrarView = () => specialChallengeMode === 'letrar';
export const setSpecialChallengeMode = (mode) => { specialChallengeMode = mode; };

export function renderChallengePills(container, onSwitch) {
  const all = storage.getAllChallenges();
  const SONGLESS_ID = storage.SONGLESS_CHALLENGE_ID;
  const LETRAR_ID = storage.LETRAR_CHALLENGE_ID;
  const activeId = specialChallengeMode === 'ranking'
    ? RANKING_CHALLENGE_ID
    : specialChallengeMode === 'speed_quiz'
      ? SPEED_QUIZ_CHALLENGE_ID
      : specialChallengeMode === 'songless'
        ? SONGLESS_ID
        : specialChallengeMode === 'letrar'
          ? LETRAR_ID
          : storage.getActiveChallengeId();

  container.innerHTML = `
    <button class="pill-btn pill-btn-letrar${specialChallengeMode === 'letrar' ? ' active' : ''}" onclick="window._switchChallenge('${LETRAR_ID}')">
      ${ICONS.quote}Letrar
    </button>
    <button class="pill-btn pill-btn-songless${specialChallengeMode === 'songless' ? ' active' : ''}" onclick="window._switchChallenge('${SONGLESS_ID}')">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:4px;"><path d="M3 18v-6a9 9 0 0 1 18 0v6"></path><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"></path></svg>Songless (0,5s)
    </button>
    <button class="pill-btn pill-btn-quiz${specialChallengeMode === 'speed_quiz' ? ' active' : ''}" onclick="window._switchChallenge('${SPEED_QUIZ_CHALLENGE_ID}')">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:3px;"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>Quiz Relâmpago (10 músicas)
    </button>` + all.map(c => `
    <button class="pill-btn${c.id === activeId ? ' active' : ''}" onclick="window._switchChallenge(${jsArg(c.id)})">
      ${esc(c.title)}
    </button>`).join('') + `
    <button class="pill-btn${specialChallengeMode === 'ranking' ? ' active' : ''}" onclick="window._switchChallenge('${RANKING_CHALLENGE_ID}')">
      Ranking por estrelas
    </button>
    <button class="pill-btn" onclick="window._openCreateChallenge()">
      + Novo Desafio
    </button>`;

  window._switchChallenge = (id) => {
    if (id === RANKING_CHALLENGE_ID) specialChallengeMode = 'ranking';
    else if (id === SPEED_QUIZ_CHALLENGE_ID) specialChallengeMode = 'speed_quiz';
    else if (id === SONGLESS_ID) specialChallengeMode = 'songless';
    else if (id === LETRAR_ID) specialChallengeMode = 'letrar';
    else {
      specialChallengeMode = null;
      storage.setActiveChallengeId(id);
    }
    renderChallengePills(container, onSwitch);
    if (onSwitch) onSwitch(id);
  };
}

// ──────────────────────────────────────────
// CREATE CHALLENGE MODAL
// ──────────────────────────────────────────

window._openCreateChallenge = () => {
  const modal = document.getElementById('create-challenge-modal');
  if (!modal) return;
  modal.querySelector('.modal-body').innerHTML = `
    <div style="display:flex;flex-direction:column;gap:10px;">
      <div>
        <label class="form-label">Nome do Desafio</label>
        <input id="new-challenge-title" class="doodle-input" placeholder="Ex: Minhas 20 Favoritas">
      </div>
      <div>
        <label class="form-label">Descrição</label>
        <input id="new-challenge-desc" class="doodle-input" placeholder="Opcional...">
      </div>
      <div>
        <label class="form-label">Perguntas (uma por linha)</label>
        <textarea id="new-challenge-questions" class="doodle-input" rows="8" placeholder="Uma música que te faz dançar&#10;Uma música de infância&#10;..."></textarea>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button class="doodle-btn doodle-btn-ghost" onclick="closeDoodleModal('create-challenge-modal')">Cancelar</button>
        <button class="doodle-btn doodle-btn-primary" onclick="window._submitNewChallenge()">Criar Desafio</button>
      </div>
    </div>`;
  openDoodleModal('create-challenge-modal');
};

window._submitNewChallenge = () => {
  const title = document.getElementById('new-challenge-title')?.value?.trim();
  const desc  = document.getElementById('new-challenge-desc')?.value?.trim();
  const rawQ  = document.getElementById('new-challenge-questions')?.value || '';
  const lines = rawQ.split('\n').map(l => l.trim()).filter(Boolean);

  if (!title || !lines.length) {
    showToast('Preencha o nome e pelo menos uma pergunta.');
    return;
  }

  const questions = lines.map((t, i) => ({ id: i + 1, title: t, subtitle: '', category: 'Música' }));
  storage.createCustomChallenge(title, desc, questions);
  rankingPillActive = false; // show the challenge just created
  closeDoodleModal('create-challenge-modal');
  showToast('Desafio criado!');
  window._refreshChallenges?.();
};

// ──────────────────────────────────────────
// NOTIFICATIONS PANEL
// ──────────────────────────────────────────

// Where a notification leads: the post it is about, the conversation, or the person's profile
function notifTargetAttrs(n, profileId, name) {
  if (n.challengeId) return `role="button" tabindex="0" data-notif-challenge="${esc(n.challengeId)}" title="Ver o desafio"`;
  if (n.postId) return `role="button" tabindex="0" data-notif-post="${esc(n.postId)}"${n.commentId ? ` data-notif-comment="${esc(n.commentId)}"` : ''} title="Ver o post"`;
  if (!profileId) return '';
  if (n.type === 'message') return `role="button" tabindex="0" data-notif-chat="${esc(profileId)}" title="Abrir conversa com ${esc(name)}"`;
  return `role="button" tabindex="0" data-notif-profile="${esc(profileId)}" title="Ver perfil de ${esc(name)}"`;
}

function openNotificationTarget(el) {
  if (el.dataset.notifChallenge) {
    if (storage.getAllChallenges().some(c => c.id === el.dataset.notifChallenge)) storage.setActiveChallengeId(el.dataset.notifChallenge);
    window.switchTab?.('desafios');
    window._refreshChallenges?.();
  } else if (el.dataset.notifPost) window._openPostView?.(el.dataset.notifPost, { commentId: el.dataset.notifComment });
  else if (el.dataset.notifChat) {
    // Opens even if you don't follow them back: it's a conversation they started
    window.switchTab?.('chat');
    setTimeout(() => window._selectChatContact?.(el.dataset.notifChat), 60);
  } else if (el.dataset.notifProfile) window._goToProfile?.(el.dataset.notifProfile);
}

const NOTIF_ICONS = { like: 'heartFilled', comment_like: 'heartFilled', follow: 'profile', repost: 'repost', comment: 'chat', reply: 'chat', message: 'send', mention: 'edit', review: 'star' };

function emailReminderHtml() {
  if (!needsEmailConfirmation()) return '';
  return `
    <div class="notif-item notif-reminder no-link">
      <div class="notif-avatar notif-reminder-icon" aria-hidden="true">${ICONS.lock}</div>
      <div class="notif-body">
        <div class="notif-text"><strong>Confirme seu e-mail</strong></div>
        <div class="notif-preview" style="white-space:normal">Assim dá para recuperar a conta se esquecer a senha. Toque abaixo e mandamos um link para <strong>${esc(auth.user.email)}</strong>; é só abrir.</div>
        <button type="button" class="doodle-btn doodle-btn-primary doodle-btn-sm notif-reminder-btn" data-send-verify>Enviar link de confirmação</button>
      </div>
    </div>`;
}

export function renderNotificationsPanel(container) {
  const notifs = storage.getMyNotifications();
  storage.markNotificationsRead();
  markEmailReminderSeen();
  const reminder = emailReminderHtml();

  // The reminder button works whatever else is in the list
  container.onclick = (e) => {
    const verify = e.target.closest('[data-send-verify]');
    if (verify) { sendVerify(verify); return; }
    const item = e.target.closest('[data-notif-profile], [data-notif-chat], [data-notif-post], [data-notif-challenge]');
    if (!item) return;
    if (document.getElementById('notif-overlay')?.classList.contains('active')) window.toggleNotifPanel?.();
    openNotificationTarget(item);
  };

  if (!notifs.length) {
    container.innerHTML = `${reminder}${reminder ? '' : '<div class="notif-empty">Sem notificações ainda.</div>'}`;
    return;
  }

  container.innerHTML = reminder + notifs.map(n => {
    const fromUser = storage.getUserById(n.fromUserId);
    const name = fromUser?.name || n.fromName || 'Alguém';
    const avatarHtml = isImageAvatar(fromUser?.avatar)
      ? `<img src="${safeUrl(fromUser.avatar)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`
      : esc(fromUser?.avatar || name[0] || '?');
    const icon = ICONS[NOTIF_ICONS[n.type]] || '';
    const profileId = fromUser ? n.fromUserId : '';
    return `
      <div class="notif-item${!n.read ? ' unread' : ''}${profileId || n.postId || n.challengeId ? '' : ' no-link'}" ${notifTargetAttrs(n, profileId, name)}>
        <div class="notif-avatar" style="overflow:hidden;">${avatarHtml}</div>
        <div class="notif-body">
          <div class="notif-text">
            ${icon ? `<span class="notif-kind notif-kind-${esc(n.type)}" aria-hidden="true">${icon}</span>` : ''}
            <strong>${esc(name)}</strong>${fromUser?.handle ? ` <span class="notif-handle">${esc(fromUser.handle)}</span>` : ''} ${esc(n.text)}
          </div>
          ${n.preview ? `<div class="notif-preview">“${esc(n.preview)}”</div>` : ''}
          <div class="notif-time">${esc(relativeTime(n.createdAt))}</div>
        </div>
      </div>`;
  }).join('');

  container.onkeydown = (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-notif-profile], [data-notif-chat], [data-notif-post], [data-notif-challenge]')) e.target.click();
  };
}

// ─── Pop-ups for new notifications (corner of the screen, with ✕) ───
const POPPED_KEY = () => `rmsn_notif_popped_${storage.getActiveUserId()}`;
const POP_MAX_AGE_MS = 15 * 60 * 1000;
const POP_HIDE_MS = 7000;

function readPopped() {
  try { return new Set(JSON.parse(localStorage.getItem(POPPED_KEY())) || []); } catch { return new Set(); }
}
function savePopped(set) {
  try { localStorage.setItem(POPPED_KEY(), JSON.stringify([...set].slice(-300))); } catch { /* optional */ }
}

/** Show a pop-up for each notification that arrived since the last look (at most 3 at once). */
export function showNotificationPopups() {
  if (document.getElementById('notif-overlay')?.classList.contains('active')) return; // the panel is open
  const popped = readPopped();
  const openChat = window._visibleChatContactId?.();
  const fresh = storage.getMyNotifications().filter(n => !n.read && !popped.has(n.id));
  if (!fresh.length) return;
  fresh.forEach(n => popped.add(n.id));
  savePopped(popped);
  const recent = fresh.filter(n => Date.now() - new Date(n.createdAt).getTime() < POP_MAX_AGE_MS
    && !(n.type === 'message' && n.fromUserId === openChat)).slice(0, 3);
  if (!recent.length) return;

  let stack = document.getElementById('notif-popups');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'notif-popups';
    stack.className = 'notif-popups';
    stack.setAttribute('aria-live', 'polite');
    document.body.appendChild(stack);
    stack.addEventListener('click', onPopupClick);
  }
  recent.reverse().forEach(n => {
    const fromUser = storage.getUserById(n.fromUserId);
    const name = fromUser?.name || n.fromName || 'Alguém';
    const icon = ICONS[NOTIF_ICONS[n.type]] || ICONS.bell;
    const card = document.createElement('div');
    card.className = 'notif-popup';
    card.dataset.notifId = n.id;
    if (n.challengeId) card.dataset.notifChallenge = n.challengeId;
    else if (n.postId) { card.dataset.notifPost = n.postId; if (n.commentId) card.dataset.notifComment = n.commentId; }
    else if (fromUser) card.dataset[n.type === 'message' ? 'notifChat' : 'notifProfile'] = n.fromUserId;
    card.innerHTML = `
      <div class="notif-avatar" style="overflow:hidden;">${isImageAvatar(fromUser?.avatar)
        ? `<img src="${safeUrl(fromUser.avatar)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`
        : esc(fromUser?.avatar || name[0] || '?')}</div>
      <div class="notif-body">
        <div class="notif-text"><span class="notif-kind notif-kind-${esc(n.type)}" aria-hidden="true">${icon}</span><strong>${esc(name)}</strong> ${esc(n.text)}</div>
        ${n.preview ? `<div class="notif-preview">“${esc(n.preview)}”</div>` : ''}
      </div>
      <button type="button" class="notif-popup-close" data-dismiss aria-label="Fechar notificação">${ICONS.close}</button>`;
    stack.prepend(card);
    let timer = setTimeout(() => dismissPopup(card), POP_HIDE_MS);
    card.addEventListener('mouseenter', () => clearTimeout(timer));
    card.addEventListener('mouseleave', () => { timer = setTimeout(() => dismissPopup(card), 2500); });
  });
  window._renderNotifBadge?.();
}

function dismissPopup(card) {
  if (!card.isConnected) return;
  card.classList.add('leaving');
  setTimeout(() => card.remove(), 220);
}

function onPopupClick(e) {
  const card = e.target.closest('.notif-popup');
  if (!card) return;
  if (e.target.closest('[data-dismiss]')) { dismissPopup(card); return; }
  storage.markNotificationRead(card.dataset.notifId);
  window._renderNotifBadge?.();
  dismissPopup(card);
  openNotificationTarget(card);
}

async function sendVerify(btn) {
  btn.disabled = true;
  btn.textContent = 'Enviando…';
  try {
    await sendVerificationLink(auth.user.email);
    btn.textContent = 'Link enviado! Confira seu e-mail';
  } catch (err) {
    btn.disabled = false;
    btn.textContent = 'Enviar link de confirmação';
    showToast(err?.message || 'Não foi possível enviar o link. Tente de novo.');
  }
}

// ──────────────────────────────────────────
// GLOBAL SEARCH (users + music)
// ──────────────────────────────────────────

// ──────────────────────────────────────────
// PLAYER BAR RENDER
// ──────────────────────────────────────────

export function renderPlayerBar() {
  const bar = document.getElementById('player-bar');
  if (!bar) return;

  bar.innerHTML = `
    <div class="player-track-info" role="button" tabindex="0" aria-label="Expandir player e ver detalhes da música" title="Ver detalhes da música">
      <img class="player-cover" id="player-cover" src="" alt="" style="display:none;" onerror="this.style.display='none'">
      <div class="player-text">
        <div class="player-title" id="player-title">Nenhuma faixa</div>
        <div class="player-artist" id="player-artist">—</div>
      </div>
    </div>
    <div class="player-controls">
      <button type="button" class="player-skip-btn" id="player-prev-btn" onclick="window._prevTrack()" title="Voltar faixa / Reiniciar" aria-label="Voltar faixa ou reiniciar">
        ${ICONS.skipBack}
      </button>
      <button type="button" class="player-play-btn" id="player-play-btn" onclick="window._togglePlayerPlay()" title="Reproduzir / Pausar" aria-label="Reproduzir ou pausar">
        ${ICONS.play}
      </button>
      <button type="button" class="player-skip-btn" id="player-next-btn" onclick="window._nextTrack()" title="Avançar faixa / +10s" aria-label="Avançar faixa ou pular 10 segundos">
        ${ICONS.skipForward}
      </button>
    </div>
    <div class="player-progress">
      <span class="player-time" id="player-time-cur">0:00</span>
      <div class="progress-track" onclick="window._seekPlayer(event)" title="Avançar / Retroceder" role="slider" aria-label="Posição da faixa" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="player-progress-track">
        <div class="progress-fill" id="player-progress-fill"></div>
      </div>
      <span class="player-time" id="player-time-dur">0:00</span>
    </div>
    <div class="player-vol-container">
      <button class="player-vol-btn" id="player-vol-btn" onclick="window._toggleMute()" title="Mutar / Desmutar som">
        <svg id="player-vol-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>
      </button>
      <div class="player-vol-bar-wrapper">
        <input type="range" class="player-vol-slider" id="player-vol-slider" min="0" max="1" step="0.01" value="0.8"
          oninput="window._setPlayerVolume(parseFloat(this.value))">
        <div class="player-vol-fill" id="player-vol-fill" style="--v:80%"></div>
      </div>
      <span class="player-vol-pct" id="player-vol-pct">80%</span>
    </div>`;

  let lastNonZeroVolume = 0.8;

  window._setPlayerVolume = (val) => {
    globalAudio.setVolume(val);
    if (val > 0) lastNonZeroVolume = val;
    updateVolumeUI(val);
  };

  window._toggleMute = () => {
    const current = globalAudio.volume || 0;
    if (current > 0) {
      lastNonZeroVolume = current;
      globalAudio.setVolume(0);
      updateVolumeUI(0);
    } else {
      const restore = lastNonZeroVolume || 0.8;
      globalAudio.setVolume(restore);
      updateVolumeUI(restore);
    }
  };

  function updateVolumeUI(val) {
    const fill = document.getElementById('player-vol-fill');
    const slider = document.getElementById('player-vol-slider');
    const pctEl = document.getElementById('player-vol-pct');
    const iconEl = document.getElementById('player-vol-icon');

    if (fill) fill.style.setProperty('--v', val * 100 + '%');
    if (slider) slider.value = val;
    if (pctEl) pctEl.textContent = `${Math.round(val * 100)}%`;

    if (iconEl) {
      if (val === 0) {
        iconEl.innerHTML = `<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line>`;
      } else if (val < 0.5) {
        iconEl.innerHTML = `<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>`;
      } else {
        iconEl.innerHTML = `<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path>`;
      }
    }
  }

  const trackInfo = bar.querySelector('.player-track-info');
  trackInfo?.addEventListener('click', () => {
    if (globalAudio.getCurrentTrack?.()) openPlayerSheet();
  });
  trackInfo?.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && globalAudio.getCurrentTrack?.()) {
      e.preventDefault();
      openPlayerSheet();
    }
  });

  // Subscribe to audio events via globalAudio.subscribe(callback)
  globalAudio.subscribe((event, data) => {
    syncPlayerSheet(event, data);
    if (event === 'trackchange') {
      document.getElementById('player-bar')?.classList.toggle('has-track', Boolean(data));
      const coverEl = document.getElementById('player-cover');
      const titleEl = document.getElementById('player-title');
      const artistEl = document.getElementById('player-artist');
      const btnEl = document.getElementById('player-play-btn');
      const changed = titleEl && titleEl.textContent !== (data.title || 'Sem título');
      if (coverEl) { coverEl.src = data.artwork || ''; coverEl.style.display = data.artwork ? 'block' : 'none'; }
      if (titleEl) titleEl.textContent = data.title || 'Sem título';
      if (artistEl) artistEl.textContent = data.artist || '—';
      // A new song: cover and title arrive with a short blurred crossfade (state change, not decoration)
      if (changed) {
        [coverEl, titleEl?.parentElement].forEach(el => el && animateSpring(el, [
          { opacity: 0, transform: 'translateY(4px)', filter: 'blur(2px)' },
          { opacity: 1, transform: 'translateY(0)', filter: 'blur(0)' }
        ], 'snappy', { fade: true }));
      }
      if (btnEl) swapContent(btnEl, ICONS.pause);
    }
    if (event === 'play') {
      const btn = document.getElementById('player-play-btn');
      if (btn) swapContent(btn, ICONS.pause);
    }
    if (event === 'pause') {
      const btn = document.getElementById('player-play-btn');
      if (btn) swapContent(btn, ICONS.play);
    }
    if (event === 'error') {
      const btn = document.getElementById('player-play-btn');
      if (btn) btn.innerHTML = ICONS.play;
      showToast(data?.message || 'Não foi possível reproduzir esta música.');
    }
    if (event === 'buffering') {
      document.getElementById('player-bar')?.classList.toggle('buffering', Boolean(data));
    }
    if (event === 'timeupdate') {
      const pct = data.progress || 0;
      const fill = document.getElementById('player-progress-fill');
      const curEl = document.getElementById('player-time-cur');
      const durEl = document.getElementById('player-time-dur');
      if (fill) fill.style.setProperty('--p', pct + '%');
      document.getElementById('player-progress-track')?.setAttribute('aria-valuenow', Math.round(pct));
      if (curEl) curEl.textContent = data.formattedCurrentTime || '0:00';
      if (durEl) durEl.textContent = data.formattedDuration || '0:00';
    }
  });
}

