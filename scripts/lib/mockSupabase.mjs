/**
 * 一个够用的内存版 PostgREST，只服务于测试。
 *
 * 为什么需要它：新增的日记 / 愿望 / 心情 / Thumbkiss 路由，真正的价值在"SQL 层面的
 * 过滤条件写对了没有"——`.in('user_id', sharedIds)`、`.or('and(...)')`、upsert 的
 * `on_conflict`、`.single()` 的 406 语义。这些只有让 supabase-js 真的发 HTTP 请求、
 * 由服务端按 PostgREST 的规则解析才能验证；直接打桩 supabase 对象只能验证"我调用了
 * 什么"，验证不了"数据库会怎么回答"。
 *
 * 实现范围刻意收窄到项目里实际用到的子集：
 *   GET/POST/PATCH/DELETE  /rest/v1/<table>
 *   过滤：eq / neq / gt / gte / lt / lte / is / in / like / ilike / or(...)
 *   修饰：select（忽略投影）、order（可多次）、limit、offset、on_conflict
 *   返回：Prefer: return=representation、Accept: application/vnd.pgrst.object+json
 *
 * 不支持的语法会直接抛错，而不是静默忽略——测出来的绿必须是真绿。
 */

import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';

const RESERVED_PARAMS = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'apikey']);
const OBJECT_ACCEPT = 'application/vnd.pgrst.object+json';

/**
 * Tables the couple migration made couple_id NOT NULL on, and which column
 * identifies the author. The mock has to reproduce the BEFORE INSERT trigger
 * from migration_20261212_couple_root.sql, otherwise an integration test
 * passes against a database that would reject the very same write in
 * production — which is exactly how the NOT NULL change shipped broken.
 */
const COUPLE_SCOPED_TABLES = new Map([
  ['memories', 'user_id'],
  ['events', 'user_id'],
  ['wishes', 'user_id'],
  ['daily_mood_entries', 'user_id'],
  ['thumbkiss_sessions', 'initiator_id'],
  ['time_capsules', 'author_user_id'],
]);

/**
 * Columns Postgres fills from a sequence. The change feed reads
 * `couple_events.seq > since`, so without this every inserted event would have
 * `seq: undefined` and the cursor would never advance — a test would then pass
 * while the real client silently received nothing.
 */
const SERIAL_COLUMNS = new Map([['couple_events', 'seq']]);

class MockPostgrestError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MockPostgrestError';
  }
}

/** 把 `and(a.eq.1,b.eq.2),and(...)` 这类 or 表达式拆成谓词树。 */
const parseOrExpression = (raw) => {
  const trimmed = raw.trim();
  const inner = trimmed.startsWith('(') && trimmed.endsWith(')') ? trimmed.slice(1, -1) : trimmed;

  const splitTopLevel = (text) => {
    const parts = [];
    let depth = 0;
    let current = '';
    for (const char of text) {
      if (char === '(') depth += 1;
      if (char === ')') depth -= 1;
      if (char === ',' && depth === 0) {
        parts.push(current);
        current = '';
        continue;
      }
      current += char;
    }
    if (current.trim()) parts.push(current);
    return parts.map((p) => p.trim()).filter(Boolean);
  };

  const predicates = splitTopLevel(inner).map((segment) => {
    const andMatch = segment.match(/^and\((.*)\)$/);
    if (andMatch) {
      const children = splitTopLevel(andMatch[1]).map((leaf) => parseLeaf(leaf));
      return (row) => children.every((fn) => fn(row));
    }
    const orMatch = segment.match(/^or\((.*)\)$/);
    if (orMatch) {
      const children = splitTopLevel(orMatch[1]).map((leaf) => parseLeaf(leaf));
      return (row) => children.some((fn) => fn(row));
    }
    return parseLeaf(segment);
  });

  return (row) => predicates.some((fn) => fn(row));
};

const compare = (left, right) => {
  if (left === null || left === undefined) return null;
  const asNumber = Number(left);
  const asNumberRight = Number(right);
  if (Number.isFinite(asNumber) && Number.isFinite(asNumberRight) && String(left).trim() !== '' && String(right).trim() !== '') {
    return asNumber === asNumberRight ? 0 : asNumber < asNumberRight ? -1 : 1;
  }
  return String(left) === String(right) ? 0 : String(left) < String(right) ? -1 : 1;
};

