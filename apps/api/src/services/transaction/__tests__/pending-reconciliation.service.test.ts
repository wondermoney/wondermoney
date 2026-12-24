import type { EntityManager } from '@mikro-orm/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Account } from '@entity/Account';
import type { AppuserTenant } from '@entity/AppuserTenant';
import { TransactionAuditEventType } from '@entity/TransactionAuditLog';
import type { TransactionStatus } from '@entity/TransactionStatus';

import { getReconciliationMode, logDryRunPromotions, planPromotions } from '../pending-reconciliation.service';
import { TransactionAuditService } from '../transaction-audit.service';

const base = { counterparty: 'acme', currencyCode: 'EUR', transactionDate: new Date('2026-07-15T00:00:00.000Z') };
const booked = (over: Partial<typeof base> & { settlementAmount: number }) => ({ ...base, ...over });
const pending = (over: Partial<typeof base> & { hidden?: boolean; listed?: boolean; settlementAmount: number; transactionKey: number }) => ({ ...base, ...over });

describe('planPromotions', () => {
  it('plans one promotion when a booked row matches a single stored pending', () => {
    const plan = planPromotions([booked({ settlementAmount: -20 })], [pending({ settlementAmount: -20, transactionKey: 7 })]);
    expect(plan).toEqual([{ amountDifference: 0, bookedIndex: 0, matchPass: 'exact', pendingKey: 7 }]);
  });

  it('plans nothing when no booked row matches any pending', () => {
    expect(planPromotions([booked({ settlementAmount: -20 })], [pending({ settlementAmount: -99, transactionKey: 7 })])).toEqual([]);
  });

  it('consumes a pending so two identical booked rows do not both claim it', () => {
    const plan = planPromotions(
      [booked({ settlementAmount: -20 }), booked({ settlementAmount: -20 })],
      [pending({ settlementAmount: -20, transactionKey: 7 })],
    );
    expect(plan).toEqual([{ amountDifference: 0, bookedIndex: 0, matchPass: 'exact', pendingKey: 7 }]);
  });

  describe('two pendings the bank sent alike', () => {
    const alike = (states: { hidden?: boolean; listed?: boolean }[]) => states.map((state, index) => pending({ ...state, settlementAmount: -20, transactionKey: 7 + index }));
    const taken = (states: Parameters<typeof alike>[0], bookedRows = [booked({ settlementAmount: -20 })]) => planPromotions(bookedRows, alike(states)).map((promotion) => promotion.pendingKey);

    it('book one for each that left the feed, the one that left it first', () => {
      expect(taken([{ listed: false }, { listed: true }])).toEqual([7]);
      expect(taken([{ listed: false }, { listed: false }])).toEqual([8]);
      expect(taken([{ listed: false }, { listed: true }], [booked({ settlementAmount: -20 }), booked({ settlementAmount: -20 })])).toEqual([7]);
    });

    it('are left alone while the bank still lists both, or may do', () => {
      expect(taken([{ listed: true }, { listed: true }])).toEqual([]);
      expect(taken([{}, {}])).toEqual([]);
    });

    it('book the visible one, and never the hidden one', () => {
      const two = [booked({ settlementAmount: -20 }), booked({ settlementAmount: -20 })];
      expect(taken([{ listed: false }, { hidden: true, listed: false }])).toEqual([7]);
      expect(taken([{ listed: true }, { hidden: true, listed: false }], two)).toEqual([7]);
      expect(taken([{ listed: false }, { hidden: true, listed: false }], two)).toEqual([7]);
      expect(taken([{ hidden: true, listed: false }, { hidden: true, listed: false }], two)).toEqual([]);
    });

    it('still book a hidden one that never had a twin', () => {
      expect(taken([{ hidden: true, listed: false }])).toEqual([7]);
    });

    it('are left alone by a booked row dated before them', () => {
      expect(taken([{ listed: false }, { listed: true }], [booked({ settlementAmount: -20, transactionDate: new Date('2026-07-14T00:00:00.000Z') })])).toEqual([]);
    });
  });

  describe('two pendings of one amount and shop on different days', () => {
    const monday = new Date('2026-07-06T00:00:00.000Z');
    const tuesday = new Date('2026-07-07T00:00:00.000Z');
    const wednesday = new Date('2026-07-08T00:00:00.000Z');
    const coffees = (listed: [boolean, boolean]) => [pending({ listed: listed[0], settlementAmount: -1.2, transactionDate: monday, transactionKey: 7 }), pending({ listed: listed[1], settlementAmount: -1.2, transactionDate: tuesday, transactionKey: 8 })];
    const bookedOn = (transactionDate: Date) => booked({ settlementAmount: -1.2, transactionDate });
    const pairs = (rows: Parameters<typeof planPromotions>[0], listed: [boolean, boolean]) => planPromotions(rows, coffees(listed)).map(({ bookedIndex, pendingKey }) => [bookedIndex, pendingKey]);

    it('books the one the bank no longer lists as pending', () => {
      expect(pairs([bookedOn(wednesday)], [false, true])).toEqual([[0, 7]]);
      expect(pairs([bookedOn(wednesday)], [true, false])).toEqual([[0, 8]]);
    });

    it('books both in date order when both left the feed and two rows booked', () => {
      expect(pairs([bookedOn(wednesday), bookedOn(tuesday)], [false, false])).toEqual([[0, 8], [1, 7]]);
    });

    it('never books one pending twice when the booked rows could each be some of three', () => {
      const day = (n: number) => new Date(Date.UTC(2026, 6, n));
      const holds = [1, 5, 9].map((n, index) => pending({ listed: false, settlementAmount: -1.2, transactionDate: day(n), transactionKey: 7 + index }));
      const plan = planPromotions([2, 3, 7, 8].map((n) => bookedOn(day(n))), holds);
      expect(new Set(plan.map((promotion) => promotion.pendingKey)).size).toBe(plan.length);
    });

    it('leaves them alone when nothing tells which one booked', () => {
      expect(pairs([bookedOn(wednesday)], [false, false])).toEqual([]);
      expect(pairs([bookedOn(wednesday)], [true, true])).toEqual([]);
      expect(pairs([bookedOn(wednesday), bookedOn(tuesday)], [true, true])).toEqual([]);
    });
  });

  it('matches each booked row to its own distinct pending', () => {
    const plan = planPromotions(
      [booked({ counterparty: 'a', settlementAmount: -20 }), booked({ counterparty: 'b', settlementAmount: -30 })],
      [pending({ counterparty: 'b', settlementAmount: -30, transactionKey: 8 }), pending({ counterparty: 'a', settlementAmount: -20, transactionKey: 7 })],
    );
    expect(plan).toEqual([
      { amountDifference: 0, bookedIndex: 0, matchPass: 'exact', pendingKey: 7 },
      { amountDifference: 0, bookedIndex: 1, matchPass: 'exact', pendingKey: 8 },
    ]);
  });

  describe('a booked row with a fallback date (a card row whose pending was stored under its booking date)', () => {
    const purchase = new Date('2026-07-06T00:00:00.000Z');
    const bookedOn = new Date('2026-07-15T00:00:00.000Z');

    it('promotes the pending its fallback date matches when its own date matches none', () => {
      const plan = planPromotions(
        [{ ...booked({ settlementAmount: -20, transactionDate: purchase }), fallbackTransactionDate: bookedOn }],
        [pending({ settlementAmount: -20, transactionDate: bookedOn, transactionKey: 7 })],
      );
      expect(plan).toEqual([{ amountDifference: 0, bookedIndex: 0, matchPass: 'exact', pendingKey: 7 }]);
    });

    it('promotes nothing without the fallback date', () => {
      expect(planPromotions([booked({ settlementAmount: -20, transactionDate: purchase })], [pending({ settlementAmount: -20, transactionDate: bookedOn, transactionKey: 7 })])).toEqual([]);
    });

    it('never takes a pending another booked row matched on its own date', () => {
      const plan = planPromotions(
        [{ ...booked({ settlementAmount: -20, transactionDate: purchase }), fallbackTransactionDate: bookedOn }, booked({ settlementAmount: -20, transactionDate: bookedOn })],
        [pending({ settlementAmount: -20, transactionDate: bookedOn, transactionKey: 7 })],
      );
      expect(plan).toEqual([{ amountDifference: 0, bookedIndex: 1, matchPass: 'exact', pendingKey: 7 }]);
    });

    it('leaves a row its own date already matched as it is', () => {
      const plan = planPromotions(
        [{ ...booked({ settlementAmount: -20, transactionDate: purchase }), fallbackTransactionDate: bookedOn }],
        [pending({ settlementAmount: -20, transactionDate: purchase, transactionKey: 7 }), pending({ settlementAmount: -20, transactionDate: bookedOn, transactionKey: 8 })],
      );
      expect(plan).toEqual([{ amountDifference: 0, bookedIndex: 0, matchPass: 'exact', pendingKey: 7 }]);
    });
  });

  it('plans a loose promotion when the amount changed but the merchant normalises the same', () => {
    const plan = planPromotions(
      [booked({ counterparty: 'Cafe Central', settlementAmount: -22 })],
      [pending({ counterparty: 'CAFE CENTRAL LISBOA', settlementAmount: -20, transactionKey: 7 })],
    );
    expect(plan).toEqual([{ amountDifference: 2, bookedIndex: 0, matchPass: 'loose', pendingKey: 7 }]);
  });

  it('leaves two loose candidates alone', () => {
    const plan = planPromotions(
      [booked({ counterparty: 'Cafe Central', settlementAmount: -22 })],
      [
        pending({ counterparty: 'CAFE CENTRAL LISBOA', settlementAmount: -20, transactionKey: 7 }),
        pending({ counterparty: 'CAFE CENTRAL PORTO', settlementAmount: -21, transactionKey: 8 }),
      ],
    );
    expect(plan).toEqual([]);
  });

  it('runs the exact pass over every booked row before the loose pass', () => {
    const plan = planPromotions(
      [
        booked({ counterparty: 'Cafe Central', settlementAmount: -22 }),
        booked({ counterparty: 'Cafe Central', settlementAmount: -20 }),
      ],
      [pending({ counterparty: 'Cafe Central', settlementAmount: -20, transactionKey: 7 })],
    );
    expect(plan).toEqual([{ amountDifference: 0, bookedIndex: 1, matchPass: 'exact', pendingKey: 7 }]);
  });
});

