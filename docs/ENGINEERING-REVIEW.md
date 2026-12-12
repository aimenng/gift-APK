# 网页工程重审与渐进改造

## 目标与状态（2026-12-08）

保留 React/Vite、Express、Supabase 和既有网页/PWA 功能，从零设计的角度检查现状，再用行为证据逐步改造；不以换框架或增加文件数代替可靠性。分支为 `refactor/engineering-foundation`，基线 `6b17ef8`。

- 第一阶段：会话隔离、日记契约、绑定数据库事务、验证入口。
- 第二阶段：愿望/心情契约，弹窗异步生命周期，按职责拆分 Context，认证与通知解耦，显式隔离的预览迁移工具。
- 用户已同意提交、推送、创建 PR、调整迁移工作流及代办独立预览配置；独立预览库与 GitHub Preview 已配置，Session pooler 两段 TLS 实连通过。生产迁移、合并 main 和生产发布仍须另行确认。
- 本地验证、独立 Supabase 预览、远程 CI、新版生产验收分别记录。合成数据和本地 PG 通过不冒充生产验证。

## 执行合约

- 网页/PWA；保留真实数据；回归使用合成账号、内存 API 与临时数据库，不用真实账号写测。
- 保留原有测试、审查规则、静态守卫及门槛。新增反例先复现，再修业务。
- 保留公开 `useApp` / `useAuth` API；抽取真实职责，而非只搬常量或制造转发壳。
- 私人 API 默认 `private, no-store`；签名头像是明确公共缓存例外。写请求不自动重试。

## 实证发现 → 修复

| 证实的问题 | 实现 | 对应回归 |
| --- | --- | --- |
| 退出/换号后的旧响应、同 token 重新登录、跨标签 ABA、取消信号与 Headers 合并缺口 | 请求固定 token + 会话版本，响应后再检查；同页/跨页统一失效；旧 finally 不释放新请求槽 | [会话回归](<../scripts/test-engineering-session.mjs>) 14 项 |
| 缓存清理后旧请求回填，账号或伴侣切换后串缓存 | 领域缓存增加失效版本；预览缓存也按会话隔离，仅缓存成功 metadata，短时失败可重试 | 会话回归与 [React 回归](<../scripts/test-engineering-ui.mjs>) |
| 日记 null/缺失隐私标记被当共享；PATCH 忽略清空心情 | 只有显式 false 才共享；数据库先限可见范围再分页；共享请求 schema 区分遗漏/null/空值；作者限定写入 | [日记 HTTP 回归](<../scripts/test-engineering-diary.mjs>) 16 项 |
| 绑定多次 HTTP 写入与补偿在竞争下破坏关系 | 数据库事务统一更新双方、请求和设置；通知在提交后；缺 RPC 返回 503；页面伴侣快照阻止旧页面误解绑新关系 | [真实 PG](<../scripts/test-engineering-bindings.mjs>) 12 项、[HTTP→RPC](<../scripts/test-engineering-binding-http.mjs>) 8 项 |
| 愿望链接类型/协议/长度不统一，显式异协议被补成 https，含凭据链接被接收 | 前后端执行同一 schema；保留裸域名/host:port 输入；规范化后再查长度与协议，排除 userinfo | [愿望 HTTP 回归](<../scripts/test-engineering-wishes.mjs>) 22 项、React 回归 |
| 心情备注静默截断、非日期格式被接收，前端没有清空备注入口 | 前后端执行同一 schema；备注上限 500，空备注保存为 null，日期严格校验 | [心情 HTTP 回归](<../scripts/test-engineering-mood.mjs>) 16 项、React 回归 |
| 关闭重开弹窗或切换关系/日期后，旧保存清新草稿、旧 GET 覆盖新视图、旧锁堵新写 | [视图代际守卫](<../src/shared/hooks/useViewScope.ts>) 同时检查视图、挂载与会话；请求/写锁归属代际，旧完成不操作新视图 | React 初批 10 项先全部失败；修复后连同新增用例共 15 项通过 |
| A 的隐私修改失败把 B 的新状态回滚；聚合 Context 混合读取、CRUD 和关系写入 | [数据 hooks](<../src/app/data/useCloudAppState.ts>) 按云读取、回忆、纪念日、关系拆分；每次 await 后检查操作会话，旧操作不回滚新状态；原 Context 为兼容 facade | React 回归覆盖隐私竞态、回忆 CRUD、413 批量拆分、纪念日与设置 |
| 通知接口失败让有效认证快照丢失；注册恢复退避后仍登录旧账号 | [通知 hook](<../src/features/notifications/useNotifications.ts>) 独立状态与命令；通知失败不推翻认证；每次退避后检查会话 | 真实 AuthProvider 两项反例先红后绿，包含在 React 回归中 |
| SQL 测试断言未执行却退出 0 | 可用端口、原生 PG 生命周期、watchdog 与明确终态；保留原断言 | [原 SQL 验证器](<../scripts/verify-db-migration.mjs>) 36 项 |
| 迁移 list 改结构、默认生产、SQL 与账本分事务、版本名不一致、bootstrap 全量跳过 | [迁移核心](<../scripts/lib/migrationPlan.mjs>) 显式目标与精确确认；纯 SELECT 列表；单文件与账本同事务、并发锁与规范化 ID；bootstrap 限已审计截止文件 | [迁移回归](<../scripts/test-engineering-migrations.mjs>)，包含真实 CLI 初始化、15 个仓库迁移与重放 |
| 独立 Supabase Session pooler 实连报 `SELF_SIGNED_CERT_IN_CHAIN`；新库默认未强制上游 TLS | [客户端 TLS 配置](<../scripts/lib/postgresTls.mjs>) 为 Supabase 主机加入指纹固定的官方公开 CA；移除 URI 的全部 TLS 覆盖项，始终校验证书和主机名；仅新预览启用平台 SSL enforcement | 迁移回归新增 3 项，共 18 项通过；独立预览实连的客户端、证书与数据库端 TLS 均为 true |

