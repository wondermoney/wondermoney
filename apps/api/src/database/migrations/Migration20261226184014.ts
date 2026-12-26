import { Migration } from '@mikro-orm/migrations';

export class Migration20261226184014 extends Migration {

  override name = 'Migration20261226184014';

  override up(): void | Promise<void> {
    this.addSql(`create table "company_report" ("symbol" varchar(20) not null, "created_at" timestamptz not null, "deleted_at" timestamptz null, "updated_at" timestamptz not null, "answer" jsonb null, "claim" uuid null, "failures" int not null default 0, "fetched_at" timestamptz null, "next_attempt_at" timestamptz null, primary key ("symbol"));`);
    this.addSql(`create index "company_report_next_attempt_at_index" on "company_report" ("next_attempt_at");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "company_report" cascade;`);
  }

}
