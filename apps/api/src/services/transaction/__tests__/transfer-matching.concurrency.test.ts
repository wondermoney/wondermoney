import { describe, expect, it, vi } from 'vitest';

/*
 * Holds every matching run at its first read after the rows (the account audiences) until a
 * second run reaches the same point, or until a timeout: two runs that may overlap both plan from
 * the same rows; a run that waits for the other never meets it, and goes on alone after the timeout.
 */
const gate = vi.hoisted(() => {
  let arrived = 0;
  let open: () => void = () => undefined;
  let opened = Promise.resolve();
  let firstArrived: () => void = () => undefined;
  let reached = Promise.resolve();
  return {
    active: false,
    async meet() {
      arrived += 1;
      firstArrived();
      if (arrived >= 2) open();
      await Promise.race([opened, new Promise((resolve) => setTimeout(resolve, 1500))]);
    },
    /** Resolves once a held run has read the rows; `release` lets it go on. */
    get reached() { return reached; },
    release() { open(); },
    /** Hold the runs that start from now on. */
    start() {
      arrived = 0;
      opened = new Promise<void>((resolve) => { open = resolve; });
      reached = new Promise<void>((resolve) => { firstArrived = resolve; });
      this.active = true;
    },
  };
});
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/account/account-access', async (importOriginal) => {
  const original = await importOriginal<typeof import('@service/account/account-access')>();
  return {
    ...original,
    loadAccountAudiences: async (...args: Parameters<typeof original.loadAccountAudiences>) => {
      if (gate.active) await gate.meet();
      return original.loadAccountAudiences(...args);
    },
  };
});

