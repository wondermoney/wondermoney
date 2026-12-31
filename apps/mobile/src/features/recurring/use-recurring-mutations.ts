import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import {
  createConfirmRecurringEndpoint,
  createDismissRecurringEndpoint,
  createUpdateRecurringEndpoint,
  recurringDetectionEndpoint,
  recurringMetadataSchema,
  recurringRestoreSchema,
  type RecurringItemDto,
  type RecurringMetadataInput,
} from './recurring-contract'
import { recurringItemsKey } from './query-keys'

export type RecurringMutation =
  | { kind: 'detect' }
  | { kind: 'confirm'; id: number }
  | { kind: 'dismiss'; id: number }
  | { kind: 'restore'; id: number }
  | { kind: 'update'; id: number; metadata: RecurringMetadataInput }

/**
 * What a series change (detect, confirm, dismiss, restore, edit) moves: every recurring view (the
 * items, the summary, the occurrences calendar), the transaction rows that show their series'
 * name and kind, and the forecasts of the accounts and the budgets, which project the series.
 */
export const isRecurringAffectedQuery = (queryKey: QueryKey, epochId: number): boolean => (
  (queryKey[0] === 'recurring' && queryKey[1] === epochId)
  || (queryKey[0] === 'transactions' && queryKey[1] === epochId)
  || (queryKey[0] === 'account' && queryKey[1] === epochId && queryKey[3] === 'forecast')
  || (queryKey[0] === 'budgets' && queryKey[1] === 'forecast' && queryKey[2] === epochId)
)

export function useRecurringMutations() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useRecurringMutations requires an authenticated runtime')
  const queryClient = useQueryClient()
  const writePending = useRef(false)
  const invalidateRecurring = () => queryClient.invalidateQueries({ predicate: (query) => isRecurringAffectedQuery(query.queryKey, runtime.epochId) })
  const refreshCommittedRecurring = () => { void invalidateRecurring() }

  return useMutation({
    retry: false,
    mutationFn: async (mutation: RecurringMutation) => {
      if (writePending.current) throw new Error('A recurring change is already pending.')
      writePending.current = true
      try {
        if (mutation.kind === 'detect') {
          let refresh: Promise<unknown> | undefined
          const response = await runtime.apiClient.write(recurringDetectionEndpoint, {
            commit: () => { refresh = invalidateRecurring() },
          })
          await refresh
          return response
        }
        if (mutation.kind === 'confirm') {
          return await runtime.apiClient.write(createConfirmRecurringEndpoint(mutation.id), { commit: refreshCommittedRecurring })
        }
        if (mutation.kind === 'dismiss') {
          return await runtime.apiClient.write(createDismissRecurringEndpoint(mutation.id), { commit: refreshCommittedRecurring })
        }
        const applyReturnedSeries = (id: number, response: { recurringSeries: RecurringItemDto }) => {
          queryClient.setQueriesData<{ items: RecurringItemDto[] }>({ queryKey: recurringItemsKey(runtime.epochId) }, (current) => current
            ? { items: current.items.map((item) => item.recurringSeriesKey === id ? response.recurringSeries : item) }
            : current)
          refreshCommittedRecurring()
        }
        if (mutation.kind === 'restore') {
          const body = recurringRestoreSchema.parse({ status: 'confirmed' })
          return await runtime.apiClient.write(createUpdateRecurringEndpoint(mutation.id), {
            body,
            commit: (response) => applyReturnedSeries(mutation.id, response),
          })
        }
        const update = mutation
        const body = recurringMetadataSchema.parse(update.metadata)
        return await runtime.apiClient.write(createUpdateRecurringEndpoint(mutation.id), {
          body,
          commit: (response) => applyReturnedSeries(update.id, response),
        })
      } finally {
        writePending.current = false
      }
    },
  })
}
