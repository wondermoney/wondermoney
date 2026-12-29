import type { EntityClass } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';

import { Account } from '@entity/Account';
import { AppuserTransactionCategory } from '@entity/AppuserTransactionCategory';
import { ExpenseGroupExpense } from '@entity/ExpenseGroupExpense';
import { ExpenseGroupSettlement } from '@entity/ExpenseGroupSettlement';
import { GoalActivity } from '@entity/GoalActivity';
import { GoalTransactionFunding } from '@entity/GoalTransactionFunding';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { BankWait, Transaction } from '@entity/Transaction';
import { TransactionAttachment } from '@entity/TransactionAttachment';
import { TransactionAttachmentUpload } from '@entity/TransactionAttachmentUpload';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionTag } from '@entity/TransactionTag';
import { type AccountActor, assertTransactionWritable } from '@service/account/account-access';
import { rateScope } from '@service/currency/exchange-rate';
import { keepLoanBalancesCovered, lockLoansRepaidBy, repaysUnlockedLoan } from '@service/loan/loan-balance-guard';
import { liveLoanLinkWhere } from '@service/loan/loan-link';
import { assertRepaymentsStayCovered } from '@service/loan/loan-repayment-validity';
import { BadRequestError, ConflictError, ERROR_CODE, NotFoundError } from '@utils/errors';
import { addMoney, subtractMoney, sumMoney, toNumber } from '@utils/money';

import { chainAccountAmount, chainAppuserAmount, isBankLinkedAccount, rebuildAroundMove, recalculateChainFromAccountBalance } from './balance-chain.service';
import { bankDateOf, hasOwnDate, ownDateRefusal } from './bank-transaction-date';
import { hasRunningBalance } from './bank-wait';
import { answeredInBalanceAt } from './bank-wait.service';
import { resettleForDate } from './foreign-settlement.service';
import { PROMOTION_SOURCE } from './pending-posted-match.service';
import { TransactionAuditService } from './transaction-audit.service';
import { canEditTransactionDate } from './transaction-date-edit.service';
import { isBankSyncedTransaction } from './transaction-deletion.service';
import { lockTransactionRows } from './transaction-lock';
import { moveCategoryIfMissing, repointToKept } from './transaction-merge';
import { reconcileSplitsWithAmount } from './transaction-split.service';
import { isExpiredStatusName, isPendingStatusName, isPostedStatusName } from './transaction-status';
import { lockTransferMatchingForEdit, rematchTransfersAfterEdit } from './transfer-matching.service';

/**
 * Matching a transaction a person entered with the bank's copy of the same payment, so one is left.
 * Only ever on a person's word: a suggested pair (`match-suggestion.service.ts`), or two they chose.
 *
 * The entered row stays, so everything that points at it does too (splits, attachments, a loan
 * repayment, a refund...). It takes what the bank says: the ids the sync finds it by, the status and
 * the amounts. The bank's row is soft-deleted without its ids, so the next sync writes to the row that
 * stayed and stores nothing again.
 *
 * The date typed stays, with the bank's beside it (`bank-transaction-date.ts`), when a person could
 * have chosen it for the bank's row: near the bank's date and not in the future. Otherwise the row takes
 * the bank's, and so does an imported one, whose date is the file's.
 *
 * What the person entered wins (category, description, merchant, note, "Spent by"); where they left
 * something out, the bank's copy fills it, and its tags and attachments are added. A copy linked to
 * something that can't be combined (`TRANSACTION_MATCH_LINKED`) refuses the match.
 *
 * An entry that was waiting for the bank (`bank-wait.ts`) stops, and keeping both leaves it waiting: the
 * bank's copy of it is still to come.
 *
 * The account's balance is the bank's and stays; the running balances are rebuilt back from it. Only a
 * balance worked out from the rows (`balanceDerivedAt`: the bank sent none) counted both, and loses one.
 *
 * It runs beside a bank sync: both hold the account while they write, and the sync reads a row again
 * before writing to it, so one that looked the bank's row up before the match finds its id gone, and
 * follows it to the row that stayed where its write can't wait for the next sync (a promotion).
 *
 * There is no undo. The entered row's history keeps the date, amount and description it had, even those
 * the bank's copy agreed with: a later sync may change them, and its own entries don't say from what.
 */

