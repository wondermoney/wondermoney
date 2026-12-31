import type { WeekDetail, WeekOverview } from '@wondermoney/shared/first-answer'
import { z } from 'zod'

import { readEndpoint, writeEndpoint } from '@/lib/api/runtime-schema'

import { spendingSummary } from './first-answer-contract'

const path = '/v1/user/me/weekly-reviews'
const entry = z.object({
  ref: z.string().regex(/^[0-9a-f]{64}$/),
  revision: z.string().min(1),
  from: z.iso.date(),
  to: z.iso.date(),
  status: z.enum(['ready', 'skipped', 'finished']),
})
const overview: z.ZodType<WeekOverview> = z.object({
  started: z.boolean(),
  homeHidden: z.boolean().optional(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  completed: z.int().nonnegative(),
  current: entry.optional(),
  history: z.array(entry),
  before: z.iso.date().optional(),
})
const detail: z.ZodType<WeekDetail> = z.object({
  entry,
  summary: spendingSummary.optional(),
  comparison: z.object({ from: z.iso.date(), to: z.iso.date(), difference: z.number() }).optional(),
})

export const weeklyReviews = (before: string) =>
  readEndpoint({
    path: before ? path + '?before=' + encodeURIComponent(before) : path,
    method: 'GET',
    schema: overview,
  })
export const weeklyDetail = (ref: string) =>
  readEndpoint({
    path: path + '/' + encodeURIComponent(ref),
    method: 'GET',
    schema: detail,
  })
export const weeklyAction = (ref: string) =>
  writeEndpoint({
    path: path + '/' + encodeURIComponent(ref) + '/actions',
    method: 'POST',
    schema: overview,
  })
