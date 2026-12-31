import type { TFunction } from 'i18next'

import { ApiError } from '@/lib/api/errors'
import { formatNumberInput, parseExactNumberInput } from '@/lib/formatters/decimal-input'

import {
  LIST_OPERATORS,
  MAX_RULE_CONDITIONS,
  MAX_RULE_LIST_VALUES,
  MAX_RULE_TAGS,
  NUMBER_OPERATORS,
  RULE_NAME_MAX_LENGTH,
  RULE_TEXT_MAX_LENGTH,
  TEXT_OPERATORS,
  UNCATEGORIZED,
  type ListOperator,
  type NumberOperator,
  type RuleActionDto,
  type RuleConditionDto,
  type RuleDraft,
  type RuleDto,
  type RuleInput,
  type RuleMatch,
  type RulePreview,
  type RulesResponse,
  type RuleSuggestionDto,
  type TextOperator,
} from './rules-contract'

/**
 * The rules list and editor, as the screens read them.
 *
 * The editor covers every condition and action the API has today. A rule with a part this build
 * does not know (a newer server's) still lists and still summarizes, but opens read-only: it never
 * becomes a form, so saving can never drop that part.
 */

export const CONDITION_FIELDS = ['description', 'merchant', 'amount', 'direction', 'account', 'category', 'transactionType', 'currency'] as const
export const ACTION_TYPES = ['set_category', 'set_merchant', 'set_description', 'set_notes', 'add_tags', 'mark_reviewed', 'hide'] as const

export type ConditionField = (typeof CONDITION_FIELDS)[number]
export type ListField = 'account' | 'category' | 'transactionType' | 'currency'
export type ActionType = (typeof ACTION_TYPES)[number]

export const isTextField = (field: ConditionField) => field === 'description' || field === 'merchant'
export const isListField = (field: ConditionField): field is ListField => (
  field === 'account' || field === 'category' || field === 'transactionType' || field === 'currency'
)

type RuleParts = Pick<RuleDto, 'conditions' | 'actions' | 'match'>

/** Whether this build knows, and its editor can hold, every part of the rule. */
export function isRuleEditable(rule: RuleParts): boolean {
  const types = rule.actions.map((action) => action.type)
  return rule.match !== 'unsupported'
    && rule.conditions.length <= MAX_RULE_CONDITIONS
    && rule.conditions.every((condition) => condition.field !== 'unsupported')
    && !types.includes('unsupported')
    && new Set(types).size === types.length
}

/**
 * Names and figures a rule summary needs. `undefined` is a name that is gone; while a list is
 * still loading its names read as "…", which says nothing about them.
 */
export type RuleSummaryLookups = Readonly<{
  category: (categoryKey: number) => string | undefined
  account: (accountKey: number) => string | undefined
  tag: (tagKey: number) => string | undefined
  transactionType: (name: string) => string
  amount: (value: number) => string
}>

const MAX_LISTED = 3

/** The first three names and how many more; one that is gone comes first, never under "more". */
function listNames(t: TFunction, names: readonly (string | undefined)[], missing: string): string {
  const shown = [...names.filter((name) => name === undefined), ...names.filter((name) => name !== undefined)].map((name) => name ?? missing)
  if (shown.length <= MAX_LISTED) return names.map((name) => name ?? missing).join(', ')
  return t('rules.summary.listMore', { names: shown.slice(0, MAX_LISTED).join(', '), count: shown.length - MAX_LISTED })
}

