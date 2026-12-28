import { Migration } from '@mikro-orm/migrations';

export class Migration20261228133107 extends Migration {

  override name = 'Migration20261228133107';

  override up(): void | Promise<void> {
    this.addSql(`create table "account_balance_gap" ("account_balance_gap_key" serial primary key, "created_at" timestamptz not null, "deleted_at" timestamptz null, "updated_at" timestamptz not null, "account_key" int not null, "amount" numeric(18, 4) not null, "closed_at" timestamptz null, "opened_at" timestamptz not null, "tenant_key" int not null);`);
    this.addSql(`create index "account_balance_gap_account_key_index" on "account_balance_gap" ("account_key");`);

    this.addSql(`create table "account_balance_check" ("account_balance_check_key" serial primary key, "created_at" timestamptz not null, "deleted_at" timestamptz null, "updated_at" timestamptz not null, "account_key" int not null, "counted_from" date not null, "includes_pending" boolean not null, "opening_balance" numeric(18, 4) not null, "tenant_key" int not null);`);
    this.addSql(`alter table "account_balance_check" add constraint "account_balance_check_account_key_unique" unique ("account_key");`);

    this.addSql(`alter table "account_balance_gap" add constraint "account_balance_gap_account_key_foreign" foreign key ("account_key") references "account" ("account_key") on delete cascade;`);
    this.addSql(`alter table "account_balance_gap" add constraint "account_balance_gap_tenant_key_foreign" foreign key ("tenant_key") references "tenant" ("tenant_key");`);

    this.addSql(`alter table "account_balance_check" add constraint "account_balance_check_account_key_foreign" foreign key ("account_key") references "account" ("account_key") on delete cascade;`);
    this.addSql(`alter table "account_balance_check" add constraint "account_balance_check_tenant_key_foreign" foreign key ("tenant_key") references "tenant" ("tenant_key");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "account_balance_gap" cascade;`);
    this.addSql(`drop table if exists "account_balance_check" cascade;`);
  }

}
