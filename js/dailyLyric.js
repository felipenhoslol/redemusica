// Lyric of the day: one excerpt per calendar day, the same for everyone.
// Source order: entry in Supabase (admin curated or user suggestion) → rotation over the local list.
import { esc, jsArg, avatarInner } from './dom.js';
import { ICONS } from './icons.js';
import { searchTracks } from './api.js';
import { playAttr, playIcon, vinylStage } from './audio.js';
import { animateSpring, reducedMotion, popIcon } from './motion.js';
import { REAL_LYRICS_DB } from './lyrics_db.js';
import { openLyricPicker } from './lyricPicker.js';
import { growFrom } from './motion.js';
import * as Storage from './storage.js';
import * as sb from './supabase.js';
import { showToast } from './profile.js';
import { appConfirm } from './confirmDialog.js';

export const MAX_EXCERPT_CHARS = 280;
export const MAX_EXCERPT_LINES = 4;
const MAX_DAYS_BACK = 6;

const CHEVRON_DOWN_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>`;

const LYRIC_EMOTES = ['💜', '🔥', '😭', '🤯', '🎧'];
const LOCAL_REACTIONS_KEY = 'rmsn_dl_reactions_v1';

const lyricCache = new Map(); // iso date → lyric
const coverCache = new Map(); // "song artist" → track | null
const reactionsCache = new Map(); // iso date → { counts: Record<string, number>, mine: Set<string>, remote: boolean }
let mobileExpanded = false;

function readLocalReactions() {
  try { return JSON.parse(localStorage.getItem(LOCAL_REACTIONS_KEY) || '{}'); } catch { return {}; }
}
function writeLocalReactions(map) {
  try { localStorage.setItem(LOCAL_REACTIONS_KEY, JSON.stringify(map)); } catch { /* ignore */ }
}
function getLocalDayReactions(day) {
  const all = readLocalReactions();
  const mine = new Set(Array.isArray(all[day]) ? all[day] : []);
  const counts = {};
  LYRIC_EMOTES.forEach(em => { counts[em] = mine.has(em) ? 1 : 0; });
  return { counts, mine, remote: false };
}

function reactionsBarHtml(day) {
  const state = reactionsCache.get(day) || getLocalDayReactions(day);
  return `
    <div class="daily-lyric-reactions" data-dl-reactions="${esc(day)}" role="group" aria-label="Reagir à letra do dia">
      ${LYRIC_EMOTES.map(em => {
        const active = state.mine.has(em);
        const count = state.counts[em] || 0;
        return `
          <button type="button" class="dl-react-btn${active ? ' active' : ''}" data-dl-react="${esc(em)}" data-dl-day="${esc(day)}" aria-pressed="${active}" aria-label="Reagir com ${em}">
            <span class="dl-react-emoji" aria-hidden="true">${em}</span>
            ${count > 0 ? `<span class="dl-react-count">${count}</span>` : ''}
          </button>`;
      }).join('')}
    </div>`;
}

function paintReactionsForDay(day) {
  const html = reactionsBarHtml(day);
  document.querySelectorAll(`[data-dl-reactions="${CSS.escape(day)}"]`).forEach(el => {
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    const fresh = tmp.firstElementChild;
    if (fresh) el.replaceWith(fresh);
  });
  bindReactionClicksForDay(day);
}

function bindReactionClicksForDay(day) {
  document.querySelectorAll(`[data-dl-reactions="${CSS.escape(day)}"] .dl-react-btn`).forEach(btn => {
    if (btn._dlBound) return;
    btn._dlBound = true;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleReaction(btn.dataset.dlDay, btn.dataset.dlReact, btn);
    });
  });
}

async function hydrateReactions(day) {
  bindReactionClicksForDay(day);
  const uid = Storage.getActiveUser()?.id || null;
  if (!sb.isSupabaseConfigured()) {
    reactionsCache.set(day, getLocalDayReactions(day));
    paintReactionsForDay(day);
    return;
  }
  try {
    const rows = (await sb.fetchDailyLyricReactions(day)) || [];
    const counts = {};
    LYRIC_EMOTES.forEach(em => { counts[em] = 0; });
    const mine = new Set();
    rows.forEach(r => {
      if (r.emoji in counts) counts[r.emoji] += 1;
      if (uid && r.user_id === uid) mine.add(r.emoji);
    });
    reactionsCache.set(day, { counts, mine, remote: true });
    paintReactionsForDay(day);
  } catch {
    if (!reactionsCache.has(day)) reactionsCache.set(day, getLocalDayReactions(day));
    paintReactionsForDay(day);
  }
}

async function toggleReaction(day, emoji, triggerBtn) {
  if (!day || !LYRIC_EMOTES.includes(emoji)) return;
  const cur = reactionsCache.get(day) || getLocalDayReactions(day);
  const had = cur.mine.has(emoji);
  if (had) {
    cur.mine.delete(emoji);
    cur.counts[emoji] = Math.max(0, (cur.counts[emoji] || 1) - 1);
  } else {
    cur.mine.add(emoji);
    cur.counts[emoji] = (cur.counts[emoji] || 0) + 1;
  }
  reactionsCache.set(day, cur);

  const localAll = readLocalReactions();
  localAll[day] = [...cur.mine];
  writeLocalReactions(localAll);

  paintReactionsForDay(day);
  document.querySelectorAll(`[data-dl-reactions="${CSS.escape(day)}"] [data-dl-react="${CSS.escape(emoji)}"]`).forEach(btn => {
    popIcon(btn);
    if (reducedMotion()) return;
    const emEl = btn.querySelector('.dl-react-emoji');
    if (emEl) {
      animateSpring(emEl, [
        { transform: 'scale(0.8) rotate(0deg)' },
        { transform: had ? 'scale(0.92) rotate(0deg)' : 'scale(1.45) rotate(-12deg)' },
        { transform: 'scale(1) rotate(0deg)' }
      ], 'pop');
    }
    if (!had) {
      const floater = document.createElement('span');
      floater.className = 'dl-react-float';
      floater.setAttribute('aria-hidden', 'true');
      floater.textContent = emoji;
      btn.appendChild(floater);
      const a = floater.animate([
        { opacity: 0.95, transform: 'translate3d(-50%, 0, 0) scale(0.85)' },
        { opacity: 1, transform: 'translate3d(-50%, -18px, 0) scale(1.25)', offset: 0.45 },
        { opacity: 0, transform: 'translate3d(-50%, -32px, 0) scale(0.95)' }
      ], { duration: 560, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
      a.onfinish = () => floater.remove();
      a.oncancel = () => floater.remove();
    }
  });

  const uid = Storage.getActiveUser()?.id || null;
  if (sb.isSupabaseConfigured() && uid) {
    try {
      if (had) await sb.removeDailyLyricReaction(day, emoji, uid);
      else await sb.addDailyLyricReaction(day, emoji, uid);
    } catch { /* fallback local already saved */ }
  }
}

/** Local calendar date as YYYY-MM-DD (not UTC, so the lyric changes at local midnight). */
export function toISODate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftISO(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return toISODate(new Date(y, m - 1, d + days));
}

function dayNumber(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

/** Validate an excerpt for length and line count; returns an error message or ''. */
export function validateExcerpt(text) {
  const t = String(text || '').trim();
  if (t.length < 5) return 'O trecho precisa ter pelo menos 5 caracteres.';
  if (t.length > MAX_EXCERPT_CHARS) return `Use no máximo ${MAX_EXCERPT_CHARS} caracteres: só um trecho curto da letra.`;
  if (t.split('\n').length > MAX_EXCERPT_LINES) return `Use no máximo ${MAX_EXCERPT_LINES} linhas.`;
  return '';
}

function rotationLyric(iso) {
  const list = REAL_LYRICS_DB;
  const item = list[((dayNumber(iso) % list.length) + list.length) % list.length];
  return {
    date: iso,
    excerpt: item.lyrics,
    song: item.song,
    artist: item.artist,
    year: item.year || '',
    note: '',
    source: 'rotation',
    author: null
  };
}

function resolveAuthor(row) {
  const a = Array.isArray(row?.author) ? row.author[0] : row?.author;
  if (a?.id) {
    return {
      id: a.id,
      name: a.name || 'Usuário',
      handle: a.handle || '',
      avatar: a.avatar_url || ''
    };
  }
  if (row?.created_by) {
    const local = Storage.getUserById(row.created_by);
    if (local) {
      return {
        id: local.id,
        name: local.name || 'Usuário',
        handle: local.handle || '',
        avatar: local.avatar || ''
      };
    }
  }
  return null;
}

/**
 * Lyric for a given day.
 * @param {string} iso YYYY-MM-DD
 */
export async function getLyricForDate(iso) {
  if (lyricCache.has(iso)) return lyricCache.get(iso);
  let lyric = null;
  if (sb.isSupabaseConfigured()) {
    try {
      const row = await sb.fetchDailyLyric(iso);
      if (row) {
        lyric = {
          date: iso,
          excerpt: row.excerpt,
          song: row.song,
          artist: row.artist,
          year: '',
          note: row.note || '',
          source: row.source === 'suggestion' ? 'suggestion' : 'curated',
          author: row.source === 'suggestion' ? resolveAuthor(row) : null
        };
      }
    } catch (err) {
      console.warn('Curated lyric unavailable, using rotation:', err.message);
    }
  }
  lyric = lyric || rotationLyric(iso);
  lyricCache.set(iso, lyric);
  return lyric;
}

/** Forget cached days (after an admin edits the schedule or a user submits a suggestion). */
export function clearLyricCache() {
  lyricCache.clear();
}

/** Re-render any mounted desktop and mobile daily lyric widgets. */
export function refreshDailyLyricWidgets(iso) {
  const desktop = document.getElementById('lyric-widget-content');
  if (desktop) renderDailyLyric(desktop, iso || desktop.dataset.day || toISODate());
  const mobile = document.getElementById('feed-daily-lyric-mobile');
  if (mobile) renderMobileDailyLyric(mobile, iso || mobile.dataset.day || toISODate());
}

async function findTrack(song, artist) {
  const key = `${song} ${artist}`.toLowerCase();
  if (coverCache.has(key)) return coverCache.get(key);
  let match = null;
  try {
    const results = await searchTracks(`${song} ${artist}`, 3);
    match = results.find(r => r.artist.toLowerCase().includes(artist.toLowerCase().split(/[&,]/)[0].trim())) || results[0] || null;
  } catch { /* cover is optional */ }
  coverCache.set(key, match);
  return match;
}

function dateLabel(iso, today) {
  if (iso === today) return 'Hoje';
  if (iso === shiftISO(today, -1)) return 'Ontem';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' });
}

function scheduledDateMessage(showOn) {
  const today = toISODate();
  if (showOn === today) return 'Sua letra entrou como a letra de hoje!';
  if (showOn === shiftISO(today, 1)) {
    const [, m, d] = showOn.split('-');
    return `Sugestão agendada para amanhã (${d}/${m})!`;
  }
  const [y, m, d] = showOn.split('-').map(Number);
  const formatted = new Date(y, m - 1, d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  return `Sugestão agendada para ${formatted}!`;
}

function attributionHtml(lyric) {
  if (lyric.source === 'suggestion') {
    if (lyric.author?.id) {
      return `
        <button type="button" class="daily-lyric-suggester" onclick="window._goToProfile(${jsArg(lyric.author.id)})">
          <span class="daily-lyric-suggester-avatar">${avatarInner(lyric.author.avatar, lyric.author.name)}</span>
          <span>Sugestão de <b>${esc(lyric.author.name)}</b></span>
        </button>`;
    }
    return `<div class="daily-lyric-badge">Sugestão da comunidade</div>`;
  }
  if (lyric.source === 'curated') {
    return `<div class="daily-lyric-badge">Escolhida pela equipe</div>`;
  }
  return '';
}

function fullDailyLyricBodyHtml(lyric, day, today, oldest, { showSuggestBtn = false } = {}) {
  return `
    <div class="daily-lyric-nav">
      <button type="button" class="daily-lyric-arrow" data-day="${shiftISO(day, -1)}" ${day <= oldest ? 'disabled' : ''} aria-label="Dia anterior">${ICONS.chevronLeft}</button>
      <time datetime="${day}">${esc(dateLabel(day, today))}</time>
      <button type="button" class="daily-lyric-arrow" data-day="${shiftISO(day, 1)}" ${day >= today ? 'disabled' : ''} aria-label="Próximo dia">${ICONS.chevronRight}</button>
    </div>
    <blockquote class="daily-lyric-text">${esc(lyric.excerpt)}</blockquote>
    <div class="daily-lyric-song">
      <span class="daily-lyric-cover" aria-hidden="true">${esc(lyric.song[0] || '♪')}</span>
      <div class="daily-lyric-meta">
        <b>${esc(lyric.song)}</b>
        <span>${esc(lyric.artist)}${lyric.year ? ` · ${esc(lyric.year)}` : ''}</span>
      </div>
      <button type="button" class="daily-lyric-play" aria-label="Ouvir ${esc(lyric.song)}"
        ${playAttr({ title: lyric.song, artist: lyric.artist })} onclick="window._playTrack(${jsArg({ title: lyric.song, artist: lyric.artist })})">${playIcon({ title: lyric.song, artist: lyric.artist })}</button>
    </div>
    ${lyric.note ? `<p class="daily-lyric-note">${esc(lyric.note)}</p>` : ''}
    ${reactionsBarHtml(day)}
    <div class="daily-lyric-foot">
      ${attributionHtml(lyric)}
      ${showSuggestBtn ? `
        <div class="daily-lyric-foot-actions">
          <button type="button" class="daily-lyric-suggest-btn is-secondary" onclick="window._openMyDailyLyricSuggestions()">
            <span>Minhas</span>
          </button>
          <button type="button" class="daily-lyric-suggest-btn" onclick="window._openDailyLyricSuggest()">
            ${ICONS.plus}<span>Sugerir letra</span>
          </button>
        </div>` : ''}
    </div>`;
}

async function hydrateTrackArtAndPlay(container, day, lyric) {
  const track = await findTrack(lyric.song, lyric.artist);
  if (!track || container.dataset.day !== day) return;
  const cover = container.querySelector('.daily-lyric-cover');
  if (cover && track.artwork) {
    const slot = document.createElement('div');
    slot.className = 'daily-lyric-vinyl-slot';
    slot.innerHTML = vinylStage(track, { coverClass: 'daily-lyric-cover' });
    cover.replaceWith(slot);
    if (!reducedMotion()) {
      animateSpring(slot, [{ opacity: 0.4, transform: 'scale(0.88)' }, { opacity: 1, transform: 'scale(1)' }], 'snappy');
    }
  }
  container.querySelectorAll('.daily-lyric-play, .m-daily-lyric-play').forEach(btn => {
    btn.setAttribute('data-play-key', `${(track.title || '').toLowerCase()}|${(track.artist || '').toLowerCase()}`);
    btn.onclick = (e) => {
      e.stopPropagation();
      window._playTrack({ ...track });
    };
  });
}

/**
 * Render the "Letra do dia" widget with day navigation (desktop right sidebar).
 * @param {HTMLElement} container
 * @param {string} [iso] day to show (defaults to today)
 */
export async function renderDailyLyric(container, iso, { compact = false } = {}) {
  if (!container) return;
  const today = toISODate();
  const day = iso || today;
  const oldest = shiftISO(today, -MAX_DAYS_BACK);
  const prevDay = container.dataset.day || '';
  const dir = prevDay && prevDay !== day ? (day > prevDay ? 1 : -1) : 0;

  container.dataset.day = day;
  if (!container.querySelector('.daily-lyric')) {
    container.innerHTML = `<div class="daily-lyric daily-lyric-loading" aria-busy="true"><div class="daily-lyric-text">Carregando a música do dia…</div></div>`;
  }

  const lyric = await getLyricForDate(day);
  if (container.dataset.day !== day) return; // user already moved to another day

  container.innerHTML = `
    <div class="daily-lyric">
      ${fullDailyLyricBodyHtml(lyric, day, today, oldest, { showSuggestBtn: false })}
    </div>`;

  const card = container.querySelector('.daily-lyric');
  if (card && !reducedMotion()) {
    const kf = dir
      ? [{ opacity: 0, transform: `translate3d(${dir * 18}px, 0, 0) scale(0.985)` }, { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }]
      : [{ opacity: 0, transform: 'translate3d(0, 10px, 0) scale(0.98)' }, { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }];
    animateSpring(card, kf, 'snappy');
  }

  container.querySelectorAll('.daily-lyric-arrow').forEach(btn =>
    btn.addEventListener('click', () => renderDailyLyric(container, btn.dataset.day)));

  hydrateTrackArtAndPlay(container, day, lyric);
  hydrateReactions(day);
}

/**
 * Compact expandable "Letra do dia" card for mobile/tablet feed (shown where right-sidebar is hidden).
 * @param {HTMLElement} container
 * @param {string} [iso]
 */
export async function renderMobileDailyLyric(container, iso) {
  if (!container) return;
  const today = toISODate();
  const day = iso || today;
  const oldest = shiftISO(today, -MAX_DAYS_BACK);

  container.dataset.day = day;
  if (!container.innerHTML.trim()) {
    container.innerHTML = `
      <div class="m-daily-lyric is-loading" aria-busy="true">
        <div class="m-daily-lyric-bar">
          <span class="m-daily-lyric-icon" aria-hidden="true">${ICONS.quote}</span>
          <div class="m-daily-lyric-summary">
            <div class="m-daily-lyric-kicker"><span>Letra do dia</span></div>
            <div class="m-daily-lyric-preview">Carregando…</div>
          </div>
        </div>
      </div>`;
  }

  const lyric = await getLyricForDate(day);
  if (container.dataset.day !== day) return;

  const firstLine = String(lyric.excerpt || '').split('\n').find(l => l.trim()) || lyric.excerpt;
  const kickerExtra = lyric.source === 'suggestion' && lyric.author?.name
    ? `<span class="m-daily-lyric-by">· Sugestão de <b>${esc(lyric.author.name)}</b></span>`
    : (day !== today ? `<span class="m-daily-lyric-by">· ${esc(dateLabel(day, today))}</span>` : '');

  const paint = () => {
    container.innerHTML = `
      <div class="m-daily-lyric${mobileExpanded ? ' is-open' : ''}">
        <div class="m-daily-lyric-bar" role="button" tabindex="0" aria-expanded="${mobileExpanded}" data-toggle>
          <span class="m-daily-lyric-icon" aria-hidden="true">${ICONS.quote}</span>
          <div class="m-daily-lyric-summary">
            <div class="m-daily-lyric-kicker">
              <span>Letra do dia</span>
              ${kickerExtra}
            </div>
            <div class="m-daily-lyric-preview">“${esc(firstLine)}” <span>· ${esc(lyric.song)}</span></div>
          </div>
          <button type="button" class="m-daily-lyric-play" aria-label="Ouvir ${esc(lyric.song)}"
            ${playAttr({ title: lyric.song, artist: lyric.artist })} onclick="event.stopPropagation();window._playTrack(${jsArg({ title: lyric.song, artist: lyric.artist })})">${playIcon({ title: lyric.song, artist: lyric.artist })}</button>
          <span class="m-daily-lyric-chevron" aria-hidden="true">${CHEVRON_DOWN_ICON}</span>
        </div>
        ${mobileExpanded ? `
          <div class="m-daily-lyric-body">
            ${fullDailyLyricBodyHtml(lyric, day, today, oldest, { showSuggestBtn: true })}
          </div>` : ''}
      </div>`;

    const bar = container.querySelector('[data-toggle]');
    let toggling = false;
    const toggle = () => {
      if (toggling) return;
      if (mobileExpanded) {
        const body = container.querySelector('.m-daily-lyric-body');
        if (body && !reducedMotion()) {
          toggling = true;
          const startH = body.offsetHeight;
          body.style.overflow = 'hidden';
          const out = body.animate([
            { height: `${startH}px`, opacity: 1, transform: 'translate3d(0, 0, 0)' },
            { height: '0px', opacity: 0, transform: 'translate3d(0, -6px, 0)' }
          ], { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
          const finish = () => {
            toggling = false;
            mobileExpanded = false;
            paint();
            hydrateTrackArtAndPlay(container, day, lyric);
  hydrateReactions(day);
          };
          out.onfinish = finish;
          out.oncancel = finish;
          return;
        }
        mobileExpanded = false;
        paint();
        hydrateTrackArtAndPlay(container, day, lyric);
  hydrateReactions(day);
        return;
      }
      mobileExpanded = true;
      paint();
      const body = container.querySelector('.m-daily-lyric-body');
      if (body && !reducedMotion()) {
        const targetH = body.scrollHeight;
        body.style.overflow = 'hidden';
        const enter = animateSpring(body, [
          { height: '0px', opacity: 0, transform: 'translate3d(0, -8px, 0)' },
          { height: `${targetH}px`, opacity: 1, transform: 'translate3d(0, 0, 0)' }
        ], 'snappy');
        if (enter) enter.onfinish = () => { body.style.overflow = ''; };
        else body.style.overflow = '';
      }
      hydrateTrackArtAndPlay(container, day, lyric);
  hydrateReactions(day);
    };
    bar?.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      toggle();
    });
    bar?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    });
    container.querySelectorAll('.daily-lyric-arrow').forEach(btn =>
      btn.addEventListener('click', () => renderMobileDailyLyric(container, btn.dataset.day)));
  };

  paint();
  hydrateTrackArtAndPlay(container, day, lyric);
  hydrateReactions(day);
}

// ──────────────────────────────────────────
// USER SUGGESTIONS (same lyricPicker mechanic)
// ──────────────────────────────────────────

export function openDailyLyricSuggest() {
  if (!sb.isSupabaseConfigured()) {
    showToast('Sugestões precisam de conexão com o servidor.');
    return;
  }
  openLyricPicker({
    title: 'Sugerir letra do dia',
    actionLabel: 'Continuar',
    hint: 'Busque a música e toque nas linhas que quer sugerir (até 4 linhas).',
    allowManual: false,
    onPick: ({ lyrics, track }) => openSuggestConfirmModal({ lyrics, track })
  });
}

function openSuggestConfirmModal({ lyrics = '', track = null } = {}) {
  document.getElementById('daily-lyric-suggest-dialog')?.remove();

  const root = document.createElement('div');
  root.id = 'daily-lyric-suggest-dialog';
  root.className = 'app-dialog';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="app-dialog-panel daily-suggest-panel" role="dialog" aria-modal="true" aria-labelledby="daily-suggest-title">
      <div class="app-dialog-head">
        <button type="button" class="photo-editor-icon" data-close aria-label="Fechar">${ICONS.close}</button>
        <h2 id="daily-suggest-title">Sugerir letra do dia</h2>
        <button type="button" class="photo-editor-save" data-submit>Enviar</button>
      </div>
      <div class="app-dialog-body daily-suggest-body">
        <form class="daily-suggest-form" id="daily-suggest-form" novalidate>
          <p class="account-hint">Se hoje ainda não tiver sugestão, ela entra hoje mesmo — senão vai para o próximo dia livre da fila.</p>
          <div class="daily-suggest-field">
            <div class="daily-suggest-label-row">
              <label>Trecho selecionado</label>
              <button type="button" class="search-see-all" data-repick>Escolher outro trecho</button>
            </div>
            <blockquote class="creator-lyrics-readonly" id="dl-sug-excerpt-view">${esc(lyrics)}</blockquote>
            <input type="hidden" id="dl-sug-excerpt" name="excerpt" value="${esc(lyrics)}">
            <div class="daily-suggest-counter" id="dl-sug-counter"></div>
          </div>
          <div class="dl-my-song" style="margin-bottom:2px;">
            <strong>${esc(track?.title || '')}</strong>
            <span>${esc(track?.artist || '')}</span>
            <input type="hidden" id="dl-sug-song" name="song" value="${esc(track?.title || '')}">
            <input type="hidden" id="dl-sug-artist" name="artist" value="${esc(track?.artist || '')}">
          </div>
          <div class="daily-suggest-field">
            <label for="dl-sug-note">Comentário (opcional)</label>
            <input id="dl-sug-note" name="note" class="doodle-input" maxlength="280" placeholder="Por que escolheu esse trecho?">
          </div>
          <div class="form-error" id="dl-sug-error" hidden></div>
        </form>
      </div>
    </div>`;

  document.body.appendChild(root);
  const body = root.querySelector('.daily-suggest-body');
  const form = root.querySelector('#daily-suggest-form');
  const excerptEl = root.querySelector('#dl-sug-excerpt');
  const songEl = root.querySelector('#dl-sug-song');
  const artistEl = root.querySelector('#dl-sug-artist');
  const noteEl = root.querySelector('#dl-sug-note');
  const counterEl = root.querySelector('#dl-sug-counter');
  const errorEl = root.querySelector('#dl-sug-error');
  const submitBtn = root.querySelector('[data-submit]');

  const updateCounter = () => {
    const val = (excerptEl.value || '').trim();
    const linesCount = val ? val.split('\n').length : 0;
    const len = val.length;
    counterEl.textContent = `${linesCount}/${MAX_EXCERPT_LINES} linhas · ${len}/${MAX_EXCERPT_CHARS} caracteres`;
    counterEl.classList.toggle('over', linesCount > MAX_EXCERPT_LINES || len > MAX_EXCERPT_CHARS);
  };
  excerptEl.addEventListener('input', updateCounter);
  updateCounter();

  const close = () => {
    document.removeEventListener('keydown', onKey);
    root.classList.remove('open');
    setTimeout(() => root.remove(), 200);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  const showError = (msg) => {
    errorEl.textContent = msg;
    errorEl.hidden = !msg;
  };

  let busy = false;
  const submit = async () => {
    if (busy) return;
    const excerpt = (excerptEl.value || '').trim();
    const song = (songEl.value || '').trim();
    const artist = (artistEl.value || '').trim();
    const note = (noteEl.value || '').trim();

    const err = validateExcerpt(excerpt)
      || (!song ? 'Informe o nome da música.' : '')
      || (!artist ? 'Informe o nome do artista.' : '');
    if (err) { showError(err); return; }

    showError('');
    busy = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Enviando…';

    try {
      const saved = await sb.suggestDailyLyric({
        excerpt,
        song,
        artist,
        note,
        today: toISODate()
      });
      const showOn = saved?.show_on || toISODate();
      const msg = scheduledDateMessage(showOn);

      clearLyricCache();
      refreshDailyLyricWidgets(showOn === toISODate() ? toISODate() : undefined);
      showToast(msg);

      submitBtn.hidden = true;
      body.innerHTML = `
        <div class="daily-suggest-done">
          <div class="daily-suggest-done-icon" aria-hidden="true">${ICONS.check}</div>
          <h3>${esc(msg)}</h3>
          <blockquote class="daily-lyric-text">${esc(excerpt)}</blockquote>
          <p class="account-hint">${esc(song)} · ${esc(artist)}</p>
          <div class="daily-suggest-done-actions">
            <button type="button" class="doodle-btn doodle-btn-primary" data-suggest-more>${ICONS.plus}<span>Sugerir outra</span></button>
            <button type="button" class="doodle-btn doodle-btn-secondary" data-close>Fechar</button>
          </div>
        </div>`;
    } catch (e) {
      busy = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Enviar';
      showError(e?.message || 'Não foi possível enviar sua sugestão agora.');
    }
  };

  form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  root.addEventListener('click', (e) => {
    const t = e.target.closest('button, [data-close]');
    if (!t) return;
    if (t.hasAttribute('data-close')) close();
    else if (t.hasAttribute('data-submit')) submit();
    else if (t.hasAttribute('data-repick') || t.hasAttribute('data-suggest-more')) {
      close();
      openDailyLyricSuggest();
    }
  });

  growFrom(root.querySelector('.app-dialog-panel'));
  requestAnimationFrame(() => root.classList.add('open'));
  setTimeout(() => (lyrics ? noteEl : excerptEl)?.focus({ preventScroll: true }), 40);
}

