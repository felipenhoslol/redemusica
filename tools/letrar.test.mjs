// Unit tests for Letrar pure rules: `node --test tools/letrar.test.mjs`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LETRAR_CHALLENGE_ID,
  LETRAR_ROUNDS,
  LETRAR_MAX_ROUND_PTS,
  normalizeWord,
  tokenizeLine,
  pickLyricChallenge,
  levenshtein,
  evaluateLineGuess,
  computeLetrarRoundScore,
  summarizeLetrarRun,
  buildLetrarShareText,
} from '../js/letrarCore.js';

test('constants match Letrar spec', () => {
  assert.equal(LETRAR_CHALLENGE_ID, 'letrar_lyrics');
  assert.equal(LETRAR_ROUNDS, 5);
  assert.equal(LETRAR_MAX_ROUND_PTS, 1000);
});

test('normalizeWord and tokenizeLine handle accents, apostrophes, and punctuation', () => {
  assert.equal(normalizeWord("Don't"), 'dont');
  assert.equal(normalizeWord("I'm"), 'im');
  assert.equal(normalizeWord('Você'), 'voce');
  assert.equal(normalizeWord('Coração!'), 'coracao');
  assert.equal(normalizeWord('—'), '');

  const tokens = tokenizeLine("Don't stop, você — believing!");
  assert.deepEqual(tokens, [
    { raw: "Don't", clean: 'dont' },
    { raw: 'stop,', clean: 'stop' },
    { raw: 'você', clean: 'voce' },
    { raw: 'believing!', clean: 'believing' },
  ]);
});