import { addAccount, addCategory, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import { AssistantProposalKind, AssistantProposalSource } from '@entity/AssistantProposal';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import { applyProposal, createProposal } from '@service/assistant-proposal/assistant-proposal.service';

import { recordTransferMatchingAfterAudienceChange } from '../transfer-audience.service';
import { retryPendingTransferMatches } from '../transfer-matching-retry.service';
import { lockTransferMatching, reconcileTransfers, rematchTransfersAfterEdit } from '../transfer-matching.service';

/*
 * Two matching runs for one household (two quick category edits in the review inbox, an edit
 * during a sync) take turns: the second plans from what the first wrote, so each change is made,
 * and audited, once.
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('transfer matching runs at the same time', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

  /** A household with a synced payment and a synced deposit of the same amount, the same day, on two of its accounts. */
  async function transferHalves() {
    const em = db.em();
    const household = await seedHousehold(em);
    const type = async (name: string) => (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
    const types = { DEPOSIT: await type('DEPOSIT'), PAYMENT: await type('PAYMENT'), TRANSFER_IN: await type('TRANSFER_IN'), TRANSFER_OUT: await type('TRANSFER_OUT') };
    await em.flush();
    const savings = await addAccount(em, household, { name: 'Savings' });
    const date = new Date('2026-07-03T00:00:00Z');
    const out = await addTransaction(em, household, { amount: -500, date, enableBankingTransactionId: `eb-concurrent-out-${household.tenant.tenantKey}`, status: 'BOOKED', type: types.PAYMENT });
    const into = await addTransaction(em, household, { account: savings, amount: 500, date, enableBankingTransactionId: `eb-concurrent-in-${household.tenant.tenantKey}`, status: 'BOOKED', type: types.DEPOSIT });
    return { date, household, into, out, tenantKey: household.tenant.tenantKey };
  }

  async function pairOf(out: Transaction, into: Transaction) {
    const rows = await db.em().find(Transaction, { transactionKey: { $in: [out.transactionKey, into.transactionKey] } }, { filters: false, orderBy: { transactionKey: 'asc' }, populate: ['transactionTypeKey'] });
    return rows.map((row) => [row.transactionTypeKey?.name, row.transferCounterpartKey?.transactionKey]);
  }

  const syncRun = (tenantKey: number) => db.em().fork().transactional((tx) => reconcileTransfers(tx, { actorType: TransactionAuditActorType.SYNC, apply: true, source: 'test', tenantKey }));

  it('serializes two runs for one household: the second finds the pair made and changes nothing', async () => {
    const { date, into, out, tenantKey } = await transferHalves();

    gate.start();
    const results = await Promise.all([rematchTransfersAfterEdit(db.em(), { dates: [date], tenantKey }), syncRun(tenantKey)]).finally(() => { gate.active = false; });

    expect(results.map((result) => result?.pairsMatched).sort()).toEqual([0, 1]);
    expect(await pairOf(out, into)).toEqual([['TRANSFER_OUT', into.transactionKey], ['TRANSFER_IN', out.transactionKey]]);
    expect(await db.em().count(TransactionAuditLog, { tenantKey: { tenantKey } }, { filters: false })).toBe(2);
  });

  it('keeps a timed-out re-match durable through a failed retry and concurrent sweep deliveries, and audits the eventual match once', async () => {
    const { date, into, out, tenantKey } = await transferHalves();
    const blocker = db.em();
    await blocker.begin();
    await lockTransferMatching(blocker, tenantKey);
    try {
      expect(await rematchTransfersAfterEdit(db.em(), { dates: [date], tenantKey })).toBeNull();
      expect(await retryPendingTransferMatches(db.em())).toEqual({ completed: 0, failed: 1 });
      expect(await db.em().findOneOrFail(BackgroundOperation, { operationType: 'transfer.match' })).toMatchObject({ status: BackgroundOperationStatus.QUEUED });
    } finally { await blocker.rollback(); }

    const results = await Promise.all([retryPendingTransferMatches(db.em()), retryPendingTransferMatches(db.em())]);

    expect(results.reduce((sum, result) => sum + result.completed, 0)).toBe(1);
    expect(await pairOf(out, into)).toEqual([['TRANSFER_OUT', into.transactionKey], ['TRANSFER_IN', out.transactionKey]]);
    expect(await db.em().count(TransactionAuditLog, { tenantKey: { tenantKey } }, { filters: false })).toBe(2);
    expect(await db.em().findOneOrFail(BackgroundOperation, { operationType: 'transfer.match' })).toMatchObject({ status: BackgroundOperationStatus.SUCCEEDED });
  });

  it('applies an assistant category proposal without waiting for a long matcher and defers matching until its edit commits', async () => {
    const { household, into, out, tenantKey } = await transferHalves();
    const groceries = await addCategory(db.em(), household, 'Groceries');
    const viewer = { appuser: household.appuser, tenant: household.tenant };
    const proposal = await createProposal(requestEm(household), viewer, { source: AssistantProposalSource.ASSISTANT }, {
      kind: AssistantProposalKind.CATEGORIZE_TRANSACTIONS,
      payload: { categoryId: groceries.categoryKey, transactionIds: [into.transactionKey] },
    });
    if (proposal.status !== 'proposed') throw new Error('refused');
    const blocker = db.em();
    await blocker.begin();
    await lockTransferMatching(blocker, tenantKey);
    const applying = applyProposal(requestEm(household), viewer, proposal.proposal.id);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const applied = await Promise.race([applying, new Promise<null>((resolve) => { timer = setTimeout(() => { resolve(null); }, 1200); })]);
      expect(applied?.status).toBe('applied');
      expect(await pairOf(out, into)).toEqual([['PAYMENT', undefined], ['DEPOSIT', undefined]]);
    } finally { clearTimeout(timer); await blocker.rollback(); await applying; }

    expect((await retryPendingTransferMatches(db.em())).completed).toBe(1);
    expect(await pairOf(out, into)).toEqual([['TRANSFER_OUT', into.transactionKey], ['TRANSFER_IN', out.transactionKey]]);
  });

  it('makes and audits the pair once when a whole-history run and a sync\'s run reach a household together, whichever runs first', async () => {
    const { into, out, tenantKey } = await transferHalves();
    await db.em().fork().transactional((tx) => recordTransferMatchingAfterAudienceChange(tx, { tenantKey }));

    gate.start();
    // Either may go first: a sync holding the household outlasts the sweep's lock timeout, and the next tick runs the entry.
    await Promise.all([retryPendingTransferMatches(db.em()), syncRun(tenantKey)]).finally(() => { gate.active = false; });
    await retryPendingTransferMatches(db.em());

    expect(await pairOf(out, into)).toEqual([['TRANSFER_OUT', into.transactionKey], ['TRANSFER_IN', out.transactionKey]]);
    expect(await db.em().count(TransactionAuditLog, { tenantKey: { tenantKey } }, { filters: false })).toBe(2);
    expect(await db.em().findOneOrFail(BackgroundOperation, { operationType: 'transfer.match' }, { filters: false })).toMatchObject({ status: BackgroundOperationStatus.SUCCEEDED });
  });

  it('leaves a change of who sees an account made during a household run queued for the next tick, and completes those recorded before it', async () => {
    const { into, out, tenantKey } = await transferHalves();
    const record = () => db.em().fork().transactional((tx) => recordTransferMatchingAfterAudienceChange(tx, { tenantKey }));
    const whole = async () => (await db.em().fork().find(BackgroundOperation, { operationType: 'transfer.match', tenantKey: { tenantKey } }, { filters: false, orderBy: { backgroundOperationKey: 'asc' } })).map((operation) => operation.status);
    await record();
    await record();

    gate.start();
    const draining = retryPendingTransferMatches(db.em());
    try {
      await gate.reached;
      // Committed while the run is reading the household: the run may not have seen it.
      await record();
    } finally { gate.release(); }
    const first = await draining.finally(() => { gate.active = false; });

    expect(first).toEqual({ completed: 1, failed: 0 });
    expect(await whole()).toEqual([BackgroundOperationStatus.SUCCEEDED, BackgroundOperationStatus.SUCCEEDED, BackgroundOperationStatus.QUEUED]);
    expect(await pairOf(out, into)).toEqual([['TRANSFER_OUT', into.transactionKey], ['TRANSFER_IN', out.transactionKey]]);

    expect(await retryPendingTransferMatches(db.em())).toEqual({ completed: 1, failed: 0 });
    expect(await whole()).toEqual([BackgroundOperationStatus.SUCCEEDED, BackgroundOperationStatus.SUCCEEDED, BackgroundOperationStatus.SUCCEEDED]);
    expect(await db.em().count(TransactionAuditLog, { tenantKey: { tenantKey } }, { filters: false })).toBe(2);
  });

  it('runs a household whose whole-history run failed once a sweep, however many entries it has queued, and leaves them all queued', async () => {
    const { into, out, tenantKey } = await transferHalves();
    const record = () => db.em().fork().transactional((tx) => recordTransferMatchingAfterAudienceChange(tx, { tenantKey }));
    const statuses = async () => (await db.em().fork().find(BackgroundOperation, { operationType: 'transfer.match', tenantKey: { tenantKey } }, { filters: false })).map((operation) => operation.status);
    await record();
    await record();
    await record();
    // A run of the household holds its transfer-matching lock past the sweep's lock timeout.
    const blocker = db.em();
    await blocker.begin();
    await lockTransferMatching(blocker, tenantKey);
    try {
      expect(await retryPendingTransferMatches(db.em())).toEqual({ completed: 0, failed: 1 });
      expect(await statuses()).toEqual(Array.from({ length: 3 }, () => BackgroundOperationStatus.QUEUED));
    } finally { await blocker.rollback(); }

    expect(await retryPendingTransferMatches(db.em())).toEqual({ completed: 1, failed: 0 });
    expect(await statuses()).toEqual(Array.from({ length: 3 }, () => BackgroundOperationStatus.SUCCEEDED));
    expect(await pairOf(out, into)).toEqual([['TRANSFER_OUT', into.transactionKey], ['TRANSFER_IN', out.transactionKey]]);
  });

  it('runs a household once when two sweeps reach its whole history at the same time: the other finds nothing to claim', async () => {
    const { into, out, tenantKey } = await transferHalves();
    const record = () => db.em().fork().transactional((tx) => recordTransferMatchingAfterAudienceChange(tx, { tenantKey }));
    await record();
    await record();

    gate.start();
    const first = retryPendingTransferMatches(db.em());
    let second: Awaited<ReturnType<typeof retryPendingTransferMatches>>;
    try {
      await gate.reached;
      // The first sweep holds every entry of the household while it reads its history.
      second = await retryPendingTransferMatches(db.em());
    } finally { gate.release(); }
    const results = [await first.finally(() => { gate.active = false; }), second];

    expect(results).toEqual([{ completed: 1, failed: 0 }, { completed: 0, failed: 0 }]);
    expect(await pairOf(out, into)).toEqual([['TRANSFER_OUT', into.transactionKey], ['TRANSFER_IN', out.transactionKey]]);
    expect(await db.em().count(TransactionAuditLog, { tenantKey: { tenantKey } }, { filters: false })).toBe(2);
  });

  it('lets a categorization that matches inside its own transaction wait for a run in progress before it writes, never deadlocking with it', async () => {
    const { household, into, out, tenantKey } = await transferHalves();
    const groceries = await addCategory(db.em(), household, 'Groceries');
    const viewer = { appuser: household.appuser, tenant: household.tenant };
    const proposal = await createProposal(requestEm(household), viewer, { source: AssistantProposalSource.ASSISTANT }, {
      kind: AssistantProposalKind.CATEGORIZE_TRANSACTIONS,
      payload: { categoryId: groceries.categoryKey, transactionIds: [into.transactionKey] },
    });
    if (proposal.status !== 'proposed') throw new Error('refused');

    gate.start();
    // A sync's run holds the household and is reading when the proposal is applied.
    const sync = syncRun(tenantKey);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const [matched, applied] = await Promise.all([sync, applyProposal(requestEm(household), viewer, proposal.proposal.id)]).finally(() => { gate.active = false; });

    expect(matched.pairsMatched).toBe(1);
    expect(applied.status).toBe('applied');
    expect(await pairOf(out, into)).toEqual([['TRANSFER_OUT', into.transactionKey], ['TRANSFER_IN', out.transactionKey]]);
  });

  function requestEm(household: Household) {
    const fork = db.em();
    setTenantContext(fork, { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey });
    return fork;
  }
});
