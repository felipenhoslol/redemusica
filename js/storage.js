// LocalStorage state management — with follows, pins, bookmarks, notifications, reposts
import { DEFAULT_CHALLENGES } from './questions.js';
import { rankingKey, cleanRanking, snapshotRanking } from './ranking.js';

const STORAGE_KEYS = {
  USERS: 'rmsn_users_v5',
  ACTIVE_USER: 'rmsn_active_v5',
  POSTS: 'rmsn_posts_v5',
  MESSAGES: 'rmsn_messages_v5',
  CHALLENGES: 'rmsn_challenges_v5',
  ACTIVE_CHALLENGE: 'rmsn_active_challenge_v5',
  ANSWERS_PREFIX: 'rmsn_answers_v5_',
  REVIEWS: 'rmsn_reviews_v5',
  FOLLOWS: 'rmsn_follows_v5',
  BOOKMARKS: 'rmsn_bookmarks_v5',
  NOTIFICATIONS: 'rmsn_notifications_v5',
  BLOCKED: 'rmsn_blocked_v5',
  PLAYLISTS: 'rmsn_playlists_v5',
  RANKINGS: 'rmsn_rankings_v1',
};

// Fresh install: just the local profile, no demo content
const INITIAL_USERS = [
  {
    id: 'user_me',
    name: 'Você',
    handle: '@voce',
    avatar: 'V',
    bannerUrl: '',
    bio: '',
    status: '',
    pinnedPostId: null,
    songShowcase: [],
    topArtistsMonth: [],
    featuredSong: null
  }
];

// Demo content shipped by earlier versions; removed from browsers that still have it
const DEMO_USER_IDS = ['user_clara', 'user_lucas'];
const DEMO_POST_IDS = ['post_seed_1', 'post_seed_2'];
const DEMO_PLAYLIST_IDS = ['pl_sample_1', 'pl_sample_2', 'pl_sample_3'];
const DEMO_CLEANUP_KEY = 'rmsn_demo_removed_v1';

// ─── Safe storage ───────────────────────────────────────────────────────────
// localStorage holds ~5 MB per site, shared with the Supabase session. The feed and chat caches
// (posts and messages carry images) can outgrow it: once full, the session token can't be saved
// (people had to log in again) and every later write threw, freezing feed and notifications.
// Big server caches live in memory instead (the server has them anyway), and any write that hits
// the quota moves those caches out of localStorage and retries.
const memStore = new Map();
const SERVER_CACHES = new Set([STORAGE_KEYS.POSTS, STORAGE_KEYS.MESSAGES]);
const MAX_PERSISTED_CACHE = 1_000_000; // chars

function lsGet(key) {
  if (memStore.has(key)) return memStore.get(key);
  try { return localStorage.getItem(key); } catch { return null; }
}

function freeServerCaches() {
  SERVER_CACHES.forEach(k => {
    if (memStore.has(k)) return;
    try {
      const v = localStorage.getItem(k);
      if (v !== null) { memStore.set(k, v); localStorage.removeItem(k); }
    } catch { /* nothing to free */ }
  });
}

// Parsed values of the hot read paths (users, posts, follows...), so rendering 150 post cards
// doesn't re-parse the whole cache several times per card. Any write to a key drops its entry.
const parsedCache = new Map();
function cachedJson(key, fallback) {
  if (!parsedCache.has(key)) {
    let value = null;
    try { value = JSON.parse(lsGet(key)); } catch { /* corrupt or missing */ }
    parsedCache.set(key, value);
  }
  return parsedCache.get(key) ?? fallback;
}
// Another tab changed something: forget what we parsed
window.addEventListener('storage', (e) => { if (e.key) parsedCache.delete(e.key); else parsedCache.clear(); });

function lsSet(key, value) {
  parsedCache.delete(key);
  if (SERVER_CACHES.has(key) && value.length > MAX_PERSISTED_CACHE) {
    memStore.set(key, value);
    try { localStorage.removeItem(key); } catch { /* ignore */ }
    return;
  }
  try {
    localStorage.setItem(key, value);
    memStore.delete(key);
  } catch {
    freeServerCaches();
    try { localStorage.setItem(key, value); memStore.delete(key); }
    catch {
      memStore.set(key, value); // still usable this session
      try { localStorage.removeItem(key); } catch { /* ignore */ }
    }
  }
}

// Browsers already full from earlier versions: move the oversized caches to memory right away,
// before the Supabase client tries to save the session
SERVER_CACHES.forEach(k => {
  try {
    const v = localStorage.getItem(k);
    if (v && v.length > MAX_PERSISTED_CACHE) { memStore.set(k, v); localStorage.removeItem(k); }
  } catch { /* storage unavailable */ }
});

function readJson(key, fallback) {
  try { return JSON.parse(lsGet(key)) ?? fallback; }
  catch { return fallback; }
}

function removeDemoContent() {
  if (lsGet(DEMO_CLEANUP_KEY)) return;
  const isDemoUser = (id) => DEMO_USER_IDS.includes(id);

  const users = readJson(STORAGE_KEYS.USERS, null);
  if (Array.isArray(users)) {
    const kept = users.filter(u => !isDemoUser(u.id));
    const me = kept.find(u => u.id === 'user_me');
    // The old demo self ("Você"/"Marina") came with fake stats: reset it to a blank profile
    if (me && (me.lastfm === 'voce_scrobbles' || me.handle === '@marina.ouve')) {
      Object.assign(me, INITIAL_USERS[0]);
    }
    lsSet(STORAGE_KEYS.USERS, JSON.stringify(kept));
  }

  const posts = readJson(STORAGE_KEYS.POSTS, null);
  if (Array.isArray(posts)) {
    lsSet(STORAGE_KEYS.POSTS, JSON.stringify(
      posts.filter(p => !DEMO_POST_IDS.includes(p.id) && !isDemoUser(p.authorId))
    ));
  }

  const playlists = readJson(STORAGE_KEYS.PLAYLISTS, null);
  if (Array.isArray(playlists)) {
    lsSet(STORAGE_KEYS.PLAYLISTS, JSON.stringify(
      playlists.filter(p => !DEMO_PLAYLIST_IDS.includes(p.id) && !isDemoUser(p.authorId))
    ));
  }

  const messages = readJson(STORAGE_KEYS.MESSAGES, null);
  if (Array.isArray(messages)) {
    lsSet(STORAGE_KEYS.MESSAGES, JSON.stringify(
      messages.filter(m => !isDemoUser(m.fromUserId) && !isDemoUser(m.toUserId))
    ));
  }

  const follows = readJson(STORAGE_KEYS.FOLLOWS, null);
  if (follows && typeof follows === 'object') {
    const clean = {};
    Object.entries(follows).forEach(([id, list]) => {
      if (!isDemoUser(id)) clean[id] = (list || []).filter(f => !isDemoUser(f));
    });
    lsSet(STORAGE_KEYS.FOLLOWS, JSON.stringify(clean));
  }

  const notifications = readJson(STORAGE_KEYS.NOTIFICATIONS, null);
  if (Array.isArray(notifications)) {
    lsSet(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(
      notifications.filter(n => !isDemoUser(n.fromUserId) && !isDemoUser(n.targetUserId))
    ));
  }

  Object.keys(localStorage)
    .filter(k => k.startsWith(STORAGE_KEYS.ANSWERS_PREFIX) && DEMO_USER_IDS.some(id => k.endsWith(`_${id}`)))
    .forEach(k => localStorage.removeItem(k));

  lsSet(DEMO_CLEANUP_KEY, '1');
}

// ──────────────────────────────────────────
//  INIT
// ──────────────────────────────────────────

export function initStorage() {
  removeDemoContent();
  const defaults = {
    [STORAGE_KEYS.USERS]: INITIAL_USERS,
    [STORAGE_KEYS.POSTS]: [],
    [STORAGE_KEYS.MESSAGES]: [],
    [STORAGE_KEYS.CHALLENGES]: DEFAULT_CHALLENGES,
    [STORAGE_KEYS.FOLLOWS]: {},
    [STORAGE_KEYS.BOOKMARKS]: {},
    [STORAGE_KEYS.NOTIFICATIONS]: [],
    [STORAGE_KEYS.BLOCKED]: {},
    [STORAGE_KEYS.PLAYLISTS]: [],
  };
  Object.entries(defaults).forEach(([key, value]) => {
    if (!lsGet(key)) lsSet(key, JSON.stringify(value));
  });
  if (!lsGet(STORAGE_KEYS.ACTIVE_USER)) {
    lsSet(STORAGE_KEYS.ACTIVE_USER, 'user_me');
  }
  if (!lsGet(STORAGE_KEYS.ACTIVE_CHALLENGE)) {
    lsSet(STORAGE_KEYS.ACTIVE_CHALLENGE, 'classic_30');
  }
}

// ──────────────────────────────────────────
//  REMOTE SYNC HOOKS
// ──────────────────────────────────────────

// sync.js registers these while a Supabase account is signed in; every local write also goes to the server
let remote = null;
export function setRemoteHooks(hooks) { remote = hooks; }
const toRemote = (name, ...args) => { try { remote?.[name]?.(...args); } catch { /* sync is best-effort */ } };
/** Run fn without sending anything to the server (undoing a write the server refused). */
export function withoutRemote(fn) {
  const saved = remote;
  remote = null;
  try { return fn(); } finally { remote = saved; }
}

/** Replace the cached feed with the server's copy (keeps posts still on their way up). */
export function replacePostsCache(posts, keepIds = [], keepCommentIds = []) {
  const current = JSON.parse(lsGet(STORAGE_KEYS.POSTS)) || [];
  const me = getActiveUserId();
  const onServer = new Set(posts.map(p => p.id));
  // Kept: posts on their way up, and anything you wrote that the server never confirmed (no server
  // timestamp): the outbox in sync.js keeps resending those, so they must not vanish from the cache
  const unsent = (p) => p.authorId === me && !p.createdAtIso;
  const pending = current.filter(p => !onServer.has(p.id) && (keepIds.includes(p.id) || unsent(p)));
  const byId = new Map(current.map(p => [p.id, p]));
  posts.forEach(p => {
    const local = (byId.get(p.id)?.comments || []).filter(c =>
      (keepCommentIds.includes(c.id) || (c.userId === me && !c.createdAtIso)) && !p.comments.some(sc => sc.id === c.id));
    if (local.length) p.comments = [...p.comments, ...local];
  });
  lsSet(STORAGE_KEYS.POSTS, JSON.stringify([...pending, ...posts]));
}

/** Change fields of a cached post without syncing it (e.g. its image now lives at a URL). */
export function patchPostCache(postId, fields) {
  const posts = readJson(STORAGE_KEYS.POSTS, []);
  const post = posts.find(p => p.id === postId);
  if (!post) return;
  Object.assign(post, fields);
  lsSet(STORAGE_KEYS.POSTS, JSON.stringify(posts));
}

/** Change fields of a cached message without syncing it. */
export function patchMessageCache(messageId, fields) {
  const all = readJson(STORAGE_KEYS.MESSAGES, []);
  const msg = all.find(m => m.id === messageId);
  if (!msg) return;
  Object.assign(msg, fields);
  lsSet(STORAGE_KEYS.MESSAGES, JSON.stringify(all));
}

/** Add or refresh posts fetched outside the feed (e.g. search results) without dropping the others. */
export function upsertPostsCache(posts) {
  const current = JSON.parse(lsGet(STORAGE_KEYS.POSTS)) || [];
  posts.forEach(p => {
    const i = current.findIndex(c => c.id === p.id);
    if (i === -1) current.push(p); else current[i] = p;
  });
  lsSet(STORAGE_KEYS.POSTS, JSON.stringify(current));
}

/** Add or refresh other people's public profiles in the local user list. */
// Profile data kept in profiles.extras on the server (everything that isn't its own column)
export const PROFILE_EXTRA_KEYS = [
  'instagram', 'twitter', 'lastfm', 'socials', 'featuredSong', 'songShowcase', 'vinylWall', 'speedQuizStats', 'songlessStats', 'letrarStats', 'pinnedPostId', 'bioFont',
  'topArtist', 'topArtistsMonth', 'topTracksMonth', 'musicService', 'spotifyUsername', 'spotifyConnected',
  'musicPeriod', 'musicPeriodLabel', 'musicProfileUrl', 'musicSyncedAt', 'challengeAnswers', 'easterEgg2016',
  'notifReadAt', 'notifReadIds', 'equippedTitle'
];

/**
 * Add or refresh public profiles in the local user list.
 * @param {Array} profiles rows from public.profiles (extra columns are optional)
 * @param {{ skipId?: string }} [opts] skipId: a profile with local changes still on their way up
 */
// Extras are written by each person's own browser, so anyone can put anything there:
// keep only the shapes the app expects (a wrong type would break the profile page for everyone)
const EXTRA_ARRAY_KEYS = new Set(['songShowcase', 'vinylWall', 'topArtistsMonth', 'topTracksMonth']);
const EXTRA_OBJECT_KEYS = new Set(['socials', 'featuredSong', 'challengeAnswers', 'speedQuizStats', 'songlessStats', 'letrarStats']);
const isoMs = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? Date.parse(v) : 0);
function cleanExtra(key, value) {
  if (value === null || value === undefined) return null;
  const isObject = typeof value === 'object' && !Array.isArray(value);
  if (EXTRA_ARRAY_KEYS.has(key)) return Array.isArray(value) ? value.filter(x => x && typeof x === 'object').slice(0, 50) : [];
  if (EXTRA_OBJECT_KEYS.has(key)) return isObject ? value : null;
  if (key === 'topArtist') return isObject || typeof value === 'string' ? value : null;
  if (key === 'spotifyConnected') return Boolean(value);
  if (key === 'easterEgg2016') return value === true ? true : null; // a string "false" must not count
  if (key === 'notifReadAt') return isoMs(value) > 0 ? value.slice(0, 40) : null;
  if (key === 'notifReadIds') return Array.isArray(value) ? value.filter(x => typeof x === 'string' && x.length <= 120).slice(-60) : [];
  if (typeof value === 'number') return value;
  return typeof value === 'string' ? value.slice(0, 500) : null;
}

