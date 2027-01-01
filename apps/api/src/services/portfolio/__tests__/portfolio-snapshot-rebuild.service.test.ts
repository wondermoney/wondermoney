import type { Job } from 'pg-boss';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, addExchangeRate, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { DI } from '@app/database/di';
import { type PortfolioSnapshotManualJobPayload } from '@app/jobs/portfolio-snapshot.queue';
import { handlePortfolioSnapshotManualJob } from '@app/jobs/portfolio-snapshot.worker';
import { Appuser } from '@entity/Appuser';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';
import backgroundOperationService from '@service/operations/background-operation.service';
import type { Enqueue } from '@service/queue/enqueue';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));

import { setAssetPriceOverride } from '../asset-price-override.service';
import { requestPortfolioSnapshotRebuild } from '../portfolio-snapshot-rebuild.service';
import realPortfolioSnapshotService from '../portfolio-snapshot.service';
import type portfolioSnapshotService from '../portfolio-snapshot.service';
import portfolioTransactionService from '../portfolio-transaction.service';

interface QueuedJob { id: string; key: string; payload: PortfolioSnapshotManualJobPayload }

/** A worker that marks the job's operation done without rebuilding anything. */
const noRebuild = { backfillSnapshotsForPortfolio: vi.fn() } as unknown as typeof portfolioSnapshotService;

/**
 * The rebuild queue as pg-boss runs it under its `stately` policy: per singleton key one job
 * waiting and one running. A send whose key already has a job waiting queues nothing and
 * answers null; a job running does not stop the next one being queued.
 */
function statelyQueue(rebuilds: typeof portfolioSnapshotService = noRebuild) {
  const waiting = new Map<string, QueuedJob>();
  const running = new Map<string, QueuedJob>();
  const sent: QueuedJob[] = [];
  const send = vi.fn((_queue: string, payload: unknown, options?: { singletonKey?: string }) => {
    const key = options?.singletonKey ?? `job-${sent.length + 1}`;
    if (waiting.has(key)) return Promise.resolve(null);
    const job = { id: `job-${sent.length + 1}`, key, payload: payload as PortfolioSnapshotManualJobPayload };
    waiting.set(key, job);
    sent.push(job);
    return Promise.resolve(job.id);
  });
  const enqueue: Enqueue = { send, sendAfter: vi.fn() };
  const queue = {
    /** Finishes a running job, freeing its key's running slot. */
    complete(job: QueuedJob) {
      running.delete(job.key);
    },
    enqueue,
    /** Starts and finishes a job. */
    async run(job: QueuedJob) {
      await queue.start(job);
      queue.complete(job);
    },
    sent,
    /**
     * The worker picks the job up and runs the real handler: it reads, rebuilds and records its
     * outcome. The job stays running, as in pg-boss until the handler returns, until `complete`.
     */
    async start(job: QueuedJob) {
      if (running.has(job.key)) throw new Error('pg-boss runs one job per key at a time');
      waiting.delete(job.key);
      running.set(job.key, job);
      await handlePortfolioSnapshotManualJob({ data: job.payload, id: job.id } as Job<PortfolioSnapshotManualJobPayload>, { portfolioSnapshotService: rebuilds, rebuildUnclaimed: true });
    },
  };
  return queue;
}

const nth = (queue: ReturnType<typeof statelyQueue>, index: number) => {
  const job = queue.sent[index];
  if (!job) throw new Error(`No job ${index + 1} was queued`);
  return job;
};

/*
 * A portfolio's rebuild rewrites its whole history. A request made while one waits has nothing to
 * add: it joins that rebuild and answers its operation, so repeated requests never stack up work
 * on the worker every household shares. A request made while one runs queues the next: the
 * running rebuild may already have read the data the request changed.
 */
