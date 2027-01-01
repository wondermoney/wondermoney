import { Migration } from '@mikro-orm/migrations';

export class Migration20261231151056 extends Migration {

  override name = 'Migration20261231151056';

  override up(): void | Promise<void> {
    this.addSql(`alter table "budget" add "counts_goals" boolean not null default false;`);
    this.addSql(`CREATE UNIQUE INDEX budget_tenant_key_counts_goals_live_unique ON budget (tenant_key) WHERE counts_goals AND deleted_at IS NULL;`);
    this.addSql(`alter table "budget" add constraint "budget_counts_goals_household_check" check (not ("counts_goals" and "owner_appuser_key" is not null));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop index "budget_tenant_key_counts_goals_live_unique";`);
    this.addSql(`alter table "budget" drop constraint "budget_counts_goals_household_check";`);
    this.addSql(`alter table "budget" drop column "counts_goals";`);
  }

}
