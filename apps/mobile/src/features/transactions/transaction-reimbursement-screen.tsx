import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, Pressable, StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { paddedPageColumn } from '@/components/ui/content-column'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Icon } from '@/components/ui/icon'
import { Modal } from '@/components/ui/modal'
import { FullScreenSafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { mayHaveBeenSaved } from '@/lib/api/errors'
import { formatTransactionMoney } from '@/lib/formatters/money-display'
import { useChangedSinceSent, useDiscardOnClose } from '@/lib/navigation/discard-guard'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { TextField } from './form-field'
import type { LinkedTransactionDto, ReimbursementLinkDto, ReimbursementSuggestionDto } from './reimbursements-contract'
import {
  classifyReimbursementFailure,
  defaultLinkAmountUnits,
  isReducedReimbursementLink,
  linkedSide,
  linkedTitle,
  readLinkAmount,
  reimbursementLinkAmount,
  unlinkDescriptionKey,
} from './reimbursements-view-model'
import { transactionTitle } from './transaction-title'
import { formatShortDate } from './transactions-date-range'
import { amountToUnits, formatUnitsForInput, unitsToDecimal, unitsToNumber } from './transactions-split-view-model'
import type { TransactionViewModel } from './transactions-view-model'
import {
  useLinkReimbursement,
  useReimbursementSuggestions,
  useTransactionReimbursements,
  useUnlinkReimbursement,
} from './use-transaction-reimbursements'

/** How long typing rests before the search is sent. */
export const SUGGESTION_SEARCH_DELAY_MS = 300

export type TransactionReimbursementScreenProps = Readonly<{
  /** The reimbursement: money in, not a transfer (`canMarkAsReimbursement`). */
  transaction: TransactionViewModel
  locale: string
  onClose: () => void
}>

/**
 * "Mark as reimbursement", full screen, opened from an incoming transaction's detail: the expenses
 * it could pay back (by merchant or amount, or by a search), the amount to link, and the links it
 * already has, each with Unlink. Linking takes that amount off the expense's category spending and
 * off income; balances do not change. In this version only an expense in the same settlement
 * currency can be linked, which the screen says before anyone tries.
 */
export function TransactionReimbursementScreen({ transaction, locale, onClose }: TransactionReimbursementScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const { hidden: amountsHidden } = usePrivacyMode()
  const links = useTransactionReimbursements(transaction.id)
  const [search, setSearch] = useState('')
  const [settledSearch, setSettledSearch] = useState('')
  useEffect(() => {
    const next = search.trim()
    if (next === settledSearch) return undefined
    const timer = setTimeout(() => setSettledSearch(next), SUGGESTION_SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [search, settledSearch])
  const link = useLinkReimbursement()
  const unlink = useUnlinkReimbursement()
  const [chosenKey, setChosenKey] = useState<number | null>(null)
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string | null>(null)

  const linksReady = links.isSuccess && !links.isFetching
  const currency = links.data?.currencyCode ?? transaction.settlementCurrency
  const existing: readonly ReimbursementLinkDto[] = linksReady ? links.data.links : []
  const hasExpiredLink = existing.some((item) => item.expired)
  const hasReducedLink = existing.some(isReducedReimbursementLink)
  const remaining = links.data?.remainingAmount ?? 0
  const net = links.data?.netAmount ?? remaining
  const fullyLinked = linksReady && amountToUnits(remaining) === 0n
  const suggestions = useReimbursementSuggestions(transaction.id, settledSearch, linksReady && !fullyLinked)
  const list = suggestions.data?.suggestions ?? []
  const chosen = list.find((suggestion) => suggestion.transactionKey === chosenKey)
  const suggestionsReady = suggestions.isSuccess && !suggestions.isFetching && search.trim() === settledSearch
  const capUnits = chosen ? defaultLinkAmountUnits(remaining, chosen.remainingAmount) : 0n
  const read = useMemo(() => readLinkAmount(amount, capUnits, locale, currency), [amount, capUnits, currency, locale])

  const pending = link.isPending || unlink.isPending
  // A search alone is nothing to lose; the chosen expense and its amount are.
  const unsent = useChangedSinceSent([chosenKey, amount], mayHaveBeenSaved(link.error))
  const close = useDiscardOnClose({ dirty: chosenKey !== null && unsent, busy: pending, onClose })
  const canSave = linksReady && suggestionsReady && chosen !== undefined && read.units !== null && read.error === null && !pending && !fullyLinked

  const money = (value: number) => formatTransactionMoney(value, locale, currency, amountsHidden)
  const failureMessage = (caught: unknown) => t(`transactions.reimbursement.errors.${classifyReimbursementFailure(caught)}`)

  const choose = (suggestion: ReimbursementSuggestionDto) => {
    setError(null)
    if (chosenKey === suggestion.transactionKey) {
      setChosenKey(null)
      setAmount('')
      return
    }
    setChosenKey(suggestion.transactionKey)
    setAmount(formatUnitsForInput(defaultLinkAmountUnits(remaining, suggestion.remainingAmount), locale))
  }

  const save = async () => {
    if (!canSave || !chosen || read.units === null) return
    setError(null)
    try {
      await link.mutateAsync({ transactionId: transaction.id, expenseTransactionId: chosen.transactionKey, amount: unitsToDecimal(read.units) })
      onClose()
    } catch (caught) {
      setError(failureMessage(caught))
    }
  }

  const confirmUnlink = (item: ReimbursementLinkDto) => {
    const other = linkedSide(item, transaction.id)
    const name = linkedTitle(other) ?? t('transactions.unnamed')
    Alert.alert(
      t('transactions.reimbursement.unlinkTitle'),
      t(unlinkDescriptionKey(item), { amount: formatTransactionMoney(reimbursementLinkAmount(item), locale, item.currencyCode, amountsHidden), name }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('transactions.reimbursement.unlink'),
          style: 'destructive',
          onPress: () => {
            setError(null)
            unlink.mutateAsync({ transactionId: transaction.id, transactionReimbursementKey: item.transactionReimbursementKey })
              .catch((caught: unknown) => setError(failureMessage(caught)))
          },
        },
      ],
    )
  }

  const amountError = read.error === 'over'
    ? t('transactions.reimbursement.amountErrors.over', { amount: money(unitsToNumber(capUnits)) })
    : read.error ? t(`transactions.reimbursement.amountErrors.${read.error}`) : null

  return (
    <Modal animationType="slide" onRequestClose={() => void close()} presentationStyle="fullScreen" visible>
      <FullScreenSafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
        <FormBar
          closeDisabled={pending}
          closeLabel={t('transactions.reimbursement.close')}
          onClose={() => void close()}
          onSave={() => void save()}
          saveDisabled={!canSave}
          saveLabel={t('transactions.reimbursement.save')}
          saving={link.isPending}
          testID="transaction-reimbursement"
          title={t('transactions.reimbursement.title')}
        />
        <FormScrollView contentContainerStyle={styles.content}>
          <View style={styles.summary}>
            <Text numberOfLines={2} variant="bodyStrong">{transactionTitle(transaction, t) ?? t('transactions.unnamed')}</Text>
            <View style={styles.figureRow}>
              <Text tone="muted" variant="meta">{t('transactions.reimbursement.amountIn')}</Text>
              <Amount currency={currency} locale={locale} size="amountLarge" value={transaction.settlementAmount} />
            </View>
            {linksReady ? (
              <>
                <View style={styles.figureRow} testID="transaction-reimbursement-remaining">
                  <Text tone="muted" variant="meta">{t('transactions.reimbursement.left')}</Text>
                  <Amount currency={currency} locale={locale} size="amount" value={remaining} />
                </View>
                {net !== remaining ? (
                  <View style={styles.figureRow}>
                    <Text tone="muted" variant="meta">{t('transactions.reimbursement.stillIncome')}</Text>
                    <Amount currency={currency} locale={locale} size="amount" value={net} />
                  </View>
                ) : null}
              </>
            ) : null}
            {currency ? <Text tone="muted" variant="label">{t('transactions.reimbursement.currencyHint', { currency })}</Text> : null}
          </View>

          {existing.length > 0 ? (
            <View style={styles.section}>
              <Text accessibilityRole="header" variant="metaStrong">{t(hasExpiredLink || hasReducedLink ? 'transactions.reimbursement.links' : 'transactions.reimbursement.reimburses')}</Text>
              <View style={[styles.group, { borderColor: palette.border }]}>
                {existing.map((item, index) => (
                  <LinkLine
                    first={index === 0}
                    item={item}
                    key={item.transactionReimbursementKey}
                    locale={locale}
                    onUnlink={() => confirmUnlink(item)}
                    other={linkedSide(item, transaction.id)}
                    pending={pending}
                  />
                ))}
              </View>
              {hasExpiredLink ? <Text tone="muted" variant="label">{t('transactions.reimbursement.expiredHint')}</Text> : null}
              {hasReducedLink ? <Text tone="muted" variant="label">{t('transactions.reimbursement.reducedHint')}</Text> : null}
            </View>
          ) : null}

          {!linksReady ? (
            links.isError && !links.isFetching ? (
              <View accessibilityRole="alert" style={styles.inline}>
                <Text tone="muted" variant="meta">{t('transactions.reimbursement.linkLoadError')}</Text>
                <Button label={t('common.retry')} onPress={() => void links.refetch()} size="sm" variant="outline" />
              </View>
            ) : (
              <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('loading')}</Text>
            )
          ) : fullyLinked ? (
            hasExpiredLink || hasReducedLink ? null : <Text tone="muted" variant="meta">{t('transactions.reimbursement.fullyLinked')}</Text>
          ) : (
            <View style={styles.section}>
              <TextField
                autoCapitalize="none"
                autoCorrect={false}
                editable={!pending}
                label={t('transactions.reimbursement.searchLabel')}
                onChangeText={setSearch}
                placeholder={t('transactions.reimbursement.searchPlaceholder')}
                returnKeyType="search"
                value={search}
              />
              <Text accessibilityRole="header" variant="metaStrong">
                {settledSearch ? t('transactions.reimbursement.results') : t('transactions.reimbursement.suggested')}
              </Text>
              {suggestions.isLoading ? (
                <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('transactions.reimbursement.loading')}</Text>
              ) : suggestions.isError && list.length === 0 ? (
                <View accessibilityRole="alert" style={styles.inline}>
                  <Text tone="muted" variant="meta">{t('transactions.reimbursement.loadError')}</Text>
                  <Button label={t('common.retry')} onPress={() => void suggestions.refetch()} size="sm" variant="outline" />
                </View>
              ) : list.length === 0 ? (
                <Text tone="muted" variant="meta">
                  {settledSearch
                    ? t('transactions.reimbursement.emptySearch', { search: settledSearch })
                    : t('transactions.reimbursement.empty')}
                </Text>
              ) : (
                <View accessibilityRole="radiogroup" style={[styles.group, { borderColor: palette.border }]}>
                  {list.map((suggestion, index) => (
                    <SuggestionLine
                      checked={chosen?.transactionKey === suggestion.transactionKey}
                      disabled={pending || !suggestionsReady}
                      first={index === 0}
                      key={suggestion.transactionKey}
                      locale={locale}
                      onPress={() => choose(suggestion)}
                      suggestion={suggestion}
                    />
                  ))}
                </View>
              )}

              {chosen ? (
                <FormGroup>
                  <FormTextRow
                    accessibilityLabel={t('transactions.reimbursement.amountLabel')}
                    editable={!pending}
                    error={amountError}
                    hint={t('transactions.reimbursement.amountHint', { amount: money(unitsToNumber(capUnits)) })}
                    keyboardType="decimal-pad"
                    label={t('transactions.reimbursement.amount')}
                    onChangeText={(value) => { setError(null); setAmount(value) }}
                    placeholder="0"
                    value={amount}
                  />
                </FormGroup>
              ) : list.length > 0 ? (
                <Text tone="muted" variant="meta">{t('transactions.reimbursement.chooseFirst')}</Text>
              ) : null}
            </View>
          )}

          {error ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{error}</Text> : null}
        </FormScrollView>
      </FullScreenSafeAreaView>
    </Modal>
  )
}

