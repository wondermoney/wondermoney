import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { expressionKeyboard } from '@/components/ui/expression-keyboard'
import { Text } from '@/components/ui/text'
import type { OpeningBalanceResult } from '@/features/accounts/use-opening-balance'
import { amountExpressionResult, formatNumberInput, parseAmountInput } from '@/lib/formatters/decimal-input'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { themeTokens } from '@/theme/tokens'

import { FormNotice, TextField } from './form-field'
import type { TransactionViewModel } from './transactions-view-model'

/** The API's own limit. */
const MAX_OPENING_BALANCE = 999_999_999_999

export type SaveOpeningBalance = (accountId: number, openingBalance: number) => Promise<OpeningBalanceResult>

/**
 * What an account's opening balance row opens on, as web's `OpeningBalanceDetails`: where the
 * figure comes from and, given `onSave`, the field to correct it. What was typed stays when a
 * change is refused. With amounts hidden the field shows only while the person edits it, since it
 * holds the figure.
 */
export function OpeningBalanceDetails({ item, locale, onSave }: { item: TransactionViewModel; locale: string; onSave?: SaveOpeningBalance }) {
  const { t } = useTranslation()
  const currency = item.balanceCurrency
  const [draft, setDraft] = useState(() => item.balance === null ? '' : formatNumberInput(item.balance, locale))
  // The figure the account opens on now: the row's, until the list reads the saved one back.
  const [stored, setStored] = useState(item.balance)
  // A save that got no answer, or whose balances were not rebuilt: any figure may be sent, the old one too.
  const [unsettled, setUnsettled] = useState(false)
  const [result, setResult] = useState<OpeningBalanceResult | null>(null)
  const [saving, setSaving] = useState(false)
  const { hidden: amountsHidden } = usePrivacyMode()
  const [editing, setEditing] = useState(false)
  const fieldShown = !amountsHidden || editing

  const wire = parseAmountInput(draft, locale, currency)
  const value = wire === null || Math.abs(Number(wire)) > MAX_OPENING_BALANCE ? null : Number(wire)
  const expression = amountExpressionResult(draft, locale, currency)
  const invalid = value === null && draft.trim() !== ''

  const save = async () => {
    if (!onSave || value === null || saving) return
    setSaving(true)
    setResult(null)
    try {
      const outcome = await onSave(item.accountId, value)
      if (outcome === 'success') {
        setStored(value)
        setUnsettled(false)
        setEditing(false)
      }
      if (outcome === 'network-ambiguous' || outcome === 'rebuild-failed') setUnsettled(true)
      setResult(outcome)
    } finally {
      setSaving(false)
    }
  }

  return (
    <View style={styles.details}>
      <Text tone="muted" variant="meta">{t(item.bankSynced ? 'openingBalance.bankHint' : 'openingBalance.manualHint')}</Text>
      {onSave ? (
        <>
          {fieldShown ? (
            <TextField
              {...expressionKeyboard}
              editable={!saving}
              hint={expression === null ? null : `= ${formatNumberInput(expression, locale)}`}
              invalid={invalid}
              label={t('recentTransactions.initialBalance')}
              onBlur={() => { if (expression !== null) setDraft(formatNumberInput(expression, locale)) }}
              onChangeText={(text) => { setDraft(text); setResult(null) }}
              value={draft}
            />
          ) : null}
          {invalid ? <FormNotice tone="destructive">{t('transactions.editAmountInvalid')}</FormNotice> : null}
          {result === 'success' ? <FormNotice>{t('openingBalance.saved')}</FormNotice> : null}
          {result === 'rebuild-failed' ? <FormNotice tone="destructive">{t('openingBalance.rebuildFailed')}</FormNotice> : null}
          {result !== null && result !== 'success' && result !== 'rebuild-failed' ? <FormNotice tone="destructive">{t(`accountEdit.failures.${result}`)}</FormNotice> : null}
          <View style={styles.actions}>
            {fieldShown
              ? <Button disabled={saving || value === null || (value === stored && !unsettled)} label={saving ? t('transactions.updating') : t('transactions.saveChanges')} onPress={() => { void save() }} />
              : <Button label={t('transactions.editAmount')} onPress={() => { setEditing(true) }} variant="outline" />}
          </View>
        </>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  details: { gap: themeTokens.spacing[3] },
  actions: { flexDirection: 'row' },
})
