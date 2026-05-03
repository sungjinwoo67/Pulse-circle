-- ============================================================================
-- Pulse Circle — Supabase Schema
-- Run this in the Supabase SQL Editor (Dashboard → SQL Editor → New query)
-- ============================================================================

create extension if not exists "pgcrypto";

-- ── 1. players ───────────────────────────────────────────────────────────────
create table if not exists public.players (
    id   uuid primary key default gen_random_uuid(),
    name text not null unique
);

-- ── 2. scores ────────────────────────────────────────────────────────────────
-- One row per player. Only the best score is stored.
create table if not exists public.scores (
    id         uuid        primary key default gen_random_uuid(),
    player_id  uuid        not null unique references public.players(id) on delete cascade,
    score      integer     not null,
    updated_at timestamptz not null default now()
);
