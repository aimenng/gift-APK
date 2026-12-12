# 线上状态与验证手册（2026-12-07）

这份文件保留 **2026-12-07 的生产历史证据**，不代表第二阶段候选代码已上线。2026-12-08 的本地改造、独立预览、远程 CI 与生产状态分开记录，见 [工程重审](<./ENGINEERING-REVIEW.md>) 和 [发布清单](<./RELEASE-CHECKLIST.md>)。

## 一、线上在哪、靠什么活着

| 项目 | 值 |
| --- | --- |
| 生产站点 | https://www.scu.codes （`scu.codes` 会 307 跳到 www） |
| 前端 | Vercel 项目 `gift-apk`（id `prj_JKWACWiDHHwi1LnNny80BKkXFJi9`，team `spacex417s-projects`） |
| 后端 | 同项目里的 `/api/*` → 根目录 `api/index.js` → `backend/src/app.js` |
| 数据库 | Supabase 项目 `gift_APK`，ref `wkfsvormfgpkxzzsrubv`，region `ap-south-1` |
| 推送 | VAPID 三件套已写进 Vercel 环境变量（`VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT`） |
| 自动部署 | push 到 `aimenng/gift-APK` 的 `main` → Vercel 自动生产部署 |

**注意**：项目的 `ssoProtection` 是 `all_except_custom_domains`。
也就是说 `*.vercel.app` 的地址会被 Vercel 登录页挡住（302 到 `vercel.com/sso-api`），
**只有 `scu.codes` / `www.scu.codes` 是对外开放的**。用 `.vercel.app` 测出 302 不代表站点坏了。

## 二、一条命令验证后端全链路

```bash
node scripts/live-e2e.mjs            # 跑完自动清理测试账号
node scripts/live-e2e.mjs --keep     # 保留测试账号，方便手工登录看效果
SITE_URL=https://www.scu.codes node scripts/live-e2e.mjs
```

它用的是真站点 + 真数据库，覆盖 23 项：注册、登录、错密码、绑定情侣、回忆、纪念日、
私密日记（并验证伴侣看不到）、愿望、心情、拇指之吻双端时序、聚合状态、通知、推送公钥、
无 token 401、第三个人看不到别人数据。

**它不会发邮件**：注册验证码是直接写 `email_verifications` 行（已知码 + bcrypt 密码）再走真实
`/register/verify`，所以不会给任何人的邮箱灌退信。想连邮件通道一起验，加 `--with-mail`
（会真发信）。2026-12-07 曾因为早期脚本往 `@example.com` 发验证码，退信全落到
`SMTP_USER`（斌的 QQ 邮箱）里——现在这条路已经断了。

上一次结果（2026-12-07，commit `f50997d` 线上）：**23 PASS / 0 FAIL**。

## 三、数据库迁移怎么上

2026-12-08 起，迁移入口要求显式目标与项目 ref，不再默认生产，也不再自动读取本机 PAT 文件：

```bash
# 先按发布清单配置 MIGRATION_TARGET、SUPABASE_PROJECT_REF 与对应连接环境。
npm run db:migrate -- list
# Management API 兼容入口还需显式注入 SUPABASE_ACCESS_TOKEN。
node scripts/apply-migrations-via-api.mjs list
```

先独立预览库，再同提交远程 CI；生产操作另行确认。具体写入确认、空库初始化和历史账本处理见 [发布清单](<./RELEASE-CHECKLIST.md>)。

## 四、邮件通道怎么体检

```bash
node scripts/mail-check.mjs                 # 只读配置，不打印密码
node scripts/mail-check.mjs 你的邮箱@qq.com  # 真发一封注册验证码
```

后端对「发信成功 / 发信失败」返回同样的文案（防邮箱枚举），所以**投递结果只能看收件箱**，
或者看 Vercel 运行时日志里的 `[send-signup-code]`。

## 五、部署与日志

```bash
node scripts/_wait-deploy.mjs        # 等最新生产部署就绪（最多 6 分钟）
node scripts/_logs.mjs 关键字         # 拉最近一次部署的事件（只有构建事件，运行时日志要在面板看）
```

## 六、凭证放在哪

- `.secrets/platform.env`：`VERCEL_TOKEN`、`SUPABASE_ACCESS_TOKEN`（已被 `.gitignore` 忽略）
- `.secrets/push-keys.json`：VAPID 公私钥 + `subjectEmail`
- 两者都**不进 git**。部分历史体检脚本仍从本机文件读取；迁移脚本改为显式环境变量输入，预览工作流使用独立 GitHub Secret。

## 七、还没做的

1. **APK**：本机没有 Android SDK，`dl.google.com` 走代理 TLS 握手失败，见 `docs/ANDROID_HANDOFF.md`。
2. **真机推送**：服务端 VAPID 与 `/api/push/public-key` 都已就绪，但浏览器订阅需要用户点一次
   「允许通知」，自动化点不了这个系统弹窗 —— 得在真手机上点一次才算闭环。
3. **Vercel Web Analytics / Speed Insights**：项目没开，控制台会有一条 404 噪音，不影响功能。
