import { z } from 'zod'

const ANSWERS = ['update', 'keep', 'delete'] as const
const REASONS = ['account_closed', 'account_connected', 'amount_differs', 'currency', 'linked', 'read_only', 'transfer_ends'] as const

const amount = z.string().regex(/^-?\d{1,15}(\.\d{1,12})?$/).transform((text) => Math.abs(Number(text)))
const currency = z.string().regex(/^[A-Z]{3}$/)

/**
 * `details` of `transfer_decision_required` for a payment whose new amount the entry added with its
 * transfer can't take over by itself. Nothing was saved. On undo the server sends no details.
 */
const pairedEntryQuestion = z.object({
  answers: z.string().transform((list) => ANSWERS.filter((answer) => list.split(',').includes(answer))).pipe(z.array(z.enum(ANSWERS)).min(1)),
  entryAmount: amount,
  entryCurrency: currency,
  paymentAmount: amount,
  paymentCurrency: currency,
  /** Names the question; the server asks again when something about it has changed. */
  question: z.string().regex(/^[0-9a-f]{32}$/),
  /** A reason from a newer server is left unsaid. */
  reason: z.enum(REASONS).or(z.string().transform(() => 'other' as const)),
  /** For another currency, what arrived at the day's rate; missing without a rate. */
  suggestedAmount: amount.optional(),
})
export type PairedEntryQuestion = Readonly<z.output<typeof pairedEntryQuestion>>

export const parsePairedEntryQuestion = (details: unknown): PairedEntryQuestion | undefined => pairedEntryQuestion.safeParse(details).data
