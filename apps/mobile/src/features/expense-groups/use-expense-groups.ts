import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { refreshAfterTransactionChange } from '@/features/transactions/transaction-changes'
import { ApiError, mayHaveBeenSaved } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'
import type { KeyedWriteEndpoint } from '@/lib/api/runtime-schema'

import {
  createAddGroupMemberEndpoint,
  createDeleteExpenseGroupEndpoint,
  createDeleteSettlementEndpoint,
  createExpenseGroupDetailEndpoint,
  createExpenseGroupEndpoint,
  createGroupBalancesEndpoint,
  createGroupExpenseEndpoint,
  createGroupExpensesEndpoint,
  createGroupSettlementsEndpoint,
  createRecordSettlementEndpoint,
  createRemoveGroupMemberEndpoint,
  createSettlementSuggestionsEndpoint,
  createShareExpenseEndpoint,
  createUnshareExpenseEndpoint,
  createUpdateExpenseGroupEndpoint,
  createUpdateGroupMemberEndpoint,
  expenseGroupsEndpoint,
  freezeCreateGroup,
  freezeRecordSettlement,
  freezeShareExpense,
  type CreateGroupDraft,
  type MemberPayload,
  type RecordSettlementDraft,
  type ShareExpensePayload,
  type UpdateGroupPayload,
  type UpdatePersonPayload,
} from './expense-groups-contract'
import {
  expenseGroupBalancesKey,
  expenseGroupExpenseKey,
  expenseGroupExpensesKey,
  expenseGroupKey,
  expenseGroupSettlementsKey,
  expenseGroupsListKey,
  expenseGroupsRootKey,
  settlementSuggestionsKey,
} from './query-keys'

const validId = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

const readOptions = { retry: false, refetchOnReconnect: false, refetchOnWindowFocus: false } as const

function useRuntime(name: string) {
  const context = useProductRuntime()
  if (!context.runtime) throw new Error(`${name} requires an authenticated runtime`)
  return { runtime: context.runtime, blockAccess: context.blockAccess }
}

/** The household's groups, newest first, with the reader's balance in each. */
export function useExpenseGroups({ enabled = true }: Readonly<{ enabled?: boolean }> = {}) {
  const { runtime } = useRuntime('useExpenseGroups')
  return useQuery({
    queryKey: expenseGroupsListKey(runtime.epochId),
    queryFn: () => runtime.apiClient.read(expenseGroupsEndpoint),
    enabled,
    ...readOptions,
  })
}

export function useExpenseGroup(groupId: number | null) {
  const { runtime } = useRuntime('useExpenseGroup')
  return useQuery({
    queryKey: expenseGroupKey(runtime.epochId, groupId ?? 0),
    queryFn: () => runtime.apiClient.read(createExpenseGroupDetailEndpoint(groupId!)),
    enabled: validId(groupId),
    ...readOptions,
  })
}

export function useGroupBalances(groupId: number | null) {
  const { runtime } = useRuntime('useGroupBalances')
  return useQuery({
    queryKey: expenseGroupBalancesKey(runtime.epochId, groupId ?? 0),
    queryFn: () => runtime.apiClient.read(createGroupBalancesEndpoint(groupId!)),
    enabled: validId(groupId),
    ...readOptions,
  })
}

export function useGroupExpenses(groupId: number | null) {
  const { runtime } = useRuntime('useGroupExpenses')
  return useQuery({
    queryKey: expenseGroupExpensesKey(runtime.epochId, groupId ?? 0),
    queryFn: () => runtime.apiClient.read(createGroupExpensesEndpoint(groupId!)),
    enabled: validId(groupId),
    ...readOptions,
  })
}

/** How one transaction is shared in a group (its payer, method and shares). */
export function useGroupExpense(groupId: number | null, transactionId: number) {
  const { runtime } = useRuntime('useGroupExpense')
  return useQuery({
    queryKey: expenseGroupExpenseKey(runtime.epochId, groupId ?? 0, transactionId),
    queryFn: () => runtime.apiClient.read(createGroupExpenseEndpoint(groupId!, transactionId)),
    enabled: validId(groupId) && validId(transactionId),
    ...readOptions,
  })
}

