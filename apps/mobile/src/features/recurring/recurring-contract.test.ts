import { createConfirmRecurringEndpoint, createDismissRecurringEndpoint, createRecurringOccurrencesEndpoint, createUpdateRecurringEndpoint, recurringDetectionEndpoint, recurringDetectionResponseSchema, recurringItemsEndpoint, recurringItemsResponseSchema, recurringMetadataSchema, recurringOccurrencesResponseSchema, recurringRestoreSchema, recurringSummaryEndpoint, recurringSummarySchema } from './recurring-contract'
import { recurringItemFixture, recurringSummaryFixture } from './test-fixtures'

describe('recurring API contracts', () => {
  it('parses the actual strict list shape with nullish documented context', () => {
    const result = recurringItemsResponseSchema.parse({ items: [{ ...recurringItemFixture, accountKey: null, currency: undefined, category: null, expectedAmount: undefined, nextExpectedAt: null }] })
    expect(result.items[0]).toMatchObject({ accountKey: null, category: null, nextExpectedAt: null })
    expect(recurringItemsEndpoint).toMatchObject({ method: 'GET', path: '/v1/recurring' })
  })
  it('parses the flat server summary and strict per-currency totals', () => {
    expect(recurringSummarySchema.parse(recurringSummaryFixture)).toEqual(recurringSummaryFixture)
    expect(recurringSummaryEndpoint).toMatchObject({ method: 'GET', path: '/v1/recurring/summary' })
  })
  it.each([
    ['number account relation', { ...recurringItemFixture, accountKey: 2 }],
    ['invalid currency code', { ...recurringItemFixture, currency: { currencyKey: 1, code: 'eur' } }],
    ['non-finite money', { ...recurringItemFixture, expectedAmount: Infinity }],
    ['non-string enum', { ...recurringItemFixture, cadence: 7 }],
    ['invalid date', { ...recurringItemFixture, lastSeenAt: 'yesterday' }],
  ])('rejects %s', (_name, item) => {
    expect(recurringItemsResponseSchema.safeParse({ items: [item] }).success).toBe(false)
  })
  it('keeps parsing when the API adds fields or enum values', () => {
    const [item] = recurringItemsResponseSchema.parse({ items: [{
      ...recurringItemFixture,
      currency: { currencyKey: 1, code: 'EUR', symbol: '€' },
      cadence: 'daily',
      type: 'membership',
      status: 'snoozed',
      source: 'imported',
      amountType: 'tiered',
      newField: true,
    }] }).items
    expect(item).toMatchObject({ cadence: 'unknown', type: 'unknown', status: 'unknown', source: 'unknown', amountType: 'unknown' })
    expect(item!.currency).toEqual({ currencyKey: 1, code: 'EUR' })
    expect(item).not.toHaveProperty('newField')
    expect(recurringSummarySchema.parse({ ...recurringSummaryFixture, annualTotal: 1 })).not.toHaveProperty('annualTotal')
    expect(recurringDetectionResponseSchema.parse({ created: 0, updated: 0, skipped: 0, extra: 1 })).toEqual({ created: 0, updated: 0, skipped: 0 })
  })
  it('rejects wrapped, partial, and non-finite summaries', () => {
    expect(recurringSummarySchema.safeParse({ summary: recurringSummaryFixture }).success).toBe(false)
    expect(recurringSummarySchema.safeParse({ ...recurringSummaryFixture, monthlyTotal: Infinity }).success).toBe(false)
    const { needsReviewCount: _missing, ...partial } = recurringSummaryFixture
    expect(recurringSummarySchema.safeParse(partial).success).toBe(false)
  })
  it('defines strict confirm, dismiss, and returned-DTO update contracts', () => {
    expect(createConfirmRecurringEndpoint(7)).toMatchObject({ method: 'POST', path: '/v1/recurring/7/confirm' })
    expect(createDismissRecurringEndpoint(7)).toMatchObject({ method: 'POST', path: '/v1/recurring/7/dismiss' })
    const update = createUpdateRecurringEndpoint(7)
    expect(update).toMatchObject({ method: 'PATCH', path: '/v1/recurring/7' })
    expect(update.schema.parse({ recurringSeries: recurringItemFixture })).toEqual({ recurringSeries: recurringItemFixture })
    expect(() => createConfirmRecurringEndpoint(Number.MAX_SAFE_INTEGER + 1)).toThrow()
    expect(() => createDismissRecurringEndpoint(0)).toThrow()
  })
  it('defines the exact no-body detection endpoint and strict safe counts', () => {
    expect(recurringDetectionEndpoint).toMatchObject({ method: 'POST', path: '/v1/recurring/detect' })
    expect(recurringDetectionResponseSchema.parse({ created: 1, updated: 2, skipped: 3 })).toEqual({ created: 1, updated: 2, skipped: 3 })
    for (const response of [
      { created: -1, updated: 0, skipped: 0 },
      { created: 0.5, updated: 0, skipped: 0 },
      { created: Number.POSITIVE_INFINITY, updated: 0, skipped: 0 },
      { created: Number.MAX_SAFE_INTEGER + 1, updated: 0, skipped: 0 },
      { created: 0, updated: 0 },
    ]) expect(recurringDetectionResponseSchema.safeParse(response).success).toBe(false)
  })
  it('validates partial metadata with API enums, non-negative money, ranges, and category ids', () => {
    expect(recurringMetadataSchema.parse({ displayName: 'Rent', categoryKey: null, expectedAmount: 0 })).toEqual({ displayName: 'Rent', categoryKey: null, expectedAmount: 0 })
    expect(recurringMetadataSchema.safeParse({ cadence: 'daily' }).success).toBe(false)
    expect(recurringMetadataSchema.safeParse({ expectedAmount: -1 }).success).toBe(false)
    expect(recurringMetadataSchema.safeParse({ expectedAmountMin: 20, expectedAmountMax: 10 }).success).toBe(false)
    expect(recurringMetadataSchema.safeParse({ categoryKey: Number.MAX_SAFE_INTEGER + 1 }).success).toBe(false)
    expect(recurringMetadataSchema.parse({ displayName: 'Rent', status: 'confirmed' })).toEqual({ displayName: 'Rent', status: 'confirmed' })
    expect(recurringMetadataSchema.safeParse({ displayName: 'Rent', status: 'paused' }).success).toBe(false)
  })
  it('restores only as confirmed, reusing the update endpoint', () => {
    expect(recurringRestoreSchema.parse({ status: 'confirmed' })).toEqual({ status: 'confirmed' })
    expect(recurringRestoreSchema.safeParse({ status: 'candidate' }).success).toBe(false)
    expect(recurringRestoreSchema.safeParse({}).success).toBe(false)
    expect(recurringRestoreSchema.safeParse({ status: 'confirmed', displayName: 'Rent' }).success).toBe(false)
    expect(createUpdateRecurringEndpoint(7)).toMatchObject({ method: 'PATCH', path: '/v1/recurring/7' })
  })
  it('parses occurrence entries and builds the ranged endpoint', () => {
    const response = recurringOccurrencesResponseSchema.parse({
      items: [{ seriesKey: 1, name: 'Rent', date: '2026-03-05T00:00:00.000Z', expectedAmount: 20, status: 'paid', currency: 'EUR' }],
    })
    expect(response.items[0]).toMatchObject({ name: 'Rent', status: 'paid' })
    expect(recurringOccurrencesResponseSchema.parse({ items: [{ ...response.items[0], status: 'unknown-status' }] }).items[0]).toMatchObject({ status: 'unknown' })
    expect(createRecurringOccurrencesEndpoint('2026-03-01', '2026-03-31')).toMatchObject({
      method: 'GET',
      path: '/v1/recurring/occurrences?from=2026-03-01&to=2026-03-31',
    })
    expect(() => createRecurringOccurrencesEndpoint('March', '2026-03-31')).toThrow()
  })
})
