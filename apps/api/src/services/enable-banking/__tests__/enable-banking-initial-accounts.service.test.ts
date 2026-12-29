import type { EntityManager } from '@mikro-orm/core';
import { UniqueConstraintViolationException } from '@mikro-orm/core';
import { describe, expect, it, vi } from 'vitest';

import type { EnableBankingConnection } from '@entity/EnableBankingConnection';

import { createInitialEnableBankingAccounts } from '../enable-banking-initial-accounts.service';

const connection = (overrides: { tenantKey?: unknown } = {}) => ({
  appuserKey: { appuserKey: 9 },
  aspspCountry: 'PT',
  aspspName: 'Test Bank',
  enableBankingConnectionKey: 5,
  tenantKey: { tenantKey: 3 },
  ...overrides,
}) as unknown as EnableBankingConnection;

function createEm(overrides: Partial<{ accountType: unknown; currency: unknown; existingAccount: unknown; existingDeleted: unknown; heldElsewhere: unknown; institution: unknown; membership: unknown; persistRejects: unknown[] }> = {}) {
  const flush = vi.fn();
  for (const rejection of overrides.persistRejects ?? []) flush.mockRejectedValueOnce(rejection);
  flush.mockResolvedValue(undefined);
  const em = {
    count: vi.fn().mockResolvedValue(0),
    create: vi.fn((_entity: unknown, data: unknown) => data),
    find: vi.fn().mockResolvedValue([]),
    // No other account is on, or served by, a connection it retires.
    findOne: vi.fn((entity: unknown, where: Record<string, unknown>) => {
      const name = (entity as { name?: string }).name;
      if (name === 'AccountFinancialInstitution') return Object.hasOwn(overrides, 'institution') ? overrides.institution : null;
      if (name === 'AppuserTenant') return Object.hasOwn(overrides, 'membership') ? overrides.membership : { appuserTenantKey: 1 };
      if (name === 'Account' && (where['tenantKey'] as undefined | { $ne?: unknown })?.$ne !== undefined) return overrides.heldElsewhere ?? null;
      if (name === 'AccountType') return Object.hasOwn(overrides, 'accountType') ? overrides.accountType : null;
      if (name === 'Currency') return Object.hasOwn(overrides, 'currency') ? overrides.currency : { code: 'EUR' };
      if (name === 'Account') return Object.hasOwn(where, 'deletedAt') && (where['deletedAt'] as Record<string, unknown> | undefined)?.['$ne'] !== undefined
        ? (Object.hasOwn(overrides, 'existingDeleted') ? overrides.existingDeleted : null)
        : (Object.hasOwn(overrides, 'existingAccount') ? overrides.existingAccount : null);
      return null;
    }),
    findOneOrFail: vi.fn(() => (Object.hasOwn(overrides, 'institution') ? overrides.institution : { id: 'enable_banking:pt:test-bank' })),
    flush,
    getConnection: () => ({ execute: vi.fn().mockResolvedValue([]) }),
    getTransactionContext: vi.fn(),
    isInTransaction: () => true,
    nativeDelete: vi.fn().mockResolvedValue(0),
    persist: vi.fn().mockReturnThis(),
    // One session here: a transaction runs on the same double.
    transactional: vi.fn(<T>(callback: (tx: unknown) => Promise<T>): Promise<T> => callback(em)),
  };
  return em;
}

