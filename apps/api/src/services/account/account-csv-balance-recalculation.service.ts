import { Account } from '@entity/Account';
import { Transaction } from '@entity/Transaction';
import { accountAppuserTail, accumulateChain, chainAccountAmount, chainAppuserAmount, isManualAccount, openingFromTail, opensInUserCurrency, storedAppuserBalance } from '@service/transaction/balance-chain.service';
import { bankDateOf } from '@service/transaction/bank-transaction-date';
import { isBankSyncedTransaction } from '@service/transaction/transaction-deletion.service';
import { addMoney, subtractMoney, sumMoney } from '@utils/money';

/*
 * The user-currency running balance follows the balance chain's rule (`chainAppuserAmount`): a row
 * with no converted amount makes it unknown (null) from there on. It is never carried on by adding
 * the row's amount in the account's currency.
 */
type MaybeAmount = null | number;
const plus = (total: MaybeAmount, amount: MaybeAmount | undefined): MaybeAmount => (total == null || amount == null ? null : addMoney(total, amount));
const minus = (total: MaybeAmount, amount: MaybeAmount | undefined): MaybeAmount => (total == null || amount == null ? null : subtractMoney(total, amount));

export interface AccountCsvBalancePlan {
  accountAppuserBalance?: MaybeAmount;
  accountBalance: number;
  items: AccountCsvBalancePlanItem[];
  /**
   * The balance before the account's oldest row once the plan is applied, in the account
   * currency: the account's opening balance. An import that back-derives older rows moves it.
   * Undefined when the account has no rows or the oldest carries no balance.
   */
  openingBalance?: number;
}

export interface AccountCsvBalancePlanItem {
  appuserBalance?: MaybeAmount;
  balance: number;
  imported: boolean;
  transaction: Transaction;
}

class AccountCsvBalanceRecalculationService {
  /** `bankRefreshed`: whether a bank still refreshes the account's balance (`isRefreshedByBank`), which then anchors the chain. */
  planBankBalances(account: Account, existingTransactions: Transaction[], importedTransactions: Transaction[], { bankRefreshed = false }: { bankRefreshed?: boolean } = {}): AccountCsvBalancePlan {
    const plan = this.planChain(account, existingTransactions, importedTransactions, bankRefreshed);
    return { ...plan, openingBalance: openingBalanceOf([...existingTransactions, ...importedTransactions]) };
  }

  private planChain(account: Account, existingTransactions: Transaction[], importedTransactions: Transaction[], bankRefreshed: boolean): Omit<AccountCsvBalancePlan, 'openingBalance'> {
    const existing = [...existingTransactions].sort(sortByDateThenKey);
    const imported = [...importedTransactions].sort(sortByDateThenKey);
    const currentBalance = account.balance ?? 0;
    const currentAppuserBalance = accountAppuserTail(account);
    if (imported.length === 0) return { accountAppuserBalance: currentAppuserBalance, accountBalance: currentBalance, items: [] };

    const firstImported = imported[0];
    const lastImported = imported.at(-1);
    if (!firstImported || !lastImported) return { accountAppuserBalance: currentAppuserBalance, accountBalance: currentBalance, items: [] };
    const earliestImported = firstImported.transactionDate?.getTime() ?? 0;
    const latestImported = lastImported.transactionDate?.getTime() ?? 0;
    const earliestExisting = existing[0]?.transactionDate?.getTime() ?? Number.POSITIVE_INFINITY;
    const latestExisting = existing.at(-1)?.transactionDate?.getTime() ?? Number.NEGATIVE_INFINITY;

    if (account.openingBalance != null && account.openingBalanceStatedAt != null && isManualAccount(account)) return this.planOnStatedOpening(account, existing, imported, { balance: account.openingBalance, statedAt: account.openingBalanceStatedAt });

    if (existing.length === 0) return this.planEmptyAccount(account, imported);

    if (bankRefreshed && account.balance != null) return this.planLinkedImports(account, existing, imported);

    if (earliestImported > latestExisting) {
      return this.planNewerImports(account, existing, imported);
    }

    if (latestImported < earliestExisting) {
      return this.planOlderOnlyImports(account, existing, imported);
    }

    return this.planMixedImports(account, existing, imported);
  }

