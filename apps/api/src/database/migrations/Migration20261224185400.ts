import { Migration } from '@mikro-orm/migrations';

export class Migration20261224185400 extends Migration {

  override name = 'Migration20261224185400';

  override up(): void | Promise<void> {
    this.addSql(`alter table "budget_template_income" alter column "amount" type numeric(18, 4) using ("amount"::numeric(18, 4));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "budget_template_income" alter column "amount" type numeric(18,2) using ("amount"::numeric(18,2));`);
  }

}
