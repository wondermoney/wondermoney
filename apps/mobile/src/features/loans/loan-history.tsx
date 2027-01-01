import { useQuery } from '@tanstack/react-query'
import { currencyDecimals } from '@wondermoney/shared/budget-recurrence'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { Button } from '@/components/ui/button'
import { DateField, formatIsoDate } from '@/components/ui/date-field'
import { FormGroup, FormSelectRow, FormTextRow } from '@/components/ui/form-row'
import { Notice } from '@/components/ui/notice'
import { useRefusal } from '@/components/ui/scroll-into-view'
import { Text } from '@/components/ui/text'
import { ApiError } from '@/lib/api/errors'
import { useGuardedQuery } from '@/lib/api/use-guarded-query'
import { deviceCalendarKey, onDeviceCalendar } from '@/lib/dates/transaction-date'
import { parseExactNumberInput, parseNumberInput } from '@/lib/formatters/decimal-input'
import { percentToBasisPoints } from '@/lib/formatters/interest-rate'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { useChangedSinceOpening, useDiscardOnClose, useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'

import { adjustmentTypes, loanAdjustmentWriteSchema, loanHistoryEndpoints, loanRateWriteSchema, type LoanAdjustmentWrite } from './loan-history-contract'
import { formatDate } from './loans-screen'
import { loanHistoryKey } from './query-keys'
import { classifyHistoryWriteFailure, type HistoryWrite, type HistoryWriteFailure } from './use-loan-metadata-mutation'

type Panel = 'schedule' | 'adjustments' | 'rates'
type Props = {
  loanId: number
  currency: string
  editable: boolean
  pending: boolean
  refreshRequired: boolean
  /** Something was typed in the form that adds a change. */
  onDirtyChange: (dirty: boolean) => void
  onRefresh: () => Promise<void>
  onWrite: (change: HistoryWrite) => Promise<void>
}

function useHistory(loanId: number, panel: Panel | null) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('LoanHistory requires an authenticated runtime')
  const endpoints = loanHistoryEndpoints(loanId)
  const options = (key: Panel) => ({
    queryKey: deviceCalendarKey([...loanHistoryKey(runtime.epochId, loanId), key]),
    enabled: panel === key,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const schedule = useGuardedQuery(useQuery({
    ...options('schedule'), queryFn: () => runtime.apiClient.read(onDeviceCalendar(endpoints.schedule)),
  }))
  const adjustments = useGuardedQuery(useQuery({
    ...options('adjustments'), queryFn: () => runtime.apiClient.read(endpoints.adjustments),
  }))
  const rates = useGuardedQuery(useQuery({
    ...options('rates'), queryFn: () => runtime.apiClient.read(endpoints.rates),
  }))
  return { schedule, adjustments, rates }
}

export function LoanHistory({ loanId, currency, editable, pending, refreshRequired, onDirtyChange, onRefresh, onWrite }: Props) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const formatMoney = useFormatMoney()
  const money = (value: number) => formatMoney(value, { currency, locale })
  const [panel, setPanel] = useState<Panel | null>(null)
  const [adding, setAdding] = useState(false)
  const [all, setAll] = useState(false)
  /** A change was refused because the loan is closed: just now, or before another list was opened. */
  const [foundClosed, setFoundClosed] = useState<'now' | 'before' | null>(null)
  const queries = useHistory(loanId, panel)
  const query = panel ? queries[panel] : null
  const schedule = queries.schedule.data?.schedule
  const adjustments = queries.adjustments.data?.adjustments
  const rates = queries.rates.data?.ratePeriods
  const titles = {
    schedule: t('loanTools.schedule.title'),
    adjustments: t('loanTools.adjustment.history'),
    rates: t('loanTools.rates.title'),
  }
  const loadError = panel === 'adjustments' ? t('loanTools.adjustment.loadError') : panel === 'rates' ? t('loanTools.rates.loadError') : t('loanTools.schedule.unavailable')
  const noTerms = panel === 'schedule' && query?.error instanceof ApiError && query.error.status === 422
  const retry = async () => {
    const result = await query?.refetch()
    if (refreshRequired && result?.isSuccess) {
      setAdding(false)
      await onRefresh()
    }
  }

  return (
    <View style={styles.group}>
      {(['adjustments', 'schedule', 'rates'] as const).map((key) => (
        <View key={key} style={styles.group}>
          <Button
            disabled={pending || refreshRequired || (adding && query?.data !== undefined)}
            label={titles[key]}
            onPress={() => { setAdding(false); setFoundClosed((found) => found && 'before'); setPanel(panel === key ? null : key); setAll(false) }}
            variant={panel === key ? 'secondary' : 'outline'}
          />
          {panel !== key ? null : query?.isLoading ? (
            <Text accessibilityRole="progressbar" tone="muted">{t('loanDetail.loading')}</Text>
          ) : noTerms ? (
            <Notice message={t('loanTools.schedule.missingInputs')} />
          ) : (query?.isError && query.data === undefined) || refreshRequired ? (
            <Notice
              action={<Button label={t(refreshRequired ? 'loanEdit.refreshAuthoritative' : 'common.retry')} loading={query?.isFetching} onPress={retry} size="sm" />}
              message={refreshRequired ? t('loanEdit.refreshRequired') : loadError}
            />
          ) : (
            <>
              {query?.isRefreshFailure ? (
                <Notice action={<Button label={t('common.retry')} loading={query.isFetching} onPress={retry} size="sm" />} message={loadError} />
              ) : null}
              {key === 'schedule' && schedule ? (
                <>
                  <Text>{t('loanTools.schedule.totalPaid')} {money(schedule.totalPaid)}</Text>
                  <Text>{t('loanTools.schedule.totalInterest')} {money(schedule.totalInterest)}</Text>
                  {schedule.rows.length === 0 ? <Text tone="muted">{t('loanTools.schedule.empty')}</Text> : null}
                  {schedule.rows.slice(0, all ? undefined : 12).map((row) => (
                    <View key={row.number}>
                      <Text>{formatDate(row.date, locale)} · {money(row.payment)} · {row.paid ? t('loanTools.schedule.paid') : t('loanTools.schedule.scheduled')}</Text>
                      <Text tone="muted" variant="meta">{t('loanTools.schedule.principal')} {money(row.principal)} · {t('loanTools.schedule.interest')} {money(row.interest)}</Text>
                      <Text tone="muted" variant="meta">{t('loanTools.schedule.balance')} {money(row.endingBalance)}</Text>
                    </View>
                  ))}
                  {schedule.rows.length > 12 ? (
                    <Button
                      label={all ? t('loanTools.schedule.showLess') : t('loanTools.schedule.showAll', { count: schedule.rows.length })}
                      onPress={() => setAll(!all)}
                      variant="secondary"
                    />
                  ) : null}
                </>
              ) : null}
              {key === 'adjustments' && adjustments ? (
                <>
                  {adjustments.length === 0 ? <Text tone="muted">{t('loanTools.adjustment.empty')}</Text> : null}
                  {adjustments.map((row) => (
                    <View key={row.loanAdjustmentKey}>
                      <Text>{formatDate(row.effectiveDate, locale)} · {t(`loanTools.adjustment.types.${row.type}`)} · {money(row.amount)}</Text>
                      {row.reason ? <Text tone="muted" variant="meta">{row.reason}</Text> : null}
                    </View>
                  ))}
                </>
              ) : null}
              {key === 'rates' && rates ? (
                <>
                  {rates.length === 0 ? <Text tone="muted">{t('loanTools.rates.empty')}</Text> : null}
                  {rates.map((row) => (
                    <Text key={row.loanRatePeriodKey}>{formatDate(row.effectiveDate, locale)} · {formatNumber(row.annualInterestRateBps / 10_000, locale, { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 })}</Text>
                  ))}
                </>
              ) : null}
              {foundClosed && !editable ? <Notice scrollIntoView={foundClosed === 'now'} message={t('loanTools.closed')} tone="destructive" /> : null}
              {key !== 'schedule' && (editable || adding) && query?.data ? adding ? (
                <ChangeForm
                  currency={currency}
                  pending={pending}
                  rate={key === 'rates'}
                  onClose={() => setAdding(false)}
                  // Read again, the screen offers to reopen the loan.
                  onClosed={() => { setAdding(false); setFoundClosed('now'); void onRefresh() }}
                  onDirtyChange={onDirtyChange}
                  onWrite={onWrite}
                />
              ) : (
                <Button
                  disabled={pending || query.isFetching || query.isError}
                  label={key === 'rates' ? t('loanTools.rates.add') : t('loanTools.adjustment.add')}
                  onPress={() => setAdding(true)}
                  variant="secondary"
                />
              ) : null}
            </>
          )}
        </View>
      ))}
    </View>
  )
}

function ChangeForm({ currency, pending, rate, onClose, onClosed, onDirtyChange, onWrite }: Pick<Props, 'currency' | 'pending' | 'onDirtyChange' | 'onWrite'> & { rate: boolean; onClose: () => void; onClosed: () => void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const [type, setType] = useState<LoanAdjustmentWrite['type']>('BALANCE_CORRECTION')
  const [effectiveDate, setDate] = useState<string | null>(() => rate ? null : formatIsoDate(new Date()))
  const [draft, setDraft] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError, turn] = useRefusal<Exclude<HistoryWriteFailure, 'closed'>>()
  const changed = useChangedSinceOpening([type, effectiveDate, draft, reason])
  useReportDirty(changed, onDirtyChange)
  const cancel = useDiscardOnClose({ dirty: changed, busy: pending, onClose })
  // A rate is rounded to basis points, as in the loan's own form.
  const amount = rate ? parseNumberInput(draft, locale) : parseExactNumberInput(draft, locale, currencyDecimals(currency))
  const valid = amount !== null && (rate ? amount >= 0 && amount <= 100 : type === 'BALANCE_CORRECTION' ? amount >= 0 : amount > 0)
  const inputError = rate ? t('loanTools.rates.maxRate') : type === 'BALANCE_CORRECTION' ? t('loanTools.adjustment.invalidAmount') : t('loanTools.adjustment.amountPositive')
  const save = async () => {
    if (!valid || !effectiveDate || pending) return
    setError(null)
    try {
      await onWrite(rate
        ? { kind: 'rate', value: loanRateWriteSchema.parse({ effectiveDate, annualInterestRateBps: percentToBasisPoints(amount) }) }
        : { kind: 'adjustment', value: loanAdjustmentWriteSchema.parse({ type, amount, effectiveDate, ...(reason.trim() ? { reason: reason.trim() } : {}) }) })
      onClose()
    } catch (failure) {
      const refusal = classifyHistoryWriteFailure(rate ? 'rate' : 'adjustment', failure)
      if (refusal === 'closed') onClosed()
      else setError(refusal)
    }
  }
  const errorMessage = error === 'rate-exists' ? t('loanTools.rates.dateTaken')
    : error === 'below-zero' ? t('loanTools.adjustment.belowZero')
      : error ? t(`loanEdit.failures.${error}`) : null
  return (
    <View style={styles.group}>
      <FormGroup>
        {!rate ? (
          <FormSelectRow<LoanAdjustmentWrite['type']>
            disabled={pending}
            hint={t(`loanTools.adjustment.typeHelp.${type}`)}
            label={t('loanTools.adjustment.type')}
            onChange={setType}
            placeholder={t('loanCreate.choose')}
            options={adjustmentTypes.map((value) => ({ value, label: t(`loanTools.adjustment.types.${value}`) }))}
            value={type}
          />
        ) : null}
        <DateField appearance="row" disabled={pending} label={rate ? t('loanTools.rates.effectiveDate') : t('loanTools.adjustment.date')} onChange={setDate} value={effectiveDate} />
        <FormTextRow
          editable={!pending}
          error={draft && !valid ? inputError : null}
          keyboardType="decimal-pad"
          label={rate ? t('loanTools.rates.apr') : type === 'BALANCE_CORRECTION' ? t('loanTools.adjustment.balanceAmount') : t('loanTools.adjustment.amount')}
          onChangeText={setDraft}
          placeholder={rate ? '%' : currency}
          value={draft}
        />
        {!rate ? <FormTextRow editable={!pending} label={t('loanTools.adjustment.reason')} maxLength={1000} onChangeText={setReason} value={reason} /> : null}
      </FormGroup>
      {errorMessage ? <Notice key={turn} scrollIntoView message={errorMessage} tone="destructive" /> : null}
      <Button disabled={!valid || !effectiveDate || pending} label={rate ? t('loanTools.rates.save') : t('loanTools.adjustment.save')} loading={pending} onPress={save} />
      <Button disabled={pending} label={t('common.cancel')} onPress={() => void cancel()} variant="secondary" />
    </View>
  )
}

const styles = StyleSheet.create({ group: { gap: themeTokens.spacing[3] } })
