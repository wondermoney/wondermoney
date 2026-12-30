import { z } from 'zod';

const month = z
  .string()
  .regex(/^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])$/)
  .optional();

export const homeProgressQuery = z.object({
  query: z.strictObject({
    category: z
      .string()
      .regex(/^(?:-1|[1-9]\d{0,14})$/)
      .optional(),
    month,
  }),
});

export const homeProgressCommand = z.object({
  body: z
    .strictObject({
      action: z.enum(['seen', 'close', 'snooze', 'resume', 'disable', 'enable']),
      month,
      revision: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .refine((body) => !body.month || body.action === 'seen'),
});

export const answerRecordSchema = z
  .strictObject({
    closedAt: z.iso.datetime().optional(),
    disabled: z.boolean().optional(),
    revision: z.int().nonnegative().max(2147483647),
    seen: z
      .strictObject({ at: z.iso.datetime(), from: z.iso.date(), to: z.iso.date() })
      .refine((value) => value.from.endsWith('-01') && value.from.slice(0, 7) === value.to.slice(0, 7) && value.from <= value.to)
      .optional(),
    snoozeUntil: z.iso.datetime().optional(),
  })
  .refine((value) => !value.closedAt || !!value.seen);

const monday = z.iso.date().refine((value) => new Date(value).getUTCDay() === 1);
const hex = z.string().regex(/^[0-9a-f]{64}$/);
export const reviewQuery = z.object({ query: z.strictObject({ before: monday.optional() }) });
export const reviewParams = z.object({ params: z.strictObject({ ref: hex }) });
export const reviewCommand = reviewParams.extend({ body: z.strictObject({ action: z.enum(['finish', 'skip', 'reopen']), revision: hex }) });
export const portableReviews = z
  .array(
    z
      .strictObject({
        finishedAt: z.iso.datetime().nullable(),
        reopenedAt: z.iso.datetime().nullable(),
        skippedAt: z.iso.datetime().nullable(),
        weekStart: monday,
      })
      .refine((row) => !!(row.skippedAt || row.finishedAt) && (!row.reopenedAt || !!row.skippedAt)),
  )
  .max(5200)
  .refine((rows) => new Set(rows.map((row) => row.weekStart)).size === rows.length);