window._openDailyLyricSuggest = () => openDailyLyricSuggest();

// ──────────────────────────────────────────
// MY SUGGESTIONS (view, edit lyric excerpt & delete)
// ──────────────────────────────────────────

function suggestionStatus(iso, today) {
  if (iso === today) return { label: 'No ar hoje', cls: 'is-today' };
  if (iso > today) return { label: 'Na fila', cls: 'is-queued' };
  return { label: 'Exibida', cls: 'is-past' };
}

function formatIsoPt(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
}

export async function openMyDailyLyricSuggestions() {
  if (!sb.isSupabaseConfigured()) {
    showToast('Minhas sugestões precisam de conexão com o servidor.');
    return;
  }
  const uid = Storage.getActiveUser()?.id;
  if (!uid) {
    showToast('Faça login para ver suas sugestões.');
    return;
  }

  document.getElementById('daily-lyric-my-dialog')?.remove();
  const root = document.createElement('div');
  root.id = 'daily-lyric-my-dialog';
  root.className = 'app-dialog';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="app-dialog-panel daily-suggest-panel" role="dialog" aria-modal="true" aria-labelledby="dl-my-title">
      <div class="app-dialog-head">
        <button type="button" class="photo-editor-icon" data-close aria-label="Fechar">${ICONS.close}</button>
        <h2 id="dl-my-title">Minhas sugestões</h2>
        <button type="button" class="photo-editor-save" data-new-suggest>${ICONS.plus} Nova</button>
      </div>
      <div class="app-dialog-body daily-suggest-body" id="dl-my-body">
        <div class="rm-loading-box" style="padding:24px;color:var(--text-2);"><span class="rm-loader-bars" aria-hidden="true"><i></i><i></i><i></i></span><span>Carregando suas sugestões…</span></div>
      </div>
    </div>`;

  document.body.appendChild(root);
  const body = root.querySelector('#dl-my-body');

  const close = () => {
    document.removeEventListener('keydown', onKey);
    root.classList.remove('open');
    setTimeout(() => root.remove(), 200);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  let items = [];

  const renderList = () => {
    const today = toISODate();
    if (!items.length) {
      body.innerHTML = `
        <div class="dl-my-empty">
          <p class="account-hint">Você ainda não enviou nenhuma sugestão de Letra do Dia.</p>
          <button type="button" class="doodle-btn doodle-btn-primary" data-new-suggest>${ICONS.plus}<span>Sugerir letra</span></button>
        </div>`;
      return;
    }
    body.innerHTML = `
      <div class="dl-my-list">
        ${items.map(it => {
          const st = suggestionStatus(it.show_on, today);
          return `
            <article class="dl-my-card" data-sug-id="${esc(it.id)}">
              <div class="dl-my-card-top">
                <span class="dl-my-badge ${st.cls}">${st.label}</span>
                <time class="dl-my-date" datetime="${esc(it.show_on)}">${esc(formatIsoPt(it.show_on))}</time>
              </div>
              <div class="dl-my-song"><strong>${esc(it.song)}</strong><span>${esc(it.artist)}</span></div>
              <blockquote class="daily-lyric-text dl-my-excerpt">${esc(it.excerpt)}</blockquote>
              ${it.note ? `<p class="daily-lyric-note">${esc(it.note)}</p>` : ''}
              <div class="dl-my-actions">
                <button type="button" class="doodle-btn doodle-btn-secondary doodle-btn-sm" data-edit-sug="${esc(it.id)}">${ICONS.edit}<span>Editar letra</span></button>
                <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm dl-my-del" data-del-sug="${esc(it.id)}">${ICONS.trash}<span>Deletar</span></button>
              </div>
            </article>`;
        }).join('')}
      </div>`;
  };

  const renderEditForm = (item) => {
    body.innerHTML = `
      <form class="daily-suggest-form" id="dl-edit-sug-form" novalidate>
        <div class="dl-my-song" style="margin-bottom:4px;"><strong>${esc(item.song)}</strong><span>${esc(item.artist)} · ${esc(formatIsoPt(item.show_on))}</span></div>
        <div class="daily-suggest-field">
          <div class="daily-suggest-label-row">
            <label>Trecho da letra</label>
            <button type="button" class="search-see-all" data-repick-song="${esc(item.id)}">Escolher outro trecho</button>
          </div>
          <blockquote class="creator-lyrics-readonly" id="dl-edit-excerpt-view">${esc(item.excerpt)}</blockquote>
          <input type="hidden" id="dl-edit-excerpt" value="${esc(item.excerpt)}">
          <div class="daily-suggest-counter" id="dl-edit-counter"></div>
        </div>
        <div class="daily-suggest-field">
          <label for="dl-edit-note">Comentário (opcional)</label>
          <input id="dl-edit-note" class="doodle-input" maxlength="280" value="${esc(item.note || '')}" placeholder="Por que escolheu esse trecho?">
        </div>
        <div class="form-error" id="dl-edit-error" hidden></div>
        <div class="dl-my-actions" style="justify-content:flex-end;margin-top:4px;">
          <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" data-cancel-edit>Cancelar</button>
          <button type="submit" class="doodle-btn doodle-btn-primary doodle-btn-sm" id="dl-edit-save-btn">Salvar letra</button>
        </div>
      </form>`;

    const exEl = body.querySelector('#dl-edit-excerpt');
    const noteEl = body.querySelector('#dl-edit-note');
    const counterEl = body.querySelector('#dl-edit-counter');
    const errEl = body.querySelector('#dl-edit-error');
    const saveBtn = body.querySelector('#dl-edit-save-btn');

    const updateCount = () => {
      const val = (exEl.value || '').trim();
      const linesCount = val ? val.split('\n').length : 0;
      counterEl.textContent = `${linesCount}/${MAX_EXCERPT_LINES} linhas · ${val.length}/${MAX_EXCERPT_CHARS} caracteres`;
      counterEl.classList.toggle('over', linesCount > MAX_EXCERPT_LINES || val.length > MAX_EXCERPT_CHARS);
    };
    exEl.addEventListener('input', updateCount);
    updateCount();

    body.querySelector('#dl-edit-sug-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const excerpt = (exEl.value || '').trim();
      const note = (noteEl.value || '').trim();
      const err = validateExcerpt(excerpt);
      if (err) { errEl.textContent = err; errEl.hidden = false; return; }
      errEl.hidden = true;
      saveBtn.disabled = true;
      saveBtn.textContent = 'Salvando…';
      try {
        const updated = await sb.updateMyDailyLyric(item.id, { excerpt, note });
        items = items.map(x => x.id === item.id ? { ...x, excerpt: updated?.excerpt || excerpt, note: updated?.note ?? note } : x);
        clearLyricCache();
        refreshDailyLyricWidgets(item.show_on === toISODate() ? toISODate() : undefined);
        showToast('Sugestão atualizada!');
        renderList();
      } catch (e) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Salvar letra';
        errEl.textContent = e?.message || 'Não foi possível salvar agora.';
        errEl.hidden = false;
      }
    });
  };

  root.addEventListener('click', async (e) => {
    const t = e.target.closest('button, [data-close]');
    if (!t) return;
    if (t.hasAttribute('data-close')) { close(); return; }
    if (t.hasAttribute('data-new-suggest')) { close(); openDailyLyricSuggest(); return; }
    if (t.hasAttribute('data-cancel-edit')) { renderList(); return; }
    if (t.dataset.editSug) {
      const it = items.find(x => x.id === t.dataset.editSug);
      if (it) renderEditForm(it);
      return;
    }
    if (t.dataset.repickSong) {
      const it = items.find(x => x.id === t.dataset.repickSong);
      if (!it) return;
      openLyricPicker({
        track: { title: it.song, artist: it.artist, artwork: '' },
        title: `Escolher trecho · ${it.song}`,
        actionLabel: 'Usar trecho',
        allowManual: false,
        onPick: ({ lyrics }) => {
          const exEl = body.querySelector('#dl-edit-excerpt');
          const viewEl = body.querySelector('#dl-edit-excerpt-view');
          if (exEl) { exEl.value = lyrics; exEl.dispatchEvent(new Event('input')); }
          if (viewEl) viewEl.textContent = lyrics;
        }
      });
      return;
    }
    if (t.dataset.delSug) {
      const id = t.dataset.delSug;
      const it = items.find(x => x.id === id);
      if (!it) return;
      const ok = await appConfirm({
        title: 'Deletar sugestão',
        message: `Deletar sua sugestão de "${it.song}"?`,
        confirmLabel: 'Deletar',
        danger: true
      });
      if (!ok) return;
      t.disabled = true;
      try {
        await sb.deleteMyDailyLyric(id);
        items = items.filter(x => x.id !== id);
        clearLyricCache();
        refreshDailyLyricWidgets(it.show_on === toISODate() ? toISODate() : undefined);
        showToast('Sugestão deletada.');
        renderList();
      } catch (err) {
        t.disabled = false;
        showToast(err?.message || 'Não foi possível deletar agora.');
      }
    }
  });

  growFrom(root.querySelector('.app-dialog-panel'));
  requestAnimationFrame(() => root.classList.add('open'));

  try {
    items = (await sb.fetchMyDailyLyrics(uid)) || [];
    if (body.isConnected) renderList();
  } catch (err) {
    if (body.isConnected) {
      body.innerHTML = `<p class="account-hint" style="text-align:center;padding:20px;">${esc(err?.message || 'Não foi possível carregar suas sugestões.')}</p>`;
    }
  }
}

window._openMyDailyLyricSuggestions = () => openMyDailyLyricSuggestions();
