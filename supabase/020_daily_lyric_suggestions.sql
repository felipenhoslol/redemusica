-- Sugestões de Letra do Dia por usuários:
-- - Adiciona coluna `source` ('curated' | 'suggestion') em `daily_lyrics`
-- - Cria RPC segura `suggest_daily_lyric` que aloca automaticamente hoje (se livre)
--   ou o próximo dia livre na fila, sem conflitar com letras já agendadas e
--   permitindo múltiplas sugestões por usuário.
--
-- Idempotente: pode ser rodada mais de uma vez sem erro.

alter table public.daily_lyrics
  add column if not exists source text not null default 'curated';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'daily_lyrics_source_check'
      and conrelid = 'public.daily_lyrics'::regclass
  ) then
    alter table public.daily_lyrics
      add constraint daily_lyrics_source_check
      check (source in ('curated', 'suggestion'));
  end if;
end $$;

create or replace function public.suggest_daily_lyric(
  p_excerpt text,
  p_song    text,
  p_artist  text,
  p_note    text default null,
  p_today   date default null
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
  v_song       text := trim(coalesce(p_song, ''));
  v_artist     text := trim(coalesce(p_artist, ''));
  v_note       text := nullif(trim(coalesce(p_note, '')), '');
  v_today      date := current_date;
  v_slot       date;
  v_line_count int;
begin
  if v_uid is null then
    raise exception 'Faça login para sugerir uma letra.';
  end if;

  if not public.can_post() then
    raise exception 'Sua conta não pode enviar sugestões no momento.';
  end if;

  -- Validação idêntica às constraints de daily_lyrics
  if char_length(v_excerpt) < 5 or char_length(v_excerpt) > 280 then
    raise exception 'O trecho precisa ter entre 5 e 280 caracteres.';
  end if;

  v_line_count := coalesce(array_length(string_to_array(v_excerpt, E'\n'), 1), 0);
  if v_line_count > 4 then
    raise exception 'Use no máximo 4 linhas.';
  end if;

  if char_length(v_song) < 1 or char_length(v_song) > 120 then
    raise exception 'Informe o nome da música (até 120 caracteres).';
  end if;

  if char_length(v_artist) < 1 or char_length(v_artist) > 120 then
    raise exception 'Informe o artista (até 120 caracteres).';
  end if;

  if v_note is not null and char_length(v_note) > 280 then
    raise exception 'O comentário pode ter no máximo 280 caracteres.';
  end if;

  -- Respeita a data local do usuário dentro de ±1 dia do UTC para evitar fraude de data
  if p_today is not null and p_today between (current_date - 1) and (current_date + 1) then
    v_today := p_today;
  end if;

  -- Evita colisão se duas pessoas enviarem exatamente no mesmo instante
  perform pg_advisory_xact_lock(741852963);

  select d::date
    into v_slot
    from generate_series(v_today, v_today + 730, interval '1 day') as d
   where not exists (
     select 1 from public.daily_lyrics dl where dl.show_on = d::date
   )
   order by d
   limit 1;

  if v_slot is null then
    raise exception 'A fila de sugestões está cheia no momento.';
  end if;

  return query
  insert into public.daily_lyrics (show_on, excerpt, song, artist, note, created_by, source)
  values (v_slot, v_excerpt, v_song, v_artist, v_note, v_uid, 'suggestion')
  returning
    daily_lyrics.id,
    daily_lyrics.show_on,
    daily_lyrics.excerpt,
    daily_lyrics.song,
    daily_lyrics.artist,
    daily_lyrics.note,
    daily_lyrics.source,
    daily_lyrics.created_by;
end;
$$;

revoke all on function public.suggest_daily_lyric(text, text, text, text, date) from public;
grant execute on function public.suggest_daily_lyric(text, text, text, text, date) to authenticated;
