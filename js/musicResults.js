// Cleans iTunes results before they reach the screen: no repeated songs, no unrelated artists,
// albums apart from singles/EPs. Pure functions (tested in tools/search.test.mjs).

/** Lowercase, no accents, single spaces: how two names are compared. */
export const normalize = (text) => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

const keyOf = (item) => `${normalize(item.title)}|${normalize(item.artist)}`;
const dedupe = (items, key) => {
  const seen = new Set();
  return items.filter(item => !seen.has(key(item)) && seen.add(key(item)));
};

/** iTunes lists the same song several times (singles, compilations): keep the first. */
export const dedupeTracks = (tracks) => dedupe(tracks, keyOf);

const JUNK_WORDS = /\b(karaoke|tribute|originally performed by|made famous by|in the style of|ringtone|8-?bit|lullaby|piano version|instrumental version|music box|backing track|cover band|sped up|slowed)\b/i;

const squash = (text) => normalize(text).replace(/[^\p{L}\p{N}]/gu, '');
const stripParens = (text) => normalize(String(text || '').replace(/\([^()]*\)|\[[^[\]]*\]|- (remaster|live|deluxe|radio edit|single|mono|stereo|acoustic|explicit|clean).*$/gi, ''));

function isJunkMatch(text, query) {
  const m = String(text || '').match(JUNK_WORDS);
  if (!m) return false;
  // Don't penalize if the user explicitly searched for that modifier (e.g. "slowed", "instrumental")
  return !normalize(query).includes(normalize(m[0]));
}

/** iTunes "artist" search returns loosely related artists: keep and rank those whose name matches the query. */
export function relevantArtists(artists, query) {
  const q = normalize(query);
  const qSq = squash(q);
  const words = q.split(' ').filter(Boolean);
  const matches = (name) => words.every(w => name.includes(w)) || (name && q.includes(name))
    || (qSq.length > 1 && squash(name).includes(qSq));
  const found = artists.filter(a => matches(normalize(a.name)));
  const pool = dedupe(found.length ? found : artists.slice(0, 1), a => normalize(a.name));
  if (pool.length <= 1) return pool;

  const score = (a, idx) => {
    const n = normalize(a.name);
    const nSq = squash(n);
    let s = 0;
    if (n === q || (qSq && nSq === qSq)) s += 140;
    else if (n.startsWith(q) || (qSq && nSq.startsWith(qSq))) s += 85;
    else if (words.every(w => n.includes(w))) s += 55;
    else if (n && q.includes(n)) s += 35;
    if (isJunkMatch(a.name, query)) s -= 90;
    // Slight preference for shorter exact-ish names and iTunes's own popularity order
    s -= Math.min(20, Math.max(0, n.length - q.length) * 0.4);
    s -= idx * 0.5;
    return s;
  };
  return pool
    .map((a, idx) => ({ a, s: score(a, idx) }))
    .sort((x, y) => y.s - x.s)
    .map(x => x.a);
}

/** Rank iTunes tracks by real relevance to the query (exact title/artist first, penalizing karaoke/tribute noise). */
export function rankTracks(tracks, query) {
  const q = normalize(query);
  if (!q || tracks.length <= 1) return tracks;
  const qSq = squash(q);
  const words = q.split(' ').filter(w => w.length > 0);

  const score = (t, idx) => {
    const title = normalize(t.title);
    const baseTitle = stripParens(t.title);
    const artist = normalize(t.artist);
    const album = normalize(t.album);
    const combined = `${title} ${artist}`;
    const combinedRev = `${artist} ${title}`;
    let s = 0;

    if (baseTitle === q || title === q) s += 130;
    else if (combined === q || combinedRev === q || `${baseTitle} ${artist}` === q || `${artist} ${baseTitle}` === q) s += 145;
    else if (baseTitle.startsWith(q) || title.startsWith(q)) s += 82;
    else if (qSq.length > 2 && (squash(baseTitle) === qSq || squash(combined).includes(qSq))) s += 78;

    if (artist === q || (qSq.length > 1 && squash(artist) === qSq)) s += 62;
    else if (artist.startsWith(q)) s += 36;

    if (words.length > 0) {
      let matched = 0;
      let titleHits = 0;
      let artistHits = 0;
      for (const w of words) {
        const inTitle = title.includes(w);
        const inArtist = artist.includes(w);
        if (inTitle || inArtist || album.includes(w)) matched++;
        if (inTitle) titleHits++;
        if (inArtist) artistHits++;
      }
      const ratio = matched / words.length;
      s += ratio * 65;
      if (matched === words.length) s += 35;
      // Bonus when query spans both title and artist (e.g. "harvey alex g")
      if (titleHits > 0 && artistHits > 0) s += 30;
    }

    if (isJunkMatch(t.title, query) || isJunkMatch(t.artist, query) || isJunkMatch(t.album, query)) {
      s -= 95;
    }

    // Small popularity tie-breaker from iTunes's original order
    s -= idx * 0.6;
    return s;
  };

  const scored = tracks.map((t, idx) => {
    const title = normalize(t.title);
    const baseTitle = stripParens(t.title);
    const artist = normalize(t.artist);
    const album = normalize(t.album);
    let hits = 0;
    for (const w of words) {
      if (title.includes(w) || artist.includes(w) || album.includes(w)) hits++;
    }
    return { t, s: score(t, idx), hits };
  });
  const hasRealHits = scored.some(x => x.hits > 0);
  const filtered = hasRealHits ? scored.filter(x => x.hits > 0) : scored;
  return filtered.sort((a, b) => b.s - a.s).map(x => x.t);
}

