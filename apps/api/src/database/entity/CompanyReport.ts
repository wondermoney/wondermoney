import { Entity, Index, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';

import type { CompanyReports } from '@service/market-data/providers/types';
import type { MarketDataAnswer } from '@service/market-data/registry';

import { Base } from './BaseEntity';

/** Shared public chart data. Pending refreshes survive restarts, including a failed first lookup. */
@Entity()
export class CompanyReport extends Base {
  @Property({ columnType: 'jsonb', nullable: true })
  answer?: MarketDataAnswer<CompanyReports> | null;

  @Property({ columnType: 'uuid', nullable: true })
  claim?: null | string;

  @Property({ default: 0 })
  failures = 0;

  @Property({ columnType: 'timestamptz', nullable: true })
  fetchedAt?: Date | null;

  @Index()
  @Property({ columnType: 'timestamptz', nullable: true })
  nextAttemptAt?: Date | null;

  @PrimaryKey({ length: 20 })
  symbol!: string;
}
