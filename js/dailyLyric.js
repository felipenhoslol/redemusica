// Lyric of the day: one excerpt per calendar day, the same for everyone.
// Source order: entry in Supabase (admin curated or user suggestion) → rotation over the local list.
import { esc, jsArg, avatarInner } from './dom.js';
import { ICONS } from './icons.js';
import { searchTracks } from './api.js';
import { playAttr, playIcon, vinylStage } from './audio.js';
import { animateSpring, reducedMotion } from './motion.js';
import { REAL_LYRICS_DB } from './lyrics_db.js';
import { openLyricPicker } from './lyricPicker.js';
import { growFrom } from './motion.js';
import * as Storage from './storage.js';
import * as sb from './supabase.js';
import { showToast } from './profile.js';

export const MAX_EXCERPT_CHARS = 280;
export const MAX_EXCERPT_LINES = 4;
const MAX_DAYS_BACK = 6;

const CHEVRON_DOWN_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>`;

const lyricCache = new Map(); // iso date → lyric
const coverCache = new Map(); // "song artist" → track | null
let mobileExpanded = false;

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
    <div class="daily-lyric-foot">
      ${attributionHtml(lyric)}
      ${showSuggestBtn ? `
        <button type="button" class="daily-lyric-suggest-btn" onclick="window._openDailyLyricSuggest()">
          ${ICONS.plus}<span>Sugerir letra</span>
        </button>` : ''}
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
          };
          out.onfinish = finish;
          out.oncancel = finish;
          return;
        }
        mobileExpanded = false;
        paint();
        hydrateTrackArtAndPlay(container, day, lyric);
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
    onPick: ({ lyrics, track }) => openSuggestConfirmModal({ lyrics, track }),
    onManual: (track) => openSuggestConfirmModal({ lyrics: '', track })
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
              <label for="dl-sug-excerpt">Trecho</label>
              <button type="button" class="search-see-all" data-repick>Escolher outro trecho</button>
            </div>
            <textarea id="dl-sug-excerpt" name="excerpt" class="doodle-input" rows="4" maxlength="${MAX_EXCERPT_CHARS + 20}" placeholder="Escreva ou cole até 4 linhas da letra…" required>${esc(lyrics)}</textarea>
            <div class="daily-suggest-counter" id="dl-sug-counter"></div>
          </div>
          <div class="daily-suggest-grid">
            <div class="daily-suggest-field">
              <label for="dl-sug-song">Música</label>
              <input id="dl-sug-song" name="song" class="doodle-input" maxlength="120" value="${esc(track?.title || '')}" placeholder="Nome da música" required>
            </div>
            <div class="daily-suggest-field">
              <label for="dl-sug-artist">Artista</label>
              <input id="dl-sug-artist" name="artist" class="doodle-input" maxlength="120" value="${esc(track?.artist || '')}" placeholder="Nome do artista" required>
            </div>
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
