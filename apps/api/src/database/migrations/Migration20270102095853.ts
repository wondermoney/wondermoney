import { Migration } from '@mikro-orm/migrations';

export class Migration20270102095853 extends Migration {

  override name = 'Migration20270102095853';

  override up(): void | Promise<void> {
    this.addSql(`alter table "budget_template_income" add "one_time_month" int null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "budget_template_income" drop column "one_time_month";`);
  }

}
