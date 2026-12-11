-- migration_20261212_couple_root.sql
-- Gifts 2.0 — the couple becomes the root entity (micro-tenancy).
--
-- 1.0 stored every shared row against user_id and stitched the pair together at
-- read time via users.partner_id. That left no single source of truth for "us":
-- together_date lived twice (once per user_settings row) and a query that forgot
-- the partner join would silently return only one half of the relationship.
--
-- 2.0 makes the couple the tenant. Every shared row carries couple_id, every
-- read is scoped by it, and an unbound user simply owns a couple of one that
-- gets merged into their partner's couple when they bind.
--
-- Idempotent: safe to re-run. Deterministic couple ids make the backfill
-- re-entrant without a mapping table.

-- ─── couples ────────────────────────────────────────────────────────────────
create table if not exists public.couples (
  id uuid primary key default gen_random_uuid(),
  start_date date not null default '2021-10-12',
  status text not null default 'dating' check (status in ('dating', 'married')),
  cover_image text null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

alter table public.couples enable row level security;

-- ─── users.couple_id ────────────────────────────────────────────────────────
alter table public.users
  add column if not exists couple_id uuid null references public.couples(id) on delete set null;

create index if not exists idx_users_couple_id on public.users (couple_id);

-- ─── one couple per bound pair, deterministic id ────────────────────────────
-- md5(lo:hi)::uuid gives the same id on every run, so re-running the migration
-- never creates a second couple for the same pair.
insert into public.couples (id, start_date)
select
  md5(least(a.id, b.id)::text || ':' || greatest(a.id, b.id)::text)::uuid,
  coalesce(
    (select least(s1.together_date, s2.together_date)
       from public.user_settings s1, public.user_settings s2
      where s1.user_id = least(a.id, b.id)
        and s2.user_id = greatest(a.id, b.id)),
    '2021-10-12'::date
  )
from public.users a
join public.users b on b.id = a.partner_id
where a.partner_id is not null
  and a.id < b.id
on conflict (id) do nothing;

-- ─── one couple per unbound user (a couple of one) ──────────────────────────
insert into public.couples (id, start_date)
select
  md5('solo:' || u.id::text)::uuid,
  coalesce(
    (select s.together_date from public.user_settings s where s.user_id = u.id),
    '2021-10-12'::date
  )
from public.users u
where u.partner_id is null
on conflict (id) do nothing;

-- ─── point users at their couple ────────────────────────────────────────────
update public.users
set couple_id = md5(least(id, partner_id)::text || ':' || greatest(id, partner_id)::text)::uuid
where partner_id is not null
  and couple_id is null;

update public.users
set couple_id = md5('solo:' || id::text)::uuid
where partner_id is null
  and couple_id is null;

-- ─── shared tables gain couple_id ───────────────────────────────────────────
alter table public.memories add column if not exists couple_id uuid null references public.couples(id) on delete cascade;
alter table public.events add column if not exists couple_id uuid null references public.couples(id) on delete cascade;
alter table public.wishes add column if not exists couple_id uuid null references public.couples(id) on delete cascade;
alter table public.daily_mood_entries add column if not exists couple_id uuid null references public.couples(id) on delete cascade;
alter table public.thumbkiss_sessions add column if not exists couple_id uuid null references public.couples(id) on delete cascade;

update public.memories t set couple_id = u.couple_id from public.users u where u.id = t.user_id and t.couple_id is null;
update public.events t set couple_id = u.couple_id from public.users u where u.id = t.user_id and t.couple_id is null;
update public.wishes t set couple_id = u.couple_id from public.users u where u.id = t.user_id and t.couple_id is null;
update public.daily_mood_entries t set couple_id = u.couple_id from public.users u where u.id = t.user_id and t.couple_id is null;
update public.thumbkiss_sessions t set couple_id = u.couple_id from public.users u where u.id = t.initiator_id and t.couple_id is null;

create index if not exists idx_memories_couple_date on public.memories (couple_id, date desc);
create index if not exists idx_events_couple_date on public.events (couple_id, date desc);
create index if not exists idx_wishes_couple_created on public.wishes (couple_id, created_at desc);
create index if not exists idx_daily_mood_couple_date on public.daily_mood_entries (couple_id, entry_date desc);
create index if not exists idx_thumbkiss_couple_status on public.thumbkiss_sessions (couple_id, status);

-- Every shared row must belong to a couple. If this fails the backfill above
-- missed something — do not relax it to nullable, fix the backfill.
alter table public.memories alter column couple_id set not null;
alter table public.events alter column couple_id set not null;
alter table public.wishes alter column couple_id set not null;
alter table public.daily_mood_entries alter column couple_id set not null;
alter table public.thumbkiss_sessions alter column couple_id set not null;

-- ─── calendar integrity ─────────────────────────────────────────────────────
-- 1.0 kept memories.date / events.date as free text because the API never
-- validated it. The API now rejects impossible dates, so the column type is
-- only a backstop. A text column keeps lexicographic YYYY-MM-DD ordering and
-- avoids a lossy one-way cast over live rows; the CHECK gives the guarantee.
--
-- NOT VALID on purpose. Production ran the old API for months and may already
-- hold rows like '2026-02-30'. A validating constraint would abort this whole
-- migration on the first such row. NOT VALID still rejects every new write and
-- leaves existing rows alone; validate them in a follow-up after cleaning.
alter table public.memories drop constraint if exists memories_date_is_calendar_date;
alter table public.memories add constraint memories_date_is_calendar_date
  check (date ~ '^\d{4}-\d{2}-\d{2}$' and to_char(to_date(date, 'YYYY-MM-DD'), 'YYYY-MM-DD') = date)
  not valid;

alter table public.events drop constraint if exists events_date_is_calendar_date;
alter table public.events add constraint events_date_is_calendar_date
  check (date ~ '^\d{4}-\d{2}-\d{2}$' and to_char(to_date(date, 'YYYY-MM-DD'), 'YYYY-MM-DD') = date)
  not valid;

-- ─── blurhash placeholder ───────────────────────────────────────────────────
-- The memory wall needs a placeholder that occupies the final box so photos do
-- not reflow while loading. Stored alongside the image, never rendered as art.
alter table public.memories add column if not exists image_blur text null;

-- ─── change feed ────────────────────────────────────────────────────────────
-- The backend is a Vercel serverless function, so a long-lived SSE stream would
-- be killed by the platform's execution limit. A cursor-addressed append-only
-- log is stateless per request: the client polls `since=<seq>` and only gets
-- what it has not seen.
create table if not exists public.couple_events (
  seq bigserial primary key,
  couple_id uuid not null references public.couples(id) on delete cascade,
  actor_user_id uuid not null references public.users(id) on delete cascade,
  table_name text not null,
  action text not null check (action in ('insert', 'update', 'delete')),
  record_id uuid null,
  payload jsonb null,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_couple_events_couple_seq
  on public.couple_events (couple_id, seq desc);

alter table public.couple_events enable row level security;

-- ─── time capsules (new in 2.0) ─────────────────────────────────────────────
create table if not exists public.time_capsules (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  author_user_id uuid not null references public.users(id) on delete cascade,
  title text not null,
  content text not null,
  image text null,
  unlock_at date not null,
  opened_at timestamptz null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_time_capsules_couple_unlock
  on public.time_capsules (couple_id, unlock_at asc);

create index if not exists idx_time_capsules_due
  on public.time_capsules (unlock_at)
  where opened_at is null;

alter table public.time_capsules enable row level security;
