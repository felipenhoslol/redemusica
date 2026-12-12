-- Wrapped Sem Nome: edições controladas pelo painel de Admin.
-- Quando uma edição tem `is_active = true`, o aviso de "Wrapped Sem Nome" aparece no topo do site para todos.
-- Idempotente: pode ser rodada mais de uma vez sem erro.

create table if not exists public.wrapped_editions (
  id           text primary key,
  title        text not null,
  subtitle     text not null default '',
  period       text not null default 'year' check (period in ('year', 'all', 'month', '30d')),
  is_active    boolean not null default false,
  published_at timestamptz,
  created_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now()
);

-- Atualiza constraint caso a tabela já tenha sido criada antes com ('month','30d','all')
alter table public.wrapped_editions drop constraint if exists wrapped_editions_period_check;
alter table public.wrapped_editions add constraint wrapped_editions_period_check check (period in ('year', 'all', 'month', '30d'));
alter table public.wrapped_editions alter column period set default 'year';

alter table public.wrapped_editions enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'wrapped_editions' and policyname = 'wrapped_select_all'
  ) then
    create policy wrapped_select_all on public.wrapped_editions
      for select to anon, authenticated
      using (true);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'wrapped_editions' and policyname = 'wrapped_admin_insert'
  ) then
    create policy wrapped_admin_insert on public.wrapped_editions
      for insert to authenticated
      with check (public.is_admin());
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'wrapped_editions' and policyname = 'wrapped_admin_update'
  ) then
    create policy wrapped_admin_update on public.wrapped_editions
      for update to authenticated
      using (public.is_admin())
      with check (public.is_admin());
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'wrapped_editions' and policyname = 'wrapped_admin_delete'
  ) then
    create policy wrapped_admin_delete on public.wrapped_editions
      for delete to authenticated
      using (public.is_admin());
  end if;
end $$;
