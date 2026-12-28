import { useEffect } from 'react'
import { AppState } from 'react-native'

import { rememberOpenedDay } from '@/lib/rating/rating-record'

/**
 * Counts today as a day the app was opened, for the rating prompt's rule: on opening the signed-in
 * app and on coming back to it. `own` is false in the demo and while the account is not known.
 */
export function useOpenedDays(own: boolean): void {
  useEffect(() => {
    if (!own) return
    rememberOpenedDay()
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') rememberOpenedDay() })
    return () => subscription.remove()
  }, [own])
}