export function mergeRemoteProfiles(profiles, opts = {}) {
  const users = getAllUsers();
  const activeId = getActiveUserId();
  let activeNotifChanged = false;
  profiles.forEach(p => {
    const existing = users.find(u => u.id === p.id);
    const full = 'extras' in p; // the 003 columns exist on the server
    if (p.id === opts.skipId) {
      if (full && existing && p.id === activeId) {
        const extras = p.extras || {};
        const remoteAt = cleanExtra('notifReadAt', extras.notifReadAt);
        const remoteIds = cleanExtra('notifReadIds', extras.notifReadIds) || [];
        if (isoMs(remoteAt) > isoMs(existing.notifReadAt)) { existing.notifReadAt = remoteAt; activeNotifChanged = true; }
        const mergedIds = [...new Set([...(existing.notifReadIds || []), ...remoteIds])].slice(-60);
        if (mergedIds.length !== (existing.notifReadIds || []).length) { existing.notifReadIds = mergedIds; activeNotifChanged = true; }
      }
      return;
    }
    const initial = (p.name || '?').trim()[0]?.toUpperCase() || '?';
    // Without the 003 columns the server knows nothing about photos: keep the local one
    const localPhoto = !full && existing && /^(data:image|https?:)/.test(existing.avatar || '') ? existing.avatar : null;
    const fields = { name: p.name, handle: p.handle, avatar: p.avatar_url || localPhoto || initial };
    if (full) {
      Object.assign(fields, { bannerUrl: p.banner_url || '', bio: p.bio || '', status: p.status || '' });
      const extras = p.extras || {};
      PROFILE_EXTRA_KEYS.forEach(k => { fields[k] = cleanExtra(k, extras[k]) ?? (Array.isArray(existing?.[k]) ? [] : null); });
      // Once found, stays found: an older row from another device can't undo it
      fields.easterEgg2016 = fields.easterEgg2016 || existing?.easterEgg2016 === true || null;
      // Notification read pointer never moves backward from an older snapshot
      if (isoMs(existing?.notifReadAt) > isoMs(fields.notifReadAt)) fields.notifReadAt = existing.notifReadAt;
      fields.notifReadIds = [...new Set([...(existing?.notifReadIds || []), ...(fields.notifReadIds || [])])].slice(-60);
      ['songShowcase', 'topArtistsMonth', 'topTracksMonth'].forEach(k => { if (!Array.isArray(fields[k])) fields[k] = []; });
      if (p.id === activeId && (fields.notifReadAt || fields.notifReadIds.length)) activeNotifChanged = true;
    }
    if (existing) Object.assign(existing, fields);
    else users.push({ id: p.id, bio: '', status: '', pinnedPostId: null, songShowcase: [], topArtistsMonth: [], featuredSong: null, ...fields });
  });
  lsSet(STORAGE_KEYS.USERS, JSON.stringify(users));
  if (activeNotifChanged) applyNotifReadFromProfile(activeId);
}

const isAccountUuid = (id) => /^[0-9a-f-]{36}$/i.test(id || '');

/** Remove deleted/banned accounts and all their cached content from local storage. */
export function removeUsersFromCache(userIds) {
  const drop = new Set((userIds || []).filter(Boolean));
  if (!drop.size) return false;
  let changed = false;

  const users = getAllUsers();
  const keptUsers = users.filter(u => !drop.has(u.id));
  if (keptUsers.length !== users.length) {
    lsSet(STORAGE_KEYS.USERS, JSON.stringify(keptUsers));
    changed = true;
  }

  const posts = cachedJson(STORAGE_KEYS.POSTS, null);
  if (Array.isArray(posts)) {
    const nextPosts = posts.filter(p => !drop.has(p.authorId)).map(p => {
      let dirty = false;
      const likes = Array.isArray(p.likes) ? p.likes.filter(id => !drop.has(id)) : p.likes;
      if (Array.isArray(likes) && likes.length !== p.likes.length) dirty = true;
      const reposts = Array.isArray(p.reposts) ? p.reposts.filter(id => !drop.has(id)) : p.reposts;
      if (Array.isArray(reposts) && reposts.length !== p.reposts.length) dirty = true;
      const comments = Array.isArray(p.comments)
        ? p.comments.filter(c => !drop.has(c.userId)).map(c => (Array.isArray(c.likes) && c.likes.some(id => drop.has(id))
          ? { ...c, likes: c.likes.filter(id => !drop.has(id)) } : c))
        : p.comments;
      if (Array.isArray(comments) && (comments.length !== p.comments.length || comments.some((c, i) => c !== p.comments[i]))) dirty = true;
      let votes = p.votes;
      if (votes && typeof votes === 'object' && Object.keys(votes).some(id => drop.has(id))) {
        votes = Object.fromEntries(Object.entries(votes).filter(([id]) => !drop.has(id)));
        dirty = true;
      }
      return dirty ? { ...p, likes, reposts, comments, votes } : p;
    });
    if (nextPosts.length !== posts.length || nextPosts.some((p, i) => p !== posts[i])) {
      lsSet(STORAGE_KEYS.POSTS, JSON.stringify(nextPosts));
      changed = true;
    }
  }

  const follows = readJson(STORAGE_KEYS.FOLLOWS, null);
  if (follows && typeof follows === 'object') {
    let fDirty = false;
    const nextFollows = {};
    for (const [followerId, list] of Object.entries(follows)) {
      if (drop.has(followerId)) { fDirty = true; continue; }
      const filtered = Array.isArray(list) ? list.filter(id => !drop.has(id)) : list;
      if (Array.isArray(filtered) && filtered.length !== list.length) fDirty = true;
      nextFollows[followerId] = filtered;
    }
    if (fDirty) { lsSet(STORAGE_KEYS.FOLLOWS, JSON.stringify(nextFollows)); changed = true; }
  }

  const msgs = readJson(STORAGE_KEYS.MESSAGES, null);
  if (Array.isArray(msgs)) {
    const nextMsgs = msgs.filter(m => !drop.has(m.fromUserId) && !drop.has(m.toUserId));
    if (nextMsgs.length !== msgs.length) { lsSet(STORAGE_KEYS.MESSAGES, JSON.stringify(nextMsgs)); changed = true; }
  }

  const notifs = cachedJson(STORAGE_KEYS.NOTIFICATIONS, null);
  if (Array.isArray(notifs)) {
    const nextNotifs = notifs.filter(n => !drop.has(n.fromUserId) && !drop.has(n.targetUserId));
    if (nextNotifs.length !== notifs.length) { lsSet(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(nextNotifs)); changed = true; }
  }

  const rankings = readJson(STORAGE_KEYS.RANKINGS, null);
  if (rankings && typeof rankings === 'object' && Object.keys(rankings).some(id => drop.has(id))) {
    const nextRankings = Object.fromEntries(Object.entries(rankings).filter(([id]) => !drop.has(id)));
    lsSet(STORAGE_KEYS.RANKINGS, JSON.stringify(nextRankings));
    changed = true;
  }

  const playlists = readJson(STORAGE_KEYS.PLAYLISTS, null);
  if (Array.isArray(playlists)) {
    const nextPlaylists = playlists.filter(pl => !drop.has(pl.authorId));
    if (nextPlaylists.length !== playlists.length) { lsSet(STORAGE_KEYS.PLAYLISTS, JSON.stringify(nextPlaylists)); changed = true; }
  }

  drop.forEach(id => {
    try { localStorage.removeItem(STORAGE_KEYS.ANSWERS_PREFIX + id); } catch { /* ignore */ }
  });

  return changed;
}

export const removeUserCache = (userId) => removeUsersFromCache([userId]);

/** Remove cached remote accounts that are no longer present in the server's active profiles list. */
export function pruneRemoteProfiles(activeIds, keepId) {
  const active = new Set(activeIds || []);
  const stale = getAllUsers().filter(u => isAccountUuid(u.id) && u.id !== keepId && !active.has(u.id)).map(u => u.id);
  return stale.length ? removeUsersFromCache(stale) : false;
}

// Who is an admin (profile ids, from supabase/010_admin_badge.sql): shown as a wrench by the name
const ADMIN_IDS_KEY = 'rmsn_admin_ids_v1';
export function setAdminIds(ids) {
  lsSet(ADMIN_IDS_KEY, JSON.stringify([...new Set(ids)].slice(0, 200)));
}
/** Mark one more admin locally (e.g. yourself, known from is_admin before the server list loads). */
export function addAdminId(userId) {
  if (!userId) return;
  setAdminIds([...(cachedJson(ADMIN_IDS_KEY, null) || []), userId]);
}
export function isAdminUser(userId) {
  return Boolean(userId) && (cachedJson(ADMIN_IDS_KEY, null) || []).includes(userId);
}

/** Store when people were last seen online ({ userId: isoDate }). */
export function setPresence(map) {
  const users = getAllUsers();
  let changed = false;
  users.forEach(u => {
    if (map[u.id] && map[u.id] !== u.lastSeenAt) { u.lastSeenAt = map[u.id]; changed = true; }
  });
  if (changed) lsSet(STORAGE_KEYS.USERS, JSON.stringify(users));
}

/** Replace the follow graph with the server's copy ({ followerId: [followingId] }). */
export function replaceFollows(map) {
  lsSet(STORAGE_KEYS.FOLLOWS, JSON.stringify(map));
}

// ──────────────────────────────────────────
//  USERS
// ──────────────────────────────────────────

export function getAllUsers() {
  return cachedJson(STORAGE_KEYS.USERS, null) || [];
}

export function getActiveUserId() {
  return lsGet(STORAGE_KEYS.ACTIVE_USER) || 'user_me';
}

export function getActiveUser() {
  const users = getAllUsers();
  const id = getActiveUserId();
  return users.find(u => u.id === id) || users[0];
}

export function getUserById(userId) {
  return getAllUsers().find(u => u.id === userId) || null;
}

export function setActiveUser(userId) {
  lsSet(STORAGE_KEYS.ACTIVE_USER, userId);
}

/**
 * @param {{ silent?: boolean }} [opts] silent: local-only change (e.g. sync swapping a photo for its uploaded URL)
 */
export function updateUser(userId, updates, opts = {}) {
  const users = getAllUsers();
  const index = users.findIndex(u => u.id === userId);
  if (index !== -1) {
    users[index] = { ...users[index], ...updates };
    lsSet(STORAGE_KEYS.USERS, JSON.stringify(users));
    if (!opts.silent && userId === getActiveUserId()) toRemote('profileChanged');
  }
}

/**
 * Create or refresh the local record of a signed-in account and make it the active user.
 * Local data (posts, playlists...) keeps living in localStorage, keyed by this id.
 * @param {{id:string, name:string, handle:string}} account
 */
export function ensureAccountUser(account) {
  let users = getAllUsers();
  // The offline profile would show up as a stranger in search and chat once a real account is in
  if (account.id !== 'user_me') users = users.filter(u => u.id !== 'user_me');
  let target = users.find(u => u.id === account.id);
  if (target) {
    target.name = account.name;
    target.handle = account.handle;
  } else {
    target = {
      id: account.id,
      name: account.name,
      handle: account.handle,
      avatar: (account.name || '?').trim()[0]?.toUpperCase() || '?',
      bio: '',
      status: '',
      pinnedPostId: null,
      songShowcase: [],
      topArtistsMonth: [],
      featuredSong: null
    };
    users.push(target);
  }
  let notifChanged = false;
  if (account.extras && typeof account.extras === 'object') {
    const remoteAt = cleanExtra('notifReadAt', account.extras.notifReadAt);
    const remoteIds = cleanExtra('notifReadIds', account.extras.notifReadIds) || [];
    if (isoMs(remoteAt) > isoMs(target.notifReadAt)) { target.notifReadAt = remoteAt; notifChanged = true; }
    const mergedIds = [...new Set([...(target.notifReadIds || []), ...remoteIds])].slice(-60);
    if (mergedIds.length !== (target.notifReadIds || []).length) { target.notifReadIds = mergedIds; notifChanged = true; }
  }
  lsSet(STORAGE_KEYS.USERS, JSON.stringify(users));
  setActiveUser(account.id);
  if (notifChanged) applyNotifReadFromProfile(account.id);
}

export function updateUserMusicStats(userId, stats) {
  const user = getUserById(userId);
  if (!user) return;
  const service = stats.service || 'lastfm';
  const updated = {
    spotifyConnected: true,
    musicService: service,
    spotifyUsername: stats.username || '',
    musicPeriod: stats.period || null,
    musicPeriodLabel: stats.periodLabel || '',
    musicProfileUrl: stats.profileUrl || '',
    musicSyncedAt: new Date().toISOString(),
    topArtist: stats.topArtist || (stats.topArtistsMonth ? stats.topArtistsMonth[0] : null),
    topArtistsMonth: stats.topArtistsMonth || [],
    topTracksMonth: stats.topTracksMonth || []
  };
  // A synced Last.fm account also fills the Last.fm link on the profile
  if (service === 'lastfm' && stats.username) updated.lastfm = stats.username;
  updateUser(userId, updated);
  return getUserById(userId);
}

export function setFeaturedSong(track) {
  updateUser(getActiveUserId(), { featuredSong: track });
}

export function addToShowcase(track) {
  const user = getActiveUser();
  const showcase = user.songShowcase || [];
  if (showcase.length >= 5) return false;
  if (showcase.find(s => s.id === track.id)) return false;
  showcase.push(track);
  updateUser(user.id, { songShowcase: showcase });
  return true;
}

export function removeFromShowcase(trackId) {
  const user = getActiveUser();
  const showcase = (user.songShowcase || []).filter(s => s.id !== trackId);
  updateUser(user.id, { songShowcase: showcase });
}

