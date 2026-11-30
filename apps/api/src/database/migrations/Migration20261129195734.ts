import { Migration } from '@mikro-orm/migrations';

export class Migration20261129195734 extends Migration {

  override name = 'Migration20261129195734';

  override up(): void | Promise<void> {
    this.addSql(`alter table "appuser" add "crash_reports_objected_at" timestamptz null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "appuser" drop column "crash_reports_objected_at";`);
  }

}
