import { Migration } from '@mikro-orm/migrations';

export class Migration20261228154726 extends Migration {

  override name = 'Migration20261228154726';

  override up(): void | Promise<void> {
    this.addSql(`alter table "bank_sync_alert_delivery" drop constraint "bank_sync_alert_delivery_event_check";`);
    this.addSql(`alter table "bank_sync_alert_delivery" add constraint "bank_sync_alert_delivery_event_check" check ("event" in ('access_ended', 'consent_expiring_1d', 'consent_expiring_7d', 'consent_revoked', 'sync_failing'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "bank_sync_alert_delivery" drop constraint "bank_sync_alert_delivery_event_check";`);
    this.addSql(`alter table "bank_sync_alert_delivery" add constraint "bank_sync_alert_delivery_event_check" check ("event" in ('consent_expiring_1d', 'consent_expiring_7d', 'consent_revoked', 'sync_failing'));`);
  }

}
