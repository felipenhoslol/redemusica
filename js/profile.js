// Profile module — render, edit, follow, pin, showcase, sub-tabs
import { esc, safeUrl, cssUrl, jsArg, avatarInner, isImageAvatar } from './dom.js';
import * as Storage from './storage.js';
import { ICONS } from './icons.js';
import { renderPostCard } from './feed.js';
import { openSearchModalForFeaturedSong } from './ui.js';
import { getArtistImage } from './lastfm.js';
import { presenceOf, fetchReviewsBy, fetchPostsBy, fetchRankingsBy } from './sync.js';
import { mergeRatings } from './ratings.js';
import { openRankingView } from './rankingCard.js';
import { mountTabIndicator, tabDirection, animatePanel } from './tabs.js';
import { growFrom, stagger } from './motion.js';
import { BIO_FONTS, bioFont, bioFontStyle } from './bioFonts.js';
import { adminBadge } from './badges.js';
import { vinylStage, playAttr, playIcon, playClass } from './audio.js';

// ──────────────────────────────────────────
// PROFILE RENDER
// ──────────────────────────────────────────

// Music match with someone else's profile: one line under the follower counts, only when there is enough data
function matchLineHtml(user) {
  const match = Storage.calculateMusicalAffinity(Storage.getActiveUserId(), user.id);
  return match.hasEnoughData ? `<div class="profile-match-line">${Number(match.percentage) || 0}% de sintonia musical</div>` : '';
}

