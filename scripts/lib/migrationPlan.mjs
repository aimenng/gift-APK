import { createHash } from 'node:crypto';

export const PRODUCTION_PROJECT_REF = 'wkfsvormfgpkxzzsrubv';
export const migrationVersion = (filename) => {
  if (!/^migration_[a-zA-Z0-9_]+\.sql$/.test(filename)) throw new Error('Invalid migration filename');
  return filename.slice('migration_'.length, -'.sql'.length);
};
export const pendingMigrations = (files, versions) => {
  const applied = new Set(versions);
  return [...files].sort().filter((file) => !applied.has(file) && !applied.has(migrationVersion(file)));
};
export const manifestHash = (migrations) => createHash('sha256')
  .update(JSON.stringify(migrations.map(({ file, sql }) => [file, sql]))).digest('hex');

/** No defaults to production; even an accidental preview=production configuration stops before network. */
export const validateMigrationTarget = ({ target, projectRef, mode, dryRun = false, confirmation, bootstrapThrough }) => {
  if (!['preview', 'production'].includes(target)) throw new Error('Set MIGRATION_TARGET=preview or production explicitly');
  if (!/^[a-z0-9]{8,40}$/.test(projectRef || '')) throw new Error('Set an explicit SUPABASE_PROJECT_REF');
  if (!['list', 'apply', 'bootstrap'].includes(mode)) throw new Error('Mode must be list, apply or bootstrap');
  if (target === 'preview' && projectRef === PRODUCTION_PROJECT_REF) throw new Error('Preview target points at the production project');
  if (target === 'production' && projectRef !== PRODUCTION_PROJECT_REF) throw new Error('Production project ref does not match this repository');
  if (mode !== 'list' && !dryRun && confirmation !== projectRef) throw new Error('CONFIRM_PROJECT_REF must exactly match the write target');
  if (mode === 'bootstrap' && !dryRun && !bootstrapThrough) throw new Error('Bootstrap requires an audited BOOTSTRAP_THROUGH filename; blanket marking is disabled');
};

/** Match a pooler username (postgres.<ref>) or direct db.<ref>.supabase.co host to the selected ref. */
export const validateDatabaseUrl = (connectionString, projectRef) => {
  let url;
  try { url = new URL(connectionString); } catch { throw new Error('Invalid SUPABASE_DB_URL'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Expected a PostgreSQL connection URL');
  const user = decodeURIComponent(url.username);
  if (url.hostname !== `db.${projectRef}.supabase.co` && !(url.hostname.endsWith('.pooler.supabase.com') && user === `postgres.${projectRef}`)) {
    throw new Error('Database host/user does not match SUPABASE_PROJECT_REF');
  }
  return url;
};

// Small SQL lexical scanner, not a SQL parser: semicolons inside comments, quoted strings,
// identifiers and dollar-quoted functions must not be mistaken for transaction boundaries.
const statements = (sql) => {
  const result = []; let start = 0; let code = ''; let i = 0;
  while (i < sql.length) {
    if (sql.startsWith('--', i)) { const end = sql.indexOf('\n', i); i = end < 0 ? sql.length : end + 1; code += ' '; continue; }
    if (sql.startsWith('/*', i)) {
      let depth = 1; i += 2;
      while (i < sql.length && depth) {
        if (sql.startsWith('/*', i)) { depth++; i += 2; }
        else if (sql.startsWith('*/', i)) { depth--; i += 2; }
        else i++;
      }
      if (depth) throw new Error('Unterminated SQL comment');
      code += ' '; continue;
    }
    const dollar = sql.slice(i).match(/^\$(?:[a-zA-Z_][a-zA-Z0-9_]*)?\$/)?.[0];
    if (dollar) {
      const end = sql.indexOf(dollar, i + dollar.length);
      if (end < 0) throw new Error('Unterminated dollar quote');
      i = end + dollar.length; code += ' ? '; continue;
    }
    if (sql[i] === "'" || sql[i] === '"') {
      const escaped = sql[i] === "'" && /[eE]/.test(sql[i - 1] || '') && !/[a-zA-Z0-9_$]/.test(sql[i - 2] || '');
      const quote = sql[i++]; let closed = false;
      while (i < sql.length) {
        if (sql[i] === quote && sql[i + 1] === quote) { i += 2; continue; }
        if (sql[i] === quote) { i++; closed = true; break; }
        if (escaped && sql[i] === '\\') i++;
        i++;
      }
      if (!closed) throw new Error('Unterminated SQL string');
      code += ' ? '; continue;
    }
    if (sql[i] === ';') {
      if (code.trim()) result.push({ start, end: i + 1, code: code.trim().replace(/\s+/g, ' ').toUpperCase() });
      start = ++i; code = ''; continue;
    }
    code += sql[i++];
  }
  if (code.trim()) result.push({ start, end: sql.length, code: code.trim().replace(/\s+/g, ' ').toUpperCase() });
  return result;
};

export const migrationBody = (sql) => {
  const parts = statements(sql);
  if (!parts.length) return '';
  const isBegin = (part) => /^(BEGIN(?: TRANSACTION)?|START TRANSACTION)$/.test(part.code);
  const control = (part) => /^(BEGIN|START TRANSACTION|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE|PREPARE TRANSACTION)\b/.test(part.code);
  const wrapped = isBegin(parts[0]) && /^(COMMIT|END)$/.test(parts.at(-1).code);
  const inner = wrapped ? parts.slice(1, -1) : parts;
  if (inner.some(control)) throw new Error('Migration contains unsupported transaction control');
  if (!wrapped && parts.some(control)) throw new Error('Migration has unmatched transaction boundaries');
  if (inner.some((part) => /\bCONCURRENTLY\b|^VACUUM\b|^CREATE DATABASE\b/.test(part.code))) throw new Error('Migration requires a non-transactional operation');
  return wrapped ? sql.slice(parts[0].end, parts.at(-1).start) : sql;
};
const literal = (value) => "'" + value.replaceAll("'", "''") + "'";

/** One server transaction: serialized check, payload and ledger either all commit or all roll back. */
export const migrationTransaction = (file, sql, { recordOnly = false } = {}) => {
  const version = migrationVersion(file);
  const body = recordOnly ? '' : migrationBody(sql);
  const tag = 'migration_' + createHash('sha256').update(file + body).digest('hex').slice(0, 16);
  const payloadTag = '$payload_' + tag + '$';
  const outerTag = '$guard_' + tag + '$';
  if (body.includes(payloadTag) || body.includes(outerTag)) throw new Error('Migration delimiter collision');
  return `BEGIN;
SELECT pg_advisory_xact_lock(705351892, 2);
CREATE TABLE IF NOT EXISTS public.schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
DO ${outerTag}
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.schema_migrations WHERE version IN (${literal(file)}, ${literal(version)})) THEN
    ${body.trim() ? `EXECUTE ${payloadTag}${body}${payloadTag};` : ''}
    INSERT INTO public.schema_migrations(version) VALUES (${literal(version)}) ON CONFLICT(version) DO NOTHING;
  END IF;
END;
${outerTag};
NOTIFY pgrst, 'reload schema';
COMMIT;`;
};

/** Pure read path: it never creates or changes the ledger, including on an empty database. */
export const readMigrationLedger = async (query) => {
  const rows = await query("SELECT to_regclass('public.schema_migrations')::text AS ledger");
  if (!rows[0]?.ledger) return { exists: false, versions: [] };
  const versions = await query('SELECT version FROM public.schema_migrations ORDER BY version');
  return { exists: true, versions: versions.map((row) => row.version) };
};