  private planEmptyAccount(account: Account, imported: Transaction[]): AccountCsvBalancePlan {
    const currentBalance = account.balance ?? 0;
    const currentAppuserBalance = accountAppuserTail(account);
    let forward = subtractMoney(currentBalance, sumMoney(imported.map((tx) => chainAccountAmount(tx))));
    const importedAppuser = imported.map((tx) => chainAppuserAmount(tx));
    let forwardAppuser: MaybeAmount = importedAppuser.some((amount) => amount == null) ? null : minus(currentAppuserBalance, sumMoney(importedAppuser));
    const items: AccountCsvBalancePlanItem[] = [];
    for (const tx of imported) {
      forward += chainAccountAmount(tx) ?? 0;
      forwardAppuser = plus(forwardAppuser, chainAppuserAmount(tx));
      tx.balance = forward;
      tx.appuserCurrencyBalance = forwardAppuser;
      items.push({ appuserBalance: forwardAppuser, balance: forward, imported: true, transaction: tx });
    }
    return { accountAppuserBalance: currentAppuserBalance, accountBalance: currentBalance, items };
  }

  /**
   * An account whose opening balance a person stated (`openingBalanceStatedAt`): the imported rows
   * count on top of it and move the balance. It is what the account held before the rows it had
   * then, so with some of those still there, imported rows older than all there is come before it and
   * open the account further back. The chain is built from the stated balance, not from the stored
   * ones: the recalculation that brings those onto it may not have run yet.
   */
  private planOnStatedOpening(account: Account, existing: Transaction[], imported: Transaction[], stated: { balance: number; statedAt: Date }): AccountCsvBalancePlan {
    const rows = [...existing, ...imported].sort(sortByDateThenKey);
    const firstExisting = existing[0]?.transactionDate?.getTime() ?? 0;
    const heldRows = existing.some((tx) => tx.createdAt <= stated.statedAt);
    const older = heldRows ? imported.filter((tx) => (tx.transactionDate?.getTime() ?? 0) < firstExisting) : [];
    const appuserCurrencyBalance = opensInUserCurrency(account, rows) ? stated.balance : openingFromTail(existing, { appuserCurrencyBalance: accountAppuserTail(account), balance: stated.balance }).appuserCurrencyBalance;
    const tail = accumulateChain(rows, openingFromTail(older, { appuserCurrencyBalance, balance: stated.balance }));
    const added = new Set(imported);
    const items = rows.map((tx) => ({ appuserBalance: tx.appuserCurrencyBalance ?? null, balance: tx.balance ?? 0, imported: added.has(tx), transaction: tx }));
    return { accountAppuserBalance: tail.appuserCurrencyBalance, accountBalance: tail.balance, items };
  }

  /**
   * An account a bank still syncs: the balance the bank gave already counts every row up to the last one it
   * sent, and every row of a day before the one it was read on (`balanceCountsThrough`), so an
   * imported row no newer than that leaves `account.balance` alone, and the chain is rebuilt
   * backwards from it, as after a sync. A newer row is one the bank had not counted yet, and adds its
   * amount. With no synced row at all, the bank's balance stands.
   *
   * On an account moved from GoCardless, the rows up to `legacyBankHistoryThrough` keep the balances
   * recorded then: the days between them and the first new row may be missing some, and a sync leaves
   * them alone too. A row imported among them moves only the ones before it.
   */
  private planLinkedImports(account: Account, existing: Transaction[], imported: Transaction[]): Omit<AccountCsvBalancePlan, 'openingBalance'> {
    const countedThrough = bankBalanceCountsThrough(account, existing);
    const newer = countedThrough ? imported.filter((tx) => dayOf(tx) > countedThrough) : [];
    if (newer.length === imported.length && imported.every((tx) => sortByDateThenKey(existing.at(-1) ?? tx, tx) < 0)) return this.planNewerImports(account, existing, imported);

    const added = new Set(imported);
    const rows = [...existing, ...imported].sort(sortByDateThenKey);
    const accountBalance = sumMoney([account.balance, ...newer.map((tx) => chainAccountAmount(tx))]);
    const accountAppuserBalance = newer.reduce<MaybeAmount>((total, tx) => plus(total, chainAppuserAmount(tx)), accountAppuserTail(account));
    const bankTail = { appuserCurrencyBalance: accountAppuserBalance, balance: accountBalance };
    const historyThrough = account.legacyBankHistoryThrough;
    const recorded = historyThrough ? rows.filter((tx) => dayOf(tx) <= historyThrough) : [];
    const lastRecorded = recorded.findLastIndex((tx) => !added.has(tx) && tx.balance != null);
    const anchor = recorded[lastRecorded];
    if (anchor?.balance == null) {
      accumulateChain(rows, openingFromTail(rows, bankTail));
    } else {
      const current = rows.slice(recorded.length);
      accumulateChain(current, openingFromTail(current, bankTail));
      if (recorded.some((tx) => added.has(tx))) {
        const upToAnchor = recorded.slice(0, lastRecorded + 1);
        const tail = { appuserCurrencyBalance: storedAppuserBalance(anchor, anchor.balance), balance: anchor.balance };
        accumulateChain(recorded.slice(lastRecorded + 1), accumulateChain(upToAnchor, openingFromTail(upToAnchor, tail)));
      }
    }
    const items = rows.flatMap((tx) => (tx.balance == null ? [] : [{ appuserBalance: tx.appuserCurrencyBalance ?? null, balance: tx.balance, imported: added.has(tx), transaction: tx }]));
    return { accountAppuserBalance, accountBalance, items };
  }

