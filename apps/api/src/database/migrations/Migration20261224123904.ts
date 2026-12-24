import { Migration } from '@mikro-orm/migrations';

export class Migration20261224123904 extends Migration {

  override name = 'Migration20261224123904';

  override up(): void | Promise<void> {
    this.addSql(`alter table "account" add "opening_balance_stated_at" timestamptz null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "account" drop column "opening_balance_stated_at";`);
  }

}
