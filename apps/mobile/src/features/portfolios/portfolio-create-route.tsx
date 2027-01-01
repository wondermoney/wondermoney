import { useQueryClient } from '@tanstack/react-query'
import { type Href, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, useColorScheme, View } from 'react-native'

import { BackControl } from '@/components/ui/back-control'
import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { useAccounts } from '@/features/accounts/use-accounts'
import { viewerCurrencyCode } from '@/features/accounts/viewer-currency'
import { ApiError } from '@/lib/api/errors'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'

import { selectPortfolioDefaultCurrency } from './portfolio-create-default'
import { PortfolioButton } from './portfolio-form-parts'
import { PortfolioCreateScreen } from './portfolio-create-screen'
import { createPortfolioEndpoint, type AggregateDashboardResponseDto, type PortfolioCreateWrite } from './portfolios-contract'
import { aggregatePortfolioDashboardKey, portfolioKey } from './query-keys'
import { classifyPortfolioCreateFailure, useCreatePortfolio, type PortfolioCreateFailure } from './use-create-portfolio'
import { usePortfolioCurrencies } from './use-portfolio-currencies'

export function PortfolioCreateRoute() {
  const { runtime, blockAccess } = useProductRuntime(); if (!runtime) throw new Error('PortfolioCreateRoute requires an authenticated runtime')
  const currencies = usePortfolioCurrencies(); const accounts = useAccounts(); const create = useCreatePortfolio(); const queryClient = useQueryClient(); const router = useRouter()
  const submissionLock = useRef(false); const detailLock = useRef(false); const didNavigate = useRef(false); const unknownRefreshAttempted = useRef(false); const confirmedPayload = useRef<Readonly<PortfolioCreateWrite> | null>(null)
  const [failure, setFailure] = useState<PortfolioCreateFailure | null>(null); const [confirmedPortfolioId, setConfirmedPortfolioId] = useState<number | null>(null); const [detailState, setDetailState] = useState<'idle' | 'loading' | 'unavailable'>('idle'); const [refreshingList, setRefreshingList] = useState(false); const [listRefreshFailed, setListRefreshFailed] = useState(false)
  // What may have been created stays on the page until the person goes on to another. The form keeps what was typed,
  // also when the currencies are only loaded after that.
  const [lost, setLost] = useState(create.unknownOutcome?.payload ?? null)
  const [draft, setDraft] = useState<Readonly<PortfolioCreateWrite> | null>(null)
  const [listRead, setListRead] = useState(false)
  const [navigationLocked, setNavigationLocked] = useState(false)
  const guard = useDiscardGuard({ busy: navigationLocked || create.isPending })
  const refreshList = async () => { if (refreshingList) return; setRefreshingList(true); setListRefreshFailed(false); setListRead(false); try { await create.checkPortfolios(); setListRead(true) } catch (error) { if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required'); setListRefreshFailed(true) } finally { setRefreshingList(false) } }
  useEffect(() => { if (!create.unknownOutcome || unknownRefreshAttempted.current) return; unknownRefreshAttempted.current = true; void refreshList() })
  const loadCanonicalDetail = async (portfolioId: number, payload: Readonly<PortfolioCreateWrite>) => { if (detailLock.current || didNavigate.current) return; detailLock.current = true; setNavigationLocked(true); setDetailState('loading'); try { const response = await queryClient.fetchQuery({ queryKey: portfolioKey(runtime.epochId, portfolioId), queryFn: () => runtime.apiClient.read(createPortfolioEndpoint(portfolioId)), staleTime: 0 }); const expectedCurrency = currencies.data?.currencies.find((currency) => currency.currencyKey === payload.currencyId); if (response.portfolio.portfolioKey !== portfolioId || response.portfolio.name !== payload.name || !expectedCurrency || response.portfolio.currencyKey.code !== expectedCurrency.code) throw new ApiError('invalid-response'); didNavigate.current = true; guard.release(); router.replace({ pathname: '/portfolio/[portfolioId]', params: { portfolioId: String(portfolioId) } } as Href) } catch { setNavigationLocked(false); setDetailState('unavailable') } finally { detailLock.current = false } }
  const submit = async (payload: PortfolioCreateWrite) => { if (submissionLock.current || create.isPending || lost) return
    // Only known since this form was opened. The form keeps what was typed for this one.
    if (create.unknownOutcome) { setLost(create.unknownOutcome.payload); await refreshList(); return }
    submissionLock.current = true; setNavigationLocked(true); confirmedPayload.current = payload; setFailure(null); try { const response = await create.mutateAsync(payload); setConfirmedPortfolioId(response.portfolioId); await loadCanonicalDetail(response.portfolioId, payload) } catch (error) { setNavigationLocked(false); const kind = classifyPortfolioCreateFailure(error); setFailure(kind); if (kind !== 'unknown') { submissionLock.current = false; confirmedPayload.current = null } else { unknownRefreshAttempted.current = true; setLost(payload); await refreshList() } } }
  const createAnother = () => { create.createAnother(); submissionLock.current = false; confirmedPayload.current = null; setDraft(lost); setLost(null); setFailure(null) }
  const back = () => void guard.leave(() => router.replace('/portfolio' as Href))
  if (currencies.isAccessTransition) return null
  if (!currencies.data && !lost) {
    const state = currencies.isPending ? 'loading' : currencies.isInvalidResponse ? 'invalid' : 'error'
    return <PortfolioCreateScreenState state={state} onBack={back} onRetry={async () => { await currencies.refetch() }} />
  }
  const dashboard = queryClient.getQueryData<AggregateDashboardResponseDto>(aggregatePortfolioDashboardKey(runtime.epochId))
  const values = currencies.data?.currencies ?? []; const defaultCurrencyId = selectPortfolioDefaultCurrency(values, viewerCurrencyCode(accounts.data), dashboard?.summary.currency)
  return <PortfolioCreateScreen currencies={values} defaultCurrencyId={defaultCurrencyId} pending={create.isPending || detailState === 'loading'} unknownPayload={lost} draft={draft} failure={failure} detailState={detailState} confirmedPortfolioId={confirmedPortfolioId} refreshingList={refreshingList} listRefreshFailed={listRefreshFailed} onDirtyChange={guard.setDirty} onBack={back} onSubmit={submit} onRefreshList={refreshList} onCreateAnother={listRead ? createAnother : undefined} onRetryDetail={async () => { if (confirmedPortfolioId !== null && confirmedPayload.current) await loadCanonicalDetail(confirmedPortfolioId, confirmedPayload.current) }} />
}

function PortfolioCreateScreenState({ state, onBack, onRetry }: { state: 'loading' | 'invalid' | 'error'; onBack: () => void; onRetry: () => Promise<void> }) { const { t } = useTranslation(); const palette = themeTokens.colors[useColorScheme() === 'dark' ? 'dark' : 'light']; return <SafeAreaView style={[stateStyles.safe, { backgroundColor: palette.background }]}><View style={stateStyles.center}><Text accessibilityRole="header" style={[stateStyles.title, { color: palette.foreground }]}>{t(`portfolioCreate.options.${state}Title`)}</Text>{state !== 'loading' ? <Text accessibilityRole="alert" style={[stateStyles.copy, { color: palette.mutedForeground }]}>{t(`portfolioCreate.options.${state}Message`)}</Text> : null}{state !== 'loading' ? <PortfolioButton label={t('common.retry')} onPress={onRetry} palette={palette} /> : null}<BackControl fallback="/portfolio" label={t('portfolioCreate.back')} onPress={onBack} /></View></SafeAreaView> }
const stateStyles = StyleSheet.create({ safe: { flex: 1 }, center: { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center', justifyContent: 'center', gap: themeTokens.spacing[4], padding: themeTokens.layout.screenPadding }, title: { ...textStyles.title }, copy: { ...textStyles.body } })