export const MATCH_SOURCE = 'transaction-match';

/** How often a match starts over because a row was linked while it waited for the locks. */
const MAX_RESTARTS = 3;

/**
 * What the sync, or a file import, knows a row by. Unique per account, so they leave one row before the
 * other takes them. An imported entry keeps its file's id where the bank gives none.
 */
const IDENTITY_FIELDS = ['enableBankingEntryReference', 'enableBankingTransactionId', 'externalTransactionId', 'nordigenInternalTransactionId'] as const;
/** What the bank says about the payment, with how it was converted. */
const BANK_FIELDS = [
  'appuserCurrencyExchangeRate', 'appuserCurrencyKey', 'appuserSettlementAmount', 'bankMerchantName', 'descriptionDirty', 'editedSettlementAmount', 'fxStatus', 'internalTransactionId',
  'originalAmount', 'originalCurrencyKey', 'settlementAmount', 'settlementBasis', 'settlementCurrencyKey', 'settlementExchangeRate', 'transactionStatusKey', 'uneditedSettlementAmount',
] as const;

/** What the person typed, which the history keeps whatever the bank says now or later. */
const ENTERED_FACTS = ['description', 'settlementAmount', 'transactionDate'];

type Changes = Record<string, { from: unknown; to: unknown }>;

interface Pair {
  bank: Transaction;
  entered: Transaction;
}

/** The rows changed while the match waited for its locks: it must start over. */
class ChangedMeanwhileError extends Error {}

const notPossible = (message: string) => new ConflictError(message, ERROR_CODE.TRANSACTION_MATCH_NOT_POSSIBLE);

/** Make `enteredKey` and the bank's `bankKey` one transaction, which keeps `enteredKey`. */
export async function matchWithBankTransaction(em: EntityManager, actor: AccountActor, enteredKey: number, bankKey: number): Promise<void> {
  await assertTransactionWritable(em, enteredKey, actor);
  for (let restarts = 0; ; restarts += 1) {
    try {
      // Its own entity manager: a refused match leaves nothing changed on the caller's.
      const dates = await em.fork({ keepTransactionContext: true }).transactional((tx) => matchLocked(tx, actor, enteredKey, bankKey));
      // The entry's old day and the bank's: a transfer the bank's row was half of may pair again.
      await rematchTransfersAfterEdit(em, { dates, tenantKey: actor.tenantKey });
      return;
    } catch (error) {
      if (!(error instanceof ChangedMeanwhileError)) throw error;
      if (restarts === MAX_RESTARTS) throw new ConflictError('The transactions changed during the match. Try again');
    }
  }
}

/** Remember that the two are different payments, so they are not suggested as one again. */
export async function keepBothTransactions(em: EntityManager, actor: AccountActor, enteredKey: number, bankKey: number): Promise<void> {
  await assertTransactionWritable(em, enteredKey, actor);
  await loadPair(em, actor.tenantKey, enteredKey, bankKey);
  await em.getConnection().execute(
    `insert into transaction_match_dismissal (created_at, updated_at, tenant_key, entered_transaction_key, bank_transaction_key, dismissed_by_appuser_key)
      values (now(), now(), ?, ?, ?, ?) on conflict (entered_transaction_key, bank_transaction_key) do nothing`,
    [actor.tenantKey, enteredKey, bankKey, actor.appuserKey],
    'run',
    em.getTransactionContext(),
  );
}

