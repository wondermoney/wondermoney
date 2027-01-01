import { z } from 'zod'

import { keyedWriteEndpoint, readEndpoint, writeEndpoint } from '@/lib/api/runtime-schema'

/**
 * The household's automation rules, as `/v1/rule` returns and accepts them
 * (`apps/api/src/services/rules/rule-schema.ts`).
 *
 * The read schema knows every field the API can store, plus a tolerant fallback: a condition,
 * action or match this build does not know reads as `unsupported` instead of failing the whole
 * list, so a newer server cannot make the rules screen unusable. A known condition or action with
 * a property this build does not know is unsupported too: showing only the known part would let a
 * save drop the rest. The write schema has no such fallback, so an unsupported part is never sent.
 */

const positiveId = z.number().int().positive().safe()

export const TEXT_OPERATORS = ['contains', 'not_contains', 'equals', 'starts_with', 'ends_with'] as const
export const NUMBER_OPERATORS = ['eq', 'gt', 'gte', 'lt', 'lte'] as const
export const LIST_OPERATORS = ['in', 'not_in'] as const
export const RULE_MATCHES = ['all', 'any'] as const

/** Stands for a transaction with no category in a category condition. */
export const UNCATEGORIZED = 'uncategorized'

export const RULE_NAME_MAX_LENGTH = 100
export const RULE_TEXT_MAX_LENGTH = 255
export const MAX_RULE_CONDITIONS = 20
/** Accounts, categories, types or currencies in one condition. */
export const MAX_RULE_LIST_VALUES = 50
export const MAX_RULE_TAGS = 20
/** The API refuses one more, with `rule_limit_reached`. */
export const MAX_RULES_PER_HOUSEHOLD = 200

export type TextOperator = (typeof TEXT_OPERATORS)[number]
export type NumberOperator = (typeof NUMBER_OPERATORS)[number]
export type ListOperator = (typeof LIST_OPERATORS)[number]
export type RuleMatch = (typeof RULE_MATCHES)[number]

const textValue = z.string().trim().min(1).max(RULE_TEXT_MAX_LENGTH)

const listValues = <T extends z.ZodType>(item: T) => z.array(item).min(1)

const descriptionCondition = z.object({
  field: z.literal('description'),
  operator: z.enum(TEXT_OPERATORS),
  /** `cleaned` is the tidied description shown in the app; `raw` is the bank's original text. */
  source: z.enum(['cleaned', 'raw']).default('cleaned'),
  value: textValue,
}).strict()

const merchantCondition = z.object({
  field: z.literal('merchant'),
  operator: z.enum(TEXT_OPERATORS),
  value: textValue,
}).strict()

const amountValue = z.number().finite()
const amountCondition = z.object({ field: z.literal('amount'), operator: z.enum(NUMBER_OPERATORS), value: amountValue }).strict()
const amountRangeCondition = z.object({ field: z.literal('amount'), operator: z.literal('between'), min: amountValue, max: amountValue }).strict()

const directionCondition = z.object({
  field: z.literal('direction'),
  operator: z.literal('is'),
  value: z.enum(['in', 'out']),
}).strict()

const accountCondition = z.object({ field: z.literal('account'), operator: z.enum(LIST_OPERATORS), values: listValues(positiveId) }).strict()
const categoryCondition = z.object({
  field: z.literal('category'),
  operator: z.enum(LIST_OPERATORS),
  values: listValues(z.union([positiveId, z.literal(UNCATEGORIZED)])),
}).strict()
const transactionTypeCondition = z.object({ field: z.literal('transactionType'), operator: z.enum(LIST_OPERATORS), values: listValues(z.string().min(1)) }).strict()
const currencyCondition = z.object({ field: z.literal('currency'), operator: z.enum(LIST_OPERATORS), values: listValues(z.string().min(1)) }).strict()

const knownConditions = [
  descriptionCondition,
  merchantCondition,
  amountCondition,
  amountRangeCondition,
  directionCondition,
  accountCondition,
  categoryCondition,
  transactionTypeCondition,
  currencyCondition,
] as const

