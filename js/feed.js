// Feed module — post creation, rendering, interactions, lyric cards
import { esc, safeUrl, jsArg, avatarInner, isImageAvatar } from './dom.js';
import * as Storage from './storage.js';
import { toggleCollapse, isCollapseOpen, setPopover, growFrom, popIcon, rollNumber } from './motion.js';
import { withTransition, withReturn } from './viewTransition.js';
import { globalAudio, playAttr, playIcon, playClass, vinylStage } from './audio.js';
import { ICONS, getStarSVG, renderRatingStars } from './icons.js';
import { searchTracks, renderRichLinkCard, extractFirstUrl } from './api.js';
import { fetchLastFmTrendingTracks, lastFmUserOf, getArtistImage } from './lastfm.js';
import { compressImage, presenceOf, loadInlinePicture, fetchPostById, uploadVideoFile } from './sync.js';
import { readMediaSize } from './chat.js';
import { pollHtml } from './poll.js';
import { sortNewest, applyCut, getCut, remember } from './feedBuffer.js';
import { rankingPostHtml, openRankingView } from './rankingCard.js';
import { formatQuizTime } from './speedQuiz.js';
import { formatStepSec } from './songlessCore.js';
import { renderVideoPlayerHtml, prepareVideoFile, formatVideoTime } from './videoPlayer.js';
import { auth } from './auth.js';
import { adminBadge } from './badges.js';
import { crownBadgeHtml } from './titles.js';
import { linkMentions, attachMentionAutocomplete } from './mentions.js';
import { downloadBlob } from './storyImage.js';
import { openLyricPicker, EXCERPT_MAX_LINES, EXCERPT_MAX_CHARS } from './lyricPicker.js';

// ──────────────────────────────────────────
// RENDER HELPERS
// ──────────────────────────────────────────

function wrappedPostHtml(post) {
  const w = post.wrapped;
  if (!w) return '';
  const art = safeUrl(w.topSongArt || '');
  const metaParts = [
    `${Number(w.posts) || 0} posts`,
  ];
  if (Number(w.songsPosted) > 0) metaParts.push(`${w.songsPosted} músicas`);
  if (Number(w.challengesTotal) > 0) metaParts.push(`${w.challengesTotal} desafios`);
  if (Number(w.rankingsCount) > 0) metaParts.push(`${w.rankingsCount} rankings`);
  if (metaParts.length < 3) metaParts.push(`${Number(w.likes) || 0} curtidas`);
  const headline = w.topArtist
    ? `${w.topArtist}${Number(w.topArtistCount) > 1 ? ` · ${w.topArtistCount}×` : ''}`
    : (w.topSong || w.persona || 'resumo da rede');
  return `
    <div class="post-wrapped" onclick="event.stopPropagation();window._openWrapped?.()">
      ${art ? `<img class="pw-cover" src="${art}" alt="">` : `<span class="pw-cover pw-cover-empty">${ICONS.disc}</span>`}
      <div class="pw-body">
        <div class="pw-kicker">${esc(w.title || 'wrapped sem nome')}${w.persona ? ` · ${esc(w.persona)}` : ''}</div>
        <div class="pw-main">${esc(headline)}</div>
        <div class="pw-meta">${esc(metaParts.join(' · '))}</div>
        ${Array.isArray(w.titles) && w.titles.length ? `
          <div class="pw-tags">
            ${w.titles.slice(0, 3).map(t => `<span>${esc(t)}</span>`).join('')}
          </div>` : ''}
      </div>
      <span class="pw-arrow" aria-hidden="true">${ICONS.chevronRight}</span>
    </div>`;
}

// Letra em destaque: um único formato de citação (estilos em css/rabisco.css)
function renderLyricsCard(post) {
  if (!post.lyrics) return '';
  return `
    <figure class="lyric-quote">
      <blockquote>${esc(post.lyrics)}</blockquote>
      ${post.lyricsSong ? `
        <figcaption>
          ${post.lyricsArt ? `<img src="${safeUrl(post.lyricsArt)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}
          <span>${esc(post.lyricsSong)}</span>
        </figcaption>` : ''}
    </figure>`;
}

function renderPostPlaylistCard(post) {
  // Live playlist first; older posts may still carry an embedded snapshot as fallback
  const pl = (post.playlistId && Storage.getPlaylistById(post.playlistId)) || post.playlist || null;
  if (!pl) return '';

  const songs = pl.songs || [];
  const songsCount = songs.length;

  // Render Cover
  let coverHtml = '';
  if (pl.coverUrl) {
    coverHtml = `<img src="${safeUrl(pl.coverUrl)}" alt="${esc(pl.title)}" style="width:100%;height:100%;object-fit:cover;">`;
  } else {
    const songsWithArt = songs.filter(s => !!s.artwork);
    if (songsWithArt.length >= 4) {
      coverHtml = `
        <div style="display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;width:100%;height:100%;">
          <img alt="" src="${safeUrl(songsWithArt[0].artwork)}" style="width:100%;height:100%;object-fit:cover;">
          <img alt="" src="${safeUrl(songsWithArt[1].artwork)}" style="width:100%;height:100%;object-fit:cover;">
          <img alt="" src="${safeUrl(songsWithArt[2].artwork)}" style="width:100%;height:100%;object-fit:cover;">
          <img alt="" src="${safeUrl(songsWithArt[3].artwork)}" style="width:100%;height:100%;object-fit:cover;">
        </div>`;
    } else if (songsWithArt.length > 0) {
      coverHtml = `<img alt="" src="${safeUrl(songsWithArt[0].artwork)}" style="width:100%;height:100%;object-fit:cover;">`;
    } else {
      coverHtml = `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,var(--hover),var(--surface));color:var(--purple-light);">${ICONS.playlist}</div>`;
    }
  }

  // Top tracks preview
  const songsPreviewHtml = songs.slice(0, 3).map((s, idx) => `
    <div style="display:flex;align-items:center;gap:6px;font-size:var(--fs-detail);color:var(--white);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px;">
      <span style="color:var(--purple-light);font-weight:800;font-size:var(--fs-detail);min-width:14px;">${idx + 1}.</span>
      <span style="font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(s.title)}</span>
      <span style="color:var(--muted);font-size:var(--fs-detail);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">— ${esc(s.artist)}</span>
    </div>
  `).join('');

  return `
    <div class="post-attached-playlist" onclick="window._goToSharedPlaylist(${jsArg(pl.id)})" title="Clique para abrir esta playlist">
      <div style="width:84px;height:84px;min-width:84px;border-radius:8px;overflow:hidden;background:#000;box-shadow:0 4px 10px rgba(0,0,0,0.6);flex-shrink:0;">
        ${coverHtml}
      </div>
      <div style="flex:1;min-width:0;display:flex;flex-direction:column;justify-content:space-between;">
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="display:inline-flex;align-items:center;gap:4px;font-size:var(--fs-detail);font-weight:800;color:var(--purple-light);letter-spacing:0.04em;">
              ${ICONS.playlist} Playlist
            </div>
            <span style="font-size:var(--fs-detail);color:var(--muted);">${songsCount} ${songsCount === 1 ? 'música' : 'músicas'}</span>
          </div>
          <h4 style="margin:2px 0 4px;font-size:var(--fs-text);font-weight:800;color:var(--white);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(pl.title)}</h4>
          ${pl.description ? `<p style="margin:0 0 4px;font-size:var(--fs-detail);color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(pl.description)}</p>` : ''}
          ${songsPreviewHtml}
        </div>
      </div>
      <div style="display:flex;flex-direction:column;justify-content:center;align-items:center;padding-left:4px;" onclick="event.stopPropagation()">
        ${songsCount > 0 ? `
          <button class="doodle-btn doodle-btn-primary doodle-btn-sm" style="border-radius:50%;width:36px;height:36px;padding:0;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 12px color-mix(in srgb, var(--accent) 40%, transparent);" title="Tocar playlist" onclick="window._playEntirePlaylist(${jsArg(pl.id)})">
            ${ICONS.play}
          </button>
        ` : ''}
      </div>
    </div>`;
}

export const MUSIC_GIFS = [
  // Dança & Movimento
  { category: 'dance', title: 'Dança Pop', url: 'https://media.giphy.com/media/l3vRlT2k2L35Cnn5C/giphy.gif' },
  { category: 'dance', title: 'Sapo Dançarino', url: 'https://media.giphy.com/media/GeimqsH0TLDt4tScGw/giphy.gif' },
  { category: 'dance', title: 'Festa e Dança', url: 'https://media.giphy.com/media/artj92V8o75VPL7AeQ/giphy.gif' },
  { category: 'dance', title: 'Dança no Ritmo', url: 'https://media.giphy.com/media/13CoXDiaCcCoyk/giphy.gif' },
  { category: 'dance', title: 'Dança Maluca', url: 'https://media.giphy.com/media/l0HlvtIPzPdt2usKs/giphy.gif' },
  { category: 'dance', title: 'Passinhos', url: 'https://media.giphy.com/media/3oKIPnAiaMCws8nOsE/giphy.gif' },
  { category: 'dance', title: 'Dança na Sala', url: 'https://media.giphy.com/media/bcKmIWkUMCjVm/giphy.gif' },

  // Rock & Instrumental
  { category: 'rock', title: 'Headbang Rock', url: 'https://media.giphy.com/media/gui6OTCcE8x21vzhmT/giphy.gif' },
  { category: 'rock', title: 'Solo de Guitarra', url: 'https://media.giphy.com/media/xT39CXg70nNS0MFNzb/giphy.gif' },
  { category: 'rock', title: 'Guitarra Elétrica', url: 'https://media.giphy.com/media/wAxlCmeX1ri1y/giphy.gif' },
  { category: 'rock', title: 'Tocando Piano', url: 'https://media.giphy.com/media/3o85xwxr06YNoFdSbm/giphy.gif' },
  { category: 'rock', title: 'Saxofone Solo', url: 'https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif' },
  { category: 'rock', title: 'Bateria Pesada', url: 'https://media.giphy.com/media/y8Mz1yj13s3Cw/giphy.gif' },

  // DJ & Fones
  { category: 'dj', title: 'DJ na Pista', url: 'https://media.giphy.com/media/blSTtZehjAZ8I/giphy.gif' },
  { category: 'dj', title: 'Fones Ouvindo', url: 'https://media.giphy.com/media/l41lI4bYmcsPJX9Go/giphy.gif' },
  { category: 'dj', title: 'Disco de Vinil', url: 'https://media.giphy.com/media/ule4akeEDWA0g/giphy.gif' },
  { category: 'dj', title: 'Curtindo o Som', url: 'https://media.giphy.com/media/11ISwbgCxEzMyY/giphy.gif' },
  { category: 'dj', title: 'Fones de Ouvido', url: 'https://media.giphy.com/media/14qb1Uhf40ndw4/giphy.gif' },
  { category: 'dj', title: 'Mixando Música', url: 'https://media.giphy.com/media/5xaOcLGvzHxDKjufnLW/giphy.gif' },

  // Gatos & Memes
  { category: 'cat', title: 'Gato Dançando', url: 'https://media.giphy.com/media/3o7TKMGPU46JWzzAo8/giphy.gif' },
  { category: 'cat', title: 'Vibing Cat', url: 'https://media.giphy.com/media/DhstvI455Y09oa7APF/giphy.gif' },
  { category: 'cat', title: 'Gato Sax', url: 'https://media.giphy.com/media/chZ3FB29DuhMAHQtJL/giphy.gif' },
  { category: 'cat', title: 'Gato nos Fones', url: 'https://media.giphy.com/media/ckeHl52mNtoq87veET/giphy.gif' },

  // Cantando & Voz
  { category: 'sing', title: 'Cantando Alto', url: 'https://media.giphy.com/media/hiLLD9o1wTB3a/giphy.gif' },
  { category: 'sing', title: 'Microfone e Show', url: 'https://media.giphy.com/media/l4pTfx2qLszoacZRS/giphy.gif' },
  { category: 'sing', title: 'Dueto Emocionante', url: 'https://media.giphy.com/media/3oEjI6SIIHBdRxXI40/giphy.gif' },

  // Reações & Emoções
  { category: 'react', title: 'Mente Explodindo', url: 'https://media.giphy.com/media/26ufdipQqU2lhNA4g/giphy.gif' },
  { category: 'react', title: 'Chorando de Emoção', url: 'https://media.giphy.com/media/L95W4wv8nnb9K/giphy.gif' },
  { category: 'react', title: 'Aplausos', url: 'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif' },
  { category: 'react', title: 'Gargalhada', url: 'https://media.giphy.com/media/bC9czlgCMtw4cj8RgH/giphy.gif' },
  { category: 'react', title: 'Impressionado', url: 'https://media.giphy.com/media/UO5elnTqo4vSg/giphy.gif' },
  { category: 'react', title: 'Vibração Total', url: 'https://media.giphy.com/media/12bjQ7uASAaCKk/giphy.gif' },
  { category: 'react', title: 'Uau!', url: 'https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/giphy.gif' },
  { category: 'react', title: 'Comemoração', url: 'https://media.giphy.com/media/l0MYEqEzwMWFCg8rm/giphy.gif' }
];

export function renderCommentRow(c, postId, isMaximized = false, replyTarget = null) {
  const activeUser = Storage.getActiveUser();
  const post = postId ? Storage.getPostById(postId) : null;
  // Your own comments, or any comment for an admin; a post's author can't delete other people's comments
  const canDelete = c.userId === activeUser.id || auth.isAdmin;

  const cAvatar = isImageAvatar(c.userAvatar)
    ? `<img src="${safeUrl(c.userAvatar)}" alt="${esc(c.userName)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`
    : esc(c.userAvatar || c.userName?.[0] || 'U');

  const songAttachmentHtml = c.song ? `
    <div class="post-attached-song comment-attached-song" style="margin:8px 0 4px;">
      <div class="post-song-info">
        ${vinylStage(c.song, { coverClass: 'post-song-cover' })}
        <div class="post-song-meta">
          <div class="post-song-title">${esc(c.song.title)}</div>
          <div class="post-song-artist">${esc(c.song.artist)}</div>
        </div>
      </div>
      <button type="button" class="post-song-play-btn${playClass(c.song)}" ${playAttr(c.song)} onclick="event.stopPropagation();window._playTrack(${jsArg(c.song)})" title="Tocar prévia" aria-label="Tocar ${esc(c.song.title)}">${playIcon(c.song)}</button>
    </div>` : '';

  const imageAttachmentHtml = !c.imageUrl && c.imageLazy ? `
    <div class="comment-attached-media" style="margin-top:6px;border-radius:8px;overflow:hidden;max-width:280px;border:1px solid var(--tint-2);">
      <img class="lazy-picture" data-lazy-img="post_comments:${esc(c.id)}" alt="Foto enviada por ${esc(c.userName)}" style="width:100%;max-height:220px;object-fit:cover;display:block;" decoding="async">
    </div>` : c.imageUrl ? `
    <div class="comment-attached-media" style="margin-top:6px;border-radius:8px;overflow:hidden;max-width:280px;border:1px solid var(--tint-2);">
      <img src="${safeUrl(c.imageUrl)}" alt="Foto enviada por ${esc(c.userName)}" style="width:100%;max-height:220px;object-fit:cover;display:block;" loading="lazy" decoding="async">
    </div>` : '';

  const gifAttachmentHtml = c.gifUrl ? `
    <div class="comment-attached-media" style="margin-top:6px;border-radius:8px;overflow:hidden;max-width:280px;border:1px solid var(--tint-2);">
      <img src="${safeUrl(c.gifUrl)}" alt="GIF enviado por ${esc(c.userName)}" style="width:100%;max-height:220px;object-fit:cover;display:block;" loading="lazy" decoding="async">
    </div>` : '';

  const videoAttachmentHtml = c.video ? `
    <div class="comment-attached-video" style="margin-top:6px;">
      ${renderVideoPlayerHtml(c.video, { context: 'chat' })}
    </div>` : '';

  const deleteBtnHtml = canDelete ? `
    <button type="button" class="comment-delete-btn" title="Excluir comentário" aria-label="Excluir comentário" onclick="event.stopPropagation();window._deleteComment(${jsArg(postId)}, ${jsArg(c.id)})">
      ${ICONS.trash}
    </button>` : '';

  const commentLikes = Array.isArray(c.likes) ? c.likes : [];
  const commentLiked = commentLikes.includes(activeUser.id);
  const likeBtnHtml = c.id && postId ? `
    <span class="comment-like-group">
      <button type="button" class="comment-like-btn${commentLiked ? ' liked' : ''}" onclick="event.stopPropagation();window._likeComment(${jsArg(postId)}, ${jsArg(c.id)}, this)"
        aria-pressed="${commentLiked}" aria-label="${commentLiked ? 'Descurtir comentário' : 'Curtir comentário'}">
        ${commentLiked ? ICONS.heartFilled : ICONS.heartEmpty}
      </button>
      <button type="button" class="comment-like-count-btn" data-comment-likes-count="${esc(c.id)}" ${commentLikes.length ? '' : 'hidden'}
        onclick="event.stopPropagation();window._showCommentLikes(${jsArg(postId)}, ${jsArg(c.id)})"
        title="Ver quem curtiu este comentário" aria-label="Ver quem curtiu (${commentLikes.length})">${commentLikes.length || ''}</button>
    </span>` : '';

  const replyIndicatorHtml = replyTarget ? `
    <div class="comment-reply-to">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 14 4 9 9 4"></polyline><path d="M20 20v-7a4 4 0 0 0-4-4H4"></path></svg>
      <span>Respondendo a <strong>${esc(replyTarget.userName || 'alguém')}</strong></span>
    </div>` : '';

  return `
    <div class="comment-row${replyTarget ? ' is-reply' : ''}" id="comment-${esc(c.id || '')}">
      <div class="comment-avatar" onclick="window._goToProfile(${jsArg(c.userId || '')})" style="cursor:pointer;" title="Ver perfil de ${esc(c.userName)}">${cAvatar}</div>
      <div class="comment-content" style="flex:1;min-width:0;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
          <div class="comment-name" onclick="window._goToProfile(${jsArg(c.userId || '')})" style="cursor:pointer;">${esc(c.userName)}${adminBadge(c.userId)}</div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-size:var(--fs-detail);color:var(--muted);">${esc(c.createdAt || '')}</span>
            ${deleteBtnHtml}
          </div>
        </div>
        ${replyIndicatorHtml}
        ${c.text ? `<div class="comment-text" style="word-break:break-word;">${linkMentions(esc(c.text))}</div>` : ''}
        ${songAttachmentHtml}
        ${imageAttachmentHtml}
        ${gifAttachmentHtml}
        ${videoAttachmentHtml}
        ${(() => {
      const detectedCommentUrl = extractFirstUrl(c.text);
      return c.link ? renderRichLinkCard(c.link) : (detectedCommentUrl ? renderRichLinkCard(detectedCommentUrl) : '');
    })()}
        <div class="comment-actions">
          ${likeBtnHtml}
          ${c.id && postId ? `<button type="button" class="comment-reply-btn" title="Responder" aria-label="Responder" onclick="event.stopPropagation();window._replyToComment(${jsArg(postId)}, ${jsArg(c.id)}, this)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"></polyline><path d="M20 20v-7a4 4 0 0 0-4-4H4"></path></svg></button>` : ''}
        </div>
      </div>
    </div>`;
}

