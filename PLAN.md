# PLAN.md — Gifts 2.0 重构实施计划

> 依据：`DESIGN.md`（视觉宪法）+ 工作区《制作情侣纪念APP的开发建议.docx》（架构建议）。
> 目标：**重大版本更新**——换骨架、换数据模型、换同步方式、换首页范式，并加入新功能。
> 不是在 1.0 上打补丁。1.0 的实现只作为"行为参考"，不作为"代码基础"。

---

## 0. 为什么要重构（1.0 的真实问题）

| 维度 | 1.0 现状 | 问题 |
|---|---|---|
| 数据模型 | 所有表按 `user_id` 存，共享靠 `users.partner_id` 拼 | 没有"我们"这个实体。`together_date` 存在 `user_settings` 里，两个人各存一份，迟早不一致 |
| 同步 | 手动刷新 + thumbkiss 800ms 轮询 | 一方传照片，另一方要下拉才看到。轮询浪费流量与电量 |
| 首页 | Tab + 列表 + 弹窗 | 没有"一眼看到我们"的门面，进来就是相册列表 |
| 设计 | 渐变卡片、彩色图标、圆角不统一 | 堆砌感，没有统一的设计语言 |
| 功能 | CRUD 集合（回忆/纪念日/日记/愿望/心情/经期/专注） | 是"表单集合"，不是"产品"。缺少只有情侣才需要的东西 |

---

## 1. 架构决策

### 1.1 保留的平台（不迁移）

| 层 | 选择 | 理由 |
|---|---|---|
| 前端 | Vite + React 19 + TypeScript | 生产在跑，迁移成本 > 收益 |
| 部署 | Vercel | 已在用，预览链路现成 |
| 数据库 | Supabase Postgres | 已有真实数据，换库要迁移且有丢失风险 |
| 后端 | Express（`backend/`） | 鉴权、校验、图片存储都在这里 |

**明确不采纳**：文档推荐的 Convex + Clerk。
理由：文档自己写了"虽然用户的原始需求中未明确提及 Convex 和 Clerk"。
换掉鉴权 = 用户必须重新注册；换掉数据库 = 真实数据迁移风险。这两件事
都不是"重构软件"，是"换服务商"，而且会直接伤害生产。**保留平台，重建一切之上的东西。**

### 1.2 采纳的架构原则

1. **Couple 为根（微租户）** —— 文档的核心要求，也是安全底线。
   所有共享数据挂在 couple 上，所有查询强制带 `couple_id`。
2. **实时订阅** —— 一方写入，另一方界面自动更新。文档要求的"同步"体验。
3. **乐观 UI** —— 写入先更新界面，失败再回滚。
4. **DESIGN.md 为唯一设计来源** —— 禁止组件自造样式。

---

## 2. 数据模型（2.0）

### 2.1 新增：couples

```sql
create table public.couples (
  id uuid primary key default gen_random_uuid(),
  start_date date not null,              -- 在一起的日子（唯一真相）
  status text not null default 'dating' check (status in ('dating','married')),
  cover_image text null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);
```

### 2.2 users 增加 couple_id

```sql
alter table public.users add column couple_id uuid null references public.couples(id) on delete set null;
create index idx_users_couple_id on public.users (couple_id);
```

### 2.3 共享表加 couple_id

| 表 | couple_id | 备注 |
|---|---|---|
| `memories` | ✅ | `user_id` 保留 = 作者 |
| `events` | ✅ | 同上 |
| `diary_entries` | ✅ | 同上 |
| `wishes` | ✅ | 同上 |
| `daily_mood_entries` | ✅ | 同上 |
| `thumbkiss_sessions` | ✅ | 会话属于情侣 |
| `period_tracker_entries` | ❌ | 隐私，伴侣只看"需要照顾" |
| `focus_stats` / `focus_timer_state` | ❌ | 个人专注 |
| `notifications` | ❌ | 个人 |

### 2.4 类型修正

- `memories.date`、`events.date`：**保持 `text`，加 CHECK 约束**。
  原计划改成 `date` 类型。否决理由：这是对生产真实数据的一次性有损转换，
  一旦有脏行整张表迁移失败且不可回滚。而 `text` 存 `YYYY-MM-DD` 时字典序
  排序本来就正确，API 层也已经用 `parseStrictDateOnlyString` 拦住了不存在的日期。
  加 CHECK 约束拿到同等保证，零迁移风险。
