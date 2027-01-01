import { ApiError } from '@/lib/api/errors'

const REFUSALS = {
  transfer_already_linked: 'transfer-linked',
  transfer_destination_not_found: 'destination-not-found',
  transfer_destination_not_manual: 'destination-not-manual',
} as const

/** Why where a transfer went was refused, where trying again cannot help (`transactions.reviewResult.*`). */
export type TransferRefusal = (typeof REFUSALS)[keyof typeof REFUSALS]

export function transferRefusalOf(error: unknown): TransferRefusal | null {
  if (!(error instanceof ApiError) || error.code !== 'http' || error.serverCode === undefined) return null
  return Object.hasOwn(REFUSALS, error.serverCode) ? REFUSALS[error.serverCode as keyof typeof REFUSALS] : null
}

export function isTransferRefusal(result: unknown): result is TransferRefusal {
  return (Object.values(REFUSALS) as unknown[]).includes(result)
}
