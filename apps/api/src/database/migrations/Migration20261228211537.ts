import { Migration } from '@mikro-orm/migrations';

/**
 * `transaction.bank_transaction_date`: the bank's own date, beside the one a person chose for the
 * transaction. Additive: a nullable column with no default, so no row is rewritten, and every stored
 * row keeps null, which says its date is the bank's. The index holds only the rows with one: none yet.
 *
 * `down` forgets the bank's dates. Before it, and before an earlier version runs again, give those rows
 * theirs back, or a sync may store one again when the bank changes its ID:
 * `update "transaction" set transaction_date = bank_transaction_date where bank_transaction_date is not null`.
 */
export class Migration20261228211537 extends Migration {

  override name = 'Migration20261228211537';

  override up(): void | Promise<void> {
    this.addSql(`alter table "transaction" add "bank_transaction_date" timestamptz null;`);
    this.addSql(`CREATE INDEX transaction_account_bank_date_index ON "transaction" (account_key, bank_transaction_date) WHERE bank_transaction_date IS NOT NULL;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop index "transaction_account_bank_date_index";`);
    this.addSql(`alter table "transaction" drop column "bank_transaction_date";`);
  }

}