/** "Card purchase · Jul 18 · Daily account": the other side's when and where. */
function describeWhere(transaction: LinkedTransactionDto, locale: string): string {
  return [transaction.transactionDate ? formatShortDate(transaction.transactionDate, locale) : null, transaction.accountName]
    .filter(Boolean)
    .join(' · ')
}

function SuggestionLine({ suggestion, checked, disabled, first, locale, onPress }: Readonly<{
  suggestion: ReimbursementSuggestionDto
  checked: boolean
  disabled: boolean
  first: boolean
  locale: string
  onPress: () => void
}>) {
  const { t } = useTranslation()
  const palette = usePalette()
  const { hidden: amountsHidden } = usePrivacyMode()
  const name = linkedTitle(suggestion) ?? t('transactions.unnamed')
  const where = describeWhere(suggestion, locale)
  const total = suggestion.settlementAmount === null ? null : Math.abs(suggestion.settlementAmount)
  const partly = total !== null && amountToUnits(suggestion.remainingAmount) < amountToUnits(total)
  const format = (value: number) => formatTransactionMoney(value, locale, suggestion.currencyCode, amountsHidden)
  const remainingText = format(suggestion.remainingAmount)
  return (
    <Pressable
      accessibilityLabel={[
        name,
        suggestion.settlementAmount === null ? null : format(suggestion.settlementAmount),
        where,
        suggestion.reason === 'merchant' ? t('transactions.reimbursement.sameMerchant') : null,
        partly ? t('transactions.reimbursement.notYetReimbursed', { amount: remainingText }) : null,
      ].filter(Boolean).join(', ')}
      accessibilityRole="radio"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.line,
        !first && { borderTopWidth: 1, borderTopColor: palette.border },
        (pressed || checked) && { backgroundColor: palette.muted },
      ]}
    >
      <View style={styles.flex}>
        <View style={styles.titleRow}>
          <Text numberOfLines={1} style={styles.shrink} variant="metaStrong">{name}</Text>
          {suggestion.reason === 'merchant' ? <Badge label={t('transactions.reimbursement.sameMerchant')} tone="outline" /> : null}
        </View>
        {where ? <Text numberOfLines={1} tone="muted" variant="label">{where}</Text> : null}
        {partly ? <Text tone="muted" variant="label">{t('transactions.reimbursement.notYetReimbursed', { amount: remainingText })}</Text> : null}
      </View>
      <Amount currency={suggestion.currencyCode} locale={locale} size="amount" value={suggestion.settlementAmount} />
      {checked ? <Icon color={palette.primary} name="check" size={16} /> : null}
    </Pressable>
  )
}