function summarizeCondition(condition: RuleConditionDto, t: TFunction, lookups: RuleSummaryLookups): string {
  switch (condition.field) {
    case 'description':
    case 'merchant':
      return t('rules.summary.textCondition', {
        field: t(condition.field === 'description' && condition.source === 'raw' ? 'rules.fields.rawDescription' : `rules.fields.${condition.field}`),
        operator: t(`rules.operators.${condition.operator}`),
        value: condition.value,
      })
    case 'amount':
      return condition.operator === 'between'
        ? t('rules.summary.amountBetween', { min: lookups.amount(condition.min), max: lookups.amount(condition.max) })
        : t('rules.summary.amountCondition', { operator: t(`rules.operators.${condition.operator}`), value: lookups.amount(condition.value) })
    case 'direction':
      return t(`rules.summary.direction${condition.value === 'in' ? 'In' : 'Out'}`)
    case 'account':
      // An account the member can't see is not in their list either, so a missing one is not said to be deleted.
      return listCondition(condition, condition.values.map(lookups.account), t('rules.summary.unavailable'), t)
    case 'category':
      return listCondition(
        condition,
        condition.values.map((value) => (value === UNCATEGORIZED ? t('rules.uncategorized') : lookups.category(value))),
        t('rules.summary.unknown'),
        t,
      )
    case 'transactionType':
      return listCondition(condition, condition.values.map(lookups.transactionType), '', t)
    case 'currency':
      return listCondition(condition, condition.values, '', t)
    default:
      return t('rules.summary.unsupportedCondition')
  }
}

function listCondition(condition: Readonly<{ field: ListField; operator: ListOperator }>, names: readonly (string | undefined)[], missing: string, t: TFunction): string {
  return t('rules.summary.listCondition', {
    field: t(`rules.fields.${condition.field}`),
    operator: t(`rules.operators.${condition.operator}`),
    values: listNames(t, names, missing),
  })
}

function summarizeAction(action: RuleActionDto, t: TFunction, lookups: RuleSummaryLookups): string {
  switch (action.type) {
    case 'set_category':
      return t('rules.summary.setCategory', { name: lookups.category(action.categoryId) ?? t('rules.summary.unknown') })
    case 'set_merchant':
      return 'merchantName' in action
        ? t('rules.summary.setMerchant', { name: action.merchantName })
        : t('rules.summary.setMerchantSaved')
    case 'set_description':
      return t('rules.summary.setDescription', { value: action.value })
    case 'set_notes':
      return t('rules.summary.setNotes', { value: action.value })
    case 'add_tags':
      return t('rules.summary.addTags', { names: listNames(t, action.tagIds.map(lookups.tag), t('rules.summary.unknown')) })
    case 'mark_reviewed':
      return t('rules.summary.markReviewed')
    case 'hide':
      return t('rules.summary.hide')
    default:
      return t('rules.summary.unsupportedAction')
  }
}

/** A rule in one sentence: "Description contains NETFLIX, set category Entertainment". */
export function summarizeRule(rule: RuleParts, t: TFunction, lookups: RuleSummaryLookups): string {
  const parts = rule.conditions.map((condition) => summarizeCondition(condition, t, lookups))
  // How a newer server joins the conditions is not known here, so it isn't said to be "and" or "or".
  const joiner = rule.match === 'unsupported' ? '; ' : ` ${t(rule.match === 'any' ? 'rules.summary.or' : 'rules.summary.and')} `
  const conditions = parts.join(joiner)
  const actions = rule.actions.map((action) => summarizeAction(action, t, lookups)).join(', ')
  return `${conditions}, ${actions}`
}

export type RuleListItem = Readonly<{
  id: number
  name: string
  active: boolean
  position: number
  summary: string
  /** False when the rule has a part this build does not know: it is edited on web. */
  editable: boolean
  stopProcessing: boolean
}>

/** The household's rules in run order, each with its one-line summary. */
export function mapRules(response: RulesResponse, t: TFunction, lookups: RuleSummaryLookups): RuleListItem[] {
  return [...response.rules]
    .sort((left, right) => left.position - right.position || left.ruleKey - right.ruleKey)
    .map((rule) => ({
      id: rule.ruleKey,
      name: rule.name,
      active: rule.active,
      position: rule.position,
      summary: summarizeRule(rule, t, lookups),
      editable: isRuleEditable(rule),
      stopProcessing: rule.stopProcessing,
    }))
}

/** The rules whose name has `search` in it, in run order; all of them for an empty search. */
export function searchRules<Rule extends Readonly<{ name: string }>>(rules: readonly Rule[], search: string): readonly Rule[] {
  const text = search.trim().toLocaleLowerCase()
  return text ? rules.filter((rule) => rule.name.toLocaleLowerCase().includes(text)) : rules
}

