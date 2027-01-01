import { randomUUID } from 'node:crypto';

import { format } from 'date-fns';
import type { Request, Response } from 'express';
import { pick } from 'lodash-es';

import { PortfolioCostBasisMethod } from '@app/constants/portfolio-cost-basis';
import { zParse } from '@app/validators/parser';
import {
  createPortfolioImportSessionRequestSchema,
  createPortfolioRequestSchema,
  createPortfolioTransactionRequestSchema,
  dashboardOptionsFrom,
  deletePortfolioRequestSchema,
  deletePortfolioTransactionRequestSchema,
  getAggregateAllocationRequestSchema,
  getAggregateDashboardRequestSchema,
  getAggregateHoldingsRequestSchema,
  getAggregatePerformanceRequestSchema,
  getAggregatePortfolioReadRequestSchema,
  getAggregateTopMoversRequestSchema,
  getAssetPriceHistoryRequestSchema,
  getAssetPriceOverrideRequestSchema,
  getCertificateRedemptionEstimateRequestSchema,
  getHoldingMarketDataRequestSchema,
  getHoldingTotalsRequestSchema,
  getPortfolioAllocationRequestSchema,
  getPortfolioDashboardRequestSchema,
  getPortfolioHistoryStatusRequestSchema,
  getPortfolioHoldingLotsRequestSchema,
  getPortfolioHoldingsRequestSchema,
  getPortfolioPerformanceRequestSchema,
  getPortfolioRequestSchema,
  getPortfoliosMetricsRequestSchema,
  getPortfoliosTransactionRequestSchema,
  getPortfolioTopMoversRequestSchema,
  getPortfolioTransactionRequestSchema,
  getRealizedGainsRequestSchema,
  putAssetPriceOverrideRequestSchema,
  updatePortfolioRequestSchema,
  updatePortfolioTransactionRequestSchema,
} from '@app/validators/portfolio';
import { AppuserTenant } from '@entity/AppuserTenant';
import { AssetClass } from '@entity/AssetClass';
import { Currency } from '@entity/Currency';
import { FinancialBroker } from '@entity/FinancialBroker';
import { FinancialTransactionType } from '@entity/FinancialTransactionType';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioImportSessionType } from '@entity/PortfolioImportSession';
import { authedContext } from '@middleware/authed-context';
import { answerSaver } from '@middleware/request-key';
import { analyticsPortfolioTransactionType, recordPortfolioCreated, recordServiceEvent, requestPlatform } from '@service/analytics/service-events.service';
import { isMarketDataNotFound } from '@service/market-data/errors';
import { dividendsInRange } from '@service/market-data/market-data-memo';
import { loadVisiblePortfolioAccountLinks, setPortfolioAccountLink } from '@service/portfolio/portfolio-account-link';
import { latestImportBrokers } from '@service/portfolio/portfolio-brokers';
import portfolioImportSessionService from '@service/portfolio/portfolio-import-session.service';
import { aggregatePortfolioKeys, memberPortfolioKeys } from '@service/portfolio/portfolio-member-scope';
import { requestPortfolioSnapshotRebuild } from '@service/portfolio/portfolio-snapshot-rebuild.service';
import s3Service from '@service/storage/s3';
import { BadRequestError, FeatureDisabledError, InternalServerError, NotFoundError } from '@utils/errors';
import logger from '@utils/logger';

import { DI } from '../app.js';
import * as assetPriceOverrideService from '../services/portfolio/asset-price-override.service.js';
import portfolioDashboardService from '../services/portfolio/portfolio-dashboard.service.js';
import portfolioHistoryStatusService from '../services/portfolio/portfolio-history-status.service.js';
import portfolioHoldingsService from '../services/portfolio/portfolio-holdings.service.js';
import portfolioMetricsService from '../services/portfolio/portfolio-metrics.service.js';
import portfolioTransactionService from '../services/portfolio/portfolio-transaction.service.js';


