import { Migration } from '@mikro-orm/migrations';

export class Migration20261215100011 extends Migration {

  override name = 'Migration20261215100011';

  override up(): void | Promise<void> {
    this.addSql(`alter table "enable_banking_connection" add "reconnects_enable_banking_connection_key" int null;`);
    this.addSql(`alter table "enable_banking_connection" add constraint "enable_banking_connection_reconnects_enable_bank_2d7d8_foreign" foreign key ("reconnects_enable_banking_connection_key") references "enable_banking_connection" ("enable_banking_connection_key") on delete set null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "enable_banking_connection" drop constraint "enable_banking_connection_reconnects_enable_bank_2d7d8_foreign";`);

    this.addSql(`alter table "enable_banking_connection" drop column "reconnects_enable_banking_connection_key";`);
  }

}
