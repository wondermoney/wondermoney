import { useQueryClient } from '@tanstack/react-query'
import { useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { MilestoneNotice } from '@/features/milestones/milestone-notice'
import { PushOffer } from '@/features/notifications/push-offer'

import { firstBudgetVisitKey } from './query-keys'

/** Only the replacement screen reached from this session’s confirmed first create. */
export function FirstBudgetPushOffer({ budgetId, children }: { budgetId?: number; children?: React.ReactNode }) {
  const { firstBudget } = useLocalSearchParams<{ firstBudget?: string }>()
  const { runtime } = useProductRuntime()
  const client = useQueryClient()
  const epoch = runtime?.epochId
  const [saved] = useState(() => {
    if (epoch === undefined || !firstBudget) return null
    const entry = client.getQueryData<{ visit: string; offer: boolean; budgetId: number }>(firstBudgetVisitKey(epoch))
    return entry?.visit === firstBudget ? { ...entry, epoch } : null
  })
  useEffect(() => {
    if (saved) client.removeQueries({ queryKey: firstBudgetVisitKey(saved.epoch), exact: true })
  }, [client, saved])
  if (!saved || saved.epoch !== epoch || saved.visit !== firstBudget) return null
  return (
    <>
      <MilestoneNotice milestone="first_budget">
        {saved.offer ? (message) => <PushOffer category="budgetAlerts" confirmation={message} /> : undefined}
      </MilestoneNotice>
      {budgetId === saved.budgetId ? children : null}
    </>
  )
}