const NO_COMMENTS_HTML = '<div class="no-comments-msg" style="font-size:var(--fs-detail);color:var(--muted);text-align:center;padding:12px 0;">Seja o primeiro a comentar!</div>';

/** Comments with their replies indented under them (one level; nested replies show who they replied to). */
export function renderCommentThreadHtml(comments, postId) {
  const list = comments || [];
  const byId = new Map(list.map(c => [c.id, c]));
  const rootOf = (c) => {
    let cur = c;
    for (let i = 0; i < 5 && cur.parentId && byId.has(cur.parentId); i++) cur = byId.get(cur.parentId);
    return cur;
  };
  const replies = new Map();
  const roots = [];
  list.forEach(c => {
    const root = rootOf(c);
    if (root === c) roots.push(c);
    else replies.set(root.id, [...(replies.get(root.id) || []), c]);
  });
  return roots.map(c => {
    const kids = replies.get(c.id) || [];
    return renderCommentRow(c, postId, false, null) + (kids.length
      ? `<div class="comment-replies">${kids.map(r => renderCommentRow(r, postId, false, byId.get(r.parentId) || c)).join('')}</div>` : '');
  }).join('') || NO_COMMENTS_HTML;
}

export function renderCommentsSectionHtml(post) {
  const me = Storage.getActiveUser();
  const meAvatar = avatarInner(me?.avatar, me?.name || '?');

  return `
    <div class="post-comments-container">
      <div id="comments-list-${post.id}" class="comments-list">
        ${renderCommentThreadHtml(post.comments, post.id)}
      </div>

      <!-- Input and Tool Bar (avatar beside the comment box; pinned cleanly on phones) -->
      <div class="comment-composer-wrap">
        <div class="comment-avatar comment-composer-avatar" aria-hidden="true">${meAvatar}</div>
        <div class="comment-composer-box" style="flex:1;min-width:0;background:var(--bg-surface);border:1px solid var(--border-accent);border-radius:12px;padding:8px 10px;display:flex;flex-direction:column;gap:6px;">
          <div id="comment-pending-attach-${post.id}" class="comment-pending-attach-box" style="display:none;"></div>
          <div class="comment-reply-banner" hidden></div>
          <div style="display:flex;align-items:center;gap:8px;width:100%;">
            <input class="doodle-input" id="comment-input-${post.id}" placeholder="Escreva um comentário..." style="font-size:var(--fs-detail);padding:6px 10px;flex:1;background:transparent;border:none;box-shadow:none;" onkeydown="if(event.key==='Enter' && !event.shiftKey){event.preventDefault();window._submitRichComment('${post.id}', this)}else if(event.key==='Escape'){window._cancelCommentReply('${post.id}', this)}">
            <button class="doodle-btn doodle-btn-primary doodle-btn-sm" style="padding:6px 16px;" onclick="window._submitRichComment('${post.id}', this)">Enviar</button>
          </div>
          
          <!-- Attachment Toolbar (icon-only) -->
          <div class="comment-attach-bar" style="display:flex;align-items:center;gap:4px;border-top:1px solid var(--tint-1);padding-top:6px;">
            <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" style="width:32px;height:32px;padding:0;border-radius:50%;color:var(--purple-light);" onclick="window._openCommentMusicSearch('${post.id}')" title="Música" aria-label="Anexar música">
              ${ICONS.music}
            </button>
            <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" style="width:32px;height:32px;padding:0;border-radius:50%;color:var(--purple-light);" onclick="window._openCommentImagePicker('${post.id}')" title="Mídia (foto ou vídeo)" aria-label="Anexar mídia">
              ${ICONS.image}
            </button>
            <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" style="width:32px;height:32px;padding:0;border-radius:50%;color:var(--purple-light);" onclick="window._openCommentGifPicker('${post.id}')" title="GIF" aria-label="Anexar GIF">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4.5" width="19" height="15" rx="3"></rect><path d="M9.5 9.5H7.2a1.2 1.2 0 0 0-1.2 1.2v2.6a1.2 1.2 0 0 0 1.2 1.2h2.3v-2.2H8.2"></path><path d="M12.5 9.5v5"></path><path d="M15.5 14.5v-5h3M15.5 12h2.2"></path></svg>
            </button>
          </div>
        </div>
      </div>
    </div>`;
}

function songlessPostHtml(post) {
  const sl = post.songless;
  if (!sl || typeof sl !== 'object') return '';
  const totalRounds = Number(sl.totalRounds) || 5;
  const solvedCount = Number(sl.solvedCount) || 0;
  const totalPoints = Number(sl.totalPoints ?? sl.points) || 0;
  const author = Storage.getUserById(post.authorId);
  const by = author?.handle || author?.name || '';
  const label = sl.artist ? sl.artist : 'Aleatório';
  const artistPhoto = safeUrl(sl.artistPhoto || '');
  const tracks = Array.isArray(sl.tracks) ? sl.tracks : [];
  const statuses = Array.isArray(sl.statuses) ? sl.statuses : [];
  const payload = {
    artist: sl.artist || '',
    artistId: sl.artistId || '',
    solvedCount,
    totalRounds,
    totalPoints,
    by,
  };
  const tracksStripHtml = tracks.length ? `
    <div class="post-sl-tracks">
      ${tracks.slice(0, 5).map(t => {
        const art = safeUrl(t.artwork || '');
        const cls = t.solved ? 'is-hit' : 'is-miss';
        return `
          <div class="post-sl-track ${cls}" title="${esc(t.title)}${t.artist ? ` — ${esc(t.artist)}` : ''} (${t.solved ? 'Acertou' : 'Errou'})">
            <div class="post-sl-track-art">
              ${art ? `<img src="${art}" alt="${esc(t.title)}" loading="lazy" decoding="async">` : `<span class="post-sl-track-fb">${ICONS.music}</span>`}
              <span class="post-sl-track-mark" aria-label="${t.solved ? 'Acertou' : 'Errou'}">${t.solved ? ICONS.check : ICONS.close}</span>
            </div>
            <span class="post-sl-track-name">${esc(t.title)}</span>
          </div>`;
      }).join('')}
    </div>` : (statuses.length ? `
      <div class="post-sl-bars" aria-hidden="true">
        ${statuses.map(st => `<span class="post-sl-bar is-${st === 'hit' ? 'hit' : 'miss'}"></span>`).join('')}
      </div>` : '');

  return `
    <div class="post-songless" onclick="event.stopPropagation()">
      <div class="post-sl-top">
        ${artistPhoto ? `
          <div class="post-sl-artist-photo">
            <img src="${artistPhoto}" alt="${esc(label)}" loading="lazy" decoding="async">
          </div>` : (sl.artist ? `
          <div class="post-sl-artist-photo" data-sq-post-photo="${esc(sl.artist)}">
            <span class="post-sl-icon" aria-hidden="true">${ICONS.headphones}</span>
          </div>` : `
          <div class="post-sl-icon" aria-hidden="true">${ICONS.headphones}</div>`)}
        <div class="post-sl-info">
          <div class="post-sq-kicker">Songless · ${esc(label)}</div>
          <div class="post-sq-metrics">
            <strong>${solvedCount}<span>/${totalRounds} acertos</span></strong>
            <span class="post-sq-dot" aria-hidden="true">·</span>
            <strong class="is-time">${totalPoints} pts</strong>
          </div>
        </div>
        <button type="button" class="post-sq-cta-btn" onclick="window._openSongless(${jsArg(payload)})">
          Jogar
        </button>
      </div>
      ${tracksStripHtml}
    </div>`;
}

function letrarPostHtml(post) {
  const lt = post.letrar;
  if (!lt || typeof lt !== 'object' || !lt.artistName) return '';
  const author = Storage.getUserById(post.authorId);
  const by = author?.handle || author?.name || '';
  const artistPhoto = safeUrl(lt.artistPhoto || '');
  const solvedCount = Number(lt.solvedCount) || 0;
  const totalRounds = Number(lt.totalRounds) || 5;
  const totalScore = Number(lt.totalScore) || 0;
  const payload = {
    artistId: lt.artistId || '',
    artistName: lt.artistName,
    fromName: by,
    score: totalScore,
    solved: solvedCount
  };
  const bars = Array.isArray(lt.roundsSummary) && lt.roundsSummary.length
    ? `<div class="post-sl-bars" aria-hidden="true">${lt.roundsSummary.map(r => `<span class="post-sl-bar is-${r.solved ? 'hit' : 'miss'}"></span>`).join('')}</div>`
    : '';
  return `
    <div class="post-letrar" onclick="event.stopPropagation()">
      <div class="post-sl-top">
        ${artistPhoto ? `
          <div class="post-sl-artist-photo">
            <img src="${artistPhoto}" alt="${esc(lt.artistName)}" loading="lazy" decoding="async">
          </div>` : `
          <div class="post-sl-artist-photo" data-sq-post-photo="${esc(lt.artistName)}">
            <span class="post-sl-icon" aria-hidden="true">${ICONS.quote}</span>
          </div>`}
        <div class="post-sl-info">
          <div class="post-sq-kicker">Letrar · ${esc(lt.artistName)}</div>
          <div class="post-sq-metrics">
            <strong>${solvedCount}<span>/${totalRounds} versos</span></strong>
            <span class="post-sq-dot" aria-hidden="true">·</span>
            <strong class="is-time">${totalScore} pts</strong>
          </div>
        </div>
        <button type="button" class="post-sq-cta-btn" onclick="window._openLetrar(${jsArg(payload)})">
          Jogar
        </button>
      </div>
      ${bars}
    </div>`;
}

