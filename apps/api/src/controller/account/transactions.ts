import { LoadStrategy, LockMode, QueryOrder } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { startOfMonth } from 'date-fns';
import type { NextFunction, Request, Response } from 'express';
import { orderBy, pick } from 'lodash-es';
import type { z } from 'zod';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { Category } from '@entity/Category';
import { Rule } from '@entity/Rule';
import { BankWait, FxStatus, SettlementBasis, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionType } from '@entity/TransactionType';
import { type AuthedContext, authedContext, authedUser } from '@middleware/authed-context';
import { answerSaver } from '@middleware/request-key';
import { accountActor, assertTransactionsWritable, assertTransactionWritable, loadSharedAccountKeys, onlyWritableTransactions } from '@service/account/account-access';
import { recordFirstManualTransaction, requestPlatform } from '@service/analytics/service-events.service';
import { convertWithStatus, type FxConversion, rateScope } from '@service/currency/exchange-rate';
import { loadActiveMembers, transactionAttributionDto } from '@service/household/member-attribution';
import { linkPostedInstallments } from '@service/installment/installment-plan.service';
import { keepLoanBalancesCovered, lockLoansRepaidBy, repaysUnlockedLoan } from '@service/loan/loan-balance-guard';
import { assertRepaymentsStayCovered } from '@service/loan/loan-repayment-validity';
import { loadViewerSpendingLines } from '@service/reports/spending-lines';
import { type RuleSuggestion, suggestRuleAfterRecategorization } from '@service/rules/rule-suggestion.service';
import { chainAccountAmount, chainAppuserAmount, isBankLinkedAccount, isForeignToAccount, rebuildAroundMembers, recalculateChainFromAccountBalance } from '@service/transaction/balance-chain.service';
import { hasRunningBalance } from '@service/transaction/bank-wait';
import { loadCategorySpendingFlags } from '@service/transaction/category-spending';
import { canBeRaised, isEstimated, onEstimate, restateForeignRows } from '@service/transaction/foreign-settlement.service';
import { findAssignableCategory } from '@service/transaction/household-category';
import { detachManualPair } from '@service/transaction/manual-transfer-unlink.service';
import { assertCanPairIncoming, lockPairAccounts, pairIncoming, transferPreview } from '@service/transaction/manual-transfer.service';
import { toMerchantDto } from '@service/transaction/merchant-logo';
import { normalizeMerchantName } from '@service/transaction/merchant-normalization';
import { findMerchantsNotListed } from '@service/transaction/merchant-visibility';
import { endsTransfer, followOrAsk, paymentAmountOf } from '@service/transaction/paired-entry.service';
import { updateTransactionAttribution } from '@service/transaction/transaction-attribution.service';
import { MANUAL_CATEGORIZATION_SOURCE, TransactionAuditService } from '@service/transaction/transaction-audit.service';
import { applyBulkTransactionChange, BULK_CHANGE_POPULATE } from '@service/transaction/transaction-bulk-update.service';
import { transactionCreationService } from '@service/transaction/transaction-creation.service';
import { canChooseOwnDate, canEditTransactionDate, editTransactionDate } from '@service/transaction/transaction-date-edit.service';
import { findManualDuplicate } from '@service/transaction/transaction-dedup.service';
import { deleteTransactions as deleteTransactionRows, isBankSyncedTransaction } from '@service/transaction/transaction-deletion.service';
import { historyVisibleTo } from '@service/transaction/transaction-history-visibility';
import { listTransactions, toTransactionCategoryDtos } from '@service/transaction/transaction-list.service';
import { addedEntryOf, lockAccounts, lockTransactionRows } from '@service/transaction/transaction-lock';
import { updateTransactionNote } from '@service/transaction/transaction-note.service';
import { getTransactionReviewSummary as getReviewSummary } from '@service/transaction/transaction-review-summary.service';
import { dashboardScope } from '@service/transaction/transaction-scope';
import { loadTransactionSelection } from '@service/transaction/transaction-selection.service';
import { reconcileSplitsWithAmount } from '@service/transaction/transaction-split.service';
import { retypeTransaction, TRANSFER_DESTINATION_POPULATE, transferDestinationOf } from '@service/transaction/transaction-transfer.service';
import { lockTransferMatchingForEdit, lockTransferMatchingForPairing, maybePaired, rematchTransfersAfterEdit, transferMatchingBusy } from '@service/transaction/transfer-matching.service';
import { applyUserCategorization } from '@service/transaction/user-categorization.service';
import { withAccountNameOrNull } from '@utils/account-name';
import { errorText } from '@utils/database-error';
import { BadRequestError, ConflictError, ERROR_CODE, InternalServerError, NotFoundError, UnauthorizedError } from '@utils/errors';
import logger from '@utils/logger';
import { addMoney, big, convertMoney, roundMoney } from '@utils/money';
import {
  createTransactionRequestSchema,
  deleteTransactionRequestSchema,
  deleteTransactionsRequestSchema,
  getAccountTransactionsRequestSchema,
  getCategorySpendingRequestSchema,
  getTransactionHistoryRequestSchema,
  getTransactionMerchantsRequestSchema,
  getTransactionsRequestSchema,
  transferPreviewRequestSchema,
  updateTransactionRequestSchema,
  updateTransactionsRequestSchema,
} from '@validators/account';
import { zParse } from '@validators/parser';

import { DI } from '../../app.js';

type CategorySpending = Record<
  string,
  {
    amount: number;
    bgColor: string;
    categoryKey: number;
    childCategories: Record<
      string,
      {
        amount: number;
        bgColor: string;
        categoryKey: number;
        currency?: string;
        icon?: string;
        isSystemCategory: boolean;
        numTransactions: number;
        textColor: string;
      }
    >;
    currency?: string;
    icon?: string;
    isSystemCategory: boolean;
    numTransactions: number;
    textColor: string;
  }
>;


