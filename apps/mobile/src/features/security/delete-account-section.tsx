import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { SettingsField, SettingsInput, SettingsNotice, SettingsSection } from '@/features/more/settings-ui'
import { normalizeTotpCode } from '@/lib/auth/mfa-code'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { DeleteAccountFailure } from './use-delete-account'

export type DeleteAccountSectionProps = {
  pending: boolean
  outcome: DeleteAccountFailure | null
  /** Session is too old for account deletion: offer "Sign in again" in place of the delete action. */
  needsSignIn?: boolean
  /** Two-factor is on (or the server asked for a code): show the authenticator code field. */
  askForCode?: boolean
  onDelete: (totpCode?: string) => void | Promise<void>
  onSignInAgain?: () => void
}

/** Settings › Privacy, last (as on web): delete the account, after a deliberate acknowledgement. */
export function DeleteAccountSection({ pending, outcome, needsSignIn: stale = false, askForCode = false, onDelete, onSignInAgain }: DeleteAccountSectionProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [acknowledged, setAcknowledged] = useState(false)
  const [totpCode, setTotpCode] = useState('')
  const canDelete = acknowledged && !pending
  const needsSignIn = stale || outcome === 'session-not-fresh'

  return (
    <SettingsSection title={t('security.deleteHeading')} description={t('security.deleteExplainer')}>
      <View style={styles.facts}>
        <Text tone="muted" variant="meta">{t('security.distinctFromSignOut')}</Text>
        <Text tone="muted" variant="meta">{t('security.distinctFromBank')}</Text>
        <Text variant="metaStrong">{t('security.irreversible')}</Text>
      </View>

      {needsSignIn ? (
        <SettingsNotice
          alert={outcome === 'session-not-fresh'}
          action={onSignInAgain ? (
            <Button label={t('security.signInAgain')} onPress={onSignInAgain} size="sm" variant="outline" />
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

          {askForCode ? (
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
