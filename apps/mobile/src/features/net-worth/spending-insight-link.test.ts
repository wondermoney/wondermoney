import { createAggregateMetricsEndpoint } from '@/features/account-insights/insights-contract'
import { formatRange } from '@/features/transactions/transactions-date-range'
import { createAggregateTransactionsEndpoint } from '@/features/transactions/transactions-contract'
import { transactionsKey } from '@/features/transactions/query-keys'
import { initialFilters } from '@/features/transactions/transactions-link'
import { inTimeZone } from '@/test/time-zone'

import { spendingInsightHref } from './spending-insight-link'

/** July as the API's insights count it: Lisbon's month, up to (not at) the first instant of August. */
const JULY = { fromDate: '2026-06-30T23:00:00.000Z', toDate: '2026-07-31T23:00:00.000Z', categoryKeys: [4, 9] }

const query = (path: string) => new URLSearchParams(path.split('?')[1])
const followed = () => initialFilters(Object.fromEntries(query(spendingInsightHref(JULY))), false)

describe.each(['Pacific/Honolulu', 'America/St_Johns', 'UTC', 'Europe/Lisbon', 'Pacific/Tongatapu'])('the Home insight link with the phone in %s', (zone) => {
  inTimeZone(zone)

  it('asks for the rows the card counted, on the calendar it counted them in', () => {
    const list = query(createAggregateTransactionsEndpoint(followed()).path)
    expect(list.get('timezone')).toBe('Europe/Lisbon')
    expect(Number(list.get('fromDate'))).toBe(Date.parse(JULY.fromDate))
    // A bank booking of 1 August is not in July, so the range ends before August starts.
    expect(Number(list.get('toDate'))).toBe(Date.parse(JULY.toDate) - 1)
    expect(list.get('categoryKeys')).toBe('4,9')
  })

  it('lists refunds and rows with no status too, which the net figure counts', () => {
    const list = query(createAggregateTransactionsEndpoint(followed()).path)
    expect(list.has('direction')).toBe(false)
    expect(list.has('statuses')).toBe(false)
    expect(list.get('excludeTransfers')).toBe('true')
    expect(list.get('excludeNonSpending')).toBe('true')
  })

  it('shows those days, and counts money in and out over them', () => {
    const { fromDate, timeZone, toDate } = followed()
    expect(formatRange(followed(), 'en-US')).toBe('Jul 1, 2026 – Jul 31, 2026')
    expect(query(createAggregateMetricsEndpoint({ fromDate, timeZone, toDate: toDate! }).path).get('timezone')).toBe('Europe/Lisbon')
  })
})

it('keeps two calendars of the same instants apart in the cache', () => {
  const { timeZone, ...device } = followed()
  expect(timeZone).toBe('Europe/Lisbon')
  expect(transactionsKey(1, { ...device, timeZone })).not.toEqual(transactionsKey(1, device))
})

it('ignores a time zone that does not exist', () => {
  expect(initialFilters({ fromDate: JULY.fromDate, timezone: 'Middle/Earth', toDate: JULY.toDate }, false).timeZone).toBeUndefined()
})