function speedQuizPostHtml(post) {
  const sq = post.speedQuiz;
  if (!sq || typeof sq !== 'object' || !sq.timeMs) return '';
  const author = Storage.getUserById(post.authorId);
  const by = author?.handle || author?.name || '';
  const payload = {
    score: sq.score || 0,
    total: sq.total || 10,
    timeMs: sq.timeMs,
    theme: sq.theme || '',
    artistId: sq.artistId || '',
    by,
  };
  const photo = safeUrl(sq.artistPhoto || '');
  return `
    <div class="post-speed-quiz" onclick="event.stopPropagation()">
      <div class="post-sq-art" ${!photo && payload.theme ? `data-sq-post-photo="${esc(payload.theme)}"` : ''}>
        ${photo
      ? `<img src="${photo}" alt="${esc(payload.theme)}" loading="lazy" decoding="async">`
      : `<span class="post-sq-art-fallback">${ICONS.music}</span>`}
        <span class="post-sq-art-bolt" aria-hidden="true">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>
        </span>
      </div>
      <div class="post-sq-info">
        <div class="post-sq-kicker">Quiz Relâmpago</div>
        <div class="post-sq-artist">${esc(payload.theme || 'Artista')}</div>
        <div class="post-sq-metrics">
          <strong>${payload.score}<span>/${payload.total}</span></strong>
          <span class="post-sq-dot" aria-hidden="true">·</span>
          <strong class="is-time">${esc(formatQuizTime(payload.timeMs))}</strong>
        </div>
      </div>
      <button type="button" class="post-sq-cta-btn" onclick="window._openSpeedQuiz(${jsArg(payload)})">
        Jogar
      </button>
    </div>`;
}

// Hydrate artist photos on older Speed Quiz posts that didn't store artistPhoto yet
const sqPhotoObserver = new MutationObserver(() => {
  document.querySelectorAll('[data-sq-post-photo]:not([data-sq-loading])').forEach(async (el) => {
    const name = el.dataset.sqPostPhoto;
    if (!name) return;
    el.dataset.sqLoading = '1';
    const url = safeUrl(await getArtistImage(name).catch(() => ''));
    if (!url || !el.isConnected) return;
    const img = document.createElement('img');
    img.src = url;
    img.alt = name;
    img.decoding = 'async';
    el.querySelector('.post-sq-art-fallback')?.replaceWith(img);
  });
});
if (typeof document !== 'undefined' && document.body) {
  sqPhotoObserver.observe(document.body, { childList: true, subtree: true });
} else if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => sqPhotoObserver.observe(document.body, { childList: true, subtree: true }));
}

export function renderPostCard(post, options = {}) {
  const author = Storage.getUserById(post.authorId) || { name: '???', avatar: '?', handle: '@...' };
  const activeUser = Storage.getActiveUser();
  const liked = Array.isArray(post.likes) && post.likes.includes(activeUser.id);
  const bookmarked = Storage.isBookmarked(post.id);
  const reposted = Array.isArray(post.reposts) && post.reposts.includes(activeUser.id);
  const pinnedPostId = author.pinnedPostId;
  const isPinned = pinnedPostId === post.id;
  const isOwner = post.authorId === activeUser.id;

  const isRepost = post.isRepost || options.isRepost;
  const reposterName = post.reposterName || options.reposterName || '';

  const repostBannerHtml = isRepost ? `
    <div class="repost-header-banner">
      ${ICONS.repost || '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M17 1l4 4-4 4"></path><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><path d="M7 23l-4-4 4-4"></path><path d="M21 13v2a4 4 0 0 1-4 4H3"></path></svg>'}
      <span>${reposterName ? `${esc(reposterName)} repostou` : 'Repostado'}</span>
    </div>` : '';

  const songHtml = post.song ? `
    <div class="post-attached-song">
      <div class="post-song-info">
        ${vinylStage(post.song, { coverClass: 'post-song-cover' })}
        <div class="post-song-meta">
          <div class="post-song-title">${esc(post.song.title)}</div>
          <div class="post-song-artist">${esc(post.song.artist)}${Number(post.song.startAt) > 0 ? ` · a partir de 0:${String(Math.round(post.song.startAt)).padStart(2, '0')}` : ''}</div>
        </div>
      </div>
      <button type="button" class="post-song-play-btn${playClass(post.song)}" ${playAttr(post.song)} onclick="event.stopPropagation();window._playTrack(${jsArg(post.song)})" title="Tocar prévia" aria-label="Tocar ${esc(post.song.title)}">${playIcon(post.song)}</button>
    </div>` : '';

  const playlistHtml = renderPostPlaylistCard(post);
  const gallery = (post.images || []).filter(Boolean);
  const imageHtml = gallery.length > 1
    ? `<div class="post-gallery post-gallery-${Math.min(gallery.length, 4)}">${gallery.map((u, i) => `
        <button type="button" class="post-gallery-item" onclick="event.stopPropagation();window._openPhotoViewer(${jsArg(gallery)}, ${i}, this.querySelector('img'))" aria-label="Ver foto ${i + 1} de ${gallery.length}">
          <img src="${safeUrl(u)}" alt="" loading="lazy" decoding="async">
        </button>`).join('')}</div>`
    : post.imageUrl
      ? `<img class="post-attached-image" style="${postPhotoStyle(post)}" src="${safeUrl(post.imageUrl)}" alt="Foto do post de ${esc(author.name)}" loading="lazy" decoding="async" onclick="event.stopPropagation();window._openPhotoViewer(${jsArg([post.imageUrl])}, 0, this)">`
      : post.imageLazy ? `<img class="post-attached-image lazy-picture" style="${postPhotoStyle(post)}" data-lazy-img="posts:${esc(post.id)}" alt="Foto do post de ${esc(author.name)}" decoding="async">` : '';
  const videoHtml = post.video ? renderVideoPlayerHtml(post.video, { context: 'feed' }) : '';
  const detectedPostUrl = extractFirstUrl(post.text);
  const linkHtml = post.link ? renderRichLinkCard(post.link) : (detectedPostUrl ? renderRichLinkCard(detectedPostUrl) : '');

  const ratingHtml = post.rating > 0 ? `
    <div class="post-rating-display">
      ${renderRatingStars(post.rating, 18)}
      <span aria-hidden="true">${post.rating.toFixed(1)}</span>
    </div>` : '';

  const pinnedLabel = isPinned ? `<div class="pinned-label">${ICONS.pin} Post Fixado</div>` : '';

  const authorAvatarHtml = isImageAvatar(author.avatar)
    ? `<img src="${safeUrl(author.avatar)}" alt="${esc(author.name)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`
    : esc(author.avatar || author.name?.[0] || 'U');

  return `
    <div class="post-card${isPinned ? ' pinned-post' : ''}" data-post-id="${post.id}">
      ${repostBannerHtml}
      ${pinnedLabel}
      <div class="post-header">
        <div class="post-author" onclick="window._goToProfile('${post.authorId}')">
          <div class="post-author-avatar">${authorAvatarHtml}</div>
          <div>
            <div class="post-author-name">${esc(author.name)}${adminBadge(post.authorId)}${crownBadgeHtml(post.authorId)}</div>
            <div class="post-author-handle">${esc(author.handle || '')}</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <span class="post-meta">${esc(post.updatedAt || post.createdAt || '')}</span>
          <button class="post-options-btn" onclick="window._togglePostOptions('${post.id}', event)" title="Opções">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"></circle><circle cx="12" cy="12" r="2"></circle><circle cx="12" cy="19" r="2"></circle></svg>
          </button>
        </div>
      </div>
      <div id="post-options-${post.id}" class="post-options-dropdown" data-open="false">
        ${isOwner ? `
          <button type="button" class="post-options-item" onclick="window._openEditPost(${jsArg(post.id)})"><span class="post-opt-ico" aria-hidden="true">${ICONS.edit}</span><span>Editar post</span></button>
          <button type="button" class="post-options-item" onclick="window._pinPost(${jsArg(post.id)})"><span class="post-opt-ico" aria-hidden="true">${ICONS.pin}</span><span>${isPinned ? 'Desfixar do perfil' : 'Fixar no perfil'}</span></button>
          <button type="button" class="post-options-item danger" onclick="window._deletePost(${jsArg(post.id)})"><span class="post-opt-ico" aria-hidden="true">${ICONS.trash}</span><span>Excluir post</span></button>
        ` : ''}
        <button type="button" class="post-options-item" onclick="window._copyPostLink(${jsArg(post.id)})"><span class="post-opt-ico" aria-hidden="true">${ICONS.share}</span><span>Copiar link do post</span></button>
        <button type="button" class="post-options-item" onclick="window._bookmarkPost(${jsArg(post.id)})"><span class="post-opt-ico" aria-hidden="true">${bookmarked ? ICONS.bookmarkFilled : ICONS.bookmark}</span><span>${bookmarked ? 'Remover dos salvos' : 'Salvar post'}</span></button>
        <button type="button" class="post-options-item" onclick="window._showPostPeople(${jsArg(post.id)}, 'likes')"><span class="post-opt-ico" aria-hidden="true">${ICONS.heartEmpty}</span><span>Ver quem curtiu</span></button>
        <button type="button" class="post-options-item" onclick="window._showPostPeople(${jsArg(post.id)}, 'reposts')"><span class="post-opt-ico" aria-hidden="true">${ICONS.repost}</span><span>Ver quem repostou</span></button>
        ${!isOwner ? `<button type="button" class="post-options-item danger" onclick="window._reportUser(${jsArg(post.authorId)})"><span class="post-opt-ico" aria-hidden="true">${ICONS.shield}</span><span>Reportar</span></button>` : ''}
        ${!isOwner && auth.isAdmin ? `<button type="button" class="post-options-item danger" onclick="window._deletePost(${jsArg(post.id)})"><span class="post-opt-ico" aria-hidden="true">${ICONS.trash}</span><span>Excluir post (admin)</span></button>` : ''}
      </div>

      ${post.text ? `<div class="post-text">${linkMentions(esc(post.text))}</div>` : ''}
      ${ratingHtml}
      ${renderLyricsCard(post)}
      ${imageHtml}
      ${videoHtml}
      ${songHtml}
      ${pollHtml(post)}
      ${rankingPostHtml(post)}
      ${speedQuizPostHtml(post)}
      ${songlessPostHtml(post)}
      ${letrarPostHtml(post)}
      ${wrappedPostHtml(post)}
      ${playlistHtml}
      ${linkHtml}

      <div class="post-actions">
        <button class="btn-post-action btn-action-like${liked ? ' liked' : ''}" onclick="window._likePost('${post.id}', this)">
          ${liked ? ICONS.heartFilled : ICONS.heartEmpty}
          <span class="like-count" role="button" tabindex="0" title="Ver quem curtiu" onclick="event.stopPropagation();window._showPostPeople('${post.id}', 'likes')">${(post.likes || []).length}</span>
        </button>
        <button class="btn-post-action btn-action-comment" onclick="window._toggleComments('${post.id}', this, event)">
          ${ICONS.chat}
          <span class="comment-count">${(post.comments || []).length}</span>
        </button>
        <button class="btn-post-action btn-action-repost${reposted ? ' reposted' : ''}" onclick="window._repostPost('${post.id}', this)">
          ${ICONS.repost || ICONS.refresh}
          <span class="repost-count" role="button" tabindex="0" title="Ver quem repostou" onclick="event.stopPropagation();window._showPostPeople('${post.id}', 'reposts')">${(post.reposts || []).length}</span>
        </button>
        <button class="btn-post-action btn-action-bookmark${bookmarked ? ' bookmarked' : ''}" onclick="window._bookmarkPost('${post.id}')">
          ${(bookmarked ? ICONS.bookmarkFilled : ICONS.bookmark) || ICONS.attach}
        </button>
        <button class="btn-post-action btn-action-share" onclick="window._copyPostLink(${jsArg(post.id)}, this)" title="Copiar link do post" aria-label="Copiar link do post">
          ${ICONS.share}
        </button>
      </div>

      <div id="comments-${post.id}" class="post-comments-section" style="display:none;">
        ${renderCommentsSectionHtml(post, false)}
      </div>
    </div>`;
}

// ──────────────────────────────────────────
// POST CREATOR
// ──────────────────────────────────────────

export let creatorState = {
  selectedSong: null,
  selectedPlaylist: null,
  lyricsText: '',
  lyricsSong: '',
  lyricsArt: '',
  rating: 0,
  showLyrics: false
};

