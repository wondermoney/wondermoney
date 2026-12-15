import { Migration } from '@mikro-orm/migrations';

export class Migration20261215133924 extends Migration {

  override name = 'Migration20261215133924';

  override up(): void | Promise<void> {
    this.addSql(`create table "existing_account_offer" ("existing_account_offer_key" serial primary key, "created_at" timestamptz not null, "deleted_at" timestamptz null, "updated_at" timestamptz not null, "account_id" varchar(255) not null, "account_key" int not null, "appuser_key" int not null, "enable_banking_connection_key" int not null, "session_account" jsonb not null, "tenant_key" int not null);`);
    this.addSql(`alter table "existing_account_offer" add constraint "existing_account_offer_connection_account_id_uindex" unique ("enable_banking_connection_key", "account_id");`);

    this.addSql(`alter table "existing_account_offer" add constraint "existing_account_offer_account_key_foreign" foreign key ("account_key") references "account" ("account_key") on delete cascade;`);
    this.addSql(`alter table "existing_account_offer" add constraint "existing_account_offer_appuser_key_foreign" foreign key ("appuser_key") references "appuser" ("appuser_key") on delete cascade;`);
    this.addSql(`alter table "existing_account_offer" add constraint "existing_account_offer_enable_banking_connection_key_foreign" foreign key ("enable_banking_connection_key") references "enable_banking_connection" ("enable_banking_connection_key") on delete cascade;`);
    this.addSql(`alter table "existing_account_offer" add constraint "existing_account_offer_tenant_key_foreign" foreign key ("tenant_key") references "tenant" ("tenant_key");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "existing_account_offer" cascade;`);
  }

}
