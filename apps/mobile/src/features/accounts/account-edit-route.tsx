import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo } from 'react-native'

import { useHouseholdMembers } from '@/features/household/use-household-members'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { ApiError } from '@/lib/api/errors'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'

import { AccountEditScreen, type AccountEditViewState } from './account-edit-screen'
import type { AccountOwnershipViewState } from './account-ownership-section'
import type { AccountSharingViewState } from './account-sharing-section'
import { parseAccountId } from './accounts-contract'
import { useAccount } from './use-account'
import { useAccountDeleteMutation } from './use-account-delete-mutation'
import { useAccountMetadataMutation } from './use-account-metadata-mutation'
import { useAccountOwnership, useAccountOwnershipMutation } from './use-account-ownership'
import { useAccountShares, useAccountSharesMutation } from './use-account-shares'
import { useCreditCardMutation } from './use-credit-card-mutation'

export function AccountEditRoute() {
  const { t } = useTranslation()
  const params = useLocalSearchParams<{ accountId?: string | string[] }>()
  const accountId = parseAccountId(params.accountId)
  const detail = useAccount(accountId)
  const mutation = useAccountMetadataMutation()
  const creditCardMutation = useCreditCardMutation()
  const deleteMutation = useAccountDeleteMutation()
  const shares = useAccountShares(accountId)
  const sharesMutation = useAccountSharesMutation()
  const members = useHouseholdMembers()
  const ownershipRead = useAccountOwnership(accountId, { enabled: members.multiMember })
  const ownershipMutation = useAccountOwnershipMutation()
  const { access: writeAccess } = useHouseholdWriteAccess()
  const router = useRouter()
  const guard = useDiscardGuard({ busy: mutation.isPending || creditCardMutation.isPending || deleteMutation.isPending || sharesMutation.isPending || ownershipMutation.isPending, copy: 'accountEdit' })
  // The household owner can hide another member's account from themselves.
  const hiddenFromViewer = useRef(false)
  let state: AccountEditViewState

  if (detail.isInvalidId) state = { status: 'invalid-id' }
  else if (detail.isAccessTransition) state = { status: 'access-transition' }
  else if (detail.isLoading) state = { status: 'loading' }
  else if (detail.data) {
    state = {
      status: detail.isRefreshFailure ? 'refresh-error' : 'loaded',
      model: {
        id: detail.data.account.accountKey,
        name: detail.data.account.accountName ?? '',
        isPrivate: detail.data.account.isPrivate,
        isOwnedByViewer: detail.data.account.isOwnedByViewer,
        ...(detail.data.account.isJoint === undefined ? {} : { isJoint: detail.data.account.isJoint }),
        creditCard: detail.data.account.creditCard ?? null,
        cardChangesDates: detail.data.account.source === 'open_banking' && detail.data.account.accountType !== 'CREDIT_CARD',
        myAccess: detail.data.account.myAccess,
      },
      refreshing: detail.isRefreshing,
    }
  } else if (detail.isNotFound) state = { status: 'not-found' }
  else if (detail.error instanceof ApiError && detail.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }

  const sharing: AccountSharingViewState = shares.data
    ? { status: 'loaded', shares: shares.data, isOld: !shares.isFetchedAfterMount }
    : shares.isUnsupported ? { status: 'unsupported' }
      : shares.isLoading ? { status: 'loading' } : { status: 'error' }

  const ownership: AccountOwnershipViewState = !members.multiMember || ownershipRead.isUnsupported ? { status: 'hidden' }
    : ownershipRead.data ? { status: 'loaded', ownership: ownershipRead.data }
      : ownershipRead.isLoading ? { status: 'loading' } : { status: 'error' }

  const back = () => accountId === null || hiddenFromViewer.current
    ? router.replace('/accounts' as Href)
    : router.replace({ pathname: '/accounts/[accountId]', params: { accountId: String(accountId) } })

  return <AccountEditScreen
    state={state}
    onDirtyChange={guard.setDirty}
    onBack={() => void guard.leave(back)}
    onRetry={async () => { await detail.refetch() }}
    pending={mutation.isPending}
    creditCardPending={creditCardMutation.isPending}
    deletePending={deleteMutation.isPending}
    sharing={sharing}
    sharingPending={sharesMutation.isPending}
    onRetrySharing={() => { void shares.refetch() }}
    onSaveSharing={async (value) => {
      if (accountId === null) return
      const saved = await sharesMutation.mutateAsync({ accountId, value })
      hiddenFromViewer.current = saved.members.some((member) => member.appuserKey === members.viewerAppuserKey && member.access === 'hidden')
    }}
    ownership={ownership}
    ownershipPending={ownershipMutation.isPending}
    onRetryOwnership={() => { void ownershipRead.refetch() }}
    onSaveOwnership={writeAccess === 'allowed' ? async (value) => {
      if (accountId === null) return
      await ownershipMutation.mutateAsync({ accountId, value })
    } : undefined}
    multiMember={members.multiMember}
    onSaveAccount={async (value) => { if (accountId === null) return; await mutation.mutateAsync({ accountId, value }) }}
    onSaveCreditCard={async (value, cycleChanged) => { if (accountId === null) return; await creditCardMutation.mutateAsync({ accountId, value, cycleChanged }) }}
    onSaved={() => {
      guard.release()
      // The form closes on a save. Queued, so that the page it closes to doesn't cut it off.
      AccessibilityInfo.announceForAccessibilityWithOptions(t('accountEdit.saved'), { queue: true })
      back()
    }}
    onDeleteAccount={async () => { if (accountId === null) return; await deleteMutation.mutateAsync(accountId); guard.release(); router.replace('/accounts' as Href) }}
  />
}
