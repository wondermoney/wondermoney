import type { EntityManager } from '@mikro-orm/core';

import { type CurrencyPair, loadRateTable, type RateScope, type RateTable } from '@service/currency/exchange-rate';
import { Money } from '@utils/money';

/**
 * An account's current balance as each household member sees it.
 *
 * `Account.appuserCurrencyBalance` is in the account *owner's* currency, and household members
 * each pick their own. So it can only be read as-is by a viewer who shares the owner's currency;
 * for anyone else the balance is taken in the account's own currency and converted at the latest
 * rate.
 */
export interface ConvertibleAccount {
  accountKey?: number;
  accountOwnerAppuserKey?: null | { currencyKey?: null | { code?: string } };
  appuserCurrencyBalance?: null | number;
  balance?: null | number;
  currencyKey?: null | { code?: string };
}

/** Which accounts a total could not count, for want of a balance or an exchange rate. */
export interface AccountsBalanceCompleteness {
  currencyCode: string;
  isComplete: boolean;
  unconvertedAccounts: number;
  /** The foreign currencies of the accounts left out for want of an exchange rate, sorted. */
  unconvertedCurrencies: string[];
}

/** Every account valued in the viewer's currency, with their sum and what had to be left out. */
export interface AccountsValuation {
  /** Each account's balance in `currencyCode`, or null when unvalued. */
  balances: Map<number, Money | null>;
  completeness: AccountsBalanceCompleteness;
  currencyCode: string;
  /** Sum of every valued account in `currencyCode`; 0 with no accounts, null when none could be valued. */
  totalBalance: null | number;
}

/** The relations {@link accountBalanceIn} reads; populate them on the accounts first. */
export const ACCOUNT_BALANCE_POPULATE = ['currencyKey', 'accountOwnerAppuserKey.currencyKey'] as const;

/** The balance in `viewerCurrency`, or null when no rate converts it. */
export function accountBalanceIn(account: ConvertibleAccount, viewerCurrency: string, rates: RateTable, date: Date): Money | null {
  const ownerCurrency = ownerCurrencyOf(account);
  if (ownerCurrency === viewerCurrency && account.appuserCurrencyBalance != null) return Money.of(account.appuserCurrencyBalance, viewerCurrency);
  const accountCurrency = account.currencyKey?.code;
  // A balance stored as `missing` (no rate when it was written) is converted again here from the
  // account's own currency; with no balance or no rate it is left out, never counted as zero.
  if (account.balance == null || !accountCurrency) return null;
  if (account.balance === 0) return Money.of(0, viewerCurrency);
  const rate = rates.rateOn(accountCurrency, viewerCurrency, date);
  if (rate == null) return null;
  return Money.convert(Money.of(account.balance, accountCurrency), { rate, to: viewerCurrency });
}

/** Load the rates {@link accountBalanceIn} needs for these accounts on `date`, with the household's overrides. */
export async function loadAccountRates(em: EntityManager, accounts: ConvertibleAccount[], viewerCurrency: string, date: Date, scope: RateScope): Promise<RateTable> {
  const pairs: CurrencyPair[] = [];
  for (const account of accounts) {
    const accountCurrency = account.currencyKey?.code;
    if (!accountCurrency || account.balance === 0) continue;
    if (ownerCurrencyOf(account) === viewerCurrency && account.appuserCurrencyBalance != null) continue;
    pairs.push({ from: accountCurrency, to: viewerCurrency });
  }
  return loadRateTable(em, pairs, { from: date, to: date }, scope);
}

/**
 * Value `accounts` in `viewerCurrency` at `date` using the feed and the household's overrides: the
 * single calculation shared by the accounts list's Total balance header and the balance chart's
 * point for today, so both always show the same figure, currency and completeness.
 */
export async function valueAccountsIn(
  em: EntityManager,
  accounts: readonly (ConvertibleAccount & { accountKey: number })[],
  viewerCurrency: string,
  date: Date,
  scope: RateScope,
): Promise<AccountsValuation> {
  const rates = await loadAccountRates(em, [...accounts], viewerCurrency, date, scope);
  const balances = new Map<number, Money | null>();
  const valued: Money[] = [];
  let unconvertedAccounts = 0;
  const missingCurrencies = new Set<string>();

  for (const account of accounts) {
    const value = accountBalanceIn(account, viewerCurrency, rates, date);
    balances.set(account.accountKey, value);
    if (value != null) {
      valued.push(value);
    } else {
      unconvertedAccounts += 1;
      const code = account.currencyKey?.code;
      // Only a foreign account that has a balance is waiting on an exchange rate; a missing balance
      // itself is left out without naming a currency rate.
      if (account.balance != null && code && code !== viewerCurrency) missingCurrencies.add(code);
    }
  }

  const totalBalance = accounts.length === 0 ? 0 : valued.length === 0 ? null : Money.toNumber(Money.sum(valued, viewerCurrency));
  return {
    balances,
    completeness: {
      currencyCode: viewerCurrency,
      isComplete: unconvertedAccounts === 0,
      unconvertedAccounts,
      unconvertedCurrencies: [...missingCurrencies].sort(),
    },
    currencyCode: viewerCurrency,
    totalBalance,
  };
}

function ownerCurrencyOf(account: ConvertibleAccount): string | undefined {
  return account.accountOwnerAppuserKey?.currencyKey?.code;
}
