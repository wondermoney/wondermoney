import { Migration } from '@mikro-orm/migrations';

export class Migration20261224025204 extends Migration {

  override name = 'Migration20261224025204';

  override up(): void | Promise<void> {
    this.addSql(`alter table "goal" add "current_balance_includes_until" varchar(29) null, add "current_balance_entered_at" timestamptz null;`);
    this.addSql(`alter table "goal_activity" add "counted_amount" numeric(18,4) null, add "in_balance_when_spent" boolean null;`);
    this.addSql(`alter table "goal_transaction_funding" add "in_balance_when_spent" boolean null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "goal_transaction_funding" drop column "in_balance_when_spent";`);
    this.addSql(`alter table "goal_activity" drop column "counted_amount", drop column "in_balance_when_spent";`);
    this.addSql(`alter table "goal" drop column "current_balance_includes_until", drop column "current_balance_entered_at";`);
  }

}