async function matchLocked(em: EntityManager, actor: AccountActor, enteredKey: number, bankKey: number): Promise<Date[]> {
  const { tenantKey } = actor;
  // In the order of `transaction-lock.ts`: matching, loans, accounts, transactions.
  await lockTransferMatchingForEdit(em, tenantKey);
  const loans = await lockLoansRepaidBy(em, tenantKey, enteredKey);
  const partnerKey = await transferPartnerOf(em, tenantKey, bankKey);
  await lockTransactionRows(em, tenantKey, [enteredKey, bankKey, ...(partnerKey === null ? [] : [partnerKey])]);

  const { bank, entered } = await loadPair(em, tenantKey, enteredKey, bankKey);
  if ((bank.transferCounterpartKey?.transactionKey ?? null) !== partnerKey || (await repaysUnlockedLoan(em, tenantKey, enteredKey, loans))) throw new ChangedMeanwhileError();
  if (entered.installmentPlanKey && isPendingStatusName(bank.transactionStatusKey?.name)) {
    throw new ConflictError('The bank has not posted this payment yet, and the other transaction pays an installment', ERROR_CODE.TRANSACTION_PENDING);
  }
  const links = await linksThatStay(em, bank);
  if (links.length > 0) throw new ConflictError('The bank\'s transaction is linked. Remove the link first', ERROR_CODE.TRANSACTION_MATCH_LINKED, { links: links.join(',') });

  const account = await em.findOneOrFail(Account, { accountKey: entered.accountKey?.accountKey, tenantKey: { tenantKey } }, { filters: false, refresh: true });
  const partner = partnerKey === null ? null : await em.findOneOrFail(Transaction, { tenantKey: { tenantKey }, transactionKey: partnerKey }, { filters: false, refresh: true });
  // The partner's day too: when the entry has a partner of its own, the bank's copy leaves one unpaired.
  const dates = [entered.transactionDate, bank.transactionDate, partner?.transactionDate].filter((date): date is Date => date != null);
  // A repayment's date and amount are part of its loan's balance.
  try {
    await keepLoanBalancesCovered(em, loans, async () => {
      await mergeIntoEntered(em, actor, account, { bank, entered }, partner);
      await em.flush();
    });
  } catch (error) {
    // The bank's date or amount would have the entry's repayment pay more than the loan owed.
    if (error instanceof BadRequestError) throw new ConflictError('Adjust the loan repayment before matching this transaction', ERROR_CODE.TRANSACTION_HAS_LOAN_REPAYMENT);
    throw error;
  }
  return dates;
}

/** The two rows, once they can be the two copies of one payment. */
async function loadPair(em: EntityManager, tenantKey: number, enteredKey: number, bankKey: number): Promise<Pair> {
  const rows = await em.find(
    Transaction,
    { deletedAt: null, tenantKey: { tenantKey }, transactionKey: { $in: [enteredKey, bankKey] } },
    { filters: false, populate: ['accountKey', 'settlementCurrencyKey', 'transactionStatusKey', 'transactionTypeKey'], refresh: true },
  );
  const entered = rows.find((row) => row.transactionKey === enteredKey);
  const bank = rows.find((row) => row.transactionKey === bankKey);
  // Another account's row is answered as one that isn't there: the caller may not see that account.
  if (!entered || !bank || entered === bank || !entered.accountKey || bank.accountKey?.accountKey !== entered.accountKey.accountKey) throw new NotFoundError('Transaction not found');
  if (!isBankLinkedAccount(entered.accountKey)) throw notPossible('The account is not connected to a bank');
  if (isBankSyncedTransaction(entered)) throw notPossible('The transaction to keep came from the bank');
  if (!isBankSyncedTransaction(bank)) throw notPossible('The transaction to match it with did not come from the bank');
  if (isExpiredStatusName(bank.transactionStatusKey?.name)) throw notPossible('The bank cancelled this transaction');
  if (entered.settlementCurrencyKey?.currencyKey !== bank.settlementCurrencyKey?.currencyKey) throw notPossible('The transactions are in different currencies');
  if (Math.sign(toNumber(entered.settlementAmount ?? 0)) !== Math.sign(toNumber(bank.settlementAmount ?? 0))) throw notPossible('One transaction is money in and the other money out');
  return { bank, entered };
}

