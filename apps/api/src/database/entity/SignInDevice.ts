import type { Rel } from '@mikro-orm/core';
import { Entity, Index, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { Appuser } from './Appuser';
import { Base } from './BaseEntity';

/**
 * A kind of device an account has signed in from, so a sign-in from one it has not used
 * recently can be told apart and emailed about (`services/auth/sign-in-device.service.ts`).
 *
 * `device` is as coarse as the user agent allows and holds no version, model or address: the
 * browser family and operating system (`browser:firefox:windows`), the mobile app and its system
 * (`app:ios`), or `unknown`. `createdAt` is the first sign-in from it, `lastSeenAt` the latest
 * sign-in or session refresh. The daily retention purge deletes a device 30 days after it was last
 * seen, so one that comes back after that counts as new again. Rows are deleted, not soft-deleted.
 */
@Entity({ tableName: 'sign_in_device' })
@Index({ name: 'sign_in_device_last_seen_at_index', properties: ['lastSeenAt'] })
@Unique({ name: 'sign_in_device_appuser_key_device_unique', properties: ['appuserKey', 'device'] })
export class SignInDevice extends Base {
  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Appuser, fieldName: 'appuser_key' })
  appuserKey!: Rel<Appuser>;

  @Property({ length: 64 })
  device!: string;

  @Property({ columnType: 'timestamptz' })
  lastSeenAt: Date = new Date();

  @PrimaryKey()
  signInDeviceKey!: number;
}
