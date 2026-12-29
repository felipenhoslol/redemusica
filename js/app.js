import { esc, safeUrl, jsArg, avatarInner, isImageAvatar } from './dom.js';
import {
  initStorage, getActiveUser, getAllUsers, getUserById,
  toggleFollow, isFollowing, toggleLikePost, toggleRepostPost,
  toggleBookmark, addCommentToPost, pinPost, deletePost,
  updatePost, getPostById, withoutRemote,
  createPost, setFeaturedSong, addToShowcase, removeFromShowcase,
  getUnreadNotificationCount, getUnreadMessageCount, getFeedPosts, getChallengeAnswers,
  getActiveChallengeId, getChallengeAnswers as getAnswers,
  updateUserMusicStats, updateUser, addAdminId, getAllPlaylists, getPlaylistById, publishChallengeAnswers,
  getFollowers, getFollowing, getUserRankings, getLocalReviewsBy,
  SPEED_QUIZ_CHALLENGE_ID, getSpeedQuizStats
} from './storage.js';

import { globalAudio, playAttr, playIcon, playClass } from './audio.js';
import { ICONS } from './icons.js';
import { catLogoHtml, setCatMood, initCatLogo } from './logo.js';
import { auth, initAuth, logout, emailReminderUnread, identityId } from './auth.js';
import { DEFAULT_LOOK, applyLook } from './look.js';
import { initEasterEgg, syncLook } from './easterEgg.js';
import { showAuthScreen } from './authScreen.js';
import { openFeedbackModal } from './feedback.js';
import { openDisplaySettings, initDisplay } from './display.js';
import { mountTabIndicator, tabDirection, animatePanel } from './tabs.js';
import { startSync, stopSync, pullNow, searchPeople } from './sync.js';
import { renderSearchPage, openSearch, searchSignature } from './search.js';
import { mentionedIds, attachMentionAutocomplete } from './mentions.js';
import { openPhotoEditor } from './photoEditor.js';
import { initDragScroll } from './dragScroll.js';
import { bindSwipeTabs } from './swipeTabs.js';
import { flip, popIcon, rollNumber, swapContent, setPopover, growFrom, springScrollTop, stagger, animateSpring, transitionExit, reducedMotion, warmAnimations } from './motion.js';
import { maybeShowOnboarding } from './onboarding.js';
import { bindFeedPullToRefresh } from './pullRefresh.js';
import { openShareSheet } from './shareSheet.js';
import { appConfirm } from './confirmDialog.js';
import { mountWrappedBanner, getActiveWrappedEdition, getWrappedMenuEntry, wrappedNewTagHtml } from './wrapped.js';
import { screenKey, saveScroll, restoreScroll, ANCHOR } from './scrollMemory.js';
import { needsBuild, isStale, enterPanel, hasFixedContent, profileUserSignature } from './keptTabs.js';
import { withTransition, withReturn, transitioning, afterPending } from './viewTransition.js';
import { openAccountSettings } from './account.js';
import { openPollBuilder } from './poll.js';
import { creditHtml } from './credit.js';
import { initAppPromo, notifyOtaReady, appMenuItemHtml, openDownloadPage, isNativeApp, publicOrigin } from './appPromo.js';
import { adminBadge } from './badges.js';
import { renderAdminTab } from './admin.js';
import { renderDailyLyric, renderMobileDailyLyric } from './dailyLyric.js';
import { searchTracks } from './api.js';
import { fetchLastFmUserTop, getArtistImage } from './lastfm.js';
import {
  openDoodleModal, closeDoodleModal, showDoodleToast,
  initSearchModal, openSearchModalForFeed, openSearchModalForLyrics, openSearchModalForFeaturedSong,
  openSearchModalForChat, openSearchModalForShowcase, openSearchModalForVinylWall,
  renderMusicAskGrid, renderChallengePills, isRankingView, isSpeedQuizView, isSonglessView, setSpecialChallengeMode, renderCompareView, openCompareWith,
  renderNotificationsPanel, renderPlayerBar, showNotificationPopups
} from './ui.js';
import { renderRankingChallenge } from './rankingUi.js';
import { renderSpeedQuizChallenge, setPendingQuizBanner, cleanupSpeedQuiz } from './speedQuiz.js';
import { renderSonglessChallenge, setPendingSonglessBanner, cleanupSongless, SONGLESS_CHALLENGE_ID } from './songless.js';
import { initVideoPlayers } from './videoPlayer.js';
import {
  renderPostCreator, renderFeed, feedView,
  renderTrendingWidget, renderFriendsWidget, creatorState, creatorImageSize
} from './feed.js';
import { getCut, setCut, clearCut } from './feedBuffer.js';
import {
  renderProfileView, renderProfileEditModal, renderFollowListModal,
  openModal, closeModal, showToast
} from './profile.js';
import { openDMWindow, closeDMWindow, toggleDMWindow, initChatBindings, chatSignature } from './chat.js';
import { renderPlaylistsTab } from './playlists.js';

// ──────────────────────────────────────────
// INIT
// ──────────────────────────────────────────

let activeTab = 'feed';
let restoringHistory = false; // true while the back button is rebuilding a screen (no new history steps)
let feedFilterMode = 'all';

document.addEventListener('DOMContentLoaded', async () => {
  notifyOtaReady(); // antes do initAuth: evita rollback de 10s se a rede demorar
  initStorage();
  initDisplay();
  initCatLogo();
  initEasterEgg();

  // Sign-in gate: the app boots only for a signed-in account (or local demo mode)
  const state = await initAuth((s, event) => {
    if (event === 'PASSWORD_RECOVERY') showAuthScreen('recovery', () => { });
    if (event === 'SIGNED_OUT') window.location.reload();
  });
  if (!identityId()) applyLook(DEFAULT_LOOK); // login screen (also an expired token) is always the default look
  document.getElementById('boot-splash')?.remove();
  initAppPromo(); // here, not in startApp: logged-out visitors on the login screen see it too
  if (state.mode === 'signed-in' || state.mode === 'local') startApp();
  else showAuthScreen(state.mode === 'recovery' ? 'recovery' : state.mode === 'banned' ? 'banned' : 'login', startApp);
});

let appStarted = false;

function startApp() {
  if (appStarted) return;
  appStarted = true;
  syncLook(); // covers signing in without a reload and switching accounts
  // You are an admin (checked with is_admin at sign-in): show your wrench right away,
  // even before the server's admin list (supabase/010_admin_badge.sql) arrives
  if (auth.isAdmin && auth.user) addAdminId(auth.user.id);
  renderSidebar();
  renderRightSidebar();
  renderMobileNav();
  initDragScroll();
  renderPlayerBar();
  initSearchModal();
  initChatBindings();
  initVideoPlayers();
  warmAnimations();
  bindGlobalHandlers();
  getActiveWrappedEdition().catch(() => {});
  renderNotifBadge();
  renderChatBadge();

  // Expose switchTab for the HTML shim
  window._switchTabFn = switchTab;
  window.openSearchModalForChat = openSearchModalForChat;
  window.openSearchModalForFeed = openSearchModalForFeed;
  window.openSearchModalForLyrics = openSearchModalForLyrics;

  // Restore SPA route redirected via 404.html fallback (static hosts without server rewrites)
  try {
    const redirected = sessionStorage.getItem('rmsn_redirect_path');
    if (redirected) {
      sessionStorage.removeItem('rmsn_redirect_path');
      if (location.protocol.startsWith('http') && redirected.startsWith('/')) {
        history.replaceState(history.state, '', redirected);
      }
    }
  } catch { /* ignore storage errors */ }

  const initialRoute = parseAppRoute(location.pathname);

  // Process pending tab from shim (the first screen is the bottom of the in-site history)
  history.replaceState({ tab: window._pendingTab || 'feed', depth: 0 }, '');
  restoringHistory = true;
  if (window._pendingTab) { switchTab(window._pendingTab); window._pendingTab = null; }
  else { switchTab('feed'); }
  restoringHistory = false;
  syncBackButton(); // the header was drawn before this reset, with the old page's depth
  if (isNativeApp()) {
    import('./backButton.js').then(b => b.initBackButton({ getTab: () => activeTab, switchTab })).catch(e => console.warn('back button:', e));
    window.Capacitor?.Plugins?.App?.addListener?.('appUrlOpen', ({ url }) => {
      try {
        const u = new URL(url);
        const r = parseAppRoute(u.pathname, u.search);
        if (r) openRouteFromUrl(r);
      } catch { /* ignore malformed url */ }
    });
  }

  if (auth.mode === 'signed-in') {
    startSync(auth.user.id, {
      onUpdate: refreshFromServer,
      onTyping: (from) => { import('./chat.js').then(c => c.showTyping(from)); },
      onMessages: () => { import('./chat.js').then(c => c.refreshChatFromServer()); renderChatBadge(); renderNotifBadge(); showNotificationPopups(); },
      onError: (msg) => showDoodleToast(msg),
      // The server refused: redo the tap through the same UI path (same animation), locally only
      onRevert: (e) => withoutRemote(() => {
        if (e.kind === 'like') window._likePost(e.key);
        else if (e.kind === 'repost') window._repostPost(e.key);
        else if (e.kind === 'follow') window._toggleFollow(e.key, { silent: true });
        else if (e.kind === 'likeComment') window._likeComment(e.postId, e.key, document.querySelector(`.comment-like-btn[onclick*="'${CSS.escape(e.key)}'"]`));
        else if (e.kind === 'vote') window._votePoll(e.postId, e.prev);
      })
    }).then(() => {
      syncLook(); // again now that sync is live: the first pass could not push a discovery made on this device
      publishChallengeAnswers(); // answers saved before this version become visible to others
      openRouteFromUrl(initialRoute);
      maybeShowOnboarding(getActiveUser()?.id);
      if (isNativeApp()) import('./push.js').then(p => p.initPush()).catch(e => console.warn('push:', e));
    });
  } else {
    openRouteFromUrl(initialRoute);
    maybeShowOnboarding(getActiveUser()?.id);
  }
}

// Parse deep-link URLs: /@handle, /perfil/:handle, /post/:id, /desafio/relampago
function parseAppRoute(pathname = location.pathname, search = location.search) {
  const path = String(pathname || '/');
  let m = path.match(/^\/@([a-z0-9_.]{2,24})\/?$/i);
  if (m) return { type: 'profile', handle: m[1] };
  m = path.match(/^\/perfil\/@?([a-z0-9_.]{2,24})\/?$/i);
  if (m) return { type: 'profile', handle: m[1] };
  m = path.match(/^\/post\/([a-z0-9_-]{1,120})\/?$/i);
  if (m) return { type: 'post', postId: decodeURIComponent(m[1]) };
  if (/^\/desafio\/relampago\/?$/i.test(path)) {
    const params = new URLSearchParams(search || '');
    const timeMs = Number(params.get('time') || 0);
    const theme = params.get('theme') || '';
    const artistId = params.get('artistId') || '';
    const banner = (timeMs > 0 || theme) ? {
      score: Number(params.get('score') || 0),
      total: 10,
      timeMs,
      theme,
      artistId,
      by: params.get('by') || '',
    } : null;
    return { type: 'speed_quiz', banner, query: search || '' };
  }
  if (/^\/desafio\/songless\/?$/i.test(path)) {
    const params = new URLSearchParams(search || '');
    const pts = Number(params.get('pts') || 0);
    const hits = Number(params.get('hits') || 0);
    const total = Number(params.get('total') || 5);
    const artist = params.get('artist') || '';
    const banner = (pts > 0 || hits > 0 || artist || params.get('by')) ? {
      artist,
      artistId: params.get('artistId') || '',
      solvedCount: hits,
      totalRounds: total,
      totalPoints: pts,
      by: params.get('by') || '',
    } : null;
    return { type: 'songless', banner, query: search || '' };
  }
  return null;
}

function urlForScreen(screen) {
  if (!location.protocol.startsWith('http')) return null;
  if (screen?.layer === 'post' && screen.postId) {
    return `/post/${encodeURIComponent(screen.postId)}`;
  }
  if (screen?.tab === 'desafios' && isSpeedQuizView()) {
    return '/desafio/relampago';
  }
  if (screen?.tab === 'desafios' && isSonglessView()) {
    return '/desafio/songless';
  }
  if (screen?.tab === 'profile' && screen.uid) {
    const u = getUserById(screen.uid);
    const raw = (u?.handle || '').trim();
    if (raw) {
      const normalized = raw.startsWith('@') ? raw : `@${raw}`;
      return `/${normalized}`;
    }
  }
  return '/';
}

