# 验收记录（2026-12-07）

这份文件记录本轮「对照需求 → 补功能 → 跑验证」的完整证据，方便以后回看：
哪条需求是怎么落的、跑了哪些测试、哪些是**已知没做**的。

---

## 1. 版本核对

| 来源 | 位置 | 提交 | 结论 |
|---|---|---|---|
| 最早的本地开发包 | `gifts---APK/gifts---couple-connection` | `5775a05` | 干净，是远端历史的祖先 |
| GitHub 仓库 | `https://github.com/aimenng/gift-APK` | `9fd8d1f` | 比本地包多 16 个提交（并发修复、鉴权加固、迁移、CI、字体离线化） |

`5775a05` 是 `9fd8d1f` 的**祖先**，所以不存在「两边各写了一套、需要人工合并」的分叉：
以 GitHub 版为基线继续开发即可，最早的包里没有需要回收的代码。

本轮工作副本：`gift-APK-reconciled`（从 GitHub 全新 clone，`node_modules` / `dist` / 签名文件均未带入）。
**没有做任何 commit 或 push。**

---

## 2. 《制作情侣纪念APP的开发建议》逐条对照

| 建议文档里的诉求 | 落地情况 | 代码位置 |
|---|---|---|
| §5.1 拇指之吻（同时按下、震动、光晕） | ✅ 新做 | `components/ThumbkissModal.tsx`、`/api/thumbkiss/*` |
| §5.1 桌面小组件（添加到主屏幕、独立窗口） | ✅ 用 PWA 落地 | `public/manifest.webmanifest`、`public/sw.js` |
| §5.1 「想你了」提醒（对方手机弹通知） | ✅ 真 Web Push（VAPID + Service Worker `push` 事件），没配密钥就优雅降级 | `components/PushNudgeModal.tsx`、`utils/push.ts`、`/api/push/*`、`backend/src/push.js` |
| §5.2 共享愿望清单（Bento 卡片） | ✅ 新做 | `components/WishListModal.tsx`、`/api/wishes` |
| §5.2 粘贴抖音/小红书链接自动出卡片 | ✅ 服务端抓 og 元信息 | `backend/src/linkPreview.js`、`GET /api/wishes/preview` |
| §5.3 经期与情绪同步 | ✅ 已有能力，补了双向打通 | `components/PeriodTracker.tsx`、`/api/period-tracker`、`/api/mood` |
| §5.3 隐私「模糊模式」（对方只看到「需要照顾」） | ✅ 新做，**服务端脱敏** | `backend/src/privacy.js`、`PATCH /api/settings/privacy` |
| §5.4 私密日记 + 共享日记 | ✅ 新做 | `components/DiaryModal.tsx`、`/api/diary` |
| §5.4 每日心情（一天一条） | ✅ 新做 | `components/DailyMoodModal.tsx`、`/api/mood` |
| §6.3 图片压缩、成本控制 | ✅ 改成 WebP 优先 + 质量阶梯 | `utils/imageUpload.ts` |
| §6.2 日记并发编辑锁 | ⚠️ 未做（见第 6 节） | — |

---

## 3. 新增接口

全部挂在 `/api` 下，都走 `requireAuth`，都用现成的 `withAsync` 错误包装。

```
GET    /api/diary?date=YYYY-MM-DD      我可见的日记（私密仅自己）
POST   /api/diary                      写日记 { content, mood?, entryDate, isPrivate? }
PATCH  /api/diary/:id                  改自己的日记
DELETE /api/diary/:id                  删自己的日记

GET    /api/wishes                     两人共享的清单
POST   /api/wishes                     加一条 { title, link? }
PATCH  /api/wishes/:id                 勾选/改名（两人都能勾）
DELETE /api/wishes/:id                 只有作者能删
GET    /api/wishes/preview?url=        抓链接卡片 { preview: { title, description, image, host } }

GET    /api/mood                       两人当天/近七天的心情（模糊模式下已脱敏）
POST   /api/mood                       记录 { mood, entryDate, note? }，同日 upsert
DELETE /api/mood/:date                 删掉某天

POST   /api/thumbkiss/initiate         发起（有活跃会话就复用）
GET    /api/thumbkiss/pending          等邀请（每秒轮询）
GET    /api/thumbkiss/:id              查状态（含自动过期）
POST   /api/thumbkiss/:id/press        按下（两边都按下 → completed）

PATCH  /api/settings/privacy           模糊健康模式开关 { fuzzyHealthMode: boolean }

GET    /api/push/public-key            前端订阅要用的 VAPID 公钥（未配置 → 503）
GET    /api/push/status                这台设备的订阅状态 { configured, subscribed, deviceCount }
POST   /api/push/subscribe             注册设备 { endpoint, keys:{p256dh, auth} }（同 endpoint 换账号即改绑）
POST   /api/push/unsubscribe           注销这台设备（DELETE 同效）
POST   /api/push/nudge                 戳对方一下 → 对方所有设备弹「想你了」（冷却中回 429 + retryAfterSeconds）
```