export function getVinylWall(userId = getActiveUserId()) {
  const user = getUserById(userId);
  return Array.isArray(user?.vinylWall) ? user.vinylWall : null;
}

export function setVinylWall(blocks) {
  const user = getActiveUser();
  if (!user) return;
  const clean = Array.isArray(blocks) ? blocks.slice(0, 16) : [];
  updateUser(user.id, { vinylWall: clean });
}

export function addVinylWallBlock(block) {
  const user = getActiveUser();
  if (!user) return false;
  const wall = Array.isArray(user.vinylWall) ? [...user.vinylWall] : [];
  if (wall.length >= 16) return false;
  wall.push(block);
  updateUser(user.id, { vinylWall: wall });
  return true;
}

export function removeVinylWallBlock(blockId) {
  const user = getActiveUser();
  if (!user) return;
  const wall = (Array.isArray(user.vinylWall) ? user.vinylWall : []).filter(b => b.id !== blockId);
  updateUser(user.id, { vinylWall: wall });
}

// ──────────────────────────────────────────
//  FOLLOWS
// ──────────────────────────────────────────

function getAllFollows() {
  try { return cachedJson(STORAGE_KEYS.FOLLOWS, null) || {}; }
  catch { return {}; }
}

function saveAllFollows(data) {
  lsSet(STORAGE_KEYS.FOLLOWS, JSON.stringify(data));
}

export function getFollowing(userId = getActiveUserId()) {
  const all = getAllFollows();
  return all[userId] || [];
}

export function getFollowers(userId) {
  const all = getAllFollows();
  return Object.entries(all)
    .filter(([uid, following]) => Array.isArray(following) && following.includes(userId))
    .map(([uid]) => uid);
}

export function isFollowing(targetUserId, fromUserId = getActiveUserId()) {
  return getFollowing(fromUserId).includes(targetUserId);
}

export function toggleFollow(targetUserId) {
  const activeId = getActiveUserId();
  const all = getAllFollows();
  if (!all[activeId]) all[activeId] = [];
  const idx = all[activeId].indexOf(targetUserId);
  if (idx === -1) {
    all[activeId].push(targetUserId);
    addNotification(targetUserId, {
      type: 'follow',
      fromUserId: activeId,
      fromName: getActiveUser().name,
      text: `começou a te seguir`,
      createdAt: new Date().toISOString()
    });
  } else {
    all[activeId].splice(idx, 1);
  }
  saveAllFollows(all);
  toRemote('follow', targetUserId, idx === -1);
  return !~idx; // returns true if now following
}

// ──────────────────────────────────────────
//  BLOCKED
// ──────────────────────────────────────────

function getAllBlocked() {
  try { return cachedJson(STORAGE_KEYS.BLOCKED, null) || {}; }
  catch { return {}; }
}

export function isBlocked(userId) {
  const all = getAllBlocked();
  const activeId = getActiveUserId();
  return (all[activeId] || []).includes(userId);
}

export function toggleBlock(userId) {
  const all = getAllBlocked();
  const activeId = getActiveUserId();
  if (!all[activeId]) all[activeId] = [];
  const idx = all[activeId].indexOf(userId);
  if (idx === -1) {
    all[activeId].push(userId);
  } else {
    all[activeId].splice(idx, 1);
  }
  lsSet(STORAGE_KEYS.BLOCKED, JSON.stringify(all));
}

// ──────────────────────────────────────────
//  BOOKMARKS
// ──────────────────────────────────────────

function getAllBookmarks() {
  try { return cachedJson(STORAGE_KEYS.BOOKMARKS, null) || {}; }
  catch { return {}; }
}

export function isBookmarked(postId) {
  const all = getAllBookmarks();
  const activeId = getActiveUserId();
  return (all[activeId] || []).includes(postId);
}

export function toggleBookmark(postId) {
  const all = getAllBookmarks();
  const activeId = getActiveUserId();
  if (!all[activeId]) all[activeId] = [];
  const idx = all[activeId].indexOf(postId);
  if (idx === -1) {
    all[activeId].push(postId);
  } else {
    all[activeId].splice(idx, 1);
  }
  lsSet(STORAGE_KEYS.BOOKMARKS, JSON.stringify(all));
  return !~idx;
}

export function getUserBookmarkedPosts() {
  const all = getAllBookmarks();
  const activeId = getActiveUserId();
  const bookmarkedIds = all[activeId] || [];
  return getFeedPosts().filter(p => bookmarkedIds.includes(p.id));
}

// ──────────────────────────────────────────
//  NOTIFICATIONS
// ──────────────────────────────────────────

export function getAllNotifications() {
  try { return cachedJson(STORAGE_KEYS.NOTIFICATIONS, null) || []; }
  catch { return []; }
}

