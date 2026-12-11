/**
 * Time capsules — write something now, read it on a future date.
 *
 * The point of a capsule is that it cannot be read early, so that has to be
 * enforced here, not by hiding a field in the UI. A locked capsule leaves this
 * server without its content or image.
 */
import { Router } from 'express';
import { requireAuth } from '../../auth.js';
import { supabase } from '../../supabaseClient.js';
import { buildHttpError, withAsync } from '../../helpers.js';
import { resolveCouple } from '../../couple.js';
import { recordChange } from '../../changeFeed.js';
import { parseStrictDateOnlyString } from '../../services/appServices.js';
import {
  persistMemoryImageDetailed,
  resolveMemoryImageUrl,
  validateMemoryImageInput,
} from '../../imageStorage.js';

const router = Router();

const TITLE_MAX = 100;
const CONTENT_MAX = 5000;
const MAX_LOCK_DAYS = 3650;

// The app is a Chinese couple app and unlock_at is a bare date, so "today" is
// resolved in Asia/Shanghai. A capsule unlocks at 00:00 Beijing time on its day.
const todayInShanghai = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());

const daysBetween = (fromDate, toDate) => {
  const from = Date.parse(`${fromDate}T00:00:00Z`);
  const to = Date.parse(`${toDate}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.round((to - from) / 86_400_000);
};

const isUnlocked = (row, today) => Boolean(row.opened_at) || row.unlock_at <= today;

const mapCapsule = async (row, today, authorMap) => {
  const unlocked = isUnlocked(row, today);
  const author = authorMap?.get?.(row.author_user_id) || null;

  return {
    id: row.id,
    coupleId: row.couple_id,
    authorId: row.author_user_id,
    authorName: author?.nickname || author?.email || null,
    authorAvatar: author?.avatar || null,
    title: row.title,
    unlockAt: row.unlock_at,
    daysRemaining: unlocked ? 0 : Math.max(0, daysBetween(today, row.unlock_at)),
    openedAt: row.opened_at,
    unlocked,
    // Deliberately withheld while locked — see the module comment.
    content: unlocked ? row.content : null,
    image: unlocked && row.image ? await resolveMemoryImageUrl(row.image) : null,
    createdAt: row.created_at,
  };
};

const loadAuthorMap = async (userIds) => {
  const unique = [...new Set(userIds.filter(Boolean))];
  if (!unique.length) return new Map();

  const { data, error } = await supabase
    .from('users')
    .select('id,nickname,email,avatar')
    .in('id', unique);
  if (error) throw error;

  return new Map((data || []).map((user) => [user.id, user]));
};

router.get(
  '/capsules',
  requireAuth,
  withAsync(async (req, res) => {
    const { coupleId } = await resolveCouple(req.userId);
    const today = todayInShanghai();

    const { data, error } = await supabase
      .from('time_capsules')
      .select('*')
      .eq('couple_id', coupleId)
      .order('unlock_at', { ascending: true });
    if (error) throw error;

    const rows = data || [];
    const authorMap = await loadAuthorMap(rows.map((row) => row.author_user_id));

    return res.json({
      today,
      capsules: await Promise.all(rows.map((row) => mapCapsule(row, today, authorMap))),
    });
  })
);

router.post(
  '/capsules',
  requireAuth,
  withAsync(async (req, res) => {
    const { coupleId } = await resolveCouple(req.userId);

    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) throw buildHttpError(400, 'title 为必填项');
    if (title.length > TITLE_MAX) throw buildHttpError(400, `title 最多 ${TITLE_MAX} 字`);

    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content) throw buildHttpError(400, 'content 为必填项');
    if (content.length > CONTENT_MAX) throw buildHttpError(400, `content 最多 ${CONTENT_MAX} 字`);

    const unlockAt = parseStrictDateOnlyString(req.body?.unlockAt);
    if (!unlockAt) throw buildHttpError(400, 'unlockAt 必须是 YYYY-MM-DD 格式的真实日期');

    const today = todayInShanghai();
    const days = daysBetween(today, unlockAt);
    if (days < 1) throw buildHttpError(400, 'unlockAt 必须是未来的日期');
    if (days > MAX_LOCK_DAYS) throw buildHttpError(400, `unlockAt 最多 ${MAX_LOCK_DAYS} 天后`);

    const rawImage = req.body?.image;
    let image = null;
    if (rawImage !== undefined && rawImage !== null && rawImage !== '') {
      validateMemoryImageInput(rawImage);
      try {
        const persisted = await persistMemoryImageDetailed(rawImage, req.userId);
        image = persisted.image;
      } catch (error) {
        if (error?.status) throw error;
        // Storage is optional; keep the validated inline image so a missing
        // bucket does not block the write.
        console.warn('[capsule-image-upload] fallback to inline image:', error?.message || error);
        image = rawImage;
      }
    }

    const { data, error } = await supabase
      .from('time_capsules')
      .insert({
        couple_id: coupleId,
        author_user_id: req.userId,
        title,
        content,
        image,
        unlock_at: unlockAt,
      })
      .select('*')
      .single();
    if (error) throw error;

    await recordChange({
      coupleId,
      actorUserId: req.userId,
      table: 'time_capsules',
      action: 'insert',
      recordId: data.id,
    });

    const authorMap = await loadAuthorMap([req.userId]);
    return res.status(201).json({ capsule: await mapCapsule(data, today, authorMap) });
  })
);

router.post(
  '/capsules/:id/open',
  requireAuth,
  withAsync(async (req, res) => {
    const { coupleId } = await resolveCouple(req.userId);
    const today = todayInShanghai();

    const { data: row, error } = await supabase
      .from('time_capsules')
      .select('*')
      .eq('id', req.params.id)
      .eq('couple_id', coupleId)
      .maybeSingle();
    if (error) throw error;
    if (!row) throw buildHttpError(404, '时光胶囊不存在');

    if (!isUnlocked(row, today)) {
      throw buildHttpError(403, `时光胶囊将在 ${row.unlock_at} 解锁`);
    }

    let opened = row;
    if (!row.opened_at) {
      const { data, error: openError } = await supabase
        .from('time_capsules')
        .update({ opened_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', row.id)
        .is('opened_at', null)
        .select('*')
        .maybeSingle();
      if (openError) throw openError;
      opened = data || row;

      await recordChange({
        coupleId,
        actorUserId: req.userId,
        table: 'time_capsules',
        action: 'update',
        recordId: row.id,
      });
    }

    const authorMap = await loadAuthorMap([opened.author_user_id]);
    return res.json({ capsule: await mapCapsule(opened, today, authorMap) });
  })
);

router.delete(
  '/capsules/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const { coupleId } = await resolveCouple(req.userId);

    const { data, error } = await supabase
      .from('time_capsules')
      .delete()
      .eq('id', req.params.id)
      .eq('couple_id', coupleId)
      .eq('author_user_id', req.userId)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) throw buildHttpError(404, '时光胶囊不存在或无权删除');

    await recordChange({
      coupleId,
      actorUserId: req.userId,
      table: 'time_capsules',
      action: 'delete',
      recordId: data.id,
    });

    return res.status(204).send();
  })
);

export default router;
