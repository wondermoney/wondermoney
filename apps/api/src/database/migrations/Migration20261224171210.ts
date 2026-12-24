import { Migration } from '@mikro-orm/migrations';

export class Migration20261224171210 extends Migration {

  override name = 'Migration20261224171210';

  override up(): void | Promise<void> {
    this.addSql(`alter table "transaction" add "settlement_basis" text null;`);
    this.addSql(`alter table "transaction" add constraint "transaction_settlement_basis_check" check ("settlement_basis" in ('estimated', 'exact', 'stated'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "transaction" drop constraint "transaction_settlement_basis_check";`);
    this.addSql(`alter table "transaction" drop column "settlement_basis";`);
  }

}