export function getMyNotifications() {
  const activeId = getActiveUserId();
  const seen = new Set();
  return getAllNotifications().filter(n => n.targetUserId === activeId)
    // A like made in this same browser also comes back from the server: show it once
    .filter(n => {
      const key = n.remote || !['like', 'repost', 'follow'].includes(n.type) ? n.id : `${n.type}:${n.type === 'follow' ? activeId : n.postId}:${n.fromUserId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 30);
}

export function getUnreadNotificationCount() {
  return getMyNotifications().filter(n => !n.read).length;
}

const isNotifReadByProfile = (user, n) => {
  if (!user || !n) return false;
  const readMs = isoMs(user.notifReadAt);
  const createdMs = isoMs(n.createdAt);
  if (readMs > 0 && createdMs > 0 && createdMs <= readMs) return true;
  return Array.isArray(user.notifReadIds) && user.notifReadIds.includes(n.id);
};

function applyNotifReadFromProfile(userId) {
  const user = getUserById(userId);
  if (!user) return;
  const all = getAllNotifications();
  let changed = false;
  all.forEach(n => {
    if (n.targetUserId === userId && !n.read && isNotifReadByProfile(user, n)) {
      n.read = true;
      changed = true;
    }
  });
  if (changed) lsSet(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(all));
}

export function markNotificationsRead() {
  const all = getAllNotifications();
  const activeId = getActiveUserId();
  let newestMs = 0;
  let newestIso = '';
  const undatedIds = [];
  all.forEach(n => {
    if (n.targetUserId !== activeId) return;
    n.read = true;
    const ms = isoMs(n.createdAt);
    if (ms > newestMs) { newestMs = ms; newestIso = n.createdAt; }
    else if (!ms && n.id) undatedIds.push(n.id);
  });
  lsSet(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(all));

  const user = getUserById(activeId);
  if (user) {
    const prevMs = isoMs(user.notifReadAt);
    const nextIso = newestMs > prevMs ? newestIso : (prevMs > 0 ? user.notifReadAt : null);
    const nextIds = undatedIds.slice(-60);
    const sameIds = JSON.stringify(user.notifReadIds || []) === JSON.stringify(nextIds);
    if (nextIso && (nextIso !== user.notifReadAt || !sameIds)) {
      updateUser(activeId, { notifReadAt: nextIso, notifReadIds: nextIds });
    } else if (!nextIso && nextIds.length && !sameIds) {
      updateUser(activeId, { notifReadIds: nextIds });
    }
  }
}

/**
 * Replace your server-made notifications (likes, reposts, comments, follows) with a fresh list,
 * keeping what you already read. The first sync on a browser starts with everything read.
 */
export function mergeRemoteNotifications(userId, list, source = 'feed') {
  const all = getAllNotifications();
  const seededKey = `rmsn_notifs_seeded_${userId}${source === 'feed' ? '' : '_' + source}`;
  const seeded = Boolean(lsGet(seededKey));
  const sourceOf = (n) => n.source || 'feed';
  const readIds = new Set(all.filter(n => n.remote && n.read).map(n => n.id));
  const user = getUserById(userId);
  const kept = all.filter(n => !(n.remote && n.targetUserId === userId && sourceOf(n) === source));
  const fresh = list
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 60)
    .map(n => ({ ...n, source, remote: true, targetUserId: userId, read: Boolean(n.read) || !seeded || readIds.has(n.id) || isNotifReadByProfile(user, n) }));
  lsSet(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify([...fresh, ...kept].slice(0, 160)));
  if (!seeded) lsSet(seededKey, '1');
}

/** Mark one notification as read (e.g. after opening it from a pop-up). */
export function markNotificationRead(id) {
  const all = getAllNotifications();
  const n = all.find(x => x.id === id);
  if (!n || n.read) return;
  n.read = true;
  lsSet(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(all));

  const activeId = getActiveUserId();
  const user = getUserById(activeId);
  if (user && id && !isNotifReadByProfile(user, n)) {
    const nextIds = [...new Set([...(user.notifReadIds || []), id])].slice(-60);
    updateUser(activeId, { notifReadIds: nextIds });
  }
}

export function addNotification(targetUserId, data) {
  if (targetUserId === getActiveUserId()) return; // don't notify yourself
  const all = getAllNotifications();
  all.unshift({ id: 'notif_' + Date.now(), targetUserId, read: false, ...data });
  lsSet(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(all.slice(0, 100)));
}

// ──────────────────────────────────────────
//  POSTS
// ──────────────────────────────────────────

export function getFeedPosts(filterBy = 'all') {
  try {
    const posts = cachedJson(STORAGE_KEYS.POSTS, null) || [];
    const activeId = getActiveUserId();
    const blocked = getAllBlocked()[activeId] || [];
    const filtered = posts.filter(p => !blocked.includes(p.authorId));

    if (filterBy === 'following') {
      const following = getFollowing();
      const relevant = [];
      filtered.forEach(p => {
        const isAuthor = following.includes(p.authorId) || p.authorId === activeId;
        const reposterId = Array.isArray(p.reposts) ? p.reposts.find(r => following.includes(r) || r === activeId) : null;
        if (isAuthor || reposterId) {
          if (!isAuthor && reposterId) {
            const reposter = getUserById(reposterId);
            relevant.push({
              ...p,
              isRepost: true,
              reposterId,
              reposterName: reposterId === activeId ? 'Você' : (reposter?.name || 'Alguém')
            });
          } else {
            relevant.push(p);
          }
        }
      });
      return relevant;
    }
    return filtered;
  } catch { return []; }
}

export function getPostById(postId) {
  const posts = cachedJson(STORAGE_KEYS.POSTS, null) || [];
  return posts.find(p => p.id === postId) || null;
}

export const SPEED_QUIZ_CHALLENGE_ID = 'speed_quiz_10';
export const SONGLESS_CHALLENGE_ID = 'songless_daily';
export const LETRAR_CHALLENGE_ID = 'letrar_lyrics';

export function cleanLetrarPost(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const artistName = String(raw.artistName || raw.artist || '').trim().slice(0, 80);
  const totalScore = Math.max(0, Math.min(50000, Math.round(Number(raw.totalScore) || 0)));
  const totalRounds = Math.max(1, Math.min(10, Math.round(Number(raw.totalRounds) || 5)));
  const maxScore = Math.max(totalRounds * 1000, Math.round(Number(raw.maxScore) || totalRounds * 1000));
  const solvedCount = Math.max(0, Math.min(totalRounds, Math.round(Number(raw.solvedCount) || 0)));
  const artistId = String(raw.artistId || '').trim().slice(0, 60);
  const artistPhoto = typeof raw.artistPhoto === 'string' && /^https:\/\//.test(raw.artistPhoto) ? raw.artistPhoto.slice(0, 500) : '';
  const roundsSummary = Array.isArray(raw.roundsSummary)
    ? raw.roundsSummary.slice(0, 10).map(r => ({
        title: String(r?.title || '').trim().slice(0, 100),
        solved: Boolean(r?.solved),
        score: Math.max(0, Math.min(1000, Math.round(Number(r?.score) || 0)))
      }))
    : [];
  if (!artistName) return null;
  return { artistId, artistName, artistPhoto, totalScore, maxScore, solvedCount, totalRounds, roundsSummary };
}

export function getLetrarStats(userId = getActiveUserId()) {
  const user = getUserById(userId);
  const raw = user?.letrarStats;
  if (!raw || typeof raw !== 'object') {
    return { gamesPlayed: 0, bestScore: 0, byArtist: {}, history: [] };
  }
  return {
    gamesPlayed: Math.max(0, Number(raw.gamesPlayed) || 0),
    bestScore: Math.max(0, Number(raw.bestScore) || 0),
    byArtist: raw.byArtist && typeof raw.byArtist === 'object' ? raw.byArtist : {},
    history: Array.isArray(raw.history) ? raw.history.slice(0, 20) : []
  };
}

export function saveLetrarResult(summary, { artistId = '', artistPhoto = '' } = {}) {
  const user = getActiveUser();
  if (!user || !summary?.artistName) return null;
  const prev = getLetrarStats(user.id);
  const artistKey = String(summary.artistName).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const playedAt = new Date().toISOString();
  const score = Math.max(0, Math.round(Number(summary.totalScore) || 0));
  const solved = Math.max(0, Math.round(Number(summary.solvedCount) || 0));
  const totalRounds = Math.max(1, Math.round(Number(summary.totalRounds) || 5));
  const prevArtist = prev.byArtist[artistKey] || { games: 0, bestScore: 0, bestSolved: 0 };
  const isNewBest = score > (prevArtist.bestScore || 0);
  const nextByArtist = {
    ...prev.byArtist,
    [artistKey]: {
      artistName: summary.artistName,
      artistId: artistId || prevArtist.artistId || '',
      artistPhoto: artistPhoto || prevArtist.artistPhoto || '',
      games: (prevArtist.games || 0) + 1,
      bestScore: Math.max(prevArtist.bestScore || 0, score),
      bestSolved: score >= (prevArtist.bestScore || 0) ? solved : (prevArtist.bestSolved || 0),
      totalRounds,
      updatedAt: playedAt
    }
  };
  const entry = { artistName: summary.artistName, artistId, score, solved, totalRounds, playedAt };
  const next = {
    gamesPlayed: prev.gamesPlayed + 1,
    bestScore: Math.max(prev.bestScore, score),
    byArtist: nextByArtist,
    history: [entry, ...prev.history].slice(0, 20),
    updatedAt: playedAt
  };
  updateUser(user.id, { letrarStats: next });
  return { stats: next, isNewBest, entry };
}

export function getLetrarLeaderboard(artistName) {
  const key = String(artistName || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  if (!key) return [];
  const meId = getActiveUserId();
  const rows = [];
  getAllUsers().forEach(u => {
    if (!u?.id) return;
    const rec = getLetrarStats(u.id).byArtist?.[key];
    if (!rec || !rec.games) return;
    rows.push({
      userId: u.id,
      name: u.name || 'Usuário',
      handle: u.handle || '',
      avatar: u.avatar || '',
      bestScore: rec.bestScore || 0,
      bestSolved: rec.bestSolved || 0,
      totalRounds: rec.totalRounds || 5,
      games: rec.games || 1,
      isMe: u.id === meId
    });
  });
  return rows.sort((a, b) => b.bestScore - a.bestScore || b.bestSolved - a.bestSolved).slice(0, 10);
}

export function cleanSonglessPost(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const totalRounds = Math.max(1, Math.min(20, Math.round(Number(raw.totalRounds) || 5)));
  const solvedCount = Math.max(0, Math.min(totalRounds, Math.round(Number(raw.solvedCount ?? (raw.solved ? 1 : 0)) || 0)));
  const totalPoints = Math.max(0, Math.min(20000, Math.round(Number(raw.totalPoints ?? raw.points) || 0)));
  const maxPoints = Math.max(1000, Math.min(20000, Math.round(Number(raw.maxPoints) || (totalRounds * 1000))));
  const adaptedCount = Math.max(0, Math.min(totalRounds, Math.round(Number(raw.adaptedCount ?? (raw.adapted ? 1 : 0)) || 0)));
  const statuses = Array.isArray(raw.statuses)
    ? raw.statuses.slice(0, totalRounds).map(s => (s === 'hit' ? 'hit' : 'miss'))
    : [];
  const artist = typeof raw.artist === 'string' ? raw.artist.trim().slice(0, 80) : '';
  const artistId = typeof raw.artistId === 'string' ? raw.artistId.trim().slice(0, 32) : '';
  const artistPhoto = typeof raw.artistPhoto === 'string' && /^https:\/\//i.test(raw.artistPhoto.trim())
    ? raw.artistPhoto.trim().slice(0, 1000)
    : '';
  const tracks = Array.isArray(raw.tracks)
    ? raw.tracks
      .filter(t => t && typeof t === 'object' && typeof t.title === 'string' && t.title.trim())
      .slice(0, totalRounds)
      .map(t => ({
        title: t.title.trim().slice(0, 100),
        artist: typeof t.artist === 'string' ? t.artist.trim().slice(0, 80) : '',
        artwork: typeof t.artwork === 'string' && /^https:\/\//i.test(t.artwork.trim()) ? t.artwork.trim().slice(0, 1000) : '',
        solved: Boolean(t.solved),
      }))
    : [];
  return {
    mode: 'free',
    solvedCount,
    totalRounds,
    totalPoints,
    maxPoints,
    adaptedCount,
    statuses,
    ...(artist ? { artist } : {}),
    ...(artistId ? { artistId } : {}),
    ...(artistPhoto ? { artistPhoto } : {}),
    ...(tracks.length ? { tracks } : {}),
  };
}

export function getSonglessStats(userId = getActiveUserId()) {
  const user = getUserById(userId);
  const raw = user?.songlessStats;
  if (!raw || typeof raw !== 'object') {
    return { gamesPlayed: 0, solvedCount: 0, totalPoints: 0, bestPoints: 0, byArtist: {}, history: [] };
  }
  const history = Array.isArray(raw.history) ? raw.history.slice(0, 20) : [];
  const byArtist = {};
  if (raw.byArtist && typeof raw.byArtist === 'object' && !Array.isArray(raw.byArtist)) {
    for (const [k, v] of Object.entries(raw.byArtist)) {
      if (!v || typeof v !== 'object') continue;
      byArtist[k] = {
        theme: String(v.theme || k).slice(0, 80),
        artistId: String(v.artistId || '').slice(0, 32),
        ...(typeof v.artistPhoto === 'string' && /^https:\/\//i.test(v.artistPhoto) ? { artistPhoto: v.artistPhoto.slice(0, 1000) } : {}),
        bestPoints: Math.max(0, Number(v.bestPoints) || 0),
        bestSolved: Math.max(0, Number(v.bestSolved) || 0),
        totalRounds: Math.max(1, Number(v.totalRounds) || 5),
        gamesPlayed: Math.max(1, Number(v.gamesPlayed) || 1),
        updatedAt: v.updatedAt || '',
      };
    }
  }
  // Backfill byArtist from history if needed
  for (const h of history) {
    const label = h?.artist || 'Aleatório';
    const key = normQuizArtist(label) || 'aleatorio';
    const cur = byArtist[key];
    const pts = Math.max(0, Number(h?.totalPoints ?? h?.points) || 0);
    const solved = Math.max(0, Number(h?.solvedCount) || 0);
    const total = Math.max(1, Number(h?.totalRounds) || 5);
    if (!cur || pts > cur.bestPoints || (pts === cur.bestPoints && solved > cur.bestSolved)) {
      byArtist[key] = {
        theme: label.slice(0, 80),
        artistId: String(h?.artistId || cur?.artistId || '').slice(0, 32),
        ...(h?.artistPhoto && /^https:\/\//i.test(h.artistPhoto) ? { artistPhoto: h.artistPhoto.slice(0, 1000) } : (cur?.artistPhoto ? { artistPhoto: cur.artistPhoto } : {})),
        bestPoints: pts,
        bestSolved: solved,
        totalRounds: total,
        gamesPlayed: cur ? cur.gamesPlayed : 1,
        updatedAt: h?.playedAt || cur?.updatedAt || '',
      };
    }
  }
  return {
    gamesPlayed: Math.max(0, Number(raw.gamesPlayed) || 0),
    solvedCount: Math.max(0, Number(raw.solvedCount) || 0),
    totalPoints: Math.max(0, Number(raw.totalPoints) || 0),
    bestPoints: Math.max(0, Number(raw.bestPoints) || 0),
    byArtist,
    history,
  };
}

export function recordSonglessResult({
  solvedCount = 0,
  totalRounds = 5,
  totalPoints = 0,
  maxPoints = 5000,
  adaptedCount = 0,
  statuses = [],
  artist = '',
  artistId = '',
  artistPhoto = '',
  tracks = [],
}) {
  const user = getActiveUser();
  if (!user) return getSonglessStats();
  const prev = getSonglessStats(user.id);
  const cleanPoints = Math.max(0, Math.round(Number(totalPoints) || 0));
  const cleanSolved = Math.max(0, Math.min(totalRounds, Math.round(Number(solvedCount) || 0)));
  const cleanArtist = String(artist || '').trim().slice(0, 80);
  const cleanArtistId = String(artistId || '').trim().slice(0, 32);
  const cleanPhoto = typeof artistPhoto === 'string' && /^https:\/\//i.test(artistPhoto.trim())
    ? artistPhoto.trim().slice(0, 1000)
    : '';
  const cleanTracks = Array.isArray(tracks)
    ? tracks.slice(0, 5).map(t => ({
      title: String(t?.title || '').trim().slice(0, 100),
      artist: String(t?.artist || '').trim().slice(0, 80),
      artwork: typeof t?.artwork === 'string' && /^https:\/\//i.test(t.artwork.trim()) ? t.artwork.trim().slice(0, 1000) : '',
      solved: Boolean(t?.solved),
    })).filter(t => t.title)
    : [];
  const playedAt = new Date().toISOString();

  const entry = {
    id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    mode: 'free',
    solvedCount: cleanSolved,
    totalRounds: Math.max(1, Number(totalRounds) || 5),
    totalPoints: cleanPoints,
    maxPoints: Math.max(1000, Number(maxPoints) || 5000),
    adaptedCount: Math.max(0, Number(adaptedCount) || 0),
    statuses: Array.isArray(statuses) ? statuses.slice(0, 10) : [],
    ...(cleanArtist ? { artist: cleanArtist } : {}),
    ...(cleanArtistId ? { artistId: cleanArtistId } : {}),
    ...(cleanPhoto ? { artistPhoto: cleanPhoto } : {}),
    ...(cleanTracks.length ? { tracks: cleanTracks } : {}),
    playedAt,
  };

  const label = cleanArtist || 'Aleatório';
  const key = normQuizArtist(label) || 'aleatorio';
  const nextByArtist = { ...prev.byArtist };
  const prevRec = nextByArtist[key];
  const isBetter = !prevRec || cleanPoints > prevRec.bestPoints || (cleanPoints === prevRec.bestPoints && cleanSolved > prevRec.bestSolved);
  const keptPhoto = cleanPhoto || prevRec?.artistPhoto || '';
  nextByArtist[key] = {
    theme: label,
    artistId: cleanArtistId || prevRec?.artistId || '',
    ...(keptPhoto ? { artistPhoto: keptPhoto } : {}),
    bestPoints: isBetter ? cleanPoints : prevRec.bestPoints,
    bestSolved: isBetter ? cleanSolved : prevRec.bestSolved,
    totalRounds: entry.totalRounds,
    gamesPlayed: (prevRec?.gamesPlayed || 0) + 1,
    updatedAt: playedAt,
  };

  const next = {
    gamesPlayed: prev.gamesPlayed + 1,
    solvedCount: prev.solvedCount + cleanSolved,
    totalPoints: prev.totalPoints + cleanPoints,
    bestPoints: Math.max(prev.bestPoints, cleanPoints),
    byArtist: nextByArtist,
    history: [entry, ...prev.history].slice(0, 20),
    updatedAt: playedAt,
  };
  updateUser(user.id, { songlessStats: next });
  return { stats: next, entry };
}

export function getSonglessOverview() {
  const me = getActiveUser();
  const meId = me?.id || '';
  let totalAttempts = 0;
  const bestByArtist = new Map();
  const recentAttempts = [];

  getAllUsers().forEach(u => {
    if (!u?.id) return;
    const st = getSonglessStats(u.id);
    totalAttempts += st.gamesPlayed || 0;

    Object.entries(st.byArtist || {}).forEach(([artistKey, rec]) => {
      if (!rec?.theme) return;
      const cand = {
        userId: u.id,
        name: u.name || 'Usuário',
        handle: u.handle || '',
        avatar: u.avatar || '',
        artist: rec.theme,
        isRandom: rec.theme === 'Aleatório',
        artistId: rec.artistId || '',
        artistPhoto: rec.artistPhoto || '',
        solvedCount: rec.bestSolved || 0,
        totalRounds: rec.totalRounds || 5,
        totalPoints: rec.bestPoints || 0,
        isMe: u.id === meId,
      };
      const prevBest = bestByArtist.get(artistKey);
      if (
        !prevBest
        || cand.totalPoints > prevBest.totalPoints
        || (cand.totalPoints === prevBest.totalPoints && cand.solvedCount > prevBest.solvedCount)
      ) {
        bestByArtist.set(artistKey, {
          ...cand,
          artistPhoto: cand.artistPhoto || prevBest?.artistPhoto || '',
        });
      } else if (!prevBest.artistPhoto && cand.artistPhoto) {
        prevBest.artistPhoto = cand.artistPhoto;
      }
    });

    const latestByArtist = new Map();
    (st.history || []).forEach(h => {
      if (!h) return;
      const label = h.artist || 'Aleatório';
      const key = normQuizArtist(label) || 'aleatorio';
      const prev = latestByArtist.get(key);
      if (prev && String(prev.playedAt || '') >= String(h.playedAt || '')) return;
      const artistRec = st.byArtist?.[key];
      latestByArtist.set(key, {
        id: h.id || `${u.id}_${key}`,
        userId: u.id,
        name: u.name || 'Usuário',
        handle: u.handle || '',
        avatar: u.avatar || '',
        artist: label,
        isRandom: label === 'Aleatório',
        artistId: h.artistId || artistRec?.artistId || '',
        artistPhoto: h.artistPhoto || artistRec?.artistPhoto || '',
        solvedCount: Math.max(0, Number(h.solvedCount) || 0),
        totalRounds: Math.max(1, Number(h.totalRounds) || 5),
        totalPoints: Math.max(0, Number(h.totalPoints ?? h.points) || 0),
        maxPoints: Math.max(1000, Number(h.maxPoints) || 5000),
        adaptedCount: Math.max(0, Number(h.adaptedCount) || 0),
        statuses: Array.isArray(h.statuses) ? h.statuses : [],
        tracks: Array.isArray(h.tracks) ? h.tracks : [],
        playedAt: h.playedAt || '',
        isMe: u.id === meId,
      });
    });
    latestByArtist.forEach(item => recentAttempts.push(item));
  });

  const artistRecords = Array.from(bestByArtist.values())
    .sort((a, b) => (b.totalPoints - a.totalPoints) || (b.solvedCount - a.solvedCount) || a.artist.localeCompare(b.artist));

  recentAttempts.sort((a, b) => String(b.playedAt).localeCompare(String(a.playedAt)));
  return {
    totalAttempts,
    artistRecords,
    recentAttempts: recentAttempts.slice(0, 12),
  };
}

export function cleanSpeedQuizPost(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const score = Math.max(0, Math.min(10, Math.round(Number(raw.score) || 0)));
  const total = Math.max(1, Math.min(20, Math.round(Number(raw.total) || 10)));
  const timeMs = Math.max(100, Math.min(600000, Math.round(Number(raw.timeMs) || 0)));
  if (!timeMs) return null;
  const theme = typeof raw.theme === 'string' ? raw.theme.trim().slice(0, 60) : '';
  const artistId = typeof raw.artistId === 'string' ? raw.artistId.trim().slice(0, 32) : '';
  const artistPhoto = typeof raw.artistPhoto === 'string' && /^https:\/\//i.test(raw.artistPhoto.trim())
    ? raw.artistPhoto.trim().slice(0, 1000)
    : '';
  return {
    score,
    total,
    timeMs,
    theme,
    ...(artistId ? { artistId } : {}),
    ...(artistPhoto ? { artistPhoto } : {}),
  };
}

function normQuizArtist(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function getSpeedQuizStats(userId = getActiveUserId()) {
  const user = getUserById(userId);
  const raw = user?.speedQuizStats;
  if (!raw || typeof raw !== 'object') {
    return { bestScore: 0, bestTimeMs: 0, bestTheme: '', gamesPlayed: 0, byArtist: {}, history: [] };
  }
  const history = Array.isArray(raw.history) ? raw.history.slice(0, 15) : [];
  const byArtist = {};

  if (raw.byArtist && typeof raw.byArtist === 'object' && !Array.isArray(raw.byArtist)) {
    for (const [k, v] of Object.entries(raw.byArtist)) {
      if (!v || typeof v !== 'object' || !(Number(v.bestTimeMs) > 0)) continue;
      byArtist[k] = {
        theme: String(v.theme || k).slice(0, 60),
        artistId: String(v.artistId || '').slice(0, 32),
        ...(typeof v.artistPhoto === 'string' && /^https:\/\//i.test(v.artistPhoto) ? { artistPhoto: v.artistPhoto.slice(0, 1000) } : {}),
        bestScore: Math.max(0, Math.min(10, Number(v.bestScore) || 0)),
        bestTimeMs: Math.max(100, Number(v.bestTimeMs) || 0),
        gamesPlayed: Math.max(1, Number(v.gamesPlayed) || 1),
        updatedAt: v.updatedAt || '',
      };
    }
  }

  // Backfill from history for older sessions before byArtist existed
  for (const h of history) {
    if (!h?.theme || h.theme === 'Hits Gerais' || !(Number(h.timeMs) > 0)) continue;
    const key = normQuizArtist(h.theme);
    if (!key) continue;
    const cur = byArtist[key];
    const hScore = Math.max(0, Math.min(10, Number(h.score) || 0));
    const hTime = Math.max(100, Number(h.timeMs) || 0);
    if (!cur || hScore > cur.bestScore || (hScore === cur.bestScore && hTime < cur.bestTimeMs)) {
      byArtist[key] = {
        theme: String(h.theme).slice(0, 60),
        artistId: String(h.artistId || cur?.artistId || '').slice(0, 32),
        bestScore: hScore,
        bestTimeMs: hTime,
        gamesPlayed: cur ? cur.gamesPlayed : 1,
        updatedAt: h.playedAt || cur?.updatedAt || '',
      };
    }
  }

  return {
    bestScore: Math.max(0, Math.min(10, Number(raw.bestScore) || 0)),
    bestTimeMs: Math.max(0, Number(raw.bestTimeMs) || 0),
    bestTheme: typeof raw.bestTheme === 'string' ? raw.bestTheme.slice(0, 60) : '',
    gamesPlayed: Math.max(0, Number(raw.gamesPlayed) || 0),
    byArtist,
    history,
  };
}

export function getArtistSpeedQuizBest(artistName, artistId = '', userId = getActiveUserId()) {
  const st = getSpeedQuizStats(userId);
  const cleanId = String(artistId || '').trim();
  const key = normQuizArtist(artistName);
  if (cleanId) {
    const byId = Object.values(st.byArtist).find(a => a.artistId && a.artistId === cleanId);
    if (byId) return byId;
  }
  if (key && st.byArtist[key]) return st.byArtist[key];
  return null;
}

export function recordSpeedQuizResult({ score, total = 10, timeMs, theme = '', artistId = '', artistPhoto = '' }) {
  const user = getActiveUser();
  if (!user) return { stats: getSpeedQuizStats(), artistBest: null, isNewBest: false };
  const prev = getSpeedQuizStats(user.id);
  const cleanScore = Math.max(0, Math.min(total, Math.round(Number(score) || 0)));
  const cleanTime = Math.max(100, Math.round(Number(timeMs) || 0));
  const cleanTheme = String(theme || '').trim().slice(0, 60);
  const cleanArtistId = String(artistId || '').trim().slice(0, 32);
  const cleanPhoto = typeof artistPhoto === 'string' && /^https:\/\//i.test(artistPhoto.trim())
    ? artistPhoto.trim().slice(0, 1000)
    : '';

  const prevArtist = getArtistSpeedQuizBest(cleanTheme, cleanArtistId, user.id);
  const isNewArtistBest = !prevArtist
    || cleanScore > prevArtist.bestScore
    || (cleanScore === prevArtist.bestScore && cleanTime < prevArtist.bestTimeMs);

  const hadGlobalBest = prev.bestTimeMs > 0;
  const isNewGlobalBest = !hadGlobalBest
    || cleanScore > prev.bestScore
    || (cleanScore === prev.bestScore && cleanTime < prev.bestTimeMs);

  const playedAt = new Date().toISOString();
  const entry = {
    id: `sq_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    score: cleanScore,
    total,
    timeMs: cleanTime,
    theme: cleanTheme,
    ...(cleanArtistId ? { artistId: cleanArtistId } : {}),
    playedAt,
  };

  const nextByArtist = { ...prev.byArtist };
  const artistKey = normQuizArtist(cleanTheme);
  let artistBest = null;
  if (artistKey) {
    const keptPhoto = cleanPhoto || prevArtist?.artistPhoto || '';
    artistBest = {
      theme: cleanTheme,
      artistId: cleanArtistId || prevArtist?.artistId || '',
      ...(keptPhoto ? { artistPhoto: keptPhoto } : {}),
      bestScore: isNewArtistBest ? cleanScore : prevArtist.bestScore,
      bestTimeMs: isNewArtistBest ? cleanTime : prevArtist.bestTimeMs,
      gamesPlayed: (prevArtist?.gamesPlayed || 0) + 1,
      updatedAt: playedAt,
    };
    nextByArtist[artistKey] = artistBest;
  }

  const next = {
    bestScore: isNewGlobalBest ? cleanScore : prev.bestScore,
    bestTimeMs: isNewGlobalBest ? cleanTime : prev.bestTimeMs,
    bestTheme: isNewGlobalBest ? cleanTheme : prev.bestTheme,
    ...(isNewGlobalBest && cleanArtistId ? { bestArtistId: cleanArtistId } : (prev.bestArtistId ? { bestArtistId: prev.bestArtistId } : {})),
    gamesPlayed: prev.gamesPlayed + 1,
    updatedAt: playedAt,
    byArtist: nextByArtist,
    history: [entry, ...prev.history].slice(0, 15),
  };
  updateUser(user.id, { speedQuizStats: next });
  return { stats: next, artistBest, isNewBest: isNewArtistBest, entry };
}

export function getFriendsSpeedQuizLeaderboard(artistName = '', artistId = '') {
  if (!artistName && !artistId) return [];
  const me = getActiveUser();
  if (!me) return [];
  const followingSet = new Set(getFollowing(me.id));
  const entries = [];
  getAllUsers().forEach(u => {
    if (!u?.id) return;
    const rec = getArtistSpeedQuizBest(artistName, artistId, u.id);
    if (!rec || !(rec.bestTimeMs > 0)) return;
    entries.push({
      userId: u.id,
      name: u.name || 'Usuário',
      handle: u.handle || '',
      avatar: u.avatar || '',
      bestScore: rec.bestScore,
      bestTimeMs: rec.bestTimeMs,
      gamesPlayed: rec.gamesPlayed || 1,
      isMe: u.id === me.id,
      isFriend: u.id === me.id || followingSet.has(u.id),
    });
  });
  return entries.sort((a, b) => (b.bestScore - a.bestScore) || (a.bestTimeMs - b.bestTimeMs));
}

export function getSpeedQuizOverview() {
  const me = getActiveUser();
  const meId = me?.id || '';
  let myAttempts = 0;
  let totalAttempts = 0;
  let topRecord = null;
  const bestByArtist = new Map();
  const recentAttempts = [];

  getAllUsers().forEach(u => {
    if (!u?.id) return;
    const st = getSpeedQuizStats(u.id);
    const played = st.gamesPlayed || 0;
    totalAttempts += played;
    if (u.id === meId) myAttempts = played;

    // Best record per artist and overall across all users
    Object.values(st.byArtist || {}).forEach(rec => {
      if (!(rec.bestTimeMs > 0) || !rec.theme) return;
      const artistKey = normQuizArtist(rec.theme);
      if (!artistKey) return;
      const cand = {
        userId: u.id,
        name: u.name || 'Usuário',
        handle: u.handle || '',
        avatar: u.avatar || '',
        artist: rec.theme,
        artistId: rec.artistId || '',
        artistPhoto: rec.artistPhoto || '',
        score: rec.bestScore,
        total: 10,
        timeMs: rec.bestTimeMs,
        attempts: rec.gamesPlayed || 1,
        isMe: u.id === meId,
      };
      const prevArtistBest = bestByArtist.get(artistKey);
      if (
        !prevArtistBest
        || cand.score > prevArtistBest.score
        || (cand.score === prevArtistBest.score && cand.timeMs < prevArtistBest.timeMs)
      ) {
        bestByArtist.set(artistKey, {
          ...cand,
          artistPhoto: cand.artistPhoto || prevArtistBest?.artistPhoto || '',
        });
      } else if (!prevArtistBest.artistPhoto && cand.artistPhoto) {
        prevArtistBest.artistPhoto = cand.artistPhoto;
      }

      if (
        !topRecord
        || cand.score > topRecord.score
        || (cand.score === topRecord.score && cand.timeMs < topRecord.timeMs)
      ) {
        topRecord = cand;
      }
    });

    // Only the most recent attempt per artist for this user (avoids clutter)
    const latestByArtist = new Map();
    (st.history || []).forEach(h => {
      if (!(Number(h?.timeMs) > 0) || !h?.theme || h.theme === 'Hits Gerais') return;
      const artistKey = normQuizArtist(h.theme);
      if (!artistKey) return;
      const prev = latestByArtist.get(artistKey);
      if (prev && String(prev.playedAt || '') >= String(h.playedAt || '')) return;
      const artistRec = st.byArtist?.[artistKey];
      latestByArtist.set(artistKey, {
        id: h.id || `${u.id}_${artistKey}`,
        userId: u.id,
        name: u.name || 'Usuário',
        handle: u.handle || '',
        avatar: u.avatar || '',
        artist: h.theme,
        artistId: h.artistId || '',
        artistPhoto: artistRec?.artistPhoto || '',
        score: Math.max(0, Math.min(10, Number(h.score) || 0)),
        total: Math.max(1, Number(h.total) || 10),
        timeMs: Number(h.timeMs),
        playedAt: h.playedAt || '',
        isMe: u.id === meId,
      });
    });
    latestByArtist.forEach(item => recentAttempts.push(item));
  });

  const artistRecords = Array.from(bestByArtist.values())
    .sort((a, b) => (b.score - a.score) || (a.timeMs - b.timeMs) || a.artist.localeCompare(b.artist));

  recentAttempts.sort((a, b) => String(b.playedAt).localeCompare(String(a.playedAt)));
  return {
    myAttempts,
    totalAttempts,
    topRecord: artistRecords[0] || topRecord,
    artistRecords,
    recentAttempts: recentAttempts.slice(0, 12),
  };
}

export function cleanVideo(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (!url || !/^(https?:|blob:)/i.test(url)) return null;
  const poster = typeof raw.poster === 'string' && /^(https?:|blob:|data:image\/)/i.test(raw.poster.trim())
    ? raw.poster.trim().slice(0, 1200)
    : '';
  const width = Math.max(0, Math.min(8000, Math.round(Number(raw.width) || 0)));
  const height = Math.max(0, Math.min(8000, Math.round(Number(raw.height) || 0)));
  const duration = Math.max(0, Math.min(3600, Math.round((Number(raw.duration) || 0) * 10) / 10));
  return { url: url.slice(0, 1200), ...(poster ? { poster } : {}), ...(width > 0 && height > 0 ? { width, height } : {}), ...(duration > 0 ? { duration } : {}) };
}

export function cleanWrappedPost(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const editionId = String(raw.editionId || '').trim().slice(0, 60);
  const title = String(raw.title || 'Wrapped sem nome').trim().slice(0, 80);
  if (!editionId && !title) return null;
  return {
    editionId,
    title,
    periodLabel: String(raw.periodLabel || '').trim().slice(0, 48),
    posts: Math.max(0, Math.min(99999, Number(raw.posts) || 0)),
    songsPosted: Math.max(0, Math.min(99999, Number(raw.songsPosted) || 0)),
    challengesTotal: Math.max(0, Math.min(99999, Number(raw.challengesTotal) || 0)),
    rankingsCount: Math.max(0, Math.min(99999, Number(raw.rankingsCount) || 0)),
    likes: Math.max(0, Math.min(999999, Number(raw.likes) || 0)),
    followers: Math.max(0, Math.min(999999, Number(raw.followers) || 0)),
    topArtist: String(raw.topArtist || '').trim().slice(0, 80),
    topArtistCount: Math.max(0, Math.min(99999, Number(raw.topArtistCount) || 0)),
    topSong: String(raw.topSong || '').trim().slice(0, 100),
    topSongArt: typeof raw.topSongArt === 'string' && /^https:\/\//.test(raw.topSongArt) ? raw.topSongArt.slice(0, 1000) : '',
    persona: String(raw.persona || '').trim().slice(0, 60),
    challenge30: Math.max(0, Math.min(30, Number(raw.challenge30) || 0)),
    quizBest: String(raw.quizBest || '').trim().slice(0, 40),
    songlessBest: String(raw.songlessBest || '').trim().slice(0, 40),
    topMatchName: String(raw.topMatchName || '').trim().slice(0, 60),
    topMatchPct: Math.max(0, Math.min(100, Number(raw.topMatchPct) || 0)),
    titles: Array.isArray(raw.titles) ? raw.titles.map(x => String(x || '').trim().slice(0, 40)).filter(Boolean).slice(0, 6) : [],
  };
}

export function createPost(postData) {
  const posts = JSON.parse(lsGet(STORAGE_KEYS.POSTS)) || [];
  const activeUser = getActiveUser();

  const newPost = {
    id: 'post_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
    authorId: activeUser.id,
    text: postData.text || '',
    lyrics: postData.lyrics || '',
    lyricsSong: postData.lyricsSong || '',
    lyricsArt: postData.lyricsArt || '',
    tag: '',
    rating: typeof postData.rating === 'number' ? postData.rating : 0,
    song: postData.song || null,
    // Only the id is stored: the card reads the live playlist, so posts never carry a stale or heavy copy
    playlistId: postData.playlistId || null,
    poll: postData.poll || null,
    ranking: postData.ranking ? snapshotRanking(postData.ranking) : null,
    speedQuiz: cleanSpeedQuizPost(postData.speedQuiz),
    songless: cleanSonglessPost(postData.songless),
    letrar: cleanLetrarPost(postData.letrar),
    wrapped: cleanWrappedPost(postData.wrapped),
    votes: {},
    imageUrl: postData.imageUrl || (postData.images || [])[0] || '',
    images: (postData.images || []).slice(0, 4),
    video: cleanVideo(postData.video),
    ...(postData.width > 0 && postData.height > 0 ? { width: postData.width, height: postData.height } : {}), // of imageUrl: reserves its box
    mentions: (postData.mentions || []).slice(0, 20),
    likes: [],
    comments: [],
    reposts: [],
    bookmarks: [],
    createdAt: 'agora mesmo'
  };

  posts.unshift(newPost);
  lsSet(STORAGE_KEYS.POSTS, JSON.stringify(posts));
  toRemote('createPost', newPost);
  return newPost;
}

export function updatePost(postId, updates) {
  const posts = JSON.parse(lsGet(STORAGE_KEYS.POSTS)) || [];
  const idx = posts.findIndex(p => p.id === postId);
  if (idx !== -1) {
    posts[idx] = { ...posts[idx], ...updates, updatedAt: 'editado agora' };
    lsSet(STORAGE_KEYS.POSTS, JSON.stringify(posts));
    toRemote('updatePost', posts[idx]);
    return posts[idx];
  }
  return null;
}

export function toggleLikePost(postId) {
  const posts = JSON.parse(lsGet(STORAGE_KEYS.POSTS)) || [];
  const activeUser = getActiveUser();
  const post = posts.find(p => p.id === postId);
  if (post) {
    if (!Array.isArray(post.likes)) post.likes = [];
    const idx = post.likes.indexOf(activeUser.id);
    if (idx === -1) {
      post.likes.push(activeUser.id);
      addNotification(post.authorId, {
        type: 'like',
        fromUserId: activeUser.id,
        fromName: activeUser.name,
        postId,
        text: `curtiu seu post`,
        createdAt: new Date().toISOString()
      });
    } else {
      post.likes.splice(idx, 1);
    }
    lsSet(STORAGE_KEYS.POSTS, JSON.stringify(posts));
    toRemote('like', postId, idx === -1);
  }
}

export function toggleRepostPost(postId) {
  const posts = JSON.parse(lsGet(STORAGE_KEYS.POSTS)) || [];
  const activeUser = getActiveUser();
  const post = posts.find(p => p.id === postId);
  if (post) {
    if (!Array.isArray(post.reposts)) post.reposts = [];
    const idx = post.reposts.indexOf(activeUser.id);
    if (idx === -1) {
      post.reposts.push(activeUser.id);
      addNotification(post.authorId, {
        type: 'repost',
        fromUserId: activeUser.id,
        fromName: activeUser.name,
        postId,
        text: `repostou seu post`,
        createdAt: new Date().toISOString()
      });
    } else {
      post.reposts.splice(idx, 1);
    }
    lsSet(STORAGE_KEYS.POSTS, JSON.stringify(posts));
    toRemote('repost', postId, idx === -1);
  }
}

export function addCommentToPost(postId, commentData) {
  let text = '';
  let song = null;
  let imageUrl = '';
  let gifUrl = '';
  let video = null;

  if (typeof commentData === 'string') {
    text = commentData.trim();
  } else if (commentData && typeof commentData === 'object') {
    text = (commentData.text || '').trim();
    song = commentData.song || null;
    imageUrl = commentData.imageUrl || '';
    gifUrl = commentData.gifUrl || '';
    video = cleanVideo(commentData.video);
  }
  const parentId = (commentData && typeof commentData === 'object' && commentData.parentId) || null;

  if (!text && !song && !imageUrl && !gifUrl && !video) return null;

  const posts = JSON.parse(lsGet(STORAGE_KEYS.POSTS)) || [];
  const activeUser = getActiveUser();
  const post = posts.find(p => p.id === postId);
  if (post) {
    if (!Array.isArray(post.comments)) post.comments = [];
    const newComment = {
      id: 'c_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      userId: activeUser.id,
      userName: activeUser.name,
      userAvatar: activeUser.avatar || 'U',
      text: text,
      song: song,
      imageUrl: imageUrl,
      gifUrl: gifUrl,
      video: video,
      ...(parentId && post.comments.some(c => c.id === parentId) ? { parentId } : {}),
      createdAt: 'agora'
    };
    post.comments.push(newComment);
    addNotification(post.authorId, {
      type: 'comment',
      fromUserId: activeUser.id,
      fromName: activeUser.name,
      postId,
      text: `comentou em seu post`,
      createdAt: new Date().toISOString()
    });
    lsSet(STORAGE_KEYS.POSTS, JSON.stringify(posts));
    toRemote('addComment', postId, newComment);
    return newComment;
  }
  return null;
}

/** Like or unlike a comment. Returns the updated comment (null if it no longer exists). */
export function toggleLikeComment(postId, commentId) {
  const posts = JSON.parse(lsGet(STORAGE_KEYS.POSTS)) || [];
  const comment = posts.find(p => p.id === postId)?.comments?.find(c => c.id === commentId);
  if (!comment) return null;
  const me = getActiveUserId();
  if (!Array.isArray(comment.likes)) comment.likes = [];
  const idx = comment.likes.indexOf(me);
  if (idx === -1) comment.likes.push(me); else comment.likes.splice(idx, 1);
  lsSet(STORAGE_KEYS.POSTS, JSON.stringify(posts));
  toRemote('likeComment', commentId, idx === -1, postId);
  return comment;
}

/** Delete a comment: allowed for its author, the post's author, or anyone with opts.force (admins). */
export function deleteComment(postId, commentId, opts = {}) {
  const posts = JSON.parse(lsGet(STORAGE_KEYS.POSTS)) || [];
  const activeUser = getActiveUser();
  const post = posts.find(p => p.id === postId);
  if (post && Array.isArray(post.comments)) {
    const idx = post.comments.findIndex(c => c.id === commentId);
    if (idx !== -1) {
      const comment = post.comments[idx];
      // Only whoever wrote the comment, or an admin (opts.force), can remove it — not the post's author
      if (opts.force || comment.userId === activeUser.id) {
        post.comments.splice(idx, 1);
        lsSet(STORAGE_KEYS.POSTS, JSON.stringify(posts));
        toRemote('deleteComment', commentId);
        return true;
      }
    }
  }
  return false;
}

/**
 * Vote on a song poll (null removes your vote). Returns the updated post.
 */
export function votePoll(postId, option) {
  const posts = JSON.parse(lsGet(STORAGE_KEYS.POSTS)) || [];
  const post = posts.find(p => p.id === postId);
  const count = post?.poll?.options?.length || 0;
  if (!post || (option !== null && !(option >= 0 && option < count))) return null;
  const me = getActiveUserId();
  post.votes = { ...(post.votes || {}) };
  const prev = post.votes[me] ?? null;
  if (option === null) delete post.votes[me]; else post.votes[me] = option;
  lsSet(STORAGE_KEYS.POSTS, JSON.stringify(posts));
  toRemote('vote', postId, option, prev);
  return post;
}

export function pinPost(postId) {
  const activeUser = getActiveUser();
  // Toggle: if already pinned, unpin
  const newPinned = activeUser.pinnedPostId === postId ? null : postId;
  updateUser(activeUser.id, { pinnedPostId: newPinned });
}

export function deletePost(postId) {
  const posts = JSON.parse(lsGet(STORAGE_KEYS.POSTS)) || [];
  const targetPost = posts.find(p => p.id === postId);
  const filtered = posts.filter(p => p.id !== postId);
  lsSet(STORAGE_KEYS.POSTS, JSON.stringify(filtered));
  toRemote('deletePost', postId);

  // Clean up user pin if this was pinned
  const activeUser = getActiveUser();
  if (activeUser.pinnedPostId === postId) {
    updateUser(activeUser.id, { pinnedPostId: null });
  }

  // If this was a ranking post by the active user and no other post shares that ranking key,
  // clear postedUpdatedAt so the "Postar" button is unlocked again.
  const rkKey = targetPost?.ranking?.key;
  if (rkKey && targetPost?.authorId === activeUser.id) {
    const stillPosted = filtered.some(p => p.authorId === activeUser.id && p.ranking?.key === rkKey);
    if (!stillPosted) {
      const all = readJson(STORAGE_KEYS.RANKINGS, {});
      const r = all[activeUser.id]?.[rkKey];
      if (r && r.postedUpdatedAt) {
        const { postedUpdatedAt: _drop, ...rest } = r;
        all[activeUser.id][rkKey] = rest;
        lsSet(STORAGE_KEYS.RANKINGS, JSON.stringify(all));
        toRemote('saveRanking', rest);
      }
    }
  }

  // Clean up bookmarks
  const bookmarks = getAllBookmarks();
  Object.keys(bookmarks).forEach(uid => {
    bookmarks[uid] = (bookmarks[uid] || []).filter(id => id !== postId);
  });
  lsSet(STORAGE_KEYS.BOOKMARKS, JSON.stringify(bookmarks));
}

// ──────────────────────────────────────────
//  CHALLENGES
// ──────────────────────────────────────────

// Challenges taken out of the app; browsers that saved them earlier stop showing them
const REMOVED_CHALLENGES = ['top_10_life', 'night_vibes'];

export function getAllChallenges() {
  let list;
  try { list = JSON.parse(lsGet(STORAGE_KEYS.CHALLENGES)) || DEFAULT_CHALLENGES; }
  catch { list = DEFAULT_CHALLENGES; }
  // Built-in titles come from code so renames reach browsers that saved the old list
  return list.filter(c => !REMOVED_CHALLENGES.includes(c.id))
    .map(c => { const d = DEFAULT_CHALLENGES.find(x => x.id === c.id); return d ? { ...c, title: d.title } : c; });
}

export function getActiveChallengeId() {
  const id = lsGet(STORAGE_KEYS.ACTIVE_CHALLENGE) || 'classic_30';
  return REMOVED_CHALLENGES.includes(id) ? 'classic_30' : id;
}

export function setActiveChallengeId(id) {
  lsSet(STORAGE_KEYS.ACTIVE_CHALLENGE, id);
}

export function getActiveChallenge() {
  const all = getAllChallenges();
  const activeId = getActiveChallengeId();
  return all.find(c => c.id === activeId) || all[0];
}

export function createCustomChallenge(title, description, questions) {
  const all = getAllChallenges();
  const newChallenge = {
    id: 'custom_' + Date.now(),
    title: title.trim() || 'Minha Lista Personalizada',
    description: description ? description.trim() : '',
    questions: questions.map((q, idx) => ({
      id: idx + 1,
      title: q.title.trim(),
      subtitle: q.subtitle ? q.subtitle.trim() : '',
      category: q.category ? q.category.trim() : 'Música'
    }))
  };
  all.push(newChallenge);
  lsSet(STORAGE_KEYS.CHALLENGES, JSON.stringify(all));
  setActiveChallengeId(newChallenge.id);
  return newChallenge;
}

export function deleteCustomChallenge(challengeId) {
  let all = getAllChallenges();
  if (all.length <= 1) return;
  all = all.filter(c => c.id !== challengeId);
  lsSet(STORAGE_KEYS.CHALLENGES, JSON.stringify(all));
  if (getActiveChallengeId() === challengeId) setActiveChallengeId(all[0].id);
}

// Challenge answers: kept per browser (key per challenge) and published in the profile
// (extras.challengeAnswers) so other people can see and compare them.
const answersKey = (challengeId, userId) => `${STORAGE_KEYS.ANSWERS_PREFIX}${challengeId}_${userId}`;
const liteTrack = (t) => ({
  id: t.id, title: t.title, artist: t.artist, album: t.album || '', artwork: t.artwork || '',
  previewUrl: t.previewUrl || '', duration: t.duration || '', userNote: (t.userNote || '').slice(0, 200)
});

export function getChallengeAnswers(challengeId = getActiveChallengeId(), userId = getActiveUserId()) {
  const raw = lsGet(answersKey(challengeId, userId));
  if (raw) { try { return JSON.parse(raw) || {}; } catch { return {}; } }
  // Nothing saved in this browser (someone else, or you on another device): what the profile published
  const published = getUserById(userId)?.challengeAnswers?.[challengeId];
  return published && typeof published === 'object' ? { ...published } : {};
}

/** Put your answers in your profile (synced), if they changed. */
export function publishChallengeAnswers() {
  const me = getActiveUserId();
  const prefix = STORAGE_KEYS.ANSWERS_PREFIX;
  const all = {};
  let keys = [];
  try { keys = Object.keys(localStorage).filter(k => k.startsWith(prefix) && k.endsWith(`_${me}`)); } catch { /* storage unavailable */ }
  keys.forEach(k => {
    const cid = k.slice(prefix.length, k.length - me.length - 1);
    try {
      const answers = JSON.parse(lsGet(k)) || {};
      const lite = Object.fromEntries(Object.entries(answers).map(([q, t]) => [q, liteTrack(t)]));
      if (Object.keys(lite).length) all[cid] = lite;
    } catch { /* skip a broken entry */ }
  });
  const user = getUserById(me);
  if (!user) return;
  const published = user.challengeAnswers || {};
  // Answers that only exist in the profile (another device) stay published
  Object.keys(published).forEach(cid => { if (!(cid in all) && !keys.includes(answersKey(cid, me))) all[cid] = published[cid]; });
  // The profile's extras have a size limit on the server (~60 KB): trim the least important bits if needed
  const size = () => JSON.stringify(all).length;
  if (size() > 40000) Object.values(all).forEach(ans => Object.values(ans).forEach(t => { delete t.previewUrl; delete t.album; delete t.duration; }));
  if (size() > 40000) Object.keys(all).filter(cid => cid !== getActiveChallengeId()).forEach(cid => { if (size() > 40000) delete all[cid]; });
  if (JSON.stringify(all) !== JSON.stringify(published)) updateUser(me, { challengeAnswers: all });
}

export function saveChallengeAnswer(challengeId, questionId, trackData, userNote = '') {
  const userId = getActiveUserId();
  const answers = getChallengeAnswers(challengeId, userId);
  answers[questionId] = { ...trackData, userNote, answeredAt: new Date().toISOString() };
  lsSet(answersKey(challengeId, userId), JSON.stringify(answers));
  publishChallengeAnswers();
}

export function removeChallengeAnswer(challengeId, questionId) {
  const userId = getActiveUserId();
  const answers = getChallengeAnswers(challengeId, userId);
  delete answers[questionId];
  lsSet(answersKey(challengeId, userId), JSON.stringify(answers));
  publishChallengeAnswers();
}

// ──────────────────────────────────────────
//  STAR RANKINGS — { [userId]: { [key]: Ranking } }
// ──────────────────────────────────────────

const allRankings = () => cachedJson(STORAGE_KEYS.RANKINGS, null) || {};
const byNewest = (a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt));
const time = (r) => Date.parse(r?.updatedAt) || 0;