export function renderPostCreator(containerEl) {
  const activeUser = Storage.getActiveUser();
  const creatorAvatarHtml = isImageAvatar(activeUser.avatar)
    ? `<img src="${safeUrl(activeUser.avatar)}" alt="${esc(activeUser.name)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`
    : esc(activeUser.avatar || activeUser.name?.[0] || 'U');

  containerEl.innerHTML = `
    <div class="create-post-card">
      <!-- Only on the phone's full-screen composer (body.composing) -->
      <div class="compose-head">
        <button type="button" class="compose-close" onclick="window._closeCompose()" aria-label="Fechar">${ICONS.close}</button>
        <span class="compose-head-title">Novo post</span>
        <span style="width:36px;" aria-hidden="true"></span>
      </div>
      <div class="create-post-top">
        <div class="creator-avatar">${creatorAvatarHtml}</div>
        <div class="creator-fields">
          <textarea id="creator-text" class="create-post-textarea" placeholder="Compartilhe algo..."></textarea>
        </div>
      </div>

      <!-- Attachments — full width, below the top row -->
      <div id="creator-lyrics-attach"    style="display:none"></div>
      <div id="creator-song-attach"      style="display:none"></div>
      <div id="creator-playlist-attach"  style="display:none"></div>
      <div id="creator-image-attach"     style="display:none"></div>
      <div id="creator-video-attach"     style="display:none"></div>
      <div id="creator-poll-attach"      style="display:none"></div>
      <div id="creator-rating-attach"    style="display:none"></div>

      <!-- Separator -->
      <div style="border-top:var(--border);margin-top:12px;"></div>

      <!-- Action bar -->
      <div class="creator-action-bar">
        <div class="creator-attach-btns">
          <button type="button" class="btn-attach btn-attach-icon" title="Música" aria-label="Música" onclick="window._creatorOpenSearch()">${ICONS.music}</button>
          <button type="button" class="btn-attach btn-attach-icon" title="Letra" aria-label="Letra" onclick="window._creatorToggleLyrics()">${ICONS.quote}</button>
          <button type="button" class="btn-attach btn-attach-icon" title="Mídia (foto ou vídeo)" aria-label="Mídia" onclick="window._creatorOpenImagePicker()">${ICONS.image}</button>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <button class="doodle-btn doodle-btn-primary" style="padding:8px 22px;" onclick="window._submitPost()">Postar</button>
        </div>
      </div>
    </div>`;

  const creatorTextEl = containerEl.querySelector('#creator-text');
  attachMentionAutocomplete(creatorTextEl);
  if (creatorTextEl && !creatorTextEl._autoGrowBound) {
    creatorTextEl._autoGrowBound = true;
    const fitHeight = () => {
      creatorTextEl.style.height = 'auto';
      creatorTextEl.style.height = `${Math.min(creatorTextEl.scrollHeight, 320)}px`;
    };
    creatorTextEl.addEventListener('input', fitHeight);
  }
  // Colar mídia (imagem/screenshot ou vídeo) direto na barra de post (Ctrl+V / colar)
  if (creatorTextEl && !creatorTextEl._pasteBound) {
    creatorTextEl._pasteBound = true;
    creatorTextEl.addEventListener('paste', (e) => {
      const items = [...(e.clipboardData?.items || [])];
      const files = items
        .filter(it => it.kind === 'file' && (it.type.startsWith('image/') || it.type.startsWith('video/')))
        .map(it => it.getAsFile())
        .filter(Boolean);
      if (!files.length) return;
      e.preventDefault();
      window._handlePostImageUpload?.({ target: { files } });
    });
  }
  window._pendingCreatorImages = [];
  window._pendingCreatorVideo = null;
  window._pendingCreatorVideoPromise = null;

  let creatorVideoToken = 0;

  window._creatorOpenVideoPicker = () => {
    const inp = document.getElementById('creator-video-file-input');
    if (inp) { inp.value = ''; inp.click(); }
  };

  window._removeCreatorVideo = () => {
    creatorVideoToken += 1;
    if (window._pendingCreatorVideoPreviewUrl) {
      try { URL.revokeObjectURL(window._pendingCreatorVideoPreviewUrl); } catch { /* ignore */ }
      window._pendingCreatorVideoPreviewUrl = '';
    }
    window._pendingCreatorVideo = null;
    window._pendingCreatorVideoPromise = null;
    const el = document.getElementById('creator-video-attach');
    if (el) { el.style.display = 'none'; el.innerHTML = ''; }
  };

  window._handleCreatorVideoSelected = async (event) => {
    const file = event?.target?.files?.[0];
    if (!file) return;
    const token = ++creatorVideoToken;
    const el = document.getElementById('creator-video-attach');

    let meta;
    try {
      meta = await prepareVideoFile(file);
    } catch (err) {
      import('./ui.js').then(u => u.showToast(err?.message || 'Não foi possível ler o vídeo.'));
      return;
    }
    if (token !== creatorVideoToken) {
      try { URL.revokeObjectURL(meta.previewUrl); } catch { /* ignore */ }
      return;
    }
    if (window._pendingCreatorVideoPreviewUrl) {
      try { URL.revokeObjectURL(window._pendingCreatorVideoPreviewUrl); } catch { /* ignore */ }
    }
    window._pendingCreatorVideoPreviewUrl = meta.previewUrl;

    const durLabel = meta.duration > 0 ? formatVideoTime(meta.duration) : '';
    if (el) {
      el.style.display = 'block';
      el.innerHTML = `
        <div class="creator-video-card">
          <div class="creator-video-thumb">
            ${meta.posterDataUrl
          ? `<img src="${safeUrl(meta.posterDataUrl)}" alt="">`
          : `<video src="${safeUrl(meta.previewUrl)}" muted playsinline preload="metadata"></video>`}
            ${durLabel ? `<span class="creator-video-dur">${esc(durLabel)}</span>` : ''}
          </div>
          <div class="creator-video-meta">
            <div class="creator-video-name">${esc(file.name || 'Vídeo')}</div>
            <div class="creator-video-status is-uploading" id="creator-video-status">Enviando vídeo…</div>
          </div>
          <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" onclick="window._removeCreatorVideo()">Remover</button>
        </div>`;
    }

    const uploadTask = uploadVideoFile(file, 'post', meta.posterDataUrl)
      .then(({ url, poster }) => {
        if (token !== creatorVideoToken) return null;
        const vid = {
          url,
          poster: poster || '',
          width: meta.width || 0,
          height: meta.height || 0,
          duration: meta.duration || 0,
        };
        window._pendingCreatorVideo = vid;
        window._pendingCreatorVideoPromise = null;
        const statusEl = document.getElementById('creator-video-status');
        if (statusEl) {
          statusEl.classList.remove('is-uploading');
          statusEl.classList.add('is-ready');
          statusEl.textContent = 'Pronto para postar ✓';
        }
        return vid;
      })
      .catch((err) => {
        if (token !== creatorVideoToken) return null;
        window._pendingCreatorVideo = null;
        window._pendingCreatorVideoPromise = null;
        window._removeCreatorVideo();
        import('./ui.js').then(u => u.showToast(err?.message || 'Erro ao enviar vídeo.'));
        return null;
      });

    window._pendingCreatorVideoPromise = uploadTask;
  };

  // Re-bind creator global handlers
  // "Letra": pick lines from the real lyrics (LRCLIB), read-only preview (no editing the lyrics)
  window._creatorToggleLyrics = () => {
    const current = creatorState.selectedLyricsTrack || window._pendingCreatorSong || null;
    openLyricPicker({
      track: current,
      allowManual: false,
      onPick: ({ lyrics, track }) => renderLyricsAttach(lyrics, track)
    });
  };

  function renderLyricsAttach(lyrics, track) {
    const el = document.getElementById('creator-lyrics-attach');
    if (!el) return;
    creatorState.showLyrics = true;
    creatorState.lyricsText = lyrics;
    creatorState.selectedLyricsTrack = track || null;
    creatorState.lyricsSong = track ? `${track.title} — ${track.artist}` : '';
    creatorState.lyricsArt = track?.artwork || '';
    el.style.display = 'block';
    el.innerHTML = `
      <div class="creator-lyrics-box creator-lyrics-card">
        <div class="creator-lyrics-header">
          <div class="creator-lyrics-kicker">
            ${ICONS.quote}
            <span>Trecho da letra</span>
          </div>
          <div class="creator-lyrics-actions">
            <button type="button" class="btn-attach creator-lyrics-act" onclick="window._creatorToggleLyrics()" title="Trocar trecho">Trocar</button>
            <button type="button" class="btn-attach creator-lyrics-rm" onclick="window._creatorRemoveLyrics()" aria-label="Remover trecho" title="Remover">${ICONS.close}</button>
          </div>
        </div>
        <blockquote class="creator-lyrics-readonly">${esc(lyrics)}</blockquote>
        <input type="hidden" id="creator-lyrics" value="${esc(lyrics)}">
        <div id="creator-lyrics-song-row" class="creator-lyrics-song">
          <div id="creator-lyrics-song-info" style="display:flex;align-items:center;gap:10px;flex:1;min-width:0;">
            ${track ? `
              ${track.artwork ? `<img id="creator-lyrics-preview-img" src="${safeUrl(track.artwork)}" alt="" style="width:40px;height:40px;border-radius:8px;object-fit:cover;flex-shrink:0;">` : ''}
              <div style="min-width:0;flex:1;">
                <div id="creator-lyrics-preview-title" style="font-size:var(--fs-detail);font-weight:700;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(track.title)}</div>
                <div style="font-size:12.5px;color:var(--text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(track.artist)}</div>
              </div>
            ` : `
              <div id="creator-lyrics-preview-title" style="font-size:var(--fs-detail);color:var(--text-2);">Nenhuma música vinculada</div>
            `}
          </div>
        </div>
        <input type="hidden" id="creator-lyrics-song" value="${esc(creatorState.lyricsSong)}">
        <input type="hidden" id="creator-lyrics-art" value="${esc(creatorState.lyricsArt)}">
      </div>`;
  }

  window._setCreatorLyricsSong = (track) => {
    creatorState.lyricsSong = `${track.title} — ${track.artist}`;
    creatorState.lyricsArt = track.artwork;
    creatorState.selectedLyricsTrack = track;

    const songInp = document.getElementById('creator-lyrics-song');
    const artInp = document.getElementById('creator-lyrics-art');
    if (songInp) songInp.value = creatorState.lyricsSong;
    if (artInp) artInp.value = creatorState.lyricsArt;

    // Rebuild the song-info chip to show the cover thumbnail
    const songInfo = document.getElementById('creator-lyrics-song-info');
    if (songInfo) {
      songInfo.innerHTML = `
        <img alt="" id="creator-lyrics-preview-img" src="${safeUrl(track.artwork)}" style="width:42px;height:42px;border-radius:6px;object-fit:cover;flex-shrink:0;border:1px solid var(--purple-accent);">
        <div style="min-width:0;flex:1;">
          <div id="creator-lyrics-preview-title" style="font-size:var(--fs-detail);font-weight:800;color:var(--white);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(creatorState.lyricsSong)}</div>
          <div style="font-size:var(--fs-detail);color:var(--purple-light);">Música vinculada à letra</div>
        </div>`;
    }
  };

  window._creatorRemoveLyrics = () => {
    creatorState.showLyrics = false;
    creatorState.lyricsText = '';
    creatorState.lyricsSong = '';
    creatorState.lyricsArt = '';
    creatorState.selectedLyricsTrack = null;
    const el = document.getElementById('creator-lyrics-attach');
    if (el) {
      el.style.display = 'none';
      el.innerHTML = '';
    }
  };

  window._creatorLyricsChanged = () => {
    creatorState.lyricsText = document.getElementById('creator-lyrics')?.value || '';
    creatorState.lyricsSong = document.getElementById('creator-lyrics-song')?.value || '';
    creatorState.lyricsArt = document.getElementById('creator-lyrics-art')?.value || '';

    const prevTitle = document.getElementById('creator-lyrics-preview-title');
    const prevImg = document.getElementById('creator-lyrics-preview-img');
    if (prevTitle && creatorState.lyricsSong) prevTitle.textContent = creatorState.lyricsSong;
    if (prevImg && creatorState.lyricsArt) prevImg.src = creatorState.lyricsArt;
  };

  window._creatorToggleRating = () => {
    const el = document.getElementById('creator-rating-attach');
    if (!el) return;
    if (el.style.display === 'none' || !el.style.display) {
      el.style.display = 'block';
      renderCreatorRating(el);
    } else {
      el.style.display = 'none';
      creatorState.rating = 0;
    }
  };


  window._creatorOpenImagePicker = () => {
    let inp = document.getElementById('post-img-file-input');
    if (!inp) {
      inp = document.createElement('input');
      inp.type = 'file';
      inp.id = 'post-img-file-input';
      inp.accept = 'image/*,video/mp4,video/webm,video/quicktime,video/*';
      inp.multiple = true;
      inp.style.display = 'none';
      inp.onchange = (ev) => window._handlePostImageUpload(ev);
      document.body.appendChild(inp);
    }
    inp.value = '';
    inp.click();
  };

  window._handlePostImageUpload = (event) => {
    const picked = [...(event.target.files || [])];
    if (!picked.length) return;
    const isVideoFile = (f) => (f.type || '').toLowerCase().startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(f.name || '');
    const videoFile = picked.find(isVideoFile);
    if (videoFile) {
      window.closeDoodleModal?.('post-image-modal');
      window._handleCreatorVideoSelected({ target: { files: [videoFile] } });
      return;
    }
    const room = MAX_POST_IMAGES - (window._pendingCreatorImages || []).length;
    const files = picked.slice(0, Math.max(0, room));
    if (!files.length) { window.showDoodleToast?.(`Um post pode ter até ${MAX_POST_IMAGES} fotos.`); return; }
    Promise.all(files.map(f => compressImage(f).catch(err => { window.showDoodleToast?.(err.message); return null; })))
      .then(urls => urls.filter(Boolean).forEach(u => window._setPostCreatorImage(u, { quiet: true })))
      .then(() => window.closeDoodleModal?.('post-image-modal'));
  };

  // Pictures of the post being written (up to MAX_POST_IMAGES), shown as removable thumbnails
  window._setPostCreatorImage = (url, opts = {}) => {
    const list = window._pendingCreatorImages || (window._pendingCreatorImages = []);
    if (list.length >= MAX_POST_IMAGES) { window.showDoodleToast?.(`Um post pode ter até ${MAX_POST_IMAGES} fotos.`); return; }
    list.push(url);
    // only while the photo is still attached: a late decode must not re-add a removed/published one
    readMediaSize(url).then(size => size && window._pendingCreatorImages?.includes(url) && creatorSizes.set(url, size));
    if (!opts.quiet) window.closeDoodleModal?.('post-image-modal');
    renderCreatorImages();
  };

  window._removeCreatorImage = (index) => {
    const list = window._pendingCreatorImages || [];
    if (index === undefined) list.length = 0; else list.splice(index, 1);
    forgetCreatorSizes(list);
    renderCreatorImages();
  };
}

const MAX_POST_IMAGES = 4;
const creatorSizes = new Map(); // picked photo url -> { width, height }, read while the post is written

/** Width/height of a photo picked in the composer, or {} if it hasn't decoded (the card falls back to 4/3). */
export const creatorImageSize = (url) => creatorSizes.get(url) || {};

/** Drops the sizes of photos no longer attached (keys are whole data URLs: hundreds of KB each). */
export function forgetCreatorSizes(attached = []) {
  for (const url of creatorSizes.keys()) if (!attached.includes(url)) creatorSizes.delete(url);
}

