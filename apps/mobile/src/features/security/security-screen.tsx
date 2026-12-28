import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { SettingsField, SettingsInput, SettingsNotice, SettingsPage, SettingsSection } from '@/features/more/settings-ui'
import { normalizeTotpCode } from '@/lib/auth/mfa-code'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { AppLockSection, type AppLockSectionProps } from './app-lock-section'
import { DataExportSection, type DataExportSectionProps } from './data-export-section'
import { MfaSecuritySection, type MfaSecuritySectionProps } from './mfa-security-section'
import { PasskeysSection, type PasskeysSectionProps } from './passkeys-section'
import { PasswordChangeSection, type PasswordChangeSectionProps } from './password-change-section'
import type { DeleteAccountFailure } from './use-delete-account'

export type SecurityScreenProps = {
  pending: boolean
  outcome: DeleteAccountFailure | null
  /** Session is too old for account deletion: offer "Sign in again" in place of the delete action. */
  deleteNeedsSignIn?: boolean
  /** Two-factor is on (or the server asked for a code): show the authenticator code field. */
  deleteAskForCode?: boolean
  onBack: () => void
  onDelete: (totpCode?: string) => void | Promise<void>
  onDeleteSignInAgain?: () => void
  mfa: Omit<MfaSecuritySectionProps, 'palette'>
  /** Null for an account without a password: the section is left out, as on web. */
  password: Omit<PasswordChangeSectionProps, 'palette'> | null
  appLock: Omit<AppLockSectionProps, 'palette'>
  dataExport: DataExportSectionProps
  /** Null on a server without passkeys (or one older than them): the section is left out. */
  passkeys?: PasskeysSectionProps | null
}

export function SecurityScreen({
  pending,
  outcome,
  deleteNeedsSignIn = false,
  deleteAskForCode = false,
  onBack,
  onDelete,
  onDeleteSignInAgain,
  mfa,
  password,
  appLock,
  dataExport,
  passkeys = null,
}: SecurityScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [acknowledged, setAcknowledged] = useState(false)
  const [totpCode, setTotpCode] = useState('')
  const canDelete = acknowledged && !pending
  const needsSignIn = deleteNeedsSignIn || outcome === 'session-not-fresh'

  return (
    <SettingsPage backDisabled={pending} backLabel={t('self.back')} onBack={onBack} section="security">
      {password ? <PasswordChangeSection {...password} palette={palette} /> : null}

      {passkeys ? <PasskeysSection {...passkeys} first={!password} /> : null}

      <MfaSecuritySection {...mfa} first={!password && !passkeys} palette={palette} />

      <AppLockSection {...appLock} palette={palette} />

      <DataExportSection {...dataExport} />

      <SettingsSection title={t('security.deleteHeading')} description={t('security.deleteExplainer')}>
        <View style={styles.facts}>
          <Text tone="muted" variant="meta">{t('security.distinctFromSignOut')}</Text>
          <Text tone="muted" variant="meta">{t('security.distinctFromBank')}</Text>
          <Text variant="metaStrong">{t('security.irreversible')}</Text>
        </View>

        {needsSignIn ? (
          <SettingsNotice
            alert={outcome === 'session-not-fresh'}
            action={onDeleteSignInAgain ? (
              <Button label={t('security.signInAgain')} onPress={onDeleteSignInAgain} size="sm" variant="outline" />
            ) : undefined}
            message={t('security.errors.session-not-fresh')}
            title={t('security.deleteStaleSessionTitle')}
            tone={outcome === 'session-not-fresh' ? 'destructive' : 'default'}
          />
        ) : (
          <>
            <Pressable
              accessibilityLabel={t('security.acknowledge')}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: acknowledged, disabled: pending }}
              disabled={pending}
              hitSlop={4}
              onPress={() => setAcknowledged((value) => !value)}
              style={({ pressed }) => [styles.ackRow, pressed && styles.pressed]}
            >
              <View
                style={[
                  styles.checkbox,
                  { borderColor: acknowledged ? palette.primary : palette.input },
                  acknowledged && { backgroundColor: palette.primary },
                ]}
              >
                {acknowledged ? <Icon color={palette.primaryForeground} name="check" size={14} weight="bold" /> : null}
              </View>
              <Text style={styles.ackLabel} variant="meta">{t('security.acknowledge')}</Text>
            </Pressable>

            {deleteAskForCode ? (
              <SettingsField label={t('security.deleteTotpLabel')}>
                <SettingsInput
                  accessibilityHint={t('security.deleteTotpHint')}
                  accessibilityLabel={t('security.deleteTotpLabel')}
                  autoComplete="one-time-code"
                  editable={!pending}
                  inputMode="numeric"
                  keyboardType="number-pad"
                  maxLength={8}
                  onChangeText={setTotpCode}
                  placeholder="123456"
                  textContentType="oneTimeCode"
                  value={totpCode}
                />
                <Text tone="muted" variant="label">{t('security.deleteTotpHint')}</Text>
              </SettingsField>
            ) : null}

            {outcome ? <SettingsNotice alert message={t(`security.errors.${outcome}`)} tone="destructive" /> : null}

            <Button
              block
              disabled={!canDelete}
              label={pending ? t('security.deleting') : t('security.deleteAction')}
              loading={pending}
              onPress={() => {
                // The code is used once: whatever the answer, the next attempt asks for a fresh one.
                const normalized = normalizeTotpCode(totpCode)
                setTotpCode('')
                void onDelete(normalized.length > 0 ? normalized : undefined)
              }}
              variant="destructive"
            />
          </>
        )}
      </SettingsSection>
    </SettingsPage>
  )
}

const styles = StyleSheet.create({
  facts: { gap: themeTokens.spacing[2] },
  // Web's `Checkbox`: a 16pt box with a 4pt radius, label beside it.
  ackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: themeTokens.spacing[3],
    minHeight: themeTokens.touchTarget.minimum,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderWidth: 1,
    borderRadius: themeTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ackLabel: { flex: 1 },
  pressed: { opacity: 0.72 },
})