---

## 4. 数据库

两份迁移：

- `backend/supabase/migration_20261207_couple_features.sql`
  - `diary_entries`（`user_id`、`entry_date`、`content`、`mood`、`is_private`、时间戳）
  - `wishes`（`user_id`、`title`、`link`、`completed`、时间戳）
  - `daily_mood_entries`（`user_id` + `entry_date` 唯一、`mood` 受 CHECK 约束、`note`）
  - `thumbkiss_sessions`（`initiator_id`、`receiver_id`、`status`、两个按下时间、`expires_at`）
  - `user_settings.fuzzy_health_mode boolean not null default false`
- `backend/supabase/migration_20261207_push_subscriptions.sql`
  - `push_subscriptions`（`user_id`、`endpoint` 唯一、`p256dh`、`auth`、`user_agent`、`last_seen_at`）

两份都幂等（`create table if not exists` / `add column if not exists`），末尾往
`schema_migrations` 记一条版本号。

**新项目初始化顺序**（重要）：`schema.sql` → 历史迁移（按文件名）→ `20261207_*` 两份。
历史迁移已经全部改成可重放，所以「先最新快照再补历史」不会互相打架。

```bash
psql "$SUPABASE_DB_URL" -f backend/supabase/schema.sql
for f in backend/supabase/migration_*.sql; do psql "$SUPABASE_DB_URL" -f "$f"; done
```

### 4.1 在真 Postgres 上验证过

`npm run verify:sql`（`scripts/verify-db-migration.mjs`）会用 `embedded-postgres` 在本机拉起一个
**真的 PostgreSQL 19**（不需要 Docker、不需要联网），依次执行 `schema.sql` + 全部迁移，
再用 35 条断言检查约束行为。结果：**35/35 passed**。覆盖：

- 11 张基础表建齐、13 份历史迁移可重放、4+1 张新增表齐备；
- `fuzzy_health_mode` 是 `boolean / not null / default false`；
- `diary.is_private` 默认 true、`entry_date` 默认当天、缺 `content` 报 23502；
- 心情表：非法 mood 被 CHECK 挡（23514）、同日重复 23505、`on conflict` upsert 生效；
  **写入 `care_needed` 会被 CHECK 拒绝**——证明脱敏只发生在 API 层，没有污染数据模型；
- 拇指会话：默认 `pending`、`expires_at - created_at = 30s`、非法 status 被挡；
- schema + 迁移**重复执行不报错**，ledger 不重复；
- 删用户级联清空 4 张表，删伴侣 `partner_id` 置 null；
- 新增表 `relrowsecurity` 全为 true。

> 这一步补上了上一轮最大的空白：SQL 以前只在 mock 上验证过路由行为，从没在真库跑过。

---

## 5. 验证证据

### 5.1 自动化

```
npx tsc --noEmit              → 通过（strict，0 error）
npm run check:text-encoding   → Encoding check passed
npm run check:secrets         → CLEAN（另有 1 处已知测试桩豁免）
npm run test:unit             → ALL PASS：32 + 24 + 33 + 45 = 134 条
npm run test:integration      → ALL PASS：20 + 86 + 34 + 6 = 146 条
npm run verify:sql            → 35/35 passed（真 PostgreSQL 19）
npm run build                 → ✓ built in ~11s，无 500 kB 体积警告
```