/** Every rule's key in run order once `ruleId` has moved one place, or null when it is already at that end. */
export function moveRule(ruleIds: readonly number[], ruleId: number, direction: 'up' | 'down'): readonly number[] | null {
  const from = ruleIds.indexOf(ruleId)
  const to = from + (direction === 'up' ? -1 : 1)
  if (from < 0 || to < 0 || to >= ruleIds.length) return null
  const next = [...ruleIds]
  next[from] = ruleIds[to]
  next[to] = ruleId
  return next
}

/** What the rule would do to one previewed transaction, in words; empty when it would not change. */
export function previewChanges(changes: RulePreview['transactions'][number]['changes'], t: TFunction, lookups: RuleSummaryLookups): readonly string[] {
  const unknown = t('rules.summary.unknown')
  return [
    changes.categoryKey === undefined ? null : t('rules.preview.changeCategory', { name: lookups.category(changes.categoryKey) ?? unknown }),
    // The API sends no name for a saved merchant this member is not shown.
    changes.merchant ? (changes.merchant.name ? t('rules.preview.changeMerchant', { name: changes.merchant.name }) : t('rules.actions.set_merchant')) : null,
    changes.description === undefined ? null : t('rules.preview.changeDescription', { value: changes.description }),
    changes.notes === undefined ? null : t('rules.preview.changeNotes', { value: changes.notes }),
    changes.addTagKeys ? t('rules.preview.changeTags', { names: changes.addTagKeys.map((key) => lookups.tag(key) ?? unknown).join(', ') }) : null,
    changes.reviewed ? t('rules.preview.changeReviewed') : null,
    changes.hidden ? t('rules.preview.changeHidden') : null,
  ].filter((line): line is string => line !== null)
}

/* ------------------------------------------------------------------------------------------------
 * The editor's form state
 * ---------------------------------------------------------------------------------------------- */

export type RuleConditionDraft = Readonly<{
  id: string
  field: ConditionField
  /** A text, amount or list operator, by field; `is` for direction. */
  operator: string
  source: 'cleaned' | 'raw'
  /** Text, a single amount, or the direction (`in`/`out`). */
  value: string
  min: string
  max: string
  /** Account or category keys (or `uncategorized`), type names, currency codes. */
  values: readonly string[]
}>

export type RuleActionDraft = Readonly<{
  id: string
  type: ActionType
  categoryId: string
  /** The merchant's name; the API finds it by name and creates it only when there is none. */
  merchant: string
  /** Kept from a rule saved with a merchant key, until another merchant is typed. */
  merchantId: number | null
  /** The new description, or the notes. */
  value: string
  tagIds: readonly number[]
}>

export type RuleEditorForm = Readonly<{
  name: string
  active: boolean
  match: RuleMatch
  stopProcessing: boolean
  conditions: readonly RuleConditionDraft[]
  actions: readonly RuleActionDraft[]
}>

let nextRowId = 0
const rowId = () => `rule-row-${++nextRowId}`

/** The comparisons a field offers; direction has only one, so it shows none. */
export function operatorsFor(field: ConditionField): readonly string[] {
  if (isTextField(field)) return TEXT_OPERATORS
  if (field === 'amount') return [...NUMBER_OPERATORS, 'between']
  return field === 'direction' ? ['is'] : LIST_OPERATORS
}

export function createConditionDraft(field: ConditionField = 'description', overrides: Partial<Omit<RuleConditionDraft, 'id' | 'field'>> = {}): RuleConditionDraft {
  return {
    id: rowId(),
    field,
    operator: operatorsFor(field)[0],
    source: 'cleaned',
    value: field === 'direction' ? 'out' : '',
    min: '',
    max: '',
    values: [],
    ...overrides,
  }
}

/** The same row on another field: what the new field can't hold starts again. */
export function changeConditionField(condition: RuleConditionDraft, field: ConditionField): RuleConditionDraft {
  if (condition.field === field) return condition
  const bothText = isTextField(field) && isTextField(condition.field)
  const sameOperators = bothText || (isListField(field) && isListField(condition.field))
  return {
    ...createConditionDraft(field, {
      ...(sameOperators ? { operator: condition.operator } : {}),
      ...(bothText ? { value: condition.value } : {}),
    }),
    id: condition.id,
  }
}