/** Rank iTunes albums by real relevance to the query (exact album/artist first, dropping unrelated noise). */
export function rankAlbums(albums, query) {
  const q = normalize(query);
  if (!q || albums.length <= 1) return albums;
  const qSq = squash(q);
  const words = q.split(' ').filter(w => w.length > 0);

  const score = (al, idx) => {
    const title = normalize(al.title);
    const baseTitle = stripParens(al.title);
    const artist = normalize(al.artist);
    let s = 0;

    if (baseTitle === q || title === q) s += 130;
    else if (`${baseTitle} ${artist}` === q || `${artist} ${baseTitle}` === q) s += 155;
    else if (baseTitle.startsWith(q) || title.startsWith(q)) s += 80;
    else if (qSq.length > 2 && squash(baseTitle) === qSq) s += 75;

    if (artist === q || (qSq.length > 1 && squash(artist) === qSq)) s += 55;

    if (words.length > 0) {
      let matched = 0;
      let titleHits = 0;
      let artistHits = 0;
      for (const w of words) {
        const inTitle = title.includes(w);
        const inArtist = artist.includes(w);
        if (inTitle || inArtist) matched++;
        if (inTitle) titleHits++;
        if (inArtist) artistHits++;
      }
      s += (matched / words.length) * 65;
      if (matched === words.length) s += 45;
      if (titleHits > 0 && artistHits > 0) s += 35;
    }

    if (al.kind === 'album') s += 8;
    if (isJunkMatch(al.title, query) || isJunkMatch(al.artist, query)) s -= 95;
    s -= idx * 0.4;
    return s;
  };

  const scored = albums.map((al, idx) => {
    const title = normalize(al.title);
    const artist = normalize(al.artist);
    let hits = 0;
    for (const w of words) {
      if (title.includes(w) || artist.includes(w)) hits++;
    }
    return { al, s: score(al, idx), hits };
  });
  const hasRealHits = scored.some(x => x.hits > 0);
  const filtered = hasRealHits ? scored.filter(x => x.hits > 0) : scored;
  return filtered.sort((a, b) => b.s - a.s).map(x => x.al);
}

/** iTunes marks singles and EPs only in the title: "Name - Single", "Name - EP". */
export function albumKind(rawTitle) {
  const m = String(rawTitle || '').match(/ - (single|ep)$/i);
  return m ? m[1].toLowerCase() : 'album';
}

export const cleanAlbumTitle = (rawTitle) => String(rawTitle || '').replace(/ - (single|ep)$/i, '');

/** Albums first and singles/EPs apart, each without repeats. Pass { sortByYear: false } to preserve relevance order. */
export function organizeAlbums(albums, { sortByYear = true } = {}) {
  const byYear = (a, b) => (Number(b.year) || 0) - (Number(a.year) || 0);
  const full = dedupe(albums.filter(a => a.kind === 'album'), keyOf);
  const eps = dedupe(albums.filter(a => a.kind !== 'album'), keyOf);
  return {
    albums: sortByYear ? full.sort(byYear) : full,
    singles: sortByYear ? eps.sort(byYear) : eps
  };
}