export async function createPortfolio(req: Request, res: Response) {
  const { tenantKey, user } = authedContext(req);
  const {
    body: { accountLink, currencyId, name },
  } = await zParse(createPortfolioRequestSchema, req);
  const appUserTenant = await DI.em.getRepository(AppuserTenant).getAppuserTenantByAppuser(user);
  if (!appUserTenant) {
    throw new BadRequestError("User doesn't have AppuserTenant");
  }
  const currencyKey = await DI.em.findOne(Currency, { currencyKey: currencyId });
  if (!currencyKey) {
    throw new InternalServerError('Currency not found');
  }
  const portfolio = new Portfolio();
  portfolio.name = name;
  portfolio.currencyKey = currencyKey;
  portfolio.portfolioOwnerAppuserKey = appUserTenant.appuserKey;
  portfolio.tenantKey = appUserTenant.tenantKey;
  if (accountLink) await setPortfolioAccountLink(DI.em, { link: accountLink, portfolio, tenantKey, viewerAppuserKey: user.appuserKey });
  await DI.em.persist(portfolio).flush();
  await recordPortfolioCreated(DI.em, user, { platform: requestPlatform(req) });

  return res.status(201).json({
    portfolio: {
      portfolioKey: portfolio.portfolioKey,
    },
  });
}

export async function createPortfolioImportSession(req: Request, res: Response) {
  const { body: { brokerId, importType }, params: { portfolioId } } = await zParse(createPortfolioImportSessionRequestSchema, req);
  if (!req.user) throw new BadRequestError('Unauthorized');
  if (!req.tenant) throw new NotFoundError('Tenant not found');

  const token = randomUUID().replaceAll('-', '');
  const bucket = s3Service.getPortfolioCsvBucketName();
  const preliminaryKey = `portfolio-import-sessions/${portfolioId}/pending/${token}.csv`;
  const session = await portfolioImportSessionService.createSession({
    appuser: req.user,
    brokerId,
    correlationId: `portfolio.csv-import-session:${portfolioId}:pending:${token}`,
    importType: importType === 'positions' ? PortfolioImportSessionType.POSITIONS : PortfolioImportSessionType.TRADES,
    portfolioId,
    s3Bucket: bucket,
    s3Key: preliminaryKey,
    tenant: req.tenant,
  });
  const upload = await s3Service.generatePresignedUrlForPortfolioImportSessionCsv({
    importSessionId: session.portfolioImportSessionKey,
    portfolioId,
    token,
  });

  session.correlationId = `portfolio.csv-import-session:${portfolioId}:${session.portfolioImportSessionKey}:${token}`;
  session.s3Key = upload.key;
  await DI.em.persist(session).flush();

  return res.status(201).json({
    broker: session.financialBrokerKey ? { id: session.financialBrokerKey.financialBrokerKey, name: session.financialBrokerKey.name } : undefined,
    correlationId: session.correlationId,
    expiresAt: session.expiresAt?.toISOString(),
    importSessionId: session.portfolioImportSessionKey,
    importType: session.importType,
    maxUploadSizeBytes: upload.maxUploadSizeBytes,
    s3Bucket: bucket,
    s3Key: upload.key,
    status: session.status,
    uploadFields: undefined,
    uploadHeaders: upload.uploadHeaders,
    uploadMethod: upload.uploadMethod,
    uploadUrl: upload.presignedUrl,
  });
}

export async function createPortfolioTransaction(req: Request, res: Response) {
  const { tenantKey, user } = authedContext(req);
  const {
    body: {
      amountReceived,
      assetSymbol,
      brokerId,
      feeAmount,
      feeCurrencyId,
      financialTransactionTypeId,
      notes,
      originalCurrencyId,
      originalUnitPrice,
      quantity,
      settlementCurrencyId,
      taxExempt,
      transactionDate,
      unitPrice,
    },
    params: { portfolioId },
  } = await zParse(createPortfolioTransactionRequestSchema, req);

  const transaction = await portfolioTransactionService.createPortfolioTransaction(user, {
    amountReceived,
    assetSymbol,
    brokerId,
    feeAmount,
    feeCurrencyId,
    financialTransactionTypeId,
    notes,
    originalCurrencyId,
    originalUnitPrice,
    portfolioId,
    quantity,
    settlementCurrencyId,
    taxExempt,
    // Any household member may write to any of the household's portfolios.
    tenantId: tenantKey,
    transactionDate,
    unitPrice,
  }, undefined, { enqueue: req.enqueue, saveAnswer: answerSaver(req, 201) });
  // Only this route: rows an import writes are counted by its `import_committed`.
  await recordServiceEvent(DI.em, user, 'portfolio_transaction_created', {
    platform: requestPlatform(req),
    type: analyticsPortfolioTransactionType(transaction.financialTransactionTypeKey?.name ?? ''),
  });

  return res.sendStatus(201);
}

