import type { Rel } from '@mikro-orm/core';
import { Entity, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { AppuserTenant } from './AppuserTenant';

/** One decision per membership and Lisbon week. Amounts are always recomputed. */
@Entity({ tableName: 'weekly_spending_review' })
@Unique({ properties: ['membership', 'weekStart'] })
export class WeeklySpendingReview {
  @Property({ columnType: 'timestamptz', nullable: true })
  finishedAt?: Date | null;

  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => AppuserTenant, fieldName: 'appuser_tenant_key' })
  membership!: Rel<AppuserTenant>;

  @PrimaryKey({ length: 64 })
  ref!: string;

  @Property({ columnType: 'timestamptz', nullable: true })
  reopenedAt?: Date | null;

  @Property()
  revision!: number;

  @Property({ length: 64, nullable: true })
  scope?: null | string;

  @Property({ columnType: 'timestamptz', nullable: true })
  skippedAt?: Date | null;

  @Property({ length: 10 })
  weekStart!: string;
}
