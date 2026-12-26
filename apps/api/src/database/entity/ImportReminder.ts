import type { Rel } from '@mikro-orm/core';
import { Entity, Index, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { Account } from './Account';
import { Appuser } from './Appuser';
import { Base } from './BaseEntity';

/**
 * One account named in one import reminder (`services/email/import-reminder.service.ts`): what keeps
 * the reminders to one a month, and stops them after two that no import followed. `sent_email`
 * cannot: its rows go after 30 days and name no account. Only the person and the account's key are
 * kept, never its name. Rows are deleted, not soft-deleted: three months after the reminder
 * (`retention-purge.service.ts`), and with the person's or the financial account.
 */
@Entity({ tableName: 'import_reminder' })
@Index({ name: 'import_reminder_account_key_index', properties: ['accountKey'] })
@Index({ name: 'import_reminder_reminded_at_index', properties: ['remindedAt'] })
@Unique({ name: 'import_reminder_appuser_month_account_unique', properties: ['appuserKey', 'month', 'accountKey'] })
export class ImportReminder extends Base {
  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Account, fieldName: 'account_key' })
  accountKey!: Rel<Account>;

  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Appuser, fieldName: 'appuser_key' })
  appuserKey!: Rel<Appuser>;

  @PrimaryKey()
  importReminderKey!: number;

  /** The first day of the month the reminder asked for. */
  @Property({ columnType: 'date' })
  month!: string;

  @Property({ columnType: 'timestamptz' })
  remindedAt!: Date;
}
