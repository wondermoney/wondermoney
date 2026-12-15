import { useRouter } from 'expo-router'

import { DebtStrategyScreen, type DebtStrategyViewState } from './debt-strategy-screen'
import { mapDebtStrategy } from './debt-strategy-view-model'
import { useDebtStrategy } from './use-debt-strategy'

export function DebtStrategyRoute() {
  const query = useDebtStrategy()
  const router = useRouter()
  let state: DebtStrategyViewState

  if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.isInvalidResponse) state = { status: 'invalid-response' }
  else if (query.data) {
    state = query.isRefreshFailure
      ? { status: 'refresh-error', data: mapDebtStrategy(query.data), refreshing: query.isRefreshing }
      : { status: 'loaded', data: mapDebtStrategy(query.data), refreshing: query.isRefreshing }
  } else state = { status: 'error' }

  return <DebtStrategyScreen
    state={state}
    currencyCode={query.data?.currencyCode ?? null}
    onBack={() => router.replace('/goals')}
    onRefresh={async () => { await query.refetch() }}
  />
}
