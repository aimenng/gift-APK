// @ts-check
// Shared runtime contract: plain ESM works in Node and Vite without a second build.
import { z } from 'zod';

export const DIARY_CONTENT_MAX_LENGTH = 10_000;
const content = z.string().trim().min(1, '请输入日记内容').max(DIARY_CONTENT_MAX_LENGTH, '日记内容过长');
const mood = z.string().trim().max(20, '心情描述过长').transform((value) => value || null).nullable();
const date = z.iso.date({ error: '日期必须是有效的 YYYY-MM-DD' });
const fields = { content, mood: mood.optional(), date: date.optional(), isPrivate: z.boolean().optional() };

export const diaryCreateSchema = z.object(fields);
export const diaryPatchSchema = z.object(fields).partial().refine(
  (value) => Object.values(value).some((item) => item !== undefined),
  { error: '至少提供一个可修改字段' },
);
