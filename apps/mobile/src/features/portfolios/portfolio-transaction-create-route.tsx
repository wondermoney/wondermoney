import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useColorScheme } from 'react-native'

import { BackControl } from '@/components/ui/back-control'
import { FailureState } from '@/features/accounts/screen-states'
import { mayHaveBeenSaved } from '@/lib/api/errors'
import { useSaveCheck } from '@/lib/api/use-save-check'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'

import { PortfolioTransactionCreateScreen, type PortfolioTransactionCreateDraftState } from './portfolio-transaction-create-screen'
import { isManuallyCreatableTransactionType, parsePortfolioId } from './portfolios-contract'
import { classifyCreatePortfolioTransactionFailure, useCreatePortfolioTransaction, type CreatePortfolioTransactionFailure } from './use-create-portfolio-transaction'
import { useHeldCertificates } from './use-held-certificates'
import { usePortfolioCurrencies } from './use-portfolio-currencies'
import { usePortfolioMetadata } from './use-portfolio-metadata'
import { usePortfolioTransactionTypes } from './use-portfolio-transaction-types'

export function PortfolioTransactionCreateRoute() {
  const params = useLocalSearchParams<{ portfolioId?: string | string[] }>()
  const portfolioId = parsePortfolioId(params.portfolioId)
  const router = useRouter()
  const { t } = useTranslation()
  const palette = themeTokens.colors[useColorScheme() === 'dark' ? 'dark' : 'light']
  const metadata = usePortfolioMetadata(portfolioId)
  const currencies = usePortfolioCurrencies()
  const transactionTypes = usePortfolioTransactionTypes()
  const heldCertificates = useHeldCertificates(portfolioId)
  const create = useCreatePortfolioTransaction(portfolioId ?? 1)
  const [outcome, setOutcome] = useState<CreatePortfolioTransactionFailure | null>(null)
  const saving = useRef(false)
  const saveCheck = useSaveCheck()
  const guard = useDiscardGuard({ busy: create.isPending })

  const back = () => {
    if (portfolioId === null || metadata.isNotFound) { router.replace('/portfolio' as Href); return }
    router.replace({ pathname: '/portfolio/[portfolioId]/activity', params: { portfolioId: String(portfolioId) } } as Href)
  }

  const queries = [metadata, currencies, transactionTypes]
  if (queries.some((query) => query.isAccessTransition)) return null

  if (portfolioId === null || metadata.isNotFound) {
    return (
      <FailureState
        title={t('portfolioTransactionCreate.states.invalidIdTitle')}
        message={t('portfolioTransactionCreate.states.invalidIdMessage')}
        header={<BackControl fallback="/portfolio" label={t('portfolioTransactionCreate.back')} onPress={back} />}
      />
    )
  }

  const failedReads = queries.filter((query) => !query.data && !query.isPending)
  const metadataError = failedReads.length > 0
  const loading = !metadataError && queries.some((query) => query.isPending)
  const selectableTypes = (transactionTypes.data?.transactionTypes ?? []).filter((type) => isManuallyCreatableTransactionType(type.name))
  const portfolioCurrencyCode = metadata.data?.portfolio.currencyKey.code
  const defaultCurrencyId = currencies.data?.currencies.find((currency) => currency.code === portfolioCurrencyCode)?.currencyKey ?? null

  return (
    <PortfolioTransactionCreateScreen
      portfolioId={portfolioId}
      heldCertificates={heldCertificates}
      transactionTypes={selectableTypes}
      currencies={currencies.data?.currencies ?? []}
      defaultCurrencyId={defaultCurrencyId}
      loading={loading}
      metadataError={metadataError}
      retryingMetadata={failedReads.some((query) => query.isFetching)}
      pending={create.isPending}
      saveCheck={saveCheck}
      outcome={outcome}
      palette={palette}
      onDirtyChange={guard.setDirty}
      onBack={() => void guard.leave(back)}
      onRetryMetadata={async () => { await Promise.all(failedReads.map((query) => query.refetch())) }}
      onCreate={async (draft: PortfolioTransactionCreateDraftState) => {
        if (saving.current || create.isPending || loading || metadataError) return
        saving.current = true
        setOutcome(null)
        try {
          await saveCheck.watch(() => create.mutateAsync(draft), () => create.isSaved(draft))
          guard.release()
          back()
        } catch (error) {
          saving.current = false
          if (!mayHaveBeenSaved(error)) setOutcome(classifyCreatePortfolioTransactionFailure(error))
        }
      }}
    />
  )
}
