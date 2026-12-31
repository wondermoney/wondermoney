import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { parseRuleSuggestion, ruleChanges, ruleSchema, type RuleDto } from './rules-contract'
import {
  ACTION_TYPES,
  changeConditionField,
  CONDITION_FIELDS,
  createActionDraft,
  createConditionDraft,
  emptyRuleForm,
  formToRuleInput,
  isRuleEditable,
  mapRules,
  moveRule,
  previewChanges,
  ruleEditorDraft,
  ruleNotFound,
  ruleToEditorForm,
  searchRules,
  seedRuleFromSuggestion,
  seedRuleFromTransaction,
  summarizeRule,
  type RuleSummaryLookups,
} from './rules-view-model'

const lookups: RuleSummaryLookups = {
  category: (categoryKey) => (categoryKey === 9 ? 'Entertainment' : undefined),
  account: (accountKey) => (accountKey === 1 ? 'Daily account' : undefined),
  tag: (tagKey) => ({ 7: 'Streaming', 8: 'Family' })[tagKey],
  transactionType: (name) => name.toLowerCase(),
  amount: (value) => String(value),
}

const makeRule = (overrides: Record<string, unknown> = {}): RuleDto => ruleSchema.parse({
  ruleKey: 4,
  name: 'Netflix',
  active: true,
  match: 'all',
  stopProcessing: false,
  conditions: [{ field: 'description', operator: 'contains', source: 'cleaned', value: 'NETFLIX' }],
  actions: [{ type: 'set_category', categoryId: 9 }],
  position: 0,
  ownerAppuserKey: 2,
  ...overrides,
})

/** Every condition and action the API has. */
const EVERYTHING = makeRule({
  match: 'any',
  stopProcessing: true,
  conditions: [
    { field: 'description', operator: 'contains', source: 'raw', value: 'NETFLIX' },
    { field: 'merchant', operator: 'equals', value: 'Netflix' },
    { field: 'amount', operator: 'gte', value: 10 },
    { field: 'direction', operator: 'is', value: 'out' },
    { field: 'account', operator: 'in', values: [1] },
    { field: 'category', operator: 'not_in', values: [9, 'uncategorized'] },
    { field: 'transactionType', operator: 'in', values: ['CARD_PAYMENT'] },
    { field: 'currency', operator: 'in', values: ['EUR', 'USD'] },
  ],
  actions: [
    { type: 'set_category', categoryId: 9 },
    { type: 'set_merchant', merchantId: 5 },
    { type: 'set_description', value: 'Films' },
    { type: 'set_notes', value: 'Monthly' },
    { type: 'add_tags', tagIds: [7, 8] },
    { type: 'mark_reviewed' },
    { type: 'hide' },
  ],
})

