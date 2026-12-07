#!/usr/bin/env node
/**
 * 本地 / CI 通用的代码审查机器人（不依赖任何 npm 包）。
 *
 * 设计目标：审查结论必须「可复现、有证据、不靠模型心情」。
 * 它在 PR 上由 .github/workflows/ai-code-review.yml 调用，输出一份 markdown 报告，
 * 也可以在本地手动跑：
 *
 *   node scripts/ai-review.mjs                       # 对比 origin/main
 *   node scripts/ai-review.mjs --base HEAD~3          # 对比任意提交
 *   node scripts/ai-review.mjs --base origin/main --out review.md
 *   node scripts/ai-review.mjs --staged               # 只看暂存区
 *
 * 退出码：0 = 没有阻断项；1 = 发现阻断项（密钥、生成物、乱码等）。
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const readArg = (name, fallback = null) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const hasFlag = (name) => args.includes(name);

const BASE = readArg('--base', 'origin/main');
const OUT = readArg('--out', null);
const STAGED = hasFlag('--staged');
const MAX_BYTES = 512 * 1024;

// 内容类规则（乱码、debugger、console、TODO）跳过审查器自身，见下方说明。
const SELF_SCAN_EXEMPT = new Set(['scripts/ai-review.mjs', 'scripts/ai-review-llm.mjs']);

const git = (gitArgs) =>
  execFileSync('git', gitArgs, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const diffArgs = STAGED ? ['diff', '--cached'] : ['diff', `${BASE}...HEAD`];

const safeGit = (gitArgs, fallback = '') => {
  try {
    return git(gitArgs);
  } catch {
    return fallback;
  }
};

/* ---------------------------------------------------------------- 文件清单 */

const rawNameStatus = safeGit([...diffArgs, '--name-status', '-M']);
const changed = rawNameStatus
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean)
  .map((line) => {
    const [status, ...rest] = line.split('\t');
    return { status: status[0], path: rest[rest.length - 1] };
  });

const numstat = safeGit([...diffArgs, '--numstat']);
let added = 0;
let removed = 0;
const fileStats = new Map();
for (const line of numstat.split('\n')) {
  const [a, d, file] = line.split('\t');
  if (!file) continue;
  const add = a === '-' ? 0 : Number(a) || 0;
  const del = d === '-' ? 0 : Number(d) || 0;
  added += add;
  removed += del;
  fileStats.set(file, { add, del, binary: a === '-' });
}

/* ---------------------------------------------------------------- 规则 */

const findings = [];
const add = (level, rule, detail, file = null) => findings.push({ level, rule, detail, file });

const SECRET_PATTERNS = [
  [/-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/, '私钥块'],
  [/sk-[A-Za-z0-9]{20,}/, 'OpenAI/Anthropic 风格密钥'],
  [/gh[pousr]_[A-Za-z0-9]{30,}/, 'GitHub token'],
  [/sbp_[A-Za-z0-9]{20,}/, 'Supabase publishable/secret key'],
  [/(?:AKIA|ASIA)[0-9A-Z]{16}/, 'AWS access key'],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, '疑似 JWT'],
  [/mongodb\+srv:\/\/[^\s:@]+:[^\s@]+@/, '带密码的 Mongo 连接串'],
  [/postgres(?:ql)?:\/\/[^\s:@]+:[^\s@]+@/, '带密码的 Postgres 连接串'],
];

const GENERATED_PATH = /^(dist|build|node_modules|\.next|coverage|\.cache)\//;
const SECRET_PATH = /(^|\/)(\.secrets?\/|.*\.(pem|p12|jks|keystore)$|id_rsa|id_ed25519)/;
const LOCK_FILES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']);

const readFile = (file) => {
  try {
    return fs.readFileSync(path.resolve(file), 'utf8');
  } catch {
    return '';
  }
};

/* ---------------------------------------------------------------- 逐文件检查 */

