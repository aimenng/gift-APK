#!/usr/bin/env node
/**
 * 杂乱代码检查：孤儿模块 / 没人用的导出 / 遗留调试语句。
 *
 * 前端没有 TypeScript 的 "noUnusedExports"，删功能之后留下的孤儿文件和导出
 * 不会报错，只会一直躺在仓库里。这个脚本把它们变成 CI 红灯。
 *
 * 用法：node scripts/check-dead-code.mjs
 * 退出码：0 = 干净；1 = 有必须处理的项（TODO 只提示，不阻断）
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

// 入口文件本来就不会被 import；vite-env.d.ts 是类型引用文件
const ENTRY_FILES = new Set(['src/main.tsx', 'src/app/App.tsx', 'src/vite-env.d.ts']);
// 只被测试脚本（非 src）用到的导出
const TEST_ONLY_EXPORTS = new Set(['pendingFocusSessionCount']);

const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
};

const read = (f) => fs.readFileSync(f, 'utf8');
const rel = (f) => path.relative(ROOT, f).replace(/\\/g, '/');

const files = walk(path.join(ROOT, 'src')).filter((f) => /\.(ts|tsx)$/.test(f));

// ---- 1. 孤儿模块 ----
const importTargets = new Set();
const importRe = /from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
for (const f of files) {
  const text = read(f);
  importRe.lastIndex = 0;
  let m;
  while ((m = importRe.exec(text))) {
    const spec = m[1] || m[2];
    if (!spec) continue;
    let base;
    if (spec.startsWith('@/')) base = path.join(ROOT, 'src', spec.slice(2));
    else if (spec.startsWith('.')) base = path.resolve(path.dirname(f), spec);
    else continue;
    for (const cand of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) importTargets.add(cand);
    }
  }
}
const orphans = files.filter((f) => !importTargets.has(f) && !ENTRY_FILES.has(rel(f)));

// ---- 2. 没人用的导出 ----
const allText = files.map(read).join('\n');
const unusedExports = [];
for (const f of files) {
  const text = read(f);
  const re = /export\s+(?:const|function|class|interface|type|enum)\s+([A-Za-z0-9_]+)/g;
  let m;
  while ((m = re.exec(text))) {
    const name = m[1];
    if (TEST_ONLY_EXPORTS.has(name)) continue;
    const uses = allText.split(new RegExp(`\\b${name}\\b`)).length - 1;
    if (uses <= 1) unusedExports.push({ name, file: rel(f) });
  }
}

// ---- 3. 遗留调试 ----
const blockers = [];
const todos = [];
for (const f of files) {
  read(f)
    .split('\n')
    .forEach((line, i) => {
      const at = `${rel(f)}:${i + 1}`;
      if (/\bdebugger\b/.test(line) || /console\.(log|debug)\(/.test(line)) {
        blockers.push(`${at}  ${line.trim().slice(0, 100)}`);
      } else if (/\bTODO\b|\bFIXME\b/.test(line)) {
        todos.push(`${at}  ${line.trim().slice(0, 100)}`);
      }
    });
}

console.log(`扫描 src ${files.length} 个文件`);

if (orphans.length) {
  console.log(`\n❌ 孤儿模块 ${orphans.length} 个（没有任何文件 import）：`);
  orphans.forEach((f) => console.log('   ' + rel(f)));
}
if (unusedExports.length) {
  console.log(`\n❌ 没人用的导出 ${unusedExports.length} 个：`);
  unusedExports.forEach((e) => console.log(`   ${e.name}   (${e.file})`));
}
if (blockers.length) {
  console.log(`\n❌ 遗留调试语句 ${blockers.length} 处：`);
  blockers.forEach((b) => console.log('   ' + b));
}
if (todos.length) {
  console.log(`\nℹ️  TODO/FIXME ${todos.length} 处（不阻断）：`);
  todos.forEach((t) => console.log('   ' + t));
}

const failed = orphans.length + unusedExports.length + blockers.length;
if (failed === 0) {
  console.log('\n✅ 没有孤儿模块、没人用的导出或遗留调试语句');
  process.exit(0);
}
process.exit(1);
