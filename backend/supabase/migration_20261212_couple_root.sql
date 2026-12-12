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

-- ─── derive couple_id on write ──────────────────────────────────────────────
-- NOT NULL below is only safe if something guarantees the column gets a value.
-- The 1.0 write paths still insert by user_id and know nothing about couples;
-- without a trigger, setting NOT NULL here turns every wish / memory / event /
-- mood / thumbkiss insert into a 23502 failure in production.
--
-- The trigger derives the same ids the backfill uses, so an author who somehow
-- has no couple yet (registered after this migration ran) gets one instead of
-- an error. It reads users.couple_id back after writing it, so it converges on
-- whatever the backend's ensureCoupleForUser already created.
--
-- On UPDATE it only rescues a null, never overwrites: daily_mood_entries is
-- written with an upsert, and an upsert that hits a conflict runs the UPDATE
-- path with the INSERT's column list — which has no couple_id and would
-- otherwise blank the existing one.
create or replace function public.fill_couple_id_from_author()
returns trigger
language plpgsql
as $$
declare
  v_couple_id uuid;
begin
  if tg_op = 'UPDATE' then
    if new.couple_id is null then
      new.couple_id := old.couple_id;
    end if;
    return new;
  end if;

  if new.couple_id is not null then
    return new;
  end if;

  select couple_id into v_couple_id
    from public.users
   where id = new.user_id;

  if v_couple_id is null then
    select case
             when partner_id is not null
               then md5(least(id, partner_id)::text || ':' || greatest(id, partner_id)::text)::uuid
             else md5('solo:' || id::text)::uuid
           end
      into v_couple_id
      from public.users
     where id = new.user_id;

    if v_couple_id is null then
      raise exception '%: author % does not exist, cannot derive couple_id', tg_table_name, new.user_id
        using errcode = '23503';
    end if;

    insert into public.couples (id, start_date)
    values (v_couple_id, '2021-10-12'::date)
    on conflict (id) do nothing;

    update public.users
       set couple_id = v_couple_id
     where id = new.user_id
       and couple_id is null;

    -- Another writer may have won the race; whoever holds users.couple_id wins.
    select couple_id into v_couple_id
      from public.users
     where id = new.user_id;
  end if;

  new.couple_id := v_couple_id;
  return new;
end;
$$;

-- thumbkiss_sessions has no user_id: the author is the initiator.
create or replace function public.fill_couple_id_from_initiator()
returns trigger
language plpgsql
as $$
declare
  v_couple_id uuid;
begin
  if tg_op = 'UPDATE' then
    if new.couple_id is null then
      new.couple_id := old.couple_id;
    end if;
    return new;
  end if;

  if new.couple_id is not null then
    return new;
  end if;

  select couple_id into v_couple_id
    from public.users
   where id = new.initiator_id;

  if v_couple_id is null then
    select case
             when partner_id is not null
               then md5(least(id, partner_id)::text || ':' || greatest(id, partner_id)::text)::uuid
             else md5('solo:' || id::text)::uuid
           end
      into v_couple_id
      from public.users
     where id = new.initiator_id;

    if v_couple_id is null then
      raise exception '%: initiator % does not exist, cannot derive couple_id', tg_table_name, new.initiator_id
        using errcode = '23503';
    end if;

    insert into public.couples (id, start_date)
    values (v_couple_id, '2021-10-12'::date)
    on conflict (id) do nothing;

    update public.users
       set couple_id = v_couple_id
     where id = new.initiator_id
       and couple_id is null;

    select couple_id into v_couple_id
      from public.users
     where id = new.initiator_id;
  end if;

  new.couple_id := v_couple_id;
  return new;
end;
$$;

drop trigger if exists trg_memories_fill_couple_id on public.memories;
create trigger trg_memories_fill_couple_id
  before insert or update on public.memories
  for each row execute function public.fill_couple_id_from_author();

drop trigger if exists trg_events_fill_couple_id on public.events;
create trigger trg_events_fill_couple_id
  before insert or update on public.events
  for each row execute function public.fill_couple_id_from_author();

drop trigger if exists trg_wishes_fill_couple_id on public.wishes;
create trigger trg_wishes_fill_couple_id
  before insert or update on public.wishes
  for each row execute function public.fill_couple_id_from_author();

drop trigger if exists trg_daily_mood_entries_fill_couple_id on public.daily_mood_entries;
create trigger trg_daily_mood_entries_fill_couple_id
  before insert or update on public.daily_mood_entries
  for each row execute function public.fill_couple_id_from_author();

drop trigger if exists trg_thumbkiss_sessions_fill_couple_id on public.thumbkiss_sessions;
create trigger trg_thumbkiss_sessions_fill_couple_id
  before insert or update on public.thumbkiss_sessions
  for each row execute function public.fill_couple_id_from_initiator();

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

-- ─── retire a couple once its last member is gone ───────────────────────────
-- couples has no FK back to users, so deleting the last user would leave the
-- couple row behind forever. The shared rows are already gone by then: they
-- cascade off users.user_id first, and whatever still points at the couple
-- cascades off this delete.
create or replace function public.drop_orphaned_couple()
returns trigger
language plpgsql
as $$
begin
  if old.couple_id is null then
    return old;
  end if;

  delete from public.couples c
   where c.id = old.couple_id
     and not exists (
       select 1 from public.users u where u.couple_id = c.id
     );

  return old;
end;
$$;

drop trigger if exists trg_users_drop_orphaned_couple on public.users;
create trigger trg_users_drop_orphaned_couple
  after delete on public.users
  for each row execute function public.drop_orphaned_couple();

-- ─── couple presence (new in 2.0) ─────────────────────────────────────────
-- Presence is deliberately NOT a couple_events row: a heartbeat every 30s per
-- member would flood the change feed and push real content out of the 500-row
-- retention window. It gets its own table and its own ping endpoint instead.
-- One row per user, upserted on every ping, so the table never grows.
create table if not exists public.couple_presence (
  user_id uuid primary key references public.users(id) on delete cascade,
  couple_id uuid not null references public.couples(id) on delete cascade,
  last_seen_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_couple_presence_couple
  on public.couple_presence (couple_id, last_seen_at desc);

alter table public.couple_presence enable row level security;