-- ═══════════════════════════════════════════════════════════════════════════
-- 017 · Moderação de admin (excluir contas pelo site e apagar conversas)
-- Rode no SQL Editor do Supabase. Pode rodar de novo (idempotente).
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── 1. EXCLUIR CONTA DE USUÁRIO ────────────────────────────────────────────
create or replace function public.admin_delete_account(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Acesso negado.';
  end if;
  if target_user_id is null or target_user_id = auth.uid() then
    raise exception 'Não é possível excluir esta conta.';
  end if;
  delete from auth.users where id = target_user_id;
end;
$$;

revoke all on function public.admin_delete_account(uuid) from public, anon;
grant execute on function public.admin_delete_account(uuid) to authenticated;

-- ─── 2. LISTAR CONVERSAS (ADMIN) ────────────────────────────────────────────
create or replace function public.admin_list_conversations()
returns table (
  user_a uuid,
  user_a_name text,
  user_a_handle text,
  user_b uuid,
  user_b_name text,
  user_b_handle text,
  message_count bigint,
  last_at timestamptz,
  last_preview text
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
  with pairs as (
    select
      least(m.from_id, m.to_id) as ua,
      greatest(m.from_id, m.to_id) as ub,
      count(*) as cnt,
      max(m.created_at) as last_ts,
      (array_agg(coalesce(nullif(m.body->>'text', ''), '[mídia]') order by m.created_at desc))[1] as preview
    from public.messages m
    group by least(m.from_id, m.to_id), greatest(m.from_id, m.to_id)
  )
  select
    p.ua,
    coalesce(pa.name, 'Usuário removido'),
    coalesce(pa.handle, ''),
    p.ub,
    coalesce(pb.name, 'Usuário removido'),
    coalesce(pb.handle, ''),
    p.cnt,
    p.last_ts,
    left(p.preview, 120)
  from pairs p
  left join public.profiles pa on pa.id = p.ua
  left join public.profiles pb on pb.id = p.ub
  order by p.last_ts desc
  limit 200;
end;
$$;

revoke all on function public.admin_list_conversations() from public, anon;
grant execute on function public.admin_list_conversations() to authenticated;

-- ─── 3. APAGAR CONVERSA (ADMIN) ─────────────────────────────────────────────
create or replace function public.admin_delete_conversation(user_a uuid, user_b uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Acesso negado.';
  end if;
  delete from public.messages
  where (from_id = user_a and to_id = user_b)
     or (from_id = user_b and to_id = user_a);
end;
$$;

revoke all on function public.admin_delete_conversation(uuid, uuid) from public, anon;
grant execute on function public.admin_delete_conversation(uuid, uuid) to authenticated;
