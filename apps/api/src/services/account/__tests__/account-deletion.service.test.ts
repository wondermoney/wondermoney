import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authAdminDeleteUser: vi.fn(),
  captureException: vi.fn(),
  deleteBetterAuthUser: vi.fn(),
  execute: vi.fn(),
  find: vi.fn(),
  findOne: vi.fn(),
  flush: vi.fn(),
  getConnection: vi.fn(),
  getReference: vi.fn(() => ({ appuserKey: 7 })),
  getTransactionContext: vi.fn(),
  loggerError: vi.fn(),
  loggerInfo: vi.fn(),
  nativeDelete: vi.fn(),
  nativeUpdate: vi.fn(),
  persist: vi.fn(),
  sendAccountDeletedConfirmationEmail: vi.fn(),
  sendAccountDeletedEmail: vi.fn(),
  transactional: vi.fn(),
}));

vi.mock('@app/database/di', () => ({ DI: { em: { find: mocks.find, findOne: mocks.findOne, flush: mocks.flush, getConnection: () => ({ execute: mocks.execute }), getReference: mocks.getReference, nativeDelete: mocks.nativeDelete, persist: mocks.persist, transactional: mocks.transactional } } }));
vi.mock('@service/auth/better-auth', () => ({ deleteBetterAuthUser: mocks.deleteBetterAuthUser }));
vi.mock('@utils/logger', () => ({ default: { error: mocks.loggerError, info: mocks.loggerInfo, warn: vi.fn() } }));
vi.mock('@entity/Appuser', async (importOriginal) => ({ ...(await importOriginal<object>()), Appuser: () => undefined }));
vi.mock('@entity/AppuserTenant', async (importOriginal) => ({ ...(await importOriginal<object>()), AppuserTenant: () => undefined }));
vi.mock('@entity/AssistantConsent', () => ({ AssistantConsent: () => undefined }));
vi.mock('@entity/EmailNotificationPreference', () => ({ EmailNotificationPreference: () => undefined }));
vi.mock('@entity/NordigenRequisition', () => ({ NordigenRequisition: () => undefined }));
vi.mock('@entity/SentEmail', () => ({ SentEmail: () => undefined }));
// The household locks are a database matter, covered against Postgres in `household-dissolve.concurrency.test.ts`.
vi.mock('../../household/household-membership.service', async (importOriginal) => ({ ...(await importOriginal<object>()), lockHouseholdsOf: vi.fn(() => Promise.resolve()) }));
// Matching after a member leaves is tested through the real database (transfer-matching.audience.test.ts).
vi.mock('@service/transaction/transfer-audience.service', () => ({ recordTransferMatchingAfterAudienceChange: vi.fn(() => Promise.resolve()) }));
vi.mock('../../email/email', () => ({ sendAccountDeletedConfirmationEmail: mocks.sendAccountDeletedConfirmationEmail, sendAccountDeletedEmail: mocks.sendAccountDeletedEmail }));

import { deleteWonderMoneyAccount } from '../account-deletion.service';

