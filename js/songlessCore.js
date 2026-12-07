// Pure Songless game rules: 5-song run, 0.1s → 1s → 2s → 4s → 8s → 15s progression,
// community-adaptive fair scoring, guess matching, and clean emoji-free share summaries.
// No DOM/app imports — directly testable in Node.

export const SONGLESS_STEPS = [0.1, 1, 2, 4, 8, 15];
export const SONGLESS_MAX_TRIES = SONGLESS_STEPS.length; // 6
export const SONGLESS_RUN_LENGTH = 5; // 5 songs per run
export const SONGLESS_MAX_POINTS = 1000;
export const DEFAULT_GRACE_STEP = 1; // up to 1.0s = full points (0.1s and 1s); above 1s loses points
export const MIN_PLAYS_FOR_ADAPT = 3;

export function formatStepSec(sec) {
  const n = Number(sec) || 0;
  return n < 1 ? `${n.toFixed(1).replace('.', ',')}s` : `${n}s`;
}

export function normalizeSonglessText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .replace(/\b(remaster(?:ed)?|live|ao vivo|version|edit|radio|bonus|deluxe|acoustic|acustico|mono|stereo|feat\.?|ft\.?)\b.*$/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function primaryArtist(artist) {
  return normalizeSonglessText(
    String(artist || '').split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\bx\b|\bwith\b)\s*/i)[0]
  );
}

export function buildTrackKey(artist, title) {
  const a = primaryArtist(artist) || normalizeSonglessText(artist);
  const t = normalizeSonglessText(title);
  return `${a}|${t}`.slice(0, 240);
}

/**
 * Normalize raw stats row (from Supabase or localStorage) into a consistent shape.
 */
export function normalizeTrackStats(raw) {
  if (!raw || typeof raw !== 'object') {
    return { plays: 0, solves: 0, fails: 0, steps: [0, 0, 0, 0, 0, 0] };
  }
  const steps = Array.isArray(raw.steps)
    ? SONGLESS_STEPS.map((_, i) => Math.max(0, Number(raw.steps[i]) || 0))
    : SONGLESS_STEPS.map((_, i) => Math.max(0, Number(raw[`step_${i}`]) || 0));
  const solves = Math.max(0, Number(raw.solves) || steps.reduce((a, b) => a + b, 0));
  const fails = Math.max(0, Number(raw.fails) || 0);
  const plays = Math.max(solves + fails, Number(raw.plays) || 0);
  return { plays, solves, fails, steps };
}

/**
 * Community-adaptive fairness:
 * Normally, guessing at 0.1s or 1s awards full points (1000 pts), and going past 1s loses points.
 * If enough players (>= MIN_PLAYS_FOR_ADAPT) have played this track and the vast majority couldn't
 * identify it within 1s (e.g. quiet/ambient/hard intro), automatically raise the no-loss threshold
 * (graceStep) to 2s, 4s, or 8s so scoring stays fair.
 */
export function computeTrackFairness(rawStats) {
  const st = normalizeTrackStats(rawStats);
  if (st.plays < MIN_PLAYS_FOR_ADAPT) {
    return {
      graceStep: DEFAULT_GRACE_STEP,
      graceSec: SONGLESS_STEPS[DEFAULT_GRACE_STEP],
      adapted: false,
      plays: st.plays,
      reason: ''
    };
  }

  const earlySolves = st.steps[0] + st.steps[1];
  const earlyRate = earlySolves / st.plays;
  const failRate = st.fails / st.plays;

  let weightedSum = st.fails * SONGLESS_MAX_TRIES;
  for (let i = 0; i < SONGLESS_MAX_TRIES; i++) {
    weightedSum += st.steps[i] * i;
  }
  const avgStep = weightedSum / st.plays;

  let graceStep = DEFAULT_GRACE_STEP;
  if (earlyRate < 0.25) {
    if (avgStep >= 4.6 || failRate >= 0.65) graceStep = 4;       // 8s
    else if (avgStep >= 3.5 || failRate >= 0.45) graceStep = 3;  // 4s
    else if (avgStep >= 2.4) graceStep = 2;                      // 2s
  }

  const adapted = graceStep > DEFAULT_GRACE_STEP;
  const graceSec = SONGLESS_STEPS[graceStep];
  return {
    graceStep,
    graceSec,
    adapted,
    plays: st.plays,
    reason: adapted ? `Intro difícil · sem perda até ${formatStepSec(graceSec)}` : ''
  };
}

