-- migration_20261207_couple_features.sql
-- Adds tables for private diary, shared wishes, daily mood, and thumbkiss.
-- All tables use user_id FK → users(id) with CASCADE delete.
-- RLS enabled with no policies (backend service role only, matching existing pattern).

-- ─── Private Diary ───────────────────────────────────────────
create table if not exists public.diary_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  content text not null,
  mood text null,
  entry_date date not null default current_date,
  is_private boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_diary_entries_user_date
  on public.diary_entries(user_id, entry_date desc);

alter table public.diary_entries enable row level security;

-- ─── Shared Wishes ───────────────────────────────────────────
create table if not exists public.wishes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  title text not null,
  link text null,
  completed boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_wishes_user_created
  on public.wishes(user_id, created_at desc);

alter table public.wishes enable row level security;

-- ─── Daily Mood ──────────────────────────────────────────────
create table if not exists public.daily_mood_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  mood text not null check (mood in ('happy', 'calm', 'sad', 'anxious', 'angry')),
  note text null,
  entry_date date not null default current_date,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique(user_id, entry_date)
);

create index if not exists idx_daily_mood_user_date
  on public.daily_mood_entries(user_id, entry_date desc);

alter table public.daily_mood_entries enable row level security;

-- ─── Thumbkiss Sessions ──────────────────────────────────────
create table if not exists public.thumbkiss_sessions (
  id uuid primary key default gen_random_uuid(),
  initiator_id uuid not null references public.users(id) on delete cascade,
  receiver_id uuid not null references public.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'connected', 'completed', 'expired')),
  initiator_pressed_at timestamptz null,
  receiver_pressed_at timestamptz null,
  completed_at timestamptz null,
  created_at timestamptz not null default timezone('utc', now()),
  expires_at timestamptz not null default (timezone('utc', now()) + interval '30 seconds')
);

create index if not exists idx_thumbkiss_receiver_status
  on public.thumbkiss_sessions(receiver_id, status);

alter table public.thumbkiss_sessions enable row level security;

-- ─── Privacy: fuzzy health mode ──────────────────────────────
-- When enabled, the partner sees "需要照顾" instead of the concrete mood /
-- cycle details. Redaction happens on the server so the raw values never
-- reach the partner's device.
alter table public.user_settings
  add column if not exists fuzzy_health_mode boolean not null default false;

-- Schema migration ledger
insert into public.schema_migrations (version)
values ('20261207_couple_features')
on conflict (version) do nothing;
