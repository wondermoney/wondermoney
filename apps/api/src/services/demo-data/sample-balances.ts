import type { Account } from '@entity/Account';
import { FxStatus } from '@entity/Transaction';
import {
  accountAppuserTail,
  accumulateChain,
  type ChainBalance,
  type ChainEntityManager,
  loadChainRows,
  openingFromTail,
} from '@service/transaction/balance-chain.service';

/**
 * Store the running balance of every row on a sample account, over the app's own balance chain
 * (`balance-chain.service.ts`), so that the last row lands on `tail`: the balance the account holds.
 *
 * Every seeder of sample transactions ends here. A sample account is defined by the balance it
 * shows, not by where it started, so the chain is anchored on that figure even where a real manual
 * account would be anchored on its opening balance. A stored opening balance follows the rows
 * instead: it was derived from them (`account-opening-balance.service.ts`), and left alone it would
 * move the account at its next recalculation.
 *
 * Writes the pending changes first: the chain is ordered by the rows' keys, which a new row only
 * has once it is stored.
 */
export async function rebuildSampleBalances(
  em: ChainEntityManager,
  account: Account,
  tail: ChainBalance = { appuserCurrencyBalance: accountAppuserTail(account), balance: account.balance ?? 0 },
): Promise<void> {
  await em.flush();
  const rows = await loadChainRows(em, account, { transactionDate: { $ne: null } });
  const opening = openingFromTail(rows, tail);
  const end = accumulateChain(rows, opening);
  account.balance = end.balance;
  account.appuserCurrencyBalance = end.appuserCurrencyBalance;
  // Said out loud, or an unstamped account without one is read at its own currency's face value.
  if (end.appuserCurrencyBalance == null) account.fxStatus = FxStatus.MISSING;
  if (account.openingBalance != null) account.openingBalance = opening.balance;
  await em.flush();
}
