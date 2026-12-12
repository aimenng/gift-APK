/** Binding reads and authenticated commands; transitions live in one DB transaction. */
import { Router } from 'express';
import { requireAuth } from '../../auth.js';
import { mapSettings } from '../../mappers.js';
import { supabase } from '../../supabaseClient.js';
import { buildHttpError, ensureUserSettings, nowIso, withAsync } from '../../helpers.js';
import { fireAndForget } from '../../asyncUtil.js';
import { expirePendingBindingsForTarget } from '../../services/appServices.js';
import { respondToBindingRequest } from '../../services/bindingLifecycle.js';

const router = Router();
router.get(
  '/bindings/pending',
  requireAuth,
  withAsync(async (req, res) => {
    fireAndForget(expirePendingBindingsForTarget(req.userId), 'expire-target-pending-bindings');
    const { data: pendingRows, error: pendingError } = await supabase.from('binding_requests')
      .select('id,requester_user_id,invite_code,created_at,expires_at')
      .eq('target_user_id', req.userId).eq('status', 'pending').gte('expires_at', nowIso())
      .order('created_at', { ascending: false }).limit(30);
    if (pendingError) throw pendingError;
    const seen = new Set();
    const dedupedRows = (pendingRows || []).filter((row) => {
      if (seen.has(row.requester_user_id)) return false;
      seen.add(row.requester_user_id);
      return true;
    });
    const ids = dedupedRows.map((row) => row.requester_user_id);
    let users = [];
    if (ids.length) {
      const { data, error } = await supabase.from('users').select('id,name,email,invitation_code').in('id', ids);
      if (error) throw error;
      users = data || [];
    }
    const userMap = new Map(users.map((row) => [row.id, row]));
    const requests = dedupedRows.flatMap((row) => {
      const requester = userMap.get(row.requester_user_id);
      return requester ? [{
        id: row.id, inviteCode: row.invite_code, createdAt: row.created_at, expiresAt: row.expires_at,
        requester: { id: requester.id, name: requester.name || '', email: requester.email, invitationCode: requester.invitation_code || '' },
      }] : [];
    });
    return res.json({ requests });
  })
);

router.post(
  '/bindings/:id/respond',
  requireAuth,
  withAsync(async (req, res) => {
    const requestId = String(req.params?.id || '').trim();
    const action = String(req.body?.action || '').trim().toLowerCase();
    if (!requestId) throw buildHttpError(400, '缺少请求ID');
    if (!['accept', 'reject'].includes(action)) throw buildHttpError(400, 'action 仅支持 accept 或 reject');
    // The actor always comes from authentication, never from the request body.
    const { target } = await respondToBindingRequest(requestId, req.userId, action);
    const settings = await ensureUserSettings(target.id, Boolean(target.partner_id));
    return res.json({
      ok: true, action,
      message: action === 'accept' ? '已同意绑定请求' : '已拒绝绑定请求',
      settings: mapSettings(settings, target),
    });
  })
);
export default router;
