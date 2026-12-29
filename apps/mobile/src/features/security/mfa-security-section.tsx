import * as Clipboard from 'expo-clipboard'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormGroup, FormTextRow } from '@/components/ui/form-row'
import { Text } from '@/components/ui/text'
import { SettingsSection } from '@/features/more/settings-ui'

import { SelfAction, type Palette } from '@/features/self/self-screen-parts'
import type { MfaPasswordRefusal } from '@/lib/auth/app-auth'
import { isValidTotpCode, normalizeTotpCode } from '@/lib/auth/mfa-code'
import { themeTokens } from '@/theme/tokens'

export type MfaSecuritySectionStatus = 'loading' | 'error' | 'off' | 'enrolling' | 'on'

/** Why the account password was not accepted, or the request with it failed. */
export type MfaPasswordFailure = MfaPasswordRefusal['status']

/**
 * Why two-factor can't be turned on or off here, shown in place of the button:
 * `no-password` can set one from the sign-in screen; on a server that takes no passwords
 * (`no-password-sso`) nobody can; the shared demo account is read-only.
 */
export type MfaBlocked = 'no-password' | 'no-password-sso' | 'demo'

export type MfaSecuritySectionProps = Readonly<{
  status: MfaSecuritySectionStatus
  blocked: MfaBlocked | null
  /**
   * The unverified factor's setup secret and the one-time backup codes `twoFactor.enable`
   * returned; present only while `status === 'enrolling'`. Neither is stored or logged.
   */
  enrollment: { secret: string; uri: string; backupCodes: readonly string[] } | null
  enrollBusy: boolean
  enrollFailure: MfaPasswordFailure | null
  confirmBusy: boolean
  confirmFailure: 'invalid-code' | 'rate-limited' | 'unavailable' | null
  unenrollBusy: boolean
  unenrollFailure: MfaPasswordFailure | null
  onRetryStatus: () => void
  /** The password is the server's price for turning two-factor on, and off. */
  onTurnOn: (password: string) => void | Promise<void>
  onCancelTurnOn: () => void
  onConfirm: (code: string) => void | Promise<void>
  onCancelEnrollment: () => void
  onTurnOff: (password: string) => void | Promise<void>
  onCancelTurnOff: () => void
  palette: Palette
  /** Nothing is above it: no space there. */
  first?: boolean
}>

