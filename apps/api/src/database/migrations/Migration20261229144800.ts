import { Migration } from '@mikro-orm/migrations';

export class Migration20261229144800 extends Migration {

  override name = 'Migration20261229144800';

  override up(): void | Promise<void> {
    this.addSql(`alter table "appuser" add "last_activation_email_at" timestamptz null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "appuser" drop column "last_activation_email_at";`);
  }

}
