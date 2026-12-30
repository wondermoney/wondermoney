import { type FilterQuery, QueryOrder } from '@mikro-orm/core';
import { orderBy, pick } from 'lodash-es';

import { DI } from '@app/app';
import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import type { HouseholdRole } from '@entity/AppuserTenant';
import type { Currency } from '@entity/Currency';
import { InstallmentPlan } from '@entity/InstallmentPlan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { FxStatus, Transaction } from '@entity/Transaction';
import { TransactionAttachment } from '@entity/TransactionAttachment';
import { type AccountActor, loadSharedAccountKeys, visibleAccountWhere, writableAccountKeys } from '@service/account/account-access';
import { type RateScope, rateScope } from '@service/currency/exchange-rate';
import { describeFx, type FxDisplay, UNKNOWN_FX } from '@service/currency/fx-display';
import { accountAttributionDto, loadActiveMembers, transactionAttributionDto, type TransactionAttributionDto } from '@service/household/member-attribution';
import { liveLoanLinkWhere } from '@service/loan/loan-link';
import { repaymentApplies } from '@service/loan/loan-repayment-validity';
import { completenessFromCounts } from '@service/reports/report-currency';
import { compareTags, type TagDto, toTagDto } from '@service/tag/tag.service';
import { awaitsAccountAmount, hasPlaceInBalance, isBankLinkedAccount, loadOldestChainRow, openingBefore } from '@service/transaction/balance-chain.service';
import { type BankWaitDay, type BankWaitState, bankWaitStateOf } from '@service/transaction/bank-wait';
import { accountsConnectedToBank } from '@service/transaction/bank-wait.service';
import { type CategorySpendingFlags, loadCategorySpendingFlags } from '@service/transaction/category-spending';
import { describeMatchSuggestions, findMatchSuggestions, type MatchSuggestionDto } from '@service/transaction/match-suggestion.service';
import { toMerchantDto } from '@service/transaction/merchant-logo';
import { canChooseOwnDate, canEditTransactionDate } from '@service/transaction/transaction-date-edit.service';
import { isBankSyncedTransaction } from '@service/transaction/transaction-deletion.service';
import { loadReimbursementLinks } from '@service/transaction/transaction-reimbursement.service';
import { SPLIT_LINE_POPULATE, type SplitLineDto, toSplitLineDtos } from '@service/transaction/transaction-split.service';
import { buildTransactionWhere, getTransactionTotal, hasReportScope, type TransactionFilterInput, type TransactionViewer } from '@service/transaction/transaction-total.service';
import { TRANSFER_DESTINATION_POPULATE, type TransferDestinationDto, transferDestinationOf } from '@service/transaction/transaction-transfer.service';
import { copyLocale, type CopyLocale } from '@utils/account-language';
import { accountNameOrNull, withAccountNameOrNull } from '@utils/account-name';
import { NotFoundError } from '@utils/errors';

export interface TransactionListRequest {
  /** Opaque keyset cursor from a previous page's `nextCursor`; absent for the first page. */
  cursor?: string;
  /** Filters as parsed from the query string. With `accountKey` set, `accountKeys` is ignored. */
  filters: TransactionFilterInput;
  /** The viewer's household role (`req.householdRole`), for `unreviewedOnly`: a viewer has nothing to review. */
  householdRole: HouseholdRole | undefined;
  limit: number;
  /** One account's list (`GET /:accountId/transaction`), or every account the viewer can see. */
  scope: 'all-accounts' | { accountKey: number };
  tenantKey: number;
  viewerAppuserKey: number;
}

/** The installment a posted row pays, shown as "n/N" in the lists. */
export interface TransactionInstallmentDto {
  installmentCount: number;
  installmentNumber: number;
  installmentPlanKey: number;
}

export interface TransactionRecurringSeriesDto {
  amountType: 'fixed' | 'variable';
  displayName: string;
  recurringSeriesKey: number;
  status: 'candidate' | 'confirmed' | 'dismissed' | 'ended' | 'paused';
  type: 'bill' | 'subscription';
}

/**
 * One page of the transaction list — the single implementation behind both
 * `GET /v1/account/transaction` and `GET /v1/account/:accountId/transaction`, so the two cannot
 * disagree about what a filter, a cursor or the total means.
 *
 * Rows are ordered `(transactionDate DESC, transactionKey DESC)` — the balance chain's order
 * and exactly `transaction_tenant_date_key_idx`, so keyset paging costs the same at any
 * depth. A row with no date comes after every dated one, by key: the dated rows are read first
 * and the undated ones fill the page they run out on, so neither read leaves the index order.
 * Each row carries its loan-repayment split and recurring-series membership.
 *
 * Offline accounts with no transaction at all get a synthetic "Initial balance" row so the client
 * can show their balance at all (see `syntheticOpeningBalanceRows`). It sits at the account's
 * creation date in the same order, on whichever page that date falls. One account's own list also
 * ends on what the account held before its oldest transaction (`openingBalanceRow`).
 *
 * `total` is counted on the first page only: a paginating client already has it, and re-counting
 * the largest table on every page is waste. Later pages answer `total: null`, and `hasMore`
 * falls back to the cursor. `totalAmount` and its `moneyIn` and `moneyOut` parts (in the viewer's
 * currency, with their `completeness`) are the first page's too, summed by the same query as the
 * count; they add real transactions only.
 */
