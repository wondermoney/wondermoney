import { Migration } from '@mikro-orm/migrations';

export class Migration20261230125833 extends Migration {

  override name = 'Migration20261230125833';

  override up(): void | Promise<void> {
    this.addSql(`alter table "appuser_tenant" add "weekly_device_key" int null, add "weekly_offer_at" timestamptz null;`);
    this.addSql(`alter table "appuser_tenant" add constraint "appuser_tenant_weekly_device_key_foreign" foreign key ("weekly_device_key") references "push_device" ("push_device_key") on delete set null;`);
    this.addSql(`create index "appuser_tenant_weekly_device_key_index" on "appuser_tenant" ("weekly_device_key");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "appuser_tenant" drop constraint "appuser_tenant_weekly_device_key_foreign";`);

    this.addSql(`drop index "appuser_tenant_weekly_device_key_index";`);
    this.addSql(`alter table "appuser_tenant" drop column "weekly_device_key", drop column "weekly_offer_at";`);
  }

}