export async function createTransaction(req: Request, res: Response, next: NextFunction) {
  const {
    body: {
      categoryId,
      description,
      entryPoint,
      exchangeRate,
      notes,
      originalAmount,
      originalCurrencyId,
      settlementAmount,
      settlementCurrencyId,
      tagIds,
      transactionDate,
      transactionMerchantId,
      transactionMerchantName,
      transactionTypeId,
    },
    params: { accountId },
  } = await zParse(createTransactionRequestSchema, req);
  const authenticatedUser = authedUser(req);

  try {
    // Warn-and-allow duplicate hint (flag-gated, additive). Never blocks the create.
    const duplicateMatch = await findManualDuplicate(DI.em, {
      accountKey: accountId,
      amount: originalAmount ?? settlementAmount,
      transactionDate,
      transactionTypeId,
    });
    const answer = { possibleDuplicate: duplicateMatch !== null };
    const created = await transactionCreationService.createTransaction({
      accountId,
      appuserKey: authenticatedUser.appuserKey,
      categoryId,
      description,
      enteredByHand: true,
      exchangeRate,
      notes,
      originalAmount,
      originalCurrencyId,
      settlementAmount,
      settlementCurrencyId,
      tagIds,
      transactionDate,
      transactionMerchantId,
      transactionMerchantName,
      transactionTypeId,
    }, undefined, answerSaver(req, 201, answer));
    await recordFirstManualTransaction(DI.em, authenticatedUser, {
      entry_point: entryPoint ?? 'other',
      platform: requestPlatform(req),
    });
    if (duplicateMatch) {
      // Record that the fingerprint flagged a possible duplicate but we still created the
      // row. Distinct from the sync path's DEDUP_SKIPPED (which skips the create) so audits can tell
      // legitimate manual collisions apart from data-losing skips. Best-effort; never blocks.
      await TransactionAuditService.log(DI.em, {
        accountKey: accountId,
        actorAppuserKey: authenticatedUser.appuserKey,
        actorType: TransactionAuditActorType.USER,
        // The row is the account owner's; the member who added it is the actor.
        appuserKey: created.appuserKey?.appuserKey ?? authenticatedUser.appuserKey,
        changes: {
          flaggedAgainstTransactionKey: { from: null, to: duplicateMatch.existing.transactionKey },
          matchedOn: { from: null, to: duplicateMatch.matchedOn },
        },
        eventType: TransactionAuditEventType.DEDUP_FLAGGED,
        source: 'manual-transaction',
        tenantKey: created.tenantKey!.tenantKey,
        transactionKey: created.transactionKey,
      });
    }
    // A hand-entered row that names an installment of one of the card's plans ("PARC 03/12") pays
    // it, as a synced one does. Best-effort: the row is already stored.
    if (created.tenantKey) {
      await linkPostedInstallments(DI.em, { accountKeys: [accountId], tenantKey: created.tenantKey.tenantKey }).catch((error: unknown) => {
        logger.warn({ error: errorText(error) }, 'Installment linking failed');
      });
    }
    return res.status(201).json(answer);
  } catch (err) {
    next(err);
    return;
  }
}

export async function getAccountTransactions(req: Request, res: Response) {
  // The path `accountId` is authoritative (route is `GET /:accountId/transaction`); the
  // `?accountId=` query is legacy and tolerated for rolling compatibility.
  const {
    query: { categoryKeys, confidence, cursor, direction, excludeNonSpending, excludeTransfers, fromDate, includeHidden, limit, memberCurrency, merchantKeys, merchantSearch, statuses, tagKeys, timezone, toDate, transactionTypes, unreviewedOnly },
  } = await zParse(getAccountTransactionsRequestSchema, req);
  const accountParam = req.params['accountId'];
  const accountKey = Number.parseInt(typeof accountParam === 'string' ? accountParam : '', 10);
  if (!Number.isInteger(accountKey) || accountKey <= 0) throw new BadRequestError('Account id is required');
  const { tenant, user } = authedContext(req);
  const page = await listTransactions({
    cursor,
    filters: { categoryKeys, confidence, direction, excludeNonSpending, excludeTransfers, fromDate, includeHidden, memberCurrencyCode: memberCurrency, merchantKeys, merchantSearch, statuses, tagKeys, timeZone: timezone, toDate, transactionTypes, unreviewedOnly },
    householdRole: req.householdRole,
    limit,
    scope: { accountKey },
    tenantKey: tenant.tenantKey,
    viewerAppuserKey: user.appuserKey,
  });
  return res.json(page);
}

export async function getCategorySpending(req: Request, res: Response, _next: NextFunction) {
  const { tenant, user } = authedContext(req);
  const {
    query: { fromDate, limit, memberKeys, timezone, toDate },
  } = await zParse(getCategorySpendingRequestSchema, req);

  // The dashboard's rows (`dashboardScope`), money out only: pending counts, EXPIRED rows
  // never moved money, a transfer between own accounts is not spending, and a row wholly in
  // categories that are not spending is left out (`spending-lines.ts`). The assistant's spending
  // tools read the same lines.
  const scope = dashboardScope({ dateRange: { from: fromDate ?? startOfMonth(new Date()), timeZone: timezone, to: toDate }, members: memberKeys, tenantKey: tenant.tenantKey, viewerAppuserKey: user.appuserKey });
  const spending = await loadViewerSpendingLines(DI.em, { scope, tenant, viewer: user });
  const viewerCurrency = spending.currencyCode;
  // Keyed by top-level category name. Every expense adds to its top-level entry, whether it sits
  // on that category directly or on one of its children.
  const categorySpending: CategorySpending = {};
  type CategoryDisplay = Pick<Category, 'bgColor' | 'categoryKey' | 'icon' | 'isSystemCategory' | 'textColor'>;
  const display = (category: CategoryDisplay, currency: string | undefined) => ({
    bgColor: category.bgColor,
    categoryKey: category.categoryKey,
    currency,
    icon: category.icon,
    isSystemCategory: category.isSystemCategory,
    textColor: category.textColor,
  });
  const uncategorized: CategoryDisplay = { bgColor: '#000000', categoryKey: -1, icon: undefined, isSystemCategory: true, textColor: '#FFFFFF' };
  // Each line of a split transaction counts in its own category, like a separate transaction.
  const lines = spending.lines.map((line) => ({ amount: line.amount, category: line.category ?? undefined, currency: viewerCurrency }));
  for (const { amount, category: trxCategory, currency } of lines) {
    const parentCategory = trxCategory?.parentCategory ?? undefined;
    const topLevel = parentCategory ?? trxCategory;
    const topLevelName = topLevel?.name ?? 'Uncategorized';

    const entry = (categorySpending[topLevelName] ??= { ...display(topLevel ?? uncategorized, currency), amount: 0, childCategories: {}, numTransactions: 0 });
    entry.amount = addMoney(entry.amount, amount);
    entry.numTransactions += 1;

    if (parentCategory && trxCategory) {
      const child = (entry.childCategories[trxCategory.name] ??= { ...display(trxCategory, currency), amount: 0, numTransactions: 0 });
      child.amount = addMoney(child.amount, amount);
      child.numTransactions += 1;
    }
  }

  const transformedData = Object.entries(categorySpending).map(([name, { childCategories, ...rest }]) => ({
    childCategories: Object.entries(childCategories).map(([name, rest]) => ({
      name,
      ...rest,
    })),
    name,
    ...rest,
  }));

  const limitedData = orderBy(transformedData, 'amount', 'desc').slice(0, limit);
  // Every category's spending, the ones past `limit` included, so a client's shares are of the
  // period's whole spending rather than of the rows it shows.
  const totalSpending = transformedData.reduce((sum, entry) => addMoney(sum, entry.amount), 0);

  return res.json({ categorySpending: limitedData, completeness: spending.completeness, totalSpending });
}

