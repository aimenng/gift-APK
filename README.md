# XLGift

XLGift 是一个面向情侣关系的「记录 + 同步 + 陪伴」应用。
它把回忆时间线、纪念日、专注计时、经期与情绪记录、关系绑定和消息中心整合到同一个 App（Web + Android）。

## 界面预览

> 说明：你仓库里原本就有 `README.md`，本次是在这个现有文件上继续增强展示内容，并没有新增第二份 README。

<p align="center">
  <img width="1200" alt="XLGift Banner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</p>

### 截图展示位（可直接替换为你的真实链接）

| 登录与注册 | 关系绑定 | 我的主页 |
|---|---|---|
| `TODO: 登录页截图链接` | `TODO: 绑定页截图链接` | `TODO: 个人页截图链接` |

| 时间线 | 纪念日 | 专注计时 |
|---|---|---|
| `TODO: 时间线截图链接` | `TODO: 纪念日截图链接` | `TODO: 专注页截图链接` |

### 如何快速补截图到 README

1. 在 GitHub 任意 Issue 评论区拖拽上传图片。
2. 复制生成的 `https://github.com/user-attachments/assets/...` 链接。
3. 将上方 `TODO` 文本替换成标准 Markdown 图片语法，例如：

```md
![登录页](https://github.com/user-attachments/assets/xxxxx)
```

## 项目定位

- 核心目标：帮助情侣长期、稳定地记录共同生活。
- 数据策略：以云端为主（Supabase），本地缓存为辅，支持跨设备同步。
- 运行形态：
  - Web：Vite + React
  - Backend：Node.js + Express
  - Data：Supabase（Postgres + Storage）
  - Mobile：Capacitor Android（支持 APK 打包）

## 核心玩法（用户视角）

### 1. 第一次使用

1. 打开应用，进入账号安全页。
2. 使用邮箱注册，输入验证码完成验证。
3. 登录后系统会生成你的专属邀请码。
4. 将邀请码发给对方，在“关系绑定”页完成绑定。
5. 绑定成功后，双方将共享时间线、纪念日、专注统计等关系数据。

### 2. 日常使用路径

1. 在“首页/时间线”上传你们的照片回忆。
2. 在“纪念日”添加重要节点（生日、旅行、节日、第一次等）。
3. 在“专注”页开启倒计时或正计时，完成后生成专注统计。
4. 在“我的”页查看关系状态、消息中心、主题切换和更多功能。
5. 通过消息中心接收绑定请求、系统通知、同步反馈。

## 页面与功能说明

### 首页 / 时间线

- 回忆卡片展示（按时间排序）。
- 单图上传与批量上传。
- 图片压缩与时间信息提取（提升上传效率）。
- 支持不同展示模式（瀑布/故事流）。
- 年度统计（按年汇总回忆数量）。

### 纪念日

- 可新增、编辑、删除纪念日。
- 支持事件类型和副标题。
- 自动计算距离今天的天数与下一个发生日。
- 卡片化展示，突出近期事件与进度感。

### 专注

- 倒计时模式与正计时模式。
- 常用时长快捷选择 + 自定义时长。
- 完成后震动提醒 + 完成动效（替代音频打断）。
- 专注统计云端同步（今日时长、次数、连续天数、累计次数）。
- 计时状态云端持久化（切换页面后不丢失）。

### 我的

- 个人信息编辑（昵称、性别、头像）。
- 头像支持自定义上传并同步到云端。
- 邀请码状态、绑定状态、关系管理入口。
- 消息中心：
  - 时间精确到“日期 + 分钟”
  - 单条已读
  - 一键已读
  - 清空消息
- 主题切换与更多功能入口。
- 更多功能（2026-12 补齐，详见下文「新增能力」）：
  - 日记本：按日期写日记，可设为只给自己看；
  - 愿望清单：添加想一起做的事，链接会自动抓取标题和封面；
  - 每日心情：一天一条心情 + 备注，带最近 7 天回顾和对方状态；
  - 拇指之吻：两人同时按下，一起震动；
  - 身体与情绪：日历里同时看到双方经期与心情；
  - 模糊健康模式：开启后对方只看到「需要照顾」。

### 关系绑定