describe('rule summaries', () => {
  it('reads a rule in one line, with the words the web app uses', async () => {
    const i18n = await initMobileI18n('en')
    expect(summarizeRule(makeRule(), i18n.t, lookups)).toBe('Description contains NETFLIX, set category Entertainment')
    expect(summarizeRule(makeRule({
      match: 'any',
      conditions: [
        { field: 'merchant', operator: 'equals', value: 'Corner shop' },
        { field: 'amount', operator: 'between', min: 10, max: 20 },
      ],
      actions: [{ type: 'mark_reviewed' }, { type: 'set_merchant', merchantName: 'Shop' }],
    }), i18n.t, lookups)).toBe('Merchant is Corner shop or Amount between 10 and 20, mark as reviewed, set merchant Shop')
  })

  it('names every condition and action, with the names of what they refer to', async () => {
    const i18n = await initMobileI18n('en')
    expect(summarizeRule(EVERYTHING, i18n.t, lookups)).toBe([
      "Original description contains NETFLIX",
      "Merchant is Netflix",
      "Amount is at least 10",
      "Money out",
      "Account is any of Daily account",
      "Category is none of Entertainment, Uncategorized",
      "Transaction type is any of card_payment",
      "Currency is any of EUR, USD",
    ].join(' or ') + ', set category Entertainment, set merchant, rename to "Films", add notes "Monthly", add tags Streaming, Family, mark as reviewed, hide')
  })

  it('names what is missing instead of leaving it out, also when a list is shortened', async () => {
    const i18n = await initMobileI18n('en')
    expect(summarizeRule(makeRule({ actions: [{ type: 'add_tags', tagIds: [7, 99] }] }), i18n.t, lookups)).toContain('add tags Streaming, (deleted)')
    expect(summarizeRule(makeRule({ conditions: [{ field: 'category', operator: 'in', values: [9, 98] }] }), i18n.t, lookups)).toContain('Category is any of Entertainment, (deleted)')
    // Another member's account may be there and not shown, so a missing one is not called deleted.
    expect(summarizeRule(makeRule({ conditions: [{ field: 'account', operator: 'in', values: [1, 99] }] }), i18n.t, lookups)).toContain('Account is any of Daily account, (not available)')
    expect(summarizeRule(makeRule({ conditions: [{ field: 'category', operator: 'in', values: [9, 'uncategorized', 9, 98] }] }), i18n.t, lookups)).toContain('(deleted), Entertainment, Uncategorized and 1 more')
  })

  it('shows what it knows of a rule with a match this build does not know', async () => {
    const i18n = await initMobileI18n('en')
    const summary = summarizeRule(makeRule({ match: 'none', conditions: [EVERYTHING.conditions[1], EVERYTHING.conditions[3]] }), i18n.t, lookups)
    expect(summary).toBe('Merchant is Netflix; Money out, set category Entertainment')
  })

  it('names a deleted category as deleted, and a condition this build cannot show as such', async () => {
    const i18n = await initMobileI18n('en')
    expect(summarizeRule(makeRule({ actions: [{ type: 'set_category', categoryId: 99 }] }), i18n.t, lookups)).toContain('set category (deleted)')
    expect(summarizeRule(makeRule({ conditions: [{ field: 'regex', operator: 'matches', value: 'x' }] }), i18n.t, lookups)).toContain("a condition this app doesn't show")
  })

  it('lists the rules in run order with their run position', async () => {
    const i18n = await initMobileI18n('en')
    const items = mapRules({ rules: [makeRule({ ruleKey: 2, name: 'Second', position: 1 }), makeRule({ ruleKey: 1, name: 'First', position: 0 })] }, i18n.t, lookups)
    expect(items.map((item) => [item.id, item.name])).toEqual([[1, 'First'], [2, 'Second']])
    expect(items[0].summary).toBe('Description contains NETFLIX, set category Entertainment')
  })
})

describe('what the editor opens', () => {
  it('covers every condition and action, and saves them back unchanged', () => {
    expect([...new Set(EVERYTHING.conditions.map(({ field }) => field))].sort()).toEqual([...CONDITION_FIELDS].sort())
    expect(EVERYTHING.actions.map(({ type }) => type).sort()).toEqual([...ACTION_TYPES].sort())
    expect(isRuleEditable(EVERYTHING)).toBe(true)
    const conversion = formToRuleInput(ruleToEditorForm(EVERYTHING)!, 'en')
    expect(conversion).toMatchObject({ ok: true, input: { active: true, stopProcessing: true, match: 'any', conditions: EVERYTHING.conditions, actions: EVERYTHING.actions } })
    // Nothing was touched, so nothing is sent.
    if (conversion.ok) expect(ruleChanges(EVERYTHING, conversion.input)).toEqual({})
  })

  it('never turns a rule with a part it does not know into a form, so no save can drop it', () => {
    for (const unknown of [
      { conditions: [{ field: 'regex', operator: 'matches', value: 'x' }] },
      { conditions: [{ field: 'merchant', operator: 'equals', value: 'Shop', caseSensitive: true }] },
      { conditions: [...EVERYTHING.conditions, { field: 'weekday', operator: 'in', values: [1] }] },
      { actions: [{ type: 'set_currency', currencyId: 1 }] },
      { actions: [{ type: 'set_category', categoryId: 9, onlyWhenEmpty: true }] },
      { actions: [{ type: 'mark_reviewed' }, { type: 'mark_reviewed' }] },
      { match: 'none' },
    ]) {
      const rule = makeRule(unknown)
      expect(isRuleEditable(rule)).toBe(false)
      expect(ruleToEditorForm(rule)).toBeNull()
    }
  })

  it('round-trips a supported rule without inventing or dropping a field', async () => {
    const i18n = await initMobileI18n('en')
    const rule = makeRule({
      conditions: [{ field: 'amount', operator: 'between', min: 10, max: 20 }],
      actions: [{ type: 'set_category', categoryId: 9 }, { type: 'mark_reviewed' }],
    })
    const form = ruleToEditorForm(rule)
    expect(form).not.toBeNull()
    const conversion = formToRuleInput(form!, 'en')
    expect(conversion.ok).toBe(true)
    if (!conversion.ok) return
    expect(conversion.input.conditions).toEqual([{ field: 'amount', operator: 'between', min: 10, max: 20 }])
    expect(conversion.input.actions).toEqual([{ type: 'set_category', categoryId: 9 }, { type: 'mark_reviewed' }])
    expect(i18n.t('rules.editor.editTitle')).toBe('Edit rule')
  })
})