export async function getTransactionHistory(req: Request, res: Response, next: NextFunction) {
  const {
    params: { transactionId },
  } = await zParse(getTransactionHistoryRequestSchema, req);
  const user = req.user;
  const tenant = req.tenant;
  if (!user || !tenant) {
    next(new UnauthorizedError('Authentication required'));
    return;
  }
  // Ownership + tenant scope check before exposing any history.
  // An explicitly-requested transaction (already id/tenant-scoped) must be loadable even
  // when hidden — a revealed transaction's audit history must not 404. Disable only the hidden filter.
  const transaction = await DI.em.findOne(
    Transaction,
    {
      deletedAt: undefined,
      tenantKey: tenant,
      transactionKey: transactionId,
    },
    { filters: { [HIDDEN_FILTER]: false } },
  );
  if (!transaction) {
    next(new NotFoundError('Transaction not found'));
    return;
  }
  const history = await DI.em.find(
    TransactionAuditLog,
    { deletedAt: undefined, tenantKey: tenant, transactionKey: transaction },
    { orderBy: { createdAt: QueryOrder.DESC } },
  );
  // An entry a rule wrote names the rule, so the history can say which one. Both members see every
  // household rule; a rule deleted since keeps its name here.
  const ruleKeysOf = (entry: TransactionAuditLog): number[] => {
    const ruleKeys = (entry.changes as null | Record<string, undefined | { to?: unknown }>)?.['ruleKeys']?.to;
    return Array.isArray(ruleKeys) ? ruleKeys.filter((key): key is number => Number.isInteger(key)) : [];
  };
  const ruleKeys = [...new Set(history.flatMap(ruleKeysOf))];
  const rules = ruleKeys.length > 0 ? await DI.em.find(Rule, { ruleKey: { $in: ruleKeys }, tenantKey: tenant }, { fields: ['name', 'ruleKey'] }) : [];
  const ruleNames = new Map(rules.map((rule) => [rule.ruleKey, rule.name]));
  const visibleChanges = await historyVisibleTo(DI.em, history.map((entry) => entry.changes), accountActor(req));
  const transformedData = history.map((entry) => {
    const picked = { ...pick(entry, ['transactionAuditLogKey', 'eventType', 'actorType', 'actorAppuserKey.appuserKey', 'source', 'createdAt']), changes: visibleChanges(entry.changes) };
    const named = ruleKeysOf(entry).flatMap((ruleKey) => {
      const name = ruleNames.get(ruleKey);
      return name === undefined ? [] : [{ name, ruleKey }];
    });
    return named.length > 0 ? { ...picked, rules: named } : picked;
  });
  return res.json({ history: transformedData });
}

export async function getTransactionMerchants(req: Request, res: Response) {
  const {
    query: { keys, limit, search },
  } = await zParse(getTransactionMerchantsRequestSchema, req);
  const { appuserKey, tenantKey } = authedContext(req);
  const normalizedSearch = search ? normalizeMerchantName(search) : undefined;
  const leftOutKeys = await findMerchantsNotListed(tenantKey, appuserKey);

  const transactionMerchants = await DI.em.find(
    TransactionMerchant,
    {
      deletedAt: undefined,
      ...(normalizedSearch ? { normalizedName: { $like: `%${normalizedSearch}%` } } : {}),
      ...(keys || leftOutKeys.length > 0
        ? { transactionMerchantKey: { ...(keys ? { $in: keys } : {}), ...(leftOutKeys.length > 0 ? { $nin: leftOutKeys } : {}) } }
        : {}),
      tenantKey: req.tenant,
    },
    {
      // Named merchants are bounded by the validator, and all of them are wanted.
      limit: keys ? keys.length : limit,
      orderBy: { name: QueryOrder.ASC },
    },
  );
  return res.json({ transactionMerchants: transactionMerchants.map(toMerchantDto) });
}

export async function getTransactions(req: Request, res: Response) {
  const {
    query: { accountKeys, categoryKeys, confidence, cursor, direction, excludeNonSpending, excludeTransfers, fromDate, includeHidden, limit, memberCurrency, memberKeys, merchantKeys, merchantSearch, statuses, tagKeys, timezone, toDate, transactionTypes, unreviewedOnly },
  } = await zParse(getTransactionsRequestSchema, req);
  const { tenant, user } = authedContext(req);
  const page = await listTransactions({
    cursor,
    filters: { accountKeys, categoryKeys, confidence, direction, excludeNonSpending, excludeTransfers, fromDate, includeHidden, memberCurrencyCode: memberCurrency, members: memberKeys, merchantKeys, merchantSearch, statuses, tagKeys, timeZone: timezone, toDate, transactionTypes, unreviewedOnly },
    householdRole: req.householdRole,
    limit,
    scope: 'all-accounts',
    tenantKey: tenant.tenantKey,
    viewerAppuserKey: user.appuserKey,
  });
  return res.json(page);
}

export async function getTransferPreview(req: Request, res: Response) {
  const { params, query } = await zParse(transferPreviewRequestSchema, req);
  return res.json(await transferPreview(DI.em, accountActor(req), params.transactionId, query.accountKey, query));
}

/** The home's review status: the review inbox's count and the amount at stake. */
export async function getTransactionReviewSummary(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  return res.json(await getReviewSummary({ householdRole: req.householdRole, tenantKey: tenant.tenantKey, viewerAppuserKey: user.appuserKey }));
}

export async function getTransactionTypes(_req: Request, res: Response) {
  const transactionTypes = await DI.em.find(
    TransactionType,
    {},
    {
      orderBy: { name: QueryOrder.ASC },
    },
  );
  // pick only the key and name
  const transformedData = transactionTypes.map((t) => pick(t, ['transactionTypeKey', 'name']));
  return res.json({ transactionTypes: transformedData });
}

const UPDATE_TRANSACTION_POPULATE = ['accountKey', 'appuserTransactionCategories.categoryKey', 'settlementCurrencyKey', 'appuserCurrencyKey', 'transactionTypeKey', 'transactionMerchantKey', ...TRANSFER_DESTINATION_POPULATE] as const;

