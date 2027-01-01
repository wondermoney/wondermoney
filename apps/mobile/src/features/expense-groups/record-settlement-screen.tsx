import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { paddedPageColumn } from '@/components/ui/content-column'
import { DateField, formatIsoDate } from '@/components/ui/date-field'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormSelectRow, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Icon } from '@/components/ui/icon'
import { Modal } from '@/components/ui/modal'
import { FullScreenSafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import type { AccountCurrencyDto } from '@/features/accounts/offline-account-contract'
import { formatShortDate } from '@/features/transactions/transactions-date-range'
import { amountToUnits, formatUnitsForInput, unitsToDecimal, unitsToNumber } from '@/features/transactions/transactions-split-view-model'
import { TextField } from '@/features/transactions/form-field'
import { mayHaveBeenSaved } from '@/lib/api/errors'
import { maybeSaved, useSaveCheck } from '@/lib/api/use-save-check'
import { formatTransactionMoney } from '@/lib/formatters/money-display'
import { useChangedSinceOpening, useChangedSinceSent, useDiscardOnClose } from '@/lib/navigation/discard-guard'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { type ExpenseGroupDto, SETTLEMENT_NOTES_MAX, settlementDateSchema, type SettlementSuggestionDto } from './expense-groups-contract'
import { canLinkSettlement, classifyGroupFailure, groupCurrencyOptions, readSettlementAmount } from './expense-groups-view-model'
import { useRecordSettlement, useSavedInGroups, useSettlementSuggestions } from './use-expense-groups'

/** How long typing rests before a transaction search is sent. */
export const SETTLEMENT_SEARCH_DELAY_MS = 300

export type SettlementPrefill = Readonly<{ fromMemberKey: number; toMemberKey: number; amount: number; currencyCode: string }>

export type RecordSettlementScreenProps = Readonly<{
  group: ExpenseGroupDto
  locale: string
  /** A suggested payment to start from. */
  prefill?: SettlementPrefill | null
  /** The API's currency list. */
  currencies?: readonly AccountCurrencyDto[]
  /** The currencies the group has balances in, offered first after the one in use and the group's own. */
  balanceCurrencies?: readonly string[]
  onClose: () => void
}>

/**
 * "Record settlement": someone paid someone back. From, to, amount, the day and a note; between
 * someone of the household and someone outside it, optionally the transaction that moved the
 * money, which then stops counting as income or spending.
 */
export function RecordSettlementScreen({ group, locale, prefill = null, currencies = [], balanceCurrencies = [], onClose }: RecordSettlementScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const { hidden: amountsHidden } = usePrivacyMode()
  const record = useRecordSettlement()
  const saved = useSavedInGroups()
  const saveCheck = useSaveCheck()
  const [fromId, setFromId] = useState<number | null>(prefill?.fromMemberKey ?? null)
  const [toId, setToId] = useState<number | null>(prefill?.toMemberKey ?? null)
  const [amount, setAmount] = useState(prefill ? formatUnitsForInput(amountToUnits(prefill.amount), locale) : '')
  const [currencyCode, setCurrencyCode] = useState(prefill?.currencyCode ?? group.currencyCode)
  const [settledOn, setSettledOn] = useState<string | null>(() => formatIsoDate(new Date()))
  const [notes, setNotes] = useState('')
  const [linked, setLinked] = useState<SettlementSuggestionDto | null>(null)
  const [search, setSearch] = useState('')
  const [settledSearch, setSettledSearch] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const next = search.trim()
    if (next === settledSearch) return undefined
    const timer = setTimeout(() => setSettledSearch(next), SETTLEMENT_SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [search, settledSearch])

  const fields = [fromId, toId, amount, currencyCode, settledOn, notes, linked?.transactionKey ?? null]
  const changed = useChangedSinceOpening(fields)
  const unsent = useChangedSinceSent(fields, maybeSaved(saveCheck))
  const close = useDiscardOnClose({ dirty: changed && unsent, busy: record.isPending, onClose })

  const members = useMemo(() => [...group.members].sort((a, b) => a.position - b.position), [group.members])
  const linkable = canLinkSettlement(members, fromId, toId)
  const suggestions = useSettlementSuggestions(group.expenseGroupKey, { fromMemberId: fromId, toMemberId: toId, currencyCode, search: settledSearch }, linkable)
  const capUnits = linked ? amountToUnits(linked.remainingAmount) : null
  const read = useMemo(() => readSettlementAmount(amount, locale, currencyCode, capUnits), [amount, capUnits, currencyCode, locale])
  const samePerson = fromId !== null && fromId === toId
  const hasPayer = members.some((member) => member.expenseGroupMemberKey === fromId)
  const hasRecipient = members.some((member) => member.expenseGroupMemberKey === toId)
  const validDate = settlementDateSchema.safeParse(settledOn).success
  const canSave = hasPayer && hasRecipient && !samePerson && read.units !== null && read.error === null && validDate && !record.isPending
  const currencyOptions = groupCurrencyOptions([currencyCode, group.currencyCode, ...balanceCurrencies], currencies, locale)

  const money = (value: number, code: string | null = currencyCode) => formatTransactionMoney(value, locale, code, amountsHidden)
  const personOptions = members.map((member) => ({ value: member.expenseGroupMemberKey, label: member.isYou ? t('expenseGroups.youNamed', { name: member.name }) : member.name }))

  // Changing who pays whom or the currency changes which transactions fit.
  const choosePeople = (change: () => void) => { setError(null); setLinked(null); change() }

  const chooseLinked = (suggestion: SettlementSuggestionDto) => {
    setError(null)
    if (linked?.transactionKey === suggestion.transactionKey) { setLinked(null); return }
    setLinked(suggestion)
    const remaining = amountToUnits(suggestion.remainingAmount)
    if (amount.trim() === '' || (read.units !== null && read.units > remaining)) {
      setAmount(formatUnitsForInput(remaining, locale))
    }
  }

  const save = async () => {
    if (!canSave || fromId === null || toId === null || read.units === null || settledOn === null) return
    setError(null)
    const groupId = group.expenseGroupKey
    const settlement = {
      fromMemberId: fromId,
      toMemberId: toId,
      amount: unitsToDecimal(read.units),
      settledOn,
      currencyCode,
      notes,
      transactionId: linkable && linked ? linked.transactionKey : null,
    }
    try {
      await saveCheck.watch(() => record.mutateAsync({ groupId, settlement }), () => saved.settlement(groupId, settlement))
      onClose()
    } catch (caught) {
      if (!mayHaveBeenSaved(caught)) setError(t(`expenseGroups.errors.${classifyGroupFailure(caught)}`))
    }
  }

  const amountError = read.error === 'over' && capUnits !== null
    ? t('expenseGroups.settlement.amountErrors.over', { amount: money(unitsToNumber(capUnits)) })
    : read.error ? t(`expenseGroups.settlement.amountErrors.${read.error}`) : null
  const list = suggestions.data?.suggestions ?? []

  return (
    <Modal animationType="slide" onRequestClose={() => void close()} presentationStyle="fullScreen" visible>
      <FullScreenSafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
        <FormBar
          closeDisabled={record.isPending}
          closeLabel={t('expenseGroups.settlement.close')}
          onClose={() => void close()}
          onSave={() => void save()}
          saveDisabled={!canSave}
          saveLabel={t('expenseGroups.settlement.save')}
          saving={record.isPending}
          saveCheck={saveCheck}
          testID="record-settlement"
          title={t('expenseGroups.settlement.title')}
        />
        <FormScrollView contentContainerStyle={styles.content}>
          <Text tone="muted" variant="meta">{group.name}</Text>
          <FormGroup>
            <FormSelectRow
              disabled={record.isPending}
              label={t('expenseGroups.settlement.from')}
              onChange={(value) => choosePeople(() => setFromId(value))}
              options={personOptions}
              placeholder={t('expenseGroups.settlement.choose')}
              value={fromId}
            />
            <FormSelectRow
              disabled={record.isPending}
              error={samePerson ? t('expenseGroups.settlement.samePerson') : null}
              label={t('expenseGroups.settlement.to')}
              onChange={(value) => choosePeople(() => setToId(value))}
              options={personOptions}
              placeholder={t('expenseGroups.settlement.choose')}
              value={toId}
            />
            <FormTextRow
              accessibilityLabel={t('expenseGroups.settlement.amountIn', { currency: currencyCode })}
              editable={!record.isPending}
              error={amountError}
              keyboardType="decimal-pad"
              label={t('expenseGroups.settlement.amount')}
              onChangeText={(value) => { setError(null); setAmount(value) }}
              placeholder="0"
              value={amount}
            />
            {currencyOptions.length > 1 ? (
              <FormSelectRow
                disabled={record.isPending}
                label={t('expenseGroups.settlement.currency')}
                onChange={(value) => choosePeople(() => setCurrencyCode(value))}
                options={currencyOptions}
                placeholder={t('expenseGroups.settlement.choose')}
                searchable
                value={currencyCode}
              />
            ) : null}
            <DateField
              appearance="row"
              disabled={record.isPending}
              error={settledOn !== null && !validDate ? t('expenseGroups.settlement.invalidDate') : undefined}
              label={t('expenseGroups.settlement.date')}
              onChange={setSettledOn}
              value={settledOn}
            />
            <FormTextRow
              editable={!record.isPending}
              label={t('expenseGroups.settlement.notes')}
              maxLength={SETTLEMENT_NOTES_MAX}
              multiline
              onChangeText={setNotes}
              placeholder={t('expenseGroups.settlement.notesPlaceholder')}
              value={notes}
            />
          </FormGroup>
          {currencyOptions.length === 1 ? <Text tone="muted" variant="label">{t('expenseGroups.settlement.currencyHint', { currency: currencyCode })}</Text> : null}

          {linkable ? (
            <View style={styles.section} testID="record-settlement-link">
              <Text accessibilityRole="header" variant="metaStrong">{t('expenseGroups.settlement.linkTitle')}</Text>
              <Text tone="muted" variant="meta">{t('expenseGroups.settlement.linkHint')}</Text>
              <TextField
                autoCapitalize="none"
                autoCorrect={false}
                editable={!record.isPending}
                label={t('expenseGroups.settlement.searchLabel')}
                onChangeText={setSearch}
                placeholder={t('expenseGroups.settlement.searchPlaceholder')}
                returnKeyType="search"
                value={search}
              />
              {suggestions.isLoading || suggestions.isPlaceholderData ? (
                <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('expenseGroups.settlement.loading')}</Text>
              ) : suggestions.isError && list.length === 0 ? (
                <View accessibilityRole="alert" style={styles.inline}>
                  <Text tone="muted" variant="meta">{t('expenseGroups.settlement.loadError')}</Text>
                  <Button label={t('common.retry')} onPress={() => void suggestions.refetch()} size="sm" variant="outline" />
                </View>
              ) : list.length === 0 ? (
                <Text tone="muted" variant="meta">{t('expenseGroups.settlement.empty')}</Text>
              ) : (
                <View accessibilityRole="radiogroup" style={[styles.group, { borderColor: palette.border }]}>
                  {list.map((suggestion, index) => {
                    const checked = linked?.transactionKey === suggestion.transactionKey
                    const name = suggestion.merchantName?.trim() || suggestion.description?.trim() || t('transactions.unnamed')
                    const where = [suggestion.transactionDate ? formatShortDate(suggestion.transactionDate, locale) : null, suggestion.accountName].filter(Boolean).join(' · ')
                    const left = t('expenseGroups.settlement.left', { amount: money(suggestion.remainingAmount, suggestion.currencyCode) })
                    return (
                      <Pressable
                        accessibilityLabel={[name, suggestion.settlementAmount === null ? null : money(suggestion.settlementAmount, suggestion.currencyCode), where, left].filter(Boolean).join(', ')}
                        accessibilityRole="radio"
                        accessibilityState={{ checked, disabled: record.isPending }}
                        disabled={record.isPending}
                        key={suggestion.transactionKey}
                        onPress={() => chooseLinked(suggestion)}
                        style={({ pressed }) => [styles.line, index > 0 && { borderTopWidth: 1, borderTopColor: palette.border }, (pressed || checked) && { backgroundColor: palette.muted }]}
                      >
                        <View style={styles.flex}>
                          <Text numberOfLines={1} variant="metaStrong">{name}</Text>
                          {where ? <Text numberOfLines={1} tone="muted" variant="label">{where}</Text> : null}
                          <Text tone="muted" variant="label">{left}</Text>
                        </View>
                        <Amount currency={suggestion.currencyCode} locale={locale} size="amount" value={suggestion.settlementAmount} />
                        {checked ? <Icon color={palette.primary} name="check" size={16} /> : null}
                      </Pressable>
                    )
                  })}
                </View>
              )}
              {linked ? (
                <View style={styles.inline}>
                  <Text tone="muted" variant="label">{linked.merchantName?.trim() || linked.description?.trim() || t('transactions.unnamed')}</Text>
                  <Button disabled={record.isPending} label={t('expenseGroups.settlement.unlink')} onPress={() => setLinked(null)} size="sm" variant="outline" />
                </View>
              ) : null}
            </View>
          ) : null}

          {error ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{error}</Text> : null}
        </FormScrollView>
      </FullScreenSafeAreaView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1, gap: 2 },
  content: { padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8], gap: themeTokens.spacing[4], ...paddedPageColumn },
  section: { gap: themeTokens.spacing[3] },
  group: { borderWidth: 1, borderRadius: themeTokens.radius.lg, overflow: 'hidden' },
  line: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingHorizontal: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[3] },
  inline: { gap: themeTokens.spacing[2], alignItems: 'flex-start' },
})
