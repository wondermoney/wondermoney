import type { Rel } from '@mikro-orm/core';
import { Entity, Index, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { Appuser } from './Appuser';
import { Tenant } from './Tenant';

/**
 * A request sent with a key (`Idempotency-Key`), so that sending it again adds nothing and gets the
 * first answer (`services/request-key/request-key.service.ts`). A row without an answer is a claim:
 * its request is still working, or its process died and `claimedUntil` lets another take over. The
 * answer is saved in the transaction that saves the change, so neither exists without the other.
 *
 * Rows are deleted, not soft-deleted: at once when their request is refused, otherwise by the daily
 * retention purge once `expiresAt` has passed, and with the person's account or the household.
 */
@Entity({ tableName: 'keyed_request' })
@Index({ name: 'keyed_request_expires_at_index', properties: ['expiresAt'] })
@Index({ name: 'keyed_request_tenant_key_index', properties: ['tenantKey'] })
@Unique({ name: 'keyed_request_appuser_tenant_key_hash_unique', properties: ['appuserKey', 'tenantKey', 'keyHash'] })
export class KeyedRequest {
  /** The answer's JSON as it was sent, or null for an answer that is only a status. */
  @Property({ columnType: 'text', nullable: true })
  answerBody?: null | string;

  @Property({ columnType: 'smallint', nullable: true })
  answerStatus?: null | number;

  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Appuser, fieldName: 'appuser_key' })
  appuserKey!: Rel<Appuser>;

  /** Which attempt holds the key. An attempt that lost it can no longer save its change. */
  @Property({ columnType: 'uuid' })
  claim!: string;

  @Property({ columnType: 'timestamptz' })
  claimedUntil!: Date;

  @Property({ columnType: 'timestamptz', onCreate: () => new Date() })
  createdAt = new Date();

  @Property({ columnType: 'timestamptz' })
  expiresAt!: Date;

  /** SHA-256 hex of the route and the body the answer belongs to; null until there is an answer. */
  @Property({ length: 64, nullable: true })
  fingerprint?: null | string;

  @PrimaryKey()
  keyedRequestKey!: number;

  /** SHA-256 hex of the key. The key itself is never stored. */
  @Property({ length: 64 })
  keyHash!: string;

  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Tenant, fieldName: 'tenant_key' })
  tenantKey!: Rel<Tenant>;
}
