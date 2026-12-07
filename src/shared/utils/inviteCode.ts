/**
 * 邀请码输入规范化：大小写、空格、下划线、非法字符、长度。
 * 后端也按同一形状生成/校验（GIFT-XXXX / XXX-XXX），前端输入层不要再各写一份。
 */
export const INVITE_CODE_MAX_LENGTH = 24;

export const normalizeInviteCodeInput = (value: unknown): string =>
  String(value ?? '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/_/g, '-')
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, INVITE_CODE_MAX_LENGTH);