export async function updateTransaction(req: Request, res: Response, next: NextFunction) {
  const {
    body,
    params: { transactionId },
  } = await zParse(updateTransactionRequestSchema, req);
  // Authorize before any database access — a missing user or unresolved tenant must never
  // reach the data layer, and every lookup below is scoped by both owner and tenant.
  const context = authedContext(req);
  const transaction = await DI.em.findOne(
    Transaction,
    {
      deletedAt: undefined,
      tenantKey: context.tenant,
      transactionKey: transactionId,
    },
    {
      // A revealed hidden transaction (already id/tenant-scoped) must be editable — e.g.
      // re-categorizing it — without a false not-found. Disable only the hidden filter.
      filters: { [HIDDEN_FILTER]: false },
      populate: UPDATE_TRANSACTION_POPULATE,
    },
  );
  if (!transaction) {
    next(new NotFoundError('Transaction not found'));
    return;
  }
  if (body.transactionDate !== undefined && !canEditTransactionDate(transaction) && !canChooseOwnDate(transaction)) {
    throw new BadRequestError('Only transactions you entered or your bank sent can change date', ERROR_CODE.TRANSACTION_DATE_NOT_EDITABLE);
  }
  if (body.description !== undefined) await assertTransactionWritable(DI.em, transactionId, accountActor(req));
  try {
    const previousDate = transaction.transactionDate;
    // An amount or date the loan it repays cannot take must also roll back any other fields in the request.
    // So must a transfer whose other side can't be added. A row on no account has none to lock.
    const editPair = body.transferIncoming !== undefined
      || (transaction.accountKey != null && (body.transactionType !== undefined || body.transferDestination !== undefined));
    const applied = editPair || body.updatedAmount !== undefined || body.transactionDate !== undefined
      ? await applyLockedTransactionUpdate(transaction, body, context)
      : await applyTransactionUpdate(transaction, body, context);
    let updated = applied.transaction;
    if (body.updatedAmount !== undefined || body.transactionDate !== undefined || body.transferIncoming !== undefined) {
      // A new amount or date can make or break a transfer pair, and adding a transfer's other side
      // frees the row matching had paired it with: match again over the row's old and new days, and the
      // day of the row it freed, once the edit has committed. Best-effort: a failure is logged and the edit stands.
      // A date a person moved ends the row's pair once its sides are more than the window apart; the
      // same date sent again moves nothing.
      const dateMoved = body.transactionDate !== undefined && previousDate?.getTime() !== updated.transactionDate?.getTime();
      const dateEditedKeys = dateMoved ? [updated.transactionKey] : [];
      await rematchTransfersAfterEdit(DI.em, { dateEditedKeys, dates: [previousDate, updated.transactionDate, applied.freedOn], tenantKey: context.tenant.tenantKey });
      // Answer with the row as stored: the edit ran on its own unit of work, and matching on
      // another, which may have changed the row's type.
      updated = await rereadEditedTransaction(updated, context);
    }
    return res.json(await transactionUpdateResponse(updated, applied.ruleSuggestion, context));
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof BadRequestError) { next(error); return; }
    throw error;
  }
}

/** How often an edit starts over because its row was linked to something else while it waited for a lock. */
const MAX_EDIT_RESTARTS = 3;

interface AmountEdit {
  amount: number;
  /** Worked out from an estimated rate, so a better one for the day works it out again. */
  estimated?: boolean;
  raisesOriginal: boolean;
}

/** The row was linked to a loan, or to an entry added for it, after those were locked: the edit must roll back and lock again. */
class LinkedMeanwhileError extends Error {}

/**
 * {@link applyTransactionUpdate} in a transaction of its own that holds the row's loans, account
 * and row. Locking comes before any write, so an edit that starts over has done nothing yet.
 */
async function applyLockedTransactionUpdate(transaction: Transaction, body: Parameters<typeof applyTransactionUpdate>[1], context: AuthedContext) {
  for (let restarts = 0; restarts <= MAX_EDIT_RESTARTS; restarts += 1) {
    try {
      return await DI.em.transactional((em) => applyTransactionUpdate(transaction, body, context, em));
    } catch (error) {
      if (!(error instanceof LinkedMeanwhileError)) throw error;
    }
  }
  throw new ConflictError('The transaction changed during the edit. Try again');
}

