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

// `let` 而不是 `const`：下面的 rpcHandlers 在 createMockSupabase 返回之后才会被调用，
// 那时 mock 已经赋值，可以直接读写它自己的表。
let mock;
mock = createMockSupabase({
  rpcHandlers: {
    // 镜像 backend/supabase/migration_20261024_atomic_verification_attempts.sql：
    // 一条 UPDATE 同时自增 attempts 并返回新值；记录不存在时不返回任何行。
    // 没有这个 handler，/auth/register/verify 在本地会 PGRST202 → 500，注册永远走不完。
    consume_verification_attempt: ({ p_id: verificationId } = {}) => {
      const id = String(verificationId ?? '');
      const target = mock.rows('email_verifications').find((row) => String(row.id) === id);
      if (!target) return null;
      const attempts = (Number(target.attempts) || 0) + 1;
      mock.mutate('email_verifications', (row) =>
        String(row.id) === id
          ? { ...row, attempts, updated_at: new Date().toISOString() }
          : row
      );
      return attempts;
    },
    // 镜像 backend/supabase/migration_20261024_focus_session_atomic.sql：
    // 锁行 → 没有就建 → 按「今天 / 新的一天」分支重算 today_* 与 streak → 写回并返回整行。
    // 没有这个 handler，本地预览里完成一次专注就 PGRST202 → 500，三统计卡永远是 0。
    complete_focus_session: ({ p_user_id: userId, p_focus_minutes: focusMinutes, p_today: today } = {}) => {
      if (!userId) throw new Error('p_user_id is required');
      const minutes = Number(focusMinutes);
      if (!Number.isFinite(minutes) || minutes < 1) throw new Error('p_focus_minutes must be at least 1');
      if (!today) throw new Error('p_today is required');

      const id = String(userId);
      let row = mock.rows('focus_stats').find((candidate) => String(candidate.user_id) === id);
      if (!row) {
        row = mock.insert('focus_stats', {
          user_id: id,
          today_focus_minutes: 0,
          today_sessions: 0,
          streak: 0,
          total_sessions: 0,
          last_focus_date: null,
          updated_at: new Date().toISOString(),
        });
      }

      const previousDate = row.last_focus_date || null;
      const previousStreak = Number(row.streak) || 0;
      let todayFocus;
      let todaySessions;
      let streak;
      if (previousDate === today) {
        todayFocus = (Number(row.today_focus_minutes) || 0) + minutes;
        todaySessions = (Number(row.today_sessions) || 0) + 1;
        streak = previousStreak > 0 ? previousStreak : 1;
      } else {
        todayFocus = minutes;
        todaySessions = 1;
        // p_today - v_prev_date = 1 才是连续的一天；日期差要按 UTC 算，避免夏令时偏一天。
        const dayGap = previousDate
          ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${previousDate}T00:00:00Z`)) / 86_400_000)
          : null;
        streak = dayGap === 1 ? Math.max(1, previousStreak + 1) : 1;
      }

      const updated = {
        ...row,
        today_focus_minutes: todayFocus,
        today_sessions: todaySessions,
        streak,
        total_sessions: (Number(row.total_sessions) || 0) + 1,
        last_focus_date: today,
        updated_at: new Date().toISOString(),
      };
      mock.mutate('focus_stats', (candidate) =>
        String(candidate.user_id) === id ? updated : candidate
      );
      return updated;
    },
    // 镜像 backend/supabase/migration_20261208_binding_lifecycle_atomic.sql。
    // 没有这两个 handler，本地预览里配对与解绑一律 PGRST202 → 503，两个自己注册的
    // 账号永远绑不成一对，情侣共享的东西（胶囊、愿望、变更流）也就永远看不到。
    respond_binding_request: ({
      p_request_id: requestId,
      p_target_user_id: targetUserId,
      p_action: action,
    } = {}) => {
      if (action !== 'accept' && action !== 'reject') {
        const error = new Error('invalid binding action');
        error.code = '22023';
        throw error;
      }
      const now = new Date().toISOString();
      const request = mock
        .rows('binding_requests')
        .find((row) => String(row.id) === String(requestId) && String(row.target_user_id) === String(targetUserId));
      if (!request) return { outcome: 'not_found' };
      if (request.status !== 'pending') return { outcome: 'already_processed' };
      if (new Date(request.expires_at).getTime() <= Date.now()) {
        mock.mutate('binding_requests', (row) =>
          String(row.id) === String(requestId) ? { ...row, status: 'expired', updated_at: now } : row
        );
        return { outcome: 'expired' };
      }

      const users = mock.rows('users');
      let requester = users.find((row) => String(row.id) === String(request.requester_user_id));
      let target = users.find((row) => String(row.id) === String(request.target_user_id));
      if (!requester || !target || String(requester.id) === String(target.id)) return { outcome: 'not_found' };

      const patchRequest = (status, extra = {}) =>
        mock.mutate('binding_requests', (row) =>
          String(row.id) === String(requestId) ? { ...row, status, updated_at: now, ...extra } : row
        );
      const patchUser = (userId, patch) => {
        mock.mutate('users', (row) => (String(row.id) === String(userId) ? { ...row, ...patch } : row));
        return mock.rows('users').find((row) => String(row.id) === String(userId));
      };
      const setConnected = (userId, connected) => {
        const existing = mock.rows('user_settings').find((row) => String(row.user_id) === String(userId));
        if (existing) {
          mock.mutate('user_settings', (row) =>
            String(row.user_id) === String(userId) ? { ...row, is_connected: connected, updated_at: now } : row
          );
        } else {
          mock.insert('user_settings', { user_id: userId, is_connected: connected, updated_at: now });
        }
      };

      if (action === 'reject') {
        patchRequest('rejected', { confirmed_at: now });
      } else {
        const busy = [requester, target].some((user) => user.partner_id || user.bound_invitation_code);
        if (busy) {
          patchRequest('rejected', { confirmed_at: now });
          return { outcome: 'conflict' };
        }
        requester = patchUser(requester.id, {
          partner_id: target.id,
          bound_invitation_code: target.invitation_code ?? null,
        });
        target = patchUser(target.id, {
          partner_id: requester.id,
          bound_invitation_code: requester.invitation_code ?? null,
        });
        patchRequest('accepted', { confirmed_at: now });
        setConnected(requester.id, true);
        setConnected(target.id, true);
        // 反向邀请等其它待处理请求一并作废，之后解绑也不会复活。
        mock.mutate('binding_requests', (row) =>
          row.status === 'pending' &&
          String(row.id) !== String(requestId) &&
          [requester.id, target.id].some(
            (id) => String(row.requester_user_id) === String(id) || String(row.target_user_id) === String(id)
          )
            ? { ...row, status: 'cancelled', updated_at: now }
            : row
        );
      }

      const publicUser = (user) => {
        const { password_hash: _p, token_version: _t, ...rest } = user;
        return rest;
      };
      return {
        outcome: action === 'accept' ? 'accepted' : 'rejected',
        requester: publicUser(requester),
        target: publicUser(target),
      };
    },
    disconnect_binding: ({ p_user_id: userId, p_expected_partner_id: expectedPartnerId } = {}) => {
      const now = new Date().toISOString();
      const self = mock.rows('users').find((row) => String(row.id) === String(userId));
      if (!self) return { outcome: 'not_found' };
      // IS DISTINCT FROM：null 与任何非 null 都算「不同」。
      if ((self.partner_id ?? null) !== (expectedPartnerId ?? null)) return { outcome: 'conflict' };

      const partner = mock
        .rows('users')
        .find((row) => String(row.id) === String(self.partner_id) && String(row.partner_id) === String(self.id));
      const affected = [self.id, ...(partner ? [partner.id] : [])].map(String);

      mock.mutate('users', (row) =>
        affected.includes(String(row.id)) ? { ...row, partner_id: null, bound_invitation_code: null } : row
      );
      for (const id of affected) {
        const existing = mock.rows('user_settings').find((row) => String(row.user_id) === id);
        if (existing) {
          mock.mutate('user_settings', (row) =>
            String(row.user_id) === id ? { ...row, is_connected: false, updated_at: now } : row
          );
        } else {
          mock.insert('user_settings', { user_id: id, is_connected: false, updated_at: now });
        }
      }
      mock.mutate('binding_requests', (row) =>
        row.status === 'pending' &&
        affected.some((id) => String(row.requester_user_id) === id || String(row.target_user_id) === id)
          ? { ...row, status: 'cancelled', updated_at: now }
          : row
      );

      const publicUser = (user) => {
        if (!user) return null;
        const { password_hash: _p, token_version: _t, ...rest } = user;
        return rest;
      };
      return {
        outcome: 'disconnected',
        user: publicUser(mock.rows('users').find((row) => String(row.id) === String(userId))),
        partner: publicUser(partner),
      };
    },
  },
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
    // 注册要发邮箱验证码，没有 SMTP 就整条注册链路 503。本地预览必须能自己注册，
    // 所以打开控制台邮件桩：验证码直接打印在后端终端里，不真的发信。
    // emailService.js 里这个开关在 VERCEL 存在时强制失效，生产不可能被它打开。
    'SMTP_DEV_CONSOLE=1',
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