/**
 * Inline style that gives a single post photo its own shape before it loads: the box follows the photo's
 * proportion and narrows so its height stays under --post-photo-max (polish.css). Past 3:4 (tall) or 2:1
 * (wide) the box stops at that limit (Threads/X style) and object-fit: cover fills it without letterbox bars.
 */
export function postPhotoStyle(post) {
  if (!(post.width > 0 && post.height > 0)) return '';
  const r = post.width / post.height;
  // Preserve full natural aspect ratio (only clamp extreme slivers) so photos aren't cropped
  const [w, h] = r < 0.45 ? [9, 20] : r > 3.2 ? [16, 5] : [post.width, post.height];
  return `aspect-ratio: ${w} / ${h}; width: min(100%, calc(var(--post-photo-max, 540px) * ${w} / ${h})); min-height: 0`;
}

function renderCreatorImages() {
  const list = window._pendingCreatorImages || [];
  const el = document.getElementById('creator-image-attach');
  if (!el) return;
  el.style.display = list.length ? 'block' : 'none';
  el.innerHTML = list.length ? `
    <div class="creator-images">
      ${list.map((url, i) => `
        <div class="creator-image-thumb">
          <img src="${safeUrl(url)}" alt="Foto ${i + 1} do post">
          <button type="button" onclick="window._removeCreatorImage(${i})" aria-label="Tirar a foto ${i + 1}" title="Tirar foto"><span class="ui-icon" aria-hidden="true">${ICONS.close}</span></button>
        </div>`).join('')}
      ${list.length < MAX_POST_IMAGES ? `<button type="button" class="creator-image-add" onclick="window._creatorOpenImagePicker()" aria-label="Adicionar mais fotos">${ICONS.plus}</button>` : ''}
    </div>` : '';
}

function renderCreatorRating(el) {
  const currentRating = creatorState.rating || 0;
  const presets = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0];

  el.innerHTML = `
    <div class="creator-rating-row" style="display:flex;flex-direction:column;gap:8px;background:var(--bg-surface);border:1px solid var(--purple-accent);border-radius:var(--radius-md);padding:10px 12px;margin-top:8px;">
      <div style="display:flex;align-items:center;justify-content:space-between;width:100%;">
        <span class="form-label" style="margin:0;font-weight:800;color:var(--white);">Nota para a música:</span>
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="rating-value-badge" style="font-size:var(--fs-detail);font-weight:800;color:var(--star);background:color-mix(in srgb, var(--star) 12%, transparent);padding:2px 8px;border-radius:var(--radius-pill);border:1px solid color-mix(in srgb, var(--star) 30%, transparent);display:inline-flex;align-items:center;gap:4px;">
            ${currentRating > 0 ? `${getStarSVG(1, 14)} <span>${currentRating.toFixed(1)}</span>` : 'Sem nota'}
          </span>
          ${currentRating > 0 ? `<button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" style="font-size:var(--fs-detail);padding:2px 6px;" onclick="window._pickStar(0)">Limpar</button>` : ''}
        </div>
      </div>

      <!-- 5 Interactive Stars with Half-Star Click Zones -->
      <div id="creator-stars-row" style="display:flex;gap:6px;align-items:center;padding:4px 0;">
        ${[1, 2, 3, 4, 5].map(n => {
    const fill = currentRating >= n ? 1 : (currentRating >= n - 0.5 ? 0.5 : 0);
    return `
            <div style="position:relative;display:inline-block;cursor:pointer;line-height:0;" title="${n - 0.5} ou ${n}">
              ${getStarSVG(fill, 28)}
              <!-- Left half click target (.5) -->
              <div onclick="window._pickStar(${n - 0.5})" style="position:absolute;top:0;left:0;width:50%;height:100%;z-index:2;" title="Nota ${n - 0.5}"></div>
              <!-- Right half click target (.0) -->
              <div onclick="window._pickStar(${n})" style="position:absolute;top:0;right:0;width:50%;height:100%;z-index:2;" title="Nota ${n}.0"></div>
            </div>`;
  }).join('')}
      </div>

      <!-- Quick Decimal Rating Preset Pills -->
      <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">
        ${presets.map(p => `
          <button type="button" class="rating-preset-btn${currentRating === p ? ' active' : ''}" onclick="window._pickStar(${p})" style="padding:2px 6px;font-size:var(--fs-detail);background:${currentRating === p ? 'var(--accent-soft)' : 'var(--bg-card)'};border:1px solid ${currentRating === p ? 'var(--accent)' : 'var(--border)'};color:${currentRating === p ? 'var(--accent)' : 'var(--muted)'};border-radius:4px;cursor:pointer;">
            ${p.toFixed(1)}
          </button>
        `).join('')}
      </div>
    </div>`;

  window._pickStar = (val) => {
    creatorState.rating = val;
    renderCreatorRating(el);
  };
}

// ──────────────────────────────────────────
// FEED RENDERING
// ──────────────────────────────────────────

/** What the feed of this filter draws (visible) and what waits behind the "novos posts" pill (buffered). */
export const feedView = (filterMode) =>
  applyCut(sortNewest(Storage.getFeedPosts(filterMode)), getCut(filterMode), p => Storage.isBlocked(p.authorId));

export function renderFeed(container, filterMode = 'all') {
  const posts = feedView(filterMode).visible;
  remember(filterMode, posts);
  const activeUser = Storage.getActiveUser();

  if (!posts.length) {
    container.innerHTML = `<div class="empty-state"><div class="empty-state-title">Nada por aqui ainda</div><div class="empty-state-sub">${filterMode === 'following' ? 'Siga alguém para ver os posts deles.' : 'Seja o primeiro a postar algo!'}</div></div>`;
    return;
  }

  // Drawn in pages: the first cards show up right away and the rest come in as you scroll.
  // A refresh keeps however many were already on screen (and the scroll position with them).
  const shown = Math.max(FEED_PAGE, Number(container.dataset.shown) || 0);
  const first = posts.slice(0, shown);
  container.dataset.shown = String(first.length);
  container.innerHTML = `<div class="feed-posts-list">${first.map(p => renderPostCard(p)).join('')}</div>`;
  attachFeedPager(container, posts);
  // Outside-click closing of option dropdowns is bound once in app.js (bindGlobalHandlers)
}

const FEED_PAGE = 15;
const feedPagers = new WeakMap(); // container → IntersectionObserver

function attachFeedPager(container, posts) {
  feedPagers.get(container)?.disconnect();
  if (Number(container.dataset.shown) >= posts.length) return;
  const list = container.querySelector('.feed-posts-list');
  const sentinel = document.createElement('div');
  sentinel.className = 'feed-sentinel';
  sentinel.setAttribute('aria-hidden', 'true');
  container.appendChild(sentinel);
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some(e => e.isIntersecting)) return;
    const from = Number(container.dataset.shown) || 0;
    const next = posts.slice(from, from + FEED_PAGE);
    list.insertAdjacentHTML('beforeend', next.map(p => renderPostCard(p)).join(''));
    container.dataset.shown = String(from + next.length);
    if (from + next.length >= posts.length) { observer.disconnect(); sentinel.remove(); }
  }, { rootMargin: '900px 0px' }); // start well before the end so scrolling never hits a gap
  observer.observe(sentinel);
  feedPagers.set(container, observer);
}

// ──────────────────────────────────────────
// POST MAXIMIZATION & RICH COMMENTS HANDLERS
// ──────────────────────────────────────────

window._pendingCommentAttachments = window._pendingCommentAttachments || {};

function updateCommentPendingBox(postId) {
  const data = (window._pendingCommentAttachments && window._pendingCommentAttachments[postId]) || {};
  const cards = document.querySelectorAll(`.post-card[data-post-id="${postId}"]`);
  const hasAttach = Boolean(data.song || data.imageUrl || data.gifUrl || data.video);

  cards.forEach(card => {
    const box = card.querySelector('.comment-pending-attach-box');
    if (!box) return;

    if (!hasAttach) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }

    box.style.display = 'flex';
    box.style.flexDirection = 'column';
    box.style.gap = '10px';
    box.style.marginTop = '10px';
    box.style.marginBottom = '6px';
    box.innerHTML = `
    ${data.song ? `
      <div class="post-attached-song" style="margin:0;">
        <div class="post-song-info">
          ${vinylStage(data.song, { coverClass: 'post-song-cover' })}
          <div class="post-song-meta">
            <div class="post-song-title">${esc(data.song.title)}</div>
            <div class="post-song-artist">${esc(data.song.artist)}</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
          <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" ${playAttr(data.song)} onclick="window._playTrack(${jsArg(data.song)})" title="Ouvir prévia">${playIcon(data.song)}</button>
          <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" onclick="window._removeCommentAttachment('${postId}', 'song')" style="width:32px;height:32px;background:transparent;color:var(--text-2);" title="Remover música" aria-label="Remover música">${ICONS.close}</button>
        </div>
      </div>` : ''}

    ${data.imageUrl ? `
      <div style="position:relative;display:inline-block;max-width:340px;border-radius:10px;overflow:hidden;border:1.5px solid color-mix(in srgb, var(--accent) 60%, transparent);box-shadow:0 4px 14px rgba(0,0,0,0.3);background:#000;">
        <img src="${safeUrl(data.imageUrl)}" alt="Prévia da imagem" style="width:100%;max-height:240px;object-fit:cover;display:block;">
        <div style="position:absolute;top:8px;left:8px;background:rgba(0,0,0,0.75);backdrop-filter:blur(4px);padding:3px 8px;border-radius:6px;font-size:var(--fs-detail);color:var(--accent);font-weight:800;">
          <span class="ui-icon" aria-hidden="true">${ICONS.image}</span> Imagem anexada
        </div>
        <button type="button" onclick="window._removeCommentAttachment('${postId}', 'imageUrl')" style="position:absolute;top:8px;right:8px;background:rgba(0,0,0,0.75);border:1px solid var(--tint-3);color:#fff;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;cursor:pointer;font-size:var(--fs-detail);font-weight:900;" title="Remover imagem" aria-label="Remover imagem"><span class="ui-icon" aria-hidden="true">${ICONS.close}</span></button>
      </div>` : ''}

    ${data.gifUrl ? `
      <div style="position:relative;display:inline-block;max-width:340px;border-radius:10px;overflow:hidden;border:1.5px solid color-mix(in srgb, var(--star) 70%, transparent);box-shadow:0 4px 14px rgba(0,0,0,0.3);background:#000;">
        <img src="${safeUrl(data.gifUrl)}" alt="Prévia do GIF" style="width:100%;max-height:240px;object-fit:cover;display:block;">
        <div style="position:absolute;top:8px;left:8px;background:rgba(0,0,0,0.75);backdrop-filter:blur(4px);padding:3px 8px;border-radius:6px;font-size:var(--fs-detail);color:var(--star);font-weight:800;">
          GIF anexado
        </div>
        <button type="button" onclick="window._removeCommentAttachment('${postId}', 'gifUrl')" style="position:absolute;top:8px;right:8px;background:rgba(0,0,0,0.75);border:1px solid var(--tint-3);color:#fff;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;cursor:pointer;font-size:var(--fs-detail);font-weight:900;" title="Remover GIF" aria-label="Remover GIF"><span class="ui-icon" aria-hidden="true">${ICONS.close}</span></button>
      </div>` : ''}

    ${data.video ? `
      <div class="creator-video-card" style="margin-top:0;">
        <div class="creator-video-thumb">
          ${data.video.poster ? `<img src="${safeUrl(data.video.poster)}" alt="">` : `<video src="${safeUrl(data.video.url)}" muted playsinline preload="metadata"></video>`}
          ${data.video.duration > 0 ? `<span class="creator-video-dur">${esc(formatVideoTime(data.video.duration))}</span>` : ''}
        </div>
        <div class="creator-video-meta">
          <div class="creator-video-name">Vídeo</div>
          <div class="creator-video-status ${data.videoUploading ? 'is-uploading' : 'is-ready'}">${data.videoUploading ? 'Enviando vídeo…' : 'Pronto ✓'}</div>
        </div>
        <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" onclick="window._removeCommentAttachment('${postId}', 'video')" aria-label="Remover vídeo">${ICONS.close}</button>
      </div>` : ''}
    `;
  });
}

// Opened for an attachment: shown the way the comment button shows it, so its next tap closes it
function showCommentsSection(el) {
  if (!el) return;
  el.style.display = 'flex';
  el.dataset.open = 'true';
}

window._openCommentMusicSearch = (postId) => {
  const el = document.getElementById(`comments-${postId}`);
  showCommentsSection(el);
  import('./ui.js').then(u => u.openSearchModalForComment(postId));
};

const GIPHY_API_KEY = 'sXpGFDGZs0Dv1mmNFvYaGUvYwKX0PWIh';
let activeGifCategory = 'all';
let gifSearchTimeout = null;

async function queryGifApi(term = '', category = 'all') {
  try {
    let url = '';
    const cleanTerm = (term || '').trim();
    if (cleanTerm) {
      url = `https://api.giphy.com/v1/gifs/search?api_key=${GIPHY_API_KEY}&q=${encodeURIComponent(cleanTerm)}&limit=24&rating=g`;
    } else if (category && category !== 'all') {
      const catMap = {
        dance: 'dance music',
        rock: 'rock music guitar',
        dj: 'dj vinyl headphones',
        cat: 'cat vibing music',
        sing: 'singing concert',
        react: 'reaction celebration'
      };
      const catQuery = catMap[category] || category;
      url = `https://api.giphy.com/v1/gifs/search?api_key=${GIPHY_API_KEY}&q=${encodeURIComponent(catQuery)}&limit=24&rating=g`;
    } else {
      url = `https://api.giphy.com/v1/gifs/trending?api_key=${GIPHY_API_KEY}&limit=24&rating=g`;
    }

    const res = await fetch(url);
    if (!res.ok) throw new Error('API error: ' + res.status);
    const data = await res.json();
    if (Array.isArray(data.data) && data.data.length > 0) {
      return data.data.map(item => ({
        title: item.title || 'GIF',
        url: item.images?.fixed_height?.url || item.images?.original?.url || item.images?.downsized?.url
      })).filter(g => Boolean(g.url));
    }
  } catch (err) {
    console.warn('GIF API query failed, fallback to local list:', err);
  }

  // Fallback to local MUSIC_GIFS
  let fallback = MUSIC_GIFS;
  if (category && category !== 'all') {
    fallback = fallback.filter(g => g.category === category);
  }
  if (term.trim()) {
    const q = term.trim().toLowerCase();
    fallback = fallback.filter(g => g.title.toLowerCase().includes(q));
  }
  return fallback;
}