export function createActionDraft(type: ActionType = 'set_category', overrides: Partial<Omit<RuleActionDraft, 'id' | 'type'>> = {}): RuleActionDraft {
  return { id: rowId(), type, categoryId: '', merchant: '', merchantId: null, value: '', tagIds: [], ...overrides }
}

export function emptyRuleForm(): RuleEditorForm {
  return { name: '', active: true, match: 'all', stopProcessing: false, conditions: [createConditionDraft()], actions: [createActionDraft()] }
}

function toConditionDraft(condition: RuleConditionDto, locale: string): RuleConditionDraft | null {
  switch (condition.field) {
    case 'description':
      return createConditionDraft('description', { operator: condition.operator, source: condition.source, value: condition.value })
    case 'merchant':
    case 'direction':
      return createConditionDraft(condition.field, { operator: condition.operator, value: condition.value })
    case 'amount':
      return createConditionDraft('amount', condition.operator === 'between'
        ? { operator: 'between', min: formatNumberInput(condition.min, locale), max: formatNumberInput(condition.max, locale) }
        : { operator: condition.operator, value: formatNumberInput(condition.value, locale) })
    case 'unsupported':
      return null
    default:
      return createConditionDraft(condition.field, { operator: condition.operator, values: condition.values.map(String) })
  }
}

function toActionDraft(action: RuleActionDto): RuleActionDraft | null {
  switch (action.type) {
    case 'set_category':
      return createActionDraft('set_category', { categoryId: String(action.categoryId) })
    case 'set_merchant':
      return createActionDraft('set_merchant', 'merchantName' in action ? { merchant: action.merchantName } : { merchantId: action.merchantId })
    case 'set_description':
    case 'set_notes':
      return createActionDraft(action.type, { value: action.value })
    case 'add_tags':
      return createActionDraft('add_tags', { tagIds: action.tagIds })
    case 'unsupported':
      return null
    default:
      return createActionDraft(action.type)
  }
}

/** A saved rule as the editor's form state; null when it has a part this build does not know. */
export function ruleToEditorForm(rule: RuleParts & Pick<RuleDto, 'name'> & Partial<Pick<RuleDto, 'active' | 'stopProcessing'>>, locale = 'en'): RuleEditorForm | null {
  if (!isRuleEditable(rule) || rule.match === 'unsupported') return null
  const conditions = rule.conditions.map((condition) => toConditionDraft(condition, locale)).filter((row) => row !== null)
  const actions = rule.actions.map(toActionDraft).filter((row) => row !== null)
  return { name: rule.name, active: rule.active ?? true, match: rule.match, stopProcessing: rule.stopProcessing ?? false, conditions, actions }
}

/**
 * A rule for transactions like this one: the merchant (or, without one, a description containing
 * this one's), set to the transaction's current category. Same shape as web's
 * `formFromTransaction`.
 */
export function seedRuleFromTransaction(transaction: Readonly<{ merchant: string | null; description: string | null; categoryId: number | null }>): RuleEditorForm {
  const merchant = transaction.merchant?.trim() ?? ''
  const description = transaction.description?.trim() ?? ''
  const condition = merchant
    ? createConditionDraft('merchant', { operator: 'equals', value: merchant })
    : createConditionDraft('description', { operator: 'contains', value: description })
  return {
    ...emptyRuleForm(),
    name: (merchant || description).slice(0, RULE_NAME_MAX_LENGTH),
    conditions: [condition],
    actions: [createActionDraft('set_category', { categoryId: transaction.categoryId === null ? '' : String(transaction.categoryId) })],
  }
}

/**
 * The rule the API suggested after repeated recategorization, as a new rule's form: its condition
 * (the merchant, or the description prefix) and the suggested category. Null if the suggestion has a
 * part this build does not know.
 */
export function seedRuleFromSuggestion(suggestion: RuleSuggestionDto, locale = 'en'): RuleEditorForm | null {
  return ruleToEditorForm(suggestion.rule, locale)
}