export async function deleteAssetPriceOverride(req: Request, res: Response) {
  const { appuserKey, tenantKey } = authedContext(req);
  const { params: { date, financialAssetKey } } = await zParse(getAssetPriceOverrideRequestSchema, req);
  await assetPriceOverrideService.deleteAssetPriceOverride(DI.em, { appuserKey, tenantKey }, financialAssetKey, date, { enqueue: req.enqueue });
  return res.sendStatus(204);
}

export async function getAssetPriceHistory(req: Request, res: Response) {
  const { tenantKey } = authedContext(req);
  const { params: { financialAssetKey }, query } = await zParse(getAssetPriceHistoryRequestSchema, req);
  return res.json(await assetPriceOverrideService.getAssetPriceHistory(DI.em, tenantKey, financialAssetKey, query));
}

export async function getAssetPriceOverride(req: Request, res: Response) {
  const { tenantKey } = authedContext(req);
  const { params: { date, financialAssetKey } } = await zParse(getAssetPriceOverrideRequestSchema, req);
  return res.json(await assetPriceOverrideService.getAssetPriceOnDay(DI.em, tenantKey, financialAssetKey, date));
}

export async function putAssetPriceOverride(req: Request, res: Response) {
  const { appuserKey, tenantKey } = authedContext(req);
  const { body, params: { date, financialAssetKey } } = await zParse(putAssetPriceOverrideRequestSchema, req);
  return res.json(await assetPriceOverrideService.setAssetPriceOverride(DI.em, { appuserKey, tenantKey }, financialAssetKey, date, body, { enqueue: req.enqueue }));
}

/**
 * Any household member may delete any of the household's portfolios, as with accounts: a
 * portfolio is shared, and the delete is soft.
 */
export async function deletePortfolio(req: Request, res: Response) {
  const { tenantKey } = authedContext(req);
  const {
    params: { portfolioId },
  } = await zParse(deletePortfolioRequestSchema, req);

  const portfolio = await DI.em.findOne(Portfolio, {
    deletedAt: undefined,
    portfolioKey: portfolioId,
    tenantKey: { tenantKey },
  });
  if (!portfolio) {
    throw new NotFoundError('Portfolio not found');
  }

  portfolio.closedAt = new Date();
  portfolio.deletedAt = new Date();
  await DI.em.flush();

  return res.sendStatus(204);
}

export async function deletePortfolioTransaction(req: Request, res: Response) {
  const { tenantKey, user } = authedContext(req);
  const {
    params: { portfolioId, transactionId },
  } = await zParse(deletePortfolioTransactionRequestSchema, req);

  await portfolioTransactionService.deletePortfolioTransaction(user, portfolioId, transactionId, tenantKey);

  return res.sendStatus(204);
}

export async function getBrokers(_req: Request, res: Response) {
  const brokers = await DI.em.find(FinancialBroker, {});
  return res.json({ brokers });
}

/** What a savings certificate redemption would pay, for the form that records it to fill in. */
export async function getCertificateRedemptionEstimate(req: Request, res: Response) {
  const { tenantKey, user } = authedContext(req);
  const { params: { portfolioId }, query } = await zParse(getCertificateRedemptionEstimateRequestSchema, req);
  return res.json(await portfolioTransactionService.estimateCertificateRedemption(user, { ...query, portfolioId }, tenantKey));
}

export async function getDividendIncome(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const { query: { memberKeys } } = await zParse(getAggregatePortfolioReadRequestSchema, req);
  const income = await portfolioHoldingsService.getDividendIncome(user, await aggregatePortfolioKeys(DI.em, tenant.tenantKey, memberKeys), tenant.tenantKey);
  return res.json(income);
}