async function applyTransactionUpdate(
  initialTransaction: Transaction,
  { asksAboutEntry, attributedAppuserKey, categoryKey, description, notes, pairedEntry, pairedEntryAmount, pairedEntryQuestion, settlementCurrency, statementDateOverride, transactionDate, transactionType, transferDestination, transferIncoming, updatedAmount: requestedAmount }: z.output<typeof updateTransactionRequestSchema>['body'],
  { tenant, tenantKey, user }: AuthedContext,
  amountEditEm?: EntityManager,
) {
  const em = amountEditEm ?? DI.em;
  // A new type, destination or category runs transfer matching inside the amount edit's transaction: wait for a
  // run in progress before locking and writing the row it may be about to write.
  // Matching can't be put off when the edit itself writes a pair's links.
  const actor = { appuserKey: user.appuserKey, tenantKey };
  const retypes = transactionType !== undefined || transferDestination !== undefined;
  // An answer about the entry of a payment that is no longer a transfer out ends the pair.
  const unpairs = retypes || pairedEntryQuestion !== undefined;
  const pairs = transferIncoming !== undefined || (unpairs && maybePaired(initialTransaction));
  if (transferIncoming && transferDestination?.type !== 'account') throw new BadRequestError('Choose a manual account');
  if (amountEditEm && pairs) await lockTransferMatchingForPairing(em, tenantKey);
  else if (amountEditEm && (retypes || categoryKey)) await lockTransferMatchingForEdit(em, tenantKey);
  const target = transferDestination?.type === 'account' ? transferDestination.key : undefined;
  const lockedEdit = amountEditEm ? await lockTransactionForEdit(em, initialTransaction, tenant, retypes ? { target } : undefined) : null;
  const transaction = lockedEdit?.transaction ?? initialTransaction;
  const amountBefore = paymentAmountOf(transaction);
  if (unpairs && !pairs && maybePaired(transaction)) throw transferMatchingBusy();
  if (transferIncoming && target !== undefined) await assertCanPairIncoming(em, actor, transaction.transactionKey, target);
  let updatedAmount = requestedAmount === undefined ? undefined : withUneditedSign(transaction, requestedAmount);
  let estimated: boolean | undefined;
  let raisesOriginal = false;
  if (lockedEdit && updatedAmount !== undefined) {
    ({ amount: updatedAmount, estimated, raisesOriginal } = await settleForAmountEdit(em, lockedEdit, { amount: updatedAmount, currency: settlementCurrency, editorKey: user.appuserKey }));
  }
  if (updatedAmount !== undefined) await assertRepaymentsStayCovered(em, transaction, tenantKey, updatedAmount);
  const reply = { amount: pairedEntryAmount, answer: pairedEntry, asks: asksAboutEntry, question: pairedEntryQuestion };
  // The type the row already has, sent along with the amount, changes nothing.
  const newType = transactionType === transaction.transactionTypeKey?.name ? undefined : transactionType;
  const ends = lockedEdit !== null && updatedAmount !== undefined && newType === undefined && !transferIncoming
    && await endsTransfer(em, transaction, { before: amountBefore, now: { ...paymentAmountOf(transaction), amount: updatedAmount } }, actor, reply);
  // "Mark as transfer" first: it validates everything it was given before changing anything.
  if (retypes || ends) {
    // One transaction for the re-type and its flush (an amount edit already runs in one): clearing a
    // hidden destination writes the row directly, and must not stand without the type and audit entry.
    const retype = async (tx: EntityManager) => {
      const outcome = await retypeTransaction(tx, { actor: user, tenant, transaction, ...(ends ? { endsTransfer: true } : { destination: transferDestination, typeName: newType }) });
      if (transaction.manualTransferRole && (outcome.typeChanged || outcome.destinationChanged)) {
        const remove = await detachManualPair(tx, actor, transaction, pairedEntry === 'update' ? undefined : pairedEntry);
        // Matching waits for the rest of the edit: the payment, unlinked for now, could pair elsewhere.
        if (remove) await deleteTransactionRows(tx, actor, [remove], undefined, { rematch: false });
      }
      await tx.flush();
      return outcome;
    };
    const { destinationChanged, typeChanged } = amountEditEm ? await retype(em) : await em.transactional(retype);
    // Let transfer matching look at the row again now: a row marked as a transfer may pair with its
    // other half, and one marked as not a transfer leaves its pair (its partner gets its type back).
    if (!transferIncoming && typeChanged) {
      await rematchTransfersAfterEdit(em, { dates: [transaction.transactionDate], tenantKey: tenant.tenantKey });
    } else if (!transferIncoming && destinationChanged) {
      // A portfolio or a goal named as where the money went can end a pair with a guessed salary:
      // match again over the row's day. Best-effort, like matching after any other edit.
      const matched = await rematchTransfersAfterEdit(em, { dates: [transaction.transactionDate], tenantKey: tenant.tenantKey });
      if (matched && matched.rowsChanged > 0) await em.refresh(transaction, { filters: { [HIDDEN_FILTER]: false }, populate: UPDATE_TRANSACTION_POPULATE });
    }
  }
  // A rule offer when this change repeats a pattern of the member's own recategorizations.
  let ruleSuggestion: null | RuleSuggestion = null;
  if (categoryKey) {
    const category = await findAssignableCategory(em, tenant, categoryKey);
    if (!category) throw new NotFoundError('Category not found');
    // Choosing a category is reviewing the transaction, as it is for many at once
    // (`applyBulkTransactionChange`): it leaves the review inbox.
    const wasReviewed = transaction.reviewed;
    transaction.reviewed = true;
    const previousCategory = (await applyUserCategorization(em, { actor: user, category, transactions: [transaction] })).get(transaction.transactionKey);
    await TransactionAuditService.log(em, {
      accountKey: transaction.accountKey?.accountKey ?? null,
      actorAppuserKey: user.appuserKey,
      actorType: TransactionAuditActorType.USER,
      appuserKey: user.appuserKey,
      changes: {
        categoryKey: { from: previousCategory?.categoryKey ?? null, to: category.categoryKey },
        ...(wasReviewed ? {} : { reviewed: { from: false, to: true } }),
      },
      eventType: TransactionAuditEventType.CATEGORIZED,
      source: MANUAL_CATEGORIZATION_SOURCE.USER_EDIT,
      tenantKey: tenant.tenantKey,
      transactionKey: transaction.transactionKey,
    });
    if (previousCategory?.categoryKey !== category.categoryKey) {
      ruleSuggestion = await suggestRuleAfterRecategorization(em, { appuserKey: user.appuserKey, category, tenantKey, transactionKeys: [transaction.transactionKey] });
    }
    // A category in Income keeps a row out of a transfer pair, and one out of it lets the row pair:
    // match again now, so the pair ends or forms with this edit rather than at the next sync.
    // Best-effort: a failure is logged, and the saved category still stands. Not before the other side
    // of a transfer is added below: a pair a person makes is theirs, whatever the category.
    const matched = transferIncoming ? null : await rematchTransfersAfterEdit(em, { dates: [transaction.transactionDate], tenantKey: tenant.tenantKey });
    // Matching ran on its own unit of work: read the row again so the response shows its new type.
    if (matched && matched.rowsChanged > 0) await em.refresh(transaction, { filters: { [HIDDEN_FILTER]: false }, populate: UPDATE_TRANSACTION_POPULATE });
  }
  // `null` (or an empty note) clears it.
  if (notes !== undefined) {
    await updateTransactionNote(em, { appuser: user, tenant }, transaction, notes);
  }
  // "Spent by": a member of the household, `shared`, or null for the account's default.
  if (attributedAppuserKey !== undefined) {
    await updateTransactionAttribution(em, { appuser: user, tenant }, transaction, attributedAppuserKey);
  }
  if (lockedEdit) {
    const { account, loans, transaction: lockedTransaction } = lockedEdit;
    // A repayment's date and amount are part of its loan's balance. The refusal says that the transaction pays
    // a loan, which the person editing it may not know.
    await keepLoanBalancesCovered(em, loans, async () => {
      if (updatedAmount !== undefined) {
        const auditBefore = {
          appuserCurrencyBalance: lockedTransaction.appuserCurrencyBalance,
          balance: lockedTransaction.balance,
          editedSettlementAmount: lockedTransaction.editedSettlementAmount,
        };

        // Edit Amount. The chain helper accumulates using each row's stored `settlementAmount` /
        // `appuserSettlementAmount`, so we update the anchor row in place before asking the helper to
        // recompute the suffix — keeping the Big-decimal arithmetic in the one module that owns it.
        // The pre-edit amounts: the chain needs them to open on an account's oldest row.
        const previous = {
          appuserSettlementAmount: chainAppuserAmount(lockedTransaction),
          settlementAmount: chainAccountAmount(lockedTransaction),
        };
        const settledBefore = lockedTransaction.settlementAmount;
        // The bank's balance has this one, whatever amount the person typed: it stays, and the earlier
        // balances take the difference.
        const rebuildEarlier = lockedTransaction.bankWait === BankWait.IN_BALANCE && lockedTransaction.transactionDate && isBankLinkedAccount(account)
          ? await rebuildAroundMembers(em, account, lockedTransaction.transactionDate)
          : null;
        // A correction of an amount we converted, or were never told, is the amount charged now.
        if (raisesOriginal) lockedTransaction.uneditedSettlementAmount = updatedAmount;
        else lockedTransaction.uneditedSettlementAmount ??= lockedTransaction.settlementAmount;
        lockedTransaction.editedSettlementAmount = updatedAmount;
        // Through the one rate resolver and `convertMoney`: with no rate, no converted amount is
        // stored (`missing`), never the amount in the settlement currency.
        const { appuserCurrencyKey, settlementCurrencyKey } = lockedTransaction;
        if (!settlementCurrencyKey || !appuserCurrencyKey) throw new InternalServerError('Transaction currencies not set');
        // A row still waiting for a rate into its account's currency stays not converted.
        const waits = isForeignToAccount(lockedTransaction) && lockedTransaction.fxStatus === FxStatus.MISSING && !isBankSyncedTransaction(lockedTransaction);
        const converted: FxConversion = waits && lockedTransaction.appuserSettlementAmount == null
          ? { amount: null, fxStatus: FxStatus.MISSING, rate: null }
          : await convertWithStatus(em, updatedAmount, settlementCurrencyKey, appuserCurrencyKey, lockedTransaction.transactionDate ?? new Date(), rateScope(tenant));
        lockedTransaction.appuserSettlementAmount = converted.amount;
        lockedTransaction.appuserCurrencyExchangeRate = converted.rate ?? undefined;
        lockedTransaction.fxStatus = waits ? FxStatus.MISSING : onEstimate(converted.fxStatus, estimated ?? false);
        // The person's word, unless it is their part of an amount we worked out (`settleForAmountEdit`).
        if (estimated === undefined && !isForeignToAccount(lockedTransaction)) lockedTransaction.settlementBasis = SettlementBasis.STATED;
        // Mirror the edit onto the chain's stored `settlementAmount` so the helper accumulates from
        // the new value (the chain is the source of truth for the running-balance recomputation;
        // `editedSettlementAmount` is just a flag for callers that care to distinguish edited rows).
        lockedTransaction.settlementAmount = updatedAmount;

        // Same chain helper as bank sync, anchored on the edited row so rows before it are
        // untouched. The helper returns the new tail so we can update account.balance.
        // An entry waiting for the bank is in no balance, so none moves with its amount.
        await rebuildEarlier?.();
        const { tail } = hasRunningBalance(lockedTransaction) && !rebuildEarlier
          ? await recalculateChainFromAccountBalance(em, account, { previous, transactionKey: lockedTransaction.transactionKey })
          : { tail: null };
        // No tail: a bank account that has never had a balance, whose rows hold none either. There is
        // nothing to write, and 0 would be a balance nobody reported.
        if (tail) {
          account.balance = tail.balance;
          account.appuserCurrencyBalance = tail.appuserCurrencyBalance;
          if (tail.appuserCurrencyBalance === null) account.fxStatus = FxStatus.MISSING;
          em.persist(account);
        }

        // A split follows its transaction's amount: its lines are rescaled (and the row goes back to
        // the review inbox), or the split is removed when it can no longer be kept.
        await reconcileSplitsWithAmount(em, lockedTransaction, { actorAppuserKey: user.appuserKey, actorType: TransactionAuditActorType.USER, source: 'transaction-amount-edit' });

        // Record the money edit atomically with the balance changes (flush:false → commits with this tx).
        await TransactionAuditService.log(
          em,
          {
            accountKey: account.accountKey,
            actorAppuserKey: user.appuserKey,
            actorType: TransactionAuditActorType.USER,
            appuserKey: user.appuserKey,
            changes: {
              appuserCurrencyBalance: { from: auditBefore.appuserCurrencyBalance, to: lockedTransaction.appuserCurrencyBalance },
              balance: { from: auditBefore.balance, to: lockedTransaction.balance },
              editedSettlementAmount: { from: auditBefore.editedSettlementAmount, to: lockedTransaction.editedSettlementAmount },
              settlementAmount: { from: settledBefore ?? null, to: lockedTransaction.settlementAmount },
            },
            eventType: TransactionAuditEventType.USER_EDIT,
            source: 'transaction-amount-edit',
            tenantKey: tenant.tenantKey,
            transactionKey: lockedTransaction.transactionKey,
          },
          { flush: false },
        );
      }
      if (transactionDate !== undefined) {
        // Transfer matching runs once the edit has committed (`updateTransaction`).
        await editTransactionDate(em, {
          account,
          actorKey: user.appuserKey,
          date: transactionDate,
          row: lockedTransaction,
          tenantKey: tenant.tenantKey,
        });
      }
      await em.flush();
    }, undefined, ERROR_CODE.TRANSACTION_HAS_LOAN_REPAYMENT);
    // A new date can work an amount in another currency out again, so after both; and only once nothing
    // else about them is refused, since it may ask the person.
    const remove = await followOrAsk(em, lockedTransaction, amountBefore, actor, reply);
    if (remove) await deleteTransactionRows(em, actor, [remove], undefined, { rematch: false });
  }
  // A statement override moves the row between credit-card statements without touching its date,
  // its amount or any balance. `null` clears it, so the transaction date decides again.
  if (statementDateOverride !== undefined) {
    transaction.statementDateOverride = statementDateOverride ?? undefined;
    await em.persist(transaction).flush();
  }
  if (description !== undefined && description !== (transaction.description ?? '')) {
    const previous = transaction.description ?? null;
    transaction.description = description;
    transaction.descriptionEditedByUser = true;
    em.persist(transaction);
    await TransactionAuditService.log(em, {
      accountKey: transaction.accountKey?.accountKey ?? null,
      actorAppuserKey: user.appuserKey,
      actorType: TransactionAuditActorType.USER,
      appuserKey: user.appuserKey,
      changes: { description: { from: previous, to: description } },
      eventType: TransactionAuditEventType.USER_EDIT,
      source: 'user-edit',
      tenantKey: tenant.tenantKey,
      transactionKey: transaction.transactionKey,
    }, { flush: false });
    await em.flush();
  }

  const freedOn = transferIncoming && target !== undefined ? await pairIncoming(em, actor, transaction, target, transferIncoming.amount) : undefined;
  return { freedOn, ruleSuggestion, transaction };
}

