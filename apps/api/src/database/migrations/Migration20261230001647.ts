import { Migration } from '@mikro-orm/migrations';

export class Migration20261230001647 extends Migration {

  override name = 'Migration20261230001647';

  override up(): void | Promise<void> {
    this.addSql(`alter table "transaction" add "balance_derivation" jsonb null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "transaction" drop column "balance_derivation";`);
  }

}
