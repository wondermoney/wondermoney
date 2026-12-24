import type { EntityManager } from '@mikro-orm/core';

import type { TransactionDateRange } from '@service/transaction/transaction-date-range';

import { portfolioTradeDateRangeSql } from './portfolio-trade-date-range';

export interface SplitListScope {
  appuserKey: number;
  assetIds?: readonly number[];
  /** The days listed. */
  dates?: TransactionDateRange;
  /** The page's span within them: from `pageFrom` up to, not including, `pageBefore`. */
  pageBefore?: Date;
  pageFrom?: Date;
  portfolioId?: number;
  portfolioIds?: readonly number[];
  tenantKey?: number;
  tickers?: readonly string[];
}

export interface SyntheticSplitRow {
  denominator?: number;
  editable: false;
  financialAssetKey: { esgScore?: number; financialAssetKey: number; logoUrl?: string; name?: string; symbol?: string };
  id: string;
  itemType: 'STOCK_SPLIT';
  numerator?: number;
  portfolioKey: { name?: string; portfolioKey: number };
  splitRatio?: number;
  transactionDate: Date;
}

/**
 * Ownership at a split is historical, independent of the displayed trade types/date range.
 * Aggregate each split interval's net trades and minimum prefix balance, then replay once
 * per split in Postgres: only candidate splits (or a count) leave the database. Candidates
 * must have a prior buy in a live, visible portfolio; a page never hydrates global splits or
 * the household's trade history. Earlier splits still scale the position, and sales clamp at
 * zero as the holdings replay does, including legacy imports with an oversold position.
 */
export async function countTransactionSplits(em: EntityManager, scope: SplitListScope): Promise<number> {
  const rows = await querySplits<{ total: number | string }>(em, scope, true);
  return Number(rows[0]?.total ?? 0);
}

export async function listTransactionSplits(em: EntityManager, scope: SplitListScope): Promise<SyntheticSplitRow[]> {
  const rows = await querySplits<{
    asset_name?: string; date: Date; denominator?: null | number | string;
    esg_score?: null | number | string; financial_asset_key: number; financial_asset_stock_adjustment_key: number; logo_url?: string;
    numerator?: null | number | string; portfolio_key: number; portfolio_name?: string; split_ratio?: null | number | string; symbol?: string;
  }>(em, scope, false);
  return rows.map((row) => ({
    denominator: row.denominator == null ? undefined : Number(row.denominator), editable: false,
    financialAssetKey: { esgScore: row.esg_score == null ? undefined : Number(row.esg_score), financialAssetKey: row.financial_asset_key, logoUrl: row.logo_url, name: row.asset_name, symbol: row.symbol },
    id: `stock-split:${row.financial_asset_stock_adjustment_key}:${row.portfolio_key}:${row.financial_asset_key}`,
    itemType: 'STOCK_SPLIT', numerator: row.numerator == null ? undefined : Number(row.numerator),
    portfolioKey: { name: row.portfolio_name, portfolioKey: row.portfolio_key },
    splitRatio: row.split_ratio == null ? undefined : Number(row.split_ratio), transactionDate: new Date(row.date),
  }));
}

