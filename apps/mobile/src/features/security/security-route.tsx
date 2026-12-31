import { type Href, useRouter } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useAppLock } from '@/components/providers/app-lock-provider'
import { useProfile } from '@/features/self/use-self-resource'
import { useConfirmedFeature, usePasskeyAvailable, usePasswordSignIn } from '@/lib/server/use-instance'

import type { AppLockFailure } from './app-lock-section'
import type { PasskeysNotice } from './passkeys-section'
import type { MfaBlocked, MfaSecuritySectionStatus } from './mfa-security-section'
import type { PasswordChangeFailure } from './password-change-section'
import { SecurityScreen } from './security-screen'
import { useChangePassword } from './use-change-password'
import { useHasPassword } from './use-has-password'
import { useMfaEnrollment } from './use-mfa-enrollment'
import { useMfaFactorStatus } from './use-mfa-factor-status'
import { useMfaUnenroll } from './use-mfa-unenroll'
import { useAddPasskey, useDeletePasskey, usePasskeys } from './use-passkeys'

export function SecurityRoute() {
  const router = useRouter()
  const { t, i18n } = useTranslation()
  const factorStatus = useMfaFactorStatus()
  const enrollment = useMfaEnrollment()
  const { turnOff, unenroll } = useMfaUnenroll()

  const profile = useProfile()
  // The server takes the account password to turn two-factor on or off, so an account that has
  // none is told what it can do. Where the server takes no passwords at all, it can't set one.
  const hasPassword = useHasPassword()
  const passwordSignIn = usePasswordSignIn()
  const mfaBlocked: MfaBlocked | null = profile.data?.profile.demo === true
    ? 'demo'
    : hasPassword
      ? null
      : passwordSignIn ? 'no-password' : 'no-password-sso'
  const changePassword = useChangePassword()
  const [passwordSucceeded, setPasswordSucceeded] = useState(false)

  const appLock = useAppLock()
  const [appLockPending, setAppLockPending] = useState(false)
  const [appLockFailure, setAppLockFailure] = useState<AppLockFailure | null>(null)

  // Passkeys are listed wherever the server has them; one can be added only where the phone will
  // hand this app the server's passkeys (its hostname is in the build's associated domains).
  const serverPasskeys = useConfirmedFeature((features) => features.passkey)
  const canAddPasskey = usePasskeyAvailable()
  const passkeys = usePasskeys({ enabled: serverPasskeys })
  const addPasskey = useAddPasskey()
  const deletePasskey = useDeletePasskey()
  const [passkeyNotice, setPasskeyNotice] = useState<PasskeysNotice | null>(null)
  // The server asked for a code this screen did not know was needed (two-factor turned on elsewhere).
  const [askForPasskeyTotp, setAskForPasskeyTotp] = useState(false)

  const goBack = () => {
    if (router.canGoBack()) router.back()
    else router.replace('/more' as unknown as Href)
  }

  const pendingEnrollment = enrollment.start.data?.status === 'enrolled' ? enrollment.start.data : null
  const mfaStatus: MfaSecuritySectionStatus = factorStatus.isLoading
    ? 'loading'
    : factorStatus.isError
      ? 'error'
      : pendingEnrollment
        ? 'enrolling'
        : factorStatus.data?.hasVerifiedFactor
          ? 'on'
          : 'off'

  return (
    <SecurityScreen
      onBack={goBack}
      passkeys={serverPasskeys ? {
        status: passkeys.isLoading ? 'loading' : passkeys.isError ? 'error' : 'ready',
        passkeys: passkeys.data ?? [],
        canAdd: canAddPasskey,
        askForCode: mfaStatus === 'on' || askForPasskeyTotp,
        adding: addPasskey.isPending,
        deletingId: deletePasskey.isPending ? (deletePasskey.variables ?? null) : null,
        notice: passkeyNotice,
        locale: i18n.language,
        onRetry: () => { void passkeys.refetch() },
        onAdd: async (totpCode) => {
          setPasskeyNotice(null)
          const result = await addPasskey.mutateAsync(totpCode ? { totpCode } : undefined)
          if (result.status === 'totp-required') setAskForPasskeyTotp(true)
          if (result.status === 'added') setPasskeyNotice('added')
          else if (result.status === 'unavailable') setPasskeyNotice('add-failed')
          else if (result.status !== 'cancelled') setPasskeyNotice(result.status)
          // A closed prompt says nothing.
        },
        onDelete: async (id) => {
          setPasskeyNotice(null)
          const result = await deletePasskey.mutateAsync(id)
          setPasskeyNotice(result.status === 'deleted' ? 'deleted' : 'delete-failed')
        },
      } : null}
      mfa={{
        status: mfaStatus,
        blocked: mfaBlocked,
        enrollment: pendingEnrollment
          ? { secret: pendingEnrollment.totp.secret, uri: pendingEnrollment.totp.uri, backupCodes: pendingEnrollment.backupCodes }
          : null,
        enrollBusy: enrollment.start.isPending,
        // After `already-on` the status it asked for again says two-factor is on, and this is not
        // shown. Should the status still say off, the person learns that it did not work.
        enrollFailure: enrollment.start.data && enrollment.start.data.status !== 'enrolled'
          ? enrollment.start.data.status === 'already-on' ? 'unavailable' : enrollment.start.data.status
          : null,
        confirmBusy: enrollment.confirm.isPending,
        confirmFailure: enrollment.confirm.data?.status === 'invalid-code' || enrollment.confirm.data?.status === 'rate-limited'
          ? enrollment.confirm.data.status
          : enrollment.confirm.data && enrollment.confirm.data.status !== 'verified'
            ? 'unavailable'
            : null,
        unenrollBusy: unenroll.isPending,
        unenrollFailure: unenroll.data && unenroll.data.status !== 'unenrolled' ? unenroll.data.status : null,
        onRetryStatus: () => { void factorStatus.refetch() },
        onTurnOn: async (password) => { await enrollment.begin(password) },
        onCancelTurnOn: () => enrollment.start.reset(),
        onConfirm: async (code) => {
          const result = await enrollment.confirm.mutateAsync(code)
          // The pending factor is now verified server-side; drop the local secret and backup
          // codes so the section falls back to the freshly-invalidated (now enabled) factor status.
          if (result.status === 'verified') enrollment.start.reset()
        },
        onCancelEnrollment: () => {
          enrollment.start.reset()
          enrollment.confirm.reset()
        },
        onTurnOff: async (password) => {
          const factorId = factorStatus.data?.verifiedFactorId
          if (!factorId) return
          enrollment.start.reset()
          await turnOff(factorId, password)
        },
        onCancelTurnOff: () => unenroll.reset(),
      }}
      password={hasPassword ? {
        pending: changePassword.isPending,
        succeeded: passwordSucceeded,
        failure: changePassword.data?.status === 'updated' ? null : (changePassword.data?.status ?? null) as PasswordChangeFailure | null,
        onSubmit: async (currentPassword, newPassword) => {
          setPasswordSucceeded(false)
          const email = profile.data?.profile.emailAddress
          if (!email) return
          const result = await changePassword.mutateAsync({ email, currentPassword, newPassword })
          if (result.status === 'updated') setPasswordSucceeded(true)
        },
      } : null}
      appLock={{
        isLoaded: appLock.isLoaded,
        enabled: appLock.enabled,
        pending: appLockPending,
        failure: appLockFailure,
        onTurnOn: async () => {
          setAppLockPending(true)
          setAppLockFailure(null)
          const result = await appLock.setEnabled(true, t('security.appLock.confirmPrompt'))
          setAppLockPending(false)
          if (result.status === 'unavailable') setAppLockFailure(result.capability)
          else if (result.status === 'auth-failed') setAppLockFailure('auth-failed')
        },
        onTurnOff: async () => {
          setAppLockPending(true)
          setAppLockFailure(null)
          await appLock.setEnabled(false, t('security.appLock.confirmPrompt'))
          setAppLockPending(false)
        },
      }}
    />
  )
}
