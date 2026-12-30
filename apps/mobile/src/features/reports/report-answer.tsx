import { offersFirstAnswer, type AnswerReport } from '@wondermoney/shared/first-answer'
import { useIsFocused } from 'expo-router'
import { type ComponentRef, type RefObject, useEffect, useState } from 'react'
import { AppState, useWindowDimensions, type View } from 'react-native'

import { FirstAnswer } from '@/features/net-worth/first-answer'
import { useSetupChecklistDismissal } from '@/features/net-worth/use-setup-checklist-dismissal'
import { useUserPreferences } from '@/features/preferences/use-user-preferences'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'

/** The hub mounts every chart in a ScrollView. Wait until the bars are on screen. */
export function ReportAnswer({ list, report }: { list: RefObject<ComponentRef<typeof View> | null>; report: AnswerReport }) {
  const { data } = useUserPreferences()
  const focused = useIsFocused()
  const { hidden } = usePrivacyMode()
  const { dismissed, loaded } = useSetupChecklistDismissal()
  const { height } = useWindowDimensions()
  const [visible, setVisible] = useState(false)
  const eligible = loaded && !dismissed && focused && !hidden && offersFirstAnswer(!!data?.previewFeatures, data?.onboardingGoals)
  useEffect(() => {
    if (!eligible) return
    let cancelled = false
    const measure = () => {
      if (AppState.currentState !== 'active') return
      list.current?.measureInWindow((_x, y, _width, size) => {
        if (!cancelled) setVisible(size > 0 && y < height && y + size > 0)
      })
    }
    measure()
    const timer = setInterval(measure, 500)
    return () => { cancelled = true; clearInterval(timer) }
  }, [eligible, height, list])
  return eligible && visible ? <FirstAnswer report={report} /> : null
}