window._openCommentGifPicker = (postId) => {
  const modal = document.getElementById('comment-gif-modal');
  const body = document.getElementById('comment-gif-modal-body');
  if (!modal || !body) return;

  activeGifCategory = 'all';

  const categories = [
    { id: 'all', label: 'Em alta' },
    { id: 'dance', label: 'Dança' },
    { id: 'rock', label: 'Rock' },
    { id: 'dj', label: 'DJ e fones' },
    { id: 'cat', label: 'Gatos' },
    { id: 'sing', label: 'Cantando' },
    { id: 'react', label: 'Reações' }
  ];

  const renderGridItems = (gifs) => {
    if (!gifs || !gifs.length) {
      return `<div style="grid-column:1/-1;text-align:center;padding:30px 10px;color:var(--muted);font-size:var(--fs-detail);">Nenhum GIF encontrado para essa pesquisa. Tente outro termo ou cole o link abaixo.</div>`;
    }
    return gifs.map(g => `
      <div class="gif-picker-item" onclick="window._setCommentGif('${postId}', ${jsArg(g.url)})" title="Clique para anexar">
        <img src="${safeUrl(g.url)}" alt="" loading="lazy" decoding="async">
      </div>
    `).join('');
  };

  body.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <!-- Search Input -->
      <div style="position:relative;">
        <input class="doodle-input" id="gif-search-input" placeholder="Pesquisar qualquer GIF (ex: rock, dança, cat, beyonce...)" style="width:100%;font-size:var(--fs-detail);padding-right:34px;" oninput="window._handleGifSearchInput('${postId}')">
        <div id="gif-search-spinner" style="position:absolute;right:10px;top:50%;transform:translateY(-50%);display:none;font-size:var(--fs-detail);color:var(--purple-light);">⏳</div>
      </div>

      <!-- Categories Chips -->
      <div style="display:flex;gap:6px;overflow-x:auto;padding-bottom:4px;" class="hide-scrollbar">
        ${categories.map(cat => `
          <button type="button" class="doodle-btn doodle-btn-sm ${cat.id === 'all' ? 'doodle-btn-primary' : 'doodle-btn-secondary'} gif-cat-btn" data-cat="${cat.id}" style="padding:4px 12px;font-size:var(--fs-detail);white-space:nowrap;border-radius:16px;" onclick="window._handleGifCategoryChange('${cat.id}', '${postId}')">
            ${esc(cat.label)}
          </button>
        `).join('')}
      </div>
      
      <!-- Direct Custom URL option -->
      <div style="display:flex;gap:6px;">
        <input class="doodle-input" id="custom-gif-url-input" placeholder="Ou cole a URL direta de qualquer GIF (.gif)..." style="flex:1;font-size:var(--fs-detail);">
        <button class="doodle-btn doodle-btn-secondary doodle-btn-sm" onclick="const u=document.getElementById('custom-gif-url-input').value.trim();if(u)window._setCommentGif('${postId}', u)">Anexar</button>
      </div>

      <!-- Grid Container -->
      <div id="gif-grid-container" class="gif-picker-grid">
        <div style="grid-column:1/-1;text-align:center;padding:30px 10px;color:var(--purple-light);font-size:var(--fs-detail);">Carregando acervo de GIFs...</div>
      </div>
    </div>
  `;

  // Initial load
  queryGifApi('', 'all').then(gifs => {
    const grid = document.getElementById('gif-grid-container');
    if (grid) grid.innerHTML = renderGridItems(gifs);
  });

  window._handleGifSearchInput = (pId) => {
    const spinner = document.getElementById('gif-search-spinner');
    if (spinner) spinner.style.display = 'block';

    if (gifSearchTimeout) clearTimeout(gifSearchTimeout);
    gifSearchTimeout = setTimeout(async () => {
      const q = document.getElementById('gif-search-input')?.value || '';
      const gifs = await queryGifApi(q, activeGifCategory);
      const grid = document.getElementById('gif-grid-container');
      if (grid) grid.innerHTML = renderGridItems(gifs);
      if (spinner) spinner.style.display = 'none';
    }, 320);
  };

  window._handleGifCategoryChange = async (catId, pId) => {
    activeGifCategory = catId;
    document.querySelectorAll('.gif-cat-btn').forEach(btn => {
      if (btn.dataset.cat === catId) {
        btn.className = 'doodle-btn doodle-btn-sm doodle-btn-primary gif-cat-btn';
      } else {
        btn.className = 'doodle-btn doodle-btn-sm doodle-btn-secondary gif-cat-btn';
      }
    });

    const input = document.getElementById('gif-search-input');
    if (input) input.value = '';

    const grid = document.getElementById('gif-grid-container');
    if (grid) grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:30px 10px;color:var(--purple-light);font-size:var(--fs-detail);">Carregando...</div>';

    const gifs = await queryGifApi('', catId);
    if (grid) grid.innerHTML = renderGridItems(gifs);
  };

  if (window.openDoodleModal) window.openDoodleModal('comment-gif-modal');
};

window._openCommentImagePicker = (postId) => {
  let inp = document.getElementById('comment-img-file-input');
  if (!inp) {
    inp = document.createElement('input');
    inp.type = 'file';
    inp.id = 'comment-img-file-input';
    inp.accept = 'image/*,video/mp4,video/webm,video/quicktime,video/*';
    inp.style.display = 'none';
    document.body.appendChild(inp);
  }
  inp.onchange = (ev) => window._handleCommentImageUpload(ev, postId);
  inp.value = '';
  inp.click();
};

window._setCommentSong = (postId, track) => {
  window._pendingCommentAttachments[postId] = window._pendingCommentAttachments[postId] || {};
  window._pendingCommentAttachments[postId].song = track;

  const el = document.getElementById(`comments-${postId}`);
  showCommentsSection(el);

  updateCommentPendingBox(postId);

  const input = document.getElementById(`comment-input-${postId}`);
  if (input) input.focus();
};

window._setCommentImage = (postId, imgUrl) => {
  window._pendingCommentAttachments[postId] = window._pendingCommentAttachments[postId] || {};
  window._pendingCommentAttachments[postId].imageUrl = imgUrl;
  if (window.closeDoodleModal) window.closeDoodleModal('comment-image-modal');

  const el = document.getElementById(`comments-${postId}`);
  showCommentsSection(el);

  updateCommentPendingBox(postId);
};

window._setCommentGif = (postId, gifUrl) => {
  window._pendingCommentAttachments[postId] = window._pendingCommentAttachments[postId] || {};
  window._pendingCommentAttachments[postId].gifUrl = gifUrl;
  if (window.closeDoodleModal) window.closeDoodleModal('comment-gif-modal');

  const el = document.getElementById(`comments-${postId}`);
  showCommentsSection(el);

  updateCommentPendingBox(postId);
};

window._removeCommentAttachment = (postId, type) => {
  if (window._pendingCommentAttachments[postId]) {
    delete window._pendingCommentAttachments[postId][type];
  }
  updateCommentPendingBox(postId);
};

window._handleCommentImageUpload = async (event, postId) => {
  const file = event.target.files?.[0];
  if (!file) return;

  const isVideo = (file.type || '').toLowerCase().startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(file.name || '');
  if (isVideo) {
    window._pendingCommentAttachments[postId] = window._pendingCommentAttachments[postId] || {};
    let meta;
    try {
      meta = await prepareVideoFile(file);
    } catch (err) {
      window.showDoodleToast?.(err?.message || 'Não foi possível ler o vídeo.');
      return;
    }
    window._pendingCommentAttachments[postId].videoUploading = true;
    window._pendingCommentAttachments[postId].video = { url: meta.previewUrl, poster: meta.posterDataUrl || '', width: meta.width, height: meta.height, duration: meta.duration };
    const el = document.getElementById(`comments-${postId}`);
    showCommentsSection(el);
    updateCommentPendingBox(postId);
    try {
      const { url, poster } = await uploadVideoFile(file, 'comment', meta.posterDataUrl);
      try { URL.revokeObjectURL(meta.previewUrl); } catch { /* ignore */ }
      if (!window._pendingCommentAttachments[postId]?.video) return;
      window._pendingCommentAttachments[postId].video = { url, poster: poster || '', width: meta.width || 0, height: meta.height || 0, duration: meta.duration || 0 };
      window._pendingCommentAttachments[postId].videoUploading = false;
      updateCommentPendingBox(postId);
    } catch (err) {
      try { URL.revokeObjectURL(meta.previewUrl); } catch { /* ignore */ }
      delete window._pendingCommentAttachments[postId]?.video;
      delete window._pendingCommentAttachments[postId]?.videoUploading;
      updateCommentPendingBox(postId);
      window.showDoodleToast?.(err?.message || 'Erro ao enviar vídeo.');
    }
    return;
  }

  compressImage(file, 960)
    .then(url => window._setCommentImage(postId, url))
    .catch(err => window.showDoodleToast?.(err.message));
};

window._showPostPeople = (postId, kind) => {
  document.querySelectorAll('.post-options-dropdown').forEach(d => setPopover(d, false));
  const post = Storage.getPostById(postId);
  if (!post) return;
  const ids = [...(kind === 'reposts' ? post.reposts : post.likes) || []].reverse(); // most recent first
  import('./profile.js').then(m => m.renderPeopleListModal(
    kind === 'reposts' ? 'Repostado por' : 'Curtido por', ids,
    kind === 'reposts' ? 'Ninguém repostou ainda.' : 'Ninguém curtiu ainda.'));
};

window._showCommentLikes = (postId, commentId) => {
  const post = Storage.getPostById(postId);
  const comment = post?.comments?.find(c => c.id === commentId);
  if (!comment) return;
  const ids = [...(comment.likes || [])].reverse();
  import('./profile.js').then(m => m.renderPeopleListModal('Curtido por', ids, 'Ninguém curtiu este comentário ainda.'));
};

window._likeComment = (postId, commentId, btn) => {
  const comment = Storage.toggleLikeComment(postId, commentId);
  if (!comment || !btn) return;
  const liked = comment.likes.includes(Storage.getActiveUserId());
  btn.classList.toggle('liked', liked);
  btn.setAttribute('aria-pressed', String(liked));
  btn.setAttribute('aria-label', liked ? 'Descurtir comentário' : 'Curtir comentário');
  btn.innerHTML = liked ? ICONS.heartFilled : ICONS.heartEmpty;
  popIcon(btn);
  const countBtn = btn.parentElement?.querySelector('.comment-like-count-btn');
  if (countBtn) {
    const n = comment.likes.length;
    countBtn.hidden = !n;
    countBtn.setAttribute('aria-label', `Ver quem curtiu (${n})`);
    if (n) rollNumber(countBtn, n, liked ? 1 : -1);
    else countBtn.textContent = '';
  }
};

let pendingDeleteCommentTarget = null;

window._deleteComment = (postId, commentId) => {
  pendingDeleteCommentTarget = { postId, commentId };
  const btn = document.getElementById('confirm-delete-comment-btn');
  if (btn) {
    btn.onclick = () => {
      if (pendingDeleteCommentTarget) {
        const { postId: pId, commentId: cId } = pendingDeleteCommentTarget;
        const ok = Storage.deleteComment(pId, cId, { force: auth.isAdmin });
        if (ok) {
          refreshCommentsDisplay(pId);
          import('./ui.js').then(u => u.showToast('Comentário excluído com sucesso!'));
        }
      }
      if (window.closeDoodleModal) window.closeDoodleModal('delete-comment-modal');
      pendingDeleteCommentTarget = null;
    };
  }
  if (window.openDoodleModal) window.openDoodleModal('delete-comment-modal');
};

export function refreshCommentsDisplay(postId) {
  const updatedPost = Storage.getPostById(postId);
  if (!updatedPost) return;
  const updatedCount = (updatedPost.comments || []).length;

  const cards = document.querySelectorAll(`.post-card[data-post-id="${postId}"]`);
  cards.forEach(card => {
    const listEl = card.querySelector('.comments-list');
    if (listEl) {
      listEl.innerHTML = renderCommentThreadHtml(updatedPost.comments, postId);
    }
    const countEl = card.querySelector('.btn-post-action .comment-count');
    if (countEl) countEl.textContent = updatedCount;
  });
}

const isPhoneLayout = () => matchMedia('(max-width: 768px)').matches;

window._toggleComments = (postId, btn, event) => {
  if (event) event.stopPropagation();
  // On a phone the post opens on its own screen with the comments, like on X
  if (isPhoneLayout() && !btn?.closest('#post-view')) { window._openPostView(postId, { from: btn?.closest('.post-card')?.querySelector('.post-song-cover') }); return; }

  let postCard = btn ? btn.closest('.post-card') : null;
  if (!postCard) {
    const cards = Array.from(document.querySelectorAll(`.post-card[data-post-id="${postId}"]`));
    postCard = cards.find(c => c.offsetParent !== null && !c.closest('.tab-view-content:not(.active)')) || cards[0];
  }
  if (!postCard) return;

  const commentsSection = postCard.querySelector('.post-comments-section');
  if (!commentsSection) return;

  const isHidden = !isCollapseOpen(commentsSection);
  // Opens and closes like an accordion: the posts below move with it instead of jumping
  toggleCollapse(commentsSection, isHidden, 'flex');
  if (btn) {
    btn.classList.toggle('commented', isHidden);
    const icon = btn.querySelector('svg');
    if (icon) icon.outerHTML = isHidden ? ICONS.chatFilled : ICONS.chat;
  }
  if (isHidden) attachMentionAutocomplete(commentsSection.querySelector('input[id^="comment-input-"]'));

  if (isHidden) {
    const input = commentsSection.querySelector('.doodle-input');
    if (input && !matchMedia('(pointer: coarse)').matches) setTimeout(() => input.focus(), 50); // on a phone, focusing would pop the keyboard just to read comments
  }
};

function visiblePostCard(postId, el) {
  const card = el ? el.closest('.post-card') : null;
  if (card) return card;
  const cards = Array.from(document.querySelectorAll(`.post-card[data-post-id="${postId}"]`));
  return cards.find(c => c.offsetParent !== null && !c.closest('.tab-view-content:not(.active)')) || cards[0] || null; // kept hidden tabs keep an offsetParent
}

// Who the comment being written answers, per post: { parentId, name }
const commentReplyTarget = {};

function paintReplyBanner(postId, postCard) {
  const target = commentReplyTarget[postId];
  (postCard ? [postCard] : document.querySelectorAll(`.post-card[data-post-id="${postId}"]`)).forEach(card => {
    const banner = card.querySelector('.comment-reply-banner');
    if (!banner) return;
    banner.hidden = !target;
    banner.innerHTML = target ? `
      <span>Respondendo a <strong>${esc(target.name)}</strong></span>
      <button type="button" class="comment-reply-cancel" aria-label="Cancelar resposta" onclick="window._cancelCommentReply('${esc(postId)}', this)"><span class="ui-icon" aria-hidden="true">${ICONS.close}</span></button>` : '';
    const input = card.querySelector('input[id^="comment-input-"]');
    if (input) input.placeholder = target ? `Responder ${target.name}...` : 'Escreva um comentário...';
  });
}

window._replyToComment = (postId, commentId, btn) => {
  const post = Storage.getPostById(postId);
  const comment = post?.comments?.find(c => c.id === commentId);
  if (!comment) return;
  // Replies stay one level deep: answering a reply goes under the same comment, @mentioning who wrote it
  const parent = (comment.parentId && post.comments.find(c => c.id === comment.parentId)) || comment;
  commentReplyTarget[postId] = { parentId: parent.id, name: comment.userName || 'Alguém' };
  const postCard = visiblePostCard(postId, btn);
  const section = postCard?.querySelector('.post-comments-section');
  if (section && !isCollapseOpen(section)) window._toggleComments(postId, btn);
  paintReplyBanner(postId, postCard);
  const input = postCard?.querySelector('input[id^="comment-input-"]');
  if (!input) return;
  const handle = (Storage.getAllUsers().find(u => u.id === comment.userId)?.handle || '').replace(/^@/, '');
  const me = Storage.getActiveUserId();
  if (comment !== parent && handle && comment.userId !== me && !input.value.includes('@' + handle)) {
    input.value = `@${handle} ${input.value.replace(/^\s+/, '')}`;
  }
  attachMentionAutocomplete(input);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
};

window._cancelCommentReply = (postId, el) => {
  if (!commentReplyTarget[postId]) return;
  delete commentReplyTarget[postId];
  paintReplyBanner(postId, visiblePostCard(postId, el));
};

window._submitRichComment = (postId, btn) => {
  const postCard = visiblePostCard(postId, btn);
  const inputEl = postCard ? postCard.querySelector(`input[id^="comment-input-"]`) : document.getElementById(`comment-input-${postId}`);
  const text = inputEl?.value?.trim() || '';
  window._pendingCommentAttachments = window._pendingCommentAttachments || {};
  const attach = window._pendingCommentAttachments[postId] || {};

  if (attach.videoUploading) {
    import('./ui.js').then(u => u.showToast('Aguarde o vídeo terminar de enviar…'));
    return;
  }
  if (!text && !attach.song && !attach.imageUrl && !attach.gifUrl && !attach.video) return;

  const newComment = Storage.addCommentToPost(postId, {
    text,
    song: attach.song || null,
    imageUrl: attach.imageUrl || '',
    gifUrl: attach.gifUrl || '',
    video: attach.video || null,
    parentId: commentReplyTarget[postId]?.parentId || null
  });

  if (newComment) {
    if (inputEl) inputEl.value = '';
    if (commentReplyTarget[postId]) {
      delete commentReplyTarget[postId];
      paintReplyBanner(postId);
    }

    window._pendingCommentAttachments[postId] = {};
    updateCommentPendingBox(postId);

    refreshCommentsDisplay(postId);

    import('./ui.js').then(u => u.showToast('Comentário enviado!'));
  }
};

// Lyric of the day: see dailyLyric.js

// ──────────────────────────────────────────
// TRENDING WIDGET (LAST.FM CHARTS API)
// ──────────────────────────────────────────

let cachedTrendingList = null;

export async function renderTrendingWidget(container) {
  if (!container) return;

  if (cachedTrendingList) {
    drawTrendingHtml(container, cachedTrendingList);
    return;
  }

  container.innerHTML = `
    <div style="padding:14px;text-align:center;color:var(--purple-light);font-size:var(--fs-detail);">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="animation:spin 1s linear infinite;display:inline-block;vertical-align:middle;margin-right:4px;"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>
      Carregando músicas em alta…
    </div>`;

  try {
    const tracks = await fetchLastFmTrendingTracks(5);
    if (tracks.some(t => t.artwork)) cachedTrendingList = tracks;
    drawTrendingHtml(container, tracks);
  } catch (err) {
    container.innerHTML = `<div class="notif-empty" style="padding:12px">Não foi possível carregar tendências no momento.</div>`;
  }
}

window._trendingCoverFailed = (img) => {
  const span = document.createElement('span');
  span.className = 'trending-cover trending-cover-empty';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = ICONS.disc;
  img.replaceWith(span);
};

function drawTrendingHtml(container, tracks) {
  if (!tracks || !tracks.length) {
    container.innerHTML = `<div class="notif-empty" style="padding:12px">Sem dados de tendências.</div>`;
    return;
  }

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:1px;">
      ${tracks.map((s, i) => {
    const art = safeUrl(s.artwork);
    const coverHtml = art
      ? `<img class="trending-cover" src="${art}" alt="" loading="lazy" decoding="async" onerror="window._trendingCoverFailed(this)">`
      : `<span class="trending-cover trending-cover-empty" aria-hidden="true">${ICONS.disc}</span>`;
    return `
        <div class="trending-item" style="cursor:pointer;" onclick="window._playTrack(${jsArg(s)})" title="Ouvir prévia de ${esc(s.title)}">
          <span class="trending-rank">#${i + 1}</span>
          ${coverHtml}
          <div class="trending-info">
            <div class="trending-title">${esc(s.title)}</div>
            <div class="trending-artist" onclick="event.stopPropagation();window._searchArtistInCatalog(${jsArg(s.artist)})" style="cursor:pointer;" title="Ver mais de ${esc(s.artist)}">${esc(s.artist)}</div>
          </div>
          <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" style="padding:3px 6px;color:var(--purple-light);border-radius:50%;" onclick="event.stopPropagation();window._playTrack(${jsArg(s)})">
            ${ICONS.play}
          </button>
        </div>`;
  }).join('')}
    </div>`;
}