/**
 * Lock what an edit of the row's amount, date or transfer changes. The entry added for a payment follows
 * its amount (`paired-entry.service.ts`), so its account is locked with the payment's, before any row.
 */
async function lockTransactionForEdit(em: EntityManager, transaction: Transaction, tenant: AuthedContext['tenant'], pairing?: { target?: number }) {
  const accountKey = transaction.accountKey?.accountKey;
  if (accountKey == null) throw new NotFoundError('Account not found');
  // A loan this row repays comes first, as the loan's own routes lock it before the transaction.
  const loans = await lockLoansRepaidBy(em, tenant.tenantKey, transaction.transactionKey);
  const entry = await addedEntryOf(em, tenant.tenantKey, transaction.transactionKey);
  if (pairing) await lockPairAccounts(em, tenant.tenantKey, transaction, pairing.target);
  else if (entry) await lockAccounts(em, tenant.tenantKey, [accountKey, entry.accountKey]);
  // Hold the account lock before locking its row, as balance maintenance does.
  const account = await em.findOne(Account, { accountKey, deletedAt: undefined, tenantKey: tenant }, { lockMode: pairing || entry ? undefined : LockMode.PESSIMISTIC_WRITE, refresh: true });
  if (!account) throw new NotFoundError('Account not found');
  const lockedTransaction = await em.findOne(Transaction, {
    accountKey: account,
    deletedAt: undefined,
    tenantKey: tenant,
    transactionKey: transaction.transactionKey,
  }, {
    filters: { [HIDDEN_FILTER]: false },
    lockMode: LockMode.PESSIMISTIC_WRITE,
    refresh: true,
  });
  if (!lockedTransaction) throw new NotFoundError('Transaction not found');
  // Loaded apart: beside the lock, the currencies and the type would be locked too, and every household's
  // new transactions with them. What the edit relies on is held already: its loans, its accounts and its
  // row, which whoever changes the row's category locks first.
  await em.populate(lockedTransaction, UPDATE_TRANSACTION_POPULATE, { filters: { [HIDDEN_FILTER]: false }, refresh: true, strategy: LoadStrategy.SELECT_IN });
  if (entry) await lockTransactionRows(em, tenant.tenantKey, [entry.transactionKey]);
  // One linked while this waited cannot be locked now: its own routes lock the loan, then the row.
  if (await repaysUnlockedLoan(em, tenant.tenantKey, transaction.transactionKey, loans)) throw new LinkedMeanwhileError();
  const linked = await addedEntryOf(em, tenant.tenantKey, transaction.transactionKey);
  if (linked && linked.transactionKey !== entry?.transactionKey) throw new LinkedMeanwhileError();
  return { account, loans, transaction: lockedTransaction };
}

