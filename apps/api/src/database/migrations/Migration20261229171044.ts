import { Migration } from '@mikro-orm/migrations';

export class Migration20261229171044 extends Migration {

  override name = 'Migration20261229171044';

  override up(): void | Promise<void> {
    this.addSql(`alter table "appuser" add "import_recovery_claimed" boolean not null default false;`);

    this.addSql(`alter table "appuser_tenant" add "statement_preview_at" timestamptz null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "appuser" drop column "import_recovery_claimed";`);

    this.addSql(`alter table "appuser_tenant" drop column "statement_preview_at";`);
  }

}