describe('creating a rule from a transaction', () => {
  it('pre-fills the merchant, or the cleaned description when there is none', () => {
    const withMerchant = seedRuleFromTransaction({ merchant: 'Corner shop', description: 'CARD PURCHASE', categoryId: 9 })
    expect(withMerchant.name).toBe('Corner shop')
    expect(withMerchant.conditions).toMatchObject([{ field: 'merchant', operator: 'equals', value: 'Corner shop' }])
    expect(withMerchant.actions).toMatchObject([{ type: 'set_category', categoryId: '9' }])

    const descriptionOnly = seedRuleFromTransaction({ merchant: null, description: '  NETFLIX.COM  ', categoryId: null })
    expect(descriptionOnly.name).toBe('NETFLIX.COM')
    expect(descriptionOnly.conditions).toMatchObject([{ field: 'description', operator: 'contains', value: 'NETFLIX.COM' }])
    // No category yet: the save waits for one instead of guessing.
    expect(descriptionOnly.actions).toMatchObject([{ type: 'set_category', categoryId: '' }])
  })

  it('previews the pre-filled rule once it is complete, and blocks the save until a category is chosen', () => {
    const complete = seedRuleFromTransaction({ merchant: 'Corner shop', description: null, categoryId: 9 })
    expect(ruleEditorDraft(complete, 'en')).toEqual({
      match: 'all',
      conditions: [{ field: 'merchant', operator: 'equals', value: 'Corner shop' }],
      actions: [{ type: 'set_category', categoryId: 9 }],
    })
    const withoutCategory = seedRuleFromTransaction({ merchant: 'Corner shop', description: null, categoryId: null })
    // Nothing to preview until the action can be sent, and the save says what is missing.
    expect(ruleEditorDraft(withoutCategory, 'en')).toBeNull()
    expect(formToRuleInput(withoutCategory, 'en')).toMatchObject({ ok: false, problems: { actions: { [withoutCategory.actions[0].id]: 'categoryRequired' } } })
  })
})

describe('form validation', () => {
  it('requires a name, a value and a category, and one action of each kind', () => {
    const form = { ...emptyRuleForm(), conditions: [{ ...emptyRuleForm().conditions[0], value: '   ' }] }
    const conversion = formToRuleInput(form, 'en')
    expect(conversion.ok).toBe(false)
    if (conversion.ok) return
    expect(conversion.problems.name).toBe('nameRequired')
    expect(Object.values(conversion.problems.conditions)).toEqual(['valueRequired'])
    expect(Object.values(conversion.problems.actions)).toEqual(['categoryRequired'])
  })

  it('reads amounts in the app language and refuses a negative or over-precise one', () => {
    const base = { ...emptyRuleForm(), name: 'Coffee' }
    const amountForm = (value: string) => ({
      ...base,
      conditions: [{ ...base.conditions[0], field: 'amount' as const, operator: 'eq', value }],
      actions: [{ ...base.actions[0], categoryId: '9' }],
    })
    expect(formToRuleInput(amountForm('1.234,56'), 'pt-PT')).toMatchObject({ ok: true, input: { conditions: [{ field: 'amount', operator: 'eq', value: 1234.56 }] } })
    expect(formToRuleInput(amountForm('99999999.0004'), 'en')).toMatchObject({ ok: true, input: { conditions: [{ field: 'amount', operator: 'eq', value: 99999999.0004 }] } })
    expect(formToRuleInput(amountForm('0.00010000001'), 'en')).toMatchObject({ ok: false })
    for (const invalid of ['-1', '1,23456', 'abc']) {
      expect(formToRuleInput(amountForm(invalid), 'en')).toMatchObject({ ok: false, problems: { conditions: { [base.conditions[0].id]: 'amountInvalid' } } })
    }
  })

  it('refuses a range whose start is past its end', () => {
    const base = { ...emptyRuleForm(), name: 'Coffee' }
    const conversion = formToRuleInput({
      ...base,
      conditions: [{ ...base.conditions[0], field: 'amount', operator: 'between', min: '20', max: '10' }],
      actions: [{ ...base.actions[0], categoryId: '9' }],
    }, 'en')
    expect(conversion).toMatchObject({ ok: false, problems: { conditions: { [base.conditions[0].id]: 'rangeInvalid' } } })
  })

  it('refuses the same kind of action twice', () => {
    const base = { ...emptyRuleForm(), name: 'Coffee' }
    const duplicate = {
      ...base,
      conditions: [{ ...base.conditions[0], value: 'coffee' }],
      actions: [{ ...base.actions[0], categoryId: '9' }, { ...base.actions[0], id: 'second', categoryId: '10' }],
    }
    expect(formToRuleInput(duplicate, 'en')).toMatchObject({ ok: false, problems: { duplicateActions: true } })
    expect(ruleEditorDraft(duplicate, 'en')).toBeNull()
  })
})

