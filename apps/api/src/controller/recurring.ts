import { type FilterQuery, LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import type { Request, Response } from 'express';

import { DI } from '@app/app';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { RecurringSeries } from '@entity/RecurringSeries';
import { Tenant } from '@entity/Tenant';
import { accountActor, assertAccountWritable } from '@service/account/account-access';
import { toCalendarDate } from '@service/account/credit-card-cycle';
import { loadUpcomingInstallments } from '@service/installment/installment-plan.service';
import { startOfUtcDay } from '@service/installment/installment-schedule';
import { recurringChargeChanges } from '@service/recurring/recurring-charge-changes';
import { detectRecurringCandidatesForTenant } from '@service/recurring/recurring-detection.service';
import { isExpectedRecurring } from '@service/recurring/recurring-expectation';
import { getNextExpectedAt, preferredPaymentDay, recurringLookbackStart } from '@service/recurring/recurring-next-date';
import { loadPaidRecurringOccurrences, loadRecurringSchedule } from '@service/recurring/recurring-schedule.service';
import { RecurringAmountType, RecurringCadence, RecurringSeriesStatus, RecurringSeriesType } from '@service/recurring/recurring-types';
import { findAssignableCategory } from '@service/transaction/household-category';
import { BadRequestError, NotFoundError } from '@utils/errors';
import { zParse } from '@validators/parser';
import { recurringIdParamSchema, recurringListSchema, recurringOccurrencesQuerySchema, updateRecurringSchema } from '@validators/recurring';

interface AuthedRequest extends Request {
  appuser?: Appuser;
  tenant?: Tenant;
  user?: Appuser;
}

interface SummaryTotals {
  billMaxTotal: number;
  billMinTotal: number;
  count: number;
  fixedTotal: number;
  monthlyMaxTotal: number;
  monthlyMinTotal: number;
  monthlyTotal: number;
  subscriptionMaxTotal: number;
  subscriptionMinTotal: number;
  variableMaxTotal: number;
  variableMinTotal: number;
}

/** A series follows its account: changing it needs write access to that account. */
export async function confirmRecurringSeries(req: AuthedRequest, res: Response) {
  await DI.em.transactional(async (em) => {
    const series = await getWritableRecurringSeriesOrFail(req, em, LockMode.PESSIMISTIC_WRITE);
    const wasExpected = isStillExpected(series);
    series.status = RecurringSeriesStatus.confirmed;
    if (!wasExpected) await countNextDateFromLastPayment(em, series);
    await em.flush();
  });
  return res.sendStatus(200);
}

export async function detectRecurring(req: AuthedRequest, res: Response) {
  const tenantKey = await resolveTenantKey(req);
  const result = await detectRecurringCandidatesForTenant(tenantKey);
  return res.json(result);
}

export async function dismissRecurringSeries(req: AuthedRequest, res: Response) {
  const recurringSeries = await getWritableRecurringSeriesOrFail(req);
  recurringSeries.status = RecurringSeriesStatus.dismissed;
  await DI.em.flush();
  return res.sendStatus(200);
}

export async function getRecurringItems(req: AuthedRequest, res: Response) {
  const {
    query: { amountType, fromDate, includeChargeChanges, status, toDate, type },
  } = await zParse(recurringListSchema, req);
  const tenantKey = await resolveTenantKey(req);
  const items = await DI.em.find(
    RecurringSeries,
    buildRecurringWhere(tenantKey, {
      ...(amountType && { amountType }),
      ...(status && { status }),
      ...(type && { type }),
      ...(fromDate || toDate
        ? {
            nextExpectedAt: {
              ...(fromDate && { $gte: new Date(fromDate) }),
              ...(toDate && { $lte: new Date(toDate) }),
            },
          }
        : {}),
    }),
    { orderBy: { nextExpectedAt: 'asc' }, populate: ['accountKey', 'categoryKey', 'currencyKey'] },
  );
  const changes = includeChargeChanges === 'true' && req.user?.externalUserId
    ? await recurringChargeChanges(DI.em, items, req.user.externalUserId, tenantKey)
    : undefined;
  return res.json({ items: items.map((item) => ({ ...recurringDto(item), chargeChange: changes?.get(item.recurringSeriesKey) })) });
}

export async function getRecurringOccurrences(req: AuthedRequest, res: Response) {
  const {
    query: { from, to },
  } = await zParse(recurringOccurrencesQuerySchema, req);
  const tenantKey = await resolveTenantKey(req);
  const entries = await loadRecurringSchedule({ from, tenantKey, to });
  // Card installments on their scheduled day: paid once posted, otherwise a projection. A past one
  // that was never matched to a posted row is left out; the plan's own page shows it. The plans are
  // read through the tenant filter, so the other member's private card contributes none.
  const today = startOfUtcDay(new Date());
  const installments = (await loadUpcomingInstallments(DI.em, { from, tenantKey, to }))
    .filter((installment) => installment.paid || installment.date.getTime() >= today.getTime())
    .map((installment) => ({
      amount: installment.amount,
      currency: installment.currency,
      date: toCalendarDate(installment.date),
      installmentCount: installment.installmentCount,
      installmentNumber: installment.installmentNumber,
      installmentPlanKey: installment.installmentPlanKey,
      name: installment.name,
      status: installment.paid ? 'paid' as const : 'projected' as const,
    }));
  return res.json({
    installments,
    items: entries.map((entry) => ({
      currency: entry.currency,
      date: entry.date,
      expectedAmount: entry.expectedAmount,
      name: entry.name,
      seriesKey: entry.seriesKey,
      status: entry.status,
    })),
  });
}

export async function getRecurringSummary(req: AuthedRequest, res: Response) {
  const tenantKey = await resolveTenantKey(req);
  const [items, tenant] = await Promise.all([
    DI.em.find(RecurringSeries, buildRecurringWhere(tenantKey), {
      populate: ['currencyKey'],
    }),
    DI.em.findOne(Tenant, { tenantKey }),
  ]);
  const summary = items.reduce(
    (acc, series) => {
      const totals = summaryFor(series);
      return {
        billMaxTotal: acc.billMaxTotal + totals.billMaxTotal,
        billMinTotal: acc.billMinTotal + totals.billMinTotal,
        currencyTotals: mergeCurrencyTotals(acc.currencyTotals, currencyTotalsFor(series)),
        detectedIncludedCount: acc.detectedIncludedCount + totals.detectedIncludedCount,
        fixedTotal: acc.fixedTotal + totals.fixedTotal,
        monthlyMaxTotal: acc.monthlyMaxTotal + totals.monthlyMaxTotal,
        monthlyMinTotal: acc.monthlyMinTotal + totals.monthlyMinTotal,
        monthlyTotal: acc.monthlyTotal + totals.monthlyTotal,
        needsReviewCount: acc.needsReviewCount + totals.needsReviewCount,
        subscriptionMaxTotal: acc.subscriptionMaxTotal + totals.subscriptionMaxTotal,
        subscriptionMinTotal: acc.subscriptionMinTotal + totals.subscriptionMinTotal,
        variableMaxTotal: acc.variableMaxTotal + totals.variableMaxTotal,
        variableMinTotal: acc.variableMinTotal + totals.variableMinTotal,
      };
    },
    {
      billMaxTotal: 0,
      billMinTotal: 0,
      currencyTotals: {},
      detectedIncludedCount: 0,
      fixedTotal: 0,
      monthlyMaxTotal: 0,
      monthlyMinTotal: 0,
      monthlyTotal: 0,
      needsReviewCount: 0,
      subscriptionMaxTotal: 0,
      subscriptionMinTotal: 0,
      variableMaxTotal: 0,
      variableMinTotal: 0,
    },
  );
  return res.json({
    ...summary,
    lastDetectedAt: tenant?.recurringDetectionLastRunAt ?? null,
  });
}

export async function updateRecurringSeries(req: AuthedRequest, res: Response) {
  const {
    body: { categoryKey, ...updates },
  } = await zParse(updateRecurringSchema, req);
  const recurringSeries = await DI.em.transactional(async (em) => {
    const series = await getWritableRecurringSeriesOrFail(req, em, LockMode.PESSIMISTIC_WRITE);
    if (updates.expectedAmountMin !== undefined || updates.expectedAmountMax !== undefined) {
      const minimum = updates.expectedAmountMin === undefined ? series.expectedAmountMin : updates.expectedAmountMin;
      const maximum = updates.expectedAmountMax === undefined ? series.expectedAmountMax : updates.expectedAmountMax;
      if (minimum != null && maximum != null && minimum > maximum) {
        throw new BadRequestError('expectedAmountMin must be less than or equal to expectedAmountMax');
      }
    }
    const cadenceChanged = updates.cadence !== undefined && updates.cadence !== series.cadence;
    const wasExpected = isStillExpected(series);
    Object.assign(series, updates);
    // A paused or ended bill keeps its date, so one that resumes may have changed cadence since.
    if (isStillExpected(series) && (cadenceChanged || !wasExpected)) await countNextDateFromLastPayment(em, series);
    if (categoryKey !== undefined) {
      series.categoryKey =
        categoryKey === null ? undefined : await loadRecurringCategoryOrFail(req, categoryKey, em);
    }
    await em.flush();
    // Neither comes with the locked row, and the reply names both, as the list does.
    await em.populate(series, ['categoryKey', 'currencyKey']);
    return recurringDto(series);
  });
  return res.json({ recurringSeries });
}

function buildRecurringWhere(tenantKey: number, filters: FilterQuery<RecurringSeries> = {}) {
  return Object.assign({ deletedAt: null, tenantKey }, filters);
}

function currencyKeyFor(series: RecurringSeries) {
  const code = series.currencyKey?.code;
  return typeof code === 'string' && /^[A-Z]{3}$/.test(code) ? code : 'unknown';
}

function currencyTotalsFor(series: RecurringSeries) {
  const key = currencyKeyFor(series);
  const included = isExpectedRecurring(series);
  const totals: Record<string, SummaryTotals> = {
    [key]: {
      billMaxTotal: 0,
      billMinTotal: 0,
      count: included ? 1 : 0,
      fixedTotal: 0,
      monthlyMaxTotal: 0,
      monthlyMinTotal: 0,
      monthlyTotal: 0,
      subscriptionMaxTotal: 0,
      subscriptionMinTotal: 0,
      variableMaxTotal: 0,
      variableMinTotal: 0,
    },
  };
  if (!included) return totals;
  totals[key] = { count: 1, ...totalsForIncludedSeries(series) };
  return totals;
}

function emptySummaryTotals(): Omit<SummaryTotals, 'count'> {
  return {
    billMaxTotal: 0,
    billMinTotal: 0,
    fixedTotal: 0,
    monthlyMaxTotal: 0,
    monthlyMinTotal: 0,
    monthlyTotal: 0,
    subscriptionMaxTotal: 0,
    subscriptionMinTotal: 0,
    variableMaxTotal: 0,
    variableMinTotal: 0,
  };
}

async function getWritableRecurringSeriesOrFail(req: AuthedRequest, em = DI.em, lockMode?: LockMode.PESSIMISTIC_WRITE) {
  const {
    params: { recurringSeriesId },
  } = await zParse(recurringIdParamSchema, req);
  const recurringSeries = await em.findOne(
    RecurringSeries,
    buildRecurringWhere(await resolveTenantKey(req), { recurringSeriesKey: recurringSeriesId }),
    lockMode ? { lockMode } : undefined,
  );
  if (!recurringSeries) {
    throw new NotFoundError('Recurring payment not found');
  }
  if (recurringSeries.accountKey) await assertAccountWritable(em, recurringSeries.accountKey, accountActor(req));
  return recurringSeries;
}

async function loadRecurringCategoryOrFail(req: AuthedRequest, categoryKey: number, em = DI.em) {
  const tenantKey = await resolveTenantKey(req);
  const category = await findAssignableCategory(em, tenantKey, categoryKey);
  if (!category) {
    throw new NotFoundError('Category not found');
  }
  return category;
}

function mergeCurrencyTotals(a: Record<string, SummaryTotals>, b: Record<string, SummaryTotals>) {
  const merged = { ...a };
  for (const [key, value] of Object.entries(b)) {
    merged[key] = merged[key]
      ? {
          billMaxTotal: merged[key].billMaxTotal + value.billMaxTotal,
          billMinTotal: merged[key].billMinTotal + value.billMinTotal,
          count: merged[key].count + value.count,
          fixedTotal: merged[key].fixedTotal + value.fixedTotal,
          monthlyMaxTotal: merged[key].monthlyMaxTotal + value.monthlyMaxTotal,
          monthlyMinTotal: merged[key].monthlyMinTotal + value.monthlyMinTotal,
          monthlyTotal: merged[key].monthlyTotal + value.monthlyTotal,
          subscriptionMaxTotal: merged[key].subscriptionMaxTotal + value.subscriptionMaxTotal,
          subscriptionMinTotal: merged[key].subscriptionMinTotal + value.subscriptionMinTotal,
          variableMaxTotal: merged[key].variableMaxTotal + value.variableMaxTotal,
          variableMinTotal: merged[key].variableMinTotal + value.variableMinTotal,
        }
      : value;
  }
  return merged;
}

function monthlyAmount(
  series: Pick<
    RecurringSeries,
    'amountType' | 'averageAmount' | 'cadence' | 'expectedAmount' | 'expectedAmountMax' | 'expectedAmountMin'
  >,
  kind: 'fixed' | 'max' | 'min',
) {
  const amount =
    kind === 'fixed'
      ? (series.expectedAmount ?? series.averageAmount)
      : kind === 'max'
        ? (series.expectedAmountMax ?? series.expectedAmount ?? series.averageAmount)
        : (series.expectedAmountMin ?? series.expectedAmount ?? series.averageAmount);
  if (amount == null) return 0;
  switch (series.cadence) {
    case RecurringCadence.biweekly:
      return amount * (26 / 12);
    case RecurringCadence.monthly:
      return amount;
    case RecurringCadence.quarterly:
      return amount / 3;
    case RecurringCadence.weekly:
      return amount * (52 / 12);
    case RecurringCadence.yearly:
      return amount / 12;
    default:
      return amount;
  }
}

/** Give the series the next date the detector would at its cadence; unchanged when no payment is known. */
async function countNextDateFromLastPayment(em: EntityManager, series: RecurringSeries): Promise<void> {
  const now = new Date();
  const payments = await loadPaidRecurringOccurrences(em, [series], { from: recurringLookbackStart(now), to: now });
  const dates = payments.map((payment) => payment.date);
  const last = dates.at(-1) ?? series.lastSeenAt;
  if (last) series.nextExpectedAt = getNextExpectedAt(last, series.cadence, now, preferredPaymentDay(dates, last));
}

/** Not paused, ended or dismissed: its next payment is expected. */
function isStillExpected(series: Pick<RecurringSeries, 'status'>): boolean {
  return series.status === RecurringSeriesStatus.confirmed || series.status === RecurringSeriesStatus.candidate;
}

function recurringDto(series: RecurringSeries) {
  return {
    accountKey: series.accountKey ? { accountKey: series.accountKey.accountKey } : undefined,
    amountType: series.amountType,
    averageAmount: series.averageAmount,
    cadence: series.cadence,
    cadenceConfidence: series.cadenceConfidence,
    category: series.categoryKey
      ? {
          bgColor: series.categoryKey.bgColor,
          categoryKey: series.categoryKey.categoryKey,
          icon: series.categoryKey.icon,
          isSystemCategory: series.categoryKey.isSystemCategory,
          name: series.categoryKey.name,
          textColor: series.categoryKey.textColor,
        }
      : undefined,
    confidenceScore: series.confidenceScore,
    currency: series.currencyKey
      ? { code: series.currencyKey.code, currencyKey: series.currencyKey.currencyKey }
      : undefined,
    displayName: series.displayName,
    expectedAmount: series.expectedAmount,
    expectedAmountMax: series.expectedAmountMax,
    expectedAmountMin: series.expectedAmountMin,
    lastAmount: series.lastAmount,
    lastSeenAt: series.lastSeenAt,
    nextExpectedAt: series.nextExpectedAt,
    normalizedMerchantKey: series.normalizedMerchantKey,
    occurrenceCount: series.occurrenceCount,
    recurringSeriesKey: series.recurringSeriesKey,
    source: series.source,
    status: series.status,
    type: series.type,
  };
}

async function resolveTenantKey(req: AuthedRequest) {
  if (req.tenant?.tenantKey) return req.tenant.tenantKey;
  const appuserKey = req.appuser?.appuserKey ?? req.user?.appuserKey;
  if (!appuserKey) throw new BadRequestError('User context not found');
  const appuserTenant = await DI.em.findOne(
    AppuserTenant,
    { appuserKey: { appuserKey }, deletedAt: null, recordActive: true },
    { populate: ['tenantKey'] },
  );
  const tenantKey = appuserTenant?.tenantKey;
  if (!tenantKey) throw new NotFoundError('Tenant not found');
  return tenantKey.tenantKey;
}

function summaryFor(series: RecurringSeries) {
  const included = isExpectedRecurring(series);
  return {
    ...(included ? totalsForIncludedSeries(series) : emptySummaryTotals()),
    detectedIncludedCount: included ? 1 : 0,
    needsReviewCount: series.status === RecurringSeriesStatus.candidate && !included ? 1 : 0,
  };
}

function totalsForIncludedSeries(series: RecurringSeries): Omit<SummaryTotals, 'count'> {
  const fixed = series.amountType === RecurringAmountType.fixed ? monthlyAmount(series, 'fixed') : 0;
  const min = series.amountType === RecurringAmountType.variable ? monthlyAmount(series, 'min') : fixed;
  const max = series.amountType === RecurringAmountType.variable ? monthlyAmount(series, 'max') : fixed;
  const isSubscription = series.type === RecurringSeriesType.subscription;

  return {
    billMaxTotal: isSubscription ? 0 : max,
    billMinTotal: isSubscription ? 0 : min,
    fixedTotal: fixed,
    monthlyMaxTotal: max,
    monthlyMinTotal: min,
    monthlyTotal: max,
    subscriptionMaxTotal: isSubscription ? max : 0,
    subscriptionMinTotal: isSubscription ? min : 0,
    variableMaxTotal: series.amountType === RecurringAmountType.variable ? max : 0,
    variableMinTotal: series.amountType === RecurringAmountType.variable ? min : 0,
  };
}
