import { supabase } from '../supabaseClient.js';
import { addNotification, buildHttpError } from '../helpers.js';
import { fireAndForget } from '../asyncUtil.js';
import { mergeCouples, resolveCouple } from '../couple.js';

/**
 * The binding RPC predates the couple model: it only writes users.partner_id and
 * users.bound_invitation_code, and never touches users.couple_id. Left alone, two
 * people who pair after the couple_root migration keep the two separate couples they
 * each got from ensureCoupleForUser, so resolveCouple hands them different tenant
 * ids and every shared read returns empty — the exact "half a relationship" failure
 * 2.0 was built to remove. mergeCouples already existed for this and had no caller.
 *
 * Keeping the requester's couple is arbitrary but deterministic; both are solo and
 * empty at the moment of pairing unless someone added rows while unbound, and those
 * rows move with the merge.
 */
const mergeCouplesAfterBinding = async (requesterId, targetId) => {
  const [requesterScope, targetScope] = await Promise.all([
    resolveCouple(requesterId),
    resolveCouple(targetId),
  ]);
  await mergeCouples({
    keepCoupleId: requesterScope.coupleId,
    absorbCoupleId: targetScope.coupleId,
  });
};

const runTransition = async (name, params) => {
  const { data, error } = await supabase.rpc(name, params);
  if (error) {
    // Deployment must apply the additive migration BEFORE this backend release.
    // Never fall back to the old non-atomic multi-request mutation path.
    if (error.code === 'PGRST202' || error.code === '42883') {
      console.error('[binding-lifecycle] required database function is missing', name);
      throw buildHttpError(503, '关系服务正在升级，请稍后重试');
    }
    throw error;
  }
  const errors = {
    not_found: [404, '绑定请求或用户不存在'],
    already_processed: [404, '绑定请求不存在或已处理'],
    expired: [400, '绑定请求已过期'],
    conflict: [409, '关系状态已变化，请刷新后重试'],
  };
  if (errors[data?.outcome]) throw buildHttpError(...errors[data.outcome]);
  if (!['accepted', 'rejected', 'disconnected'].includes(data?.outcome)) {
    throw buildHttpError(500, '关系状态更新失败');
  }
  return data;
};

export const respondToBindingRequest = async (requestId, targetUserId, action) => {
  const result = await runTransition('respond_binding_request', {
    p_request_id: requestId, p_target_user_id: targetUserId, p_action: action,
  });
  const { requester, target } = result;
  if (result.outcome === 'accepted') {
    // Must finish before the response: the next request from either partner reads
    // through resolveCouple, and a half-merged pair would show each other nothing.
    await mergeCouplesAfterBinding(requester.id, target.id);
    fireAndForget(addNotification(requester.id, '绑定已确认', `${target.name || target.email} 已同意你的绑定请求。`, 'interaction'), 'notify-bind-requester');
    fireAndForget(addNotification(target.id, '绑定成功', `你已与 ${requester.name || requester.email} 完成绑定。`, 'interaction'), 'notify-bind-target');
  } else {
    fireAndForget(addNotification(requester.id, '绑定请求被拒绝', `${target.name || target.email} 已拒绝你的绑定请求。`, 'interaction'), 'notify-bind-reject-requester');
  }
  return result;
};

export const disconnectBinding = async (userId, expectedPartnerId) => {
  const result = await runTransition('disconnect_binding', {
    p_user_id: userId, p_expected_partner_id: expectedPartnerId,
  });
  if (result.partner) {
    fireAndForget(addNotification(result.partner.id, '关系已解除', `${result.user.name || result.user.email} 解除了绑定关系。`, 'interaction'), 'notify-partner-disconnect');
  }
  fireAndForget(addNotification(userId, '已解除绑定', '你已解除当前绑定关系。', 'system'), 'notify-self-disconnect');
  return result;
};
