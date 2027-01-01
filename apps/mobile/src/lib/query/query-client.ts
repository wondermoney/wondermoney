import NetInfo from '@react-native-community/netinfo'
import { focusManager, MutationCache, onlineManager, QueryCache, QueryClient } from '@tanstack/react-query'
import { AppState, type AppStateStatus } from 'react-native'

import { keepsLastRead, refusedByApi } from '@/lib/api/errors'
import { noteFailure } from '@/lib/rating/run-failures'
import { isAppCovered, subscribeToAppCover } from '@/lib/security/app-cover'

/** The account calls (password, two-factor, passkeys, the verification email) answer this when they fail, and never throw. */
const isUnavailable = (outcome: unknown): boolean => (
  typeof outcome === 'object' && outcome !== null && 'status' in outcome && outcome.status === 'unavailable'
)

/**
 * For a query whose page keeps what it read while the server can't be reached (`keepsLastRead`). A
 * refusal drops the data, as the query only carries its latest error: without this, a network error
 * after a 403 would bring back what the 403 took away.
 */
export const DROP_WHEN_REFUSED = { dropsDataAfter: (error: unknown) => !keepsLastRead(error) }

/** The same for what open forms depend on: only the API's own refusal may close them, not a proxy's. */
export const DROP_WHEN_API_REFUSED = { dropsDataAfter: refusedByApi }

export const createQueryClient = () =>
  new QueryClient({
    // Nobody is asked for a rating after something failed (lib/rating/run-failures.ts).
    mutationCache: new MutationCache({
      onError: (error) => noteFailure(error),
      onSuccess: (outcome) => { if (isUnavailable(outcome)) noteFailure() },
    }),
    queryCache: new QueryCache({
      onError: (error, query) => {
        noteFailure(error)
        const dropsDataAfter = query.meta?.dropsDataAfter as ((error: unknown) => boolean) | undefined
        if (dropsDataAfter?.(error)) query.setState({ data: undefined, dataUpdatedAt: 0 })
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: false,
        networkMode: 'online',
      },
      mutations: {
        retry: 0,
        networkMode: 'always',
      },
    },
  })

/**
 * Wires React Query's online/focus managers to real device state.
 *
 * Without this, `onlineManager`/`focusManager` fall back to their web defaults —
 * listening for browser `window.online`/`offline` and `visibilitychange` events —
 * which are no-ops on React Native. Queries would never pause while offline nor
 * automatically refetch when connectivity or the app foreground returns; failed
 * requests would just surface as raw network errors. Call this once, at app
 * startup (see `AppProviders`).
 *
 * A page under the app lock stays mounted but isn't in front: its queries wait for the unlock, as
 * they wait for the app to come back to the foreground. A save under way goes on.
 */
export function wireQueryClientToDeviceState(): () => void {
  // onlineManager owns this listener's lifecycle internally: it tears down the previous
  // NetInfo subscription whenever setEventListener is called again (including by us, e.g.
  // on re-mount in tests), so there is nothing for us to unsubscribe here.
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((state) => {
      setOnline(!!state.isConnected)
    }))

  let active = true
  const follow = () => focusManager.setFocused(active && !isAppCovered())
  const subscription = AppState.addEventListener('change', (status: AppStateStatus) => {
    active = status === 'active'
    follow()
  })
  const stopCover = subscribeToAppCover(follow)

  return () => {
    subscription.remove()
    stopCover()
  }
}
