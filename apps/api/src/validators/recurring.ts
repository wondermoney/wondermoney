import { z } from 'zod';

import { MAX_RECURRING_OCCURRENCE_RANGE_DAYS } from '@service/recurring/recurring-schedule';
import { RecurringAmountType, RecurringCadence, RecurringSeriesStatus, RecurringSeriesType } from '@service/recurring/recurring-types';
import { finiteAmount, positiveIntId } from '@validators/shared';

const DAY_MS = 86_400_000;
const nullableNonNegativeNumber = finiteAmount
  .refine((value) => value >= 0, 'Must be a non-negative number')
  .nullable();

/** A calendar day (`YYYY-MM-DD`), read as midnight UTC, as the occurrences endpoint takes it. */
const calendarDay = z.iso.date().transform((value) => new Date(`${value}T00:00:00.000Z`));

export const recurringListSchema = z.object({
  query: z.object({
    amountType: z.enum(RecurringAmountType).optional(),
    fromDate: z.iso.datetime().optional(),
    includeChargeChanges: z.enum(['true', 'false']).optional(),
    status: z.enum(RecurringSeriesStatus).optional(),
    toDate: z.iso.datetime().optional(),
    type: z.enum(RecurringSeriesType).optional(),
  }).refine(
    ({ fromDate, toDate }) => fromDate === undefined || toDate === undefined || Date.parse(fromDate) <= Date.parse(toDate),
    { message: 'fromDate must not be after toDate', path: ['fromDate'] },
  ),
});

export const recurringOccurrencesQuerySchema = z
  .object({
    query: z.object({
      from: calendarDay,
      to: calendarDay,
    }),
  })
  .refine(({ query }) => query.from.getTime() <= query.to.getTime(), {
    message: 'from must not be after to',
    path: ['query', 'from'],
  })
  .refine(({ query }) => (query.to.getTime() - query.from.getTime()) / DAY_MS + 1 <= MAX_RECURRING_OCCURRENCE_RANGE_DAYS, {
    message: `Range must not exceed ${MAX_RECURRING_OCCURRENCE_RANGE_DAYS} days`,
    path: ['query', 'to'],
  });

export const recurringIdParamSchema = z.object({
  params: z.object({
    recurringSeriesId: positiveIntId,
  }),
});

export const updateRecurringSchema = z.object({
  body: z.object({
    amountType: z.enum(RecurringAmountType).optional(),
    cadence: z.enum(RecurringCadence).optional(),
    categoryKey: positiveIntId.nullable().optional(),
    displayName: z.string().trim().min(1).max(255).optional(),
    expectedAmount: nullableNonNegativeNumber.optional(),
    expectedAmountMax: nullableNonNegativeNumber.optional(),
    expectedAmountMin: nullableNonNegativeNumber.optional(),
    status: z.enum(RecurringSeriesStatus).optional(),
    type: z.enum(RecurringSeriesType).optional(),
  }).refine((body) => body.expectedAmountMin == null || body.expectedAmountMax == null || body.expectedAmountMin <= body.expectedAmountMax, {
    message: 'expectedAmountMin must be less than or equal to expectedAmountMax',
    path: ['expectedAmountMin'],
  }),
  params: z.object({
    recurringSeriesId: positiveIntId,
  }),
});