export function getRanking(key, userId = getActiveUserId()) {
  return allRankings()[userId]?.[key] || null;
}

export function getUserRankings(userId = getActiveUserId()) {
  return Object.values(allRankings()[userId] || {}).sort(byNewest);
}

export function getFriendsRankings() {
  return getFollowing().flatMap(userId => getUserRankings(userId).map(ranking => ({ userId, ranking })))
    .sort((a, b) => byNewest(a.ranking, b.ranking));
}

/** Upsert one item's rating in my ranking (0 removes it); an empty ranking is deleted. Preserves any saved note. */
export function setRankingRating(mode, subject, item, rating) {
  const me = getActiveUserId();
  const key = rankingKey(mode, subject?.id);
  const all = readJson(STORAGE_KEYS.RANKINGS, {});
  const mine = all[me] || {};
  const existing = (mine[key]?.items || []).find(i => i.id === String(item.id));
  const items = (mine[key]?.items || []).filter(i => i.id !== String(item.id));
  if (rating > 0) {
    const note = typeof item.note === 'string' ? item.note : (existing?.note || '');
    items.push({ ...item, rating, ...(note ? { note } : {}) });
  }
  const ranking = cleanRanking({ key, mode, subject, items, updatedAt: new Date().toISOString() });
  if (!ranking) return null;
  if (ranking.items.length) mine[key] = ranking;
  else delete mine[key];
  all[me] = mine;
  lsSet(STORAGE_KEYS.RANKINGS, JSON.stringify(all));
  if (ranking.items.length) { toRemote('saveRanking', ranking); return ranking; }
  toRemote('deleteRanking', key);
  return null;
}

