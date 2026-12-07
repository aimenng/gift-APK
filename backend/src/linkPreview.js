/**
 * 愿望清单的链接卡片抓取（见 制作情侣纪念APP的开发建议.docx §5.3）。
 *
 * 用户会粘小红书 / 抖音 / B 站 / 地图链接进来，我们把它变成一张带封面和标题的卡片。
 *
 * 这段逻辑有两件事必须守住：
 *  1. 只抓公网 http(s)。服务端替用户发请求，等于一个免费的 SSRF 跳板，所以
 *     hostname 先按字面黑名单挡一遍，再用 DNS 解析结果挡私网段，重定向还要重新校验。
 *  2. 只读一小段。目标站可能是 200MB 的页面或永远不结束的流，所以有时长上限，
 *     有字节上限，读完立刻 cancel。
 *
 * 抓取失败不是错误路径：抓不到就返回 null，前端只显示一个普通链接。
 */

import { buildHttpError } from './httpErrors.js';

export const LINK_PREVIEW_TIMEOUT_MS = 6000;
export const LINK_PREVIEW_MAX_BYTES = 512 * 1024;
export const LINK_PREVIEW_MAX_REDIRECTS = 3;
export const LINK_MAX_LENGTH = 2000;

const BLOCKED_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);
const BLOCKED_SUFFIXES = ['.local', '.internal', '.localhost', '.home.arpa'];

export const isPrivateIp = (ip) => {
  const raw = String(ip || '').trim().toLowerCase();
  if (!raw) return true;

  const v4 = raw.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = v4.slice(1).map(Number);
    if (v4.slice(1).some((part) => Number(part) > 255)) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
    if (a >= 224) return true; // multicast / reserved / broadcast
    return false;
  }

  // IPv6: loopback, link-local, unique-local, IPv4-mapped
  if (raw === '::1' || raw === '::') return true;
  if (raw.startsWith('fe80') || raw.startsWith('fc') || raw.startsWith('fd')) return true;
  if (raw.startsWith('::ffff:')) return isPrivateIp(raw.slice('::ffff:'.length));
  return false;
};

const assertHostIsPublic = (hostname) => {
  const host = String(hostname || '').toLowerCase();
  if (!host) throw buildHttpError(400, '链接缺少域名');
  if (BLOCKED_HOSTS.has(host)) throw buildHttpError(400, '不支持内网地址');
  if (BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw buildHttpError(400, '不支持内网地址');
  }
  // A bare IP literal never goes through DNS, so check it directly.
  if (/^[\d.]+$/.test(host) || host.includes(':')) {
    if (isPrivateIp(host.replace(/^\[|\]$/g, ''))) throw buildHttpError(400, '不支持内网地址');
  }
};

/**
 * 校验并规范化用户提交的链接。
 * @param {string} rawUrl
 * @param {{ lookupImpl?: Function }} [deps] 测试时可注入假的 DNS
 * @returns {Promise<URL>}
 */
export const assertPublicHttpUrl = async (rawUrl, deps = {}) => {
  const raw = String(rawUrl || '').trim();
  if (!raw) throw buildHttpError(400, 'url 为必填项');
  if (raw.length > LINK_MAX_LENGTH) throw buildHttpError(400, '链接过长');

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw buildHttpError(400, '链接格式无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw buildHttpError(400, '仅支持 http/https 链接');
  }

  assertHostIsPublic(parsed.hostname);

  const lookup = deps.lookupImpl || (await import('node:dns/promises')).lookup;
  let addresses;
  try {
    addresses = await lookup(parsed.hostname, { all: true });
  } catch {
    throw buildHttpError(400, '无法解析该域名');
  }
  const list = Array.isArray(addresses) ? addresses : [addresses];
  if (!list.length || list.some((entry) => isPrivateIp(entry?.address))) {
    throw buildHttpError(400, '不支持内网地址');
  }

  return parsed;
};

const decodeHtmlEntities = (text) =>
  String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));

const pickMetaContent = (html, patterns) => {
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decodeHtmlEntities(match[1]).trim();
  }
  return '';
};

export const parseLinkPreview = (html, url) => {
  const title =
    pickMetaContent(html, [
      /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i,
      /<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:title["']/i,
      /<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']*)["']/i,
      /<title[^>]*>([\s\S]*?)<\/title>/i,
    ]) || url.hostname;

  const description = pickMetaContent(html, [
    /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i,
    /<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:description["']/i,
    /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i,
  ]);

  let image = pickMetaContent(html, [
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']*)["']/i,
    /<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:image["']/i,
    /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']*)["']/i,
  ]);
  if (image && !/^https?:\/\//i.test(image)) {
    try {
      image = new URL(image, url).toString();
    } catch {
      image = '';
    }
  }

  return {
    url: url.toString(),
    host: url.hostname,
    title: (title || url.hostname).replace(/\s+/g, ' ').slice(0, 300),
    description: description.replace(/\s+/g, ' ').slice(0, 500),
    image: image && image.length <= 2000 ? image : '',
    favicon: `${url.origin}/favicon.ico`,
  };
};

const readCappedText = async (response) => {
  const reader = response.body?.getReader();
  if (!reader) throw buildHttpError(400, '目标站点无可读内容');

  const chunks = [];
  let total = 0;
  while (total < LINK_PREVIEW_MAX_BYTES) {
    // eslint-disable-next-line no-await-in-loop
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    total += value.byteLength;
  }
  reader.cancel().catch(() => undefined);
  return Buffer.concat(chunks).toString('utf8');
};

const fetchHtml = async (url, redirectsLeft, deps) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LINK_PREVIEW_TIMEOUT_MS);
  try {
    const response = await fetch(url.toString(), {
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; GiftsPreview/1.0)',
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || redirectsLeft <= 0) throw buildHttpError(400, '链接跳转过多');
      const nextUrl = new URL(location, url);
      // Re-validate: a redirect to 127.0.0.1 is the classic SSRF escape.
      const checked = await assertPublicHttpUrl(nextUrl.toString(), deps);
      return fetchHtml(checked, redirectsLeft - 1, deps);
    }

    if (!response.ok) throw buildHttpError(400, `目标站点返回 ${response.status}`);
    const contentType = String(response.headers.get('content-type') || '');
    if (!contentType.includes('html')) throw buildHttpError(400, '目标不是网页');

    return await readCappedText(response);
  } catch (error) {
    if (error?.status) throw error;
    throw buildHttpError(400, error?.name === 'AbortError' ? '抓取超时' : '抓取失败');
  } finally {
    clearTimeout(timer);
  }
};

/**
 * 抓取一个链接的卡片信息。抓不到就返回 null，调用方退回普通链接展示。
 */
export const fetchLinkPreview = async (rawUrl, deps = {}) => {
  try {
    const url = await assertPublicHttpUrl(rawUrl, deps);
    const html = await fetchHtml(url, LINK_PREVIEW_MAX_REDIRECTS, deps);
    return parseLinkPreview(html, url);
  } catch (error) {
    if (error?.status === 400) return null;
    throw error;
  }
};
