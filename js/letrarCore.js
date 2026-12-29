// Pure Letrar lyric-completion game rules: deterministic line picking,
// fuzzy word-level guess evaluation, scoring, run summary, and emoji-free share text.
// No DOM/app imports — directly testable in Node.

export const LETRAR_CHALLENGE_ID = 'letrar_lyrics';
export const LETRAR_ROUNDS = 5;
export const LETRAR_MAX_ROUND_PTS = 1000;

const MIN_SOLVED_PTS = 150;

const SECTION_HEADER_RE = /^(?:intro|outro|verse|verso|chorus|refr[aã]o|pre[- ]?chorus|post[- ]?chorus|bridge|ponte|hook|interlude|instrumental|solo|coda|ending|final|estribilho|part|parte|spoken|break|drop|tag)(?:\s+\d+)?\s*:?\s*$/i;

const FILLER_WORDS = new Set([
  'oh', 'ooh', 'oooh', 'ooooh',
  'ah', 'aah', 'aaah',
  'eh', 'uh', 'uhh', 'uhhuh',
  'hm', 'hmm', 'hmmm', 'mm', 'mmm', 'mmmm',
  'la', 'laa', 'na', 'naa', 'da', 'daa', 'ba', 'pa',
  'ha', 'haa', 'haha', 'hahaha',
  'hey', 'yeah', 'yea', 'yeaa', 'yeh',
  'woah', 'whoa', 'ay', 'ayy', 'ayyy', 'yo', 'yoo',
]);

/**
 * Normalize a single word for comparison:
 * lowercase, NFD accent-stripped, apostrophes/punctuation removed, alphanumeric only.
 * @param {string} s
 * @returns {string}
 */
export function normalizeWord(s) {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Split a lyric line into word objects `{ raw, clean }`, ignoring pure punctuation tokens.
 * @param {string} line
 * @returns {{ raw: string, clean: string }[]}
 */
export function tokenizeLine(line) {
  const tokens = String(line ?? '').trim().split(/\s+/);
  const words = [];
  for (const raw of tokens) {
    if (!raw) continue;
    const clean = normalizeWord(raw);
    if (!clean) continue;
    words.push({ raw, clean });
  }
  return words;
}

/**
 * Fast Levenshtein edit distance for small strings (O(min(a,b)) space).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function levenshtein(a, b) {
  let s = String(a ?? '');
  let t = String(b ?? '');
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;

  if (s.length > t.length) {
    const tmp = s;
    s = t;
    t = tmp;
  }

  const m = s.length;
  const n = t.length;
  const prev = new Array(m + 1);
  const curr = new Array(m + 1);

  for (let i = 0; i <= m; i++) prev[i] = i;

  for (let j = 1; j <= n; j++) {
    curr[0] = j;
    const tj = t.charCodeAt(j - 1);
    for (let i = 1; i <= m; i++) {
      const cost = s.charCodeAt(i - 1) === tj ? 0 : 1;
      const del = prev[i] + 1;
      const ins = curr[i - 1] + 1;
      const sub = prev[i - 1] + cost;
      curr[i] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
    }
    for (let i = 0; i <= m; i++) prev[i] = curr[i];
  }

  return prev[m];
}

/**
 * Determine whether a lyric line is a section header or parenthetical/ad-lib-only line.
 * @param {string} line
 * @returns {boolean}
 */
function isNonLyricLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^\[[^\]]*\]$/.test(trimmed)) return true;
  if (/^\([^)]*\)$/.test(trimmed)) return true;
  if (SECTION_HEADER_RE.test(trimmed)) return true;
  return false;
}

/**
 * Convert a numeric or string seed into a deterministic non-negative integer.
 * @param {number|string} seed
 * @returns {number}
 */
function normalizeSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return Math.abs(Math.trunc(seed));
  }
  const str = String(seed ?? '');
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function wordOverlapRatio(targetWords, otherWords) {
  if (!targetWords.length || !otherWords.length) return 0;
  const otherSet = new Set(otherWords.map(w => w.clean));
  let shared = 0;
  for (const w of targetWords) {
    if (otherSet.has(w.clean)) shared++;
  }
  return shared / targetWords.length;
}

/**
 * Parse plain lyrics and deterministically pick a recognizable, non-repetitive
 * 3–7 word target line with 1–2 preceding context lines.
 * @param {string} plainLyrics
 * @param {{ seed?: number|string }} [options]
 * @returns {{ contextLines: string[], targetLine: string, words: { raw: string, clean: string }[] } | null}
 */
