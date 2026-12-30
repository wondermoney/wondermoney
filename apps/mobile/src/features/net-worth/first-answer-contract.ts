import type { HomeProgress } from '@wondermoney/shared/first-answer'
import { z } from 'zod'

import { readEndpoint, writeEndpoint } from '@/lib/api/runtime-schema'

const path = '/v1/user/me/home-progress'
export const spendingSummary = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  account: z.string().nullable(),
  currency: z.string().length(3),
  total: z.number().positive(),
  count: z.int().positive(),
  categories: z
    .array(
      z.object({
        key: z.string(),
        name: z.string(),
        system: z.boolean(),
        amount: z.number().nonnegative(),
        count: z.int().positive(),
      }),
    )
    .min(1),
  payments: z.array(z.object({ date: z.iso.date(), amount: z.number(), name: z.string().nullable() })).optional(),
})

const progress: z.ZodType<HomeProgress> = z
  .object({
    revision: z.string().min(1),
    state: z.enum(['waiting', 'updating', 'incomplete', 'ready', 'answered', 'paused', 'closed', 'disabled']),
    summary: spendingSummary.optional(),
  })
  .refine(value => !['ready', 'answered'].includes(value.state) || !!value.summary)

export const progressEndpoint = (category?: string, month?: string) =>
  readEndpoint({
    method: 'GET',
    path: category ? path + '?category=' + encodeURIComponent(category) : month ? path + '?month=' + encodeURIComponent(month) : path,
    schema: progress,
  })

export const progressActionEndpoint = writeEndpoint({
  method: 'POST',
  path: path + '/actions',
  schema: progress,
})
