import { ImportFunnel } from '@wondermoney/shared/analytics'

import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

/**
 * What analytics was told of the staged import on this device. The person can leave the review and
 * come back to it, so it is kept by session rather than by screen. Only one import is under review
 * at a time, so only the latest is kept.
 */
let kept: Readonly<{ sessionId: string; funnel: ImportFunnel }> | null = null

export function keepTransactionImportFunnel(sessionId: string, funnel: ImportFunnel): void {
  kept = { sessionId, funnel }
}

/** The session's own, or a new one after the app restarted. `mapped`: it was already told the file was read. */
export function transactionImportFunnel(sessionId: string, mapped: boolean): ImportFunnel {
  if (kept?.sessionId === sessionId) return kept.funnel
  const funnel = new ImportFunnel({ kind: 'transactions', mapped, send: captureAnalyticsEvent })
  if (!mapped) funnel.moveTo('read')
  keepTransactionImportFunnel(sessionId, funnel)
  return funnel
}

export function forgetTransactionImportFunnel(): void {
  kept = null
}