export function pickLyricChallenge(plainLyrics, { seed = 0 } = {}) {
  if (typeof plainLyrics !== 'string' || !plainLyrics.trim()) return null;

  const rawLines = plainLyrics.split(/\r?\n/);
  const lines = [];
  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed || isNonLyricLine(trimmed)) continue;
    lines.push(trimmed);
  }

  if (lines.length < 2) return null;

  const tokenized = lines.map(tokenizeLine);
  const normalizedLines = tokenized.map(words => words.map(w => w.clean).join(' '));

  const lineFreq = new Map();
  for (const norm of normalizedLines) {
    if (!norm) continue;
    lineFreq.set(norm, (lineFreq.get(norm) || 0) + 1);
  }

  const total = lines.length;
  const candidates = [];

  for (let i = 1; i < total; i++) {
    const words = tokenized[i];
    if (words.length < 3 || words.length > 7) continue;

    // Require at least 2 substantive words (length >= 3)
    const longWords = words.filter(w => w.clean.length >= 3);
    if (longWords.length < 2) continue;

    // Reject lines composed of repeated words or mostly filler/vocalizations
    const uniqueWords = new Set(words.map(w => w.clean));
    if (uniqueWords.size < 3) continue;
    const uniqueRatio = uniqueWords.size / words.length;
    if (uniqueRatio < 0.7) continue;
    const nonFillerCount = words.filter(w => !FILLER_WORDS.has(w.clean)).length;
    if (nonFillerCount < 2) continue;

    const norm = normalizedLines[i];
    const prev1 = normalizedLines[i - 1];
    const prev2 = i >= 2 ? normalizedLines[i - 2] : '';

    // Hard-reject when target line repeats or nearly duplicates its own context
    if (prev1 === norm || (i >= 2 && prev2 === norm)) continue;
    if (wordOverlapRatio(words, tokenized[i - 1]) >= 0.7) continue;
    if (i >= 2 && wordOverlapRatio(words, tokenized[i - 2]) >= 0.7) continue;

    const freq = lineFreq.get(norm) || 1;
    const hasTwoContext = i >= 2;
    const posRatio = i / Math.max(1, total - 1);

    let score = 0;
    if (hasTwoContext) score += 20;

    // Modest nod for memorable lines (2–3x), penalize endlessly looped refrains (4+x)
    if (freq === 2) score += 10;
    else if (freq === 3) score += 6;
    else if (freq >= 4) score -= 12;

    // Penalize repetitive context lines right above the target
    if (hasTwoContext) {
      if (prev2 === prev1) score -= 35;
      else if (wordOverlapRatio(tokenized[i - 2], tokenized[i - 1]) >= 0.8) score -= 22;
    }

    // Prefer mid-song lines (around 20%–80% of the lyrics)
    const distFromCenter = Math.abs(posRatio - 0.45);
    score += Math.max(0, 20 * (1 - distFromCenter * 1.5));

    // Sweet spot of 4–6 words
    if (words.length >= 4 && words.length <= 6) score += 8;

    // Reward lexical variety
    score += 18 * uniqueRatio;

    candidates.push({ index: i, score, words });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => (b.score - a.score) || (a.index - b.index));

  const poolSize = Math.min(candidates.length, 8);
  const topPool = candidates.slice(0, poolSize);
  const chosen = topPool[normalizeSeed(seed) % topPool.length];

  const contextLines = chosen.index >= 2
    ? [lines[chosen.index - 2], lines[chosen.index - 1]]
    : [lines[chosen.index - 1]];

  return {
    contextLines,
    targetLine: lines[chosen.index],
    words: chosen.words,
  };
}

/**
 * Evaluate a user's guess against target line words, locking partial matches
 * and tolerating small typos on longer words.
 * @param {{ raw: string, clean: string }[]} words
 * @param {number[] | Set<number>} revealedIndices
 * @param {string} guessText
 * @returns {{ newlyRevealed: number[], allRevealed: number[], complete: boolean, remaining: number }}
 */