/**
 * Points awarded for solving a single song at `stepIndex` (0..5), or 0 if not solved.
 * Any solve at or below `graceStep` awards full 1000 points; each step beyond `graceStep`
 * loses points proportionally down to a floor of 150 points at 15s.
 */
export function calculateSonglessPoints({ solved, stepIndex, graceStep = DEFAULT_GRACE_STEP }) {
  if (!solved) return 0;
  const idx = Math.max(0, Math.min(SONGLESS_MAX_TRIES - 1, Math.round(Number(stepIndex) || 0)));
  const grace = Math.max(DEFAULT_GRACE_STEP, Math.min(SONGLESS_MAX_TRIES - 2, Math.round(Number(graceStep) || DEFAULT_GRACE_STEP)));
  if (idx <= grace) return SONGLESS_MAX_POINTS;

  const remainingSteps = (SONGLESS_MAX_TRIES - 1) - grace;
  const over = idx - grace;
  const raw = SONGLESS_MAX_POINTS - (over / remainingSteps) * 850;
  return Math.max(150, Math.min(SONGLESS_MAX_POINTS, Math.round(raw / 50) * 50));
}

/**
 * Evaluate a user's guessed track against the target track.
 * Returns 'correct' | 'artist' | 'wrong'.
 */
export function evaluateGuess(guess, target) {
  if (!guess || !target) return 'wrong';
  if (guess.id && target.id && String(guess.id) === String(target.id)) return 'correct';

  const gTitle = normalizeSonglessText(guess.title);
  const tTitle = normalizeSonglessText(target.title);
  const gArtist = primaryArtist(guess.artist);
  const tArtist = primaryArtist(target.artist);

  const sameArtist = Boolean(gArtist && tArtist && (gArtist === tArtist || gArtist.includes(tArtist) || tArtist.includes(gArtist)));
  const sameTitle = Boolean(gTitle && tTitle && gTitle === tTitle);

  if (sameTitle && sameArtist) return 'correct';
  if (sameTitle && gTitle.length >= 4 && (!gArtist || !tArtist)) return 'correct';
  if (sameArtist) return 'artist';
  return 'wrong';
}

/**
 * Aggregate a completed 5-song Songless run.
 */
export function summarizeSonglessRun(roundResults = []) {
  const list = Array.isArray(roundResults) ? roundResults : [];
  const totalRounds = list.length || SONGLESS_RUN_LENGTH;
  const solvedCount = list.filter(r => r?.solved).length;
  const totalPoints = list.reduce((sum, r) => sum + (Number(r?.points) || 0), 0);
  const maxPoints = totalRounds * SONGLESS_MAX_POINTS;
  const adaptedCount = list.filter(r => r?.adapted).length;
  const statuses = list.map(r => (r?.solved ? 'hit' : 'miss'));
  return { solvedCount, totalRounds, totalPoints, maxPoints, adaptedCount, statuses };
}

/**
 * Clean, emoji-free share text for a completed Songless run (only shared at the end).
 */
export function buildSonglessShareText({ artistLabel, solvedCount, totalRounds = SONGLESS_RUN_LENGTH, totalPoints, maxPoints, adaptedCount = 0, url }) {
  const header = artistLabel ? `Songless · ${artistLabel}` : 'Songless · Modo Livre';
  const max = maxPoints || (totalRounds * SONGLESS_MAX_POINTS);
  const metrics = `${solvedCount}/${totalRounds} acertos · ${totalPoints}/${max} pts`;
  const lines = [header, metrics];
  if (adaptedCount > 0) lines.push('Pontuação adaptada aplicada em faixas difíceis');
  if (url) lines.push(url);
  return lines.join('\n');
}
