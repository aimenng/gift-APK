import globals from 'globals';

/**
 * 只查一类问题：undefined 标识符。
 *
 * 理由来自一次真实事故：把 `export const fireAndForget = ...` 改成
 * `export { fireAndForget } from '../asyncUtil.js'` 之后，模块对外还导出这个名字，
 * 但模块内部再调用它就变成 ReferenceError —— 构建通过、类型检查通过（后端是 JS）、
 * 单元测试通过，只有真机上一次绑定请求 500。
 *
 * 所以这里不做风格审查，只守住「名字必须真的存在」。
 */
export default [
  {
    files: ['backend/**/*.js', 'api/**/*.js'],
    // 本配置只开了一小部分规则，别人为其他规则写的 eslint-disable 不该变成噪音
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      'no-undef': 'error',
      'no-dupe-keys': 'error',
      'no-dupe-args': 'error',
      'no-dupe-class-members': 'error',
      'no-redeclare': 'error',
      'no-unreachable': 'error',
      'no-const-assign': 'error',
      'no-self-assign': 'error',
    },
  },
];