describe('createInitialEnableBankingAccounts', () => {
  it('throws when the connection has no tenant', async () => {
    const em = createEm();
    await expect(createInitialEnableBankingAccounts(em as unknown as EntityManager, connection({ tenantKey: undefined }), [{ currency: 'EUR', uid: 'acc-1' }])).rejects.toThrow('missing tenant ownership');
  });

  it('refuses when the connection\'s owner is no longer an active member of its household', async () => {
    const em = createEm({ membership: null });
    await expect(createInitialEnableBankingAccounts(em as unknown as EntityManager, connection(), [{ currency: 'EUR', uid: 'acc-1' }])).rejects.toThrow('not an active member of its household');
    expect(em.persist).not.toHaveBeenCalledWith(expect.objectContaining({ accountId: 'acc-1' }));
  });

  it('skips a session account its owner holds in another household, and links the rest', async () => {
    const em = createEm({ heldElsewhere: { accountKey: 7, tenantKey: { tenantKey: 4 } } });
    const findOne = em.findOne.getMockImplementation()!;
    em.findOne.mockImplementation((entity: unknown, where: Record<string, unknown>) => (where['accountId'] === 'acc-2' && (where['tenantKey'] as undefined | { $ne?: unknown })?.$ne !== undefined ? null : findOne(entity, where)));

    const result = await createInitialEnableBankingAccounts(em as unknown as EntityManager, connection(), [{ currency: 'EUR', uid: 'acc-1' }, { currency: 'EUR', uid: 'acc-2' }]);

    expect(result).toMatchObject({ accountsAdded: 1, accountsCreated: 1, accountsSkipped: 1, skippedReasons: ['account acc-1 belongs to another household'] });
    expect(result.accounts.map((account) => account.accountId)).toEqual(['acc-2']);
  });

  it('creates an institution and an account for a valid session account', async () => {
    const em = createEm();
    const result = await createInitialEnableBankingAccounts(em as unknown as EntityManager, connection(), [
      { account_id: { iban: 'PT50000000000000000000000' }, currency: 'EUR', name: 'Checking', uid: 'acc-1' },
    ]);

    expect(result).toMatchObject({ accountsCreated: 1, accountsSkipped: 0 });
    const createdInstitution = (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls.find(([entity]) => (entity as { name?: string }).name === 'AccountFinancialInstitution')?.[1];
    expect(createdInstitution).toMatchObject({ id: 'enable_banking:pt:test-bank', provider: 'enable_banking' });
    expect(result.accounts[0]).toMatchObject({ accountId: 'acc-1', accountName: 'Checking', accountNumber: 'PT50000000000000000000000' });
    expect(result.accounts[0]?.enableBankingConnectionKey).toEqual(connection());
    expect(result.accounts[0]?.tenantKey).toEqual({ tenantKey: 3 });
  });

  it.each([
    ['empty', ''],
    ['whitespace-only', '  '],
  ])('names a session account after its bank when the bank sends an %s name', async (_label, name) => {
    const em = createEm();
    const result = await createInitialEnableBankingAccounts(em as unknown as EntityManager, connection(), [{ currency: 'EUR', name, uid: 'acc-1' }]);
    expect(result.accounts[0]?.accountName).toBe('Test Bank');
  });

  it('types a session account the provider reports as a card', async () => {
    const accountType = { description: 'CREDIT_CARD' };
    const em = createEm({ accountType });
    const result = await createInitialEnableBankingAccounts(em as unknown as EntityManager, connection(), [{ cash_account_type: 'CARD', currency: 'EUR', uid: 'acc-1' }]);
    expect(result.accounts[0]?.accountTypeKey).toBe(accountType);
  });

  it('leaves the type unset when the provider reports a non-card account', async () => {
    const em = createEm({ accountType: { description: 'CREDIT_CARD' } });
    const result = await createInitialEnableBankingAccounts(em as unknown as EntityManager, connection(), [{ cash_account_type: 'CACC', currency: 'EUR', uid: 'acc-1' }]);
    expect(result.accounts[0]?.accountTypeKey).toBeUndefined();
  });

  it('skips a session account with no uid, without failing the batch', async () => {
    const em = createEm();
    const result = await createInitialEnableBankingAccounts(em as unknown as EntityManager, connection(), [{ currency: 'EUR', uid: undefined }, { currency: 'EUR', uid: 'acc-2' }]);
    expect(result.accountsSkipped).toBe(1);
    expect(result.accountsCreated).toBe(1);
    expect(result.skippedReasons[0]).toMatch(/missing uid/);
  });

  it('skips a session account with an unresolvable currency, without failing the batch', async () => {
    const em = createEm({ currency: null });
    const result = await createInitialEnableBankingAccounts(em as unknown as EntityManager, connection(), [{ currency: 'XXX', uid: 'acc-1' }]);
    expect(result.accountsSkipped).toBe(1);
    expect(result.accountsCreated).toBe(0);
    expect(result.skippedReasons[0]).toMatch(/unresolvable currency/);
  });

  it('undeletes a soft-deleted account instead of creating a duplicate', async () => {
    const existingDeleted = { accountId: 'acc-1', accountKey: 9, deletedAt: new Date() };
    const em = createEm({ existingDeleted, institution: { accountFinancialInstitutionKey: 1 } });
    const result = await createInitialEnableBankingAccounts(em as unknown as EntityManager, connection(), [{ currency: 'EUR', uid: 'acc-1' }]);
    expect(result.accountsCreated).toBe(1);
    expect(existingDeleted.deletedAt).toBeUndefined();
  });

  it('reloads and updates on a duplicate-key race instead of failing the batch', async () => {
    const em = createEm({ institution: { accountFinancialInstitutionKey: 1 }, persistRejects: [new UniqueConstraintViolationException(new Error('unique'))] });
    em.findOne.mockImplementation((entity: unknown, where: Record<string, unknown>) => {
      const name = (entity as { name?: string }).name;
      if (name === 'AccountFinancialInstitution') return { accountFinancialInstitutionKey: 1 };
      if (name === 'AppuserTenant') return { appuserTenantKey: 1 };
      if (name === 'Currency') return { code: 'EUR' };
      if (name === 'Account') {
        if (Object.hasOwn(where, 'deletedAt') && (where['deletedAt'] as Record<string, unknown> | undefined)?.['$ne'] !== undefined) return null;
        return { accountId: 'acc-1', accountKey: 42 };
      }
      return null;
    });
    const result = await createInitialEnableBankingAccounts(em as unknown as EntityManager, connection(), [{ currency: 'EUR', uid: 'acc-1' }]);
    expect(result.accountsCreated).toBe(1);
    expect(result.accounts[0]).toMatchObject({ accountKey: 42 });
  });

  it('reuses an already-created institution rather than creating a second one', async () => {
    const em = createEm({ institution: { accountFinancialInstitutionKey: 1 } });
    await createInitialEnableBankingAccounts(em as unknown as EntityManager, connection(), [{ currency: 'EUR', uid: 'acc-1' }, { currency: 'EUR', uid: 'acc-2' }]);
    const institutionCreateCalls = (em.create as unknown as { mock: { calls: [unknown, unknown][] } }).mock.calls.filter(([entity]) => (entity as { name?: string }).name === 'AccountFinancialInstitution');
    expect(institutionCreateCalls).toHaveLength(0);
  });

  it('soft-deletes both the retired EnableBankingConnection and its paired BankConnection on reconnect', async () => {
    const previousBankConnection = { bankConnectionKey: 7, deletedAt: undefined as Date | undefined };
    const previousEnableBankingConnection = {
      bankConnectionKey: previousBankConnection,
      deletedAt: undefined as Date | undefined,
      enableBankingConnectionKey: 4,
    };
    const existingAccount = {
      accountId: 'acc-1',
      accountKey: 99,
      enableBankingConnectionKey: { enableBankingConnectionKey: 4 },
    };
    const em = createEm({ institution: { accountFinancialInstitutionKey: 1 } });
    em.count.mockResolvedValue(0);
    // The new uid names no account; the IBAN finds the one the old connection holds.
    em.find.mockImplementation((_entity: unknown, where: Record<string, unknown>) => Promise.resolve(Object.hasOwn(where, 'accountId') ? [] : [existingAccount]));
    em.findOne.mockImplementation((entity: unknown) => {
      const name = (entity as { name?: string }).name;
      if (name === 'AccountFinancialInstitution') return Promise.resolve({ accountFinancialInstitutionKey: 1 });
      if (name === 'AppuserTenant') return Promise.resolve({ appuserTenantKey: 1 });
      if (name === 'Currency') return Promise.resolve({ code: 'EUR' });
      if (name === 'EnableBankingConnection') return Promise.resolve(previousEnableBankingConnection);
      if (name === 'BankConnection') return Promise.resolve(previousBankConnection);
      return Promise.resolve(null);
    });

    const result = await createInitialEnableBankingAccounts(
      em as unknown as EntityManager,
      connection(),
      [{ account_id: { iban: 'PT50000201231234567890154' }, currency: 'EUR', uid: 'acc-new' }],
    );

    expect(result.connectionsRetired).toBe(1);
    expect(previousEnableBankingConnection.deletedAt).toBeInstanceOf(Date);
    expect(previousBankConnection.deletedAt).toEqual(previousEnableBankingConnection.deletedAt);
  });
});
