-- ═══════════════════════════════════════════════════════════════════════════
-- 017 · Moderação de admin (excluir contas pelo site)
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
