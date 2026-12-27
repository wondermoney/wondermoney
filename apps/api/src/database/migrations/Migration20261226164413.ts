import { Migration } from '@mikro-orm/migrations';

export class Migration20261226164413 extends Migration {

  override name = 'Migration20261226164413';

  override up(): void | Promise<void> {
    this.addSql(`drop table if exists "transaction_template" cascade;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`create table "transaction_template" ("account_key" int null, "amount" numeric(18,4) null, "category_key" int null, "created_at" timestamptz(6) not null, "deleted_at" timestamptz(6) null, "description" varchar(500) null, "direction" text not null, "name" varchar(120) not null, "notes" text null, "owner_appuser_key" int not null, "position" int not null default 0, "tenant_key" int not null, "transaction_merchant_key" int null, "transaction_template_key" serial primary key, "updated_at" timestamptz(6) not null);`);
    this.addSql(`create index "transaction_template_owner_position_idx" on "transaction_template" ("tenant_key", "owner_appuser_key", "position");`);

    this.addSql(`alter table "transaction_template" add constraint "transaction_template_account_key_foreign" foreign key ("account_key") references "account" ("account_key") on delete set null;`);
    this.addSql(`alter table "transaction_template" add constraint "transaction_template_category_key_foreign" foreign key ("category_key") references "category" ("category_key") on delete set null;`);
    this.addSql(`alter table "transaction_template" add constraint "transaction_template_owner_appuser_key_foreign" foreign key ("owner_appuser_key") references "appuser" ("appuser_key") on delete cascade;`);
    this.addSql(`alter table "transaction_template" add constraint "transaction_template_tenant_key_foreign" foreign key ("tenant_key") references "tenant" ("tenant_key");`);
    this.addSql(`alter table "transaction_template" add constraint "transaction_template_transaction_merchant_key_foreign" foreign key ("transaction_merchant_key") references "transaction_merchant" ("transaction_merchant_key") on delete set null;`);
    this.addSql(`alter table "transaction_template" add constraint "transaction_template_direction_check" check ("direction" in ('in', 'out'));`);
  }

}