export function renderProfileView(container, targetUserId, subTab = 'posts') {
  const user = Storage.getUserById(targetUserId) || Storage.getActiveUser();
  const activeUser = Storage.getActiveUser();
  const isMe = user.id === activeUser.id;
  const following = Storage.isFollowing(user.id);
  const followers = Storage.getFollowers(user.id);
  const followingList = Storage.getFollowing(user.id);

  const artworkUrl = typeof user.featuredSong?.artwork === 'string'
    ? user.featuredSong.artwork.replace(/100x100bb|60x60bb/, '600x600bb')
    : 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600&auto=format&fit=crop&q=80';

  const featuredHtml = user.featuredSong ? `
    <div class="featured-song-box">
      <!-- Blurred Album Art Background -->
      <div class="featured-bg-blur" style="background-image:url(${cssUrl(artworkUrl)});"></div>
      <div class="featured-bg-overlay"></div>

      <!-- Top Row Header -->
      <div class="featured-top-row">
        <div class="featured-label-pill">
          ${ICONS.disc || '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"></circle><circle cx="12" cy="12" r="3"></circle></svg>'}
          <span>Música em Destaque</span>
        </div>
        ${isMe ? `
          <button class="doodle-btn doodle-btn-ghost doodle-btn-sm" style="font-size:var(--fs-detail);padding:3px 10px;background:rgba(0,0,0,0.45);border:1px solid var(--tint-3);color:#fff;" onclick="window._editFeaturedSong()" title="Alterar música de destaque">
            Alterar
          </button>
        ` : ''}
      </div>

      <!-- Main Content Row -->
      <div class="featured-content-row">
        <!-- Vinyl Stage: Realistic 90px Sleeve + 90px Spinning Vinyl Record -->
        ${vinylStage({ ...user.featuredSong, artwork: artworkUrl }, { onclick: `window._playTrack(${jsArg(user.featuredSong)})`, title: 'Clique para reproduzir / pausar' })}

        <!-- Info Details -->
        <div class="featured-info">
          <div class="featured-title" title="${esc(user.featuredSong.title)}">${esc(user.featuredSong.title)}</div>
          <div class="featured-artist">${esc(user.featuredSong.artist)}</div>
        </div>

        <!-- Large Play Button -->
        <div class="featured-actions">
          <button class="featured-play-btn${playClass(user.featuredSong)}" ${playAttr(user.featuredSong)} onclick="window._playTrack(${jsArg(user.featuredSong)})" title="Tocar música de destaque">${playIcon(user.featuredSong)}</button>
        </div>
      </div>
    </div>` : (isMe ? `
    <div class="featured-song-box empty" role="button" tabindex="0" style="cursor:pointer;justify-content:center;padding:18px 20px;" onclick="window._editFeaturedSong()" onkeydown="if(event.key==='Enter')window._editFeaturedSong()">
      <span style="font-size:var(--fs-detail);color:var(--purple-light);font-weight:800;display:flex;align-items:center;gap:8px;">
        ${ICONS.disc || ICONS.music} Escolher música em destaque
      </span>
    </div>` : '');

  const topArtistsHtml = buildTopArtistsMonthHtml(user, isMe);
  const presence = isMe ? { online: true, known: true, label: 'online' } : presenceOf(user);

  // Banner: the user's image, or a neutral wash of the chosen accent color
  const bannerStyle = user.bannerUrl && cssUrl(user.bannerUrl)
    ? `background-image:url(${cssUrl(user.bannerUrl)});background-size:cover;background-position:center;`
    : `background:linear-gradient(135deg, var(--accent-soft), var(--surface));`;

  const avatarMarkup = avatarInner(user.avatar, user.name);

  const avatarHtml = `
    <div class="profile-avatar-wrap" ${isMe ? 'onclick="window._editAvatar()" title="Alterar foto de perfil"'
      : isImageAvatar(user.avatar) ? `data-zoom-src="${esc(safeUrl(user.avatar))}" role="button" tabindex="0" aria-label="Ver foto de perfil maior"` : ''}>
      <div class="profile-main-avatar">
        ${avatarMarkup}
      </div>
      ${isMe ? `
        <div class="avatar-edit-overlay">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>
        </div>` : ''}
    </div>`;

  container.innerHTML = `
    <div class="profile-wrap">
      <div class="profile-banner" style="${bannerStyle}"${!isMe && user.bannerUrl && safeUrl(user.bannerUrl) ? ` data-zoom-src="${esc(safeUrl(user.bannerUrl))}" role="button" tabindex="0" aria-label="Ver banner maior"` : ''}>
        ${isMe ? `<button class="btn-edit-banner" onclick="window._editBanner()"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg> Alterar banner</button>` : ''}
      </div>
      <div class="profile-info-card">
        <div class="profile-top-row">
          ${avatarHtml}
          <div class="profile-action-row">
            ${user.handle ? `
              <button class="doodle-btn doodle-btn-ghost doodle-btn-sm" onclick="window._copyProfileLink(${jsArg(user.handle)})"
                title="Copiar link do perfil" aria-label="Copiar link do perfil">${ICONS.share}</button>` : ''}
            ${!isMe ? `
              <button class="doodle-btn doodle-btn-follow${following ? ' following' : ''}" id="follow-btn-${user.id}" data-follow-id="${user.id}"
                onclick="window._toggleFollow('${user.id}')">
                ${following ? 'Seguindo' : 'Seguir'}
              </button>
              <button class="doodle-btn doodle-btn-ghost doodle-btn-sm" data-dm-id="${user.id}" onclick="window._openDMWith('${user.id}')"
                title="Mandar mensagem" aria-label="Mandar mensagem"${following ? '' : ' hidden'}>
                ${ICONS.chat}
              </button>
              <button class="doodle-btn doodle-btn-ghost doodle-btn-sm profile-compare-btn" onclick="window._compareFromProfile('${user.id}')"
                title="Comparar desafios" aria-label="Comparar desafios">${ICONS.compare}<span>Comparar</span></button>
            ` : `
              <button class="doodle-btn doodle-btn-secondary doodle-btn-sm" onclick="window._openProfileEdit()">
                ${ICONS.edit} Editar
              </button>
              <button class="doodle-btn doodle-btn-ghost doodle-btn-sm profile-menu-btn" onclick="window._openMeSheet()"
                aria-label="Mais: playlists, exibição, conta e sair" aria-haspopup="dialog">${ICONS.gear}</button>
            `}
          </div>
        </div>
        <div class="profile-details">
          <div class="profile-identity">
            <div class="profile-name">${esc(user.name)}${adminBadge(user.id)}</div>
            <div class="profile-handle">${esc(user.handle || '@' + user.name.toLowerCase())}
              ${presence.known ? `<span class="profile-presence${presence.online ? ' online' : ''}"><i aria-hidden="true"></i>${esc(presence.online ? 'Online' : presence.label.replace(/^visto/, 'Visto'))}</span>` : ''}
            </div>
          </div>
          <div class="profile-stats-row" data-stats-user="${user.id}">
            <div class="profile-stat" onclick="window._showFollowList('${user.id}', 'following')">
              <strong data-stat="following">${followingList.length}</strong><span>seguindo</span>
            </div>
            <div class="profile-stat" onclick="window._showFollowList('${user.id}', 'followers')">
              <strong data-stat="followers">${followers.length}</strong><span>seguidores</span>
            </div>
          </div>
          ${isMe ? '' : matchLineHtml(user)}
          ${user.bio ? `<div class="profile-bio" style="${bioFontStyle(user.bioFont)}">${esc(user.bio)}</div>` : ''}
          ${buildSocialsHtml(user, isMe)}
        </div>
        ${featuredHtml}
        ${topArtistsHtml}
        ${buildShowcaseHtml(user, isMe)}
        <div class="profile-subtabs">
          <button class="profile-subtab-btn active" data-profile-tab="posts" onclick="window._switchProfileTab('posts', this)">Posts</button>
          <button class="profile-subtab-btn" data-profile-tab="playlists" onclick="window._switchProfileTab('playlists', this)">Playlists</button>
          <button class="profile-subtab-btn" data-profile-tab="avaliados" onclick="window._switchProfileTab('avaliados', this)">Avaliados</button>
          ${isMe ? `<button class="profile-subtab-btn" data-profile-tab="salvos" onclick="window._switchProfileTab('salvos', this)">Salvos</button>` : ''}
        </div>
      </div>

      <!-- Sub-tab content -->
      <div id="profile-tab-posts"     class="profile-subtab-content" style="margin-top:10px;"></div>
      <div id="profile-tab-playlists" class="profile-subtab-content" style="display:none;margin-top:10px;"></div>
      <div id="profile-tab-avaliados" class="profile-subtab-content" style="display:none;margin-top:10px;"></div>
      ${isMe ? `<div id="profile-tab-salvos" class="profile-subtab-content" style="display:none;margin-top:10px;"></div>` : ''}
    </div>`;

  // A redraw opens on the sub-tab that was showing (an unknown one, e.g. "Salvos" on someone else: Posts)
  const shownTab = container.querySelector(`.profile-subtab-btn[data-profile-tab="${subTab}"]`) ? subTab : 'posts';
  if (shownTab !== 'posts') {
    container.querySelectorAll('.profile-subtab-btn').forEach(b => b.classList.toggle('active', b.dataset.profileTab === shownTab));
    container.querySelectorAll('.profile-subtab-content').forEach(c => { c.style.display = c.id === `profile-tab-${shownTab}` ? 'block' : 'none'; });
  }
  mountTabIndicator(container.querySelector('.profile-subtabs'));

  // Swap initial placeholders for real artist photos (async; cached afterwards)
  hydrateArtistImages(container, user.id);

  loadProfileTab(shownTab, user.id);



  window._switchProfileTab = (tabId, btn) => {
    const buttons = [...document.querySelectorAll('.profile-subtab-btn')];
    const direction = tabDirection(buttons.findIndex(b => b.classList.contains('active')), buttons.indexOf(btn));
    buttons.forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.profile-subtab-content').forEach(c => c.style.display = 'none');
    btn.classList.add('active');
    const el = document.getElementById(`profile-tab-${tabId}`);
    if (el) el.style.display = 'block';
    loadProfileTab(tabId, user.id);
    animatePanel(el, direction);
  };
}