// ──────────────────────────────────────────
// FRIENDS WIDGET (online simulation)
// ──────────────────────────────────────────

export function renderFriendsWidget(container) {
  const activeUser = Storage.getActiveUser();
  const following = Storage.getFollowing(activeUser.id);
  const users = Storage.getAllUsers().filter(u => following.includes(u.id))
    .map(u => ({ u, p: presenceOf(u) }))
    // Online first, then whoever was seen most recently
    .sort((a, b) => (b.p.online - a.p.online) || (new Date(b.u.lastSeenAt || 0) - new Date(a.u.lastSeenAt || 0)) || a.u.name.localeCompare(b.u.name));

  if (!users.length) {
    container.innerHTML = `<div class="notif-empty" style="padding:14px;font-size:var(--fs-detail);text-align:center;">Você ainda não segue ninguém.</div>`;
    return;
  }

  container.innerHTML = users.map(({ u, p }) => {
    const isImage = isImageAvatar(u.avatar);
    const avatarHtml = isImage
      ? `<img class="friend-avatar" src="${safeUrl(u.avatar)}" alt="${esc(u.name)}" style="width:30px;height:30px;min-width:30px;aspect-ratio:1/1;border-radius:50%;object-fit:cover;flex-shrink:0;">`
      : `<div class="friend-avatar" style="width:30px;height:30px;min-width:30px;aspect-ratio:1/1;border-radius:50%;background:var(--purple-dark);color:var(--purple-light);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:var(--fs-detail);border:1px solid var(--purple-mid);flex-shrink:0;">${esc(u.avatar || u.name[0])}</div>`;
    const lfm = lastFmUserOf(u);
    const sub = p.known ? p.label : (u.status || u.handle || '');

    return `
      <div class="friend-item" onclick="window._goToProfile('${u.id}')" style="display:flex;align-items:center;gap:10px;padding:8px 12px;cursor:pointer;">
        <div class="friend-online-dot${p.online ? ' online' : ''}" title="${p.online ? 'Online' : esc(p.label || 'Offline')}" aria-label="${p.online ? 'Online' : 'Offline'}"></div>
        ${avatarHtml}
        <div style="flex:1;min-width:0;">
          <div style="font-size:var(--fs-detail);font-weight:800;color:var(--white);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(u.name)}${adminBadge(u.id)}</div>
          <div class="friend-sub" ${lfm ? `data-np-user="${esc(lfm)}"` : ''} style="font-size:var(--fs-detail);color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(sub)}</div>
        </div>
      </div>`;
  }).join('');
}

// ─── Pictures still stored inline (base64) in old posts/comments ───
// The feed doesn't download them; each one is fetched alone when its card comes near the screen.
const lazyPictureObserver = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (!entry.isIntersecting) return;
    const img = entry.target;
    lazyPictureObserver.unobserve(img);
    const [table, id] = (img.dataset.lazyImg || '').split(':');
    loadInlinePicture(table, id).then(url => {
      if (url && /^(data:image\/|https:\/\/)/.test(url)) { img.src = url; img.classList.remove('lazy-picture'); }
      else (img.closest('.comment-attached-media') || img).remove();
    });
  });
}, { rootMargin: '600px 0px' });

function watchLazyPictures(node) {
  if (node.nodeType !== 1) return;
  if (node.matches?.('[data-lazy-img]')) lazyPictureObserver.observe(node);
  node.querySelectorAll?.('[data-lazy-img]').forEach(img => lazyPictureObserver.observe(img));
}
new MutationObserver(records => records.forEach(r => r.addedNodes.forEach(watchLazyPictures)))
  .observe(document.documentElement, { childList: true, subtree: true });

// ─── Tap to enlarge, anywhere: comment and chat pictures, other people's profile photo and banner,
// or any <img data-zoom> / element with data-zoom-src. Post galleries open their own set (below).
const ZOOM_TARGETS = '[data-zoom-src], img[data-zoom], .comment-attached-media img:not(.lazy-picture), .lyric-quote figcaption img';
document.addEventListener('click', (e) => {
  const el = e.target.closest(ZOOM_TARGETS);
  if (!el || e.target.closest('button:not([data-zoom-src]), a')) return;
  const src = el.dataset.zoomSrc || el.currentSrc || el.src;
  if (!src) return;
  e.preventDefault();
  e.stopPropagation();
  window._openPhotoViewer([src], 0, el);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches?.('[data-zoom-src]')) e.target.click();
});

