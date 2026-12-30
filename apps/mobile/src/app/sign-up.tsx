import { type Href, Link, useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { AuthLink, AuthLead } from '@/features/auth/auth-form-styles'
import { InviteInvalidScreen } from '@/features/auth/invite-invalid-screen'
import { InviteUnavailableScreen } from '@/features/auth/invite-unavailable-screen'
import { ServerSetup } from '@/features/auth/server-setup'
import { SignUpScreen } from '@/features/auth/sign-up-screen'
import { SocialSignIn } from '@/features/auth/social-sign-in'
import { SsoSignIn } from '@/features/auth/sso-sign-in'
import type { InviteValidationDto } from '@/lib/auth/household-invite-validation'
import { setPendingInviteToken, takePendingInviteToken } from '@/lib/auth/invite-token-store'
import { setPendingFromDemoSignup } from '@/lib/auth/sign-up-after-sign-out'
import { usePasswordSignIn, useServerSetup } from '@/lib/server/use-instance'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { readTelemetryPreferences } from '@/lib/telemetry/telemetry-preference'

type InviteState =
  | { status: 'none' }
  | { status: 'validating' }
  | { status: 'valid'; token: string; invite: InviteValidationDto }
  | { status: 'invalid' }
  /** The server could not be asked; the invite may be fine. */
  | { status: 'unavailable' }

export default function SignUpRoute() {
  const { t } = useTranslation()
  const { activationError, signUp, validateHouseholdInvite } = useProductRuntime()
  const router = useRouter()
  const params = useLocalSearchParams<{ from_demo?: string; via?: string }>()
  // "Continue with email" on the intro's last step (#799): Apple and Google were the buttons
  // beside it, so they are not offered again under the form.
  const fromIntro = params.via === 'intro'
  const fromDemo = params.from_demo === '1'
  const [pendingToken] = useState(() => takePendingInviteToken())
  const [attempt, setAttempt] = useState(0)
  const [invite, setInvite] = useState<InviteState>(() => (pendingToken ? { status: 'validating' } : { status: 'none' }))
  // OIDC_ONLY: accounts come through the identity provider only.
  const passwordSignIn = usePasswordSignIn()
  // On a server with no accounts yet, creating one is setting the server up (sign-in.tsx).
  const serverSetup = useServerSetup()

  useEffect(() => {
    if (!pendingToken) return
    let cancelled = false
    void validateHouseholdInvite(pendingToken).then((outcome) => {
      if (cancelled) return
      setInvite(outcome.status === 'valid'
        ? { status: 'valid', token: pendingToken, invite: outcome.invite }
        : { status: outcome.status })
    })
    return () => { cancelled = true }
  }, [pendingToken, validateHouseholdInvite, attempt])

  const formShown = useRef(false)
  const formVisible = !serverSetup && (invite.status === 'none' || invite.status === 'valid')
  useEffect(() => {
    if (!formVisible || formShown.current) return
    formShown.current = true
    if (fromDemo) captureAnalyticsEvent('signup_started', { from_demo: true })
    else captureAnalyticsEvent('signup_started')
  }, [formVisible, fromDemo])

  if (serverSetup) return <ServerSetup server={serverSetup} />

  if (invite.status === 'validating') {
    return (
      <View accessibilityRole="progressbar" accessibilityLabel={t('auth.join.validating')} style={{ flex: 1 }} />
    )
  }

  if (invite.status === 'invalid') {
    return (
      <InviteInvalidScreen
        onBackToSignIn={() => router.replace('/sign-in')}
        onContinueWithoutInvite={() => setInvite({ status: 'none' })}
      />
    )
  }

  if (invite.status === 'unavailable') {
    return (
      <InviteUnavailableScreen
        onBackToSignIn={() => router.replace('/sign-in')}
        onRetry={() => {
          setInvite({ status: 'validating' })
          setAttempt((current) => current + 1)
        }}
      />
    )
  }

  const prepareSignup = () => {
    const inviteToken = invite.status === 'valid' ? invite.token : undefined
    if (inviteToken) setPendingInviteToken(inviteToken)
    setPendingFromDemoSignup(fromDemo && readTelemetryPreferences().analytics)
    return inviteToken
  }

  const greeting = invite.status === 'valid'
    ? (invite.invite.inviterName
      ? t('auth.join.greetingNamed', { name: invite.invite.inviterName })
      : t('auth.join.greetingGeneric'))
    : undefined

  return (
    <SignUpScreen
      onBack={fromIntro ? () => {
        if (router.canGoBack()) router.back()
        else router.replace('/welcome?via=signup' as Href)
      } : undefined}
      emailLocked={invite.status === 'valid'}
      greeting={greeting}
      notice={activationError === 'provision-failed' ? t('auth.errors.provisionFailed') : undefined}
      initialEmail={invite.status === 'valid' ? invite.invite.email : undefined}
      onSubmit={async (email, password) => {
        const outcome = await signUp(email, password, prepareSignup())
        return outcome.status
      }}
      lead={(
        <AuthLead
          link={<Link asChild href="/sign-in"><AuthLink label={t('auth.loginLink')} strong /></Link>}
          text={`${t('auth.signup.helper')} ${t('auth.alreadyMember')}`}
        />
      )}
      footer={fromIntro ? undefined : (
        <>
          <SsoSignIn
            onBeforeSignIn={prepareSignup}
            primary={!passwordSignIn}
          />
          <SocialSignIn onBeforeSignIn={prepareSignup} />
        </>
      )}
      passwordSignIn={passwordSignIn}
    />
  )
}
