// Supabase: client, auth, feedback, daily lyrics and admin CRUD.
// The supabase-js UMD build is loaded by index.html (window.supabase).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const isSupabaseConfigured = () => Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export class AppError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AppError';
    this.code = code;
  }
}

let client = null;

export function getSupabase() {
  if (!isSupabaseConfigured()) throw new AppError('config', 'O Supabase ainda não está configurado (js/config.js).');
  if (!window.supabase?.createClient) throw new AppError('config', 'A biblioteca do Supabase não carregou. Verifique sua conexão.');
  if (!client) {
    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
  }
  return client;
}

// Supabase/PostgREST errors → messages the user can act on
function friendly(error) {
  const msg = (error?.message || '').toLowerCase();
  const code = error?.code || error?.status;
  if (error instanceof AppError) return error;
  if (msg.includes('invalid login credentials')) return new AppError('auth', 'E-mail ou senha incorretos.');
  if (msg.includes('email not confirmed')) return new AppError('auth', 'Confirme seu e-mail antes de entrar: procure a mensagem de confirmação na sua caixa de entrada.');
  if (msg.includes('already been registered') || msg.includes('email_exists')) return new AppError('auth', 'Já existe uma conta com esse e-mail.');
  if (msg.includes('unable to validate email') || msg.includes('invalid format')) return new AppError('auth', 'Esse e-mail não parece válido. Confira e tente de novo.');
  if (msg.includes('user already registered')) return new AppError('auth', 'Já existe uma conta com esse e-mail. Tente entrar ou recuperar a senha.');
  if (msg.includes('password should be at least')) return new AppError('auth', 'A senha precisa ter pelo menos 8 caracteres.');
  if (msg.includes('should be different from the old')) return new AppError('auth', 'A nova senha precisa ser diferente da atual.');
  if (msg.includes('weak') || msg.includes('pwned')) return new AppError('auth', 'Essa senha é fácil de adivinhar. Use uma mais longa, misturando letras e números.');
  if (msg.includes('reauthentication') || msg.includes('session')) return new AppError('auth', 'Sua sessão expirou. Saia e entre de novo para mudar a senha.');
  if (msg.includes('rate limit') || code === 429) return new AppError('rate', 'Muitas tentativas seguidas. Espere um minuto e tente de novo.');
  if (msg.includes('failed to fetch') || msg.includes('network')) return new AppError('network', 'Sem conexão com o servidor. Verifique sua internet.');
  if (code === 'PGRST205' || code === 'PGRST202' || code === '42883') return new AppError('setup', 'O banco ainda não foi preparado: rode as migrações pendentes da pasta supabase/ no SQL Editor do Supabase.');
  if (code === '23505') return new AppError('duplicate', 'Esse valor já está em uso.');
  if (code === '23514') return new AppError('invalid', 'Algum campo está fora do formato permitido.');
  if (code === '42501' || msg.includes('row-level security')) return new AppError('forbidden', 'Você não tem permissão para fazer isso.');
  return new AppError('unknown', error?.message || 'Algo deu errado. Tente de novo.');
}

async function run(promise) {
  let result;
  try {
    result = await promise;
  } catch (err) {
    throw friendly(err);
  }
  if (result?.error) throw friendly(result.error);
  return result?.data;
}

// ──────────────────────────────────────────
// AUTH
// ──────────────────────────────────────────

export async function getSession() {
  const data = await run(getSupabase().auth.getSession());
  return data.session;
}

export function onAuthChange(callback) {
  return getSupabase().auth.onAuthStateChange((event, session) => callback(event, session));
}

/** @returns {Promise<{needsConfirmation: boolean}>} */
export async function signUp({ name, handle, email, password }) {
  const data = await run(getSupabase().auth.signUp({
    email,
    password,
    options: {
      data: { name, handle: handle.replace(/^@/, '') },
      emailRedirectTo: window.location.origin + window.location.pathname
    }
  }));
  return { needsConfirmation: !data.session };
}

