// Admin panel: feedback inbox, daily lyrics schedule, users and admins.
// Access is enforced by Supabase RLS (is_admin()); this UI only hides what the server would refuse.
import { esc } from './dom.js';
import * as sb from './supabase.js';
import { auth } from './auth.js';
import * as Storage from './storage.js';
import { pullNow, refreshProfiles } from './sync.js';
import { showToast } from './profile.js';
import { toISODate, validateExcerpt, clearLyricCache, refreshDailyLyricWidgets, MAX_EXCERPT_CHARS } from './dailyLyric.js';
import { openWrappedStories, refreshWrappedBanner } from './wrapped.js';
import { mountTabIndicator, tabDirection, animatePanel } from './tabs.js';
import { appConfirm } from './confirmDialog.js';

const STATUS_LABEL = { novo: 'Novo', lido: 'Lido', resolvido: 'Resolvido' };
const CATEGORY_LABEL = { bug: 'Problema', sugestao: 'Sugestão', elogio: 'Elogio', outro: 'Outro' };

const state = {
  section: 'feedback',
  feedback: [],
  feedbackFilter: { status: 'todos', category: 'todas' },
  lyrics: [],
  editingLyric: null,
  wrapped: [],
  editingWrapped: null,
  profiles: [],
  admins: [],
  userQuery: '',
  editingUserId: null
};

let root = null;
let bound = false;

const fmtDateTime = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtDay = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
};

/**
 * Render the admin tab.
 * @param {HTMLElement} container
 */
export async function renderAdminTab(container) {
  if (!container) return;
  root = container;
  if (!bound) { bindEvents(); bound = true; }

  if (!sb.isSupabaseConfigured() || !auth.isAdmin) {
    root.innerHTML = `<div class="admin-wrap"><div class="admin-empty">O painel de admin precisa do Supabase configurado e de uma conta admin.</div></div>`;
    return;
  }
  renderShell();
  await loadSection(state.section);
}

function renderShell() {
  const tabs = [
    ['feedback', 'Feedback'],
    ['lyrics', 'Letras do dia'],
    ['wrapped', 'Wrapped'],
    ['users', 'Usuários']
  ];
  root.innerHTML = `
    <div class="admin-wrap">
      <div class="page-header">
        <div>
          <div class="page-title">Painel de admin</div>
          <div class="page-sub">Logado como ${esc(auth.user?.email || '')}</div>
        </div>
      </div>
      <div class="admin-tabs" role="tablist">
        ${tabs.map(([id, label]) => `<button type="button" role="tab" data-action="section" data-section="${id}" aria-selected="${state.section === id}">${label}${id === 'feedback' ? '<span class="admin-tab-count" id="admin-new-count"></span>' : ''}</button>`).join('')}
      </div>
      <div id="admin-section" aria-live="polite"></div>
    </div>`;
  mountTabIndicator(root.querySelector('.admin-tabs'), { key: 'admin' });
}

const SECTION_ORDER = ['feedback', 'lyrics', 'wrapped', 'users'];

