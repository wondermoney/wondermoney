import { Migration } from '@mikro-orm/migrations';

export class Migration20261225230451 extends Migration {

  override name = 'Migration20261225230451';

  override up(): void | Promise<void> {
    this.addSql(`alter table "appuser" add "first_data_email_from" timestamptz null default now();`);
    this.addSql(`create index "portfolio_portfolio_owner_appuser_key_index" on "portfolio" ("portfolio_owner_appuser_key");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop index "portfolio_portfolio_owner_appuser_key_index";`);
    this.addSql(`alter table "appuser" drop column "first_data_email_from";`);
  }

}
