import { Migration } from '@mikro-orm/migrations';

export class Migration20261226032452 extends Migration {

  override name = 'Migration20261226032452';

  override up(): void | Promise<void> {
    this.addSql(`alter table "appuser" add "last_used_on" date null, add "quiet_email_at" timestamptz null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "appuser" drop column "last_used_on", drop column "quiet_email_at";`);
  }

}
