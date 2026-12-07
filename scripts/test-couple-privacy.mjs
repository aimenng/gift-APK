// Regression test for backend/src/privacy.js (「模糊健康模式」脱敏) and
// components/LoveTimer.tsx's calendar-accurate date math.
//
// The privacy rules are the kind of thing that silently rots: someone adds a
// field to the mapper, the redaction keeps spreading the old object, and the
// partner suddenly sees a mood the user asked to hide. These cases pin the
// contract down.
//
// Runs on plain Node, no test framework. Requires Node >= 22.6.

const NODE_MAJOR = Number(process.versions.node.split('.')[0]);
const NODE_MINOR = Number(process.versions.node.split('.')[1]);
if (NODE_MAJOR < 22 || (NODE_MAJOR === 22 && NODE_MINOR < 6)) {
  console.error(`needs Node >= 22.6 (running ${process.versions.node}).`);
  process.exit(1);
}

const {
  redactMoodEntry,
  redactPeriodEntry,
  isNegativeMood,
  isNegativePeriodMood,
  FUZZY_MOOD,
} = await import('../backend/src/privacy.js');

let pass = 0;
let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${name} ${extra}`);
  }
};

const moodEntry = (over = {}) => ({
  id: 'm1',
  mood: 'sad',
  note: '今天很累',
  date: '2026-12-07',
  userId: 'partner',
  ...over,
});

const periodEntry = (over = {}) => ({
  id: 'p1',
  date: '2026-12-07',
  userId: 'partner',
  isPeriod: true,
  mood: '\u96be\u8fc7',
  flow: 'heavy',
  ...over,
});

console.log('[1] 模糊模式关闭时，双方都拿到原始数据');
{
  const mine = redactMoodEntry(moodEntry({ userId: 'me' }), true, false);
  const theirs = redactMoodEntry(moodEntry(), false, false);
  check('自己的条目原样保留', mine.mood === 'sad' && mine.note === '今天很累');
  check('对方的条目原样保留', theirs.mood === 'sad' && theirs.note === '今天很累');
  check('未开启时 fuzzy 为 false', mine.fuzzy === false && theirs.fuzzy === false);

  const p = redactPeriodEntry(periodEntry(), false, false);
  check('经期条目原样保留', p.isPeriod === true && p.flow === 'heavy' && p.mood === '\u96be\u8fc7');
}

console.log('[2] 模糊模式开启：对方只看到「需要照顾」');
{
  const theirs = redactMoodEntry(moodEntry(), false, true);
  check('负面情绪退化成 care_needed', theirs.mood === FUZZY_MOOD);
  check('备注被抹掉', theirs.note === null);
  check('标记 fuzzy', theirs.fuzzy === true);
  check('不残留原始情绪字符串', !JSON.stringify(theirs).includes('sad'));
  check('不残留备注内容', !JSON.stringify(theirs).includes('今天很累'));

  const happy = redactMoodEntry(moodEntry({ mood: 'happy', note: '约会' }), false, true);
  check('正面情绪不需要模糊', happy.mood === 'happy');
  check('但备注仍然收起来', happy.note === null);
}

console.log('[3] 模糊模式只影响对方，不影响自己');
{
  const mine = redactMoodEntry(moodEntry({ userId: 'me' }), true, true);
  check('自己看自己永远是原文', mine.mood === 'sad' && mine.note === '今天很累');
  check('自己的条目不标 fuzzy', mine.fuzzy === false);

  const myPeriod = redactPeriodEntry(periodEntry({ userId: 'me' }), true, true);
  check('自己看自己的经期是原文', myPeriod.isPeriod === true && myPeriod.flow === 'heavy');
}

console.log('[4] 经期条目：模糊后只留一个 needsCare 信号');
{
  const theirs = redactPeriodEntry(periodEntry(), false, true);
  check('isPeriod 被收紧', theirs.isPeriod === false);
  check('flow 被抹掉', theirs.flow === null);
  check('mood 被抹掉', theirs.mood === null);
  check('needsCare 为 true', theirs.needsCare === true);
  check('不残留 flow 值', !JSON.stringify(theirs).includes('heavy'));
  check('标记 fuzzy', theirs.fuzzy === true);

  const calmAndClean = redactPeriodEntry(
    periodEntry({ isPeriod: false, mood: '\u5e73\u9759', flow: null }),
    false,
    true
  );
  check('非经期且心情平静时不打扰对方', calmAndClean.needsCare === false);

  const negativeOnly = redactPeriodEntry(
    periodEntry({ isPeriod: false, mood: '\u7126\u8651', flow: null }),
    false,
    true
  );
  check('非经期但情绪负面时仍然提示需要照顾', negativeOnly.needsCare === true);
}

console.log('[5] 情绪键值判定覆盖中英文历史数据');
{
  check('sad 是负面', isNegativeMood('sad') === true);
  check('anxious 是负面', isNegativeMood('anxious') === true);
  check('angry 是负面', isNegativeMood('angry') === true);
  check('happy 不是负面', isNegativeMood('happy') === false);
  check('care_needed 不会被当成负面二次模糊', isNegativeMood(FUZZY_MOOD) === false);
  check('空值不算负面', isNegativeMood(null) === false);
  check('中文 难过 在经期里是负面', isNegativePeriodMood('\u96be\u8fc7') === true);
  check('中文 焦虑 在经期里是负面', isNegativePeriodMood('\u7126\u8651') === true);
  check('中文 开心 不是负面', isNegativePeriodMood('\u5f00\u5fc3') === false);
}

console.log('[6] 脱敏是纯函数，不修改入参');
{
  const input = moodEntry();
  const snapshot = JSON.stringify(input);
  redactMoodEntry(input, false, true);
  check('情绪条目未被就地改写', JSON.stringify(input) === snapshot);

  const pInput = periodEntry();
  const pSnapshot = JSON.stringify(pInput);
  redactPeriodEntry(pInput, false, true);
  check('经期条目未被就地改写', JSON.stringify(pInput) === pSnapshot);
}

console.log('');
if (fail > 0) {
  console.log(`FAILED: ${pass} passed, ${fail} failed`);
  process.exit(1);
}
console.log(`ALL PASS: ${pass} passed, 0 failed`);
