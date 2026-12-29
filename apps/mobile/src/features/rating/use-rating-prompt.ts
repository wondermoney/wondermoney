import { useIsFetching } from '@tanstack/react-query'
import { useIsFocused } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'

import { useOptionalAppLock } from '@/components/providers/app-lock-provider'
import { useOverlayOpen } from '@/components/ui/open-overlays'
import { useExampleVisit } from '@/features/example-data/example-visit'
import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import { useOnboardingBootstrap } from '@/features/onboarding/use-onboarding-bootstrap'
import { isQuietMoment } from '@/lib/rating/rating-rule'

import { requestRatingIfDue } from './request-rating'

/** How long Home has to have been still: settled, and not touched. */
export const QUIET_MS = 4_000
/** Both stores say not to ask as the app opens, so it has to have been in front for this long too. */
export const AFTER_OPENING_MS = 15_000

export type RatingPromptHome = Readonly<{
  /** The household's figures are on the screen. */
  loaded: boolean
  /** Home says that something is wrong. */
  trouble: boolean
  /** Home shows transactions a bank sync brought. */
  synced: boolean
}>

/**
 * The rating prompt's place, on Home (#2089): once Home has been quiet for a few seconds, it asks
 * the system for its own prompt if the rule allows it (`lib/rating/rating-rule.ts`). Nothing of
 * ours shows before or after, and no button leads here. Returns what Home calls on each touch,
 * which starts the wait again.
 */
export function useRatingPrompt({ loaded, trouble, synced }: RatingPromptHome): Readonly<{ onTouch: () => void }> {
  const homeInFront = useIsFocused()
  const fetching = useIsFetching() > 0
  const demo = useProfileDemoFlag()
  const onboarding = useOnboardingBootstrap().data?.onboarding
  const inExample = useExampleVisit() !== null
  const overlayOpen = useOverlayOpen()
  const lock = useOptionalAppLock()
  const [appActive, setAppActive] = useState(true)
  const activeSince = useRef(0)
  const touchedAt = useRef(0)

  useEffect(() => {
    activeSince.current = Date.now()
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') activeSince.current = Date.now()
      setAppActive(state === 'active')
    })
    return () => subscription.remove()
  }, [])

  const quiet = isQuietMoment({
    appActive,
    appLock: lock?.isLoaded ? lock.enabled : null,
    demo,
    homeInFront,
    inExample,
    onboarded: onboarding !== undefined && (!onboarding.required || onboarding.completed),
    overlayOpen,
    settled: loaded && !fetching,
    trouble,
  })

  useEffect(() => {
    if (!quiet) return
    const quietSince = Date.now()
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const isStill = () => Date.now() >= Math.max(quietSince, touchedAt.current) + QUIET_MS
    const wait = () => {
      const left = Math.max(quietSince + QUIET_MS, touchedAt.current + QUIET_MS, activeSince.current + AFTER_OPENING_MS) - Date.now()
      if (left > 0) timer = setTimeout(wait, left)
      else void requestRatingIfDue({ synced, stillQuiet: () => active && isStill() })
    }
    wait()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [quiet, synced])

  return { onTouch: useCallback(() => { touchedAt.current = Date.now() }, []) }
}
