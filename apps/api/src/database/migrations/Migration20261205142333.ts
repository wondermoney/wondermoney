import { Migration } from '@mikro-orm/migrations';

/**
 * Adds `background_operation.queue_attempt`, the latest pg-boss delivery of the operation's queue
 * job to reach it. A bank-sync job that outlives its expiry uses it to tell whether its retry has
 * already been and gone before handing the operation back to `queued`. Nullable, no backfill: an
 * operation claimed before this migration has none, and is treated as held by no later delivery.
 */
export class Migration20261205142333 extends Migration {

  override name = 'Migration20261205142333';

  override up(): void | Promise<void> {
    this.addSql(`alter table "background_operation" add "queue_attempt" int null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "background_operation" drop column "queue_attempt";`);
  }

}
