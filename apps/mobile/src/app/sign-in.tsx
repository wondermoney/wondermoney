import { type Href, Link, useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { AuthLink, AuthLead } from '@/features/auth/auth-form-styles'
import { DemoSignIn } from '@/features/auth/demo-sign-in'
import { PairingConfirm } from '@/features/auth/pairing-confirm'
import { PasskeySignIn } from '@/features/auth/passkey-sign-in'
import { ServerSetup } from '@/features/auth/server-setup'
import { SignInScreen } from '@/features/auth/sign-in-screen'
import { SocialSignIn } from '@/features/auth/social-sign-in'
import { SsoSignIn } from '@/features/auth/sso-sign-in'
import { describePairing } from '@/features/auth/pairing-notice'
import { usePairing } from '@/features/auth/use-pairing'
import { rememberSignedIn } from '@/lib/auth/first-run-intro'
import { hasReturnAfterSignIn } from '@/lib/auth/return-after-sign-in'
import { takeSignUpAfterSignOut } from '@/lib/auth/sign-up-after-sign-out'
import { usePasswordSignIn, useServerSetup } from '@/lib/server/use-instance'

export default function SignInRoute() {
  const { t } = useTranslation()
  const { signInWithPassword, blockAccess, activationError, clearActivationError } = useProductRuntime()
  const params = useLocalSearchParams<{ notice?: string; pairCode?: string; pairServer?: string }>()
  const passwordUpdatedNotice = params.notice === 'passwordUpdated' ? t('auth.resetPassword.success') : undefined
  const provisionFailed = activationError === 'provision-failed'
  // OIDC_ONLY: the server takes no passwords, so single sign-on is the form.
  const passwordSignIn = usePasswordSignIn()
  // A server with no accounts yet has no one to sign in: it offers to be set up instead.
  const serverSetup = useServerSetup()

  // Signing out of the demo to create an account comes back through here (see
  // sign-up-after-sign-out.ts): carry on to sign-up.
  const router = useRouter()
  // On someone's own server the intro is skipped (welcome.tsx), so its demo line is too: the
  // demo stays here, where the self-hosting docs say it is.
  const ownServer = useServerSwitch()?.usesDefaultServer === false
  useEffect(() => {
    if (takeSignUpAfterSignOut()) router.replace('/sign-up?from_demo=1' as Href)
  }, [router])

  // A pairing link opened from the web lands here (+native-intent.tsx); scanning the code from
  // inside the app is on the self-hosting screen (connect-server.tsx).
  const pairing = usePairing()
  // The deep link arrives once per URL; a re-render must not exchange the code twice.
  const handledLink = useRef<string | null>(null)

  useEffect(() => {
    if (!params.pairServer || !params.pairCode) return
    const link = `${params.pairServer}|${params.pairCode}`
    if (handledLink.current === link) return
    handledLink.current = link
    pairing.request({ code: params.pairCode, server: params.pairServer })
  }, [params.pairCode, params.pairServer, pairing])

  const pairingNotice = describePairing(pairing, t)

  // Signed out for a fresh session (lib/auth/return-after-sign-in.ts): say why, and that the
  // app goes back afterwards.
  const [signInAgain] = useState(hasReturnAfterSignIn)
  const notice = provisionFailed
    ? { message: t('auth.errors.provisionFailed'), tone: 'destructive' as const }
    : pairingNotice
      ?? (passwordUpdatedNotice ? { message: passwordUpdatedNotice, tone: 'default' as const } : undefined)
      ?? (signInAgain ? { message: t('auth.signInAgainNotice'), tone: 'default' as const } : undefined)

  if (serverSetup) return <ServerSetup server={serverSetup} />

  return (
    <>
      <SignInScreen
        notice={notice?.message}
        noticeTone={notice?.tone ?? 'default'}
        title={t('auth.welcomeBack')}
        lead={(
          <AuthLead
            link={<Link asChild href={ownServer ? '/sign-up' : '/welcome?via=signup' as Href}><AuthLink label={t('auth.createAccountLink')} strong /></Link>}
            text={t('auth.notMember')}
          />
        )}
        forgotPasswordLink={<Link asChild href="/forgot-password"><AuthLink label={t('auth.forgotPasswordLink')} /></Link>}
        passwordSignIn={passwordSignIn}
        onSubmit={async (email, password) => {
          clearActivationError()
          const outcome = await signInWithPassword(email, password)
          if (outcome.status === 'mfa-pending') {
            // Password accepted, second factor outstanding. better-auth issues no
            // session yet, so there is nothing to activate; surface the existing
            // mfa-required access screen, whose challenge form verifies the code
            // and only then resumes activation.
            // The signed-in shell, which remembers a sign-in, doesn't mount until the second
            // factor is in; remember it now so cancelling lands on sign-in, not the intro.
            rememberSignedIn()
            blockAccess('mfa-required')
            return 'mfa-pending'
          }
          return outcome.status
        }}
        onBack={router.canGoBack?.() ? () => router.back() : undefined}
        footer={(
          <>
            <PasskeySignIn />
            <SsoSignIn primary={!passwordSignIn} />
            <SocialSignIn />
            {ownServer ? <DemoSignIn /> : null}
            <AuthLead
              link={<Link asChild href={'/connect-server' as Href}><AuthLink label={t('auth.connectServer.link')} strong /></Link>}
              text={t('auth.connectServer.lead')}
            />
          </>
        )}
      />
      <PairingConfirm pairing={pairing} />
    </>
  )
}