// Opens /@handle, /perfil/:handle, /post/:id or /desafio/relampago directly on boot (without erasing the URL)
async function openRouteFromUrl(route = parseAppRoute(location.pathname, location.search)) {
  if (!route) return;
  if (route.type === 'speed_quiz') {
    setPendingQuizBanner(route.banner || null);
    setSpecialChallengeMode('speed_quiz');
    restoringHistory = true;
    switchTab('desafios');
    window._switchChallenge?.(SPEED_QUIZ_CHALLENGE_ID);
    restoringHistory = false;
    if (location.protocol.startsWith('http')) {
      history.replaceState({ tab: 'desafios', depth: 0 }, '', `/desafio/relampago${route.query || ''}`);
    }
    syncBackButton();
    return;
  }
  if (route.type === 'songless') {
    setPendingSonglessBanner(route.banner || null);
    setSpecialChallengeMode('songless');
    restoringHistory = true;
    switchTab('desafios');
    window._switchChallenge?.(SONGLESS_CHALLENGE_ID);
    restoringHistory = false;
    if (location.protocol.startsWith('http')) {
      history.replaceState({ tab: 'desafios', depth: 0 }, '', `/desafio/songless${route.query || ''}`);
    }
    syncBackButton();
    return;
  }
  if (route.type === 'profile') {
    const handle = '@' + route.handle.toLowerCase();
    const find = () => getAllUsers().find(u => (u.handle || '').toLowerCase() === handle);
    if (!find()) await searchPeople(route.handle).catch(() => null);
    const user = find();
    if (user) {
      restoringHistory = true;
      window._goToProfile(user.id);
      restoringHistory = false;
      const canonical = `/${user.handle || handle}`;
      if (location.protocol.startsWith('http')) {
        history.replaceState({ tab: 'profile', uid: user.id, depth: 0 }, '', canonical);
      }
      syncBackButton();
    } else {
      if (location.protocol.startsWith('http')) history.replaceState(history.state, '', '/');
      showDoodleToast(`Não encontramos ${handle} na rede.`);
    }
    return;
  }
  if (route.type === 'post' && route.postId) {
    window._openPostView?.(route.postId, { replaceUrl: true });
  }
}

// New data from the server: redraw what's on screen, unless the person is typing in it
// (exported for tools/perf/new-posts.js, which fakes an arrival)
export function refreshFromServer() {
  if (document.getElementById('notif-overlay')?.classList.contains('active')) {
    const panel = document.getElementById('notif-panel-content');
    if (panel) renderNotificationsPanel(panel);
  }
  renderNotifBadge();
  showNotificationPopups();
  renderChatBadge();
  const friendsEl = document.getElementById('friends-widget');
  if (friendsEl) renderFriendsWidget(friendsEl);
  import('./profile.js').then(m => m.refreshProfileFollowState());
  if (activeTab === 'comparar') window._refreshCompareView?.(); // someone's challenge answers may have arrived
  // Redraw only when what the tab shows really changed: a sync with nothing new must not
  // interrupt animations, close open comments or swap elements under the finger
  const tab = activeTab, el = document.getElementById(`tab-${tab}`);
  if (tab === 'desafios' && document.body.classList.contains('quiz-playing')) return;
  const scope = tab === 'feed' ? document.getElementById('feed-posts') : el;
  if (!scope || !TAB_SIGNATURES[tab] || !kept.built.has(tab) || typingIn(scope)) return;
  // The feed: what arrives above what you are reading waits behind the "novos posts" pill
  if (tab === 'feed' && !getCut(feedFilterMode) && feedSignature() !== shownSignature.feed) cutFeedAtScreen(scope);
  if (TAB_SIGNATURES[tab]() !== shownSignature[tab]) {
    const key = screenKey(tab, currentProfileUserId);
    saveScroll(key, ANCHOR, el);
    flip(scope, ANCHOR, () => { redrawTab(tab); restoreScroll(key, el, ANCHOR); }); // the first visible item stays put
  }
  if (tab === 'feed') syncNewPostsPill();
}

/** Freeze the feed as the screen shows it now: posts that would land above the first visible card wait. */
function cutFeedAtScreen(feedEl) {
  if (!feedEl) return;
  const cards = [...feedEl.querySelectorAll('.feed-posts-list > .post-card')];
  if (!cards.length) return; // an empty feed simply fills in
  const headerBottom = document.querySelector('#tab-feed .timeline-header')?.getBoundingClientRect().bottom || 0;
  const first = cards.find(c => c.getBoundingClientRect().bottom > headerBottom) || cards[0];
  setCut(feedFilterMode, { shownIds: new Set(cards.map(c => c.dataset.postId)), firstVisibleId: first.dataset.postId });
}

// "N novos posts": out of the flow under the feed header, so showing it moves nothing
function syncNewPostsPill() {
  const { buffered } = feedView(feedFilterMode);
  if (buffered.length) showNewPostsPill(buffered); else hideNewPostsPill();
}

