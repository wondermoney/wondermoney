import { Migration } from '@mikro-orm/migrations';

export class Migration20261231150442 extends Migration {

  override name = 'Migration20261231150442';

  override up(): void | Promise<void> {
    this.addSql(`alter table "transaction" add "manual_transfer_role" text null;`);
    this.addSql(`alter table "transaction" add constraint "transaction_manual_transfer_role_check" check ("manual_transfer_role" in ('created', 'matched', 'matched_transfer', 'outgoing'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "transaction" drop constraint "transaction_manual_transfer_role_check";`);
    this.addSql(`alter table "transaction" drop column "manual_transfer_role";`);
  }

}