// What the person is playing now and the last few songs, straight from Last.fm

function buildSocialsHtml(user, isMe) {
  const insta = user.instagram || user.socials?.instagram || '';
  const twitter = user.twitter || user.x || user.socials?.twitter || user.socials?.x || '';
  const lastfm = user.lastfm || user.socials?.lastfm || (user.musicService === 'lastfm' ? user.spotifyUsername : '') || '';

  const hasAny = Boolean(insta || twitter || lastfm);

  if (!hasAny && !isMe) return '';

  if (!hasAny && isMe) {
    return `
      <div class="profile-socials-row">
        <button type="button" class="profile-social-add-btn" onclick="window._openProfileEdit()">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
          <span>Adicionar redes sociais</span>
        </button>
      </div>`;
  }

  const instaClean = insta.replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/\/$/, '');
  const twitterClean = twitter.replace(/^@/, '').replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//, '').replace(/\/$/, '');
  const lastfmClean = lastfm.replace(/^@/, '').replace(/^https?:\/\/(www\.)?last\.fm\/user\//, '').replace(/\/$/, '');

  return `
    <div class="profile-socials-row">
      ${instaClean ? `
        <a href="https://instagram.com/${encodeURIComponent(instaClean)}" target="_blank" rel="noopener noreferrer" class="profile-social-pill instagram" title="Instagram de ${esc(user.name || '')}">
          ${ICONS.instagram}
          <span>@${esc(instaClean)}</span>
        </a>` : ''}

      ${twitterClean ? `
        <a href="https://x.com/${encodeURIComponent(twitterClean)}" target="_blank" rel="noopener noreferrer" class="profile-social-pill x-twitter" title="X (Twitter) de ${esc(user.name || '')}">
          ${ICONS.twitter}
          <span>@${esc(twitterClean)}</span>
        </a>` : ''}

      ${lastfmClean ? `
        <a href="https://www.last.fm/user/${encodeURIComponent(lastfmClean)}" target="_blank" rel="noopener noreferrer" class="profile-social-pill lastfm" title="Perfil Last.fm de ${esc(user.name || '')}">
          ${ICONS.lastfm}
          <span>${esc(lastfmClean)}</span>
        </a>` : ''}

      ${isMe ? `
        <button type="button" class="profile-social-edit-icon" onclick="window._openProfileEdit()" title="Editar redes sociais">
          ${ICONS.edit || '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>'}
        </button>` : ''}
    </div>`;
}

// Stored images that are generic stock photos (old seed data) count as "no photo"
const hasRealArtistPhoto = (url) => Boolean(url) && !/images\.unsplash\.com|\/images\/artist\/(\/|d41d8cd98f00b204e9800998ecf8427e)/.test(url);

// Artist photo, or an initial placeholder that hydrateArtistImages() swaps for the real photo
function artistPhotoHtml(artist, className) {
  const initial = esc((artist.name || '?').trim()[0] || '?');
  if (hasRealArtistPhoto(artist.imageUrl)) {
    return `<img class="${className}" src="${safeUrl(artist.imageUrl)}" alt="${esc(artist.name)}" loading="lazy" decoding="async" data-fallback-initial="${initial}" onerror="window._artistPhotoFailed(this)">`;
  }
  return `<span class="${className} artist-photo-fallback" data-artist-img="${esc(artist.name)}" aria-hidden="true">${initial}</span>`;
}

// A stored photo URL that stopped working falls back to the initial
window._artistPhotoFailed = (img) => {
  const span = document.createElement('span');
  span.className = `${img.className} artist-photo-fallback`;
  span.textContent = img.dataset.fallbackInitial || '?';
  img.replaceWith(span);
};

// Vitrine: up to 5 songs the person picked; other profiles only show what was picked
function buildShowcaseHtml(user, isMe) {
  const showcase = user.songShowcase || [];
  if (!isMe && !showcase.length) return '';
  const slots = isMe ? Array.from({ length: 5 }, (_, i) => showcase[i] || null) : showcase.slice(0, 5);
  const html = slots.map(song => song ? `
    <div class="showcase-slot" role="button" tabindex="0" title="${esc(song.title)} — ${esc(song.artist)}" onclick="window._playTrack(${jsArg(song)})">
      ${song.artwork ? `<img src="${safeUrl(song.artwork)}" alt="${esc(song.title)}" loading="lazy" decoding="async">` : `<span class="showcase-slot-add">${ICONS.music}</span>`}
      ${isMe ? `<button type="button" class="showcase-remove" onclick="event.stopPropagation();window._removeShowcase(${jsArg(song.id)})" aria-label="Tirar ${esc(song.title)} da vitrine" title="Tirar da vitrine">${ICONS.close}</button>` : ''}
    </div>` : `
    <button type="button" class="showcase-slot showcase-slot-empty" onclick="window._addToShowcase()" aria-label="Adicionar música à vitrine">
      <span class="showcase-slot-add">+</span>
    </button>`).join('');
  return `
    <section class="top5 showcase" aria-label="Vitrine de músicas">
      <div class="top5-head"><h3>Vitrine</h3></div>
      <div class="song-showcase-grid">${html}</div>
    </section>`;
}