- 邀请码输入自动标准化（大小写、符号处理）。
- 绑定请求支持“发起 -> 对方确认/拒绝”。
- 支持解除绑定与重新绑定。
- 支持待确认请求列表与快捷处理。

### 账号安全

- 邮箱注册验证码。
- 邮箱登录。
- 忘记密码/重置密码验证码。
- 登录态恢复与会话同步。

## 特色能力（适合 GitHub 展示）

- 云端优先：核心数据上云，跨设备一致。
- 双人关系模型：情侣绑定后共享关键数据域。
- 高可用同步：前后端均有同步与容错策略（缓存、重试、去重、降级）。
- 移动端可交付：一套代码支持 Web + Android APK。
- 多渠道构建：`official` / `xiaomi` / `huawei` 风味包。
- 启动体验优化：Android 启动过渡与应用内启动动画。

## 新增能力（2026-12 补齐）

这一批补齐的是《制作情侣纪念APP的开发建议》里点过名、但仓库里一直没落地的几件事。
设计上只沿用现有栈（Vite + React + Express + Supabase + Capacitor），没有换框架，也没有引入新的托管服务。

| 需求 | 落地位置 | 实现要点 |
|---|---|---|
| 私密日记 | `components/DiaryModal.tsx`、`GET/POST/PATCH/DELETE /api/diary` | 按日期存储；`is_private` 默认 true，私密条目只有作者能读到，伴侣只能看到你标为共享的那些 |
| 共享愿望清单 | `components/WishListModal.tsx`、`/api/wishes` | 双人可见；两边都能勾完成；只有作者能删（别人的删除请求返回 204 但不会真的删） |
| 愿望链接卡片 | `backend/src/linkPreview.js`、`GET /api/wishes/preview` | 抓 og:title/description/image，6s 超时、512KB 上限、手动跳转每次重新校验，私网地址一律拒绝（SSRF 防护在服务端做，前端只消费结果） |
| 每日心情 | `components/DailyMoodModal.tsx`、`/api/mood` | 一天一条（`user_id + entry_date` 唯一），upsert 覆盖；带备注与最近 7 天回顾 |
| 拇指之吻 | `components/ThumbkissModal.tsx`、`/api/thumbkiss/*` | 发起复用同一会话；两人都按下才算完成；按下时 `navigator.vibrate` 震动 + 光晕涟漪；30 秒不用自动过期 |
| 模糊健康模式 | `PATCH /api/settings/privacy`、`backend/src/privacy.js` | 服务端脱敏：开着时伴侣拿到的 `note` 为 `null`、负面心情统一成 `care_needed`、经期字段清空只留 `needsCare: true`；自己看自己永远是原文 |
| 桌面小组件 / 提醒 | `public/manifest.webmanifest`、`public/sw.js` | 走 PWA「添加到主屏幕」，standalone 全屏、带快捷方式；Service Worker 只在生产环境注册，且从不缓存 `/api/` 请求 |
| 「想你了」真推送 | `components/PushNudgeModal.tsx`、`utils/push.ts`、`backend/src/push.js`、`/api/push/*` | 真 Web Push：VAPID 签名、`push` 事件弹通知（点通知回到对应页面）、订阅按 `endpoint` 唯一（同设备换账号即改绑）、戳人 30 秒冷却、设备回 410 自动清理；没配密钥时只降级这一个功能，不拖垮整站 |
| 图片成本 | `utils/imageUpload.ts` | 优先编 WebP、按质量阶梯压到目标体积以下、超限再降分辨率；后端已接受 `image/webp` |

### 数据库迁移

新增五张表与一个开关列，写在两份 2026-12-07 的迁移里：

```bash
# 已经在跑的库：两份都幂等（建表 if not exists、加列 add column if not exists），直接执行
psql "$SUPABASE_DB_URL" -f backend/supabase/migration_20261207_couple_features.sql
psql "$SUPABASE_DB_URL" -f backend/supabase/migration_20261207_push_subscriptions.sql
```

涉及 `diary_entries`、`wishes`、`daily_mood_entries`、`thumbkiss_sessions`、`push_subscriptions`
五张新表，以及 `user_settings.fuzzy_health_mode` 这一列。
两份迁移末尾都会往 `schema_migrations` 记版本号，和仓库里既有的迁移约定一致。

