import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it } from 'vitest';

import { addCategory, addMerchant, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Appuser } from '@entity/Appuser';
import { AppuserTransactionCategory } from '@entity/AppuserTransactionCategory';
import type { Category } from '@entity/Category';
import type { Transaction } from '@entity/Transaction';
import { Source as StatsSource } from '@entity/TransactionCategoryStats';
import type { TransactionMerchant } from '@entity/TransactionMerchant';
import accountCsvCategorizationService from '@service/account/account-csv-categorization.service';

import { applyBayesCategorization, prepareBayesCategorization } from '../bayes-categorization.service';
import { incrementMerchantCategoryStat, learnAppuserMerchantCategory } from '../merchant-category-stats.service';
import deterministicCategorizationService from '../transaction-deterministic-categorization.service';

/*
 * Learned categorization (a member's merchant mapping, their top merchant vote, and the local Bayes
 * pass) applies any live category of the row's household, whoever in the household created it, or
 * a system one. A category of another household, or a deleted one, is never applied.
 */
const db = useTestDatabase();

type Signal = 'mapping' | 'vote';

interface World {
  /** A category the person created and then deleted. */
  deleted: Category;
  /** A category of another household. */
  foreign: Category;
  household: Household;
  merchant: TransactionMerchant;
  partner: Appuser;
  /** A live category of the household that the partner created, not the person categorized for. */
  partners: Category;
}

async function categoryOf(transaction: Transaction): Promise<null | string> {
  const assignments = await db.em().find(AppuserTransactionCategory, { deletedAt: null, transactionKey: transaction }, { filters: false, populate: ['categoryKey'] });
  return assignments[0]?.categoryKey.name ?? null;
}

async function newRow(em: EntityManager, world: World): Promise<Transaction> {
  return addTransaction(em, world.household, { amount: -12, date: new Date('2026-06-01T00:00:00Z'), merchant: world.merchant, status: 'BOOKED' });
}

async function seedWorld(em: EntityManager): Promise<World> {
  const household = await seedHousehold(em);
  const partner = await addPartner(em, household);
  const partners = await addCategory(em, household, 'Groceries', undefined, partner);
  const deleted = await addCategory(em, household, 'Old groceries', undefined, household.appuser);
  deleted.deletedAt = new Date();
  const other = await seedHousehold(em);
  const foreign = await addCategory(em, other, 'Their groceries', undefined, other.appuser);
  await em.flush();
  const merchant = await addMerchant(em, household, 'Corner Grocer');
  return { deleted, foreign, household, merchant, partner, partners };
}

/** An active mapping written as it is stored, last changed at `updatedAt`. */
async function addMapping(em: EntityManager, world: World, category: Category, updatedAt: Date): Promise<void> {
  await em.execute(
    `insert into "appuser_merchant_category" ("created_at", "updated_at", "appuser_key", "transaction_merchant_key", "category_key", "source") values (?, ?, ?, ?, ?, 'user')`,
    [updatedAt, updatedAt, world.household.appuser.appuserKey, world.merchant.transactionMerchantKey, category.categoryKey],
  );
}

/** Teach the person, as the app does when they categorize a row: a mapping and a vote, or a vote alone. */
async function teach(em: EntityManager, world: World, category: Category, signal: Signal): Promise<void> {
  if (signal === 'mapping') await learnAppuserMerchantCategory(em, world.household.appuser, world.merchant, category);
  await incrementMerchantCategoryStat(em, world.merchant, category, world.household.appuser);
}

const learnedPaths: { categorize: (em: EntityManager, world: World, row: Transaction) => Promise<unknown>; path: string }[] = [
  {
    // Statement imports (`settleStatementImport`).
    categorize: (em, world, row) => accountCsvCategorizationService.categorizeTransaction(em, world.household.appuser, row),
    path: 'import',
  },
  {
    // Bank sync.
    categorize: (em, world, row) => deterministicCategorizationService.categorizeTransactionDeterministically({ appuser: world.household.appuser, transaction: row }, { em }),
    path: 'sync',
  },
];

