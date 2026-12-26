import { Migration } from '@mikro-orm/migrations';

export class Migration20261226123646 extends Migration {

  override name = 'Migration20261226123646';

  override up(): void | Promise<void> {
    this.addSql(`alter table "portfolio_snapshot" add "is_partly_priced" boolean null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "portfolio_snapshot" drop column "is_partly_priced";`);
  }

}
