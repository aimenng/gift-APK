# 分阶段发布清单

顺序：**独立预览库迁移 → 同一提交远程 CI → 另行确认生产发布**。本地通过不是远程或生产验收；不把生产连接当预览连接使用。

## 1. 固定候选提交与独立预览配置

候选分支：`refactor/engineering-foundation`。提交并推送后，记录完整 SHA，后续证据都对应该 SHA。分支推送不合并 main；生产自动部署仍只跟随 main。

创建或选择独立 Supabase 项目，使用合成数据或已审查的脱敏数据，不复制真实账号口令。优先使用与生产一致的 PG17 系列。

在 GitHub 仓库的 `preview` Environment（或仓库级配置）设置：

| 类型 | 名称 | 含义 |
| --- | --- | --- |
| Variable | `PREVIEW_SUPABASE_PROJECT_REF` | 独立预览项目 ref，区别于生产 `wkfsvormfgpkxzzsrubv` |
| Secret | `PREVIEW_SUPABASE_DB_URL` | 该项目的 PostgreSQL 连接 URL；密码里的特殊字符需 URL 编码 |

连接可用 direct `db.<ref>.supabase.co` 或 Supabase pooler，pooler 用户名为 `postgres.<ref>`。CLI 同时检查目标标签、项目 ref 与连接 host/user；使用 TLS 且验证证书。预览工作流从不回退到生产 `SUPABASE_DB_URL`。

凭据填到 GitHub Secret 或本机受控环境，不放到 issue、PR、对话、命令参数或跟踪文件中。

## 2. 在预览库执行当前提交

[预览迁移工作流](<../.github/workflows/db-migrate.yml>) 只支持 preview。运行时选择候选分支/提交：

1. 先选 `mode=list`：只读账本并列待执行文件，空库也不建表。
2. 选 `mode=apply`，`confirm_project_ref` 输入该独立预览 ref。
3. 全新空库额外勾选 `initialize_preview`，先执行 [基础 schema](<../backend/supabase/schema.sql>)。既有库保持关闭。
4. 下载 `preview-migration-receipt-<SHA>` artifact，核对 `target=preview`、项目 ref、SHA、SQL manifest、`pending=[]`、PG 版本、角色检查与迁移前后行数。

本机可运行同一 [CLI](<../scripts/migrate.mjs>)（PowerShell）：

```powershell
$env:MIGRATION_TARGET = 'preview'
$env:SUPABASE_PROJECT_REF = '<independent-preview-ref>'
# SUPABASE_DB_URL 由受控环境注入；此处不展示凭据。
npm run db:migrate -- list
$env:CONFIRM_PROJECT_REF = $env:SUPABASE_PROJECT_REF
npm run db:migrate -- apply --receipt .cache/preview/receipt.json
# 全新独立空库才额外添加 --initialize-preview。
```

Management API 兼容入口 [apply-migrations-via-api.mjs](<../scripts/apply-migrations-via-api.mjs>) 使用相同目标检查，需显式设置 `SUPABASE_ACCESS_TOKEN`；不再自动加载本机凭据文件。其 `list`/`apply`/`--dry-run` 语义与主 CLI 相同。

### 迁移保证与限制

- 单个 SQL 文件与账本在同一事务提交，使用数据库事务锁串行化；并发、重放只执行一次。
- 旧完整文件名和新 canonical ID 识别为同一迁移。
- 每文件独立事务，不是全部迁移目录一个事务；中途失败时，前面已成功的文件保留。先定位错误，再重新列计划；写请求不做盲重试。
- `bootstrap` 只记录已审计为已应用的历史文件，必须提供精确 `BOOTSTRAP_THROUGH`。它不执行那些 SQL，也不生成“迁移验收通过”的回执。
- 行数检查只证明行数相同，**不证明全部字段值、所有权、平台权限或用户体验均正确**。关系并发/回滚另有真实 PG 回归；平台行为与应用冒烟另验。
- 回执仅写到新文件，避免覆盖既有证据。它不包含口令、访问 Token 或用户内容。

## 3. 同一提交通过远程 CI

创建 PR 后确认 [CI](<../.github/workflows/ci.yml>) 的 `Typecheck, build and test` 和 AI Review 的 `Review` 均成功，核对 head SHA 与预览回执一致。CI 使用临时 PG17.6，不读取生产数据库配置。

CI 保留原测试、静态守卫、CDN 与 native-env 检查，新增真实 React 生命周期和迁移控制回归。PR 或代码更新后，旧 SHA 的通过不覆盖新 SHA；重新匹配证据。

若独立预览配置尚未提供，阶段标记为“等待配置”，不替换成生产或声称远程验收通过。

## 4. 生产步骤另行确认

本轮批准提交/推送/PR，不包括合并 main、生产迁移或部署。确认后按顺序操作：

1. 核对当前生产备份/恢复点、迁移计划与候选 SHA，记录关键表行数与归属基线。
2. 显式选择 production 目标和生产 ref，人工核对待执行 SQL；先做数据库增量，确认 PostgREST schema cache 与 backend-only RPC 权限。
3. 再部署后端和网页。缺 RPC 的 503 是待修复的发布状态，不算发布成功。
4. 使用专门测试账号验登录/换号、绑定/解绑、私密日记、愿望、心情、回忆与普通功能；核对真实数据基线后清理测试账号。
5. 记录 SHA、迁移回执、部署 URL、CI 和线上 E2E 的独立结果。

应用回滚恢复上一发布；新增 RPC 先保留，不自动删数据或回写关系。旧后端包含旧绑定竞争问题，回退仅是临时恢复手段。数据库迁移出现异常先保留证据并评估，不自动执行破坏性反向 SQL。
