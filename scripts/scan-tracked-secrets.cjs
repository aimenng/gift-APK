// 在 git 已跟踪的文件里扫描「看起来像真密钥」的字符串，避免把密钥推到公开仓库。
// 只报告 文件:行:命中类型，绝不打印命中的值本身。
//
// 分级：
//   high   —— 几乎不可能是占位符（Supabase secret key、JWT 实体、AWS AK、私钥块）。
//             命中即让脚本以非 0 退出，可以直接当成 CI 闸门。
//   medium —— 赋值式命中（SMTP_PASS= / JWT_SECRET= / postgres://user:pass@ / 长 Bearer）。
//             这类在示例文件与测试桩里合法存在，只提示人工确认，不影响退出码。
const { execFileSync } = require('child_process');
const fs = require('fs');

const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
  .split(/\r?\n/)
  .filter(Boolean)
  .filter((file) => /\.(js|mjs|cjs|ts|tsx|json|properties|yml|yaml|gradle|md|example|development|production|xml|sh)$|(^|\/)\.env/.test(file));

const patterns = [
  { name: 'supabase-secret-key', severity: 'high', re: /sb_secret_[A-Za-z0-9_-]{10,}/ },
  { name: 'jwt-token-literal', severity: 'high', re: /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/ },
  { name: 'aws-access-key', severity: 'high', re: /AKIA[0-9A-Z]{16}/ },
  { name: 'private-key-block', severity: 'high', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: 'postgres-url-with-password', severity: 'medium', re: /postgres(?:ql)?:\/\/[^\s:@]+:[^\s@]+@/ },
  { name: 'smtp-password-assignment', severity: 'medium', re: /SMTP_PASS\s*=\s*\S{6,}/i },
  { name: 'jwt-secret-assignment', severity: 'medium', re: /JWT_SECRET\s*=\s*[A-Za-z0-9+/=_-]{16,}/ },
  { name: 'long-bearer-literal', severity: 'medium', re: /Bearer\s+[A-Za-z0-9_-]{30,}/ },
];

// 占位符词汇：整行出现任一即视为「不是真密钥」，不报。
// （这些词出现在示例文件、文档教程、测试桩里是正常的。）
const PLACEHOLDER_MARKERS = [
  /your[-_]/i,
  /你的/,
  /example\.(com|org|net|supabase\.co)/i,
  /change-me/i,
  /replace[-_]/i,
  /placeholder/i,
  /redacted/i,
  /dummy/i,
  /\bxxxx/i,
  /<[^>]+>/,
  /\{\{[^}]*\}\}/,
  /\*{4,}/,
  /^(?:\/\/|#)/,
];

const isPlaceholderLine = (line) => PLACEHOLDER_MARKERS.some((re) => re.test(line));

// 允许清单：已知的测试桩/文档示例，键为 `文件::命中类型`。
// 只允许 medium，high 级别一律不允许豁免（真密钥不该靠白名单活下去）。
const ALLOWLIST_FILE = 'scripts/secret-scan-allowlist.json';
let allowlist = new Map();
try {
  const parsed = JSON.parse(fs.readFileSync(ALLOWLIST_FILE, 'utf8'));
  for (const entry of parsed.entries || []) {
    allowlist.set(`${entry.file}::${entry.pattern}`, entry.reason || '已确认不是真密钥');
  }
} catch {
  // 没有清单文件也照常跑
}

let highHits = 0;
let mediumHits = 0;
let allowedHits = 0;

// 签名材料本身就是私钥：只要被 git 跟踪就算高危，不需要看内容。
// （历史上 android/upload-keystore.jks 真被推送过，这是补回来的闸门。）
const trackedSigningFiles = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
  .split(/\r?\n/)
  .filter(Boolean)
  .filter((file) => /(\.jks|\.keystore)$/i.test(file) || /(^|\/)keystore\.properties$/i.test(file));
for (const file of trackedSigningFiles) {
  highHits += 1;
  console.log(`HIGH  ${file}  tracked-signing-material`);
}

for (const file of files) {
  if (/\.(jks|keystore|png|jpg|jpeg|gif|webp|woff2?|ttf)$/i.test(file)) continue;
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  // 打包产物与二进制误判概率高，直接跳过
  if (file.startsWith('dist/') || file.startsWith('android/app/build/')) continue;
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line || isPlaceholderLine(line)) return;
    for (const { name, severity, re } of patterns) {
      if (!re.test(line)) continue;
      const allowReason = allowlist.get(`${file}::${name}`);
      if (allowReason && severity !== 'high') {
        allowedHits += 1;
        console.log(`ALLOW  ${file}:${index + 1}  ${name}  — ${allowReason}`);
        continue;
      }
      if (severity === 'high') highHits += 1;
      else mediumHits += 1;
      console.log(`${severity.toUpperCase()}  ${file}:${index + 1}  ${name}`);
    }
  });
}

if (highHits > 0) {
  console.log(`\nFAIL: ${highHits} 处高置信度密钥命中，必须先移除再提交。`);
  process.exit(1);
}
if (mediumHits > 0) {
  console.log(`\nWARN: ${mediumHits} 处赋值式命中，请人工确认是否为占位符（不影响退出码）。`);
} else {
  const suffix = allowedHits > 0 ? `（另有 ${allowedHits} 处已豁免）` : '';
  console.log(`CLEAN: 已跟踪文件里没有发现疑似真密钥。${suffix}`);
}
