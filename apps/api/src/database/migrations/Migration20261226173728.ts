import { Migration } from '@mikro-orm/migrations';

export class Migration20261226173728 extends Migration {

  override name = 'Migration20261226173728';

  override up(): void | Promise<void> {
    this.addSql(`create table "pending_login_deletion" ("login_id" text not null, "requested_at" timestamptz not null, primary key ("login_id"));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "pending_login_deletion" cascade;`);
  }

}