type TransactionRow = BankWaitDto & Omit<ReturnType<typeof toTransactionRow>, 'appuserCurrencyKey' | 'bankWait' | 'settlementCurrencyKey'> & {
  appuserCurrencyKey: Pick<Currency, 'code'>;
  matchSuggestion: MatchSuggestionDto | null;
  settlementCurrencyKey: Pick<Currency, 'code'>;
};

export async function listTransactions(request: TransactionListRequest) {
  const { cursor, householdRole, limit, scope, tenantKey, viewerAppuserKey } = request;

  const viewer = await DI.em.findOne(Appuser, { appuserKey: viewerAppuserKey }, { populate: ['currencyKey'] });
  if (!viewer) throw new NotFoundError('User not found');

  const transactionViewer: TransactionViewer = { currency: { code: viewer.currencyKey.code, currencyKey: viewer.currencyKey.currencyKey }, householdRole, tenantKey, viewerAppuserKey };
  const accounts = await loadScopeAccounts(scope, transactionViewer);
  if (accounts.length === 0) {
    const totals = cursor ? { completeness: null, moneyIn: null, moneyOut: null, totalAmount: null } : { completeness: completenessFromCounts(transactionViewer.currency.code, []), moneyIn: 0, moneyOut: 0, totalAmount: 0 };
    return { hasMore: false, limit, nextCursor: null, total: 0, ...totals, transactions: [] };
  }

  const requested: TransactionFilterInput = scope === 'all-accounts' ? request.filters : { ...request.filters, accountKeys: [scope.accountKey] };
  // Read once for the page: which rows the review filter adds, and what each row is suggested to match.
  const suggestions = await findMatchSuggestions(DI.em, transactionViewer, requested.accountKeys);
  const filters: TransactionFilterInput = { ...requested, suggestedKeys: [...suggestions.keys()] };
  const findOptions = request.filters.includeHidden ? { filters: { [HIDDEN_FILTER]: false } } : {};
  const position = parseTransactionCursor(cursor);
  const filterWhere = buildTransactionWhere(filters, transactionViewer);
  const findPage = (keyset: FilterQuery<Transaction>, pageLimit: number) => DI.em.find(Transaction, { $and: [filterWhere, keyset] }, {
    limit: pageLimit,
    orderBy: { transactionDate: QueryOrder.DESC, transactionKey: QueryOrder.DESC },
    populate: [
      'accountKey',
      'accountKey.accountFinancialInstitutionKey',
      'settlementCurrencyKey',
      'appuserCurrencyKey',
      'transactionMerchantKey',
      'transactionTypeKey',
      'transactionStatusKey',
      'appuserTransactionCategories.categoryKey',
      'appuserTransactionCategories.categoryKey.parentCategory',
      'transactionTags.tagKey',
      ...SPLIT_LINE_POPULATE,
      ...TRANSFER_DESTINATION_POPULATE,
    ],
    ...findOptions,
  });
  // Dated rows first, until they run out; then the undated ones, newest key first.
  const transactions = position?.at === null ? [] : await findPage(datedKeyset(position), limit);
  if (transactions.length < limit) transactions.push(...(await findPage(undatedKeyset(position), limit - transactions.length)));

  const loanRepayments = await loadLoanRepayments(transactions);
  const attachmentCounts = await loadAttachmentCounts(transactions);
  const matches = await describeMatchSuggestions(DI.em, tenantKey, suggestions, transactions.map((transaction) => transaction.transactionKey));
  // Refunds linked to expenses, either side; only links whose other side the viewer can see.
  const reimbursements = await loadReimbursementLinks(DI.em, { appuserKey: viewerAppuserKey, tenantKey }, transactions);
  const sharedAccountKeys = await loadSharedAccountKeys(DI.em, { appuserKey: viewerAppuserKey, tenantKey });
  const spendingFlags = await loadCategorySpendingFlags(DI.em, tenantKey);
  const fx = await describeTransactionsFx(transactions, rateScope(tenantKey));
  const members = await loadActiveMembers(DI.em, tenantKey);
  const waits = await describeBankWaits(transactions, { appuserKey: viewerAppuserKey, householdRole, tenantKey }, { now: new Date(), timeZone: request.filters.timeZone });
  const rows = transactions.map((transaction, index) => {
    const row = {
      ...toTransactionRow(transaction, viewerAppuserKey, sharedAccountKeys, spendingFlags, members),
      ...(fx[index] ?? UNKNOWN_FX),
      // The ledger shows a paperclip only when there is something behind it.
      attachmentCount: attachmentCounts.get(transaction.transactionKey) ?? 0,
      ...(waits.get(transaction.transactionKey) ?? NEVER_WAITS),
      // The bank's transaction this entry may be the same payment as; only for who may change the account.
      matchSuggestion: matches.get(transaction.transactionKey) ?? null,
      reimbursements: reimbursements.get(transaction.transactionKey) ?? [],
    };
    const loanRepayment = summarizeLoanRepayments(transaction, loanRepayments.get(transaction.transactionKey) ?? [], viewer);
    return loanRepayment ? { ...row, loanRepayment } : row;
  });

  const isFirstPage = !cursor;
  const lastRow = transactions.at(-1);
  // Null when this page is the end of the set, so a client can stop without a second call.
  const nextCursor = lastRow && transactions.length >= limit ? encodeTransactionCursor(lastRow) : null;

  const syntheticRows = await syntheticOpeningBalanceRows(accounts, filters, viewer.currencyKey.code, rateScope(tenantKey), members);
  // An undated cursor is past every date, so past every opening row too.
  const pageSyntheticRows = position?.at === null ? [] : syntheticRows.filter((row) => onThisPage(row.transactionDate, position?.at ?? undefined, nextCursor ? lastRow?.transactionDate : undefined));

  const opening = await openingBalanceRow(accounts, filters, transactionViewer, members);
  const openingOnPage = opening !== null && comesAfter(opening.oldest, position) && (!nextCursor || !lastRow || !comesAfter(opening.oldest, positionOf(lastRow)));

  const recurringSeries = await loadRecurringSeries(transactions, tenantKey);
  const installments = await loadInstallments(transactions);
  // Newest first, an opening row after any real row of the same instant: it came before them. A
  // row with no date goes after every dated one, before 1970 too.
  const page = orderBy([...rows, ...pageSyntheticRows, ...(openingOnPage ? [opening.row] : [])], [(row) => row.transactionDate?.getTime() ?? Number.NEGATIVE_INFINITY, (row) => ((row.transactionKey ?? 0) < 0 ? 0 : 1)], ['desc', 'desc']).map(
    (row) => ({ ...row, installment: installments.get(row.transactionKey) ?? null, recurringSeries: recurringSeries.get(row.transactionKey) ?? null }),
  );

  const listTotal = isFirstPage ? await getTransactionTotal(filters, transactionViewer) : null;
  const total = listTotal ? listTotal.count + syntheticRows.length : null;

  return {
    completeness: listTotal?.completeness ?? null,
    // `total` counts the rows of empty accounts too, so compare it against everything on the page
    // but the opening balance, which it leaves out: "select all matching" shows it as the number of
    // transactions. From page two there is no total and the cursor is the authority on whether
    // another page exists.
    hasMore: total === null ? nextCursor !== null : (opening !== null && !openingOnPage) || total > page.length - (openingOnPage ? 1 : 0),
    limit,
    moneyIn: listTotal?.moneyIn ?? null,
    moneyOut: listTotal?.moneyOut ?? null,
    nextCursor,
    total,
    totalAmount: listTotal?.amount ?? null,
    transactions: page,
  };
}

