// Tests for Títulos (badges #1 + hard achievements + holders) and Wrapped Sem Nome precision.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || { addEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false }) };
globalThis.document = globalThis.document || {
  documentElement: { getAttribute: () => 'dark' },
  head: { appendChild() {} },
  createElement: () => ({ textContent: '', style: {} }),
  getElementById: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
};
globalThis.MutationObserver = globalThis.MutationObserver || class { observe() {} disconnect() {} };
globalThis.IntersectionObserver = globalThis.IntersectionObserver || class { observe() {} disconnect() {} };
globalThis.localStorage = globalThis.localStorage || {
  _m: {},
  getItem(k) { return this._m[k] ?? null; },
  setItem(k, v) { this._m[k] = String(v); },
  removeItem(k) { delete this._m[k]; }
};
globalThis.Audio = globalThis.Audio || class {
  constructor() { this.paused = true; this.currentTime = 0; this.duration = 0; this.src = ''; }
  addEventListener() {}
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
};

const { computeTitleStandings, CROWN_TITLES, ACHIEVEMENT_TITLES, areTitlesEnabled, setTitlesEnabled, crownBadgeHtml, profileTitlesHtml } = await import('../js/titles.js');
const { computeUserWrappedStats } = await import('../js/wrapped.js');

test('titles/badges stay hidden until Wrapped is published (areTitlesEnabled defaults to false)', () => {
  assert.equal(areTitlesEnabled(), false);
  assert.equal(crownBadgeHtml('u1'), '');
  assert.equal(profileTitlesHtml('u1', true), '');
  assert.equal(setTitlesEnabled(true), true);
  assert.equal(areTitlesEnabled(), true);
  assert.equal(setTitlesEnabled(false), true);
  assert.equal(areTitlesEnabled(), false);
});

test('CROWN_TITLES keeps exact lowercase names and includes poeta, exigente, recordista, lenda do songless', () => {
  assert.deepEqual(
    CROWN_TITLES.map(t => t.label),
    ['pessoa feed', 'pessoa like', 'nerd de critica', 'doente', 'ear dog', 'famoso']
  );
  const achLabels = ACHIEVEMENT_TITLES.map(a => a.label);
  assert.ok(!ACHIEVEMENT_TITLES.some(a => a.id === 'ach_first_post'));
  assert.ok(achLabels.includes('poeta'));
  assert.ok(achLabels.includes('exigente'));
  assert.ok(achLabels.includes('recordista'));
  assert.ok(achLabels.includes('lenda do songless'));
});

