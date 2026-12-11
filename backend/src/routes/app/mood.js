/** mood 领域路由（共享 Zod 契约 + 薄 HTTP adapter） */
import { Router } from 'express';
import { requireAuth } from '../../auth.js';
import { redactMoodEntry } from '../../privacy.js';
import { supabase } from '../../supabaseClient.js';
import { buildHttpError, todayInShanghai, withAsync } from '../../helpers.js';
import {
  buildSharedUserIds,
  loadFuzzyHealthFlags,
  loadUserMapByIds,
  mapDailyMood,
} from '../../services/appServices.js';
import { notifyChangeSoon } from '../../notify.js';
import { moodDateSchema, moodUpsertSchema } from '../../../../shared/contracts/mood.js';

const router = Router();

router.get(
  '/mood',
  requireAuth,
  withAsync(async (req, res) => {
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id,partner_id')
      .eq('id', req.userId)
      .single();
    if (userError) throw userError;

    const sharedIds = buildSharedUserIds(user);
    const { data: rows, error } = await supabase
      .from('daily_mood_entries')
      .select('*')
      .in('user_id', sharedIds)
      .order('entry_date', { ascending: false })
      .limit(90);
    if (error) throw error;

    const [authorMap, fuzzyFlags] = await Promise.all([
      loadUserMapByIds(sharedIds),
      loadFuzzyHealthFlags(sharedIds),
    ]);

    const entries = (rows || []).map((r) =>
      redactMoodEntry(
        mapDailyMood(r, authorMap),
        r.user_id === req.userId,
        Boolean(fuzzyFlags.get(r.user_id)),
      ),
    );

    return res.json({ entries });
  }),
);

router.post(
  '/mood',
  requireAuth,
  withAsync(async (req, res) => {
    const parsed = moodUpsertSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw buildHttpError(400, parsed.error.issues[0]?.message || '请求参数无效');
    }
    const { mood, note, date } = parsed.data;
    const entryDate = date || todayInShanghai();

    const { data, error } = await supabase
      .from('daily_mood_entries')
      .upsert(
        { user_id: req.userId, mood, note, entry_date: entryDate },
        { onConflict: 'user_id,entry_date' },
      )
      .select('*')
      .single();
    if (error) throw error;

    const authorMap = await loadUserMapByIds([req.userId]);
    notifyChangeSoon({
      userId: req.userId,
      table: 'daily_mood_entries',
      action: 'update',
      recordId: data?.id ?? null,
    });
    return res.json({ entry: mapDailyMood(data, authorMap) });
  }),
);

router.delete(
  '/mood/:date',
  requireAuth,
  withAsync(async (req, res) => {
    const parsedDate = moodDateSchema.safeParse(req.params.date);
    if (!parsedDate.success) {
      throw buildHttpError(400, parsedDate.error.issues[0]?.message || 'date 参数无效，必须是 YYYY-MM-DD');
    }
    const { data, error } = await supabase
      .from('daily_mood_entries')
      .delete()
      .eq('user_id', req.userId)
      .eq('entry_date', parsedDate.data)
      .select('id');
    if (error) throw error;
    if (data?.length) {
      notifyChangeSoon({
        userId: req.userId,
        table: 'daily_mood_entries',
        action: 'delete',
        recordId: data[0].id,
      });
    }
    return res.status(204).send();
  }),
);

export default router;
