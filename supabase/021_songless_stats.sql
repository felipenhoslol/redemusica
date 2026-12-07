-- Estatísticas por música do Songless (0,1s) para adaptação justa de pontos:
-- Se várias pessoas jogam uma música e a maioria não consegue identificar até 1s,
-- o jogo aumenta automaticamente o tempo sem perda de pontos para aquela faixa.
--
-- Idempotente: pode ser rodada mais de uma vez sem erro.

create table if not exists public.songless_track_stats (
  track_key   text primary key check (char_length(track_key) between 2 and 240),
  song        text not null check (char_length(song) between 1 and 140),
  artist      text not null check (char_length(artist) between 1 and 140),
  plays       int  not null default 0 check (plays >= 0),
  solves      int  not null default 0 check (solves >= 0),
  fails       int  not null default 0 check (fails >= 0),
  step_0      int  not null default 0 check (step_0 >= 0), -- 0.1s
  step_1      int  not null default 0 check (step_1 >= 0), -- 1s
  step_2      int  not null default 0 check (step_2 >= 0), -- 2s
  step_3      int  not null default 0 check (step_3 >= 0), -- 4s
  step_4      int  not null default 0 check (step_4 >= 0), -- 8s
  step_5      int  not null default 0 check (step_5 >= 0), -- 15s
  updated_at  timestamptz not null default now()
);

alter table public.songless_track_stats enable row level security;

drop policy if exists "songless_stats_select" on public.songless_track_stats;
create policy "songless_stats_select"
  on public.songless_track_stats for select using (true);

create or replace function public.record_songless_attempt(
  p_track_key  text,
  p_song       text,
  p_artist     text,
  p_solved     boolean,
  p_step_index int default -1
)
returns table (
  track_key text,
  plays     int,
  solves    int,
  fails     int,
  step_0    int,
  step_1    int,
  step_2    int,
  step_3    int,
  step_4    int,
  step_5    int
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key    text := lower(trim(coalesce(p_track_key, '')));
  v_song   text := left(trim(coalesce(p_song, '')), 140);
  v_artist text := left(trim(coalesce(p_artist, '')), 140);
  v_step   int  := case when p_solved and p_step_index between 0 and 5 then p_step_index else -1 end;
begin
  if auth.uid() is null then
    raise exception 'Autenticação necessária.';
  end if;

  if char_length(v_key) < 2 or char_length(v_key) > 240 then
    raise exception 'track_key inválido.';
  end if;

  if char_length(v_song) < 1 or char_length(v_artist) < 1 then
    raise exception 'Música e artista são obrigatórios.';
  end if;

  return query
  insert into public.songless_track_stats as s (
    track_key, song, artist, plays, solves, fails,
    step_0, step_1, step_2, step_3, step_4, step_5, updated_at
  )
  values (
    v_key, v_song, v_artist, 1,
    case when p_solved then 1 else 0 end,
    case when p_solved then 0 else 1 end,
    case when v_step = 0 then 1 else 0 end,
    case when v_step = 1 then 1 else 0 end,
    case when v_step = 2 then 1 else 0 end,
    case when v_step = 3 then 1 else 0 end,
    case when v_step = 4 then 1 else 0 end,
    case when v_step = 5 then 1 else 0 end,
    now()
  )
  on conflict (track_key) do update set
    plays      = s.plays + 1,
    solves     = s.solves + (case when p_solved then 1 else 0 end),
    fails      = s.fails  + (case when p_solved then 0 else 1 end),
    step_0     = s.step_0 + (case when v_step = 0 then 1 else 0 end),
    step_1     = s.step_1 + (case when v_step = 1 then 1 else 0 end),
    step_2     = s.step_2 + (case when v_step = 2 then 1 else 0 end),
    step_3     = s.step_3 + (case when v_step = 3 then 1 else 0 end),
    step_4     = s.step_4 + (case when v_step = 4 then 1 else 0 end),
    step_5     = s.step_5 + (case when v_step = 5 then 1 else 0 end),
    updated_at = now()
  returning
    s.track_key, s.plays, s.solves, s.fails,
    s.step_0, s.step_1, s.step_2, s.step_3, s.step_4, s.step_5;
end;
$$;

revoke all on function public.record_songless_attempt(text, text, text, boolean, int) from public;
grant execute on function public.record_songless_attempt(text, text, text, boolean, int) to authenticated;
