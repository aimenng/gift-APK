<div align="center">

# GIFTS · 我们的小世界

**两个人的私人空间：一起走到第几天、留下哪些瞬间、今天心情如何。**

照片回忆 · 纪念日倒数 · 私密日记 · 共同愿望 · 每日心情 · 拇指之吻 · 专注计时

[![CI](https://github.com/aimenng/gift-APK/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aimenng/gift-APK/actions/workflows/ci.yml)
[![AI Code Review](https://github.com/aimenng/gift-APK/actions/workflows/ai-code-review.yml/badge.svg?branch=main)](https://github.com/aimenng/gift-APK/actions/workflows/ai-code-review.yml)
![React](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178c6?logo=typescript&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres-3ecf8e?logo=supabase&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-hkg1-000000?logo=vercel&logoColor=white)

**[在线体验 →](https://www.scu.codes)**

</div>

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/landing.jpg" alt="封面：在一起第几天" /></td>
    <td width="33%"><img src="docs/screenshots/timeline.jpg" alt="时光相册与纪念日节点" /></td>
    <td width="33%"><img src="docs/screenshots/features.jpg" alt="更多功能" /></td>
  </tr>
  <tr>
    <td align="center"><sub>封面：在一起第几天，一打开就在跳</sub></td>
    <td align="center"><sub>时光相册：回忆与纪念日排在同一条时间线上</sub></td>
    <td align="center"><sub>更多功能：日记、愿望、心情、拇指之吻</sub></td>
  </tr>
</table>

---

## 这是什么

一个只属于两个人的小站。没有关注、没有推荐、没有信息流，打开就是**你们**：在一起多久、有哪些值得记住的日子、
今天彼此心情怎么样。所有内容默认只在两个人之间可见，退出登录后连封面都看不到具体数字。

它最初是给一个人做的礼物，所以每个界面都按"两个人一起看会不会开心"来设计，而不是按"功能清单是否齐全"。

### 三条设计取向

| 取向 | 具体做法 |
| --- | --- |
| **私密优先** | 绑定关系之外的账号在服务端就查不到数据；私密日记连伴侣也读不到；健康相关细节可整体模糊化 |
| **一眼就暖** | 封面只有倒计时与两张头像；颜色走奶油/鼠尾草的低饱和；动效克制，不做炫技 |
| **手机上真的能用** | 移动优先布局、PWA 可加到主屏、图片上传前本地压缩、弱网下乐观更新与重试 |

---

## 功能

### 记录你们

- **时光相册** —— 带日期与标题的照片记忆，支持多选批量上传、翻转角度、按年份/时间轴两种视图浏览
- **纪念日节点** —— 生日、在一起的日子、第一次……自动算「还有几天」与「已经过去几天」
- **日记本** —— 每天一条，可标心情；**默认私密**，对伴侣也不可见
- **每日心情** —— 五种心情一键上报，同一天覆盖更新

### 陪伴你们

- **拇指之吻** —— 两人同时按住屏幕，双方都按下时同时振动，模拟隔着距离的一次心跳
- **愿望清单** —— 想一起做的事，可带链接、可勾选完成
- **专注计时器** —— 番茄钟 + 共同专注时长统计
- **想你了** —— 一条轻推送给对方（Web Push，需对方在手机上允许通知）

### 照顾你们

- **经期 & 情绪** —— 记录周期与当天状态
- **模糊健康模式** —— 打开后，对方只看到「需要照顾」这一个信号，具体情绪与经期细节在**服务端就被隐去**
- **主题切换** —— 明/暗两套配色，夜里看不刺眼

---

## 技术架构

```
浏览器 / PWA
   │  React 19 + TypeScript + Tailwind（Vite 构建，按需分包）
   ▼
Vercel（香港 hkg1）
   ├── 静态资源：SPA + 长缓存 headers
   └── /api/*  →  Express 函数（Node 24）
                    │
                    ▼
              Supabase（Postgres 17 + Storage）
                    ├── 业务表：users / memories / events / diary_entries / wishes …
                    ├── Storage：照片原图
                    └── RLS 全表开启，服务端持 service_role 访问
```

**为什么这样分**：前端负责渲染、交互和请求校验，Express 根据认证身份计算共享范围并限制写入所有权；
绑定生命周期使用数据库事务同时维护双方关系、请求与设置。共享范围、作者权限与数据库约束需要共同验证，分层本身不是权限正确性的证明。

- 认证：邮箱验证码注册 → JWT（`JWT_SECRET` 签名，带 `token_version` 可强制失效）
- 图片：上传前本地压到 1.3–2.2 MB、最长边 1280–1440，再进 Storage
- 头像：**不随每个接口重复下发**，改为 `/api/avatars/:id?v=指纹&t=签名` 的外链，可长缓存
- 实时：轮询 + 可见性触发（`visibilitychange` / `focus` / `online`），15 秒节流、60 秒兜底
- 跨标签页：`BroadcastChannel` + `localStorage` 兜底，登录/退出在一处发生，其他标签页自动跟上

---

## API 一览

所有业务接口都在 `/api` 下，除注册/登录/健康检查外都要求 `Authorization: Bearer <token>`。
返回体统一是 `{ ... }` 直给，错误是 `{ error: '人话说明' }` + 合适的 HTTP 状态码。

| 分组 | 端点 | 说明 |
| --- | --- | --- |
| 账号 | `POST /auth/register/request-code` · `POST /auth/register/verify` | 邮箱验证码注册（对外文案统一，防邮箱枚举） |
| | `POST /auth/login` · `GET /auth/me` · `PATCH /auth/profile` | 登录、取当前用户、改昵称头像 |
| | `POST /auth/password/request-reset-code` · `POST /auth/password/reset` | 找回密码 |
| 绑定 | `POST /settings/connect` · `POST /settings/disconnect` | 用邀请码建立/解除绑定 |
| | `GET /bindings/pending` · `POST /bindings/:id/respond` | 待确认请求与同意/拒绝 |
| 回忆 | `GET/POST /memories` · `PATCH/DELETE /memories/:id` · `POST /memories/batch` | 单条与批量上传 |
| 纪念日 | `GET/POST /events` · `PATCH/DELETE /events/:id` | 生日、在一起的日子等 |
| 陪伴 | `GET/POST /diary` · `PATCH/DELETE /diary/:id` | 日记（默认私密） |
| | `GET/POST /wishes` · `PATCH/DELETE /wishes/:id` · `GET /wishes/preview` | 愿望清单与链接预览 |
| | `GET/POST /mood` · `DELETE /mood/:date` | 每日心情（同一天覆盖） |
| | `POST /thumbkiss/initiate` · `GET /thumbkiss/pending` · `POST /thumbkiss/:id/press` | 拇指之吻会话 |
| 专注 | `GET/PATCH /focus/timer-state` · `GET /focus/stats` · `PATCH /focus/stats/complete-session` | 番茄钟与统计 |
| 健康 | `GET /period-tracker` · `PATCH /period-tracker/:date` | 经期记录（受模糊健康模式约束） |
| 通知 | `GET/POST/DELETE /notifications` · `PATCH /notifications/:id/read` · `PATCH /notifications/read-all` | 站内通知 |
| 推送 | `GET /push/public-key` · `GET /push/status` · `POST /push/subscribe` · `POST /push/nudge` | Web Push 订阅与「想你了」 |
| 其它 | `GET /app/state` · `PATCH /settings` · `PATCH /settings/privacy` | 首屏聚合、开始日期、隐私开关 |
| | `GET /avatars/:userId?v=&t=` | 签名头像，公开可缓存一年 |
| | `GET /api/health` | 存活检查，不鉴权 |

---

## 目录结构

```
├── src/
│   ├── app/                    # 应用外壳：App、Layout、导航、全局数据 Context
│   ├── features/               # 按领域切分的页面与组件
│   │   ├── auth/               #   封面、登录注册
│   │   ├── connection/         #   邀请码绑定
│   │   ├── timeline/           #   时光相册、回忆卡片、上传
│   │   ├── anniversary/        #   纪念日
│   │   ├── focus/              #   专注计时
│   │   ├── profile/            #   我的、编辑资料、设置卡片
│   │   ├── diary/ wishes/ mood/ thumbkiss/ period/ notifications/
│   │   └── ...
│   └── shared/                 # 跨领域：types、常量、通用 UI、工具
├── backend/
│   └── src/
│       ├── routes/
│       │   ├── authRoutes.js   # 注册/登录/验证码/资料
│       │   └── app/            # 业务路由，按领域一个文件
│       ├── services/           # 业务逻辑与查询（appServices.js）
│       ├── mappers.js          # DB 行 → API 形状
│       └── avatarUrl.js        # 头像签名与外链
├── backend/supabase/           # schema.sql + migrations/
├── scripts/                    # 测试、校验、联调、迁移工具
└── docs/                       # 架构、部署、验收、平台状态
```

聚合 Context 保留公开 API，云读取、回忆、纪念日、关系和通知已按职责拆出 hooks；会话 Provider 仍协调领域缓存，详见 [架构说明](<docs/ARCHITECTURE.md>)。共享请求校验覆盖 [日记](<shared/contracts/diary.js>)、[愿望](<shared/contracts/wishes.js>)、[心情](<shared/contracts/mood.js>)，不代表全栈类型化。工程证据见 [重审记录](<docs/ENGINEERING-REVIEW.md>)，分阶段操作见 [发布清单](<docs/RELEASE-CHECKLIST.md>)。

---

## 本地开发

完整开发与验证以 Node 24 LTS 为基线，与 CI 保持一致。

```bash
npm ci                 # 安装依赖（锁定版本）
cp .env.development .env.local   # 前端默认走 /api 代理
npm run dev            # 只起前端，接口打到线上或本地后端
```

跑完整栈（前端 + 本地 Express）：

```bash
npm run dev:full       # 需要 backend/.env 里有 Supabase 与 JWT 配置
```

纯前端调试、不想连数据库时，用 mock 服务：

```bash
npm run dev:mock       # 内存演示数据 + 真实 Express，不接生产数据库
```

### 环境变量

前端（`VITE_` 前缀会被打进包里，**只放公开值**）：

| 变量 | 用途 |
| --- | --- |
| `VITE_API_BASE_URL` | Web 端接口前缀，默认 `/api` |
| `VITE_API_BASE_URL_MOBILE` | 原生壳里的绝对地址 |
| `VITE_ENABLE_VERCEL_INSIGHTS` | 设为 `false` 可关掉 Vercel Analytics |
| `VITE_ENABLE_SPEED_INSIGHTS` | 设为 `true` 才加载 Speed Insights |

后端（`backend/.env` 或平台环境变量）：

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | ✅ | 服务端访问数据库与 Storage |
| `JWT_SECRET` / `JWT_EXPIRES_IN` | ✅ | 会话签名与有效期 |
| `SMTP_HOST/PORT/USER/PASS/FROM` | ✅ | 注册验证码邮件 |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | 推送必填 | 缺失时推送接口返回 503，其余功能不受影响 |
| `MAX_IMAGE_BYTES` | 可选 | 单图上限，默认 10 MB |
| `BACKEND_FIXED_INVITE_CODES` | 可选 | 固定邀请码，仅开发环境使用 |

---

## 数据库

```bash
# 临时 PostgreSQL 17.6，跑全部迁移并断言结构
npm run verify:sql

# 已显式设置目标和该项目连接配置后，只读迁移计划
npm run db:migrate -- list
```

迁移要求显式 `MIGRATION_TARGET`、`SUPABASE_PROJECT_REF` 与对应连接，写入还要求 `CONFIRM_PROJECT_REF` 精确匹配。预览工作流仅使用独立预览配置，不自动回退生产。

迁移文件名为 `migration_YYYYMMDD_描述.sql`；每个文件与 canonical 账本在同一事务中提交，重放/并发仅执行一次，兼容旧账本的完整文件名。`list` 不建表；`bootstrap` 仅限已审计截止文件，不代替实际迁移。配置、命令与回执见 [发布清单](<docs/RELEASE-CHECKLIST.md>)。

---

## 质量门

本地完整入口：`npm run verify`。原有测试全部保留，新增回归与流程变更独立记录；静态扫描通过不代表行为正确。

| 命令 | 覆盖内容 |
| --- | --- |
| `npm run verify` | 类型、全部测试、静态守卫与生产构建；失败立即停止 |
| `npx tsc --noEmit` / `npm run typecheck:contracts` | 前端 strict 类型 / 前后端共享契约 strict 类型 |
| `npm run build` | Vite 生产构建；类型检查由独立步骤负责 |
| `npm run test:unit` | 分页、隐私纯函数、链接解析、头像签名、待发送专注会话 |
| `npm run test:integration` | 真实 Express + HTTP 数据模拟层，覆盖既有鉴权和业务行为 |
| `npm run verify:sql` | 临时真实 PostgreSQL，执行全部迁移和原有结构/约束断言；必须输出完成标记 |
| `npm run test:engineering` | 会话隔离；日记/愿望/心情 HTTP 契约；真实 React 视图竞态与 Provider CRUD；真实 PG 绑定和迁移并发/回滚；CLI 重放 |
| `npm run check:api` / `npm run check:dead` / `npm run check:undefined` | 路径与方法对齐 / 启发式死码 / 后端未定义标识符 |
| `npm run check:secrets` / `npm run check:text-encoding` | 被跟踪文件的凭据模式扫描 / 编码检查 |
| `npm run review:local` | 仓库自带的差异审查规则；不替代行为回归 |

首次数据库验证会准备平台 PostgreSQL 运行时，之后复用本地缓存；测试数据全部临时生成。普通页面演示可用内存 mock，关系事务则在真实数据库回归里验证。

[CI 工作流](<.github/workflows/ci.yml>) 保留原有检查并新增共享契约与行为回归。分支保护要求 `Typecheck, build and test` 与 `Review`；本地通过、远程 CI 通过与生产已发布是三个独立状态。

**AI 审查**：`.github/workflows/ai-code-review.yml` 会在 PR 上生成一条带 `<!-- ai-review-bot -->` 标记的评论，
再次提交时更新同一条而不是刷屏。规则层覆盖硬编码密钥、生成物入库、乱码、`debugger`、迁移命名、依赖与锁文件不一致等；
配了 `OPENAI_API_KEY` 时会额外补一段语义审查，没配就只跑规则，不影响结论。

---

## 部署

线上跑在 Vercel，域名 `www.scu.codes`（`scu.codes` 301 到 www），函数区域 `hkg1`。

```bash
npm run check:platform   # 读 Token，检查项目、域名、环境变量、健康检查
```

- 静态资源：`/assets/*` 一年 immutable；`/index.html`、`/sw.js` 不缓存，发版即生效
- 路由：`vercel.json` 用 `rewrites`（`/api/*` 先匹配，其余回落 SPA）
- 自动部署：push 到 `main` 触发生产部署，PR 触发预览环境
- 平台细节与凭证位置见 [docs/LIVE_STATUS.md](docs/LIVE_STATUS.md)、[docs/DEPLOY_VERCEL.md](docs/DEPLOY_VERCEL.md)

<details>
<summary>线上实测（2026-12-07）</summary>

| 指标 | 数值 |
| --- | --- |
| 首屏主包 | 53.95 kB / gzip 19.31 kB |
| 样式 | 121.9 kB / gzip 20.7 kB |
| `GET /api/app/state` | 5,758 B（优化前 1,476,744 B） |
| `GET /api/auth/me` | 794 B（优化前 304,302 B） |
| `/api/health` | 415–545 ms（香港节点） |

</details>

---

## 移动端

- **PWA**：已在 `index.html` 声明 `manifest` 与图标，手机浏览器可「添加到主屏幕」，离线壳可打开
- **Web Push**：支持该能力的浏览器中，用户主动订阅后接收「想你了」；通知权限可选，站内通知照常使用
- 当前维护范围是网页与 PWA；仓库保留历史原生壳，暂不构建或发布

---

## 常见问题

**打开 `gift-apk.vercel.app` 跳去 vercel.com 登录？**
项目开了 Vercel Authentication 保护，但只作用于 `*.vercel.app` 域名；自定义域名 `www.scu.codes` 不受影响。

**注册收不到验证码？**
为了不泄露"邮箱是否已注册"，接口对任何邮箱都返回同一句提示。投递失败只会出现在服务端日志里，
所以先看垃圾箱与邮箱服务商后台。

**换了设备登录，数据还在吗？**
在。数据在 Supabase，登录后按绑定关系拉取；本地只缓存 token。

**可以多人用吗？**
一个账号只能绑定一个人。解绑后原来的数据仍在，但对方不再可见。

---

## 约定

- 提交信息用中文写"做了什么"，一次提交只做一件事
- 新功能必须带测试，改动数据库必须带迁移文件
- 涉及权限的查询一律走 `buildSharedUserIds`，不要在路由里手写过滤条件
- 头像、图片等大字段不要直接塞进业务响应，走外链与长缓存

## License

个人项目，未附开源协议。取用代码前请先开 issue 说明用途。
