import { Migration } from '@mikro-orm/migrations';

export class Migration20261227192943 extends Migration {

  override name = 'Migration20261227192943';

  override up(): void | Promise<void> {
    this.addSql(`create table "transaction_match_dismissal" ("transaction_match_dismissal_key" serial primary key, "created_at" timestamptz not null, "deleted_at" timestamptz null, "updated_at" timestamptz not null, "bank_transaction_key" int not null, "dismissed_by_appuser_key" int null, "entered_transaction_key" int not null, "tenant_key" int not null);`);
    this.addSql(`create index "transaction_match_dismissal_tenant_key_index" on "transaction_match_dismissal" ("tenant_key");`);
    this.addSql(`create index "transaction_match_dismissal_bank_transaction_key_index" on "transaction_match_dismissal" ("bank_transaction_key");`);
    this.addSql(`alter table "transaction_match_dismissal" add constraint "transaction_match_dismissal_pair_unique" unique ("entered_transaction_key", "bank_transaction_key");`);

    this.addSql(`CREATE INDEX transaction_entered_by_hand_index ON "transaction" (tenant_key, account_key, transaction_date) WHERE deleted_at IS NULL AND enable_banking_transaction_id IS NULL AND nordigen_internal_transaction_id IS NULL AND external_transaction_id IS NULL AND description_dirty IS NULL;`);

    this.addSql(`alter table "transaction_match_dismissal" add constraint "transaction_match_dismissal_bank_transaction_key_foreign" foreign key ("bank_transaction_key") references "transaction" ("transaction_key") on delete cascade;`);
    this.addSql(`alter table "transaction_match_dismissal" add constraint "transaction_match_dismissal_dismissed_by_appuser_key_foreign" foreign key ("dismissed_by_appuser_key") references "appuser" ("appuser_key") on delete set null;`);
    this.addSql(`alter table "transaction_match_dismissal" add constraint "transaction_match_dismissal_entered_transaction_key_foreign" foreign key ("entered_transaction_key") references "transaction" ("transaction_key") on delete cascade;`);
    this.addSql(`alter table "transaction_match_dismissal" add constraint "transaction_match_dismissal_tenant_key_foreign" foreign key ("tenant_key") references "tenant" ("tenant_key");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "transaction_match_dismissal" cascade;`);

    this.addSql(`drop index "transaction_entered_by_hand_index";`);
  }

}
