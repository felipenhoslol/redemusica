-- ═══════════════════════════════════════════════════════════════════════════
-- 018 · Gerenciamento de usuários no admin (e-mail, bio, senha) e remoção de conversas
-- Rode no SQL Editor do Supabase. Pode rodar de novo (idempotente).
-- ═══════════════════════════════════════════════════════════════════════════

-- Remove as funções de ver/apagar conversas do painel de admin
drop function if exists public.admin_list_conversations();
drop function if exists public.admin_delete_conversation(uuid, uuid);

-- Necessário para gerar hash bcrypt compatível com o Supabase Auth
create extension if not exists pgcrypto with schema extensions;

-- ─── 1. LISTAR USUÁRIOS COM E-MAIL E BIO (ADMIN) ──────────────────────────
create or replace function public.admin_list_users()
returns table (
  id uuid,
  name text,
  handle text,
  bio text,
  email text,
  banned boolean,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Acesso negado.';
  end if;
  return query
  select
    p.id,
    p.name,
    p.handle,
    p.bio,
    u.email::text,
    p.banned,
    p.created_at
  from public.profiles p
  left join auth.users u on u.id = p.id
  order by p.created_at desc
  limit 500;
end;
$$;

revoke all on function public.admin_list_users() from public, anon;
grant execute on function public.admin_list_users() to authenticated;

-- ─── 2. DEFINIR NOVA SENHA DE USUÁRIO (ADMIN) ────────────────────────────────
create or replace function public.admin_set_user_password(target_user_id uuid, new_password text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Acesso negado.';
  end if;
  if target_user_id is null then
    raise exception 'Usuário inválido.';
  end if;
  if new_password is null or char_length(new_password) < 8 then
    raise exception 'A senha precisa ter pelo menos 8 caracteres.';
  end if;
  if char_length(new_password) > 72 then
    raise exception 'A senha pode ter no máximo 72 caracteres.';
  end if;
  update auth.users
     set encrypted_password = extensions.crypt(new_password, extensions.gen_salt('bf', 10)),
         updated_at = now()
   where id = target_user_id;
  if not found then
    raise exception 'Usuário não encontrado.';
  end if;
end;
$$;

revoke all on function public.admin_set_user_password(uuid, text) from public, anon;
grant execute on function public.admin_set_user_password(uuid, text) to authenticated;