- `memories.image`：保留必填，新增 `image_blur` 存 blurhash 占位

### 2.5 新表：time_capsules（时间胶囊）

```sql
create table public.time_capsules (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  author_user_id uuid not null references public.users(id) on delete cascade,
  title text not null,
  content text not null,
  image text null,
  unlock_at date not null,               -- 到这一天才能打开
  opened_at timestamptz null,
  created_at timestamptz not null default timezone('utc', now())
);
```

**这是 2.0 的新功能**：写一段话给未来的彼此，封印到指定日期。日期未到时，
双方都只能看到"有一个胶囊，还剩 N 天"，看不到内容。日期到了自动解锁并推送通知。

### 2.6 迁移策略

写 `backend/supabase/migration_20261212_couple_root.sql`：

1. 建 `couples`
2. 为每对 `partner_id` 非空的用户建 couple（去重，`LEAST/GREATEST` 保证一对只建一个）
3. 回填 `users.couple_id`
4. 回填各共享表 `couple_id`（通过 `user_id → users.couple_id`）
5. `user_settings.together_date` → `couples.start_date`（取较早者）
6. 加 `not null` 与索引
7. 全程幂等（`if not exists` / `on conflict`）

**生产不执行**。只在分支上验证，等主人决定。

---

## 3. 实时层：变更流取代轮询

### 3.1 为什么不是 SSE，也不是 Supabase Realtime

原计划用 SSE。**调研后否决**：`api/index.js` 说明后端是 Vercel serverless 函数，
函数有执行时长上限（hobby 10s），长连接会被平台掐断。SSE 在本地能跑，
上线即失效——这是会把问题推到上线后才发现的设计，不能用。

Supabase Realtime 是真正的推送，但要求前端直连数据库：需要 anon key 暴露到
前端、需要给每张表写 RLS 策略。而 1.0 的所有表都是 `enable row level security`
且**零策略**（只有 service role 能碰）。改成前端直连等于把整个权限模型翻过来，
风险远大于收益。

### 3.2 采用：游标变更流（cursor change feed）

```sql
create table public.couple_events (
  seq bigserial primary key,
  couple_id uuid not null references public.couples(id) on delete cascade,
  actor_user_id uuid not null references public.users(id) on delete cascade,
  table_name text not null,
  action text not null check (action in ('insert','update','delete')),
  record_id uuid null,
  payload jsonb null,
  created_at timestamptz not null default timezone('utc', now())
);
create index idx_couple_events_couple_seq on public.couple_events (couple_id, seq desc);
```

```
GET /api/changes?since=<seq>
Authorization: Bearer <jwt>

200 { "seq": 130, "events": [ { "seq": 128, "table": "memories", "action": "insert", ... } ] }
```

- 无状态：每个请求独立，天然适配 serverless
- 只传增量：客户端带 `since`，服务端只返回之后的行
- 写操作在同一个请求里追加一条事件（写库 + 记事件）
- 每个 couple 只保留最近 500 条，写入时顺带清理

### 3.3 客户端节奏

| 状态 | 间隔 |
|---|---|
| 页面可见 | 2.5s |
| 页面隐藏（切后台） | 停止 |
| 刚写完自己的数据 | 立即拉一次 |
| 连续 3 次空结果 | 退到 5s |
| 网络失败 | 指数退避，上限 30s |

**和 1.0 的区别**：1.0 是"手动下拉刷新才更新"，thumbkiss 另开一个 800ms 轮询
拉全量状态。2.0 是"任何写入都会在 2.5 秒内自动出现"，而且只传增量。

### 3.4 乐观 UI

写操作先改本地缓存再发请求；失败回滚并提示。所有列表页遵守同一套。


---

## 4. 前端重构

### 4.1 目录（全新）

