/**
 * Couple scope — the tenant boundary for everything the two partners share.
 *
 * 1.0 scoped shared rows by user_id and stitched the pair together at read time
 * via users.partner_id. 2.0 scopes them by couple_id, so a query that forgets
 * the filter returns nothing rather than half a relationship.
 *
 * An unbound user still owns a couple of one; binding merges the two.
 */
import { supabase } from './supabaseClient.js';
import { buildHttpError } from './httpErrors.js';
import { config } from './config.js';

const COUPLE_COLUMNS = 'id,start_date,status,cover_image,created_at,updated_at';

/**
 * The couple this user belongs to, created on demand.
 * Registration, login and /app/state can all race here, so the insert is
 * guarded by the unique user→couple link rather than by a read-then-write.
 */
export const ensureCoupleForUser = async (userId) => {
  const { data: user, error: userError } = await supabase
    .from('users')
    .select('id,couple_id,partner_id')
    .eq('id', userId)
    .maybeSingle();
  if (userError) throw userError;
  if (!user) throw buildHttpError(401, '用户不存在');
  if (user.couple_id) return { coupleId: user.couple_id, partnerId: user.partner_id || null };

  const { data: couple, error: coupleError } = await supabase
    .from('couples')
    .insert({ start_date: config.defaultTogetherDate })
    .select(COUPLE_COLUMNS)
    .single();
  if (coupleError) throw coupleError;

  const { data: linked, error: linkError } = await supabase
    .from('users')
    .update({ couple_id: couple.id })
    .eq('id', userId)
    .is('couple_id', null)
    .select('id,couple_id,partner_id')
    .maybeSingle();

  if (linkError) throw linkError;

  if (linked) {
    return { coupleId: couple.id, partnerId: linked.partner_id || null };
  }

  // Another request created and linked a couple between our read and our write.
  // Keep theirs so both requests agree on one tenant, and drop the orphan.
  const { data: current, error: currentError } = await supabase
    .from('users')
    .select('id,couple_id,partner_id')
    .eq('id', userId)
    .maybeSingle();
  if (currentError) throw currentError;
  if (!current?.couple_id) throw buildHttpError(500, '情侣空间初始化失败，请重试');

  await supabase.from('couples').delete().eq('id', couple.id);

  return { coupleId: current.couple_id, partnerId: current.partner_id || null };
};

/** Couple scope for a request. Throws 409 when the account has no couple yet. */
export const resolveCouple = async (userId) => {
  const { data, error } = await supabase
    .from('users')
    .select('id,couple_id,partner_id')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw buildHttpError(401, '用户不存在');
  if (!data.couple_id) {
    return ensureCoupleForUser(userId);
  }
  return { coupleId: data.couple_id, partnerId: data.partner_id || null };
};

export const readCouple = async (coupleId) => {
  const { data, error } = await supabase
    .from('couples')
    .select(COUPLE_COLUMNS)
    .eq('id', coupleId)
    .maybeSingle();
  if (error) throw error;
  return data || null;
};

/**
 * Everyone in the couple, read from the tenant itself.
 *
 * users.partner_id is a 1.0 leftover that can be stale for one side after an
 * unbind or a failed merge; couple_id is the column the migration backfilled
 * and the triggers keep filled, so it is the only one worth trusting here.
 */
export const loadCoupleMemberIds = async (coupleId) => {
  if (!coupleId) return [];
  const { data, error } = await supabase
    .from('users')
    .select('id')
    .eq('couple_id', coupleId);
  if (error) throw error;
  return (data || []).map((row) => row.id).filter(Boolean);
};

/**
 * Merge the invitee's couple into the inviter's when two accounts bind.
 * Everything the invitee already recorded moves with them, so nothing they
 * wrote before binding is lost.
 */
export const mergeCouples = async ({ keepCoupleId, absorbCoupleId }) => {
  if (!keepCoupleId || !absorbCoupleId || keepCoupleId === absorbCoupleId) return;

  const sharedTables = ['memories', 'events', 'wishes', 'daily_mood_entries', 'thumbkiss_sessions'];
  for (const table of sharedTables) {
    const { error } = await supabase
      .from(table)
      .update({ couple_id: keepCoupleId })
      .eq('couple_id', absorbCoupleId);
    if (error) throw error;
  }

  const { error: capsuleError } = await supabase
    .from('time_capsules')
    .update({ couple_id: keepCoupleId })
    .eq('couple_id', absorbCoupleId);
  if (capsuleError) throw capsuleError;

  const { error: userError } = await supabase
    .from('users')
    .update({ couple_id: keepCoupleId })
    .eq('couple_id', absorbCoupleId);
  if (userError) throw userError;

  const { error: deleteError } = await supabase.from('couples').delete().eq('id', absorbCoupleId);
  if (deleteError) throw deleteError;
};
