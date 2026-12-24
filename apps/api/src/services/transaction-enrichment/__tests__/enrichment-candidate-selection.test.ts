import type { EntityManager, RequiredEntityData } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

import { addAccount, addMerchant, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Appuser } from '@entity/Appuser';
import { CategorizationConfidence, Transaction } from '@entity/Transaction';
import { TransactionEnrichment, TransactionEnrichmentStatus } from '@entity/TransactionEnrichment';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { getRef } from '@utils/em-helpers';

import { isUncategorisableByDescription } from '../enrichment-eligibility';
import { enqueueTransactionEnrichmentForTenant } from '../transaction-enrichment-enqueue.service';

const config = {
  dailyTenantBudget: 50,
  enabled: true,
  expirationSeconds: 300,
  mode: 'write' as const,
  modelVersion: 'test-model',
  promptVersion: 'transaction-enrichment-v1',
  retentionSeconds: 1_209_600,
  retryDelaySeconds: 60,
  retryLimit: 3,
  writeConfidenceThreshold: 0.7,
};

/** One run's batch is 200 rows, so more than that of any kind would fill a page read before filtering. */
const MORE_THAN_A_BATCH = 201;

/*
 * Which rows one ingestion queues for the model. The rows it can never queue stay in the household
 * for good, so however many there are, they must not take the place of one it can.
 */
