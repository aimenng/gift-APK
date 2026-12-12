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
import { isMissingSchemaError } from '../../notify.js';

const router = Router();

router.get(
  '/changes',
  requireAuth,
  withAsync(async (req, res) => {
    const rawSince = req.query?.since;
    const hasSince = rawSince !== undefined && rawSince !== null && rawSince !== '';

    if (hasSince) {
      const since = Number(rawSince);
      if (!Number.isFinite(since) || since < 0) {
        return res.status(400).json({ error: 'since 必须是非负整数' });
      }
    }

    let coupleId;
    try {
      ({ coupleId } = await resolveCouple(req.userId));
    } catch (error) {
      // Before the 2.0 migration there is no `couples` table. Degrade to an
      // empty feed rather than 500-ing a client that is otherwise fine.
      if (isMissingSchemaError(error)) return res.json({ seq: 0, events: [], bootstrapped: true });
      throw error;
    }

    if (!hasSince) {
      try {
        const seq = await readLatestSeq(coupleId);
        return res.json({ seq, events: [], bootstrapped: true });
      } catch (error) {
        if (isMissingSchemaError(error)) return res.json({ seq: 0, events: [], bootstrapped: true });
        throw error;
      }
    }

    const since = Number(rawSince);

    let events;
    try {
      events = await readChanges({ coupleId, since });
    } catch (error) {
      if (isMissingSchemaError(error)) return res.json({ seq: since, events: [] });
      throw error;
    }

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