describe('getReconciliationMode', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('defaults to apply (live) and honours dry_run / off', () => {
    vi.stubEnv('TRANSACTION_PENDING_RECONCILIATION', '');
    expect(getReconciliationMode()).toBe('apply');
    vi.stubEnv('TRANSACTION_PENDING_RECONCILIATION', 'dry_run');
    expect(getReconciliationMode()).toBe('dry_run');
    vi.stubEnv('TRANSACTION_PENDING_RECONCILIATION', 'off');
    expect(getReconciliationMode()).toBe('off');
  });
});

describe('logDryRunPromotions', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('logs a PENDING_PROMOTED intent for each planned promotion without mutating the pending row', async () => {
    const auditSpy = vi.spyOn(TransactionAuditService, 'log').mockResolvedValue(null);
    const storedPending = {
      appuserKey: { appuserKey: 9 },
      settlementAmount: -20,
      settlementCurrencyKey: { code: 'EUR' },
      tenantKey: { tenantKey: 3 },
      transactionDate: new Date('2026-07-15T00:00:00.000Z'),
      transactionKey: 7,
    };
    const em = { find: vi.fn().mockResolvedValue([storedPending]) };

    const plan = await logDryRunPromotions(em as unknown as EntityManager, {
      account: { accountKey: 5 } as unknown as Account,
      bookedRows: [{ counterparty: 'acme', currencyCode: 'EUR', settlementAmount: -20, transactionDate: new Date('2026-07-16T00:00:00.000Z') }],
      pendingStatus: {} as unknown as TransactionStatus,
      ruleWritten: () => Promise.resolve(new Map()),
      tenant: { tenantKey: { tenantKey: 3 } } as unknown as AppuserTenant,
    });

    expect(plan).toEqual([{ amountDifference: 0, bookedIndex: 0, matchPass: 'exact', pendingKey: 7 }]);
    expect(auditSpy).toHaveBeenCalledTimes(1);
    expect(auditSpy.mock.calls[0]?.[1]).toMatchObject({
      changes: {
        amountDifference: { from: null, to: 0 },
        matchPass: { from: null, to: 'exact' },
      },
      eventType: TransactionAuditEventType.PENDING_PROMOTED,
      transactionKey: 7,
    });
    // Dry-run: the pending row's status is untouched.
    expect(storedPending.settlementAmount).toBe(-20);
  });

  it('plans with what the bank still lists and what the person hid, as the live sync does', async () => {
    vi.spyOn(TransactionAuditService, 'log').mockResolvedValue(null);
    const storedPending = (transactionKey: number, hidden: boolean) => ({ hidden, settlementAmount: -20, settlementCurrencyKey: { code: 'EUR' }, transactionDate: base.transactionDate, transactionKey });
    const em = { find: vi.fn().mockResolvedValue([storedPending(7, false), storedPending(8, true)]) };
    const planned = (listedKeys: number[]) => logDryRunPromotions(em as unknown as EntityManager, {
      account: { accountKey: 5 } as unknown as Account,
      bookedRows: [booked({ settlementAmount: -20 })],
      isListed: (row) => listedKeys.includes(row.transactionKey),
      pendingStatus: {} as unknown as TransactionStatus,
      ruleWritten: () => Promise.resolve(new Map()),
      tenant: { tenantKey: { tenantKey: 3 } } as unknown as AppuserTenant,
    });

    expect((await planned([7, 8])).map((promotion) => promotion.pendingKey)).toEqual([]);
    expect((await planned([7])).map((promotion) => promotion.pendingKey)).toEqual([7]);
  });

  it('records the loose pass and amount difference in the audit intent', async () => {
    const auditSpy = vi.spyOn(TransactionAuditService, 'log').mockResolvedValue(null);
    const storedPending = {
      appuserKey: { appuserKey: 9 },
      settlementAmount: -20,
      settlementCurrencyKey: { code: 'EUR' },
      tenantKey: { tenantKey: 3 },
      transactionDate: new Date('2026-07-15T00:00:00.000Z'),
      transactionKey: 7,
      transactionMerchantKey: { name: 'CAFE CENTRAL LISBOA' },
    };
    const em = { find: vi.fn().mockResolvedValue([storedPending]) };

    const plan = await logDryRunPromotions(em as unknown as EntityManager, {
      account: { accountKey: 5 } as unknown as Account,
      bookedRows: [{ counterparty: 'Cafe Central', currencyCode: 'EUR', settlementAmount: -22, transactionDate: new Date('2026-07-16T00:00:00.000Z') }],
      pendingStatus: {} as unknown as TransactionStatus,
      ruleWritten: () => Promise.resolve(new Map()),
      tenant: { tenantKey: { tenantKey: 3 } } as unknown as AppuserTenant,
    });

    expect(plan).toEqual([{ amountDifference: 2, bookedIndex: 0, matchPass: 'loose', pendingKey: 7 }]);
    expect(auditSpy.mock.calls[0]?.[1]).toMatchObject({
      changes: {
        amountDifference: { from: null, to: 2 },
        matchPass: { from: null, to: 'loose' },
        settlementAmount: { from: -20, to: -22 },
      },
    });
  });

  it('compares a pending by the name the bank gave it, not the merchant a rule or a person renamed it to', async () => {
    vi.spyOn(TransactionAuditService, 'log').mockResolvedValue(null);
    const renamed = { bankMerchantName: 'ACME STORE', settlementAmount: -20, settlementCurrencyKey: { code: 'EUR' }, transactionDate: new Date('2026-07-15T00:00:00.000Z'), transactionKey: 7, transactionMerchantKey: { name: 'Groceries' } };
    const em = { find: vi.fn().mockResolvedValue([renamed]) };

    const plan = await logDryRunPromotions(em as unknown as EntityManager, {
      account: { accountKey: 5 } as unknown as Account,
      bookedRows: [{ counterparty: 'Acme Store', currencyCode: 'EUR', settlementAmount: -22, transactionDate: new Date('2026-07-16T00:00:00.000Z') }],
      pendingStatus: {} as unknown as TransactionStatus,
      tenant: { tenantKey: { tenantKey: 3 } } as unknown as AppuserTenant,
    });

    expect(plan).toEqual([{ amountDifference: 2, bookedIndex: 0, matchPass: 'loose', pendingKey: 7 }]);
  });

  it('never throws and returns [] when the pending lookup fails', async () => {
    const em = { find: vi.fn().mockRejectedValue(new Error('db down')) };
    await expect(
      logDryRunPromotions(em as unknown as EntityManager, { account: { accountKey: 5 } as unknown as Account, bookedRows: [], pendingStatus: {} as unknown as TransactionStatus, tenant: {} as unknown as AppuserTenant }),
    ).resolves.toEqual([]);
  });
});
