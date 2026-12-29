import { Migration } from '@mikro-orm/migrations';

/**
 * `transaction.bank_wait`: whether the bank's balance has an entry a person typed on a bank-connected
 * account. Additive: a nullable column with no default, so no row is rewritten, and every stored row keeps
 * null, which says that it never waits for the bank and keeps its running balance. The index holds only
 * the entries nobody has answered for: none yet.
 *
 * An earlier version does not know the column, and would show the entries waiting for the bank without a
 * running balance until the account's next sync. Before it runs again, and before `down`, run
 * {@link Migration20261229103122.beforeGoingBack}: it makes them entries of the account's balance, as that
 * version does when one is typed. The account's balance stays, and with nothing waiting it changes nothing.
 */
export class Migration20261229103122 extends Migration {

  /**
   * Each entry takes the running balance of its place, and the rows before it give up its amount. Written
   * as the balance chain counts amounts at this version, so it stays true to the data it is run on.
   */
  static readonly beforeGoingBack = `
with rows as (
  select t.transaction_key, t.account_key, t.transaction_date, t.balance, t.appuser_currency_balance,
         coalesce(t.bank_wait = 'unanswered', false) as entry,
         case when not foreign_row.is_foreign then t.settlement_amount
              when foreign_row.uncounted or t.appuser_currency_key is distinct from a.currency_key then 0
              else coalesce(t.appuser_settlement_amount, 0) end as amount,
         case when foreign_row.is_foreign and foreign_row.uncounted then 0
              when t.appuser_settlement_amount is not null then t.appuser_settlement_amount
              when t.fx_status is null then t.settlement_amount end as owner_amount,
         a.balance as account_balance, a.appuser_currency_balance as account_owner_balance
    from "transaction" t
    join account a on a.account_key = t.account_key
    join transaction_status s on s.transaction_status_key = t.transaction_status_key and s.name = 'BOOKED'
    cross join lateral (select coalesce(t.settlement_currency_key <> a.currency_key, false) as is_foreign,
                               coalesce(t.settlement_exchange_rate = 0, false) or coalesce(t.fx_status = 'missing', false) as uncounted) foreign_row
   where t.deleted_at is null and t.transaction_date is not null
     and t.account_key in (select w.account_key from "transaction" w where w.bank_wait = 'unanswered' and w.deleted_at is null)
), placed as (
  select r.*,
         coalesce(sum(r.amount) filter (where r.entry) over later, 0) as later_amount,
         case when count(*) filter (where r.entry and r.owner_amount is null) over later = 0
              then coalesce(sum(r.owner_amount) filter (where r.entry) over later, 0) end as later_owner_amount
    from rows r
  window later as (partition by r.account_key order by r.transaction_date, r.transaction_key rows between 1 following and unbounded following)
), based as (
  select p.*, coalesce(before.balance, after.balance - after.amount, p.account_balance) as base,
         case when before.balance is not null then before.appuser_currency_balance
              when after.balance is not null then after.appuser_currency_balance - after.owner_amount
              else p.account_owner_balance end as owner_base
    from placed p
    left join lateral (select b.balance, b.appuser_currency_balance from rows b
      where p.entry and b.account_key = p.account_key and not b.entry and b.balance is not null and (b.transaction_date, b.transaction_key) < (p.transaction_date, p.transaction_key)
      order by b.transaction_date desc, b.transaction_key desc limit 1) before on true
    left join lateral (select n.balance, n.appuser_currency_balance, n.amount, n.owner_amount from rows n
      where p.entry and n.account_key = p.account_key and not n.entry and n.balance is not null and (n.transaction_date, n.transaction_key) > (p.transaction_date, p.transaction_key)
      order by n.transaction_date, n.transaction_key limit 1) after on true
)
update "transaction" t
   set balance = case when b.entry then b.base else b.balance end - b.later_amount,
       appuser_currency_balance = case when b.entry then b.owner_base else b.appuser_currency_balance end - b.later_owner_amount,
       bank_wait = null
  from based b
 where b.transaction_key = t.transaction_key and (b.entry or b.later_amount <> 0 or b.later_owner_amount is distinct from 0)`;

  override name = 'Migration20261229103122';

  override up(): void | Promise<void> {
    this.addSql(`alter table "transaction" add "bank_wait" text null;`);
    this.addSql(`CREATE INDEX transaction_bank_wait_unanswered_index ON "transaction" (account_key, transaction_date) WHERE bank_wait = 'unanswered' AND deleted_at IS NULL;`);
    this.addSql(`alter table "transaction" add constraint "transaction_bank_wait_check" check ("bank_wait" in ('in_balance', 'unanswered'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop index "transaction_bank_wait_unanswered_index";`);
    this.addSql(`alter table "transaction" drop constraint "transaction_bank_wait_check";`);
    this.addSql(`alter table "transaction" drop column "bank_wait";`);
  }

}
