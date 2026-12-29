import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { connectBankHref } from '@/features/banking/connect-bank-entry'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { useTrackNudgeShown } from '@/lib/telemetry/use-track-nudge-shown'

import { type BankKeyWaitingCardModel, formatShortDate } from './home-model'

/**
 * Web's `BankKeyWaitingCard`: the Enable Banking key the person generated waits for activation, and
 * until when. "Continue" opens the bank picker, which shows the setup where it resumes for a
 * waiting key. Home shows it as `home-model`'s `bankKeyWaitingCard` decides; it goes once the key
 * is active or lapses.
 */
export function BankKeyWaitingCard({ model, locale, onNavigate }: {
  model: BankKeyWaitingCardModel
  locale: string
  onNavigate: (href: string) => void
}) {
  const { t } = useTranslation()
  useTrackNudgeShown('waiting_bank_key_card')
  return (
    <Notice
      action={(
        <Button
          label={t('home.bankKeyWaiting.continue')}
          onPress={() => {
            captureAnalyticsEvent('in_app_nudge_interacted', { action: 'clicked', nudge: 'waiting_bank_key_card' })
            onNavigate(connectBankHref('home_card'))
          }}
          size="sm"
          variant="outline"
        />
      )}
      message={model.expiresAt
        ? t('home.bankKeyWaiting.message', { date: formatShortDate(model.expiresAt, locale) })
        : t('home.bankKeyWaiting.messageNoDate')}
      testID="home-bank-key-waiting"
      title={t('home.bankKeyWaiting.title')}
    />
  )
}
