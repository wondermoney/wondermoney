import type { EntityManager } from '@mikro-orm/postgresql';
import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';

import { addCategory, addMerchant, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { sqlQuery } from '@app/database/sql';
import { AppuserMerchantCategory, Source as MappingSource } from '@entity/AppuserMerchantCategory';
import { AppuserTenant } from '@entity/AppuserTenant';
import type { Category } from '@entity/Category';
import { Rule } from '@entity/Rule';
import { RuleSuggestionDismissal } from '@entity/RuleSuggestionDismissal';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionCategoryStats, Source as VoteSource } from '@entity/TransactionCategoryStats';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionTemplate, TransactionTemplateDirection } from '@entity/TransactionTemplate';
import { fingerprintOf } from '@service/rules/rule-suggestion.service';
import { AUDIT_SOURCE, splitSharedMerchants } from '@service/transaction/household-merchant-split.service';

/*
 * Rows whose merchant belongs to another household (bank sync and imports matched merchants by
 * exact name across households before they named them per household): the same run moves them to
 * the row's own household's merchant of that name. The owning household's merchant and everything
 * of that household stay exactly as they were.
 */

const day = new Date('2026-11-02T00:00:00Z');

describe('re-pointing rows whose merchant belongs to another household', () => {
  const db = useTestDatabase();

  /** Everything of `household` that names `merchant`, and the person's learned signals for it. */
  async function useMerchant(em: EntityManager, household: Household, merchant: TransactionMerchant, category: Category) {
    const live = await addTransaction(em, household, { amount: -20, date: day, merchant, status: 'BOOKED' });
    const deleted = await addTransaction(em, household, { amount: -5, date: day, merchant, status: 'BOOKED' });
    deleted.deletedAt = new Date();
    const template = em.create(TransactionTemplate, { direction: TransactionTemplateDirection.OUT, name: 'Lunch', ownerAppuserKey: household.appuser, position: 0, tenantKey: household.tenant, transactionMerchantKey: merchant }, { partial: true });
    const rule = em.create(Rule, { actions: [{ merchantId: merchant.transactionMerchantKey, type: 'set_merchant' }, { categoryId: category.categoryKey, type: 'set_category' }], conditions: [{ field: 'description', operator: 'contains', value: 'lunch' }], name: 'Lunch', ownerAppuserKey: household.appuser, position: 0, tenantKey: household.tenant }, { partial: true });
    em.create(AppuserMerchantCategory, { appuserKey: household.appuser, categoryKey: category, source: MappingSource.USER, transactionMerchantKey: merchant }, { partial: true });
    em.create(TransactionCategoryStats, { appuserKey: household.appuser, categoryKey: category, count: 3, default: false, source: VoteSource.USER, transactionMerchantKey: merchant }, { partial: true });
    em.create(RuleSuggestionDismissal, { appuserKey: household.appuser, fingerprint: fingerprintOf('merchant', String(merchant.transactionMerchantKey), category.categoryKey) }, { partial: true });
    await em.flush();
    return { deleted, live, rule, template };
  }

  /** The owning household's merchant "Joana Silva" (its website and logo its own choice), used by its own rows and by a second household's. */
  async function merchantOfAnotherHousehold() {
    const em = db.em();
    const owner = await seedHousehold(em);
    const other = await seedHousehold(em);
    const ownerMerchant = await addMerchant(em, owner, 'Joana Silva');
    ownerMerchant.website = 'https://owner.example';
    ownerMerchant.logoUrl = 'https://logos.example/owner.png';
    await em.flush();
    const ownerRows = await useMerchant(em, owner, ownerMerchant, await addCategory(em, owner, 'Childcare'));
    const otherCategory = await addCategory(em, other, 'Cleaning');
    const otherRows = await useMerchant(em, other, ownerMerchant, otherCategory);
    return { other, otherCategory, otherRows, owner, ownerMerchant, ownerRows };
  }

  /** Every row that names a merchant, as stored. */
  async function snapshot() {
    const query = sqlQuery(db.em());
    const read = async (text: string) => (await sql.raw<{ [column: string]: unknown; appuser_key?: number; tenant_key?: null | number }>(text).execute(query)).rows;
    return {
      audit: await read('select count(*) from transaction_audit_log'),
      dismissals: await read('select appuser_key, fingerprint from rule_suggestion_dismissal order by 1, 2'),
      mappings: await read('select appuser_merchant_category_key, appuser_key, transaction_merchant_key, category_key, source, updated_at, deleted_at from appuser_merchant_category order by 1'),
      merchants: await read('select transaction_merchant_key, tenant_key, name, normalized_name, website, logo_url, updated_at, deleted_at from transaction_merchant order by 1'),
      rules: await read('select rule_key, tenant_key, actions, deleted_at from rule order by 1'),
      templates: await read('select transaction_template_key, tenant_key, transaction_merchant_key from transaction_template order by 1'),
      transactions: await read('select transaction_key, tenant_key, transaction_merchant_key, deleted_at from "transaction" order by 1'),
      votes: await read('select transaction_category_stats_key, appuser_key, transaction_merchant_key, count, "default", updated_at, deleted_at from transaction_category_stats order by 1'),
    };
  }

  /** The rows of `tenantKey` in {@link snapshot}, and the merchants it owns: what a run for another household must leave alone. */
  async function householdSnapshot(household: Household) {
    const all = await snapshot();
    const tenantKey = household.tenant.tenantKey;
    const appuserKey = household.appuser.appuserKey;
    return {
      dismissals: all.dismissals.filter((row) => row.appuser_key === appuserKey),
      mappings: all.mappings.filter((row) => row.appuser_key === appuserKey),
      merchants: all.merchants.filter((row) => row.tenant_key === tenantKey),
      rules: all.rules.filter((row) => row.tenant_key === tenantKey),
      templates: all.templates.filter((row) => row.tenant_key === tenantKey),
      transactions: all.transactions.filter((row) => row.tenant_key === tenantKey),
      votes: all.votes.filter((row) => row.appuser_key === appuserKey),
    };
  }

  /** Transactions, templates and rules (deleted ones too) naming a merchant of a household other than their own. */
  async function crossHouseholdReferences(): Promise<number> {
    const query = sqlQuery(db.em());
    const fromRows = await sql<{ count: number | string }>`
      select (select count(*) from "transaction" t join transaction_merchant m using (transaction_merchant_key) where m.tenant_key <> t.tenant_key)
        + (select count(*) from transaction_template tt join transaction_merchant m using (transaction_merchant_key) where m.tenant_key <> tt.tenant_key)
        + (select count(*) from rule r cross join lateral jsonb_array_elements(r.actions) a join transaction_merchant m on m.transaction_merchant_key = (a ->> 'merchantId')::int
           where a ->> 'type' = 'set_merchant' and m.tenant_key <> r.tenant_key) as count`.execute(query);
    return Number(fromRows.rows[0]?.count);
  }

  const merchantOf = async (transaction: Transaction) => (await db.em().findOneOrFail(Transaction, { transactionKey: transaction.transactionKey }, { filters: false })).transactionMerchantKey?.transactionMerchantKey;

  it('writes nothing in a dry run, and reports what it would move', async () => {
    const { other, ownerMerchant } = await merchantOfAnotherHousehold();
    const before = await snapshot();

    const report = await splitSharedMerchants(db.em(), { apply: false });

    expect(await snapshot()).toEqual(before);
    expect(report.households.map((household) => household.tenantKey)).toEqual([other.tenant.tenantKey]);
    expect(report.households[0]?.splits).toEqual([{ action: 'create', dismissals: 1, from: ownerMerchant.transactionMerchantKey, mappings: 1, otherHousehold: true, rules: 1, templates: 1, to: null, transactions: 2, votes: 1 }]);
    expect(report.households[0]?.retired).toEqual([]);
  });

  it('moves the other household\'s transactions (deleted too), template, rule, mappings, votes and dismissals to its own merchant of that name', async () => {
    const { other, otherCategory, otherRows, ownerMerchant } = await merchantOfAnotherHousehold();

    await splitSharedMerchants(db.em(), { apply: true });

    const em = db.em();
    const own = await em.findOneOrFail(TransactionMerchant, { tenantKey: other.tenant }, { filters: false });
    // The name the row's bank text had; the website and logo were the owning household's choices.
    expect([own.name, own.normalizedName, own.website ?? null, own.logoUrl ?? null, own.deletedAt ?? null]).toEqual(['Joana Silva', 'joana silva', null, null, null]);
    const to = own.transactionMerchantKey;
    expect(await merchantOf(otherRows.live)).toBe(to);
    expect(await merchantOf(otherRows.deleted)).toBe(to);
    expect((await em.findOneOrFail(TransactionTemplate, { transactionTemplateKey: otherRows.template.transactionTemplateKey }, { filters: false })).transactionMerchantKey?.transactionMerchantKey).toBe(to);
    expect((await em.findOneOrFail(Rule, { ruleKey: otherRows.rule.ruleKey }, { filters: false })).actions).toEqual([{ merchantId: to, type: 'set_merchant' }, { categoryId: otherCategory.categoryKey, type: 'set_category' }]);
    const mappings = await em.find(AppuserMerchantCategory, { appuserKey: other.appuser, deletedAt: null }, {});
    expect(mappings.map((mapping) => mapping.transactionMerchantKey.transactionMerchantKey)).toEqual([to]);
    const votes = await em.find(TransactionCategoryStats, { appuserKey: other.appuser, deletedAt: null }, {});
    expect(votes.map((vote) => [vote.transactionMerchantKey.transactionMerchantKey, vote.count])).toEqual([[to, 3]]);
    expect(await em.count(RuleSuggestionDismissal, { appuserKey: other.appuser, fingerprint: fingerprintOf('merchant', String(to), otherCategory.categoryKey) })).toBe(1);

    const audit = await em.find(TransactionAuditLog, { source: AUDIT_SOURCE, tenantKey: other.tenant }, { orderBy: { transactionKey: 'ASC' } });
    expect(audit.map((entry) => [entry.transactionKey.transactionKey, entry.changes])).toEqual([otherRows.live, otherRows.deleted].map((row) => [row.transactionKey, { transactionMerchantKey: { from: ownerMerchant.transactionMerchantKey, to } }]));
    expect(await crossHouseholdReferences()).toBe(0);
  });

  it('leaves the owning household\'s merchant and every row of that household as they were', async () => {
    const { owner, ownerMerchant } = await merchantOfAnotherHousehold();
    const before = await householdSnapshot(owner);
    expect(before.merchants).toHaveLength(1);

    const report = await splitSharedMerchants(db.em(), { apply: true });

    expect(report.households.flatMap((household) => household.splits)).toHaveLength(1);
    expect(await householdSnapshot(owner)).toEqual(before);
    expect(await db.em().findOneOrFail(TransactionMerchant, { transactionMerchantKey: ownerMerchant.transactionMerchantKey }, { filters: false })).toMatchObject({ logoUrl: 'https://logos.example/owner.png', name: 'Joana Silva', website: 'https://owner.example' });
    expect(report.households.flatMap((household) => household.retired)).toEqual([]);
    expect(report.unusedRetired).toBe(0);
  });

  it('merges into the household\'s own merchant of that name', async () => {
    const em = db.em();
    const { other, otherRows, ownerMerchant } = await merchantOfAnotherHousehold();
    const otherOwn = await addMerchant(em, other, 'JOANA SILVA');

    const report = await splitSharedMerchants(db.em(), { apply: true });

    expect(report.households[0]?.splits).toMatchObject([{ action: 'merge', from: ownerMerchant.transactionMerchantKey, to: otherOwn.transactionMerchantKey }]);
    expect(await merchantOf(otherRows.live)).toBe(otherOwn.transactionMerchantKey);
    expect(await db.em().count(TransactionMerchant, { tenantKey: other.tenant }, { filters: false })).toBe(1);
  });

  it('moves rows left on a merchant its household has since deleted', async () => {
    const em = db.em();
    const { other, otherRows, ownerMerchant } = await merchantOfAnotherHousehold();
    ownerMerchant.deletedAt = new Date();
    await em.flush();

    await splitSharedMerchants(db.em(), { apply: true });

    const own = await db.em().findOneOrFail(TransactionMerchant, { tenantKey: other.tenant }, { filters: false });
    expect(await merchantOf(otherRows.live)).toBe(own.transactionMerchantKey);
    expect(await crossHouseholdReferences()).toBe(0);
  });

  it('copies, and leaves in place, the learned signals of a person who is a member of both households', async () => {
    const em = db.em();
    const { other, otherCategory, owner, ownerMerchant } = await merchantOfAnotherHousehold();
    // The other household's owner also belongs to the owning household, where that merchant is theirs too.
    em.create(AppuserTenant, { appuserKey: other.appuser, recordActive: true, tenantKey: owner.tenant }, { partial: true });
    await em.flush();

    await splitSharedMerchants(db.em(), { apply: true });

    const own = await db.em().findOneOrFail(TransactionMerchant, { tenantKey: other.tenant }, { filters: false });
    const mappings = await db.em().find(AppuserMerchantCategory, { appuserKey: other.appuser, deletedAt: null }, { orderBy: { transactionMerchantKey: 'ASC' } });
    expect(mappings.map((mapping) => [mapping.transactionMerchantKey.transactionMerchantKey, mapping.categoryKey.categoryKey])).toEqual([[ownerMerchant.transactionMerchantKey, otherCategory.categoryKey], [own.transactionMerchantKey, otherCategory.categoryKey]]);
    const votes = await db.em().find(TransactionCategoryStats, { appuserKey: other.appuser, deletedAt: null }, { orderBy: { transactionMerchantKey: 'ASC' } });
    expect(votes.map((vote) => [vote.transactionMerchantKey.transactionMerchantKey, vote.count])).toEqual([[ownerMerchant.transactionMerchantKey, 3], [own.transactionMerchantKey, 3]]);
  });

  it('finds a household whose only row naming the other household\'s merchant is a rule', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const other = await seedHousehold(em);
    const ownerMerchant = await addMerchant(em, owner, 'Talho');
    const rule = em.create(Rule, { actions: [{ merchantId: ownerMerchant.transactionMerchantKey, type: 'set_merchant' }], conditions: [{ field: 'description', operator: 'contains', value: 'talho' }], name: 'Talho', ownerAppuserKey: other.appuser, position: 0, tenantKey: other.tenant }, { partial: true });
    await em.flush();

    const report = await splitSharedMerchants(db.em(), { apply: true });

    expect(report.households.map((household) => household.tenantKey)).toEqual([other.tenant.tenantKey]);
    const own = await db.em().findOneOrFail(TransactionMerchant, { tenantKey: other.tenant }, { filters: false });
    expect((await db.em().findOneOrFail(Rule, { ruleKey: rule.ruleKey }, { filters: false })).actions).toEqual([{ merchantId: own.transactionMerchantKey, type: 'set_merchant' }]);
    expect(await crossHouseholdReferences()).toBe(0);
  });

  it('moves nothing on a second run', async () => {
    await merchantOfAnotherHousehold();
    await splitSharedMerchants(db.em(), { apply: true });
    expect(await crossHouseholdReferences()).toBe(0);
    const after = await snapshot();

    const again = await splitSharedMerchants(db.em(), { apply: true });

    expect(again.households).toEqual([]);
    expect(await snapshot()).toEqual(after);
  });

  it('touches only the household it is run for', async () => {
    const em = db.em();
    const { other, otherRows, owner, ownerMerchant } = await merchantOfAnotherHousehold();
    const third = await seedHousehold(em);
    const thirdRows = await useMerchant(em, third, ownerMerchant, await addCategory(em, third, 'Home'));
    const untouched = [await householdSnapshot(owner), await householdSnapshot(other)];

    const report = await splitSharedMerchants(db.em(), { apply: true, tenantKey: third.tenant.tenantKey });

    expect(report.households.map((household) => household.tenantKey)).toEqual([third.tenant.tenantKey]);
    expect([await householdSnapshot(owner), await householdSnapshot(other)]).toEqual(untouched);
    expect(await merchantOf(otherRows.live)).toBe(ownerMerchant.transactionMerchantKey);
    const thirdOwn = await db.em().findOneOrFail(TransactionMerchant, { tenantKey: third.tenant }, { filters: false });
    expect([await merchantOf(thirdRows.live), await merchantOf(thirdRows.deleted)]).toEqual([thirdOwn.transactionMerchantKey, thirdOwn.transactionMerchantKey]);
  });
});
