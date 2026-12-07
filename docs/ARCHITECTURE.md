# 代码结构（重构后）

> 2026-12-07 重构：后端从 2372 行单文件拆成领域路由，前端从仓库根平铺搬进 `src/` 并按领域分层。
> 这份文档写给下一个改这里的人（也包括 AI），照着做就不会把结构重新搅成一锅。

## 前端 `src/`

```
src/
  main.tsx                 # 入口：挂载 App + 注册 Service Worker
  index.css                # Tailwind 指令与主题变量（index.html 直接 link）
  vite-env.d.ts
  app/                     # 应用外壳，不含业务
    App.tsx                # 路由状态机（view 切换、懒加载、启动遮罩）
    AppDataContext.tsx     # 全局业务数据（回忆、纪念日、绑定、同步）
    Layout.tsx             # 页面骨架
    BottomNav.tsx          # 底部四栏
    ErrorBoundary.tsx
  features/                # 一个领域一个目录，页面 + 专属组件 + 专属工具
    auth/                  # AuthContext、Landing、Auth
    connection/            # 邀请码绑定
    timeline/              # Timeline + timelineUtils
    anniversary/
    focus/                 # Focus、SettingsPanel、TimerDisplay、三个缓存工具
    profile/               # Profile、EditProfile、components/、时间格式化
    avatar/                # PixelAvatar、AnimatedAvatar
    period/                # PeriodTracker + periodTrackerCache
    mood/ diary/ wishes/ thumbkiss/ push/
  shared/                  # 跨领域复用，不含任何领域知识
    types.ts constants.ts
    ui/                    # Modal、ConfirmDialog、Toast、ThemeToggle、LoveTimer…
    utils/                 # apiClient、authToken、sessionSync、timeService、imageUpload…
```

### 三条硬规则

1. **依赖方向单行**：`features/* → shared/*`、`app/* → features/* + shared/*`。
   `shared` 不允许 import `features`，同名功能只在领域内实现。
2. **跨目录一律用别名**：`@/shared/utils/apiClient`、`@/features/diary/DiaryModal`。
   只有同目录（或子目录）之间才用 `./`。
3. **领域专属的东西留在领域里**：例如 `periodTrackerCache.ts` 在 `features/period/`，
   不进 `shared/utils`——放进去就说明它被别的领域用到了，要么真共享，要么设计错了。

### 新增一个功能怎么放

- 只在一个页面里用的组件 → `features/<domain>/components/`
- 纯函数（日期、格式化、分组、并发调度）→ 同目录 `xxxUtils.ts`，方便单测
- 两个以上领域都要用的 UI 或工具 → `shared/`

## 后端 `backend/src/`

```
router 层   routes/appRoutes.js       # 34 行，只做挂载，注册顺序敏感
            routes/app/<domain>.js    # 13 个领域路由，48 条端点
            routes/authRoutes.js      # 认证（注册/登录/验证码/重置）
service 层  services/appServices.js   # 75 个共享函数：校验、分页、去重、用户关系、映射、绑定流程
基础层      app.js config.js supabaseClient.js auth.js helpers.js mappers.js
            avatarUrl.js imageStorage.js push.js linkPreview.js privacy.js
```

### 约定

- **路由文件只做三件事**：校验入参 → 调 service/查询 → 组装响应。
  出现第二处重复逻辑就说明该往 `appServices.js` 加函数。
- **所有跨用户数据都要经过 `buildSharedUserIds`**：它是「我和伴侣」的唯一来源，
  绕开它写查询就会泄露别人的数据。
- **头像永远走 `toAvatarUrl()`**：数据库里存的是 base64 data URL（最长 169 KB），
  直接塞进响应会让 `/api/app/state` 从 5 KB 涨到 1.4 MB。外链后由 `/api/avatars/:id` 带签名下发。
- 新增迁移文件命名必须 `migration_YYYYMMDD_描述.sql`，由 `npm run db:migrate:api` 应用。

## 验证链（改完必须跑）

```bash
npx tsc --noEmit            # 类型
npm run build               # 打包（首屏预算：主包 gzip < 25 kB）
npm run test:unit           # 纯函数与工具（32/24/33/45/12）
npm run test:integration    # 真后端逻辑，不需要网络（20/86/34/6）
npm run check:text-encoding # 乱码守卫
npm run check:secrets       # 明文密钥守卫
node scripts/live-e2e.mjs   # 线上真机 E2E（23 项，会清测试账号）
```

CI（`.github/workflows/ci.yml`）跑前六项；`AI Code Review` 在每个 PR 上做规则审查并更新同一条评论。

## 已知的取舍

- `pages/Timeline.tsx`、`features/auth/Auth.tsx`、`features/avatar/PixelAvatar.tsx` 仍然偏大（600+ 行），
  它们的状态与表单步骤耦合紧，拆的时候要先抽 hook 再抽 JSX，避免拆出「只转发 props」的壳组件。
- 不再打包 webfont：字体走系统栈（PingFang SC / Noto Sans CJK / Microsoft YaHei）。
