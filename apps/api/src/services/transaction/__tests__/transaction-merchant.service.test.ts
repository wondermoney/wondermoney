import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addMerchant, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { transactionMerchantService } from '@service/transaction/transaction-merchant.service';
import { BadRequestError, NotFoundError } from '@utils/errors';

/*
 * The merchant of a transaction entered by hand: one the household chose by key, or the household's
 * live merchant of the typed name, case, accents and spacing aside, created when it has none. Never
 * another household's merchant, whether named by key or by name.
 */
describe('the merchant a hand-entered transaction gets', () => {
  const db = useTestDatabase();

  const merchantsOf = (household: Household) =>
    db.em().find(TransactionMerchant, { tenantKey: household.tenant }, { filters: false, orderBy: { transactionMerchantKey: 'ASC' } });

  it("uses the household's merchant chosen by key, and answers another household's key as not found", async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const neighbour = await seedHousehold(em);
    const own = await addMerchant(em, household, 'Talho');
    const theirs = await addMerchant(em, neighbour, 'Talho');

    await expect(transactionMerchantService.resolveMerchant({ tenant: household.tenant, transactionMerchantId: own.transactionMerchantKey, viewerAppuserKey: household.appuser.appuserKey }))
      .resolves.toMatchObject({ transactionMerchantKey: own.transactionMerchantKey });
    await expect(transactionMerchantService.resolveMerchant({ tenant: household.tenant, transactionMerchantId: theirs.transactionMerchantKey, viewerAppuserKey: household.appuser.appuserKey }))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it("reuses the household's live merchant of a typed name, case, accents and spacing aside", async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const own = await addMerchant(em, household, 'Farmácia Central');

    const merchant = await transactionMerchantService.resolveMerchant({ tenant: household.tenant, transactionMerchantName: '  FARMACIA   central ', viewerAppuserKey: household.appuser.appuserKey });

    expect(merchant.transactionMerchantKey).toBe(own.transactionMerchantKey);
    expect(await merchantsOf(household)).toHaveLength(1);
  });

  it("creates the household's own merchant for a name only another household has, and leaves theirs alone", async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const neighbour = await seedHousehold(em);
    const theirs = await addMerchant(em, neighbour, 'Joana Silva');

    const merchant = await transactionMerchantService.resolveMerchant({ tenant: household.tenant, transactionMerchantName: '  Joana   Silva ', viewerAppuserKey: household.appuser.appuserKey });

    expect(merchant.transactionMerchantKey).not.toBe(theirs.transactionMerchantKey);
    expect((await merchantsOf(household)).map((row) => [row.name, row.normalizedName, row.deletedAt ?? null])).toEqual([['Joana Silva', 'joana silva', null]]);
    expect((await merchantsOf(neighbour)).map((row) => row.transactionMerchantKey)).toEqual([theirs.transactionMerchantKey]);
  });

  it('creates a live merchant rather than reusing a deleted one of the name', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const deleted = await addMerchant(em, household, 'Quiosque');
    deleted.deletedAt = new Date();
    await em.flush();

    const merchant = await transactionMerchantService.resolveMerchant({ tenant: household.tenant, transactionMerchantName: 'Quiosque', viewerAppuserKey: household.appuser.appuserKey });

    expect(merchant.transactionMerchantKey).not.toBe(deleted.transactionMerchantKey);
    expect(merchant.deletedAt ?? null).toBeNull();
  });

  it('refuses a name with nothing left once normalized, saying why, and no name at all, creating nothing', async () => {
    const em = db.em();
    const household = await seedHousehold(em);

    const unnamed = await transactionMerchantService.resolveMerchant({ tenant: household.tenant, transactionMerchantName: '\u0301 \u0301', viewerAppuserKey: household.appuser.appuserKey }).catch((error: unknown) => error);
    expect(unnamed).toBeInstanceOf(BadRequestError);
    expect((unnamed as Error).message).toMatch(/transactionMerchantName/u);
    expect((unnamed as Error).message).not.toMatch(/must be provided/u);
    await expect(transactionMerchantService.resolveMerchant({ tenant: household.tenant, viewerAppuserKey: household.appuser.appuserKey })).rejects.toBeInstanceOf(BadRequestError);
    expect(await merchantsOf(household)).toEqual([]);
  });
});