/**
 * The currency the row's shown amount was converted from. Mostly the settlement currency. Where that
 * is the user's own, the conversion to tell is the one into the account's currency: from the
 * purchase's own, estimated, or not possible yet.
 */
function convertedFrom(transaction: Transaction): Currency | undefined {
  const { accountKey: account, appuserCurrencyKey: owner, fxStatus, originalCurrencyKey: original, settlementCurrencyKey: settlement } = transaction;
  if (!settlement || settlement.currencyKey !== owner?.currencyKey) return settlement;
  if (awaitsAccountAmount(transaction)) return account?.currencyKey;
  return fxStatus === FxStatus.PROVISIONAL && original ? original : settlement;
}

/** How each row's amount in the user's currency was converted (`fx-display.ts`), at the household's rates. */
async function describeTransactionsFx(transactions: Transaction[], scope: RateScope): Promise<FxDisplay[]> {
  return describeFx(
    DI.em,
    transactions.map((transaction) => ({
      converted: transaction.appuserSettlementAmount,
      date: transaction.transactionDate ?? transaction.createdAt,
      from: convertedFrom(transaction),
      status: transaction.fxStatus,
      to: transaction.appuserCurrencyKey,
    })),
    scope,
  );
}

/** How a row stands with the bank's balance (`bank-wait.ts`), and whether the viewer can say so. */
interface BankWaitDto {
  bankWait: BankWaitState | null;
  bankWaitAnswerable: boolean;
}