**新项目从零建库**：先 `schema.sql`，再按文件名把 `migration_*.sql` 全跑一遍。
历史迁移已经改成可重放（例如 `20261024_retire_binding_confirm_token` 用 `if exists` 守住了
已经被快照删掉的列），所以「先最新快照、再补历史」不会互相打架。

> 这两份 SQL 不是「看一遍觉得没问题」——`npm run verify:sql` 会在本机拉起真的 PostgreSQL 19
> （`embedded-postgres`，不需要 Docker），把 `schema.sql` 和全部迁移依次跑完，再用 35 条断言
> 检查约束、级联与幂等性。目前 35/35 通过。

### 想先看看界面长什么样

```bash
node scripts/dev-mock-server.mjs                           # 内存假后端，127.0.0.1:8787，不碰真实 Supabase
VITE_BACKEND_URL=http://127.0.0.1:8787 npm run dev    # 另开一个终端
```

假后端自带两个互相绑定的演示账号：`alan@example.com` 和 `beibei@example.com`，
密码都是 `demo` + `1234`（脚本里拼出来的，不是真实密钥）。

## 技术架构

### 前端

- React + TypeScript + Vite
- Tailwind CSS（构建期编译，配置见 `tailwind.config.js`）+ `index.css` 手写样式
- Context 状态管理（`context.tsx` + `authContext.tsx`）
- 组件化页面：Timeline、Anniversary、Focus、Profile、Auth、Connection

> 样式不再依赖 `cdn.tailwindcss.com` 运行时编译。改完 `tailwind.config.js` 或 `index.css`
> 需要重启 dev server —— Vite 不会热重载 PostCSS 配置。

### 后端

- Express 路由分层：`authRoutes` + `appRoutes`
- JWT 鉴权 + 访问控制
- 邮件验证码（SMTP）
- 图片上传链路（Supabase Storage）

### 数据层

- Supabase Postgres（用户、回忆、纪念日、通知、专注、经期、绑定请求等）
- Supabase Storage（头像与图片资源）

## 本地开发（完整步骤）

### 环境要求

- Node.js 18+（跑 `npm run test:unit` 需要 22.6+）
- npm 9+
- Supabase 项目（含 URL 与 Service Role Key）

### 1) 安装依赖

```bash
npm install
```

### 2) 配置后端环境变量

复制并编辑：

```bash
cp backend/.env.example backend/.env
```

最低必填：

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `JWT_SECRET`（至少 32 位）
- `JWT_EXPIRES_IN`
- `JWT_ISSUER`
- `JWT_AUDIENCE`

常用默认端口：

- Backend：`8787`
- Frontend：`5173`

可选：为特定邮箱保留固定邀请码。

```env
# backend/.env（已被 gitignore，不会进仓库）
BACKEND_FIXED_INVITE_CODES=某人@example.com:ABC-DEF,另一人@example.com:GHI-JKL
```

留空则所有账号一律随机生成 `GIFT-XXXX`。这份映射以前是硬编码在 `helpers.js` 里的，
公开仓库等于把真实邮箱和邀请码一起公布，所以移到了环境变量。
数据库侧的格式约束需要执行 `migration_20261024_invite_code_constraint_from_env.sql`
放开（旧约束把两个具体邮箱写死在了 CHECK 里）。

> 注意：这两个邮箱和邀请码仍然存在于 **git 历史**中，改代码不能抹掉已推送的提交。
> 如果介意，唯一的办法是在应用里重新生成邀请码。

### 3) 配置前端环境变量

本地开发建议：

```env
# .env.development
VITE_API_BASE_URL=/api
```

Vite 会通过 `vite.config.ts` 将 `/api` 代理到 `http://localhost:8787`。

生产构建 / Android 打包还需额外配置：

```bash
cp .env.production.example .env.production
```

`vite build` 跑的是 production 模式，只会加载 `.env.production`，**不会**加载 `.env.development`，
也不会加载 `.env.android.example`（这个文件名 Vite 根本不认识）。
所以打包 APK 前必须在 `.env.production` 里填一个手机真机能访问到的绝对地址：

```env
VITE_API_BASE_URL_MOBILE=https://你的后端域名/api
```

