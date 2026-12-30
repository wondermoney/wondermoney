import { Migration } from '@mikro-orm/migrations';

export class Migration20261230115236 extends Migration {

  override name = 'Migration20261230115236';

  override up(): void | Promise<void> {
    this.addSql(`create table "weekly_spending_review" ("ref" varchar(64) not null, "finished_at" timestamptz null, "appuser_tenant_key" int not null, "reopened_at" timestamptz null, "revision" int not null, "scope" varchar(64) null, "skipped_at" timestamptz null, "week_start" varchar(10) not null, primary key ("ref"));`);
    this.addSql(`alter table "weekly_spending_review" add constraint "weekly_spending_review_appuser_tenant_key_week_start_unique" unique ("appuser_tenant_key", "week_start");`);

    this.addSql(`alter table "weekly_spending_review" add constraint "weekly_spending_review_appuser_tenant_key_foreign" foreign key ("appuser_tenant_key") references "appuser_tenant" ("appuser_tenant_key") on delete cascade;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "weekly_spending_review" cascade;`);
  }

}
