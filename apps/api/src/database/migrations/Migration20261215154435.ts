import { Migration } from '@mikro-orm/migrations';

export class Migration20261215154435 extends Migration {

  override name = 'Migration20261215154435';

  override up(): void | Promise<void> {
    this.addSql(`create table "existing_account_offer" ("existing_account_offer_key" serial primary key, "created_at" timestamptz not null, "deleted_at" timestamptz null, "updated_at" timestamptz not null, "account_id" varchar(255) not null, "account_key" int not null, "appuser_key" int not null, "enable_banking_connection_key" int not null, "session_account" jsonb not null, "tenant_key" int not null);`);
    this.addSql(`create index "existing_account_offer_account_key_idx" on "existing_account_offer" ("account_key");`);
    this.addSql(`create index "existing_account_offer_appuser_key_idx" on "existing_account_offer" ("appuser_key");`);
    this.addSql(`alter table "existing_account_offer" add constraint "existing_account_offer_connection_account_id_uindex" unique ("enable_banking_connection_key", "account_id");`);

    this.addSql(`create table "account_standby_connection" ("account_standby_connection_key" serial primary key, "created_at" timestamptz not null, "deleted_at" timestamptz null, "updated_at" timestamptz not null, "account_id" varchar(255) not null, "account_key" int not null, "appuser_key" int not null, "enable_banking_connection_key" int not null, "tenant_key" int not null);`);
    this.addSql(`create index "account_standby_connection_account_key_idx" on "account_standby_connection" ("account_key");`);
    this.addSql(`create index "account_standby_connection_appuser_key_idx" on "account_standby_connection" ("appuser_key");`);
    this.addSql(`alter table "account_standby_connection" add constraint "account_standby_connection_connection_account_id_uindex" unique ("enable_banking_connection_key", "account_id");`);

    this.addSql(`alter table "existing_account_offer" add constraint "existing_account_offer_account_key_foreign" foreign key ("account_key") references "account" ("account_key") on delete cascade;`);
    this.addSql(`alter table "existing_account_offer" add constraint "existing_account_offer_appuser_key_foreign" foreign key ("appuser_key") references "appuser" ("appuser_key") on delete cascade;`);
    this.addSql(`alter table "existing_account_offer" add constraint "existing_account_offer_enable_banking_connection_key_foreign" foreign key ("enable_banking_connection_key") references "enable_banking_connection" ("enable_banking_connection_key") on delete cascade;`);
    this.addSql(`alter table "existing_account_offer" add constraint "existing_account_offer_tenant_key_foreign" foreign key ("tenant_key") references "tenant" ("tenant_key");`);

    this.addSql(`alter table "account_standby_connection" add constraint "account_standby_connection_account_key_foreign" foreign key ("account_key") references "account" ("account_key") on delete cascade;`);
    this.addSql(`alter table "account_standby_connection" add constraint "account_standby_connection_appuser_key_foreign" foreign key ("appuser_key") references "appuser" ("appuser_key") on delete cascade;`);
    this.addSql(`alter table "account_standby_connection" add constraint "account_standby_connection_enable_banking_connec_af174_foreign" foreign key ("enable_banking_connection_key") references "enable_banking_connection" ("enable_banking_connection_key") on delete cascade;`);
    this.addSql(`alter table "account_standby_connection" add constraint "account_standby_connection_tenant_key_foreign" foreign key ("tenant_key") references "tenant" ("tenant_key");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "existing_account_offer" cascade;`);
    this.addSql(`drop table if exists "account_standby_connection" cascade;`);
  }

}
