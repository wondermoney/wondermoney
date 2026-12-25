import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormTextRow } from '@/components/ui/form-row'
import { useDebouncedValue } from '@/features/markets/use-debounced-value'
import { formatNumberInput, toWireDecimalInput } from '@/lib/formatters/decimal-input'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'

import { useRedemptionEstimate } from './use-redemption-estimate'

/** Pauses in typing the principal shorter than this ask for no estimate. */
const PRINCIPAL_SETTLES_MS = 300

type RedemptionAmountOptions = Readonly<{
  assetSymbol: string
  /** Whether the form is recording the redemption of a savings certificate. */
  enabled: boolean
  locale: string
  portfolioId: number | null
  /** The principal as a dot decimal; anything else has no estimate. */
  principal: string
  /**
   * The redemption being edited, as saved: its amount (none when it was never given) stands until
   * the person changes the principal or the amount.
   */
  recorded?: Readonly<{ amount: number | null; principal: number }>
  /** ISO 8601; null when the form holds no date. */
  transactionDate: string | null
  transactionId?: number
}>

/**
 * A redemption's amount received: the app's estimate, asked for again whenever the principal, the
 * date or the série changes, until the person types an amount of their own.
 */
export function useRedemptionAmount({ assetSymbol, enabled, locale, portfolioId, principal, recorded, transactionDate, transactionId }: RedemptionAmountOptions) {
  const [typed, setTyped] = useState<string | null>(null)
  if (!enabled && typed !== null) setTyped(null)

  const settledPrincipal = useDebouncedValue(principal, PRINCIPAL_SETTLES_MS)
  const canEstimate = enabled && portfolioId !== null && transactionDate !== null && Number(principal) > 0
  const isSettled = settledPrincipal === principal
  const query = useRedemptionEstimate(canEstimate && isSettled
    ? { assetSymbol, portfolioId, quantity: principal, transactionDate, ...(transactionId === undefined ? {} : { transactionId }) }
    : null)
  const isPending = canEstimate && (!isSettled || query.isFetching)
  const estimate = canEstimate && !isPending ? query.estimate : null

  const isAsRecorded = recorded !== undefined && Number(principal) === recorded.principal
  const filled = isAsRecorded ? recorded.amount : estimate
  const isUnsupported = enabled && query.isUnsupported
  const text = isUnsupported ? '' : typed ?? (filled === null ? '' : formatNumberInput(filled, locale))
  const amount = toWireDecimalInput(text, locale)

  return {
    /** The amount as a dot decimal; '' when none is given. */
    amount,
    estimate,
    isFilling: isPending && typed === null && !isAsRecorded,
    isInvalid: amount !== '' && !(Number(amount) > 0),
    isPending,
    isUnsupported,
    setText: setTyped,
    text,
  }
}

/**
 * The line under a principal that is more than the portfolio holds. Only said, not
 * blocked: the API decides, and the holdings here can be older than a purchase made elsewhere.
 */
export function useOverRedeemedMessage({ held, locale, principal }: { /** Undefined when not known. */ held: number | undefined; locale: string; principal: string }): string | null {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  return held !== undefined && Number(principal) > held ? t('portfolioRedemption.moreThanHeld', { amount: formatMoney(held, { locale, currency: 'EUR' }) }) : null
}

/** What a savings certificate's redemption paid, beside the app's estimate of it. */
export function RedemptionAmountRow({ editable, locale, redemption }: { editable: boolean; locale: string; redemption: ReturnType<typeof useRedemptionAmount> }) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  const { estimate, isInvalid, isPending, isUnsupported, setText, text } = redemption
  const estimateText = estimate === null ? null : formatNumberInput(estimate, locale)
  const hint = isUnsupported ? t('portfolioRedemption.unsupported')
    : isPending ? t('portfolioRedemption.estimating')
      : estimate === null ? t('portfolioRedemption.noEstimate')
        : t('portfolioRedemption.estimate', { amount: formatMoney(estimate, { locale, currency: 'EUR' }) })
  return (
    <View>
      <FormTextRow editable={editable && !isUnsupported} error={isInvalid ? t('portfolioRedemption.amountError') : null} hint={hint} keyboardType="decimal-pad" label={t('portfolioRedemption.amountReceived')} maxLength={20} onChangeText={setText} placeholder="0" value={text} />
      {editable && estimateText !== null && text !== estimateText ? (
        <View style={styles.useEstimate}>
          <Button label={t('portfolioRedemption.useEstimate')} onPress={() => setText(estimateText)} size="sm" variant="outline" />
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  useEstimate: { alignItems: 'flex-start', paddingHorizontal: themeTokens.spacing[4], paddingBottom: themeTokens.spacing[3] },
})