### SQL“空绿”根因与版本边界

Windows 保留端口区间 `55357–55456` 覆盖旧固定端口 `55432`。PG 启动报 `Permission denied`，包装库启动拒绝值为空、清理挂住，其全局 beforeExit hook 又强制退出 0，断言没有运行。

现在由操作系统分配 loopback 可绑定端口，直接管理 initdb/pg_ctl。使用 PostgreSQL **17.6**，与已知生产 17.6 系列对齐；`embedded-postgres@17.6.0-beta.15` 的 beta 是封装包版本，实际 `SHOW server_version` 为 17.6。首次下载平台运行时，后续复用缓存。临时本机 PG 不是 Supabase 平台、网络与生产权限的替代证明。

## 验收覆盖与剩余项

| 领域 | 已覆盖 | 尚待单独验证 |
| --- | --- | --- |
| 认证/通知 | 既有防枚举；身份/缓存失效；真实 React 认证与通知失败隔离；注册恢复竞态 | 注册邮件真实投递、系统通知送达和全部权限组合 |
| 绑定/隐私 | 真实 PG 并发、回滚与角色执行；真实 Express/SDK/HTTP→RPC；旧页面解绑意图 | 独立平台库的当前 SHA 迁移、新版线上 E2E |
| 愿望/日记/心情 | 共享请求契约、权限/空值/协议/长度/日期；真实组件关闭重开、切关系/日期与旧完成 | 全设备浏览器交互、完整响应 schema |
| 回忆/纪念日/设置 | 原分页/去重测试；拆分后真实 Provider CRUD、批量 413 递归、隐私回滚 | 真上传、图片失败恢复和全部表单组合 |
| 专注/健康/PWA | 保留统计、队列、脱敏、推送开关与订阅回归；领域缓存失效 | 长时后台、多设备并发、真机推送 |
| 工程/发布 | 前端与共享 schema strict 检查；迁移 CLI 原子性及隔离；原有检查门槛保留 | 全后端 strict TypeScript、远程 CI 与生产发布 |

## 可重复验证

```bash
npm ci
npm run verify
```

10 个步骤包含：前端 strict 类型、共享契约 strict 类型、后端 no-undef、原 unit/HTTP/SQL、新增行为回归、路径/方法静态对齐、死码、编码、tracked secret 扫描、生产构建。路径对齐不是响应/权限证明；共享请求 schema 目前覆盖日记、愿望、心情，不代表全栈类型化。

- 原测试：unit `146`、HTTP `146`、SQL `36`。
- 第二阶段初次完整运行的新回归：session `14`、diary `16`、binding SQL `12`、binding HTTP `8`、wishes `22`、mood `16`、React `15`、migration controls `15`，共 `118` 项；不累计重复运行次数。其后补充 3 项 TLS 回归，当前迁移回归为 `18` 项。
- 初次完整运行：原测试 `328` 项 + 新回归 `118` 项，共 `446` 项通过，10 步终态 `VERIFICATION_COMPLETE steps=10 failed=0`。最终日志为本地 `.cache/engineering-review-20261208/final-verification.log`，主入口 gzip `21.99 kB`，低于 `25 kB` 预算。暂存后的 JavaScript 语法、工作流 YAML 与预览配置绑定也已检查通过。
- 第一阶段浏览器验收仅覆盖演示日记新增/编辑/清心情等明确步骤。第二阶段 React 回归使用真实组件与 jsdom、合成 HTTP，不冒充完整真实浏览器或生产验收。
- 已知非阻断提示：Browserslist 数据旧、上游 Zod pure 注释位置被 Rollup 忽略；凭据扫描的 9 个 MEDIUM 命中已逐项读源核对，为 4 个本地测试 JWT 字符串、4 个合成数据库 URL 和 1 个 SMTP 是否设置/长度的打印模板。没有真实凭据值或 HIGH 命中，未扩大扫描豁免或屏蔽检查。

