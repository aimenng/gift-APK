/**
 * Presence — "is my partner looking at the app right now".
 *
 * One ping endpoint does both halves of the job: it records this user's
 * heartbeat and returns the whole couple's snapshot. That is deliberate. The
 * alternative (separate POST heartbeat + GET read) doubles the request count
 * for a feature whose only interesting state is a 90-second window.
 *
 * Presence is intentionally NOT written to `couple_events`. A 30s heartbeat per
 * member would push real content out of the 500-row retention window within
 * minutes. The client polls this endpoint on its own cadence instead.
 *
 * Online is decided by the server clock, not the client's: two phones with
 * skewed clocks would otherwise disagree about who is online.
 */
import { Router } from 'express';
import { requireAuth } from '../../auth.js';
import { nowIso, withAsync } from '../../helpers.js';
import { loadCoupleMemberIds, resolveCouple } from '../../couple.js';
import { supabase } from '../../supabaseClient.js';
import { loadUserMapByIds } from '../../services/appServices.js';
import { isMissingSchemaError } from '../../notify.js';

/**
 * A member counts as online if they pinged within this many seconds. The client
 * pings every 30s (HEARTBEAT_MS in src/lib/presence.ts), so three missed
 * heartbeats are needed before someone looks offline — one dropped request on
 * a flaky connection must not flip the dot.
 */
const PRESENCE_WINDOW_SECONDS = 90;

const router = Router();

const emptySnapshot = () => ({ serverTime: nowIso(), members: [], degraded: true });

router.post(
  '/presence',
  requireAuth,
  withAsync(async (req, res) => {
    let coupleId;
    let memberIds;
    try {
      ({ coupleId } = await resolveCouple(req.userId));
      memberIds = await loadCoupleMemberIds(coupleId);
    } catch (error) {
      // Before the 2.0 migration there is no `couples` table. Presence is a
      // nice-to-have: degrade to "nobody is online" instead of 500-ing the home
      // screen, which would take the whole bento down with it.
      if (isMissingSchemaError(error)) return res.json(emptySnapshot());
      throw error;
    }

    const seenAt = nowIso();
    const { error: upsertError } = await supabase
      .from('couple_presence')
      .upsert(
        {
          user_id: req.userId,
          couple_id: coupleId,
          last_seen_at: seenAt,
          updated_at: seenAt,
        },
        { onConflict: 'user_id' }
      );
    if (upsertError && !isMissingSchemaError(upsertError)) throw upsertError;

    const [rowsResult, userMap] = await Promise.all([
      supabase.from('couple_presence').select('user_id,last_seen_at').eq('couple_id', coupleId),
      loadUserMapByIds(memberIds),
    ]);
    if (rowsResult.error) {
      if (isMissingSchemaError(rowsResult.error)) return res.json(emptySnapshot());
      throw rowsResult.error;
    }

    const serverNow = Date.now();
    const seenByUserId = new Map(
      (rowsResult.data || []).map((row) => [row.user_id, row.last_seen_at])
    );

    const members = memberIds.map((userId) => {
      const user = userMap.get(userId);
      const lastSeenAt = seenByUserId.get(userId) || null;
      const lastSeenMs = lastSeenAt ? new Date(lastSeenAt).getTime() : Number.NaN;
      const online =
        Number.isFinite(lastSeenMs) && serverNow - lastSeenMs <= PRESENCE_WINDOW_SECONDS * 1000;
      return {
        userId,
        name: user?.name || '',
        avatar: user?.avatar || '',
        gender: user?.gender || '',
        lastSeenAt,
        online,
        isSelf: userId === req.userId,
      };
    });

    return res.json({ serverTime: new Date(serverNow).toISOString(), members });
  })
);

export default router;