const NEVER_WAITS: BankWaitDto = { bankWait: null, bankWaitAnswerable: false };

/**
 * The page's entries that wait, or waited, for the bank. Answering takes a member who may change the
 * account, and a bank connection: once that is gone an answer stands.
 */
async function describeBankWaits(transactions: Transaction[], actor: AccountActor, day: BankWaitDay): Promise<Map<number, BankWaitDto>> {
  const states = transactions.flatMap((row) => {
    const bankWait = bankWaitStateOf(row, day);
    return bankWait && row.accountKey ? [{ accountKey: row.accountKey.accountKey, bankWait, transactionKey: row.transactionKey }] : [];
  });
  if (states.length === 0) return new Map();
  const accountKeys = [...new Set(states.map((state) => state.accountKey))];
  const writable = await writableAccountKeys(DI.em, accountKeys, actor);
  const connected = await accountsConnectedToBank(DI.em, accountKeys);
  return new Map(states.map(({ accountKey, bankWait, transactionKey }) => [transactionKey, { bankWait, bankWaitAnswerable: writable.has(accountKey) && connected.has(accountKey) }]));
}

async function loadLoanRepayments(transactions: Transaction[]): Promise<Map<number, LoanRepaymentLink[]>> {
  const links = await DI.em.find(
    LoanRepaymentLink,
    { ...liveLoanLinkWhere(), transactionKey: { $in: transactions } },
    { filters: { [HIDDEN_FILTER]: false }, populate: ['loanKey'] },
  );
  const byTransaction = new Map<number, LoanRepaymentLink[]>();
  for (const link of links) {
    const transactionKey = link.transactionKey.transactionKey;
    const current = byTransaction.get(transactionKey);
    if (current) current.push(link);
    else byTransaction.set(transactionKey, [link]);
  }
  return byTransaction;
}

/**
 * How many live attachments each row has, in one query for the page. The tenant filter scopes the
 * count; the explicit transaction list keeps it to this page.
 */
