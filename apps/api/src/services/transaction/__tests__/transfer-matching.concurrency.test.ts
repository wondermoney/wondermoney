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
  return {
    active: false,
    async meet() {
      arrived += 1;
      if (arrived >= 2) open();
      await Promise.race([opened, new Promise((resolve) => setTimeout(resolve, 1500))]);
    },
    /** Hold the runs that start from now on. */
    start() {
      arrived = 0;
      opened = new Promise<void>((resolve) => { open = resolve; });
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
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import { applyProposal, createProposal } from '@service/assistant-proposal/assistant-proposal.service';

import { reconcileTransfers, rematchTransfersAfterEdit } from '../transfer-matching.service';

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
