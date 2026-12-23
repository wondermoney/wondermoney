import { useQuery } from '@tanstack/react-query'
import * as DocumentPicker from 'expo-document-picker'
import { type Href, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router'
import { useCallback, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { parseAccountId } from '@/features/accounts/accounts-contract'
import { canWriteAccount } from '@/features/accounts/account-access'
import { type AccountSummaryViewModel, mapAccounts } from '@/features/accounts/accounts-view-model'
import { useAccounts } from '@/features/accounts/use-accounts'
import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { shareReportCsv } from '@/features/reports/report-csv-export'

import { buildGenericCsvTemplate, GENERIC_CSV_TEMPLATE_FILENAME, importFlowForAccount } from './generic-csv-format'
import { transactionTypesEndpoint } from './manual-transaction-contract'
import { formatManualTransactionType } from './manual-transaction-types'
import { TransactionImportReviewRoute } from './transaction-import-review-route'
import { type PendingTransactionImport, useTransactionImportResume } from './transaction-import-resume'
import { type TemplateShareStatus, TransactionImportScreen } from './transaction-import-screen'
import { transactionTypesKey } from './use-manual-transaction-metadata'
import { useTransactionImport } from './use-transaction-import'

const IMPORT_MIME_TYPES = [
  'text/csv',
  'text/comma-separated-values',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/x-ofx',
  'application/ofx',
  'application/vnd.intu.qfx',
  'application/qif',
  'application/x-qif',
  'application/xml',
  'text/xml',
  'application/octet-stream',
]
// The generic format reads CSV, and the API reads OFX/QFX and QIF by their own adapters. Some
// Android providers label a .csv as text/plain, so that is accepted too; the import hook still
// checks the file name before uploading.
const GENERIC_MIME_TYPES = ['text/csv', 'text/comma-separated-values', 'text/plain', 'application/x-ofx', 'application/ofx', 'application/vnd.intu.qfx', 'application/qif', 'application/x-qif', 'application/xml', 'text/xml', 'application/octet-stream']
const BLOCKING_PHASES = new Set(['uploading', 'starting'])

export function TransactionImportRoute() {
  const params = useLocalSearchParams<{ accountId?: string | string[] }>()
  const initialAccountId = parseAccountId(params.accountId)
  const accountsQuery = useAccounts()
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(initialAccountId)
  const importState = useTransactionImport()
  const router = useRouter()
  const { t } = useTranslation()
  const { runtime } = useProductRuntime()
  const [templateStatus, setTemplateStatus] = useState<TemplateShareStatus>('idle')
  // The staged import on screen: the one just staged, or the unfinished one found on return.
  const resume = useTransactionImportResume(runtime?.principalId ?? null)
  // `undefined` until the person stages, finishes or leaves one: then the unfinished one found on return.
  const [chosenReview, setReview] = useState<PendingTransactionImport | null | undefined>(undefined)
  const review = chosenReview !== undefined ? chosenReview : resume.checking ? null : resume.pending

  usePreventRemove(BLOCKING_PHASES.has(importState.state.phase))

  // Only accounts the caller can edit take an import; a view-only one (#95) is not offered, nor a
  // closed one, which the API refuses (409).
  const accountModels = accountsQuery.data ? mapAccounts(accountsQuery.data).filter((account) => canWriteAccount(account) && !account.closed) : []
  const accountsUnavailable = accountsQuery.isError && !accountsQuery.data
  // Another member's account says whose it is, as on Accounts; a file's accounts map to any of these.
  const accounts = accountModels.map((account) => ({ id: account.accountId, name: importAccountLabel(account, t) }))
  const selectedAccount = accountModels.find((account) => account.accountId === selectedAccountId) ?? null
  const flow = selectedAccount ? importFlowForAccount(selectedAccount.csvImportFormat) : null

  // The instance's type codes, for the generic format's code list and the template's example rows.
  const typesQuery = useQuery({
    queryKey: transactionTypesKey(runtime?.epochId ?? 0),
    queryFn: () => {
      if (!runtime) throw new Error('TransactionImportRoute requires an authenticated runtime')
      return runtime.apiClient.read(transactionTypesEndpoint)
    },
    enabled: flow === 'generic' && !!runtime,
    retry: false,
  })
  const transactionTypes = typesQuery.data?.transactionTypes ?? []
  const typeCodes = transactionTypes.map((type) => ({ code: type.transactionTypeKey, label: formatManualTransactionType(t, type.name) }))

  const shareTemplate = async () => {
    setTemplateStatus('sharing')
    try {
      await shareReportCsv(buildGenericCsvTemplate(transactionTypes), GENERIC_CSV_TEMPLATE_FILENAME)
      setTemplateStatus('idle')
    } catch {
      setTemplateStatus('error')
    }
  }

  const back = useCallback(() => router.replace('/accounts' as Href), [router])
  const { forget } = resume
  const { reset } = importState
  const leaveReview = useCallback(() => {
    void forget()
    setReview(null)
    reset()
  }, [forget, reset])

  const pickFile = async () => {
    if (!selectedAccount || flow === 'unknown' || resume.checking) return
    const result = await DocumentPicker.getDocumentAsync({ type: flow === 'generic' ? GENERIC_MIME_TYPES : IMPORT_MIME_TYPES })
    const picked = result.canceled ? null : result.assets[0]
    if (!picked) return
    const session = await importState.start(selectedAccount.accountId, { uri: picked.uri, name: picked.name })
    if (!session) return
    setReview({ sessionId: session.id, expiresAt: session.expiresAt })
    await resume.remember(session)
  }

  if (review) {
    return (
      <TransactionImportReviewRoute
        accounts={accounts}
        expiresAt={review.expiresAt}
        key={review.sessionId}
        onBack={back}
        onDone={() => { void forget(); back() }}
        // The outcome stays on screen; it just is not resumed again.
        onFinished={() => { setReview(review); void forget() }}
        onGone={leaveReview}
        onImportAnother={leaveReview}
        sessionId={review.sessionId}
      />
    )
  }

  return (
    <TransactionImportScreen
      state={importState.state}
      accounts={accounts}
      accountsLoading={accountsQuery.isLoading}
      onRetryAccounts={accountsUnavailable ? () => { void accountsQuery.refetch() } : undefined}
      selectedAccountId={selectedAccount?.accountId ?? null}
      flow={flow}
      bankName={selectedAccount?.institutionDisplayName ?? null}
      typeCodes={typeCodes}
      templateStatus={templateStatus}
      checkingResume={resume.checking}
      onShareTemplate={shareTemplate}
      onSelectAccount={(accountId) => { setSelectedAccountId(accountId); setTemplateStatus('idle') }}
      onPickFile={pickFile}
      onReset={importState.reset}
      onBack={back}
    />
  )
}

/** An account as the import's pickers list it: its name, and whose it is when it is another member's. */
export function importAccountLabel(account: Pick<AccountSummaryViewModel, 'accountName' | 'isOwnedByViewer' | 'ownerFirstName'>, t: TFunction): string {
  const name = account.accountName ?? t('accounts.unnamed')
  return !account.isOwnedByViewer && account.ownerFirstName ? `${name} · ${t('accountsOverview.sharedBy', { name: account.ownerFirstName })}` : name
}
