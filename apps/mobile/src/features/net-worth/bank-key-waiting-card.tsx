import { useTranslation } from 'react-i18next'
import { type LayoutChangeEvent, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { IMPORT_FIRST_ACCOUNT_HREF } from '@/features/accounts/after-account-created'
import { NoAccountOptionList } from '@/features/accounts/no-account-options'
import { connectBankHref } from '@/features/banking/connect-bank-entry'
import { actionIcons } from '@/features/onboarding/first-action'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { useSetupImpression } from '@/lib/telemetry/use-card-viewport'

import { type BankKeyWaitingCardModel, formatShortDate } from './home-model'

/**
 * Web's `BankKeyWaitingCard`: the Enable Banking key the person generated waits for activation, and
 * until when. "Continue" opens the bank picker, which shows the setup where it resumes for a
 * waiting key. Home shows it as `home-model`'s `bankKeyWaitingCard` decides; it goes once the key
 * is active or lapses. On an empty Home it takes the place of the ways to start, so a statement
 * import, which needs no key, stays below it.
 */
export function BankKeyWaitingCard({ importAvailable = false, model, locale, onNavigate, visible, onLayout }: {
  visible: boolean
  onLayout?: (event: LayoutChangeEvent) => void
  /** Home is empty and the server stores files: an import, which needs no key, is offered below. */
  importAvailable?: boolean
  model: BankKeyWaitingCardModel
  locale: string
  onNavigate: (href: string) => void
}) {
  const { t } = useTranslation()
  useSetupImpression('waiting_bank_key_card', model.expiresAt?.getTime() ?? true, visible)
  return (
    <>
      <View onLayout={onLayout}>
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
      </View>
      {importAvailable ? (
        <NoAccountOptionList options={[{
          key: 'import',
          icon: actionIcons.import,
          label: t('home.noAccounts.import'),
          hint: t('home.noAccounts.importHint'),
          onPress: () => {
            captureAnalyticsEvent('in_app_nudge_interacted', { action: 'clicked', choice: 'import', nudge: 'waiting_bank_key_card' })
            onNavigate(IMPORT_FIRST_ACCOUNT_HREF)
          },
        }]} />
      ) : null}
    </>
  )
}
