import { type Href, useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { DemoSignIn } from '@/features/auth/demo-sign-in'
import { SocialSignIn } from '@/features/auth/social-sign-in'
import { SsoSignIn } from '@/features/auth/sso-sign-in'
import { IntroScreen } from '@/features/intro/intro-screen'
import { saveIntroGoal } from '@/features/onboarding/goal-options'
import { markIntroCompleted } from '@/lib/auth/first-run-intro'
import { takeSignUpAfterSignOut } from '@/lib/auth/sign-up-after-sign-out'
import { usePasswordSignIn } from '@/lib/server/use-instance'

/**
 * The first signed-out screen for someone new (#799): the intro, which asks for an account at its
 * end. The root router decides who starts here and who starts on sign-in; "Create an account" on
 * sign-in opens it for another person on the same phone.
 */
export default function WelcomeRoute() {
  const { t } = useTranslation()
  const router = useRouter()
  const passwordSignIn = usePasswordSignIn()

  // Signing out of the demo to create an account comes back through here, or through sign-in
  // when the app starts there (sign-up-after-sign-out.ts): carry on to sign-up.
  useEffect(() => {
    if (takeSignUpAfterSignOut()) router.push('/sign-up?from_demo=1' as Href)
  }, [router])

  const [focused, setFocused] = useState(true)
  useFocusEffect(useCallback(() => {
    setFocused(true)
    return () => setFocused(false)
  }, []))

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
