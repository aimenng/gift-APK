// 判断「原始 .env 里的真实密钥」是否出现在任何 git 已跟踪文件里。
// 只输出「哪个值 / 出现在哪」——绝不打印值本身。
const fs = require('fs');
const { execFileSync } = require('child_process');

const envPath = process.argv[2];
const raw = fs.readFileSync(envPath, 'utf8');
const env = {};
for (const line of raw.split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) continue;
  const eq = trimmed.indexOf('=');
  if (eq < 0) continue;
  env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
}

const suspects = ['SUPABASE_SERVICE_ROLE_KEY', 'JWT_SECRET', 'SMTP_PASS', 'SMTP_USER', 'SMTP_HOST', 'SUPABASE_URL'];
const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);

const found = new Map();
for (const file of files) {
  if (/\.(jks|png|jpg|webp|woff2?|ttf|ico)$/i.test(file)) continue;
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  for (const key of suspects) {
    const value = env[key];
    if (!value || value.length < 8) continue;
    if (text.includes(value)) {
      if (!found.has(key)) found.set(key, []);
      found.get(key).push(file);
    }
  }
}

for (const key of suspects) {
  const hits = found.get(key);
  console.log(`${key}: ${hits ? 'LEAKED in ' + hits.join(', ') : 'not in tracked files'}`);
}