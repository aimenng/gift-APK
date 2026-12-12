// One reproducible local entry point; existing test/check scripts remain intact.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run this entry with npm run verify so npm-cli is resolved portably.');
const steps = [
  ['Frontend typecheck', 'node_modules/typescript/bin/tsc', '--noEmit'],
  ['Shared runtime contracts typecheck', 'node_modules/typescript/bin/tsc', '-p', 'tsconfig.contracts.json'],
  ['Backend identifiers', npm, 'run', 'check:undefined'],
  ['Existing unit, HTTP integration and PostgreSQL assertions', npm, 'test'],
  ['Session, feature UI and atomic migration behavior regressions', npm, 'run', 'test:engineering'],
  ['Full-site QA regressions (events / memories / period / settings)', npm, 'run', 'test:qa'],
  ['Static API path/method alignment (not behavior coverage)', npm, 'run', 'check:api'],
  ['Dead code checks', npm, 'run', 'check:dead'],
  ['Text encoding', npm, 'run', 'check:text-encoding'],
  ['Tracked secret scan', npm, 'run', 'check:secrets'],
  ['Production build', npm, 'run', 'build'],
];
for (const [label, ...args] of steps) {
  console.log(`\n=== ${label} ===`);
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.error || result.signal || result.status !== 0) {
    console.error(`Verification stopped: ${label}`, result.error?.message || result.signal || result.status);
    process.exit(1);
  }
}
console.log(`\nVERIFICATION_COMPLETE steps=${steps.length} failed=0`);