describe('deleteWonderMoneyAccount', () => {
  const now = new Date('2026-07-07T12:00:00.000Z');
  const transactionContext = { transaction: 'deletion' };
  let sentEmailQueryWhere: Record<string, unknown> | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    sentEmailQueryWhere = undefined;
    mocks.findOne.mockResolvedValue(null);
    mocks.execute.mockResolvedValue({ accountType: 'regular', deletedAt: null, emailAddress: 'real.user@example.com', firstName: 'Real', language: 'EN' });
    mocks.sendAccountDeletedConfirmationEmail.mockResolvedValue({ providerMessageIds: ['provider-1'], type: 'accepted' });
    mocks.getConnection.mockReturnValue({ execute: mocks.execute });
    mocks.getTransactionContext.mockReturnValue(transactionContext);
    mocks.transactional.mockImplementation((cb: (em: typeof mocks) => unknown) => Promise.resolve(cb(mocks)));
  });

  it('deletes local account data and the better-auth identity', async () => {
    const appuser = {
      appuserKey: 7,
      emailAddress: 'real.user@example.com',
      externalUserId: 'better-auth-user-123',
      firstName: 'Real',
      goalFirstPlanClaimed: true,
      importRecoveryClaimed: true,
      lastActivationEmailAt: new Date('2026-01-04T00:00:00.000Z'),
      lastName: 'User',
      lastUsedOn: '2026-01-02',
      marketingOptIn: new Date('2026-01-01T00:00:00.000Z'),
      marketingOptOut: undefined,
      mobileNumber: '+351912345678',
      mobileNumberPrefix: '+351',
      quietEmailAt: new Date('2026-01-03T00:00:00.000Z'),
      recordActive: true,
    };

    const tenantMembership = { appuserTenantKey: 1, deletedAt: null, recordActive: true, statementPreviewAt: new Date(), tenantKey: { tenantKey: 3 } };
    const requisition = { deletedAt: null, nordigenRequisitionKey: 2, requisitionId: 'req_1' };
    const assistantConsent = { assistantConsentKey: 5, assistantEnabled: true, deletedAt: null, disabledAt: null };
    const retryableSentEmail = { deletedAt: null, sentEmailKey: 6, status: 'failed' };
    const sendingSentEmail = { deletedAt: null, sentEmailKey: 7, status: 'sending' };
    const acceptedFinancialEmail = { deletedAt: null, emailType: 'ba:d:20260718', errorMessage: 'old', metadata: { amount: '100' }, providerMessageIds: ['provider'], providerOutcome: 'accepted', providerRequestStartedAt: now, retryable: false, sentEmailKey: 8, status: 'sent', terminalReason: 'old' };
    const acceptedWelcomeEmail = { deletedAt: null, emailType: 'welcome:v1', providerMessageIds: ['welcome-provider'], providerOutcome: 'accepted', retryable: false, sentEmailKey: 9, status: 'sent' };

    mocks.find.mockImplementation((entity: unknown, where: Record<string, unknown>) => {
      const entityName = (entity as { name: string }).name;

      if (entityName === 'AppuserTenant') return Promise.resolve([tenantMembership]);
      if (entityName === 'NordigenRequisition') return Promise.resolve([requisition]);
      if (entityName === 'AssistantConsent') return Promise.resolve([assistantConsent]);
      if (entityName === 'SentEmail') {
        sentEmailQueryWhere = where;
        return Promise.resolve([retryableSentEmail, sendingSentEmail, acceptedFinancialEmail, acceptedWelcomeEmail]);
      }

      return Promise.resolve([]);
    });

    const result = deleteWonderMoneyAccount(appuser, {
      authAdmin: { deleteUser: mocks.authAdminDeleteUser },
      now,
      sentry: { captureException: mocks.captureException },
    });

    await expect(result).resolves.toBeUndefined();

    expect(appuser).toMatchObject({
      deletedAt: now,
      emailAddress: 'deleted+7@deleted.invalid',
      externalUserId: 'deleted:7',
      firstName: 'Deleted',
      lastName: 'User',
      marketingOptOut: now,
      mobileNumber: null,
      mobileNumberPrefix: null,
      recordActive: false,
    });
    expect(appuser.marketingOptIn).toBeNull();
    expect(appuser.importRecoveryClaimed).toBe(false);
    expect(appuser.lastActivationEmailAt).toBeNull();
    expect(appuser.lastUsedOn).toBeNull();
    expect(appuser.goalFirstPlanClaimed).toBe(false);
    expect(appuser.quietEmailAt).toBeNull();

    expect(tenantMembership).toMatchObject({ deletedAt: now, recordActive: false, statementPreviewAt: null });
    expect(requisition).toMatchObject({ deletedAt: now });
    expect(assistantConsent).toMatchObject({ assistantEnabled: false, deletedAt: now, disabledAt: now });
    expect(retryableSentEmail).toMatchObject({ deletedAt: now });
    expect(sendingSentEmail).toMatchObject({ deletedAt: now });
    expect(acceptedFinancialEmail).toMatchObject({ deletedAt: now, errorMessage: undefined, metadata: undefined, providerMessageIds: undefined, providerOutcome: undefined, providerRequestStartedAt: undefined, retryable: false, terminalReason: undefined });
    expect(acceptedWelcomeEmail).toMatchObject({ deletedAt: now, providerMessageIds: undefined, providerOutcome: undefined });

    expect(mocks.authAdminDeleteUser).toHaveBeenCalledWith('better-auth-user-123');
    expect(mocks.sendAccountDeletedEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        appuserKey: 7,
        deletedAt: now,
        userEmail: 'real.user@example.com',
      }),
    );
    expect(sentEmailQueryWhere).toMatchObject({ $or: expect.arrayContaining([{ status: { $in: ['sending', 'failed', 'unknown'] } }, { emailType: { $like: 'ba:%' } }, { emailType: { $like: 'wi:%' } }, { emailType: { $like: 'welcome:%' } }]) });

    expect(mocks.flush).toHaveBeenCalled();
    expect(mocks.nativeDelete).toHaveBeenCalledWith(expect.any(Function), { appuserKey: appuser });
    expect(mocks.execute).toHaveBeenCalledWith(expect.stringContaining('for update'), [7], 'get', transactionContext);
  });

  it('awaits each transactional lookup before starting the next one', async () => {
    const appuser = {
      appuserKey: 7,
      emailAddress: 'real.user@example.com',
      externalUserId: 'better-auth-user-123',
      recordActive: true,
    };

    const calls: string[] = [];
    let resolveFirstFind!: (value: unknown[]) => void;

    mocks.find.mockImplementationOnce((entity: unknown) => {
      calls.push((entity as { name: string }).name);
      return new Promise((resolve) => {
        resolveFirstFind = resolve;
      });
    });
    mocks.find.mockImplementation((entity: unknown) => {
      calls.push((entity as { name: string }).name);
      return Promise.resolve([]);
    });

    const result = deleteWonderMoneyAccount(appuser, {
      adminEmail: vi.fn(),
      authAdmin: { deleteUser: mocks.authAdminDeleteUser },
      now,
      sentry: { captureException: mocks.captureException },
    });

    await vi.waitFor(() => {
      expect(calls).toEqual(['AppuserTenant']);
    });

    resolveFirstFind([]);
    await expect(result).resolves.toBeUndefined();
    // Owner-deletion teardown adds a Tenant lookup (owned tenants) after the
    // core deletion lookups; no owned tenants in this mock, so no further member finds.
    expect(calls).toEqual(['AppuserTenant', 'NordigenRequisition', 'AssistantConsent', 'TransactionAttachmentUpload', 'SentEmail', 'Tenant']);
  });

  it('logs external cleanup failures but still resolves after deleting the local account', async () => {
    const appuser = {
      appuserKey: 7,
      emailAddress: 'real.user@example.com',
      externalUserId: 'better-auth-user-123',
      marketingOptIn: undefined,
      recordActive: true,
    };

    const tenantMembership = { appuserTenantKey: 1, deletedAt: null, recordActive: true, tenantKey: { tenantKey: 3 } };
    const requisition = { deletedAt: null, nordigenRequisitionKey: 2, requisitionId: 'req_1' };
    const assistantConsent = { assistantConsentKey: 5, assistantEnabled: true, deletedAt: null, disabledAt: null };
    const sentEmail = { deletedAt: null, sentEmailKey: 6, status: 'failed' };

    mocks.find.mockImplementation((entity: unknown, where: Record<string, unknown>) => {
      const entityName = (entity as { name: string }).name;

      if (entityName === 'AppuserTenant') return Promise.resolve([tenantMembership]);
      if (entityName === 'NordigenRequisition') return Promise.resolve([requisition]);
      if (entityName === 'AssistantConsent') return Promise.resolve([assistantConsent]);
      if (entityName === 'SentEmail') {
        sentEmailQueryWhere = where;
        return Promise.resolve([sentEmail]);
      }

      return Promise.resolve([]);
    });
    mocks.authAdminDeleteUser.mockRejectedValueOnce(new Error('better-auth delete down'));

    await expect(
      deleteWonderMoneyAccount(appuser, {
        authAdmin: { deleteUser: mocks.authAdminDeleteUser },
        now,
        sentry: { captureException: mocks.captureException },
      }),
    ).resolves.toBeUndefined();

    expect(appuser).toMatchObject({ deletedAt: now, marketingOptOut: now, recordActive: false });
    expect(appuser.marketingOptIn).toBeNull();
    expect(tenantMembership).toMatchObject({ deletedAt: now, recordActive: false });
    expect(requisition).toMatchObject({ deletedAt: now });
    expect(assistantConsent).toMatchObject({ assistantEnabled: false, deletedAt: now, disabledAt: now });
    expect(sentEmail).toMatchObject({ deletedAt: now });

    expect(mocks.loggerError).toHaveBeenCalled();
    expect(mocks.captureException).toHaveBeenCalledTimes(1);
    expect(sentEmailQueryWhere).toMatchObject({ $or: expect.arrayContaining([{ status: { $in: ['sending', 'failed', 'unknown'] } }, { emailType: { $like: 'ba:%' } }, { emailType: { $like: 'wi:%' } }]) });
    expect(mocks.sendAccountDeletedEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        appuserKey: 7,
        deletedAt: now,
        userEmail: 'real.user@example.com',
      }),
    );
  });
});
