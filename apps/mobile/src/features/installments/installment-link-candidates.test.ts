import { inTimeZone } from '@/test/time-zone'

import { amountTolerance, isLinkableRow, linkCandidates, linkSearchFilters } from './installment-link-candidates'

const row = (transactionKey: number, day: string, settlementAmount: number, fields: Record<string, unknown> = {}) => ({
  transactionKey,
  transactionDate: `${day}T00:00:00.000Z`,
  settlementAmount,
  description: `Row ${transactionKey}`,
  ...fields,
})

const installment = { amount: 25, scheduledDate: '2026-11-05' }

describe('installment link candidates', () => {
  inTimeZone('UTC')

  it('compares a dinar charge to the fils', () => {
    const rows = [row(1, '2026-11-05', -33.334), row(2, '2026-11-05', -33.333)]
    const matches = linkCandidates(rows, { ...installment, amount: 33.333 }, { currency: 'KWD' })
    expect(matches.map(({ amount, amountDifference }) => [amount, amountDifference])).toEqual([[33.333, 0], [33.334, 0.001]])
  })

  it('matches half-cent bank charges to the exact rounded installment', () => {
    const matches = linkCandidates([row(1, '2026-11-05', -10.075)], { ...installment, amount: 10.08 })
    expect(matches).toMatchObject([{ amount: 10.08, amountDifference: 0 }])
  })


  it('offers positive statement payments only when requested, comparing their magnitude', () => {
    const rows = [
      row(1, '2026-11-05', -935),
      row(2, '2026-11-06', 103.88),
      row(3, '2026-11-06', -103.88),
      row(4, '2026-11-06', 300),
      row(5, '2026-11-06', 103.88, { hidden: true }),
      row(6, '2026-11-06', 103.88, { installment: {} }),
      row(7, '2026-11-06', 0),
    ]
    const scheduled = { amount: 103.88, scheduledDate: '2026-11-05' }
    expect(linkCandidates(rows, scheduled).map((candidate) => candidate.transactionKey)).toEqual([3])
    expect(linkCandidates(rows, scheduled, { includePositivePayments: true }).map(({ transactionKey, amountDifference, isPositive }) => [transactionKey, amountDifference, isPositive])).toEqual([[2, 0, true], [3, 0, false]])
    expect(linkCandidates(rows, scheduled, { includePositivePayments: true, showAllAmounts: true }).map((candidate) => candidate.transactionKey)).toEqual([2, 3, 4, 1])
  })
  it('keeps charges of about the installment amount near its day, closest first', () => {
    const rows = [
      row(1, '2026-11-20', -26),
      row(2, '2026-11-06', -25),
      row(3, '2026-11-01', -25, { transactionMerchantKey: { name: 'Laptop shop' } }),
      row(4, '2026-11-05', -60), // another amount
      row(5, '2027-01-05', -25), // two months off
      row(6, '2026-11-05', 25), // money in
      row(7, '2026-11-05', -25, { hidden: true }),
      row(8, '2026-11-05', -25, { installment: { installmentPlanKey: 1, installmentNumber: 1, installmentCount: 4 } }),
      row(-1, '2026-11-05', -25), // a synthetic opening-balance row
    ]
    const candidates = linkCandidates(rows, installment)
    expect(candidates.map((candidate) => candidate.transactionKey)).toEqual([2, 3, 1])
    expect(candidates[1]).toMatchObject({ title: 'Laptop shop', day: '2026-11-01', amount: 25, amountDifference: 0, dayDistance: 4 })
    expect(candidates[2]).toMatchObject({ amountDifference: 1 })
  })

  it('ranks the effective payment after an amount edit', () => {
    const edited = { ...row(1, '2026-11-05', -100), editedSettlementAmount: -25 }
    const staleMatch = { ...row(2, '2026-11-05', -25), editedSettlementAmount: -10 }
    expect(linkCandidates([edited, staleMatch], installment).map(({ transactionKey, amount }) => [transactionKey, amount])).toEqual([[1, 25]])
  })

  it('uses the corrected bank amount and drops reversed payments', () => {
    const rows = [
      row(1, '2026-11-05', -25, { editedSettlementAmount: -25, uneditedSettlementAmount: -12 }),
      row(2, '2026-11-05', -25, { editedSettlementAmount: -25, uneditedSettlementAmount: 25 }),
    ]
    expect(linkCandidates(rows, installment)).toEqual([])
    expect(linkCandidates(rows, installment, { showAllAmounts: true })).toEqual([
      expect.objectContaining({ transactionKey: 1, amount: 12, amountDifference: -13 }),
    ])
  })

  it('shows every charge in the window with other amounts on', () => {
    const rows = [row(4, '2026-11-05', -60), row(2, '2026-11-06', -25)]
    expect(linkCandidates(rows, installment, { showAllAmounts: true }).map((candidate) => [candidate.transactionKey, candidate.amountDifference])).toEqual([[2, 0], [4, 35]])
  })

  it('allows 10% of the installment, at least one unit', () => {
    expect(amountTolerance(100)).toBe(10)
    expect(amountTolerance(4)).toBe(1)
    expect(linkCandidates([row(1, '2026-11-05', -4.99), row(2, '2026-11-05', -5.01)], { amount: 4, scheduledDate: '2026-11-05' }).map((candidate) => candidate.transactionKey)).toEqual([1])
  })

  it('searches posted charges a month either side of the scheduled day', () => {
    expect(linkSearchFilters('2026-11-05')).toEqual({
      fromDate: '2026-10-05T00:00:00.000Z',
      toDate: '2026-12-06T23:59:59.999Z',
      direction: 'out',
      statuses: ['BOOKED'],
      limit: 500,
    })
  })

  describe('in New York', () => {
    inTimeZone('America/New_York')

    it('searches and ranks by the device calendar across a daylight-saving change', () => {
      expect(linkSearchFilters('2026-11-05')).toMatchObject({
        fromDate: '2026-10-05T04:00:00.000Z',
        toDate: '2026-12-07T04:59:59.999Z',
      })
      const late = row(1, '2026-12-06', -25, { transactionDate: '2026-12-07T04:30:00.000Z' })
      expect(linkCandidates([late], installment)).toMatchObject([{ day: '2026-12-06', dayDistance: 31, transactionKey: 1 }])
    })
  })

  it('links only a real, visible nonzero transaction that pays no installment', () => {
    expect(isLinkableRow(row(1, '2026-11-05', -1))).toBe(true)
    expect(isLinkableRow(row(1, '2026-11-05', 1))).toBe(true)
    expect(isLinkableRow(row(1, '2026-11-05', 0))).toBe(false)
    expect(isLinkableRow(row(0, '2026-11-05', -1))).toBe(false)
    expect(isLinkableRow(row(1, '2026-11-05', -1, { settlementAmount: null }))).toBe(false)
  })
})
