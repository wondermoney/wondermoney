import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useColorScheme } from 'react-native'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useAccounts } from '@/features/accounts/use-accounts'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'

import { PortfolioFailure, PortfolioLoading } from './portfolio-screen-parts'
import { reconcilePortfolioSettings, type PortfolioSettingsReconciliation } from './portfolio-settings-reconciliation'
import { PortfolioSettingsScreen } from './portfolio-settings-screen'
import { parsePortfolioId, type PortfolioResponseDto, type PortfolioSettingsWrite } from './portfolios-contract'
import { useDeletePortfolio } from './use-delete-portfolio'
import { classifyPortfolioLinkFailure } from './use-portfolio-account-link'
import { classifyPortfolioSettingsFailure, usePortfolioSettings, type PortfolioSettingsFailure } from './use-portfolio-settings'
import { usePortfolioMetadata } from './use-portfolio-metadata'

export function PortfolioSettingsRoute() {
  const params = useLocalSearchParams<{ portfolioId?: string | string[] }>()
  const portfolioId = parsePortfolioId(params.portfolioId)
  const detail = usePortfolioMetadata(portfolioId)
  const mutation = usePortfolioSettings(portfolioId ?? 1)
  const deletion = useDeletePortfolio()
  const { access } = useHouseholdWriteAccess()
  // The accounts this member can see, for the link picker. The form opens without them.
  const accounts = useAccounts()
  const router = useRouter()
  const { signOut } = useProductRuntime()
  const { t } = useTranslation()
  const palette = themeTokens.colors[useColorScheme() === 'dark' ? 'dark' : 'light']
  const autoReconciledPayload = useRef<Readonly<PortfolioSettingsWrite> | null>(null)
  const [fallbackPortfolio, setFallbackPortfolio] = useState<PortfolioResponseDto['portfolio'] | null>(() => detail.data?.portfolio.portfolioKey === portfolioId ? detail.data.portfolio : null)
  const [failure, setFailure] = useState<PortfolioSettingsFailure | null>(null)
  const [linkHolder, setLinkHolder] = useState<string | null>(null)
  const [reconciling, setReconciling] = useState(false)
  const [reconciliation, setReconciliation] = useState<PortfolioSettingsReconciliation | null>(null)
  /** What a lost save had in it that turned out not to be saved: the form opens with it again. */
  const [unsaved, setUnsaved] = useState<Readonly<PortfolioSettingsWrite> | null>(null)

  const guard = useDiscardGuard({ busy: mutation.isPending || deletion.isPending })

  const back = () => void guard.leave(() => {
    if (portfolioId === null) router.replace('/portfolio' as Href)
    else router.replace({ pathname: '/portfolio/[portfolioId]', params: { portfolioId: String(portfolioId) } } as Href)
  })

  const reconcile = async () => {
    const retained = mutation.unknownOutcome?.payload
    if (reconciling || portfolioId === null || !retained) return
    setReconciling(true)
    setReconciliation(null)
    try {
      const result = await detail.refetch()
      if (result.error || !result.data) throw result.error ?? new Error('Portfolio detail was unavailable')
      const outcome = reconcilePortfolioSettings(portfolioId, retained, result.data)
      setReconciliation(outcome)
      if (outcome === 'applied') {
        setUnsaved(null)
        mutation.acknowledgeReconciliation('applied')
        setFailure(null)
      }
    } catch {
      setReconciliation('uncertain')
    } finally {
      setReconciling(false)
    }
  }

  useEffect(() => {
    const retained = mutation.unknownOutcome?.payload ?? null
    if (!retained) {
      autoReconciledPayload.current = null
      return
    }
    if (autoReconciledPayload.current === retained) return
    autoReconciledPayload.current = retained
    void reconcile()
  })

  if (detail.isAccessTransition) return null
  const detailMismatched = detail.data !== undefined && detail.data.portfolio.portfolioKey !== portfolioId
  const portfolio = detail.data && !detailMismatched
    ? detail.data.portfolio
    : mutation.unknownOutcome ? fallbackPortfolio : null
  if (detail.isInvalidId || (!portfolio && (detail.isNotFound || detail.isInvalidResponse || detailMismatched || (!detail.data && detail.error)))) {
    const key = detail.isInvalidId ? 'invalidId' : detail.isNotFound ? 'notFound' : detail.isInvalidResponse || detailMismatched ? 'invalidResponse' : 'error'
    return <PortfolioFailure title={t(`portfolioSettings.states.${key}Title`)} message={t(`portfolioSettings.states.${key}Message`)} retryLabel={t('common.retry')} signOutLabel={t('common.signOut')} backLabel={t('portfolioSettings.back')} onRetry={detail.refetch} onSignOut={signOut} onBack={back} canRetry={!detail.isInvalidId && !detail.isNotFound} palette={palette} />
  }
  if (!portfolio) return <PortfolioLoading label={t('portfolioSettings.states.loadingTitle')} palette={palette} onBack={back} backLabel={t('portfolioSettings.back')} />

  return (
    <PortfolioSettingsScreen
      key={`${portfolio.portfolioKey}:${mutation.unknownOutcome ? 'unknown' : unsaved ? 'unsaved' : 'authoritative'}`}
      model={{ id: portfolio.portfolioKey, name: portfolio.name, description: portfolio.description ?? null, currency: portfolio.currencyKey.code, benchmarkSymbol: portfolio.benchmarkSymbol ?? null, excluded: portfolio.excluded ?? false, targetAllocation: portfolio.targetAllocation ?? null, accountLink: portfolio.accountLink ?? null }}
      accounts={accounts.data?.accounts ?? []}
      pending={mutation.isPending || deletion.isPending}
      deleteFailed={deletion.isError}
      onDelete={access !== 'allowed' ? undefined : () => deletion.mutate(portfolio.portfolioKey, { onSuccess: () => {
        guard.release()
        router.replace('/portfolio' as Href)
      } })}
      failure={failure}
      linkHolder={linkHolder}
      unknownPayload={mutation.unknownOutcome?.payload ?? null}
      unsaved={unsaved}
      reconciling={reconciling}
      reconciliation={reconciliation}
      onDirtyChange={guard.setDirty}
      onBack={back}
      onReconcile={reconcile}
      onAcknowledgeReconciliation={() => {
        if (reconciliation !== 'not-applied') return
        setUnsaved(mutation.unknownOutcome?.payload ?? null)
        mutation.acknowledgeReconciliation('not-applied')
        setReconciliation(null)
        setFailure(null)
      }}
      onDismissApplied={() => setReconciliation(null)}
      onSave={async (value: PortfolioSettingsWrite) => {
        setFallbackPortfolio(portfolio)
        setFailure(null)
        setLinkHolder(null)
        setReconciliation(null)
        try {
          const response = await mutation.mutateAsync(value)
          if (response.portfolio.portfolioKey !== portfolio.portfolioKey) throw new Error('Mismatched portfolio detail')
          guard.release()
          router.replace({ pathname: '/portfolio/[portfolioId]', params: { portfolioId: String(portfolio.portfolioKey) } } as Href)
        } catch (error) {
          setFailure(classifyPortfolioSettingsFailure(error, value))
          setLinkHolder(classifyPortfolioLinkFailure(error).holder)
        }
      }}
    />
  )
}
