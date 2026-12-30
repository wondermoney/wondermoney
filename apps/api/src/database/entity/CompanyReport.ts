import { Entity, Formula, Index, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';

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

  /** Written and compared by the database's clock only. It keeps microseconds, so a row queued in this
   * very millisecond is later than a JavaScript "now", and a server's own clock can be off. */
  @Index()
  @Property({ columnType: 'timestamptz', nullable: true })
  nextAttemptAt?: Date | null;

  /** The next attempt is still to come. */
  @Formula((columns) => `coalesce(${columns.nextAttemptAt} > now(), false)`, { type: 'boolean' })
  readonly nextAttemptPending!: boolean;

  @PrimaryKey({ length: 20 })
  symbol!: string;
}