describe('transaction enrichment candidate selection', () => {
  const db = useTestDatabase({ schema: 'migrations' });

  const merchantNamed = async (em: EntityManager, household: Household, name: string) =>
    (await em.findOne(TransactionMerchant, { name, tenantKey: household.tenant })) ?? addMerchant(em, household, name);

  /** `count` uncategorized rows older than anything added after them, each changed by `row`. */
  async function addOldRows(em: EntityManager, household: Household, count: number, row: Partial<Record<keyof Transaction, unknown>> = {}): Promise<number[]> {
    const merchant = await merchantNamed(em, household, 'Old merchant');
    const keys: unknown = await em.insertMany(Transaction, Array.from({ length: count }, () => ({
      accountKey: household.account.accountKey,
      appuserKey: household.appuser.appuserKey,
      categorizationConfidence: CategorizationConfidence.NONE,
      createdAt: new Date(),
      description: 'Old purchase',
      tenantKey: household.tenant.tenantKey,
      transactionDate: new Date('2026-07-10T12:00:00Z'),
      transactionMerchantKey: merchant.transactionMerchantKey,
      updatedAt: new Date(),
      ...row,
    })) as RequiredEntityData<Transaction>[]);
    return keys as number[];
  }

  async function addPurchase(em: EntityManager, household: Household, description = 'Cafe Central', descriptionDirty?: string): Promise<number> {
    const purchase = await addTransaction(em, household, { amount: -6, date: new Date('2026-12-10T12:00:00Z'), merchant: await merchantNamed(em, household, 'Cafe Central'), status: 'BOOKED' });
    purchase.categorizationConfidence = CategorizationConfidence.NONE;
    purchase.description = description;
    purchase.descriptionDirty = descriptionDirty;
    await em.flush();
    return purchase.transactionKey;
  }

  /** The transactions one ingestion queues, in order, with what it logged. */
  async function ingest(household: Household) {
    const known = new Set((await db.em().find(TransactionEnrichment, {})).map((row) => row.transactionEnrichmentKey));
    const send = vi.fn().mockResolvedValue('job-id');
    const logger = { info: vi.fn(), warn: vi.fn() };
    await enqueueTransactionEnrichmentForTenant(household.tenant.tenantKey, 'account-initial-sync', { config, em: db.em(), enqueue: { send, sendAfter: vi.fn() }, logger });
    expect(logger.warn).not.toHaveBeenCalled();
    const queued = (await db.em().find(TransactionEnrichment, {}, { orderBy: { transactionEnrichmentKey: 'ASC' } })).filter((row) => !known.has(row.transactionEnrichmentKey));
    expect(send).toHaveBeenCalledTimes(queued.length);
    return queued.map((row) => row.transactionKey.transactionKey);
  }

  it.each<[string, Partial<Record<keyof Transaction, unknown>>]>([
    ['transfers', { description: 'MB WAY Ana' }],
    ['transfers only the raw bank description names', { description: 'Ana', descriptionDirty: 'Transferência Imediata para Ana' }],
    ['cash withdrawals', { description: 'LEV ATM 3170 BPI Braga' }],
    ['rows with no merchant', { transactionMerchantKey: null }],
    ['deleted rows', { deletedAt: new Date('2026-08-01T00:00:00Z') }],
    ['hidden rows', { hidden: true }],
    ['rows already categorized', { categorizationConfidence: CategorizationConfidence.HIGH }],
  ])('queues a new purchase behind more than a batch of old %s', async (_kind, row) => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addOldRows(em, household, MORE_THAN_A_BATCH, row);
    const purchase = await addPurchase(em, household);

    expect(await ingest(household)).toEqual([purchase]);
  });

  it('queues a new purchase behind more than a batch of old rows of an owner who hid AI', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    await em.nativeUpdate(Appuser, { appuserKey: partner.appuserKey }, { preferences: { aiHidden: true } });
    const hidden = await addAccount(em, household, { owner: partner });
    await addOldRows(em, household, MORE_THAN_A_BATCH, { accountKey: hidden.accountKey });
    const purchase = await addPurchase(em, household);

    expect(await ingest(household)).toEqual([purchase]);
  });

  it('queues rows marked reviewed that have no category, as a rule leaves them', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const reviewed = await addOldRows(em, household, 2, { reviewed: true });

    expect(await ingest(household)).toEqual(reviewed);
  });

  it('works through more than a batch of eligible rows oldest first, a batch per ingestion, each row once', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const old = await addOldRows(em, household, MORE_THAN_A_BATCH);
    const purchase = await addPurchase(em, household);

    expect(await ingest(household)).toEqual(old.slice(0, 200));
    expect(await ingest(household)).toEqual([old[200], purchase]);
    expect(await ingest(household)).toEqual([]);
  });

  it('never queues a row again after it failed, was skipped for budget, or got a suggestion', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const rows = await addOldRows(em, household, 4);
    const ended = [
      { status: TransactionEnrichmentStatus.FAILED },
      { status: TransactionEnrichmentStatus.DLQ },
      { eligibilityReason: 'budget_exhausted', status: TransactionEnrichmentStatus.SKIPPED },
      { status: TransactionEnrichmentStatus.SHADOW },
    ];
    for (const [index, key] of rows.entries()) em.create(TransactionEnrichment, { idempotencyKey: `ended-${index}`, inputHash: '', modelVersion: 'test-model', promptVersion: 'v1', tenantKey: household.tenant, transactionKey: getRef(em, Transaction, key), ...ended[index] }, { partial: true });
    await em.flush();

    expect(await ingest(household)).toEqual([]);
  });

  it("queues only the household's own rows, and another household's history changes nothing", async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const other = await seedHousehold(em);
    await addOldRows(em, other, MORE_THAN_A_BATCH);
    await addOldRows(em, other, MORE_THAN_A_BATCH, { description: 'MB WAY Ana' });
    const purchase = await addPurchase(em, household);

    expect(await ingest(household)).toEqual([purchase]);
  });

  // The query leaves rows out by the same rule the other categorizers ask in memory.
  it('leaves out exactly the descriptions no categorizer can label', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const descriptions: [string, string?][] = [
      ['LEV ATM 3170 BPI   BRAGA'], ['LEV 8442573.89 Shop Serra Nova'], ['LEVANT Ecomarche'], ['Levantamento Pingo Doce'], ['ATM withdrawal at BCP, Aveiro.'], ['atm\twithdrawal'],
      ['TRF MB WAY P  MONICA PINTO'], ['mbway'], ['MB\u00A0WAY Ana'], ['TRF.IMED. P/ T212'], ['Trsf.p/Ferias'], ['transferência imediata'], ['TRANSFERÊNCIA'], ['Transferencia'], ['Ordem permanente'], ['Permanent order'],
      ['Shop Serra Nova', 'LEV 8442573.89 Shop Serra Nova'], ['Café', 'x-TRF-y'],
      ['Mercadona'], ['Levi Store'], ['LEV Store'], ['Elevante'], ['Transfergo'], ['ATRF'], ['TRF_1'], ['TRF1'], ['Petrogal S A'], ["What? 100% \\d 'quoted' :name"], ['CMB WAY'], ['ÉTRF'], ['TRFÉ'], ['trfß'], ['ßtrf'], ['DD Generali'], [''],
    ];
    const eligible: number[] = [];
    for (const [description, dirty] of descriptions) {
      const key = await addPurchase(em, household, description, dirty);
      if (!isUncategorisableByDescription({ description, descriptionDirty: dirty })) eligible.push(key);
    }
    expect(eligible.length).toBeGreaterThan(10);

    expect(await ingest(household)).toEqual(eligible);
  });
});
