import { QueryOrder } from '@mikro-orm/core';
import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { entityFixture } from '@app/__tests__/__helpers__/entity-fixture';
import { Account } from '@entity/Account';
import { AccountType } from '@entity/AccountType';
import { Appuser } from '@entity/Appuser';
import { Currency } from '@entity/Currency';
import { ForbiddenError, NotFoundError } from '@utils/errors';

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  findOne: vi.fn(),
  getAppuserTenantByAppuser: vi.fn(),
  getUserById: vi.fn(),
  persist: vi.fn(),
}));

// Account access reads the database directly; these controller tests run on a mocked EntityManager.
vi.mock('@service/account/account-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@service/account/account-access')>()),
  accountActor: (req: Request) => ({ appuserKey: req.user?.appuserKey ?? 0, householdRole: req.householdRole, tenantKey: req.tenant?.tenantKey ?? 0 }),
  assertAccountWritable: vi.fn(async () => undefined),
  loadAccountAccess: vi.fn(async () => new Map()),
}));

// The household's members name each account's attribution; this EM double holds none.
// Who stops serving a joint account after a privacy change is tested through the real database (bank-link-existing-account.http.test.ts).
vi.mock('@service/enable-banking/account-standby.service', () => ({ releaseAccountsFromLostAccess: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/household/member-attribution', async (original) => ({ ...(await original<object>()), loadActiveMembers: vi.fn().mockResolvedValue(new Map()) }));
// Matching after a change of who sees an account is tested through the real database (transfer-matching.audience.test.ts).
vi.mock('@service/transaction/transfer-audience.service', () => ({ recordTransferMatchingAfterAudienceChange: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../../app.js', () => {
  const em = {
    find: mocks.find,
    findOne: mocks.findOne,
    getRepository: () => ({
      getAppuserTenantByAppuser: mocks.getAppuserTenantByAppuser,
      getUserById: mocks.getUserById,
    }),
    persist: mocks.persist,
    transactional: <T>(run: (tx: unknown) => Promise<T>) => run(em),
  };
  return { DI: { em } };
});

import { createOfflineAccount, getAccount, getAccounts, getAccountTypes, mapAccountSummary, updateAccount } from '../accounts';

const makeResponse = () => ({ json: vi.fn() }) as unknown as Response;

// Partial relation shapes are intentional: these fixtures only carry the fields the controller
// reads, so typing the override surface loosely avoids a never-cast on every nested relation.
type AccountFixtureOverrides = Partial<
  Omit<Account, 'accountFinancialInstitutionKey' | 'accountOwnerAppuserKey' | 'accountTypeKey' | 'currencyKey' | 'nordigenRequisitionKey' | 'tenantKey'>
> & {
  accountFinancialInstitutionKey?: null | { displayName?: null | string; logoUrl?: null | string; name?: string };
  accountOwnerAppuserKey?: null | { appuserKey?: number; currencyKey?: { code?: string }; firstName?: string };
  accountTypeKey?: null | { description?: string };
  currencyKey?: null | { code?: string };
  nordigenRequisitionKey?: null | { nordigenRequisitionKey?: number; requisitionId?: string };
  tenantKey?: null | { tenantKey?: number };
};

const account = (overrides: AccountFixtureOverrides = {}) => Object.assign(entityFixture(Account, {
  accountFinancialInstitutionKey: undefined,
  accountId: undefined,
  accountKey: 1,
  accountName: 'Cash',
  accountOwnerAppuserKey: entityFixture(Appuser, { currencyKey: entityFixture(Currency, { code: 'EUR' }) }),
  appuserCurrencyBalance: 0,
  balance: 0,
  closed: false,
  currencyKey: entityFixture(Currency, { code: 'EUR' }),
  isJoint: false,
  isPrivate: false,
  nordigenRequisitionKey: undefined,
  refreshedAt: undefined,
}), overrides);

const accountSummaryPopulate = [
  'accountFinancialInstitutionKey',
  'accountTypeKey',
  'currencyKey',
  'accountOwnerAppuserKey',
  'accountOwnerAppuserKey.currencyKey',
  'enableBankingConnectionKey',
  'nordigenRequisitionKey',
];

describe('getAccount', () => {
  beforeEach(() => vi.clearAllMocks());

  it('queries one active account by id and current tenant with summary relations', async () => {
    const user = { appuserKey: 71 };
    const tenant = { tenantKey: 113 };
    mocks.findOne.mockResolvedValue(account({ accountKey: 41 }));
    mocks.find.mockResolvedValue([]);
    const res = makeResponse();

    await getAccount(
      { params: { accountId: '41' }, query: {}, tenant, user } as unknown as Request,
      res,
    );

    expect(mocks.findOne).toHaveBeenCalledWith(
      expect.anything(),
      {
        accountKey: 41,
        deletedAt: undefined,
        tenantKey: tenant,
      },
      { populate: accountSummaryPopulate },
    );
    // Plus the sync-incident lookup (stale-sync + last error) and the pending-sums lookup
    // (available balance).
    expect(mocks.find).toHaveBeenCalledWith(
      expect.anything(),
      { appuserKey: user, deletedAt: undefined },
      { fields: ['errorCode', 'finality', 'requisitionId', 'updatedAt', 'userVisible'], orderBy: { updatedAt: 'DESC' } },
    );
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it('returns the exact shared account summary without leaking entity fields', async () => {
    const fixture = account({
        accountFinancialInstitutionKey: { displayName: null, logoUrl: 'https://legacy.example/logo.svg' },
        accountKey: 41,
        accountName: undefined,
        accountNumber: 'sensitive-account-number',
        accountOwnerAppuserKey: { currencyKey: { code: 'USD' } },
        appuserCurrencyBalance: undefined,
        balance: 0,
        currencyKey: { code: 'GBP' },
        nordigenRequisitionKey: { nordigenRequisitionKey: 9 },
        refreshedAt: new Date('2026-07-18T10:15:00.000Z'),
        tenantKey: { tenantKey: 113 },
    });
    // The card lookup is a second `findOne`; this account is not a card.
    mocks.findOne.mockImplementation((entity: unknown) =>
      (entity as { name?: string }).name === 'CreditCardDetail' ? null : fixture,
    );
    mocks.find.mockResolvedValue([]);
    const res = makeResponse();

    await getAccount(
      {
        params: { accountId: '41' }, query: {},
        tenant: { tenantKey: 113 },
        user: { appuserKey: 71 },
      } as unknown as Request,
      res,
    );

    expect(res.json).toHaveBeenCalledWith({
      account: {
        accountFinancialInstitutionKey: {
          displayName: null,
          logoUrl: 'https://legacy.example/logo.svg',
        },
        accountKey: 41,
        accountName: null,
        accountOwnerAppuserKey: { currencyKey: { code: 'USD' } },
        accountType: null,
        appuserCurrencyAvailableBalance: null,
        appuserCurrencyBalance: null,
        availableBalance: 0,
        balance: 0,
        balanceDerivedAt: null,
        bankUnavailableSince: null,
        closed: false,
        creditCard: null,
        csvImportFormat: 'generic',
        currencyKey: { code: 'GBP' },
        // A foreign balance with no converted amount was not converted.
        attribution: { appuserKey: null, displayName: null },
        expectedBalance: null,
        fxRateDate: null,
        fxStatus: 'missing',
        isJoint: false,
        isOwnedByViewer: false,
        isPrivate: false,
        myAccess: 'write',
        ownerAppuserKey: null,
        ownerFirstName: null,
        refreshedAt: '2026-07-18T10:15:00.000Z',
        source: 'open_banking',
        syncStatus: { hasOpenIncident: false, lastError: null, lastSyncedAt: '2026-07-18T10:15:00.000Z', staleness: 'very_stale' },
      },
      canReviewBankConnection: false,
    });
    const payload = vi.mocked(res.json).mock.calls[0]?.[0] as { account: Record<string, unknown> };
    expect(payload.account).not.toHaveProperty('accountNumber');
    expect(payload.account).not.toHaveProperty('tenantKey');
    expect(payload.account).not.toHaveProperty('nordigenRequisitionKey');
  });

  it.each([
    ['user', { params: { accountId: '41' }, query: {}, tenant: { tenantKey: 113 } }],
    ['tenant', { params: { accountId: '41' }, query: {}, user: { appuserKey: 71 } }],
  ])('rejects when request %s context is absent before querying', async (_context, request) => {
    const res = makeResponse();

    await expect(getAccount(request as unknown as Request, res)).rejects.toThrow(
      'Authenticated user and tenant are required',
    );

    expect(mocks.findOne).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it.each(['nonexistent', 'foreign owner', 'foreign tenant', 'soft-deleted'])
    ('returns the same generic not-found outcome for an invisible %s account', async () => {
      mocks.findOne.mockResolvedValue(null);
      const res = makeResponse();

      const result = getAccount(
        {
          params: { accountId: '41' }, query: {},
          tenant: { tenantKey: 113 },
          user: { appuserKey: 71 },
        } as unknown as Request,
        res,
      );

      await expect(result).rejects.toMatchObject({
        message: 'Account not found',
        name: 'NotFoundError',
        status: 404,
      });
      expect(res.json).not.toHaveBeenCalled();
    });

  it.each([
    account({ currencyKey: { code: '' } }),
    account({ accountOwnerAppuserKey: { currencyKey: { code: '' } } }),
  ])('fails closed without responding when a required currency is unavailable', async (value) => {
    mocks.findOne.mockResolvedValue(value);
    const res = makeResponse();

    await expect(
      getAccount(
        {
          params: { accountId: '41' }, query: {},
          tenant: { tenantKey: 113 },
          user: { appuserKey: 71 },
        } as unknown as Request,
        res,
      ),
    ).rejects.toThrow(/currency relation is unavailable/i);
    expect(res.json).not.toHaveBeenCalled();
  });
});

describe('getAccounts', () => {
  beforeEach(() => vi.clearAllMocks());

  it('scopes the query to current tenant and active rows with deterministic ordering', async () => {
    mocks.find.mockResolvedValue([]);
    const user = { appuserKey: 7, currencyKey: { code: 'EUR' } };
    const tenant = { tenantKey: 11 };
    const req = { query: {}, tenant, user } as unknown as Request;
    const res = makeResponse();

    await getAccounts(req, res);

    expect(mocks.find).toHaveBeenCalledWith(
      expect.anything(),
      { deletedAt: undefined, tenantKey: tenant },
      {
        orderBy: [{ accountName: QueryOrder.ASC }, { accountKey: QueryOrder.ASC }],
        populate: [
          'accountFinancialInstitutionKey',
          'accountTypeKey',
          'currencyKey',
          'accountOwnerAppuserKey',
          'accountOwnerAppuserKey.currencyKey',
          'enableBankingConnectionKey',
          'nordigenRequisitionKey',
        ],
      },
    );
    expect(res.json).toHaveBeenCalledWith({
      accounts: [],
      completeness: { currencyCode: 'EUR', isComplete: true, unconvertedAccounts: 0, unconvertedCurrencies: [] },
      currencyCode: 'EUR',
      totalBalance: 0,
    });
  });

  it.each([
    ['user', { query: {}, tenant: { tenantKey: 11 } }],
    ['tenant', { query: {}, user: { appuserKey: 7 } }],
  ])('rejects when the request is missing %s context before querying', async (_context, request) => {
    const res = makeResponse();

    await expect(getAccounts(request as unknown as Request, res)).rejects.toThrow(
      'Authenticated user and tenant are required',
    );

    expect(mocks.find).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it('returns explicit nullable values, zero balances, and authoritative source kinds', async () => {
    const refreshedAt = new Date('2026-07-17T09:30:00.000Z');
    mocks.find.mockResolvedValue([
      account({
        accountFinancialInstitutionKey: {
          displayName: 'Example Bank',
          logoUrl: undefined,
        },
        accountKey: 2,
        accountName: 'Linked',
        appuserCurrencyBalance: 0,
        balance: 0,
        nordigenRequisitionKey: { nordigenRequisitionKey: 4 },
        refreshedAt,
      }),
      account({
        accountKey: 3,
        accountName: undefined,
        appuserCurrencyBalance: undefined,
        balance: undefined,
      }),
    ]);
    const res = makeResponse();

    await getAccounts(
      { query: {}, tenant: { tenantKey: 11 }, user: { appuserKey: 7, currencyKey: { code: 'EUR' } } } as unknown as Request,
      res,
    );

    expect(res.json).toHaveBeenCalledWith({
      accounts: [
        {
          accountFinancialInstitutionKey: {
            displayName: 'Example Bank',
            logoUrl: null,
          },
          accountKey: 2,
          accountName: 'Linked',
          accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } },
          accountType: null,
          appuserCurrencyAvailableBalance: 0,
          appuserCurrencyBalance: 0,
          attribution: { appuserKey: null, displayName: null },
          availableBalance: 0,
          balance: 0,
          balanceDerivedAt: null,
          bankUnavailableSince: null,
          closed: false,
          creditCard: null,
          csvImportFormat: 'generic',
          currencyKey: { code: 'EUR' },
          expectedBalance: null,
        fxRateDate: null,
          fxStatus: 'exact',
          isJoint: false,
          isOwnedByViewer: false,
          isPrivate: false,
          myAccess: 'write',
          ownerAppuserKey: null,
          ownerFirstName: null,
          refreshedAt: '2026-07-17T09:30:00.000Z',
          source: 'open_banking',
          syncStatus: { hasOpenIncident: false, lastError: null, lastSyncedAt: '2026-07-17T09:30:00.000Z', staleness: 'very_stale' },
        },
        {
          accountFinancialInstitutionKey: null,
          accountKey: 3,
          accountName: null,
          accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } },
          accountType: null,
          appuserCurrencyAvailableBalance: null,
          appuserCurrencyBalance: null,
          attribution: { appuserKey: null, displayName: null },
          availableBalance: null,
          balance: null,
          balanceDerivedAt: null,
          bankUnavailableSince: null,
          closed: false,
          creditCard: null,
          csvImportFormat: 'generic',
          currencyKey: { code: 'EUR' },
          expectedBalance: null,
        fxRateDate: null,
          fxStatus: 'exact',
          isJoint: false,
          isOwnedByViewer: false,
          isPrivate: false,
          myAccess: 'write',
          ownerAppuserKey: null,
          ownerFirstName: null,
          refreshedAt: null,
          source: 'manual',
          syncStatus: null,
        },
      ],
      completeness: { currencyCode: 'EUR', isComplete: false, unconvertedAccounts: 1, unconvertedCurrencies: [] },
      currencyCode: 'EUR',
      totalBalance: 0,
    });
  });

  it('treats a legacy account id without a requisition as open banking', async () => {
    mocks.find.mockResolvedValue([account({ accountId: 'legacy-account', nordigenRequisitionKey: undefined })]);
    const res = makeResponse();

    await getAccounts(
      { query: {}, tenant: { tenantKey: 11 }, user: { appuserKey: 7, currencyKey: { code: 'EUR' } } } as unknown as Request,
      res,
    );

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ accounts: [expect.objectContaining({ source: 'open_banking' })] }));
  });

  it('flags an account with an open sync incident as error even when recently synced', async () => {
    mocks.find
      .mockResolvedValueOnce([
        account({
          accountKey: 5,
          nordigenRequisitionKey: { requisitionId: 'req-1' },
          refreshedAt: new Date(),
          transactionsRefreshedAt: new Date(),
        }),
      ])
      .mockResolvedValueOnce([{ errorCode: null, finality: 'non_terminal', requisitionId: 'req-1', updatedAt: new Date(), userVisible: true }]);
    const res = makeResponse();

    await getAccounts({ query: {}, tenant: { tenantKey: 11 }, user: { appuserKey: 7, currencyKey: { code: 'EUR' } } } as unknown as Request, res);

    const payload = vi.mocked(res.json).mock.calls[0]?.[0] as { accounts: { syncStatus: unknown }[] };
    expect(payload.accounts[0]?.syncStatus).toEqual({ hasOpenIncident: true, lastError: null, lastSyncedAt: expect.any(String), staleness: 'error' });
  });

  it('reports the newest failure for the account connection as lastError', async () => {
    const occurredAt = new Date('2026-07-20T08:00:00.000Z');
    mocks.find
      .mockResolvedValueOnce([
        account({
          accountKey: 6,
          nordigenRequisitionKey: { requisitionId: 'req-2' },
          refreshedAt: new Date(),
          transactionsRefreshedAt: new Date(),
        }),
      ])
      .mockResolvedValueOnce([{ errorCode: 'rate_limited', finality: 'terminal_failure', requisitionId: 'req-2', updatedAt: occurredAt, userVisible: false }]);
    const res = makeResponse();

    await getAccounts({ query: {}, tenant: { tenantKey: 11 }, user: { appuserKey: 7, currencyKey: { code: 'EUR' } } } as unknown as Request, res);

    const payload = vi.mocked(res.json).mock.calls[0]?.[0] as { accounts: { syncStatus: unknown }[] };
    expect(payload.accounts[0]?.syncStatus).toMatchObject({
      lastError: { code: 'rate_limited', occurredAt: occurredAt.toISOString() },
    });
  });

  it.each([
    ['net of pending transactions', undefined, 60],
    ['when the bank already counted the pending transactions', true, 100],
  ])('exposes available balance as the current balance %s', async (_case, balanceIncludesPending, available) => {
    mocks.find
      .mockResolvedValueOnce([account({ accountKey: 8, appuserCurrencyBalance: 100, balance: 100, balanceIncludesPending })]) // accounts
      .mockResolvedValueOnce([]) // open incidents
      .mockResolvedValueOnce([]) // entries waiting for the bank
      .mockResolvedValueOnce([ // pending transactions on account 8
        { accountKey: { accountKey: 8 }, appuserSettlementAmount: -30, settlementAmount: -30 },
        { accountKey: { accountKey: 8 }, appuserSettlementAmount: -10, settlementAmount: -10 },
      ]);
    mocks.findOne.mockResolvedValue({ name: 'PENDING' }); // pending status lookup
    const res = makeResponse();

    await getAccounts({ query: {}, tenant: { tenantKey: 11 }, user: { appuserKey: 7, currencyKey: { code: 'EUR' } } } as unknown as Request, res);

    const payload = vi.mocked(res.json).mock.calls[0]?.[0] as { accounts: { appuserCurrencyAvailableBalance: number; availableBalance: number; balance: number }[] };
    expect(payload.accounts[0]).toMatchObject({ appuserCurrencyAvailableBalance: available, availableBalance: available, balance: 100 });
  });

  it('preserves account and institution name whitespace exactly', () => {
    const summary = mapAccountSummary(
      account({
        accountFinancialInstitutionKey: { displayName: '  Example Bank  ', logoUrl: undefined },
        accountName: '  Cash  ',
      }),
    );

    expect(summary.accountName).toBe('  Cash  ');
    expect(summary.accountFinancialInstitutionKey?.displayName).toBe('  Example Bank  ');
  });

  it('preserves repository order and does not leak entity-only fields', async () => {
    mocks.find.mockResolvedValue([
      account({ accountKey: 9, accountName: 'First', accountNumber: 'secret-1' }),
      account({ accountKey: 4, accountName: 'Second', accountNumber: 'secret-2' }),
    ]);
    const res = makeResponse();

    await getAccounts(
      { query: {}, tenant: { tenantKey: 11 }, user: { appuserKey: 7, currencyKey: { code: 'EUR' } } } as unknown as Request,
      res,
    );

    const payload = vi.mocked(res.json).mock.calls[0]?.[0] as { accounts: Record<string, unknown>[] };
    expect(payload.accounts.map((item) => item['accountKey'])).toEqual([9, 4]);
    expect(payload.accounts[0]).not.toHaveProperty('accountNumber');
    expect(payload.accounts[0]).not.toHaveProperty('tenantKey');
  });
});

describe('mapAccountSummary', () => {
  it.each([
    account({ currencyKey: {} }),
    account({ currencyKey: { code: 'eur' } }),
    account({ currencyKey: { code: 'EURO' } }),
    account({ accountOwnerAppuserKey: { currencyKey: {} } }),
    account({ accountOwnerAppuserKey: { currencyKey: { code: 'usd' } } }),
  ])('fails closed when a required currency relation is unavailable', (value) => {
    expect(() => mapAccountSummary(value)).toThrow(/currency relation is unavailable/i);
  });

  it('keeps an account whose owner was deleted in its own currency, never reading the old owner\'s conversion', () => {
    const summary = mapAccountSummary(account({ accountOwnerAppuserKey: undefined, appuserCurrencyBalance: 999, balance: 300, currencyKey: { code: 'USD' } }));

    expect(summary).toMatchObject({ accountOwnerAppuserKey: { currencyKey: { code: 'USD' } }, appuserCurrencyAvailableBalance: 300, appuserCurrencyBalance: 300, balance: 300, currencyKey: { code: 'USD' } });
  });

  it.each(['', '   '])('sends a blank stored name (%j) as no name, so clients show their unnamed fallback', (accountName) => {
    expect(mapAccountSummary(account({ accountName })).accountName).toBeNull();
  });

  it('says since when the bank no longer gives access to the account, and null while it does', () => {
    expect(mapAccountSummary(account({ bankUnavailableSince: new Date('2026-12-01T06:00:00.000Z') })).bankUnavailableSince).toBe('2026-12-01T06:00:00.000Z');
    expect(mapAccountSummary(account()).bankUnavailableSince).toBeNull();
  });

  // The DTO exposes privacy + ownership so the web can gate the
  // owner-only privacy toggle and surface shared context.
  it('exposes isPrivate, isOwnedByViewer, and ownerFirstName', () => {
    const owned = account({
      accountOwnerAppuserKey: { appuserKey: 7, currencyKey: { code: 'EUR' }, firstName: 'Ana' },
      isPrivate: true,
    });
    const asOwner = mapAccountSummary(owned, {
      lastErrorByRequisitionId: new Map(),
      now: new Date(),
      openIncidentRequisitionIds: new Set(),
      viewerAppuserKey: 7,
    });
    expect(asOwner).toMatchObject({ isOwnedByViewer: true, isPrivate: true, ownerFirstName: 'Ana' });

    const asOther = mapAccountSummary(owned, {
      lastErrorByRequisitionId: new Map(),
      now: new Date(),
      openIncidentRequisitionIds: new Set(),
      viewerAppuserKey: 8,
    });
    expect(asOther.isOwnedByViewer).toBe(false);
  });
});

describe('mapAccountSummary accountType', () => {
  it.each([
    ['a typed account', { description: 'CREDIT_CARD' }, 'CREDIT_CARD'],
    ['an account with no type', undefined, null],
  ] as const)('tells the client the type of %s, so it can pick a glyph', (_kind, accountTypeKey, expected) => {
    expect(mapAccountSummary(account({ accountTypeKey })).accountType).toBe(expected);
  });
});

describe('mapAccountSummary closed', () => {
  it.each([[true], [false]])('tells the client whether the account is closed (%s), so an import does not offer a closed one', (closed) => {
    expect(mapAccountSummary(account({ closed })).closed).toBe(closed);
  });
});

describe('mapAccountSummary csvImportFormat', () => {
  it.each([
    ['a supported bank', { displayName: 'Millennium BCP', name: 'Millennium BCP' }, 'bank'],
    ['an unsupported bank', { displayName: '1822direkt', name: '1822direkt' }, 'generic'],
    ['no financial institution', null, 'generic'],
  ] as const)('tells the web which file %s imports', (_kind, institution, expected) => {
    expect(mapAccountSummary(account({ accountFinancialInstitutionKey: institution })).csvImportFormat).toBe(expected);
  });
});

describe('updateAccount privacy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.persist.mockReturnValue({ flush: vi.fn() });
  });

  it('lets the account owner make it private', async () => {
    const account = { accountName: 'Cash', accountOwnerAppuserKey: { appuserKey: 1 }, isPrivate: false };
    mocks.findOne.mockResolvedValue(account);
    const sendStatus = vi.fn();

    await updateAccount(
      { body: { isPrivate: true }, params: { accountId: '5' }, user: { appuserKey: 1 } } as unknown as Request,
      { sendStatus } as unknown as Response,
    );

    expect(account.isPrivate).toBe(true);
    expect(sendStatus).toHaveBeenCalledWith(200);
  });

  it('forbids a non-owner from changing privacy', async () => {
    const account = { accountName: 'Cash', accountOwnerAppuserKey: { appuserKey: 1 }, isPrivate: false };
    mocks.findOne.mockResolvedValue(account);
    await expect(updateAccount(
      { body: { isPrivate: true }, params: { accountId: '5' }, user: { appuserKey: 2 } } as unknown as Request,
      { sendStatus: vi.fn() } as unknown as Response,
    )).rejects.toBeInstanceOf(ForbiddenError);
    expect(account.isPrivate).toBe(false);
  });
});