/** Update or clear a short comment/note on an already-rated ranking item. */
export function setRankingNote(mode, subject, itemId, note) {
  const me = getActiveUserId();
  const key = rankingKey(mode, subject?.id);
  const all = readJson(STORAGE_KEYS.RANKINGS, {});
  const mine = all[me] || {};
  const cur = mine[key];
  if (!cur?.items?.length) return null;
  const cleanNote = String(note || '').trim().slice(0, 240);
  const items = cur.items.map(i => (i.id === String(itemId) ? { ...i, note: cleanNote } : i));
  const ranking = cleanRanking({ ...cur, items, updatedAt: new Date().toISOString() });
  if (!ranking) return null;
  mine[key] = ranking;
  all[me] = mine;
  lsSet(STORAGE_KEYS.RANKINGS, JSON.stringify(all));
  toRemote('saveRanking', ranking);
  return ranking;
}

/** Marks my ranking as posted at its current updatedAt; synced with the ranking row so it survives reloads. */
export function markRankingPosted(key) {
  const me = getActiveUserId();
  const all = readJson(STORAGE_KEYS.RANKINGS, {});
  const r = all[me]?.[key];
  if (!r) return null;
  all[me][key] = { ...r, postedUpdatedAt: r.updatedAt };
  lsSet(STORAGE_KEYS.RANKINGS, JSON.stringify(all));
  toRemote('saveRanking', all[me][key]);
  return all[me][key];
}

