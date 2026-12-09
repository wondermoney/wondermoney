import type { Rel } from '@mikro-orm/core';
import { Entity, Enum, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { Base } from './BaseEntity';
import { FinancialAsset } from './FinancialAsset';

/**
 * Provenance of a rate-period row: read from IGCP's monthly announcement
 * (`IGCP_PDF_SCRAPE`, a name kept from when the series' PDF tables were read too),
 * derived without a series-specific cross-check, or hand-entered when the scrape
 * is unavailable/wrong.
 */
export enum CertificadoAforroRateSource {
  /**
   * Série C only, on rows written before the sync stopped writing Série C (it now
   * leaves C unprovisioned). Every C/D/E rate was arithmetic on Série F's published
   * figure; D and E had published tables that cross-checked the result, and C had
   * none — nothing IGCP publishes names Série C at all. So C rode D's gate, and the
   * claim that C uses the C/D/E formula rested on the shared-formula inference alone.
   *
   * Labelling it keeps that limitation attached to the data. Stamping these rows
   * IGCP_PDF_SCRAPE would assert a C-specific scrape that never happened and make the
   * one unconfirmed series indistinguishable from the two that are confirmed.
   */
  IGCP_DERIVED_NO_SERIES_CROSSCHECK = 'IGCP_DERIVED_NO_SERIES_CROSSCHECK',
  IGCP_PDF_SCRAPE = 'IGCP_PDF_SCRAPE',
  MANUAL_OVERRIDE = 'MANUAL_OVERRIDE',
}

/**
 * Monthly base-rate history for a Certificado de Aforro series. One row per
 * (financialAssetKey, effectiveMonth) — the calculation engine reads these to
 * compound the base rate over a subscription's holding period.
 */
@Entity({ tableName: 'certificado_aforro_rate_period' })
@Unique({ name: 'certificado_aforro_rate_period_unique', properties: ['financialAssetKey', 'effectiveMonth'] })
export class CertificadoAforroRatePeriod extends Base {
  @Property({ columnType: 'numeric(12, 1)', fieldName: 'base_rate_bps' })
  baseRateBps!: number;

  @PrimaryKey()
  certificadoAforroRatePeriodKey!: number;

  @Property({ columnType: 'date', fieldName: 'effective_month' })
  effectiveMonth!: Date;

  @ManyToOne({ cascade: [], entity: () => FinancialAsset, fieldName: 'financial_asset_key', updateRule: 'cascade' })
  financialAssetKey!: Rel<FinancialAsset>;

  @Enum(() => CertificadoAforroRateSource)
  source: CertificadoAforroRateSource = CertificadoAforroRateSource.IGCP_PDF_SCRAPE;
}
