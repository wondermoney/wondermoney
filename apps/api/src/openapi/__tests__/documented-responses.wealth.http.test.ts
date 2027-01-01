import { describe, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addMerchant, addOwnership, addPartner, addTransaction, currencyFor, type Household } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { CryptoAddressSyncStatus, CryptoWalletAddress } from '@entity/CryptoWalletAddress';
import { CryptoWalletToken } from '@entity/CryptoWalletToken';
import { ManualAsset } from '@entity/ManualAsset';
import { ManualAssetValuation } from '@entity/ManualAssetValuation';
import { Portfolio, PortfolioAccountBalanceMode } from '@entity/Portfolio';
import loanRoutes from '@route/loan';
import manualAssetRoutes from '@route/manual-asset';
import netWorthRoutes from '@route/net-worth';
import { LoanAdjustmentType, LoanAmortizationMethod, LoanRateType, LoanType } from '@service/loan/loan-types';
import { ManualAssetKind } from '@service/manual-asset/manual-asset-types';

import { type DocumentedCase, itAnswersAsDocumented } from './__helpers__/documented-responses';

const DAY = 86_400_000;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

describe('the loan, manual asset and net worth responses match the document', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const assets = tenantHttp('/v1/manual-assets', manualAssetRoutes);
  const loans = tenantHttp('/v1/loan', loanRoutes);
  const netWorth = tenantHttp('/v1/net-worth', netWorthRoutes);

  /** A home with every detail a person can give, and two valuations. */
  const home = async (household: Household) => {
    const { body } = await assets.as(household.appuser).post('/v1/manual-assets').send({
      currencyKey: household.currency.currencyKey,
      growthRule: { annualRatePercent: 2, startDate: '2025-01-01' },
      kind: 'property',
      name: 'Home',
      notes: 'Bought together',
      purchaseDate: '2020-03-01',
      purchasePrice: 180_000,
      valuationDate: '2024-01-01',
      value: 200_000,
    }).expect(201);
    const { manualAssetKey } = (body as { asset: { manualAssetKey: number } }).asset;
    await assets.as(household.appuser).post(`/v1/manual-assets/${manualAssetKey}/valuations`).send({ date: '2025-01-01', note: 'Bank estimate', value: 220_000 }).expect(201);
    return manualAssetKey;
  };

  /** A mortgage on the home with every term, a rate change, a correction and a repayment made today. */
  const mortgage = async (household: Household) => {
    const as = loans.as(household.appuser);
    const { body } = await as.post('/v1/loan').send({
      amortizationMethod: LoanAmortizationMethod.FRENCH,
      annualInterestRateBps: 300,
      currencyKey: household.currency.currencyKey,
      firstPaymentDate: '2025-02-05',
      maturityDate: '2055-01-05',
      name: 'Mortgage',
      notes: 'Fixed for two years',
      openingBalanceDate: '2025-01-01',
      openingPrincipalBalance: 100_000,
      originalPrincipal: 120_000,
      paymentDayOfMonth: 5,
      providerName: 'Mortgage Bank',
      rateType: LoanRateType.VARIABLE,
      regularPaymentAmount: 506,
      securedAssetKey: await home(household),
      termMonths: 360,
      type: LoanType.MORTGAGE,
    }).expect(201);
    const path = `/v1/loan/${(body as { loan: { loanKey: number } }).loan.loanKey}`;
    await as.post(`${path}/rate-periods`).send({ annualInterestRateBps: 350, effectiveDate: '2025-06-01' }).expect(201);
    await as.post(`${path}/adjustments`).send({ amount: 150, effectiveDate: '2025-07-01', reason: 'Arrangement fee', type: LoanAdjustmentType.FEE }).expect(201);
    const em = db.em();
    const payment = await addTransaction(em, household, { amount: -506, date: new Date(), merchant: await addMerchant(em, household, 'Mortgage Bank'), status: 'BOOKED' });
    await as.post(`${path}/repayments/link?transactionKey=${payment.transactionKey}`).send({ feeAmount: 6, interestAmount: 200, principalAmount: 300, totalPaymentAmount: 506 }).expect(201);
    return path;
  };

  /** Only the terms a loan must have: everything it can leave out is null. */
  const bareLoan = async (household: Household) => {
    const { body } = await loans.as(household.appuser).post('/v1/loan').send({ currencyKey: household.currency.currencyKey, name: 'Car', openingBalanceDate: '2025-01-01', openingPrincipalBalance: 5000, type: LoanType.AUTO_LOAN }).expect(201);
    return `/v1/loan/${(body as { loan: { loanKey: number } }).loan.loanKey}`;
  };

  /** A wallet with an address that synced, holding the chain's coin and an unpriced token, and one that failed. */
  const cryptoWallet = async (household: Household) => {
    const em = db.em();
    const syncedAt = new Date(Date.now() - DAY);
    const wallet = em.create(ManualAsset, { currencyKey: await currencyFor(em, 'USD'), isPrivate: false, kind: ManualAssetKind.CRYPTO_WALLET, name: 'Wallet', ownerAppuserKey: household.appuser, tenantKey: household.tenant }, { partial: true });
    em.create(ManualAssetValuation, { manualAssetKey: wallet, tenantKey: household.tenant, valuationDate: syncedAt, value: 3000 }, { partial: true });
    const shared = { manualAssetKey: wallet, tenantKey: household.tenant };
    const address = em.create(CryptoWalletAddress, { ...shared, address: '0x0000000000000000000000000000000000000001', addressKind: 'address', chain: 'ethereum', label: 'Savings', lastAttemptAt: syncedAt, lastSyncedAt: syncedAt, syncStatus: CryptoAddressSyncStatus.OK }, { partial: true });
    em.create(CryptoWalletAddress, { ...shared, address: '0x0000000000000000000000000000000000000002', addressKind: 'address', chain: 'ethereum', lastAttemptAt: syncedAt, lastErrorCode: 'timeout', syncStatus: CryptoAddressSyncStatus.FAILED }, { partial: true });
    em.create(CryptoWalletToken, { ...shared, cryptoWalletAddressKey: address, decimals: 18, name: 'Ether', rawBalance: '1000000000000000000', symbol: 'ETH', tokenRef: 'native', tracked: true }, { partial: true });
    em.create(CryptoWalletToken, { ...shared, cryptoWalletAddressKey: address, decimals: 6, name: 'Example token', priceMissing: true, rawBalance: '2500000', symbol: 'EXT', tokenRef: '0x0000000000000000000000000000000000000003', tracked: true }, { partial: true });
    await em.flush();
    return wallet.manualAssetKey;
  };

  /** Something of every kind net worth counts, an account split between two members, and one no rate converts. */
  const everythingOwned = async (household: Household) => {
    const em = db.em();
    const partner = await addPartner(em, household);
    await addOwnership(em, household, household.account, [[household.appuser, 6000], [partner, 4000]]);
    await addAccount(em, household, { balance: 10, currency: await currencyFor(em, 'CHF') });
    const investments = await addAccount(em, household, { balance: 2500, name: 'Investments' });
    em.create(Portfolio, { accountBalanceMode: PortfolioAccountBalanceMode.INCLUDES_HOLDINGS, currencyKey: household.currency, linkedAccountKey: investments, name: 'Shares', portfolioOwnerAppuserKey: household.appuser, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await mortgage(household);
  };

  const cases: DocumentedCase[] = [
    // -------------------------------------------------------------------------
    // Loans
    // -------------------------------------------------------------------------
    {
      call: async (household) => {
        await mortgage(household);
        await bareLoan(household);
        return loans.as(household.appuser).get('/v1/loan');
      },
      route: 'GET /v1/loan',
    },
    {
      call: async (household) => {
        await mortgage(household);
        return loans.as(household.appuser).get('/v1/loan/overview');
      },
      route: 'GET /v1/loan/overview',
    },
    {
      call: async (household) => loans.as(household.appuser).get(await mortgage(household)),
      route: 'GET /v1/loan/:loanId',
    },
    {
      call: async (household) => loans.as(household.appuser).get(await bareLoan(household)),
      route: 'GET /v1/loan/:loanId',
      variant: 'only the required terms',
    },
    {
      call: async (household) => loans.as(household.appuser).get(`${await mortgage(household)}/summary`),
      route: 'GET /v1/loan/:loanId/summary',
    },
    {
      call: async (household) => loans.as(household.appuser).get(`${await mortgage(household)}/projection?extra=50`),
      route: 'GET /v1/loan/:loanId/projection',
    },
    {
      call: async (household) => {
        // The regular payment doesn't cover the interest, so the loan is never paid off.
        const path = await mortgage(household);
        await loans.as(household.appuser).patch(path).send({ regularPaymentAmount: 50 }).expect(200);
        return loans.as(household.appuser).get(`${path}/projection`);
      },
      route: 'GET /v1/loan/:loanId/projection',
      sends: { projection: { paysOff: false } },
      variant: 'never paid off',
    },
    {
      call: async (household) => loans.as(household.appuser).get(`${await mortgage(household)}/schedule`),
      route: 'GET /v1/loan/:loanId/schedule',
    },
    {
      call: async (household) => loans.as(household.appuser).get(`${await mortgage(household)}/adjustments`),
      route: 'GET /v1/loan/:loanId/adjustments',
    },
    {
      call: async (household) => loans.as(household.appuser).get(`${await mortgage(household)}/rate-periods`),
      route: 'GET /v1/loan/:loanId/rate-periods',
    },
    {
      call: async (household) => loans.as(household.appuser).get(`${await mortgage(household)}/repayments`),
      route: 'GET /v1/loan/:loanId/repayments',
    },
    {
      call: async (household) => {
        const em = db.em();
        const path = await mortgage(household);
        await addTransaction(em, household, { amount: -506, date: new Date(), merchant: await addMerchant(em, household, 'Mortgage Bank branch'), status: 'BOOKED' });
        return loans.as(household.appuser).get(`${path}/repayment-candidates`);
      },
      route: 'GET /v1/loan/:loanId/repayment-candidates',
    },

    // -------------------------------------------------------------------------
    // Manual assets
    // -------------------------------------------------------------------------
    {
      call: async (household) => {
        await mortgage(household);
        await cryptoWallet(household);
        return assets.as(household.appuser).get('/v1/manual-assets');
      },
      route: 'GET /v1/manual-assets',
    },
    {
      call: async (household) => {
        await mortgage(household);
        const { body } = await assets.as(household.appuser).get('/v1/manual-assets').expect(200);
        const [asset] = (body as { assets: { manualAssetKey: number }[] }).assets;
        return assets.as(household.appuser).get(`/v1/manual-assets/${asset?.manualAssetKey}`);
      },
      route: 'GET /v1/manual-assets/:manualAssetId',
      variant: 'mortgaged home',
    },
    {
      call: async (household) => assets.as(household.appuser).get(`/v1/manual-assets/${await cryptoWallet(household)}`),
      route: 'GET /v1/manual-assets/:manualAssetId',
      sends: { asset: { kind: 'crypto_wallet' } },
      variant: 'crypto wallet',
    },
    {
      call: async (household) => {
        const manualAssetKey = await home(household);
        await assets.as(household.appuser).patch(`/v1/manual-assets/${manualAssetKey}`).send({ archived: true }).expect(200);
        return assets.as(household.appuser).get(`/v1/manual-assets/${manualAssetKey}`);
      },
      route: 'GET /v1/manual-assets/:manualAssetId',
      sends: { asset: { archived: true } },
      variant: 'archived',
    },
    {
      call: async (household) => assets.as(household.appuser).get(`/v1/manual-assets/${await home(household)}/valuations`),
      route: 'GET /v1/manual-assets/:manualAssetId/valuations',
    },

    // -------------------------------------------------------------------------
    // Net worth
    // -------------------------------------------------------------------------
    {
      call: async (household) => {
        await everythingOwned(household);
        return netWorth.as(household.appuser).get('/v1/net-worth');
      },
      route: 'GET /v1/net-worth',
    },
    {
      call: async (household) => {
        await everythingOwned(household);
        return netWorth.as(household.appuser).get(`/v1/net-worth?member=${household.appuser.appuserKey}`);
      },
      route: 'GET /v1/net-worth',
      variant: 'one member',
    },
    {
      call: async (household) => {
        await everythingOwned(household);
        return netWorth.as(household.appuser).get(`/v1/net-worth/history?months=6&toDate=${isoDay(new Date())}`);
      },
      route: 'GET /v1/net-worth/history',
    },
  ];

  itAnswersAsDocumented(db, cases);
});
