import { useEffect, useState } from 'react'

/** The longest Home waits before it shows what it has, each section then loading on its own. */
export const FIRST_ARRANGEMENT_LIMIT_MS = 4000

/**
 * Whether Home may draw its page. What stands on it depends on several answers (is there an
 * account, a waiting bank key, a saved order), and drawing each as it came rearranged the page
 * three or four times while it opened. It waits for them once, together; refreshes never go back.
 */
export function useFirstArrangement(ready: boolean): boolean {
  const [arranged, setArranged] = useState(ready)
  if (ready && !arranged) setArranged(true)
  useEffect(() => {
    if (arranged) return
    const timer = setTimeout(() => setArranged(true), FIRST_ARRANGEMENT_LIMIT_MS)
    return () => clearTimeout(timer)
  }, [arranged])
  return arranged
}
