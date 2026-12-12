-- Gerenciamento das próprias sugestões de Letra do Dia + Reações com emotes na Letra do Dia
-- Idempotente: pode ser rodada mais de uma vez sem erro.

-- 1) Políticas de atualização e exclusão para o próprio autor da sugestão
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'daily_lyrics' and policyname = 'daily_lyrics_update_own_suggestion'
  ) then
    create policy daily_lyrics_update_own_suggestion on public.daily_lyrics
      for update to authenticated
      using (created_by = auth.uid() and source = 'suggestion')
      with check (created_by = auth.uid() and source = 'suggestion');
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'daily_lyrics' and policyname = 'daily_lyrics_delete_own_suggestion'
  ) then
    create policy daily_lyrics_delete_own_suggestion on public.daily_lyrics
      for delete to authenticated
      using (created_by = auth.uid() and source = 'suggestion');
  end if;
end $$;

-- 2) RPCs seguras para editar e deletar a própria sugestão
create or replace function public.update_my_daily_lyric(
  p_id      uuid,
  p_excerpt text,
  p_note    text default null
)
returns table (
  id         uuid,
  show_on    date,
  excerpt    text,
  song       text,
  artist     text,
  note       text,
  source     text,
  created_by uuid
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_excerpt    text := trim(regexp_replace(coalesce(p_excerpt, ''), E'\r\n?', E'\n', 'g'));
  v_note       text := nullif(trim(coalesce(p_note, '')), '');
  v_line_count int;
begin
  if v_uid is null then
    raise exception 'Faça login para editar sua sugestão.';
  end if;

  if char_length(v_excerpt) < 5 or char_length(v_excerpt) > 280 then
    raise exception 'O trecho precisa ter entre 5 e 280 caracteres.';
  end if;

  v_line_count := coalesce(array_length(string_to_array(v_excerpt, E'\n'), 1), 0);
  if v_line_count > 4 then
    raise exception 'Use no máximo 4 linhas.';
  end if;

  if v_note is not null and char_length(v_note) > 280 then
    raise exception 'O comentário pode ter no máximo 280 caracteres.';
  end if;

  return query
  update public.daily_lyrics dl
     set excerpt = v_excerpt,
         note    = v_note
   where dl.id = p_id
     and dl.created_by = v_uid
     and dl.source = 'suggestion'
  returning
    dl.id, dl.show_on, dl.excerpt, dl.song, dl.artist, dl.note, dl.source, dl.created_by;

  if not found then
    raise exception 'Sugestão não encontrada ou sem permissão para editar.';
  end if;
end;
$$;

revoke all on function public.update_my_daily_lyric(uuid, text, text) from public;
grant execute on function public.update_my_daily_lyric(uuid, text, text) to authenticated;

create or replace function public.delete_my_daily_lyric(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Faça login para apagar sua sugestão.';
  end if;

  delete from public.daily_lyrics dl
   where dl.id = p_id
     and dl.created_by = v_uid
     and dl.source = 'suggestion';

  if not found then
    raise exception 'Sugestão não encontrada ou sem permissão para apagar.';
  end if;

  return true;
end;
$$;

revoke all on function public.delete_my_daily_lyric(uuid) from public;
grant execute on function public.delete_my_daily_lyric(uuid) to authenticated;

-- 3) Reações com emote na Letra do Dia (indexadas pela data show_on para funcionar também em dias de rotação)
create table if not exists public.daily_lyric_reactions (
  show_on    date not null,
  user_id    uuid not null references auth.users(id) on delete cascade,
  emoji      text not null check (emoji in ('💜', '🔥', '😭', '🤯', '🎧')),
  created_at timestamptz not null default now(),
  primary key (show_on, user_id, emoji)
);

create index if not exists idx_daily_lyric_reactions_show_on
  on public.daily_lyric_reactions (show_on);

alter table public.daily_lyric_reactions enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'daily_lyric_reactions' and policyname = 'dl_react_select_all'
  ) then
    create policy dl_react_select_all on public.daily_lyric_reactions
      for select to anon, authenticated
      using (true);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'daily_lyric_reactions' and policyname = 'dl_react_insert_own'
  ) then
    create policy dl_react_insert_own on public.daily_lyric_reactions
      for insert to authenticated
      with check (user_id = auth.uid());
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'daily_lyric_reactions' and policyname = 'dl_react_delete_own'
  ) then
    create policy dl_react_delete_own on public.daily_lyric_reactions
      for delete to authenticated
      using (user_id = auth.uid());
  end if;
end $$;
