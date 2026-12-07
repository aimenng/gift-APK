/**
 * 「模糊健康模式」的服务端脱敏规则。
 *
 * 设计前提（见 制作情侣纪念APP的开发建议.docx §5.4）：经期和情绪是高度私密的数据，
 * 用户开启模糊模式后，伴侣端只应该收到一个「需要照顾」的信号，而不是具体数值。
 *
 * 脱敏放在服务端而不是前端，是因为前端过滤只防君子不防小人：只要原始值进了
 * response，任何拿到 token 的人都能从 payload 里读出来。这里把规则拎成纯函数，
 * 既方便单测，也避免路由层散落条件判断。
 */

/** 情绪接口（daily_mood_entries）里被视为「负面」的键值。 */
export const NEGATIVE_MOOD_KEYS = Object.freeze(['sad', 'anxious', 'angry']);

/**
 * 经期接口（period_tracker_entries）存的是中文标签，历史数据还可能带旧叫法，
 * 所以中英文都要覆盖。
 */
export const NEGATIVE_PERIOD_MOODS = Object.freeze([
  '\u96be\u8fc7', // 难过
  '\u7126\u8651', // 焦虑
  'sad',
  'anxious',
  'angry',
]);

/** 情绪接口里代表「需要照顾」的占位值（不在用户可选列表里）。 */
export const FUZZY_MOOD = 'care_needed';

const toKey = (value) => String(value || '').trim();

const NEGATIVE_MOOD_SET = new Set(NEGATIVE_MOOD_KEYS.map(toKey));
const NEGATIVE_PERIOD_MOOD_SET = new Set(NEGATIVE_PERIOD_MOODS.map(toKey));

export const isNegativeMood = (mood) => NEGATIVE_MOOD_SET.has(toKey(mood));

export const isNegativePeriodMood = (mood) => NEGATIVE_PERIOD_MOOD_SET.has(toKey(mood));

/**
 * 情绪条目脱敏。
 * @param {object} mapped 已经映射成前端形状的条目
 * @param {boolean} isMine 这条是不是请求者自己的
 * @param {boolean} partnerFuzzy 对方是否开了模糊模式
 */
export const redactMoodEntry = (mapped, isMine, partnerFuzzy) => {
  if (isMine || !partnerFuzzy) return { ...mapped, fuzzy: false };
  return {
    ...mapped,
    note: null,
    mood: isNegativeMood(mapped?.mood) ? FUZZY_MOOD : mapped?.mood ?? null,
    fuzzy: true,
  };
};

/**
 * 经期条目脱敏。经期本身比情绪更敏感，所以模糊模式下连 isPeriod / flow 都要收起来，
 * 只留 needsCare 一个布尔。
 */
export const redactPeriodEntry = (mapped, isMine, partnerFuzzy) => {
  if (isMine || !partnerFuzzy) return { ...mapped, fuzzy: false, needsCare: false };
  return {
    ...mapped,
    isPeriod: false,
    mood: null,
    flow: null,
    fuzzy: true,
    needsCare: Boolean(mapped?.isPeriod) || isNegativePeriodMood(mapped?.mood),
  };
};
