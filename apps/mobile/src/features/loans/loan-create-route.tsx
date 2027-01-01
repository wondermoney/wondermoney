import { type Href, useRouter } from 'expo-router'
import { useState } from 'react'

import { useAccounts } from '@/features/accounts/use-accounts'
import { useManualAssets } from '@/features/manual-assets/use-manual-assets'
import { mayHaveBeenSaved } from '@/lib/api/errors'
import { useSaveCheck } from '@/lib/api/use-save-check'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'

import { LoanCreateScreen } from './loan-create-screen'
import { securedAssetOptions } from './loan-secured-asset'
import type { LoanCreateWrite } from './loans-contract'
import { useLoanCurrencies } from './use-loan-currencies'
import { classifyLoanCreateFailure, useCreateLoan, type LoanCreateFailure } from './use-create-loan'

export function LoanCreateRoute() {
  const router = useRouter()
  const accounts = useAccounts()
  const currencies = useLoanCurrencies()
  const mutation = useCreateLoan()
  const saveCheck = useSaveCheck()
  // Optional: the form leaves "Secured against" out until the assets load, and never waits for them.
  const assets = useManualAssets()
  const [outcome, setOutcome] = useState<LoanCreateFailure | null>(null)

  const guard = useDiscardGuard({ busy: mutation.isPending })
  const back = () => router.replace('/loans' as Href)

  return <LoanCreateScreen
    defaultCurrency={accounts.data?.currencyCode}
    currencies={currencies.data?.currencies ?? []}
    loading={currencies.isLoading}
    metadataError={!currencies.isLoading && !currencies.data}
    pending={mutation.isPending}
    saveCheck={saveCheck}
    outcome={outcome}
    securedAssets={securedAssetOptions(assets.data?.assets, null)}
    onDirtyChange={guard.setDirty}
    onBack={() => void guard.leave(back)}
    onRetryMetadata={async () => { await currencies.refetch() }}
    onCreate={async (value: LoanCreateWrite) => {
      setOutcome(null)
      try {
        await saveCheck.watch(() => mutation.mutateAsync(value), () => mutation.isSaved(value))
        guard.release()
        back()
      } catch (error) {
        if (!mayHaveBeenSaved(error)) setOutcome(classifyLoanCreateFailure(error))
      }
    }}
  />
}
