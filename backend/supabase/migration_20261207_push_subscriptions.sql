-- migration_20261207_push_subscriptions.sql
-- Web Push 订阅表：PWA 通知「想你了」（Word 需求 §5.2）。
--
-- 一个用户可以有多个设备，所以不做 user_id 唯一；endpoint 是浏览器/系统给的
-- 设备级唯一地址，必须全局唯一 —— 同一台设备换账号登录时是「改绑」而不是新增，
-- 否则前一个账号会一直收到后一个账号的推送。
--
-- RLS 开启且不建 policy：与仓库既有约定一致（只有后端 service role 直连，
-- 客户端拿不到这条表）。

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text null,
  created_at timestamptz not null default timezone('utc', now()),
  last_seen_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_push_subscriptions_user
  on public.push_subscriptions(user_id);

alter table public.push_subscriptions enable row level security;

insert into public.schema_migrations (version)
values ('20261207_push_subscriptions')
on conflict (version) do nothing;
