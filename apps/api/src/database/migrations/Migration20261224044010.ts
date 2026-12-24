import { Migration } from '@mikro-orm/migrations';

/**
 * A person's watchlist is theirs in one household, so a symbol is unique per person and household
 * instead of per person. The new constraint is weaker than the one it replaces: every existing row
 * satisfies it, and none is changed.
 *
 * Going down is possible only while nobody holds the same symbol in two households: adding the old
 * constraint back then fails and leaves the new one in place, since removing either row would lose
 * someone's list.
 */
export class Migration20261224044010 extends Migration {

  override name = 'Migration20261224044010';

  override up(): void | Promise<void> {
    this.addSql(`alter table "watchlist" drop constraint "watchlist_appuser_key_symbol_unique";`);
    this.addSql(`alter table "watchlist" add constraint "watchlist_appuser_key_tenant_key_symbol_unique" unique ("appuser_key", "tenant_key", "symbol");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "watchlist" drop constraint "watchlist_appuser_key_tenant_key_symbol_unique";`);
    this.addSql(`alter table "watchlist" add constraint "watchlist_appuser_key_symbol_unique" unique ("appuser_key", "symbol");`);
  }

}