describe.each(learnedPaths)('learned categorization on $path', ({ categorize }) => {
  it.each<Signal>(['mapping', 'vote'])('applies a %s to a category another member of the household created', async (signal) => {
    const em = db.em();
    const world = await seedWorld(em);
    await teach(em, world, world.partners, signal);
    const row = await newRow(em, world);

    await categorize(db.em(), world, row);

    expect(await categoryOf(row)).toBe('Groceries');
  });

  it.each<Signal>(['mapping', 'vote'])('never applies a %s to another household\'s category', async (signal) => {
    const em = db.em();
    const world = await seedWorld(em);
    await teach(em, world, world.foreign, signal);
    const row = await newRow(em, world);

    await expect(categorize(db.em(), world, row)).resolves.toMatchObject({ assigned: false });

    expect(await categoryOf(row)).toBeNull();
  });

  it.each<Signal>(['mapping', 'vote'])('never applies a %s to a deleted category', async (signal) => {
    const em = db.em();
    const world = await seedWorld(em);
    await teach(em, world, world.deleted, signal);
    const row = await newRow(em, world);

    await expect(categorize(db.em(), world, row)).resolves.toMatchObject({ assigned: false });

    expect(await categoryOf(row)).toBeNull();
  });

  it.each(['deleted', 'foreign'] as const)('applies the votes of a merchant whose only mapping is to a %s category', async (kind) => {
    const em = db.em();
    const world = await seedWorld(em);
    await learnAppuserMerchantCategory(em, world.household.appuser, world.merchant, world[kind]);
    await incrementMerchantCategoryStat(em, world.merchant, world.partners, world.household.appuser);
    const row = await newRow(em, world);

    await expect(categorize(db.em(), world, row)).resolves.toMatchObject({ assigned: true });

    expect(await categoryOf(row)).toBe('Groceries');
  });

  it('passes over a top vote on a deleted category to the next one', async () => {
    const em = db.em();
    const world = await seedWorld(em);
    await incrementMerchantCategoryStat(em, world.merchant, world.deleted, world.household.appuser, undefined, 5);
    await incrementMerchantCategoryStat(em, world.merchant, world.partners, world.household.appuser);
    const row = await newRow(em, world);

    await expect(categorize(db.em(), world, row)).resolves.toMatchObject({ assigned: true });

    expect(await categoryOf(row)).toBe('Groceries');
  });

  it('counts only the person\'s own votes, not ones from another source', async () => {
    const em = db.em();
    const world = await seedWorld(em);
    const dining = await addCategory(em, world.household, 'Dining', undefined, world.household.appuser);
    await incrementMerchantCategoryStat(em, world.merchant, dining, world.household.appuser, StatsSource.OPENAI, 9);
    await incrementMerchantCategoryStat(em, world.merchant, world.partners, world.household.appuser);
    const row = await newRow(em, world);

    await expect(categorize(db.em(), world, row)).resolves.toMatchObject({ assigned: true, reason: 'stats_top_count' });

    expect(await categoryOf(row)).toBe('Groceries');
  });

  it('applies the vote marked default over a larger pile of votes', async () => {
    const em = db.em();
    const world = await seedWorld(em);
    const dining = await addCategory(em, world.household, 'Dining', undefined, world.household.appuser);
    await incrementMerchantCategoryStat(em, world.merchant, dining, world.household.appuser, undefined, 9);
    await incrementMerchantCategoryStat(em, world.merchant, world.partners, world.household.appuser);
    await em.execute('update "transaction_category_stats" set "default" = true where "category_key" = ?', [world.partners.categoryKey]);
    const row = await newRow(em, world);

    await expect(categorize(db.em(), world, row)).resolves.toMatchObject({ assigned: true, reason: 'stats_default' });

    expect(await categoryOf(row)).toBe('Groceries');
  });

  it('applies the most recently updated of two active mappings', async () => {
    const em = db.em();
    const world = await seedWorld(em);
    const dining = await addCategory(em, world.household, 'Dining', undefined, world.household.appuser);
    // Older data can hold two active mappings for one person and merchant (the write is last-wins now).
    // The newer one is inserted first, so the order of the rows does not decide it.
    await addMapping(em, world, dining, new Date('2026-03-01T00:00:00Z'));
    await addMapping(em, world, world.partners, new Date('2026-01-01T00:00:00Z'));
    const row = await newRow(em, world);

    await expect(categorize(db.em(), world, row)).resolves.toMatchObject({ assigned: true, reason: 'user_mapping' });

    expect(await categoryOf(row)).toBe('Dining');
  });
});

