/** 等待若干毫秒（重试退避、限流均匀化都用同一份实现） */
export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
