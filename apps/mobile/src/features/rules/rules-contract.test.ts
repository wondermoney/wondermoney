import {
  createRuleApplyCountEndpoint,
  createRuleApplyStartEndpoint,
  createRuleDeleteEndpoint,
  createRuleEndpoint,
  createRuleOperationEndpoint,
  createRuleUpdateEndpoint,
  freezeRuleInput,
  freezeRuleOrder,
  parseRuleId,
  ruleChanges,
  ruleOrderEndpoint,
  rulePreviewSchema,
  ruleSchema,
  rulesEndpoint,
  ruleWriteSchema,
} from './rules-contract'

const rule = {
  ruleKey: 4,
  name: 'Netflix',
  active: true,
  match: 'all',
  stopProcessing: false,
  conditions: [{ field: 'description' as const, operator: 'contains' as const, source: 'cleaned' as const, value: 'NETFLIX' }],
  actions: [{ type: 'set_category' as const, categoryId: 9 }],
  position: 0,
  ownerAppuserKey: 2,
}

describe('rules read contract', () => {
  it('uses the rule GET and the rule write routes', () => {
    expect(rulesEndpoint).toMatchObject({ method: 'GET', path: '/v1/rule' })
    expect(createRuleEndpoint).toMatchObject({ method: 'POST', path: '/v1/rule', successStatuses: [201] })
    expect(createRuleUpdateEndpoint(9)).toMatchObject({ method: 'PATCH', path: '/v1/rule/9', successStatuses: [200] })
    expect(createRuleDeleteEndpoint(9)).toMatchObject({ method: 'DELETE', path: '/v1/rule/9', successStatuses: [200] })
    expect(createRuleApplyCountEndpoint(9)).toMatchObject({ method: 'POST', path: '/v1/rule/9/apply', successStatuses: [200] })
    expect(createRuleApplyStartEndpoint(9)).toMatchObject({ method: 'POST', path: '/v1/rule/9/apply', successStatuses: [202] })
    expect(createRuleApplyCountEndpoint('all')).toMatchObject({ method: 'POST', path: '/v1/rule/apply-all', successStatuses: [200] })
    expect(createRuleApplyStartEndpoint('all')).toMatchObject({ method: 'POST', path: '/v1/rule/apply-all', successStatuses: [202] })
    expect(ruleOrderEndpoint).toMatchObject({ method: 'PUT', path: '/v1/rule/order', successStatuses: [200] })
    expect(createRuleOperationEndpoint('rule.apply:1')).toMatchObject({ method: 'GET', path: '/v1/operations/rule.apply%3A1' })
  })

  it('accepts a rule and strips fields the API adds instead of rejecting the list', () => {
    const parsed = ruleSchema.parse({ ...rule, createdAt: '2026-11-11T10:00:00.000Z', updatedBy: 7 })
    expect(parsed).toEqual({ ...rule, createdAt: '2026-11-11T10:00:00.000Z' })
  })

  it('reads a condition or action this build does not know as unsupported instead of failing', () => {
    const unknownCondition = ruleSchema.parse({ ...rule, conditions: [{ field: 'regex', operator: 'matches', value: 'x' }] })
    expect(unknownCondition.conditions[0]).toEqual({ field: 'unsupported', raw: { field: 'regex', operator: 'matches', value: 'x' } })
    // A known field with an operator this build does not know is just as unreadable.
    expect(ruleSchema.parse({ ...rule, conditions: [{ field: 'description', operator: 'regex', value: 'x' }] }).conditions[0]).toMatchObject({ field: 'unsupported' })
    expect(ruleSchema.parse({ ...rule, actions: [{ type: 'set_currency', currencyId: 1 }] }).actions[0]).toEqual({ type: 'unsupported', raw: { type: 'set_currency', currencyId: 1 } })
  })

  it('reads a known condition or action with a property this build does not know as unsupported, whole', () => {
    const condition = { ...rule.conditions[0], caseSensitive: true }
    expect(ruleSchema.parse({ ...rule, conditions: [condition] }).conditions[0]).toEqual({ field: 'unsupported', raw: condition })
    const action = { ...rule.actions[0], onlyWhenEmpty: true }
    expect(ruleSchema.parse({ ...rule, actions: [action] }).actions[0]).toEqual({ type: 'unsupported', raw: action })
    // The two ways to name a merchant are one or the other; both is something else.
    expect(ruleSchema.parse({ ...rule, actions: [{ type: 'set_merchant', merchantId: 3, merchantName: 'Shop' }] }).actions[0]).toMatchObject({ type: 'unsupported' })
    expect(ruleSchema.parse({ ...rule, match: 'none' }).match).toBe('unsupported')
  })

  it('keeps every field the API can store readable', () => {
    const parsed = ruleSchema.parse({
      ...rule,
      conditions: [
        { field: 'merchant', operator: 'equals', value: 'Corner shop' },
        { field: 'amount', operator: 'between', min: 10, max: 20 },
        { field: 'direction', operator: 'is', value: 'out' },
        { field: 'account', operator: 'in', values: [1, 2] },
        { field: 'category', operator: 'not_in', values: [3, 'uncategorized'] },
      ],
      actions: [
        { type: 'set_merchant', merchantName: 'Netflix' },
        { type: 'set_description', value: 'Streaming' },
        { type: 'set_notes', value: 'Monthly' },
        { type: 'mark_reviewed' },
        { type: 'hide' },
        { type: 'add_tags', tagIds: [7] },
      ],
    })
    expect(parsed.conditions.map((condition) => condition.field)).toEqual(['merchant', 'amount', 'direction', 'account', 'category'])
    expect(parsed.actions.map((action) => action.type)).toEqual(['set_merchant', 'set_description', 'set_notes', 'mark_reviewed', 'hide', 'add_tags'])
  })

  it('rejects a rule without a key, conditions or actions', () => {
    for (const invalid of [
      { ...rule, ruleKey: 0 },
      { ...rule, conditions: [] },
      { ...rule, actions: [] },
      { ...rule, name: '   ' },
    ]) expect(() => ruleSchema.parse(invalid)).toThrow()
  })
})

