# 工程结构与边界

React/Vite + Express + Supabase 的网页/PWA，保留既有 API 与真实数据。按行为证据渐进改造，不以换框架或增加文件数代替可靠性。

## 目录与职责

```text
src/
  app/
    AppDataContext.tsx     useApp 兼容 facade，组装领域操作
    data/
      types.ts models.ts  状态模型与纯计算
      useCloudAppState    云读取、分页、刷新排队、轮询、会话重置
      useMemoryActions    回忆 CRUD、乐观回滚、413 批量拆分
      useEventActions     纪念日 CRUD
      useRelationshipActions  设置、隐私、绑定与解绑
      useSessionOperation     写操作会话代际
  features/
    auth/                 认证状态、注册恢复与会话预热
    notifications/        独立通知集合、派生状态与写命令
    diary/ wishes/ mood/  领域表单与视图生命周期
    connection/ timeline/ anniversary/ focus/ profile/ avatar/ ...
  shared/
    hooks/useViewScope    视图、挂载与会话共同失效边界
    utils/                请求、会话与通用工具
shared/contracts/         日记、愿望、心情共享请求 schema
backend/src/
  routes/app/             HTTP 输入、鉴权与响应适配
  services/               领域服务；关系服务调用数据库事务
  app.js                  API 装配、错误与缓存策略
backend/supabase/         基础 schema 与增量 SQL
scripts/lib/              本地 PG、迁移计划与 CLI 适配器
```

### 状态与依赖

- `@/` 指向 `src/`；通用 shared 层不反向依赖 features。会话预热位于认证领域。
- [AppDataContext](<../src/app/AppDataContext.tsx>) 保留公开 useApp API，但读取、回忆、纪念日、关系分别由实际负责该行为的 hooks 承担。拆分后仍保留已有刷新排队、冷却、乐观操作与批量降载逻辑。
- [AuthContext](<../src/features/auth/AuthContext.tsx>) 保留 useAuth API；[通知 hook](<../src/features/notifications/useNotifications.ts>) 独立维护通知状态，通知加载失败不推翻有效认证。认证 Provider 仍编排领域缓存，尚非全仓严格“领域互不引用”。
- [authToken](<../src/shared/utils/authToken.ts>) 用 token + 会话版本表示身份。退出、同账号重新登录、跨标签存储事件均使旧工作失效。
- [apiClient](<../src/shared/utils/apiClient.ts>) 固定请求身份、透传取消、读取响应后再次校验。GET 可重试，写操作不自动重试；私人请求 no-store。
- 领域缓存具有账号/伴侣键和失效版本。旧完成/finally 不回填新缓存或释放新请求。
- [useViewScope](<../src/shared/hooks/useViewScope.ts>) 防止弹窗关闭重开、换关系/日期后旧任务修改新视图；写锁也有归属，旧 finally 只释放自己的锁。数据写操作额外检查会话，旧失败不回滚新账号状态。

## 后端、共享契约与权限

- HTTP adapter：运行时校验 → 领域服务/查询 → 响应映射。新增逻辑进入对应服务。
- [日记](<../shared/contracts/diary.js>)、[愿望](<../shared/contracts/wishes.js>)、[心情](<../shared/contracts/mood.js>) 前后端执行同一请求 schema，并有独立 strict JavaScript 类型检查。响应 schema 和其他领域待推广；全后端 JS 尚非 strict TypeScript。
- 私密日记只有 `is_private === false` 才共享。读取先在数据库限制可见范围再分页，写入限定作者；空值与历史缺失值保持私密。
- 共享读取经关系范围计算，写入查询另校验所有权，关系范围不代替作者权限。
- 绑定接受、拒绝、解绑由 [数据库事务](<../backend/supabase/migration_20261208_binding_lifecycle_atomic.sql>) 更新双方、请求与设置。全局 advisory transaction lock 是双人小规模产品的正确性优先取舍，不是高吞吐多租户设计。
- RPC 仅 backend service_role 可执行；身份取认证上下文。缺迁移返回 503，不退回多 HTTP 写补偿。
- API 默认 private,no-store；签名头像是明确公共缓存例外，私人 API 不使用公共 CDN s-maxage。

## 验证与迁移

```bash
npm ci
npm run verify
```

入口保留原有测试与静态守卫，新增会话/领域 HTTP、真实组件与真实 SQL 行为回归。路径/方法对齐不是响应结构或权限行为证明。真实组件测试使用 React + jsdom 和合成 HTTP，不等同真机浏览器。

SQL 回归使用临时 PostgreSQL **17.6**、可绑定端口、原生进程生命周期和明确完成标记。首次下载平台运行时；数据均为合成数据。启动/断言失败返回非零，退出 0 且无断言输出不算通过。

[迁移核心](<../scripts/lib/migrationPlan.mjs>) 将每个 SQL 文件和账本放入同一事务，并发/重放只执行一次；list 仅 SELECT。目标必须显式指定，预览 ref 与 URL 都校验；bootstrap 仅记录审计截止文件。[预览工作流](<../.github/workflows/db-migrate.yml>) 不接受 production 目标，也不回退生产配置。

生产发布分开验收：独立预览库当前 SHA 回执 → 同 SHA PR CI → 用户另行确认 → 先数据库后应用。详细步骤见 [发布清单](<./RELEASE-CHECKLIST.md>)，问题与覆盖证据见 [工程重审](<./ENGINEERING-REVIEW.md>)。

## 保留的取舍

全栈类型化、空间实体、查询库与实时机制仍是后续路线。云同步与认证编排仍有复杂度，继续依据行为测试抽职责；不按行数机械切文件。字体使用系统栈，主入口 gzip 预算保持 25 kB。