function buildTopArtistsMonthHtml(user, isMe) {
  const topArtists = (user.topArtistsMonth || (user.topArtist ? [user.topArtist] : [])).slice(0, 5);
  const isLastFm = (user.musicService || 'lastfm') === 'lastfm';

  if (!topArtists.length) {
    if (!isMe) return '';
    return `
      <section class="top5 top5-empty">
        <div class="top5-head"><h3>Top 5 artistas</h3></div>
        <p>Conecte seu Last.fm para mostrar seus artistas mais ouvidos aqui.</p>
        <button class="doodle-btn doodle-btn-primary doodle-btn-sm" onclick="window._openSpotifyModal()">Conectar Last.fm</button>
      </section>`;
  }

  return `
    <section class="top5" aria-label="Top 5 artistas">
      <div class="top5-head">
        <h3>Top 5 artistas</h3>
        ${isMe ? `<button type="button" class="top5-edit" onclick="window._openSpotifyModal()">${isLastFm ? 'Atualizar' : 'Editar'}</button>` : ''}
      </div>
      <div class="top5-row">
        ${topArtists.map(a => `
          <button type="button" class="top5-item" onclick="window._searchArtistInCatalog(${jsArg(a.name)})" title="Ver músicas de ${esc(a.name)}">
            ${artistPhotoHtml(a, 'top5-photo')}
            <span class="top5-name">${esc(a.name)}</span>
          </button>`).join('')}
      </div>
    </section>`;
}

// Top tracks synced from Last.fm (cover + 30s preview when found on iTunes)

/**
 * Replace initial placeholders with real artist photos and remember them on the user,
 * so the next render shows the photo immediately.
 * @param {HTMLElement} root
 * @param {string} userId
 */
export async function hydrateArtistImages(root, userId) {
  const slots = [...root.querySelectorAll('[data-artist-img]')];
  if (!slots.length) return;

  const found = {};
  await Promise.all(slots.map(async slot => {
    const name = slot.dataset.artistImg;
    const url = await getArtistImage(name);
    if (!url || !slot.isConnected) return;
    found[name.toLowerCase()] = url;
    const img = document.createElement('img');
    img.className = slot.className.replace('artist-photo-fallback', '').trim();
    img.alt = name;
    img.src = url;
    img.onerror = () => img.replaceWith(slot);
    slot.replaceWith(img);
  }));

  if (!Object.keys(found).length) return;
  const user = Storage.getUserById(userId);
  if (!user?.topArtistsMonth?.length) return;
  const topArtistsMonth = user.topArtistsMonth.map(a => {
    const url = found[(a.name || '').toLowerCase()];
    return url ? { ...a, imageUrl: url } : a;
  });
  Storage.updateUser(userId, { topArtistsMonth, topArtist: topArtistsMonth[0] });
}