for (const entry of changed) {
  const file = entry.path;
  const stat = fileStats.get(file) || { add: 0, del: 0, binary: false };

  if (entry.status === 'D') continue;

  if (GENERATED_PATH.test(file)) {
    add('block', '生成物入库', `${file} 属于构建输出目录，不应提交`, file);
    continue;
  }

  if (SECRET_PATH.test(file)) {
    add('block', '敏感文件入库', `${file} 看起来是密钥/证书/keystore`, file);
    continue;
  }

  if (stat.binary) {
    add('info', '二进制文件', `${file}（${Math.round((fileStats.size || 0) / 1024)} 项之一）`, file);
    continue;
  }

  const size = (() => {
    try {
      return fs.statSync(path.resolve(file)).size;
    } catch {
      return 0;
    }
  })();
  if (size > MAX_BYTES) {
    add('warn', '大文件', `${file} 有 ${(size / 1024 / 1024).toFixed(2)} MB，考虑外置或压缩`, file);
  }

  const content = readFile(file);
  if (!content) continue;

  const addedLines = (safeGit([...diffArgs, '--', file]) || '')
    .split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'));

  const scanTarget = addedLines.join('\n');
  for (const [pattern, label] of SECRET_PATTERNS) {
    if (pattern.test(scanTarget)) {
      add('block', '疑似密钥硬编码', `${file} 新增行里出现「${label}」`, file);
    }
  }

  // 审查器自己的源码里必然出现这些规则的字面量（"debugger"、乱码样本、TODO 关键字），
  // 自扫只会制造误报 —— 内容类规则跳过自身，但密钥/生成物/敏感文件类照旧生效。
  if (!SELF_SCAN_EXEMPT.has(file)) {
    // 文档会把「debugger」「锟斤拷」当成被解释的对象写进正文，按阻断处理只会逼人改措辞，
    // 所以文档里的内容类命中一律降为提示，代码里照旧阻断。
    const isDoc = /\.(md|mdx|txt)$/i.test(file);
    const level = isDoc ? 'info' : 'block';

    if (/[\uFFFD]/.test(scanTarget)) {
      add(level, '编码损坏', `${file} 新增行里有 U+FFFD 替换字符（通常是 GBK/UTF-8 不匹配）`, file);
    }
    if (/锟斤拷|烫烫烫|屯屯屯/.test(scanTarget)) {
      add(level, '编码损坏', `${file} 新增行里有典型 GBK 乱码（锟斤拷/烫烫烫）`, file);
    }

    const debugLines = addedLines.filter((line) => /\bdebugger\b/.test(line));
    // 只有可执行代码里的 debugger 才是真问题；yaml/markdown/json 提到这个词多半是在解释规则
    const isCode = /\.(ts|tsx|js|jsx|mjs|cjs|py|rb|go|java|kt|php|cs|rs|swift|dart)$/i.test(file);
    if (debugLines.length && isCode) {
      add(level, '调试语句', `${file} 新增 ${debugLines.length} 处 debugger`, file);
    }

    const logs = addedLines.filter((line) => /console\.(log|debug)\(/.test(line));
    // scripts/ 下的检查器与运维脚本靠打印结果工作，测试与工具脚本不算「临时排查」
    const isTooling = /^(scripts\/|.*\.test\.|.*\.spec\.)/.test(file);
    if (logs.length >= 5 && !isTooling) {
      add('warn', '调试输出', `${file} 新增 ${logs.length} 处 console.log/debug，确认不是临时排查`, file);
    }

    const todos = addedLines.filter((line) => /\b(TODO|FIXME|XXX)\b/.test(line));
    if (todos.length && !isTooling) {
      add('info', '遗留标记', `${file} 新增 ${todos.length} 处 TODO/FIXME`, file);
    }

    const dataUrls = addedLines.filter((line) => /data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]{2000,}/.test(line));
    if (dataUrls.length) {
      add('warn', '内联大图片', `${file} 新增 ${dataUrls.length} 行超长 base64 图片，别写进源码或接口返回`, file);
    }
  }
}

/* ---------------------------------------------------------------- 跨文件规则 */

const touchedPaths = new Set(changed.map((entry) => entry.path));

// 只有真的动了依赖段才要求锁文件；只加一个 script 不需要 npm install。
const packageJsonDiff = touchedPaths.has('package.json')
  ? safeGit([...diffArgs, '--', 'package.json'])
  : '';
const dependencyLines = packageJsonDiff
  .split('\n')
  .filter((line) => /^[+-]\s*"(dependencies|devDependencies|optionalDependencies|peerDependencies)"/.test(line) ||
    (/^[+-]\s*"[^"]+":\s*"[\^~<>=0-9]/.test(line) && !line.startsWith('+++') && !line.startsWith('---')));
const lockTouched = [...touchedPaths].some((p) => LOCK_FILES.has(p));

if (touchedPaths.has('package.json') && dependencyLines.length > 0 && !lockTouched) {
  add('block', '锁文件未更新', 'package.json 的依赖版本变了但 package-lock.json 没动，CI 的 npm ci 会用旧树，必须同步提交');
}

