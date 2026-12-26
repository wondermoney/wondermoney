import type { Rel } from '@mikro-orm/core';
import { Entity, Index, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { Base } from './BaseEntity';
import { Currency } from './Currency';
import { Portfolio } from './Portfolio';

@Entity({ tableName: 'portfolio_snapshot' })
@Index({ properties: ['portfolioKey', 'snapshotDate'] })
@Unique({ properties: ['portfolioKey', 'snapshotDate'] })
export class PortfolioSnapshot extends Base {
  @Property({ columnType: 'numeric(18, 4)', nullable: true })
  appuserCurrencyCostBasis?: number;

  @ManyToOne({ cascade: [], entity: () => Currency, fieldName: 'appuser_currency_key', nullable: true })
  appuserCurrencyKey?: Rel<Currency>;

  @Property({ columnType: 'numeric(18, 4)', nullable: true })
  appuserCurrencyTotalValue?: number;

  @Property({ columnType: 'numeric(18, 4)', nullable: true })
  costBasis?: number;

  @ManyToOne({ cascade: [], entity: () => Currency, fieldName: 'currency_key' })
  currencyKey!: Currency;

  /**
   * Whether the stored amounts leave out something held that day, for want of a price or of an exchange
   * rate into the owner's currency. Null says nothing: the row is older than the mark, or has no value.
   */
  @Property({ columnType: 'boolean', nullable: true })
  isPartlyPriced?: boolean | null;

  @ManyToOne({ cascade: [], entity: () => Portfolio, fieldName: 'portfolio_key' })
  portfolioKey!: Portfolio;

  @PrimaryKey()
  portfolioSnapshotKey!: number;

  @Property({ columnType: 'date' })
  snapshotDate!: Date;

  @Property({ columnType: 'numeric(18, 4)', nullable: true })
  totalValue?: number;
}