export function useGroupSettlements(groupId: number | null) {
  const { runtime } = useRuntime('useGroupSettlements')
  return useQuery({
    queryKey: expenseGroupSettlementsKey(runtime.epochId, groupId ?? 0),
    queryFn: () => runtime.apiClient.read(createGroupSettlementsEndpoint(groupId!)),
    enabled: validId(groupId),
    ...readOptions,
  })
}

/** Transactions that could be the money behind a settlement; off until both people are chosen. */
export function useSettlementSuggestions(groupId: number, query: Readonly<{ fromMemberId: number | null; toMemberId: number | null; currencyCode: string; search: string }>, enabled: boolean) {
  const { runtime } = useRuntime('useSettlementSuggestions')
  const ready = enabled && validId(query.fromMemberId) && validId(query.toMemberId) && query.fromMemberId !== query.toMemberId
  return useQuery({
    queryKey: settlementSuggestionsKey(runtime.epochId, groupId, { fromMemberId: query.fromMemberId ?? 0, toMemberId: query.toMemberId ?? 0, currencyCode: query.currencyCode, search: query.search }),
    queryFn: () => runtime.apiClient.read(createSettlementSuggestionsEndpoint(groupId, {
      fromMemberId: query.fromMemberId!,
      toMemberId: query.toMemberId!,
      currencyCode: query.currencyCode,
      search: query.search,
    })),
    enabled: ready,
    ...readOptions,
    placeholderData: (previous) => previous,
  })
}

/** Sends a write that adds something to the groups. */
type AddToGroups = <Value>(endpoint: KeyedWriteEndpoint<Value>, body: unknown) => Promise<Value>

/**
 * One mutation shape for every group write, one at a time. A `share` write (an expense shared, a
 * settlement, or either removed) also changes what the household spent or earned. A `person` write
 * (a new name or email) changes no money, but the transactions carry the name of each person who
 * shares them. A `group` write (the group itself, someone added or removed) only changes the
 * groups, since the API refuses to remove a group or a member with money in it.
 */