async function loadAttachmentCounts(transactions: Transaction[]): Promise<Map<number, number>> {
  if (transactions.length === 0) return new Map();
  const rows = await DI.em.find(
    TransactionAttachment,
    { deletedAt: undefined, transactionKey: { $in: transactions } },
    { fields: ['transactionKey'], filters: { [HIDDEN_FILTER]: false } },
  );
  const counts = new Map<number, number>();
  for (const row of rows) {
    const key = row.transactionKey.transactionKey;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** The accounts the list covers: the household's, a private one only for the members who see it. Explicit, so it holds with no tenant filter set too. */
async function loadScopeAccounts(scope: TransactionListRequest['scope'], viewer: TransactionViewer): Promise<Account[]> {
  const visible: FilterQuery<Account> = { $and: [visibleAccountWhere(viewer.viewerAppuserKey), { deletedAt: undefined, tenantKey: { tenantKey: viewer.tenantKey } }] };
  if (scope === 'all-accounts') {
    return DI.em.find(Account, visible, { populate: ['currencyKey', 'accountFinancialInstitutionKey', 'accountOwnerAppuserKey.currencyKey'] });
  }
  const account = await DI.em.findOne(Account, { $and: [visible, { accountKey: scope.accountKey }] }, { populate: ['currencyKey', 'accountFinancialInstitutionKey', 'accountOwnerAppuserKey.currencyKey'] });
  if (!account) throw new NotFoundError('Account not found');
  return [account];
}

/** The row as the list sends it; an account stored with a blank name is sent with none (`accountNameOrNull`). */
function pickTransactionRow(transaction: Transaction, spendingFlags: CategorySpendingFlags) {
  return withAccountNameOrNull(pick(
    {
      // eslint-disable-next-line @typescript-eslint/no-misused-spread
      ...transaction,
      appuserTransactionCategories: toTransactionCategoryDtos(transaction, spendingFlags),
      // The merchant with its website and the logo to show (`merchant-logo.ts`); absent without one.
      notes: transaction.notes ?? null,
      transactionMerchantKey: transaction.transactionMerchantKey ? toMerchantDto(transaction.transactionMerchantKey) : undefined,
    },
    [
      'transactionKey',
      'transactionDate',
      'bankTransactionDate',
      'transactionTypeKey.name',
      'accountKey.accountKey',
      'accountKey.accountName',
      'accountKey.accountFinancialInstitutionKey.logoUrl',
      'accountKey.currencyKey.code',
      'description',
      'descriptionDirty',
      'notes',
      'settlementAmount',
      'editedSettlementAmount',
      'uneditedSettlementAmount',
      'settlementCurrencyKey.code',
      'appuserSettlementAmount',
      'appuserCurrencyKey.code',
      'balance',
      'appuserCurrencyBalance',
      'transactionMerchantKey',
      'hidden',
      'reviewed',
      'categorizationConfidence',
      'categorizationReason',
      'appuserTransactionCategories',
    ],
  ));
}

/**
 * The row's category, as a list of at most one: the category's own fields and its parent's key,
 * never the stored assignment. `countsAsSpending` is the household's value, the parent's included
 * (`category-spending.ts`). Populate `appuserTransactionCategories.categoryKey` first.
 */
export function toTransactionCategoryDtos(transaction: Transaction, spendingFlags: CategorySpendingFlags) {
  return transaction.appuserTransactionCategories.getItems().map((assignment) => ({
    ...pick(assignment.categoryKey, ['categoryKey', 'name', 'icon', 'bgColor', 'textColor', 'isSystemCategory']),
    countsAsSpending: spendingFlags.countsAsSpending(assignment.categoryKey),
    parentCategory: assignment.categoryKey.parentCategory?.categoryKey,
  }));
}

/**
 * A row carries its tags and, when it is split, its lines (empty otherwise). A split row's
 * `appuserTransactionCategories` is the largest line's category; clients show the lines instead.
 * An outgoing transfer carries where it went, when the user said so.
 */
function toTransactionRow(transaction: Transaction, viewerAppuserKey: number, sharedAccountKeys: ReadonlySet<number>, spendingFlags: CategorySpendingFlags, members: ReadonlyMap<number, string>): Omit<ReturnType<typeof pickTransactionRow>, 'splits'> & { attribution: TransactionAttributionDto; bankMatchable: boolean; bankSynced: boolean; dateEditable: boolean; ownDateEditable: boolean; splits: SplitLineDto[]; tags: TagDto[]; transferDestination: null | TransferDestinationDto } {
  return {
    ...pickTransactionRow(transaction, spendingFlags),
    // Who the money is attributed to ("Spent by"), for the member badge and the editor (`member-attribution.ts`).
    attribution: transactionAttributionDto(transaction, members),
    // Entered or imported on an account a bank feeds, so it may be the bank's transaction too (`transaction-match.service.ts`).
    bankMatchable: transaction.accountKey !== undefined && isBankLinkedAccount(transaction.accountKey) && !isBankSyncedTransaction(transaction),
    // The bank sent it, so it cannot be deleted (`transaction-deletion.service.ts`): a client says so before asking.
    bankSynced: isBankSyncedTransaction(transaction),
    // The row's only date: false on a bank's row, whose own date goes beside the bank's (`ownDateEditable`).
    dateEditable: canEditTransactionDate(transaction),
    ownDateEditable: canChooseOwnDate(transaction),
    splits: toSplitLineDtos(transaction),
    tags: rowTags(transaction),
    transferDestination: transferDestinationOf(transaction, viewerAppuserKey, sharedAccountKeys),
  };
}

/** The row's tags, by name. The links come through the tenant filter, so only a visible row has any. */
function rowTags(transaction: Transaction): TagDto[] {
  return transaction.transactionTags
    .getItems()
    .map((link) => link.tagKey)
    .filter((tag) => !tag.deletedAt)
    .map(toTagDto)
    .sort(compareTags);
}

/** What a repayment is called for a member who may not know the loan's name, in their account's language. */
const UNNAMED_LOAN_REPAYMENT: Readonly<Record<CopyLocale, string>> = { de: 'Kreditrate', en: 'Loan repayment', es: 'Pago de préstamo', fr: 'Remboursement de prêt', it: 'Rimborso del prestito', pt: 'Reembolso de empréstimo' };

/**
 * A transaction's loan repayment split, summed across every active link (ordered by loan for a
 * stable name). Everyone who sees the transaction sees the split, which spending totals follow, but
 * a loan is its owner's alone: `loanName` names only the viewer's own loans. With none of theirs it
 * is a neutral label and `loanNameHidden` is true. The label and the keys are always sent, since
 * released apps refuse the whole page without a name and at least one key. A payment whose repayments
 * all need review is `paused` and spends its whole amount: 0 when no rate converts it, as in the
 * totals, since the row's `fxStatus` tells a client to show the original amount.
 */
function summarizeLoanRepayments(transaction: Transaction, links: LoanRepaymentLink[], viewer: Appuser) {
  if (links.length === 0) return null;
  const repayments = orderBy(links, [(repayment) => repayment.loanKey.loanKey]);
  const loanKeys = repayments.map((repayment) => repayment.loanKey.loanKey);
  const ownNames = repayments.filter((repayment) => repayment.loanKey.ownerAppuserKey.appuserKey === viewer.appuserKey).map((repayment) => repayment.loanKey.name);
  const applied = repayments.filter((repayment) => repaymentApplies(repayment, transaction, repayment.loanKey));
  const paused = applied.length === 0;
  const spendingAmount = paused
    ? Math.max(0, -(transaction.appuserSettlementAmount ?? 0))
    : applied.reduce((sum, repayment) => sum + repayment.interestAmount + repayment.feeAmount, 0);
  const totals = repayments.reduce(
    (sum, repayment) => ({
      feeAmount: sum.feeAmount + repayment.feeAmount,
      interestAmount: sum.interestAmount + repayment.interestAmount,
      principalAmount: sum.principalAmount + repayment.principalAmount,
    }),
    { feeAmount: 0, interestAmount: 0, principalAmount: 0 },
  );
  return {
    feeAmount: totals.feeAmount,
    interestAmount: totals.interestAmount,
    loanKey: loanKeys[0],
    loanKeys,
    loanName: ownNames.length > 0 ? ownNames.join(' | ') : UNNAMED_LOAN_REPAYMENT[copyLocale(viewer.language)],
    loanNameHidden: ownNames.length === 0,
    paused,
    principalAmount: totals.principalAmount,
    spendingAmount,
  };
}

/**
 * The installment each posted row pays ("3/12"), for the list's badge. The plan is read through the
 * tenant filter, so only a plan the viewer can see names one; a row of a deleted plan has none.
 */
async function loadInstallments(transactions: Transaction[]): Promise<Map<number | undefined, TransactionInstallmentDto>> {
  const byTransaction = new Map<number | undefined, TransactionInstallmentDto>();
  const linked = transactions.filter((transaction) => transaction.installmentPlanKey && transaction.installmentNumber != null);
  if (linked.length === 0) return byTransaction;
  const plans = await DI.em.find(InstallmentPlan, { deletedAt: null, installmentPlanKey: { $in: [...new Set(linked.map((transaction) => transaction.installmentPlanKey?.installmentPlanKey ?? 0))] } });
  const countByPlan = new Map(plans.map((plan) => [plan.installmentPlanKey, plan.installmentCount]));
  for (const transaction of linked) {
    const planKey = transaction.installmentPlanKey?.installmentPlanKey;
    const count = planKey === undefined ? undefined : countByPlan.get(planKey);
    if (planKey === undefined || count === undefined || transaction.installmentNumber == null) continue;
    byTransaction.set(transaction.transactionKey, { installmentCount: count, installmentNumber: transaction.installmentNumber, installmentPlanKey: planKey });
  }
  return byTransaction;
}

async function loadRecurringSeries(transactions: Transaction[], tenantKey: number): Promise<Map<number | undefined, TransactionRecurringSeriesDto>> {
  const bySeries = new Map<number | undefined, TransactionRecurringSeriesDto>();
  if (transactions.length === 0) return bySeries;

  const occurrences = await DI.em.find(
    RecurringOccurrence,
    {
      deletedAt: undefined,
      recurringSeriesKey: { deletedAt: undefined, tenantKey: { tenantKey } },
      transactionKey: { transactionKey: { $in: transactions.map((transaction) => transaction.transactionKey) } },
    },
    { filters: { [HIDDEN_FILTER]: false }, populate: ['recurringSeriesKey'] },
  );
  for (const occurrence of occurrences) {
    if (!occurrence.transactionKey) continue;
    const series = occurrence.recurringSeriesKey;
    bySeries.set(occurrence.transactionKey.transactionKey, {
      amountType: series.amountType,
      displayName: series.displayName,
      recurringSeriesKey: series.recurringSeriesKey,
      status: series.status,
      type: series.type,
    });
  }
  return bySeries;
}

/**
 * "Initial balance" rows for offline (non-bank-linked) accounts with no transaction at all. Their
 * balance has never moved, so the row carries it, dated when the account was created.
 *
 * They are not transactions, but the client renders and counts them, so the filters have to treat
 * them the way the client would:
 *
 *   type      — no `transactionTypeKey`, so any type filter excludes them.
 *   category  — no categories, so a named-category filter excludes them but `__uncategorized__`
 *               *matches* them. That asymmetry is deliberate.
 *   reviewed  — stamped `reviewed: true`, so the needs-review filter excludes them.
 *   tag       — no tags, so any tag filter excludes them.
 *   scope     — not a transaction, so a report's scope (statuses, transfers, spending, direction,
 *               merchant, member currency) excludes them.
 *   account   — they carry an `accountKey`, so the account filter narrows rather than excludes.
 *   date      — dated at the account's creation, so a date range excludes them like a real row.
 *
 * `confidence` is not in this list: it is a server-side filter that never saw these rows.
 *
 * Each page emits only the rows whose date falls within it (`onThisPage`), and the key is the
 * account's, negated, so a client that sees one twice can de-duplicate it.
 */
async function syntheticOpeningBalanceRows(accounts: Account[], filters: TransactionFilterInput, viewerCurrencyCode: string, scope: RateScope, members: ReadonlyMap<number, string>): Promise<(FxDisplay & TransactionRow)[]> {
  const { accountKeys, categoryKeys, fromDate, merchantSearch, tagKeys, toDate, transactionTypes, unreviewedOnly } = filters;
  const namedCategoriesOnly = categoryKeys !== undefined && categoryKeys.keys.length > 0 && !categoryKeys.includeUncategorized;
  const tagged = tagKeys !== undefined && tagKeys.length > 0;
  // A report's rows are transactions only: an opening balance is no income, spending or transfer.
  // An opening balance has no merchant, so a merchant search never lists it.
  if (merchantSearch !== undefined || unreviewedOnly === true || (transactionTypes !== undefined && transactionTypes.length > 0) || namedCategoriesOnly || tagged || hasReportScope(filters)) return [];

  const candidates = accounts.filter(
    (account) =>
      !account.nordigenRequisitionKey &&
      (!accountKeys || accountKeys.length === 0 || accountKeys.includes(account.accountKey)) &&
      (!fromDate || account.createdAt >= fromDate) &&
      (!toDate || account.createdAt <= toDate),
  );
  // Hidden rows count: a balance that moved through a hidden row has still moved. An entry waiting for the
  // bank has moved none.
  const transactionCounts = await Promise.all(
    candidates.map((account) =>
      DI.em.count(Transaction, { accountKey: { accountKey: account.accountKey }, deletedAt: undefined, [hasPlaceInBalance()]: true }, { filters: { [HIDDEN_FILTER]: false } }),
    ),
  );
  const opened = candidates.filter((_, index) => transactionCounts[index] === 0);
  // The row carries the account's balance, converted the way the account's was.
  const fx = await describeFx(
    DI.em,
    opened.map((account) => ({ converted: account.appuserCurrencyBalance, date: new Date(), from: account.currencyKey, status: account.fxStatus, to: account.accountOwnerAppuserKey?.currencyKey })),
    scope,
  );
  return opened.map((account, index) => ({
    ...(fx[index] ?? UNKNOWN_FX),
    ...initialBalanceRow(account, { appuserCurrencyBalance: account.appuserCurrencyBalance, appuserCurrencyCode: viewerCurrencyCode, balance: account.balance, date: account.createdAt }, members),
  }));
}

/**
 * What one account held before its oldest settled transaction, as the last row of its own list:
 * null on a list of several accounts, or when that transaction carries no balance. On a bank account
 * the figure is worked out from the bank's balance (`bankSynced`), so importing older rows moves it.
 *
 * It goes with the oldest transaction (`oldest`, a hidden one included: its money moved): it is
 * listed right after that row's place, on the same page, while the date range reaches it. Any other
 * filter leaves it out, since the balance is not the start of what such a list shows.
 */
async function openingBalanceRow(accounts: Account[], filters: TransactionFilterInput, viewer: TransactionViewer, members: ReadonlyMap<number, string>): Promise<null | { oldest: TransactionCursor; row: FxDisplay & TransactionRow }> {
  const [accountKey, ...others] = filters.accountKeys ?? [];
  const account = accounts.find((candidate) => candidate.accountKey === accountKey);
  if (!account || others.length > 0 || narrowsRows(filters)) return null;

  const oldest = await loadOldestChainRow(DI.em, account);
  const opening = oldest && openingBefore(oldest);
  if (!oldest?.transactionDate || !opening) return null;

  const { fromDate, timeZone, toDate } = filters;
  if (fromDate ?? toDate) {
    const inRange = buildTransactionWhere({ fromDate, includeHidden: true, timeZone, toDate }, viewer);
    if ((await DI.em.count(Transaction, { $and: [inRange, { transactionKey: oldest.transactionKey }] }, { filters: { [HIDDEN_FILTER]: false } })) === 0) return null;
  }

  const status = opening.appuserCurrencyBalance === null ? FxStatus.MISSING : oldest.fxStatus;
  const [fx] = await describeFx(DI.em, [{ converted: opening.appuserCurrencyBalance, date: oldest.transactionDate, from: account.currencyKey, status, to: oldest.appuserCurrencyKey }], rateScope(viewer.tenantKey));
  return {
    oldest: positionOf(oldest),
    row: {
      ...(fx ?? UNKNOWN_FX),
      ...initialBalanceRow(account, { ...opening, appuserCurrencyCode: oldest.appuserCurrencyKey?.code ?? account.currencyKey.code, date: oldest.transactionDate }, members),
    },
  };
}

/** Whether a list is narrowed by more than its account and its dates. */
function narrowsRows(filters: TransactionFilterInput): boolean {
  const { categoryKeys, confidence, merchantSearch, tagKeys, transactionTypes, unreviewedOnly } = filters;
  return confidence !== undefined || merchantSearch !== undefined || unreviewedOnly === true || hasReportScope(filters)
    || (categoryKeys !== undefined && (categoryKeys.includeUncategorized || categoryKeys.keys.length > 0))
    || (tagKeys?.length ?? 0) > 0 || (transactionTypes?.length ?? 0) > 0;
}

/** A balance an account started from, shaped as a row: no transaction, under the account's key negated. */
function initialBalanceRow(account: Account, opening: { appuserCurrencyBalance: null | number | undefined; appuserCurrencyCode: string; balance: number | undefined; date: Date }, members: ReadonlyMap<number, string>) {
  return {
    // The institution's logo is the opening row's mark, as on the account's real rows.
    accountKey: {
      accountFinancialInstitutionKey: account.accountFinancialInstitutionKey ? { logoUrl: account.accountFinancialInstitutionKey.logoUrl ?? null } : null,
      accountKey: account.accountKey,
      accountName: accountNameOrNull(account.accountName),
      currencyKey: { code: account.currencyKey.code },
    } as unknown as Account,
    appuserCurrencyBalance: opening.appuserCurrencyBalance ?? null,
    appuserCurrencyKey: { code: opening.appuserCurrencyCode },
    appuserSettlementAmount: opening.appuserCurrencyBalance ?? null,
    appuserTransactionCategories: [],
    attachmentCount: 0,
    attribution: { ...accountAttributionDto(account, members), overridden: false },
    balance: opening.balance,
    bankMatchable: false,
    bankSynced: isBankLinkedAccount(account),
    bankTransactionDate: null,
    ...NEVER_WAITS,
    dateEditable: false,
    description: 'Initial balance',
    descriptionDirty: 'Initial balance',
    hidden: false,
    matchSuggestion: null,
    ownDateEditable: false,
    reimbursements: [],
    reviewed: true,
    settlementAmount: opening.balance,
    settlementCurrencyKey: { code: account.currencyKey.code },
    splits: [],
    tags: [],
    transactionDate: opening.date,
    transactionKey: -account.accountKey,
    transferDestination: null,
  };
}

/** The page spans `[its last row's date, the cursor's date)`; the first page has no upper end and the last no lower one. */
function onThisPage(date: Date | undefined, before: Date | undefined, from: Date | undefined): boolean {
  if (!date) return false;
  return (!before || date < before) && (!from || date >= from);
}

/** Where a page ends: the last row's date (null when it has none) and key. */
interface TransactionCursor {
  at: Date | null;
  key: number;
}

/** Where a row stands in the list's order. */
function positionOf(transaction: Transaction): TransactionCursor {
  return { at: transaction.transactionDate ?? null, key: transaction.transactionKey };
}

/** Whether a dated row comes after `position` in the list: older, or the same instant with a smaller key. */
function comesAfter(row: TransactionCursor, position: null | TransactionCursor): boolean {
  if (position === null) return true;
  if (row.at === null || position.at === null) return false;
  const difference = row.at.getTime() - position.at.getTime();
  return difference < 0 || (difference === 0 && row.key < position.key);
}

/** The cursor's date part for a row with no date. */
const UNDATED = 'n';

/** `<epochMs>_<transactionKey>` of the last row on a page (negative before 1970), `n_<transactionKey>` when it has no date. Opaque to clients. */
function encodeTransactionCursor(transaction: Transaction): string {
  const date = transaction.transactionDate;
  return `${date ? date.getTime() : UNDATED}_${transaction.transactionKey}`;
}

/** An absent or malformed cursor is null, i.e. the first page. */
function parseTransactionCursor(cursor: string | undefined): null | TransactionCursor {
  if (!cursor) return null;
  const [rawTime, rawKey] = cursor.split('_');
  const key = Number(rawKey);
  if (!Number.isSafeInteger(key)) return null;
  if (rawTime === UNDATED) return { at: null, key };
  const time = Number(rawTime);
  // A time a Date cannot hold (beyond ±8.64e15 ms) is malformed too.
  const at = Number.isSafeInteger(time) ? new Date(time) : null;
  return at && !Number.isNaN(at.getTime()) ? { at, key } : null;
}

/**
 * The dated rows after the cursor in `(transactionDate DESC, transactionKey DESC)`: strictly older,
 * or the same instant with a strictly smaller key.
 */
function datedKeyset(position: null | TransactionCursor): FilterQuery<Transaction> {
  if (!position?.at) return { transactionDate: { $ne: null } };
  return { $or: [{ transactionDate: { $lt: position.at } }, { transactionDate: position.at, transactionKey: { $lt: position.key } }] };
}

/** The undated rows after the cursor, by key: all of them after a dated cursor. */
function undatedKeyset(position: null | TransactionCursor): FilterQuery<Transaction> {
  return position?.at === null ? { transactionDate: null, transactionKey: { $lt: position.key } } : { transactionDate: null };
}