const parseLeaf = (segment) => {
  const dot = segment.indexOf('.');
  if (dot < 0) throw new MockPostgrestError(`无法解析的过滤条件: ${segment}`);
  const column = segment.slice(0, dot);
  const rest = segment.slice(dot + 1);
  const opDot = rest.indexOf('.');
  const op = opDot < 0 ? rest : rest.slice(0, opDot);
  const value = opDot < 0 ? '' : rest.slice(opDot + 1);

  switch (op) {
    case 'eq':
      return (row) => compare(row[column], value) === 0;
    case 'neq':
      return (row) => compare(row[column], value) !== 0;
    case 'gt':
      return (row) => (compare(row[column], value) ?? -1) > 0;
    case 'gte':
      return (row) => (compare(row[column], value) ?? -1) >= 0;
    case 'lt':
      return (row) => {
        const result = compare(row[column], value);
        return result !== null && result < 0;
      };
    case 'lte':
      return (row) => {
        const result = compare(row[column], value);
        return result !== null && result <= 0;
      };
    case 'is':
      if (value === 'null') return (row) => row[column] === null || row[column] === undefined;
      if (value === 'true') return (row) => row[column] === true;
      if (value === 'false') return (row) => row[column] === false;
      throw new MockPostgrestError(`is.${value} 未实现`);
    case 'in': {
      const raw = value.replace(/^\(/, '').replace(/\)$/, '');
      const allowed = raw
        .split(',')
        .map((v) => v.trim().replace(/^"(.*)"$/, '$1'))
        .filter((v) => v.length > 0);
      return (row) => allowed.some((candidate) => compare(row[column], candidate) === 0);
    }
    case 'like':
      return (row) => likeToRegExp(value, false).test(String(row[column] ?? ''));
    case 'ilike':
      return (row) => likeToRegExp(value, true).test(String(row[column] ?? ''));
    default:
      throw new MockPostgrestError(`未实现的过滤操作符: ${op}`);
  }
};

const likeToRegExp = (pattern, caseInsensitive) => {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const body = escaped.replace(/%/g, '.*').replace(/_/g, '.');
  return new RegExp(`^${body}$`, caseInsensitive ? 'i' : '');
};

const buildPredicate = (searchParams) => {
  const predicates = [];
  for (const [key, value] of searchParams.entries()) {
    if (RESERVED_PARAMS.has(key)) continue;
    if (key === 'or') {
      predicates.push(parseOrExpression(value));
      continue;
    }
    predicates.push(parseLeaf(`${key}.${value}`));
  }
  return (row) => predicates.every((fn) => fn(row));
};

/** order=completed.asc&order=created_at.desc —— 先出现的优先级更高。 */
const applyOrder = (rows, searchParams) => {
  const specs = [];
  for (const value of searchParams.getAll('order')) {
    for (const chunk of value.split(',')) {
      const [column, direction] = chunk.trim().split('.');
      if (!column) continue;
      specs.push({ column, descending: (direction || 'asc').toLowerCase() === 'desc' });
    }
  }
  if (specs.length === 0) return rows;
  const sorted = [...rows];
  sorted.sort((a, b) => {
    for (const { column, descending } of specs) {
      const result = compare(a[column], b[column]) ?? 0;
      if (result !== 0) return descending ? -result : result;
    }
    return 0;
  });
  return sorted;
};

