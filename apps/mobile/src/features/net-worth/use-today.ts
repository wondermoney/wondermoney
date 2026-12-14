import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'

const sameDay = (left: Date, right: Date) => (
  left.getFullYear() === right.getFullYear() && left.getMonth() === right.getMonth() && left.getDate() === right.getDate()
)

/**
 * "Today" for a screen whose date windows (this month, month to date) are part of its query keys.
 * It stays the same Date all day, so the keys stay put across renders, and moves to the new day
 * when the app comes back to the foreground or `refreshToday` runs (pull to refresh): a month that
 * turned while the app sat in the background takes effect without a restart.
 *
 * It moves only then, never on its own at midnight: a screen left open in the foreground across
 * midnight keeps the old day until it is refreshed or the app leaves and returns.
 */
export function useToday(): Readonly<{ today: Date; refreshToday: () => boolean }> {
  const [today, setToday] = useState(() => new Date())
  const current = useRef(today)

  /** Moves to the new day, if there is one; true when it moved. */
  const refreshToday = useCallback(() => {
    const now = new Date()
    if (sameDay(current.current, now)) return false
    current.current = now
    setToday(now)
    return true
  }, [])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshToday()
    })
    return () => subscription.remove()
  }, [refreshToday])

  return { today, refreshToday }
}