export async function getPortfolio(req: Request, res: Response) {
  const { tenantKey } = authedContext(req);
  const {
    params: { portfolioId },
  } = await zParse(getPortfolioRequestSchema, req);
  const portfolio = await DI.em.findOne(Portfolio, {
    deletedAt: undefined,
    portfolioKey: portfolioId,
  }, { populate: ['currencyKey'] });
  if (!portfolio) {
    throw new NotFoundError('Portfolio not found');
  }
  const links = await loadVisiblePortfolioAccountLinks(DI.em, tenantKey, [portfolio]);
  const transformedData = {
    ...pick(portfolio, ['portfolioKey', 'name', 'description', 'targetAllocation']),
    accountLink: links.get(portfolio.portfolioKey) ?? null,
    costBasisMethod: portfolio.costBasisMethod,
    currencyKey: { code: portfolio.currencyKey.code },
    // "Exclude from aggregate dashboard", for the settings switch.
    excluded: portfolio.excluded,
  };
  return res.json({ portfolio: transformedData });
}

export async function getPortfolioDividendIncome(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    params: { portfolioId },
  } = await zParse(getPortfolioRequestSchema, req);
  const income = await portfolioHoldingsService.getDividendIncome(user, portfolioId, tenant.tenantKey);
  return res.json(income);
}

export async function getPortfolioHistoryStatus(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    params: { portfolioId },
  } = await zParse(getPortfolioHistoryStatusRequestSchema, req);
  const status = await portfolioHistoryStatusService.getPortfolioHistoryStatus(user, portfolioId, tenant.tenantKey);
  return res.status(200).json(status);
}

/**
 * What one asset's trades add up to, in the caller's currency (`HoldingTotals`): in one of the
 * household's portfolios, or across the portfolios the combined views cover. Another household's
 * portfolio is a 404, as everywhere on this router.
 */
export async function getHoldingTotals(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    params: { financialAssetKey },
    query: { memberKeys, portfolioId },
  } = await zParse(getHoldingTotalsRequestSchema, req);
  if (portfolioId != null) {
    const portfolio = await DI.em.findOne(Portfolio, {
      deletedAt: undefined,
      portfolioKey: portfolioId,
      tenantKey: { tenantKey: tenant.tenantKey },
    });
    if (!portfolio) throw new NotFoundError('Portfolio not found');
  }
  // One named portfolio is read even when excluded from the aggregate, as its holdings are; all of
  // them together cover what the combined holdings cover. The member filter narrows either, as for
  // realized gains: another member's portfolio filtered to you has no trades of yours.
  let portfolios: number | number[] | undefined;
  if (portfolioId == null) {
    portfolios = await aggregatePortfolioKeys(DI.em, tenant.tenantKey, memberKeys);
  } else {
    const members = await memberPortfolioKeys(DI.em, tenant.tenantKey, memberKeys);
    portfolios = members === undefined ? portfolioId : members.filter((key) => key === portfolioId);
  }
  return res.json(await portfolioHoldingsService.getHoldingTotals(user, financialAssetKey, { portfolios, tenantKey: tenant.tenantKey }));
}

export async function getPortfolioHoldingLots(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    params: { financialAssetKey, portfolioId },
    query: { timezone },
  } = await zParse(getPortfolioHoldingLotsRequestSchema, req);
  // Scoped to the household: another household's portfolio is indistinguishable from a missing
  // one, as everywhere else on this router.
  const portfolio = await DI.em.findOne(Portfolio, {
    deletedAt: undefined,
    portfolioKey: portfolioId,
    tenantKey: { tenantKey: tenant.tenantKey },
  });
  if (!portfolio) throw new NotFoundError('Portfolio not found');
  const lots = await portfolioHoldingsService.getHoldingLots(user, portfolioId, financialAssetKey, tenant.tenantKey, timezone);
  if (!lots) throw new NotFoundError('Holding not found');
  return res.json(lots);
}