`npm run build:mobile` 会先执行 `npm run check:native-env` 校验这个地址，
填错或没填会直接失败，避免打出一个所有接口都请求不通的 APK。
只在安卓模拟器里调试时可以用 `ALLOW_EMULATOR_API_URL=1 npm run build:mobile` 跳过校验。

> `.env.production` 会进仓库，只放公开域名，绝对不要放任何密钥
> （尤其是 `SUPABASE_SERVICE_ROLE_KEY`，它只能待在 `backend/.env`）。

「我的」页里的反馈邮箱从 `VITE_DEVELOPER_EMAIL` 读取。注意 **`VITE_` 开头的变量会被
打进客户端产物**，所以这个邮箱要配在 Vercel 项目的环境变量里，或放在
`.env.production.local`（已被 gitignore），不要写进任何会提交的文件。
未配置时反馈入口会显示「未配置」并提示走仓库 issue，不会露出空地址。

### 4) 一键启动前后端

```bash
npm run dev:full
```

访问地址：

- 前端：`http://localhost:5173`
- 健康检查：`http://localhost:8787/api/health`

## Supabase 初始化

新项目首次初始化：

1. 打开 Supabase SQL Editor。
2. 执行 `backend/supabase/schema.sql`。

已有旧项目升级：

1. 执行 `backend/supabase/` 下对应迁移文件。
2. 建议按文件名日期顺序执行（`migration_YYYYMMDD_*.sql`）。

### 用 GitHub Actions 跑迁移（推荐，免去手工复制粘贴）

仓库里有 `.github/workflows/db-migrate.yml`，手动触发，不会在合并 PR 时自动执行。

**一次性配置：** 到 Supabase 控制台 → Settings → Database → Connection string →
**Session pooler**，复制 URI（把 `[YOUR-PASSWORD]` 换成数据库密码），然后到 GitHub
仓库 → Settings → Secrets and variables → Actions → New repository secret，
名字填 `SUPABASE_DB_URL`，值粘贴刚才的连接串。

> 一定要用 **Session pooler**（端口 5432），不要用 Transaction pooler——
> 后者不支持部分 DDL，迁移会中途失败。直连地址在新项目上是 IPv6 的，
> GitHub 的执行机连不上。

**日常使用：**

1. Actions 页面左侧点 **Supabase migrations** → 右侧 **Run workflow**。
2. `mode` 保持默认的 **list**，点绿色的 Run。它只读，会列出「已应用几个 / 待执行哪些」。
3. 确认清单没问题，再 Run 一次，`mode` 选 **apply**。

**首次接入自动化时必须先跑一次 bootstrap。** 因为在此之前所有 migration 都是在
SQL Editor 里手工执行的，账本表 `schema_migrations` 是空的；直接 apply 会把它们全部
重跑一遍，而 `migration_20260211` 的严格邀请码约束会因为库里已有 `XXX-XXX` 形式的码
而失败。bootstrap 只把这些文件标记为「已应用」，不执行任何 SQL：

1. `mode` 选 **bootstrap** → Run。输出会列出被标记的 12 个文件。
2. 之后再按上面的流程用 list / apply。

**工作原理：** 脚本 `scripts/apply-supabase-migrations.sh` 维护一张
`public.schema_migrations` 账本表（已启用 RLS 且无策略，与 lockdown 迁移一致，
匿名客户端读写不了）。apply 时按文件名顺序挑出未记录的文件，每个文件单独一个
`psql` 会话执行（文件内部自带 `begin/commit`），**执行成功后才写入账本**；
任何一个失败立即中止，不会继续往下跑，也不会留下半截记录。全部成功后会执行一次
`notify pgrst, 'reload schema'`，让接口立刻识别新增或替换的函数。

本地也可以直接跑（需要装了 `psql`）：

```bash
SUPABASE_DB_URL='postgresql://...' bash scripts/apply-supabase-migrations.sh list
```

## 常用脚本