/** Removes my saved ranking; posts already published keep their own snapshot. */
export function deleteRanking(key) {
  const me = getActiveUserId();
  const all = readJson(STORAGE_KEYS.RANKINGS, {});
  if (!all[me]?.[key]) return false;
  delete all[me][key];
  lsSet(STORAGE_KEYS.RANKINGS, JSON.stringify(all));
  toRemote('deleteRanking', key);
  return true;
}

/** Server rows for `userIds`: friends are replaced wholesale; my local rankings survive when missing from the rows or newer. */
export function mergeRemoteRankings(rows, userIds) {
  const me = getActiveUserId();
  const all = readJson(STORAGE_KEYS.RANKINGS, {});
  const fresh = Object.fromEntries(userIds.map(id => [id, id === me ? { ...(all[me] || {}) } : {}]));
  for (const row of rows || []) {
    const bucket = fresh[row?.user_id];
    if (!bucket) continue;
    const r = cleanRanking({ ...row.body, key: row.key, updatedAt: row.body?.updatedAt || row.updated_at });
    if (!r || !r.items.length) continue;
    const local = row.user_id === me && bucket[r.key];
    if (local && time(local) > time(r)) continue;
    if (local && time(local) === time(r) && local.postedUpdatedAt && !r.postedUpdatedAt) continue; // marker not synced yet
    bucket[r.key] = r;
  }
  lsSet(STORAGE_KEYS.RANKINGS, JSON.stringify({ ...all, ...fresh }));
}

// ──────────────────────────────────────────
//  MESSAGES
// ──────────────────────────────────────────

export function getChatMessages(userId1, userId2) {
  try {
    const all = JSON.parse(lsGet(STORAGE_KEYS.MESSAGES)) || [];
    return all.filter(m =>
      (m.fromUserId === userId1 && m.toUserId === userId2) ||
      (m.fromUserId === userId2 && m.toUserId === userId1)
    );
  } catch { return []; }
}

export function sendMessage(fromUserId, toUserId, text, song = null, imageUrl = '', gifUrl = '', replyTo = null, link = null, size = null, challengeInvite = null, video = null) {
  try {
    const all = JSON.parse(lsGet(STORAGE_KEYS.MESSAGES)) || [];
    const now = new Date();
    const timeStr = `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`;
    const newMsg = {
      id: 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      fromUserId,
      toUserId,
      text: (text || '').trim(),
      song: song || null,
      imageUrl: imageUrl || '',
      gifUrl: gifUrl || '',
      video: cleanVideo(video),
      link: link || null,
      replyTo: replyTo || null,
      challengeInvite: challengeInvite || null,
      ...(size ? { width: size.width, height: size.height } : {}),
      edited: false,
      createdAt: timeStr,
      createdAtIso: now.toISOString()
    };
    all.push(newMsg);
    lsSet(STORAGE_KEYS.MESSAGES, JSON.stringify(all));
    toRemote('sendMessage', newMsg);
    // The recipient's notification comes from the server (sync.js), not from this browser
    return newMsg;
  } catch (e) { console.error(e); }
}

export function editMessage(messageId, newText) {
  try {
    const all = JSON.parse(lsGet(STORAGE_KEYS.MESSAGES)) || [];
    const msg = all.find(m => m.id === messageId);
    if (msg) {
      msg.text = (newText || '').trim();
      msg.edited = true;
      lsSet(STORAGE_KEYS.MESSAGES, JSON.stringify(all));
      toRemote('editMessage', msg);
      return msg;
    }
  } catch (e) { console.error(e); }
  return null;
}

export function deleteMessage(messageId) {
  try {
    let all = JSON.parse(lsGet(STORAGE_KEYS.MESSAGES)) || [];
    all = all.filter(m => m.id !== messageId);
    lsSet(STORAGE_KEYS.MESSAGES, JSON.stringify(all));
    toRemote('deleteMessage', messageId);
    return true;
  } catch (e) { console.error(e); return false; }
}

// When each conversation was last read ({ contactId: iso }), per account. The time stored is the
// server timestamp of the newest message seen, so a phone with a wrong clock still counts right.
const chatReadKey = () => `rmsn_chat_read_${getActiveUserId()}`;
const getChatRead = () => readJson(chatReadKey(), {});

/** Mark a conversation as read up to its newest message. */
export function markChatRead(contactId) {
  if (!contactId) return;
  const me = getActiveUserId();
  // Only messages they sent count: those carry server timestamps (ours may still have the local clock's)
  const newest = getChatMessages(me, contactId).filter(m => m.fromUserId === contactId)
    .reduce((max, m) => (m.createdAtIso && m.createdAtIso > max ? m.createdAtIso : max), '');
  if (!newest) return;
  const read = getChatRead();
  if (read[contactId] && read[contactId] >= newest) return;
  read[contactId] = newest;
  lsSet(chatReadKey(), JSON.stringify(read));
}

/** Advance local chatRead pointers when received messages were already read on another device (readAt set). */
export function syncChatReadFromServer(userId, messages) {
  const key = `rmsn_chat_read_${userId}`;
  const read = readJson(key, {});
  let changed = false;
  messages.forEach(m => {
    if (m.toUserId === userId && m.readAt && m.createdAtIso && (!read[m.fromUserId] || m.createdAtIso > read[m.fromUserId])) {
      read[m.fromUserId] = m.createdAtIso;
      changed = true;
    }
  });
  if (changed) lsSet(key, JSON.stringify(read));
}

/** First sync on this browser: everything already in the history counts as read. */
export function seedChatRead(userId, messages) {
  const key = `rmsn_chat_read_${userId}`;
  if (lsGet(key) !== null) return;
  const read = {};
  messages.forEach(m => {
    const other = m.fromUserId === userId ? m.toUserId : m.fromUserId;
    if (m.createdAtIso && (!read[other] || m.createdAtIso > read[other])) read[other] = m.createdAtIso;
  });
  lsSet(key, JSON.stringify(read));
}

/** Messages received after the conversation was last read (all contacts, or one). */
export function getUnreadMessageCount(userId = getActiveUserId(), fromUserId = null) {
  try {
    const all = readJson(STORAGE_KEYS.MESSAGES, []);
    const read = getChatRead();
    return all.filter(m => m.toUserId === userId && m.createdAtIso
      && (!fromUserId || m.fromUserId === fromUserId)
      && (!read[m.fromUserId] || m.createdAtIso > read[m.fromUserId])).length;
  } catch { return 0; }
}

/**
 * Replace the cached conversations of an account with the server's copy, keeping messages still
 * on their way up and other accounts' local messages. Returns the account's messages.
 */
export function replaceMessagesCache(userId, messages, keepIds = []) {
  const current = readJson(STORAGE_KEYS.MESSAGES, []);
  const mine = (m) => m.fromUserId === userId || m.toUserId === userId;
  const others = current.filter(m => !mine(m));
  // Kept: messages on their way up and anything you sent that the server never had (the outbox resends it)
  const onServer = new Set(messages.map(r => r.id));
  const pending = current.filter(m => mine(m) && !onServer.has(m.id) && (keepIds.includes(m.id) || (m.fromUserId === userId && !m.synced)));
  lsSet(STORAGE_KEYS.MESSAGES, JSON.stringify([...others, ...messages, ...pending]));
  return [...messages, ...pending];
}

/** Add newly arrived messages (or refresh ones already cached). Returns the account's messages. */
export function addMessagesToCache(userId, messages) {
  const current = readJson(STORAGE_KEYS.MESSAGES, []);
  messages.forEach(m => {
    const i = current.findIndex(c => c.id === m.id);
    if (i === -1) current.push(m); else current[i] = m;
  });
  lsSet(STORAGE_KEYS.MESSAGES, JSON.stringify(current));
  return current.filter(m => m.fromUserId === userId || m.toUserId === userId);
}

/** Apply read marks ({ messageId: iso }) to your sent messages; true if anything changed. */
export function applyMessageReads(map) {
  const all = readJson(STORAGE_KEYS.MESSAGES, []);
  let changed = false;
  all.forEach(m => { if (map[m.id] && !m.readAt) { m.readAt = map[m.id]; changed = true; } });
  if (changed) lsSet(STORAGE_KEYS.MESSAGES, JSON.stringify(all));
  return changed;
}

/** The other side opened the conversation: everything you sent them counts as seen. */
export function markSentRead(contactId) {
  const me = getActiveUserId();
  const all = readJson(STORAGE_KEYS.MESSAGES, []);
  const now = new Date().toISOString();
  let changed = false;
  all.forEach(m => { if (m.fromUserId === me && m.toUserId === contactId && !m.readAt) { m.readAt = now; changed = true; } });
  if (changed) lsSet(STORAGE_KEYS.MESSAGES, JSON.stringify(all));
}

