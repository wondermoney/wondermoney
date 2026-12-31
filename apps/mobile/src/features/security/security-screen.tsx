import { useTranslation } from 'react-i18next'

import { SettingsPage } from '@/features/more/settings-ui'
import { usePalette } from '@/theme/use-palette'

import { AppLockSection, type AppLockSectionProps } from './app-lock-section'
import { MfaSecuritySection, type MfaSecuritySectionProps } from './mfa-security-section'
import { PasskeysSection, type PasskeysSectionProps } from './passkeys-section'
import { PasswordChangeSection, type PasswordChangeSectionProps } from './password-change-section'

export type SecurityScreenProps = {
  onBack: () => void
  mfa: Omit<MfaSecuritySectionProps, 'palette'>
  /** Null for an account without a password: the section is left out, as on web. */
  password: Omit<PasswordChangeSectionProps, 'palette'> | null
  appLock: Omit<AppLockSectionProps, 'palette'>
  /** Null on a server without passkeys (or one older than them): the section is left out. */
  passkeys?: PasskeysSectionProps | null
}

/** Settings › Security: how the person signs in. Export and account deletion are in Privacy, as on web. */
export function SecurityScreen({ onBack, mfa, password, appLock, passkeys = null }: SecurityScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()

  return (
    <SettingsPage backLabel={t('self.back')} onBack={onBack} section="security">
      {password ? <PasswordChangeSection {...password} palette={palette} /> : null}

      {passkeys ? <PasskeysSection {...passkeys} first={!password} /> : null}

      <MfaSecuritySection {...mfa} first={!password && !passkeys} palette={palette} />

      <AppLockSection {...appLock} palette={palette} />
    </SettingsPage>
  )
}