function useGroupWrite<Input, Value>(name: string, changes: 'group' | 'person' | 'share', run: (runtime: NonNullable<ReturnType<typeof useProductRuntime>['runtime']>, input: Input, commit: () => void, add: AddToGroups) => Promise<Value>) {
  const { runtime, blockAccess } = useRuntime(name)
  const queryClient = useQueryClient()
  const keyedWrite = useKeyedWrite()
  const inFlight = useRef(false)
  const refresh = (epochId: number) => {
    if (changes === 'share') return refreshAfterTransactionChange(queryClient, epochId, 'group-share')
    void queryClient.invalidateQueries({ queryKey: expenseGroupsRootKey(epochId) })
    if (changes === 'person') refreshAfterTransactionChange(queryClient, epochId, 'labels')
  }
  return useMutation({
    retry: 0,
    mutationFn: async (input: Input) => {
      if (inFlight.current) throw new Error('A group change is already pending.')
      inFlight.current = true
      try {
        const commit = () => refresh(runtime.epochId)
        return await run(runtime, input, commit, (endpoint, body) => (
          keyedWrite(runtime.apiClient, endpoint, { body, commit, lists: [expenseGroupsRootKey(runtime.epochId)] })
        ))
      } catch (error) {
        if (mayHaveBeenSaved(error)) refresh(runtime.epochId)
        throw error
      } finally {
        inFlight.current = false
      }
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}

/**
 * What the server has now, for a write that adds something and was never answered: sent again, it
 * would add another. Each says whether what was sent is there.
 */
export function useSavedInGroups() {
  const { runtime } = useRuntime('useSavedInGroups')
  const queryClient = useQueryClient()
  const found = (saved: boolean) => {
    if (saved) refreshAfterTransactionChange(queryClient, runtime.epochId, 'group-share')
    return saved
  }
  return {
    group: async ({ name }: CreateGroupDraft) => {
      const { groups } = await runtime.apiClient.read(expenseGroupsEndpoint)
      return found(groups.some((group) => group.name.trim() === name.trim()))
    },
    member: async (groupId: number, member: MemberPayload) => {
      const { group } = await runtime.apiClient.read(createExpenseGroupDetailEndpoint(groupId))
      return found(group.members.some((item) => (
        member.householdMemberId === undefined ? item.name.trim() === member.name.trim() : item.appuserKey === member.householdMemberId
      )))
    },
    settlement: async (groupId: number, draft: RecordSettlementDraft) => {
      const sent = freezeRecordSettlement(draft)
      const { settlements } = await runtime.apiClient.read(createGroupSettlementsEndpoint(groupId))
      return found(settlements.some((item) => item.fromMemberKey === sent.fromMemberId && item.toMemberKey === sent.toMemberId
        && item.amount === sent.amount && item.currencyCode === sent.currencyCode && item.settledOn === sent.settledOn))
    },
  }
}

export function useCreateExpenseGroup() {
  return useGroupWrite('useCreateExpenseGroup', 'group', (_runtime, draft: CreateGroupDraft, _commit, add) => (
    add(createExpenseGroupEndpoint, freezeCreateGroup(draft))
  ))
}

export function useUpdateExpenseGroup() {
  return useGroupWrite('useUpdateExpenseGroup', 'group', (runtime, input: Readonly<{ groupId: number; archived?: boolean } & UpdateGroupPayload>, commit) => {
    const { groupId, ...body } = input
    return runtime.apiClient.write(createUpdateExpenseGroupEndpoint(groupId), { body, commit })
  })
}

export function useDeleteExpenseGroup() {
  return useGroupWrite('useDeleteExpenseGroup', 'group', (runtime, groupId: number, commit) => (
    runtime.apiClient.write(createDeleteExpenseGroupEndpoint(groupId), { commit })
  ))
}

export function useAddGroupMember() {
  return useGroupWrite('useAddGroupMember', 'group', (_runtime, input: Readonly<{ groupId: number; member: MemberPayload }>, _commit, add) => (
    add(createAddGroupMemberEndpoint(input.groupId), input.member)
  ))
}

export function useUpdateGroupMember() {
  return useGroupWrite('useUpdateGroupMember', 'person', (runtime, input: Readonly<{ groupId: number; memberId: number; person: UpdatePersonPayload }>, commit) => (
    runtime.apiClient.write(createUpdateGroupMemberEndpoint(input.groupId, input.memberId), { body: input.person, commit })
  ))
}

export function useRemoveGroupMember() {
  return useGroupWrite('useRemoveGroupMember', 'group', (runtime, input: Readonly<{ groupId: number; memberId: number }>, commit) => (
    runtime.apiClient.write(createRemoveGroupMemberEndpoint(input.groupId, input.memberId), { commit })
  ))
}

export function useShareExpense() {
  return useGroupWrite('useShareExpense', 'share', (runtime, input: Readonly<{ groupId: number; share: ShareExpensePayload }>, commit) => (
    runtime.apiClient.write(createShareExpenseEndpoint(input.groupId), { body: freezeShareExpense(input.share), commit })
  ))
}

export function useUnshareExpense() {
  return useGroupWrite('useUnshareExpense', 'share', (runtime, input: Readonly<{ groupId: number; transactionId: number }>, commit) => (
    runtime.apiClient.write(createUnshareExpenseEndpoint(input.groupId, input.transactionId), { commit })
  ))
}

export function useRecordSettlement() {
  return useGroupWrite('useRecordSettlement', 'share', (_runtime, input: Readonly<{ groupId: number; settlement: RecordSettlementDraft }>, _commit, add) => (
    add(createRecordSettlementEndpoint(input.groupId), freezeRecordSettlement(input.settlement))
  ))
}

export function useDeleteSettlement() {
  return useGroupWrite('useDeleteSettlement', 'share', (runtime, input: Readonly<{ groupId: number; settlementId: number }>, commit) => (
    runtime.apiClient.write(createDeleteSettlementEndpoint(input.groupId, input.settlementId), { commit })
  ))
}