export async function getPortfolioHoldings(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    params: { portfolioId },
    query: { timezone },
  } = await zParse(getPortfolioHoldingsRequestSchema, req);
  const holdings = await portfolioHoldingsService.getPortfolioHoldings(user, portfolioId, tenant.tenantKey, { timeZone: timezone });
  return res.json({ holdings });
}

export async function getPortfolios(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  if (!user.currencyKey.code) await DI.em.populate(user, ['currencyKey']);
  const portfolios = await DI.em.find(
    Portfolio,
    { deletedAt: undefined },
    { populate: ['currencyKey'] },
  );

  // The current value, priced from holdings exactly as the dashboards and net worth price it
  // (`valuePortfolioHoldings`). The latest snapshot is yesterday's and misses today's trades.
  const portfolioKeys = portfolios.map((portfolio) => portfolio.portfolioKey);
  const [values, brokers, links] = await Promise.all([
    portfolioHoldingsService.getPortfolioValues(user, portfolioKeys, tenant.tenantKey),
    latestImportBrokers(DI.em, portfolioKeys),
    loadVisiblePortfolioAccountLinks(DI.em, tenant.tenantKey, portfolios),
  ]);

  const transformedData = portfolios.map((t) => ({
    ...pick(t, ['portfolioKey', 'name', 'description', 'currencyKey.code']),
    accountLink: links.get(t.portfolioKey) ?? null,
    appuserCurrencyCode: user.currencyKey.code,
    balance: values.get(t.portfolioKey)?.value ?? 0,
    broker: brokers.get(t.portfolioKey) ?? null,
  }));
  return res.json({ portfolios: transformedData });
}

export async function getPortfoliosHoldings(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const { query: { memberKeys, timezone } } = await zParse(getAggregateHoldingsRequestSchema, req);
  const holdings = await portfolioHoldingsService.getPortfoliosHoldings(user, tenant.tenantKey, await aggregatePortfolioKeys(DI.em, tenant.tenantKey, memberKeys), timezone);
  return res.json({ holdings });
}

export async function getPortfoliosMetrics(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    query: { fromDate, memberKeys },
  } = await zParse(getPortfoliosMetricsRequestSchema, req);
  return res.json(await portfolioMetricsService.getPortfoliosMetrics(user, fromDate, tenant.tenantKey, memberKeys));
}

/** Every portfolio's transactions, a keyset page at a time (`listPortfolioTransactions`). */
export async function getPortfoliosTransactions(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    query: { assetId, cursor, fromDate, limit, portfolio, ticker, timezone, toDate, type },
  } = await zParse(getPortfoliosTransactionRequestSchema, req);
  return res.json(await portfolioTransactionService.listPortfolioTransactions(user, { assetIds: assetId, cursor, fromDate, limit, portfolioIds: portfolio, tenantKey: tenant.tenantKey, tickers: ticker, timeZone: timezone, toDate, types: type }));
}

/** One portfolio's transactions, a keyset page at a time; another household's portfolio has none. */
export async function getPortfolioTransactions(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    params: { portfolioId },
    query: { assetId, cursor, fromDate, limit, portfolio, ticker, timezone, toDate, type },
  } = await zParse(getPortfolioTransactionRequestSchema, req);
  return res.json(await portfolioTransactionService.listPortfolioTransactions(user, { assetIds: assetId, cursor, fromDate, limit, portfolioId, portfolioIds: portfolio, tenantKey: tenant.tenantKey, tickers: ticker, timeZone: timezone, toDate, types: type }));
}

/**
 * Realized gains per sale, per asset and per year, for one of the household's portfolios or all
 * of them. Another household's portfolio is a 404, as everywhere on this router.
 */
