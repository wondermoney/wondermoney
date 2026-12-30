import { Migration } from '@mikro-orm/migrations';

export class Migration20261230111137 extends Migration {

  override name = 'Migration20261230111137';

  override up(): void | Promise<void> {
    this.addSql(`alter table "appuser_tenant" add "home_progress" jsonb null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "appuser_tenant" drop column "home_progress";`);
  }

}
