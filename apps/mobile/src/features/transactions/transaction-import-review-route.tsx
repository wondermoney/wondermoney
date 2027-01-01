import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { importReviewReason, recordTransactionImportState } from '@wondermoney/shared/analytics'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { importFailureReason } from '@/features/imports/import-failure-analytics'
import { PushOffer } from '@/features/notifications/push-offer'
import { useReportDirty } from '@/lib/navigation/discard-guard'
import { rememberImportedData } from '@/lib/rating/rating-record'
import { noteFailure } from '@/lib/rating/run-failures'

import type { TransactionImportDecision } from './transaction-import-contract'
import { transactionImportFunnel } from './transaction-import-funnel'
import { TransactionImportReviewScreen } from './transaction-import-review-screen'
import {
  dateOrderPrompt,
  filterOptions,
  importStage,
  initialAccountMapping,
  isDecidableFilter,
  isFinishedStage,
  missingSessionStage,
  pageCount,
  REVIEW_PAGE_SIZE,
  type ReviewFilter,
  toReviewRow,
} from './transaction-import-review-view-model'
import { refreshAfterTransactionChange } from './transaction-changes'
import { classifyTransactionImportFailure } from './use-transaction-import'
import { type TransactionImportReviewAction, useTransactionImportSession, useTransactionImportSessionActions } from './use-transaction-import-session'

export type TransactionImportReviewRouteProps = Readonly<{
  sessionId: string
  /** When the session expires, as last read; tells one the sweep removed after it expired from one that is just gone. */
  expiresAt: string | null
  /** Analytics was told the file was read before the app restarted; it is told once per import. */
  mapped?: boolean
  /** The file was read, and analytics told. */
  onMapped?: () => void
  /** The accounts a file with several accounts can map to: the person's own. */
  accounts: readonly Readonly<{ id: number; name: string; ownCard?: boolean }>[]
  /** The person has seen how the import ended: it is not resumed again. */
  onFinished: () => void
  /** The session is gone (not found, and not expired): forget it and pick a file. */
  onGone: () => void
  onDone: () => void
  /** Leave this import (finished, cancelled or expired) and pick another file. */
  onImportAnother: () => void
  onBack: () => void
  /** Whether accounts are picked for the file's and not saved yet: all the session does not keep. */
  onDirtyChange?: (dirty: boolean) => void
  now?: () => Date
}>

/**
 * A staged import's review, read from `/v1/transaction-import-sessions/:id` and decided there.
 * Leaving it keeps the session: the import screen resumes it until it ends. A commit carries on
 * in the background; coming back shows its progress, then its outcome.
 */
