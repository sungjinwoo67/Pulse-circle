-- ============================================================================
-- Aura Circle — Supabase Schema
-- ----------------------------------------------------------------------------
-- Rules enforced:
--   • No duplicate players (UNIQUE on players.name)
--   • Scores are append-only and only inserted on game over
--   • Players are linked by name (resolved to player_id on insert)
-- ============================================================================

-- ── Extensions ──────────────────────────────────────────────────────────────
create extension if not exists "pgcrypto";

-- ============================================================================
-- 1. players
-- ----------------------------------------------------------------------------
-- One row per unique anonymous handle (e.g. "NeonAura#4721").
-- Created on first score submission; never duplicated.
-- ============================================================================
create table if not exists public.players (
    id              uuid          primary key default gen_random_uuid(),
    name            text          not null unique,
    created_at      timestamptz   not null default now(),
    last_seen_at    timestamptz   not null default now(),

    -- Lifetime aggregates (updated by trigger when a score is inserted)
    best_score      integer       not null default 0,
    total_games     integer       not null default 0,
    highest_level   integer       not null default 1,

    constraint players_name_format
        check (name ~ '^[A-Za-z0-9#-]{1,20}$')
);

create index if not exists players_best_score_idx
    on public.players (best_score desc);

-- ============================================================================
-- 2. scores
-- ----------------------------------------------------------------------------
-- Append-only log. One row per completed game (inserted on game over only).
-- ============================================================================
create table if not exists public.scores (
    id              bigserial     primary key,
    player_id       uuid          not null references public.players(id) on delete cascade,
    score           integer       not null,
    level           integer       not null default 1,
    streak          integer       not null default 0,
    created_at      timestamptz   not null default now(),

    constraint scores_score_range  check (score  between 0 and 1000000),
    constraint scores_level_range  check (level  between 1 and 999),
    constraint scores_streak_range check (streak between 0 and 100000)
);

create index if not exists scores_player_id_idx  on public.scores (player_id);
create index if not exists scores_score_desc_idx on public.scores (score desc);
create index if not exists scores_created_at_idx on public.scores (created_at desc);

-- ── Trigger: update player aggregates whenever a score is inserted ──────────
create or replace function public.update_player_aggregates()
returns trigger
language plpgsql
as $$
begin
    update public.players
       set total_games   = total_games + 1,
           best_score    = greatest(best_score, new.score),
           highest_level = greatest(highest_level, new.level),
           last_seen_at  = now()
     where id = new.player_id;
    return new;
end;
$$;

drop trigger if exists scores_update_player_aggregates on public.scores;
create trigger scores_update_player_aggregates
    after insert on public.scores
    for each row execute function public.update_player_aggregates();

-- ============================================================================
-- 3. daily_missions  (optional)
-- ----------------------------------------------------------------------------
-- Catalogue of available daily challenges + per-player completion log.
-- ============================================================================
create table if not exists public.daily_missions (
    id              uuid          primary key default gen_random_uuid(),
    code            text          not null unique,             -- e.g. "STREAK_10"
    title           text          not null,                    -- "Land a 10-hit streak"
    description     text          not null,
    target_value    integer       not null,                    -- 10
    metric          text          not null,                    -- "streak" | "score" | "hits" | "games"
    xp_reward       integer       not null default 100,
    active          boolean       not null default true,
    created_at      timestamptz   not null default now(),

    constraint daily_missions_metric_valid
        check (metric in ('streak', 'score', 'hits', 'games', 'awakened'))
);

create table if not exists public.player_missions (
    id              bigserial     primary key,
    player_id       uuid          not null references public.players(id)        on delete cascade,
    mission_id      uuid          not null references public.daily_missions(id) on delete cascade,
    mission_date    date          not null default current_date,
    progress        integer       not null default 0,
    completed       boolean       not null default false,
    completed_at    timestamptz,

    -- A player can only have one progress row per mission per day
    unique (player_id, mission_id, mission_date)
);