export function MfaSecuritySection({
  status,
  blocked,
  enrollment,
  enrollBusy,
  enrollFailure,
  confirmBusy,
  confirmFailure,
  unenrollBusy,
  unenrollFailure,
  onRetryStatus,
  onTurnOn,
  onCancelTurnOn,
  onConfirm,
  onCancelEnrollment,
  onTurnOff,
  onCancelTurnOff,
  palette,
  first = false,
}: MfaSecuritySectionProps) {
  const { t } = useTranslation()
  const [code, setCode] = useState('')
  const [validationFailed, setValidationFailed] = useState(false)
  const submitCode = () => {
    if (confirmBusy) return
    const normalized = normalizeTotpCode(code)
    if (!isValidTotpCode(normalized)) {
      setValidationFailed(true)
      return
    }
    setValidationFailed(false)
    void onConfirm(normalized)
  }

  return (
    <SettingsSection first={first} title={t('security.mfa.heading')} description={t('security.mfa.helper')}>

      {status === 'loading' ? (
        <Text accessibilityRole="progressbar" accessibilityLabel={t('security.mfa.loading')} variant="meta" tone="muted">
          {t('security.mfa.loading')}
        </Text>
      ) : null}

      {status === 'error' ? (
        <View style={styles.row}>
          <Text accessibilityRole="alert" variant="meta" tone="destructive">
            {t('security.mfa.statusUnavailable')}
          </Text>
          <SelfAction label={t('security.mfa.retry')} onPress={onRetryStatus} palette={palette} />
        </View>
      ) : null}

      {status === 'off' ? (
        <PasswordStep
          key="off"
          action={t('security.mfa.turnOn')}
          blocked={blocked}
          busy={enrollBusy}
          busyLabel={t('security.mfa.turningOn')}
          failure={enrollFailure}
          onCancel={onCancelTurnOn}
          onSubmit={(password) => {
            // A code typed in an earlier setup is not this one's.
            setCode('')
            setValidationFailed(false)
            return onTurnOn(password)
          }}
          state={t('security.mfa.offLabel')}
          submitLabel={t('auth.signInSteps.continue')}
        />
      ) : null}

      {status === 'enrolling' && enrollment ? (
        <View style={styles.row}>
          <Text accessibilityRole="header" variant="metaStrong">
            {t('security.mfa.setupHeading')}
          </Text>
          <Text variant="meta" tone="muted">
            {t('security.mfa.setupHelper')}
          </Text>
          <View style={[styles.secretBox, { borderColor: palette.border, backgroundColor: palette.muted }]}>
            <Text variant="label" tone="muted">
              {t('security.mfa.secretLabel')}
            </Text>
            <Text selectable variant="amount">
              {enrollment.secret}
            </Text>
          </View>

          {/* Web's setup step: the backup codes under the key, before the code is confirmed. */}
          {enrollment.backupCodes.length > 0 ? (
            <BackupCodes codes={enrollment.backupCodes} palette={palette} />
          ) : null}

          <View style={styles.wide}>
            <FormGroup>
              <FormTextRow
                key="code"
                autoComplete="one-time-code"
                editable={!confirmBusy}
                error={validationFailed ? t('security.mfa.errors.validation') : confirmFailure === 'invalid-code' ? t('security.mfa.errors.invalidCode') : null}
                inputMode="numeric"
                keyboardType="number-pad"
                label={t('security.mfa.codeLabel')}
                maxLength={6}
                onChangeText={(value) => { setCode(value); setValidationFailed(false) }}
                onSubmitEditing={submitCode}
                placeholder={t('security.mfa.codePlaceholder')}
                returnKeyType="done"
                value={code}
              />
            </FormGroup>
          </View>

          {confirmFailure === 'unavailable' || confirmFailure === 'rate-limited' ? (
            <Text accessibilityRole="alert" variant="meta" tone="destructive">
              {t(confirmFailure === 'rate-limited' ? 'security.errors.rate-limited' : 'security.mfa.errors.unavailable')}
            </Text>
          ) : null}

          <View style={styles.actions}>
            <SelfAction
              label={confirmBusy ? t('security.mfa.confirming') : t('security.mfa.confirm')}
              onPress={submitCode}
              disabled={confirmBusy}
              palette={palette}
              primary
            />
            <SelfAction label={t('security.mfa.cancel')} onPress={onCancelEnrollment} disabled={confirmBusy} palette={palette} />
          </View>
        </View>
      ) : null}

      {status === 'on' ? (
        <PasswordStep
          key="on"
          action={t('security.mfa.turnOff')}
          blocked={blocked}
          busy={unenrollBusy}
          busyLabel={t('security.mfa.turningOff')}
          destructive
          failure={unenrollFailure}
          onCancel={onCancelTurnOff}
          onSubmit={onTurnOff}
          state={t('security.mfa.onLabel')}
          submitLabel={t('security.mfa.turnOff')}
        />
      ) : null}
    </SettingsSection>
  )
}

const BLOCKED_KEYS: Record<MfaBlocked, string> = {
  'no-password': 'security.mfa.noPassword',
  'no-password-sso': 'security.mfa.noPasswordOnServer',
  demo: 'security.mfa.demoReadOnly',
}

/** What the request failed for, when that is not the password itself. */
const PASSWORD_FAILURE_KEYS: Record<Exclude<MfaPasswordFailure, 'invalid-password'>, string> = {
  'rate-limited': 'security.errors.rate-limited',
  'session-not-fresh': 'security.mfa.errors.sessionNotFresh',
  unavailable: 'security.mfa.errors.unavailable',
}

/**
 * Two-factor's state and the button that changes it. The server wants the account password for
 * both directions, so the button opens a password field in its place (web asks in a dialog). The
 * field is emptied as the password is sent, whatever the answer. An account that can't give one
 * gets the reason instead of a button that could only fail.
 */
