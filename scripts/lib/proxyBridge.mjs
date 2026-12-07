// Node 的 fetch 不走 Windows 系统代理：直连 vercel.com / supabase.com 会
// UND_ERR_CONNECT_TIMEOUT，而 PowerShell / 浏览器走 Clash 之类的本地代理是通的。
// 这个 helper 负责「发现代理 → 用 --use-env-proxy 重跑自己」，让脚本对用户透明。
import { spawnSync } from 'node:child_process';
import { execFileSync } from 'node:child_process';

const REEXEC_FLAG = '__PLATFORM_PROXY_REEXEC';

function registryProxy() {
  if (process.platform !== 'win32') return '';
  try {
    const out = execFileSync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyServer'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const match = /ProxyServer\s+REG_SZ\s+(\S+)/.exec(out);
    if (!match) return '';
    const raw = match[1];
    // 可能是 "127.0.0.1:7897" 或 "http=127.0.0.1:7897;https=127.0.0.1:7897"
    const https = /https=([^;]+)/i.exec(raw);
    const value = (https ? https[1] : raw.split(';')[0]).trim();
    if (!value) return '';
    return /^https?:\/\//i.test(value) ? value : `http://${value}`;
  } catch {
    return '';
  }
}

function knownProxy() {
  return (
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    registryProxy() ||
    ''
  );
}

async function directReachable(url, timeoutMs = 4000) {
  try {
    await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(timeoutMs) });
    return true;
  } catch {
    return false;
  }
}

// 在脚本最前面 await ensureProxyBridge()：需要时会重跑自身并退出。
export async function ensureProxyBridge(probeUrl = 'https://api.vercel.com/v2/user') {
  if (process.env[REEXEC_FLAG]) return;
  if (process.env.HTTPS_PROXY || process.env.https_proxy) return;

  if (await directReachable(probeUrl)) return;

  const proxy = knownProxy();
  if (!proxy) {
    console.log('提示：直连失败且未发现可用代理，后续网络检查可能全部超时。');
    return;
  }

  console.log(`直连不通，改用代理 ${proxy} 重跑自检…\n`);
  const result = spawnSync(process.execPath, ['--use-env-proxy', ...process.argv.slice(1)], {
    stdio: 'inherit',
    env: {
      ...process.env,
      HTTPS_PROXY: proxy,
      HTTP_PROXY: process.env.HTTP_PROXY || proxy,
      [REEXEC_FLAG]: '1',
    },
  });
  process.exit(result.status ?? 1);
}
