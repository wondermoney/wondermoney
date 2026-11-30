import { Migration } from '@mikro-orm/migrations';

export class Migration20261130170424 extends Migration {

  override name = 'Migration20261130170424';

  override up(): void | Promise<void> {
    this.addSql(`alter table "appuser" add "signup_country" varchar(2) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "appuser" drop column "signup_country";`);
  }

}
