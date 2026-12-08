/** Diary HTTP adapter. Validation is shared with the web composer. */
import { Router } from 'express';
import { requireAuth } from '../../auth.js';
import { supabase } from '../../supabaseClient.js';
import { buildHttpError, nowIso, withAsync } from '../../helpers.js';
import { buildSharedUserIds, loadUserMapByIds, mapDiaryEntry } from '../../services/appServices.js';
import { diaryCreateSchema, diaryPatchSchema } from '../../../../shared/contracts/diary.js';

const router = Router();

router.get(
  '/diary',
  requireAuth,
  withAsync(async (req, res) => {
    const { data: user, error: userError } = await supabase
      .from('users').select('id,partner_id').eq('id', req.userId).single();
    if (userError) throw userError;
    const sharedIds = buildSharedUserIds(user);
    const { data: rows, error } = await supabase
      .from('diary_entries').select('*').in('user_id', sharedIds)
      // Apply visibility before pagination. Missing/null privacy flags are private.
      .or(`is_private.eq.false,user_id.eq.${req.userId}`)
      .order('entry_date', { ascending: false }).order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    const visible = (rows || []).filter((row) => row.is_private === false || row.user_id === req.userId);
    const authorMap = await loadUserMapByIds(sharedIds);
    return res.json({ entries: visible.map((row) => mapDiaryEntry(row, authorMap)) });
  })
);

router.post(
  '/diary',
  requireAuth,
  withAsync(async (req, res) => {
    const parsed = diaryCreateSchema.safeParse(req.body);
    if (!parsed.success) throw buildHttpError(400, parsed.error.issues[0]?.message || '日记参数有误');
    const input = parsed.data;
    const { data, error } = await supabase.from('diary_entries').insert({
      user_id: req.userId,
      content: input.content,
      mood: input.mood ?? null,
      entry_date: input.date ?? new Date().toISOString().slice(0, 10),
      is_private: input.isPrivate ?? true,
    }).select('*').single();
    if (error) throw error;
    const authorMap = await loadUserMapByIds([req.userId]);
    return res.json({ entry: mapDiaryEntry(data, authorMap) });
  })
);

router.patch(
  '/diary/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const parsed = diaryPatchSchema.safeParse(req.body);
    if (!parsed.success) throw buildHttpError(400, parsed.error.issues[0]?.message || '日记参数有误');
    const input = parsed.data;
    const patch = {
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.mood !== undefined ? { mood: input.mood } : {}),
      ...(input.isPrivate !== undefined ? { is_private: input.isPrivate } : {}),
      ...(input.date !== undefined ? { entry_date: input.date } : {}),
      updated_at: nowIso(),
    };
    const { data, error } = await supabase.from('diary_entries').update(patch)
      .eq('id', req.params.id).eq('user_id', req.userId).select('*').maybeSingle();
    if (error) throw error;
    if (!data) throw buildHttpError(404, '日记不存在');
    const authorMap = await loadUserMapByIds([req.userId]);
    return res.json({ entry: mapDiaryEntry(data, authorMap) });
  })
);

router.delete(
  '/diary/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const { error } = await supabase.from('diary_entries').delete()
      .eq('id', req.params.id).eq('user_id', req.userId);
    if (error) throw error;
    return res.status(204).send();
  })
);

export default router;
