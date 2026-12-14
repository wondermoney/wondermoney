import { Migration } from '@mikro-orm/migrations';

export class Migration20261214234429 extends Migration {

  override name = 'Migration20261214234429';

  override up(): void | Promise<void> {
    this.addSql(`alter table "account" add "identification_hash" text null, add "legacy_stable_id_account_id" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "account" drop column "identification_hash", drop column "legacy_stable_id_account_id";`);
  }

}
