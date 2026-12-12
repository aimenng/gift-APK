/**
 * Fire-and-forget change notification.
 *
 * Every shared write calls this after it has committed. It must never throw and
 * never delay the response: a lost notification only means the partner refreshes
 * by hand, whereas a thrown error here would fail a write the user already saw
 * succeed.
 *
 * It is also defensive about schema: until the 2.0 migration has run, `couples`
 * and `couple_events` do not exist, and a write path that hard-depended on them
 * would break the live app. So every failure — missing table, missing column,
 * transient PostgREST error — degrades to "no notification".
 */
import { resolveCouple } from './couple.js';
import { recordChange } from './changeFeed.js';

const MISSING_RELATION = new Set(['42P01', '42703', 'PGRST205', 'PGRST204']);

export const isMissingSchemaError = (error) => {
  const code = String(error?.code || '');
  if (MISSING_RELATION.has(code)) return true;
  const message = String(error?.message || '').toLowerCase();
  return (
    message.includes('does not exist') ||
    message.includes('could not find the table') ||
    message.includes('could not find the column')
  );
};

/**
 * @param {{userId: string, table: string, action: 'insert'|'update'|'delete', recordId?: string|null, payload?: unknown}} input
 */
export const notifyChange = async ({ userId, table, action, recordId = null, payload = null }) => {
  if (!userId || !table || !action) return null;

  try {
    const { coupleId } = await resolveCouple(userId);
    if (!coupleId) return null;
    return await recordChange({ coupleId, actorUserId: userId, table, action, recordId, payload });
  } catch (error) {
    if (!isMissingSchemaError(error)) {
      console.warn('[change-feed] notify skipped', {
        table,
        action,
        message: error?.message || error,
      });
    }
    return null;
  }
};

/** Non-blocking wrapper for use inside request handlers. */
export const notifyChangeSoon = (input) => {
  void notifyChange(input);
};
