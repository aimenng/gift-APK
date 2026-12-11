/** Wishes HTTP adapter. Validation is shared with the web modal. */
import { Router } from 'express';
import { requireAuth } from '../../auth.js';
import { fetchLinkPreview } from '../../linkPreview.js';
import { supabase } from '../../supabaseClient.js';
import { buildHttpError, nowIso, withAsync } from '../../helpers.js';
import { buildSharedUserIds, loadUserMapByIds, mapWish } from '../../services/appServices.js';
import { notifyChangeSoon } from '../../notify.js';
import {
  WISH_LINK_MAX_LENGTH,
  wishCreateSchema,
  wishPatchSchema,
} from '../../../../shared/contracts/wishes.js';

const router = Router();

router.get(
  '/wishes/preview',
  requireAuth,
  withAsync(async (req, res) => {
    const raw = String(req.query?.url || '').trim();
    if (!raw) throw buildHttpError(400, 'url 为必填项');
    if (raw.length > WISH_LINK_MAX_LENGTH) throw buildHttpError(400, '链接过长');

    // 抓不到就返回 null，前端退回普通链接展示，不把网络问题变成报错。
    const preview = await fetchLinkPreview(raw);
    if (!preview) throw buildHttpError(400, '无法获取链接信息');

    return res.json({ preview });
  })
);

router.get(
  '/wishes',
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
      .from('wishes')
      .select('*')
      .in('user_id', sharedIds)
      .order('completed', { ascending: true })
      .order('created_at', { ascending: false });
    if (error) throw error;

    const authorMap = await loadUserMapByIds(sharedIds);
    const wishes = (rows || []).map((r) => mapWish(r, authorMap));
    return res.json({ wishes });
  })
);

router.post(
  '/wishes',
  requireAuth,
  withAsync(async (req, res) => {
    const parsed = wishCreateSchema.safeParse(req.body);
    if (!parsed.success) throw buildHttpError(400, parsed.error.issues[0]?.message || '愿望参数有误');
    const input = parsed.data;

    const { data, error } = await supabase
      .from('wishes')
      .insert({
        user_id: req.userId,
        title: input.title,
        link: input.link ?? null,
      })
      .select('*')
      .single();
    if (error) throw error;

    const authorMap = await loadUserMapByIds([req.userId]);
    notifyChangeSoon({
      userId: req.userId,
      table: 'wishes',
      action: 'insert',
      recordId: data?.id ?? null,
    });
    return res.json({ wish: mapWish(data, authorMap) });
  })
);

router.patch(
  '/wishes/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const parsed = wishPatchSchema.safeParse(req.body);
    if (!parsed.success) throw buildHttpError(400, parsed.error.issues[0]?.message || '愿望参数有误');
    const input = parsed.data;

    const patch = {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.link !== undefined ? { link: input.link } : {}),
      ...(input.completed !== undefined ? { completed: input.completed } : {}),
      updated_at: nowIso(),
    };

    // Allow either partner to toggle completed (shared list)
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id,partner_id')
      .eq('id', req.userId)
      .single();
    if (userError) throw userError;
    const sharedIds = buildSharedUserIds(user);

    const { data, error } = await supabase
      .from('wishes')
      .update(patch)
      .eq('id', req.params.id)
      .in('user_id', sharedIds)
      .select('*')
      .maybeSingle();
    if (error) throw error;
    if (!data) throw buildHttpError(404, '愿望不存在');

    const authorMap = await loadUserMapByIds(sharedIds);
    notifyChangeSoon({
      userId: req.userId,
      table: 'wishes',
      action: 'update',
      recordId: data?.id ?? req.params.id,
    });
    return res.json({ wish: mapWish(data, authorMap) });
  })
);

router.delete(
  '/wishes/:id',
  requireAuth,
  withAsync(async (req, res) => {
    // Only the author can delete
    const { data, error } = await supabase
      .from('wishes')
      .delete()
      .eq('id', req.params.id)
      .eq('user_id', req.userId)
      .select('id');
    if (error) throw error;
    if (data?.length) {
      notifyChangeSoon({
        userId: req.userId,
        table: 'wishes',
        action: 'delete',
        recordId: req.params.id,
      });
    }
    return res.status(204).send();
  })
);

export default router;