export function TransactionImportReviewRoute({ sessionId, expiresAt, mapped = false, onMapped, accounts, onFinished, onGone, onDone, onImportAnother, onBack, onDirtyChange, now = () => new Date() }: TransactionImportReviewRouteProps) {
  const { i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const { runtime } = useProductRuntime()
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState<ReviewFilter>('all')
  const [page, setPage] = useState(1)
  const query = useTransactionImportSession(sessionId, { page, pageSize: REVIEW_PAGE_SIZE, ...(filter === 'all' ? {} : { status: filter }) })
  const actions = useTransactionImportSessionActions(sessionId)
  const [mappingChanged, setMappingChanged] = useState(false)
  useReportDirty(mappingChanged && actions.pendingAction !== 'map' && !actions.demoLocked, onDirtyChange)

  const session = query.data?.session
  // A session's expiry is set when it is staged and never moves, so the one kept with it holds.
  const missing = query.isNotFound ? missingSessionStage(expiresAt, now()) : null
  const stage = session ? importStage(session) : missing
  const gone = query.isNotFound && missing === null

  useEffect(() => {
    if (gone) onGone()
  }, [gone, onGone])

  const finished = stage !== null && isFinishedStage(stage)
  // Every read of the session, polled or not: the funnel tells each thing once.
  const funnel = useMemo(() => transactionImportFunnel(sessionId, mapped), [mapped, sessionId])
  const stageKind = stage?.kind
  useEffect(() => {
    if (!session) return
    const wasMapped = funnel.wasMapped
    recordTransactionImportState(funnel, session)
    // The app cannot take the import further, whatever the person does.
    if (stageKind === 'needs-web') funnel.failed({ step: 'review', reason: 'unsupported_file' })
    if (stageKind === 'unsupported') funnel.failed({ reason: 'unknown' })
    if (funnel.wasMapped && !wasMapped && !finished) onMapped?.()
  }, [finished, funnel, onMapped, session, stageKind])
  const { error: loadError, isNotFound } = query
  const shownExpired = missing !== null
  useEffect(() => {
    if (shownExpired) funnel.ended('session_expired', funnel.wasMapped ? 'review' : 'read')
    // An import gone before it expired is let go of without a word (`onGone`).
    else if (!isNotFound && loadError && classifyTransactionImportFailure(loadError) !== 'cancelled') funnel.failed({ reason: importFailureReason(loadError, 'review') })
  }, [funnel, isNotFound, loadError, shownExpired])

  // Once per session: the outcome is seen (not resumed again), and an import that wrote rows
  // refreshes what it changed.
  const wroteRows = stage?.kind === 'done' && stage.outcome !== 'failed'
  // The rating prompt's rule: an import has brought data, and nobody is asked after one that failed.
  const importedRows = stage?.kind === 'done' ? stage.imported : 0
  // A resumed import can belong to a different account from the one in the picker.
  const destinations = Object.values(session?.accountMapping ?? {})
  const importedCard = wroteRows && importedRows > 0 && accounts.some((account) =>
    account.ownCard && (destinations.length ? destinations.includes(account.id) : account.id === session?.accountId))
  const stopped = stage?.kind === 'read-failed' || stage?.kind === 'needs-web' || stage?.kind === 'unsupported' || (stage?.kind === 'done' && stage.outcome !== 'succeeded')
  const finishedRef = useRef(false)
  useEffect(() => {
    if (!finished || finishedRef.current) return
    finishedRef.current = true
    if (wroteRows && runtime) refreshAfterTransactionChange(queryClient, runtime.epochId, 'added')
    onFinished()
  }, [finished, onFinished, queryClient, runtime, wroteRows])

  useEffect(() => { if (finished && importedRows > 0) rememberImportedData() }, [finished, importedRows])
  useEffect(() => { if (stopped) noteFailure() }, [stopped])

  const rows = query.data?.rows
  const pages = rows ? pageCount(rows.total, rows.pageSize) : 1

  /** One write of the review, told to analytics when it fails. Cancelling is not one: failing to is no stop of the import. */
  const attempt = async (action: Exclude<TransactionImportReviewAction, { type: 'cancel' }>, step: 'commit' | 'read' | 'review') => {
    const outcome = await actions.attempt(action)
    if (!('failure' in outcome)) funnel.progressed()
    // Past the upload a refusal is about the staged import, not about the file.
    else if (outcome.failure !== 'cancelled') funnel.failed({ step, reason: importReviewReason(importFailureReason(outcome.error, step === 'commit' ? 'commit' : 'review'), session?.expiresAt, now()) })
  }
  const reconciliation = session?.format === 'pdf' ? session.statementExtraction?.reconciliation : null
  const mismatch = stage?.kind === 'review' && reconciliation?.status === 'mismatch'
  const [acknowledged, setAcknowledged] = useState(false)
  const commit = async () => {
    if (mismatch && !acknowledged) return
    // Carrying on a commit that stopped is not a second review.
    if (session?.status !== 'importing') funnel.reviewed()
    await attempt({ type: 'commit', acknowledgeMismatch: mismatch && acknowledged }, 'commit')
  }
  const decideAll = (decision: TransactionImportDecision) => {
    if (isDecidableFilter(filter)) void attempt({ type: 'decide-status', decision, status: filter }, 'review')
  }
  const cancel = async () => {
    if (await actions.run({ type: 'cancel' })) onImportAnother()
  }
  return (
    <TransactionImportReviewScreen
      busy={actions.pending || query.isPlaceholderData || query.isError}
      canCommit={Boolean(session?.canCommit && (!mismatch || acknowledged))}
      balanceCheck={reconciliation ? {
        reconciliation,
        acknowledged,
        onChange: setAcknowledged,
        currencies: session?.warnings.flatMap(({ code, detail }) => code === 'pdf_currency_differs' && detail ? [detail] : []) ?? [],
      } : undefined}
      committing={actions.pendingAction === 'commit'}
      createdAt={session?.createdAt ?? null}
      duplicateReviewChanged={session?.errorCode === 'duplicate_review_changed'}
      dateOrder={session ? dateOrderPrompt(session) : null}
      failure={finished || gone ? null : actions.failure}
      fileName={session?.fileName ?? null}
      pdf={session?.format === 'pdf'}
      filter={filter}
      filters={session ? filterOptions(session.counts, filter) : []}
      loadFailed={query.isError && !query.isNotFound}
      locale={locale}
      locked={actions.demoLocked}
      mapping={session && (session.status === 'needs_mapping' || stage?.kind === 'reading') && session.sourceAccounts.length > 0
        ? { sources: session.sourceAccounts, accounts, initial: initialAccountMapping(session, accounts) }
        : null}
      onBack={onBack}
      onCancel={() => { void cancel() }}
      onCommit={() => { void commit() }}
      onDateOrder={(dateOrder) => { void attempt({ type: 'parse', dateOrder }, 'read') }}
      onDecideAll={decideAll}
      onDecideRow={(rowId, decision) => { void attempt({ type: 'decide', decision, rowIds: [rowId] }, 'review') }}
      onDone={onDone}
      onFilterChange={(next) => { setFilter(next); setPage(1) }}
      onImportAnother={onImportAnother}
      onPageChange={setPage}
      onRetryLoad={() => { void query.refetch() }}
      onRetryRead={() => { void attempt({ type: 'parse' }, 'read') }}
      onMappingDirtyChange={setMappingChanged}
      onSaveMapping={(mapping) => { void attempt({ type: 'map', mapping }, 'review') }}
      page={page}
      pages={pages}
      pushOffer={importedCard ? <PushOffer category="creditCardDueReminders" contextKey={sessionId} /> : undefined}
      rows={rows && !query.isPlaceholderData ? rows.items.map(toReviewRow) : []}
      rowsLoading={query.isPlaceholderData}
      stage={gone ? null : stage}
      toImport={session?.decisions.import ?? 0}
    />
  )
}