/** Anything this build cannot read, kept as-is so the rule still lists and stays read-only. */
const unsupportedCondition = z.unknown().transform((raw) => ({ field: 'unsupported' as const, raw }))

const ruleConditionSchema = z.union([...knownConditions, unsupportedCondition])

const setCategoryAction = z.object({ type: z.literal('set_category'), categoryId: positiveId }).strict()
/** Exactly one of the two: the key of a merchant the household has, or a name. */
const setMerchantByIdAction = z.object({ type: z.literal('set_merchant'), merchantId: positiveId }).strict()
const setMerchantByNameAction = z.object({ type: z.literal('set_merchant'), merchantName: textValue }).strict()
const setDescriptionAction = z.object({ type: z.literal('set_description'), value: textValue }).strict()
const setNotesAction = z.object({ type: z.literal('set_notes'), value: textValue }).strict()
const markReviewedAction = z.object({ type: z.literal('mark_reviewed') }).strict()
const hideAction = z.object({ type: z.literal('hide') }).strict()
const addTagsAction = z.object({ type: z.literal('add_tags'), tagIds: listValues(positiveId) }).strict()
const unsupportedAction = z.unknown().transform((raw) => ({ type: 'unsupported' as const, raw }))

const knownActions = [
  setCategoryAction,
  setMerchantByIdAction,
  setMerchantByNameAction,
  setDescriptionAction,
  setNotesAction,
  addTagsAction,
  markReviewedAction,
  hideAction,
] as const

const ruleActionSchema = z.union([...knownActions, unsupportedAction])

const ruleMatchSchema = z.union([z.enum(RULE_MATCHES), z.unknown().transform(() => 'unsupported' as const)])

export type RuleConditionDto = z.infer<typeof ruleConditionSchema>
export type RuleActionDto = z.infer<typeof ruleActionSchema>