const migrations = [...touchedPaths].filter((p) => /migration_\d{8}_[a-z0-9_]+\.sql$/.test(p));
const badMigrations = [...touchedPaths].filter(
  (p) => p.endsWith('.sql') && /migration_/i.test(p) && !/migration_\d{8}_[a-z0-9_]+\.sql$/.test(p)
);
for (const file of badMigrations) {
  add('block', '迁移命名不合规', `${file} 必须是 migration_YYYYMMDD_描述.sql（按文件名排序执行）`, file);
}
if (migrations.length > 1) {
  add('warn', '一次提交多个迁移', `本次新增/修改 ${migrations.length} 个迁移，确认顺序与幂等性`);
}

// 纯搬运（把重复实现收进共享模块）不该被逼着补测试；只有后端真加了逻辑才提示
const BACKEND_TEST_HINT_MIN_LINES = 30;
const backendAddedLines = [...fileStats.entries()]
  .filter(([p]) => p.startsWith('backend/src/'))
  .reduce((sum, [, stat]) => sum + stat.add, 0);
const touchedBackend = [...touchedPaths].some((p) => p.startsWith('backend/src/'));
const touchedTests = [...touchedPaths].some((p) => p.startsWith('scripts/test'));
if (touchedBackend && !touchedTests && backendAddedLines >= BACKEND_TEST_HINT_MIN_LINES) {
  add(
    'info',
    '后端改动没有配套测试',
    `backend/src 新增 ${backendAddedLines} 行但没有新增/修改 scripts/test*，确认是否漏了回归`
  );
}

const changedLockOnly = changed.length > 0 && changed.every((entry) => LOCK_FILES.has(entry.path));
if (changedLockOnly) {
  add('info', '只改了锁文件', '确认这是有意的依赖更新，而不是本地 npm 版本差异');
}

/* ---------------------------------------------------------------- 报告 */

const rows = changed
  .map((entry) => {
    const stat = fileStats.get(entry.path) || { add: 0, del: 0 };
    const marks = findings.filter((f) => f.file === entry.path).map((f) => ({ block: '🛑', warn: '⚠️', info: 'ℹ️' }[f.level]));
    return `| ${entry.status} | \`${entry.path}\` | +${stat.add} / -${stat.del} | ${[...new Set(marks)].join(' ') || '—'} |`;
  })
  .join('\n');

const byLevel = (level) => findings.filter((f) => f.level === level);
const blocks = byLevel('block');
const warns = byLevel('warn');
const infos = byLevel('info');

const section = (title, list) =>
  list.length
    ? `### ${title}（${list.length}）\n\n${list
        .map((f) => `- **${f.rule}**：${f.detail}${f.file ? ` — \`${f.file}\`` : ''}`)
        .join('\n')}\n`
    : `### ${title}（0）\n\n没有发现。\n`;

const verdict = blocks.length
  ? `🛑 **需要修改**：${blocks.length} 个阻断项，${warns.length} 个提醒。`
  : warns.length
    ? `⚠️ **可以合并，但建议先看提醒**：${warns.length} 个提醒。`
    : '✅ **通过**：没有阻断项也没有提醒。';

const report = `<!-- ai-review-bot -->
## 🤖 代码审查报告

${verdict}

| 项 | 值 |
| --- | --- |
| 对比基准 | \`${STAGED ? '(暂存区)' : BASE}\` |
| 文件数 | ${changed.length} |
| 增删行 | +${added} / -${removed} |
| 阻断 / 提醒 / 提示 | ${blocks.length} / ${warns.length} / ${infos.length} |

${section('阻断项', blocks)}
${section('提醒', warns)}
${section('提示', infos)}
<details><summary>改动文件（${changed.length}）</summary>

| 状态 | 文件 | 行数 | 标记 |
| --- | --- | --- | --- |
${rows || '| — | （没有改动） | — | — |'}

</details>

<sub>由 \`scripts/ai-review.mjs\` 生成：规则可复现，不依赖外部模型。密钥扫描、生成物、编码、迁移命名、锁文件一致性都是硬阻断。</sub>
`;

if (OUT) {
  fs.writeFileSync(OUT, report, 'utf8');
  console.log(`报告已写入 ${OUT}`);
} else {
  console.log(report);
}

if (blocks.length) {
  console.error(`\n${blocks.length} 个阻断项：退出码 1`);
  process.exitCode = 1;
}
