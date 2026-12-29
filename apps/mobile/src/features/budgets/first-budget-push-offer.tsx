import { useQueryClient } from '@tanstack/react-query'
import { useLocalSearchParams } from 'expo-router'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { PushOffer } from '@/features/notifications/push-offer'

import { firstBudgetVisitKey } from './query-keys'

/** Only the replacement screen reached from this session’s confirmed first create. */
export function FirstBudgetPushOffer() {
  const { firstBudget } = useLocalSearchParams<{ firstBudget?: string }>()
  const { runtime } = useProductRuntime()
  const client = useQueryClient()
  if (!runtime || !firstBudget || client.getQueryData(firstBudgetVisitKey(runtime.epochId)) !== firstBudget) return null
  return <PushOffer category="budgetAlerts" />
}
