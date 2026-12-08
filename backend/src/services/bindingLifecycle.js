import { supabase } from '../supabaseClient.js';
import { addNotification, buildHttpError } from '../helpers.js';
import { fireAndForget } from '../asyncUtil.js';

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