export async function getRealizedGains(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    query: { memberKeys, portfolioId, timezone, year },
  } = await zParse(getRealizedGainsRequestSchema, req);
  if (portfolioId != null) {
    const portfolio = await DI.em.findOne(Portfolio, {
      deletedAt: undefined,
      portfolioKey: portfolioId,
      tenantKey: { tenantKey: tenant.tenantKey },
    });
    if (!portfolio) throw new NotFoundError('Portfolio not found');
  }
  // All portfolios together leave out those excluded from the aggregate dashboard; one named
  // portfolio is read even when excluded. The member filter narrows either: another member's
  // portfolio filtered to you has no sales of yours.
  let portfolios: number | number[] | undefined;
  if (portfolioId == null) {
    portfolios = await aggregatePortfolioKeys(DI.em, tenant.tenantKey, memberKeys);
  } else {
    const members = await memberPortfolioKeys(DI.em, tenant.tenantKey, memberKeys);
    portfolios = members === undefined ? portfolioId : members.filter((key) => key === portfolioId);
  }
  return res.json(await portfolioHoldingsService.getRealizedGainsReport(user, { portfolioId: portfolios, tenantKey: tenant.tenantKey, timeZone: timezone, year }));
}

export async function getTransactionTypes(_req: Request, res: Response) {
  const transactionTypes = await DI.em.find(FinancialTransactionType, {});
  return res.json({ transactionTypes });
}

export async function rebuildPortfolioSnapshot(req: Request, res: Response) {
  const { params: { portfolioId } } = await zParse(getPortfolioRequestSchema, req);
  const portfolio = await DI.em.findOne(Portfolio, { deletedAt: undefined, portfolioKey: portfolioId }, { populate: ['tenantKey'] });
  if (!portfolio) throw new NotFoundError('Portfolio not found');
  const correlationId = await queuePortfolioSnapshotRebuild(req, portfolio, portfolioId, portfolio.tenantKey.tenantKey);
  return res.status(202).json({ correlationId, status: 'queued' });
}

export async function updatePortfolio(req: Request, res: Response) {
  const { appuserKey, tenantKey } = authedContext(req);
  const {
    body: { accountLink, benchmarkSymbol, costBasisMethod, currencyId, description, excluded, name, targetAllocation },
    params: { portfolioId },
  } = await zParse(updatePortfolioRequestSchema, req);

  // Any household member may change any of the household's portfolios.
  const portfolio = await DI.em.findOne(
    Portfolio,
    {
      deletedAt: undefined,
      portfolioKey: portfolioId,
      tenantKey: { tenantKey },
    },
    { populate: ['currencyKey'] },
  );
  if (!portfolio) {
    throw new NotFoundError('Portfolio not found');
  }

  const nextCostBasisMethod = costBasisMethod === undefined
    ? undefined
    : costBasisMethod === 'AVERAGE'
      ? PortfolioCostBasisMethod.AVERAGE
      : PortfolioCostBasisMethod.FIFO;
  const costBasisMethodChanged = nextCostBasisMethod !== undefined && portfolio.costBasisMethod !== nextCostBasisMethod;
  if (name !== undefined) portfolio.name = name;
  if (description !== undefined) portfolio.description = description ?? undefined;
  if (excluded !== undefined) portfolio.excluded = excluded;
  if (benchmarkSymbol !== undefined) portfolio.benchmarkSymbol = benchmarkSymbol || undefined;
  if (costBasisMethodChanged) portfolio.costBasisMethod = nextCostBasisMethod;
  if (targetAllocation !== undefined && targetAllocation !== null) {
    const assetClasses = await DI.em.find(AssetClass, {});
    const validNames = new Set(assetClasses.map((assetClass) => assetClass.name));
    const invalidKeys = Object.keys(targetAllocation).filter((key) => !validNames.has(key));
    if (invalidKeys.length > 0) {
      throw new BadRequestError(`Unknown asset class(es) in targetAllocation: ${invalidKeys.join(', ')}`);
    }
  }
  if (targetAllocation !== undefined) portfolio.targetAllocation = targetAllocation ?? undefined;
  if (accountLink !== undefined) await setPortfolioAccountLink(DI.em, { link: accountLink, portfolio, tenantKey, viewerAppuserKey: appuserKey });

  if (currencyId !== undefined) {
    const currency = await DI.em.findOne(Currency, { currencyKey: currencyId });
    if (!currency) {
      throw new NotFoundError('Currency not found');
    }
    portfolio.currencyKey = currency;
  }

  await DI.em.flush();

  // Every historical snapshot's cost basis was computed under the old method. Reuse the manual
  // rebuild path; the change itself is already saved, so a queue hiccup must not fail the request.
  if (costBasisMethodChanged) {
    try {
      await queuePortfolioSnapshotRebuild(req, portfolio, portfolio.portfolioKey, tenantKey);
    } catch (error) {
      logger.warn(
        { error, portfolioId: portfolio.portfolioKey },
        'Portfolio cost basis method changed but its snapshot rebuild could not be queued',
      );
    }
  }

  const links = await loadVisiblePortfolioAccountLinks(DI.em, tenantKey, [portfolio]);
  return res.json({
    portfolio: {
      ...pick(portfolio, ['portfolioKey', 'name', 'description', 'currencyKey.code', 'excluded', 'benchmarkSymbol', 'targetAllocation', 'costBasisMethod']),
      accountLink: links.get(portfolio.portfolioKey) ?? null,
    },
  });
}