  private planMixedImports(account: Account, existing: Transaction[], imported: Transaction[]): AccountCsvBalancePlan {
    const items: AccountCsvBalancePlanItem[] = [];
    const firstExisting = existing[0];
    if (!firstExisting) return this.planEmptyAccount(account, imported);
    const firstExistingTime = firstExisting.transactionDate?.getTime() ?? 0;
    const preAnchor = (firstExisting.balance ?? account.balance ?? 0) - (chainAccountAmount(firstExisting) ?? 0);
    const preAnchorAppuser = minus(storedAppuserBalance(firstExisting, accountAppuserTail(account)), chainAppuserAmount(firstExisting));
    let running = preAnchor;
    let runningAppuser = preAnchorAppuser;

    const olderImported = imported.filter((tx) => (tx.transactionDate?.getTime() ?? 0) < firstExistingTime).sort((a, b) => sortByDateThenKey(b, a));
    for (const tx of olderImported) {
      tx.balance = running;
      tx.appuserCurrencyBalance = runningAppuser;
      items.unshift({ appuserBalance: runningAppuser, balance: running, imported: true, transaction: tx });
      running -= chainAccountAmount(tx) ?? 0;
      runningAppuser = minus(runningAppuser, chainAppuserAmount(tx));
    }

    const forwardEntries = [...existing.map((tx) => ({ kind: 'existing' as const, tx })), ...imported.map((tx) => ({ kind: 'imported' as const, tx }))]
      .filter((entry) => (entry.tx.transactionDate?.getTime() ?? 0) >= firstExistingTime)
      .sort((a, b) => sortByDateThenKey(a.tx, b.tx));
    running = preAnchor;
    runningAppuser = preAnchorAppuser;
    for (const entry of forwardEntries) {
      running += chainAccountAmount(entry.tx) ?? 0;
      runningAppuser = plus(runningAppuser, chainAppuserAmount(entry.tx));
      entry.tx.balance = running;
      entry.tx.appuserCurrencyBalance = runningAppuser;
      items.push({ appuserBalance: runningAppuser, balance: running, imported: entry.kind === 'imported', transaction: entry.tx });
    }
    return { accountAppuserBalance: runningAppuser, accountBalance: running, items };
  }

  private planNewerImports(account: Account, existing: Transaction[], imported: Transaction[]): AccountCsvBalancePlan {
    const anchor = existing.at(-1);
    if (!anchor) return this.planEmptyAccount(account, imported);
    const items: AccountCsvBalancePlanItem[] = [];
    let running = anchor.balance ?? account.balance ?? 0;
    let runningAppuser = storedAppuserBalance(anchor, storedAppuserBalance(account, running));
    for (const tx of imported) {
      running += chainAccountAmount(tx) ?? 0;
      runningAppuser = plus(runningAppuser, chainAppuserAmount(tx));
      tx.balance = running;
      tx.appuserCurrencyBalance = runningAppuser;
      items.push({ appuserBalance: runningAppuser, balance: running, imported: true, transaction: tx });
    }
    return { accountAppuserBalance: runningAppuser, accountBalance: running, items };
  }