async function querySplits<T>(em: EntityManager, scope: SplitListScope, count: boolean): Promise<T[]> {
  const bindings: unknown[] = [];
  const tradeConditions = ['t.deleted_at is null', 'p.deleted_at is null', 't.financial_transaction_type_key in (1, 2)'];
  if (scope.tenantKey != null) {
    tradeConditions.push('t.tenant_key = ?', 'p.tenant_key = ?');
    bindings.push(scope.tenantKey, scope.tenantKey);
  } else {
    tradeConditions.push('p.portfolio_owner_appuser_key = ?');
    bindings.push(scope.appuserKey);
  }
  if (scope.portfolioId != null) {
    tradeConditions.push('p.portfolio_key = ?');
    bindings.push(scope.portfolioId);
    if (scope.portfolioIds?.length && !scope.portfolioIds.includes(scope.portfolioId)) tradeConditions.push('false');
  } else if (scope.portfolioIds?.length) {
    tradeConditions.push('p.portfolio_key in (?)');
    bindings.push(scope.portfolioIds);
  }
  if (scope.assetIds?.length) {
    tradeConditions.push('t.financial_asset_key in (?)');
    bindings.push(scope.assetIds);
  }
  const splitConditions = ["s.adjustment_type = 'SPLIT'", 's.deleted_at is null'];
  if (scope.tickers?.length) {
    splitConditions.push('a.symbol in (?)');
    bindings.push(scope.tickers);
  }
  const dates = scope.dates && portfolioTradeDateRangeSql('s.date', scope.dates);
  if (dates) {
    splitConditions.push(dates.sql);
    bindings.push(...dates.params);
  }
  if (scope.pageFrom) {
    splitConditions.push('s.date >= ?');
    bindings.push(scope.pageFrom);
  }
  if (scope.pageBefore) {
    splitConditions.push('s.date < ?');
    bindings.push(scope.pageBefore);
  }
  // UTC days match the holdings timeline: every split on a day precedes that day's trades.
  const day = (column: string) => `(${column} at time zone 'UTC')::date`;
  const sql = `with recursive
    scoped_trades as not materialized (
      select t.portfolio_key, t.financial_asset_key, t.financial_transaction_type_key, t.transaction_date, t.transaction_key, t.quantity from financial_transaction t
      join portfolio p on p.portfolio_key = t.portfolio_key
      where ${tradeConditions.join(' and ')}
    ), candidates as materialized (
      select s.*, a.symbol, a.name as asset_name, a.logo_url, a.esg_score
      from financial_asset_stock_adjustment s join financial_asset a on a.financial_asset_key = s.financial_asset_key
      where ${splitConditions.join(' and ')} and exists (
        select 1 from scoped_trades t where t.financial_asset_key = s.financial_asset_key
        and t.financial_transaction_type_key = 1 and ${day('t.transaction_date')} < ${day('s.date')}
      )
    ), relevant_trades as (
      select t.* from scoped_trades t where t.financial_asset_key in (select financial_asset_key from candidates)
      and ${day('t.transaction_date')} < (select max(${day('date')}) from candidates)
    ), positions as (
      select distinct portfolio_key, financial_asset_key from relevant_trades
    ), intervals as (
      select s.*, lag(${day('s.date')}) over (partition by s.financial_asset_key order by s.date, s.financial_asset_stock_adjustment_key) as from_day,
        case when s.numerator is not null and s.denominator is not null then
          case when s.numerator > 0 and s.denominator > 0 then s.numerator / s.denominator else 1 end
          when s.split_ratio > 0 then s.split_ratio else 1 end as ratio
      from financial_asset_stock_adjustment s
      where s.adjustment_type = 'SPLIT' and s.deleted_at is null
      and s.financial_asset_key in (select financial_asset_key from candidates)
      and ${day('s.date')} <= (select max(${day('date')}) from candidates)
    ), trade_steps as (
      select s.financial_asset_stock_adjustment_key, t.portfolio_key,
        case when t.financial_transaction_type_key = 1 then abs(t.quantity) else -abs(t.quantity) end as quantity,
        sum(case when t.financial_transaction_type_key = 1 then abs(t.quantity) else -abs(t.quantity) end)
          over (partition by s.financial_asset_stock_adjustment_key, t.portfolio_key order by t.transaction_date, t.transaction_key rows unbounded preceding) as running_quantity
      from intervals s join relevant_trades t on t.financial_asset_key = s.financial_asset_key
        and ${day('t.transaction_date')} < ${day('s.date')}
        and (s.from_day is null or ${day('t.transaction_date')} >= s.from_day)
    ), interval_totals as (
      select financial_asset_stock_adjustment_key, portfolio_key, sum(quantity) as net, least(0, min(running_quantity)) as minimum
      from trade_steps group by financial_asset_stock_adjustment_key, portfolio_key
    ), ordered as materialized (
      select s.*, p.portfolio_key, coalesce(t.net, 0) as net, coalesce(t.minimum, 0) as minimum,
        row_number() over (partition by p.portfolio_key, s.financial_asset_key order by s.date, s.financial_asset_stock_adjustment_key) as sequence
      from intervals s join positions p on p.financial_asset_key = s.financial_asset_key
      left join interval_totals t on t.financial_asset_stock_adjustment_key = s.financial_asset_stock_adjustment_key and t.portfolio_key = p.portfolio_key
    ), replay as (
      select e.*, (net - minimum)::numeric as before_quantity, ((net - minimum) * ratio)::numeric as after_quantity from ordered e where sequence = 1
      union all
      select e.*, r.after_quantity + e.net - least(0, r.after_quantity + e.minimum),
        (r.after_quantity + e.net - least(0, r.after_quantity + e.minimum)) * e.ratio
      from replay r join ordered e on e.portfolio_key = r.portfolio_key and e.financial_asset_key = r.financial_asset_key and e.sequence = r.sequence + 1
    ), visible_splits as (
      select c.*, r.portfolio_key from replay r join candidates c on c.financial_asset_stock_adjustment_key = r.financial_asset_stock_adjustment_key where r.before_quantity > 0
    )
    ${count ? 'select count(*)::integer as total from visible_splits' : `select v.*, p.name as portfolio_name from visible_splits v join portfolio p on p.portfolio_key = v.portfolio_key order by v.date desc, v.financial_asset_stock_adjustment_key, v.portfolio_key`}`;
  return await em.getConnection().execute(sql, bindings, 'all', em.getTransactionContext()) as T[];
}