async function loadSection(section) {
  if (!SECTION_ORDER.includes(section)) section = 'feedback';
  const direction = tabDirection(SECTION_ORDER.indexOf(state.section), SECTION_ORDER.indexOf(section));
  state.section = section;
  root.querySelectorAll('[data-action="section"]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.section === section)));
  const el = root.querySelector('#admin-section');
  el.innerHTML = `<div class="admin-empty rm-loading-box" aria-busy="true"><span class="rm-loader-bars" aria-hidden="true"><i></i><i></i><i></i></span><span>Carregando…</span></div>`;
  try {
    if (section === 'feedback') {
      state.feedback = await sb.adminListFeedback(state.feedbackFilter);
      renderFeedback();
    } else if (section === 'lyrics') {
      state.lyrics = await sb.adminListLyrics();
      renderLyrics();
    } else if (section === 'wrapped') {
      try {
        state.wrapped = await sb.adminListWrappedEditions();
      } catch (err) {
        state.wrapped = [];
        state.wrappedError = err.message;
      }
      renderWrappedAdmin();
    } else {
      [state.profiles, state.admins] = await Promise.all([sb.adminListProfiles(), sb.adminListAdmins()]);
      renderUsers();
    }
    if (direction) animatePanel(el, direction);
  } catch (err) {
    el.innerHTML = `<div class="admin-empty admin-error">Não foi possível carregar: ${esc(err.message)}</div>`;
  }
}

// ──────────────────────────────────────────
// WRAPPED SEM NOME (ADMIN CONTROL)
// ──────────────────────────────────────────

const WRAPPED_PERIOD_LABEL = {
  year: 'Ano todo (padrão)',
  all: 'Todo o histórico',
  month: 'Mês atual',
  '30d': 'Últimos 30 dias',
};

function defaultWrappedSlug() {
  return String(new Date().getFullYear());
}

function defaultWrappedTitle() {
  return `wrapped sem nome · ${new Date().getFullYear()}`;
}

function renderWrappedAdmin() {
  const el = root.querySelector('#admin-section');
  const ed = state.editingWrapped;
  const slug = ed?.id || defaultWrappedSlug();
  const title = ed?.title || defaultWrappedTitle();
  const subtitle = ed?.subtitle || 'tudo o que você ouviu e viveu neste ano';
  const period = ed?.period || 'year';
  const active = Boolean(ed?.is_active);

  el.innerHTML = `
    <div class="admin-toolbar" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">
      <div style="font-size:var(--fs-detail);color:var(--text-2);">
        Publicar uma edição libera o <strong>Wrapped Sem Nome</strong> no topo do feed <strong>junto com os Títulos (badges #1 e conquistas)</strong> para todos. Enquanto nenhuma edição estiver no ar, as badges ficam ocultas.
      </div>
      <button type="button" class="doodle-btn doodle-btn-primary doodle-btn-sm" data-action="wrapped-preview-now">Ver minha prévia agora</button>
    </div>

    ${state.wrappedError ? `<div class="admin-empty admin-error" style="margin-bottom:12px;">${esc(state.wrappedError)}</div>` : ''}

    <form class="admin-card admin-form" data-form="wrapped">
      <div class="admin-card-head">
        <strong>${ed ? 'Editar edição do Wrapped' : 'Nova edição do Wrapped Sem Nome'}</strong>
        ${ed ? `<button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" data-action="wrapped-cancel">Cancelar</button>` : ''}
      </div>
      <div class="admin-form-grid">
        <label>ID da edição (ex: ${new Date().getFullYear()})
          <input class="doodle-input" name="id" required maxlength="50" value="${esc(slug)}" ${ed ? 'readonly' : ''}>
        </label>
        <label>Período contado
          <select class="doodle-input" name="period">
            ${Object.entries(WRAPPED_PERIOD_LABEL).map(([k, v]) => `<option value="${k}" ${period === k ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
        </label>
      </div>
      <label>Título exibido no banner e nos cards
        <input class="doodle-input" name="title" required maxlength="80" value="${esc(title)}">
      </label>
      <label>Subtítulo (opcional)
        <input class="doodle-input" name="subtitle" maxlength="140" value="${esc(subtitle)}">
      </label>
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
        <input type="checkbox" name="is_active" value="1" ${active ? 'checked' : ''}>
        <span>Publicar agora (libera o Wrapped + Títulos/Badges para todos no site)</span>
      </label>
      <div class="form-error" data-error hidden></div>
      <div class="admin-form-actions">
        <button type="submit" class="doodle-btn doodle-btn-primary doodle-btn-sm">${ed ? 'Salvar alterações' : 'Salvar edição'}</button>
      </div>
    </form>

    <div class="admin-list" style="margin-top:12px;">
      ${state.wrapped.length ? state.wrapped.map(w => `
        <div class="admin-card">
          <div class="admin-card-head">
            <div>
              <strong>${esc(w.title)}</strong>
              <span class="admin-meta"> · ${esc(w.id)} · ${esc(WRAPPED_PERIOD_LABEL[w.period] || w.period)}</span>
            </div>
            <span class="admin-pill${w.is_active ? ' active' : ''}">${w.is_active ? 'No ar · Badges ativas' : 'Rascunho'}</span>
          </div>
          ${w.subtitle ? `<p class="admin-meta" style="margin:4px 0 8px;">${esc(w.subtitle)}</p>` : ''}
          <div class="admin-card-actions" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
            <button type="button" class="doodle-btn ${w.is_active ? 'doodle-btn-secondary' : 'doodle-btn-primary'} doodle-btn-sm" data-action="wrapped-toggle" data-id="${esc(w.id)}" data-active="${w.is_active ? '0' : '1'}">${w.is_active ? 'Desativar aviso' : 'Publicar no topo'}</button>
            <button type="button" class="doodle-btn doodle-btn-secondary doodle-btn-sm" data-action="wrapped-preview" data-id="${esc(w.id)}">Prévia</button>
            <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" data-action="wrapped-edit" data-id="${esc(w.id)}">Editar</button>
            <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" data-action="wrapped-delete" data-id="${esc(w.id)}" style="color:var(--danger);">Apagar</button>
          </div>
        </div>`).join('') : `<div class="admin-empty">Nenhuma edição criada ainda. Use o formulário acima ou clique em "Ver minha prévia agora".</div>`}
    </div>`;
}

// ──────────────────────────────────────────
// FEEDBACK
// ──────────────────────────────────────────

function renderFeedback() {
  const el = root.querySelector('#admin-section');
  const { status, category } = state.feedbackFilter;
  const newCount = state.feedback.filter(f => f.status === 'novo').length;
  const countEl = root.querySelector('#admin-new-count');
  if (countEl) countEl.textContent = status === 'todos' && newCount ? String(newCount) : '';

  el.innerHTML = `
    <div class="admin-toolbar">
      <label>Status
        <select class="doodle-input" data-action="feedback-filter" data-key="status">
          ${['todos', 'novo', 'lido', 'resolvido'].map(s => `<option value="${s}" ${s === status ? 'selected' : ''}>${s === 'todos' ? 'Todos' : STATUS_LABEL[s]}</option>`).join('')}
        </select>
      </label>
      <label>Tipo
        <select class="doodle-input" data-action="feedback-filter" data-key="category">
          ${['todas', ...Object.keys(CATEGORY_LABEL)].map(c => `<option value="${c}" ${c === category ? 'selected' : ''}>${c === 'todas' ? 'Todos' : CATEGORY_LABEL[c]}</option>`).join('')}
        </select>
      </label>
      <button type="button" class="doodle-btn doodle-btn-secondary doodle-btn-sm" data-action="reload">Atualizar</button>
    </div>
    ${state.feedback.length ? `<div class="admin-list">${state.feedback.map(feedbackCard).join('')}</div>`
      : `<div class="admin-empty">Nenhum feedback ${status !== 'todos' || category !== 'todas' ? 'com esses filtros' : 'ainda'}.</div>`}`;
}

function feedbackCard(f) {
  return `
    <article class="admin-card sketch" data-id="${f.id}" data-status="${f.status}">
      <header class="admin-card-head">
        <span class="admin-chip admin-chip-${f.category}">${CATEGORY_LABEL[f.category] || f.category}</span>
        <span class="admin-meta">${esc(f.user?.name || 'Usuário removido')} <span>${esc(f.user?.handle || '')}</span></span>
        <time class="admin-meta" datetime="${f.created_at}">${fmtDateTime(f.created_at)}</time>
      </header>
      <p class="admin-message">${esc(f.message)}</p>
      ${f.page ? `<div class="admin-meta">Enviado da tela: ${esc(f.page)}</div>` : ''}
      <div class="admin-card-actions">
        <label>Status
          <select class="doodle-input" data-action="feedback-status" data-id="${f.id}">
            ${Object.entries(STATUS_LABEL).map(([v, l]) => `<option value="${v}" ${v === f.status ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </label>
        <label class="admin-note">Nota interna
          <input class="doodle-input" data-note-for="${f.id}" maxlength="1000" value="${esc(f.admin_note || '')}" placeholder="Visível só para admins">
        </label>
        <button type="button" class="doodle-btn doodle-btn-secondary doodle-btn-sm" data-action="feedback-note" data-id="${f.id}">Salvar nota</button>
        <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm admin-danger" data-action="delete" data-kind="feedback" data-id="${f.id}">Excluir</button>
      </div>
    </article>`;
}

// ──────────────────────────────────────────
// DAILY LYRICS
// ──────────────────────────────────────────

function nextFreeDate() {
  const taken = new Set(state.lyrics.map(l => l.show_on));
  const d = new Date();
  for (let i = 0; i < 400; i++) {
    const iso = toISODate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + i));
    if (!taken.has(iso)) return iso;
  }
  return toISODate();
}

function renderLyrics() {
  const el = root.querySelector('#admin-section');
  const today = toISODate();
  const editing = state.editingLyric;
  const form = editing || { show_on: nextFreeDate(), excerpt: '', song: '', artist: '', note: '' };
  const upcoming = state.lyrics.filter(l => l.show_on >= today).sort((a, b) => a.show_on.localeCompare(b.show_on));
  const past = state.lyrics.filter(l => l.show_on < today);

  el.innerHTML = `
    <div class="admin-grid">
      <form class="admin-card sketch admin-form" data-form="lyric" novalidate>
        <h3>${editing ? 'Editar letra' : 'Agendar letra'}</h3>
        <p class="admin-help">Só um trecho curto (até ${MAX_EXCERPT_CHARS} caracteres e 4 linhas), sempre com música e artista. Dias sem letra agendada usam a rotação automática.</p>
        <input type="hidden" name="id" value="${esc(form.id || '')}">
        <label>Dia <input class="doodle-input" type="date" name="show_on" value="${esc(form.show_on)}" required></label>
        <label>Trecho <textarea class="doodle-input" name="excerpt" rows="4" maxlength="${MAX_EXCERPT_CHARS + 20}" required>${esc(form.excerpt)}</textarea></label>
        <div class="feedback-count" data-counter="excerpt">${form.excerpt.length} / ${MAX_EXCERPT_CHARS}</div>
        <div class="admin-row">
          <label>Música <input class="doodle-input" name="song" maxlength="120" value="${esc(form.song)}" required></label>
          <label>Artista <input class="doodle-input" name="artist" maxlength="120" value="${esc(form.artist)}" required></label>
        </div>
        <label>Comentário (opcional) <input class="doodle-input" name="note" maxlength="280" value="${esc(form.note || '')}" placeholder="Por que essa letra hoje?"></label>
        <div class="form-error" data-form-error hidden></div>
        <div class="admin-card-actions">
          ${editing ? `<button type="button" class="doodle-btn doodle-btn-ghost" data-action="lyric-cancel">Cancelar</button>` : ''}
          <button type="submit" class="doodle-btn doodle-btn-primary">${editing ? 'Salvar alterações' : 'Agendar'}</button>
        </div>
      </form>

      <div class="admin-col">
        <h3 class="admin-subtitle">Próximas (${upcoming.length})</h3>
        ${upcoming.length ? upcoming.map(lyricRow).join('') : `<div class="admin-empty">Nenhuma letra agendada.</div>`}
        ${past.length ? `<h3 class="admin-subtitle">Anteriores</h3>${past.slice(0, 30).map(lyricRow).join('')}` : ''}
      </div>
    </div>`;
}

function lyricRow(l) {
  const isToday = l.show_on === toISODate();
  const isSuggestion = l.source === 'suggestion';
  const authorLabel = l.author?.name
    ? `${l.author.name}${l.author.handle ? ` (${l.author.handle})` : ''}`
    : 'Usuário';
  return `
    <div class="admin-lyric ${isToday ? 'is-today' : ''}">
      <div class="admin-lyric-date">
        <span>${isToday ? 'Hoje' : esc(fmtDay(l.show_on))}</span>
        ${isSuggestion ? `<span class="admin-chip">Sugestão de ${esc(authorLabel)}</span>` : ''}
      </div>
      <blockquote>${esc(l.excerpt)}</blockquote>
      <div class="admin-meta">${esc(l.song)} · ${esc(l.artist)}</div>
      <div class="admin-card-actions">
        <button type="button" class="doodle-btn doodle-btn-secondary doodle-btn-sm" data-action="lyric-edit" data-id="${l.id}">Editar</button>
        <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm admin-danger" data-action="delete" data-kind="lyric" data-id="${l.id}">Excluir</button>
      </div>
    </div>`;
}

// ──────────────────────────────────────────
// USERS & ADMINS
// ──────────────────────────────────────────

function renderUsers() {
  const el = root.querySelector('#admin-section');
  const q = state.userQuery.trim().toLowerCase();
  const list = q
    ? state.profiles.filter(p =>
      (p.name || '').toLowerCase().includes(q) ||
      (p.handle || '').toLowerCase().includes(q) ||
      (p.email || '').toLowerCase().includes(q))
    : state.profiles;
  const needsSql018 = state.profiles.length > 0 && !('email' in state.profiles[0]);

  el.innerHTML = `
    <div class="admin-grid">
      <div class="admin-col">
        ${needsSql018 ? `<div class="admin-empty">Para ver o e-mail cadastrado e alterar senhas direto por aqui, rode <strong>supabase/018_admin_users_manage.sql</strong> no SQL Editor do Supabase.</div>` : ''}
        <div class="admin-toolbar">
          <label class="admin-grow">Buscar
            <input class="doodle-input" data-action="user-search" value="${esc(state.userQuery)}" placeholder="Nome, @usuário ou e-mail">
          </label>
          <span class="admin-meta">${list.length} de ${state.profiles.length}</span>
        </div>
        ${list.length ? list.map(userRow).join('') : `<div class="admin-empty">Nenhum usuário encontrado.</div>`}
      </div>

      <div class="admin-card sketch admin-form">
        <h3>Admins</h3>
        <p class="admin-help">Quem está nesta lista acessa este painel ao entrar com esse e-mail.</p>
        <ul class="admin-admins">
          ${state.admins.map(a => `
            <li><span>${esc(a.email)}</span>
              ${a.email === (auth.user?.email || '').toLowerCase() ? '<span class="admin-meta">você</span>'
      : `<button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm admin-danger" data-action="delete" data-kind="admin" data-id="${esc(a.email)}">Remover</button>`}
            </li>`).join('')}
        </ul>
        <form data-form="admin" class="admin-row" novalidate>
          <label class="admin-grow">E-mail <input class="doodle-input" type="email" name="email" placeholder="pessoa@exemplo.com" required></label>
          <button type="submit" class="doodle-btn doodle-btn-primary doodle-btn-sm">Adicionar</button>
        </form>
        <div class="form-error" data-form-error hidden></div>
      </div>
    </div>`;
}

function userRow(p) {
  const editing = state.editingUserId === p.id;
  if (editing) {
    return `
      <div class="admin-user editing">
        <form data-form="user" data-id="${p.id}" novalidate>
          <div class="admin-row">
            <label>Nome <input class="doodle-input" name="name" maxlength="60" value="${esc(p.name)}" required></label>
            <label>Usuário <input class="doodle-input" name="handle" maxlength="25" value="${esc(p.handle)}" required></label>
          </div>
          ${p.email ? `<div class="admin-meta" style="margin-top:8px;">E-mail cadastrado: <strong>${esc(p.email)}</strong></div>` : ''}
          <label style="margin-top:8px;">Bio
            <textarea class="doodle-input" name="bio" rows="3" maxlength="500" placeholder="Sem bio">${esc(p.bio || '')}</textarea>
          </label>
          <div class="form-error" data-form-error hidden></div>
          <div class="admin-card-actions">
            <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" data-action="user-cancel">Cancelar</button>
            <button type="submit" class="doodle-btn doodle-btn-primary doodle-btn-sm">Salvar perfil</button>
          </div>
        </form>
        <form class="admin-user-pass" data-form="user-password" data-id="${p.id}" novalidate>
          <div class="admin-row">
            <label class="admin-grow">Nova senha (mín. 8 caracteres)
              <input class="doodle-input" type="password" name="password" minlength="8" autocomplete="new-password" placeholder="Digite a nova senha" required>
            </label>
            <button type="submit" class="doodle-btn doodle-btn-secondary doodle-btn-sm">Definir senha</button>
          </div>
          <div class="form-error" data-form-error hidden></div>
          ${p.email ? `<div class="admin-card-actions" style="margin-top:8px;">
            <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm" data-action="user-reset-email" data-email="${esc(p.email)}">Enviar e-mail de redefinição</button>
          </div>` : ''}
        </form>
      </div>`;
  }
  return `
    <div class="admin-user ${p.banned ? 'is-banned' : ''}">
      <div class="admin-user-main">
        <b>${esc(p.name)}</b> <span class="admin-meta">${esc(p.handle)}</span>
        ${p.banned ? '<span class="admin-chip admin-chip-bug">Bloqueado</span>' : ''}
        ${p.email ? `<div class="admin-meta admin-user-email">${esc(p.email)}</div>` : ''}
        ${p.bio ? `<div class="admin-meta admin-user-bio">${esc(p.bio)}</div>` : ''}
        <div class="admin-meta">Desde ${new Date(p.created_at).toLocaleDateString('pt-BR')}</div>
      </div>
      <div class="admin-card-actions">
        <button type="button" class="doodle-btn doodle-btn-secondary doodle-btn-sm" data-action="user-edit" data-id="${p.id}">Editar</button>
        ${p.id === auth.user?.id ? '' : `
          <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm ${p.banned ? '' : 'admin-danger'}" data-action="user-ban" data-id="${p.id}" data-banned="${p.banned}">${p.banned ? 'Desbloquear' : 'Bloquear'}</button>
          <button type="button" class="doodle-btn doodle-btn-ghost doodle-btn-sm admin-danger" data-action="delete" data-kind="account" data-id="${p.id}">Excluir conta</button>
        `}
      </div>
    </div>`;
}

// ──────────────────────────────────────────
// EVENTS (delegated on the tab container)
// ──────────────────────────────────────────

function formError(form, msg) {
  const el = form.querySelector('[data-form-error]') || form.parentElement.querySelector('[data-form-error]');
  if (el) { el.textContent = msg || ''; el.hidden = !msg; }
}

async function withBusy(button, fn) {
  const label = button?.textContent;
  if (button) { button.disabled = true; button.textContent = 'Aguarde…'; }
  try { await fn(); }
  catch (err) { showToast(err.message || 'Não foi possível concluir.'); }
  finally { if (button?.isConnected) { button.disabled = false; button.textContent = label; } }
}

// Two-step delete: first click arms the button, second click (within 4 s) deletes
function armDelete(btn) {
  if (btn.dataset.armed === 'true') return true;
  btn.dataset.armed = 'true';
  const label = btn.textContent;
  btn.textContent = 'Confirmar?';
  setTimeout(() => { if (btn.isConnected) { btn.dataset.armed = 'false'; btn.textContent = label; } }, 4000);
  return false;
}

function bindEvents() {
  const tab = document.getElementById('tab-admin');

  tab.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn || btn.tagName === 'SELECT' || btn.tagName === 'INPUT') return;
    const { action, id } = btn.dataset;

    if (action === 'section') return loadSection(btn.dataset.section);
    if (action === 'reload') return loadSection(state.section);

    if (action === 'feedback-note') {
      const note = tab.querySelector(`[data-note-for="${id}"]`)?.value.trim() || null;
      return withBusy(btn, async () => {
        await sb.adminUpdateFeedback(id, { admin_note: note });
        const f = state.feedback.find(x => x.id === id); if (f) f.admin_note = note;
        showToast('Nota salva.');
      });
    }

    if (action === 'lyric-edit') {
      state.editingLyric = state.lyrics.find(l => l.id === id) || null;
      renderLyrics();
      tab.querySelector('[data-form="lyric"] textarea')?.focus();
      return;
    }
    if (action === 'lyric-cancel') { state.editingLyric = null; return renderLyrics(); }

    if (action === 'user-edit') { state.editingUserId = id; return renderUsers(); }
    if (action === 'user-cancel') { state.editingUserId = null; return renderUsers(); }
    if (action === 'user-reset-email') {
      const email = btn.dataset.email;
      if (!email) return;
      return withBusy(btn, async () => {
        await sb.sendPasswordReset(email);
        showToast(`Link de redefinição enviado para ${email}.`);
      });
    }
    if (action === 'user-ban') {
      const ban = btn.dataset.banned !== 'true';
      return withBusy(btn, async () => {
        await sb.adminUpdateProfile(id, { banned: ban });
        const p = state.profiles.find(x => x.id === id); if (p) p.banned = ban;
        if (ban) Storage.removeUserCache(id);
        pullNow().catch(() => refreshProfiles({ force: true }).catch(() => {}));
        renderUsers();
        showToast(ban ? 'Usuário bloqueado.' : 'Usuário desbloqueado.');
      });
    }

    if (action === 'delete') {
      if (!armDelete(btn)) return;
      const kind = btn.dataset.kind;
      return withBusy(btn, async () => {
        if (kind === 'feedback') {
          await sb.adminDeleteFeedback(id);
          state.feedback = state.feedback.filter(f => f.id !== id);
          renderFeedback();
        } else if (kind === 'lyric') {
          await sb.adminDeleteLyric(id);
          state.lyrics = state.lyrics.filter(l => l.id !== id);
          if (state.editingLyric?.id === id) state.editingLyric = null;
          clearLyricCache();
          refreshDailyLyricWidgets();
          renderLyrics();
        } else if (kind === 'admin') {
          await sb.adminRemoveAdmin(id);
          state.admins = state.admins.filter(a => a.email !== id);
          renderUsers();
        } else if (kind === 'account') {
          await sb.adminDeleteAccount(id);
          state.profiles = state.profiles.filter(p => p.id !== id);
          Storage.removeUserCache(id);
          pullNow().catch(() => refreshProfiles({ force: true }).catch(() => {}));
          renderUsers();
        }
        showToast('Excluído.');
      });
    }

    if (action === 'wrapped-preview-now') {
      openWrappedStories({
        id: defaultWrappedSlug(),
        title: defaultWrappedTitle(),
        subtitle: 'tudo o que você ouviu e viveu neste ano',
        period: 'year'
      });
      return;
    }
    if (action === 'wrapped-preview') {
      const w = state.wrapped.find(x => x.id === btn.dataset.id);
      if (w) openWrappedStories(w);
      return;
    }
    if (action === 'wrapped-edit') {
      state.editingWrapped = state.wrapped.find(x => x.id === btn.dataset.id) || null;
      renderWrappedAdmin();
      return;
    }
    if (action === 'wrapped-cancel') {
      state.editingWrapped = null;
      renderWrappedAdmin();
      return;
    }
    if (action === 'wrapped-toggle') {
      const id = btn.dataset.id;
      const nextActive = btn.dataset.active === '1';
      return withBusy(btn, async () => {
        await sb.adminSetWrappedActive(id, nextActive);
        state.wrapped = await sb.adminListWrappedEditions();
        renderWrappedAdmin();
        refreshWrappedBanner(true);
        showToast(nextActive ? 'Wrapped publicado no topo do site!' : 'Aviso desativado.');
      });
    }
    if (action === 'wrapped-delete') {
      const id = btn.dataset.id;
      const ok = await appConfirm({
        title: 'Apagar edição do Wrapped',
        message: `Apagar a edição "${id}" do Wrapped?`,
        confirmLabel: 'Apagar',
        danger: true
      });
      if (!ok) return;
      return withBusy(btn, async () => {
        await sb.adminDeleteWrappedEdition(id);
        state.wrapped = await sb.adminListWrappedEditions();
        renderWrappedAdmin();
        refreshWrappedBanner(true);
        showToast('Edição apagada.');
      });
    }
  });

  tab.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.dataset.action === 'feedback-filter') {
      state.feedbackFilter[el.dataset.key] = el.value;
      return loadSection('feedback');
    }
    if (el.dataset.action === 'feedback-status') {
      const id = el.dataset.id;
      try {
        await sb.adminUpdateFeedback(id, { status: el.value });
        const f = state.feedback.find(x => x.id === id); if (f) f.status = el.value;
        el.closest('.admin-card')?.setAttribute('data-status', el.value);
        showToast(`Marcado como ${STATUS_LABEL[el.value].toLowerCase()}.`);
      } catch (err) {
        showToast(err.message);
      }
    }
  });

  tab.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.action === 'user-search') {
      state.userQuery = el.value;
      const pos = el.selectionStart;
      renderUsers();
      const again = tab.querySelector('[data-action="user-search"]');
      again?.focus(); again?.setSelectionRange(pos, pos);
    }
    if (el.name === 'excerpt') {
      const counter = tab.querySelector('[data-counter="excerpt"]');
      if (counter) {
        counter.textContent = `${el.value.trim().length} / ${MAX_EXCERPT_CHARS}`;
        counter.dataset.over = String(el.value.trim().length > MAX_EXCERPT_CHARS);
      }
    }
  });

  tab.addEventListener('submit', async (e) => {
    const form = e.target.closest('form[data-form]');
    if (!form) return;
    e.preventDefault();
    formError(form, '');
    const data = Object.fromEntries(new FormData(form).entries());
    const submit = form.querySelector('[type="submit"]');

    if (form.dataset.form === 'lyric') {
      const excerpt = (data.excerpt || '').trim();
      const problem = !data.show_on ? 'Escolha o dia.'
        : validateExcerpt(excerpt)
        || (!data.song?.trim() ? 'Informe a música.' : '')
        || (!data.artist?.trim() ? 'Informe o artista.' : '');
      if (problem) return formError(form, problem);
      const clash = state.lyrics.find(l => l.show_on === data.show_on && l.id !== data.id);
      if (clash) return formError(form, `Já existe uma letra agendada para ${fmtDay(data.show_on)}. Edite a existente.`);
      return withBusy(submit, async () => {
        await sb.adminSaveLyric({ id: data.id || null, show_on: data.show_on, excerpt, song: data.song.trim(), artist: data.artist.trim(), note: data.note?.trim() });
        state.editingLyric = null;
        clearLyricCache();
        refreshDailyLyricWidgets();
        state.lyrics = await sb.adminListLyrics();
        renderLyrics();
        showToast('Letra salva.');
      });
    }

    if (form.dataset.form === 'user') {
      const name = (data.name || '').trim();
      const handle = '@' + (data.handle || '').trim().replace(/^@/, '').toLowerCase();
      const bio = (data.bio || '').trim().slice(0, 500);
      if (!name) return formError(form, 'Informe o nome.');
      if (!/^@[a-z0-9_.]{2,24}$/.test(handle)) return formError(form, 'Usuário: 2 a 24 letras minúsculas, números, "_" ou ".".');
      return withBusy(submit, async () => {
        await sb.adminUpdateProfile(form.dataset.id, { name, handle, bio: bio || null });
        const p = state.profiles.find(x => x.id === form.dataset.id); if (p) Object.assign(p, { name, handle, bio });
        Storage.updateUser(form.dataset.id, { name, handle, bio }, { silent: true });
        if (form.dataset.id === auth.user?.id) window._refreshSidebarUser?.();
        refreshProfiles({ force: true }).catch(() => {});
        state.editingUserId = null;
        renderUsers();
        showToast('Usuário atualizado.');
      });
    }

    if (form.dataset.form === 'user-password') {
      const password = data.password || '';
      if (password.length < 8) return formError(form, 'A senha precisa ter pelo menos 8 caracteres.');
      if (password.length > 72) return formError(form, 'A senha pode ter no máximo 72 caracteres.');
      return withBusy(submit, async () => {
        await sb.adminSetUserPassword(form.dataset.id, password);
        form.reset();
        showToast('Senha alterada.');
      });
    }

    if (form.dataset.form === 'wrapped') {
      const id = (data.id || '').trim();
      const title = (data.title || '').trim();
      if (!id) return formError(form, 'Informe o ID da edição.');
      if (!title) return formError(form, 'Informe o título da edição.');
      return withBusy(submit, async () => {
        state.wrappedError = '';
        await sb.adminSaveWrappedEdition({
          id,
          title,
          subtitle: (data.subtitle || '').trim(),
          period: data.period || 'year',
          is_active: data.is_active === '1'
        });
        state.editingWrapped = null;
        state.wrapped = await sb.adminListWrappedEditions();
        renderWrappedAdmin();
        refreshWrappedBanner(true);
        showToast('Edição do Wrapped salva!');
      });
    }

    if (form.dataset.form === 'admin') {
      const email = (data.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return formError(form, 'Digite um e-mail válido.');
      if (state.admins.some(a => a.email === email)) return formError(form, 'Esse e-mail já é admin.');
      return withBusy(submit, async () => {
        await sb.adminAddAdmin(email);
        state.admins = await sb.adminListAdmins();
        renderUsers();
        showToast('Admin adicionado.');
      });
    }
  });
}
