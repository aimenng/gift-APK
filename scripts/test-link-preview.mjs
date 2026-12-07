// Regression test for backend/src/linkPreview.js.
//
// Two contracts matter here:
//  1. The preview endpoint fetches arbitrary user-supplied URLs from the server.
//     That is an SSRF gadget if it ever loses the private-range check, so the
//     guard is pinned against the obvious bypasses (loopback, metadata IP,
//     .local, redirect to a private host).
//  2. Metadata parsing must degrade to the hostname rather than throwing, and it
//     must not trust a relative og:image without resolving it.
//
// Runs on plain Node, no test framework. Requires Node >= 22.6.

const NODE_MAJOR = Number(process.versions.node.split('.')[0]);
const NODE_MINOR = Number(process.versions.node.split('.')[1]);
if (NODE_MAJOR < 22 || (NODE_MAJOR === 22 && NODE_MINOR < 6)) {
  console.error(`needs Node >= 22.6 (running ${process.versions.node}).`);
  process.exit(1);
}

const { isPrivateIp, assertPublicHttpUrl, parseLinkPreview, LINK_MAX_LENGTH } = await import(
  '../backend/src/linkPreview.js'
);

let pass = 0;
let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${name} ${extra}`);
  }
};

const rejects = async (name, url, lookupImpl) => {
  try {
    await assertPublicHttpUrl(url, { lookupImpl });
  } catch (error) {
    check(name, error?.status === 400, `status=${error?.status}`);
    return;
  }
  check(name, false, 'expected a 400, got through');
};

const accepts = async (name, url, lookupImpl) => {
  try {
    const parsed = await assertPublicHttpUrl(url, { lookupImpl });
    check(name, typeof parsed?.hostname === 'string' && parsed.hostname.length > 0);
  } catch (error) {
    check(name, false, `unexpected rejection: ${error?.message}`);
  }
};

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
const privateLookup = async () => [{ address: '10.0.0.7', family: 4 }];

console.log('[1] 私网 IP 判定');
{
  check('10.x 是内网', isPrivateIp('10.1.2.3') === true);
  check('127.0.0.1 是内网', isPrivateIp('127.0.0.1') === true);
  check('192.168.x 是内网', isPrivateIp('192.168.31.5') === true);
  check('172.16-31 是内网', isPrivateIp('172.20.0.1') === true);
  check('172.32 不算内网', isPrivateIp('172.32.0.1') === false);
  check('169.254 元数据地址是内网', isPrivateIp('169.254.169.254') === true);
  check('100.64 CGNAT 是内网', isPrivateIp('100.100.0.1') === true);
  check('224+ 组播是内网', isPrivateIp('239.0.0.1') === true);
  check('::1 是内网', isPrivateIp('::1') === true);
  check('fe80 是内网', isPrivateIp('fe80::1') === true);
  check('fd00 是内网', isPrivateIp('fd12:3456::1') === true);
  check('IPv4-mapped 私网是内网', isPrivateIp('::ffff:192.168.1.1') === true);
  check('公网 IPv4 放行', isPrivateIp('93.184.216.34') === false);
  check('公网 IPv6 放行', isPrivateIp('2606:2800:220:1::1') === false);
  check('空值按内网处理', isPrivateIp('') === true);
  check('非法段按内网处理', isPrivateIp('10.0.0.999') === true);
}

console.log('[2] 协议与字面 host 拦截');
{
  await rejects('localhost 被拒', 'http://localhost:8787/api');
  await rejects('127.0.0.1 字面量被拒', 'http://127.0.0.1/x');
  await rejects('内网 IP 字面量被拒', 'http://192.168.1.1/x');
  await rejects('元数据地址被拒', 'http://169.254.169.254/latest/meta-data/');
  await rejects('.local 被拒', 'http://printer.local/x');
  await rejects('.internal 被拒', 'http://svc.internal/x');
  await rejects('file:// 被拒', 'file:///etc/passwd');
  await rejects('javascript: 被拒', 'javascript:alert(1)');
  await rejects('空字符串被拒', '');
  await rejects('超长链接被拒', `https://example.com/${'a'.repeat(LINK_MAX_LENGTH)}`);
  await rejects('无法解析的域名被拒', 'https://nope.invalid/x', async () => {
    throw new Error('ENOTFOUND');
  });
}

console.log('[3] DNS 解析到私网时拒绝（防 DNS 指向内网）');
{
  await rejects('解析到 10.x 被拒', 'https://evil.example.com/x', privateLookup);
  await rejects('解析到 127.x 被拒', 'https://evil.example.com/x', async () => [
    { address: '127.0.0.1', family: 4 },
  ]);
  await rejects('解析到多个地址里含私网也拒', 'https://evil.example.com/x', async () => [
    { address: '93.184.216.34', family: 4 },
    { address: '10.0.0.2', family: 4 },
  ]);
  await rejects('解析结果为空被拒', 'https://evil.example.com/x', async () => []);
}

console.log('[4] 正常公网链接放行');
{
  await accepts('https 公网域名放行', 'https://example.com/a?b=1', publicLookup);
  await accepts('http 公网域名放行', 'http://example.com/', publicLookup);
  await accepts('端口保留', 'https://example.com:8443/x', publicLookup);
}

console.log('[5] 元数据解析');
{
  const html = `<!doctype html><html><head>
    <meta property="og:title" content="周末去哪里 &amp; 吃什么">
    <meta property="og:description" content="十条小众路线">
    <meta property="og:image" content="/img/cover.jpg">
  </head><body></body></html>`;
  const preview = parseLinkPreview(html, new URL('https://example.com/post/1'));
  check('og:title 被取出并还原实体', preview.title === '周末去哪里 & 吃什么');
  check('og:description 被取出', preview.description === '十条小众路线');
  check('相对 og:image 被解析成绝对地址', preview.image === 'https://example.com/img/cover.jpg');
  check('host 取自 URL', preview.host === 'example.com');
  check('favicon 取自 origin', preview.favicon === 'https://example.com/favicon.ico');
}

console.log('[6] 元数据缺失时优雅退化');
{
  const bare = parseLinkPreview('<html><head></head><body>hi</body></html>', new URL('https://bare.example/x'));
  check('没有标题时退回 hostname', bare.title === 'bare.example');
  check('没有描述时是空串', bare.description === '');
  check('没有封面时是空串', bare.image === '');

  const titleOnly = parseLinkPreview(
    '<html><head><title>  多余   空白  </title></head></html>',
    new URL('https://t.example/')
  );
  check('<title> 兜底并压掉多余空白', titleOnly.title === '多余 空白');

  const longTitle = parseLinkPreview(
    `<html><head><title>${'长'.repeat(400)}</title></head></html>`,
    new URL('https://t.example/')
  );
  check('超长标题被截断到 300', longTitle.title.length === 300);

  const badImage = parseLinkPreview(
    '<html><head><meta property="og:image" content="//cdn.example.com/a.png"></head></html>',
    new URL('https://t.example/')
  );
  check('协议相对图片被补全', badImage.image === 'https://cdn.example.com/a.png');
}

console.log('');
if (fail > 0) {
  console.log(`FAILED: ${pass} passed, ${fail} failed`);
  process.exit(1);
}
console.log(`ALL PASS: ${pass} passed, 0 failed`);
