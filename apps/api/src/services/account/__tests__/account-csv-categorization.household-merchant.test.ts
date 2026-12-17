import { describe, expect, it } from 'vitest';

import { addCategory, addMerchant, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { AppuserMerchantCategory, Source as MappingSource } from '@entity/AppuserMerchantCategory';
import { AppuserTransactionCategory } from '@entity/AppuserTransactionCategory';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import service from '@service/account/account-csv-categorization.service';

/*
 * An imported row stored without a merchant is categorized from the person's mapping for the
 * household's merchant its description names: matched as sync and imports name merchants (case,
 * accents and spacing aside), only a live merchant of the row's own household.
 */
describe('categorizing an imported row with no merchant', () => {
  const db = useTestDatabase();

  async function rowDescribedAs(household: Household, description: string) {
    const em = db.em();
    const row = await addTransaction(em, household, { amount: -12, date: new Date('2026-11-02T00:00:00Z'), status: 'BOOKED' });
    row.descriptionDirty = description;
    await em.flush();
    return row;
  }

  async function mapped(household: Household, merchant: TransactionMerchant) {
    const em = db.em();
    const category = await addCategory(em, household, 'Health');
    em.create(AppuserMerchantCategory, { appuserKey: household.appuser, categoryKey: category, source: MappingSource.USER, transactionMerchantKey: merchant }, { partial: true });
    await em.flush();
    return category;
  }

  const categorize = async (household: Household, row: Awaited<ReturnType<typeof rowDescribedAs>>) => {
    const outcome = await service.categorizeTransaction(db.em(), household.appuser, row);
    const assigned = await db.em().find(AppuserTransactionCategory, { transactionKey: { transactionKey: row.transactionKey } }, { filters: false });
    return { categories: assigned.map((assignment) => assignment.categoryKey.categoryKey), outcome };
  };

  it("uses the household's merchant of the description's name, case, accents and spacing aside", async () => {
    const household = await seedHousehold(db.em());
    const health = await mapped(household, await addMerchant(db.em(), household, 'Farmácia Central'));
    const row = await rowDescribedAs(household, '  FARMACIA   central ');

    await expect(categorize(household, row)).resolves.toEqual({ categories: [health.categoryKey], outcome: { assigned: true, reason: 'user_mapping' } });
  });

  it("never uses another household's merchant, nor a deleted one, of that name", async () => {
    const household = await seedHousehold(db.em());
    const neighbour = await seedHousehold(db.em());
    await mapped(neighbour, await addMerchant(db.em(), neighbour, 'Farmácia Central'));
    const deleted = await addMerchant(db.em(), household, 'Farmácia Central');
    await mapped(household, deleted);
    await db.em().nativeUpdate(TransactionMerchant, { transactionMerchantKey: deleted.transactionMerchantKey }, { deletedAt: new Date() }, { filters: false });
    const row = await rowDescribedAs(household, 'Farmácia Central');

    await expect(categorize(household, row)).resolves.toEqual({ categories: [], outcome: { assigned: false, reason: 'merchant_no_mapping' } });
  });
});