export async function updatePortfolioTransaction(req: Request, res: Response) {
  const { tenantKey, user } = authedContext(req);
  const {
    body,
    params: { portfolioId, transactionId },
  } = await zParse(updatePortfolioTransactionRequestSchema, req);

  await portfolioTransactionService.updatePortfolioTransaction(user, portfolioId, transactionId, body, { enqueue: req.enqueue }, tenantKey);

  return res.sendStatus(200);
}

/**
 * Queues the full snapshot rebuild behind `POST /:portfolioId/snapshot/rebuild`. A cost-basis
 * method change reuses it: every historical snapshot's cost basis was computed under the old
 * method. A rebuild of the portfolio already waiting or running absorbs the request.
 */
async function queuePortfolioSnapshotRebuild(
  req: Request,
  portfolio: Portfolio,
  portfolioId: number,
  tenantKey: number,
): Promise<string> {
  return requestPortfolioSnapshotRebuild({ appuserKey: portfolio.portfolioOwnerAppuserKey, enqueue: req.enqueue, portfolioId, tenantKey });
}

// Dashboard endpoints - Aggregate (all portfolios)
export async function getAggregateDashboard(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    query: { include, memberKeys, period, timezone },
  } = await zParse(getAggregateDashboardRequestSchema, req);
  const dashboard = await portfolioDashboardService.getAggregateDashboard(user, period || 'YTD', tenant.tenantKey, { ...dashboardOptionsFrom(include), timeZone: timezone }, memberKeys);
  return res.json(dashboard);
}

export async function getAllocation(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const { query: { memberKeys } } = await zParse(getAggregateAllocationRequestSchema, req);
  const allocation = await portfolioDashboardService.getAllocation(user, null, tenant.tenantKey, memberKeys);
  return res.json(allocation);
}

export async function getPerformance(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    query: { memberKeys, period },
  } = await zParse(getAggregatePerformanceRequestSchema, req);
  const performance = await portfolioDashboardService.getPerformanceData(user, null, period || 'YTD', tenant.tenantKey, memberKeys);
  return res.json(performance);
}

export async function getTopMovers(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    query: { limit, memberKeys, period },
  } = await zParse(getAggregateTopMoversRequestSchema, req);
  const topMovers = await portfolioDashboardService.getTopMovers(user, null, period || 'YTD', limit || 5, tenant.tenantKey, memberKeys);
  return res.json(topMovers);
}

// Dashboard endpoints - Individual portfolio
export async function getHoldingAnalystData(req: Request, _res: Response) {
  await zParse(getHoldingMarketDataRequestSchema, req);
  // Not covered by the current EODHD plan tier (Fundamentals-gated, same as
  // financial-markets.ts's getFundamentals).
  throw new NotFoundError('Analyst data is not covered by the current market-data plan');
}

export async function getHoldingValuation(req: Request, _res: Response) {
  await zParse(getHoldingMarketDataRequestSchema, req);
  throw new NotFoundError('Valuation data is not covered by the current market-data plan');
}

export async function getPortfolioAllocation(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    params: { portfolioId },
  } = await zParse(getPortfolioAllocationRequestSchema, req);
  const allocation = await portfolioDashboardService.getAllocation(user, portfolioId, tenant.tenantKey);
  return res.json(allocation);
}

