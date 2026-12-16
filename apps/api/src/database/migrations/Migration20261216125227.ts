import { Migration } from '@mikro-orm/migrations';

export class Migration20261216125227 extends Migration {

  override name = 'Migration20261216125227';

  override up(): void | Promise<void> {
    this.addSql(`alter table "transaction" add "bank_merchant_name" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "transaction" drop column "bank_merchant_name";`);
  }

}
