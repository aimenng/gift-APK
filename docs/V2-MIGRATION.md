# v2 迁移契约（功能页）

把 1.0 的功能页迁到 v2 设计系统。**这是纯视觉/结构迁移，不许改行为。**

## 必读

1. `DESIGN.md` —— 视觉宪法（为什么长这样）
2. `src/design/tokens.css` —— 可用的 class 与 token 清单（怎么写）
3. `src/design/motion.ts` —— `enter` / `stagger` / `roll` / `breathe` / `SPRING`
4. 参照已迁移的样板：`src/features/home/Home.tsx`、`src/features/home/widgets/*.tsx`、`src/features/capsule/CapsuleModal.tsx`

## 硬规则

- **只改样式与结构，不改逻辑。** state、副作用、API 调用、事件处理、props 签名、文案全部原样保留。发现真 bug 就单独记下来报告，不要顺手改。
- **不许引入 `--eye-*` 变量。** 旧页面的 `bg-[var(--eye-bg-primary)]`、`text-[var(--eye-text-primary)]`、`border-[var(--eye-border)]`、`bg-eye-bg-secondary` 全部替换成 v2 的 class 或 token（`--paper` / `--paper-2` / `--paper-3` / `--ink` / `--ink-2` / `--ink-3` / `--hairline`）。
- **不许在 v2 class 上叠 Tailwind 的 `bg-*` / `text-*` / `border-*` / `transition-*`。** `tokens.css` 在 `index.css` 之后加载，同优先级下 v2 赢，叠了会出现「改了没反应」。
- **不许手写 `rounded-2xl` / `rounded-3xl` / `rounded-xl`。** 用 `--r-sm` 12px / `--r-md` 20px / `--r-lg` 28px / `--r-xl` 36px 对应的 class（`.v2-card` / `.v2-input` / `.v2-sheet` / `.v2-modal` / `.v2-btn` / `.v2-chip` / `.v2-list`）。
- **衬线只给有纪念意义的数字**（在一起天数、专注倒计时、纪念日倒数）。其余一律 `--font-ui`。见 DESIGN.md §3.1。
- **不许删掉 `pt-safe-top` / `pb-safe-bottom` / `env(safe-area-inset-*)`** 这类安全区处理。
- **保留所有 `aria-label` / `role` / `title`**。原来的可访问性钩子一个都不能少。
- **保留 `prefers-reduced-motion` 降级**：动效用 `framer-motion` 时必须被 `<MotionConfig reducedMotion="user">` 包住，或页面本身在 `motion` 的 `transition` 上用 `SPRING` / `enter`。

## 组件替换对照

| 1.0 写法 | v2 写法 |
| --- | --- |
| `<div className="flex flex-col h-full w-full bg-[var(--eye-bg-primary)]">` | `<div className="v2-page flex min-h-full w-full flex-col">` |
| sticky header（`bg-eye-bg-primary/80 backdrop-blur-2xl border-b`） | `<header className="v2-page-header">` |
| `rounded-2xl bg-[var(--eye-bg-secondary)] p-4 border border-[var(--eye-border)] shadow-sm` | `<section className="v2-card p-4">` |
| 设置行（`rounded-xl p-3 bg-[var(--eye-bg-secondary)] border`） | `<div className="v2-list">` + `<button className="v2-row v2-row-interactive">` |
| 圆形图标按钮（`p-2 rounded-full hover:bg-[var(--eye-bg-secondary)]`） | `<button className="v2-icon-btn">` |
| 主按钮（`w-full h-12 rounded-xl bg-primary text-white`） | `<button className="v2-btn v2-btn-primary w-full">` |
| 次按钮（`border border-[var(--eye-border)] bg-[var(--eye-bg-secondary)]`） | `<button className="v2-btn v2-btn-secondary w-full">` |
| 文字按钮 | `<button className="v2-btn v2-btn-ghost">` |
| 输入框（`h-12 rounded-xl bg-[var(--eye-bg-secondary)] border-2 ...`） | `<input className="v2-input">` + 错误用 `.v2-field-error` |
| 底部抽屉（`rounded-t-3xl sm:rounded-3xl bg-[var(--eye-bg-primary)] shadow-2xl animate-slide-up`） | `.v2-modal-backdrop` + `.v2-modal` + `.v2-modal-handle` + `.v2-modal-header` / `.v2-modal-body` / `.v2-modal-footer` |
| 分段切换（`flex-1 bg-[var(--eye-bg-secondary)] p-1 rounded-xl`） | `.v2-segmented` + `.v2-segmented-item` + `.is-active` |
| 头像（`w-16 h-16 rounded-full bg-gray-200 bg-cover`） | `.v2-avatar` + `.v2-avatar-sm/md/lg` |
| 空态插画 + 文案 | `.v2-empty` + `.v2-empty-title` + `.v2-empty-body` |
| 开关 | `.v2-toggle` + `.is-on`（必须带 `role="switch"` 与 `aria-checked`） |
| 统计数字 | `.v2-stat` + `.v2-stat-value`（衬线）+ `.v2-stat-label` |

## 动效

- 列表/卡片入场用 `variants.enter` + `variants.stagger(index)`。
- 数字滚动用 `variants.roll`。
- 呼吸类用 `variants.breathe`。
- 一次性弹入用 `SPRING.pop`，轻推用 `SPRING.soft`。
- 不要为了动效加动效：超过 3 处同类元素一起动就改成 stagger，别让整页一起飞。

## 验收（每个 agent 必须自己跑）

```bash
npx tsc --noEmit                      # 必须 TSC_EXIT=0
npm run check:dead                    # 不许留没人用的导出
npm run check:api                     # 前后端调用点必须仍然对齐
```

改完在报告里写清楚：改了哪些文件、哪些地方没迁（及原因）、发现的真 bug（不要自己修）。