async function transferPartnerOf(em: EntityManager, tenantKey: number, transactionKey: number): Promise<null | number> {
  const [row] = await em.getConnection().execute<{ partner: null | number }[]>(
    'select transfer_counterpart_key as partner from "transaction" where tenant_key = ? and transaction_key = ?', [tenantKey, transactionKey], 'all', em.getTransactionContext(),
  );
  return row?.partner ?? null;
}

/** What the bank's row is linked to that can't be moved or combined, as `details.links` names it. */
async function linksThatStay(em: EntityManager, bank: Transaction): Promise<string[]> {
  const linked = async (entity: EntityClass<object>, where: object) => (await em.count(entity, where, { filters: false })) > 0;
  const of = { deletedAt: null, transactionKey: bank };
  const found: [string, boolean][] = [
    ['loan_repayment', await linked(LoanRepaymentLink, { ...liveLoanLinkWhere(), transactionKey: bank })],
    ['reimbursement', await linked(TransactionReimbursement, { $or: [{ expenseTransactionKey: bank }, { reimbursementTransactionKey: bank }], deletedAt: null })],
    ['expense_group', await linked(ExpenseGroupExpense, of) || await linked(ExpenseGroupSettlement, of) || await linked(TransactionSplit, { ...of, expenseGroupMemberKey: { $ne: null } })],
    ['installment', bank.installmentPlanKey != null],
    ['goal', await linked(GoalTransactionFunding, { ...of, reversedAt: null })],
  ];
  return found.flatMap(([name, is]) => (is ? [name] : []));
}

async function mergeIntoEntered(em: EntityManager, actor: AccountActor, account: Account, { bank, entered }: Pair, bankPartner: null | Transaction): Promise<void> {
  const before = snapshot(entered);
  const removed = snapshot(bank);
  const bankBalance = bank.balance ?? null;
  const countedBefore = await countedInDerivedBalance(em, account, { bank, entered });
  const dates = datesAfterMatch({ bank, entered });
  // An account moved from GoCardless keeps the balances recorded then; its syncs place the later rows. A
  // date that stays puts the row elsewhere among them.
  const placeAtOwnDate = account.legacyBankHistoryThrough && dates.transactionDate && bank.transactionDate && dates.transactionDate.getTime() !== bank.transactionDate.getTime()
    ? await rebuildAroundMove(em, account, new Date(Math.min(dates.transactionDate.getTime(), bank.transactionDate.getTime())))
    : null;

  await fillFromBankCopy(em, { bank, entered });
  const identity = Object.fromEntries(IDENTITY_FIELDS.map((field) => [field, bank[field] ?? entered[field]]));
  const pairsWithEntered = !entered.transferCounterpartKey;
  const { transferExchangeRate } = bank;
  // The unique ids and the transfer's link are let go before the row that stays takes them.
  const none = (fields: readonly string[]) => Object.fromEntries(fields.map((field) => [field, null]));
  Object.assign(bank, none(IDENTITY_FIELDS), { appuserCurrencyBalance: null, balance: null, deletedAt: new Date(), transferCounterpartKey: null, transferExchangeRate: null });
  if (bankPartner) Object.assign(bankPartner, { transferCounterpartKey: null });
  await em.flush();

  Object.assign(entered, identity, Object.fromEntries(BANK_FIELDS.map((field) => [field, bank[field] ?? null])), dates, {
    appuserCurrencyBalance: null,
    balance: account.legacyBankHistoryThrough ? bankBalance : null,
    // The bank has sent it: it waits no more, and takes the bank's copy's place in the running balances.
    bankWait: null,
    // An imported entry keeps the line of its file when the bank sent no text.
    descriptionDirty: bank.descriptionDirty ?? entered.descriptionDirty,
  });
  if (bankPartner && pairsWithEntered) {
    Object.assign(entered, { transferCounterpartKey: bankPartner, transferExchangeRate });
    bankPartner.transferCounterpartKey = entered;
  }
  // The bank's amount was converted for the day its row had.
  if (dates.transactionDate && dates.transactionDate.getTime() !== bank.transactionDate?.getTime()) {
    await resettleForDate(em, entered, account, dates.transactionDate, false, rateScope(actor.tenantKey));
  }
  await assertRepaymentsStayCovered(em, entered, actor.tenantKey);
  const repayments = await em.find(LoanRepaymentLink, { deletedAt: null, transactionKey: entered }, { filters: false });
  for (const repayment of repayments) if (entered.transactionDate) repayment.paymentDate = entered.transactionDate;
  await em.flush();
  await reconcileSplitsWithAmount(em, entered, { actorAppuserKey: actor.appuserKey, actorType: TransactionAuditActorType.USER, source: MATCH_SOURCE });

  correctDerivedBalance(account, entered, countedBefore);
  if (placeAtOwnDate) await placeAtOwnDate();
  else if (!account.legacyBankHistoryThrough) await recalculateChainFromAccountBalance(em, account);
  await keepPromotions(em, { bank, entered });

  const audit = { accountKey: account.accountKey, actorAppuserKey: actor.appuserKey, actorType: TransactionAuditActorType.USER, source: MATCH_SOURCE, tenantKey: actor.tenantKey };
  await TransactionAuditService.log(em, {
    ...audit,
    appuserKey: entered.appuserKey?.appuserKey ?? actor.appuserKey,
    changes: { flaggedAgainstTransactionKey: { from: null, to: bank.transactionKey }, ...changesBetween(before, snapshot(entered), ENTERED_FACTS) },
    eventType: TransactionAuditEventType.USER_EDIT,
    transactionKey: entered.transactionKey,
  }, { flush: false });
  await TransactionAuditService.log(em, {
    ...audit,
    appuserKey: bank.appuserKey?.appuserKey ?? actor.appuserKey,
    changes: { balance: { from: bankBalance, to: null }, flaggedAgainstTransactionKey: { from: null, to: entered.transactionKey }, settlementAmount: { from: removed['settlementAmount'] ?? null, to: null } },
    eventType: TransactionAuditEventType.SOFT_DELETED,
    transactionKey: bank.transactionKey,
  }, { flush: false });
}