export function evaluateLineGuess(words, revealedIndices, guessText) {
  const list = Array.isArray(words) ? words : [];
  const revealed = new Set();

  if (revealedIndices) {
    for (const idx of revealedIndices) {
      const n = Number(idx);
      if (Number.isInteger(n) && n >= 0 && n < list.length) {
        revealed.add(n);
      }
    }
  }

  const guessTokens = String(guessText ?? '')
    .trim()
    .split(/\s+/)
    .map(normalizeWord)
    .filter(Boolean);

  const newlyRevealedSet = new Set();

  for (const g of guessTokens) {
    // 1. Exact match: reveal all identical unrevealed copies in the line
    let matchedExact = false;
    for (let i = 0; i < list.length; i++) {
      if (revealed.has(i)) continue;
      if (list[i].clean === g) {
        revealed.add(i);
        newlyRevealedSet.add(i);
        matchedExact = true;
      }
    }
    if (matchedExact) continue;

    // 2. Fuzzy match: tolerance of 1 for >=5-char words, 2 for >=8-char words
    let bestIdx = -1;
    let bestDist = Infinity;

    for (let i = 0; i < list.length; i++) {
      if (revealed.has(i)) continue;
      const target = list[i].clean;
      const maxDist = target.length >= 8 ? 2 : (target.length >= 5 ? 1 : 0);
      if (maxDist === 0) continue;

      const dist = levenshtein(g, target);
      if (dist <= maxDist && dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }

    if (bestIdx !== -1) {
      revealed.add(bestIdx);
      newlyRevealedSet.add(bestIdx);
    }
  }

  const newlyRevealed = Array.from(newlyRevealedSet).sort((a, b) => a - b);
  const allRevealed = Array.from(revealed).sort((a, b) => a - b);
  const remaining = Math.max(0, list.length - allRevealed.length);
  const complete = list.length > 0 && remaining === 0;

  return { newlyRevealed, allRevealed, complete, remaining };
}

/**
 * Compute score for a single Letrar round.
 * Returns 0 when unsolved; starts at 1000 and deducts hints/reveals/wrong attempts,
 * clamped to a minimum of 150 when solved.
 * @param {{ solved: boolean, initialsHint?: boolean, songHint?: boolean, wordsRevealed?: number, wrongAttempts?: number }} [params]
 * @returns {number}
 */
export function computeLetrarRoundScore({
  solved = false,
  initialsHint = false,
  songHint = false,
  wordsRevealed = 0,
  wrongAttempts = 0,
} = {}) {
  if (!solved) return 0;

  const revealedCount = Math.max(0, Number(wordsRevealed) || 0);
  const wrongCount = Math.max(0, Number(wrongAttempts) || 0);

  let score = LETRAR_MAX_ROUND_PTS;
  if (initialsHint) score -= 150;
  if (songHint) score -= 250;
  score -= 200 * revealedCount;
  score -= 50 * wrongCount;

  return Math.max(MIN_SOLVED_PTS, score);
}

/**
 * Summarize a completed Letrar run.
 * @param {Array<{ solved?: boolean, score?: number, points?: number, trackTitle?: string }>} rounds
 * @param {string} [artistName]
 * @returns {{ artistName: string, totalScore: number, maxScore: number, solvedCount: number, totalRounds: number, perfectCount: number, roundsSummary: Array<{ solved: boolean, score: number, perfect: boolean, symbol: string }> }}
 */
export function summarizeLetrarRun(rounds = [], artistName = '') {
  const list = Array.isArray(rounds) ? rounds : [];
  const cleanArtist = String(artistName ?? '').trim();

  let totalScore = 0;
  let solvedCount = 0;
  let perfectCount = 0;

  const roundsSummary = list.map((round) => {
    const solved = Boolean(round?.solved);
    const rawScore = Number(round?.score ?? round?.points ?? 0);
    const score = solved && Number.isFinite(rawScore) ? Math.max(0, rawScore) : 0;
    const perfect = solved && score >= LETRAR_MAX_ROUND_PTS;

    if (solved) solvedCount += 1;
    if (perfect) perfectCount += 1;
    totalScore += score;

    return {
      solved,
      score,
      perfect,
      symbol: solved ? '■' : '□',
    };
  });

  return {
    artistName: cleanArtist,
    totalScore,
    maxScore: list.length * LETRAR_MAX_ROUND_PTS,
    solvedCount,
    totalRounds: list.length,
    perfectCount,
    roundsSummary,
  };
}

/**
 * Build a clean, emoji-free PT-BR share string for a completed Letrar run.
 * @param {{ artistName?: string, totalScore: number, solvedCount: number, totalRounds: number, roundsSummary?: Array<{ solved: boolean, symbol?: string }>, url?: string }} summary
 * @returns {string}
 */
export function buildLetrarShareText(summary = {}) {
  const artist = String(summary.artistName ?? '').trim();
  const totalScore = Number(summary.totalScore) || 0;
  const solvedCount = Number(summary.solvedCount) || 0;
  const totalRounds = Number(summary.totalRounds) || 0;

  const header = artist
    ? `Letrar (${artist}) — ${totalScore} pts (${solvedCount}/${totalRounds})`
    : `Letrar — ${totalScore} pts (${solvedCount}/${totalRounds})`;

  const lines = [header];

  if (Array.isArray(summary.roundsSummary) && summary.roundsSummary.length > 0) {
    const grid = summary.roundsSummary
      .map(r => (r?.solved ? '■' : '□'))
      .join(' ');
    lines.push(grid);
  } else if (totalRounds > 0) {
    const hits = Math.max(0, Math.min(totalRounds, solvedCount));
    const grid = Array.from({ length: totalRounds }, (_, i) => (i < hits ? '■' : '□')).join(' ');
    lines.push(grid);
  }

  if (summary.url) {
    lines.push(String(summary.url));
  }

  return lines.join('\n');
}