describe('requesting a portfolio snapshot rebuild', () => {
  const db = useTestDatabase();
  let household: Household;
  let portfolio: Portfolio;
  let other: Portfolio;

  beforeEach(async () => {
    const em = db.em();
    household = await seedHousehold(em);
    const owner = await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }, { filters: false });
    portfolio = em.create(Portfolio, { currencyKey: household.currency, name: 'Shares', portfolioOwnerAppuserKey: owner, tenantKey: household.tenant }, { partial: true });
    other = em.create(Portfolio, { currencyKey: household.currency, name: 'Pension', portfolioOwnerAppuserKey: owner, tenantKey: household.tenant }, { partial: true });
    await em.flush();
  });

  const request = (queue: ReturnType<typeof statelyQueue>, target: Portfolio) => requestPortfolioSnapshotRebuild({
    appuserKey: household.appuser.appuserKey,
    enqueue: queue.enqueue,
    portfolioId: target.portfolioKey,
    tenantKey: household.tenant.tenantKey,
  });

  const operation = (correlationId: string) => db.em().findOneOrFail(BackgroundOperation, { correlationId }, { filters: false });

  it('queues one job for two requests for one portfolio, and answers the same operation to both', async () => {
    const queue = statelyQueue();

    const first = await request(queue, portfolio);
    const second = await request(queue, portfolio);

    expect(queue.sent).toHaveLength(1);
    expect(second).toBe(first);
    expect(await operation(first)).toMatchObject({ queueJobId: queue.sent[0]?.id, status: BackgroundOperationStatus.QUEUED });
    // The joining request leaves no operation behind that nothing will ever run.
    expect(await db.em().count(BackgroundOperation, { status: BackgroundOperationStatus.QUEUED }, { filters: false })).toBe(1);
  });

  it('queues a rebuild of another portfolio on its own', async () => {
    const queue = statelyQueue();

    await request(queue, portfolio);
    await request(queue, other);

    expect(queue.sent.map((job) => job.payload.portfolioId)).toEqual([portfolio.portfolioKey, other.portfolioKey]);
  });

  it('queues a new rebuild once the one it would have joined has finished', async () => {
    const queue = statelyQueue();
    const first = await request(queue, portfolio);
    await queue.run(nth(queue, 0));
    expect(await operation(first)).toMatchObject({ status: BackgroundOperationStatus.SUCCEEDED });

    const next = await request(queue, portfolio);

    expect(next).not.toBe(first);
    expect(queue.sent).toHaveLength(2);
    expect(await operation(next)).toMatchObject({ queueJobId: queue.sent[1]?.id, status: BackgroundOperationStatus.QUEUED });
  });

  it('queues the next rebuild while one runs, and joins that one after', async () => {
    const queue = statelyQueue();
    await request(queue, portfolio);
    await queue.start(nth(queue, 0));

    const next = await request(queue, portfolio);
    const joining = await request(queue, portfolio);

    expect(queue.sent).toHaveLength(2);
    expect(joining).toBe(next);
    expect(await operation(next)).toMatchObject({ queueJobId: nth(queue, 1).id, status: BackgroundOperationStatus.QUEUED });
  });

  it('answers a request from someone else in the household with its own operation, which they can see', async () => {
    const queue = statelyQueue();
    const partner = await addPartner(db.em(), household);
    const first = await request(queue, portfolio);

    const theirs = await requestPortfolioSnapshotRebuild({ appuserKey: partner.appuserKey, enqueue: queue.enqueue, portfolioId: portfolio.portfolioKey, tenantKey: household.tenant.tenantKey });

    expect(queue.sent).toHaveLength(1);
    expect(theirs).not.toBe(first);
    expect(await operation(theirs)).toMatchObject({ appuserKey: { appuserKey: partner.appuserKey }, stage: 'portfolio.snapshot:coalesced' });
  });

  it('does not answer another household\'s operation on a portfolio with the same resource', async () => {
    const queue = statelyQueue();
    const stranger = await seedHousehold(db.em());
    const first = await request(queue, portfolio);
    // Another household's operation naming the same resource, and newer: the lookup keeps to the
    // requesting household all the same.
    DI.em.create(BackgroundOperation, {
      attemptCount: 0, correlationId: 'other-household', createdAt: new Date(Date.now() + 60_000), operationType: 'portfolio.snapshot', queueProvider: 'pg-boss',
      resourceId: `portfolio:${portfolio.portfolioKey}`, retryable: false, status: BackgroundOperationStatus.QUEUED, tenantKey: stranger.tenant,
    }, { partial: true });
    await DI.em.flush();

    expect(await request(queue, portfolio)).toBe(first);
  });
});