function showNewPostsPill(buffered) {
  const header = document.querySelector('#tab-feed .timeline-header');
  if (!header) return;
  const n = buffered.length;
  const faces = [...new Set(buffered.map(p => p.authorId))].map(getUserById).filter(Boolean).slice(0, 3);
  let pill = header.querySelector('.new-posts-pill:not(.leaving)');
  if (!pill) {
    pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'new-posts-pill';
    pill.onclick = flushNewPosts;
    header.appendChild(pill);
    animateSpring(pill, [{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], 'snappy');
  }
  pill.innerHTML = `<span class="new-posts-faces" aria-hidden="true">${faces.map(u =>
    `<span class="new-posts-face">${avatarInner(u.avatar, u.name)}</span>`).join('')}</span><span class="new-posts-label">${n} ${n === 1 ? 'novo post' : 'novos posts'}</span>`;
}

function hideNewPostsPill() {
  const pill = document.querySelector('#tab-feed .new-posts-pill:not(.leaving)');
  if (!pill) return;
  pill.classList.add('leaving');
  const out = animateSpring(pill, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-8px)' }], 'snappy', { fill: 'forwards' });
  if (out) out.onfinish = () => pill.remove(); else pill.remove();
}

/** Show what waited (the pill tapped, or your own post published): back to the top, the new posts enter. */
function flushNewPosts() {
  clearCut(feedFilterMode);
  hideNewPostsPill();
  const tab = document.getElementById('tab-feed'), feedEl = document.getElementById('feed-posts');
  if (!tab || !feedEl) return;
  const had = new Set([...feedEl.querySelectorAll('.post-card')].map(c => c.dataset.postId));
  if (activeTab === 'feed') { // (published from another screen: the feed is just up to date when you get there)
    if (hasFixedContent(tab)) window.scrollTo({ top: 0, behavior: 'instant' }); // no glide: it would transform the tab
    else springScrollTop(tab);
  }
  flip(feedEl, '.post-card', () => renderFeed(feedEl, feedFilterMode));
  markFeedShown();
  const fresh = [...feedEl.querySelectorAll('.feed-posts-list > .post-card')].filter(c => !had.has(c.dataset.postId));
  fresh.forEach(c => c.getAnimations().forEach(a => a.cancel())); // they enter in sequence instead of flip's fade
  stagger(fresh);
}

/** Someone is writing in it: a field has focus, or a comment/reply under a post has text. */
function typingIn(scope) {
  const active = document.activeElement;
  return (scope.contains(active) && active.matches('input, textarea, [contenteditable="true"]'))
    || [...scope.querySelectorAll('.post-card input, .post-card textarea')].some(f => f.value);
}

// Kept tabs (keptTabs.js): each tab is built once; a tab is redrawn only when its signature changed
const kept = { built: new Set(), profileUid: null };
const shownSignature = {}; // tab → signature of what its DOM shows now
let lastPull = 0;
const postsSignature = (posts) => posts.map(p => [
  p.id, (p.likes || []).length, (p.reposts || []).length, (p.comments || []).length,
  p.updatedAt || '', p.text?.length || 0, JSON.stringify(p.votes || {}).length
]);
// What each tab shows from the data (a sync that changes it redraws the tab on screen)
const TAB_SIGNATURES = {
  feed: feedSignature,
  playlists: () => JSON.stringify(getAllPlaylists()),
  desafios: () => JSON.stringify([getActiveChallengeId(), getChallengeAnswers(), getSpeedQuizStats()]),
  profile: () => {
    const uid = currentProfileUserId;
    return JSON.stringify([profileUserSignature(getUserById(uid)), getFollowers(uid).length, getFollowing(uid).length,
    postsSignature(getFeedPosts('all').filter(p => p.authorId === uid)),
    getUserRankings(uid).map(r => [r.key, r.updatedAt, r.items?.length || 0]),
    getLocalReviewsBy(uid).map(r => [r.challengeId, r.targetUserId, r.questionId, r.rating, r.updatedAt])]);
  }
};

// What the view state shows (a query, the open conversation): set from outside the tab, compared only on return
const TAB_VIEW = { search: searchSignature, chat: chatSignature };
const tabSignature = (tab) => (TAB_SIGNATURES[tab] || TAB_VIEW[tab])?.();

/** Redraw a built tab in place with fresh data (the feed only redraws its posts: the composer keeps its draft). */
function redrawTab(tab) {
  const feedPosts = tab === 'feed' && document.getElementById('feed-posts');
  if (feedPosts) { renderFeed(feedPosts, feedFilterMode); syncNewPostsPill(); }
  else buildTab(tab, currentProfileUserId, false);
  shownSignature[tab] = tabSignature(tab);
}

/** The feed on screen now matches the data (after a render or an in-place update). */
function markFeedShown() { shownSignature.feed = feedSignature(); }
/** A post changed in place on every copy on screen (like, repost): the feed and the kept profile both show it already. */
function markPostsShown() {
  markFeedShown();
  if (kept.built.has('profile')) shownSignature.profile = tabSignature('profile');
}
function feedSignature() {
  return JSON.stringify([feedFilterMode, postsSignature(feedView(feedFilterMode).visible)]);
}

// ──────────────────────────────────────────
// SIDEBAR RENDER
// ──────────────────────────────────────────

function renderSidebar() {
  const user = getActiveUser();
  const unread = (getUnreadNotificationCount() + emailReminderUnread());
  const sidebar = document.getElementById('app-sidebar');
  if (!sidebar) return;

  sidebar.innerHTML = `
    <!-- Logo -->
    <a class="sidebar-logo" onclick="switchTab('feed')" aria-label="rede de música sem nome, ir para o feed">
      <div class="sidebar-logo-icon">${catLogoHtml({ live: true })}</div>
      <div class="sidebar-logo-text">
        <h1>rede de música</h1>
        <span>sem nome</span>
      </div>
    </a>

    <!-- Nav: apenas áreas principais; configurações/admin ficam no menu Mais -->
    <nav class="sidebar-nav" id="sidebar-nav">
      <button class="nav-item active" id="nav-feed" onclick="switchTab('feed')">
        ${ICONS.feed} <span>Feed</span>
      </button>
      <button class="nav-item" id="nav-search" onclick="switchTab('search')">
        ${ICONS.search} <span>Pesquisar</span>
      </button>
      <button class="nav-item" id="nav-desafios" onclick="switchTab('desafios')">
        ${ICONS.star} <span>Desafios</span>
      </button>
      <button class="nav-item" id="nav-chat" onclick="switchTab('chat')">
        ${ICONS.chat} <span>Chat</span>
      </button>
      <button class="nav-item" id="nav-notif" onclick="toggleNotifPanel()">
        ${ICONS.bell}
        <span>Notificações</span>
        ${unread > 0 ? `<span class="nav-badge">${unread}</span>` : ''}
      </button>
    </nav>

    <button class="nav-post-btn" onclick="window._composeNew()" aria-label="Postar">
      <span class="ico-btn" aria-hidden="true">${ICONS.plus}</span><span class="label">Postar</span>
    </button>

    <div class="sidebar-extra">
      <button type="button" class="nav-item nav-item-quiet" id="nav-more" aria-haspopup="menu" aria-expanded="false" onclick="window._toggleSidebarMore(this)">
        ${ICONS.more} <span>Mais</span>
      </button>
    </div>

    <!-- Bottom: active user info (abre o perfil) -->
    <div class="sidebar-footer">
      <div class="sidebar-active-user" id="nav-profile" role="button" tabindex="0" onclick="switchTab('profile')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();switchTab('profile');}">
${sidebarUserHtml(user)}
      </div>
      <button class="sidebar-logout" onclick="window._logout()" title="Sair da conta" aria-label="Sair da conta">${ICONS.logout}</button>
    </div>`;
}

let moreMenuBound = false;

function closeSidebarMore() {
  const menu = document.getElementById('sidebar-more-menu');
  const btn = document.getElementById('nav-more');
  if (menu && menu.dataset.open === 'true') setPopover(menu, false);
  btn?.setAttribute('aria-expanded', 'false');
}

function toggleSidebarMore(trigger) {
  let menu = document.getElementById('sidebar-more-menu');
  if (!menu) {
    menu = document.createElement('div');
    menu.id = 'sidebar-more-menu';
    menu.className = 'sidebar-more-menu';
    menu.setAttribute('role', 'menu');
    menu.dataset.open = 'false';
    document.body.appendChild(menu);
  }
  const willOpen = menu.dataset.open !== 'true';
  if (!willOpen) { closeSidebarMore(); return; }

  const wEntry = getWrappedMenuEntry();
  menu.innerHTML = `
    ${wEntry ? `
    <button type="button" class="sidebar-more-item" role="menuitem" data-more-action="wrapped">
      ${ICONS.wrapped}<span>Meu Wrapped</span>${wrappedNewTagHtml(wEntry)}
    </button>
    <div class="sidebar-more-sep" role="separator"></div>` : ''}
    <button type="button" class="sidebar-more-item" role="menuitem" data-more-action="display">
      ${ICONS.palette}<span>Exibição</span>
    </button>
    <button type="button" class="sidebar-more-item" role="menuitem" data-more-action="account">
      ${ICONS.lock}<span>Conta</span>
    </button>
    <button type="button" class="sidebar-more-item" role="menuitem" data-more-action="feedback">
      ${ICONS.feedback}<span>Enviar feedback</span>
    </button>
    ${auth.isAdmin ? `
    <div class="sidebar-more-sep" role="separator"></div>
    <button type="button" class="sidebar-more-item${activeTab === 'admin' ? ' active' : ''}" role="menuitem" data-more-action="admin">
      ${ICONS.shield}<span>Admin</span>
    </button>` : ''}`;

  menu.onclick = (e) => {
    const item = e.target.closest('[data-more-action]');
    if (!item) return;
    const action = item.dataset.moreAction;
    closeSidebarMore();
    if (action === 'wrapped') window._openWrapped?.();
    else if (action === 'display') window._openDisplay();
    else if (action === 'account') window._openAccount();
    else if (action === 'feedback') window._openFeedback();
    else if (action === 'admin') switchTab('admin');
  };

  const r = trigger.getBoundingClientRect();
  menu.style.left = `${Math.max(12, Math.round(r.left))}px`;
  menu.style.bottom = `${Math.round(window.innerHeight - r.top + 8)}px`;
  setPopover(menu, true, trigger);
  trigger.setAttribute('aria-expanded', 'true');

  if (!moreMenuBound) {
    moreMenuBound = true;
    document.addEventListener('click', (e) => {
      const m = document.getElementById('sidebar-more-menu');
      if (!m || m.dataset.open !== 'true') return;
      if (!e.target.closest('#sidebar-more-menu, #nav-more')) closeSidebarMore();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSidebarMore(); });
  }
}
window._toggleSidebarMore = toggleSidebarMore;

// Inner markup of the sidebar footer (avatar, name, handle of the active user)
function sidebarUserHtml(user) {
  return `
        <div class="sidebar-avatar">${avatarInner(user.avatar, user.name)}</div>
        <div class="sidebar-user-info">
          <div class="sidebar-user-name">${esc(user.name)}${adminBadge(user.id)}</div>
          <div class="sidebar-user-handle">${esc(user.handle || '')}</div>
        </div>`;
}

// Re-render the sidebar footer after the active user's profile changes
function refreshSidebarUser() {
  const el = document.getElementById('nav-profile');
  if (el) el.innerHTML = sidebarUserHtml(getActiveUser());
  renderMobileNav();
}

// ──────────────────────────────────────────
// PHONE NAVIGATION: bottom tab bar + "você" sheet (the sidebar is hidden below 768px)
// ──────────────────────────────────────────

function renderMobileNav() {
  const user = getActiveUser();
  const unread = (getUnreadNotificationCount() + emailReminderUnread());
  const badge = unread ? `<span class="mobile-badge">${unread > 9 ? '9+' : unread}</span>` : '';

  // Top bar: the cat (reacts like the sidebar one) and notifications
  let header = document.getElementById('mobile-header');
  if (!header) {
    header = document.createElement('header');
    header.id = 'mobile-header';
    header.className = 'mobile-header';
    document.querySelector('.app-main')?.prepend(header);
  }
  header.innerHTML = `
    <button type="button" class="mobile-back" data-action="back" aria-label="Voltar">${ICONS.chevronLeft}</button>
    <button type="button" class="mobile-brand" data-tab="feed" aria-label="rede de música, ir para o início">
      <span class="mobile-brand-cat">${catLogoHtml({ live: true })}</span>
      <span class="mobile-brand-name">rede de música</span>
    </button>
    <button type="button" class="mobile-tab mobile-header-btn" data-tab="notif" aria-label="Notificações">${ICONS.bell}${badge}</button>`;

  // Bottom bar: five slots with "Postar" in the middle
  let bar = document.getElementById('mobile-tabbar');
  if (!bar) {
    bar = document.createElement('nav');
    bar.id = 'mobile-tabbar';
    bar.className = 'mobile-tabbar';
    bar.setAttribute('aria-label', 'Navegação');
    document.body.appendChild(bar);
  }
  bar.innerHTML = `
    <button type="button" class="mobile-tab" data-tab="feed" aria-label="Início">${ICONS.feed}</button>
    <button type="button" class="mobile-tab" data-tab="search" aria-label="Pesquisar">${ICONS.search}</button>
    <button type="button" class="mobile-tab" data-tab="desafios" aria-label="Desafios">${ICONS.star}</button>
    <button type="button" class="mobile-tab" data-tab="chat" aria-label="Chat">${ICONS.chat}</button>
    <button type="button" class="mobile-tab mobile-tab-me" data-action="me" aria-label="Seu perfil">
      <span class="post-author-avatar">${avatarInner(user.avatar, user.name)}</span>
    </button>`;

  // Post button floating above the bar, like on X
  let fab = document.getElementById('mobile-fab');
  if (!fab) {
    fab = document.createElement('button');
    fab.id = 'mobile-fab';
    fab.type = 'button';
    fab.className = 'mobile-fab';
    fab.dataset.action = 'post';
    fab.setAttribute('aria-label', 'Novo post');
    fab.innerHTML = ICONS.plus;
    fab.onclick = () => window._composeNew();
    document.body.appendChild(fab);
  }

  const onNav = (e) => {
    const b = e.target.closest('[data-tab], [data-action]');
    if (!b) return;
    // Notifications open as a page on phones: any other destination closes it
    const notifOpen = document.getElementById('notif-overlay')?.classList.contains('active');
    // (the back arrow is left to popstate, which closes it: closing here too would go back two steps)
    if (notifOpen && b.dataset.tab !== 'notif' && b.dataset.action !== 'back') toggleNotifPanel();
    if (b.dataset.action === 'post') window._composeNew();
    else if (b.dataset.action === 'back') history.back();
    else if (b.dataset.action === 'me') switchTab('profile'); // your own profile; tapped again there: back to the top
    else if (b.dataset.tab === 'notif') toggleNotifPanel();
    else switchTab(b.dataset.tab);
  };
  bar.onclick = onNav;
  header.onclick = onNav;
  syncMobileNav();
  syncBackButton();
}

function syncMobileNav() {
  // The avatar stands for your own profile and what its menu opens; Desafios covers Comparar
  const meActive = (activeTab === 'profile' && currentProfileUserId === getActiveUser().id)
    || ['playlists', 'admin'].includes(activeTab);
  const tabNow = activeTab === 'comparar' ? 'desafios' : activeTab;
  document.querySelectorAll('#mobile-tabbar .mobile-tab, #mobile-header .mobile-tab').forEach(b => {
    const on = b.dataset.tab ? b.dataset.tab === tabNow : (b.dataset.action === 'me' && meActive);
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}

function openMeSheet() {
  const user = getActiveUser();
  let sheet = document.getElementById('me-sheet');
  if (!sheet) {
    sheet = document.createElement('div');
    sheet.id = 'me-sheet';
    sheet.className = 'me-sheet';
    document.body.appendChild(sheet);
  }
  const item = (action, icon, label, current) => `
    <button type="button" class="me-sheet-item${current ? ' active' : ''}" data-go="${action}">${icon}<span>${label}</span></button>`;
  const wEntry = getWrappedMenuEntry();
  sheet.innerHTML = `
    <div class="me-sheet-scrim" data-close></div>
    <div class="me-sheet-panel" role="dialog" aria-modal="true" aria-label="Você">
      <div class="me-sheet-grip" aria-hidden="true"></div>
      <button type="button" class="me-sheet-user" data-go="profile">
        <span class="post-author-avatar">${avatarInner(user.avatar, user.name)}</span>
        <span><strong>${esc(user.name)}${adminBadge(user.id)}</strong><small>${esc(user.handle || '')} · ver perfil</small></span>
      </button>
      <div class="me-sheet-list">
        ${wEntry ? `<button type="button" class="me-sheet-item" data-go="wrapped">${ICONS.wrapped}<span>Meu Wrapped</span>${wrappedNewTagHtml(wEntry)}</button>` : ''}
        ${item('desafios', ICONS.star, 'Desafios', activeTab === 'desafios' || activeTab === 'comparar')}
        ${auth.isAdmin ? item('admin', ICONS.shield, 'Admin', activeTab === 'admin') : ''}
        ${item('display', ICONS.palette, 'Exibição')}
        ${appMenuItemHtml(ICONS.download)}
        ${item('account', ICONS.lock, 'Conta e senha')}
        ${item('feedback', ICONS.feedback, 'Enviar feedback')}
        ${item('logout', ICONS.logout, 'Sair da conta')}
      </div>
      ${creditHtml('me-sheet-credit')}
    </div>`;
  const close = () => { sheet.classList.remove('open'); document.removeEventListener('keydown', onKey); window._leaveLayer('menu'); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  sheet.onclick = (e) => {
    if (e.target.closest('[data-close]')) return close();
    const go = e.target.closest('[data-go]')?.dataset.go;
    if (!go) return;
    close();
    if (go === 'profile') window._goToProfile(getActiveUser().id);
    else if (go === 'wrapped') window._openWrapped?.();
    else if (go === 'display') window._openDisplay();
    else if (go === 'feedback') window._openFeedback();
    else if (go === 'account') window._openAccount();
    else if (go === 'logout') window._logout();
    else if (go === 'app') openDownloadPage();
    else switchTab(go);
  };
  document.addEventListener('keydown', onKey);
  window._pushLayer('menu');
  requestAnimationFrame(() => {
    sheet.classList.add('open');
    sheet.querySelector('.me-sheet-user')?.focus({ preventScroll: true });
  });
}
window._refreshSidebarUser = refreshSidebarUser;
window._openMeSheet = openMeSheet;

// ──────────────────────────────────────────
// TAB SWITCHING
// ──────────────────────────────────────────

// ─── Back button: each screen is a step in the browser history, so "voltar" stays in the site ───
// Layers (post screen, compose, open conversation, notifications) are steps too: back closes them.
// Post, search detail (artist/album/playlist) and playlist detail stack: going somewhere from them keeps their step,
// and back reopens them (each module restores its own view on the 'screenrestore' event).
const isPhone = () => matchMedia('(max-width: 768px)').matches;
const STACKED_LAYERS = new Set(['post', 'search', 'playlist']);

function pushScreen(screen, { replace = false } = {}) {
  if (restoringHistory) return;
  const cur = history.state || { depth: 0 };
  if (!screen.layer && !cur.layer && cur.tab === screen.tab && cur.uid === screen.uid) return; // same screen
  const nextUrl = urlForScreen(screen);
  // Leaving a layer by going somewhere (a profile inside a post, a tab from notifications): that step becomes the new screen
  if (replace || (cur.layer && !STACKED_LAYERS.has(cur.layer))) {
    const nextState = { ...screen, depth: cur.depth || 0 };
    if (nextUrl) history.replaceState(nextState, '', nextUrl);
    else history.replaceState(nextState, '');
  } else {
    const nextState = { ...screen, depth: (cur.depth || 0) + 1 };
    if (nextUrl) history.pushState(nextState, '', nextUrl);
    else history.pushState(nextState, '');
  }
  syncBackButton();
}
window._pushLayer = (layer, extra = {}) => {
  const { replaceUrl, ...rest } = extra || {};
  pushScreen({ tab: activeTab, uid: currentProfileUserId, layer, ...rest }, { replace: Boolean(replaceUrl) });
};
// A layer closed from its own button: drop its history step too (unless back already did)
window._leaveLayer = (layer) => {
  if (restoringHistory || history.state?.layer !== layer) return;
  // Wait a tick: if the same tap also navigated, that navigation already took this step's place
  // (and after a transition's pending updates: a profile opened from the post pushes its step there)
  setTimeout(() => afterPending(() => {
    if (history.state?.layer !== layer) return;
    if ((history.state?.depth || 0) > 0) {
      history.back();
    } else {
      // Deep-linked entry (depth 0): return cleanly to the underlying tab URL without leaving the app
      const baseState = { tab: activeTab, uid: currentProfileUserId, depth: 0 };
      const baseUrl = urlForScreen(baseState);
      if (baseUrl) history.replaceState(baseState, '', baseUrl);
      else history.replaceState(baseState, '');
      syncBackButton();
    }
  }), 0);
};

function closeLayers(keep) {
  if (keep !== 'post') document.querySelector('#post-view [data-close]')?.click();
  if (keep !== 'compose' && document.body.classList.contains('composing')) finishCloseCompose();
  if (keep !== 'conv' && document.querySelector('.chat-tab-container.has-conversation')) window._closeChatConversation?.();
  if (keep !== 'notif' && document.getElementById('notif-overlay')?.classList.contains('active')) toggleNotifPanel();
  document.getElementById('me-sheet')?.classList.remove('open');
}

history.scrollRestoration = 'manual'; // switchTab puts each screen back where it was left (scrollMemory.js)
window.addEventListener('popstate', (e) => {
  if (!appStarted) return;
  const route = parseAppRoute(location.pathname);
  const screen = e.state || (route?.type === 'post' ? { tab: activeTab || 'feed', layer: 'post', postId: route.postId, depth: 0 } : { tab: 'feed', depth: 0 });
  // Leaving the screen a cover/avatar flew to: it flies back to where it came from
  withReturn(() => {
    restoringHistory = true;
    try {
      closeLayers(screen.layer);
      if (screen.tab === 'profile' && screen.uid) {
        if (activeTab !== 'profile' || currentProfileUserId !== screen.uid) window._goToProfile(screen.uid);
      } else if (!e.state && (route?.type === 'profile' || route?.type === 'speed_quiz' || route?.type === 'songless')) {
        openRouteFromUrl(route);
      } else if (screen.tab && screen.tab !== activeTab) {
        switchTab(screen.tab);
      }
      if (screen.layer === 'post' && screen.postId && !document.getElementById('post-view')) window._openPostView(screen.postId);
      window.dispatchEvent(new CustomEvent('screenrestore', { detail: screen })); // search and playlists sync their own view
    } finally {
      restoringHistory = false;
    }
    syncBackButton();
  });
});

const PROFILE_AVATARS = '.post-author-avatar, .comment-avatar, .dm-contact-avatar, .friend-avatar';

// Phone header: a back arrow once you are anywhere but the first screen
function syncBackButton() {
  document.getElementById('mobile-header')?.classList.toggle('can-go-back', (history.state?.depth || 0) > 0);
}

const TAB_TITLES = { feed: 'Feed', search: 'Pesquisar', playlists: 'Playlists', chat: 'Chat', desafios: 'Desafios', comparar: 'Comparar', profile: 'Perfil', admin: 'Admin' };
const setPageTitle = (name) => { document.title = `${name} · rede de música sem nome`; };

function switchTab(tabName) {
  if (tabName === 'admin' && !auth.isAdmin) tabName = 'feed';
  if (activeTab === 'desafios' && tabName !== 'desafios') { cleanupSpeedQuiz(); cleanupSongless(); }
  const uid = tabName === 'profile' ? (nextProfileId || getActiveUser().id) : undefined;
  nextProfileId = null;
  const from = screenKey(activeTab, currentProfileUserId);
  const to = screenKey(tabName, uid);
  if (from !== to) {
    saveScroll(from, ANCHOR, document.getElementById(`tab-${activeTab}`) || document);
    // Leaving the feed: it is frozen as drawn, so posts that arrive meanwhile wait behind the pill on return
    if (activeTab === 'feed' && !getCut(feedFilterMode)) cutFeedAtScreen(document.getElementById('feed-posts'));
    // What the tab left behind shows now (its own taps already redrew it): only later changes redraw it on return
    if (kept.built.has(activeTab) && activeTab !== 'feed') shownSignature[activeTab] = tabSignature(activeTab);
  }
  if (tabName !== 'profile') pushScreen({ tab: tabName });
  setPageTitle(TAB_TITLES[tabName] || 'Feed');
  activeTab = tabName;
  document.body.dataset.tab = tabName; // lets the layout differ per tab (the feed uses the full width)

  // Update nav items
  closeSidebarMore();
  document.querySelectorAll('.nav-item, .sidebar-active-user').forEach(el => el.classList.remove('active'));
  // Comparar fica em Desafios; Admin fica dentro do menu Mais
  const navKey = tabName === 'comparar' ? 'desafios' : tabName === 'admin' ? 'more' : tabName;
  const navEl = document.getElementById(`nav-${navKey}`);
  if (navEl) navEl.classList.add('active');

  // Keep reference to outgoing tab for smooth cross-dissolve exit (no abrupt snap)
  const prevEl = from !== to ? document.querySelector('.tab-view-content.active') : null;
  document.querySelectorAll('.tab-view-content.is-leaving').forEach(old => {
    old.getAnimations?.().forEach(a => a.cancel());
    old.classList.remove('is-leaving');
  });

  // Hide all tab contents
  document.querySelectorAll('.tab-view-content').forEach(el => el.classList.remove('active'));

  if (tabName === 'profile') enterProfile(uid); // the one place a profile becomes the screen (redraws stay in place)
  // Kept tabs: built on the first visit; afterwards only shown again (redrawn first if its data changed meanwhile)
  const build = needsBuild(tabName, kept, uid);
  if (build) {
    buildTab(tabName, uid, true);
    kept.built.add(tabName);
    if (tabName === 'profile') kept.profileUid = uid;
    shownSignature[tabName] = tabSignature(tabName);
  } else {
    if (tabSignature(tabName) !== shownSignature[tabName]) redrawTab(tabName);
    else if (tabName === 'feed') syncNewPostsPill(); // what arrived while away
    if (isStale(lastPull, Date.now())) { lastPull = Date.now(); pullNow(); } // new data redraws through refreshFromServer
  }

  const el = document.getElementById(`tab-${tabName}`);
  if (el) {
    el.getAnimations?.().forEach(a => a.cancel());
    el.classList.remove('is-leaving');
    el.classList.add('active');
  }
  if (prevEl && prevEl !== el && !transitioning() && !reducedMotion()) {
    prevEl.classList.add('is-leaving');
    transitionExit(prevEl, {
      to: { opacity: 0, transform: 'translate3d(0, 6px, 0)' },
      duration: 140,
      onDone: () => prevEl.classList.remove('is-leaving')
    });
  }
  // Another screen: exactly where it was left (never seen: top), then a short enter.
  // The same one again (its icon tapped): back to the top
  if (from !== to) { restoreScroll(to, el || document.body, ANCHOR); if (!transitioning()) enterPanel(el); } // a View Transition is its enter
  else if (el && hasFixedContent(el)) window.scrollTo({ top: 0, behavior: 'instant' }); // no glide: it would transform the tab
  else springScrollTop(el || document.body);
  // Measured only now: the tab is shown and scrolled where it will be (chat staggers its contacts once they load)
  if (build && el && LIST_ITEMS[tabName]) stagger(el.querySelectorAll(LIST_ITEMS[tabName]));
  syncMobileNav();

  // Fecha janelinha DM se aberta ao trocar para Chat/Admin
  if (tabName === 'chat' || tabName === 'admin') closeDMWindow();

  window.switchTab = switchTab;
}

// The items of each tab's list that enter in sequence on its first draw
const LIST_ITEMS = { feed: '.post-card', search: '.search-row', playlists: '.playlist-card', desafios: '.q-card, .rk-entry' };

/** Draw a tab from scratch. firstDraw: its first visit (or another profile), not a redraw with new data. */
function buildTab(tabName, uid, firstDraw) { // firstDraw is also the signal for Task 10's list entrances
  switch (tabName) {
    case 'feed': renderFeedTab(); break;
    case 'search': renderSearchTab(); break;
    case 'playlists': renderPlaylistsTab(document.getElementById('tab-playlists'), firstDraw); break;
    case 'chat': renderChatTab(firstDraw); break;
    case 'desafios': renderDesafiosTab(firstDraw); break;
    case 'comparar': renderCompararTab(); break;
    case 'profile': renderProfileTab(uid); break;
    case 'admin': renderAdminTab(document.getElementById('tab-admin')); break;
  }
}

function renderChatTab(firstDraw = false) {
  const tab = document.getElementById('tab-chat');
  if (!tab) return;
  import('./chat.js').then(c => {
    c.renderChatTab(tab);
    if (firstDraw && tab.classList.contains('active')) stagger(tab.querySelectorAll('.chat-contact-card')); // left before it loaded: no entrance offscreen
  });
}

// ──────────────────────────────────────────
// FEED TAB
// ──────────────────────────────────────────

function renderRightSidebar() {
  const aside = document.getElementById('app-right-sidebar');
  if (!aside) return;
  aside.innerHTML = `
    <section class="sidebar-widget" aria-labelledby="w-lyric">
      <div class="widget-header">
        <h3 id="w-lyric">Letra do dia</h3>
        <div class="daily-lyric-head-actions">
          <button type="button" class="daily-lyric-suggest-head is-ghost" onclick="window._openMyDailyLyricSuggestions()" title="Ver e editar minhas sugestões">
            <span>Minhas</span>
          </button>
          <button type="button" class="daily-lyric-suggest-head" onclick="window._openDailyLyricSuggest()" title="Sugerir uma letra para a fila">
            ${ICONS.plus}<span>Sugerir</span>
          </button>
        </div>
      </div>
      <div id="lyric-widget-content"></div>
    </section>

    <section class="sidebar-widget" aria-labelledby="w-following">
      <div class="widget-header">
        <h3 id="w-following">Seguindo</h3>
      </div>
      <div id="friends-widget"></div>
    </section>

    <section class="sidebar-widget" aria-labelledby="w-trending">
      <div class="widget-header">
        <h3 id="w-trending">Em alta</h3>
      </div>
      <div id="trending-widget"></div>
    </section>
    ${creditHtml()}`;

  renderDailyLyric(document.getElementById('lyric-widget-content'));
  const friendsEl = document.getElementById('friends-widget');
  if (friendsEl) renderFriendsWidget(friendsEl);
  const trendEl = document.getElementById('trending-widget');
  if (trendEl) renderTrendingWidget(trendEl);
}

function renderFeedTab() {
  const tab = document.getElementById('tab-feed');
  if (!tab) return;

  tab.innerHTML = `
    <div class="feed-main">
      <!-- Cabeçalho fixo da linha do tempo -->
      <div class="timeline-header">
      <h1 class="timeline-title">Página inicial</h1>
      <div class="feed-filter-bar" role="tablist" aria-label="Filtrar feed">
        <button class="feed-filter-btn${feedFilterMode === 'all' ? ' active' : ''}" data-filter="all" role="tab" onclick="setFeedFilter('all')">Para você</button>
        <button class="feed-filter-btn${feedFilterMode === 'following' ? ' active' : ''}" data-filter="following" role="tab" onclick="setFeedFilter('following')">Seguindo</button>
      </div>
      </div>

      <!-- Aviso do Wrapped Sem Nome (quando publicado no Admin) -->
      <div id="wrapped-banner-host" class="wrapped-banner-host" hidden></div>

      <!-- Letra do dia compacta no mobile/tablet (onde a sidebar direita fica oculta) -->
      <div class="feed-daily-lyric-mobile" id="feed-daily-lyric-mobile"></div>

      <!-- Post Creator -->
      <div id="creator-wrap"></div>

      <!-- Feed posts -->
      <div id="feed-posts"></div>
    </div>`;

  mountTabIndicator(tab.querySelector('.feed-filter-bar'), { key: 'feed' });
  mountWrappedBanner(document.getElementById('wrapped-banner-host'));
  renderMobileDailyLyric(document.getElementById('feed-daily-lyric-mobile'));
  window._refreshFeedAfterPost = () => flushNewPosts();
  window._refreshTitlesUI = () => {
    try { flushNewPosts(); } catch { /* ignore */ }
    try { window._refreshProfile?.(); } catch { /* ignore */ }
  };

  // Render creator
  const creatorWrap = document.getElementById('creator-wrap');
  if (creatorWrap) renderPostCreator(creatorWrap);

  // Pull-to-refresh no Feed (mobile/touch)
  bindFeedPullToRefresh(tab, async () => {
    try {
      await pullNow();
      flushNewPosts();
      showToast('Feed atualizado!');
    } catch {
      showToast('Não foi possível atualizar agora.');
    }
  });

  // Render feed
  const feedPosts = document.getElementById('feed-posts');
  if (feedPosts) { renderFeed(feedPosts, feedFilterMode); markFeedShown(); }
  // Swipe sideways on the posts to move between "Para você" and "Seguindo"
  bindSwipeTabs(feedPosts, {
    tabs: ['all', 'following'],
    current: () => feedFilterMode,
    onSwitch: (mode) => window.setFeedFilter(mode, { swiped: true }) // the swipe animates the panel itself
  });


  window.setFeedFilter = (mode, { swiped = false } = {}) => {
    const order = ['all', 'following'];
    const direction = tabDirection(order.indexOf(feedFilterMode), order.indexOf(mode));
    feedFilterMode = mode;
    clearCut(mode); // another list: everything it has, from the top
    hideNewPostsPill();
    const tabFeed = document.getElementById('tab-feed');
    if (tabFeed) {
      tabFeed.querySelectorAll('.feed-filter-btn').forEach(b => {
        const isTarget = b.dataset.filter === mode;
        b.classList.toggle('active', isTarget);
      });
    }
    const feedPostsEl = document.getElementById('feed-posts');
    if (feedPostsEl) {
      feedPostsEl.dataset.shown = ''; // another list: start from the first page
      renderFeed(feedPostsEl, feedFilterMode);
      markFeedShown();
      if (direction && !swiped) animatePanel(feedPostsEl, direction);
    }
  };
}

// ──────────────────────────────────────────
// SEARCH TAB
// ──────────────────────────────────────────

function renderSearchTab() {
  const tab = document.getElementById('tab-search');
  if (tab) renderSearchPage(tab);
}

// ──────────────────────────────────────────
// DESAFIOS TAB
// ──────────────────────────────────────────

function renderDesafiosTab(firstDraw = false) {
  const tab = document.getElementById('tab-desafios');
  if (!tab) return;

  tab.innerHTML = `
    <div class="challenges-wrap">
      <div class="page-header">
        <div>
          <div class="page-title">Desafios & Listas</div>
          <div class="page-sub">Escolha um desafio e complete sua lista de músicas</div>
        </div>
        <button class="doodle-btn doodle-btn-secondary" onclick="switchTab('comparar')">
          ${ICONS.compare} <span>Comparar listas</span>
        </button>
      </div>
      <div id="challenge-pills" style="margin-bottom:16px;display:flex;gap:6px;flex-wrap:wrap;"></div>
      <div id="questions-grid"></div>
    </div>`;

  let prevPillIdx = -1;
  const activePillIndex = () => {
    const pills = [...tab.querySelectorAll('#challenge-pills .pill-btn')];
    return pills.findIndex(p => p.classList.contains('active'));
  };

  const showChallenge = (id, first = false) => {
    const grid = document.getElementById('questions-grid');
    if (!grid) return;
    const nextIdx = activePillIndex();
    const dir = (!first && prevPillIdx >= 0 && nextIdx >= 0 && nextIdx !== prevPillIdx)
      ? tabDirection(prevPillIdx, nextIdx)
      : 0;
    if (nextIdx >= 0) prevPillIdx = nextIdx;

    if (isSpeedQuizView()) { cleanupSongless(); renderSpeedQuizChallenge(grid); }
    else if (isSonglessView()) { cleanupSpeedQuiz(); renderSonglessChallenge(grid); }
    else if (isRankingView()) { cleanupSpeedQuiz(); cleanupSongless(); renderRankingChallenge(grid); }
    else { cleanupSpeedQuiz(); cleanupSongless(); renderMusicAskGrid(grid, id, undefined, first); }

    if (dir && !reducedMotion()) {
      animatePanel(grid, dir);
    } else if (id && !first && !reducedMotion()) {
      animateSpring(grid, [{ opacity: 0, transform: 'translate3d(0, 8px, 0)' }, { opacity: 1, transform: 'none' }], 'snappy');
    }
    if (id && !isSpeedQuizView() && !isSonglessView()) stagger(grid.querySelectorAll(LIST_ITEMS.desafios)); // a pill tapped: another list (the tab's first draw staggers in switchTab)
    if (location.protocol.startsWith('http') && activeTab === 'desafios' && !restoringHistory) {
      history.replaceState(history.state, '', urlForScreen({ tab: 'desafios' }) || '/');
    }
  };
  renderChallengePills(document.getElementById('challenge-pills'), showChallenge);
  prevPillIdx = activePillIndex();
  showChallenge(undefined, firstDraw);

  window._refreshChallenges = () => renderDesafiosTab();
}

// ──────────────────────────────────────────
// COMPARAR TAB
// ──────────────────────────────────────────

function renderCompararTab() {
  const tab = document.getElementById('tab-comparar');
  if (!tab) return;
  tab.innerHTML = `<div id="compare-view-content"></div>`;
  const container = document.getElementById('compare-view-content');
  renderCompareView(container);
}

// ──────────────────────────────────────────
// PROFILE TAB
// ──────────────────────────────────────────

let currentProfileUserId = null;
let nextProfileId = null;

/** Draw the profile tab. Never a history step (switchTab's enterProfile is): a redraw of the same person keeps its sub-tab and open comments. */
function renderProfileTab(userId) {
  const tab = document.getElementById('tab-profile');
  if (!tab) return;
  const uid = userId || getActiveUser().id;
  const same = tab.dataset.uid === uid; // what the tab shows now (switchTab already moved currentProfileUserId)
  const subTab = same ? tab.querySelector('.profile-subtab-btn.active')?.dataset.profileTab : undefined;
  const openComments = same ? [...tab.querySelectorAll('.post-comments-section[data-open="true"]')].map(s => s.closest('.post-card')?.dataset.postId) : [];
  tab.innerHTML = '';
  tab.dataset.uid = uid;
  currentProfileUserId = uid;
  renderProfileView(tab, uid, subTab);
  openComments.forEach(id => {
    const section = id && tab.querySelector(`.post-card[data-post-id="${CSS.escape(id)}"] .post-comments-section`);
    if (!section) return;
    section.style.display = 'flex';
    section.dataset.open = 'true';
    attachMentionAutocomplete(section.querySelector('input[id^="comment-input-"]'));
  });
  shownSignature.profile = tabSignature('profile');
  syncMobileNav();
}

/** The profile screen is now this person's: history step, page title. */
function enterProfile(uid) {
  pushScreen({ tab: 'profile', uid });
  currentProfileUserId = uid;
  const profileUser = getUserById(uid);
  if (profileUser?.name) setPageTitle(`${profileUser.name}${profileUser.handle ? ` (${profileUser.handle})` : ''}`);
}

// ──────────────────────────────────────────
// NOTIFICATIONS PANEL TOGGLE
// ──────────────────────────────────────────

function toggleNotifPanel() {
  const overlay = document.getElementById('notif-overlay');
  if (!overlay) return;
  const isActive = overlay.classList.contains('active');
  if (isActive) {
    overlay.classList.remove('active');
    window._leaveLayer('notif');
  } else {
    window._pushLayer('notif');
    const panel = document.getElementById('notif-panel-content');
    if (panel) renderNotificationsPanel(panel);
    overlay.classList.add('active');
    growFrom(overlay.querySelector('.notifications-panel')); // laid out only once active
    if (panel) stagger(panel.querySelectorAll('.notif-item')); // drawn afresh on every open
    setCatMood('alert', 1400);
    renderNotifBadge(); // clear badge
  }
  document.getElementById('nav-notif')?.classList.toggle('active', !isActive);
  // Phone tab bar: the bell is the current "page" while the panel is open
  syncMobileNav();
  if (!isActive) {
    document.querySelectorAll('#mobile-tabbar .mobile-tab, #mobile-header .mobile-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === 'notif'));
  }
}

window.toggleNotifPanel = toggleNotifPanel;

// Unread messages on the Chat buttons (sidebar and phone tab bar)
function renderChatBadge() {
  const count = getUnreadMessageCount();
  document.querySelectorAll('#nav-chat, #mobile-tabbar [data-tab="chat"]').forEach(btn => {
    let badge = btn.querySelector('.chat-nav-badge');
    if (!count) { badge?.remove(); return; }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = `${btn.id === 'nav-chat' ? 'nav-badge' : 'mobile-badge'} chat-nav-badge`;
      btn.appendChild(badge);
    }
    badge.textContent = count > 9 ? '9+' : String(count);
  });
}
window._renderChatBadge = renderChatBadge;
window._renderNotifBadge = () => renderNotifBadge();

function renderNotifBadge() {
  const count = (getUnreadNotificationCount() + emailReminderUnread());
  const badge = document.querySelector('#nav-notif .nav-badge');
  const parent = document.getElementById('nav-notif');
  if (count > 0) {
    if (!badge && parent) {
      const b = document.createElement('span');
      b.className = 'nav-badge';
      b.textContent = count;
      parent.appendChild(b);
    } else if (badge) {
      badge.textContent = count;
    }
  } else if (badge) {
    badge.remove();
  }
  const mobileBell = document.querySelector('#mobile-header [data-tab="notif"]');
  if (mobileBell) {
    mobileBell.querySelector('.mobile-badge')?.remove();
    if (count > 0) mobileBell.insertAdjacentHTML('beforeend', `<span class="mobile-badge">${count > 9 ? '9+' : count}</span>`);
  }
}

// ──────────────────────────────────────────
// GLOBAL HANDLERS
// ──────────────────────────────────────────

function finishCloseCompose() {
  const wrap = document.getElementById('creator-wrap');
  if (!document.body.classList.contains('composing')) return;
  if (!wrap || reducedMotion()) {
    document.body.classList.remove('composing', 'composing-closing');
    return;
  }
  document.body.classList.add('composing-closing');
  transitionExit(wrap, {
    to: { opacity: 0, transform: 'translate3d(0, 26px, 0)' },
    duration: 170,
    onDone: () => {
      document.body.classList.remove('composing', 'composing-closing');
    }
  });
}

function bindGlobalHandlers() {

  window._openFeedback = () => openFeedbackModal(activeTab);
  window._openDisplay = () => openDisplaySettings();
  window._openAccount = () => openAccountSettings();
  window._composeNew = () => {
    const phone = isPhone();
    const wrap = document.getElementById('creator-wrap');
    wrap?.getAnimations?.().forEach(a => a.cancel());
    document.body.classList.remove('composing-closing');
    if (phone) document.body.classList.add('composing'); // before the switch: the composer is already fixed, so the feed enters with a fade only
    if (activeTab !== 'feed') switchTab('feed'); // already there: keep the feed where it was under the composer
    if (phone) {
      window._pushLayer('compose');
    } else {
      window.scrollTo({ top: 0 });
    }
    setTimeout(() => document.getElementById('creator-text')?.focus(), 0);
  };
  // Closing keeps what you wrote (like a draft) until you post or clear it
  window._closeCompose = () => {
    finishCloseCompose();
    window._leaveLayer('compose');
  };
  window._logout = async () => {
    stopSync();
    if (isNativeApp()) await import('./push.js').then(p => p.forgetDevice()).catch(() => { }); // this phone stops getting the account's notices
    logout();
  };

  // Navigate to any profile
  window._goToProfile = (userId) => {
    // Already on this profile (its author tapped inside a post opened from it): stay where it was
    if (activeTab === 'profile' && currentProfileUserId === (userId || getActiveUser().id)) return;
    const go = () => {
      nextProfileId = userId; // the profile tab opens straight on this person (one history step)
      switchTab('profile');
      // The sidebar footer stands for the user's own profile: only keep it highlighted there
      const isOwn = !userId || userId === getActiveUser().id;
      document.getElementById('nav-profile')?.classList.toggle('active', isOwn);
    };
    // Tapped on someone's avatar (or the name beside it): the avatar flies to the profile's, if the profile is cached
    const box = window.event?.target?.closest?.('[onclick], [data-profile]');
    const from = box?.matches(PROFILE_AVATARS) ? box : box?.querySelector(PROFILE_AVATARS);
    if (!from) { go(); return; }
    withTransition(go, getUserById(userId || getActiveUser().id)
      ? { from, toSelector: '#tab-profile .profile-avatar-wrap', name: 'profile-avatar' } : undefined);
  };

  // "Comparar desafios" on a profile: the comparison opens already on that person
  window._compareWith = (userId) => {
    const wasBuilt = kept.built.has('comparar');
    openCompareWith(userId);
    switchTab('comparar');
    if (wasBuilt) window._refreshCompareView?.(); // a kept comparison opens on this person too
  };
  // Comparar on a profile: challenges are compared only with people you follow
  window._compareFromProfile = (userId) => {
    if (!isFollowing(userId)) { showToast('Siga para comparar desafios'); return; }
    window._compareWith(userId);
  };

  // Helper: copy direct URL with subtle icon feedback + discreet toast
  const copyDirectUrl = (url, successMsg, triggerBtn) => {
    const flashBtn = () => {
      if (!triggerBtn || triggerBtn.dataset.copied === '1') return;
      const origHtml = triggerBtn.innerHTML;
      triggerBtn.dataset.copied = '1';
      triggerBtn.classList.add('is-copied');
      const hasLabel = Boolean(triggerBtn.querySelector('span'));
      swapContent(triggerBtn, hasLabel ? `${ICONS.check}<span>Copiado</span>` : ICONS.check);
      popIcon(triggerBtn);
      setTimeout(() => {
        if (!triggerBtn.isConnected) return;
        delete triggerBtn.dataset.copied;
        triggerBtn.classList.remove('is-copied');
        swapContent(triggerBtn, origHtml);
      }, 1500);
    };
    const fallbackCopy = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;top:0;left:0;';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        flashBtn();
        showDoodleToast(successMsg);
      } catch {
        showDoodleToast(url);
      }
    };
    if (!navigator.clipboard?.writeText) { fallbackCopy(); return; }
    navigator.clipboard.writeText(url).then(() => {
      flashBtn();
      showDoodleToast(successMsg);
    }, fallbackCopy);
  };

  window._openShareSheet = openShareSheet;

  // Direct link to profile (/@handle) → opens Share Sheet (WhatsApp, X, Instagram, Telegram, Copy)
  window._copyProfileLink = (handle) => {
    const clean = String(handle || '').trim();
    if (!clean) return;
    const normalized = clean.startsWith('@') ? clean : `@${clean}`;
    openShareSheet({
      title: `Perfil ${normalized}`,
      text: `Veja o perfil de ${normalized} na rede de música sem nome`,
      url: `${publicOrigin()}/${normalized}`
    });
  };

  // Direct link to post (/post/:id) → opens Share Sheet (WhatsApp, X, Instagram, Telegram, Copy)
  window._copyPostLink = (postId) => {
    if (!postId) return;
    const post = getPostById(postId);
    const author = post ? getUserById(post.authorId) : null;
    const snippet = (post?.text || post?.song?.title || 'Post na rede de música sem nome').slice(0, 80);
    openShareSheet({
      title: author ? `Post de ${author.name}` : 'Compartilhar post',
      text: author ? `${author.name}: "${snippet}"` : snippet,
      url: `${publicOrigin()}/post/${encodeURIComponent(postId)}`
    });
  };

  // Follow toggle
  window._toggleFollow = (userId, opts = {}) => {
    const nowFollowing = toggleFollow(userId);
    if (!opts.silent) showToast(nowFollowing ? 'Seguindo!' : 'Deixou de seguir.');

    // Update every follow button for this user (profile header, search list, follow-list modal)
    document.querySelectorAll(`[data-follow-id="${userId}"]`).forEach(btn => {
      btn.textContent = nowFollowing ? 'Seguindo' : 'Seguir';
      btn.classList.toggle('following', nowFollowing);
    });
    // Mensagens só com quem você segue; números do perfil aberto na hora
    document.querySelectorAll(`[data-dm-id="${userId}"]`).forEach(btn => { btn.hidden = !nowFollowing; });
    import('./profile.js').then(m => m.refreshProfileFollowState());

    // Update friend list
    const friendsEl = document.getElementById('friends-widget');
    if (friendsEl) renderFriendsWidget(friendsEl);
  };

  // Like post
  window._likePost = (postId, btn) => {
    toggleLikePost(postId);
    const post = getPostById(postId);
    if (!post) return;
    const liked = post.likes.includes(getActiveUser().id);
    if (liked) setCatMood('love', 1400);
    // Every copy of this post on screen (feed, profile, open post) changes in place: nothing reflows
    document.querySelectorAll(`.post-card[data-post-id="${CSS.escape(postId)}"] .btn-post-action[onclick*="_likePost"]`).forEach(b => {
      b.classList.toggle('liked', liked);
      const icon = b.querySelector('svg');
      if (icon) icon.outerHTML = liked ? ICONS.heartFilled : ICONS.heartEmpty;
      rollNumber(b.querySelector('.like-count'), post.likes.length, liked ? 1 : -1);
      if (liked) popIcon(b);
    });
    markPostsShown();
  };

  const refreshPostsView = () => {
    if (activeTab === 'feed') {
      const feedEl = document.getElementById('feed-posts');
      // Posts glide to their new places instead of jumping (FLIP)
      if (feedEl) { flip(feedEl, '.post-card', () => renderFeed(feedEl, feedFilterMode)); markFeedShown(); syncNewPostsPill(); }
    } else if (activeTab === 'profile') {
      window._refreshProfile?.();
    }
  };

  // Repost
  window._repostPost = (postId, btn) => {
    toggleRepostPost(postId);
    const post = getPostById(postId);
    const activeUser = getActiveUser();
    const isNowReposted = post && Array.isArray(post.reposts) && post.reposts.includes(activeUser.id);
    showToast(isNowReposted ? 'Repostado!' : 'Repost removido.');
    document.querySelectorAll(`.post-card[data-post-id="${CSS.escape(postId)}"] .btn-post-action[onclick*="_repostPost"]`).forEach(b => {
      b.classList.toggle('reposted', isNowReposted);
      rollNumber(b.querySelector('.repost-count'), (post?.reposts || []).length, isNowReposted ? 1 : -1);
      if (isNowReposted) popIcon(b);
    });
    markPostsShown();
    // "Seguindo" lists reposts, so there the list itself changes
    if (activeTab === 'feed' && feedFilterMode === 'following') refreshPostsView();
    else if (activeTab === 'profile') refreshPostsView();
  };

  // Bookmark
  window._bookmarkPost = (postId) => {
    const saved = toggleBookmark(postId);
    showToast(saved ? 'Post salvo!' : 'Removido dos salvos.');
    // Close options dropdown
    document.querySelectorAll('.post-options-dropdown').forEach(d => setPopover(d, false));
    document.querySelectorAll(`.post-card[data-post-id="${CSS.escape(postId)}"] .btn-post-action[onclick*="_bookmarkPost"]`).forEach(b => {
      b.classList.toggle('bookmarked', saved);
      const icon = b.querySelector('svg');
      if (icon) icon.outerHTML = saved ? ICONS.bookmarkFilled : ICONS.bookmark;
      if (saved) popIcon(b);
    });
    if (activeTab === 'profile') refreshPostsView();
  };

  // Toggle comments: window._toggleComments is defined in feed.js

  // Submit comment
  window._submitComment = (postId, btn) => {
    if (window._submitRichComment) {
      window._submitRichComment(postId, btn);
      return;
    }
    let postCard = btn ? btn.closest('.post-card') : null;
    if (!postCard) {
      const cards = Array.from(document.querySelectorAll(`.post-card[data-post-id="${postId}"]`));
      postCard = cards.find(c => c.offsetParent !== null && !c.closest('.tab-view-content:not(.active)')) || cards[0];
    }
    const input = postCard ? postCard.querySelector('.doodle-input') : document.getElementById(`comment-input-${postId}`);
    const text = input?.value?.trim();
    if (!text) return;
    addCommentToPost(postId, text);
    if (input) input.value = '';
    refreshPostsView();
  };

  // Edit post modal
  window._closeEditPost = () => {
    window.closeModal('edit-post-modal');
    window.closeDoodleModal('edit-post-modal');
  };

  window._openEditPost = (postId) => {
    document.querySelectorAll('.post-options-dropdown').forEach(d => setPopover(d, false));
    const post = getPostById(postId);
    if (!post) return;

    let modal = document.getElementById('edit-post-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'edit-post-modal';
      modal.className = 'modal-overlay';
      modal.innerHTML = `
        <div class="modal-box" style="max-width:480px;">
          <div class="modal-header">
            <h3>Editar Publicação</h3>
            <button class="modal-close" onclick="window._closeEditPost()">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
          </div>
          <div class="modal-body" id="edit-post-modal-body"></div>
        </div>`;
      document.body.appendChild(modal);
    }

    const body = document.getElementById('edit-post-modal-body');
    if (body) {
      body.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:12px;">
          <div>
            <label class="form-label">Texto da publicação</label>
            <textarea id="edit-post-text-input" class="doodle-input" rows="4" placeholder="Escreva seu post...">${esc(post.text || '')}</textarea>
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px;">
            <button type="button" class="doodle-btn doodle-btn-ghost" onclick="window._closeEditPost()">Cancelar</button>
            <button type="button" class="doodle-btn doodle-btn-primary" onclick="window._saveEditedPost('${post.id}')">Salvar Alterações</button>
          </div>
        </div>`;
    }

    window.openModal('edit-post-modal');
  };

  window._saveEditedPost = (postId) => {
    const text = document.getElementById('edit-post-text-input')?.value || '';
    updatePost(postId, { text });
    window._closeEditPost();
    showToast('Post atualizado!');
    refreshPostsView();
  };

  // Pin post
  window._pinPost = (postId) => {
    pinPost(postId);
    const activeUser = getActiveUser();
    showToast(activeUser.pinnedPostId === postId ? 'Post fixado!' : 'Post desfixado.');
    document.querySelectorAll('.post-options-dropdown').forEach(d => setPopover(d, false));
    refreshPostsView();
  };

  // Delete post
  window._deletePost = async (postId) => {
    document.querySelectorAll('.post-options-dropdown').forEach(d => setPopover(d, false));
    const ok = await appConfirm({
      title: 'Excluir post',
      message: 'Tem certeza que deseja excluir este post? Esta ação não pode ser desfeita.',
      confirmLabel: 'Excluir',
      danger: true
    });
    if (!ok) return;
    const hadRanking = Boolean(getPostById(postId)?.ranking?.key);
    deletePost(postId);
    if (hadRanking) kept.built.delete('desafios');
    ['all', 'following'].forEach(m => getCut(m)?.shownIds.delete(postId)); // yours goes now (others' deletions wait for the pill)
    showToast('Post excluído.');
    refreshPostsView();
  };

  // Report user
  window._reportUser = (userId) => {
    showToast('Usuário reportado. Obrigado.');
    document.querySelectorAll('.post-options-dropdown').forEach(d => setPopover(d, false));
  };

  // Post options dropdown — contextual to clicked card
  window._togglePostOptions = (postId, event) => {
    if (event) event.stopPropagation();
    const btn = event ? (event.currentTarget || event.target.closest('.post-options-btn')) : null;
    const postCard = btn ? btn.closest('.post-card') : null;
    const dropdown = postCard ? postCard.querySelector('.post-options-dropdown') : document.getElementById(`post-options-${postId}`);
    if (!dropdown) return;
    const wasOpen = dropdown.dataset.open === 'true';
    document.querySelectorAll('.post-options-dropdown').forEach(d => setPopover(d, false));
    if (!wasOpen) setPopover(dropdown, true, btn);
  };

  // Cache for resolved iTunes tracks to avoid repeated network requests
  const _trackSearchCache = new Map();

  // Play track via globalAudio with dynamic iTunes search & HD artwork enrichment
  window._playTrack = async (track) => {
    if (!track) return;

    // Check if this track is already active in globalAudio
    const cur = globalAudio.getCurrentTrack();
    const isSameTrack = cur && (
      (track.id && cur.id && String(track.id) === String(cur.id)) ||
      (track.previewUrl && cur.previewUrl && track.previewUrl === cur.previewUrl) ||
      (track.title && cur.title && track.title.trim().toLowerCase() === cur.title.trim().toLowerCase() &&
        track.artist && cur.artist && track.artist.trim().toLowerCase() === cur.artist.trim().toLowerCase())
    );

    if (isSameTrack) {
      globalAudio.playTrack(cur);
      return;
    }

    let trackToPlay = { ...track };
    const cacheKey = `${track.title || ''} ${track.artist || ''}`.trim().toLowerCase();

    if (!trackToPlay.previewUrl && cacheKey) {
      if (_trackSearchCache.has(cacheKey)) {
        const cached = _trackSearchCache.get(cacheKey);
        trackToPlay = { ...trackToPlay, ...cached };
      } else {
        showToast(`Buscando áudio de "${track.title || 'Música'}" no iTunes...`);
        try {
          const results = await searchTracks(cacheKey, 1);
          if (results && results.length > 0) {
            const enriched = {
              ...trackToPlay,
              previewUrl: results[0].previewUrl,
              artwork: results[0].artwork || trackToPlay.artwork,
              duration: results[0].duration || trackToPlay.duration,
              id: results[0].id || trackToPlay.id
            };
            _trackSearchCache.set(cacheKey, enriched);
            trackToPlay = enriched;
          } else {
            showToast(`Prévia não encontrada para "${track.title}".`);
            return;
          }
        } catch (e) {
          console.warn('iTunes track enrichment error:', e);
          showToast(`Erro ao buscar áudio no iTunes.`);
          return;
        }
      }
    }

    globalAudio.playTrack(trackToPlay);
  };

  window._togglePlayerPlay = () => globalAudio.togglePlayPause();
  window._prevTrack = () => globalAudio.previousTrack();
  window._nextTrack = () => globalAudio.nextTrack();
  window._seekPlayer = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const pct = (event.clientX - rect.left) / rect.width * 100;
    globalAudio.seekToPercent(pct);
  };


  // Global helper to search for artist songs in iTunes catalog
  window._searchArtistInCatalog = (artistName) => openSearch(artistName);

  // Submit post
  window._submitPost = async () => {
    const textEl = document.getElementById('creator-text');
    const text = textEl?.value?.trim() || '';

    // Only include lyrics if the lyrics attachment container is active and visible
    const lyricsBox = document.getElementById('creator-lyrics-attach');
    const isLyricsActive = lyricsBox && lyricsBox.style.display !== 'none' && lyricsBox.innerHTML.trim() !== '';

    let lyrics = '';
    let lyricsSong = '';
    let lyricsArt = '';

    if (isLyricsActive) {
      const lyricsEl = document.getElementById('creator-lyrics');
      const lyricsSongEl = document.getElementById('creator-lyrics-song');
      const lyricsArtEl = document.getElementById('creator-lyrics-art');

      lyrics = lyricsEl?.value?.trim() || '';
      lyricsSong = lyricsSongEl?.value?.trim() || '';
      lyricsArt = lyricsArtEl?.value?.trim() || '';
    }

    // Check rating active
    const ratingBox = document.getElementById('creator-rating-attach');
    const isRatingActive = ratingBox && ratingBox.style.display !== 'none';

    if (window._pendingCreatorVideoPromise) {
      showToast('Finalizando envio do vídeo…');
      await window._pendingCreatorVideoPromise;
    }

    const pollOptions = window._pendingCreatorPoll || null;
    const images = [...(window._pendingCreatorImages || [])];
    const video = window._pendingCreatorVideo || null;
    if (!text && !lyrics && !window._pendingCreatorSong && !images.length && !video && !window._pendingCreatorPlaylist && !pollOptions) {
      showToast('Escreva algo ou anexe uma música, foto, vídeo, letra ou votação.');
      return;
    }

    {
      const finalRating = isRatingActive ? (creatorState.rating || 0) : 0;

      createPost({
        text,
        lyrics,
        lyricsSong,
        lyricsArt,
        rating: finalRating,
        imageUrl: images[0] || '',
        images,
        video,
        ...creatorImageSize(images[0]),
        mentions: mentionedIds(text),
        song: window._pendingCreatorSong || null,
        playlistId: window._pendingCreatorPlaylist?.id || null,
        poll: pollOptions ? { options: pollOptions } : null
      });

      // Cleanup creator
      if (textEl) textEl.value = '';
      window._pendingCreatorSong = null;
      window._pendingCreatorPlaylist = null;
      window._pendingCreatorImages = [];
      window._removeCreatorVideo?.();
      window._removeCreatorPoll();
      if (window._creatorRemoveLyrics) window._creatorRemoveLyrics();
      if (window._removeCreatorSong) window._removeCreatorSong();
      if (window._removeCreatorPlaylist) window._removeCreatorPlaylist();
      if (window._removeCreatorImage) window._removeCreatorImage();
      if (ratingBox) ratingBox.style.display = 'none';
      creatorState.rating = 0;

      showToast('Post publicado!');
      setCatMood('happy', 1600);
      if (document.body.classList.contains('composing')) window._closeCompose();
      // Fresh composer, and the new post slides in on top while the rest move down (no full redraw)
      const creatorWrap = document.getElementById('creator-wrap');
      const feedEl = document.getElementById('feed-posts');
      if (creatorWrap && feedEl) {
        renderPostCreator(creatorWrap);
        flushNewPosts(); // your post on top, with whatever was waiting
      } else {
        clearCut(feedFilterMode);
        renderFeedTab();
      }
    }
  };

  // Creator: song poll (2–4 songs people vote on)
  window._creatorOpenPoll = () => openPollBuilder(window._pendingCreatorPoll || [], (options) => {
    window._pendingCreatorPoll = options;
    const el = document.getElementById('creator-poll-attach');
    if (!el) return;
    el.style.display = 'block';
    el.innerHTML = `
      <div class="creator-attached-song creator-attached-poll">
        <div>
          <div style="font-size:var(--fs-detail);font-weight:800;color:var(--text)">${ICONS.poll} Votação com ${options.length} músicas</div>
          <div style="font-size:var(--fs-detail);color:var(--text-2)">${options.map(o => esc(o.title)).join(' · ')}</div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button class="doodle-btn doodle-btn-ghost doodle-btn-sm" onclick="window._creatorOpenPoll()">Editar</button>
          <button class="doodle-btn doodle-btn-ghost doodle-btn-sm" onclick="window._removeCreatorPoll()">Remover</button>
        </div>
      </div>`;
  });
  window._removeCreatorPoll = () => {
    window._pendingCreatorPoll = null;
    const el = document.getElementById('creator-poll-attach');
    if (el) { el.style.display = 'none'; el.innerHTML = ''; }
  };

  // Creator attach song (set from search modal)
  window._setCreatorSong = (track) => {
    window._pendingCreatorSong = track;
    const el = document.getElementById('creator-song-attach');
    if (!el) return;
    el.style.display = 'block';
    el.innerHTML = `
      <div class="creator-attached-song">
        <div class="creator-attached-song-info">
          ${track.artwork ? `<img alt="" src="${safeUrl(track.artwork)}" class="creator-attached-song-art">` : ''}
          <div class="creator-attached-song-meta">
            <div class="creator-attached-song-title">${esc(track.title)}</div>
            <div class="creator-attached-song-artist">${esc(track.artist)}</div>
          </div>
        </div>
        <div class="creator-attached-song-actions">
          <button type="button" class="post-song-play-btn${playClass(track)}" ${playAttr(track)} onclick="window._playTrack(${jsArg(track)})" title="Ouvir prévia" aria-label="Ouvir ${esc(track.title)}">${playIcon(track)}</button>
          <button type="button" class="btn-attach creator-lyrics-rm" onclick="window._removeCreatorSong()" aria-label="Remover música" title="Remover">${ICONS.close}</button>
        </div>
      </div>`;
  };

  window._removeCreatorSong = () => {
    window._pendingCreatorSong = null;
    const el = document.getElementById('creator-song-attach');
    if (el) { el.style.display = 'none'; el.innerHTML = ''; }
  };

  // Creator attach playlist
  window._creatorOpenPlaylistPicker = () => {
    const modal = document.getElementById('playlist-picker-modal');
    if (!modal) return;
    const body = modal.querySelector('.modal-body');
    const user = getActiveUser();
    const all = getAllPlaylists();

    // Put user playlists first
    const myPlaylists = all.filter(p => p.authorId === user.id);
    const otherPlaylists = all.filter(p => p.authorId !== user.id);
    const sorted = [...myPlaylists, ...otherPlaylists];

    if (!sorted.length) {
      body.innerHTML = `
        <div style="text-align:center;padding:30px 10px;color:var(--muted);">
          <div style="font-size:2rem;color:var(--purple-light);margin-bottom:8px;">${ICONS.playlist}</div>
          <p style="margin-bottom:14px;font-size:var(--fs-detail);">Nenhuma playlist encontrada.</p>
          <button class="doodle-btn doodle-btn-primary doodle-btn-sm" onclick="closeDoodleModal('playlist-picker-modal');if(document.body.dataset.tab!=='playlists')switchTab('playlists');window._openCreatePlaylistModal();">
            Criar Nova Playlist
          </button>
        </div>`;
    } else {
      body.innerHTML = `
        <div style="font-size:var(--fs-detail);color:var(--muted);margin-bottom:12px;">
          Selecione uma playlist para anexar ao seu post:
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;max-height:340px;overflow-y:auto;padding-right:4px;">
          ${sorted.map(pl => {
        const isMine = pl.authorId === user.id;
        const songs = pl.songs || [];
        const coverArt = pl.coverUrl || (songs.find(s => !!s.artwork)?.artwork || '');
        return `
              <div class="playlist-picker-item" onclick="window._setCreatorPlaylist('${pl.id}')">
                <div style="width:46px;height:46px;border-radius:6px;overflow:hidden;background:#000;flex-shrink:0;display:flex;align-items:center;justify-content:center;">
                  ${coverArt ? `<img alt="" src="${safeUrl(coverArt)}" style="width:100%;height:100%;object-fit:cover;">` : `<span style="color:var(--purple-light);">${ICONS.playlist}</span>`}
                </div>
                <div style="flex:1;min-width:0;">
                  <div style="font-size:var(--fs-detail);font-weight:800;color:var(--white);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(pl.title)}</div>
                  <div style="font-size:var(--fs-detail);color:var(--purple-light);">${isMine ? 'Sua playlist' : 'Da comunidade'} &bull; ${songs.length} faixas</div>
                </div>
                <button class="doodle-btn doodle-btn-secondary doodle-btn-sm" style="flex-shrink:0;">
                  Selecionar
                </button>
              </div>`;
      }).join('')}
        </div>`;
    }

    openDoodleModal('playlist-picker-modal');
  };

  window._setCreatorPlaylist = (playlistId) => {
    const pl = getPlaylistById(playlistId);
    if (!pl) return;
    window._pendingCreatorPlaylist = pl;
    closeDoodleModal('playlist-picker-modal');
    const el = document.getElementById('creator-playlist-attach');
    if (!el) return;
    const songs = pl.songs || [];
    const coverArt = pl.coverUrl || (songs.find(s => !!s.artwork)?.artwork || '');

    el.style.display = 'block';
    el.innerHTML = `
      <div class="creator-attached-playlist" style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;background:linear-gradient(135deg,color-mix(in srgb, var(--hover) 85%, transparent),color-mix(in srgb, var(--surface) 95%, transparent));border:1px solid var(--purple-accent);border-radius:10px;margin-top:10px;">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          <div style="width:40px;height:40px;border-radius:6px;overflow:hidden;background:#000;flex-shrink:0;display:flex;align-items:center;justify-content:center;">
            ${coverArt ? `<img alt="" src="${safeUrl(coverArt)}" style="width:100%;height:100%;object-fit:cover;">` : `<span style="color:var(--purple-light);">${ICONS.playlist}</span>`}
          </div>
          <div style="min-width:0;">
            <div style="font-size:var(--fs-detail);font-weight:800;color:var(--purple-light);">Playlist Anexada</div>
            <div style="font-size:var(--fs-detail);font-weight:800;color:var(--white);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(pl.title)}</div>
          </div>
        </div>
        <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" style="color:var(--danger);" onclick="window._removeCreatorPlaylist()">Remover</button>
      </div>`;

    showToast(`Playlist "${pl.title}" anexada!`);
  };

  window._removeCreatorPlaylist = () => {
    window._pendingCreatorPlaylist = null;
    const el = document.getElementById('creator-playlist-attach');
    if (el) { el.style.display = 'none'; el.innerHTML = ''; }
  };

  window._goToSharedPlaylist = (playlistId) => {
    if (activeTab !== 'playlists') switchTab('playlists'); // already there: the list keeps its place under the playlist
    window._viewPlaylist?.(playlistId);
  };

  // Creator search for song
  window._creatorOpenSearch = () => {
    openSearchModalForFeed();
  };

  // Creator search for lyrics song
  window._openSearchForLyrics = () => {
    openSearchModalForLyrics();
  };

  // Star picker for creator: window._pickStar is defined by renderCreatorRating() in feed.js

  // Profile actions
  window._openProfileEdit = () => renderProfileEditModal();
  window._editFeaturedSong = () => {
    openSearchModalForFeaturedSong();
  };
  window._removeFeaturedSong = () => {
    setFeaturedSong(null);
    showToast('Música em destaque removida.');
    window._refreshProfile?.();
    import('./profile.js').then(m => m.refreshFeaturedEditRow());
  };
  // Profile photo and banner: both open the photo editor (position + zoom); the result syncs to the server
  const savePhoto = (field, value, message) => {
    const user = getActiveUser();
    const fallback = field === 'avatar' ? (user.name || '?').trim()[0]?.toUpperCase() || '?' : '';
    updateUser(user.id, { [field]: value || fallback });
    showToast(message);
    refreshSidebarUser();
    window._refreshProfile?.();
  };

  window._editAvatar = () => {
    const user = getActiveUser();
    openPhotoEditor({
      kind: 'avatar',
      src: isImageAvatar(user.avatar) ? user.avatar : '',
      onSave: (url) => savePhoto('avatar', url, url ? 'Foto de perfil atualizada.' : 'Foto de perfil removida.')
    });
  };

  window._editBanner = () => {
    openPhotoEditor({
      kind: 'banner',
      src: getActiveUser().bannerUrl || '',
      onSave: (url) => savePhoto('bannerUrl', url, url ? 'Banner atualizado.' : 'Banner removido.')
    });
  };
  window._openBannerModal = window._editBanner;

  // ──────────────────────────────────────────
  // SPOTIFY / LAST.FM / CUSTOM TOP ARTISTS HANDLERS
  // ──────────────────────────────────────────
  let currentMusicServiceTab = 'lastfm';
  let tempPickerArtists = [];

  window._openSpotifyModal = () => {
    const user = getActiveUser();
    const input = document.getElementById('music-service-input');
    if (input) input.value = user.spotifyUsername || '';
    tempPickerArtists = user.topArtistsMonth ? [...user.topArtistsMonth] : [];
    const syncError = document.getElementById('music-service-error');
    if (syncError) { syncError.textContent = ''; syncError.hidden = true; }
    renderPickerSelectedList();
    window._setMusicServiceTab(user.musicService || 'lastfm');
    openModal('spotify-modal');
  };

  window._setMusicServiceTab = (service) => {
    currentMusicServiceTab = service === 'picker' ? 'picker' : 'lastfm';
    const btnLm = document.getElementById('tab-btn-lastfm');
    const btnPk = document.getElementById('tab-btn-picker');
    const inputMode = document.getElementById('service-input-mode');
    const pickerMode = document.getElementById('service-picker-mode');
    const label = document.getElementById('music-service-label');
    const hint = document.getElementById('music-service-hint');

    // Reset styles
    [btnLm, btnPk].forEach(b => { if (b) b.className = 'doodle-btn doodle-btn-secondary doodle-btn-sm'; });

    if (currentMusicServiceTab === 'picker') {
      if (btnPk) btnPk.className = 'doodle-btn doodle-btn-primary doodle-btn-sm';
      if (inputMode) inputMode.style.display = 'none';
      if (pickerMode) pickerMode.style.display = 'block';
    } else {
      if (btnLm) btnLm.className = 'doodle-btn doodle-btn-primary doodle-btn-sm';
      if (inputMode) inputMode.style.display = 'block';
      if (pickerMode) pickerMode.style.display = 'none';
      if (label) label.textContent = 'Nome de usuário no Last.fm (scrobbles)';
      if (hint) hint.innerHTML = 'Dica: Busca seus <strong>Top 5 Artistas do Mês</strong> e scrobbles reais em tempo real via Last.fm API.';
    }
  };

  function renderPickerSelectedList() {
    const listEl = document.getElementById('picker-selected-list');
    if (!listEl) return;

    if (!tempPickerArtists.length) {
      listEl.innerHTML = `<div style="font-size:var(--fs-detail);color:var(--muted);padding:6px;">Nenhum artista selecionado ainda. Pesquise acima!</div>`;
      return;
    }

    listEl.innerHTML = tempPickerArtists.map((a, i) => `
      <div style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--bg-card);border:var(--border);border-radius:var(--radius-md);">
        <span style="font-size:var(--fs-detail);font-weight:800;color:var(--purple-light);width:18px;">#${i + 1}</span>
        <img alt="" src="${safeUrl(a.imageUrl || 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80')}" style="width:30px;height:30px;border-radius:50%;object-fit:cover;">
        <div style="flex:1;min-width:0;">
          <div style="font-size:var(--fs-detail);font-weight:800;color:var(--white);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(a.name)}</div>
          <div style="font-size:var(--fs-detail);color:var(--muted);">${esc(a.genre || 'Artista')}</div>
        </div>
        <button class="doodle-btn doodle-btn-ghost doodle-btn-sm" style="padding:2px 6px;color:var(--danger);" onclick="window._removeArtistFromPicker(${i})">&times;</button>
      </div>
    `).join('');
  }

  window._removeArtistFromPicker = (idx) => {
    tempPickerArtists.splice(idx, 1);
    tempPickerArtists.forEach((a, i) => { a.rank = i + 1; });
    renderPickerSelectedList();
  };

  window._searchArtistForPicker = async () => {
    const inp = document.getElementById('picker-artist-search');
    const q = inp ? inp.value.trim() : '';
    const resEl = document.getElementById('picker-search-results');
    if (!q || !resEl) return;

    resEl.innerHTML = `<div style="font-size:var(--fs-detail);color:var(--purple-light);padding:8px;">Buscando "${esc(q)}" no catálogo...</div>`;

    try {
      const tracks = await searchTracks(q, 8);
      if (!tracks.length) {
        resEl.innerHTML = `<div style="font-size:var(--fs-detail);color:var(--muted);padding:8px;">Nenhum artista encontrado para "${esc(q)}".</div>`;
        return;
      }

      // Deduplicate artists
      const uniqueArtists = [];
      const seen = new Set();
      tracks.forEach(t => {
        if (!seen.has(t.artist.toLowerCase())) {
          seen.add(t.artist.toLowerCase());
          uniqueArtists.push({
            name: t.artist,
            imageUrl: t.artwork,
            genre: t.genre || 'Música'
          });
        }
      });

      // Real artist photos instead of album covers (falls back to the cover when none is found)
      await Promise.all(uniqueArtists.map(async a => {
        a.imageUrl = (await getArtistImage(a.name)) || a.imageUrl;
      }));

      resEl.innerHTML = uniqueArtists.map(a => `
        <div style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--bg-card);border:var(--border);border-radius:var(--radius-md);margin-bottom:4px;">
          <img alt="" src="${safeUrl(a.imageUrl)}" style="width:32px;height:32px;border-radius:50%;object-fit:cover;">
          <div style="flex:1;min-width:0;">
            <div style="font-size:var(--fs-detail);font-weight:800;color:var(--white);">${esc(a.name)}</div>
            <div style="font-size:var(--fs-detail);color:var(--muted);">${esc(a.genre)}</div>
          </div>
          <button class="doodle-btn doodle-btn-primary doodle-btn-sm" onclick="window._addArtistToPicker(${jsArg(a)})">+ Adicionar</button>
        </div>
      `).join('');
    } catch (err) {
      resEl.innerHTML = `<div style="font-size:var(--fs-detail);color:var(--danger);padding:8px;">Erro na busca: ${esc(err.message)}</div>`;
    }
  };

  window._addArtistToPicker = (artist) => {
    if (tempPickerArtists.length >= 5) {
      showToast('Seu Top 5 já está completo. Remova um para adicionar outro.');
      return;
    }
    if (tempPickerArtists.some(a => a.name.toLowerCase() === artist.name.toLowerCase())) {
      showToast('Este artista já está na lista.');
      return;
    }

    tempPickerArtists.push({
      rank: tempPickerArtists.length + 1,
      name: artist.name,
      imageUrl: artist.imageUrl,
      genre: artist.genre,
      playcount: 0
    });

    renderPickerSelectedList();
    showToast(`"${artist.name}" adicionado ao Top 5!`);
  };

  window._submitMusicServiceSync = async () => {
    const input = document.getElementById('music-service-input');
    const username = input ? input.value.trim() : '';
    const btn = document.getElementById('btn-sync-music-service');
    const activeUser = getActiveUser();

    if (currentMusicServiceTab === 'picker') {
      if (tempPickerArtists.length === 0) {
        showToast('Adicione pelo menos 1 artista à lista.');
        return;
      }

      updateUserMusicStats(activeUser.id, {
        service: 'custom',
        username: activeUser.handle || 'me',
        topArtist: tempPickerArtists[0],
        topArtistsMonth: tempPickerArtists,
        topTracksMonth: []
      });

      closeModal('spotify-modal');
      showToast('Top 5 Artistas atualizados com sucesso!');
      if (activeTab !== 'profile') {
        switchTab('profile');
      } else {
        renderProfileTab(activeUser.id);
      }
      return;
    }

    const errorEl = document.getElementById('music-service-error');
    const showSyncError = (msg) => {
      if (errorEl) { errorEl.textContent = msg; errorEl.hidden = !msg; }
    };
    showSyncError('');

    if (!username) {
      showSyncError('Digite seu nome de usuário do Last.fm.');
      input?.focus();
      return;
    }

    if (btn) {
      btn.textContent = 'Buscando no Last.fm…';
      btn.disabled = true;
    }

    try {
      const result = await fetchLastFmUserTop(username);

      updateUserMusicStats(activeUser.id, {
        service: 'lastfm',
        username: result.username,
        profileUrl: result.profileUrl,
        period: result.period,
        periodLabel: result.periodLabel,
        topArtist: result.topArtist,
        topArtistsMonth: result.topArtistsMonth,
        topTracksMonth: result.topTracksMonth
      });

      closeModal('spotify-modal');
      showToast(`Last.fm de ${result.username} sincronizado!`);

      if (activeTab !== 'profile') {
        switchTab('profile');
      } else {
        renderProfileTab(activeUser.id);
      }
    } catch (err) {
      console.warn('Last.fm sync failed:', err);
      showSyncError(err.message || 'Não foi possível sincronizar com o Last.fm.');
    } finally {
      if (btn) {
        btn.textContent = 'Sincronizar Artistas';
        btn.disabled = false;
      }
    }
  };

  window._refreshProfile = () => {
    if (activeTab === 'profile') renderProfileTab(currentProfileUserId);
  };

  window._showFollowList = (userId, mode) => {
    renderFollowListModal(userId, mode);
    openModal('follow-list-modal');
  };

  window._addToShowcase = () => openSearchModalForShowcase();
  window._addToVinylWall = () => openSearchModalForVinylWall();
  window._profileGoBack = () => {
    if ((history.state?.depth || 0) > 0) {
      history.back();
    } else {
      switchTab('feed');
    }
  };
  window._removeShowcase = (trackId) => {
    removeFromShowcase(trackId);
    if (activeTab === 'profile') renderProfileTab(currentProfileUserId);
  };

  // DM & Chat
  window._openDMWith = (userId) => {
    if (!isFollowing(userId)) { showToast('Siga essa pessoa para mandar mensagem.'); return; }
    switchTab('chat');
    import('./chat.js').then(() => {
      window._selectChatContact?.(userId);
    });
  };

  // Close options dropdowns on outside click
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.post-options-btn') && !e.target.closest('.post-options-dropdown')) {
      document.querySelectorAll('.post-options-dropdown').forEach(d => setPopover(d, false));
    }
  });

  // Ctrl+Enter (Cmd+Enter no Mac) publica o post que está sendo escrito
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.isComposing) return;
    if (!e.target.closest?.('.create-post-card')) return;
    e.preventDefault();
    window._submitPost?.();
  });

  // Close overlays on outside click
  document.getElementById('notif-overlay')?.addEventListener('click', (e) => {
    if (!e.target.closest('.notifications-panel') && e.currentTarget.classList.contains('active')) {
      toggleNotifPanel();
    }
  });

  // Close modals on overlay click (using closeModal for smooth exit animation)
  window._closeModal = closeModal;
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        if (overlay.id) closeModal(overlay.id);
        else overlay.classList.remove('active');
      }
    });
  });

  // Search from challenges list posts via quick actions
  window._refreshChallenges = () => {
    if (activeTab === 'desafios') renderDesafiosTab();
  };

  window._openSpeedQuiz = (opts = null) => {
    if (document.getElementById('post-view')) document.querySelector('#post-view [data-close]')?.click();
    setPendingQuizBanner(opts || null);
    setSpecialChallengeMode('speed_quiz');
    switchTab('desafios');
    window._switchChallenge?.(SPEED_QUIZ_CHALLENGE_ID);
  };

  window._openSongless = (opts = null) => {
    if (document.getElementById('post-view')) document.querySelector('#post-view [data-close]')?.click();
    setPendingSonglessBanner(opts || null);
    setSpecialChallengeMode('songless');
    switchTab('desafios');
    window._switchChallenge?.(SONGLESS_CHALLENGE_ID);
  };

  window._onSpeedQuizPosted = () => {
    flushNewPosts();
    markPostsShown();
  };
}