合计 **315 条断言**（134 单元 + 146 集成 + 35 SQL）。

集成测试没有连真实 Supabase，而是用 `scripts/lib/mockSupabase.mjs` 起了一个内存版
PostgREST（支持 eq/in/is/like/or、order、limit、`Prefer: return=representation`、
`Accept: application/vnd.pgrst.object+json`），背后跑的是**真 Express app + 真 supabase-js**。
所以它验证的是路由逻辑与权限边界，而不是 SQL。

重点断言：

- 私密日记只有作者能读；伴侣改/删私密日记不会生效（删返回 204 但行还在）。
- 愿望两边都能勾完成，但只有作者能真删。
- 心情同日 upsert 只留一行；非法 mood / 非法日期（含 `2026-02-30`）返回 400。
- 开模糊模式后，伴侣视角：`note = null`、`sad|anxious|angry → care_needed`、经期字段清空只留 `needsCare`；
  自己看自己永远原文。响应体里搜不到原文里的敏感词。
- 拇指之吻：重复发起复用同一会话（库里只 1 行）、发起方自己不收到邀请、
  对方按下后发起方仍能看到邀请、两边都按下才 completed、过期后可重开、无伴侣发起 → 400。
- 链接预览：`127.0.0.1` / `localhost` / `169.254.169.254` 全部拒绝，DNS 解析到私网也拒绝，重定向逐跳复检。
- 「想你了」推送（`PUSH_TRANSPORT=mock`，34 条）：脏订阅参数逐项 400 且不落库；同一 `endpoint` 换账号
  会改绑（前一个账号立刻收不到）；戳一下只投给对方设备、不投给自己；正文带发起人名字；
  冷却期内第二次戳回 429 并带 `retryAfterSeconds`；对方没订阅时 `delivered:false` 且**不占冷却**；
  设备回 410 时接口不 500、订阅被自动清理；退订只能删自己的。
- 未配 VAPID 时（6 条）：`/push/public-key` 503、`/push/status` 200 且 `configured:false`、
  订阅与戳人 503，而日记 / 拇指之吻等接口照常 200 —— 一个可选功能缺配置不该拖垮整站。

### 5.2 浏览器端（真 Chrome，真后端）

用 `scripts/dev-mock-server.mjs`（内存假后端）配 `vite dev` 搭起来，两个互相绑定的演示账号来回切换：

| 路径 | 结果 |
|---|---|
| 我的 → 更多功能 → 日记本 | 未登录时显示「请先登录后写日记」；登录后写一段中文 → 保存 → 刷新仍在 |
| 愿望清单 | 粘贴 B 站链接 → 3.5 s 内出现真标题 + 封面缩略图 + 域名，标题自动预填 → 添加成功 |
| 每日心情 | 点「难过」立即落库；备注单独保存；最近 7 天网格与对方状态都刷新 |
| 拇指之吻 | A 发起 → B 轮询到并按下 → A 界面转「对方已按下」→ A 按下 → 完成态；`navigator.vibrate` 实际被调用 |
| 模糊健康模式 | A 打开开关 → B 视角 `/api/mood` 变成 `care_needed` + `note: null`；B 的「每日心情」显示「需要照顾（对方开启了模糊模式）」；B 的日历 12/5 出现玫红脉冲点 |
| 身体与情绪（跨表打通） | B 视角「对方当日记录」原本显示「还未记录」，现在显示「心情：需要照顾（对方开启了模糊模式）」 |

### 5.3 顺手修掉的两个既有 bug

这两个不是新功能引入的，是原来就有的：

1. **所有 DELETE 都会报 500，但数据其实删掉了。**
   `backend/src/supabaseClient.js` 的 `robustFetch` 会用 `new Response(body, {status})` 重新包装上游响应，
   而 `Response` 构造器拒绝给 204/205/304 带 body（哪怕空串），于是在包装这一步抛错。
   PostgREST 的 DELETE 默认就回 204 —— 于是「删成功了但接口报错」，客户端会以为没删掉。
   已按状态码区分：这些状态改为 `new Response(null, ...)`。