describe('rule write contract', () => {
  const everything = {
    name: ' Netflix ',
    active: true,
    match: 'any',
    stopProcessing: true,
    conditions: [
      { field: 'description', operator: 'contains', source: 'raw', value: 'NETFLIX' },
      { field: 'merchant', operator: 'equals', value: 'Netflix' },
      { field: 'amount', operator: 'gte', value: 10 },
      { field: 'amount', operator: 'between', min: 1, max: 2.5 },
      { field: 'direction', operator: 'is', value: 'out' },
      { field: 'account', operator: 'in', values: [1, 2] },
      { field: 'category', operator: 'not_in', values: [3, 'uncategorized'] },
      { field: 'transactionType', operator: 'in', values: ['CARD_PAYMENT'] },
      { field: 'currency', operator: 'in', values: ['EUR', 'USD'] },
    ],
    actions: [
      { type: 'set_category', categoryId: 9 },
      { type: 'set_merchant', merchantName: 'Netflix' },
      { type: 'set_description', value: 'Streaming' },
      { type: 'set_notes', value: 'Monthly' },
      { type: 'add_tags', tagIds: [7, 8] },
      { type: 'mark_reviewed' },
      { type: 'hide' },
    ],
  }

  it('sends every condition and action the API has, unchanged', () => {
    expect(ruleWriteSchema.parse(everything)).toEqual({ ...everything, name: 'Netflix' })
  })

  it('refuses a part this build does not know and what the API would refuse', () => {
    const base = { name: 'Rule', active: true, match: 'all', stopProcessing: false, conditions: rule.conditions, actions: rule.actions }
    for (const invalid of [
      { ...base, extra: true },
      { ...base, match: 'unsupported' },
      { ...base, conditions: [{ field: 'unsupported', raw: { field: 'regex' } }] },
      { ...base, actions: [{ type: 'unsupported', raw: { type: 'set_currency' } }] },
      { ...base, conditions: [{ ...rule.conditions[0], extra: true }] },
      { ...base, conditions: [{ field: 'amount', operator: 'eq', value: -1 }] },
      { ...base, conditions: [{ field: 'account', operator: 'in', values: [] }] },
      { ...base, conditions: [{ field: 'account', operator: 'in', values: Array.from({ length: 51 }, (_, index) => index + 1) }] },
      { ...base, actions: [{ type: 'add_tags', tagIds: Array.from({ length: 21 }, (_, index) => index + 1) }] },
    ]) expect(() => freezeRuleInput(invalid as never)).toThrow()
  })

  it('sends only what changed, so an owner and other changes stay', () => {
    const saved = ruleSchema.parse({ ...rule, ...everything, name: 'Netflix' })
    const input = ruleWriteSchema.parse(everything)
    expect(ruleChanges(saved, input)).toEqual({})
    expect(ruleChanges(saved, { ...input, name: 'Series', active: false })).toEqual({ name: 'Series', active: false })
    expect(ruleChanges(saved, { ...input, match: 'all', stopProcessing: false })).toEqual({ match: 'all', stopProcessing: false })
    expect(ruleChanges(saved, { ...input, actions: input.actions.slice(1) })).toEqual({ actions: input.actions.slice(1) })
    expect(ruleChanges(saved, { ...input, conditions: input.conditions.slice(1) })).toEqual({ conditions: input.conditions.slice(1) })
    // The order the API lists a condition's properties in is no change.
    const reordered = ruleSchema.parse({ ...rule, conditions: [{ value: 'NETFLIX', source: 'cleaned', operator: 'contains', field: 'description' }] })
    expect(ruleChanges(reordered, { ...input, name: 'Netflix', match: 'all', stopProcessing: false, conditions: rule.conditions, actions: rule.actions })).toEqual({})
  })

  it('sends the whole order, every rule once', () => {
    expect(freezeRuleOrder([3, 1, 2])).toEqual({ ruleIds: [3, 1, 2] })
    expect(() => freezeRuleOrder([3, 3])).toThrow()
    expect(() => freezeRuleOrder([])).toThrow()
  })

  it('freezes the exact body that is sent', () => {
    const input = { name: 'Netflix', active: true, match: 'all' as const, stopProcessing: false, conditions: [rule.conditions[0]], actions: rule.actions }
    expect(Object.isFrozen(freezeRuleInput(input))).toBe(true)
  })
})

describe('rule preview and ids', () => {
  it('reads the preview count and its sample rows', () => {
    const preview = rulePreviewSchema.parse({
      matchCount: 3,
      changeCount: 1,
      transactions: [{
        transactionKey: 41,
        transactionDate: '2026-07-18T10:00:00.000Z',
        description: 'NETFLIX.COM',
        merchantName: 'Netflix',
        accountName: 'Daily account',
        amount: -12.5,
        currency: 'EUR',
        categoryKey: 9,
        hidden: false,
        changes: { categoryKey: 9, reviewed: true },
      }],
    })
    expect(preview).toMatchObject({ matchCount: 3, changeCount: 1 })
    expect(preview.transactions[0].changes).toEqual({ categoryKey: 9, reviewed: true })
  })

  it('accepts only positive safe rule ids', () => {
    expect(parseRuleId('42')).toBe(42)
    for (const value of [undefined, ['2'], '0', '01', '-1', '1.2', String(Number.MAX_SAFE_INTEGER + 1)]) expect(parseRuleId(value)).toBeNull()
    expect(() => createRuleUpdateEndpoint(0)).toThrow()
  })
})