/* ------------------------------------------------------------------------------------------------
 * Form → API
 * ---------------------------------------------------------------------------------------------- */

export type RuleRowProblem = 'valueRequired' | 'valueTooLong' | 'amountInvalid' | 'rangeInvalid' | 'valuesRequired' | 'tooManyValues' | 'categoryRequired' | 'merchantRequired' | 'tagsRequired' | 'tooManyTags'

export type RuleFormProblems = Readonly<{
  name?: 'nameRequired'
  conditions: Readonly<Record<string, RuleRowProblem>>
  actions: Readonly<Record<string, RuleRowProblem>>
  /** The same kind of action twice. */
  duplicateActions: boolean
}>

export type RuleFormConversion =
  | Readonly<{ ok: true; input: RuleInput }>
  | Readonly<{ ok: false; problems: RuleFormProblems }>

const AMOUNT_DECIMALS = 4
const MAX_AMOUNT = 1_000_000_000_000

/** A non-negative amount with at most four decimals, or null. */
function parseAmount(value: string, locale: string): number | null {
  const amount = parseExactNumberInput(value, locale, AMOUNT_DECIMALS)
  return amount !== null && amount >= 0 && amount <= MAX_AMOUNT ? amount : null
}

function textProblem(text: string): 'valueRequired' | 'valueTooLong' | null {
  if (text.length === 0) return 'valueRequired'
  if (text.length > RULE_TEXT_MAX_LENGTH) return 'valueTooLong'
  return null
}

type ConditionConversion = RuleInput['conditions'][number] | RuleRowProblem
type ActionConversion = RuleInput['actions'][number] | RuleRowProblem

function toListCondition(field: ListField, operator: ListOperator, values: readonly string[]): RuleInput['conditions'][number] {
  switch (field) {
    case 'account':
      return { field, operator, values: values.map(Number) }
    case 'category':
      return { field, operator, values: values.map((value) => (value === UNCATEGORIZED ? UNCATEGORIZED : Number(value))) }
    default:
      return { field, operator, values: [...values] }
  }
}

function toCondition(row: RuleConditionDraft, locale: string): ConditionConversion {
  if (isListField(row.field)) {
    if (row.values.length === 0) return 'valuesRequired'
    if (row.values.length > MAX_RULE_LIST_VALUES) return 'tooManyValues'
    return toListCondition(row.field, row.operator as ListOperator, row.values)
  }
  if (row.field === 'direction') return { field: 'direction', operator: 'is', value: row.value === 'in' ? 'in' : 'out' }
  if (row.field !== 'amount') {
    const value = row.value.trim()
    const problem = textProblem(value)
    if (problem) return problem
    const operator = row.operator as TextOperator
    return row.field === 'description'
      ? { field: 'description', operator, source: row.source, value }
      : { field: 'merchant', operator, value }
  }
  if (row.operator === 'between') {
    const min = parseAmount(row.min, locale)
    const max = parseAmount(row.max, locale)
    if (min === null || max === null) return 'amountInvalid'
    if (min > max) return 'rangeInvalid'
    return { field: 'amount', operator: 'between', min, max }
  }
  const value = parseAmount(row.value, locale)
  if (value === null) return 'amountInvalid'
  return { field: 'amount', operator: row.operator as NumberOperator, value }
}

function toAction(row: RuleActionDraft): ActionConversion {
  switch (row.type) {
    case 'set_category':
      return row.categoryId ? { type: 'set_category', categoryId: Number(row.categoryId) } : 'categoryRequired'
    case 'set_merchant': {
      const name = row.merchant.trim()
      const problem = textProblem(name)
      if (problem === 'valueRequired') return row.merchantId === null ? 'merchantRequired' : { type: 'set_merchant', merchantId: row.merchantId }
      return problem ?? { type: 'set_merchant', merchantName: name }
    }
    case 'set_description':
    case 'set_notes': {
      const value = row.value.trim()
      return textProblem(value) ?? { type: row.type, value }
    }
    case 'add_tags':
      if (row.tagIds.length === 0) return 'tagsRequired'
      return row.tagIds.length > MAX_RULE_TAGS ? 'tooManyTags' : { type: 'add_tags', tagIds: [...row.tagIds] }
    default:
      return { type: row.type }
  }
}