describe('the rows of the editor', () => {
  const withRows = (conditions: ReturnType<typeof createConditionDraft>[], actions: ReturnType<typeof createActionDraft>[]) => ({ ...emptyRuleForm(), name: 'Rule', conditions, actions })

  it('starts again what the new field cannot hold, and keeps what it can', () => {
    const text = createConditionDraft('description', { operator: 'starts_with', value: 'Coffee' })
    expect(changeConditionField(text, 'merchant')).toMatchObject({ id: text.id, field: 'merchant', operator: 'starts_with', value: 'Coffee' })
    expect(changeConditionField(text, 'amount')).toMatchObject({ operator: 'eq', value: '' })
    expect(changeConditionField(text, 'direction')).toMatchObject({ operator: 'is', value: 'out' })
    const accounts = createConditionDraft('account', { operator: 'not_in', values: ['1'] })
    // An account's key is not a category's.
    expect(changeConditionField(accounts, 'category')).toMatchObject({ operator: 'not_in', values: [] })
    expect(changeConditionField(createConditionDraft('direction'), 'merchant')).toMatchObject({ operator: 'contains', value: '' })
  })

  it('asks for at least one value of a list, and no more than the API takes', () => {
    const many = Array.from({ length: 51 }, (_, index) => String(index + 1))
    const [empty, full] = [createConditionDraft('account'), createConditionDraft('category', { values: many })]
    const tags = createActionDraft('add_tags')
    expect(formToRuleInput(withRows([empty, full], [tags]), 'en')).toMatchObject({
      ok: false,
      problems: { conditions: { [empty.id]: 'valuesRequired', [full.id]: 'tooManyValues' }, actions: { [tags.id]: 'tagsRequired' } },
    })
    const tooMany = createActionDraft('add_tags', { tagIds: many.slice(0, 21).map(Number) })
    const notes = createActionDraft('set_notes', { value: ' ' })
    expect(formToRuleInput(withRows([full], [tooMany, notes]), 'en')).toMatchObject({ problems: { actions: { [tooMany.id]: 'tooManyTags', [notes.id]: 'valueRequired' } } })
  })

  it('says which row to change when the API did not find what it names', () => {
    const form = withRows(
      [createConditionDraft('merchant'), createConditionDraft('account'), createConditionDraft('category')],
      [createActionDraft('set_category'), createActionDraft('add_tags')],
    )
    const at = (requestPath: string) => ruleNotFound(new ApiError('http', 400, { serverCode: 'rule_reference_not_found', requestPath }), form)
    expect(at('body.conditions[1].values')).toEqual({ problem: 'accountNotFound', rowId: form.conditions[1].id })
    expect(at('body.conditions[2].values')).toEqual({ problem: 'conditionCategoryNotFound', rowId: form.conditions[2].id })
    expect(at('body.actions[0].categoryId')).toEqual({ problem: 'categoryNotFound', rowId: form.actions[0].id })
    expect(at('body.actions[1].tagIds')).toEqual({ problem: 'tagsNotFound', rowId: form.actions[1].id })
    // A path that does not fit its row names none.
    expect(at('body.conditions[0].values')).toEqual({ problem: 'notFound' })
    expect(at('body.actions[0].tagIds')).toEqual({ problem: 'notFound' })
  })
})