// Wrong passwords in a row make the next try wait longer (30s, 1min, 2min… up to 15min).
// Supabase also limits sign-ins per IP on the server; this keeps one browser from guessing fast.
const LOGIN_GUARD_KEY = 'rmsn_login_guard_v1';
const LOGIN_FREE_TRIES = 5;
const readLoginGuard = () => {
  let g = null;
  try { g = JSON.parse(localStorage.getItem(LOGIN_GUARD_KEY)); } catch { /* treat as no record */ }
  // A wrong password more than an hour ago no longer counts: only mistakes in a row lock
  return g && Date.now() - g.at < 3600000 ? g : { fails: 0, until: 0 };
};
const writeLoginGuard = (g) => {
  try { g ? localStorage.setItem(LOGIN_GUARD_KEY, JSON.stringify(g)) : localStorage.removeItem(LOGIN_GUARD_KEY); } catch { /* optional */ }
};
const waitText = (ms) => {
  const s = Math.ceil(ms / 1000);
  return s < 60 ? `${s} segundos` : `${Math.ceil(s / 60)} minuto${s > 60 ? 's' : ''}`;
};

export async function signIn({ email, password }) {
  const guard = readLoginGuard();
  const left = (Number(guard.until) || 0) - Date.now();
  if (left > 0) throw new AppError('rate', `Muitas senhas erradas seguidas. Espere ${waitText(left)} e tente de novo.`);
  try {
    const data = await run(getSupabase().auth.signInWithPassword({ email, password }));
    writeLoginGuard(null);
    return data;
  } catch (err) {
    if (err.code === 'auth' && /senha incorretos/.test(err.message)) {
      const fails = (Number(guard.fails) || 0) + 1;
      const extra = fails - LOGIN_FREE_TRIES;
      const until = extra >= 0 ? Date.now() + Math.min(30000 * 2 ** extra, 15 * 60000) : 0;
      writeLoginGuard({ fails, until, at: Date.now() });
    }
    throw err;
  }
}

export async function sendPasswordReset(email) {
  return run(getSupabase().auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin + window.location.pathname
  }));
}

export async function updatePassword(password) {
  return run(getSupabase().auth.updateUser({ password }));
}

/** Ask to move the account to a new e-mail; Supabase sends the confirmation link(s). */
export async function updateEmail(email) {
  return run(getSupabase().auth.updateUser(
    { email },
    { emailRedirectTo: window.location.origin + window.location.pathname }
  ));
}

export async function signOut() {
  return run(getSupabase().auth.signOut());
}

export async function getMyProfile(userId) {
  try {
    return await run(getSupabase().from('profiles').select('id, name, handle, avatar_url, banned, email_verified_at, extras').eq('id', userId).maybeSingle());
  } catch {
    // Before supabase/008_email_verified.sql the column doesn't exist
    return run(getSupabase().from('profiles').select('id, name, handle, avatar_url, banned, extras').eq('id', userId).maybeSingle());
  }
}

/**
 * Record the e-mail as confirmed when this session came from an e-mail link.
 * @returns {Promise<boolean|null>} confirmed?, or null when the server doesn't support it yet
 */
export async function markEmailVerified() {
  const { data, error } = await getSupabase().rpc('mark_email_verified');
  return error ? null : Boolean(data);
}

/** E-mail a sign-in link; opening it proves the address belongs to the person. */
export async function sendVerificationLink(email) {
  return run(getSupabase().auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, emailRedirectTo: window.location.origin + window.location.pathname }
  }));
}

export async function checkIsAdmin() {
  try {
    return Boolean(await run(getSupabase().rpc('is_admin')));
  } catch {
    return false;
  }
}

/** Handle availability for the sign-up form (true when free). */
export async function isHandleAvailable(handle) {
  const value = '@' + handle.replace(/^@/, '').toLowerCase();
  // Before signing in the profiles table is closed (supabase/013): ask the server just this yes/no
  try { return Boolean(await run(getSupabase().rpc('handle_available', { p_handle: value }))); }
  catch (err) { if (err.code !== 'setup') throw err; } // 013 not run yet: old way below
  const rows = await run(getSupabase().from('profiles').select('id').eq('handle', value).limit(1));
  return rows.length === 0;
}

// ──────────────────────────────────────────
// FEEDBACK
// ──────────────────────────────────────────

export async function sendFeedback({ category, message, page }) {
  return run(getSupabase().from('feedback').insert({ category, message, page }));
}

export async function adminListFeedback({ status = 'todos', category = 'todas' } = {}) {
  let q = getSupabase()
    .from('feedback')
    .select('id, category, message, page, status, admin_note, created_at, updated_at, user:profiles(id, name, handle)')
    .order('created_at', { ascending: false })
    .limit(200);
  if (status !== 'todos') q = q.eq('status', status);
  if (category !== 'todas') q = q.eq('category', category);
  return run(q);
}

