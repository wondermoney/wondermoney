import type { EntityManager } from '@mikro-orm/postgresql';
import { sql } from 'kysely';
import { describe, expect, it, vi } from 'vitest';

// The real lookup, which a test can precede with a write from elsewhere (a sync naming the merchant first).
vi.mock('@service/transaction/household-merchant', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@service/transaction/household-merchant')>();
  return { ...actual, resolveHouseholdMerchant: vi.fn(actual.resolveHouseholdMerchant) };
});

import { addCategory, addMerchant, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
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
import { resolveHouseholdMerchant } from '@service/transaction/household-merchant';
import { AUDIT_SOURCE, splitSharedMerchants } from '@service/transaction/household-merchant-split.service';

/*
 * Splitting the merchants with no household into each household's own, on a real database: every
 * table that names a merchant moves to the household's merchant, an existing one of the same name
 * absorbs it, a dry run writes nothing, a second run moves nothing, and one household's run never
 * reaches another's rows.
 */

const day = new Date('2026-11-02T00:00:00Z');

describe('splitting shared merchants per household', () => {
  const db = useTestDatabase();

  async function sharedMerchant(em: EntityManager, name: string, website?: string): Promise<TransactionMerchant> {
    const merchant = em.create(TransactionMerchant, { name, website }, { partial: true });
    await em.flush();
    return merchant;
  }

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

  /** Every row that names a merchant, as stored: what a dry run must leave exactly as it was. */
  async function snapshot() {
    const query = sqlQuery(db.em());
    const read = async (text: string) => (await sql.raw(text).execute(query)).rows;
    return {
      audit: await read('select count(*) from transaction_audit_log'),
      dismissals: await read('select appuser_key, fingerprint from rule_suggestion_dismissal order by 1, 2'),
      mappings: await read('select appuser_merchant_category_key, transaction_merchant_key, category_key, deleted_at from appuser_merchant_category order by 1'),
      merchants: await read('select transaction_merchant_key, tenant_key, name, website, deleted_at from transaction_merchant order by 1'),
      rules: await read('select rule_key, actions from rule order by 1'),
      templates: await read('select transaction_template_key, transaction_merchant_key from transaction_template order by 1'),
      transactions: await read('select transaction_key, transaction_merchant_key from "transaction" order by 1'),
      votes: await read('select transaction_category_stats_key, transaction_merchant_key, count, deleted_at from transaction_category_stats order by 1'),
    };
  }

  /** Two households paying the same person, bank-synced under one shared merchant; the second already has its own merchant of that name. */
  async function twoHouseholdsSharingOneMerchant() {
    const em = db.em();
    const shared = await sharedMerchant(em, 'Joana Silva', 'https://joana.example');
    const first = await seedHousehold(em);
    const second = await seedHousehold(em);
    const firstCategory = await addCategory(em, first, 'Childcare');
    const secondCategory = await addCategory(em, second, 'Cleaning');
    const firstRows = await useMerchant(em, first, shared, firstCategory);
    const secondRows = await useMerchant(em, second, shared, secondCategory);
    const secondOwn = await addMerchant(em, second, 'JOANA SILVA');
    secondOwn.website = 'https://second-household.example';
    em.create(AppuserMerchantCategory, { appuserKey: second.appuser, categoryKey: secondCategory, source: MappingSource.USER, transactionMerchantKey: secondOwn }, { partial: true });
    em.create(TransactionCategoryStats, { appuserKey: second.appuser, categoryKey: secondCategory, count: 2, default: false, source: VoteSource.USER, transactionMerchantKey: secondOwn }, { partial: true });
    await em.flush();
    // The household's own mapping is the older choice; the one learned on the shared merchant the later.
    await sql`update appuser_merchant_category set updated_at = case when transaction_merchant_key = ${secondOwn.transactionMerchantKey} then '2026-01-01T00:00:00Z'::timestamptz else '2026-06-01T00:00:00Z'::timestamptz end`.execute(sqlQuery(em));
    return { first, firstCategory, firstRows, second, secondCategory, secondOwn, secondRows, shared };
  }

  const merchantOf = async (transaction: Transaction) => (await db.em().findOneOrFail(Transaction, { transactionKey: transaction.transactionKey }, { filters: false })).transactionMerchantKey?.transactionMerchantKey;

  it('writes nothing in a dry run, and reports what it would move', async () => {
    const { first, second, secondOwn, shared } = await twoHouseholdsSharingOneMerchant();
    const before = await snapshot();

    const report = await splitSharedMerchants(db.em(), { apply: false });

    expect(await snapshot()).toEqual(before);
    const byHousehold = new Map(report.households.map((household) => [household.tenantKey, household]));
    expect(byHousehold.get(first.tenant.tenantKey)?.splits).toEqual([{ action: 'create', dismissals: 1, from: shared.transactionMerchantKey, mappings: 1, otherHousehold: false, rules: 1, templates: 1, to: null, transactions: 2, votes: 1 }]);
    expect(byHousehold.get(second.tenant.tenantKey)?.splits).toEqual([{ action: 'merge', dismissals: 1, from: shared.transactionMerchantKey, mappings: 1, otherHousehold: false, rules: 1, templates: 1, to: secondOwn.transactionMerchantKey, transactions: 2, votes: 1 }]);
    expect(report.households.flatMap((household) => household.retired)).toEqual([shared.transactionMerchantKey]);
  });

  it('gives a household with no merchant of that name its own copy, and moves every row that named the shared one onto it', async () => {
    const { first, firstCategory, firstRows, shared } = await twoHouseholdsSharingOneMerchant();

    await splitSharedMerchants(db.em(), { apply: true });

    const em = db.em();
    const own = await em.findOneOrFail(TransactionMerchant, { normalizedName: 'joana silva', tenantKey: first.tenant }, { filters: false });
    expect(own).toMatchObject({ name: 'Joana Silva', website: 'https://joana.example' });
    expect(own.transactionMerchantKey).not.toBe(shared.transactionMerchantKey);
    const to = own.transactionMerchantKey;
    expect(await merchantOf(firstRows.live)).toBe(to);
    expect(await merchantOf(firstRows.deleted)).toBe(to);
    expect((await em.findOneOrFail(TransactionTemplate, { transactionTemplateKey: firstRows.template.transactionTemplateKey }, { filters: false })).transactionMerchantKey?.transactionMerchantKey).toBe(to);
    expect((await em.findOneOrFail(Rule, { ruleKey: firstRows.rule.ruleKey }, { filters: false })).actions).toEqual([{ merchantId: to, type: 'set_merchant' }, { categoryId: firstCategory.categoryKey, type: 'set_category' }]);
    expect(await em.count(AppuserMerchantCategory, { appuserKey: first.appuser, deletedAt: null, transactionMerchantKey: { transactionMerchantKey: to } })).toBe(1);
    expect((await em.findOneOrFail(TransactionCategoryStats, { appuserKey: first.appuser, deletedAt: null, transactionMerchantKey: { transactionMerchantKey: to } })).count).toBe(3);
    expect(await em.count(RuleSuggestionDismissal, { appuserKey: first.appuser, fingerprint: fingerprintOf('merchant', String(to), firstCategory.categoryKey) })).toBe(1);

    const audit = await em.find(TransactionAuditLog, { source: AUDIT_SOURCE, tenantKey: first.tenant }, { orderBy: { transactionKey: 'ASC' } });
    expect(audit.map((entry) => [entry.transactionKey.transactionKey, entry.changes])).toEqual([firstRows.live, firstRows.deleted].map((row) => [row.transactionKey, { transactionMerchantKey: { from: shared.transactionMerchantKey, to } }]));
  });

  it('merges into the household\'s own merchant of that name, which keeps its website, adds up votes and keeps the later mapping', async () => {
    const { second, secondCategory, secondOwn, secondRows } = await twoHouseholdsSharingOneMerchant();

    await splitSharedMerchants(db.em(), { apply: true });

    const em = db.em();
    const to = secondOwn.transactionMerchantKey;
    expect(await merchantOf(secondRows.live)).toBe(to);
    expect(await em.count(TransactionMerchant, { tenantKey: second.tenant }, { filters: false })).toBe(1);
    expect((await em.findOneOrFail(TransactionMerchant, { transactionMerchantKey: to }, { filters: false })).website).toBe('https://second-household.example');
    const votes = await em.find(TransactionCategoryStats, { appuserKey: second.appuser, deletedAt: null }, {});
    expect(votes.map((vote) => [vote.transactionMerchantKey.transactionMerchantKey, vote.categoryKey.categoryKey, vote.count])).toEqual([[to, secondCategory.categoryKey, 5]]);
    const mappings = await em.find(AppuserMerchantCategory, { appuserKey: second.appuser, deletedAt: null }, {});
    expect(mappings.map((mapping) => [mapping.transactionMerchantKey.transactionMerchantKey, mapping.categoryKey.categoryKey])).toEqual([[to, secondCategory.categoryKey]]);
    // The later of the two mappings (the one learned on the shared merchant) is the one that stands.
    expect(mappings[0]?.updatedAt.toISOString()).toBe('2026-06-01T00:00:00.000Z');
  });

  it('splits a merchant two households used into two, and retires it once nothing uses it', async () => {
    const { first, second, shared } = await twoHouseholdsSharingOneMerchant();

    await splitSharedMerchants(db.em(), { apply: true });

    const em = db.em();
    const firstOwn = await em.findOneOrFail(TransactionMerchant, { tenantKey: first.tenant }, { filters: false });
    const secondOwn = await em.findOneOrFail(TransactionMerchant, { tenantKey: second.tenant }, { filters: false });
    expect(firstOwn.transactionMerchantKey).not.toBe(secondOwn.transactionMerchantKey);
    const used = await sql<{ tenant_key: number; transaction_merchant_key: number }>`select distinct tenant_key, transaction_merchant_key from "transaction" order by 1`.execute(sqlQuery(em));
    expect(used.rows).toEqual([
      { tenant_key: first.tenant.tenantKey, transaction_merchant_key: firstOwn.transactionMerchantKey },
      { tenant_key: second.tenant.tenantKey, transaction_merchant_key: secondOwn.transactionMerchantKey },
    ]);
    expect((await em.findOneOrFail(TransactionMerchant, { transactionMerchantKey: shared.transactionMerchantKey }, { filters: false })).deletedAt).toBeInstanceOf(Date);
  });

  it('moves nothing on a second run', async () => {
    await twoHouseholdsSharingOneMerchant();
    await splitSharedMerchants(db.em(), { apply: true });
    const after = await snapshot();

    const again = await splitSharedMerchants(db.em(), { apply: true });

    expect(again.households).toEqual([]);
    expect(again.unusedRetired).toBe(0);
    expect(await snapshot()).toEqual(after);
  });

  it('never touches another household\'s rows when run for one', async () => {
    const { first, second, secondOwn, secondRows, shared } = await twoHouseholdsSharingOneMerchant();
    const secondBefore = async () => {
      const em = db.em();
      return {
        mappings: (await em.find(AppuserMerchantCategory, { appuserKey: second.appuser }, { orderBy: { appuserMerchantCategoryKey: 'ASC' } })).map((row) => [row.transactionMerchantKey.transactionMerchantKey, row.deletedAt ?? null]),
        merchant: await em.findOneOrFail(TransactionMerchant, { transactionMerchantKey: secondOwn.transactionMerchantKey }, { filters: false }).then((row) => [row.name, row.website, row.deletedAt ?? null]),
        rule: (await em.findOneOrFail(Rule, { ruleKey: secondRows.rule.ruleKey }, { filters: false })).actions,
        transactions: [await merchantOf(secondRows.live), await merchantOf(secondRows.deleted)],
        votes: (await em.find(TransactionCategoryStats, { appuserKey: second.appuser }, { orderBy: { transactionCategoryStatsKey: 'ASC' } })).map((row) => [row.transactionMerchantKey.transactionMerchantKey, row.count, row.deletedAt ?? null]),
      };
    };
    const before = await secondBefore();

    const report = await splitSharedMerchants(db.em(), { apply: true, tenantKey: first.tenant.tenantKey });

    expect(report.households.map((household) => household.tenantKey)).toEqual([first.tenant.tenantKey]);
    expect(await secondBefore()).toEqual(before);
    expect(before.transactions).toEqual([shared.transactionMerchantKey, shared.transactionMerchantKey]);
    // The second household still uses it: it stays.
    expect((await db.em().findOneOrFail(TransactionMerchant, { transactionMerchantKey: shared.transactionMerchantKey }, { filters: false })).deletedAt ?? null).toBeNull();
    expect(report.households[0]?.retired).toEqual([]);
  });

  it('keeps a shared merchant another household\'s transactions still use', async () => {
    const em = db.em();
    const shared = await sharedMerchant(em, 'Talho Ribeiro');
    const household = await seedHousehold(em);
    const other = await seedHousehold(em);
    await addTransaction(em, household, { amount: -1, date: day, merchant: shared, status: 'BOOKED' });
    await addTransaction(em, other, { amount: -1, date: day, merchant: shared, status: 'BOOKED' });

    const dryRun = await splitSharedMerchants(db.em(), { apply: false, tenantKey: household.tenant.tenantKey });
    const applied = await splitSharedMerchants(db.em(), { apply: true, tenantKey: household.tenant.tenantKey });

    expect([dryRun.households[0]?.retired, applied.households[0]?.retired]).toEqual([[], []]);
    expect((await db.em().findOneOrFail(TransactionMerchant, { transactionMerchantKey: shared.transactionMerchantKey }, { filters: false })).deletedAt ?? null).toBeNull();
  });

  it('gives shared merchants whose names differ only in case one household merchant', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const upper = await sharedMerchant(em, 'MERCADO CENTRAL');
    const lower = await sharedMerchant(em, 'Mercado Central');
    const a = await addTransaction(em, household, { amount: -1, date: day, merchant: upper, status: 'BOOKED' });
    const b = await addTransaction(em, household, { amount: -2, date: day, merchant: lower, status: 'BOOKED' });

    const report = await splitSharedMerchants(db.em(), { apply: true });

    expect(report.households[0]?.splits.map((split) => split.action)).toEqual(['create', 'merge']);
    expect(await merchantOf(a)).toBe(await merchantOf(b));
    expect(await db.em().count(TransactionMerchant, { tenantKey: household.tenant }, { filters: false })).toBe(1);
  });

  it('copies the mappings and votes of a person active in two households to each household\'s merchant', async () => {
    const em = db.em();
    const first = await seedHousehold(em);
    const second = await seedHousehold(em);
    const person = await addPartner(em, first);
    em.create(AppuserTenant, { appuserKey: person, recordActive: true, tenantKey: second.tenant }, { partial: true });
    const shared = await sharedMerchant(em, 'Ginásio');
    const category = await addCategory(em, first, 'Gym');
    await addTransaction(em, first, { amount: -30, date: day, merchant: shared, status: 'BOOKED' });
    await addTransaction(em, second, { amount: -30, date: day, merchant: shared, status: 'BOOKED' });
    em.create(AppuserMerchantCategory, { appuserKey: person, categoryKey: category, source: MappingSource.USER, transactionMerchantKey: shared }, { partial: true });
    em.create(TransactionCategoryStats, { appuserKey: person, categoryKey: category, count: 4, default: false, source: VoteSource.USER, transactionMerchantKey: shared }, { partial: true });
    await em.flush();

    const report = await splitSharedMerchants(db.em(), { apply: true });

    expect(report.households.map((household) => household.splits[0]?.mappings)).toEqual([1, 1]);
    const own = await Promise.all([first, second].map((household) => db.em().findOneOrFail(TransactionMerchant, { tenantKey: household.tenant }, { filters: false })));
    const mappings = await db.em().find(AppuserMerchantCategory, { appuserKey: person, deletedAt: null }, { orderBy: { transactionMerchantKey: 'ASC' } });
    const votes = await db.em().find(TransactionCategoryStats, { appuserKey: person, deletedAt: null }, { orderBy: { transactionMerchantKey: 'ASC' } });
    const ownKeys = own.map((merchant) => merchant.transactionMerchantKey);
    expect(mappings.map((mapping) => mapping.transactionMerchantKey.transactionMerchantKey).filter((key) => ownKeys.includes(key)).sort()).toEqual([...ownKeys].sort());
    expect(votes.filter((vote) => ownKeys.includes(vote.transactionMerchantKey.transactionMerchantKey)).map((vote) => vote.count)).toEqual([4, 4]);
  });

  it('moves a household whose only rows naming the shared merchant are deleted, so nothing is left on a retired merchant', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const shared = await sharedMerchant(em, 'Deleted payee');
    const category = await addCategory(em, household, 'Old');
    const { deleted, live, rule, template } = await useMerchant(em, household, shared, category);
    live.deletedAt = new Date();
    rule.deletedAt = new Date();
    template.deletedAt = new Date();
    await em.flush();

    const report = await splitSharedMerchants(db.em(), { apply: true });

    expect(report.households[0]?.splits).toMatchObject([{ action: 'create_deleted', rules: 0, templates: 1, transactions: 2 }]);
    const own = await db.em().findOneOrFail(TransactionMerchant, { tenantKey: household.tenant }, { filters: false });
    expect([await merchantOf(live), await merchantOf(deleted)]).toEqual([own.transactionMerchantKey, own.transactionMerchantKey]);
    expect((await db.em().findOneOrFail(TransactionTemplate, { transactionTemplateKey: template.transactionTemplateKey }, { filters: false })).transactionMerchantKey?.transactionMerchantKey).toBe(own.transactionMerchantKey);
    expect((await db.em().findOneOrFail(Rule, { ruleKey: rule.ruleKey }, { filters: false })).actions[0]).toEqual({ merchantId: own.transactionMerchantKey, type: 'set_merchant' });
    expect(report.households[0]?.retired).toEqual([shared.transactionMerchantKey]);
    const left = await sql<{ count: number | string }>`
      select (select count(*) from "transaction" where transaction_merchant_key = ${shared.transactionMerchantKey})
        + (select count(*) from transaction_template where transaction_merchant_key = ${shared.transactionMerchantKey}) as count`.execute(sqlQuery(db.em()));
    expect(Number(left.rows[0]?.count)).toBe(0);
  });

  it('moves a household whose only row naming the shared merchant is a deleted transaction', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const shared = await sharedMerchant(em, 'Deleted payee');
    const row = await addTransaction(em, household, { amount: -1, date: day, merchant: shared, status: 'BOOKED' });
    row.deletedAt = new Date();
    await em.flush();

    await splitSharedMerchants(db.em(), { apply: true });

    const own = await db.em().findOneOrFail(TransactionMerchant, { tenantKey: household.tenant }, { filters: false });
    expect(await merchantOf(row)).toBe(own.transactionMerchantKey);
  });

  it('reports a merge when the household\'s merchant of that name appears between its read and the move', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const shared = await sharedMerchant(em, 'Quiosque');
    await addTransaction(em, household, { amount: -1, date: day, merchant: shared, status: 'BOOKED' });
    const actual = await vi.importActual<typeof import('@service/transaction/household-merchant')>('@service/transaction/household-merchant');
    vi.mocked(resolveHouseholdMerchant).mockImplementationOnce(async (tx, tenantKey, name) => {
      await sql`insert into transaction_merchant (created_at, updated_at, name, normalized_name, tenant_key) values (now(), now(), 'QUIOSQUE', 'quiosque', ${tenantKey})`.execute(sqlQuery(tx as EntityManager));
      return actual.resolveHouseholdMerchant(tx, tenantKey, name);
    });

    const report = await splitSharedMerchants(db.em(), { apply: true });

    expect(report.households[0]?.splits).toMatchObject([{ action: 'merge' }]);
    expect(await db.em().count(TransactionMerchant, { tenantKey: household.tenant }, { filters: false })).toBe(1);
  });

  it('merges a shared merchant only deleted rows name into a live household merchant of that name', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const own = await addMerchant(em, household, 'Padaria');
    const onlyDeleted = await sharedMerchant(em, 'PADARIA');
    const deletedRow = await addTransaction(em, household, { amount: -1, date: day, merchant: onlyDeleted, status: 'BOOKED' });
    deletedRow.deletedAt = new Date();
    // A second household names it live and one of the same name only in deleted rows: both end on one live merchant.
    const other = await seedHousehold(em);
    const deletedShared = await sharedMerchant(em, 'MERCEARIA');
    const liveShared = await sharedMerchant(em, 'Mercearia');
    await addTransaction(em, other, { amount: -1, date: day, merchant: deletedShared, status: 'BOOKED' }).then((row) => { row.deletedAt = new Date(); });
    const liveRow = await addTransaction(em, other, { amount: -1, date: day, merchant: liveShared, status: 'BOOKED' });
    await em.flush();

    const report = await splitSharedMerchants(db.em(), { apply: true });

    expect(report.households.map((household) => household.splits.map((split) => split.action))).toEqual([['merge'], ['create', 'merge']]);
    expect(await merchantOf(deletedRow)).toBe(own.transactionMerchantKey);
    const otherMerchants = await db.em().find(TransactionMerchant, { tenantKey: other.tenant }, { filters: false });
    expect(otherMerchants.map((merchant) => merchant.deletedAt ?? null)).toEqual([null]);
    expect(await merchantOf(liveRow)).toBe(otherMerchants[0]?.transactionMerchantKey);
  });

  it('counts only live rules, and rewrites deleted ones too', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const shared = await sharedMerchant(em, 'Papelaria');
    const category = await addCategory(em, household, 'Office');
    const { rule } = await useMerchant(em, household, shared, category);
    const deletedRule = em.create(Rule, { actions: [{ merchantId: shared.transactionMerchantKey, type: 'set_merchant' }], conditions: [{ field: 'description', operator: 'contains', value: 'paper' }], deletedAt: new Date(), name: 'Old', ownerAppuserKey: household.appuser, position: 1, tenantKey: household.tenant }, { partial: true });
    await em.flush();

    const report = await splitSharedMerchants(db.em(), { apply: true });

    expect(report.households[0]?.splits[0]?.rules).toBe(1);
    const to = report.households[0]?.splits[0]?.to;
    for (const key of [rule.ruleKey, deletedRule.ruleKey]) {
      expect((await db.em().findOneOrFail(Rule, { ruleKey: key }, { filters: false })).actions[0]).toEqual({ merchantId: to, type: 'set_merchant' });
    }
  });

  it('gives the household\'s copy the shared merchant\'s logo only when it is the only household naming it', async () => {
    const em = db.em();
    const alone = await seedHousehold(em);
    const first = await seedHousehold(em);
    const second = await seedHousehold(em);
    const ownLogo = await sharedMerchant(em, 'Florista');
    ownLogo.logoUrl = 'https://logos.example/florista.png';
    const sharedLogo = await sharedMerchant(em, 'Talho');
    sharedLogo.logoUrl = 'https://logos.example/talho.png';
    await em.flush();
    await addTransaction(em, alone, { amount: -1, date: day, merchant: ownLogo, status: 'BOOKED' });
    await addTransaction(em, first, { amount: -1, date: day, merchant: sharedLogo, status: 'BOOKED' });
    await addTransaction(em, second, { amount: -1, date: day, merchant: sharedLogo, status: 'BOOKED' });

    // One household at a time: the second run, which finds it the only one left, still does not take it.
    for (const household of [alone, first, second]) await splitSharedMerchants(db.em(), { apply: true, tenantKey: household.tenant.tenantKey });

    const logoOf = async (household: Household) => (await db.em().findOneOrFail(TransactionMerchant, { tenantKey: household.tenant }, { filters: false })).logoUrl ?? null;
    expect(await logoOf(alone)).toBe('https://logos.example/florista.png');
    expect([await logoOf(first), await logoOf(second)]).toEqual([null, null]);
  });

  it('leaves a shared merchant with no name once normalized as it is, and splits the household\'s others', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const nameless = await sharedMerchant(em, '́');
    const named = await sharedMerchant(em, 'Livraria');
    const left = await addTransaction(em, household, { amount: -1, date: day, merchant: nameless, status: 'BOOKED' });
    const moved = await addTransaction(em, household, { amount: -1, date: day, merchant: named, status: 'BOOKED' });

    const dryRun = await splitSharedMerchants(db.em(), { apply: false });
    const report = await splitSharedMerchants(db.em(), { apply: true });

    expect([dryRun.unusedRetired, report.unusedRetired]).toEqual([0, 0]);
    expect(report.households[0]).toMatchObject({ unnamed: [nameless.transactionMerchantKey] });
    expect(report.households[0]?.failure).toBeUndefined();
    expect(await merchantOf(left)).toBe(nameless.transactionMerchantKey);
    expect(await merchantOf(moved)).not.toBe(named.transactionMerchantKey);
  });

  it('reports a household that fails, leaves it as it was, and splits the others', async () => {
    const em = db.em();
    const broken = await seedHousehold(em);
    const fine = await seedHousehold(em);
    const shared = await sharedMerchant(em, 'Livraria');
    const brokenRow = await addTransaction(em, broken, { amount: -1, date: day, merchant: shared, status: 'BOOKED' });
    const fineRow = await addTransaction(em, fine, { amount: -1, date: day, merchant: shared, status: 'BOOKED' });
    const query = sqlQuery(db.em());
    // The broken household's write fails part-way, after its transactions moved.
    await sql.raw(`create function fail_split_test() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$`).execute(query);
    await sql.raw(`create trigger fail_split_test before update on transaction_template for each row execute function fail_split_test()`).execute(query);
    em.create(TransactionTemplate, { direction: TransactionTemplateDirection.OUT, name: 'Books', ownerAppuserKey: broken.appuser, position: 0, tenantKey: broken.tenant, transactionMerchantKey: shared }, { partial: true });
    await em.flush();
    try {
      const report = await splitSharedMerchants(db.em(), { apply: true });

      expect(report.households.find((household) => household.tenantKey === broken.tenant.tenantKey)?.failure).toBeDefined();
      expect(await merchantOf(brokenRow)).toBe(shared.transactionMerchantKey);
      expect(await db.em().count(TransactionMerchant, { tenantKey: broken.tenant }, { filters: false })).toBe(0);
      expect(await merchantOf(fineRow)).not.toBe(shared.transactionMerchantKey);
      expect((await db.em().findOneOrFail(TransactionMerchant, { transactionMerchantKey: shared.transactionMerchantKey }, { filters: false })).deletedAt ?? null).toBeNull();
    } finally {
      await sql.raw('drop trigger fail_split_test on transaction_template; drop function fail_split_test()').execute(query);
    }
  });

  it('retires shared merchants nothing names in a run over every household', async () => {
    const em = db.em();
    const unused = await sharedMerchant(em, 'Old payee');
    const household = await seedHousehold(em);
    await addTransaction(em, household, { amount: -1, date: day, merchant: await sharedMerchant(em, 'Current payee'), status: 'BOOKED' });

    const dryRun = await splitSharedMerchants(db.em(), { apply: false });
    expect(dryRun.unusedRetired).toBe(1);
    expect(await db.em().count(TransactionMerchant, { deletedAt: null, tenantKey: null }, { filters: false })).toBe(2);

    const report = await splitSharedMerchants(db.em(), { apply: true });

    expect(report.unusedRetired).toBe(1);
    expect((await db.em().findOneOrFail(TransactionMerchant, { transactionMerchantKey: unused.transactionMerchantKey }, { filters: false })).deletedAt).toBeInstanceOf(Date);
    expect(await db.em().count(TransactionMerchant, { deletedAt: null, tenantKey: null }, { filters: false })).toBe(0);
  });
});