describe('searching and ordering', () => {
  it('finds rules by name, whatever the capitals', () => {
    const rules = [{ name: 'Netflix' }, { name: 'Corner shop' }]
    expect(searchRules(rules, ' NET ')).toEqual([{ name: 'Netflix' }])
    expect(searchRules(rules, '  ')).toEqual(rules)
    expect(searchRules(rules, 'coffee')).toEqual([])
  })

  it('moves a rule one place and leaves the ends where they are', () => {
    expect(moveRule([1, 2, 3], 3, 'up')).toEqual([1, 3, 2])
    expect(moveRule([1, 2, 3], 1, 'down')).toEqual([2, 1, 3])
    expect(moveRule([1, 2, 3], 1, 'up')).toBeNull()
    expect(moveRule([1, 2, 3], 3, 'down')).toBeNull()
    expect(moveRule([1, 2, 3], 9, 'up')).toBeNull()
  })
})

it('says what a preview would change, without inventing a name', async () => {
  const { t } = await initMobileI18n('en')
  expect(previewChanges({ categoryKey: 9, merchant: { merchantKey: 5, name: '' }, description: 'Films', notes: 'Monthly', addTagKeys: [7, 99], reviewed: true, hidden: true }, t, lookups)).toEqual([
    'Category: Entertainment', 'Set merchant', 'Description: Films', 'Notes: Monthly', 'Tags: Streaming, (deleted)', 'Reviewed', 'Hidden',
  ])
  expect(previewChanges({ categoryKey: 99, merchant: { merchantKey: null, name: 'Shop' } }, t, lookups)).toEqual(['Category: (deleted)', 'Merchant: Shop'])
  expect(previewChanges({}, t, lookups)).toEqual([])
})

describe('creating a rule from a suggestion', () => {
  it('pre-fills the suggested condition and category, ready to preview and save', () => {
    const suggestion = parseRuleSuggestion({
      ruleSuggestion: {
        category: { categoryKey: 9, name: 'Family' },
        fingerprint: 'e'.repeat(64),
        kind: 'description',
        matchCount: 3,
        rule: {
          name: 'TRF MB WAY',
          match: 'all',
          stopProcessing: false,
          conditions: [{ field: 'description', operator: 'starts_with', source: 'cleaned', value: 'TRF MB WAY' }],
          actions: [{ type: 'set_category', categoryId: 9 }],
        },
        windowDays: 90,
      },
    })

    const seed = seedRuleFromSuggestion(suggestion!)

    expect(seed).toMatchObject({ name: 'TRF MB WAY', match: 'all', conditions: [{ field: 'description', operator: 'starts_with', source: 'cleaned', value: 'TRF MB WAY' }], actions: [{ type: 'set_category', categoryId: '9' }] })
    expect(ruleEditorDraft(seed!, 'en')).toEqual({
      match: 'all',
      conditions: [{ field: 'description', operator: 'starts_with', source: 'cleaned', value: 'TRF MB WAY' }],
      actions: [{ type: 'set_category', categoryId: 9 }],
    })
  })

  it('reads no suggestion from an update without one, or one this build cannot read', () => {
    expect(parseRuleSuggestion({ ruleSuggestion: null })).toBeNull()
    expect(parseRuleSuggestion(undefined)).toBeNull()
    expect(parseRuleSuggestion('OK')).toBeNull()
    expect(parseRuleSuggestion({ ruleSuggestion: { fingerprint: 'short' } })).toBeNull()
  })
})

it('keeps three-decimal thresholds and range endpoints when editing in a comma-decimal language', () => {
  const rule = makeRule({ conditions: [
    { field: 'amount', operator: 'gte', value: 1.234 },
    { field: 'amount', operator: 'between', min: 2.345, max: 3.456 },
  ] })
  for (const locale of ['pt-PT', 'es', 'it', 'fr', 'de', 'en']) {
    const form = ruleToEditorForm(rule, locale)!
    expect(formToRuleInput(form, locale)).toMatchObject({ ok: true, input: { conditions: rule.conditions } })
  }
})

it('preserves literal validation keys used as description and merchant text', () => {
  const rule = makeRule({
    conditions: [{ field: 'description', operator: 'contains', source: 'cleaned', value: 'valueRequired' }],
    actions: [{ type: 'set_merchant', merchantName: 'valueTooLong' }],
  })
  expect(formToRuleInput(ruleToEditorForm(rule)!, 'en')).toMatchObject({
    ok: true, input: { conditions: rule.conditions, actions: rule.actions },
  })
})
