import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo } from 'react-native'

import { useManualAssets } from '@/features/manual-assets/use-manual-assets'
import { ApiError } from '@/lib/api/errors'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'

import { LoanEditScreen, type LoanEditViewState } from './loan-edit-screen'
import { securedAssetOptions } from './loan-secured-asset'
import { parseLoanId, type LoanDto } from './loans-contract'
import { useLoan } from './use-loan'
import { useLoanMetadataMutation } from './use-loan-metadata-mutation'

export function LoanEditRoute() {
  const { t } = useTranslation()
  const params = useLocalSearchParams<{ loanId?: string | string[] }>()
  const loanId = parseLoanId(params.loanId)
  const detail = useLoan(loanId)
  const mutation = useLoanMetadataMutation()
  // The "Secured against" choices. Until (or unless) they load, the form still shows the current link.
  const assets = useManualAssets()
  const router = useRouter()
  let state: LoanEditViewState

  const toModel = (loan: LoanDto) => ({
    id: loan.loanKey,
    name: loan.name,
    providerName: loan.providerName ?? null,
    notes: loan.notes ?? null,
    includeInNetWorth: loan.includeInNetWorth,
    type: loan.type,
    amortizationMethod: loan.amortizationMethod,
    originalPrincipal: loan.originalPrincipal,
    rateType: loan.rateType,
    maturityDate: loan.maturityDate?.slice(0, 10),
    openingPrincipalBalance: loan.openingPrincipalBalance,
    // The API may send the date as an ISO datetime; the form edits a date
    // (YYYY-MM-DD), read in UTC as the detail screen shows it.
    openingBalanceDate: loan.openingBalanceDate.slice(0, 10),
    currencyCode: loan.currency.code,
    regularPaymentAmount: loan.regularPaymentAmount ?? null,
    paymentDayOfMonth: loan.paymentDayOfMonth ?? null,
    annualInterestRateBps: loan.initialAnnualInterestRateBps !== undefined ? loan.initialAnnualInterestRateBps : loan.annualInterestRateBps ?? null,
    termMonths: loan.termMonths ?? null,
    securedAssetKey: loan.securedAsset?.key ?? null,
  })

  if (detail.isInvalidId) state = { status: 'invalid-route' }
  else if (detail.isAccessTransition) state = { status: 'access-transition' }
  else if (detail.isLoading) state = { status: 'loading' }
  else if (detail.data) {
    state = {
      status: detail.isRefreshFailure ? 'refresh-error' : 'loaded',
      model: toModel(detail.data.loan),
      refreshing: detail.isRefreshing,
    }
  } else if (detail.isNotFound) state = { status: 'not-found' }
  else if (detail.error instanceof ApiError && detail.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }

  const back = () => loanId === null
    ? router.replace('/loans' as Href)
    : router.replace({ pathname: '/loans/[loanId]', params: { loanId: String(loanId) } })

  const pending = loanId !== null && mutation.isLoanPending(loanId)
  const guard = useDiscardGuard({ busy: pending, copy: 'loanEdit' })
  const refreshRequired = loanId !== null && mutation.requiresAuthoritativeRefresh(loanId)
  return <LoanEditScreen
    state={state}
    onDirtyChange={guard.setDirty}
    onBack={() => void guard.leave(back)}
    onRetry={async () => { await detail.refetch() }}
    onRefreshAuthoritative={async () => {
      if (loanId === null) return null
      const result = await detail.refetch()
      if (result.error || !result.data) return null
      mutation.markAuthoritativeRefresh(loanId)
      return toModel(result.data.loan)
    }}
    pending={pending}
    refreshRequired={refreshRequired}
    securedAssets={securedAssetOptions(assets.data?.assets, detail.data?.loan.securedAsset)}
    onSaveLoan={async (value) => { if (loanId === null) return; await mutation.mutateAsync({ loanId, value }) }}
    onDetailsSaved={(confirming) => {
      // The form closes on a save. Queued, so that the page it closes to doesn't cut it off.
      AccessibilityInfo.announceForAccessibilityWithOptions(t('loanEdit.saved'), { queue: true })
      if (confirming) return
      guard.release()
      back()
    }}
  />
}
