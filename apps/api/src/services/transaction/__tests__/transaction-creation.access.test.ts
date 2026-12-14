import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addPartner, addShare, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Transaction } from '@entity/Transaction';
import { ERROR_CODE, ForbiddenError, NotFoundError } from '@utils/errors';

import { transactionCreationService } from '../transaction-creation.service';

/*
 * The creation service checks who may write to the account itself, so a caller that skips the
 * route guards (or runs with no household filter armed, as here) cannot add a row to an account
 * the member may only read, cannot see, or that belongs to another household.
 */
describe('creating a transaction checks the member may write to the account', () => {
  const db = useTestDatabase();

  const create = (household: Household, member: Appuser, account: Account) => transactionCreationService.createTransaction({
    accountId: account.accountKey,
    appuserKey: member.appuserKey,
    enteredByHand: true,
    settlementAmount: 10,
    settlementCurrencyId: household.currency.currencyKey,
    transactionDate: new Date('2026-09-02T00:00:00Z'),
    transactionMerchantName: 'Corner Shop',
    transactionTypeId: household.types.cardPayment.transactionTypeKey,
  });

  const rowsOn = (account: Account) => db.em().count(Transaction, { accountKey: { accountKey: account.accountKey } }, { filters: false });

  it('stores a member\'s entry on a shared account as the account owner\'s row', async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);

    const created = await create(household, member, household.account);

    const stored = await db.em().findOneOrFail(Transaction, { transactionKey: created.transactionKey }, { filters: false });
    expect(stored.appuserKey?.appuserKey).toBe(household.appuser.appuserKey);
  });

  it('refuses a private account shared with the member for viewing only', async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    const readOnly = await addAccount(db.em(), household, { isPrivate: true });
    await addShare(db.em(), household, readOnly, member, 'read');

    await expect(create(household, member, readOnly)).rejects.toMatchObject({ code: ERROR_CODE.ACCOUNT_READ_ONLY });
    await expect(create(household, member, readOnly)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await rowsOn(readOnly)).toBe(0);
  });

  it('refuses a household viewer, whose membership caps them at reading', async () => {
    const household = await seedHousehold(db.em());
    const viewer = await addPartner(db.em(), household, { role: HouseholdRole.VIEWER });

    await expect(create(household, viewer, household.account)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await rowsOn(household.account)).toBe(0);
  });

  it('answers not found for another member\'s private account and for another household\'s account', async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    const ownersPrivate = await addAccount(db.em(), household, { isPrivate: true });
    const neighbour = await seedHousehold(db.em());

    await expect(create(household, member, ownersPrivate)).rejects.toBeInstanceOf(NotFoundError);
    await expect(create(neighbour, neighbour.appuser, household.account)).rejects.toBeInstanceOf(NotFoundError);
    expect(await rowsOn(ownersPrivate)).toBe(0);
    expect(await rowsOn(household.account)).toBe(0);
  });
});
