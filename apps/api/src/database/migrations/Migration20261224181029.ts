import { Migration } from '@mikro-orm/migrations';

export class Migration20261224181029 extends Migration {

  override name = 'Migration20261224181029';

  override up(): void | Promise<void> {
    this.addSql(`alter table "loan_repayment_link" add "review_unchecked_since" timestamptz null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "loan_repayment_link" drop column "review_unchecked_since";`);
  }

}
