// Lyric picker for the composer: find the song, load its lyrics from LRCLIB (free, no key, crowdsourced),
// tap the lines to quote. Posts carry only a short excerpt (max 4 lines / 280 characters).
import { esc, safeUrl, searchKeyboard } from './dom.js';
import { growFrom } from './motion.js';
import { ICONS } from './icons.js';
import { searchTracks, searchArtists, lookupArtist, lookupAlbum } from './api.js';
import { getArtistImage } from './lastfm.js';
import { rankTracks } from './musicResults.js';
import { getPersonalMusicProfile, fetchPersonalRecommendations, boostPersonalTracks } from './recommendations.js';

export const EXCERPT_MAX_LINES = 4;
export const EXCERPT_MAX_CHARS = 280;
const cache = new Map();

const norm = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\(.*?\)|\[.*?\]|- (remaster|live|ao vivo|mono|stereo|single|radio edit|deluxe|acoustic|explicit|clean).*$/gi, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();

const cleanTrackTitle = (title) => String(title || '')
  .replace(/\s*(\([^()]*\)|\[[^[\]]*\])/g, '')
  .replace(/\s*-\s*(remaster|live|ao vivo|mono|stereo|single|radio edit|deluxe|acoustic|explicit|clean).*$/i, '')
  .trim() || String(title || '').trim();

const primaryArtistName = (artist) => String(artist || '')
  .split(/\s*(?:\bfeat\.?|\bft\.?|\bfeaturing)\s*/i)[0]
  .trim() || String(artist || '').trim();

