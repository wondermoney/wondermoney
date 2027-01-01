import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { parseAccountId } from '@/features/accounts/accounts-contract'
import { canWriteAccount } from '@/features/accounts/account-access'
import { type AccountSummaryViewModel, mapAccounts } from '@/features/accounts/accounts-view-model'
import { useAccounts } from '@/features/accounts/use-accounts'
import { useAiHiddenPreference } from '@/features/preferences/use-ai-hidden'
import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useDiscardBefore, useDiscardGuard, useReportDirty } from '@/lib/navigation/discard-guard'
import { useStatementImportLimits } from '@/lib/server/use-instance'

import { sameStatementMapping } from './statement-mapping'
import { TransactionImportColumnsScreen } from './transaction-import-columns-screen'
import type { TransactionImportSessionDto } from './transaction-import-contract'
import { checkImportFile, IMPORT_PICKER_MIME_TYPES } from './transaction-import-file'
import { TransactionImportReviewRoute } from './transaction-import-review-route'
import { type PendingTransactionImport, useTransactionImportResume } from './transaction-import-resume'
import { TransactionImportScreen } from './transaction-import-screen'
import { type TransactionImportFile, type TransactionImportPhase, useTransactionImport } from './use-transaction-import'

/** While the file is on its way, leaving would lose it. In the column step, only while the import starts. */
const isBlocking = (state: TransactionImportPhase): boolean => (
  state.phase === 'uploading' || state.phase === 'reading' || state.phase === 'starting' || (state.phase === 'columns' && state.busy === 'starting')
)

export function TransactionImportRoute() {
  const params = useLocalSearchParams<{ accountId?: string | string[] }>()
  const initialAccountId = parseAccountId(params.accountId)
  const accountsQuery = useAccounts()
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(initialAccountId)
  const importState = useTransactionImport()
  const router = useRouter()
  const { t, i18n } = useTranslation()
  const { runtime } = useProductRuntime()
  const limits = useStatementImportLimits()
  const aiHidden = useAiHiddenPreference()
  const pdf = aiHidden ? null : limits
  const [pickedPdf, setPickedPdf] = useState<(TransactionImportFile & { accountId: number; size: number }) | null>(null)
  // The staged import on screen: the one just staged, or the unfinished one found on return.
  const resume = useTransactionImportResume(runtime?.principalId ?? null)
  // `undefined` until the person stages, finishes or leaves one: then the unfinished one found on return.
  const [chosenReview, setReview] = useState<PendingTransactionImport | null | undefined>(undefined)
  const review = chosenReview !== undefined ? chosenReview : resume.checking ? null : resume.pending

  const guard = useDiscardGuard({ busy: isBlocking(importState.state) })
  // A file is kept only from the review on. Before it, the columns the person set go with the page.
  const { state } = importState
  const columnsChanged = state.phase === 'columns' && !sameStatementMapping(state.mapping, state.matched)
  useReportDirty(columnsChanged, guard.setDirty)
  const discardColumnsBefore = useDiscardBefore({ dirty: columnsChanged })

  // Only accounts the caller can edit take an import; a view-only one (#95) is not offered, nor a
  // closed one, which the API refuses (409).
  const accountModels = accountsQuery.data ? mapAccounts(accountsQuery.data).filter((account) => canWriteAccount(account) && !account.closed) : []
  const accountsUnavailable = accountsQuery.isError && !accountsQuery.data
  // Another member's account says whose it is, as on Accounts; a file's accounts map to any of these.
  const accounts = accountModels.map((account) => ({
    id: account.accountId,
    name: importAccountLabel(account, t),
    ownCard: account.isOwnedByViewer && Boolean(account.creditCard),
  }))
  const selectedAccount = accountModels.find((account) => account.accountId === selectedAccountId) ?? null
  const formatUnknown = selectedAccount?.csvImportFormat === 'unknown'

  const back = useCallback(() => router.replace('/accounts' as Href), [router])
  const { forget } = resume
  const { reset } = importState
  const leaveReview = useCallback(() => {
    void forget()
    setReview(null)
    reset()
  }, [forget, reset])

  const openReview = async (session: TransactionImportSessionDto | null) => {
    if (!session) return
    setReview({ sessionId: session.id, expiresAt: session.expiresAt, unmapped: true })
    await resume.remember(session)
  }

  const pickFile = async () => {
    if (!selectedAccount || formatUnknown || resume.checking) return
    const result = await DocumentPicker.getDocumentAsync({ type: [...IMPORT_PICKER_MIME_TYPES] })
    const picked = result.canceled ? null : result.assets[0]
    if (!picked) return
    const file = { uri: picked.uri, name: picked.name, mimeType: picked.mimeType, size: picked.size }
    const check = checkImportFile(file)
    if (pdf && !check.ok && check.reason === 'pdf') {
      // The upload is signed for the exact size. Some document providers omit it.
      const size = picked.size ?? new File(picked.uri).size
      importState.selectPdf(size, pdf.maxBytes)
      setPickedPdf({ ...file, accountId: selectedAccount.accountId, size })
      return
    }
    await openReview(await importState.start(selectedAccount.accountId, file))
  }

  if (review) {
    return (
      <TransactionImportReviewRoute
        accounts={accounts}
        expiresAt={review.expiresAt}
        key={review.sessionId}
        mapped={!review.unmapped}
        onBack={() => void guard.leave(back)}
        onDirtyChange={guard.setDirty}
        onDone={() => { void forget(); back() }}
        // The outcome stays on screen; it just is not resumed again.
        onFinished={() => { setReview(review); void forget() }}
        onGone={leaveReview}
        onMapped={() => { void resume.markMapped() }}
        onImportAnother={leaveReview}
        sessionId={review.sessionId}
      />
    )
  }

  if (importState.state.phase === 'columns') {
    return (
      <TransactionImportColumnsScreen
        locale={i18n.resolvedLanguage ?? i18n.language ?? 'en'}
        onBack={() => void guard.leave(back)}
        onChooseAnother={() => void discardColumnsBefore(importState.reset)}
        onContinue={async () => { await openReview(await importState.confirmColumns()) }}
        onMappingChange={(mapping) => { void importState.changeMapping(mapping) }}
        onRetryMatch={() => { void importState.retryMatch() }}
        onRetryRead={() => { void importState.retryRead() }}
        state={importState.state}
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
      formatUnknown={formatUnknown}
      pdf={pdf}
      pickedPdf={pickedPdf?.accountId === selectedAccount?.accountId && pdf ? pickedPdf : null}
      onReadPdf={async () => {
        if (!pickedPdf || !pdf || pickedPdf.accountId !== selectedAccount?.accountId || pickedPdf.size <= 0 || pickedPdf.size > pdf.maxBytes) return
        await openReview(await importState.startPdf(pickedPdf.accountId, pickedPdf))
        setPickedPdf(null)
      }}
      checkingResume={resume.checking}
      onSelectAccount={setSelectedAccountId}
      onPickFile={pickFile}
      onReset={() => { setPickedPdf(null); importState.reset() }}
      onBack={back}
    />
  )
}

/** An account as the import's pickers list it: its name, and whose it is when it is another member's. */
export function importAccountLabel(account: Pick<AccountSummaryViewModel, 'accountName' | 'isOwnedByViewer' | 'ownerFirstName'>, t: TFunction): string {
  const name = account.accountName ?? t('accounts.unnamed')
  return !account.isOwnedByViewer && account.ownerFirstName ? `${name} · ${t('accountsOverview.sharedBy', { name: account.ownerFirstName })}` : name
}
