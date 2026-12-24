import { Migration } from '@mikro-orm/migrations';

export class Migration20261224010000_balance_includes_pending extends Migration {

  override name = 'Migration20261224010000_balance_includes_pending';

  override up(): void | Promise<void> {
    this.addSql(`alter table "account" add "balance_includes_pending" boolean null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "account" drop column "balance_includes_pending";`);
  }

}
