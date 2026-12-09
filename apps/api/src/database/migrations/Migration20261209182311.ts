import { Migration } from '@mikro-orm/migrations';

export class Migration20261209182311 extends Migration {

  override name = 'Migration20261209182311';

  override up(): void | Promise<void> {
    this.addSql(`alter table "certificado_aforro_rate_period" alter column "base_rate_bps" type numeric(12, 1) using ("base_rate_bps"::numeric(12, 1));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "certificado_aforro_rate_period" alter column "base_rate_bps" type int using ("base_rate_bps"::int);`);
  }

}