// ─── Photo viewer: tap a post picture to see it big (zoom animation, pan/drag, pinch & wheel zoom, download) ───
window._openPhotoViewer = (urls, start = 0, fromEl = null) => {
  const list = (urls || []).filter(u => typeof u === 'string' && !/[\u0000-\u001F\u007F]/.test(u) && /^(https:\/\/|data:image\/(png|jpe?g|gif|webp|avif)[;,])/i.test(u));
  if (!list.length) return;
  document.getElementById('photo-viewer')?.remove();
  let i = Math.min(Math.max(0, start), list.length - 1);
  const MAX_ZOOM = 5;
  let scale = 1, tx = 0, ty = 0;

  const root = document.createElement('div');
  root.id = 'photo-viewer';
  root.className = 'photo-viewer';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Foto do post');
  root.innerHTML = `
    <div class="photo-viewer-top">
      <button type="button" class="photo-viewer-btn" data-download aria-label="Baixar imagem" title="Baixar imagem">${ICONS.download}</button>
      <button type="button" class="photo-viewer-close" data-close aria-label="Fechar">${ICONS.close}</button>
    </div>
    ${list.length > 1 ? `<button type="button" class="photo-viewer-nav prev" data-step="-1" aria-label="Foto anterior">${ICONS.chevronLeft}</button>
    <button type="button" class="photo-viewer-nav next" data-step="1" aria-label="Próxima foto">${ICONS.chevronRight}</button>` : ''}
    <div class="photo-viewer-stage">
      <img alt="" draggable="false">
    </div>
    <div class="photo-viewer-bar">
      <button type="button" class="photo-viewer-btn" data-zoom="-0.6" aria-label="Diminuir zoom">−</button>
      <button type="button" class="photo-viewer-zoom-label" data-zoom-reset aria-label="Resetar zoom">1x</button>
      <button type="button" class="photo-viewer-btn" data-zoom="0.6" aria-label="Aumentar zoom">+</button>
    </div>
    ${list.length > 1 ? '<div class="photo-viewer-count"></div>' : ''}`;

  const stage = root.querySelector('.photo-viewer-stage');
  const img = root.querySelector('img');
  const zoomLabel = root.querySelector('.photo-viewer-zoom-label');

  const clampPan = () => {
    if (scale <= 1) { tx = 0; ty = 0; return; }
    const w = img.clientWidth || 0;
    const h = img.clientHeight || 0;
    const maxX = Math.max(0, (w * scale - Math.min(window.innerWidth, w)) / 2 + 40);
    const maxY = Math.max(0, (h * scale - Math.min(window.innerHeight, h)) / 2 + 40);
    tx = Math.min(maxX, Math.max(-maxX, tx));
    ty = Math.min(maxY, Math.max(-maxY, ty));
  };

  const applyTransform = (animate = false) => {
    clampPan();
    img.style.transition = animate ? 'transform .24s cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
    img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
    img.style.cursor = scale > 1 ? 'grab' : 'zoom-in';
    if (zoomLabel) zoomLabel.textContent = `${scale.toFixed(1).replace(/\.0$/, '')}x`;
  };

  const setZoom = (nextScale, cx = window.innerWidth / 2, cy = window.innerHeight / 2, animate = false) => {
    const clamped = Math.min(MAX_ZOOM, Math.max(1, nextScale));
    if (clamped === 1) {
      scale = 1; tx = 0; ty = 0;
      applyTransform(animate);
      return;
    }
    const dx = cx - window.innerWidth / 2;
    const dy = cy - window.innerHeight / 2;
    const ratio = clamped / scale;
    tx = dx - (dx - tx) * ratio;
    ty = dy - (dy - ty) * ratio;
    scale = clamped;
    applyTransform(animate);
  };

  const show = () => {
    scale = 1; tx = 0; ty = 0;
    img.src = list[i];
    applyTransform(false);
    img.style.opacity = '1';
    const c = root.querySelector('.photo-viewer-count');
    if (c) c.textContent = `${i + 1} / ${list.length}`;
  };

  let stepToken = 0;
  const step = (d, fromSwipe = false) => {
    if (list.length <= 1) return;
    const token = ++stepToken;
    const nextIdx = (i + d + list.length) % list.length;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced) {
      i = nextIdx;
      show();
      return;
    }
    const shift = Math.min(110, Math.round(window.innerWidth * 0.24));
    const exitX = -d * (fromSwipe ? Math.max(shift, Math.round(window.innerWidth * 0.38)) : shift);
    img.style.transition = 'transform 135ms cubic-bezier(0.4, 0, 1, 1), opacity 125ms ease-out';
    img.style.transform = `translate3d(${exitX}px, 0, 0) scale(0.97)`;
    img.style.opacity = '0';

    setTimeout(() => {
      if (closed || token !== stepToken) return;
      i = nextIdx;
      scale = 1; tx = 0; ty = 0;
      const c = root.querySelector('.photo-viewer-count');
      if (c) c.textContent = `${i + 1} / ${list.length}`;
      if (zoomLabel) zoomLabel.textContent = '1x';
      img.style.transition = 'none';
      img.style.transform = `translate3d(${d * shift}px, 0, 0) scale(0.97)`;
      img.style.opacity = '0';
      img.src = list[i];
      void img.offsetWidth;
      requestAnimationFrame(() => {
        if (closed || token !== stepToken) return;
        img.style.transition = 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease-out';
        img.style.transform = 'translate3d(0, 0, 0) scale(1)';
        img.style.opacity = '1';
      });
    }, 130);
  };

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    root.classList.remove('open');
    img.style.transition = 'transform .22s cubic-bezier(0.22, 1, 0.36, 1), opacity .2s ease';
    img.style.transform = 'translate3d(0, 0, 0) scale(0.88)';
    img.style.opacity = '0';
    setTimeout(() => root.remove(), 220);
  };

  const onKey = (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') step(1);
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === '+' || e.key === '=') setZoom(scale + 0.5, undefined, undefined, true);
    if (e.key === '-') setZoom(scale - 0.5, undefined, undefined, true);
    if (e.key === '0') setZoom(1, undefined, undefined, true);
  };

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-step], [data-close], [data-zoom], [data-zoom-reset], [data-download]');
    if (b?.dataset.step) step(Number(b.dataset.step));
    else if (b?.dataset.zoom) setZoom(scale + Number(b.dataset.zoom), undefined, undefined, true);
    else if (b?.hasAttribute('data-zoom-reset')) setZoom(1, undefined, undefined, true);
    else if (b?.hasAttribute('data-download')) {
      const src = list[i];
      const saveNative = window.Capacitor?.Plugins?.SaveImage?.save;
      try {
        const res = await fetch(src);
        if (!res.ok) throw new Error('fetch');
        const blob = await res.blob();
        const ext = (blob.type.split('/')[1] || 'png').split('+')[0].replace('jpeg', 'jpg');
        await downloadBlob(blob, `redemusica-imagem.${ext}`);
      } catch {
        if (window.Capacitor?.isNativePlatform?.() && saveNative && src.startsWith('https://')) {
          try {
            const res = await saveNative({ url: src, filename: 'redemusica-imagem.jpg' });
            if (res?.saved) window.showDoodleToast?.('Imagem salva na galeria.');
            return;
          } catch { /* fall through */ }
        }
        window.open(src, '_blank', 'noopener');
      }
    }
    else if (b?.hasAttribute('data-close') || e.target === root || e.target === stage) close();
  });

  // Mouse wheel zoom
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    setZoom(scale * factor, e.clientX, e.clientY, false);
  }, { passive: false });

  // Double-click to toggle zoom
  let lastTap = 0;
  img.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    setZoom(scale > 1.2 ? 1 : 2.5, e.clientX, e.clientY, true);
  });

  // Mouse drag to pan when zoomed
  let drag = null;
  img.addEventListener('mousedown', (e) => {
    if (scale <= 1 || e.button !== 0) return;
    e.preventDefault();
    drag = { x: e.clientX - tx, y: e.clientY - ty };
    img.style.cursor = 'grabbing';
  });
  window.addEventListener('mousemove', (e) => {
    if (!drag) return;
    tx = e.clientX - drag.x;
    ty = e.clientY - drag.y;
    applyTransform(false);
  });
  window.addEventListener('mouseup', () => {
    if (!drag) return;
    drag = null;
    img.style.cursor = scale > 1 ? 'grab' : 'zoom-in';
  });

  // Touch: pinch-to-zoom, 1-finger pan when zoomed, live lateral swipe when 1x, double-tap to zoom
  let touchX = null, swipeDx = 0, touchPan = null, pinch = null;
  stage.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      const [a, b] = e.touches;
      pinch = { dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), scale };
      touchPan = null;
      touchX = null;
      swipeDx = 0;
    } else if (e.touches.length === 1) {
      const t = e.touches[0];
      const now = Date.now();
      if (now - lastTap < 280) {
        lastTap = 0;
        setZoom(scale > 1.2 ? 1 : 2.5, t.clientX, t.clientY, true);
        return;
      }
      lastTap = now;
      if (scale > 1) touchPan = { x: t.clientX - tx, y: t.clientY - ty };
      else { touchX = t.clientX; swipeDx = 0; }
    }
  }, { passive: true });

  stage.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && pinch) {
      e.preventDefault();
      const [a, b] = e.touches;
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      setZoom(pinch.scale * (dist / pinch.dist), (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, false);
    } else if (e.touches.length === 1 && touchPan && scale > 1) {
      e.preventDefault();
      const t = e.touches[0];
      tx = t.clientX - touchPan.x;
      ty = t.clientY - touchPan.y;
      applyTransform(false);
    } else if (e.touches.length === 1 && touchX !== null && list.length > 1 && scale === 1) {
      const dx = e.touches[0].clientX - touchX;
      if (Math.abs(dx) > 6) {
        e.preventDefault();
        swipeDx = dx;
        img.style.transition = 'none';
        img.style.transform = `translate3d(${dx}px, 0, 0)`;
        img.style.opacity = String(Math.max(0.55, 1 - Math.abs(dx) / (window.innerWidth * 1.4)));
      }
    }
  }, { passive: false });

  stage.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) pinch = null;
    if (e.touches.length === 0) {
      touchPan = null;
      if (touchX !== null && list.length > 1 && scale === 1) {
        const dx = swipeDx || (e.changedTouches[0].clientX - touchX);
        if (Math.abs(dx) > 50) {
          step(dx < 0 ? 1 : -1, true);
        } else if (swipeDx) {
          img.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out';
          img.style.transform = 'translate3d(0, 0, 0)';
          img.style.opacity = '1';
        }
      }
      touchX = null;
      swipeDx = 0;
    }
  }, { passive: true });

  document.addEventListener('keydown', onKey);
  document.body.appendChild(root);
  show();

  // Zoom-in entrance animation from the clicked thumbnail (or center scale-in)
  const rect = fromEl?.getBoundingClientRect?.();
  if (rect && rect.width > 0 && rect.height > 0) {
    const startScale = Math.max(0.15, Math.min(0.95, rect.width / Math.min(window.innerWidth * 0.9, 600)));
    const dx = rect.left + rect.width / 2 - window.innerWidth / 2;
    const dy = rect.top + rect.height / 2 - window.innerHeight / 2;
    img.style.transition = 'none';
    img.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${startScale})`;
    img.style.opacity = '0.4';
  } else {
    img.style.transition = 'none';
    img.style.transform = 'translate3d(0, 0, 0) scale(0.84)';
    img.style.opacity = '0';
  }

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      root.classList.add('open');
      img.style.transition = 'transform .28s cubic-bezier(0.22, 1, 0.36, 1), opacity .22s ease';
      img.style.transform = 'translate3d(0, 0, 0) scale(1)';
      img.style.opacity = '1';
    });
  });

  root.querySelector('[data-close]').focus({ preventScroll: true });
};

// ─── Single post view: opened from a notification (liked, reposted, commented, mentioned...) ───
window._openPostView = async (postId, opts = {}) => {
  document.getElementById('post-view')?.remove();
  // Tapped on a card whose post is already here: its cover flies into the post view (opts.from = that cover)
  const cached = Storage.getPostById(postId);
  const flies = !!(cached && opts.from);
  const root = document.createElement('div');
  root.id = 'post-view';
  root.className = 'app-dialog post-view';
  root.innerHTML = `
    <div class="app-dialog-scrim" data-close></div>
    <div class="app-dialog-panel post-view-panel" role="dialog" aria-modal="true" aria-label="Post">
      <div class="app-dialog-head">
        <button type="button" class="photo-editor-icon" data-close aria-label="${isPhoneLayout() ? 'Voltar' : 'Fechar'}">${isPhoneLayout() ? ICONS.chevronLeft : ICONS.close}</button>
        <h2>Post</h2>
        <button type="button" class="photo-editor-icon post-view-share-btn" onclick="window._copyPostLink(${jsArg(postId)}, this)" title="Copiar link do post" aria-label="Copiar link do post">${ICONS.share}</button>
      </div>
      <div class="post-view-body"><div class="post-view-empty rm-loading-box" aria-busy="true"><span class="rm-loader-bars" aria-hidden="true"><i></i><i></i><i></i></span><span>Carregando…</span></div></div>
    </div>`;
  if (!flies) document.body.appendChild(root);
  // Phone: the comment box is pinned to the bottom; --kb lifts it above the keyboard (iPhone keeps the page height)
  const vv = isPhoneLayout() ? window.visualViewport : null;
  const onViewport = () => root.style.setProperty('--kb', `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
  vv?.addEventListener('resize', onViewport);
  vv?.addEventListener('scroll', onViewport);
  let closed = false;
  const close = () => {
    if (closed) return; // back can reach it again while it is still leaving
    closed = true;
    vv?.removeEventListener('resize', onViewport);
    vv?.removeEventListener('scroll', onViewport);
    document.removeEventListener('keydown', onKey);
    window._leaveLayer?.('post');
    root.classList.remove('open'); // no longer an open overlay, even while it leaves: the next back goes on (backButton.js)
    if (flies) { withReturn(() => root.remove()); return; } // the cover flies back to its card
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { root.remove(); return; }
    const panel = root.querySelector('.post-view-panel');
    let removed = false;
    const finishRemove = () => { if (!removed) { removed = true; root.remove(); } };
    panel?.addEventListener('transitionend', (ev) => { if (ev.target === panel) finishRemove(); }, { once: true });
    setTimeout(finishRemove, 280);
  };
  window._pushLayer?.('post', { postId, replaceUrl: opts.replaceUrl });
  // iPhone doesn't focus tapped buttons: the field would lose focus and the attach row would vanish under the finger
  root.addEventListener('pointerdown', (e) => {
    if (vv && e.target.closest('.comment-composer-box button')) e.preventDefault();
  });
  const onKey = (e) => { if (e.key === 'Escape' && !document.getElementById('photo-viewer')) close(); };
  document.addEventListener('keydown', onKey);
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) close();
    // Going to someone's profile from inside the post leaves the post view
    else if (e.target.closest('.post-author, .comment-name, .comment-avatar, .mention-link')) setTimeout(close, 0);
  });
  if (flies) {
    root.classList.add('open'); // shown as it is inserted: the transition is the enter
    withTransition(() => { document.getElementById('post-view')?.remove(); document.body.appendChild(root); fillPostView(root, cached, opts); }, // a double tap: the last one wins
      { from: opts.from, toSelector: '#post-view .post-song-cover', name: 'post-cover' });
    return;
  }
  growFrom(root.querySelector('.app-dialog-panel'));
  requestAnimationFrame(() => root.classList.add('open'));

  const post = cached || await fetchPostById(postId);
  if (!root.isConnected) return;
  fillPostView(root, post, opts);
};

function fillPostView(root, post, opts) {
  const body = root.querySelector('.post-view-body');
  if (!post) { body.innerHTML = `<div class="post-view-empty">Esse post não existe mais.</div>`; return; }
  body.innerHTML = `<div class="feed-posts-list">${renderPostCard(post)}</div>`;
  // Comments open, and the comment the notification is about highlighted
  const section = body.querySelector('.post-comments-section');
  if (section) { section.style.display = 'flex'; section.dataset.open = 'true'; }
  attachMentionAutocomplete(body.querySelector('input[id^="comment-input-"]'));
  if (opts.commentId) {
    const row = body.querySelector(`#comment-${CSS.escape(opts.commentId)}`);
    if (row) { row.classList.add('comment-highlight'); setTimeout(() => row.scrollIntoView({ block: 'center', behavior: 'smooth' }), 120); }
  }
}

// Phone: tapping anywhere on a post opens it on its own screen, like on X;
// links, buttons, pictures, songs, polls and comments keep doing their own thing, and selecting text doesn't open it
export const POST_TAP_IGNORE = 'a, button, input, textarea, label, img, video, [onclick], [role="button"], .mention-link, '
  + '.post-attached-song, .post-attached-playlist, .post-poll, .post-ranking, .post-speed-quiz, .post-wrapped, .rm-video-player, .post-comments-section, .rich-link-card';
window._openRankingView = async (postId) => {
  const ranking = await Promise.resolve(Storage.getPostById(postId) || fetchPostById(postId)).then(p => p?.ranking, () => null);
  if (ranking) openRankingView(ranking);
  else (await import('./ui.js')).showToast('Não foi possível abrir o ranking.');
};
document.addEventListener('click', (e) => {
  if (!isPhoneLayout()) return;
  const card = e.target.closest('.post-card');
  if (!card || card.closest('#post-view') || e.target.closest(POST_TAP_IGNORE)) return;
  if (window.getSelection()?.toString()) return;
  if (card.dataset.postId) window._openPostView(card.dataset.postId, { from: card.querySelector('.post-song-cover') });
});