export async function adminUpdateFeedback(id, changes) {
  return run(getSupabase().from('feedback').update(changes).eq('id', id));
}

export async function adminDeleteFeedback(id) {
  return run(getSupabase().from('feedback').delete().eq('id', id));
}

// ──────────────────────────────────────────
// DAILY LYRICS
// ──────────────────────────────────────────

export async function fetchDailyLyric(isoDate) {
  try {
    return await run(
      getSupabase()
        .from('daily_lyrics')
        .select('id, show_on, excerpt, song, artist, note, source, created_by, author:profiles(id, name, handle, avatar_url)')
        .eq('show_on', isoDate)
        .maybeSingle()
    );
  } catch (err) {
    if (err.code === 'network' || err.code === 'config') throw err;
    return run(getSupabase().from('daily_lyrics').select('id, show_on, excerpt, song, artist, note').eq('show_on', isoDate).maybeSingle());
  }
}

export async function suggestDailyLyric({ excerpt, song, artist, note = '', today = '' }) {
  const data = await run(getSupabase().rpc('suggest_daily_lyric', {
    p_excerpt: excerpt,
    p_song: song,
    p_artist: artist,
    p_note: note || null,
    p_today: today || null,
  }));
  return Array.isArray(data) ? data[0] : data;
}

export async function fetchMyDailyLyrics(userId) {
  if (!userId) return [];
  return run(
    getSupabase()
      .from('daily_lyrics')
      .select('id, show_on, excerpt, song, artist, note, source, created_by')
      .eq('created_by', userId)
      .eq('source', 'suggestion')
      .order('show_on', { ascending: false })
      .limit(100)
  );
}

export async function updateMyDailyLyric(id, { excerpt, note = '' }) {
  const data = await run(getSupabase().rpc('update_my_daily_lyric', {
    p_id: id,
    p_excerpt: excerpt,
    p_note: note || null,
  }));
  return Array.isArray(data) ? data[0] : data;
}

export async function deleteMyDailyLyric(id) {
  return run(getSupabase().rpc('delete_my_daily_lyric', { p_id: id }));
}

export async function fetchDailyLyricReactions(isoDate) {
  return run(
    getSupabase()
      .from('daily_lyric_reactions')
      .select('emoji, user_id')
      .eq('show_on', isoDate)
  );
}

export async function addDailyLyricReaction(isoDate, emoji, userId) {
  return run(
    getSupabase()
      .from('daily_lyric_reactions')
      .insert({ show_on: isoDate, emoji, user_id: userId })
  );
}

export async function removeDailyLyricReaction(isoDate, emoji, userId) {
  return run(
    getSupabase()
      .from('daily_lyric_reactions')
      .delete()
      .eq('show_on', isoDate)
      .eq('emoji', emoji)
      .eq('user_id', userId)
  );
}

export async function adminListLyrics() {
  try {
    return await run(
      getSupabase()
        .from('daily_lyrics')
        .select('id, show_on, excerpt, song, artist, note, source, created_by, author:profiles(id, name, handle)')
        .order('show_on', { ascending: false })
        .limit(366)
    );
  } catch (err) {
    if (err.code === 'network' || err.code === 'config') throw err;
    return run(getSupabase().from('daily_lyrics').select('id, show_on, excerpt, song, artist, note').order('show_on', { ascending: false }).limit(366));
  }
}

export async function adminSaveLyric(lyric) {
  const row = { show_on: lyric.show_on, excerpt: lyric.excerpt, song: lyric.song, artist: lyric.artist, note: lyric.note || null };
  if (lyric.id) return run(getSupabase().from('daily_lyrics').update(row).eq('id', lyric.id));
  return run(getSupabase().from('daily_lyrics').insert(row));
}

export async function adminDeleteLyric(id) {
  return run(getSupabase().from('daily_lyrics').delete().eq('id', id));
}

// ──────────────────────────────────────────
// SONGLESS TRACK STATS (ADAPTIVE DIFFICULTY)
// ──────────────────────────────────────────

export async function fetchSonglessTrackStats(trackKey) {
  if (!isSupabaseConfigured() || !trackKey) return null;
  try {
    return await run(
      getSupabase()
        .from('songless_track_stats')
        .select('track_key, plays, solves, fails, step_0, step_1, step_2, step_3, step_4, step_5')
        .eq('track_key', trackKey)
        .maybeSingle()
    );
  } catch {
    return null;
  }
}