/*
 * The case a per-portfolio key must not break: a running rebuild has already read the prices, a
 * member sets a manual price, and the history still ends up valued with it.
 */
describe('a manual price set while its portfolio is being rebuilt', () => {
  const db = useTestDatabase();
  const isoDaysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

  /** Two shares bought three days ago, priced 10 by the market, and a rebuild queue. */
  const holdingAtTen = async () => {
    const household = await seedHousehold(db.em());
    const setup = await seedPortfolio(db.em(), household);
    await addExchangeRate(setup.em, setup.usd, household.currency, isoDaysAgo(5), 1);
    await addAssetPrice(setup.em, setup.asset, isoDaysAgo(3), 10);
    await portfolioTransactionService.createPortfolioTransaction(setup.appuser, {
      assetSymbol: setup.asset.symbol, financialAsset: setup.asset, financialTransactionTypeId: FINANCIAL_TRANSACTION_TYPES.BUY,
      portfolioId: setup.portfolio.portfolioKey, quantity: 2, settlementCurrencyId: setup.usd.currencyKey,
      skipMaintenance: true, transactionDate: new Date(`${isoDaysAgo(3)}T00:00:00.000Z`), unitPrice: 10,
    }, setup.em);
    const queue = statelyQueue(realPortfolioSnapshotService);
    const actor = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const valueOn = async (day: string) => {
      const snapshot = await db.em().findOne(PortfolioSnapshot, { portfolioKey: { portfolioKey: setup.portfolio.portfolioKey }, snapshotDate: new Date(`${day}T00:00:00.000Z`) }, { filters: false });
      return snapshot && Number(snapshot.totalValue);
    };

    return { actor, queue, setup, valueOn };
  };

  it('queues another rebuild, and the stored history takes the new price in', async () => {
    const { actor, queue, setup, valueOn } = await holdingAtTen();
    await requestPortfolioSnapshotRebuild({ ...actor, enqueue: queue.enqueue, portfolioId: setup.portfolio.portfolioKey });
    await queue.start(nth(queue, 0));
    expect(await valueOn(isoDaysAgo(1))).toBe(20);

    await setAssetPriceOverride(DI.em, actor, setup.asset.financialAssetKey, isoDaysAgo(1), { currency: 'USD', price: 30 }, { enqueue: queue.enqueue });

    expect(queue.sent).toHaveLength(2);
    queue.complete(nth(queue, 0));
    await queue.run(nth(queue, 1));
    expect(await valueOn(isoDaysAgo(2))).toBe(20);
    expect(await valueOn(isoDaysAgo(1))).toBe(60);
  });

  it('still takes the new price in when the rebuild it joined could not be attached to its operation', async () => {
    const { actor, queue, setup, valueOn } = await holdingAtTen();
    const attach = vi.spyOn(backgroundOperationService, 'attachQueueJob').mockResolvedValueOnce(false);

    await expect(requestPortfolioSnapshotRebuild({ ...actor, enqueue: queue.enqueue, portfolioId: setup.portfolio.portfolioKey })).rejects.toThrow('could not be attached');
    attach.mockRestore();
    // The job is queued all the same, in the portfolio's only waiting slot: this change joins it.
    await setAssetPriceOverride(DI.em, actor, setup.asset.financialAssetKey, isoDaysAgo(1), { currency: 'USD', price: 30 }, { enqueue: queue.enqueue });
    expect(queue.sent).toHaveLength(1);

    await queue.run(nth(queue, 0));
    expect(await valueOn(isoDaysAgo(1))).toBe(60);
  });
});