export async function getPortfolioCalendar(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const { query: { memberKeys } } = await zParse(getAggregatePortfolioReadRequestSchema, req);
  const holdings = await portfolioHoldingsService.getPortfoliosHoldings(user, tenant.tenantKey, await aggregatePortfolioKeys(DI.em, tenant.tenantKey, memberKeys));
  const symbols = [...new Set(holdings.filter((h) => !h.isInvalid).map((h) => h.financialAssetSymbol))];
  const from = new Date();
  const to = new Date();
  to.setDate(to.getDate() + 120);
  const fromStr = format(from, 'yyyy-MM-dd');
  const toStr = format(to, 'yyyy-MM-dd');

  // Earnings calendar is Fundamentals-tier, not covered by the current EODHD
  // plan — always empty rather than calling a provider.
  const earnings: unknown[] = [];

  // Unlike earnings, EODHD's /div endpoint DOES return forward-looking
  // (declared-but-not-yet-ex) dividend dates — verified live on 2026-08-05
  // against AAPL/MSFT/JNJ/KO/PG.US: e.g. AAPL's 2026-08-10 ex-dividend row
  // carried declarationDate 2026-07-30, five days before "today". So this
  // half of the endpoint calls EODHD rather than being stubbed to [].
  // One call per held symbol (the provider has no multi-symbol dividends call), each kept for
  // 12 hours per window (`dividendsInRange`), so a reload or another member does not ask again.
  // One symbol's failure must not blank out the rest, and is never kept as "none": the client is
  // told how far the dividends could be checked, never why a lookup failed.
  let answered = 0;
  const failures: unknown[] = [];
  const dividendResults = await Promise.all(
    symbols.map(async (s) => {
      try {
        const { value: rows } = await dividendsInRange(s, { from: fromStr, to: toStr });
        answered += 1;
        // Dividend rows don't carry a `symbol` field, so tag
        // each row with the symbol it was queried for before merging.
        return rows.map((row) => ({ ...row, symbol: s }));
      } catch (error) {
        // A symbol the provider does not know has no dividends to find: asking again changes nothing.
        if (!isMarketDataNotFound(error)) failures.push(error);
        return [];
      }
    }),
  );
  // A server without a source of dividends is a setting, not a fault to log on every visit.
  const faults = failures.filter((error) => !(error instanceof FeatureDisabledError));
  if (faults.length > 0) {
    // The code and status only: a provider's error can carry the request, with the key in its address.
    const { code, status } = Object(faults[0]) as { code?: unknown; status?: unknown };
    logger.warn({ code, failed: faults.length, status, symbols: symbols.length }, 'Upcoming dividends could not be checked for every holding');
  }
  const dividendsStatus = failures.length === 0 ? 'complete' : answered === 0 ? 'failed' : 'partial';

  const dividends = dividendResults
    .flat()
    .filter((row) => row.date >= fromStr && row.date <= toStr)
    .sort((a, b) => a.date.localeCompare(b.date));

  return res.json({
    dividends,
    dividendsStatus,
    earnings,
  });
}

export async function getPortfolioDashboard(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    params: { portfolioId },
    query: { include, period, timezone },
  } = await zParse(getPortfolioDashboardRequestSchema, req);
  const dashboard = await portfolioDashboardService.getPortfolioDashboard(user, portfolioId, period || 'YTD', tenant.tenantKey, { ...dashboardOptionsFrom(include), timeZone: timezone });
  return res.json(dashboard);
}

export async function getPortfolioPerformance(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    params: { portfolioId },
    query: { period },
  } = await zParse(getPortfolioPerformanceRequestSchema, req);
  const performance = await portfolioDashboardService.getPerformanceData(user, portfolioId, period || 'YTD', tenant.tenantKey);
  return res.json(performance);
}

export async function getPortfolioTopMovers(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    params: { portfolioId },
    query: { limit, period },
  } = await zParse(getPortfolioTopMoversRequestSchema, req);
  const topMovers = await portfolioDashboardService.getTopMovers(user, portfolioId, period || 'YTD', limit || 5, tenant.tenantKey);
  return res.json(topMovers);
}
