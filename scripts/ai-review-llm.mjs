#!/usr/bin/env node
/**
 * 可选的一轮模型复查：把 diff 交给模型挑「规则抓不到」的问题。
 * 只在仓库配了 OPENAI_API_KEY 时才被 workflow 调用；没配就跳过，不影响规则审查。
 *
 * 输出到 stdout，由 workflow 追加到 review.md。
 * 环境变量：OPENAI_API_KEY（必需）、OPENAI_MODEL（默认 gpt-4o-mini）、OPENAI_BASE_URL、REVIEW_DIFF_FILE。
 */

import fs from 'node:fs';

const API_KEY = process.env.OPENAI_API_KEY || '';
const MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const BASE_URL = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
const DIFF_FILE = process.env.REVIEW_DIFF_FILE || '.review-diff.txt';
const MAX_DIFF_CHARS = 12000;

if (!API_KEY) {
  console.log('\n> 未配置 `OPENAI_API_KEY`，本轮没有模型复查。\n');
  process.exit(0);
}

let diff = '';
try {
  diff = fs.readFileSync(DIFF_FILE, 'utf8');
} catch {
  console.log('\n> 没读到 diff 文件，跳过模型复查。\n');
  process.exit(0);
}

const truncated = diff.length > MAX_DIFF_CHARS;
const payloadDiff = truncated ? `${diff.slice(0, MAX_DIFF_CHARS)}\n\n（diff 过长，已截断）` : diff;

const prompt = `你是一个严格的代码审查者。下面是一次改动的 unified diff。
只报「真正会导致 bug、数据丢失、安全问题或线上故障」的问题，最多 5 条，按严重度排序。
不要评价风格、不要复述 diff、不要建议加注释。
每条用一行：\`- [严重度] 文件:行 — 问题 → 具体改法\`。
如果没发现真问题，只输出 \`- 没有发现阻断级问题\`。

\`\`\`diff
${payloadDiff}
\`\`\`
`;

const call = async () => {
  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.1,
      max_tokens: 900,
      messages: [
        { role: 'system', content: '你只输出问题清单本身，不写开场白，不写总结。' },
        { role: 'user', content: prompt },
      ],
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = await res.json();
  return (data.choices?.[0]?.message?.content || '').trim();
};

try {
  const answer = await call();
  console.log(`\n### 模型复查（${MODEL}）\n`);
  console.log(answer || '- 模型没有给出内容');
  if (truncated) console.log(`\n<sub>diff 超过 ${MAX_DIFF_CHARS} 字符，模型只看到前半部分。</sub>`);
  console.log('');
} catch (error) {
  console.log(`\n> 模型复查失败（${String(error.message || error).slice(0, 200)}），规则审查结果不受影响。\n`);
  process.exitCode = 0;
}