describe('learned categorization on import, for a row without a merchant', () => {
  /** A row whose merchant is not set yet, so the import looks its merchant up by the row's text. */
  async function rowNamed(em: EntityManager, world: World, text: string): Promise<Transaction> {
    const row = await addTransaction(em, world.household, { amount: -12, date: new Date('2026-06-01T00:00:00Z'), status: 'BOOKED' });
    row.description = text;
    await em.flush();
    return row;
  }

  it('finds the household\'s merchant by name and applies the person\'s vote', async () => {
    const em = db.em();
    const world = await seedWorld(em);
    await incrementMerchantCategoryStat(em, world.merchant, world.partners, world.household.appuser);
    const row = await rowNamed(em, world, 'Corner Grocer');

    await accountCsvCategorizationService.categorizeTransaction(db.em(), world.household.appuser, row);

    expect(await categoryOf(row)).toBe('Groceries');
  });

  it('never finds another household\'s merchant by name', async () => {
    const em = db.em();
    const world = await seedWorld(em);
    const other = await seedHousehold(em);
    const theirs = await addMerchant(em, other, 'Faraway Shop');
    // The person's own vote on that merchant (kept from a household they were in before).
    await incrementMerchantCategoryStat(em, theirs, world.partners, world.household.appuser);
    const row = await rowNamed(em, world, 'Faraway Shop');

    await expect(accountCsvCategorizationService.categorizeTransaction(db.em(), world.household.appuser, row)).resolves.toMatchObject({ assigned: false, reason: 'merchant_no_mapping' });

    expect(await categoryOf(row)).toBeNull();
  });
});

describe('local Bayes categorization', () => {
  /** The person's own history: a dozen rows at the merchant in `category`, a dozen fuel rows elsewhere. */
  async function seedHistory(em: EntityManager, world: World, category: Category): Promise<void> {
    const fuel = await addCategory(em, world.household, 'Fuel', undefined, world.household.appuser);
    const station = await addMerchant(em, world.household, 'Fuel Station');
    for (let index = 0; index < 12; index += 1) {
      const date = new Date(Date.UTC(2026, 0, 1 + index));
      await addTransaction(em, world.household, { amount: -(5 + index), category, date, merchant: world.merchant, status: 'BOOKED' });
      await addTransaction(em, world.household, { amount: -(40 + index), category: fuel, date, merchant: station, status: 'BOOKED' });
    }
  }

  async function runBayes(world: World, row: Transaction): Promise<number> {
    const em = db.em();
    const batch = await prepareBayesCategorization(em, { tenantKey: world.household.tenant.tenantKey, viewerAppuserKey: world.household.appuser.appuserKey }, { enabled: true });
    return applyBayesCategorization(em, batch, [row]);
  }

  it('applies a category another member of the household created', async () => {
    const em = db.em();
    const world = await seedWorld(em);
    await seedHistory(em, world, world.partners);
    const row = await newRow(em, world);

    expect(await runBayes(world, row)).toBe(1);
    expect(await categoryOf(row)).toBe('Groceries');
  });

  it('never applies another household\'s category', async () => {
    const em = db.em();
    const world = await seedWorld(em);
    await seedHistory(em, world, world.foreign);
    const row = await newRow(em, world);

    expect(await runBayes(world, row)).toBe(0);
    expect(await categoryOf(row)).toBeNull();
  });

  it('never applies a deleted category', async () => {
    const em = db.em();
    const world = await seedWorld(em);
    await seedHistory(em, world, world.deleted);
    const row = await newRow(em, world);

    expect(await runBayes(world, row)).toBe(0);
    expect(await categoryOf(row)).toBeNull();
  });
});
