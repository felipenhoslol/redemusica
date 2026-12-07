// Unit tests for Songless pure rules: `node --test tools/songless.test.mjs`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SONGLESS_STEPS,
  SONGLESS_RUN_LENGTH,
  calculateSonglessPoints,
  computeTrackFairness,
  evaluateGuess,
  summarizeSonglessRun,
  buildSonglessShareText,
  formatStepSec,
} from '../js/songlessCore.js';

test('default scoring gives 1000 pts up to 1s (0.5s and 1s) and drops after 1s', () => {
  assert.deepEqual(SONGLESS_STEPS, [0.5, 1, 2, 4, 8, 15]);
  assert.equal(SONGLESS_RUN_LENGTH, 5);
  assert.equal(calculateSonglessPoints({ solved: true, stepIndex: 0, graceStep: 1 }), 1000);
  assert.equal(calculateSonglessPoints({ solved: true, stepIndex: 1, graceStep: 1 }), 1000);
  const pts2s = calculateSonglessPoints({ solved: true, stepIndex: 2, graceStep: 1 });
  const pts4s = calculateSonglessPoints({ solved: true, stepIndex: 3, graceStep: 1 });
  const pts8s = calculateSonglessPoints({ solved: true, stepIndex: 4, graceStep: 1 });
  const pts15s = calculateSonglessPoints({ solved: true, stepIndex: 5, graceStep: 1 });
  assert.ok(pts2s < 1000 && pts2s > pts4s && pts4s > pts8s && pts8s > pts15s && pts15s >= 150);
  assert.equal(calculateSonglessPoints({ solved: false, stepIndex: -1, graceStep: 1 }), 0);
});

test('adaptive fairness raises grace window when most players cannot recognize a track by 1s', () => {
  const few = computeTrackFairness({ plays: 2, solves: 0, fails: 2, steps: [0, 0, 0, 0, 0, 0] });
  assert.equal(few.adapted, false);
  assert.equal(few.graceStep, 1);

  const easy = computeTrackFairness({ plays: 10, solves: 9, fails: 1, steps: [2, 4, 2, 1, 0, 0] });
  assert.equal(easy.adapted, false);
  assert.equal(easy.graceStep, 1);

  const hard = computeTrackFairness({ plays: 8, solves: 5, fails: 3, steps: [0, 0, 1, 2, 2, 0] });
  assert.equal(hard.adapted, true);
  assert.ok(hard.graceStep >= 3);
  assert.equal(calculateSonglessPoints({ solved: true, stepIndex: hard.graceStep, graceStep: hard.graceStep }), 1000);
});

test('evaluateGuess distinguishes exact song, right artist, and wrong guess', () => {
  const target = { id: '100', title: 'Last Nite (Remastered)', artist: 'The Strokes' };
  assert.equal(evaluateGuess({ id: '999', title: 'Last Nite', artist: 'The Strokes' }, target), 'correct');
  assert.equal(evaluateGuess({ id: '998', title: 'Reptilia', artist: 'The Strokes' }, target), 'artist');
  assert.equal(evaluateGuess({ id: '997', title: '505', artist: 'Arctic Monkeys' }, target), 'wrong');
});

test('summarizeSonglessRun and share text track 5-song runs cleanly with zero emojis', () => {
  const summary = summarizeSonglessRun([
    { solved: true, points: 1000, adapted: false },
    { solved: true, points: 800, adapted: false },
    { solved: false, points: 0, adapted: false },
    { solved: true, points: 1000, adapted: true },
    { solved: true, points: 600, adapted: false },
  ]);
  assert.equal(summary.solvedCount, 4);
  assert.equal(summary.totalRounds, 5);
  assert.equal(summary.totalPoints, 3400);
  assert.equal(summary.maxPoints, 5000);
  assert.equal(summary.adaptedCount, 1);
  assert.deepEqual(summary.statuses, ['hit', 'hit', 'miss', 'hit', 'hit']);

  const txt = buildSonglessShareText({
    artistLabel: 'The Strokes',
    solvedCount: summary.solvedCount,
    totalRounds: summary.totalRounds,
    totalPoints: summary.totalPoints,
    maxPoints: summary.maxPoints,
    adaptedCount: summary.adaptedCount,
    url: 'https://redemusicasemnome.vercel.app/desafio/songless',
  });
  assert.ok(txt.includes('Songless · The Strokes'));
  assert.ok(txt.includes('4/5 acertos · 3400/5000 pts'));
  assert.ok(!/[🟩🟨🟥⬜⬛🔊🔇🎧⚖️]/u.test(txt));
  assert.equal(formatStepSec(0.5), '0,5s');
});