test('computeTitleStandings unlocks new hard achievements and tracks achievementHolders per badge', () => {
  const users = [
    { id: 'u1', name: 'Alice', easterEgg2016: true },
    { id: 'u2', name: 'Bob' },
    { id: 'u3', name: 'Carol' },
  ];
  const posts = [
    // Alice: 30 posts, 10 of them with lyrics -> mora no feed + poeta
    ...Array.from({ length: 30 }, (_, i) => ({
      id: `pa${i}`,
      authorId: 'u1',
      likes: ['u2'],
      ...(i < 10 ? { lyrics: `verso ${i}` } : {})
    })),
    // Bob: 1 post with 52 likes -> hit da rede + pessoa like
    { id: 'pb1', authorId: 'u2', likes: Array.from({ length: 52 }, (_, i) => `f${i}`) },
    // Carol: 1 casual post
    { id: 'pc1', authorId: 'u3', likes: [] },
  ];

  const standings = computeTitleStandings({
    users,
    posts,
    followersOf: (uid) => uid === 'u2' ? ['u1', 'u3', 'u4'] : ['u2'],
    rankingsOf: (uid) => {
      if (uid === 'u1') {
        // 50 items rated 2.0★ -> crítico pesado + exigente
        return [{ items: Array.from({ length: 50 }, (_, i) => ({ id: i, rating: 2 })) }];
      }
      return [{ items: [{ id: 1, rating: 5 }] }];
    },
    challenge30CountOf: (uid) => uid === 'u1' ? 30 : 5,
    quizStatsOf: (uid) => {
      if (uid === 'u2') {
        // 10/10 in 9.4s -> #1 doente + dedo rápido + recordista
        return {
          bestScore: 10, bestTimeMs: 9400, bestTheme: 'The Beatles', gamesPlayed: 4,
          byArtist: {
            'the beatles': { theme: 'The Beatles', bestScore: 10, bestTimeMs: 9400 },
            'the strokes': { theme: 'The Strokes', bestScore: 10, bestTimeMs: 14200 },
            'arctic monkeys': { theme: 'Arctic Monkeys', bestScore: 10, bestTimeMs: 18000 },
          },
          history: []
        };
      }
      return { bestScore: 10, bestTimeMs: 16200, bestTheme: 'The Beatles', gamesPlayed: 1, byArtist: { 'the beatles': { theme: 'The Beatles', bestScore: 10, bestTimeMs: 16200 } }, history: [] };
    },
    songlessStatsOf: (uid) => {
      if (uid === 'u1') {
        // 5 named artists with 5000 pts -> #1 ear dog + ouvido absoluto + lenda do songless
        return {
          gamesPlayed: 5, solvedCount: 25, totalPoints: 25000, bestPoints: 5000,
          byArtist: {
            a1: { theme: 'The Beatles', bestPoints: 5000, bestSolved: 5, totalRounds: 5 },
            a2: { theme: 'Radiohead', bestPoints: 5000, bestSolved: 5, totalRounds: 5 },
            a3: { theme: 'The Strokes', bestPoints: 5000, bestSolved: 5, totalRounds: 5 },
            a4: { theme: 'TV Girl', bestPoints: 5000, bestSolved: 5, totalRounds: 5 },
            a5: { theme: 'Alex G', bestPoints: 5000, bestSolved: 5, totalRounds: 5 },
          },
          history: []
        };
      }
      return { gamesPlayed: 0, solvedCount: 0, totalPoints: 0, bestPoints: 0, byArtist: {}, history: [] };
    },
  });

  assert.equal(standings.holders.crown_quiz.userId, 'u2');
  assert.equal(standings.holders.crown_quiz.timeMs, 9400);
  assert.equal(standings.holders.crown_songless.userId, 'u1');

  assert.deepEqual(standings.achievementHolders.ach_poet, ['u1']);
  assert.deepEqual(standings.achievementHolders.ach_picky, ['u1']);
  assert.deepEqual(standings.achievementHolders.ach_sl_legend, ['u1']);
  assert.deepEqual(standings.achievementHolders.ach_quiz_10s, ['u2']);
  assert.deepEqual(standings.achievementHolders.ach_2016, ['u1']);
  assert.equal(standings.byUser.get('u3').achievements.length, 0);
});