/**
 * What an amount edit writes, in the currency the row is in once it is settled.
 *
 * A row in another currency than its account's is put in the account's first. The amount is then
 * what the account was charged when the request says it is in the account's currency, and otherwise
 * in the currency the row was shown in, converted at the same rate; with no rate the row waits as
 * it was. An amount may not go above the one before any edit, except one we converted, or that the
 * request states as charged for a purchase in another currency: those can be corrected upwards.
 */
async function settleForAmountEdit(em: EntityManager, { account, transaction }: Awaited<ReturnType<typeof lockTransactionForEdit>>, input: { amount: number; currency?: string; editorKey: number }): Promise<AmountEdit> {
  await em.populate(account, ['currencyKey'], { filters: false });
  await em.populate(transaction, ['originalCurrencyKey'], { filters: false });
  const accountCurrency = account.currencyKey.code;
  const fromBank = isBankSyncedTransaction(transaction);
  const foreign = isForeignToAccount(transaction);
  if (input.currency !== undefined && input.currency !== transaction.settlementCurrencyKey?.code && (input.currency !== accountCurrency || fromBank)) {
    throw new BadRequestError('The amount must be in the transaction\'s currency or its account\'s', ERROR_CODE.TRANSACTION_CURRENCY_MISMATCH);
  }
  const states = input.currency === accountCurrency && !fromBank;
  const exceeds = (amount: number) => exceedsUneditedAmount(transaction, amount);
  const refuse = () => new BadRequestError('Amount cannot be greater than the original amount', ERROR_CODE.TRANSACTION_AMOUNT_ABOVE_ORIGINAL, {
    currency: transaction.settlementCurrencyKey?.code ?? accountCurrency,
    max: String(Math.abs(uneditedAmount(transaction) ?? 0)),
  });
  const restate = async (stated?: number) => {
    await restateForeignRows(em, account, { actorAppuserKey: input.editorKey, rows: { stated, transactionKey: transaction.transactionKey }, source: 'transaction-amount-edit' });
    return !isForeignToAccount(transaction);
  };

  // Balances from before a bank's row in another currency counted converted are put right first, back
  // from the bank's balance: rebuilt with the edit, the difference would land in that balance.
  if (isBankLinkedAccount(account) && (fromBank || !foreign) && !account.legacyBankHistoryThrough) await restate();
  if (foreign && states) {
    if (!(await restate(input.amount))) throw new ConflictError('This transaction is linked to a refund, a loan repayment or an expense group in its own currency. Unlink it first', ERROR_CODE.TRANSACTION_LINKED_IN_OWN_CURRENCY);
    return { amount: input.amount, raisesOriginal: true };
  }
  if (foreign && !fromBank) {
    if (exceeds(input.amount)) throw refuse();
    const shown = transaction.settlementAmount;
    if (!(await restate())) return { amount: input.amount, raisesOriginal: false };
    // With no rate on the row, its amount in the account's currency was stated: the edit keeps the proportion.
    const { settlementAmount, settlementExchangeRate: rate } = transaction;
    if (rate != null) return { amount: convertMoney(input.amount, rate), estimated: await isEstimated(em, transaction, rateScope(account.tenantKey)), raisesOriginal: false };
    return { amount: shown ? roundMoney(big(input.amount).times(settlementAmount ?? 0).div(shown)) : settlementAmount ?? 0, raisesOriginal: false };
  }
  if (!exceeds(input.amount)) return { amount: input.amount, raisesOriginal: false };
  const original = transaction.originalCurrencyKey?.currencyKey;
  const correctable = (states && original !== undefined && original !== account.currencyKey.currencyKey) || (await canBeRaised(em, transaction, rateScope(account.tenantKey)));
  if (!correctable) throw refuse();
  return { amount: input.amount, raisesOriginal: true };
}

/**
 * The edited row as stored, read again after the edit committed. The edit is saved either way, so
 * a failed read is logged and answered with the row in hand; a row deleted since is not found.
 */
async function rereadEditedTransaction(transaction: Transaction, { tenant }: AuthedContext): Promise<Transaction> {
  let stored: null | Transaction;
  try {
    stored = await DI.em.findOne(Transaction, { deletedAt: undefined, tenantKey: tenant, transactionKey: transaction.transactionKey }, { filters: { [HIDDEN_FILTER]: false }, populate: UPDATE_TRANSACTION_POPULATE, refresh: true });
  } catch (error) { // no-excuse-ok: catch -- the edit has committed; answer with the row in hand
    logger.warn({ error: errorText(error), transactionKey: transaction.transactionKey }, 'Reading an edited transaction again failed');
    return transaction;
  }
  if (!stored) throw new NotFoundError('Transaction not found');
  return stored;
}

/** The edited transaction as `PATCH /v1/account/transaction/:transactionId` answers it, with the rule to offer. */
async function transactionUpdateResponse(transaction: Transaction, ruleSuggestion: null | RuleSuggestion, { tenant, tenantKey, user }: AuthedContext) {
  const em = DI.em;
  const transformedData = withAccountNameOrNull(pick(transaction, [
    'transactionKey',
    'transactionDate',
    'bankTransactionDate',
    'statementDateOverride',
    'transactionTypeKey.name',
    'accountKey.accountKey',
    'accountKey.accountName',
    'description',
    'descriptionDirty',
    'settlementAmount',
    'settlementCurrencyKey.code',
    'appuserSettlementAmount',
    'appuserCurrencyKey.code',
    'balance',
    'appuserCurrencyBalance',
    'hidden',
    'notes',
    'reviewed',
  ]));
  // The category as the transaction list shows it: the category's own fields, not the stored assignment.
  const appuserTransactionCategories = transaction.appuserTransactionCategories.getItems().length === 0 ? [] : await categoryRowsOf(transaction, tenant.tenantKey);

  const merchant = transaction.transactionMerchantKey ? { transactionMerchantKey: toMerchantDto(transaction.transactionMerchantKey) } : {};
  const sharedAccountKeys = await loadSharedAccountKeys(em, { appuserKey: user.appuserKey, tenantKey });
  const attribution = transactionAttributionDto(transaction, await loadActiveMembers(em, tenant.tenantKey));
  return { ruleSuggestion, transaction: { ...transformedData, ...merchant, appuserTransactionCategories, attribution, transferDestination: transferDestinationOf(transaction, user.appuserKey, sharedAccountKeys) } };
}