export const ruleSchema = z.object({
  ruleKey: positiveId,
  name: z.string().trim().min(1).max(RULE_NAME_MAX_LENGTH),
  active: z.boolean(),
  match: ruleMatchSchema,
  stopProcessing: z.boolean().catch(false),
  conditions: z.array(ruleConditionSchema).min(1),
  actions: z.array(ruleActionSchema).min(1),
  position: z.number().int(),
  ownerAppuserKey: positiveId.nullable(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
})

export type RuleDto = z.infer<typeof ruleSchema>

export const rulesResponseSchema = z.object({ rules: z.array(ruleSchema) })
export type RulesResponse = z.infer<typeof rulesResponseSchema>

/**
 * A rule the API offers after the member's own repeated recategorization, on the transaction
 * update responses as `ruleSuggestion` (null when there is none). `fingerprint` names it for
 * "Don't suggest again".
 */
export const ruleSuggestionSchema = z.object({
  category: z.object({
    categoryKey: positiveId,
    /** Whether the category is built in; an older server sends none. */
    isSystemCategory: z.boolean().optional(),
    name: z.string(),
  }),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  matchCount: z.number().int().positive(),
  rule: z.object({
    name: z.string().trim().min(1).max(RULE_NAME_MAX_LENGTH),
    match: ruleMatchSchema,
    conditions: z.array(ruleConditionSchema).min(1),
    actions: z.array(ruleActionSchema).min(1),
  }),
  windowDays: z.number().int().positive(),
})

export type RuleSuggestionDto = z.infer<typeof ruleSuggestionSchema>

/**
 * The suggestion in an update response body, or null: an older API answers the bulk update with
 * no JSON at all, and a suggestion this build cannot read is no offer, never a failed update.
 */
export function parseRuleSuggestion(body: unknown): RuleSuggestionDto | null {
  if (typeof body !== 'object' || body === null || !('ruleSuggestion' in body)) return null
  const parsed = ruleSuggestionSchema.safeParse((body as { ruleSuggestion: unknown }).ruleSuggestion)
  return parsed.success ? parsed.data : null
}

/** "Don't suggest again": 204, also when it was already dismissed. */
export const dismissRuleSuggestionEndpoint = writeEndpoint({
  method: 'POST',
  path: '/v1/rule/suggestions/dismiss',
  schema: z.undefined(),
  successStatuses: [204],
})

/** The final change a matching transaction would get; empty when it would not change. */
const rulePreviewChangesSchema = z.object({
  addTagKeys: z.array(positiveId).optional(),
  categoryKey: positiveId.optional(),
  description: z.string().optional(),
  hidden: z.literal(true).optional(),
  merchant: z.object({ merchantKey: positiveId.nullable(), name: z.string() }).optional(),
  notes: z.string().optional(),
  reviewed: z.literal(true).optional(),
})

const rulePreviewRowSchema = z.object({
  transactionKey: z.number().int(),
  transactionDate: z.string().nullable(),
  description: z.string().nullable(),
  merchantName: z.string().nullable(),
  accountName: z.string().nullable(),
  amount: z.number().nullable(),
  currency: z.string().nullable(),
  categoryKey: positiveId.nullable(),
  hidden: z.boolean(),
  changes: rulePreviewChangesSchema,
})

export const rulePreviewSchema = z.object({
  /** Matching transactions, including those the rule would leave as they are. */
  matchCount: z.number().int().nonnegative(),
  /** Matching transactions that would change. */
  changeCount: z.number().int().nonnegative(),
  transactions: z.array(rulePreviewRowSchema),
})

export type RulePreview = z.infer<typeof rulePreviewSchema>

/**
 * The write shape: every condition and action the editor offers, within the API's limits. There is
 * no `unsupported` in it, so a part this build cannot show is refused here instead of rewritten.
 */
const amountWrite = amountValue.min(0)
const conditionWriteSchema = z.union([
  descriptionCondition,
  merchantCondition,
  amountCondition.extend({ value: amountWrite }),
  amountRangeCondition.extend({ min: amountWrite, max: amountWrite }),
  directionCondition,
  accountCondition.extend({ values: accountCondition.shape.values.max(MAX_RULE_LIST_VALUES) }),
  categoryCondition.extend({ values: categoryCondition.shape.values.max(MAX_RULE_LIST_VALUES) }),
  transactionTypeCondition.extend({ values: transactionTypeCondition.shape.values.max(MAX_RULE_LIST_VALUES) }),
  currencyCondition.extend({ values: currencyCondition.shape.values.max(MAX_RULE_LIST_VALUES) }),
])
const actionWriteSchema = z.union([
  setCategoryAction,
  setMerchantByIdAction,
  setMerchantByNameAction,
  setDescriptionAction,
  setNotesAction,
  addTagsAction.extend({ tagIds: addTagsAction.shape.tagIds.max(MAX_RULE_TAGS) }),
  markReviewedAction,
  hideAction,
])

export const ruleWriteSchema = z.object({
  name: z.string().trim().min(1).max(RULE_NAME_MAX_LENGTH),
  active: z.boolean(),
  match: z.enum(RULE_MATCHES),
  stopProcessing: z.boolean(),
  conditions: z.array(conditionWriteSchema).min(1).max(MAX_RULE_CONDITIONS),
  actions: z.array(actionWriteSchema).min(1),
}).strict()

export type RuleInput = z.infer<typeof ruleWriteSchema>

/** A change to a rule: only what is in it changes. */
const ruleChangesSchema = ruleWriteSchema.partial().strict()
export type RuleChanges = z.infer<typeof ruleChangesSchema>

/** What an unsaved rule needs for a preview: no name, no switches. */
export type RuleDraft = Readonly<Pick<RuleInput, 'match' | 'conditions' | 'actions'>>

/** Validates and freezes a rule body before it is sent. */
export function freezeRuleInput(input: RuleInput): RuleInput {
  return Object.freeze(ruleWriteSchema.parse(input))
}

const SETTINGS = ['name', 'active', 'match', 'stopProcessing'] as const
const LISTS = ['conditions', 'actions'] as const

/**
 * What saving `input` over `rule` has to send: the parts that differ. Sending conditions or
 * actions makes the person editing the rule's owner, and anything sent overwrites what someone
 * else changed meanwhile, so what stayed the same stays out.
 */
export function ruleChanges(rule: RuleDto, input: RuleInput): RuleChanges {
  const next = freezeRuleInput(input)
  const changes: { -readonly [Key in keyof RuleChanges]: RuleChanges[Key] } = {}
  const keep = <Key extends keyof RuleInput>(key: Key) => { changes[key] = next[key] }
  for (const key of SETTINGS) if (next[key] !== rule[key]) keep(key)
  for (const key of LISTS) {
    // Read back through the same schema, so the order of the properties is no difference.
    const current = ruleWriteSchema.shape[key].safeParse(rule[key])
    if (!current.success || JSON.stringify(current.data) !== JSON.stringify(next[key])) keep(key)
  }
  return Object.freeze(changes)
}

export function freezeRuleChanges(changes: RuleChanges): RuleChanges {
  return Object.freeze(ruleChangesSchema.parse(changes))
}

/** The whole order, every rule once: the API refuses a list that is not (409 `rule_order_stale`). */
export function freezeRuleOrder(ruleIds: readonly number[]): Readonly<{ ruleIds: readonly number[] }> {
  const ids = z.array(positiveId).min(1).parse(ruleIds)
  if (new Set(ids).size !== ids.length) throw new Error('A rule can appear only once in the order.')
  return Object.freeze({ ruleIds: Object.freeze(ids) })
}

export const rulesEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/rule',
  schema: rulesResponseSchema,
})

