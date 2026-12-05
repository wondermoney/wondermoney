import type { EventArgs, Rel } from '@mikro-orm/core';
import { BeforeUpdate, Entity, Index, ManyToOne, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';

import { Base } from './BaseEntity';
import { Currency } from './Currency';
import { FinancialAssetCompany } from './FinancialAssetCompany';
import { FinancialAssetExchange } from './FinancialAssetExchange';
import { FinancialAssetType } from './FinancialAssetType';

@Entity()
@Index({
  expression: 'CREATE INDEX idx_financial_asset_symbol ON financial_asset (symbol)',
  name: 'idx_financial_asset_symbol',
})
export class FinancialAsset extends Base {
  @Property({ nullable: true })
  cik?: string;

  @ManyToOne({ cascade: [], entity: () => Currency, fieldName: 'currency_key', nullable: true })
  currencyKey?: Rel<Currency>;

  @Property({ nullable: true })
  cusip?: string;

  @Property({ columnType: 'numeric', nullable: true })
  environmentScore?: number;

  @Property({ columnType: 'numeric', nullable: true })
  esgScore?: number;

  @ManyToOne({
    cascade: [],
    entity: () => FinancialAssetCompany,
    fieldName: 'financial_asset_company_key',
    nullable: true,
  })
  financialAssetCompanyKey?: Rel<FinancialAssetCompany>;

  @ManyToOne({
    cascade: [],
    entity: () => FinancialAssetExchange,
    fieldName: 'financial_asset_exchange_key',
    nullable: true,
  })
  financialAssetExchangeKey?: Rel<FinancialAssetExchange>;

  @PrimaryKey()
  financialAssetKey!: number;

  @ManyToOne({ cascade: [], entity: () => FinancialAssetType, fieldName: 'financial_asset_type_key' })
  financialAssetTypeKey?: Rel<FinancialAssetType>;

  @Property({ columnType: 'numeric', nullable: true })
  governanceScore?: number;

  @Property()
  isActivelyTrading = true;

  @Property({ nullable: true })
  isin?: string;

  @Property({ nullable: true })
  logoUrl?: string;

  @Property()
  name?: string;

  @Property({ columnType: 'numeric', nullable: true })
  socialScore?: number;

  @Property({ unique: true })
  symbol!: string;

  /**
   * When a market-data provider last answered that it does not know `symbol` (delisted, renamed,
   * mistyped); null when the last answer had a quote. The asset is shared by every household, so
   * the mark is too. `AssetPriceService` stops asking for the symbol for a while after it and
   * keeps the last stored price; a user's trade in the asset or a new symbol clears it.
   */
  @Property({ columnType: 'timestamptz', nullable: true })
  symbolNotFoundAt?: Date | null;

  /** A new symbol is a new question for the provider: the old answer no longer applies. */
  @BeforeUpdate()
  forgetNotFoundForOldSymbol(args: EventArgs<FinancialAsset>): void {
    if (args.changeSet?.payload.symbol !== undefined) this.symbolNotFoundAt = null;
  }
}
