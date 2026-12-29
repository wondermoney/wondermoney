import { useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { hasPasswordKey } from './query-keys'

/**
 * Whether the signed-in account has a password. An account that only ever signed in with Google,
 * Apple or single sign-on has none, and the server refuses to turn two-factor on or off without
 * one. True while that loads and when the server can't say, as on web: a form that turns out not
 * to work is better than hiding one from an account that has a password. Setting a password ends
 * every session, so the answer never changes within one.
 */
export function useHasPassword(): boolean {
  const { runtime, hasPassword } = useProductRuntime()
  if (!runtime) throw new Error('useHasPassword requires an authenticated runtime')

  const { data } = useQuery({
    queryKey: hasPasswordKey(runtime.epochId),
    queryFn: () => hasPassword(),
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
  return data !== false
}
