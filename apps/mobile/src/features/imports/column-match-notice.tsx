import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { Text } from '@/components/ui/text'
import { useResendVerificationEmail } from '@/features/auth/use-resend-verification-email'
import { themeTokens } from '@/theme/tokens'

import type { AiNotUsedReason } from './ai-not-used-reason'

/** What stands between a file and its matched columns: why AI was not asked, or a new try that got no answer. */
export type ColumnMatchProblem = AiNotUsedReason | 'match_failed'

export type ColumnMatchNoticeProps = Readonly<{
  reason: ColumnMatchProblem
  /** Asks for the match again on the file already uploaded. */
  onRetry: () => void | Promise<void>
  retrying?: boolean
  /** The last try found the email still unverified. */
  stillUnverified?: boolean
}>

/**
 * Says why AI did not match an import's columns. An unverified email can be verified, from a link
 * requested here, and the match tried again; a used-up allowance only comes back the next day; a
 * try that got no answer can be repeated. What
 * the person can do without AI is the screen's to say.
 */
export function ColumnMatchNotice({ reason, ...props }: ColumnMatchNoticeProps) {
  const { t } = useTranslation()
  if (reason === 'ai_allowance_exhausted') {
    return <Notice title={t('columnMatch.allowance.title')} message={t('columnMatch.allowance.body')} testID="column-match-allowance" />
  }
  if (reason === 'match_failed') {
    return (
      <Notice
        action={<Button label={t('columnMatch.verifyEmail.retry')} loading={props.retrying ?? false} onPress={props.onRetry} size="sm" variant="outline" />}
        message={t('columnMatch.failed')}
        testID="column-match-failed"
      />
    )
  }
  return <VerifyEmailNotice {...props} />
}

function VerifyEmailNotice({ onRetry, retrying = false, stillUnverified = false }: Omit<ColumnMatchNoticeProps, 'reason'>) {
  const { t } = useTranslation()
  const resend = useResendVerificationEmail()
  const [hasSent, setHasSent] = useState(false)
  const sent = resend.data?.status === 'sent'
  const alreadySent = hasSent || sent
  const failed = !resend.isPending && !sent && (resend.data !== undefined || resend.isError)
  const sendLabel = resend.isPending
    ? t('columnMatch.verifyEmail.sending')
    : t(alreadySent ? 'columnMatch.verifyEmail.resend' : 'columnMatch.verifyEmail.send')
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
          <Button
            block
            label={sendLabel}
            onPress={() => resend.mutate(undefined, { onSuccess: (result) => { if (result.status === 'sent') setHasSent(true) } })}
            loading={resend.isPending}
            disabled={retrying}
            variant="outline"
          />
        </View>
      )}
    />
  )
}

const styles = StyleSheet.create({
  actions: { alignSelf: 'stretch', gap: themeTokens.spacing[2] },
})
