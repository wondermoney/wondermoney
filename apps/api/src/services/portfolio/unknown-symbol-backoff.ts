import { toDate } from '@app/database/sql';
import type { FinancialAsset } from '@entity/FinancialAsset';

/** How long a symbol no provider knew is left alone before the providers are asked again. */
export const UNKNOWN_SYMBOL_BACKOFF_DAYS = 7;
const DAY_MS = 86_400_000;

/**
 * Whether a provider answered, less than `UNKNOWN_SYMBOL_BACKOFF_DAYS` before `now`, that it does
 * not know the asset's symbol (`FinancialAsset.symbolNotFoundAt`): the price refresh job and the
 * nightly snapshot then skip it, and its last stored price stands.
 */
export function isBackingOffUnknownSymbol(asset: Pick<FinancialAsset, 'symbolNotFoundAt'>, now: Date = new Date()): boolean {
  const notFoundAt = asset.symbolNotFoundAt;
  if (notFoundAt == null) return false;
  return now.getTime() - toDate(notFoundAt).getTime() < UNKNOWN_SYMBOL_BACKOFF_DAYS * DAY_MS;
}
