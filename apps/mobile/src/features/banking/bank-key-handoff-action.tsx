import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'

import type { BankKeyLinkEmailResult } from './bank-key-handoff'
import type { EnableBankingSetupScreenStepId } from './enable-banking-setup-view-model'

/**
 * How the setup's web link reaches the person: by email to their own address, where the server can
 * send it (`onEmail`), else through the share sheet (`onShare`, false when it could not open), which
 * also stands in for an email that did not go.
 */
export type BankKeyHandoff = Readonly<{
  onEmail?: (step: EnableBankingSetupScreenStepId) => Promise<BankKeyLinkEmailResult>
  onShare: (step: EnableBankingSetupScreenStepId) => Promise<boolean>
}>

type Outcome = Readonly<{ step: EnableBankingSetupScreenStepId; result: BankKeyLinkEmailResult | Readonly<{ status: 'share-failed' }> }>

/**
 * The quiet way to carry on in a browser elsewhere, on every step of the bank key setup. The step's
 * own action stays the primary one, and the copy says the phone does it all: nobody is sent to a
 * computer. What came of it is said here, on the step it was asked on, and the setup is left as it was.
 */
export function BankKeyHandoffAction({ handoff, step }: { handoff: BankKeyHandoff; step: EnableBankingSetupScreenStepId }) {
  const { t } = useTranslation()
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [sending, setSending] = useState(false)
  // Set before the button is drawn as busy, so a quick second tap is not a second email.
  const underWay = useRef(false)

  const run = async (act: () => Promise<void>) => {
    if (underWay.current) return
    underWay.current = true
    setSending(true)
    try {
      await act()
    } finally {
      underWay.current = false
      setSending(false)
    }
  }
  const { onEmail, onShare } = handoff
  const email = (send: NonNullable<BankKeyHandoff['onEmail']>) => run(async () => {
    setOutcome(null)
    const emailed = await send(step)
    setOutcome({ step, result: emailed })
    // The failures are alerts, which the screen reader says itself.
    if (emailed.status === 'sent') AccessibilityInfo.announceForAccessibility(t('banking.keySetup.computer.sent', { email: emailed.emailAddress }))
  })
  const share = () => run(async () => {
    if (!(await onShare(step))) setOutcome({ step, result: { status: 'share-failed' } })
    // After an email that did not go, what is said about it stays, with the way to share.
    else if (!onEmail) setOutcome(null)
  })

  const result = outcome?.step === step ? outcome.result : null
  const failed = result && result.status !== 'sent' ? result.status : null
  return (
    <View style={styles.group}>
      <Button
        icon={onEmail ? 'mail' : 'laptop'}
        label={t(onEmail ? 'banking.keySetup.computer.emailAction' : 'banking.keySetup.computer.action')}
        loading={sending}
        onPress={onEmail ? () => email(onEmail) : share}
        testID="enable-banking-finish-on-computer"
        variant="ghost"
      />
      <Text tone="muted" variant="meta">{t(onEmail ? 'banking.keySetup.computer.emailHint' : 'banking.keySetup.computer.hint')}</Text>
      {result?.status === 'sent' ? (
        <Text variant="meta">{t('banking.keySetup.computer.sent', { email: result.emailAddress })}</Text>
      ) : null}
      {failed ? <Text accessibilityRole="alert" tone="destructive" variant="label">{t(FAILURE_COPY[failed])}</Text> : null}
      {failed && onEmail ? (
        <Button disabled={sending} icon="share" label={t('banking.keySetup.computer.shareInstead')} onPress={share} variant="ghost" />
      ) : null}
    </View>
  )
}

const FAILURE_COPY = {
  failed: 'banking.keySetup.computer.emailFailed',
  'rate-limited': 'banking.keySetup.computer.emailRateLimited',
  'share-failed': 'banking.keySetup.computer.failed',
} as const

const styles = StyleSheet.create({
  group: { gap: themeTokens.spacing[2] },
})