export async function recordSonglessTrackAttempt({ trackKey, song, artist, solved, stepIndex = -1 }) {
  if (!isSupabaseConfigured() || !trackKey) return null;
  try {
    const data = await run(
      getSupabase().rpc('record_songless_attempt', {
        p_track_key: trackKey,
        p_song: song,
        p_artist: artist,
        p_solved: Boolean(solved),
        p_step_index: solved ? Number(stepIndex) : -1,
      })
    );
    return Array.isArray(data) ? data[0] : data;
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────
// USERS & ADMINS (admin)
// ──────────────────────────────────────────

export async function adminListProfiles() {
  try {
    return await run(getSupabase().rpc('admin_list_users'));
  } catch (err) {
    if (err.code !== 'setup') throw err;
    return run(getSupabase().from('profiles').select('id, name, handle, bio, banned, created_at').order('created_at', { ascending: false }).limit(500));
  }
}

export async function adminUpdateProfile(id, changes) {
  return run(getSupabase().from('profiles').update(changes).eq('id', id));
}

export async function adminListAdmins() {
  return run(getSupabase().from('app_admins').select('email, added_at').order('added_at'));
}

export async function adminAddAdmin(email) {
  return run(getSupabase().from('app_admins').insert({ email: email.trim().toLowerCase() }));
}

export async function adminRemoveAdmin(email) {
  return run(getSupabase().from('app_admins').delete().eq('email', email));
}

export async function adminDeleteAccount(userId) {
  return run(getSupabase().rpc('admin_delete_account', { target_user_id: userId }));
}

export async function adminSetUserPassword(userId, password) {
  try {
    return await run(getSupabase().rpc('admin_set_user_password', { target_user_id: userId, new_password: password }));
  } catch (err) {
    if (err.code === 'setup') throw new AppError('setup', 'Rode supabase/018_admin_users_manage.sql no SQL Editor do Supabase para gerenciar senhas.');
    throw err;
  }
}

// ──────────────────────────────────────────
// WRAPPED SEM NOME (admin-controlled editions)
// ──────────────────────────────────────────

export async function fetchActiveWrappedEdition() {
  try {
    return await run(
      getSupabase()
        .from('wrapped_editions')
        .select('id, title, subtitle, period, is_active, published_at')
        .eq('is_active', true)
        .order('published_at', { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle()
    );
  } catch {
    return null;
  }
}

export async function adminListWrappedEditions() {
  try {
    return await run(
      getSupabase()
        .from('wrapped_editions')
        .select('id, title, subtitle, period, is_active, published_at, created_at')
        .order('created_at', { ascending: false })
        .limit(40)
    );
  } catch (err) {
    if (err.code === 'setup') throw new AppError('setup', 'Rode supabase/023_wrapped_editions.sql no SQL Editor do Supabase para gerenciar edições do Wrapped.');
    throw err;
  }
}

export async function adminSaveWrappedEdition({ id, title, subtitle = '', period = 'year', is_active = false }) {
  const cleanId = String(id || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
  if (!cleanId) throw new AppError('validation', 'Informe um identificador para a edição.');
  if (is_active) {
    await run(getSupabase().from('wrapped_editions').update({ is_active: false }).neq('id', cleanId));
  }
  const row = {
    id: cleanId,
    title: String(title || 'Wrapped sem nome').trim().slice(0, 80),
    subtitle: String(subtitle || '').trim().slice(0, 140),
    period: ['year', 'all', 'month', '30d'].includes(period) ? period : 'year',
    is_active: Boolean(is_active),
    published_at: is_active ? new Date().toISOString() : null
  };
  return run(getSupabase().from('wrapped_editions').upsert(row, { onConflict: 'id' }));
}

export async function adminSetWrappedActive(id, active) {
  if (active) {
    await run(getSupabase().from('wrapped_editions').update({ is_active: false }).neq('id', id));
  }
  return run(
    getSupabase()
      .from('wrapped_editions')
      .update({ is_active: Boolean(active), ...(active ? { published_at: new Date().toISOString() } : {}) })
      .eq('id', id)
  );
}

export async function adminDeleteWrappedEdition(id) {
  return run(getSupabase().from('wrapped_editions').delete().eq('id', id));
}