test('computeUserWrappedStats defaults to full year, pulls profile+post albums, and matches cover to most-posted artist', () => {
  const user = {
    id: 'u1', name: 'Felipe', handle: '@felipe', avatar: 'F',
    vinylWall: [{ type: 'album', album: { title: 'In Rainbows', artist: 'Radiohead', artwork: 'https://example.com/inrainbows.jpg' } }],
    songShowcase: [{ title: 'Jigsaw', artist: 'Radiohead', artwork: 'https://example.com/showcase.jpg' }],
  };
  const stats = computeUserWrappedStats({
    user,
    edition: { id: '2026', title: 'wrapped sem nome · 2026' }, // default period = 'year'
    now: new Date('2026-12-12T00:00:00Z'),
    posts: [
      // Post from previous year (2025) should be excluded by default 'year' period
      { id: 'p_old', authorId: 'u1', text: 'ano passado', likes: [], createdAtIso: '2025-05-01T15:00:00Z', song: { title: 'Old', artist: 'Old Band', artwork: 'https://example.com/old.jpg' } },
      // First 2026 post is a 1-off artist with cover (must NOT steal topArtist or topArtistArt!)
      { id: 'p0', authorId: 'u1', text: 'curti', likes: ['u2'], createdAtIso: '2026-02-10T22:00:00Z', song: { title: 'Creep', artist: 'Other Band', artwork: 'https://example.com/wrong.jpg' } },
      // Radiohead posted 3 times across 2026 -> MUST be topArtist, count 3, and use Radiohead's artwork!
      { id: 'p1', authorId: 'u1', text: 'obra prima', likes: ['u2', 'u3'], comments: [{}], createdAtIso: '2026-06-11T23:00:00Z', song: { title: 'Let Down', artist: 'Radiohead', artwork: 'https://example.com/rh.jpg', previewUrl: 'https://example.com/rh.m4a' } },
      { id: 'p2', authorId: 'u1', text: 'outro som', likes: ['u2'], comments: [], createdAtIso: '2026-09-11T21:00:00Z', song: { title: 'Nude', artist: 'Radiohead', artwork: 'https://example.com/rh2.jpg' } },
      { id: 'p3', authorId: 'u1', text: '', lyrics: 'transport motorways', lyricsSong: 'Let Down — Radiohead', lyricsArt: 'https://example.com/rh.jpg', likes: [], createdAtIso: '2026-12-11T20:00:00Z' },
    ],
    rankings: [
      { mode: 'album', subject: { title: 'OK Computer', artist: 'Radiohead', artwork: 'https://example.com/okc.jpg' }, items: [{ title: 'Let Down', rating: 5, artwork: 'https://example.com/okc.jpg' }, { title: 'Airbag', rating: 4 }] },
      { mode: 'artist', subject: { title: 'The Strokes', artwork: 'https://example.com/iti.jpg' }, items: [{ title: 'Is This It', rating: 5, artwork: 'https://example.com/iti.jpg' }] }
    ],
    challenge30: { 1: { title: 'A', artist: 'X' }, 2: { title: 'B', artist: 'Y' } },
    quizStats: { bestScore: 10, bestTimeMs: 12100, gamesPlayed: 3, byArtist: { radiohead: { theme: 'Radiohead', bestScore: 10, bestTimeMs: 12100, gamesPlayed: 3 } }, history: [] },
    songlessStats: { bestPoints: 5000, totalPoints: 9000, gamesPlayed: 2, byArtist: { radiohead: { theme: 'Radiohead', bestPoints: 5000, bestSolved: 5, totalRounds: 5, gamesPlayed: 2 } }, history: [] },
    followers: ['u2', 'u3'],
    following: ['u2'],
    otherUsers: [user, { id: 'u2', name: 'Ana', handle: '@ana', avatar: 'A' }, { id: 'u3', name: 'Leo', handle: '@leo', avatar: 'L' }],
    affinityWith: (oid) => oid === 'u2' ? ({ hasEnoughData: true, percentage: 87, sharedArtists: ['Radiohead'] }) : null,
    messagesWith: (oid) => oid === 'u3' ? [{}, {}, {}, {}, {}] : [{}],
    titlesInfo: { crowns: [{ label: 'pessoa feed' }], achievements: [{ label: 'poeta' }] }
  });

  assert.equal(stats.periodLabel, 'neste ano');
  assert.equal(stats.postsCount, 4);
  assert.equal(stats.songsPostedCount, 4);
  assert.equal(stats.lyricsPostedCount, 1);
  assert.equal(stats.topArtist, 'Radiohead');
  assert.equal(stats.topArtistCount, 3);
  assert.equal(stats.topArtistFromPosts, true);
  assert.equal(stats.topArtistArt, 'https://example.com/rh.jpg');
  assert.ok(Array.isArray(stats.favoriteCovers)
    && stats.favoriteCovers.includes('https://example.com/rh.jpg')
    && stats.favoriteCovers.includes('https://example.com/inrainbows.jpg')
    && stats.favoriteCovers.includes('https://example.com/showcase.jpg'));
  assert.equal(stats.topSong.title, 'Let Down');
  assert.equal(stats.rankingsCount, 2);
  assert.equal(stats.ratedItemsCount, 3);
  assert.deepEqual(stats.ratingHistogram, [0, 0, 0, 1, 2]);
  assert.equal(stats.topRated.rating, 5);
  assert.equal(stats.topRated.cover, 'https://example.com/okc.jpg');
  assert.ok(stats.ratedAlbumCovers.includes('https://example.com/okc.jpg'));
  assert.equal(stats.topInteraction.name, 'Leo');
  assert.equal(stats.topInteraction.messages, 5);
  assert.equal(stats.topMatch.name, 'Ana');
  assert.equal(stats.challengesTotal, 7); // 2 (30 dias) + 3 (quiz) + 2 (songless)
  assert.equal(stats.challenge30Days.length, 30);
  assert.equal(stats.challenge30Days[0], true);
  assert.equal(stats.challenge30Days[1], true);
  assert.equal(stats.challenge30Days[2], false);
  assert.equal(stats.quizBestRecord.timeSec, '12.1');
  assert.equal(stats.songlessBestRecord.points, 5000);
  assert.equal(stats.quizBestLabel, '10/10 em 12.1s');
  assert.equal(stats.songlessBestLabel, '5/5 · 5000 pts');
  assert.equal(stats.peakPeriod, 'noite no fone');
  assert.ok(stats.persona.includes('radiohead'));
  assert.equal(stats.totalAchievementsCount, ACHIEVEMENT_TITLES.length);
});