function PasswordStep({ state, action, submitLabel, busyLabel, blocked, busy, failure, destructive = false, onSubmit, onCancel }: {
  state: string
  action: string
  submitLabel: string
  busyLabel: string
  blocked: MfaBlocked | null
  busy: boolean
  failure: MfaPasswordFailure | null
  destructive?: boolean
  onSubmit: (password: string) => void | Promise<void>
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const [asking, setAsking] = useState(false)
  const [password, setPassword] = useState('')
  const [missing, setMissing] = useState(false)

  const submit = () => {
    if (busy) return
    setMissing(password === '')
    if (password === '') return
    setPassword('')
    void onSubmit(password)
  }
  const cancel = () => {
    setAsking(false)
    setPassword('')
    setMissing(false)
    onCancel()
  }

  const wrongPassword = missing || (failure === 'invalid-password' && !busy)
  return (
    <View style={styles.row}>
      <Text variant="metaStrong">{state}</Text>
      {blocked ? (
        <Text variant="meta" tone="muted">
          {t(BLOCKED_KEYS[blocked], { link: t('auth.forgotPasswordLink') })}
        </Text>
      ) : asking ? (
        <>
          <Text variant="meta" tone="muted">{t('security.mfa.passwordHelper')}</Text>
          <View style={styles.wide}>
            <FormGroup>
              <FormTextRow
                key="password"
                autoCapitalize="none"
                autoComplete="current-password"
                autoCorrect={false}
                autoFocus
                editable={!busy}
                error={wrongPassword ? t('security.mfa.errors.invalidPassword') : null}
                label={t('auth.password')}
                onChangeText={(value) => { setPassword(value); setMissing(false) }}
                onSubmitEditing={submit}
                returnKeyType="done"
                secureTextEntry
                textContentType="password"
                value={password}
              />
            </FormGroup>
          </View>
          {failure && failure !== 'invalid-password' && !busy ? (
            <Text accessibilityRole="alert" variant="meta" tone="destructive">{t(PASSWORD_FAILURE_KEYS[failure])}</Text>
          ) : null}
          <View style={styles.actions}>
            <Button
              label={busy ? busyLabel : submitLabel}
              loading={busy}
              onPress={submit}
              variant={destructive ? 'destructive' : 'primary'}
            />
            <Button disabled={busy} label={t('common.cancel')} onPress={cancel} variant="outline" />
          </View>
        </>
      ) : (
        <Button label={action} onPress={() => setAsking(true)} variant="outline" />
      )}
    </View>
  )
}

/**
 * The backup codes, shown once while setting up. Mounted only during enrolment, so the codes and
 * the copy notice go when setup ends or is cancelled.
 */
function BackupCodes({ codes, palette }: { codes: readonly string[]; palette: Palette }) {
  const { t } = useTranslation()
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')

  const copyCodes = async () => {
    try {
      await Clipboard.setStringAsync(codes.join('\n'))
      setCopy('copied')
    } catch {
      setCopy('failed')
    }
  }

  return (
    <View style={styles.backupCodes}>
      <Text variant="metaStrong">{t('security.mfa.backupCodesTitle')}</Text>
      <Text variant="meta" tone="muted">{t('security.mfa.backupCodesHelper')}</Text>
      <View
        accessibilityLabel={t('security.mfa.backupCodesTitle')}
        accessibilityRole="list"
        style={[styles.codeGrid, { borderColor: palette.border }]}
      >
        {codes.map((code) => (
          <Text key={code} selectable style={styles.codeCell} variant="amount">
            {code}
          </Text>
        ))}
      </View>
      <SelfAction label={t('security.mfa.copyBackupCodes')} onPress={copyCodes} palette={palette} />
      {copy === 'copied' ? (
        <Text accessibilityLiveRegion="polite" variant="meta" tone="muted">
          {t('security.mfa.backupCodesCopied')}
        </Text>
      ) : copy === 'failed' ? (
        <Text accessibilityRole="alert" variant="meta" tone="destructive">
          {t('security.mfa.errors.unavailable')}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { gap: themeTokens.spacing[3], alignItems: 'flex-start' },
  wide: { width: '100%' },
  secretBox: {
    width: '100%',
    borderWidth: 1,
    borderRadius: themeTokens.radius.md,
    padding: themeTokens.spacing[3],
    gap: themeTokens.spacing[1],
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
  backupCodes: { width: '100%', gap: themeTokens.spacing[2], alignItems: 'flex-start' },
  // Web's `grid grid-cols-2 gap-1 rounded border p-3 font-mono text-sm`.
  codeGrid: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: themeTokens.spacing[1],
    borderWidth: 1,
    borderRadius: themeTokens.radius.md,
    padding: themeTokens.spacing[3],
  },
  codeCell: { width: '50%' },
})
