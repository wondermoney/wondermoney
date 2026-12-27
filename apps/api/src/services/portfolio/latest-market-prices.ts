import type { EntityManager } from '@mikro-orm/postgresql';
import { sql } from 'kysely';

import { sqlQuery } from '@app/database/sql';

/** `numeric` comes back as a number (`connectDatabase` installs that parser). */
export interface PriceRow {
  date: Date | string;
  financial_asset_key: number;
  price: number;
  source?: null | string;
}

/**
 * One index lookup per requested asset. DISTINCT ON would read years of older
 * quotes before discarding them. The dashboard includes its cutoff instant,
 * while snapshots read the first day separately and carry in only earlier quotes.
 */
export async function latestMarketPrices(em: EntityManager, assetKeys: readonly number[], cutoff?: { before: Date } | { through: Date }): Promise<PriceRow[]> {
  const bound = !cutoff ? sql`` : 'before' in cutoff ? sql`and date < ${cutoff.before}` : sql`and date <= ${cutoff.through}`;
  const { rows } = await sql<PriceRow>`
    select held.financial_asset_key, latest.date, latest.price, latest.source
    from unnest(${assetKeys}::int[]) as held(financial_asset_key)
    cross join lateral (
      select date, price, source from financial_asset_price
      where financial_asset_key = held.financial_asset_key ${bound}
      order by date desc
      limit 1
    ) latest
    order by held.financial_asset_key`.execute(sqlQuery(em));
  return rows;
}
