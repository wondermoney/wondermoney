import { Migration } from '@mikro-orm/migrations';

export class Migration20261227222131 extends Migration {

  override name = 'Migration20261227222131';

  override up(): void | Promise<void> {
    this.addSql(`alter table "account" add "card_history_attempts_left" smallint null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "account" drop column "card_history_attempts_left";`);
  }

}
