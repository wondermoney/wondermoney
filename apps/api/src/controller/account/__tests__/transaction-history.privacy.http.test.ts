import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addPartner, addShare, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { AccountShare } from '@entity/AccountShare';
import type { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Portfolio } from '@entity/Portfolio';
import type { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';

/*
 * A transaction's history names the accounts a change pointed at: where a person said a transfer
 * went, and the other half of a matched transfer. A member who can see the row but not that
 * account (a partner's private one) gets null in its place, as the row itself shows no destination
 * to them; whoever can see the account gets its key.
 */
describe('a transaction history names only the accounts the viewer can see', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);
  const JULY_10 = new Date('2026-07-10T12:00:00Z');

  async function household() {
    const em = db.em();
    const owner = await seedHousehold(em);
    const partner = await addPartner(em, owner);
    const reader = await addPartner(em, owner);
    const partnerPrivate = await addAccount(em, owner, { isPrivate: true, name: 'Partner private', owner: partner });
    await addShare(em, owner, partnerPrivate, reader, 'read');
    const portfolio = em.create(Portfolio, { currencyKey: owner.currency, name: 'Broker', portfolioOwnerAppuserKey: owner.appuser, tenantKey: owner.tenant }, { partial: true });
    await em.flush();
    // A row on the household's shared account, and its other half on the partner's private one.
    const shared = await addTransaction(em, owner, { amount: -150, appuser: partner, date: JULY_10, status: 'BOOKED' });
    const hiddenHalf = await addTransaction(em, owner, { account: partnerPrivate, amount: 150, appuser: partner, date: JULY_10, status: 'BOOKED' });
    return { hiddenHalf, owner, partner, partnerPrivate, portfolio, reader, shared };
  }

  /** An audit row as the services write it (bypassing the allowlist, which decides what is stored, not what is shown). */
  async function audit(transaction: Transaction, actor: Appuser, changes: Record<string, { from: unknown; to: unknown }>) {
    const em = db.em();
    em.create(TransactionAuditLog, {
      accountKey: transaction.accountKey,
      actorAppuserKey: actor,
      actorType: TransactionAuditActorType.USER,
      appuserKey: actor,
      changes,
      eventType: TransactionAuditEventType.USER_EDIT,
      source: 'user-edit',
      tenantKey: transaction.tenantKey,
      transactionKey: transaction,
    }, { partial: true });
    await em.flush();
  }

  async function changesSeenBy(viewer: Appuser, transaction: Transaction) {
    const response = await http.as(viewer).get(`/v1/account/transaction/${transaction.transactionKey}/history`);
    expect(response.status).toBe(200);
    return (response.body.history as { changes: Record<string, { from: unknown; to: unknown }> }[]).map((entry) => entry.changes);
  }

  it('hides a transfer destination on a private account from a member who cannot see it', async () => {
    const { owner, partner, partnerPrivate, shared } = await household();
    await audit(shared, partner, {
      transactionTypeKey: { from: 'PAYMENT', to: 'TRANSFER_OUT' },
      transferDestination: { from: null, to: { key: partnerPrivate.accountKey, type: 'account' } },
    });

    expect(await changesSeenBy(owner.appuser, shared)).toEqual([
      { transactionTypeKey: { from: 'PAYMENT', to: 'TRANSFER_OUT' }, transferDestination: { from: null, to: null } },
    ]);
  });

  it('hides a destination a member set through the edit from a member who cannot see it, and names it to the rest', async () => {
    const { owner, partner, partnerPrivate, reader, shared } = await household();
    const em = db.em();
    em.create(TransactionType, { displayName: 'Transfer out', name: 'TRANSFER_OUT' }, { partial: true });
    await em.flush();

    // The partner marks the shared row as a transfer into their own private account: the edit writes the audit entry.
    const edit = await http.as(partner).patch(`/v1/account/transaction/${shared.transactionKey}`).send({ transactionType: 'TRANSFER_OUT', transferDestination: { key: partnerPrivate.accountKey, type: 'account' } });
    expect(edit.status).toBe(200);

    const destinationChanges = async (viewer: Appuser) => (await changesSeenBy(viewer, shared)).flatMap((changes) => (changes['transferDestination'] ? [changes['transferDestination']] : []));
    expect(await destinationChanges(owner.appuser)).toEqual([{ from: null, to: null }]);
    expect(await destinationChanges(partner)).toEqual([{ from: null, to: { key: partnerPrivate.accountKey, type: 'account' } }]);
    expect(await destinationChanges(reader)).toEqual([{ from: null, to: { key: partnerPrivate.accountKey, type: 'account' } }]);
  });

  it('names the destination to its owner and to a member it is shared with', async () => {
    const { partner, partnerPrivate, reader, shared } = await household();
    await audit(shared, partner, { transferDestination: { from: { key: partnerPrivate.accountKey, type: 'account' }, to: null } });

    const expected = [{ transferDestination: { from: { key: partnerPrivate.accountKey, type: 'account' }, to: null } }];
    expect(await changesSeenBy(partner, shared)).toEqual(expected);
    expect(await changesSeenBy(reader, shared)).toEqual(expected);
  });

  it('keeps a destination every member can see: a shared account or a portfolio', async () => {
    const { owner, partner, portfolio, shared } = await household();
    const joint = await addAccount(db.em(), owner, { name: 'Joint savings' });
    await audit(shared, partner, { transferDestination: { from: { key: joint.accountKey, type: 'account' }, to: { key: portfolio.portfolioKey, type: 'portfolio' } } });

    expect(await changesSeenBy(owner.appuser, shared)).toEqual([
      { transferDestination: { from: { key: joint.accountKey, type: 'account' }, to: { key: portfolio.portfolioKey, type: 'portfolio' } } },
    ]);
  });

  it('hides the other half of a transfer when it is on an account the member cannot see', async () => {
    const { hiddenHalf, owner, partner, reader, shared } = await household();
    await audit(shared, partner, { transferCounterpartKey: { from: null, to: hiddenHalf.transactionKey } });

    expect(await changesSeenBy(owner.appuser, shared)).toEqual([{ transferCounterpartKey: { from: null, to: null } }]);
    expect(await changesSeenBy(partner, shared)).toEqual([{ transferCounterpartKey: { from: null, to: hiddenHalf.transactionKey } }]);
    expect(await changesSeenBy(reader, shared)).toEqual([{ transferCounterpartKey: { from: null, to: hiddenHalf.transactionKey } }]);
  });

  it('hides the exchange rate of a transfer whose other half is hidden', async () => {
    const { hiddenHalf, owner, partner, shared } = await household();
    await audit(shared, partner, { transferCounterpartKey: { from: null, to: hiddenHalf.transactionKey }, transferExchangeRate: { from: null, to: 1.0842 } });

    expect(await changesSeenBy(owner.appuser, shared)).toEqual([{ transferCounterpartKey: { from: null, to: null }, transferExchangeRate: { from: null, to: null } }]);
    expect(await changesSeenBy(partner, shared)).toEqual([{ transferCounterpartKey: { from: null, to: hiddenHalf.transactionKey }, transferExchangeRate: { from: null, to: 1.0842 } }]);
  });

  it('hides the possible duplicate a row was flagged against when it is on a hidden account', async () => {
    const { hiddenHalf, owner, partner, shared } = await household();
    await audit(shared, partner, { flaggedAgainstTransactionKey: { from: null, to: hiddenHalf.transactionKey }, matchedOn: { from: null, to: 'internalTransactionId' } });

    expect(await changesSeenBy(owner.appuser, shared)).toEqual([{ flaggedAgainstTransactionKey: { from: null, to: null }, matchedOn: { from: null, to: 'internalTransactionId' } }]);
    expect(await changesSeenBy(partner, shared)).toEqual([{ flaggedAgainstTransactionKey: { from: null, to: hiddenHalf.transactionKey }, matchedOn: { from: null, to: 'internalTransactionId' } }]);
  });

  it('stops naming the account to a member whose share was revoked', async () => {
    const { hiddenHalf, partner, partnerPrivate, reader, shared } = await household();
    await audit(shared, partner, {
      transferCounterpartKey: { from: null, to: hiddenHalf.transactionKey },
      transferDestination: { from: null, to: { key: partnerPrivate.accountKey, type: 'account' } },
    });
    const em = db.em();
    const share = await em.findOneOrFail(AccountShare, { accountKey: partnerPrivate, appuserKey: reader }, { filters: false });
    share.deletedAt = new Date();
    await em.flush();

    expect(await changesSeenBy(reader, shared)).toEqual([{ transferCounterpartKey: { from: null, to: null }, transferDestination: { from: null, to: null } }]);
  });

  it('names the account to a household viewer only when it is shared with them', async () => {
    const { owner, partner, partnerPrivate, shared } = await household();
    const viewer = await addPartner(db.em(), owner, { role: HouseholdRole.VIEWER });
    const sharedViewer = await addPartner(db.em(), owner, { role: HouseholdRole.VIEWER });
    await addShare(db.em(), owner, partnerPrivate, sharedViewer, 'read');
    await audit(shared, partner, { transferDestination: { from: null, to: { key: partnerPrivate.accountKey, type: 'account' } } });

    expect(await changesSeenBy(viewer, shared)).toEqual([{ transferDestination: { from: null, to: null } }]);
    expect(await changesSeenBy(sharedViewer, shared)).toEqual([{ transferDestination: { from: null, to: { key: partnerPrivate.accountKey, type: 'account' } } }]);
  });

  it('shows a reference only in the shape it is written in', async () => {
    const { hiddenHalf, partner, partnerPrivate, shared } = await household();
    await audit(shared, partner, {
      flaggedAgainstTransactionKey: { from: { key: hiddenHalf.transactionKey }, to: String(hiddenHalf.transactionKey) },
      transferCounterpartKey: { from: [hiddenHalf.transactionKey], to: hiddenHalf.transactionKey },
      transferDestination: { from: { key: String(partnerPrivate.accountKey), type: 'account' }, to: { key: partnerPrivate.accountKey, name: 'Partner private', type: 'account' } },
    });
    await audit(shared, partner, { transferDestination: { from: partnerPrivate.accountKey, to: { key: partnerPrivate.accountKey, type: 'bank' } } });

    // Even the account's owner gets null for a side in any other shape, and no extra properties.
    expect(await changesSeenBy(partner, shared)).toEqual(expect.arrayContaining([
      {
        flaggedAgainstTransactionKey: { from: null, to: null },
        transferCounterpartKey: { from: null, to: hiddenHalf.transactionKey },
        transferDestination: { from: null, to: { key: partnerPrivate.accountKey, type: 'account' } },
      },
      { transferDestination: { from: null, to: null } },
    ]));
  });

  it('never names an account or a transaction of another household', async () => {
    const { owner, partner, shared } = await household();
    const neighbour = await seedHousehold(db.em());
    const theirs = await addTransaction(db.em(), neighbour, { amount: 150, date: JULY_10, status: 'BOOKED' });
    await audit(shared, partner, {
      transferCounterpartKey: { from: theirs.transactionKey, to: null },
      transferDestination: { from: { key: neighbour.account.accountKey, type: 'account' }, to: null },
    });

    expect(await changesSeenBy(owner.appuser, shared)).toEqual([{ transferCounterpartKey: { from: null, to: null }, transferDestination: { from: null, to: null } }]);
  });

  it('is not found for a member of another household', async () => {
    const { partner, partnerPrivate, shared } = await household();
    await audit(shared, partner, { transferDestination: { from: null, to: { key: partnerPrivate.accountKey, type: 'account' } } });
    const neighbour = await seedHousehold(db.em());

    const response = await http.as(neighbour.appuser).get(`/v1/account/transaction/${shared.transactionKey}/history`);

    expect(response.status).toBe(404);
    expect(JSON.stringify(response.body)).not.toContain(`"key":${partnerPrivate.accountKey}`);
  });
});