function loadProfileTab(tabId, userId) {
  const el = document.getElementById(`profile-tab-${tabId}`);
  if (!el) return;

  const activeUser = Storage.getActiveUser();
  const isMe = userId === activeUser.id;
  const user = Storage.getUserById(userId);

  if (tabId === 'posts') {
    const allPosts = Storage.getFeedPosts('all');
    const pinnedId = user?.pinnedPostId;

    const userPosts = [];
    allPosts.forEach(p => {
      const isAuthor = p.authorId === userId;
      const isUserRepost = Array.isArray(p.reposts) && p.reposts.includes(userId);
      if (isAuthor) {
        userPosts.push(p);
      } else if (isUserRepost) {
        userPosts.push({
          ...p,
          isRepost: true,
          reposterName: isMe ? 'Você' : (user?.name || 'Alguém')
        });
      }
    });

    if (!userPosts.length) {
      el.innerHTML = `<div class="empty-state"><div class="empty-state-title">Sem posts ainda</div></div>`;
      return;
    }

    // Sort: pinned first
    const sorted = [...userPosts].sort((a, b) => {
      if (a.id === pinnedId) return -1;
      if (b.id === pinnedId) return  1;
      return 0;
    });

    el.innerHTML = `<div class="feed-posts-list">${sorted.map(p => renderPostCard(p, { isMyProfile: isMe })).join('')}</div>`;

  } else if (tabId === 'playlists') {
    const allPlaylists = Storage.getAllPlaylists ? Storage.getAllPlaylists() : [];
    const userPlaylists = allPlaylists.filter(p => p.authorId === userId);

    if (!userPlaylists.length) {
      el.innerHTML = `
        <div class="empty-state" style="padding:40px 20px;text-align:center;">
          <div style="font-size:2rem;color:var(--purple-light);margin-bottom:8px;display:flex;justify-content:center;">${ICONS.playlist}</div>
          <div class="empty-state-title" style="font-size:var(--fs-name);margin-bottom:6px;">Nenhuma playlist criada</div>
          <p style="font-size:var(--fs-detail);color:var(--muted);margin-bottom:14px;">${isMe ? 'Crie suas próprias playlists de músicas e compartilhe com a comunidade.' : 'Este usuário ainda não criou nenhuma playlist.'}</p>
          ${isMe ? `
            <button class="doodle-btn doodle-btn-primary doodle-btn-sm" onclick="window.switchTab('playlists');window._openCreatePlaylistModal();">
              ${ICONS.plus} Criar Playlist
            </button>` : ''}
        </div>`;
      return;
    }

    el.innerHTML = `
      <div class="profile-playlists-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:14px;padding:10px 0;">
        ${userPlaylists.map(pl => {
          const songs = pl.songs || [];
          const songsWithArt = songs.filter(s => !!s.artwork);
          let coverHtml = '';
          if (pl.coverUrl) {
            coverHtml = `<img src="${safeUrl(pl.coverUrl)}" alt="${esc(pl.title)}" style="width:100%;height:100%;object-fit:cover;">`;
          } else if (songsWithArt.length >= 4) {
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
            coverHtml = `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,var(--hover),var(--surface));color:var(--purple-light);font-size:1.8rem;">${ICONS.playlist}</div>`;
          }

          return `
            <div class="profile-playlist-card" onclick="window._goToSharedPlaylist('${pl.id}')" style="background:var(--bg-card);border:1px solid var(--border-accent);border-radius:12px;overflow:hidden;cursor:pointer;transition:transform 0.2s ease, border-color 0.2s ease;display:flex;flex-direction:column;">
              <div style="aspect-ratio:1;width:100%;background:#000;position:relative;overflow:hidden;">
                ${coverHtml}
                ${songs.length > 0 ? `
                  <button class="doodle-btn doodle-btn-primary doodle-btn-sm" style="position:absolute;bottom:8px;right:8px;border-radius:50%;width:34px;height:34px;padding:0;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 10px rgba(0,0,0,0.6);" title="Tocar Playlist" onclick="event.stopPropagation();window._playEntirePlaylist('${pl.id}')">
                    ${ICONS.play}
                  </button>` : ''}
              </div>
              <div style="padding:10px 12px;flex:1;display:flex;flex-direction:column;justify-content:space-between;">
                <div>
                  <div style="font-size:var(--fs-detail);font-weight:800;color:var(--white);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(pl.title)}</div>
                  ${pl.description ? `<div style="font-size:var(--fs-detail);color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px;">${esc(pl.description)}</div>` : ''}
                </div>
                <div style="display:flex;align-items:center;justify-content:space-between;margin-top:8px;font-size:var(--fs-detail);color:var(--purple-light);font-weight:800;">
                  <span>${songs.length} ${songs.length === 1 ? 'música' : 'músicas'}</span>
                  <span style="color:var(--muted);font-weight:normal;">${esc(pl.createdAt || '')}</span>
                </div>
              </div>
            </div>`;
        }).join('')}
      </div>`;

  } else if (tabId === 'avaliados') {
    renderRatingsList(el, userId);
  } else if (tabId === 'salvos' && isMe) {
    const saved = Storage.getUserBookmarkedPosts();
    if (!saved.length) {
      el.innerHTML = `<div class="empty-state"><div class="empty-state-title">Nada salvo ainda</div></div>`;
      return;
    }
    el.innerHTML = `<div class="feed-posts-list">${saved.map(p => renderPostCard(p, { isMyProfile: isMe })).join('')}</div>`;
  }
}

// Ratings this person gave across the site (posts, challenges, albums, artists, tracks), newest first.
const RATINGS_PAGE = 20;
const ratingOriginLabel = (item) => {
  if (item.source === 'post') return 'Post';
  if (item.source === 'challenge') return 'Desafio';
  if (item.source === 'album') return `Álbum · ${item.itemCount || 0} faixas`;
  if (item.source === 'artist') return `Artista · ${item.itemCount || 0} itens`;
  if (item.source === 'track') return item.albumTitle ? `Faixa · ${item.albumTitle}` : 'Faixa';
  if (item.source === 'album_item') return 'Álbum';
  if (item.source === 'ep') return 'EP';
  if (item.source === 'single') return 'Single';
  return 'Avaliação';
};

function ratingRowHtml(item) {
  const s = item.song;
  const cover = s.artwork
    ? `<img class="search-cover${item.kind === 'artist' ? ' rating-cover-round' : ''}" src="${safeUrl(s.artwork)}" alt="" loading="lazy">`
    : `<span class="search-cover search-cover-empty${item.kind === 'artist' ? ' rating-cover-round' : ''}"${item.kind === 'artist' ? ` data-artist-img="${esc(s.title)}"` : ''} aria-hidden="true">${item.kind === 'artist' ? ICONS.profile : (item.kind === 'playlist' ? ICONS.playlist : ICONS.disc)}</span>`;
  const titleAttr = item.ranking ? 'Ver ranking completo' : item.kind === 'song' ? 'Ouvir prévia' : (item.kind === 'playlist' ? 'Ver playlist' : 'Ver post');
  return `
    <div class="search-row rating-row" role="button" tabindex="0" data-rating-id="${esc(item.id)}"
      onkeydown="if(event.key==='Enter')this.click()" title="${titleAttr}">
      ${cover}
      <div class="search-row-text">
        <div class="search-row-title">${esc(s.title)}</div>
        <div class="search-row-sub">${esc(s.artist || 'Artista desconhecido')}</div>
      </div>
      <span class="rating-origin">${esc(ratingOriginLabel(item))}</span>
      <span class="rating-value" aria-label="Nota ${item.rating.toFixed(1)}">${ICONS.star}${item.rating.toFixed(1)}</span>
    </div>`;
}

const normSearch = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function renderRatingsList(el, userId) {
  const isMe = userId === Storage.getActiveUser()?.id;
  let shown = RATINGS_PAGE;
  let filter = 'tudo';
  let query = '';
  let items = [];

  const isOtherKind = (it) => it.kind !== 'song' && it.kind !== 'album' && it.kind !== 'artist';
  const matchesQuery = (it, qNorm) => {
    if (!qNorm) return true;
    const s = it.song || {};
    const scoreDot = it.rating.toFixed(1);
    const scoreComma = scoreDot.replace('.', ',');
    return normSearch(s.title).includes(qNorm)
      || normSearch(s.artist).includes(qNorm)
      || normSearch(it.albumTitle).includes(qNorm)
      || normSearch(ratingOriginLabel(it)).includes(qNorm)
      || scoreDot.includes(qNorm)
      || scoreComma.includes(qNorm);
  };
  const matchesFilter = (it) => {
    if (filter === 'tudo') return true;
    if (filter === 'musicas') return it.kind === 'song';
    if (filter === 'albuns') return it.kind === 'album';
    if (filter === 'artistas') return it.kind === 'artist';
    if (filter === 'outros') return isOtherKind(it);
    return true;
  };

  const ensureShell = () => {
    if (!items.length) {
      delete el.dataset.ratingsInit;
      el.innerHTML = `<div class="empty-state"><div class="empty-state-title">Sem avaliações ainda</div></div>`;
      return null;
    }
    let resultsArea = el.dataset.ratingsInit === '1' ? el.querySelector('.rating-results-area') : null;
    if (!resultsArea) {
      el.dataset.ratingsInit = '1';
      el.innerHTML = `
        <label class="search-bar rating-search-bar">
          ${ICONS.search}
          <input type="search" class="rating-search-input" placeholder="Pesquisar música, álbum ou artista avaliado…" autocomplete="off" value="${esc(query)}">
          <button type="button" class="search-clear" data-rating-clear aria-label="Limpar pesquisa"${query ? '' : ' hidden'}>${ICONS.close}</button>
        </label>
        <div class="rating-results-area"></div>`;
      const input = el.querySelector('.rating-search-input');
      const clearBtn = el.querySelector('[data-rating-clear]');
      resultsArea = el.querySelector('.rating-results-area');

      input?.addEventListener('input', () => {
        query = input.value;
        shown = RATINGS_PAGE;
        if (clearBtn) clearBtn.hidden = !query;
        drawResults();
      });
      input?.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && input.value) {
          e.preventDefault();
          input.value = '';
          query = '';
          shown = RATINGS_PAGE;
          if (clearBtn) clearBtn.hidden = true;
          drawResults();
        }
      });
      clearBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        if (input) { input.value = ''; input.focus(); }
        query = '';
        shown = RATINGS_PAGE;
        clearBtn.hidden = true;
        drawResults();
      });

      resultsArea?.addEventListener('click', (e) => {
        const pill = e.target.closest('[data-rating-filter]');
        if (pill) {
          filter = pill.dataset.ratingFilter;
          shown = RATINGS_PAGE;
          drawResults();
          return;
        }
        if (e.target.closest('.rating-more')) {
          const from = shown;
          shown += RATINGS_PAGE;
          drawResults();
          stagger([...resultsArea.querySelectorAll('.rating-row')].slice(from));
          return;
        }
        const row = e.target.closest('.rating-row');
        if (!row) return;
        const item = items.find(i => i.id === row.dataset.ratingId);
        if (!item) return;
        if (item.ranking) {
          const own = isMe && Boolean(Storage.getRanking(item.ranking.key, userId));
          const posted = own && Boolean(item.ranking.postedUpdatedAt && item.ranking.postedUpdatedAt === item.ranking.updatedAt);
          openRankingView(item.ranking, { own, posted });
        } else if (item.kind === 'song') {
          const s = item.song;
          window._playTrack?.({ title: s.title, artist: s.artist, artwork: s.artwork, previewUrl: s.previewUrl });
        } else if (item.kind === 'playlist' && item.playlistId && Storage.getPlaylistById(item.playlistId)) {
          window._goToSharedPlaylist?.(item.playlistId);
        } else if (item.postId) {
          window._openPostView?.(item.postId);
        }
      });
    }
    return resultsArea;
  };

  const drawResults = () => {
    const resultsArea = ensureShell();
    if (!resultsArea) return;
    const qNorm = normSearch(query.trim());
    const byQuery = items.filter(it => matchesQuery(it, qNorm));
    const counts = {
      tudo: byQuery.length,
      musicas: byQuery.filter(i => i.kind === 'song').length,
      albuns: byQuery.filter(i => i.kind === 'album').length,
      artistas: byQuery.filter(i => i.kind === 'artist').length,
      outros: byQuery.filter(isOtherKind).length
    };
    const totalCounts = {
      musicas: items.filter(i => i.kind === 'song').length,
      albuns: items.filter(i => i.kind === 'album').length,
      artistas: items.filter(i => i.kind === 'artist').length,
      outros: items.filter(isOtherKind).length
    };
    const pills = [
      ['tudo', 'Tudo'],
      ['musicas', 'Músicas'],
      ['albuns', 'Álbuns'],
      ['artistas', 'Artistas'],
      ['outros', 'Outros']
    ].filter(([k]) => k === 'tudo' || totalCounts[k] > 0);
    if (filter !== 'tudo' && !pills.some(([k]) => k === filter)) filter = 'tudo';
    const filtered = byQuery.filter(matchesFilter);
    const emptyMsg = qNorm
      ? `Nenhuma avaliação encontrada para “${esc(query.trim())}”`
      : 'Nada nessa categoria ainda';

    resultsArea.innerHTML = `
      ${pills.length > 2 ? `<div class="rating-filters">${pills.map(([k, label]) => `
        <button type="button" class="pill-btn${filter === k ? ' active' : ''}" data-rating-filter="${k}">${label} <span>${counts[k]}</span></button>`).join('')}
      </div>` : ''}
      ${filtered.length ? `<div class="rating-list">${filtered.slice(0, shown).map(ratingRowHtml).join('')}</div>`
        : `<div class="empty-state"><div class="empty-state-title">${emptyMsg}</div></div>`}
      ${filtered.length > shown ? '<button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm rating-more">Ver mais</button>' : ''}`;

    hydrateArtistImages(resultsArea, userId);
  };

  const draw = () => drawResults();

  const withPlaylist = (p) => (!p.playlist && p.playlistId
    ? { ...p, playlist: Storage.getPlaylistById(p.playlistId) || null }
    : p);

  const build = (remoteReviews, remotePosts, remoteRankings) => {
    const allPosts = [...Storage.getFeedPosts('all'), ...remotePosts];
    const seenPosts = new Set();
    const dedupedPosts = allPosts.filter(p => !seenPosts.has(p.id) && seenPosts.add(p.id)).map(withPlaylist);
    const allReviews = [...remoteReviews, ...Storage.getLocalReviewsBy(userId)];
    const allRankings = [...remoteRankings, ...Storage.getUserRankings(userId)];
    items = mergeRatings(dedupedPosts, allReviews, userId, allRankings);
  };
  build([], [], []);
  draw();
  Promise.all([fetchReviewsBy(userId), fetchPostsBy(userId), fetchRankingsBy(userId)]).then(([remoteReviews, remotePosts, remoteRankings]) => {
    if ((!remoteReviews.length && !remotePosts.length && !remoteRankings.length) || !el.isConnected) return;
    const before = items.map(i => `${i.id}:${i.rating}`).join();
    build(remoteReviews, remotePosts, remoteRankings);
    if (items.map(i => `${i.id}:${i.rating}`).join() !== before) draw();
  });
}

// ──────────────────────────────────────────
// PROFILE EDIT MODAL
// ──────────────────────────────────────────

function featuredEditRowHtml(user) {
  const song = user.featuredSong;
  return `
    <button type="button" class="doodle-btn doodle-btn-secondary doodle-btn-sm" onclick="window._editFeaturedSong()" style="max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
      ${song ? `Alterar: ${esc(song.title)} — ${esc(song.artist)}` : '+ Escolher Música'}
    </button>
    ${song ? `<button type="button" class="doodle-btn doodle-btn-danger doodle-btn-sm" onclick="window._removeFeaturedSong()">Remover</button>` : ''}`;
}

/** Refresh just the "Música em Destaque" row of the open edit modal (keeps what was typed in the other fields). */
export function refreshFeaturedEditRow() {
  const row = document.getElementById('edit-featured-row');
  if (row) row.innerHTML = featuredEditRowHtml(Storage.getActiveUser());
}

export function renderProfileEditModal() {
  const user = Storage.getActiveUser();
  const modal = document.getElementById('profile-edit-modal');
  if (!modal) return;

  modal.querySelector('.modal-body').innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;">

      <!-- BASIC INFO -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div>
          <label class="form-label">Nome</label>
          <input id="edit-name" class="doodle-input" value="${esc(user.name || '')}" placeholder="Seu nome">
        </div>
        <div>
          <label class="form-label">Handle</label>
          <input id="edit-handle" class="doodle-input" value="${esc(user.handle || '')}" placeholder="@voce">
        </div>
      </div>

      <div>
        <label class="form-label" for="edit-bio">Bio</label>
        <textarea id="edit-bio" class="doodle-input bio-edit-input" rows="3" maxlength="500" placeholder="Fale sobre você e o que anda ouvindo" style="${bioFontStyle(user.bioFont)}"
          oninput="document.getElementById('bio-count').textContent = this.value.length + '/500'">${esc(user.bio || '')}</textarea>
        <div class="bio-edit-foot">
          <div class="bio-font-picker" role="radiogroup" aria-label="Fonte da bio">
            ${BIO_FONTS.map(f => `
              <button type="button" role="radio" class="bio-font-chip${bioFont(user.bioFont).id === f.id ? ' active' : ''}" aria-checked="${bioFont(user.bioFont).id === f.id}"
                data-bio-font="${f.id}" style="${bioFontStyle(f.id)}" onclick="window._pickBioFont('${f.id}')">${f.label}</button>`).join('')}
          </div>
          <span id="bio-count" class="bio-count">${(user.bio || '').length}/500</span>
        </div>
      </div>

      <!-- REDES SOCIAIS -->
      <div style="border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:10px;">
        <div style="font-size:var(--fs-detail);font-weight:800;color:var(--white);display:flex;align-items:center;gap:6px;">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="color:var(--purple-light);"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
          <span>Redes Sociais & Perfis de Música</span>
        </div>

        <div>
          <label class="form-label" style="display:flex;align-items:center;gap:6px;font-size:var(--fs-detail);">
            Instagram (usuário ou link)
          </label>
          <input id="edit-instagram" class="doodle-input" value="${esc(user.instagram || user.socials?.instagram || '')}" placeholder="@usuario ou https://instagram.com/usuario">
        </div>

        <div>
          <label class="form-label" style="display:flex;align-items:center;gap:6px;font-size:var(--fs-detail);">
            X / Twitter (usuário ou link)
          </label>
          <input id="edit-twitter" class="doodle-input" value="${esc(user.twitter || user.x || user.socials?.twitter || '')}" placeholder="@usuario ou https://x.com/usuario">
        </div>

        <div>
          <label class="form-label" style="display:flex;align-items:center;gap:6px;font-size:var(--fs-detail);">
            Last.fm (usuário ou link)
          </label>
          <input id="edit-lastfm" class="doodle-input" value="${esc(user.lastfm || user.socials?.lastfm || (user.musicService === 'lastfm' ? user.spotifyUsername : '') || '')}" placeholder="usuario_lastfm">
        </div>
      </div>

      <div class="profile-edit-photos">
        <button type="button" class="doodle-btn doodle-btn-secondary" onclick="window._editAvatar()">${ICONS.image} Foto de perfil</button>
        <button type="button" class="doodle-btn doodle-btn-secondary" onclick="window._editBanner()">${ICONS.image} Banner</button>
      </div>

      <div>
        <label class="form-label">Música em Destaque</label>
        <div id="edit-featured-row" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">${featuredEditRowHtml(user)}</div>
      </div>

      <div style="display:flex;gap:8px;justify-content:flex-end;padding-top:6px;">
        <button type="button" class="doodle-btn doodle-btn-ghost" onclick="window._closeProfileEdit()">Cancelar</button>
        <button type="button" class="doodle-btn doodle-btn-primary" onclick="window._saveProfileEdit()">Salvar Alterações</button>
      </div>
    </div>`;

  openModal('profile-edit-modal');

  let pickedBioFont = bioFont(user.bioFont).id;
  window._pickBioFont = (id) => {
    pickedBioFont = bioFont(id).id;
    document.querySelectorAll('.bio-font-chip').forEach(b => {
      const on = b.dataset.bioFont === pickedBioFont;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
    });
    const input = document.getElementById('edit-bio');
    if (input) input.setAttribute('style', bioFontStyle(pickedBioFont));
  };

  window._saveProfileEdit = () => {
    const instaVal = document.getElementById('edit-instagram')?.value?.trim() || '';
    const twitVal = document.getElementById('edit-twitter')?.value?.trim() || '';
    const lastfmVal = document.getElementById('edit-lastfm')?.value?.trim() || '';

    const updates = {
      name:                 document.getElementById('edit-name')?.value?.trim() || user.name,
      handle:               document.getElementById('edit-handle')?.value?.trim() || user.handle,
      bio:                  (document.getElementById('edit-bio')?.value?.trim() || '').slice(0, 500),
      bioFont:              pickedBioFont,
      instagram:            instaVal,
      twitter:              twitVal,
      lastfm:               lastfmVal,
      socials: {
        instagram: instaVal,
        twitter: twitVal,
        lastfm: lastfmVal
      },
    };
    Storage.updateUser(user.id, updates);
    closeModal('profile-edit-modal');
    showToast('Perfil atualizado!');
    window._refreshSidebarUser?.();
    window._refreshProfile?.();
  };

  window._closeProfileEdit = () => closeModal('profile-edit-modal');
}

