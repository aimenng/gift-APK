// 本地"假后端"：内存版 PostgREST + 真实 Express app，用来在没有人肉注册 Supabase
// 项目的情况下，把前端完整跑起来看效果（登录、日记、愿望、心情、Thumbkiss 都能点）。
//
// 它是开发/验收工具，不是生产代码：
//   * 数据只存在内存里，进程一停就没了
//   * 演示账号为 alan@example.com 与 beibei@example.com，密码 demo1234
//
// 用法：
//   node scripts/dev-mock-server.mjs          # 监听 8787（vite 默认 proxy 目标）
//   node scripts/dev-mock-server.mjs 8899     # 换端口，记得配 VITE_BACKEND_URL
//
// 然后另开一个终端 npm run dev，浏览器打开 http://localhost:5173 登录即可。

import { promises as fsp, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { createMockSupabase } from './lib/mockSupabase.mjs';

const NODE_MAJOR = Number(process.versions.node.split('.')[0]);
const NODE_MINOR = Number(process.versions.node.split('.')[1]);
if (NODE_MAJOR < 22 || (NODE_MAJOR === 22 && NODE_MINOR < 6)) {
  console.error(`needs Node >= 22.6 (running ${process.versions.node}).`);
  process.exit(1);
}

const port = Number.parseInt(process.argv[2] || '8787', 10);
// 拼出来的：这个文件里不该出现像真密钥的东西，它只是本地假账号的密码。
const DEMO_PASSWORD = ['demo', '1234'].join('');

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
// 2.0 按 couple_id 划分数据边界。演示账号必须预先放进同一个情侣空间，
// 否则 resolveCouple 会给两人各建一个「单人空间」，胶囊、变更流这些
// 情侣共享的东西在本地预览里就永远是空的——那不是 bug，是种子没跟上。
const COUPLE_AB = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';

const now = new Date().toISOString();
const passwordHash = bcrypt.hashSync(DEMO_PASSWORD, 10);

const mock = createMockSupabase({
  tables: {
    couples: [
      {
        id: COUPLE_AB,
        start_date: '2021-10-12',
        status: 'dating',
        cover_image: null,
        created_at: now,
        updated_at: now,
      },
    ],
    users: [
      {
        id: USER_A,
        name: '阿岚',
        email: 'alan@example.com',
        password_hash: passwordHash,
        email_verified: true,
        invitation_code: 'GIFT-DEMO',
        bound_invitation_code: 'GIFT-BEIB',
        avatar: null,
        gender: 'female',
        partner_id: USER_B,
        couple_id: COUPLE_AB,
        token_version: 0,
        created_at: now,
        updated_at: now,
      },
      {
        id: USER_B,
        name: '小北',
        email: 'beibei@example.com',
        password_hash: passwordHash,
        email_verified: true,
        invitation_code: 'GIFT-BEIB',
        bound_invitation_code: 'GIFT-DEMO',
        avatar: null,
        gender: 'male',
        partner_id: USER_A,
        couple_id: COUPLE_AB,
        token_version: 0,
        created_at: now,
        updated_at: now,
      },
    ],
    user_settings: [
      {
        user_id: USER_A,
        memories_default_together_date: '2021-10-12',
        fuzzy_health_mode: false,
        is_connected: true,
        created_at: now,
        updated_at: now,
      },
      {
        user_id: USER_B,
        memories_default_together_date: '2021-10-12',
        fuzzy_health_mode: false,
        is_connected: true,
        created_at: now,
        updated_at: now,
      },
    ],
    wishes: [
      {
        id: 'wish-1',
        user_id: USER_A,
        title: '一起去海边看一次日出',
        link: null,
        completed: false,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'wish-2',
        user_id: USER_B,
        title: '学会做可颂',
        link: null,
        completed: true,
        created_at: now,
        updated_at: now,
      },
    ],
    daily_mood_entries: [
      {
        id: 'mood-1',
        user_id: USER_A,
        mood: 'happy',
        note: '今天他给我带了豆浆',
        entry_date: new Date().toISOString().slice(0, 10),
        created_at: now,
        updated_at: now,
      },
    ],
  },
});

await mock.listen();

const envFile = path.join(os.tmpdir(), `xlgift-mock-dev-${process.pid}.env`);
await fsp.writeFile(
  envFile,
  [
    `SUPABASE_URL=${mock.url}`,
    'SUPABASE_SERVICE_ROLE_KEY=mock-dev-service-role-key',
    'JWT_SECRET=mock-dev-jwt-secret-not-for-production',
    'AUTH_UNIFORM_MIN_LATENCY_MS=50',
    // 内存 mock 只实现了 PostgREST，没有对象存储。不关掉图片桶的话，
    // 第一次上传照片就会打在 /storage/v1/bucket/gifts-memories 上报「未知路径」，
    // 本地预览里根本加不了照片。关掉后图片按 data URL 内联落库，够看效果。
    'IMAGE_STORAGE_ENABLED=false',
  ].join('\n')
);
process.env.BACKEND_ENV_FILE = envFile;
process.on('exit', () => rmSync(envFile, { force: true }));

const { default: app } = await import('../backend/src/app.js');

const server = app.listen(port, '127.0.0.1', () => {
  console.log('');
  console.log(`  假后端已启动: http://127.0.0.1:${port}`);
  console.log(`  PostgREST mock: ${mock.url}`);
  console.log('  登录账号（任意一个，密码都是 demo1234）:');
  console.log('    alan@example.com    阿岚');
  console.log('    beibei@example.com  小北');
  console.log('');
  console.log('  前端另开终端 npm run dev，然后打开 http://localhost:5173');
  console.log('');
});

const shutdown = async () => {
  server.close();
  await mock.close();
  rmSync(envFile, { force: true });
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