// Offline accounts record a type (checking/savings/credit/etc). These tests cover the optional
// `accountTypeId` request field and its wiring into `accountTypeKey`.
describe('createOfflineAccount accountTypeId', () => {
  const currency = { currencyKey: 1 };
  const appuser = { appuserKey: 7, currencyKey: currency };
  const appUserTenant = { appuserKey: { appuserKey: 7 }, tenantKey: { tenantKey: 11 } };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUserById.mockResolvedValue(appuser);
    mocks.getAppuserTenantByAppuser.mockResolvedValue(appUserTenant);
  });

  function captureFirstPersistedAccount() {
    const persisted: Record<string, unknown>[] = [];
    mocks.persist.mockImplementation((account: Record<string, unknown>) => {
      persisted.push(account);
      return { flush: vi.fn().mockResolvedValue(undefined) };
    });
    return persisted;
  }

  it('sets accountTypeKey from a looked-up AccountType when accountTypeId is provided', async () => {
    const accountType = { accountTypeKey: 3, description: 'SAVINGS' };
    mocks.findOne.mockImplementation((Entity: unknown) => (Entity === Currency ? currency : Entity === AccountType ? accountType : null));
    const persisted = captureFirstPersistedAccount();
    const sendStatus = vi.fn();
    const next = vi.fn();

    await createOfflineAccount(
      { body: { accountTypeId: '3', currencyId: 1, currentBalance: 100, name: 'Cash' }, user: { appuserKey: 7 } } as unknown as Request,
      { sendStatus } as unknown as Response,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(sendStatus).toHaveBeenCalledWith(201);
    expect(persisted[0]).toMatchObject({ accountTypeKey: accountType });
  });

  it('leaves accountTypeKey unset when accountTypeId is omitted, preserving existing client behaviour', async () => {
    mocks.findOne.mockImplementation((Entity: unknown) => (Entity === Currency ? currency : null));
    const persisted = captureFirstPersistedAccount();
    const sendStatus = vi.fn();
    const next = vi.fn();

    await createOfflineAccount(
      { body: { currencyId: 1, currentBalance: 100, name: 'Cash' }, user: { appuserKey: 7 } } as unknown as Request,
      { sendStatus } as unknown as Response,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(sendStatus).toHaveBeenCalledWith(201);
    expect(persisted[0]?.['accountTypeKey']).toBeUndefined();
  });

  it('records the typed balance as the opening balance, dated when the account was created', async () => {
    mocks.findOne.mockImplementation((Entity: unknown) => (Entity === Currency ? currency : null));
    const persisted = captureFirstPersistedAccount();
    const before = Date.now();

    await createOfflineAccount(
      { body: { currencyId: 1, currentBalance: 1000, name: 'Savings' }, user: { appuserKey: 7 } } as unknown as Request,
      { sendStatus: vi.fn() } as unknown as Response,
      vi.fn(),
    );

    expect(persisted[0]).toMatchObject({ balance: 1000, openingBalance: 1000 });
    const openingBalanceDate = persisted[0]?.['openingBalanceDate'] as Date;
    expect(openingBalanceDate.getTime()).toBeGreaterThanOrEqual(before);
    expect(openingBalanceDate.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('fails closed with an error and does not persist when accountTypeId matches no seeded AccountType', async () => {
    mocks.findOne.mockImplementation((Entity: unknown) => (Entity === Currency ? currency : Entity === AccountType ? null : null));
    const sendStatus = vi.fn();
    const next = vi.fn();

    await createOfflineAccount(
      { body: { accountTypeId: '999', currencyId: 1, currentBalance: 100, name: 'Cash' }, user: { appuserKey: 7 } } as unknown as Request,
      { sendStatus } as unknown as Response,
      next,
    );

    // An unknown accountTypeId is the client sending a bad id — 404, not a server fault
    // that pages Sentry. It fails closed and persists nothing.
    expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
    expect(sendStatus).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
  });
});

describe('getAccountTypes', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists account types ordered by description, exposing only key and description', async () => {
    mocks.find.mockResolvedValue([
      { accountTypeKey: 1, description: 'CHECKING' },
      { accountTypeKey: 5, description: 'SAVINGS', secretInternalField: 'nope' },
    ]);
    const res = makeResponse();

    await getAccountTypes({} as unknown as Request, res);

    expect(mocks.find).toHaveBeenCalledWith(expect.anything(), {}, { orderBy: { description: QueryOrder.ASC } });
    expect(res.json).toHaveBeenCalledWith({
      accountTypes: [
        { accountTypeKey: 1, description: 'CHECKING' },
        { accountTypeKey: 5, description: 'SAVINGS' },
      ],
    });
    const payload = vi.mocked(res.json).mock.calls[0]?.[0] as { accountTypes: Record<string, unknown>[] };
    expect(payload.accountTypes[1]).not.toHaveProperty('secretInternalField');
  });
});
