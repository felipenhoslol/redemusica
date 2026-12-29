// Lyric picker for the composer: find the song, load its lyrics from LRCLIB (free, no key, crowdsourced),
// tap the lines to quote. Posts carry only a short excerpt (max 4 lines / 280 characters).
import { esc, safeUrl, searchKeyboard } from './dom.js';
import { growFrom } from './motion.js';
import { ICONS } from './icons.js';
import { searchTracks } from './api.js';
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
  .split(/\s*(?:feat\.?|ft\.?|&|,|;|\bx\b)\s*/i)[0]
  .trim() || String(artist || '').trim();

async function lrclib(params) {
  try {
    const res = await fetch(`https://lrclib.net/api/search?${new URLSearchParams(params)}`);
    return res.ok ? await res.json() : [];
  } catch { return []; }
}

/** Plain lyrics of a track, or '' when LRCLIB doesn't have them. */
export async function fetchLyrics(track) {
  const key = `${norm(track.artist)}|${norm(track.title)}`;
  if (cache.has(key)) return cache.get(key);
  if (track._prefetchedLyrics) {
    cache.set(key, track._prefetchedLyrics);
    return track._prefetchedLyrics;
  }

  const cTitle = cleanTrackTitle(track.title);
  const cArtist = primaryArtistName(track.artist);
  const normArtist = norm(cArtist);
  const normTitle = norm(cTitle);
  const seconds = (track.durationMs || 0) / 1000;

  let list = await lrclib({ track_name: cTitle, artist_name: cArtist });
  if (!list.some(r => r.plainLyrics && !r.instrumental)) {
    const extra = await lrclib({ q: `${cTitle} ${cArtist}` });
    list = [...list, ...extra];
  }
  if (!list.some(r => r.plainLyrics && !r.instrumental) && cTitle !== track.title) {
    const extra2 = await lrclib({ q: `${track.title} ${track.artist}` });
    list = [...list, ...extra2];
  }

  const scored = list
    .filter(r => r.plainLyrics && !r.instrumental)
    .map(r => {
      const rArtist = norm(primaryArtistName(r.artistName));
      const rTitle = norm(r.trackName);
      let score = 0;
      if (rArtist === normArtist) score += 4;
      else if (rArtist && normArtist && (rArtist.includes(normArtist) || normArtist.includes(rArtist))) score += 2;
      if (rTitle === normTitle) score += 4;
      else if (rTitle && normTitle && (rTitle.includes(normTitle) || normTitle.includes(rTitle))) score += 1.5;
      if (seconds && Math.abs((r.duration || 0) - seconds) < 4) score += 2;
      if (r.syncedLyrics) score += 0.5;
      if (/karaoke|tribute|cover|instrumental/i.test(`${r.artistName} ${r.albumName || ''}`)) score -= 5;
      return { r, score };
    })
    .sort((a, b) => b.score - a.score);

  const lyrics = scored[0]?.score >= 3 ? scored[0].r.plainLyrics : '';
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

  // ─── step 1: find the song ───
  function showSearch(q = '') {
    song = null; lines = []; sel = null;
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

    const renderSongRows = (items, heading = '') => {
      results = items;
      list.innerHTML = items.length ? `
        ${heading ? `<div class="msearch-section" style="margin-top:4px;">${esc(heading)}</div>` : ''}
        ${items.map((t, i) => `
          <button type="button" class="poll-row poll-row-add" data-song="${i}" aria-label="Ver a letra de ${esc(t.title)}, ${esc(t.artist)}">
            ${t.artwork ? `<img class="poll-cover" src="${safeUrl(t.artwork)}" alt="">` : `<span class="poll-cover" style="display:grid;place-items:center;color:var(--accent);">${ICONS.music}</span>`}
            <span class="poll-text"><span class="poll-title">${esc(t.title)}</span><span class="poll-artist">${esc(t.artist)}</span></span>
            <span class="poll-add-icon" aria-hidden="true">${ICONS.chevronRight}</span>
          </button>`).join('')}` : '';
    };

    const showPersonalRecs = (mySeq) => {
      const local = getPersonalMusicProfile(10).tracks;
      if (local.length) renderSongRows(local, 'Recomendadas para você');
      else list.innerHTML = '';
      fetchPersonalRecommendations(10).then(({ tracks }) => {
        if (mySeq !== seq || input.value.trim().length >= 2 || !list.isConnected) return;
        if (tracks.length) renderSongRows(tracks, 'Recomendadas para você');
      }).catch(() => {});
    };

    const run = () => {
      clearTimeout(timer);
      const term = input.value.trim();
      const mySeq = ++seq;
      if (term.length < 2) { showPersonalRecs(mySeq); return; }
      timer = setTimeout(async () => {
        list.innerHTML = '<div class="rm-loading-box" style="padding:14px;color:var(--text-2);"><span class="rm-loader-bars" aria-hidden="true"><i></i><i></i><i></i></span><span>Buscando músicas e letras…</span></div>';
        const [itunesFound, lrcFound] = await Promise.all([
          searchTracks(term, 25).catch(() => []),
          lrclib({ q: term }).catch(() => [])
        ]);
        if (mySeq !== seq) return;

        // Pre-cache lyrics from LRCLIB hits and attach them to matching iTunes tracks, plus keep unique LRCLIB hits
        const lrcByKey = new Map();
        (lrcFound || []).forEach(r => {
          if (!r?.plainLyrics || r.instrumental) return;
          const k = `${norm(primaryArtistName(r.artistName))}|${norm(r.trackName)}`;
          if (!lrcByKey.has(k)) lrcByKey.set(k, r);
          const fullKey = `${norm(r.artistName)}|${norm(r.trackName)}`;
          if (!cache.has(fullKey)) cache.set(fullKey, r.plainLyrics);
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
        // Add LRCLIB hits not returned by iTunes (e.g., searching by lyric line or niche tracks)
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

        // Apply the exact same search relevance engine as the main Search tab + personal listening boost
        const ranked = boostPersonalTracks(rankTracks(merged, term), term).slice(0, 18);
        if (!ranked.length) {
          results = [];
          list.innerHTML = '<p class="account-hint">Nenhuma música encontrada.</p>';
          return;
        }
        renderSongRows(ranked);
      }, 280);
    };
    input.addEventListener('input', run);
    if (q) run();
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
          <div class="search-empty-title">Não encontramos essa letra</div>
          <div class="search-empty-sub">${allowManual ? `O LRCLIB ainda não tem “${esc(t.title)}”. Você pode escrever o trecho e a música fica vinculada ao post.` : `O LRCLIB ainda não tem a letra de “${esc(t.title)}”. Tente outra música.`}</div>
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
    const t = e.target.closest('button, [data-close]');
    if (!t) return;
    if (t.hasAttribute('data-close')) close();
    else if (t.hasAttribute('data-use')) { const lyrics = excerpt(); if (lyrics) { close(); onPick({ lyrics, track: song }); } }
    else if (t.hasAttribute('data-manual')) { close(); onManual(song); }
    else if (t.hasAttribute('data-change')) showSearch(song ? `${song.artist} ${song.title}` : '');
    else if (t.dataset.song != null) showLyrics(results[Number(t.dataset.song)]);
    else if (t.dataset.line != null) toggleLine(Number(t.dataset.line));
  });

  if (song) showLyrics(song); else showSearch();
  growFrom(root.querySelector('.app-dialog-panel'));
  requestAnimationFrame(() => root.classList.add('open'));
}