create index if not exists player_missions_player_idx
    on public.player_missions (player_id, mission_date desc);

-- ============================================================================
-- 4. cosmetics  (optional)
-- ----------------------------------------------------------------------------
-- Catalogue of unlockable auras / pointer skins.
-- ============================================================================
create table if not exists public.cosmetics (
    id              uuid          primary key default gen_random_uuid(),
    code            text          not null unique,             -- e.g. "aura_lightning"
    name            text          not null,                    -- "Lightning Aura"
    type            text          not null,                    -- "aura" | "pointer" | "trail"
    rarity          text          not null default 'common',   -- "common" | "rare" | "epic" | "legendary"
    unlock_level    integer       not null default 1,          -- min player level required
    color_primary   text,                                       -- hex, e.g. "#7df9ff"
    color_secondary text,
    created_at      timestamptz   not null default now(),

    constraint cosmetics_type_valid
        check (type in ('aura', 'pointer', 'trail')),
    constraint cosmetics_rarity_valid
        check (rarity in ('common', 'rare', 'epic', 'legendary'))
);

-- ============================================================================
-- 5. player_cosmetics  (optional)
-- ----------------------------------------------------------------------------
-- Which cosmetics each player has unlocked + which one is currently equipped.
-- ============================================================================
create table if not exists public.player_cosmetics (
    id              bigserial     primary key,
    player_id       uuid          not null references public.players(id)   on delete cascade,
    cosmetic_id     uuid          not null references public.cosmetics(id) on delete cascade,
    unlocked_at     timestamptz   not null default now(),
    equipped        boolean       not null default false,

    -- A player can only own one copy of a given cosmetic
    unique (player_id, cosmetic_id)
);

create index if not exists player_cosmetics_player_idx
    on public.player_cosmetics (player_id);

-- Only one cosmetic of each type can be equipped at a time per player.
-- This is enforced via a partial unique index using a join to cosmetics.type.
create or replace function public.enforce_single_equipped_per_type()
returns trigger
language plpgsql
as $$
declare
    v_type text;
begin
    if new.equipped then
        select type into v_type from public.cosmetics where id = new.cosmetic_id;

        update public.player_cosmetics pc
           set equipped = false
          from public.cosmetics c
         where pc.cosmetic_id = c.id
           and pc.player_id   = new.player_id
           and c.type         = v_type
           and pc.id         <> new.id;
    end if;
    return new;
end;
$$;

drop trigger if exists player_cosmetics_single_equipped on public.player_cosmetics;
create trigger player_cosmetics_single_equipped
    after insert or update of equipped on public.player_cosmetics
    for each row execute function public.enforce_single_equipped_per_type();

-- ============================================================================
-- Helper view: global leaderboard (top scores worldwide)
-- ============================================================================
create or replace view public.leaderboard_top as
    select p.name,
           p.best_score    as score,
           p.highest_level as level,
           p.total_games
      from public.players p
     where p.best_score > 0
     order by p.best_score desc
     limit 100;

-- ============================================================================
-- Row Level Security
-- ----------------------------------------------------------------------------
-- Reads are public (anyone can see the leaderboard).
-- Writes happen via the API server using the service role key, so RLS blocks
-- direct client writes. Adjust if you ever expose anon-key writes.
-- ============================================================================
alter table public.players          enable row level security;
alter table public.scores           enable row level security;
alter table public.daily_missions   enable row level security;
alter table public.player_missions  enable row level security;
alter table public.cosmetics        enable row level security;
alter table public.player_cosmetics enable row level security;

create policy "public read players"          on public.players          for select using (true);
create policy "public read scores"           on public.scores           for select using (true);
create policy "public read daily_missions"   on public.daily_missions   for select using (true);
create policy "public read cosmetics"        on public.cosmetics        for select using (true);
create policy "public read player_missions"  on public.player_missions  for select using (true);
create policy "public read player_cosmetics" on public.player_cosmetics for select using (true);
