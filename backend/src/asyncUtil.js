/**
 * 跨模块共用的异步小工具：延时与「发出去就别管」。
 * 之前 sleep 在 authRoutes / supabaseClient 各存一份、fireAndForget 在 authRoutes / appServices 各存一份，
 * 改一处忘另一处就会行为不一致，统一到这里。
 */

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 启动一个不阻塞响应的任务；失败只记日志，不冒泡成 500。 */
export const fireAndForget = (task, label) => {
  try {
    Promise.resolve(task).catch((error) => {
      console.error(`[${label}]`, error?.message || error);
    });
  } catch (error) {
    console.error(`[${label}]`, error?.message || error);
  }
};