/**
 * The dates of the row that stays: the one typed beside the bank's, when a person may date the bank's
 * row so ({@link ownDateRefusal}); otherwise those of the bank's row, with a date chosen for it before.
 */
function datesAfterMatch({ bank, entered }: Pair): Pick<Transaction, 'bankTransactionDate' | 'transactionDate'> {
  const bankDate = bankDateOf(bank);
  // An entry that holds a bank's date already (restored from an export) keeps the one a person chose too.
  const typed = canEditTransactionDate(entered) || hasOwnDate(entered) ? entered.transactionDate : undefined;
  // Also on the bank's own day: it still stays when the bank posts the payment on a later one.
  if (typed && bankDate && ownDateRefusal(typed, bankDate) === null) return { bankTransactionDate: bankDate, transactionDate: typed };
  return { bankTransactionDate: bank.bankTransactionDate ?? null, transactionDate: bank.transactionDate };
}

/** Everything the bank's copy has and the entry doesn't, before the copy is removed. */
async function fillFromBankCopy(em: EntityManager, { bank, entered }: Pair): Promise<void> {
  if (entered.description?.trim()) entered.descriptionEditedByUser = true;
  else Object.assign(entered, { description: bank.description, descriptionEditedByUser: bank.descriptionEditedByUser });
  if (entered.transactionMerchantKey) entered.merchantEditedByUser = true;
  else Object.assign(entered, { merchantEditedByUser: bank.merchantEditedByUser, transactionMerchantKey: bank.transactionMerchantKey });
  entered.notes ??= bank.notes;
  entered.statementDateOverride ??= bank.statementDateOverride;
  entered.installmentUnlinkedPlanKey ??= bank.installmentUnlinkedPlanKey;
  entered.reviewed ||= bank.reviewed;
  if (!entered.attributedAppuserKey && !entered.attributedToShared) Object.assign(entered, { attributedAppuserKey: bank.attributedAppuserKey, attributedToShared: bank.attributedToShared });
  // A payment that is known to be a transfer between the household's own accounts stays one.
  if (isTransfer(bank) && !entered.transferCounterpartKey) {
    if (!isTransfer(entered)) entered.transactionTypeKey = bank.transactionTypeKey;
    if (!entered.transferDestinationAccountKey && !entered.transferDestinationGoalKey && !entered.transferDestinationPortfolioKey) {
      Object.assign(entered, { transferDestinationAccountKey: bank.transferDestinationAccountKey, transferDestinationGoalKey: bank.transferDestinationGoalKey, transferDestinationPortfolioKey: bank.transferDestinationPortfolioKey });
    }
  }

  // A split keeps its largest line's category as the row's own, so the two move together or not at all.
  const splits = await em.find(TransactionSplit, { deletedAt: null, transactionKey: { $in: [entered, bank] } }, { filters: false });
  const enteredIsSplit = splits.some((line) => line.transactionKey === entered);
  const hasCategory = enteredIsSplit || (await em.count(AppuserTransactionCategory, { deletedAt: null, transactionKey: entered }, { filters: false })) > 0;
  if (!hasCategory) {
    for (const line of splits) line.transactionKey = entered;
    await moveCategoryIfMissing(em, entered, [bank]);
  }

  const tags = await em.find(TransactionTag, { transactionKey: { $in: [entered, bank] } }, { filters: false });
  const own = new Set(tags.flatMap((tag) => (tag.transactionKey === entered ? [tag.tagKey.tagKey] : [])));
  for (const tag of tags) if (tag.transactionKey === bank && !own.has(tag.tagKey.tagKey)) tag.transactionKey = entered;
  for (const attachment of await em.find(TransactionAttachment, { deletedAt: null, transactionKey: bank }, { filters: false })) attachment.transactionKey = entered;
  for (const upload of await em.find(TransactionAttachmentUpload, { transactionKey: bank }, { filters: false })) upload.transactionKey = entered;

  // What a goal once paid, and no longer does (`linksThatStay`), stays in the goal's history.
  for (const activity of await em.find(GoalActivity, { deletedAt: null, transactionKey: bank }, { filters: false })) activity.transactionKey = entered;
  for (const funding of await em.find(GoalTransactionFunding, { deletedAt: null, transactionKey: bank }, { filters: false })) funding.transactionKey = entered;

  // A recurring payment counts the transaction once.
  const occurrences = await em.find(RecurringOccurrence, { transactionKey: { $in: [entered, bank] } }, { filters: false });
  const series = new Set(occurrences.flatMap((occurrence) => (occurrence.transactionKey === entered ? [occurrence.recurringSeriesKey.recurringSeriesKey] : [])));
  for (const occurrence of occurrences) if (occurrence.transactionKey === bank && !series.has(occurrence.recurringSeriesKey.recurringSeriesKey)) occurrence.transactionKey = entered;
  await repointToKept(em, entered, [bank]);
}

