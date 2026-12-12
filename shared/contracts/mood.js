// @ts-check
// Shared runtime contract: plain ESM works in Node and Vite without a second build.
import { z } from 'zod';

export const DAILY_MOOD_VALUES = /** @type {const} */ ([
  'happy',
  'calm',
  'sad',
  'anxious',
  'angry',
]);

export const MOOD_NOTE_MAX_LENGTH = 500;

export const moodValueSchema = z
  .string({ error: 'mood 必须是 happy/calm/sad/anxious/angry 之一' })
  .trim()
  .transform((value) => value.toLowerCase())
  .pipe(
    z.enum(DAILY_MOOD_VALUES, {
      error: 'mood 必须是 happy/calm/sad/anxious/angry 之一',
    }),
  );

export const moodDateSchema = z.iso.date({
  error: 'date 参数无效，必须是 YYYY-MM-DD',
});

const noteSchema = z
  .string({ error: '备注必须是字符串' })
  .trim()
  .max(MOOD_NOTE_MAX_LENGTH, `备注不能超过 ${MOOD_NOTE_MAX_LENGTH} 字`)
  .transform((value) => value || null)
  .nullable()
  .optional()
  .transform((value) => value ?? null);

export const moodUpsertSchema = z.object({
  mood: moodValueSchema,
  note: noteSchema,
  date: moodDateSchema.optional(),
});
