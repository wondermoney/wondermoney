import type { EntityManager } from '@mikro-orm/postgresql';

export interface ChainBreak {
  account: string;
  balance: null | number;
  expected: null | number;
  row: string;
}

/**
 * Every place where a stored balance does not follow from the one before it, in the household's
 * accounts: a booked row that is not the row before it plus its own amount (in either currency), an
 * account that is not on its last row's balance, or whose opening balance is not what its first row
 * started from. Read with plain SQL, so the chain's own code is not what checks it.
 */
export async function balanceChainBreaks(em: EntityManager, tenantKey: number): Promise<ChainBreak[]> {
  return em.getConnection().execute<ChainBreak[]>(
    `with chain as (
       select a.account_key, a.account_name, a.balance as account_balance, a.appuser_currency_balance as account_appuser_balance,
              a.opening_balance, t.transaction_key, t.balance, t.settlement_amount as amount,
              t.appuser_currency_balance as appuser_balance, t.appuser_settlement_amount as appuser_amount,
              lag(t.balance) over w as previous, lag(t.appuser_currency_balance) over w as appuser_previous,
              row_number() over w as position, lead(t.transaction_key) over w as next_key
         from account a
         join "transaction" t on t.account_key = a.account_key and t.deleted_at is null and t.transaction_date is not null
         join transaction_status s on s.transaction_status_key = t.transaction_status_key and s.name = 'BOOKED'
        where a.tenant_key = ?
       window w as (partition by a.account_key order by t.transaction_date, t.transaction_key)
     )
     select account_name as account, transaction_key::text as "row", balance::float as balance, (previous + amount)::float as expected
       from chain where position > 1 and balance is distinct from previous + amount
     union all
     select account_name, transaction_key || ' (user currency)', appuser_balance::float, (appuser_previous + appuser_amount)::float
       from chain where position > 1 and appuser_balance is distinct from appuser_previous + appuser_amount
     union all
     select account_name, 'account', account_balance::float, balance::float
       from chain where next_key is null and account_balance is distinct from balance
     union all
     select account_name, 'account (user currency)', account_appuser_balance::float, appuser_balance::float
       from chain where next_key is null and account_appuser_balance is distinct from appuser_balance
     union all
     select account_name, 'opening balance', opening_balance::float, (balance - amount)::float
       from chain where position = 1 and opening_balance is not null and opening_balance <> balance - amount`,
    [tenantKey],
  );
}
