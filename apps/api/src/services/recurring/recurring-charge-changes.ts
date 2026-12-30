import { createHash } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import Big from 'big.js';

import type { RecurringSeries } from '@entity/RecurringSeries';

import { detectCadence, shortestGapDays } from './recurring-detection.utils';
import { isMaterialRecurringChange } from './recurring-materiality';
import { recurringLookbackStart } from './recurring-next-date';
import { loadPaidRecurringOccurrences } from './recurring-schedule.service';
import { RecurringAmountType, RecurringSeriesStatus } from './recurring-types';

interface ChargeChange {
  currency: string;
  id: string;
  latest: { amount: number; date: Date };
  previous: { amount: number; date: Date };
}

/** Only pass the request's tenant- and account-filtered series, with accounts populated. */
export async function recurringChargeChanges(em: EntityManager, items: RecurringSeries[], viewer: string, tenantKey: number) {
  const confirmed = items.filter((item) => item.status === RecurringSeriesStatus.confirmed && item.accountKey && !item.accountKey.closed);
  const to = new Date();
  const paid = await loadPaidRecurringOccurrences(em, confirmed, { excludeHidden: true, from: recurringLookbackStart(to), requireVerifiedCharges: true, to });
  // The reader orders by charge date and excludes transfers, refunds and expired rows.
  // A standalone occurrence has no transaction to verify as settled.
  const settled = paid.filter((row) => row.transactionKey != null && !row.pending);
  const bySeries = Map.groupBy(settled, (row) => row.seriesKey);
  const byCharge = Map.groupBy(settled, (row) => row.transactionKey);
  const changes = new Map<number, ChargeChange>();
  for (const series of confirmed) {
    const rows = bySeries.get(series.recurringSeriesKey);
    const latest = rows?.at(-1);
    const previous = rows?.at(-2);
    const earlier = rows?.at(-3);
    if (!latest || !previous || !latest.amount || !previous.amount || !latest.currency
      || latest.accountKey !== series.accountKey?.accountKey || previous.accountKey !== latest.accountKey
      || latest.currency !== previous.currency || !/^[A-Z]{3}$/.test(latest.currency)) continue;

    // Neither end may be ambiguous. Never skip over a conflicting payment to find a bigger difference.
    if (byCharge.get(latest.transactionKey)?.length !== 1 || byCharge.get(previous.transactionKey)?.length !== 1
      || detectCadence([previous.date, latest.date])?.cadence !== series.cadence
      || (earlier && Math.round((previous.date.getTime() - earlier.date.getTime()) / 86_400_000) < shortestGapDays(series.cadence))) continue;
    if (!isMaterialRecurringChange(new Big(previous.amount), new Big(latest.amount))) continue;
    if (series.amountType === RecurringAmountType.variable) {
      // A confirmed variable bill keeps the range the person acknowledged.
      if (series.currencyKey?.code !== latest.currency || series.expectedAmountMin == null || series.expectedAmountMax == null
        || (latest.amount >= series.expectedAmountMin && latest.amount <= series.expectedAmountMax)) continue;
    }

    // Only the opaque identity goes to device storage. A re-read or a corrected
    // earlier payment cannot re-arm a dismissed charge.
    const id = createHash('sha256').update(JSON.stringify([viewer, tenantKey, latest.accountKey, latest.seriesKey, latest.transactionKey])).digest('hex');
    changes.set(latest.seriesKey, {
      currency: latest.currency, id,
      latest: { amount: latest.amount, date: latest.date },
      previous: { amount: previous.amount, date: previous.date },
    });
  }
  return changes;
}