2. **新表的日期字段会把脏值直接塞进数据库。**
   `normalizeDateOnlyString` 解析失败时 `return raw`（那是给 memories 这种「日期是人写的文字」的旧字段用的），
   而 `entry_date` 是 Postgres `date` 列，塞 `not-a-date` / `2026-02-30` 会变成 500。
   新增 `parseStrictDateOnlyString` / `parseOptionalStrictDate`，用正则 + 回读比对挡掉自动进位，
   日记与心情的 4 个入口全部换成严格版。

3. **迁移链重放会断**（只有真库跑得出来）。
   `migration_20261024_retire_binding_confirm_token.sql` 直接
   `alter table public.binding_requests alter column confirm_token drop not null;`，
   但 `schema.sql` 快照里已经没有这一列了 —— 于是「新项目先建快照再补迁移」必定报
   `column "confirm_token" of relation "binding_requests" does not exist`（42703）。
   已改成 `do $$ ... if exists (information_schema.columns) ... end $$;` 守卫。
   这条是 `verify:sql` 第一次跑就撞出来的，手工点界面永远发现不了。

4. **预期内的降级在日志里刷整条栈**：`app.js` 的错误处理器对 5xx 一律 `console.error(error)`。
   可选功能缺配置（比如没有 VAPID）属于预期态，现在带 `expected: true` 的错误只记一行。

---

## 6. 明确没做的

- **日记并发锁**：「对方正在输入」不在本轮范围。当前是最后保存者获胜。
- **拇指之吻走 WebSocket**：现在是 800 ms 轮询。见 README「已知限制」。
- **真实 Supabase 联调**：原始开发包里的 `backend/.env` 指向的项目
  `wkfsvormfgpkxzzsrubv.supabase.co` **已经不存在**了（DNS 是 NXDOMAIN，Cloudflare 权威 NS 亲口说的），
  所以那些密钥现在连不上任何东西，不是权限问题。SQL 已经在真 PostgreSQL 19 上验证过，
  但要跑端到端还得给一个新的 Project URL + secret key（或新建项目后把两份迁移跑一遍）。
- **推送到真手机的链路**：服务端、Service Worker、订阅、投递、410 清理都验证了（`PUSH_TRANSPORT=mock`），
  真机弹通知需要自备 VAPID 密钥 —— `npx web-push generate-vapid-keys` 填进 `backend/.env` 即可，
  代码路径不需要改。
- **Android APK 重打包**：本机没有 Android SDK（`ANDROID_HOME` 为空），只验证到 Web 构建与
  `dist` 产物（含 manifest / sw / 图标）。

## 7. 安全清点（顺手做掉的两件事）

1. **真 `.env` 从未入仓**——`git ls-files` 为空、`.gitignore` 命中、6 个敏感值逐个比对全部
   tracked 文件也搜不到（`scripts/check-env-leak.cjs`，只输出键名不输出值）。
2. **但签名私钥文件曾经被推上去过**：`android/upload-keystore.jks` 一直在 git 跟踪列表里
   （提交 `2179ad5`）。密码文件 `android/keystore.properties` 没进仓库，泄的是私钥本身。
   - 已把它从索引移除（`git rm --cached`，**磁盘上的文件还在**，没有 commit）；
   - `.gitignore` 补上 `*.jks` / `*.keystore` / `android/keystore.properties`；
   - `npm run check:secrets` 新增一条闸门：**只要有签名材料被跟踪就直接 exit 1**。
   - ⚠️ 历史里仍然留着那个文件。上架前请**重新生成一套签名密钥**，别复用旧的；
     介意的话用 `git filter-repo --path android/upload-keystore.jks --invert-paths` 清历史（会改写全部提交哈希）。

## 8. 建议的下一步

1. 给一个新的 Supabase 项目，把 `schema.sql` + 两份 `20261207` 迁移跑上去，用两个真账号走一遍 5.2 的七条路径。
2. `npx web-push generate-vapid-keys` 生成密钥填进 `backend/.env`，让「想你了」真的能弹到手机。
3. 上架前补：新签名密钥、隐私政策、模糊模式的用户协议说明（这条会被审核问）。
4. 拇指之吻如果要做成卖点，换成 Supabase Realtime 广播，延迟能压到 100 ms 内。