async function lrclibGet(params) {
  try {
    const res = await fetch(`https://lrclib.net/api/get?${new URLSearchParams(params)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.plainLyrics && !data.instrumental ? data : null;
  } catch { return null; }
}

async function lrclib(params) {
  try {
    const res = await fetch(`https://lrclib.net/api/search?${new URLSearchParams(params)}`);
    return res.ok ? await res.json() : [];
  } catch { return []; }
}

function artistMatches(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  // Whole-word match only (e.g. "alex g" matches "alex g & ...", never "al" matching "alex")
  const wordsA = a.split(' ').filter(Boolean);
  const wordsB = b.split(' ').filter(Boolean);
  if (wordsA.length < wordsB.length) {
    return wordsA.length >= 2 && wordsA.every(w => wordsB.includes(w));
  }
  return wordsB.length >= 2 && wordsB.every(w => wordsA.includes(w));
}

function isExactMatch(r, normTitle, normArtist) {
  if (!r?.plainLyrics || r.instrumental) return false;
  const rTitle = norm(cleanTrackTitle(r.trackName));
  const rArtist = norm(primaryArtistName(r.artistName));
  if (!rTitle || !rArtist) return false;
  if (rTitle !== normTitle) return false;
  if (!artistMatches(rArtist, normArtist)) return false;
  if (/karaoke|tribute|cover|instrumental|8-bit|lullaby|piano version/i.test(`${r.artistName} ${r.albumName || ''} ${r.trackName || ''}`)) {
    return false;
  }
  return true;
}

/** Plain lyrics of a track, or '' when LRCLIB doesn't have an exact match. */
export async function fetchLyrics(track) {
  const cTitle = cleanTrackTitle(track.title);
  const cArtist = primaryArtistName(track.artist);
  const normArtist = norm(cArtist);
  const normTitle = norm(cTitle);
  const key = `${normArtist}|${normTitle}`;
  if (cache.has(key)) return cache.get(key);

  const seconds = Math.round((track.durationMs || 0) / 1000);

  // 1. Exact lookup via LRCLIB /api/get first — still verify title & artist match!
  const getParams = { track_name: cTitle, artist_name: cArtist };
  if (track.album) getParams.album_name = cleanTrackTitle(track.album);
  if (seconds > 10) getParams.duration = String(seconds);
  const exact = await lrclibGet(getParams);
  if (exact && isExactMatch(exact, normTitle, normArtist)) {
    cache.set(key, exact.plainLyrics);
    return exact.plainLyrics;
  }

  // 2. Fallback to /api/search with STRICT exact title + artist match (never returns another song!)
  let list = await lrclib({ track_name: cTitle, artist_name: cArtist });
  if (!list.some(r => isExactMatch(r, normTitle, normArtist))) {
    const extra = await lrclib({ q: `${cTitle} ${cArtist}` });
    list = [...list, ...extra];
  }

  const matches = list
    .filter(r => isExactMatch(r, normTitle, normArtist))
    .map(r => {
      let score = 10;
      if (norm(primaryArtistName(r.artistName)) === normArtist) score += 3;
      if (seconds > 10 && r.duration) {
        const diff = Math.abs(r.duration - seconds);
        if (diff <= 3) score += 3;
        else if (diff <= 8) score += 1.5;
        else if (diff > 35) score -= 4;
      }
      if (r.syncedLyrics) score += 0.5;
      return { r, score };
    })
    .filter(x => x.score >= 8)
    .sort((a, b) => b.score - a.score);

  const lyrics = matches[0]?.r.plainLyrics || '';
  cache.set(key, lyrics);
  return lyrics;
}

/**
 * @param {{ track?: object, title?: string, actionLabel?: string, hint?: string, onPick: (pick: { lyrics: string, track: object }) => void, onManual: (track: object|null) => void }} opts
 */
export function openLyricPicker({
  track = null,
  title = 'Trecho da letra',
  actionLabel = 'Usar trecho',
  hint = 'Busque a música e toque nas linhas que quer postar.',
  allowManual = true,
  onPick,
  onManual
}) {
  document.getElementById('lyric-dialog')?.remove();
  let song = track;
  let lines = [];        // lyric lines; '' marks a stanza break
  let sel = null;        // [start, end] line indexes, inclusive
  let results = [];
  let subView = null;    // null | { type: 'artist'|'album', id, name, back }
  let lastQuery = '';
  let timer = null, seq = 0;

  const root = document.createElement('div');
  root.id = 'lyric-dialog';
  root.className = 'app-dialog';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="app-dialog-panel lyric-picker" role="dialog" aria-modal="true" aria-labelledby="lyric-title">
      <div class="app-dialog-head">
        <button type="button" class="photo-editor-icon" data-close aria-label="Fechar">${ICONS.close}</button>
        <h2 id="lyric-title">${esc(title)}</h2>
        <button type="button" class="photo-editor-save" data-use disabled>${esc(actionLabel)}</button>
      </div>
      <div class="app-dialog-body lyric-body"></div>
    </div>`;
  document.body.appendChild(root);
  const body = root.querySelector('.lyric-body');
  const useBtn = root.querySelector('[data-use]');

  const selectedLines = () => (sel ? lines.slice(sel[0], sel[1] + 1).filter(l => l.trim()) : []);
  const excerpt = () => selectedLines().join('\n');

  const hydrateArtistPhotos = (scope) => {
    scope?.querySelectorAll('[data-lrc-photo]').forEach(async el => {
      try {
        const url = await getArtistImage(el.dataset.lrcPhoto);
        if (url && el.isConnected) el.innerHTML = `<img src="${safeUrl(url)}" alt="" loading="lazy" decoding="async">`;
      } catch { /* keep initial */ }
    });
  };

  const backBarHtml = (label) => `
    <div class="msearch-head">
      <button type="button" class="msearch-back" data-lrc-back aria-label="Voltar">${ICONS.chevronLeft}</button>
      <strong>${esc(label)}</strong>
    </div>`;

  const trackRowHtml = (t, idx, number = null) => {
    const k = `${norm(primaryArtistName(t.artist))}|${norm(cleanTrackTitle(t.title))}`;
    const knownEmpty = cache.has(k) && !cache.get(k);
    return `
    <button type="button" class="poll-row poll-row-add${knownEmpty ? ' is-no-lyrics' : ''}" data-song="${idx}" aria-label="${esc(knownEmpty ? `Letra indisponível para ${t.title}` : `Ver a letra de ${t.title}, ${t.artist}`)}">
      ${number != null ? `<span class="msearch-no">${number}</span>` : ''}
      ${t.artwork ? `<img class="poll-cover" src="${safeUrl(t.artwork)}" alt="" loading="lazy" decoding="async">` : `<span class="poll-cover" style="display:grid;place-items:center;color:var(--accent);">${ICONS.music}</span>`}
      <span class="poll-text">
        <span class="poll-title">${esc(t.title)}</span>
        <span class="poll-artist">${esc(t.artist)}</span>
        ${knownEmpty ? '<span class="lyric-unavail-tag">Letra indisponível</span>' : ''}
      </span>
      <span class="poll-add-icon" aria-hidden="true">${knownEmpty ? ICONS.close : ICONS.chevronRight}</span>
    </button>`;
  };

  // Checks lyric availability in small batches for the currently visible tracks so unavailable songs
  // show "Letra indisponível" before the user even taps them (and available songs open instantly from cache!).
  async function hydrateAvailability(listEl, items, mySeq) {
    const maxCheck = Math.min(items.length, 15);
    const BATCH = 3;
    for (let i = 0; i < maxCheck; i += BATCH) {
      if (mySeq !== seq || !listEl?.isConnected) return;
      await Promise.all(items.slice(i, i + BATCH).map(async (t, offset) => {
        const idx = i + offset;
        const text = await fetchLyrics(t);
        if (mySeq !== seq || !listEl?.isConnected) return;
        if (!text) {
          const btn = listEl.querySelector(`button[data-song="${idx}"]`);
          if (btn && !btn.classList.contains('is-no-lyrics')) {
            btn.classList.add('is-no-lyrics');
            btn.setAttribute('aria-label', `Letra indisponível para ${t.title}`);
            const textWrap = btn.querySelector('.poll-text');
            if (textWrap && !textWrap.querySelector('.lyric-unavail-tag')) {
              textWrap.insertAdjacentHTML('beforeend', '<span class="lyric-unavail-tag">Letra indisponível</span>');
            }
            const ico = btn.querySelector('.poll-add-icon');
            if (ico) ico.innerHTML = ICONS.close;
          }
        }
      }));
    }
  }

  async function openSubView(view) {
    const list = body.querySelector('.lyric-results');
    if (!list) return;
    const mySeq = ++seq;
    subView = view;
    list.innerHTML = backBarHtml(view.name || (view.type === 'album' ? 'Álbum' : 'Artista')) +
      '<div class="rm-loading-box" style="padding:18px;color:var(--text-2);"><span class="rm-loader-bars" aria-hidden="true"><i></i><i></i><i></i></span><span>Carregando…</span></div>';
    list.scrollTop = 0;
    try {
      if (view.type === 'artist') {
        const { songs = [], albums = [], singles = [] } = await lookupArtist(view.id);
        if (mySeq !== seq) return;
        results = songs;
        const albumGroup = (heading, arr) => arr.length ? `
          <div class="msearch-section">${heading}</div>
          <div class="msearch-albums">
            ${arr.map(al => `
              <button type="button" class="msearch-album" data-lrc-album="${esc(al.id)}" data-lrc-album-name="${esc(al.title)}">
                ${al.artwork ? `<img src="${safeUrl(al.artwork)}" alt="" loading="lazy" decoding="async">` : '<span></span>'}
                <span class="msearch-album-title">${esc(al.title)}</span>
                <span class="msearch-album-sub">${esc(al.year || '')}</span>
              </button>`).join('')}
          </div>` : '';
        list.innerHTML = `
          ${backBarHtml(view.name || songs[0]?.artist || 'Artista')}
          ${songs.length ? `<div class="msearch-section">Mais tocadas</div>${songs.map((t, i) => trackRowHtml(t, i)).join('')}` : '<p class="account-hint">Nenhuma música encontrada.</p>'}
          ${albumGroup('Álbuns', albums)}
          ${albumGroup('Singles e EPs', singles)}`;
        if (songs.length) hydrateAvailability(list, songs, mySeq);
      } else {
        const { album, tracks = [] } = await lookupAlbum(view.id);
        if (mySeq !== seq) return;
        results = tracks;
        view.name = album?.title || view.name || 'Álbum';
        list.innerHTML = `
          ${backBarHtml(view.name)}
          ${album ? `
            <div class="msearch-album-head">
              ${album.artwork ? `<img src="${safeUrl(album.artwork)}" alt="">` : ''}
              <div><strong>${esc(album.title)}</strong><span>${esc(album.artist)}${album.year ? ` · ${esc(album.year)}` : ''}</span></div>
            </div>` : ''}
          ${tracks.length ? tracks.map((t, i) => trackRowHtml(t, i, t.trackNumber || i + 1)).join('') : '<p class="account-hint">Nenhuma faixa encontrada.</p>'}`;
        if (tracks.length) hydrateAvailability(list, tracks, mySeq);
      }
    } catch {
      if (mySeq !== seq) return;
      list.innerHTML = backBarHtml(view.name || '') + '<p class="account-hint">Erro ao carregar. Tente novamente.</p>';
    }
  }

  // ─── step 1: find the song (mirrors #search-modal: Artistas → Músicas/Álbuns → Letra) ───
  function showSearch(q = '') {
    song = null; lines = []; sel = null; subView = null;
    useBtn.disabled = true;
    body.innerHTML = `
      <p class="account-hint">${esc(hint)}</p>
      <label class="search-bar">
        ${ICONS.search}
        <input type="search" placeholder="Música, artista ou trecho da letra" aria-label="Buscar música ou letra" autocomplete="off" value="${esc(q)}">
      </label>
      <div class="poll-results lyric-results" aria-live="polite"></div>
      ${allowManual ? `<button type="button" class="search-see-all lyric-manual" data-manual>Prefiro escrever o trecho</button>` : ''}`;
    const input = body.querySelector('input');
    const list = body.querySelector('.lyric-results');
    searchKeyboard(input, list); // list is rebuilt with each search screen, so listeners don't pile up

    const renderSongRows = (items, heading = '', artists = []) => {
      results = items;
      const artistsHtml = artists.length ? `
        <div class="msearch-section" style="margin-top:4px;">Artistas</div>
        <div class="msearch-artists">
          ${artists.map(a => `
            <button type="button" class="msearch-artist" data-lrc-artist="${esc(a.id)}" data-lrc-artist-name="${esc(a.name)}">
              <span class="msearch-artist-photo" data-lrc-photo="${esc(a.name)}">${esc((a.name || '?')[0])}</span>
              <span class="msearch-artist-name">${esc(a.name)}</span>
            </button>`).join('')}
        </div>` : '';
      const tracksHtml = items.length ? `
        ${heading ? `<div class="msearch-section" style="margin-top:4px;">${esc(heading)}</div>` : ''}
        ${items.map((t, i) => trackRowHtml(t, i)).join('')}` : '';
      list.innerHTML = (artistsHtml || tracksHtml) ? `${artistsHtml}${tracksHtml}` : '<p class="account-hint">Nenhuma música encontrada.</p>';
      if (artists.length) hydrateArtistPhotos(list);
      if (items.length) hydrateAvailability(list, items, seq);
    };

    const showPersonalRecs = (mySeq) => {
      subView = null;
      const local = getPersonalMusicProfile(10).tracks;
      if (local.length) renderSongRows(local, 'Recomendadas para você');
      else list.innerHTML = '';
      fetchPersonalRecommendations(10).then(({ tracks }) => {
        if (mySeq !== seq || subView || input.value.trim().length >= 2 || !list.isConnected) return;
        if (tracks.length) renderSongRows(tracks, 'Recomendadas para você');
      }).catch(() => {});
    };

    const run = (immediate = false) => {
      clearTimeout(timer);
      const term = input.value.trim();
      lastQuery = term;
      subView = null;
      const mySeq = ++seq;
      if (term.length < 2) { showPersonalRecs(mySeq); return; }
      const exec = async () => {
        list.innerHTML = '<div class="rm-loading-box" style="padding:14px;color:var(--text-2);"><span class="rm-loader-bars" aria-hidden="true"><i></i><i></i><i></i></span><span>Buscando artistas e músicas…</span></div>';
        const [itunesFound, artistsFound, lrcFound] = await Promise.all([
          searchTracks(term, 25).catch(() => []),
          searchArtists(term, 6).catch(() => []),
          lrclib({ q: term }).catch(() => [])
        ]);
        if (mySeq !== seq) return;

        // Match LRCLIB hits by normalized primary artist + title (without polluting cache prematurely)
        const lrcByKey = new Map();
        (lrcFound || []).forEach(r => {
          if (!r?.plainLyrics || r.instrumental) return;
          const k = `${norm(primaryArtistName(r.artistName))}|${norm(r.trackName)}`;
          if (!lrcByKey.has(k)) lrcByKey.set(k, r);
        });

        const merged = [];
        const seen = new Set();
        for (const t of itunesFound) {
          const k = `${norm(primaryArtistName(t.artist))}|${norm(t.title)}`;
          if (seen.has(k)) continue;
          seen.add(k);
          const lrcHit = lrcByKey.get(k);
          merged.push(lrcHit ? { ...t, _prefetchedLyrics: lrcHit.plainLyrics } : t);
        }
        for (const [k, r] of lrcByKey.entries()) {
          if (merged.length >= 28) break;
          if (seen.has(k)) continue;
          if (/karaoke|tribute|cover/i.test(`${r.artistName} ${r.albumName || ''}`)) continue;
          seen.add(k);
          merged.push({
            id: `lrc_${r.id || Math.random()}`,
            title: r.trackName || 'Sem título',
            artist: r.artistName || 'Artista',
            album: r.albumName || '',
            artwork: '',
            durationMs: (r.duration || 0) * 1000,
            _prefetchedLyrics: r.plainLyrics
          });
        }

        const ranked = boostPersonalTracks(rankTracks(merged, term), term).slice(0, 18);
        renderSongRows(ranked, ranked.length ? 'Músicas' : '', artistsFound || []);
      };
      if (immediate) exec();
      else timer = setTimeout(exec, 280);
    };
    body._rerunSearch = () => run(true);
    input.addEventListener('input', () => run(false));
    if (q) run(true);
    else showPersonalRecs(++seq);
    setTimeout(() => input.focus({ preventScroll: true }), 0);
  }

  // ─── step 2: pick the lines ───
  async function showLyrics(t) {
    song = t; sel = null; useBtn.disabled = true;
    body.innerHTML = `
      ${songHeader(t)}
      <div class="rm-loading-box" style="padding:18px;color:var(--text-2);"><span class="rm-loader-bars" aria-hidden="true"><i></i><i></i><i></i></span><span>Carregando a letra…</span></div>`;
    const text = await fetchLyrics(t);
    if (song !== t) return;
    if (!text) {
      body.innerHTML = `
        ${songHeader(t)}
        <div class="search-empty lyric-empty">
          <div class="search-empty-title">A letra desta música não está disponível</div>
          <div class="search-empty-sub">${allowManual ? `Ainda não temos a letra de “${esc(t.title)}”. Você pode escrever o trecho e a música fica vinculada ao post.` : `Ainda não temos a letra de “${esc(t.title)}” no catálogo. Tente escolher outra música.`}</div>
          ${allowManual ? `<button type="button" class="doodle-btn doodle-btn-primary" data-manual>Escrever o trecho</button>` : `<button type="button" class="doodle-btn doodle-btn-secondary" data-change>Escolher outra música</button>`}
        </div>`;
      return;
    }
    lines = text.split('\n').map(l => l.trim()).filter((l, i, a) => l || (i > 0 && a[i - 1]));
    body.innerHTML = `
      ${songHeader(t)}
      <p class="lyric-counter" aria-live="polite"></p>
      <div class="lyric-lines" role="group" aria-label="Linhas da letra">
        ${lines.map((l, i) => l
          ? `<button type="button" class="lyric-line" data-line="${i}" aria-pressed="false">${esc(l)}</button>`
          : '<span class="lyric-gap" aria-hidden="true"></span>').join('')}
      </div>
      <p class="lyric-credit">Letra: <a href="https://lrclib.net" target="_blank" rel="noopener">LRCLIB</a>, colaborativa.${allowManual ? ' Achou um erro? Ajuste o trecho depois de usar.' : ''}</p>`;
    paintSelection();
  }

  const songHeader = (t) => `
    <div class="lyric-song">
      ${t.artwork ? `<img class="poll-cover" src="${safeUrl(t.artwork)}" alt="">` : '<span class="poll-cover"></span>'}
      <span class="poll-text"><span class="poll-title">${esc(t.title)}</span><span class="poll-artist">${esc(t.artist)}</span></span>
      <button type="button" class="search-see-all" data-change>Trocar música</button>
    </div>`;

  function paintSelection() {
    const linesWrap = body.querySelector('.lyric-lines');
    const hasSel = Boolean(sel);
    linesWrap?.classList.toggle('has-selection', hasSel);
    body.querySelectorAll('.lyric-line').forEach(b => {
      const i = Number(b.dataset.line);
      const on = hasSel && i >= sel[0] && i <= sel[1];
      b.classList.toggle('selected', on);
      b.setAttribute('aria-pressed', String(on));
    });
    const count = selectedLines().length;
    const chars = excerpt().length;
    const counter = body.querySelector('.lyric-counter');
    if (counter) {
      counter.textContent = count
        ? `${count}/${EXCERPT_MAX_LINES} linhas · ${chars}/${EXCERPT_MAX_CHARS}`
        : `Toque nas linhas que quer postar (até ${EXCERPT_MAX_LINES})`;
      counter.classList.toggle('has-count', count > 0);
      counter.classList.remove('over');
    }
    useBtn.disabled = !count;
  }

  function toggleLine(i) {
    let next;
    if (!sel) next = [i, i];
    else if (i < sel[0]) next = [i, sel[1]];
    else if (i > sel[1]) next = [sel[0], i];
    else if (sel[0] === sel[1]) next = null;            // tapping the only line clears it
    else if (i === sel[0]) next = [i + 1, sel[1]];      // tapping an edge removes it
    else if (i === sel[1]) next = [sel[0], i - 1];
    else next = [sel[0], i];                            // tapping inside ends the excerpt there
    if (next) {
      // skip stanza breaks at the edges
      while (next[0] <= next[1] && !lines[next[0]]) next[0]++;
      while (next[1] >= next[0] && !lines[next[1]]) next[1]--;
      if (next[0] > next[1]) next = null;
    }
    if (next) {
      const picked = lines.slice(next[0], next[1] + 1).filter(l => l);
      const len = picked.join('\n').length;
      if (picked.length > EXCERPT_MAX_LINES || len > EXCERPT_MAX_CHARS) {
        const counter = body.querySelector('.lyric-counter');
        if (counter) {
          counter.textContent = `Um trecho pode ter até ${EXCERPT_MAX_LINES} linhas e ${EXCERPT_MAX_CHARS} caracteres.`;
          counter.classList.add('over');
        }
        return;
      }
    }
    sel = next;
    paintSelection();
  }

  const close = () => {
    document.removeEventListener('keydown', onKey);
    root.classList.remove('open');
    setTimeout(() => root.remove(), 200);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  root.addEventListener('click', (e) => {
    const t = e.target.closest('[data-lrc-artist], [data-lrc-album], [data-lrc-back], button, [data-close]');
    if (!t) return;
    if (t.hasAttribute('data-close')) close();
    else if (t.hasAttribute('data-use')) { const lyrics = excerpt(); if (lyrics) { close(); onPick({ lyrics, track: song }); } }
    else if (t.hasAttribute('data-manual')) { close(); onManual(song); }
    else if (t.hasAttribute('data-change')) showSearch(song ? `${song.artist} ${song.title}` : lastQuery);
    else if (t.dataset.lrcArtist) { e.preventDefault(); openSubView({ type: 'artist', id: t.dataset.lrcArtist, name: t.dataset.lrcArtistName, back: subView }); }
    else if (t.dataset.lrcAlbum) { e.preventDefault(); openSubView({ type: 'album', id: t.dataset.lrcAlbum, name: t.dataset.lrcAlbumName, back: subView }); }
    else if (t.hasAttribute('data-lrc-back')) {
      const prev = subView?.back || null;
      if (prev) openSubView(prev);
      else body._rerunSearch?.();
    }
    else if (t.dataset.song != null) showLyrics(results[Number(t.dataset.song)]);
    else if (t.dataset.line != null) toggleLine(Number(t.dataset.line));
  });

  if (song) showLyrics(song); else showSearch();
  growFrom(root.querySelector('.app-dialog-panel'));
  requestAnimationFrame(() => root.classList.add('open'));
}
