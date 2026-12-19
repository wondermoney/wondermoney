import { Migration } from '@mikro-orm/migrations';

export class Migration20261219113528_legacy_bank_history extends Migration {

  override name = 'Migration20261219113528_legacy_bank_history';

  override up(): void | Promise<void> {
    this.addSql(`alter table "account" add "legacy_bank_history_through" date null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "account" drop column "legacy_bank_history_through";`);
  }

}
