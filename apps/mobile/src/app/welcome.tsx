import { type Href, Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { Button } from '@/components/ui/button'
import { DemoSignIn } from '@/features/auth/demo-sign-in'
import { SocialSignIn } from '@/features/auth/social-sign-in'
import { SsoSignIn } from '@/features/auth/sso-sign-in'
import { IntroScreen } from '@/features/intro/intro-screen'
import { saveIntroGoal } from '@/features/onboarding/goal-options'
import { hasSignedInBefore, markIntroCompleted } from '@/lib/auth/first-run-intro'
import { takeSignUpAfterSignOut } from '@/lib/auth/sign-up-after-sign-out'
import { usePasswordSignIn } from '@/lib/server/use-instance'

/**
 * The first signed-out screen (#799). Someone new gets the intro and is asked for an account at
 * its end. Someone who has signed in on this phone before, or who pointed the app at their own
 * server, goes straight to sign-in: the intro describes the hosted app and they have seen it.
 */
export default function WelcomeRoute() {
  const { t } = useTranslation()
  const router = useRouter()
  const serverSwitch = useServerSwitch()
  const passwordSignIn = usePasswordSignIn()
  const { via } = useLocalSearchParams<{ via?: string }>()
  const [toSignIn] = useState(() => serverSwitch?.usesDefaultServer === false || (via !== 'signup' && hasSignedInBefore()))

  // Signing out of the demo to create an account comes back through here, or through sign-in
  // when this route sends people there (sign-up-after-sign-out.ts): carry on to sign-up.
  useEffect(() => {
    if (!toSignIn && takeSignUpAfterSignOut()) router.push('/sign-up?from_demo=1' as Href)
  }, [router, toSignIn])

  const [focused, setFocused] = useState(true)
  useFocusEffect(useCallback(() => {
    setFocused(true)
    return () => setFocused(false)
  }, []))

  if (toSignIn) return <Redirect href="/sign-in" />

  return (
    <IntroScreen
      demoAction={<DemoSignIn variant="link" />}
      focused={focused}
      onSignIn={() => router.push('/sign-in')}
      saveActions={(goal) => {
        // Keep the draft in this screen until the person actually starts registration.
        const prepareSignup = () => {
          void saveIntroGoal(goal)
          markIntroCompleted()
        }
        return (
          <>
            <SsoSignIn onBeforeSignIn={prepareSignup} primary={!passwordSignIn} />
            <SocialSignIn divider={passwordSignIn ? 'after' : 'none'} onBeforeSignIn={prepareSignup} />
            {passwordSignIn ? (
              <Button
                block
                icon="mail"
                label={t('auth.intro.save.email')}
                onPress={() => {
                  prepareSignup()
                  router.push('/sign-up?via=intro' as Href)
                }}
                variant="outline"
              />
            ) : null}
          </>
        )
      }}
    />
  )
}
