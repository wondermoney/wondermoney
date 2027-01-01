import { Migration } from '@mikro-orm/migrations';

export class Migration20270101013417 extends Migration {

  override name = 'Migration20270101013417';

  override up(): void | Promise<void> {
    this.addSql(`create table "keyed_request" ("keyed_request_key" serial primary key, "answer_body" text null, "answer_status" smallint null, "appuser_key" int not null, "claim" uuid not null, "claimed_until" timestamptz not null, "created_at" timestamptz not null, "expires_at" timestamptz not null, "fingerprint" varchar(64) null, "key_hash" varchar(64) not null, "tenant_key" int not null);`);
    this.addSql(`create index "keyed_request_tenant_key_index" on "keyed_request" ("tenant_key");`);
    this.addSql(`create index "keyed_request_expires_at_index" on "keyed_request" ("expires_at");`);
    this.addSql(`alter table "keyed_request" add constraint "keyed_request_appuser_tenant_key_hash_unique" unique ("appuser_key", "tenant_key", "key_hash");`);

    this.addSql(`alter table "keyed_request" add constraint "keyed_request_appuser_key_foreign" foreign key ("appuser_key") references "appuser" ("appuser_key") on delete cascade;`);
    this.addSql(`alter table "keyed_request" add constraint "keyed_request_tenant_key_foreign" foreign key ("tenant_key") references "tenant" ("tenant_key") on delete cascade;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "keyed_request" cascade;`);
  }

}