| 命令 | 说明 |
|---|---|
| `npm run dev` | 启动前端（Vite） |
| `npm run dev:backend` | 启动后端（Express） |
| `npm run dev:full` | 同时启动前后端 |
| `npm run build` | 前端生产构建 |
| `npm run check:text-encoding` | 检查文本编码与乱码 |
| `npm run check:native-env` | 校验原生构建用的接口地址是否真机可达 |
| `npm run test:unit` | 跑单元测试（需 Node ≥ 22.6，用到 Node 内置的 TS 类型擦除） |
| `npm run test:integration` | 跑集成测试（真 Express + 内存版 PostgREST，不需要连 Supabase） |
| `npm run verify:sql` | 在本机拉起真 PostgreSQL 19，把 `schema.sql` + 全部迁移跑一遍并断言约束（35 条） |
| `npm run check:secrets` | 扫描已跟踪文件里像真密钥的串；有签名材料被跟踪会直接 exit 1 |
| `npm run dev:mock` | 启动本地假后端（127.0.0.1:8787，内存数据，两个演示账号） |
| `npm run build:mobile` | 构建 Web 并同步到 Android 工程（会先跑 `check:native-env`） |

## 持续集成

`.github/workflows/ci.yml` 在每次 push 到 `main` 和每个 Pull Request 上跑同一套门禁：
strict 类型检查、后端全部 js 的语法检查、单元测试、文本编码检查、生产构建，
外加两条专项断言——构建产物不得再引用任何运行时 CDN（Tailwind/字体/esm.sh），
以及 `check:native-env` 在缺配置时必须失败、在配置正确时必须通过。
本地想提前自查，按同样顺序跑上面这几条命令即可。
| `npm run android:sync` | 仅同步 Capacitor 到 Android |
| `npm run android:open` | 用 Android Studio 打开工程 |

## 部署（Vercel）

本仓库支持前后端同域部署，详细文档见：

- `DEPLOY_VERCEL.md`

关键点：

- `vercel.json` 已配置 `/api` 路由到 `api/index.js`
- 前端采用 SPA fallback 到 `index.html`
- 生产环境变量必须在 Vercel 项目中配置

## Android 打包（XLGift）

> 当前 Android 应用展示名已统一为：`XLGift`

前置条件：先按上文配好 `.env.production` 里的 `VITE_API_BASE_URL_MOBILE`，
否则 `build:mobile` 会在环境校验这一步直接失败（这是有意的，避免打出连不上后端的包）。

### Debug APK

```bash
npm run build:mobile
cd android
./gradlew assembleDebug
```

Windows PowerShell 可用：

```powershell
npm run build:mobile
cd android
.\gradlew assembleDebug
```

输出示例：

- `android/app/build/outputs/apk/official/debug/app-official-universal-debug.apk`
- `android/app/build/outputs/apk/huawei/debug/app-huawei-universal-debug.apk`
- `android/app/build/outputs/apk/xiaomi/debug/app-xiaomi-universal-debug.apk`

### Release APK

```bash
npm run build:mobile
cd android
./gradlew assembleOfficialRelease
```

输出示例：

- `android/app/build/outputs/apk/official/release/app-official-universal-release.apk`

## 常见问题排查

### `Cannot GET /`

这是后端根路由现象，不是前端地址。请访问前端 `http://localhost:5173`。

### 登录时报 500

优先检查：

1. 后端是否运行在 `8787`。
2. `backend/.env` 是否缺少必填变量。
3. Supabase 表结构是否已执行。

### 头像改了但刷新后恢复

1. 确认后端启用了图片存储：`IMAGE_STORAGE_ENABLED=true`。
2. 确认 Supabase Storage bucket 存在。
3. 确认后端日志没有上传失败报错。

### 前端连不上后端

1. 确认 `vite.config.ts` 代理目标是 `http://localhost:8787`。
2. 确认前端实际访问的是 `http://localhost:5173`。
3. 如果改过端口，需同时改前端代理和后端 `PORT`。

## 已知限制

### 按 IP 的限流在 Serverless 上不生效

`backend/src/app.js` 用 `express-rate-limit` 做的限流（`/api` 100 次/分、`/api/auth` 30 次/分、
登录与验证码等敏感接口 5 次/分）计数存在 **Node 进程内存**里。部署到 Vercel 后每个
lambda 实例各有一份计数，实例还会随时冷启动，所以这些限制在生产环境基本形同虚设。
`appRoutes.js` 里的 POST 去重同理。

真正拦得住的是**验证码尝试次数**：它记在数据库 `email_verifications.attempts` 上，
并通过 `consume_verification_attempt` 这个 Postgres 函数在单条 UPDATE 里原子自增，
所以并发请求会被行锁串行化，5 次上限是硬上限（修复前 50 个并发请求能全部通过校验）。

