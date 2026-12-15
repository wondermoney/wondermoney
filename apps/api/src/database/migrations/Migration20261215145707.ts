import { Migration } from '@mikro-orm/migrations';

export class Migration20261215145707 extends Migration {

  override name = 'Migration20261215145707';

  override up(): void | Promise<void> {
    this.addSql(`alter table "transaction" add "enable_banking_entry_reference" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "transaction" drop column "enable_banking_entry_reference";`);
  }

}
