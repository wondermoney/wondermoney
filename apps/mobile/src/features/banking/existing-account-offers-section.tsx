import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { ExistingAccountChoice, ExistingAccountOfferDto } from './existing-account-offers-contract'
import type { ExistingAccountOfferFailure } from './use-existing-account-offers'

export type ExistingAccountOfferDeciding = Readonly<{ offerId: number; choice: ExistingAccountChoice }>
export type ExistingAccountOfferFailureState = Readonly<{ offerId: number; failure: ExistingAccountOfferFailure }>

export type ExistingAccountOffersSectionProps = {
  offers: readonly ExistingAccountOfferDto[]
  onDecide: (offerId: number, choice: ExistingAccountChoice) => void
  deciding?: ExistingAccountOfferDeciding | null
  failure?: ExistingAccountOfferFailureState | null
  /** A household viewer, who may not change anything, is offered no choice. */
  readOnly?: boolean
}

/**
 * The accounts a bank link of the person's found already in the household, linked by another
 * member (a joint account), each with the choice the link waits for: use the household's account,
 * or add a separate copy on purpose (web `components/banking/ExistingAccountOffers.tsx`). Names the
 * household's account and who linked it, nothing else of it. Renders nothing with nothing to decide.
 */
export function ExistingAccountOffersSection({ offers, onDecide, deciding, failure, readOnly = false }: ExistingAccountOffersSectionProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  if (offers.length === 0) return null

  return (
    <View accessibilityLiveRegion="polite" style={[styles.notice, { borderColor: palette.border }]} testID="existing-account-offers">
      <Text accessibilityRole="header" variant="metaStrong">{t('banking.existingAccountOffers.title', { count: offers.length })}</Text>
      <Text tone="muted" variant="meta">{t('banking.existingAccountOffers.description')}</Text>
      {offers.map((offer, index) => {
        const member = offer.linkedBy.firstName?.trim() || t('banking.existingAccountOffers.anotherMember')
        const existing = offer.existingAccount.accountName?.trim() || t('banking.existingAccountOffers.unnamedAccount')
        const account = offer.sessionAccountName?.trim() || offer.institutionName
        const busy = deciding?.offerId === offer.offerId
        const offerFailure = failure?.offerId === offer.offerId ? failure.failure : null
        return (
          <View key={offer.offerId} style={[styles.offer, index > 0 && { borderTopWidth: 1, borderTopColor: palette.border }]}>
            <Text variant="meta">
              {offer.ibanEnding
                ? t('banking.existingAccountOffers.offerWithIban', { account, bank: offer.institutionName, ending: offer.ibanEnding, existing, member })
                : t('banking.existingAccountOffers.offer', { account, bank: offer.institutionName, existing, member })}
            </Text>
            {readOnly ? null : (
              <>
            <View style={styles.actions}>
              <Button
                disabled={deciding != null}
                label={t('banking.existingAccountOffers.useExisting')}
                loading={busy && deciding?.choice === 'use_existing'}
                onPress={() => onDecide(offer.offerId, 'use_existing')}
              />
              <Button
                disabled={deciding != null}
                label={t('banking.existingAccountOffers.addSeparate')}
                loading={busy && deciding?.choice === 'add_separate'}
                onPress={() => onDecide(offer.offerId, 'add_separate')}
                variant="secondary"
              />
            </View>
            <Text tone="muted" variant="label">{t('banking.existingAccountOffers.choiceHint')}</Text>
              </>
            )}
            {offerFailure ? (
              <Text accessibilityRole="alert" tone="destructive" variant="meta">
                {t(FAILURE_COPY[offerFailure] ?? 'banking.existingAccountOffers.failed')}
              </Text>
            ) : null}
          </View>
        )
      })}
    </View>
  )
}

const FAILURE_COPY: Partial<Record<ExistingAccountOfferFailure, string>> = {
  'connection-ended': 'banking.existingAccountOffers.connectionEnded',
  unavailable: 'banking.existingAccountOffers.unavailable',
}

const styles = StyleSheet.create({
  notice: { borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[4], gap: themeTokens.spacing[2] },
  offer: { gap: themeTokens.spacing[2], paddingTop: themeTokens.spacing[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
})
