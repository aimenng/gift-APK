#!/usr/bin/env node
/**
 * 前后端接口契约检查：把前端真正发出的请求与后端注册的路由对一遍。
 *
 * 目的：重构/删代码之后，「前端调了个不存在的接口」和「后端留了一堆没人用的接口」
 * 都不会有任何报错，只会在用户点下去的时候 404。这个脚本把它们变成 CI 红灯。
 *
 * 用法：node scripts/check-api-contract.mjs
 * 退出码：0 = 完全对齐；1 = 有缺口（会逐条打印）
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

// 不走 apiGet/apiPost 的接口（例如头像由 <img src> 直接请求、健康检查给探针用）
const WAIVERS = new Set([
  'GET /health',
  'GET /avatars/:x',
  // 网页端用 POST /push/unsubscribe，测试脚本用 DELETE，两个动词共用同一个 handler
  'DELETE /push/unsubscribe',
]);

const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
};

const prefixOf = (file) => {
  const rel = file.replace(/\\/g, '/');
  if (rel.includes('authRoutes')) return '/api/auth';
  return '/api';
};

// ---- 后端：router.<method>('<path>' ----
const routes = [];
for (const file of walk(path.join(ROOT, 'backend/src/routes')).filter((f) => f.endsWith('.js'))) {
  const text = fs.readFileSync(file, 'utf8');
  const re = /router\.(get|post|patch|put|delete)\(\s*'([^']+)'/g;
  let m;
  while ((m = re.exec(text))) {
    routes.push({
      method: m[1].toUpperCase(),
      full: (prefixOf(file) + m[2]).replace(/\/$/, ''),
      file: path.relative(ROOT, file).replace(/\\/g, '/'),
    });
  }
}

// ---- 前端：apiGet/apiPost/apiPatch/apiPut/apiDelete ----
const METHOD_OF = { apiGet: 'GET', apiPost: 'POST', apiPatch: 'PATCH', apiPut: 'PUT', apiDelete: 'DELETE' };
const calls = new Map();
for (const file of walk(path.join(ROOT, 'src')).filter((f) => /\.(ts|tsx)$/.test(f))) {
  const text = fs.readFileSync(file, 'utf8');
  const re = /\b(apiGet|apiPost|apiPatch|apiPut|apiDelete)(?:<[^(]*>)?\(\s*[`'"]([^`'"]+)[`'"]/g;
  let m;
  while ((m = re.exec(text))) {
    const method = METHOD_OF[m[1]];
    calls.set(`${method} ${m[2]}`, { method, route: m[2], file: path.relative(ROOT, file).replace(/\\/g, '/') });
  }
}

// 前端路径相对 API_BASE_URL（含 /api），后端路由带 /api 前缀 → 比对前统一去掉 /api
const norm = (p) =>
  p
    .replace(/\$\{[^}]+\}/g, ':x')
    .replace(/([?&][^=]+=[^&]*)/g, '')
    .replace(/\/$/, '')
    .replace(/^\/api(?=\/|$)/, '')
    .replace(/:[A-Za-z0-9_]+/g, ':x');

const routeKeys = new Map(routes.map((r) => [`${r.method} ${norm(r.full)}`, r]));

const missingRoutes = [];
for (const call of calls.values()) {
  const key = `${call.method} ${norm(call.route)}`;
  if (!routeKeys.has(key) && !WAIVERS.has(`${call.method} ${norm(call.route)}`)) missingRoutes.push(call);
}

const callKeys = new Set([...calls.values()].map((c) => `${c.method} ${norm(c.route)}`));
const unusedRoutes = routes.filter((r) => {
  const key = `${r.method} ${norm(r.full)}`;
  return !callKeys.has(key) && !WAIVERS.has(key);
});

console.log(`接口契约：后端 ${routes.length} 条路由 / 前端 ${calls.size} 个调用点`);

if (!missingRoutes.length && !unusedRoutes.length) {
  console.log('✅ 双向完全对齐');
  process.exit(0);
}

if (missingRoutes.length) {
  console.log(`\n❌ 前端调用了不存在的接口 ${missingRoutes.length} 个：`);
  for (const c of missingRoutes) console.log(`   ${c.method} ${c.route}   <- ${c.file}`);
}
if (unusedRoutes.length) {
  console.log(`\n❌ 后端有路由但没人调用 ${unusedRoutes.length} 条：`);
  for (const r of unusedRoutes) console.log(`   ${r.method} ${r.full}   (${r.file})`);
}
console.log('\n如果确实是内部/探针接口，把它加进本脚本顶部的 WAIVERS。');
process.exit(1);
