/** 日期键与加减天：全站统一按「本地时区」拼 YYYY-MM-DD，不要用 toISOString（会漂一天）。 */

/** Date → 'YYYY-MM-DD'（本地时区） */
export const toDateKey = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/** 在原日期上加减天数，返回新 Date（不修改入参） */
export const addDays = (date: Date, deltaDays: number): Date => {
  const next = new Date(date);
  next.setDate(next.getDate() + deltaDays);
  return next;
};