如果以后要对外发布、需要真正按 IP 限流，有两个方向：

- 接一个跨实例共享的存储（如 Upstash Redis），`express-rate-limit` 有现成 store 适配；
- 或把敏感接口的计数也搬到数据库（和验证码尝试次数一样的做法），代价是每次请求多一次往返。

### 字体只自托管拉丁字形，中文走系统字体

`index.tsx` 通过 `@fontsource` 自托管了 Plus Jakarta Sans（400–800）与 Caveat
（400–700）的 **latin 子集**，合计约 260 KB，`dist` 里已经没有任何外部 URL，
APK 完全离线可用。

中文字体（Noto Sans SC）**故意不打包**：整套中文字体有几十 MB，会把 APK 撑爆。
`tailwind.config.js` 的 `fontFamily` 与 `index.css` 的 body 字体栈都显式列出了平台
字体作为回退——Android 自带 Noto Sans CJK、Apple 平台是 PingFang SC、Windows 是
微软雅黑。这些系统字体在各自平台上的渲染与 hinting 都比打包一个 webfont 更好，
而且零字节成本。

### 「想你了」推送要自己生成 VAPID 密钥

服务端代码（订阅、投递、410 清理、冷却）与 Service Worker 的 `push` 事件都已经就位，
但仓库里**故意不带任何密钥**——`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` 留空时，
`/api/push/public-key` 返回 503、界面提示「服务端还没配置通知密钥（VAPID）」，
其余功能照常可用。

```bash
npx web-push generate-vapid-keys   # 一对公/私钥
# 把公钥、私钥填进 backend/.env：
# VAPID_PUBLIC_KEY=...
# VAPID_PRIVATE_KEY=...
# VAPID_SUBJECT=mailto:you@example.com
```

另有两条实现层面的取舍：

- 「戳一下」的冷却计数放在 Node 进程内存里（`backend/src/push.js` 的 Map），
  单实例语义。部署成多实例后同一个人可能在每个实例上各被戳一次。
  要严格，得把 `last_nudge_at` 落到 `push_subscriptions` 或单独的表里。
- iOS 必须先「添加到主屏幕」才允许订阅推送，这是 Safari 的限制，不是代码问题。

### 「拇指之吻」用轮询而不是 WebSocket

两人同时按下的判定靠前端每 800 ms 轮询一次 `GET /api/thumbkiss/:id`（等待邀请时是 2 s）。
这样做的好处是不用改后端基础设施（Vercel 的 Serverless 不适合常驻 WebSocket），
代价是最多 0.8 秒的感知延迟，以及后台标签页会被浏览器降频。
真要压到毫秒级，得把后端换成支持 Realtime 的方案（Supabase Realtime 或者独立 WS 服务）。

### 日记没有「对方正在输入」锁

开发建议里提到过并发编辑同一天日记的冲突问题。当前实现是「谁最后保存算谁的」，
没有乐观锁也没有 presence 提示。两个人的日记本来就是各写各的（私密条目只有作者能读），
所以实际撞车概率很低；如果以后要做共同编辑，需要给 `diary_entries` 加版本号。

### 模糊健康模式是「服务端脱敏」，不是「数据不落库」

开启后，伴侣从 `/api/mood` 与 `/api/period-tracker` 拿到的响应里，
`note` 被置空、负面心情被统一成 `care_needed`、经期字段被清空只留 `needsCare: true`。
也就是说敏感信息**仍然存在你自己的记录里**，只是不会通过接口交给对方。
这不等于端到端加密：能直连数据库的人仍然看得到原始内容。

## 仓库结构（简要）

```text
.
├─ api/                      # Vercel Serverless 入口
├─ backend/                  # Express + Supabase
│  ├─ src/
│  └─ supabase/
├─ components/               # 通用组件
├─ pages/                    # 页面层
├─ utils/                    # 工具与缓存
├─ android/                  # Capacitor Android 工程
├─ App.tsx                   # 应用入口
├─ context.tsx               # 业务数据上下文
├─ authContext.tsx           # 认证与通知上下文
└─ README.md
```

## 说明

- 该项目当前以私有业务场景迭代为主，文档会持续更新。
- 如用于商店上架，请先完成签名、隐私政策、合规与压力测试。
