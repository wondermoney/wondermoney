import express from 'express';

import {
  createPortfolio,
  createPortfolioImportSession,
  createPortfolioTransaction,
  deleteAssetPriceOverride,
  deletePortfolio,
  deletePortfolioTransaction,
  getAggregateDashboard,
  getAllocation,
  getAssetPriceHistory,
  getAssetPriceOverride,
  getBrokers,
  getCertificateRedemptionEstimate,
  getDividendIncome,
  getHoldingAnalystData,
  getHoldingTotals,
  getHoldingValuation,
  getPerformance,
  getPortfolio,
  getPortfolioAllocation,
  getPortfolioCalendar,
  getPortfolioDashboard,
  getPortfolioDividendIncome,
  getPortfolioHistoryStatus,
  getPortfolioHoldingLots,
  getPortfolioHoldings,
  getPortfolioPerformance,
  getPortfolios,
  getPortfoliosHoldings,
  getPortfoliosMetrics,
  getPortfoliosTransactions,
  getPortfolioTopMovers,
  getPortfolioTransactions,
  getRealizedGains,
  getTopMovers,
  getTransactionTypes,
  putAssetPriceOverride,
  rebuildPortfolioSnapshot,
  updatePortfolio,
  updatePortfolioTransaction,
} from '@controller/portfolio';
import { marketDataRateLimit } from '@middleware/rate-limit';
import { savedOnce } from '@middleware/request-key';
import { linkedAccountStillWritable, portfolioStillOpen } from '@middleware/request-key-access';

const router = express.Router();
// A single portfolio page load costs six to eight of these requests, so this shares the
// `marketData` family ceiling and keys on the verified better-auth user.
const marketDataLimiter = marketDataRateLimit();

// Aggregate dashboard endpoints (must be before :portfolioId to avoid conflicts)
router.get('/dashboard', getAggregateDashboard);
router.get('/performance', marketDataLimiter, getPerformance);
router.get('/allocation', getAllocation);
router.get('/top-movers', getTopMovers);

// Existing aggregate endpoints
router.get('/', getPortfolios);
router.get('/transactions', getPortfoliosTransactions);
router.get('/holdings', getPortfoliosHoldings);
router.get('/brokers', getBrokers);
router.get('/transaction-types', getTransactionTypes);
router.get('/metrics', getPortfoliosMetrics);

// Calendar endpoints
router.get('/calendar', marketDataLimiter, getPortfolioCalendar);

// Dividend income (aggregate)
router.get('/dividend-income', getDividendIncome);

// Realized gains per sale, asset and year (aggregate, or one portfolio via ?portfolioId)
router.get('/realized-gains', getRealizedGains);

// Holding-level market-data endpoints (analyst/valuation stubbed — not covered by the EODHD plan)
router.get('/holding/:symbol/analyst', marketDataLimiter, getHoldingAnalystData);
router.get('/holding/:symbol/valuation', marketDataLimiter, getHoldingValuation);
// What a holding's trades add up to, in the caller's currency (one portfolio via ?portfolioId)
router.get('/holding/:financialAssetKey/totals', getHoldingTotals);
// A household's manual prices for a security, over the shared market prices
router.get('/holding/:financialAssetKey/prices', getAssetPriceHistory);
router.get('/holding/:financialAssetKey/prices/:date', getAssetPriceOverride);
router.put('/holding/:financialAssetKey/prices/:date', putAssetPriceOverride);
router.delete('/holding/:financialAssetKey/prices/:date', deleteAssetPriceOverride);

// Individual portfolio endpoints
router.put('/:portfolioId', updatePortfolio);
router.delete('/:portfolioId', deletePortfolio);
router.get('/:portfolioId/history-status', marketDataLimiter, getPortfolioHistoryStatus);
router.get('/:portfolioId', getPortfolio);
router.get('/:portfolioId/dashboard', marketDataLimiter, getPortfolioDashboard);
router.get('/:portfolioId/performance', marketDataLimiter, getPortfolioPerformance);
router.get('/:portfolioId/allocation', marketDataLimiter, getPortfolioAllocation);
router.get('/:portfolioId/top-movers', marketDataLimiter, getPortfolioTopMovers);
router.post('/:portfolioId/snapshot/rebuild', rebuildPortfolioSnapshot);
router.post('/:portfolioId/import-sessions', createPortfolioImportSession);
router.get('/:portfolioId/transactions', getPortfolioTransactions);
// A first trade in an asset asks the market data provider about it, which can take a while.
router.post('/:portfolioId/transaction', savedOnce({ claimSeconds: 150, savedBy: 'service', stillAllowed: portfolioStillOpen }), createPortfolioTransaction);
router.put('/:portfolioId/transaction/:transactionId', updatePortfolioTransaction);
router.delete('/:portfolioId/transaction/:transactionId', deletePortfolioTransaction);
router.get('/:portfolioId/holdings', marketDataLimiter, getPortfolioHoldings);
router.get('/:portfolioId/holding/:financialAssetKey/lots', getPortfolioHoldingLots);
// What redeeming a savings certificate would pay, for the transaction form to fill in
router.get('/:portfolioId/redemption-estimate', getCertificateRedemptionEstimate);
router.get('/:portfolioId/dividend-income', marketDataLimiter, getPortfolioDividendIncome);
router.post('/', savedOnce({ stillAllowed: linkedAccountStillWritable }), createPortfolio);

export default router;
