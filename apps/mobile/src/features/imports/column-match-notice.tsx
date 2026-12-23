import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { Text } from '@/components/ui/text'
import { useResendVerificationEmail } from '@/features/auth/use-resend-verification-email'
import { themeTokens } from '@/theme/tokens'

import type { AiNotUsedReason } from './ai-not-used-reason'

export type ColumnMatchNoticeProps = Readonly<{
  reason: AiNotUsedReason
  /** Asks for the match again on the file already uploaded. */
  onRetry: () => void | Promise<void>
  retrying?: boolean
  /** The last try found the email still unverified. */
  stillUnverified?: boolean
}>

/**
 * Says why AI did not match an import's columns. An unverified email can be verified, from a link
 * resent here, and the match tried again; a used-up allowance only comes back the next day. What
 * the person can do without AI is the screen's to say.
 */
export function ColumnMatchNotice({ reason, ...props }: ColumnMatchNoticeProps) {
  const { t } = useTranslation()
  if (reason === 'ai_allowance_exhausted') {
    return <Notice title={t('columnMatch.allowance.title')} message={t('columnMatch.allowance.body')} testID="column-match-allowance" />
  }
  return <VerifyEmailNotice {...props} />
}

function VerifyEmailNotice({ onRetry, retrying = false, stillUnverified = false }: Omit<ColumnMatchNoticeProps, 'reason'>) {
  const { t } = useTranslation()
  const resend = useResendVerificationEmail()
  const sent = resend.data?.status === 'sent'
  const failed = !resend.isPending && !sent && (resend.data !== undefined || resend.isError)
  return (
    <Notice
      title={t('columnMatch.verifyEmail.title')}
      message={t('columnMatch.verifyEmail.body')}
      testID="column-match-verify-email"
      action={(
        <View style={styles.actions}>
          {stillUnverified ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{t('columnMatch.verifyEmail.notYet')}</Text> : null}
          {sent ? <Text accessibilityRole="alert" variant="meta">{t('columnMatch.verifyEmail.sent')}</Text> : null}
          {failed ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{t('columnMatch.verifyEmail.failed')}</Text> : null}
          <Button block label={t('columnMatch.verifyEmail.retry')} onPress={onRetry} loading={retrying} disabled={resend.isPending} />
          <Button block label={t(resend.isPending ? 'columnMatch.verifyEmail.sending' : 'columnMatch.verifyEmail.resend')} onPress={() => resend.mutate()} loading={resend.isPending} disabled={retrying} variant="outline" />
        </View>
      )}
    />
  )
}

const styles = StyleSheet.create({
  actions: { alignSelf: 'stretch', gap: themeTokens.spacing[2] },
})