export const createMockSupabase = ({ tables = {}, clock = Date.now(), rpcHandlers = {} } = {}) => {
  const store = new Map();
  for (const [name, rows] of Object.entries(tables)) {
    store.set(name, rows.map((row) => ({ ...row })));
  }
  let tick = 0;
  const nextTimestamp = () => new Date(clock + tick++ * 1000).toISOString();

  const table = (name) => {
    if (!store.has(name)) store.set(name, []);
    return store.get(name);
  };

  // md5(...)::uuid in the migration. Only needs to be stable within the mock;
  // it never crosses into real Postgres.
  const md5Id = (text) => createHash('md5').update(text).digest('hex');

  /**
   * Mirrors fill_couple_id_from_author / _from_initiator: read the author's
   * couple, and if they somehow have none, create the same deterministic id
   * the backfill would have used and write it back. Reading users.couple_id
   * afterwards means the backend's ensureCoupleForUser and this trigger
   * converge on one tenant instead of racing to two.
   */
  const deriveCoupleId = (authorId) => {
    if (!authorId) return null;
    const users = table('users');
    const user = users.find((row) => compare(row.id, authorId) === 0);
    if (!user) return null;
    if (user.couple_id) return user.couple_id;

    const id = user.partner_id
      ? md5Id([String(user.id), String(user.partner_id)].sort().join(':'))
      : md5Id(`solo:${user.id}`);

    const couples = table('couples');
    if (!couples.some((row) => compare(row.id, id) === 0)) {
      const now = nextTimestamp();
      couples.push({
        id,
        start_date: '2021-10-12',
        status: 'dating',
        cover_image: null,
        created_at: now,
        updated_at: now,
      });
    }
    user.couple_id = id;
    return id;
  };

  /** NOT NULL on couple_id: a row that still has none is a real 23502. */
  const assertCoupleId = (name, row) => {
    if (!COUPLE_SCOPED_TABLES.has(name)) return null;
    if (row.couple_id) return null;
    return {
      code: '23502',
      message: `null value in column "couple_id" of relation "${name}" violates not-null constraint`,
      details: `Failing row contains (${Object.values(row).join(', ')}).`,
      hint: null,
    };
  };

  const respond = (res, status, body, extraHeaders = {}) => {
    const headers = { 'Content-Type': 'application/json', ...extraHeaders };
    if (body === undefined) {
      res.writeHead(status, headers);
      res.end();
      return;
    }
    const text = JSON.stringify(body);
    res.writeHead(status, { ...headers, 'Content-Length': Buffer.byteLength(text) });
    res.end(text);
  };

  const shape = (res, request, rows) => {
    const preferObject = String(request.headers.accept || '').includes(OBJECT_ACCEPT);
    if (!preferObject) {
      respond(res, 200, rows);
      return;
    }
    if (rows.length !== 1) {
      respond(res, 406, {
        code: 'PGRST116',
        details: `Results contain ${rows.length} rows`,
        hint: null,
        message: 'JSON object requested, multiple (or no) rows returned',
      });
      return;
    }
    respond(res, 200, rows[0]);
  };

  const wantsRepresentation = (request) => String(request.headers.prefer || '').includes('return=representation');
  const wantsMergeDuplicates = (request) => String(request.headers.prefer || '').includes('resolution=merge-duplicates');

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url || '/', 'http://127.0.0.1');
    const rpcMatch = url.pathname.match(/^\/rest\/v1\/rpc\/([^/]+)$/);
    const match = url.pathname.match(/^\/rest\/v1\/([^/]+)$/);
    if (!match && !rpcMatch) {
      respond(response, 404, { message: `mock postgrest: 未知路径 ${url.pathname}` });
      return;
    }
    const name = decodeURIComponent((rpcMatch || match)[1]);

    let bodyText = '';
    for await (const chunk of request) bodyText += chunk;
    let body = null;
    if (bodyText.trim()) {
      try {
        body = JSON.parse(bodyText);
      } catch {
        respond(response, 400, { message: 'mock postgrest: 请求体不是合法 JSON' });
        return;
      }
    }

    try {
      if (rpcMatch) {
        // Optional transport seam: regressions can execute the real PG function.
        const handler = rpcHandlers[name];
        if (request.method !== 'POST' || typeof handler !== 'function') {
          respond(response, 404, { code: 'PGRST202', message: `Function ${name} not found` });
          return;
        }
        respond(response, 200, await handler(body));
        return;
      }
      const rows = table(name);
      const predicate = buildPredicate(url.searchParams);
      const method = (request.method || 'GET').toUpperCase();

      if (method === 'GET') {
        let selected = rows.filter(predicate);
        selected = applyOrder(selected, url.searchParams);
        const offset = Number.parseInt(url.searchParams.get('offset') || '0', 10);
        if (Number.isFinite(offset) && offset > 0) selected = selected.slice(offset);
        const limit = Number.parseInt(url.searchParams.get('limit') || '', 10);
        if (Number.isFinite(limit)) selected = selected.slice(0, limit);
        shape(response, request, selected.map((row) => ({ ...row })));
        return;
      }

      if (method === 'HEAD') {
        respond(response, 200, undefined, { 'Content-Range': `0-${Math.max(rows.length - 1, 0)}/*` });
        return;
      }

      if (method === 'POST') {
        const incoming = Array.isArray(body) ? body : [body];
        if (!incoming.length || incoming.some((entry) => entry === null || typeof entry !== 'object')) {
          respond(response, 400, { message: 'mock postgrest: insert 需要一个对象或对象数组' });
          return;
        }
        const onConflict = url.searchParams.get('on_conflict');
        const conflictColumns = onConflict
          ? onConflict.split(',').map((c) => c.trim()).filter(Boolean)
          : name === 'user_settings'
            ? ['user_id']
            : [];
        const written = [];

        for (const entry of incoming) {
          const now = nextTimestamp();
          const row = {
            id: entry.id ?? randomUUID(),
            created_at: entry.created_at ?? now,
            updated_at: entry.updated_at ?? now,
            ...entry,
          };

          const serialColumn = SERIAL_COLUMNS.get(name);
          if (serialColumn && row[serialColumn] === undefined) {
            const highest = rows.reduce(
              (max, candidate) => Math.max(max, Number(candidate[serialColumn]) || 0),
              0
            );
            row[serialColumn] = highest + 1;
          }

          const existingIndex =
            wantsMergeDuplicates(request) && conflictColumns.length > 0
              ? rows.findIndex((candidate) => conflictColumns.every((column) => compare(candidate[column], row[column]) === 0))
              : -1;

          if (existingIndex >= 0) {
            // Upsert that hit a conflict runs the UPDATE path in Postgres, where
            // the trigger only rescues a null and never re-derives.
            const previous = rows[existingIndex];
            const merged = { ...previous, ...row, id: previous.id, updated_at: now };
            if (COUPLE_SCOPED_TABLES.has(name) && !merged.couple_id) {
              merged.couple_id = previous.couple_id ?? null;
            }
            const violation = assertCoupleId(name, merged);
            if (violation) {
              respond(response, 400, violation);
              return;
            }
            rows[existingIndex] = merged;
            written.push({ ...merged });
          } else {
            if (COUPLE_SCOPED_TABLES.has(name) && !row.couple_id) {
              row.couple_id = deriveCoupleId(row[COUPLE_SCOPED_TABLES.get(name)] ?? null);
            }
            const violation = assertCoupleId(name, row);
            if (violation) {
              respond(response, 400, violation);
              return;
            }
            rows.push(row);
            written.push({ ...row });
          }
        }

        if (wantsRepresentation(request) || String(request.headers.accept || '').includes(OBJECT_ACCEPT)) {
          const preferObject = String(request.headers.accept || '').includes(OBJECT_ACCEPT);
          if (preferObject) {
            if (written.length !== 1) {
              respond(response, 406, {
                code: 'PGRST116',
                message: 'JSON object requested, multiple (or no) rows returned',
              });
              return;
            }
            respond(response, 201, written[0]);
            return;
          }
          respond(response, 201, written);
          return;
        }
        respond(response, 201, undefined);
        return;
      }

      if (method === 'PATCH') {
        const patch = body && typeof body === 'object' ? body : {};
        const updated = [];
        for (let index = 0; index < rows.length; index += 1) {
          const row = rows[index];
          if (!predicate(row)) continue;
          const next = { ...row, ...patch };
          if (COUPLE_SCOPED_TABLES.has(name) && !next.couple_id) {
            next.couple_id = row.couple_id ?? null;
          }
          const violation = assertCoupleId(name, next);
          if (violation) {
            respond(response, 400, violation);
            return;
          }
          rows[index] = next;
          updated.push({ ...next });
        }
        if (wantsRepresentation(request) || String(request.headers.accept || '').includes(OBJECT_ACCEPT)) {
          shape(response, request, updated);
          return;
        }
        respond(response, 204, undefined);
        return;
      }

      if (method === 'DELETE') {
        const removedRows = rows.filter((row) => predicate(row));
        const remaining = rows.filter((row) => !predicate(row));
        const removed = removedRows.length;
        store.set(name, remaining);
        // PostgREST 语义：带 return=representation / object accept 时回被删掉的行；
        // 删 0 行又要 object 时是 406 PGRST116（supabase-js 的 maybeSingle 把它变成
        // data:null，路由的 `if (!data) 404` 才成立）。
        // 原来这里一律 respond(200, [])：[] 是 truthy，越权删除在测试里永远是 204，
        // 权限断言全部假绿——这正是 capsules DELETE 越权能被放过去的原因。
        if (wantsRepresentation(request) || String(request.headers.accept || '').includes(OBJECT_ACCEPT)) {
          shape(response, request, removedRows);
          return;
        }
        respond(response, 204, undefined, { 'Content-Range': `*/${removed}` });
        return;
      }

      respond(response, 405, { message: `mock postgrest: 未支持的方法 ${method}` });
    } catch (error) {
      // 带上堆栈：mock 自己的 bug 和被测代码的 bug 必须一眼能分开。
      console.error('[mock-postgrest]', error);
      respond(response, 400, {
        code: 'MOCK_PGRST',
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
  });

  return {
    /** supabase-js 需要的 REST 根地址（不含 /rest/v1）。 */
    get url() {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('mock postgrest 尚未 listen');
      return `http://127.0.0.1:${address.port}`;
    },
    listen: () =>
      new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve());
      }),
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
    /** 直接从内存读表，用于断言"接口说自己做了什么"和"库里实际是什么"是否一致。 */
    rows: (name) => (store.get(name) || []).map((row) => ({ ...row })),
    /** 测试用：直接改内存行（模拟时间流逝、状态翻转等不可从 HTTP 触达的路径）。 */
    mutate: (name, transform) => {
      const rows = store.get(name);
      if (!rows) return;
      const next = rows.map((row) => transform({ ...row }));
      store.set(name, next);
    },
    /**
     * 测试用：直接往表里加一行。mutate 只能逐行改写，不能追加，而真实数据库的
     * RPC（例如 complete_focus_session 的 `insert ... on conflict`）本来就能建行——
     * 没有这个原语，handler 只能假装「行一定已经存在」，那会让本地预览里第一次
     * 完成专注就静默失败。
     */
    insert: (name, row) => {
      if (!store.has(name)) store.set(name, []);
      const rows = store.get(name);
      rows.push({ ...row });
      return { ...row };
    },
  };
};