function LinkLine({ item, other, first, locale, pending, onUnlink }: Readonly<{
  item: ReimbursementLinkDto
  other: LinkedTransactionDto
  first: boolean
  locale: string
  pending: boolean
  onUnlink: () => void
}>) {
  const { t } = useTranslation()
  const palette = usePalette()
  const name = linkedTitle(other) ?? t('transactions.unnamed')
  const status = item.expired ? t('transactions.reimbursement.expiredLink') : isReducedReimbursementLink(item) ? t('transactions.reimbursement.reducedLink') : null
  const where = [describeWhere(other, locale), status].filter(Boolean).join(' · ')
  return (
    <View style={[styles.line, !first && { borderTopWidth: 1, borderTopColor: palette.border }]} testID={`reimbursement-link-${item.transactionReimbursementKey}`}>
      <View style={styles.flex}>
        <Text numberOfLines={1} variant="metaStrong">{name}</Text>
        {where ? <Text numberOfLines={1} tone="muted" variant="label">{where}</Text> : null}
      </View>
      <Amount currency={item.currencyCode} locale={locale} size="amount" value={reimbursementLinkAmount(item)} />
      <Button
        accessibilityLabel={t('transactions.reimbursement.unlinkNamed', { name })}
        disabled={pending}
        label={t('transactions.reimbursement.unlink')}
        onPress={onUnlink}
        size="sm"
        variant="ghost"
      />
    </View>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1, gap: 2 },
  shrink: { flexShrink: 1 },
  content: { padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8], gap: themeTokens.spacing[6], ...paddedPageColumn },
  summary: { gap: themeTokens.spacing[2] },
  figureRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  section: { gap: themeTokens.spacing[3] },
  group: { borderWidth: 1, borderRadius: themeTokens.radius.lg, overflow: 'hidden' },
  line: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingHorizontal: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[3] },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  inline: { gap: themeTokens.spacing[2], alignItems: 'flex-start' },
})
