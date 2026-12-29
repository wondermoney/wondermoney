import { Migration } from '@mikro-orm/migrations';

export class Migration20261229165024 extends Migration {

  override name = 'Migration20261229165024';

  override up(): void | Promise<void> {
    this.addSql(`alter table "appuser" add "goal_first_plan_claimed" boolean not null default false;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "appuser" drop column "goal_first_plan_claimed";`);
  }

}
