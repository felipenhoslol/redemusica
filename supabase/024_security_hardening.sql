-- 024_security_hardening.sql
-- Hardening defensivo:
-- 1. Remove policies diretas de UPDATE/DELETE em daily_lyrics (toda mutação de usuário passa pelas RPCs SECURITY DEFINER).
-- 2. Garante verificação public.can_post() em update_my_daily_lyric, delete_my_daily_lyric, dl_react_insert_own, media_update_own e record_songless_attempt.
-- 3. Restringe o formato de challenge_id e question_id em challenge_reviews.

drop policy if exists "daily_lyrics_update_own_suggestion" on public.daily_lyrics;
drop policy if exists "daily_lyrics_delete_own_suggestion" on public.daily_lyrics;

-- Reações na letra do dia: contas banidas não podem inserir
drop policy if exists "dl_react_insert_own" on public.daily_lyric_reactions;
create policy "dl_react_insert_own"
  on public.daily_lyric_reactions for insert
  to authenticated
  with check (user_id = auth.uid() and public.can_post());

-- Storage media: contas banidas não podem sobrescrever arquivos existentes
drop policy if exists "media_update_own" on storage.objects;
create policy "media_update_own"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text and public.can_post());

-- RPC: editar própria sugestão (bloqueia banidos)
create or replace function public.update_my_daily_lyric(
  p_id uuid,
  p_lyric text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.daily_lyrics%rowtype;
  v_clean text := trim(coalesce(p_lyric, ''));
begin
  if v_uid is null or not public.can_post() then
    raise exception 'Sem permissão para editar sugestões.';
  end if;
  if char_length(v_clean) < 1 or char_length(v_clean) > 600 then
    raise exception 'A letra precisa ter entre 1 e 600 caracteres.';
  end if;

  select * into v_row from public.daily_lyrics where id = p_id;
  if not found then
    raise exception 'Sugestão não encontrada.';
  end if;
  if v_row.created_by is distinct from v_uid or v_row.source <> 'suggestion' then
    raise exception 'Você só pode editar suas próprias sugestões.';
  end if;
  if v_row.show_on <= current_date then
    raise exception 'Esta letra já foi ao ar e não pode mais ser editada.';
  end if;

  update public.daily_lyrics
     set lyric = v_clean
   where id = p_id
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

-- RPC: deletar própria sugestão (bloqueia banidos)
create or replace function public.delete_my_daily_lyric(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.daily_lyrics%rowtype;
begin
  if v_uid is null or not public.can_post() then
    raise exception 'Sem permissão para remover sugestões.';
  end if;

  select * into v_row from public.daily_lyrics where id = p_id;
  if not found then
    raise exception 'Sugestão não encontrada.';
  end if;
  if v_row.created_by is distinct from v_uid or v_row.source <> 'suggestion' then
    raise exception 'Você só pode deletar suas próprias sugestões.';
  end if;
  if v_row.show_on <= current_date then
    raise exception 'Esta letra já foi ao ar e não pode mais ser removida.';
  end if;

  delete from public.daily_lyrics where id = p_id;
  return true;
end;
$$;

-- RPC: Songless attempts (bloqueia banidos)
create or replace function public.record_songless_attempt(
  p_track_key text,
  p_artist text,
  p_title text,
  p_solved boolean,
  p_time_ms integer,
  p_attempts integer
)
returns table (
  track_key text,
  plays integer,
  solves integer,
  avg_solve_ms integer,
  fast_solves integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := left(trim(coalesce(p_track_key, '')), 180);
  v_artist text := left(trim(coalesce(p_artist, '')), 120);
  v_title text := left(trim(coalesce(p_title, '')), 160);
  v_ms integer := greatest(0, least(coalesce(p_time_ms, 0), 30000));
  v_fast integer := case when p_solved and v_ms <= 1400 then 1 else 0 end;
begin
  if auth.uid() is null or not public.can_post() then
    raise exception 'Sem permissão para registrar tentativa.';
  end if;
  if v_key = '' then
    raise exception 'track_key obrigatório.';
  end if;

  insert into public.songless_track_stats as s (track_key, artist, title, plays, solves, total_solve_ms, fast_solves, updated_at)
  values (
    v_key, v_artist, v_title, 1,
    case when p_solved then 1 else 0 end,
    case when p_solved then v_ms else 0 end,
    v_fast, now()
  )
  on conflict (track_key) do update set
    artist = coalesce(nullif(excluded.artist, ''), s.artist),
    title = coalesce(nullif(excluded.title, ''), s.title),
    plays = s.plays + 1,
    solves = s.solves + (case when p_solved then 1 else 0 end),
    total_solve_ms = s.total_solve_ms + (case when p_solved then v_ms else 0 end),
    fast_solves = s.fast_solves + v_fast,
    updated_at = now();

  return query
  select s.track_key, s.plays, s.solves,
         case when s.solves > 0 then (s.total_solve_ms / s.solves)::integer else 0 end as avg_solve_ms,
         s.fast_solves
  from public.songless_track_stats s
  where s.track_key = v_key;
end;
$$;

-- Restringe caracteres em challenge_reviews (defesa em profundidade)
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'challenge_reviews_challenge_id_chars') then
    alter table public.challenge_reviews
      add constraint challenge_reviews_challenge_id_chars
      check (challenge_id ~ '^[A-Za-z0-9_-]{1,80}$') not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'challenge_reviews_question_id_chars') then
    alter table public.challenge_reviews
      add constraint challenge_reviews_question_id_chars
      check (question_id ~ '^[A-Za-z0-9_-]{1,40}$') not valid;
  end if;
end $$;
