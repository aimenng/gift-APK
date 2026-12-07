/**
 * HTTP 错误的最小构造器。
 *
 * 单独成文件是因为它必须保持零依赖：helpers.js 会牵进 config/supabaseClient，
 * 而那两个模块在 import 时就要求环境变量齐全。任何想被单测的纯逻辑（脱敏规则、
 * 链接预览的 SSRF 校验）都应该能 import 错误类型而不启动整个后端。
 */
export const buildHttpError = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

export default buildHttpError;
