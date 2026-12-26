import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'

import { AuthLayout } from './auth-form-styles'

/** The server could not be asked about the invite: the invite is kept and can be tried again. */
export function InviteUnavailableScreen({ onBackToSignIn, onRetry }: {
  onBackToSignIn: () => void
  onRetry: () => void
}) {
  const { t } = useTranslation()
  return (
    <AuthLayout
      lead={<Text tone="muted" variant="meta">{t('auth.join.unavailableBody')}</Text>}
      title={t('auth.join.unavailableTitle')}
    >
      <Button block label={t('common.retry')} onPress={onRetry} />
      <Button block label={t('auth.join.backToSignIn')} onPress={onBackToSignIn} variant="ghost" />
    </AuthLayout>
  )
}