/** The transaction's category as a list row carries it; its parent is loaded for the household's spending flag. */
async function categoryRowsOf(transaction: Transaction, tenantKey: number) {
  await DI.em.populate(transaction, ['appuserTransactionCategories.categoryKey.parentCategory']);
  return toTransactionCategoryDtos(transaction, await loadCategorySpendingFlags(DI.em, tenantKey));
}

/**
 * `PATCH /v1/account/transaction`: categorize, mark reviewed, hide or unhide, and add or remove tags
 * on many transactions at once. The rows are `transactionIds`, or every row `filter` (the list's
 * filters) matches, at most 5,000 (`loadTransactionSelection`). Answers `{ ruleSuggestion }`: a
 * rule to offer after a recategorization that repeats a pattern, or null.
 */
export async function updateTransactions(req: Request, res: Response, next: NextFunction) {
  const {
    body: { addTagIds, categoryId, filter, hidden, removeTagIds, reviewed, transactionIds },
  } = await zParse(updateTransactionsRequestSchema, req);
  const { tenant, user: authenticatedUser } = authedContext(req);
  const appuser = await DI.em.findOne(Appuser, { appuserKey: authenticatedUser.appuserKey }, { populate: ['onboarding'] });
  if (!appuser) {
    next(new InternalServerError('User not found'));
    return;
  }
  let transactions: Transaction[];
  try {
    transactions = await loadTransactionSelection(
      DI.em,
      { householdRole: req.householdRole, tenant, viewerAppuserKey: authenticatedUser.appuserKey },
      filter ? { filter } : { transactionIds: transactionIds ?? [] },
      { populate: BULK_CHANGE_POPULATE },
    );
    transactions = await writableSelection(req, transactions, Boolean(filter));
  } catch (error) {
    next(error);
    return;
  }
  let category: Category | null = null;
  if (categoryId) {
    category = await findAssignableCategory(DI.em, tenant, categoryId);
    if (!category) {
      next(new NotFoundError('Category not found'));
      return;
    }
  }
  const { recategorizedTransactionKeys } = await applyBulkTransactionChange(DI.em, { appuser: authenticatedUser, tenant }, transactions, { addTagIds, category, hidden, removeTagIds, reviewed });
  // Each recategorized row counts once toward a rule suggestion, as if changed one at a time.
  const ruleSuggestion = category
    ? await suggestRuleAfterRecategorization(DI.em, { appuserKey: authenticatedUser.appuserKey, category, tenantKey: tenant.tenantKey, transactionKeys: recategorizedTransactionKeys })
    : null;

  return res.json({ ruleSuggestion });
}

/**
 * The rows of a bulk write the caller may change. Named rows must all be on accounts they can
 * change (403 `account_read_only` otherwise); a filter's matches on accounts they may only view
 * are left out, so "everything this filter matches" means everything they can change.
 */
async function writableSelection(req: Request, transactions: Transaction[], byFilter: boolean): Promise<Transaction[]> {
  if (byFilter) return onlyWritableTransactions(DI.em, transactions, accountActor(req));
  await assertTransactionsWritable(DI.em, transactions, accountActor(req));
  return transactions;
}

/**
 * `DELETE /v1/account/transaction`: delete `transactionIds`, or every row `filter` matches (at most
 * 5,000). Bank-synced rows are skipped and reported; the rules are in `transaction-deletion.service.ts`.
 */
export async function deleteTransactions(req: Request, res: Response) {
  const { body } = await zParse(deleteTransactionsRequestSchema, req);
  const { appuserKey, tenant } = authedContext(req);
  const selection = body.filter ? { filter: body.filter } : { transactionIds: body.transactionIds ?? [] };
  const transactions = await writableSelection(req, await loadTransactionSelection(DI.em, { householdRole: req.householdRole, tenant, viewerAppuserKey: appuserKey }, selection, { populate: ['accountKey'] }), Boolean(body.filter));
  const result = await deleteTransactionRows(DI.em, { appuserKey, tenantKey: tenant.tenantKey }, transactions, body.pairedEntry);
  return res.json(result);
}

/** What a delete of one transaction refuses with 400, though every other change to a pair says it with 409. */
const DELETE_REFUSED_AS_BAD_REQUEST: readonly string[] = [ERROR_CODE.TRANSFER_DECISION_REQUIRED, ERROR_CODE.TRANSFER_MATCHING_BUSY];

/**
 * `DELETE /v1/account/transaction/:transactionId`: 204, or 409 `transaction_bank_synced` for a row the bank sent.
 * Phone apps up to 1.0.30 take any 409 here for that and tell the person to hide the row, so the other two
 * refusals, `transfer_decision_required` and `transfer_matching_busy`, are a 400.
 */
export async function deleteTransaction(req: Request, res: Response) {
  const {
    params: { transactionId },
    query: { pairedEntry },
  } = await zParse(deleteTransactionRequestSchema, req);
  const { appuserKey, tenant } = authedContext(req);
  const transactions = await loadTransactionSelection(DI.em, { householdRole: req.householdRole, tenant, viewerAppuserKey: appuserKey }, { transactionIds: [transactionId] }, { populate: ['accountKey'] });
  try {
    await deleteTransactionRows(DI.em, { appuserKey, tenantKey: tenant.tenantKey }, transactions, pairedEntry);
  } catch (error) {
    if (error instanceof ConflictError && DELETE_REFUSED_AS_BAD_REQUEST.includes(error.code)) throw new BadRequestError(error.message, error.code, error.details);
    throw error;
  }
  return res.sendStatus(204);
}

const uneditedAmount = (transaction: Pick<Transaction, 'settlementAmount' | 'uneditedSettlementAmount'>) => transaction.uneditedSettlementAmount ?? transaction.settlementAmount;

/**
 * An edit never changes a transaction's direction: the amount takes the sign it had before any
 * edit. Released mobile versions send the size alone, "45" for an expense of 50. A row that had no
 * amount has no direction to keep.
 */
function withUneditedSign(transaction: Pick<Transaction, 'settlementAmount' | 'uneditedSettlementAmount'>, amount: number): number {
  const unedited = uneditedAmount(transaction) ?? 0;
  return unedited * amount < 0 ? -amount : amount;
}

/** The amount before any user edit bounds an edit, which has its sign ({@link withUneditedSign}): no larger in magnitude. */
function exceedsUneditedAmount(transaction: Pick<Transaction, 'settlementAmount' | 'uneditedSettlementAmount'>, updatedAmount: number): boolean {
  const unedited = uneditedAmount(transaction);
  if (unedited == null) return false;
  return (unedited > 0 && updatedAmount > unedited) || (unedited < 0 && updatedAmount < unedited);
}