/**
 * The bank may list a payment's pending copy for days after posting it. A sync knows it by the
 * promotion in the history of the row stored under the posted id, which is now the entered row.
 */
async function keepPromotions(em: EntityManager, { bank, entered }: Pair): Promise<void> {
  const promotions = await em.find(TransactionAuditLog, { eventType: TransactionAuditEventType.PENDING_PROMOTED, source: PROMOTION_SOURCE, transactionKey: bank }, { filters: false });
  for (const promotion of promotions) promotion.transactionKey = entered;
}

/** Count the matched payment once in a balance that counted both copies (`countedInDerivedBalance`). */
function correctDerivedBalance(account: Account, entered: Transaction, counted: Awaited<ReturnType<typeof countedInDerivedBalance>>): void {
  if (!counted) return;
  const posted = isPostedStatusName(entered.transactionStatusKey?.name);
  const now = posted ? chainAccountAmount(entered) : 0;
  const ownerNow = posted ? chainAppuserAmount(entered) : 0;
  if (account.balance != null) account.balance = subtractMoney(addMoney(account.balance, toNumber(now ?? 0)), counted.account);
  if (account.appuserCurrencyBalance != null && counted.owner !== null && ownerNow != null) account.appuserCurrencyBalance = subtractMoney(addMoney(account.appuserCurrencyBalance, toNumber(ownerNow)), counted.owner);
}

