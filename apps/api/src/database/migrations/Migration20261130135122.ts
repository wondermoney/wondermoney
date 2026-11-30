import { Migration } from '@mikro-orm/migrations';

/**
 * The kinds of device each account has signed in from (`SignInDevice`), so a sign-in from one it
 * has not used recently sends a security email, and when the account's devices were first recorded
 * (`appuser.sign_in_devices_baselined_at`). Coarse labels only, never an address; a device is
 * purged 30 days after it was last seen.
 */
export class Migration20261130135122 extends Migration {

  override name = 'Migration20261130135122';

  override up(): void | Promise<void> {
    this.addSql(`create table "sign_in_device" ("sign_in_device_key" serial primary key, "created_at" timestamptz not null, "deleted_at" timestamptz null, "updated_at" timestamptz not null, "appuser_key" int not null, "device" varchar(64) not null, "last_seen_at" timestamptz not null);`);
    this.addSql(`create index "sign_in_device_last_seen_at_index" on "sign_in_device" ("last_seen_at");`);
    this.addSql(`alter table "sign_in_device" add constraint "sign_in_device_appuser_key_device_unique" unique ("appuser_key", "device");`);

    this.addSql(`alter table "appuser" add "sign_in_devices_baselined_at" timestamptz null;`);

    this.addSql(`alter table "sign_in_device" add constraint "sign_in_device_appuser_key_foreign" foreign key ("appuser_key") references "appuser" ("appuser_key") on delete cascade;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "sign_in_device" cascade;`);

    this.addSql(`alter table "appuser" drop column "sign_in_devices_baselined_at";`);
  }

}