## 迁移与发布

详细配置、命令、证据和回滚顺序见 [发布清单](<./RELEASE-CHECKLIST.md>)。

独立预览实测 `SHOW server_version` 为 **17.12**，与已知生产元数据和本地 17.6 同属 PostgreSQL 17，但不是相同小版本。使用公开 Supabase CA 的方式遵循[官方说明](https://supabase.com/docs/guides/platform/ssl-enforcement)；证书[原始下载地址](https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt)通过 HTTPS 获取，指纹固定在 TLS 模块，有效期至 2031-04-26。仅当前数据库客户端信任它，不修改操作系统证书库；证书过期或指纹变化时检查会失败，须重新审计更新。实际凭据仅保存在被 Git 排除、当前 Windows 用户 DPAPI 加密的本机目录与 GitHub Preview Secret，仓库不保存实际密码或连接 URI。

1. 在独立 Supabase 预览库执行当前提交的迁移，保存 SHA、SQL manifest、账本、行数与 RPC 权限回执。
2. 同一提交通过 PR 远程 CI；预览失败不进入生产发布。
3. 用户另行确认生产操作后，先备份和生产增量迁移，再发布后端与网页，检查 schema cache/RPC、普通功能与数据归属。
4. 应用回退使用上一发布；新增函数先保留，不自动删除或回写真实数据。旧后端有旧绑定竞争缺陷，仅作临时回退。

当前生产未变。新关系迁移只增函数、权限与账本；函数被调用时才修改对应关系。旧网页不带预期伴侣快照仍兼容，意图保护以更新后的网页为准。

## 后续路线

继续逐领域推广请求/响应 schema；依据证据决定查询库与实时机制；澄清重绑后的历史共享产品规则再设计空间实体。Context 现已拆出稳定职责，但云同步和认证编排仍有复杂度，后续保持行为回归后再拆；不机械追求文件行数。

## 2026-12-10 深夜审计：13 领域路由全量复查与四项缺陷修复

睡前授权下完成 13 个领域路由全文复读（diary/mood/wishes 早前已契约化；bindings 为 RPC 薄适配层）。确认无缺陷的领域：focus（timer-state 全字段校验+RPC 事务）、period（日期/白名单/归属）、settings（disconnect 意图守卫+RPC）、memories（图链校验+去重+清理）、state、push（endpoint 改绑+429 倒计时+脱敏 reason）。发现并修复四项：

| # | 缺陷 | 修复 | 状态 |
| --- | --- | --- | --- |
| 1 | `POST /thumbkiss/:id/press` 无会话成员校验——任意合法用户可对任意 session id press（水平越权） | press 前比对 `initiator_id/receiver_id`，非参与者 403；`test-couple-features.mjs` 新增 tokenC 越权 press 断言 | 已修，回归通过 |
| 2 | thumbkiss press 只查 `status==='expired'`，`expires_at` 时间已过但状态未翻转的会话仍可 press | press 前校验 `expires_at < now`：先翻转 status='expired' 再 400；mock `mutate()` 时间拨快反例断言 | 已修，回归通过 |
| 3 | `POST/PATCH /events` 的 image 字段无长度/格式校验，任意字符串直入库 | `normalizeEventImage()`：非字符串/长度>2048/前缀不在 `/api/images/`、`/api/avatars/`、`https://` 白名单均 400；空串放行 | 已修，回归通过 |
| 4 | `POST /notifications` 缺 title/message 长度上限 | `NOTIFICATION_TITLE_MAX_LENGTH=120` / `NOTIFICATION_MESSAGE_MAX_LENGTH=500`，trim 后空白与超长均 400 | 已修，回归通过 |

配套：`scripts/lib/mockSupabase.mjs` 新增 `mutate(name, transform)` 测试钩子（内存行时间拨快等不可从 HTTP 触达的路径）。修复后 `npm run verify` 十步全绿：原 328 项 + 新回归（含本轮新增 2 项断言，couple-features 由 86→88）+ SQL 36 项，`VERIFICATION_COMPLETE steps=10 failed=0`。

## 2026-12-10 Codex P2 评审意见全量清偿

PR #11 的 Codex 评审线程共提出三条 P2，全部以"先红后绿"方式修复并补回归：

| # | 评审位置 | 问题 | 修复 | 回归 |
| --- | --- | --- | --- | --- |
| 1 | `scripts/lib/migrationCli.mjs:8` | `DATA_TABLES` 用了 `focus_sessions`/`focus_daily_stats`/`daily_moods` 三个错误表名（实际 schema 为 `focus_stats`、`daily_mood_entries`），`countData()` 对不存在的表静默跳过 → `existingRowCountsUnchanged` 恒为真（false-positive） | `DATA_TABLES` 改为真实表名并 `export`；`test-engineering-migrations.mjs` 新增"every DATA_TABLES entry exists in the fully initialized schema"断言（19 项迁移回归） | 已绿 |
| 2 | `src/features/focus/focusStatsCache.ts:73` | 恢复倒计时完成（`updateFocusStatsCache`）作废统计读请求时，`.catch` 直接重抛 AbortError → Focus.tsx `!cached` 分支把刚完成的统计重置为空 | `.catch` 改为同用户且缓存存在时返回当前缓存（乐观值），登出/换号仍重抛 | session 回归新增"stats read superseded by a completed session keeps the updated totals" |
| 3 | `src/features/focus/focusTimerStateCache.ts:73` | 同款：用户启动/修改计时器作废读请求后 AbortError 被当加载失败 → Focus.tsx 把刚启动的计时器重置回默认 | 同款 `.catch` 补丁：`cacheUserId === userId && cachedState` 时返回刚更新的计时器状态 | session 回归新增"timer read superseded by an optimistic update keeps the started timer"（16 项 session 回归） |

修复后 `npm run verify` 十步全绿（`VERIFICATION_COMPLETE steps=10 failed=0`）；commit 已推送 `refactor/engineering-foundation`，CI 与 AI Code Review 均 success。PR #11 合并仍待用户确认（required_conversation_resolution）。

## 2026-12-11 全站逻辑 QA：13 领域逐条测试与七项缺陷修复

用户要求「像测试员一样对每一处做相关测试，然后才能发布上线」。按领域逐条写黑盒 HTTP 回归（真 Express 应用 + 内存 PostgREST mock + 真实 JWT），先跑红再修绿。

**新增三套 QA 回归**

| 套件 | 覆盖 | 结果 |
| --- | --- | --- |
| `scripts/test-qa-events.mjs` | 纪念日：创建/编辑/删除、日期合法性、文本边界、图片白名单、幂等去重、权限边界 | 32 项通过 |
| `scripts/test-qa-memories.mjs` | 回忆（添加照片）：单张/批量、日期、图片安全、幂等、权限、编辑、删除 | 53 项通过 |
| `scripts/test-qa-period-settings.mjs` | 经期与设置：写入/清空/查询过滤、性别边界、在一起日期严格校验 | 30 项通过 |

已接入 `package.json` 的 `test:qa`，并作为 `scripts/verify.mjs` 的第 11 步；最终 `VERIFICATION_COMPLETE steps=11 failed=0`。

**发现并修复的缺陷**

| # | 位置 | 问题 | 修复 |
| --- | --- | --- | --- |
| 1 | `backend/src/routes/app/events.js` POST/PATCH | `date` 只做正则校验，`2026-02-30` / `2026-13-01` / `2026-01-32` 全部 201 落库（`events.date` 是 text 列，前端算出 NaN 天） | 改用 `parseStrictDateOnlyString`，不存在即 400 |
| 2 | `backend/src/services/appServices.js` | `normalizeRequiredText` / `normalizeOptionalText` 用 `String()` 兜底，数字/对象会被存成 `"12345"` / `"[object Object]"` | 加类型守卫：非字符串一律 400 |
| 3 | `backend/src/routes/app/events.js` PATCH | 字段判断用 `typeof x === 'string'`，显式传错类型被静默忽略 | 改为 `x !== undefined`，错类型直接 400 |
| 4 | `backend/src/imageStorage.js` | 非 data URL 图片完全不校验（任意外链可写进回忆并渲染）；`DATA_URL_RE` 接受任意 `image/*`，`image/svg+xml` 会以原样 content-type 进图片桶（公共桶即存储型 XSS） | 新增 `ALLOWED_INLINE_IMAGE_MIMES` 白名单、`EXTERNAL_IMAGE_MAX_LENGTH=2048` 与 `/api/images/`、`/api/avatars/`、`https://` 前缀白名单；`persistMemoryImageDetailed` 加同款纵深防御 |
| 5 | `backend/src/routes/app/memories.js` POST/batch/PATCH | 三处同样只做正则日期校验 | 全部改 `parseStrictDateOnlyString` |
| 6 | `backend/src/routes/app/period.js` / `settings.js` | 经期写入、查询 `start`/`end`、在一起日期同样接受不存在的日期 | 改 `parseStrictDateOnlyString` / `parseOptionalStrictDate` |
| 7 | `backend/src/routes/app/memories.js` POST `/memories/batch` | 无幂等保护：前端在 413 时拆半重试，双击或弱网重试会落两套重复回忆 | 新增 `MEMORY_BATCH_DEDUP_TTL_MS=60_000` 的 `memoryBatchInFlight` / `memoryBatchRecent` + `buildMemoryBatchDedupKey`（userId + 每项 title/date/rotation/image 的 sha256），命中返回 200 `deduped: true` |

配套：`src/features/anniversary/Anniversary.tsx` 移除 `.slice(0, 8)`（13 个中文类型全部可选）、提交静默 return 改为 toast 提示；八个路由文件删除已无使用的 `assertDateString` 导入。

**确认无缺陷的领域**：mood、wishes、diary（三者均为共享 Zod 契约，`z.iso.date` 严格日期）、focus（timer-state 全字段校验 + `complete_focus_session` RPC 事务）、state（只读聚合）、bindings（RPC 薄适配层，actor 取自认证）。

## 2026-12-12 专注页回退到原版布局 + 观感升级

用户否决了 26666d4 的「唯一主动作」重排（把时长选择、统计、设置全部收进抽屉），要求回到 `59f5301~1` 的原版布局，并明确「时钟的逻辑也都很好」，只允许视觉层面的改进。等待动画同样要求回退。

**回退**：`Focus.tsx`、`TimerDisplay.tsx`、`SettingsPanel.tsx`、`constants.ts` 恢复为 `59f5301~1` 原版，`FocusExperience.tsx` 删除，`CuteLoadingScreen.tsx` 恢复为原版（与 `59f5301~1` 逐字节一致，已用脚本比对确认）。计时、完成、统计与云同步逻辑一行未改。

**观感升级（只动展示层）**

| 位置 | 改动 |
| --- | --- |
| `src/index.css` | 新增 `.focus-page` / `.dark .focus-page:not(.focus-page-sci)` / `.focus-page-sci` 三套 CSS 变量，主题色只注入 `--focus-accent` 与两套背景；新增 `.focus-ambient` 三团主题色光晕（transform-only 动画）、`.focus-timer-face` 分层高光、`.focus-card` 玻璃拟态、`.focus-start-btn` 发光、`.focus-timer-ticks` 表盘刻度 |
| `src/features/focus/Focus.tsx` | 颜色全部改 `var(--focus-*)`，不再一次性读 `document.classList`（原版在切换主题后会留下浅底白字）；模式切换、三统计卡、关系提示加 `focus-card`；插入 `.focus-ambient` 层 |
| `src/features/focus/TimerDisplay.tsx` | 进度弧改主题色渐变，锚点圆点加白色内核，新增 60 根表盘刻度 |

**顺带修掉的两个缺陷**

| # | 位置 | 问题 | 修复 |
| --- | --- | --- | --- |
| 1 | `src/features/focus/TimerDisplay.tsx` | 锚点圆点的 `focus-anchor-pulse` 动画占用 `transform`，运行中会覆盖 `rotate()`，圆点停在起点不动；且基准点在 12 点方向而弧线起点在 3 点方向，永远差 90° | 旋转与脉冲拆成两层 `<g>`，圆点基准移到弧线起点 `(95, 50)` |
| 2 | `src/features/focus/Focus.tsx` | 「本次专注已保存，将在网络恢复后自动补报」这条**信息**提示用 `text-red-500` 渲染成错误样式 | 新增 `statsNotice` 状态，提示走次要文字色，只有真正的失败才标红 |
| 3 | `src/shared/ui/LoveTimer.tsx` | 秒位每 1 秒触发 `animate-slide-up`（`translateY(100%)` 起步 + 300ms 提前摘除 class），数字有约 30% 的时间被 `overflow-hidden` 裁掉一半，首页计时器看起来像渲染错误 | 新增 `love-timer-tick`（38% 位移、0.3s、跑完整段），删除多余的 `isFlipping` 状态 |

验证：390×844 真机视口逐项截图确认（25:00 静止、运行中弧线与圆点、暗色、三表盘样式、霓虹主题、等待动画、首页计时器），`npx tsc --noEmit` 与 `npm run verify`（`VERIFICATION_COMPLETE steps=11 failed=0`）均通过。

## 2026-12-12 回忆墙模糊占位 + 云同步 StrictMode 死锁修复

按需求文档「回忆墙瀑布流 + 懒加载 + blurhash」补齐占位层。`memories.image_blur` 列在 `migration_20261212_couple_root.sql` 里已经建好但前后端都没人用，是死列；这次把它接到写、读、渲染三层。

**占位链路**

| 位置 | 改动 |
| --- | --- |
| `backend/src/imageStorage.js` | 新增 `createImageBlurDataUrl(buffer)`：用 sharp 生成 20px 宽 JPEG（quality 55）再转 data URL，供写入时算占位 |
| `backend/src/routes/app/memories.js` | POST / batch / PATCH 三处写入 `image_blur`（有内联图才算，失败不阻塞写入） |
| `backend/src/mappers.js` | `mapMemory` 输出 `imageBlur`（`image_blur` 为空时给 `null`，前端据此决定要不要占位层） |
| `src/shared/types.ts` | `Memory` 增加 `imageBlur?: string \| null` |
| `src/shared/utils/imageUpload.ts` | 压缩后顺带产出 `blur` data URL，随 multipart 一起提交 |
| `src/features/timeline/Timeline.tsx` | 新增 `MemoryPhoto` 组件：blur 占位图撑住高度（`block w-full h-auto scale-110 blur-md`），主图 `absolute inset-0 object-cover` 淡入；masonry 与 story 两处渲染点都换成它 |

**两个顺带发现并修掉的缺陷**

| # | 位置 | 问题 | 修复 |
| --- | --- | --- | --- |
| 1 | `src/index.css:1546-1549` | `@media (max-width: 420px) { .memory-masonry { column-count: 1; } }` 让 390px 主流手机上的瀑布流退化成单列，等于没有瀑布流 | 断点改为 `max-width: 340px`；实测 `cols: "2"`，四块 rect 落在两列 |
| 2 | `src/app/data/useCloudAppState.ts` | in-flight 用布尔 + `finally` 里按 epoch 提前 return：React StrictMode 的 setup→cleanup→setup 会作废第一次同步的 epoch，第二次 setup 看到 in-flight 只排队，而第一次的 finally 因 epoch 不匹配直接 return，标志永远解不掉、排队的那次永远没人跑。**本地开发下回忆与纪念日永远是空的**，生产没有 StrictMode 才碰巧没炸；500 失败路径在 StrictMode 下同样死锁 | 改 `syncInFlightEpochRef: number \| null`，`finally` 只释放自己认领的那次 epoch 并补跑排队；`onAuthTokenChange` 改成只置 `syncQueuedRef` 而不抢标志 |

**验证**

- 新增 `scripts/test-cloud-sync.mjs`（11 断言，真实 React + StrictMode + jsdom + 假 fetch）。修好后 11 passed / 0 failed；把修复回退到 HEAD 版本重跑是 9 passed / 2 failed，证明它真的钉住了这个回归。已加进 `package.json` 的 `test:qa`。
- 灌 4 张不同比例的照片（1200×1600 / 1600×1200 / 1200×1200 / 1200×2200）后 390×844 实测：强制 eager 前后四个卡片高度 `before=[729,449,365,567]`、`after=[729,449,365,567]`、**`shift=[0,0,0,0]`**；story 视图同样每个条目都有 20px 宽的 blur 占位撑高度。
- `npm test` 与 `npm run verify` 均通过（`VERIFICATION_COMPLETE steps=11 failed=0`，其中 `QA memories: 77 passed`、`QA cloud sync: 11 passed`）。

## 2026-12-12 那年今日 + 在线状态

需求文档 P5 的最后两项。两件事都落在 couple 租户边界内，都不写变更流（那年今日是读接口；presence 是 30s 心跳，写进变更流会把真内容挤出 500 行保留窗口）。

**那年今日**

| 位置 | 改动 |
| --- | --- |
| `backend/src/routes/app/memories.js` | 新增 `GET /memories/on-this-day`（`ON_THIS_DAY_MAX = 24`）。先 `select('id,date').eq('couple_id')` 拉整对的轻字段，在内存里筛出 `parsed !== target && parsed.slice(5) === monthDay`，按日期倒序取前 24，再 `.in('id', ids)` 取完整行并按筛选顺序重排 |
| `src/features/timeline/OnThisDay.tsx` | 横向滚动的按年分组缩略图；可关闭，关闭状态按服务端 `date` 记进 localStorage，同一天不再出现 |

`memories.date` 是 text 且历史上允许过 `2026/1/2` 这种宽松写法，所以筛选用 `parseStrictDateOnlyString` 在内存里做，而不是 SQL `like`。这样 `2026-02-30` 与带时间戳的值都会被严格闸门挡掉，不会被静默截断成合法日期。

**在线状态**

| 位置 | 改动 |
| --- | --- |
| `backend/supabase/migration_20261212_couple_root.sql` | 新增 `public.couple_presence`（`user_id` 主键、`couple_id`、`last_seen_at`）+ `idx_couple_presence_couple` + RLS |
| `backend/src/routes/app/presence.js` | `POST /presence`：一次请求同时完成心跳 upsert 与读取全对快照，`online` 用**服务端时钟**判定（`PRESENCE_WINDOW_SECONDS = 90`） |
| `src/lib/presence.ts` | `usePresence()`：挂载即 ping、可见时 30s 心跳、隐藏时停表且切回立刻补一次、失败静默 |
| `src/features/home/widgets/PresenceChip.tsx` | 头像 + 名字 + 状态圆点，`aria-label="{name} {在线|离线}"` |

离线阈值定 90 秒而不是 30 秒，是因为心跳间隔 30 秒，阈值等于间隔时单次丢包就会让伴侣界面闪一下离线。生产迁移**未执行**。

**验证**

- 新增 `scripts/test-qa-presence.mjs`（8 组 / 36 断言）：未登录 401、同日匹配（含去年/前年/三年前）、排除今天与别的日子、排除陌生人、日期倒序、非法日期 400（`2026-02-30` / `not-a-date` / 带时间戳）、空串回落服务端今天、`2025/1/2` 宽松写法仍合法、无匹配返回空数组而非 404、24 条上限且保留最近的、路人只看到自己、89 秒在线 / 91 秒离线、一小时前离线但仍带 `lastSeenAt`、反复 ping 只有一行、presence 不写变更流。
- 390×844 真机实测 Home：`aria-label="阿岚 在线"`，`.v2-presence-dot.is-online` 存在。
- `npm run verify` 通过（`VERIFICATION_COMPLETE steps=11 failed=0`，其中 `QA on-this-day/presence: 36 passed`）。
## 2026-12-12 v2 功能页迁移收口 + 9 个真缺陷

P6 五个功能页（profile / timeline / 五个 modal / auth-connection / 首页）全部迁到 v2 token。本轮在真实浏览器（390×844）逐页验收时又抓到一批缺陷，全部是「看起来在、其实不对」的类型。

**层叠与限高**

| # | 位置 | 问题 | 修复 |
| --- | --- | --- | --- |
| 1 | `src/design/tokens.css` / `src/app/BottomNav.tsx` / `src/app/Layout.tsx` | tab bar 与 modal 抢层级 | 统一为 tab bar 40 < backdrop / 全屏浮层 50 < modal 51；实测 `elementsFromPoint` 栈顶是 modal 内的输入框，`topInTabbar: false` |
| 2 | `src/index.css` `.story-photo` + `src/features/timeline/Timeline.tsx` | 限高写了两遍：容器的高度在 JSX 的 Tailwind 任意值里（`max-h-[min(56vh,460px)]`），`@media (max-width: 420px)` 只改了主图（`min(52vh,380px)`）。390px 屏上主图被压到 380px、容器仍是 460px，底下露出一截 80px 的模糊占位 | 新增 `.story-photo-box` 并与 `.story-photo` 共用 `var(--story-photo-max-h, min(56vh, 460px))`，媒体查询里同时覆盖两者；JSX 改传 `wrapperClassName="story-photo-box"`。实测容器与主图都是 217×380，`gapBelow = 0` |
| 3 | `src/features/timeline/Timeline.tsx` `MemoryPhoto` | 「ref 回调里置 `loaded = true` + `useEffect` 里置 `false`」两条路径打架：ref 在 commit 阶段先跑，effect 后跑，图已在缓存里（`complete === true`）时 effect 把 true 覆盖回 false，而 `onLoad` 早已错过——主图永远停在 `opacity-0`，只剩模糊占位 | 改成 `useRef` + 在同一个 effect 里「先重置、再回读 `complete`」，`onLoad` 只负责异步路径 |
| 4 | `src/features/timeline/Timeline.tsx` `MemoryPhoto` | 占位层加载完不淡出，`object-contain` 留出的边里露出一块跟主图对不上的模糊（占位层是整图铺满再被裁掉下半截） | 占位层加 `transition-opacity`，`loaded` 后淡出；容器底色走 `.story-photo-box { background-color: var(--paper-3) }` |
| 5 | `src/index.css` | 容器底色原写 Tailwind `bg-[var(--paper-3)]`——Tailwind v3 对「任意值 + CSS 变量」推断不出是 background-color 还是 background-image，整条声明不生效，容器是透明的 | 改写成普通 CSS 规则 |

**交互与文案**

| # | 位置 | 问题 | 修复 |
| --- | --- | --- | --- |
| 6 | `src/features/period/PeriodTracker.tsx` | 对方经期点与 `needsCare` 脉冲点都是 `absolute -right-1 -top-1 size-3`，同一天两者皆真时完全重合、脉冲点盖住经期点 | 改成单个 flex 容器里并排两个 `size-3`；只有一个标记时容器宽度等于那一个点，位置逐像素不变 |
| 7 | `src/features/home/widgets/MoodToday.tsx` | `care_needed` 四处叫法不一：这里写「需要关心」，`PeriodTracker` / `Profile` / `DailyMoodModal` 都写「需要照顾」 | 统一为「需要照顾」 |
| 8 | `src/features/timeline/Timeline.tsx` | header 是 `zIndex: 40` 的层叠上下文，下拉菜单的 `z-50` 只在 header 内部生效；两条提示栏也写 `relative z-40` 且 DOM 顺序在后，整块盖住 header 连同菜单上半截 | 去掉两条提示栏的 `z-40`（保留 `relative`） |
| 9 | `src/features/anniversary/Anniversary.tsx` / `src/features/thumbkiss/ThumbkissModal.tsx` / `src/features/push/PushNudgeModal.tsx` | ① header 的「设置」按钮从来没有 `onClick`，这页也没有设置功能；② `Phase` 里的 `'waiting'` 从未被 `setPhase` 调用，三处 JSX 永不渲染；③ `catch` 里 if/else 两条分支只差一个 `startCooldown` | ① 换成 `aria-hidden` 占位 span，import 去掉 `Settings`；② 删死 JSX 与类型成员；③ 合并成 `if (Number.isFinite(retry) && retry > 0) startCooldown(retry);` |

**验证**

- 390×844 真机实测 story 卡片：400×1400 竖图完整显示（上下两条标记线都在，没被裁），容器与主图同高，`gapBelow = 0`，容器底色 `rgb(235, 232, 220)`，占位层 `opacity: 0`。
- 说明：Agent Window 在后台时 `document.visibilityState === 'hidden'`，CSS transition 不推进（`getAnimations()` 停在 `currentTime: 0`）。验收时用 `animation.finish()` 强制收尾再读计算样式，这不是产品缺陷。
- `npx tsc --noEmit` TSC_EXIT=0；`npm run verify` → `VERIFICATION_COMPLETE steps=11 failed=0`。

**worker 报备的四个缺陷（已在 `5c9ca6f` 全部修完）**

| 位置 | 问题 | 修法 |
| --- | --- | --- |
| `src/features/auth/Auth.tsx` | 「安全等级 / 高」是硬编码文案。产品没有密码强度信号也没有二次验证，无从计算，这一行在告诉用户一个不存在的事实 | 换成事实行「登录方式 / 邮箱 + 密码」 |
| `src/features/auth/Auth.tsx` | 十个凭据输入框全无 `name` / `autoComplete`，密码管理器与 iOS 钥匙串没有可用的键 | 登录 / 注册 / 重置三个流程补 email、current-password、new-password、one-time-code |
| `src/features/connection/Connection.tsx:48` | `useState(!isConnected)` 只在挂载时取值；绑定稍后到达（接受请求，或伴侣经变更流写入）时面板会卡在绑定表单上 | 加 `useEffect` 随 `isConnected` 同步 |
| `src/design/tokens.css` `.v2-input` | `:disabled` 继承正文色与焦点环，禁用态看着像可编辑却静默吞输入 | 调暗 + `not-allowed` + 去掉焦点环 |

## 上线前置：必须先跑迁移，再发代码（`v2/rebuild`）

这一条是硬门槛，顺序反了线上会直接挂。

`backend/supabase/migration_20261212_couple_root.sql` 还没在生产执行过，而 v2 的读路径已经改成 couple 作用域：

| 路由 | 文件 | 迁移未落地时的行为 |
| --- | --- | --- |
| `GET /api/memories` | `backend/src/routes/app/memories.js:80` | `resolveCouple` 找不到 `couples` 表 → 500，时光相册整页打不开 |
| `GET /api/app/state` | `backend/src/routes/app/state.js:50` | 同上 → 500，应用首屏加载失败 |
| `GET /api/wishes` | `backend/src/routes/app/wishes.js:38` | 同上 → 500 |
| `GET /api/mood` | `backend/src/routes/app/mood.js:22` | 同上 → 500 |
| `/api/capsules` 全部 | `backend/src/routes/app/capsules.js:80/104/169/215` | 同上 → 500 |
| `GET /api/changes` | `backend/src/routes/app/changes.js:33-57` | 有 `isMissingSchemaError` 降级，回空流，不挂 |
| `/api/presence` | `backend/src/routes/app/presence.js:43-72` | 有 `isMissingSchemaError` 降级，回空快照，不挂 |

只有变更流和在线状态做了降级，五个主读路径没有 —— 所以正确顺序是：

1. 先在生产执行 `migration_20261212_couple_root.sql`（两条日历 CHECK 约束是 `not valid`，不会因为历史脏行中止迁移）。
2. 确认 `couples` / `couple_events` / `time_capsules` 三张表存在、`users.couple_id` 已回填。
3. 再合并 `v2/rebuild` 并部署。

迁移本身是幂等回填 + 触发器，不需要停机；但它**不可逆地**给五张共享表加了 `couple_id not null`，执行前请先备份。
