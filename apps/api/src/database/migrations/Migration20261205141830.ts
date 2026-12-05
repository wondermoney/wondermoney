import { Migration } from '@mikro-orm/migrations';

/**
 * `financial_asset.symbol_not_found_at`: when a market-data provider last answered that it does
 * not know the asset's symbol. The price jobs back off from such a symbol for a while and keep its
 * last stored price. Nullable and empty, so existing rows are unchanged.
 */
export class Migration20261205141830 extends Migration {

  override name = 'Migration20261205141830';

  override up(): void | Promise<void> {
    this.addSql(`alter table "financial_asset" add "symbol_not_found_at" timestamptz null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "financial_asset" drop column "symbol_not_found_at";`);
  }

}
