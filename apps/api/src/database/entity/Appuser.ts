import { Collection, EntityRepositoryType } from '@mikro-orm/core';
import type { Rel } from '@mikro-orm/core';
import { Entity, Enum, Index, ManyToMany, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { AppuserRepository } from '../repositories/AppuserRepository';

import { AppuserOnboarding } from './AppuserOnboarding';
import { Base } from './BaseEntity';
import { Currency } from './Currency';
import { Onboarding } from './Onboarding';

export enum AppuserAccountType {
  ADMIN = 'admin',
  DEMO = 'demo',
  REGULAR = 'regular',
}

/**
 * An account's language: the language of its emails and of every other text the server writes for
 * it (notifications, the calendar feed, the assistant's default). A text without copy in the
 * account's language falls back to English (`@utils/account-language`).
 */
export enum SupportedLanguages {
  DE = 'DE',
  EN = 'EN',
  ES = 'ES',
  FR = 'FR',
  IT = 'IT',
  PT = 'PT',
}
/**
 * A person's account. Responses never pass this row through whole: routes read the fields they
 * answer. Its identity, contact and settings fields are also `hidden`, so they stay out of any
 * serialized entity that refers to it.
 */
@Entity({ repository: () => AppuserRepository })
export class Appuser extends Base {
  @Enum(() => AppuserAccountType)
  accountType: AppuserAccountType = AppuserAccountType.REGULAR;

  /**
   * When the person turned analytics off (Settings → Privacy): from then on the API records and
   * delivers no service event of theirs (`services/analytics/service-events.service.ts`), and the
   * web and mobile apps send no usage events while they are signed in. Null while they have not.
   */
  @Property({ columnType: 'timestamptz', nullable: true })
  analyticsObjectedAt?: Date | null;

  @PrimaryKey()
  @Unique({ name: 'appuser_appuserkey_uindex' })
  appuserKey!: number;

  /**
   * When the person turned crash reports off (Settings → Privacy): the web and mobile apps then
   * send no Sentry report while they are signed in, and remember it on the device after they sign
   * out. Null while they have not. The server's own error reports are not affected.
   */
  @Property({ columnType: 'timestamptz', nullable: true })
  crashReportsObjectedAt?: Date | null;

  @ManyToOne({ cascade: [], entity: () => Currency, fieldName: 'currency_key', nullable: false })
  currencyKey!: Rel<Currency>;

  @Index()
  @Property({ hidden: true, length: 255 })
  @Unique({ name: 'appuser_emailaddress_uindex' })
  emailAddress!: string;

  @Property({ columnType: 'timestamptz', nullable: true })
  emailAuthenticated?: Date;

  [EntityRepositoryType]: AppuserRepository;

  @Property({ hidden: true })
  externalUserId!: string;

  /**
   * The first-data email's one chance (`services/email/first-data-email.service.ts`): only data
   * that arrived from then on may be announced. The database sets it when the row is created, and
   * set it on the accounts there were when the column was added, so data from before the email
   * existed never sends it. Null once the email was sent or its moment passed, for good: the
   * `sent_email` row alone would allow a second one once the retention purge deletes it.
   */
  @Property({ columnType: 'timestamptz', defaultRaw: 'now()', hidden: true, nullable: true })
  firstDataEmailFrom?: Date | null;

  @Property({ length: 255, nullable: true })
  firstName?: string;

  /** Keeps the first-plan tip to one ever after sent_email retention or a change of household. */
  @Property({ default: false, hidden: true })
  goalFirstPlanClaimed = false;

  /** Taken before dispatch. The delivery log expires, this one-time guard does not. */
  @Property({ default: false, hidden: true })
  importRecoveryClaimed = false;

  @Property({ columnType: 'timestamptz', nullable: true })
  isObfuscated?: Date;

  @Enum()
  language: SupportedLanguages = SupportedLanguages.EN;

  /**
   * When the person was sent a "this is the last email" message — either the automated last
   * activation reminder (`services/email/last-activation-nudge.service.ts`) or a manual email
   * carrying that promise. Kept on the account so the 30-day `sent_email` retention purge never
   * forgets the promise and neither automated activation reminders nor manual emails reach them again.
   */
  @Property({ columnType: 'timestamptz', hidden: true, nullable: true })
  lastActivationEmailAt?: Date | null;

  @Property({ length: 255, nullable: true })
  lastName?: string;

  /**
   * The last day (UTC) the person used the web app, the mobile app or the API, written at most once
   * a day (`services/user/last-used.ts`). Null when none is known: never recorded, or longer ago than
   * the quiet email looks back, when the retention purge clears it, or tips to get started or every
   * optional email is off, when no day is kept. Null never means quiet.
   */
  @Property({ columnType: 'date', hidden: true, nullable: true })
  lastUsedOn?: null | string;

  @Property({ columnType: 'timestamptz', nullable: true })
  marketingOptIn?: Date;

  @Property({ columnType: 'timestamptz', nullable: true })
  marketingOptOut?: Date;

  @Property({ columnType: 'timestamptz', nullable: true })
  mobileAuthenticated?: Date;

  @Property({ hidden: true, length: 20, nullable: true })
  mobileNumber?: string;

  @Property({ hidden: true, length: 10, nullable: true })
  mobileNumberPrefix?: string;

  @ManyToMany({
    entity: () => Onboarding,
    inverseJoinColumn: 'onboarding_key',
    joinColumn: 'appuser_key',
    pivotEntity: () => AppuserOnboarding,
  })
  onboarding = new Collection<Onboarding>(this);

  @Index()
  @Property({ columnType: 'timestamptz', nullable: true })
  onboardingCompletedAt?: Date;

  @Property({ columnType: 'int', nullable: true })
  onboardingCompletedVersion?: number;

  /**
   * The country the account was created from: an ISO 3166-1 alpha-2 code read offline from the
   * sign-up's address (`services/analytics/signup-country.ts`), recorded only while analytics
   * delivery is on and sent to PostHog as the person's `country` on their service events. The
   * address itself is never kept here. Null without the country database, or for an account
   * created before it, and cleared for good when the person objects to analytics or deletes
   * the account.
   */
  @Property({ hidden: true, length: 2, nullable: true })
  signupCountry?: null | string;

  /**
   * Per-user preferences (`{ aiHidden, previewFeatures, dashboardLayout }` today). A JSON document
   * rather than a column per setting, so a new preference does not need a
   * migration. `@validators/preferences` validates it on every read and write and
   * drops unknown keys.
   */
  @Property({ columnType: 'jsonb', default: '{}', hidden: true, type: 'json' })
  preferences: Record<string, unknown> = {};

  /**
   * When the quiet email (`services/email/quiet-email.service.ts`) last went, which keeps it to one
   * in six months: its `sent_email` row is gone after 30 days. The retention purge clears it once
   * the six months are over.
   */
  @Property({ columnType: 'timestamptz', hidden: true, nullable: true })
  quietEmailAt?: Date | null;

  @Property()
  recordActive = true;

  /**
   * When the account's sign-in devices (`SignInDevice`) were first recorded: from then on a sign-in
   * from a device it has no record of is emailed about, even after the retention purge has removed
   * every device of an account left unused (`services/auth/sign-in-device.service.ts`). Null until
   * its first sign-in after the security emails were released.
   */
  @Property({ columnType: 'timestamptz', nullable: true })
  signInDevicesBaselinedAt?: Date | null;
}
