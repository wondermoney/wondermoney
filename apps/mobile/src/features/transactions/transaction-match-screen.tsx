import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { paddedPageColumn } from '@/components/ui/content-column'
import { FormBar } from '@/components/ui/form-bar'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Modal } from '@/components/ui/modal'
import { FullScreenSafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { ApiError, keepsLastRead } from '@/lib/api/errors'
import { formatTransactionMoney } from '@/lib/formatters/money-display'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { TextField } from './form-field'
import { dateAfterMatch } from './own-date'
import type { MatchAnswer, MatchTransactionDto } from './transaction-match-contract'
import { classifyMatchFailure, enteredSide, matchTransactionTitle } from './transaction-match-view-model'
import { transactionTitle } from './transaction-title'
import { formatShortDate } from './transactions-date-range'
import type { TransactionViewModel } from './transactions-view-model'
import { useAnswerMatch, useMatchCandidates } from './use-transaction-match'

/** How long typing rests before the search is sent. */
export const CANDIDATE_SEARCH_DELAY_MS = 300

export type TransactionMatchScreenProps = Readonly<{
  /** The entered transaction, which stays (`bankMatchable`). Its suggestion, when it has one, is what it is compared with. */
  transaction: TransactionViewModel
  locale: string
  onClose: () => void
}>

/**
 * An entry beside the bank's transaction, full screen: the same payment, or two. With no suggestion
 * on the row the person first chooses the bank's transaction. A match keeps the entry with the
 * bank's amount and cannot be undone, so the two are always shown before the answer.
 */
export function TransactionMatchScreen({ transaction, locale, onClose }: TransactionMatchScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const { hidden: amountsHidden } = usePrivacyMode()
  const answer = useAnswerMatch()
  // Kept from when the screen opened: a refresh behind it must not swap the pair being compared.
  const [suggestion] = useState(transaction.matchSuggestion ?? null)
  const [chosen, setChosen] = useState<MatchTransactionDto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const bank = suggestion ?? chosen
  const pending = answer.isPending

  const submit = async (choice: MatchAnswer) => {
    if (!bank || pending) return
    setError(null)
    try {
      await answer.mutateAsync({ answer: choice, bankTransactionId: bank.transactionKey, transactionId: transaction.id })
      onClose()
    } catch (caught) {
      const links = caught instanceof ApiError ? caught.matchLinks : undefined
      setError(links
        ? t('transactions.match.errors.linked', { links: links.map((link) => t(`transactions.match.links.${link}`)).join(', ') })
        : t(`transactions.match.errors.${classifyMatchFailure(caught)}`))
    }
  }

  return (
    <Modal animationType="slide" onRequestClose={() => { if (!pending) onClose() }} presentationStyle="fullScreen" visible>
      <FullScreenSafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
        <FormBar
          closeDisabled={pending}
          closeLabel={t('transactions.match.close')}
          onClose={onClose}
          testID="transaction-match"
          title={t(bank ? 'transactions.match.title' : 'transactions.match.chooseTitle')}
        />
        <FormScrollView contentContainerStyle={styles.content}>
          {bank ? (
            <>
              <Text tone="muted" variant="meta">{t('transactions.match.description')}</Text>
              <View style={[styles.group, { borderColor: palette.border }]}>
                <Side first label={t('transactions.match.entered')} locale={locale} title={transactionTitle(transaction, t)} transaction={enteredSide(transaction)} />
                <Side first={false} label={t(bank.pending ? 'transactions.match.bankPending' : 'transactions.match.bank')} locale={locale} title={matchTransactionTitle(bank)} transaction={bank} />
              </View>
              <Text variant="meta">
                {t('transactions.match.keeps', {
                  amount: matchMoney(bank, locale, amountsHidden),
                  date: matchDate({ transactionDate: dateAfterMatch(transaction, bank) }, locale),
                })}
              </Text>
              <Text tone="muted" variant="meta">{t('transactions.match.noUndo')}</Text>
              {error ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{error}</Text> : null}
              {/* Written out side by side, not a ✓ in the bar: one of the two can't be undone. */}
              <Button
                disabled={pending}
                label={t('transactions.match.match')}
                loading={pending && answer.variables?.answer === 'match'}
                onPress={() => void submit('match')}
              />
              <Button
                disabled={pending}
                label={t(suggestion ? 'transactions.match.keepBoth' : 'transactions.match.back')}
                onPress={() => {
                  if (suggestion) void submit('keep-both')
                  else { setError(null); setChosen(null) }
                }}
                loading={pending && answer.variables?.answer === 'keep-both'}
                variant="outline"
              />
            </>
          ) : (
            <CandidatePicker locale={locale} onChoose={setChosen} transactionId={transaction.id} />
          )}
        </FormScrollView>
      </FullScreenSafeAreaView>
    </Modal>
  )
}

function CandidatePicker({ transactionId, locale, onChoose }: Readonly<{ transactionId: number; locale: string; onChoose: (transaction: MatchTransactionDto) => void }>) {
  const { t } = useTranslation()
  const palette = usePalette()
  const { hidden: amountsHidden } = usePrivacyMode()
  const [search, setSearch] = useState('')
  const [settled, setSettled] = useState('')
  useEffect(() => {
    const next = search.trim()
    if (next === settled) return undefined
    const timer = setTimeout(() => setSettled(next), CANDIDATE_SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [search, settled])
  const candidates = useMatchCandidates(transactionId, settled, true)
  const list = (keepsLastRead(candidates.error) && candidates.data?.candidates) || []
  const loadError = candidates.isError ? (
    <View accessibilityRole="alert" style={styles.inline}>
      <Text tone="muted" variant="meta">{t('transactions.match.loadError')}</Text>
      <Button label={t('common.retry')} onPress={() => void candidates.refetch()} size="sm" variant="outline" />
    </View>
  ) : null

  return (
    <View style={styles.section}>
      <Text tone="muted" variant="meta">{t('transactions.match.chooseDescription')}</Text>
      <TextField
        autoCapitalize="none"
        autoCorrect={false}
        label={t('transactions.match.searchLabel')}
        onChangeText={setSearch}
        placeholder={t('transactions.match.searchPlaceholder')}
        returnKeyType="search"
        value={search}
      />
      {candidates.isLoading ? (
        <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('loading')}</Text>
      ) : list.length === 0 ? loadError ?? (
        <Text tone="muted" variant="meta">{settled ? t('transactions.match.emptySearch', { search: settled }) : t('transactions.match.empty')}</Text>
      ) : (
        <View style={[styles.group, { borderColor: palette.border }]}>
          {list.map((candidate, index) => {
            const name = matchTransactionTitle(candidate) ?? t('transactions.unnamed')
            const where = [matchDate(candidate, locale), candidate.pending ? t('transactions.match.pending') : null].filter(Boolean).join(' · ')
            const currency = candidate.settlementCurrencyKey?.code ?? null
            return (
              <Pressable
                accessibilityLabel={[name, matchMoney(candidate, locale, amountsHidden), where].join(', ')}
                accessibilityRole="button"
                key={candidate.transactionKey}
                onPress={() => onChoose(candidate)}
                style={({ pressed }) => [styles.line, index > 0 && { borderTopWidth: 1, borderTopColor: palette.border }, pressed && { backgroundColor: palette.muted }]}
              >
                <View style={styles.flex}>
                  <Text numberOfLines={1} variant="metaStrong">{name}</Text>
                  <Text numberOfLines={1} tone="muted" variant="label">{where}</Text>
                </View>
                <Amount currency={currency} locale={locale} size="amount" value={candidate.settlementAmount} />
              </Pressable>
            )
          })}
        </View>
      )}
      {list.length > 0 && loadError}
    </View>
  )
}

function Side({ label, title, transaction, first, locale }: Readonly<{ label: string; title: string | null; transaction: MatchTransactionDto; first: boolean; locale: string }>) {
  const { t } = useTranslation()
  const palette = usePalette()
  const description = transaction.description?.trim()
  return (
    <View style={[styles.line, !first && { borderTopWidth: 1, borderTopColor: palette.border }]} testID={first ? 'match-entered' : 'match-bank'}>
      <View style={styles.flex}>
        <Text tone="muted" variant="label">{label}</Text>
        <Text variant="metaStrong">{title ?? t('transactions.unnamed')}</Text>
        {description && description !== title ? <Text tone="muted" variant="label">{description}</Text> : null}
        <Text tone="muted" variant="label">{matchDate(transaction, locale)}</Text>
      </View>
      <Amount currency={transaction.settlementCurrencyKey?.code ?? null} locale={locale} size="amount" value={transaction.settlementAmount} />
    </View>
  )
}

const matchMoney = ({ settlementAmount, settlementCurrencyKey }: MatchTransactionDto, locale: string, hidden: boolean) => (
  settlementAmount === null ? '—' : formatTransactionMoney(settlementAmount, locale, settlementCurrencyKey?.code ?? null, hidden)
)
const matchDate = ({ transactionDate }: Pick<MatchTransactionDto, 'transactionDate'>, locale: string) => (transactionDate ? formatShortDate(transactionDate, locale) : '—')

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1, gap: 2 },
  content: { padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8], gap: themeTokens.spacing[4], ...paddedPageColumn },
  section: { gap: themeTokens.spacing[3] },
  group: { borderWidth: 1, borderRadius: themeTokens.radius.lg, overflow: 'hidden' },
  line: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingHorizontal: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[3] },
  inline: { gap: themeTokens.spacing[2], alignItems: 'flex-start' },
})
