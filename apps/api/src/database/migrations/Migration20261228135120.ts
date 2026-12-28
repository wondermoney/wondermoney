import { Migration } from '@mikro-orm/migrations';

export class Migration20261228135120 extends Migration {

  override name = 'Migration20261228135120';

  override up(): void | Promise<void> {
    this.addSql(`create table "account_balance_check" ("account_balance_check_key" serial primary key, "created_at" timestamptz not null, "deleted_at" timestamptz null, "updated_at" timestamptz not null, "account_key" int not null, "balance" numeric(18, 4) not null, "counted_from" date not null, "foreign_rows" boolean not null, "includes_pending" boolean not null, "opening_balance" numeric(18, 4) not null, "tenant_key" int not null, "unexplained" numeric(18, 4) null);`);
    this.addSql(`create index "account_balance_check_account_key_index" on "account_balance_check" ("account_key", "account_balance_check_key");`);

    this.addSql(`alter table "account_balance_check" add constraint "account_balance_check_account_key_foreign" foreign key ("account_key") references "account" ("account_key") on delete cascade;`);
    this.addSql(`alter table "account_balance_check" add constraint "account_balance_check_tenant_key_foreign" foreign key ("tenant_key") references "tenant" ("tenant_key");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "account_balance_check" cascade;`);
  }

}
