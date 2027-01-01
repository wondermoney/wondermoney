import { Migration } from '@mikro-orm/migrations';

export class Migration20261231192054 extends Migration {

  override name = 'Migration20261231192054';

  override up(): void | Promise<void> {
    this.addSql(`alter table "budget_template_category" add "adjustment" numeric(18, 4) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "budget_template_category" drop column "adjustment";`);
  }

}
