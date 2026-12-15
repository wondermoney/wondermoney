import { Migration } from '@mikro-orm/migrations';

export class Migration20261215191425 extends Migration {

  override name = 'Migration20261215191425';

  override up(): void | Promise<void> {
    this.addSql(`create table "reconnect_card_question" ("reconnect_card_question_key" serial primary key, "created_at" timestamptz not null, "deleted_at" timestamptz null, "updated_at" timestamptz not null, "account_id" varchar(255) not null, "appuser_key" int not null, "enable_banking_connection_key" int not null, "look_alikes" jsonb not null, "session_account" jsonb not null, "tenant_key" int not null);`);
    this.addSql(`create index "reconnect_card_question_appuser_key_idx" on "reconnect_card_question" ("appuser_key");`);
    this.addSql(`alter table "reconnect_card_question" add constraint "reconnect_card_question_connection_account_id_uindex" unique ("enable_banking_connection_key", "account_id");`);

    this.addSql(`alter table "reconnect_card_question" add constraint "reconnect_card_question_appuser_key_foreign" foreign key ("appuser_key") references "appuser" ("appuser_key") on delete cascade;`);
    this.addSql(`alter table "reconnect_card_question" add constraint "reconnect_card_question_enable_banking_connection_key_foreign" foreign key ("enable_banking_connection_key") references "enable_banking_connection" ("enable_banking_connection_key") on delete cascade;`);
    this.addSql(`alter table "reconnect_card_question" add constraint "reconnect_card_question_tenant_key_foreign" foreign key ("tenant_key") references "tenant" ("tenant_key");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "reconnect_card_question" cascade;`);
  }

}