// ──────────────────────────────────────────
// FOLLOW LIST MODAL
// ──────────────────────────────────────────

export function renderFollowListModal(userId, mode) {
  const ids = mode === 'following' ? Storage.getFollowing(userId) : Storage.getFollowers(userId);
  renderPeopleListModal(mode === 'following' ? 'Seguindo' : 'Seguidores', ids);
}

/** A list of people (with follow buttons) in the shared modal: followers, who liked, who reposted... */
export function renderPeopleListModal(title, ids, emptyText = 'Ninguém aqui ainda.') {
  const modal = document.getElementById('follow-list-modal');
  if (!modal) return;

  modal.querySelector('.modal-header h3').textContent = title;
  const users = ids.map(id => Storage.getUserById(id)).filter(Boolean);

  modal.querySelector('.modal-body').innerHTML = users.length ? users.map(u => `
    <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:var(--border);cursor:pointer;" onclick="closeModal('follow-list-modal');window._goToProfile('${u.id}')">
      <div class="post-author-avatar" style="overflow:hidden;">${avatarInner(u.avatar, u.name)}</div>
      <div>
        <div style="font-size:var(--fs-detail);font-weight:800;color:var(--white)">${esc(u.name)}${adminBadge(u.id)}</div>
        <div style="font-size:var(--fs-detail);color:var(--muted)">${esc(u.handle || '')}</div>
      </div>
      ${u.id !== Storage.getActiveUserId() ? `
        <button class="doodle-btn doodle-btn-follow doodle-btn-sm${Storage.isFollowing(u.id) ? ' following' : ''}" data-follow-id="${u.id}" style="margin-left:auto;" onclick="event.stopPropagation();window._toggleFollow('${u.id}')">
          ${Storage.isFollowing(u.id) ? 'Seguindo' : 'Seguir'}
        </button>` : ''}
    </div>`).join('') :
    `<div class="empty-state"><div class="empty-state-sub">${esc(emptyText)}</div></div>`;

  openModal('follow-list-modal');
}

