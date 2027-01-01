import { useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { BackControl } from '@/components/ui/back-control'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { mapOnboardingState } from '@/features/onboarding/onboarding-view-model'
import { classifyCompleteOnboardingFailure, useCompleteOnboarding } from '@/features/onboarding/use-complete-onboarding'
import { useOnboardingBootstrap } from '@/features/onboarding/use-onboarding-bootstrap'
import { useDiscardOnClose } from '@/lib/navigation/discard-guard'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { themeTokens } from '@/theme/tokens'

type Props = {
  /** Leaves the setup. */
  onBack: () => void
  /** Back one step, where there is one before this: Back then does this, and leaving is "Finish later". */
  onPrevious?: () => void
  disabled?: boolean
  onboardingVersion?: number | null
  /** Something typed here would go: "Finish later" in first run asks before it ends the journey. */
  dirty?: boolean
  /** The journey is over and Home opens next. */
  onFinished?: () => void
}

/** During first run only, leaving the provider setup can also take the person straight to Home. */
export function BankSetupNavigation({ onBack, onPrevious, disabled, onboardingVersion, dirty = false, onFinished }: Props) {
  const { t } = useTranslation()
  if (onboardingVersion == null) {
    if (!onPrevious) return <BackControl disabled={disabled} fallback="/more/banking" label={t('banking.connect.back')} onPress={onBack} />
    return (
      <View style={styles.row}>
        <BackControl disabled={disabled} destination={t('banking.keySetup.previous')} fallback="/more/banking" onPress={onPrevious} />
        <Button disabled={disabled} label={t('onboarding.firstAction.later')} onPress={onBack} variant="ghost" />
      </View>
    )
  }
  return <FirstRunNavigation dirty={dirty} disabled={disabled} onBack={onPrevious ?? onBack} onFinished={onFinished} version={onboardingVersion} />
}

function FirstRunNavigation({ onBack, disabled, version, dirty = false, onFinished }: Omit<Props, 'onPrevious' | 'onboardingVersion'> & { version: number }) {
  const { t } = useTranslation()
  const router = useRouter()
  const bootstrap = useOnboardingBootstrap()
  const completion = useCompleteOnboarding()
  const failure = completion.error && classifyCompleteOnboardingFailure(completion.error)
  const journey = bootstrap.data && mapOnboardingState(bootstrap.data.onboarding)
  const canFinish = journey?.required && !journey.completed && journey.version === version && journey.skipActionAvailable

  const complete = async () => {
    if (!canFinish || disabled || completion.isPending) return
    captureAnalyticsEvent('onboarding_step_skipped', { step: 'account' })
    try {
      await completion.mutateAsync({ version })
      onFinished?.()
      // Do not touch the pending credential. Home uses it to resume the same certificate.
      router.replace('/')
    } catch {
      // Leave setup in place. The error appears below and auth failures belong to the gate.
    }
  }
  const finish = useDiscardOnClose({ dirty, onClose: () => void complete() })

  return (
    <View>
      <View style={styles.row}>
        <BackControl disabled={disabled || completion.isPending} fallback="/onboarding" label={t('auth.intro.back')} onPress={onBack} />
        {canFinish ? <Button disabled={disabled} label={t('onboarding.firstAction.later')} loading={completion.isPending} onPress={() => void finish()} variant="ghost" /> : null}
      </View>
      {failure && failure !== 'access' && failure !== 'cancelled' ? (
        <Text accessibilityRole="alert" tone="destructive" variant="meta">{t(`onboarding.completeFailure.${failure}`)}</Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: themeTokens.spacing[2] },
})
