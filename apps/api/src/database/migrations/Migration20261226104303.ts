import { Migration } from '@mikro-orm/migrations';

export class Migration20261226104303 extends Migration {

  override name = 'Migration20261226104303';

  override up(): void | Promise<void> {
    this.addSql(`create table "import_reminder" ("import_reminder_key" serial primary key, "created_at" timestamptz not null, "deleted_at" timestamptz null, "updated_at" timestamptz not null, "account_key" int not null, "appuser_key" int not null, "month" date not null, "reminded_at" timestamptz not null);`);
    this.addSql(`create index "import_reminder_reminded_at_index" on "import_reminder" ("reminded_at");`);
    this.addSql(`create index "import_reminder_account_key_index" on "import_reminder" ("account_key");`);
    this.addSql(`alter table "import_reminder" add constraint "import_reminder_appuser_month_account_unique" unique ("appuser_key", "month", "account_key");`);

    this.addSql(`alter table "email_notification_preference" add "import_reminders_enabled" boolean not null default true;`);

    this.addSql(`alter table "transaction_import_session" add "reached_accounts" jsonb null;`);

    this.addSql(`alter table "import_reminder" add constraint "import_reminder_account_key_foreign" foreign key ("account_key") references "account" ("account_key") on delete cascade;`);
    this.addSql(`alter table "import_reminder" add constraint "import_reminder_appuser_key_foreign" foreign key ("appuser_key") references "appuser" ("appuser_key") on delete cascade;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "import_reminder" cascade;`);

    this.addSql(`alter table "email_notification_preference" drop column "import_reminders_enabled";`);

    this.addSql(`alter table "transaction_import_session" drop column "reached_accounts";`);
  }

}
