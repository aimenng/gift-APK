/**
 * Cursor change feed — how one partner's write reaches the other's screen.
 *
 * The backend runs as a Vercel serverless function, which caps execution time,
 * so a long-lived SSE stream would be killed in production. Instead every write
 * appends a row here and the client polls `since=<seq>`; each request is
 * stateless and only returns what the client has not seen.
 *
 * Events are advisory, not the source of truth: a client that misses one still
 * converges because it re-reads the affected collection.
 */
import { supabase } from './supabaseClient.js';

const CHANGE_COLUMNS = 'seq,couple_id,actor_user_id,table_name,action,record_id,payload,created_at';
const RETAIN_PER_COUPLE = 500;
const PRUNE_PROBABILITY = 0.04;

/**
 * Append one change. Never throws into the caller: losing the notification
 * degrades the partner to a manual refresh, whereas failing the write would
 * lose the user's data.
 */
export const recordChange = async ({ coupleId, actorUserId, table, action, recordId = null, payload = null }) => {
  if (!coupleId || !actorUserId || !table || !action) return null;

  const { data, error } = await supabase
    .from('couple_events')
    .insert({
      couple_id: coupleId,
      actor_user_id: actorUserId,
      table_name: table,
      action,
      record_id: recordId,
      payload,
    })
    .select(CHANGE_COLUMNS)
    .single();

  if (error) {
    console.error('[change-feed] record failed', { table, action, message: error.message || error });
    return null;
  }

  if (Math.random() < PRUNE_PROBABILITY) {
    void pruneChanges(coupleId);
  }

  return data;
};

/** Changes strictly after `since`, oldest first. */
export const readChanges = async ({ coupleId, since, limit = 100 }) => {
  const safeSince = Number.isFinite(Number(since)) ? Math.max(0, Math.trunc(Number(since))) : 0;
  const safeLimit = Math.min(200, Math.max(1, Math.trunc(Number(limit) || 100)));

  const { data, error } = await supabase
    .from('couple_events')
    .select(CHANGE_COLUMNS)
    .eq('couple_id', coupleId)
    .gt('seq', safeSince)
    .order('seq', { ascending: true })
    .limit(safeLimit);

  if (error) throw error;
  return data || [];
};

/** Current high-water mark, so a fresh client can start without replaying history. */
export const readLatestSeq = async (coupleId) => {
  const { data, error } = await supabase
    .from('couple_events')
    .select('seq')
    .eq('couple_id', coupleId)
    .order('seq', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return Number(data?.seq || 0);
};

/** Keep the log bounded. Best-effort — a failure here only costs storage. */
export const pruneChanges = async (coupleId) => {
  try {
    const latest = await readLatestSeq(coupleId);
    const cutoff = latest - RETAIN_PER_COUPLE;
    if (cutoff <= 0) return;

    const { error } = await supabase
      .from('couple_events')
      .delete()
      .eq('couple_id', coupleId)
      .lt('seq', cutoff);
    if (error) throw error;
  } catch (error) {
    console.warn('[change-feed] prune skipped', error?.message || error);
  }
};
