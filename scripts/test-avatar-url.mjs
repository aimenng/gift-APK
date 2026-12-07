/**
 * 头像外链化的单元测试。
 *
 * 背景：/api/app/state 曾经 1.47MB，因为每条回忆/纪念日的 author 都嵌了一份
 * 100KB+ 的 base64 头像。这里守住三件事：
 *   1. 大头像必须变成带签名的 URL；
 *   2. 小头像（预设像素头像）保持内联，别为几 KB 多开路一次请求；
 *   3. 签名不可伪造、不可跨用户复用。
 */
import assert from 'node:assert/strict';
import { parseDataUrl, toAvatarUrl, verifyAvatarToken } from '../backend/src/avatarUrl.js';

const BIG = `data:image/png;base64,${'A'.repeat(9000)}`;
const SMALL = 'data:image/png;base64,iVBORw0KGgo=';
const USER_ID = '11111111-2222-3333-4444-555555555555';
const OTHER_ID = '99999999-8888-7777-6666-555555555555';

let passed = 0;
let failed = 0;

const check = (name, fn) => {
  try {
    fn();
    passed += 1;
    console.log(`  PASS ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL ${name} — ${error.message}`);
  }
};

console.log('[1] 大小头像的分流');
check('大头像 -> /api/avatars/<id>?v=&t=', () => {
  const url = toAvatarUrl(USER_ID, BIG);
  assert.match(url, new RegExp(`^/api/avatars/${USER_ID}\\?v=[0-9a-f]{10}&t=[A-Za-z0-9_-]{24}$`));
});
check('小头像保持内联', () => {
  assert.equal(toAvatarUrl(USER_ID, SMALL), SMALL);
});
check('http(s) 头像原样返回', () => {
  const absolute = 'https://cdn.example.com/a.png';
  assert.equal(toAvatarUrl(USER_ID, absolute), absolute);
});
check('空值 / 非字符串安全', () => {
  assert.equal(toAvatarUrl(USER_ID, ''), '');
  assert.equal(toAvatarUrl(USER_ID, null), '');
  assert.equal(toAvatarUrl('', BIG), BIG);
});
check('已外链的地址重复处理不变（幂等）', () => {
  const once = toAvatarUrl(USER_ID, BIG);
  assert.equal(toAvatarUrl(USER_ID, once), once);
});

console.log('[2] 签名校验');
check('自己签的能过', () => {
  const url = toAvatarUrl(USER_ID, BIG);
  const [path, query] = url.split('?');
  const params = new URLSearchParams(query);
  assert.ok(verifyAvatarToken(path.split('/').pop(), params.get('v'), params.get('t')));
});
check('换个用户就不行', () => {
  const url = toAvatarUrl(USER_ID, BIG);
  const params = new URLSearchParams(url.split('?')[1]);
  assert.equal(verifyAvatarToken(OTHER_ID, params.get('v'), params.get('t')), false);
});
check('改一位指纹就不行', () => {
  const url = toAvatarUrl(USER_ID, BIG);
  const params = new URLSearchParams(url.split('?')[1]);
  const version = params.get('v');
  const tampered = `${version.slice(0, -1)}${version.endsWith('0') ? '1' : '0'}`;
  assert.equal(verifyAvatarToken(USER_ID, tampered, params.get('t')), false);
});
check('缺参数直接拒', () => {
  assert.equal(verifyAvatarToken(USER_ID, '', ''), false);
  assert.equal(verifyAvatarToken(USER_ID, 'abc', ''), false);
});
check('长度不同不会抛异常', () => {
  assert.equal(verifyAvatarToken(USER_ID, 'abc', 'short'), false);
});

console.log('[3] data URL 解析');
check('base64 data URL 解出 mime 与原字节', () => {
  const payload = Buffer.from('hello-avatar').toString('base64');
  const parsed = parseDataUrl(`data:image/webp;base64,${payload}`);
  assert.equal(parsed.mime, 'image/webp');
  assert.equal(parsed.buffer.toString(), 'hello-avatar');
});
check('不是 data URL 返回 null', () => {
  assert.equal(parseDataUrl('https://cdn.example.com/a.png'), null);
  assert.equal(parseDataUrl(`data:image/png,${'AAAA'}`), null);
  assert.equal(parseDataUrl(''), null);
});

console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILED'}: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
