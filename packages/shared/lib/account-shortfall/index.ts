type Account = {
  accountKey: number;
  accountType?: string | null;
  source: string;
  closed?: boolean;
  creditCard?: unknown;
  balance: number | null;
  balanceDerivedAt?: string | null;
  bankUnavailableSince?: string | null;
  refreshedAt?: string | null;
  syncStatus?: { staleness: string; lastSyncedAt?: string | null; hasOpenIncident?: boolean } | null;
  currencyKey: { code: string };
  accountOwnerAppuserKey: { currencyKey: { code: string } };
  appuserCurrencyBalance: number | null;
  fxStatus?: string | null;
};

type Point = { balance: number; date: string };
type Payment = { accountKey?: number | null; amount: number; currency: string; date: string };
type Series = {
  accountKey: number;
  currency: string;
  complete: boolean;
  openingBalance?: number | null;
  lowPoint?: Point | null;
  points: readonly Point[];
  projected: readonly Payment[];
  projectedInstallments?: readonly Payment[];
};

const DAY = 86_400_000;

export type Shortfall = { point: Point; expiresAt: number; revision: string };

/**
 * Read only this account's daily closing figures. The forecast already includes pending bills
 * and installments. Adding the rows to the balance again would invent a second charge.
 */
export function firstShortfall(
  account: Account,
  forecast: { from: string; days: number },
  series: Series,
  now = new Date(),
): Shortfall | null {
  const { currency, openingBalance, points, lowPoint } = series;
  if (
    account.closed !== false ||
    account.creditCard ||
    !['CHECKING', 'SAVINGS', 'CASH'].includes(account.accountType ?? '')
  )
    return null;
  if (account.bankUnavailableSince != null || account.balanceDerivedAt != null) return null;
  if (account.accountKey !== series.accountKey || account.currencyKey.code !== currency) return null;
  if (account.fxStatus === 'missing' || account.fxStatus === 'provisional') return null;
  if (currency !== account.accountOwnerAppuserKey.currencyKey.code && !Number.isFinite(account.appuserCurrencyBalance))
    return null;
  if (
    openingBalance == null ||
    !Number.isFinite(openingBalance) ||
    openingBalance < 0 ||
    openingBalance !== account.balance
  )
    return null;

  if (forecast.days !== 30 || forecast.from !== now.toISOString().slice(0, 10)) return null;
  if (!Array.isArray(points) || points.length !== forecast.days || series.complete !== true || !lowPoint) return null;
  if (
    !Array.isArray(series.projected) ||
    (series.projectedInstallments != null && !Array.isArray(series.projectedInstallments))
  )
    return null;

  const start = Date.parse(forecast.from);
  let expiresAt = start + DAY;
  if (account.source === 'open_banking') {
    // A successful transaction sync can be newer than the balance the bank last confirmed.
    const sync = account.syncStatus;
    if (sync?.staleness !== 'fresh' || sync.hasOpenIncident) return null;
    const confirmed = Date.parse(account.refreshedAt ?? '');
    const synced = Date.parse(sync.lastSyncedAt ?? '');
    expiresAt = Math.min(expiresAt, confirmed + DAY, synced + DAY);
    if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) return null;
  } else if (account.source !== 'manual') return null;

  if (
    points.some(
      (p, i) => !Number.isFinite(p?.balance) || p.date !== new Date(start + i * DAY).toISOString().slice(0, 10),
    )
  )
    return null;
  const point = points.find((p) => p.balance < 0);
  if (
    !point ||
    !points.some((p) => p.date === lowPoint.date && p.balance === lowPoint.balance) ||
    points.some((p) => p.balance < lowPoint.balance)
  )
    return null;

  const payments = [...series.projected, ...(series.projectedInstallments ?? [])];
  const days = new Set(points.map((day) => day.date));
  if (
    payments.some(
      (p) =>
        p?.accountKey !== account.accountKey ||
        p.currency !== currency ||
        !Number.isFinite(p.amount) ||
        p.amount < 0 ||
        !days.has(p.date),
    )
  )
    return null;
  const contributors = payments.filter((p) => p.date <= point.date);
  if (!contributors.some((p) => p.date === point.date && p.amount > 0)) return null;

  // In-memory component identity only. A change after the first shortfall need not interrupt
  // someone who already dismissed it. Never send or store the revision.
  const revision = JSON.stringify([account.accountKey, currency, openingBalance, point, contributors]);
  return { point, expiresAt, revision };
}
