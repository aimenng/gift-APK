/**
 * Change feed endpoint — the read side of realtime.
 *
 * Stateless by design: the client sends the last seq it saw and gets only what
 * came after. A first call with no `since` returns the current high-water mark
 * and no events, so a fresh client starts clean instead of replaying history.
 */
import { Router } from 'express';
import { requireAuth } from '../../auth.js';
import { withAsync } from '../../helpers.js';
import { resolveCouple } from '../../couple.js';
import { readChanges, readLatestSeq } from '../../changeFeed.js';

const router = Router();

router.get(
  '/changes',
  requireAuth,
  withAsync(async (req, res) => {
    const { coupleId } = await resolveCouple(req.userId);

    const rawSince = req.query?.since;
    if (rawSince === undefined || rawSince === null || rawSince === '') {
      const seq = await readLatestSeq(coupleId);
      return res.json({ seq, events: [], bootstrapped: true });
    }

    const since = Number(rawSince);
    if (!Number.isFinite(since) || since < 0) {
      return res.status(400).json({ error: 'since 必须是非负整数' });
    }

    const events = await readChanges({ coupleId, since });
    const seq = events.length ? Number(events[events.length - 1].seq) : since;

    return res.json({
      seq,
      events: events.map((event) => ({
        seq: Number(event.seq),
        table: event.table_name,
        action: event.action,
        recordId: event.record_id,
        payload: event.payload,
        actorId: event.actor_user_id,
        createdAt: event.created_at,
      })),
    });
  })
);

export default router;
