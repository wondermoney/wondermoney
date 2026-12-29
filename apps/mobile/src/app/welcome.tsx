import { type Href, Redirect, useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { Button } from '@/components/ui/button'
import { DemoSignIn } from '@/features/auth/demo-sign-in'
import { SocialSignIn } from '@/features/auth/social-sign-in'
import { SsoSignIn } from '@/features/auth/sso-sign-in'
import { IntroScreen } from '@/features/intro/intro-screen'
import { useSavedGoals } from '@/features/onboarding/goal-options'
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
  const [goals, toggleGoal] = useSavedGoals()
  const [toSignIn] = useState(() => hasSignedInBefore() || serverSwitch?.usesDefaultServer === false)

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
      goals={goals}
      onReachSave={markIntroCompleted}
      onSignIn={() => router.push('/sign-in')}
      onToggleGoal={toggleGoal}
      saveActions={(
        <>
          <SsoSignIn primary={!passwordSignIn} />
          <SocialSignIn />
          {passwordSignIn ? (
            <Button
              block
              icon="mail"
              label={t('auth.intro.save.email')}
              onPress={() => router.push('/sign-up?via=intro' as Href)}
              variant="outline"
            />
          ) : null}
        </>
      )}
    />
  )
}