export const createRuleEndpoint = keyedWriteEndpoint({
  method: 'POST',
  path: '/v1/rule',
  schema: z.object({ rule: ruleSchema }),
  successStatuses: [201],
})

export function createRuleUpdateEndpoint(ruleId: number) {
  positiveId.parse(ruleId)
  return writeEndpoint({
    method: 'PATCH',
    path: `/v1/rule/${ruleId}`,
    schema: z.object({ rule: ruleSchema }),
    successStatuses: [200],
  })
}

/** Saves the run order and answers every rule in it. */
export const ruleOrderEndpoint = writeEndpoint({
  method: 'PUT',
  path: '/v1/rule/order',
  schema: rulesResponseSchema,
  successStatuses: [200],
})

/** The API answers 200 with no body. */
export function createRuleDeleteEndpoint(ruleId: number) {
  positiveId.parse(ruleId)
  return writeEndpoint({
    method: 'DELETE',
    path: `/v1/rule/${ruleId}`,
    schema: z.undefined(),
    successStatuses: [200],
  })
}

/** Reads only: it counts what an unsaved rule would do, and writes nothing. */
export const rulePreviewEndpoint = writeEndpoint({
  method: 'POST',
  path: '/v1/rule/preview',
  schema: rulePreviewSchema,
  successStatuses: [200],
})

/** One rule, judged on its own, or every active rule in run order. */
export type RuleApplyTarget = number | 'all'

const applyPath = (target: RuleApplyTarget) => (
  target === 'all' ? '/v1/rule/apply-all' as const : `/v1/rule/${positiveId.parse(target)}/apply` as const
)

/** The dry run: how many existing transactions applying it would change. */
export function createRuleApplyCountEndpoint(target: RuleApplyTarget) {
  return writeEndpoint({
    method: 'POST',
    path: applyPath(target),
    schema: z.object({ changeCount: z.number().int().nonnegative() }),
    successStatuses: [200],
  })
}

/** Starts the background run; follow it with `GET /v1/operations/:operationId`. */
export function createRuleApplyStartEndpoint(target: RuleApplyTarget) {
  return writeEndpoint({
    method: 'POST',
    path: applyPath(target),
    schema: z.object({ operationId: z.string().min(1) }),
    successStatuses: [202],
  })
}

export function createRuleOperationEndpoint(operationId: string) {
  const normalized = operationId.trim()
  if (!normalized) throw new Error('A non-empty operation id is required.')
  return readEndpoint({
    method: 'GET',
    path: `/v1/operations/${encodeURIComponent(normalized)}`,
    schema: z.object({
      progress: z.record(z.string(), z.unknown()).nullable().optional(),
      status: z.string().min(1),
    }),
  })
}

export function parseRuleId(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : null
}
