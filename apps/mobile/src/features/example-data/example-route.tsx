import { QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { useFocusEffect, useIsFocused, useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { AppState } from 'react-native'

import { type ProductRuntime, useProductRuntime } from '@/components/providers/product-runtime-provider'
import { accountsKey } from '@/features/accounts/query-keys'

import { createExampleReader } from './example-reader'
import { ExampleScreen } from './example-screen'
import { endExampleVisit, useExampleVisit } from './example-visit'
import { createExampleQueryClient, ExampleReaderContext } from './use-example'
import { useHasAccounts } from './use-has-accounts'

/**
 * The place example data is shown in, and the only one: one route outside the app's own shell, so
 * no tab bar, person menu or settings, and its four screens have no address of their own.
 *
 * It shows only a visit the person just started, while their household has no account. The visit
 * ends when they press "Add my own data" or go back, when anything opens over it (a link, a tapped
 * notification), when the app goes to the background or locks, on sign-out, and when the API says
 * there is no example for them. With no visit the route goes back to where it was opened, or Home.
 */
export function ExampleRoute() {
  const { runtime } = useProductRuntime()
  const router = useRouter()
  const focused = useIsFocused()
  const visit = useExampleVisit()
  const hasAccounts = useHasAccounts()
  const open = runtime !== null && visit !== null && hasAccounts !== true

  useFocusEffect(useCallback(() => endExampleVisit, []))
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'background') endExampleVisit() })
    return () => subscription.remove()
  }, [])
  useEffect(() => {
    // Signed out, the root router's guards take the person on; covered, whatever is on top stays.
    if (open || !runtime || !focused) return
    if (router.canGoBack()) router.back()
    else router.replace('/')
  }, [focused, open, router, runtime])

  if (!open) return null
  return <ExampleVisit key={runtime.epochId} runtime={runtime} />
}

/** One visit: its own client and its own query cache, both dropped with it. */
function ExampleVisit({ runtime }: { runtime: ProductRuntime }) {
  const { blockAccess } = useProductRuntime()
  const [reader] = useState(() => createExampleReader(runtime.apiClient))
  const appQueryClient = useQueryClient()
  const [queryClient] = useState(() => createExampleQueryClient({
    // Refused, most likely because the household got its first account elsewhere: the app's list of
    // accounts is read again, so that Home shows it and stops offering the example.
    onClosed: () => {
      endExampleVisit()
      void appQueryClient.invalidateQueries({ queryKey: accountsKey(runtime.epochId) })
    },
    onMfaRequired: () => blockAccess('mfa-required'),
  }))
  useEffect(() => () => {
    endExampleVisit()
    queryClient.clear()
  }, [queryClient])
  return (
    <QueryClientProvider client={queryClient}>
      <ExampleReaderContext.Provider value={reader}>
        <ExampleScreen onOwnData={endExampleVisit} />
      </ExampleReaderContext.Provider>
    </QueryClientProvider>
  )
}
