# 平台权限交接：把 Vercel / Supabase 交给我需要什么

> 这份文档只讲一件事：**斌要给我哪些凭证，我拿到后能做什么、不能做什么**。
> 所有凭证都只走「本地环境变量」或「GitHub 仓库 Secret」，绝不进仓库文件。

---

## 0. 现在的真实状态（2026-12-07 实测）

| 项 | 状态 | 证据 |
| --- | --- | --- |
| GitHub `aimenng/gift-APK` | ✅ 公开库，已推送 `1dfd190` | `git log --oneline -1` |
| GitHub Actions `CI` | ✅ 通过（26s） | run `47735395558` |
| Vercel 自动部署 | ✅ 有产出（`1dfd190` → Production） | deployment `8336865032` |
| **Vercel 公开访问** | ❌ **被 Vercel Authentication 挡住** | 访问任意路径返回 `302 → https://vercel.com/sso-api?...`，`/api/health` 返回 `Protected by Vercel Authentication` |
| **Supabase 项目** | ❌ **项目已不存在** | `wkfsvormfgpkxzzsrubv.supabase.co` DNS 为 NXDOMAIN（三路 DNS 一致） |
| GitHub Secret `SUPABASE_DB_URL` | ⚠️ 存在但指向那个已死的库 | `gh secret list` 显示 2026-10-24 创建 |

**结论**：链路是通的（push → Vercel 自动构建 → 部署成功），但两个业务侧的开关是坏的：
① Vercel 的 Deployment Protection 把站点锁成「只有登录 Vercel 的人能看」；
② 后端指向的 Supabase 项目已经没了，即使解锁，`/api` 也会 500。

这两件事都只能在「有平台权限」的前提下修——所以下面这份清单。

---

## 1. Vercel：给我一个 Token

### 1.1 你操作（约 40 秒）

1. 打开 <https://vercel.com/account/tokens>
2. **Create Token**
   - Name：`dsh-agent`
   - Scope：选你的 Team（当前项目在 `spacex417s-projects`）
   - Expiration：`90 days`（到期我再找你要新的，比永久安全）
3. 复制那串 `vercel_xxx`（**只显示一次**）

### 1.2 交给我的方式（二选一）

**方式 A：写进本地文件（推荐，我能直接读）**

```
D:\Agent workspace\deepseek-harness\GitHub program\gift-APK-reconciled\.secrets\platform.env
```

内容：

```dotenv
VERCEL_TOKEN=vercel_xxxxxxxxxxxxxxxx
SUPABASE_ACCESS_TOKEN=sbp_xxxxxxxxxxxxxxxx
```

`.secrets/` 已在 `.gitignore` 里（本文件同批加），不会被提交。

**方式 B：只在这一轮对话里告诉我**，我立刻写进上面那个文件，用完不外传。

### 1.3 我拿到后能做什么

- 读项目列表、定位 `gift` 项目、读它现有的 **Environment Variables**（判断 `SUPABASE_URL` 是不是还在指死库）
- 关掉 Deployment Protection（`ssoProtection: null`），让站点能被公网访问
- 写/改环境变量，触发一次 Redeploy
- 读构建日志定位失败原因

**做不了**：改你的账号设置、创建/删除 Team、动计费。

---

## 2. Supabase：给我一个 Personal Access Token + 决定用哪个项目

### 2.1 先决条件：得有一个活着的项目

旧项目 `wkfsvormfgpkxzzsrubv` 已经没了（DNS 查不到）。所以只有两条路：

- **A. 你新建一个**：<https://supabase.com/dashboard> → New project → 区域选 `Southeast Asia (Singapore)`（离你近）→ 记下 **Project URL** 和 **service_role key**
- **B. 我用 Token 直接建**：给我 PAT 后我可以调 Management API 建项目（需要你的 Organization 里还有免费额度）

### 2.2 你操作（约 30 秒）

1. 打开 <https://supabase.com/dashboard/account/tokens>
2. **Generate new token** → Name `dsh-agent` → 复制 `sbp_xxx`

### 2.3 我拿到后能做什么

- 列出你的项目、确认哪个是活的、读它的 API keys
- **建表**：把 `backend/supabase/schema.sql` + 全部 `migration_*.sql` 跑上去（本地已经用真 PostgreSQL 验过 35/35，见 `docs/ACCEPTANCE.md`）
- 把 `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` 写进 Vercel 环境变量
- 把新的连接串写进 GitHub Secret `SUPABASE_DB_URL`，让 `Supabase migrations` workflow 以后能一键跑

**做不了**：读你项目里的业务数据（除非你另外给 service_role key），改计费。

---

## 3. 一次性核对脚本

凭证就位后跑：

```powershell
cd "D:\Agent workspace\deepseek-harness\GitHub program\gift-APK-reconciled"
npm run check:platform
```

它会依次检查并打印「OK / 缺失 / 需要修」：

1. `VERCEL_TOKEN` 是否有效（`GET /v2/user`）
2. 能否找到 `gift` 项目、当前 Deployment Protection 是否开着
3. 项目里 `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `JWT_SECRET` 是否齐全，`SUPABASE_URL` 是否还能解析
4. `SUPABASE_ACCESS_TOKEN` 是否有效、有没有活着的项目
5. 站点 `/api/health` 是否 200（而不是 302 到 SSO）

没有 Token 时它不会崩，只会告诉你「缺哪些、去哪拿」。

---

## 4. 我建议的执行顺序

1. 你给 Vercel Token → 我关掉 Deployment Protection（这一步立刻让站点可见）
2. 你给 Supabase PAT（或直接给新项目的 URL + service_role）→ 我建表 + 写环境变量
3. 我 Redeploy，跑 `check:platform`，确认 `/api/health` 200
4. 剩下的「真手机推送」（VAPID 密钥）和「Android 签名」（旧 jks 已泄露需轮换）属于本地一次性动作，不占用平台权限

---

## 5. 安全边界（我这边守的规矩）

- Token 只写 `.secrets/platform.env`（gitignored），不进任何被跟踪文件
- 不把 Token 打进日志、不写进 commit message、不发到 QQ
- `npm run check:secrets` 会扫被跟踪文件，已有闸门在 CI 里
- 用完可以随时在平台上 Revoke，我不需要长期持有