/**
 * Bring the open profile's follow numbers, follow button and message button in line with the
 * latest follow graph (after a sync or a follow click), without re-rendering the page.
 */
export function refreshProfileFollowState() {
  const row = document.querySelector('[data-stats-user]');
  if (!row) return;
  const userId = row.dataset.statsUser;
  const following = row.querySelector('[data-stat="following"]');
  const followers = row.querySelector('[data-stat="followers"]');
  if (following) following.textContent = Storage.getFollowing(userId).length;
  if (followers) followers.textContent = Storage.getFollowers(userId).length;
  const isFollowing = Storage.isFollowing(userId);
  document.querySelectorAll(`.profile-action-row [data-follow-id="${userId}"]`).forEach(btn => {
    btn.textContent = isFollowing ? 'Seguindo' : 'Seguir';
    btn.classList.toggle('following', isFollowing);
  });
  document.querySelectorAll(`[data-dm-id="${userId}"]`).forEach(btn => { btn.hidden = !isFollowing; });
}

// helpers re-exported for app.js
export function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  // Modais e diálogos dividem o mesmo z-index: ir para o fim do body põe este por cima do que já estava aberto
  document.body.appendChild(modal);
  void modal.offsetWidth; // nó recém-movido: sem isso o fade de entrada não roda
  growFrom(modal.querySelector('.modal-box'));
  modal.classList.add('active');
}
export function closeModal(id) {
  document.getElementById(id)?.classList.remove('active');
}
// One toast at a time: a new message replaces the visible one's text instead of stacking
let liveToast = null;
let liveToastTimer = 0;
export function showToast(msg) {
  const c = document.getElementById('toast-container');
  if (!c) return;
  if (liveToast?.isConnected) { clearTimeout(liveToastTimer); liveToast.textContent = msg; }
  else {
    liveToast = document.createElement('div');
    liveToast.className = 'toast';
    liveToast.textContent = msg;
    c.appendChild(liveToast);
  }
  const t = liveToast;
  liveToastTimer = setTimeout(() => t.remove(), 2500);
}

window.openModal = openModal;
window.closeModal = closeModal;
window.closeDoodleModal = closeModal;
window.openDoodleModal = openModal;
window.showToast = showToast;
