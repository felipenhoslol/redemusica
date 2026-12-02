# rede de música sem nome 🎵🐱

Monorepo com dois projetos front-end: a **rede social** e o **ranking de discografias/álbuns**. Ambos são sites estáticos (HTML + CSS + JS ES Modules), hospedados no Vercel, sem build obrigatório para desenvolvimento — basta abrir no navegador.

---

## Índice

- [Visão geral](#visão-geral)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Projetos](#projetos)
  - [redemusica — rede social](#redemusica--rede-social)
  - [redemusica-ranking — ranking de discografias](#redemusica-ranking--ranking-de-discografias)
- [Backend: Supabase](#backend-supabase)
- [APIs externas](#apis-externas)
- [Rodando localmente](#rodando-localmente)
- [Deploy](#deploy)
- [Guia para IAs modificarem o site](#guia-para-ias-modificarem-o-site)

---

## Visão geral

| Projeto | URL produção | Pasta |
|---|---|---|
| Rede social | https://redemusicasemnome.vercel.app | `redemusica/` |
| Ranking | (mesmo projeto Vercel) | `redemusica-ranking/` |

- **Stack:** HTML5, CSS custom properties, JavaScript ES Modules (sem framework, sem bundler obrigatório).
- **Backend:** Supabase (PostgreSQL + Auth + Storage + Realtime).
- **Hospedagem:** Vercel (produção) e GitHub Pages (mirror do `redemusica/`).
- **Fonte:** M PLUS Rounded 1c (Google Fonts) — uma família para tudo; hierarquia pelo peso.
- **Tema:** dark/light + 6 cores de destaque (roxo padrão), salvo em `localStorage` como `rmsn_display_v1`.

---

## Estrutura do repositório

```
redesemnome/
├── redemusica/                  # Rede social principal
│   ├── index.html               # SPA de entrada única
│   ├── 404.html                 # Redireciona para index.html
│   ├── faq.html                 # Página de FAQ estática
│   ├── assets/                  # favicon.svg, og-image.png, ícones
│   ├── css/                     # Folhas de estilo modularizadas
│   ├── js/                      # Módulos ES (app.js é o ponto de entrada)
│   ├── supabase/                # Migrações SQL em ordem numérica
│   ├── tools/                   # Scripts de build, testes e auditoria
│   ├── CLAUDE.md                # Regras de UI/UX para IAs (leia antes de modificar)
│   └── .github/workflows/       # CI/CD → GitHub Pages
│
└── redemusica-ranking/          # App de ranking de discografias
    ├── index.html
    ├── privacidade.html
    ├── termos.html
    ├── css/
    ├── js/                      # Módulos independentes; ranking.js é puro (sem imports de app)
    ├── supabase/                # Migrações SQL do ranking (001–014)
    └── tools/                   # Testes (ranking.test.mjs, search.test.mjs, etc.)
```

---

## Projetos

### `redemusica/` — rede social

**URL:** https://redemusicasemnome.vercel.app

#### Arquitetura

- **SPA de arquivo único:** `index.html` define o shell. Toda a UI é renderizada por `js/app.js` que importa os módulos da pasta `js/`.
- **Roteamento via tabs:** `window.switchTab(name)` troca o painel visível (`feed`, `search`, `playlists`, `desafios`, `comparar`, `profile`, `chat`, `admin`).
- **Perfis via URL:** `/@handle` → Vercel reescreve para `index.html` via `vercel.json`.
- **Auth gate:** `js/auth.js` → `initAuth()` → se não autenticado, exibe `js/authScreen.js`.

#### Módulos JS principais

| Arquivo | Responsabilidade |
|---|---|
| `app.js` | Orquestrador: boot, tabs, eventos globais, sidebar |
| `auth.js` | Sessão Supabase, login/cadastro/logout |
| `storage.js` | LocalStorage (posts, follows, playlists, notificações) + integração Supabase |
| `sync.js` | Pull periódico do Supabase; realtime de mensagens |
| `feed.js` | Feed social, criador de posts, trending |
| `profile.js` | Perfil de usuário, edição, seguidores |
| `chat.js` | DM flutuante + aba de chat expandida |
| `playlists.js` | Playlists do usuário |
| `search.js` | Busca de músicas (iTunes API) e de pessoas |
| `api.js` | Wrapper das APIs externas (iTunes, Deezer, Giphy) |
| `lastfm.js` | Integração Last.fm (top artistas/músicas) |
| `ui.js` | Modais, toasts, player bar, notificações |
| `motion.js` | Animações CSS/JS (flip, popIcon, rollNumber) |
| `config.js` | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `LASTFM_API_KEY` |
| `admin.js` | Painel admin (feedback, usuários, letras diárias) |
| `badges.js` | Badge de admin/verificado |
| `dom.js` | Helpers de sanitização HTML (`esc`, `safeUrl`, `jsArg`) |

#### CSS — ordem e responsabilidade

```
main.css        → reset, layout base (sidebar + main)
tokens.css      → variáveis de cor, tipo, forma
feed.css        → cards do feed
profile.css     → página de perfil
chat.css        → DM flutuante e aba de chat
components.css  → botões, inputs, modais genéricos
playlists.css   → aba de playlists
social.css      → layout de rede social (temas, feeds)
search.css      → busca de músicas e pessoas
auth.css        → tela de login/cadastro
admin.css       → painel de administração
photo-editor.css→ editor de foto de perfil/banner
mobile.css      → adaptações para telas pequenas
motion.css      → animações e transições
brand.css       → elementos da identidade visual (gatinho)
polish.css      → ajustes finos de UX
```

> **Ordem importa:** os arquivos CSS são carregados nessa sequência em `index.html`. `social.css` e os seguintes prevalecem sobre os anteriores.

#### Dados e estado

- **LocalStorage:** posts, follows, playlists, desafios, configurações de exibição. Chaves com sufixo `_v5` (versão atual).
- **Supabase:** autenticação, perfis, notificações, mensagens de DM, feedback, letras diárias, rankings.
- **Caches grandes** (posts e mensagens) ficam em memória (`memStore`) para não esgotar os ~5 MB do localStorage.

---

### `redemusica-ranking/` — ranking de discografias

**Funcionalidade:** o usuário pesquisa um artista ou álbum e arrasta os itens para prateleiras de 1–5 estrelas. O ranking pode ser compartilhado.

#### Módulos JS principais

| Arquivo | Responsabilidade |
|---|---|
| `ranking.js` | Lógica pura: `newRanking`, `placeItem`, `topThree`, `rankingSnapshot`. **Sem imports de app** — testável em Node. |
| `rankingUI.js` | Renderização do drag-and-drop, prateleiras de estrelas |
| `storage.js` | Persistência local e sync com Supabase |
| `supabase.js` | Client Supabase, auth, operações CRUD no ranking |
| `config.js` | Mesmo padrão do `redemusica/` |
| `search.js` | Busca de artistas/álbuns via iTunes |
| `ui.js` | Toasts, modais, loading states |
| `share.js` | Geração de link de compartilhamento |
| `sync.js` | Sync do ranking com o servidor |
| `tabs.js` | Troca entre abas do app |

#### Tipos principais (`ranking.js`)

```js
// Item — uma entrada numa prateleira
{ id, kind: 'album'|'ep'|'single'|'track', title, artwork, year, stars: 0–5 }

// Ranking — o conjunto completo de um usuário para um artista ou álbum
{ id, ownerId, mode: 'discografia'|'album', subject: {id,name,artwork}, items[], shared, updatedAt }

// Snapshot — resumo para listagem
{ id, ownerId, mode, subject, top: Item[3], rated, total }
```

---

## Backend: Supabase

### Configuração

Ambos os projetos usam **o mesmo projeto Supabase**:

```
URL:  https://gdojwfpujfhpjhtgjkmi.supabase.co
Chave anon (pública): veja js/config.js
```

> A `anon key` é segura para o front-end; os dados são protegidos pelas políticas RLS. **Nunca** coloque a `service_role key` no código.

### Migrações SQL — ordem de aplicação

Rode no **SQL Editor** do painel Supabase, nesta ordem:

| Arquivo | O que cria/altera |
|---|---|
| `001_auth_feedback_admin.sql` | Tabela `profiles`, trigger `handle_new_user`, tabela `feedback`, tabela `app_admins`, funções `is_admin`, `can_post` |
| `002_posts.sql` | Tabela `posts` |
| `003_profiles_media.sql` | Colunas de mídia no perfil (avatar, banner, showcase) |
| `004_polls.sql` | Enquetes em posts |
| `005_comment_likes.sql` | Curtidas em comentários |
| `006_presence.sql` | Presença online (realtime) |
| `007_messages.sql` | DMs |
| `008_email_verified.sql` | Coluna `email_verified_at` em `profiles` |
| `009_performance.sql` | Índices de performance |
| `010_admin_badge.sql` | Coluna de badge de admin |
| `011_chat_read.sql` | Marcação de mensagens lidas |
| `012_comment_delete.sql` | Função de exclusão de comentários |
| `013_security.sql` | Hardening de RLS (função `handle_available`, restrições extras) |
| `014_rankings.sql` | Tabela `star_rankings` (discografia/álbum) com RLS |
| `015_push.sql` | Tokens de push para o app mobile |
| `016_challenge_reviews.sql` | Tabela `challenge_reviews` (avaliações de músicas nos desafios) |
| `017_admin_moderation.sql` | Função `admin_delete_account` para exclusão de contas |
| `018_admin_users_manage.sql` | Listagem de e-mail/bio e definição de senha pelo admin (`admin_list_users`, `admin_set_user_password`), removendo visualização de conversas |

> Todas as migrações são **idempotentes** (`CREATE TABLE IF NOT EXISTS`, `CREATE OR REPLACE`, etc.) — podem ser rerodadas sem problema.

### Tabelas principais

| Tabela | Descrição |
|---|---|
| `profiles` | Perfis de usuário (vinculado ao Supabase Auth) |
| `posts` | Posts do feed |
| `feedback` | Feedbacks enviados pelos usuários |
| `app_admins` | E-mails com permissão de admin |
| `daily_lyrics` | Letra do dia (gerenciada pelo admin) |
| `messages` | Mensagens diretas (DM) |
| `follows` | Relação de seguidores |
| `rankings` | Rankings de discografia/álbum |

### RLS — resumo das políticas

- **Perfis:** leitura pública para autenticados; escrita só pelo dono.
- **Posts:** leitura por seguidores ou se público; escrita pelo dono se não banido (`can_post()`).
- **Rankings:** leitura pelo dono, por quem o segue, ou para todos se `shared = true`. Compartilhamento é **irreversível** (apagar o ranking para "fechar").
- **Admin:** verificado pela função `is_admin()` que consulta `app_admins`.

---

## APIs externas

| API | Uso | Como configurar |
|---|---|---|
| **Supabase** | Auth, banco, storage | `js/config.js` → `SUPABASE_URL` e `SUPABASE_ANON_KEY` |
| **iTunes Search** | Busca de músicas e artistas | Pública, sem chave |
| **Last.fm** | Top artistas/músicas do usuário | `js/config.js` → `LASTFM_API_KEY` (criar em last.fm/api) |
| **Deezer** | Dados alternativos de música | Pública, via CORS proxy |
| **lrclib.net** | Letras de músicas (sync) | Pública, sem chave |
| **Giphy** | GIFs nos comentários e DM | Chave embutida no código (plano gratuito) |
| **Microlink** | Preview de links | Pública |

> Se adicionar um novo serviço que faz `fetch`, adicione o domínio na diretiva `connect-src` do CSP em `index.html`.

---

## Rodando localmente

**Sem build:** sirva os arquivos estáticos com qualquer servidor HTTP. Exemplo rápido:

```bash
# Python (qualquer versão moderna)
cd redesemnome/redemusica
python -m http.server 8080
# Abra: http://localhost:8080

# Node (npx)
npx serve .
```

> O Supabase Auth usa `localStorage` e requer `https://` ou `http://localhost`. Em `localhost` tudo funciona normalmente.

**Testes (Node.js 22+):**

```bash
cd redemusica
node --test tools/security.test.mjs tools/search.test.mjs

cd ../redemusica-ranking
node --test tools/ranking.test.mjs tools/search.test.mjs tools/ui.test.mjs tools/security.test.mjs
```

**Build para GitHub Pages** (feito automaticamente pelo CI):

```bash
mkdir _site
cp -r index.html 404.html assets css js _site/
node tools/optimize-build.mjs _site
node tools/stamp-version.mjs _site <git-hash>
```

---

## Deploy

### Vercel (produção)

- Conecte os projetos `redemusica/` e `redemusica-ranking/` separadamente no Vercel.
- Sem variáveis de ambiente necessárias — tudo em `js/config.js`.
- O `vercel.json` já configura:
  - Rewrite `/@:handle → index.html` (URLs de perfil).
  - Headers de segurança (`X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`).

### GitHub Pages (mirror do `redemusica/`)

- O workflow `.github/workflows/pages.yml` dispara a cada push na `main`.
- Roda os testes de segurança/busca antes de publicar (se falhar, não publica).
- Aplica otimizações de build e carimba URLs com o hash do commit (cache busting).
- Visitantes que chegam pelo domínio `felipenhoslol.github.io` são redirecionados para o Vercel automaticamente.

---

## Guia para IAs modificarem o site

> Leia esta seção antes de qualquer alteração de código.

### Regras de UI/UX (do `CLAUDE.md`)

1. **Sem polish artificial:** proibido gradientes exagerados, border-radius de pílula, sombras difusas pesadas ou efeitos neon/roxo clichê.
2. **Micro-interações primeiro:** toda ação (curtir, play, adicionar à playlist) precisa de feedback tátil via CSS transitions ou animações JS em `motion.js`.
3. **Animações com física:** prefira spring animations (`stiffness`, `damping`, `mass`) em vez de easing linear.
4. **Estabilidade de layout:** nunca mova elementos adjacentes bruscamente durante carregamentos. Use as helpers `flip()`, `swapContent()` de `motion.js`.
5. **Tipografia e ritmo:** hierarquia clara; destaque para capa de álbum e controle de reprodução.

### Onde fazer cada tipo de mudança

| Necessidade | Onde mexer |
|---|---|
| Nova cor ou variável de estilo | `css/tokens.css` |
| Novo componente global (botão, modal, toast) | `css/components.css` + `js/ui.js` |
| Nova aba no app | `index.html` (adicionar `div#tab-X`) + `js/app.js` (registrar na lista de tabs e adicionar item na sidebar) |
| Nova tabela no banco | Criar `supabase/015_<descricao>.sql` e rodar no Supabase |
| Nova API externa | Adicionar domain no CSP de `index.html` + implementar módulo em `js/` |
| Mudança de layout mobile | `css/mobile.css` |
| Animação nova | `css/motion.css` e/ou `js/motion.js` |
| Lógica de ranking sem UI | `js/ranking.js` (mantém sem imports de app para ser testável) |
| Novo campo no perfil | Migração SQL + `js/storage.js` + `js/profile.js` |

### Convenções de código

- **ES Modules:** todos os arquivos JS usam `import`/`export`. Não use `require`.
- **Sem build obrigatório:** não adicione bundlers (Webpack, Vite, etc.) sem decisão explícita.
- **Sanitização:** sempre use `esc()` de `dom.js` ao inserir texto do usuário no HTML. Use `safeUrl()` para URLs e `jsArg()` para valores em atributos `onclick`.
- **CSP:** qualquer `fetch` para domínio externo novo precisa ser listado no `connect-src` do CSP em `index.html`.
- **LocalStorage:** use as chaves com sufixo `_v5` definidas em `STORAGE_KEYS` de `storage.js`. Não crie chaves novas sem adicionar a constante lá.
- **Supabase RLS:** toda nova tabela precisa de políticas RLS. Modele a partir das existentes em `001_auth_feedback_admin.sql`.
- **Migrações idempotentes:** use `CREATE TABLE IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP POLICY IF EXISTS` antes de `CREATE POLICY`.

### Fluxo de autenticação

```
DOMContentLoaded
  └── initStorage()
  └── initDisplay()   ← aplica tema/cor de destaque
  └── initAuth()
        ├── signed-in → startApp()
        ├── local     → startApp()
        ├── recovery  → showAuthScreen('recovery', startApp)
        └── login     → showAuthScreen('login', startApp)
```

Após `startApp()`:
- Sidebar é renderizada com as tabs disponíveis (admin só se `checkIsAdmin()` retornar `true`).
- `startSync()` inicia o pull periódico do Supabase.
- `switchTab('feed')` carrega o feed inicial.

### Testando suas mudanças

```bash
# Testes de segurança (XSS) e busca — rodam em <1s
node --test tools/security.test.mjs tools/search.test.mjs

# Testes do ranking (lógica pura, sem navegador)
node --test tools/ranking.test.mjs

# Auditoria de UI (verifica classes CSS usadas)
node tools/ui-audit.mjs
```

### Variáveis CSS mais usadas

| Variável | Uso |
|---|---|
| `--bg` | Fundo da página |
| `--surface` | Caixas, campos, sidebars |
| `--hover` | Estado de hover de linhas/itens |
| `--line` | Divisórias e bordas |
| `--text` | Texto principal |
| `--text-2` | Texto secundário/muted |
| `--accent` | Cor de destaque (botões primários, links) |
| `--accent-soft` | Fundo suave de destaque (badges, pills) |
| `--danger` | Vermelho de erro/exclusão |
| `--success` | Verde de sucesso |
| `--star` | Amarelo de estrela/rating |
| `--scrim` | Fundo translúcido (player, header fixo) |
| `--shadow` | Sombra de cards flutuantes |
| `--f-ui` | Fonte principal (M PLUS Rounded 1c) |
| `--fs-detail` | 13px — timestamps, @handles, contagens |
| `--fs-text` | 15px — posts, comentários, bio |
| `--fs-name` | 16px — nomes, títulos de item |
| `--fs-title` | 22px — nome no perfil, título de página |

### Acesso admin

Para promover um e-mail a admin:

```sql
-- No SQL Editor do Supabase:
INSERT INTO public.app_admins (email) VALUES ('seu@email.com');
```

O painel admin aparece automaticamente na sidebar após o próximo login.

---

*Projeto por Felipe — rede social de música feita com carinho 🐱🎵*
