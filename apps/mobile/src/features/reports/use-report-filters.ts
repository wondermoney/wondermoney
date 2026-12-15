import { useCallback, useMemo, useState } from 'react'

import type { MemberFilter } from '@/features/household/member-attribution'
import { useToday } from '@/features/net-worth/use-today'
import { deviceTimeZone } from '@/lib/dates/transaction-date'

import { DEFAULT_REPORT_DATE_PRESET, type ReportDatePreset, reportPresetDateRange } from './report-date-presets'
import type { ReportFilters } from './reports-contract'

export type ReportFilterFields = Readonly<{
  accountKeys: readonly string[]
  categoryKeys: readonly string[]
  merchantKeys: readonly string[]
  currencyKey: string | undefined
  includePending: boolean
  includeTransfers: boolean
  /** One member or Shared; null is everyone. */
  member: MemberFilter
}>

const EMPTY_FIELDS: ReportFilterFields = {
  accountKeys: [], categoryKeys: [], merchantKeys: [], currencyKey: undefined, includePending: false, includeTransfers: false, member: null,
}

/**
 * Mobile-local equivalent of web's URL-persisted useReportFilters — mobile routes
 * aren't a shareable/bookmarkable surface the same way, so filter state lives in the screen
 * instead of the URL.
 */
export function useReportFilters(initialPreset: ReportDatePreset = DEFAULT_REPORT_DATE_PRESET) {
  const [preset, setPreset] = useState<ReportDatePreset>(initialPreset)
  const [fields, setFields] = useState<ReportFilterFields>(EMPTY_FIELDS)
  const { today, refreshToday } = useToday()

  const filters = useMemo<ReportFilters>(() => {
    const range = reportPresetDateRange(preset, today)
    return {
      fromDate: range.from.toISOString(),
      toDate: range.to.toISOString(),
      accountKeys: fields.accountKeys,
      categoryKeys: fields.categoryKeys,
      merchantKeys: fields.merchantKeys,
      currencyKey: fields.currencyKey,
      includePending: fields.includePending,
      includeTransfers: fields.includeTransfers,
      ...(fields.member === null ? {} : { memberKeys: [String(fields.member)] }),
      // The calendar the presets are computed in, so months and bank bookings land on the same days.
      timezone: deviceTimeZone(),
    }
  }, [preset, fields, today])

  const activeFilterCount = useMemo(() => (
    (fields.accountKeys.length > 0 ? 1 : 0)
    + (fields.categoryKeys.length > 0 ? 1 : 0)
    + (fields.merchantKeys.length > 0 ? 1 : 0)
    + (fields.currencyKey ? 1 : 0)
    + (fields.includePending ? 1 : 0)
    + (fields.includeTransfers ? 1 : 0)
    + (fields.member !== null ? 1 : 0)
  ), [fields])

  const selectPreset = useCallback((next: ReportDatePreset) => {
    if (typeof next === 'string') refreshToday()
    setPreset(next)
  }, [refreshToday])
  const setAccountKeys = useCallback((accountKeys: readonly string[]) => setFields((prev) => ({ ...prev, accountKeys })), [])
  const setCategoryKeys = useCallback((categoryKeys: readonly string[]) => setFields((prev) => ({ ...prev, categoryKeys })), [])
  const setMerchantKeys = useCallback((merchantKeys: readonly string[]) => setFields((prev) => ({ ...prev, merchantKeys })), [])
  const setCurrencyKey = useCallback((currencyKey: string | undefined) => setFields((prev) => ({ ...prev, currencyKey })), [])
  const setIncludePending = useCallback((includePending: boolean) => setFields((prev) => ({ ...prev, includePending })), [])
  const setIncludeTransfers = useCallback((includeTransfers: boolean) => setFields((prev) => ({ ...prev, includeTransfers })), [])
  const setMember = useCallback((member: MemberFilter) => setFields((prev) => ({ ...prev, member })), [])
  const resetFields = useCallback(() => setFields(EMPTY_FIELDS), [])

  return {
    preset, filters, fields, activeFilterCount,
    selectPreset, setAccountKeys, setCategoryKeys, setMerchantKeys, setCurrencyKey, setIncludePending, setIncludeTransfers, setMember, resetFields,
    refreshDate: typeof preset === 'string' ? refreshToday : undefined,
  }
}