```
src/
├── design/
│   ├── tokens.css          DESIGN.md 的 CSS 变量实现
│   └── motion.ts           动效 token（Framer Motion variants）
├── lib/
│   ├── api.ts              统一请求层（鉴权、错误、重试）
│   ├── realtime.ts         SSE 订阅
│   ├── store.ts            客户端缓存 + 乐观更新
│   └── time.ts             日期计算（闰年、时区、周年）
├── components/
│   ├── Bento.tsx           便当盒网格容器
│   ├── Card.tsx / Button.tsx / Sheet.tsx / Field.tsx
│   └── Empty.tsx
├── features/
│   ├── home/               Bento 首页
│   ├── memories/           回忆墙（瀑布流）
│   ├── capsule/            时间胶囊（新）
│   ├── anniversary/  diary/  wishes/  mood/  focus/  period/  thumbkiss/
│   └── profile/
└── app/                    路由外壳
```

### 4.2 首页：Bento Grid

| 块 | 跨度 | 内容 | 交互 |
|---|---|---|---|
| DaysCounter | 2×2 | "我们在一起 N 天" + 年/月/日 | 心跳呼吸；点进纪念日 |
| PhotoWidget | 2×2 | 最近合照轮播 | 点击进回忆墙；无图显示手绘占位 |
| NextDate | 2×1 | 下一个纪念日 + 倒数 | 点击进详情 |
| MoodToday | 1×1 | 双方今日心情 | 点击快速记录 |
| WishProgress | 1×1 | 愿望完成度环 | 点击进愿望清单 |
| Thumbkiss | 2×1 | 指尖传情入口 + 对方在线 | 长按进入 |

### 4.3 回忆墙

- CSS `columns` 瀑布流，按日期分组吸顶标题
- `loading="lazy"` + `decoding="async"`
- 图片未加载时显示 `image_blur`（blurhash）占位，避免布局跳动
- 点击 → 全屏查看器（左右切换、缩放、下载）
- 新照片从 SSE 推入时，在顶部淡入并提示"对方刚添加了一张"

### 4.4 新功能

| 功能 | 说明 |
|---|---|
| **时间胶囊** | 写给未来的彼此，封印到指定日期；未到期双方只看得到倒计时 |
| **那年今日** | 首页/回忆墙顶部浮现"一年前的今天" |
| **在线状态** | 30 秒心跳 + 服务端时钟判定，对方在线时头像带呼吸光圈 |

---

## 5. 实施顺序（每步可验证）

| 阶段 | 内容 | 验收 | 状态 |
|---|---|---|---|
| P0 | 数据模型迁移 SQL + 回填脚本 | 迁移在临时库跑通，幂等重跑无错 | ✅ 已完成 |
| P1 | 后端 couple 作用域 + 变更流 | `curl /api/changes?since=0` 能拿到事件 | ✅ 已完成 |
| P2 | 设计系统 tokens + 基础组件 | 截图符合 DESIGN.md | ✅ 已完成 |
| P3 | Bento 首页 | 真实数据渲染，6 块齐全 | ✅ 已完成（7 块） |
| P4 | 回忆墙瀑布流 | 懒加载 + 占位 + 查看器 | ✅ 已完成 |
| P5 | 时间胶囊 + 那年今日 + 在线状态 | 端到端可创建/解锁 | ✅ 已完成 |
| P6 | 其余功能页迁移到新设计 | 全站回归 | ✅ 已完成（5eb29ac） |
| P7 | 双人实时联调（两个浏览器） | 一方写入另一方自动出现 | ✅ 已完成（跨用户写入在真实浏览器验证；无交互自动刷新固化成 `scripts/test-change-feed.mjs` 25 条断言） |

---

## 6. 验证方式

1. **单元**：`scripts/test-*.mjs` 覆盖后端路由（沿用 1.0 的 mock 基座）
2. **类型**：`npx tsc --noEmit`
3. **构建**：`npx vite build`
4. **端到端**：两个 bsk 会话分别登录阿岚/小北，一方操作，另一方截图确认自动更新
5. **回归**：`npm run verify` 全绿

---

## 7. 边界

- 生产 `https://www.scu.codes` **零接触**，始终是 main 旧版
- 分支 `v2/rebuild`，独立 PR，主人验收后决定是否合并
- 1.0 的 `refactor/engineering-foundation`（PR #11）保持原样，不动