test('pickLyricChallenge skips headers and filler lines, picks 3-7 word lines with context', () => {
  const lyrics = `
[Intro]
(yeah, yeah)
Oh oh oh oh
La la la

[Verse 1]
Walking down the empty street tonight
Thinking about the words you said

[Chorus]
I still remember every little thing
You left behind inside my heart
(ooh, ooh)

Chorus:
Walking down the empty street tonight
I still remember every little thing
You left behind inside my heart

Outro
La la la la
`;

  const picked = pickLyricChallenge(lyrics, { seed: 0 });
  assert.ok(picked, 'expected a valid lyric challenge');
  assert.ok(picked.words.length >= 3 && picked.words.length <= 7);
  assert.ok(picked.contextLines.length >= 1 && picked.contextLines.length <= 2);

  // Must not pick headers or filler lines
  assert.ok(!/^\[|\($|Chorus|Outro/i.test(picked.targetLine));
  assert.ok(!/^(la|oh)(\s+(la|oh))+$/i.test(picked.targetLine));
  for (const ctx of picked.contextLines) {
    assert.ok(!/^\[.*\]$|^\(.*\)$|^Chorus:|^Outro$/i.test(ctx));
  }

  // Deterministic for same seed
  const pickedAgain = pickLyricChallenge(lyrics, { seed: 0 });
  assert.deepEqual(picked, pickedAgain);

  // Returns null when no valid candidate exists
  const badLyrics = `
[Intro]
(ooh)
La la la
Oh oh oh oh
Outro
`;
  assert.equal(pickLyricChallenge(badLyrics), null);
  assert.equal(pickLyricChallenge(''), null);
});

test('pickLyricChallenge rejects repetitive phrases and lines duplicating context', () => {
  const repetitiveLyrics = `
Around the world around the world
Around the world around the world
Around the world around the world
Around the world around the world
Around the world around the world
`;
  assert.equal(pickLyricChallenge(repetitiveLyrics, { seed: 0 }), null);

  const mixedLyrics = `
Hold on tight hold on tight
Hold on tight hold on tight
Hold on tight hold on tight
We drove past the quiet harbor lights
Watching silver waves crash on the pier
Nothing felt as real as midnight air
Hold on tight hold on tight
Hold on tight hold on tight
`;
  for (let seed = 0; seed < 10; seed++) {
    const picked = pickLyricChallenge(mixedLyrics, { seed });
    assert.ok(picked, `expected varied line for seed ${seed}`);
    assert.notEqual(picked.targetLine, 'Hold on tight hold on tight');
    for (const ctx of picked.contextLines) {
      assert.notEqual(ctx.toLowerCase(), picked.targetLine.toLowerCase());
    }
  }
});

test('levenshtein computes accurate small-string edit distances', () => {
  assert.equal(levenshtein('heart', 'heart'), 0);
  assert.equal(levenshtein('heart', 'haert'), 2);
  assert.equal(levenshtein('believe', 'belive'), 1);
  assert.equal(levenshtein('remember', 'remmber'), 1);
  assert.equal(levenshtein('remember', 'remebr'), 2);
  assert.equal(levenshtein('', 'abc'), 3);
});

test('evaluateLineGuess locks partial matches, normalizes text, tolerates typos, and detects completion', () => {
  const words = tokenizeLine("Don't forget você, remembering tonight");
  // Words: 0:dont (4), 1:forget (6), 2:voce (4), 3:remembering (11), 4:tonight (7)

  // Step 1: partial match with apostrophe/case/accent variations + 1 typo on >=5-char word ("forgt" -> "forget")
  const step1 = evaluateLineGuess(words, [], 'DONT forgt voce');
  assert.deepEqual(step1.newlyRevealed, [0, 1, 2]);
  assert.deepEqual(step1.allRevealed, [0, 1, 2]);
  assert.equal(step1.complete, false);
  assert.equal(step1.remaining, 2);

  // Step 2: short word typo should NOT match, 2-typo on >=8-char word ("remembrng" -> dist 2) SHOULD match
  const step2 = evaluateLineGuess(words, new Set(step1.allRevealed), 'remembrng');
  assert.deepEqual(step2.newlyRevealed, [3]);
  assert.deepEqual(step2.allRevealed, [0, 1, 2, 3]);
  assert.equal(step2.complete, false);
  assert.equal(step2.remaining, 1);

  // Step 3: wrong guess changes nothing
  const step3 = evaluateLineGuess(words, step2.allRevealed, 'unrelated');
  assert.deepEqual(step3.newlyRevealed, []);
  assert.deepEqual(step3.allRevealed, [0, 1, 2, 3]);
  assert.equal(step3.complete, false);
  assert.equal(step3.remaining, 1);

  // Step 4: final word completes the line (with 1 typo on 7-char word "tonigt" -> "tonight")
  const step4 = evaluateLineGuess(words, step3.allRevealed, 'tonigt');
  assert.deepEqual(step4.newlyRevealed, [4]);
  assert.deepEqual(step4.allRevealed, [0, 1, 2, 3, 4]);
  assert.equal(step4.complete, true);
  assert.equal(step4.remaining, 0);

  // Short word (<5 chars) must NOT accept 1-char typo
  const shortWords = tokenizeLine('love you now');
  const shortAttempt = evaluateLineGuess(shortWords, [], 'lov yuo');
  assert.deepEqual(shortAttempt.newlyRevealed, []);
  assert.equal(shortAttempt.remaining, 3);

  // Exact match reveals all identical copies of that word in the line
  const repeatedWords = tokenizeLine('stay with me stay');
  const repAttempt = evaluateLineGuess(repeatedWords, [], 'stay');
  assert.deepEqual(repAttempt.newlyRevealed, [0, 3]);
  assert.equal(repAttempt.remaining, 2);
});

test('computeLetrarRoundScore deducts hints/wrong attempts and clamps correctly', () => {
  assert.equal(computeLetrarRoundScore({ solved: false }), 0);
  assert.equal(computeLetrarRoundScore({ solved: false, initialsHint: true, wrongAttempts: 2 }), 0);

  assert.equal(computeLetrarRoundScore({ solved: true }), 1000);
  assert.equal(computeLetrarRoundScore({ solved: true, initialsHint: true }), 850);
  assert.equal(computeLetrarRoundScore({ solved: true, songHint: true }), 750);
  assert.equal(
    computeLetrarRoundScore({
      solved: true,
      initialsHint: true,
      songHint: true,
      wordsRevealed: 1,
      wrongAttempts: 2,
    }),
    300
  );

  // Floor at 150 when solved
  assert.equal(
    computeLetrarRoundScore({
      solved: true,
      initialsHint: true,
      songHint: true,
      wordsRevealed: 4,
      wrongAttempts: 6,
    }),
    150
  );
});

test('summarizeLetrarRun and buildLetrarShareText produce accurate stats and zero emojis', () => {
  const summary = summarizeLetrarRun(
    [
      { solved: true, score: 1000 },
      { solved: true, score: 850 },
      { solved: false, score: 0 },
      { solved: true, score: 1000 },
      { solved: true, score: 500 },
    ],
    'Legião Urbana'
  );

  assert.equal(summary.artistName, 'Legião Urbana');
  assert.equal(summary.totalScore, 3350);
  assert.equal(summary.maxScore, 5000);
  assert.equal(summary.solvedCount, 4);
  assert.equal(summary.totalRounds, 5);
  assert.equal(summary.perfectCount, 2);
  assert.equal(summary.roundsSummary.length, 5);
  assert.deepEqual(
    summary.roundsSummary.map(r => r.symbol),
    ['■', '■', '□', '■', '■']
  );

  const shareText = buildLetrarShareText(summary);
  assert.ok(shareText.includes('Letrar (Legião Urbana) — 3350 pts (4/5)'));
  assert.ok(shareText.includes('■ ■ □ ■ ■'));
  assert.ok(!/\p{Extended_Pictographic}/u.test(shareText), 'share text must contain zero emojis');
});
