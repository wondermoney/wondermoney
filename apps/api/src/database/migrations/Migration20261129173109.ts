import { Migration } from '@mikro-orm/migrations';

/**
 * Records a permanently rejected API token expiry reminder, so the daily job stops retrying it.
 * Additive: one nullable column, no data.
 */
export class Migration20261129173109 extends Migration {

  override name = 'Migration20261129173109';

  override up(): void | Promise<void> {
    this.addSql(`alter table "api_token" add "reminder_rejected_at" timestamptz null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "api_token" drop column "reminder_rejected_at";`);
  }

}