/** What the two rows add to a balance worked out from the rows, the bank having sent none; null when it sent one. */
async function countedInDerivedBalance(em: EntityManager, account: Account, { bank, entered }: Pair): Promise<null | { account: number; owner: null | number }> {
  const derivedAt = account.balanceDerivedAt;
  if (!derivedAt) return null;
  const rows = (await countedBesideBank(em, { bank, entered })) ? [bank, entered] : [bank];
  const counted = rows.filter((row) => isPostedStatusName(row.transactionStatusKey?.name) && row.createdAt <= derivedAt);
  if (counted.length === 0) return null;
  const owner = counted.map(chainAppuserAmount);
  return {
    account: sumMoney(counted.map((row) => toNumber(chainAccountAmount(row) ?? 0))),
    owner: owner.some((value) => value == null) ? null : sumMoney(owner.map((value) => toNumber(value ?? 0))),
  };
}

/**
 * Whether a balance worked out from the rows counted the entry as well as the bank's copy. Not one waiting
 * for the bank: it was in no balance. One said to be in the bank's balance was in it when that was said, so a
 * copy the bank posted later was counted on top, while one there already was all the balance had of the payment.
 */
async function countedBesideBank(em: EntityManager, { bank, entered }: Pair): Promise<boolean> {
  if (entered.bankWait !== BankWait.IN_BALANCE) return hasRunningBalance(entered);
  // A pending copy is in no balance worked out from the rows.
  if (!isPostedStatusName(bank.transactionStatusKey?.name)) return true;
  const answeredAt = await answeredInBalanceAt(em, entered);
  const [promotion] = await em.find(TransactionAuditLog, { eventType: TransactionAuditEventType.PENDING_PROMOTED, transactionKey: bank }, { filters: false, limit: 1, orderBy: { createdAt: 'desc' } });
  return answeredAt === null || answeredAt < (promotion?.createdAt ?? bank.createdAt);
}

function isTransfer(row: Transaction): boolean {
  return row.transactionTypeKey?.name === 'TRANSFER_IN' || row.transactionTypeKey?.name === 'TRANSFER_OUT';
}

/** What the history records of a match: what changed, and `always` even when it didn't. */
function changesBetween(before: Record<string, unknown>, after: Record<string, unknown>, always: readonly string[]): Changes {
  return Object.fromEntries(Object.keys(before).filter((field) => before[field] !== after[field] || always.includes(field)).map((field) => [field, { from: before[field], to: after[field] }]));
}

function snapshot(row: Transaction): Record<string, unknown> {
  const amount = (value: null | number | string | undefined) => (value == null ? null : toNumber(value));
  return {
    bankTransactionDate: row.bankTransactionDate?.toISOString() ?? null,
    bankWait: row.bankWait ?? null,
    description: row.description ?? null,
    editedSettlementAmount: amount(row.editedSettlementAmount),
    incomingEnableBankingTransactionId: row.enableBankingTransactionId ?? null,
    incomingNordigenInternalTransactionId: row.nordigenInternalTransactionId ?? null,
    originalAmount: amount(row.originalAmount),
    settlementAmount: amount(row.settlementAmount),
    transactionDate: row.transactionDate?.toISOString() ?? null,
    transactionMerchantKey: row.transactionMerchantKey?.transactionMerchantKey ?? null,
    transactionStatusKey: row.transactionStatusKey?.name ?? null,
    transactionTypeKey: row.transactionTypeKey?.name ?? null,
    transferCounterpartKey: row.transferCounterpartKey?.transactionKey ?? null,
  };
}
