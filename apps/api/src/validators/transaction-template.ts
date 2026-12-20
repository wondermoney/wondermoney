import { z } from 'zod';

import { TransactionTemplateDirection } from '@entity/TransactionTemplate';
import { finiteAmount, positiveIntId } from '@validators/shared';

export const MAX_TEMPLATE_NAME_LENGTH = 120;
export const MAX_TEMPLATE_DESCRIPTION_LENGTH = 500;
export const MAX_TEMPLATE_NOTES_LENGTH = 1000;
/** The backing position column is a signed PostgreSQL integer. */
export const MAX_TEMPLATE_POSITION = 2_147_483_647;

const templateName = z.string().trim().min(1, 'Name is required').max(MAX_TEMPLATE_NAME_LENGTH);
const templateDescription = z.string().max(MAX_TEMPLATE_DESCRIPTION_LENGTH).nullable().optional();
const templateNotes = z.string().max(MAX_TEMPLATE_NOTES_LENGTH).nullable().optional();
const direction = z.enum(TransactionTemplateDirection);

/** A positive magnitude: the direction, not the sign, says which way the money moves. */
const templateAmount = finiteAmount
  .refine((value) => value > 0, 'Amount must be greater than zero')
  .refine((value) => value < 1e14 && Number(value.toFixed(4)) === value, 'Amount must fit in 14 whole digits and four fractional digits')
  .nullable()
  .optional();

const position = z.union([z.number(), z.string().regex(/^\d+$/)])
  .transform((value) => (typeof value === 'number' ? value : Number(value)))
  .pipe(z.number().int().min(0).max(MAX_TEMPLATE_POSITION));

const templateParams = z.object({ transactionTemplateId: positiveIntId });

/**
 * `POST /v1/transaction-template`. `name` and `direction` may be omitted only together with
 * `fromTransactionId`, which copies them (and every other field) from a transaction the member
 * can see; an explicit field always wins over the copied one.
 */
export const createTransactionTemplateSchema = z.object({
  body: z.object({
    accountKey: positiveIntId.nullable().optional(),
    amount: templateAmount,
    categoryKey: positiveIntId.nullable().optional(),
    description: templateDescription,
    direction: direction.optional(),
    fromTransactionId: positiveIntId.optional(),
    name: templateName.optional(),
    notes: templateNotes,
    position: position.optional(),
    transactionMerchantKey: positiveIntId.nullable().optional(),
  }),
});

export const updateTransactionTemplateSchema = z.object({
  body: z.object({
    accountKey: positiveIntId.nullable().optional(),
    amount: templateAmount,
    categoryKey: positiveIntId.nullable().optional(),
    description: templateDescription,
    direction: direction.optional(),
    name: templateName.optional(),
    notes: templateNotes,
    position: position.optional(),
    transactionMerchantKey: positiveIntId.nullable().optional(),
  }),
  params: templateParams,
});

export const deleteTransactionTemplateSchema = z.object({ params: templateParams });