/** You opened the conversation: what they sent you is read (locally; the server is told by sync.js). */
export function markReceivedRead(contactId) {
  const me = getActiveUserId();
  const all = readJson(STORAGE_KEYS.MESSAGES, []);
  const now = new Date().toISOString();
  let changed = false;
  all.forEach(m => { if (m.toUserId === me && m.fromUserId === contactId && !m.readAt) { m.readAt = now; changed = true; } });
  if (changed) lsSet(STORAGE_KEYS.MESSAGES, JSON.stringify(all));
}

export function hasUnreadFrom(userId, contactId) {
  return readJson(STORAGE_KEYS.MESSAGES, []).some(m => m.toUserId === userId && m.fromUserId === contactId && m.synced && !m.readAt);
}

/** Messages this account wrote while the chat was still local-only. */
export function getLocalMessagesFrom(userId) {
  return readJson(STORAGE_KEYS.MESSAGES, []).filter(m => m.fromUserId === userId);
}

// ──────────────────────────────────────────
//  REVIEWS
// ──────────────────────────────────────────

export function getAllReviews() {
  try { return JSON.parse(lsGet(STORAGE_KEYS.REVIEWS)) || {}; }
  catch { return {}; }
}

export function getSongReviews(targetUserId, challengeId, questionId) {
  const all = getAllReviews();
  const key = `${challengeId}_${targetUserId}_${questionId}`;
  return all[key] || {};
}

export function saveSongReview(targetUserId, challengeId, questionId, rating, comment, song = null) {
  const all = getAllReviews();
  const activeUser = getActiveUser();
  const key = `${challengeId}_${targetUserId}_${questionId}`;
  if (!all[key]) all[key] = {};

  // Lookup song from challenge answers if not provided
  if (!song) {
    const answers = getChallengeAnswers(challengeId, targetUserId);
    song = answers?.[questionId] || null;
  }

  all[key][activeUser.id] = {
    reviewerId: activeUser.id,
    reviewerName: activeUser.name,
    reviewerAvatar: activeUser.avatar || 'U',
    rating: parseFloat(rating),
    comment: (comment || '').trim(),
    song: song || null,
    targetUserId: targetUserId,
    challengeId: challengeId,
    questionId: questionId,
    createdAt: new Date().toISOString()
  };
  lsSet(STORAGE_KEYS.REVIEWS, JSON.stringify(all));
  toRemote('saveReview', all[key][activeUser.id]);
  addNotification(targetUserId, {
    type: 'review',
    fromUserId: activeUser.id,
    fromName: activeUser.name,
    text: `avaliou uma de suas músicas com ${parseFloat(rating).toFixed(1)} estrelas`,
    createdAt: new Date().toISOString()
  });
  return all[key][activeUser.id];
}

/** Reviews `userId` gave in this browser, in the shape of js/ratings.js. */
export function getLocalReviewsBy(userId) {
  return Object.values(getAllReviews()).map(byReviewer => byReviewer?.[userId]).filter(Boolean).map(r => {
    const song = r.song || (r.challengeId && r.targetUserId ? getChallengeAnswers(r.challengeId, r.targetUserId)?.[r.questionId] : null) || null;
    return {
      reviewerId: userId, targetUserId: r.targetUserId, challengeId: r.challengeId, questionId: String(r.questionId),
      rating: Number(r.rating) || 0, song, updatedAt: r.createdAt
    };
  });
}

// ──────────────────────────────────────────
//  PLAYLISTS
// ──────────────────────────────────────────

export function getAllPlaylists() {
  try {
    const list = JSON.parse(lsGet(STORAGE_KEYS.PLAYLISTS));
    if (Array.isArray(list)) return list;
    return [];
  } catch {
    return [];
  }
}

export function getPlaylistById(id) {
  const all = getAllPlaylists();
  return all.find(p => p.id === id) || null;
}

export function createPlaylist({ title, description = '', coverUrl = '' }) {
  const all = getAllPlaylists();
  const activeUser = getActiveUser();
  const newPl = {
    id: 'pl_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
    title: title.trim(),
    description: description.trim(),
    coverUrl: coverUrl.trim(),
    authorId: activeUser.id,
    createdAt: 'agora mesmo',
    likes: [],
    songs: []
  };
  all.unshift(newPl);
  lsSet(STORAGE_KEYS.PLAYLISTS, JSON.stringify(all));
  return newPl;
}

export function updatePlaylist(id, updates) {
  const all = getAllPlaylists();
  const idx = all.findIndex(p => p.id === id);
  if (idx !== -1) {
    all[idx] = { ...all[idx], ...updates, updatedAt: 'editado agora' };
    lsSet(STORAGE_KEYS.PLAYLISTS, JSON.stringify(all));
    return all[idx];
  }
  return null;
}

export function deletePlaylist(id) {
  const all = getAllPlaylists();
  const filtered = all.filter(p => p.id !== id);
  lsSet(STORAGE_KEYS.PLAYLISTS, JSON.stringify(filtered));
  return true;
}

export function addSongToPlaylist(playlistId, track, note = '') {
  const all = getAllPlaylists();
  const pl = all.find(p => p.id === playlistId);
  if (!pl) return null;
  if (!Array.isArray(pl.songs)) pl.songs = [];

  const songEntry = {
    id: track.id || ('trk_' + Date.now()),
    title: track.title,
    artist: track.artist,
    album: track.album || '',
    artwork: track.artwork || '',
    previewUrl: track.previewUrl || '',
    duration: track.duration || '0:00',
    note: note ? note.trim() : '',
    addedAt: new Date().toISOString()
  };

  pl.songs.push(songEntry);
  lsSet(STORAGE_KEYS.PLAYLISTS, JSON.stringify(all));
  return songEntry;
}

export function removeSongFromPlaylist(playlistId, songIndex) {
  const all = getAllPlaylists();
  const pl = all.find(p => p.id === playlistId);
  if (!pl || !Array.isArray(pl.songs)) return false;
  if (songIndex >= 0 && songIndex < pl.songs.length) {
    pl.songs.splice(songIndex, 1);
    lsSet(STORAGE_KEYS.PLAYLISTS, JSON.stringify(all));
    return true;
  }
  return false;
}

export function reorderPlaylistSongs(playlistId, fromIndex, toIndex) {
  const all = getAllPlaylists();
  const pl = all.find(p => p.id === playlistId);
  if (!pl || !Array.isArray(pl.songs)) return false;
  if (fromIndex < 0 || fromIndex >= pl.songs.length || toIndex < 0 || toIndex >= pl.songs.length) return false;
  const [moved] = pl.songs.splice(fromIndex, 1);
  pl.songs.splice(toIndex, 0, moved);
  lsSet(STORAGE_KEYS.PLAYLISTS, JSON.stringify(all));
  return true;
}

export function toggleLikePlaylist(playlistId) {
  const all = getAllPlaylists();
  const activeUser = getActiveUser();
  const pl = all.find(p => p.id === playlistId);
  if (pl) {
    if (!Array.isArray(pl.likes)) pl.likes = [];
    const idx = pl.likes.indexOf(activeUser.id);
    if (idx === -1) {
      pl.likes.push(activeUser.id);
      if (pl.authorId !== activeUser.id) {
        addNotification(pl.authorId, {
          type: 'like_playlist',
          fromUserId: activeUser.id,
          fromName: activeUser.name,
          text: `curtiu sua playlist "${pl.title}"`,
          createdAt: new Date().toISOString()
        });
      }
    } else {
      pl.likes.splice(idx, 1);
    }
    lsSet(STORAGE_KEYS.PLAYLISTS, JSON.stringify(all));
    return pl;
  }
  return null;
}

// ──────────────────────────────────────────
//  REAL MUSICAL AFFINITY / COMPATIBILITY ENGINE
// ──────────────────────────────────────────

export function calculateMusicalAffinity(userId1, userId2) {
  const user1 = getUserById(userId1);
  const user2 = getUserById(userId2);
  if (!user1 || !user2) return { hasEnoughData: false, percentage: 0 };

  const allChallenges = getAllChallenges();
  const artistDisplay = new Map();
  const trackDisplay = new Map();

  const collectFor = (user, uid) => {
    const tracks = [];
    const artists = new Set();
    const genres = new Set();

    const addArtist = (name) => {
      const clean = String(name || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      artists.add(key);
      if (!artistDisplay.has(key)) artistDisplay.set(key, clean);
    };

    const addTrack = (t) => {
      if (!t || !t.title) return;
      tracks.push(t);
      const key = String(t.title).toLowerCase().trim();
      if (!trackDisplay.has(key)) trackDisplay.set(key, { title: t.title, artist: t.artist || '', artwork: t.artwork || '' });
      if (t.artist) addArtist(t.artist);
      if (t.genre) genres.add(String(t.genre).toLowerCase().trim());
    };

    allChallenges.forEach(c => {
      const ans = getChallengeAnswers(c.id, uid);
      Object.values(ans).forEach(addTrack);
    });

    if (user.featuredSong) addTrack(user.featuredSong);
    if (Array.isArray(user.songShowcase)) user.songShowcase.forEach(addTrack);
    if (Array.isArray(user.topArtistsMonth)) {
      user.topArtistsMonth.forEach(a => {
        if (a?.name) addArtist(a.name);
        if (a?.genre) genres.add(String(a.genre).toLowerCase().trim());
      });
    }
    if (Array.isArray(user.vinylWall)) {
      user.vinylWall.forEach(b => {
        if (b?.type === 'music' && b.track) addTrack(b.track);
        else if (b?.type === 'artist' && b.artist?.name) {
          addArtist(b.artist.name);
          if (b.artist.genre) genres.add(String(b.artist.genre).toLowerCase().trim());
        } else if (b?.type === 'album' && b.album?.artist) {
          addArtist(b.album.artist);
        } else if (b?.type === 'review' && b.review?.track) {
          addTrack(b.review.track);
        }
      });
    }
    return { tracks, artists, genres };
  };

  const u1 = collectFor(user1, userId1);
  const u2 = collectFor(user2, userId2);

  // Check if there is enough data
  if (u1.artists.size === 0 || u2.artists.size === 0) {
    return {
      hasEnoughData: false,
      percentage: 0,
      reason: 'Ainda sem respostas suficientes para calcular a sintonia'
    };
  }

  // 3. Shared artists (preserving display casing)
  const sharedArtists = [];
  u1.artists.forEach(a => {
    if (u2.artists.has(a)) sharedArtists.push(artistDisplay.get(a) || a);
  });

  // 4. Shared genres
  const sharedGenres = [];
  u1.genres.forEach(g => {
    if (u2.genres.has(g)) sharedGenres.push(g);
  });

  // 5. Shared exact tracks
  const sharedTracks = [];
  const sharedTrackKeys = new Set();
  u1.tracks.forEach(t1 => {
    const t1Clean = (t1.title || '').toLowerCase().trim();
    if (!t1Clean || sharedTrackKeys.has(t1Clean)) return;
    const match = u2.tracks.find(t2 => (t2.title || '').toLowerCase().trim() === t1Clean);
    if (match) {
      sharedTrackKeys.add(t1Clean);
      sharedTracks.push(trackDisplay.get(t1Clean)?.title || t1.title);
    }
  });

  // 6. Mutual ratings given
  const allReviews = getAllReviews();
  let ratingSum = 0;
  let ratingCount = 0;

  Object.values(allReviews).forEach(questionReviews => {
    if (questionReviews[userId1] && questionReviews[userId1].targetUserId === userId2) {
      ratingSum += questionReviews[userId1].rating;
      ratingCount++;
    }
    if (questionReviews[userId2] && questionReviews[userId2].targetUserId === userId1) {
      ratingSum += questionReviews[userId2].rating;
      ratingCount++;
    }
  });

  // Weighted calculation
  const minArtistPool = Math.min(u1.artists.size, u2.artists.size);
  const artistScore = minArtistPool > 0 ? Math.min(100, (sharedArtists.length / minArtistPool) * 100) : 0;

  const minGenrePool = Math.min(u1.genres.size, u2.genres.size);
  const genreScore = minGenrePool > 0 ? Math.min(100, (sharedGenres.length / minGenrePool) * 100) : (sharedArtists.length > 0 ? 50 : 20);

  const minTrackPool = Math.min(u1.tracks.length, u2.tracks.length);
  const trackScore = minTrackPool > 0 ? Math.min(100, (sharedTracks.length / minTrackPool) * 100) : 0;

  let finalPercentage;
  const avgRating = ratingCount > 0 ? (ratingSum / ratingCount).toFixed(1) : null;
  const ratingScore = ratingCount > 0 ? Math.min(100, (ratingSum / ratingCount / 5.0) * 100) : null;

  if (ratingCount > 0) {
    finalPercentage = Math.round(artistScore * 0.40 + genreScore * 0.25 + trackScore * 0.15 + ratingScore * 0.20);
  } else {
    finalPercentage = Math.round(artistScore * 0.55 + genreScore * 0.30 + trackScore * 0.15);
  }

  // Baseline calibration: clamp between 12% and 100%
  finalPercentage = Math.min(100, Math.max(12, finalPercentage));

  return {
    hasEnoughData: true,
    percentage: finalPercentage,
    sharedArtists,
    sharedGenres,
    sharedTracks,
    avgRating,
    breakdown: {
      artists: Math.round(artistScore),
      genres: Math.round(genreScore),
      tracks: Math.round(trackScore),
      ratings: ratingScore != null ? Math.round(ratingScore) : null,
      ratingCount,
    },
    ratingCount,
    totalAnswers1: u1.tracks.length,
    totalAnswers2: u2.tracks.length
  };
}

// ──────────────────────────────────────────
//  LEGACY COMPAT HELPERS
// ──────────────────────────────────────────

export function getUserChallengeAnswers(userId = getActiveUserId()) {
  return getChallengeAnswers(getActiveChallengeId(), userId);
}

export function getQuestions() {
  return getActiveChallenge().questions;
}