const isProblem = (value: unknown): value is RuleRowProblem => typeof value === 'string'

/** The form as a rule body, or what stops it. */
export function formToRuleInput(form: RuleEditorForm, locale: string, { requireName = true } = {}): RuleFormConversion {
  const problems: { conditions: Record<string, RuleRowProblem>; actions: Record<string, RuleRowProblem>; duplicateActions: boolean; name?: 'nameRequired' } = {
    conditions: {},
    actions: {},
    duplicateActions: false,
  }
  const conditions: RuleInput['conditions'] = []
  const actions: RuleInput['actions'] = []
  for (const row of form.conditions) {
    const condition = toCondition(row, locale)
    if (isProblem(condition)) problems.conditions[row.id] = condition
    else conditions.push(condition)
  }
  for (const row of form.actions) {
    const action = toAction(row)
    if (isProblem(action)) problems.actions[row.id] = action
    else actions.push(action)
  }
  const types = form.actions.map((row) => row.type)
  problems.duplicateActions = new Set(types).size !== types.length
  const name = form.name.trim().slice(0, RULE_NAME_MAX_LENGTH)
  if (requireName && name.length === 0) problems.name = 'nameRequired'

  const failed = problems.name !== undefined
    || problems.duplicateActions
    || Object.keys(problems.conditions).length > 0
    || Object.keys(problems.actions).length > 0
    || conditions.length === 0
    || actions.length === 0
    || conditions.length > MAX_RULE_CONDITIONS
  if (failed) return { ok: false, problems }
  return { ok: true, input: { name, active: form.active, match: form.match, stopProcessing: form.stopProcessing, conditions, actions } }
}

/**
 * The form as a preview draft, or null while a row is incomplete. A preview needs no name, so an
 * unnamed rule still shows its count.
 */
export function ruleEditorDraft(form: RuleEditorForm, locale: string): RuleDraft | null {
  const conversion = formToRuleInput(form, locale, { requireName: false })
  if (!conversion.ok) return null
  const { match, conditions, actions } = conversion.input
  return { match, conditions, actions }
}

/** Something the rule names was not found: the message, and the row it is about when the API says. */
export type RuleNotFound = Readonly<{
  problem: 'accountNotFound' | 'conditionCategoryNotFound' | 'categoryNotFound' | 'merchantNotFound' | 'tagsNotFound' | 'notFound'
  rowId?: string
}>

/** The action a property of the API's path belongs to, with its message. */
const NOT_FOUND_ACTIONS: Partial<Record<string, { type: ActionType; problem: RuleNotFound['problem'] }>> = {
  categoryId: { type: 'set_category', problem: 'categoryNotFound' },
  merchantId: { type: 'set_merchant', problem: 'merchantNotFound' },
  tagIds: { type: 'add_tags', problem: 'tagsNotFound' },
}

/**
 * What to change when the API answers that something in the rule was not found, or null for any
 * other error. `form` is the one that was sent: the API names a row by its position in it. A path
 * that does not fit its row names none.
 */
export function ruleNotFound(error: unknown, form: Pick<RuleEditorForm, 'actions' | 'conditions'>): RuleNotFound | null {
  if (!(error instanceof ApiError) || error.serverCode !== 'rule_reference_not_found') return null
  const [, list, index, property = ''] = /^body\.(actions|conditions)\[(\d+)\]\.(\w+)$/.exec(error.requestPath ?? '') ?? []
  if (list === 'conditions' && property === 'values') {
    const row = form.conditions[Number(index)]
    if (row?.field === 'account') return { problem: 'accountNotFound', rowId: row.id }
    if (row?.field === 'category') return { problem: 'conditionCategoryNotFound', rowId: row.id }
  }
  if (list === 'actions') {
    const row = form.actions[Number(index)]
    const named = NOT_FOUND_ACTIONS[property]
    if (row && named?.type === row.type) return { problem: named.problem, rowId: row.id }
  }
  return { problem: 'notFound' }
}
