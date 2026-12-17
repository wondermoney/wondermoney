import type { EntityManager } from '@mikro-orm/postgresql';
import { sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';

import { addMerchant, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { sqlQuery } from '@app/database/sql';
import { Rule } from '@entity/Rule';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionTemplate, TransactionTemplateDirection } from '@entity/TransactionTemplate';

/*
 * Upgrading to the release that requires every live merchant to have a household. A database on
 * which `split-shared-merchants` (1.31, 1.32) has not finished is refused, with a message telling
 * the operator to run it on the earlier release, and nothing is changed; once it has run, the
 * upgrade goes through and the database refuses a live merchant with no household from then on.
 *
 * The database is built by the real migrations; each test takes the migration back out, writes
 * what an older release could have left, and applies it again as the API does when it starts.
 */

const MIGRATION = 'Migration20261217094018';
const CONSTRAINT = 'transaction_merchant_live_household_check';
const day = new Date('2026-11-02T00:00:00Z');

describe('requiring a household on every live merchant', () => {
  const db = useTestDatabase({ schema: 'migrations' });

  const migrationName = async () => {
    const executed = await db.orm.migrator.getExecuted();
    const all = [...executed.map((migration) => migration.name), ...(await db.orm.migrator.getPending()).map((migration) => migration.name)];
    const name = all.find((candidate) => candidate.replace(/\.[jt]s$/, '') === MIGRATION);
    if (!name) throw new Error(`${MIGRATION} not found`);
    return name;
  };
  const isApplied = async () => (await db.orm.migrator.getExecuted()).some((migration) => migration.name.replace(/\.[jt]s$/, '') === MIGRATION);
  /** The database as the release before this one left it: the migration not yet applied. */
  const beforeUpgrade = async () => {
    await db.orm.migrator.down({ migrations: [await migrationName()] });
    expect(await isApplied()).toBe(false);
  };
  const upgrade = async () => db.orm.migrator.up({ migrations: [await migrationName()] });
  /** The constraint as the database holds it: absent, added but not validated, or validated. */
  const constraintState = async () => {
    const { rows } = await sql<{ convalidated: boolean }>`select convalidated from pg_constraint where conname = ${CONSTRAINT}`.execute(sqlQuery(db.em()));
    if (rows.length === 0) return 'none';
    return rows.length === 1 && rows[0]!.convalidated ? 'valid' : 'not valid';
  };
  /** Every merchant, and what every transaction, template and rule names, as stored. */
  const stored = async () => {
    const read = async (query: ReturnType<typeof sql>) => (await query.execute(sqlQuery(db.em()))).rows;
    return {
      merchants: await read(sql`select transaction_merchant_key, tenant_key, name, deleted_at from transaction_merchant order by 1`),
      rules: await read(sql`select rule_key, tenant_key, actions, deleted_at from rule order by 1`),
      templates: await read(sql`select transaction_template_key, tenant_key, transaction_merchant_key from transaction_template order by 1`),
      transactions: await read(sql`select transaction_key, tenant_key, transaction_merchant_key, deleted_at from "transaction" order by 1`),
    };
  };

  afterEach(async () => {
    // Leave the schema as the migrations build it for the next test, whatever this one did.
    await db.reset();
    if (!(await isApplied())) await upgrade();
  });

  /** A merchant stored with no household, as bank sync and imports stored them before 1.31. */
  async function merchantWithNoHousehold(em: EntityManager, name: string, deleted = false) {
    const merchant = em.create(TransactionMerchant, { deletedAt: deleted ? new Date() : undefined, name, normalizedName: name.toLowerCase() }, { partial: true });
    await em.flush();
    return merchant;
  }

  const template = (em: EntityManager, household: Household, merchant: TransactionMerchant) =>
    em.create(TransactionTemplate, { direction: TransactionTemplateDirection.OUT, name: 'Lunch', ownerAppuserKey: household.appuser, position: 0, tenantKey: household.tenant, transactionMerchantKey: merchant }, { partial: true });
  const rule = (em: EntityManager, household: Household, merchant: TransactionMerchant, deleted = false) =>
    em.create(Rule, { actions: [{ merchantId: merchant.transactionMerchantKey, type: 'set_merchant' }], conditions: [{ field: 'description', operator: 'contains', value: 'lunch' }], deletedAt: deleted ? new Date() : undefined, name: 'Lunch', ownerAppuserKey: household.appuser, position: 0, tenantKey: household.tenant }, { partial: true });

  /** Applies the migration as the API does when it starts, and reports what it left. */
  async function attemptUpgrade() {
    const before = await stored();
    const error = await upgrade().then(() => undefined, (failure: unknown) => failure as Error);
    return { applied: await isApplied(), constraint: await constraintState(), message: error?.message, unchanged: equal(await stored(), before) };
  }
  const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const refusal = (counts: { anotherHousehold: number; noHousehold: number }) => ({
    applied: false,
    constraint: 'none',
    // How many are left, and what to do: run the command on the release before this one, then upgrade again.
    message: expect.stringContaining(`${counts.noHousehold} merchant(s) have no household, and ${counts.anotherHousehold} transaction(s), template(s) or rule(s) use another household's merchant. None of your data was changed. Go back to WonderMoney 1.32 (or 1.31.x), run split-shared-merchants there`),
    unchanged: true,
  });

  it('refuses while a live merchant has no household, used or not, and changes nothing', async () => {
    await beforeUpgrade();
    const em = db.em();
    const household = await seedHousehold(em);
    const shared = await merchantWithNoHousehold(em, 'Joana Silva');
    await merchantWithNoHousehold(em, 'Unused Payee');
    await addTransaction(em, household, { amount: -20, date: day, merchant: shared, status: 'BOOKED' });

    const attempt = await attemptUpgrade();

    expect(attempt).toEqual(refusal({ anotherHousehold: 0, noHousehold: 2 }));
    // Both are merchants the command splits or retires: nothing about ones it leaves.
    expect(attempt.message).not.toContain('running it again does not clear them');
  });

  it('refuses, saying running the command again will not help, while a merchant with no household has no name or only transactions with no household use it', async () => {
    await beforeUpgrade();
    const em = db.em();
    const household = await seedHousehold(em);
    const unnamed = await merchantWithNoHousehold(em, '\u0301 ');
    await addTransaction(em, household, { amount: -20, date: day, merchant: unnamed, status: 'BOOKED' });
    const onRowWithNoHousehold = await merchantWithNoHousehold(em, 'Joana Silva');
    const row = await addTransaction(em, household, { amount: -5, date: day, merchant: onRowWithNoHousehold, status: 'BOOKED' });
    await sql`update "transaction" set tenant_key = null where transaction_key = ${row.transactionKey}`.execute(sqlQuery(db.em()));

    const attempt = await attemptUpgrade();

    expect(attempt).toEqual(refusal({ anotherHousehold: 0, noHousehold: 2 }));
    expect(attempt.message).toContain('Of the merchants with no household, 1 have a name with nothing left once normalized and 1 are used by transactions that belong to no household: split-shared-merchants leaves these as they are, so running it again does not clear them.');
    expect(attempt.message).toContain('https://github.com/wondermoney/wondermoney/issues');
  });

  it.each([
    ['a transaction, deleted ones included', async (em: EntityManager, household: Household, merchant: TransactionMerchant) => {
      const row = await addTransaction(em, household, { amount: -5, date: day, merchant, status: 'BOOKED' });
      row.deletedAt = new Date();
    }],
    ['a template', async (em: EntityManager, household: Household, merchant: TransactionMerchant) => {
      template(em, household, merchant);
      await em.flush();
    }],
    ['a rule, deleted ones included', async (em: EntityManager, household: Household, merchant: TransactionMerchant) => {
      rule(em, household, merchant, true);
      await em.flush();
    }],
  ])("refuses while %s, of one household names another household's merchant, and changes nothing", async (_, use) => {
    await beforeUpgrade();
    const em = db.em();
    const owner = await seedHousehold(em);
    const other = await seedHousehold(em);
    const theirs = await addMerchant(em, owner, 'Joana Silva');
    await addTransaction(em, owner, { amount: -20, date: day, merchant: theirs, status: 'BOOKED' });
    await use(em, other, theirs);
    await em.flush();

    await expect(attemptUpgrade()).resolves.toEqual(refusal({ anotherHousehold: 1, noHousehold: 0 }));
  });

  it('upgrades a database the split has run on, keeping the retired merchants, and refuses a live merchant with no household from then on', async () => {
    await beforeUpgrade();
    const em = db.em();
    const first = await seedHousehold(em);
    const second = await seedHousehold(em);
    // What the split leaves: each household on its own merchant of the name, the shared one retired
    // (soft-deleted, still with no household), and nothing of one household on another's merchant.
    const retired = await merchantWithNoHousehold(em, 'Joana Silva', true);
    for (const household of [first, second]) {
      const own = await addMerchant(em, household, 'Joana Silva');
      await addTransaction(em, household, { amount: -20, date: day, merchant: own, status: 'BOOKED' });
      template(em, household, own);
      rule(em, household, own);
    }
    // A row may still name a retired merchant with no household; that does not hold the upgrade back.
    const onRetired = await addTransaction(em, first, { amount: -7, date: day, merchant: retired, status: 'BOOKED' });
    await em.flush();
    const before = await stored();

    await expect(attemptUpgrade()).resolves.toEqual({ applied: true, constraint: 'valid', message: undefined, unchanged: true });
    expect(before.merchants).toContainEqual(expect.objectContaining({ tenant_key: null, transaction_merchant_key: retired.transactionMerchantKey }));
    expect(before.transactions).toContainEqual(expect.objectContaining({ transaction_key: onRetired.transactionKey, transaction_merchant_key: retired.transactionMerchantKey }));

    const another = db.em();
    another.create(TransactionMerchant, { name: 'New Payee', normalizedName: 'new payee' }, { partial: true });
    await expect(another.flush()).rejects.toThrow(new RegExp(CONSTRAINT, 'u'));
    const deletedOne = db.em();
    deletedOne.create(TransactionMerchant, { deletedAt: new Date(), name: 'Old Payee', normalizedName: 'old payee' }, { partial: true });
    await expect(deletedOne.flush()).resolves.toBeUndefined();
  });
});
