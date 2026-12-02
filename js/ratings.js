// Ratings someone gave across the site: post notes, challenge notes, and star rankings (albums, artists, tracks).

const time = (iso) => Date.parse(iso) || 0;
const songOf = (s) => ({ title: s?.title || 'Música', artist: s?.artist || '', artwork: s?.artwork || '', previewUrl: s?.previewUrl || '' });
const snippet = (text, max = 72) => {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
};

/** One server row of challenge_reviews → the shape the profile list and the notifications use. */
export const reviewFromRow = (r) => ({
  reviewerId: r.reviewer_id, targetUserId: r.target_id, challengeId: r.challenge_id, questionId: String(r.question_id),
  rating: Number(r.rating) || 0, song: r.song || null, updatedAt: r.updated_at
});

const postRatingItem = (p) => {
  const rating = Number(p.rating);
  const at = time(p.createdAtIso) || Number(String(p.id).split('_')[1]) || 0;
  if (p.song) {
    return { id: `post:${p.id}`, source: 'post', kind: 'song', postId: p.id, rating, song: songOf(p.song), at };
  }
  if (p.lyricsSong) {
    return {
      id: `post:${p.id}`, source: 'post', kind: 'song', postId: p.id, rating,
      song: { title: p.lyricsSong, artist: p.lyrics ? snippet(p.lyrics, 52) : 'Trecho de letra', artwork: p.lyricsArt || '', previewUrl: '' },
      at
    };
  }
  if (p.playlist) {
    return {
      id: `post:${p.id}`, source: 'post', kind: 'playlist', postId: p.id, playlistId: p.playlist.id || p.playlistId || '', rating,
      song: { title: p.playlist.title || 'Playlist', artist: 'Playlist', artwork: p.playlist.coverUrl || p.playlist.songs?.find(s => s?.artwork)?.artwork || '', previewUrl: '' },
      at
    };
  }
  const cover = p.imageUrl || (Array.isArray(p.images) ? p.images[0] : '') || '';
  return {
    id: `post:${p.id}`, source: 'post', kind: 'post', postId: p.id, rating,
    song: { title: snippet(p.text, 72) || 'Avaliação no post', artist: 'Post', artwork: cover, previewUrl: '' },
    at
  };
};

function expandRanking(r, atFallback = 0) {
  if (!r || typeof r !== 'object') return [];
  const items = (Array.isArray(r.items) ? r.items : []).filter(it => Number(it?.rating) > 0);
  if (!items.length) return [];
  const at = time(r.updatedAt) || atFallback;
  const sum = items.reduce((t, it) => t + Number(it.rating), 0);
  const avg = Math.round((sum / items.length) * 10) / 10;
  const sub = r.subject || {};
  const out = [];

  if (r.mode === 'album') {
    out.push({
      id: `ranking:${r.key}`, source: 'album', kind: 'album', rating: avg, itemCount: items.length, ranking: r,
      song: { title: sub.title || 'Álbum', artist: sub.artist || '', artwork: sub.artwork || '', previewUrl: '' },
      at
    });
    items.forEach(it => {
      out.push({
        id: `ranking-item:${r.key}:${it.id}`, source: 'track', kind: 'song', rating: Number(it.rating),
        albumTitle: sub.title || '',
        song: { title: it.title || 'Faixa', artist: sub.artist || '', artwork: it.artwork || sub.artwork || '', previewUrl: '' },
        at
      });
    });
  } else if (r.mode === 'artist') {
    out.push({
      id: `ranking:${r.key}`, source: 'artist', kind: 'artist', rating: avg, itemCount: items.length, ranking: r,
      song: { title: sub.title || 'Artista', artist: `${items.length} ${items.length === 1 ? 'lançamento' : 'lançamentos'}`, artwork: items[0]?.artwork || sub.artwork || '', previewUrl: '' },
      at
    });
    items.forEach(it => {
      const isSingle = it.kind === 'single';
      const src = isSingle ? 'single' : (it.kind === 'ep' ? 'ep' : 'album_item');
      out.push({
        id: `ranking-item:${r.key}:${it.id}`, source: src, kind: isSingle ? 'song' : 'album', rating: Number(it.rating),
        ...(isSingle ? {} : { ranking: r }),
        song: { title: it.title || 'Lançamento', artist: sub.title || '', artwork: it.artwork || '', previewUrl: '' },
        at
      });
    });
  }
  return out;
}

/**
 * Everything `userId` rated across the site: posts, challenge reviews, and star rankings
 * (albums, artists, and their rated tracks/releases), newest first.
 */
export function mergeRatings(posts, reviews, userId, rankings = []) {
  const byId = new Map();
  const put = (item) => {
    const prev = byId.get(item.id);
    if (!prev || prev.at < item.at) byId.set(item.id, item);
  };

  const userPosts = (posts || []).filter(p => p.authorId === userId);
  userPosts
    .filter(p => Number(p.rating) > 0)
    .forEach(p => put(postRatingItem(p)));

  (reviews || []).filter(r => r.reviewerId === userId && r.rating > 0 && r.song).forEach(r => {
    const id = `challenge:${r.challengeId}:${r.targetUserId}:${r.questionId}`;
    put({ id, source: 'challenge', kind: 'song', challengeId: r.challengeId, rating: r.rating, song: songOf(r.song), at: time(r.updatedAt) });
  });

  const seenRankings = new Set();
  (rankings || []).forEach(r => {
    if (!r?.key) return;
    seenRankings.add(r.key);
    expandRanking(r).forEach(put);
  });
  userPosts.forEach(p => {
    if (p.ranking?.key && !seenRankings.has(p.ranking.key)) {
      seenRankings.add(p.ranking.key);
      const postAt = time(p.createdAtIso) || Number(String(p.id).split('_')[1]) || 0;
      expandRanking(p.ranking, postAt).forEach(put);
    }
  });

  return [...byId.values()].sort((a, b) => b.at - a.at);
}

/** "fulano avaliou a sua música X no desafio": reviews of my songs by other people. */
export function reviewNotifications(reviews, me) {
  return (reviews || [])
    .filter(r => r.targetUserId === me && r.reviewerId && r.reviewerId !== me && r.updatedAt)
    .map(r => ({
      id: `review:${r.challengeId}:${r.questionId}:${r.reviewerId}`, type: 'review', fromUserId: r.reviewerId,
      text: `avaliou a sua música ${r.song?.title || ''} no desafio`.replace(/\s+/g, ' '),
      createdAt: r.updatedAt, challengeId: r.challengeId
    }));
}