  private planOlderOnlyImports(account: Account, existing: Transaction[], imported: Transaction[]): AccountCsvBalancePlan {
    const anchor = existing[0];
    if (!anchor) return this.planEmptyAccount(account, imported);
    const items: AccountCsvBalancePlanItem[] = [];
    let running = (anchor.balance ?? account.balance ?? 0) - (chainAccountAmount(anchor) ?? 0);
    let runningAppuser = minus(storedAppuserBalance(anchor, accountAppuserTail(account)), chainAppuserAmount(anchor));
    const reversedImported = [...imported].sort((a, b) => sortByDateThenKey(b, a));
    for (const tx of reversedImported) {
      tx.balance = running;
      tx.appuserCurrencyBalance = runningAppuser;
      items.unshift({ appuserBalance: runningAppuser, balance: running, imported: true, transaction: tx });
      running -= chainAccountAmount(tx) ?? 0;
      runningAppuser = minus(runningAppuser, chainAppuserAmount(tx));
    }
    return { accountAppuserBalance: accountAppuserTail(account), accountBalance: account.balance ?? 0, items };
  }
}

/**
 * The chain's total order — `(transactionDate, transactionKey)`, matching
 * `balance-chain.service.ts` and the reverse of the order the transactions list renders.
 *
 * Date ties are not broken on `settlementAmount`: same-date rows would then be given balances in
 * amount order but displayed in key order — a third ordering, disagreeing with both the
 * manual-creation path and the read path. Not-yet-persisted imports have no `transactionKey` yet and
 * still sort last within their date, which is where the INSERT will put them.
 */
/** The balance before the oldest row in chain order: its running balance minus its amount. */
function openingBalanceOf(transactions: Transaction[]): number | undefined {
  const oldest = [...transactions].sort(sortByDateThenKey)[0];
  if (oldest?.balance == null) return undefined;
  return subtractMoney(oldest.balance, chainAccountAmount(oldest) ?? 0);
}

/**
 * The last day whose rows the bank's balance counts: the last synced row's, or the day before the
 * balance was read when that is later. Rows of the day it was read may have come after it. A balance
 * derived because the bank gave none (`balanceDerivedAt`) counts the stored rows only.
 */
function balanceCountsThrough(account: Account, lastSyncedDay: string): string {
  if (account.balanceDerivedAt != null || account.refreshedAt == null) return lastSyncedDay;
  const dayBefore = new Date(account.refreshedAt.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return dayBefore > lastSyncedDay ? dayBefore : lastSyncedDay;
}

/**
 * The last day whose payments the balance a bank gave `account` counts, `YYYY-MM-DD`, going by the rows it
 * holds; undefined when the bank sent none, and nothing says that its balance leaves any out.
 */
export function bankBalanceCountsThrough(account: Account, rows: readonly Transaction[]): string | undefined {
  // The bank's own days: a date a person chose does not say what the bank had counted.
  const lastSynced = rows.filter((tx) => isBankSyncedTransaction(tx)).map((tx) => isoDay(bankDateOf(tx))).sort().at(-1);
  return lastSynced && balanceCountsThrough(account, lastSynced);
}

/** The row's UTC day, `YYYY-MM-DD`. */
function dayOf(transaction: Transaction): string {
  return isoDay(transaction.transactionDate);
}

function isoDay(date: Date | undefined): string {
  return (date ?? new Date(0)).toISOString().slice(0, 10);
}

function sortByDateThenKey(a: Transaction, b: Transaction) {
  const left = a.transactionDate?.getTime() ?? 0;
  const right = b.transactionDate?.getTime() ?? 0;
  if (left !== right) return left - right;
  const leftKey = (a as { transactionKey?: number }).transactionKey ?? Number.POSITIVE_INFINITY;
  const rightKey = (b as { transactionKey?: number }).transactionKey ?? Number.POSITIVE_INFINITY;
  return leftKey - rightKey;
}

export default new AccountCsvBalanceRecalculationService();
