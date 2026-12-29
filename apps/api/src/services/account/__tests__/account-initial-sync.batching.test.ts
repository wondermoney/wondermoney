import { Client } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addCategory, addMerchant, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AppuserMerchantCategory, Source as MappingSource } from '@entity/AppuserMerchantCategory';
import { AppuserTransactionCategory, Source as CategorySource } from '@entity/AppuserTransactionCategory';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Rule, RuleMatchMode } from '@entity/Rule';
import { Tag } from '@entity/Tag';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionCategoryStats, Source as VoteSource } from '@entity/TransactionCategoryStats';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionTag } from '@entity/TransactionTag';
import { TransactionType } from '@entity/TransactionType';
import { connectionRef, giveBankConnection, providerFromClient } from '@service/bank-providers/__tests__/helpers';
import { setTransactionSplits } from '@service/transaction/transaction-split.service';

import service, { type BankSyncTransaction } from '../account-initial-sync-transaction.service';
import { SYNC_BATCH_ROWS } from '../synced-row-batch';

/*
 * A bank sync stores its rows in batches. What it stores is what it stored when each row was looked
 * up, written and categorized on its own: the expected files beside this test were written by that
 * version. The queries of a sync grow with the number of batches, not with the number of rows.
 */
describe('a bank sync that stores its rows in batches', () => {
  const db = useTestDatabase();
  // The pending grace and the fetched window count from today.
  beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-03-20T12:00:00Z'), toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  type Provider = 'enable_banking' | 'nordigen';
  interface Feed { booked: BankSyncTransaction[]; pending?: BankSyncTransaction[] }

  async function setup(prefix: Provider) {
    const em = db.em();
    const household = await seedHousehold(em);
    const { appuser, tenant } = household;
    for (const name of ['DEPOSIT', 'PAYMENT', 'CARD_PAYMENT', 'TRANSFER_IN', 'TRANSFER_OUT']) if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    const usd = await currencyFor(em, 'USD');
    await currencyFor(em, 'GBP');
    if ((await em.count(ExchangeRate, {})) === 0) for (let day = 0; day < 90; day += 7) em.create(ExchangeRate, { date: new Date(Date.UTC(2026, 0, 5 + day)), fromCurrency: usd, rate: 0.8 + day / 1000, toCurrency: household.currency }, { partial: true });
    const [food, home, fun] = [await addCategory(em, household, 'Food'), await addCategory(em, household, 'Home'), await addCategory(em, household, 'Fun')];
    const [mapped, voted, tied] = [await addMerchant(em, household, 'Shop 1'), await addMerchant(em, household, 'Shop 2'), await addMerchant(em, household, 'Shop 3')];
    em.create(AppuserMerchantCategory, { appuserKey: appuser, categoryKey: food, source: MappingSource.USER, transactionMerchantKey: mapped }, { partial: true });
    const vote = (merchant: TransactionMerchant, category: typeof food, isDefault: boolean) => em.create(TransactionCategoryStats, { appuserKey: appuser, categoryKey: category, count: 3, default: isDefault, source: VoteSource.USER, transactionMerchantKey: merchant }, { partial: true });
    vote(voted, home, true); vote(voted, food, false); vote(tied, home, true); vote(tied, food, true);
    const tag = em.create(Tag, { color: '#000000', name: 'weekly', tenantKey: tenant }, { partial: true });
    await em.flush();
    const rule = (position: number, merchant: string, actions: object[]) => em.create(Rule, { actions: actions as Rule['actions'], active: true, conditions: [{ field: 'merchant', operator: 'equals', value: merchant }] as Rule['conditions'], match: RuleMatchMode.ALL, name: merchant, ownerAppuserKey: appuser, position, stopProcessing: false, tenantKey: tenant, version: 1 }, { partial: true });
    rule(0, 'Shop 4', [{ categoryId: fun.categoryKey, type: 'set_category' }, { tagIds: [tag.tagKey], type: 'add_tags' }]);
    rule(1, 'Shop 5', [{ merchantName: 'The Fifth Shop', type: 'set_merchant' }, { type: 'set_notes', value: 'by a rule' }]);
    const credential = em.create(EnableBankingCredential, { applicationId: `app-${appuser.appuserKey}`, appuserKey: appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv', tenantKey: tenant }, { partial: true });
    const connection = em.create(EnableBankingConnection, { accessValidUntil: new Date('2027-01-01T00:00:00Z'), appuserKey: appuser, aspspCountry: 'PT', aspspName: 'Bank', enableBankingCredentialKey: credential, sessionId: `session-${tenant.tenantKey}`, state: `state-${tenant.tenantKey}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: tenant }, { partial: true });
    await em.flush();
    await giveBankConnection(em, connection);
    const link = async (name: string, refreshedAt: string) => {
      const account = await addAccount(em, household, { appuserCurrencyBalance: 1000, balance: 1000, name });
      Object.assign(account, { accountId: name, enableBankingConnectionKey: connection, transactionsRefreshedAt: new Date(refreshedAt) });
      return account;
    };
    const current = await link('current', '2026-01-01T00:00:00Z');
    const savings = await link('savings', '2026-01-02T00:00:00Z');
    await em.flush();

    const sync = async (feeds: { current: Feed; savings?: Feed }) => {
      const client = providerFromClient({ account: (id) => ({ getTransactions: () => Promise.resolve({ transactions: { pending: [], ...(id === 'current' ? feeds.current : feeds.savings ?? { booked: [] }) } }) }) });
      const provider = { ...client, transactionIdentity: prefix === 'nordigen' ? { column: 'nordigenInternalTransactionId' as const, prefix } : { column: 'enableBankingTransactionId' as const, prefix } };
      return service.syncTransactionsForRequisition(
        { connection: connectionRef(connection.enableBankingConnectionKey, { appuserId: appuser.appuserKey, tenantId: tenant.tenantKey }), fetchWindowDays: 365 },
        { em: db.em(), provider, reportAccountFailure: () => undefined },
      );
    };
    const find = async (remittance: string) => db.em().findOneOrFail(Transaction, { accountKey: current, descriptionDirty: remittance }, { filters: false, orderBy: { transactionKey: 'asc' } });
    return { categories: { food, fun, home }, current, find, household, savings, sync };
  }

  const dayOf = (index: number) => new Date(Date.UTC(2026, 0, 10 + Math.floor(index / 5))).toISOString().slice(0, 10);

  /** `size` rows of the shapes a bank sends: named, unnamed and alike merchants, two currencies, with and without ids. */
  const history = (size: number): BankSyncTransaction[] => Array.from({ length: size }, (_, i) => {
    const credit = i % 10 === 3;
    const payee = i % 6 === 0 ? `Payee ${i}` : i % 12 === 5 ? `SHÓP  ${i % 9}` : `Shop ${i % 9}`;
    return {
      bookingDate: dayOf(i), creditDebitIndicator: credit ? 'credit' : 'debit',
      ...(i % 11 === 4 ? {} : credit ? { debtorName: payee } : { creditorName: payee }),
      ...(i % 4 === 0 ? {} : { entryReference: `ref-${i}` }),
      ...(i % 7 === 0 ? { transactionDate: dayOf(Math.max(0, i - 5)), transactionId: `tid-${i}` } : {}),
      ...(i % 13 === 6 ? { currencyExchange: { exchangeRate: '1.25', instructedAmount: { amount: String(10 + i), currency: 'GBP' } } } : {}),
      remittanceInformationUnstructured: i % 3 === 0 ? payee : `Card payment ${i}`,
      transactionAmount: { amount: String((credit ? 1 : -1) * (5 + (i % 37) + 0.25)), currency: i % 20 === 7 ? 'USD' : 'EUR' },
    };
  });

  const spent = (remittance: string, amount: string, extra: Partial<BankSyncTransaction> = {}): BankSyncTransaction => ({ bookingDate: '2026-03-10', creditDebitIndicator: 'debit', creditorName: remittance, remittanceInformationUnstructured: remittance, transactionAmount: { amount, currency: 'EUR' }, ...extra });

  /** A content hash by its first characters. */
  const shortened = (text: string) => text.replace(/([0-9a-f]{10})[0-9a-f]{54}/g, '$1');

  /** Everything the sync stored in the household, with keys as their order, so numbers the database skipped do not count. */
  async function storedRows() {
    const em = db.em();
    const all = { filters: false } as const;
    const rows = await em.find(Transaction, {}, { ...all, orderBy: { transactionKey: 'asc' }, populate: ['transactionStatusKey', 'transactionTypeKey', 'transactionMerchantKey', 'settlementCurrencyKey', 'originalCurrencyKey', 'accountKey'] });
    const rank = new Map(rows.map((row, index) => [row.transactionKey, index]));
    const of = (row: { transactionKey: number }) => rank.get(row.transactionKey);
    const columns = ['appuserCurrencyBalance', 'appuserCurrencyExchangeRate', 'appuserSettlementAmount', 'balance', 'bankMerchantName', 'categorizationConfidence', 'categorizationReason', 'description', 'descriptionDirty', 'editedSettlementAmount', 'enableBankingEntryReference', 'enableBankingTransactionId', 'externalTransactionId', 'fxStatus', 'hidden', 'internalTransactionId', 'nordigenInternalTransactionId', 'notes', 'originalAmount', 'reviewed', 'settlementAmount', 'settlementBasis', 'settlementExchangeRate', 'uneditedSettlementAmount'] as const;
    const line = (values: Record<string, unknown>) => shortened(JSON.stringify(Object.fromEntries(Object.entries(values).filter(([, value]) => value != null && value !== false))));
    // What a row has in most cases is left out of its line, as is a value another one repeats.
    const usual = (values: Record<string, unknown>) => {
      const same: Record<string, unknown> = { account: 'current', appuserCurrencyBalance: values['balance'], appuserSettlementAmount: values['settlementAmount'], bankMerchantName: values['merchant'], descriptionDirty: values['description'], enableBankingEntryReference: values['enableBankingTransactionId'], fxStatus: 'exact', original: 'EUR', originalAmount: values['settlementAmount'], settlement: 'EUR', settlementBasis: 'stated', status: 'BOOKED', type: 'PAYMENT' };
      return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, key in same && value === same[key] ? undefined : key in same && value == null ? 'none' : value]));
    };
    const categories = await em.find(AppuserTransactionCategory, {}, { ...all, orderBy: [{ transactionKey: 'asc' }, { categoryKey: 'asc' }], populate: ['categoryKey'] });
    const tags = await em.find(TransactionTag, {}, { ...all, orderBy: { transactionKey: 'asc' } });
    const splits = await em.find(TransactionSplit, {}, { ...all, orderBy: { position: 'asc', transactionKey: 'asc', transactionSplitKey: 'asc' } });
    const audit = await em.find(TransactionAuditLog, {}, { ...all, orderBy: [{ transactionKey: 'asc' }, { transactionAuditLogKey: 'asc' }] });
    const merchants = await em.find(TransactionMerchant, {}, { ...all, orderBy: { transactionMerchantKey: 'asc' } });
    const accounts = await em.find(Account, {}, { ...all, orderBy: { accountKey: 'asc' } });
    return [
      ...rows.map((row, index) => line(usual({ account: row.accountKey?.accountName, counterpart: row.transferCounterpartKey && of(row.transferCounterpartKey), date: row.transactionDate?.toISOString().replace('T00:00:00.000Z', ''), deleted: row.deletedAt != null, merchant: row.transactionMerchantKey?.name, original: row.originalCurrencyKey?.code, row: index, settlement: row.settlementCurrencyKey?.code, status: row.transactionStatusKey?.name, type: row.transactionTypeKey?.name, ...Object.fromEntries(columns.map((column) => [column, row[column]])) }))),
      ...categories.map((each) => line({ category: each.categoryKey.name, deleted: each.deletedAt != null, row: of(each.transactionKey), source: each.source })),
      ...tags.map((each) => line({ row: of(each.transactionKey), tag: each.tagKey.tagKey })),
      ...splits.map((each) => line({ amount: each.amount, deleted: each.deletedAt != null, row: of(each.transactionKey), split: each.position })),
      ...audit.map((each) => line({ actor: each.actorType === TransactionAuditActorType.SYNC ? undefined : each.actorType, changes: Object.fromEntries(Object.entries(each.changes ?? {}).sort(([a], [b]) => a.localeCompare(b)).filter(([field]) => field !== 'transferCounterpartKey').map(([field, change]) => [field, change.from == null ? change.to : change])), event: each.eventType, row: of(each.transactionKey), source: each.source })),
      ...merchants.map((each) => line({ merchant: each.name, normalized: each.normalizedName })),
      ...accounts.map((each) => line({ account: each.accountName, balance: each.balance })),
    ].join('\n');
  }

  it.each(['enable_banking', 'nordigen'] as const)('stores what it stored row by row (%s)', async (prefix) => {
    const { categories, current, find, household, sync } = await setup(prefix);
    const actor = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const twin = spent('Coffee', '-1.20');
    const repeated = spent('Listed twice', '-3.30', { entryReference: 'repeated' });
    const invalid = [
      spent('No currency', '-1', { transactionAmount: { amount: '-1' } }),
      spent('Unknown currency', '-1', { transactionAmount: { amount: '-1', currency: 'XXX' } }),
      spent('No amount', 'nothing'),
      spent('No date', '-1', { bookingDate: undefined }),
    ];
    const feed = history(110);
    const rent = spent('Rent', '-500', { bookingDate: '2026-03-01', entryReference: 'rent' });
    const pending = [spent('Fuel', '-40', { bookingDate: '2026-03-18', entryReference: 'fuel-pending' }), spent('Held', '-7', { bookingDate: '2026-03-17' }), spent('Gone', '-9', { bookingDate: '2026-03-01', entryReference: 'gone' })];
    const results = [await sync({ current: { booked: [twin, ...feed.slice(0, 60), twin, repeated, rent, ...invalid, ...feed.slice(60), repeated, twin], pending }, savings: { booked: [spent('From current', '500', { bookingDate: '2026-03-01', creditDebitIndicator: 'credit', entryReference: 'rent-in' })] } })];

    // What a person does in between.
    const change = async (remittance: string, changes: Partial<Transaction>) => { await db.em().nativeUpdate(Transaction, { transactionKey: (await find(remittance)).transactionKey }, changes, { filters: false }); };
    await change('Card payment 1', { editedSettlementAmount: -2, settlementAmount: -2, uneditedSettlementAmount: -6.25 });
    await change('Card payment 2', { deletedAt: new Date() });
    await change('Card payment 4', { hidden: true });
    await change('Card payment 5', { description: 'My words', descriptionEditedByUser: true });
    await change('Card payment 8', { merchantEditedByUser: true });
    await change('Payee 0', { deletedAt: new Date() });
    // Categories a person gave, enough for the local model to be sure of rows like them.
    const named = await db.em().find(Transaction, { accountKey: current, bankMerchantName: /^(Payee|Shop [78])/, deletedAt: null }, { filters: false, orderBy: { transactionKey: 'asc' } });
    await db.em().nativeDelete(AppuserTransactionCategory, { transactionKey: { $in: named } }, { filters: false });
    const training = db.em();
    for (const row of named) training.create(AppuserTransactionCategory, { appuserKey: household.appuser, categoryKey: row.bankMerchantName?.startsWith('Payee') ? categories.fun : categories.home, source: CategorySource.MANUAL, transactionKey: row }, { partial: true });
    await training.flush();
    const rentKey = (await find('Rent')).transactionKey;
    await setTransactionSplits(db.em(), actor, (await find('Card payment 10')).transactionKey, [{ amount: -10, categoryKey: categories.food.categoryKey }, { amount: -5.25, categoryKey: categories.home.categoryKey }]);
    await addTransaction(db.em(), { ...household }, { account: await db.em().findOneOrFail(Account, { accountKey: current.accountKey }), amount: -77, date: new Date('2026-03-02T00:00:00Z'), status: null });

    const changed = feed.map((row, i) => {
      if (i === 10) return { ...row, transactionAmount: { amount: '-30.50', currency: 'EUR' } };
      if (i === 7) return { ...row, transactionId: 'tid-moved' };
      if (i === 16) return { ...row, bookingDate: dayOf(i + 5) };
      return i === 21 ? { ...row, entryReference: 'ref-new-21' } : row;
    });
    const later = [spent('Fuel', '-38.10', { bookingDate: '2026-03-19', entryReference: 'fuel-booked' }), ...Array.from({ length: 40 }, (_, i) => spent(i % 2 ? 'Shop 1' : `Payee ${i + 300}`, `-${i + 1}`, { bookingDate: '2026-03-19', entryReference: i % 3 ? `later-${i}` : undefined }))];
    results.push(await sync({ current: { booked: [...later.slice(0, 15), twin, ...changed, twin, repeated, { ...rent, transactionAmount: { amount: '-510', currency: 'EUR' } }, ...later.slice(15)], pending: [pending[1]!] } }));
    expect((await db.em().findOneOrFail(Transaction, { transactionKey: rentKey }, { filters: false })).settlementAmount).toBe(-510);
    await expect(`${[...results.map((result) => JSON.stringify(result)), await storedRows()].join('\n')}\n`).toMatchFileSnapshot(`expected/bank-sync.${prefix}.jsonl`);
  }, 120_000);

  it('stores what it stored row by row when pendings post under other ids and stay listed (simplefin)', async () => {
    const { find, sync } = await setup('nordigen');
    /** As SimpleFIN's rows are mapped: its bare id, and the same one with a prefix. */
    const row = (id: number, shop: string, amount: string, day: number): BankSyncTransaction => spent(shop, amount, { bookingDate: `2026-03-${String(day).padStart(2, '0')}`, internalTransactionId: `simplefin:${id}`, transactionId: String(id) });
    const older = Array.from({ length: SYNC_BATCH_ROWS }, (_, i) => row(1000 + i, `Shop ${i % 9}`, `-${i + 20}`, 1 + (i % 9)));
    const held = [row(12, 'Coffee Bar', '-3.50', 15), row(13, 'Coffee Bar', '-3.50', 15), row(14, 'Fuel', '-40', 16), row(15, 'Market', '-12.40', 16), row(16, 'Bakery', '-2.10', 17), row(17, 'Kiosk', '-5', 17)];
    const [bar, , , market, bakery] = held as [BankSyncTransaction, BankSyncTransaction, BankSyncTransaction, BankSyncTransaction, BankSyncTransaction];
    const results = [await sync({ current: { booked: older.slice(0, 40), pending: held } })];
    await db.em().nativeUpdate(Transaction, { transactionKey: (await find('Kiosk')).transactionKey }, { deletedAt: new Date() }, { filters: false });
    // Posted under other ids: some still listed as pending beside it, one under its own id, some in the next batch.
    const posted = [row(20, 'Coffee Bar', '-3.50', 18), row(21, 'Fuel', '-38.10', 18), row(15, 'Market', '-12.40', 18)];
    const late = [row(22, 'Bakery', '-2.10', 18), row(23, 'Kiosk', '-5', 18)];
    results.push(await sync({ current: { booked: [...posted, ...older, ...late], pending: held } }));
    results.push(await sync({ current: { booked: [...late, ...older, ...posted], pending: [bar, market, bakery] } }));
    results.push(await sync({ current: { booked: [row(24, 'Coffee Bar', '-3.50', 19), ...posted, ...older, ...late] } }));
    await expect(`${[...results.map((result) => JSON.stringify(result)), await storedRows()].join('\n')}\n`).toMatchFileSnapshot('expected/bank-sync.simplefin.jsonl');
  }, 120_000);

  // Opt in with BANK_SYNC_PROFILE_ROWS=20000 and run this file with
  // -t 'profiles bank sync memory' --silent=false. Compare heap peaks in fresh
  // workers. RSS includes the embedded PGlite database and the Vitest harness.
  // Each phase runs up to the start of the next one, including intervening work.
  //
  // Total memory still grows with the provider response and the global transfer
  // plan. A match can depend on candidates on another account or outside a page.
  // The balance rebuild also needs a whole-account opening before it writes.
  const profileRows = Number(process.env['BANK_SYNC_PROFILE_ROWS']);
  if (profileRows > 0) it('profiles bank sync memory', async () => {
    const { sync } = await setup('enable_banking');
    const bayes = await import('@service/transaction/bayes-categorization.service');
    const rules = await import('@service/rules/rule-application.service');
    const categories = await import('@service/transaction/new-transaction-categorization');
    const balances = await import('@service/transaction/balance-chain.service');
    const transfers = await import('@service/transaction/transfer-matching.service');
    const loans = await import('@service/loan/loan-balance-guard');
    const installments = await import('@service/installment/installment-plan.service');
    let stage = 'fixture';
    let rss = 0;
    let heap = 0;
    const sample = () => {
      const current = process.memoryUsage();
      rss = Math.max(rss, current.rss);
      heap = Math.max(heap, current.heapUsed);
    };
    const mib = (bytes: number) => Math.round(bytes / 1024 / 1024);
    const next = (name: string) => {
      sample();
      process.stdout.write(`PROFILE ${stage} rss=${mib(rss)} heap=${mib(heap)} highWater=${mib(process.resourceUsage().maxRSS * 1024)} MiB\n`);
      stage = name;
      rss = 0;
      heap = 0;
      sample();
    };
    const measure = <Args extends unknown[], Result>(name: string, fn: (...args: Args) => Promise<Result>) => async (...args: Args) => {
      // A spy retaining the previous phase’s manager would keep its whole identity map alive.
      vi.clearAllMocks();
      if (stage !== name) next(name);
      return fn(...args);
    };
    const startBayes = measure('Bayes', bayes.applyBayesCategorization);
    const startRules = measure('rules', rules.applyRulesToNewTransactions);
    const startCategories = measure('categorize', categories.categorizeNewTransactions);
    const startBalances = measure('balance', balances.recalculateChainFromAccountBalance);
    const startTransfers = measure('transfers', transfers.reconcileTransfers);
    const startLoans = measure('loan reviews', loans.checkSyncReviews);
    const startInstallments = measure('installments', installments.linkPostedInstallments);
    vi.spyOn(bayes, 'applyBayesCategorization').mockImplementation(startBayes);
    vi.spyOn(rules, 'applyRulesToNewTransactions').mockImplementation(startRules);
    vi.spyOn(categories, 'categorizeNewTransactions').mockImplementation(startCategories);
    vi.spyOn(balances, 'recalculateChainFromAccountBalance').mockImplementation(startBalances);
    vi.spyOn(transfers, 'reconcileTransfers').mockImplementation(startTransfers);
    vi.spyOn(loans, 'checkSyncReviews').mockImplementation(startLoans);
    vi.spyOn(installments, 'linkPostedInstallments').mockImplementation(startInstallments);
    const timer = setInterval(sample, 20);
    try {
      next('feed and store');
      const result = await sync({ current: { booked: history(profileRows) } });
      next('done');
      expect(result.transactionsCreated).toBe(profileRows);
      expect(result.accountsFailed).toBe(0);
    } finally {
      clearInterval(timer);
    }
  }, 600_000);

  /** The statements `work` sends, counted by their text without values. */
  async function statementsOf(work: () => Promise<unknown>): Promise<Map<string, number>> {
    const query = vi.spyOn(Client.prototype, 'query');
    try {
      await work();
      const counts = new Map<string, number>();
      for (const [sent] of query.mock.calls as unknown as [string | { text: string }][]) {
        // Values are inlined, so lists and names are taken out of the text.
        const text = (typeof sent === 'string' ? sent : sent.text).replace(/'(?:[^']|'')*'/g, '?').replace(/\$\d+|(?<![\w"])-?\d+(?:\.\d+)?/g, '?');
        const shape = (/^(?:insert into|update) "\w+"/.exec(text)?.[0] ?? text.replace(/^select .*? from/s, 'select from').replace(/in \([^()]*\)/g, 'in (?)')).slice(0, 400);
        counts.set(shape, (counts.get(shape) ?? 0) + 1);
      }
      return counts;
    } finally {
      query.mockRestore();
    }
  }

  it.each(['enable_banking', 'nordigen'] as const)('sends no statement once per row (%s)', async (prefix) => {
    const sizes = [100, 500] as const;
    const batches = (sizes[1] - sizes[0]) / SYNC_BATCH_ROWS;
    const counted: { first: Map<string, number>; repeat: Map<string, number> }[] = [];
    for (const size of sizes) {
      const { sync } = await setup(prefix);
      const feeds = { current: { booked: history(size) } };
      counted.push({ first: await statementsOf(async () => { expect((await sync(feeds)).transactionsCreated).toBe(size); }), repeat: await statementsOf(async () => { expect((await sync(feeds)).transactionsCreated).toBe(0); }) });
    }
    for (const run of ['first', 'repeat'] as const) {
      const [small, large] = counted.map((counts) => counts[run]);
      expect(large?.size).toBeGreaterThan(10);
      // A few of a kind for each batch more, where one per row would be hundreds, or one per foreign row twenty.
      // A merchant is created in a statement of its own (`createHouseholdMerchants`): one for each new name.
      const grown = [...large ?? []].map(([shape, count]) => ({ more: count - (small?.get(shape) ?? 0), shape })).filter(({ more, shape }) => shape !== 'insert into "transaction_merchant"' && more > 4 * batches);
      expect(grown).toEqual([]);
    }
  }, 120_000);

  /** Run `work` while the database refuses writes to `table` where `when` holds. */
  async function whileRefusing(refused: { on: 'insert' | 'update'; table: string; when: string }, work: () => Promise<void>): Promise<void> {
    const connection = db.em().getConnection();
    await connection.execute('create or replace function refuse_row() returns trigger language plpgsql as $$ begin raise exception \'refused\'; end $$');
    await connection.execute(`create trigger refuse_row before ${refused.on} on "${refused.table}" for each row when (${refused.when}) execute function refuse_row()`);
    try { await work(); } finally { await connection.execute('drop function refuse_row cascade'); }
  }

  const listed = (amounts: Record<string, string>) => Object.entries(amounts).map(([id, amount]) => spent('Shop 1', amount, { entryReference: id }));
  const amounts = async (): Promise<Record<string, unknown>> => Object.fromEntries((await db.em().find(Transaction, { enableBankingTransactionId: { $ne: null } }, { filters: false, orderBy: { transactionKey: 'asc' } })).map((row) => [String(row.enableBankingTransactionId), row.settlementAmount] as const));

  it('rolls back earlier rule changes when a later batch fails, keeping the bank rows', async () => {
    const { sync } = await setup('enable_banking');
    const booked = Array.from({ length: 501 }, (_, i) => spent('Shop 5', `-${i + 1}`, { entryReference: `row-${i}` }));
    await whileRefusing({ on: 'update', table: 'transaction', when: "new.notes = 'by a rule' and new.settlement_amount = -501" }, async () => {
      expect(await sync({ current: { booked } })).toMatchObject({ transactionsCreated: booked.length, transactionsFailed: 0 });
    });
    expect(await db.em().count(Transaction, { notes: 'by a rule' }, { filters: false })).toBe(0);
  });

  it('leaves out only the refused row of a batch of new ones', async () => {
    const { sync } = await setup('enable_banking');
    const feeds = { current: { booked: listed({ a: '-1', b: '-2', c: '-3' }) } };
    await whileRefusing({ on: 'insert', table: 'transaction', when: 'new.settlement_amount = -2' }, async () => {
      expect(await sync(feeds)).toMatchObject({ transactionsCreated: 2, transactionsFailed: 1 });
    });
    expect(await amounts()).toEqual({ a: -1, c: -3 });
    expect(await sync(feeds)).toMatchObject({ transactionsCreated: 1, transactionsFailed: 0 });
    expect(await amounts()).toEqual({ a: -1, b: -2, c: -3 });
  });

  it('leaves alone only the refused row of a batch of updated ones, and still audits each', async () => {
    const { sync } = await setup('enable_banking');
    await sync({ current: { booked: listed({ a: '-1', b: '-2', c: '-3' }) } });
    await whileRefusing({ on: 'update', table: 'transaction', when: 'new.settlement_amount = -20' }, async () => {
      expect(await sync({ current: { booked: listed({ a: '-10', b: '-20', c: '-30' }) } })).toMatchObject({ transactionsCreated: 0, transactionsFailed: 1 });
    });
    expect(await amounts()).toEqual({ a: -10, b: -2, c: -30 });
    expect(await db.em().count(TransactionAuditLog, { eventType: TransactionAuditEventType.DEDUP_SKIPPED }, { filters: false })).toBe(3);
  });

  it('leaves out only the refused audit entry, and only the refused category', async () => {
    const { sync } = await setup('enable_banking');
    const rows = ['a', 'b', 'c'].map((id, i) => spent('Shop 1', `-${i + 1}`, { entryReference: id }));
    const keyOf = async (id: string) => (await db.em().findOneOrFail(Transaction, { enableBankingTransactionId: id }, { filters: false })).transactionKey;
    await sync({ current: { booked: rows } });
    const refused = await keyOf('b');
    await whileRefusing({ on: 'insert', table: 'transaction_audit_log', when: `new.transaction_key = ${refused}` }, async () => { await sync({ current: { booked: rows } }); });
    const audited = await db.em().find(TransactionAuditLog, { eventType: TransactionAuditEventType.DEDUP_SKIPPED }, { filters: false });
    expect(new Set(audited.map((entry) => entry.transactionKey.transactionKey))).toEqual(new Set([await keyOf('a'), await keyOf('c')]));
    // The keys of the next rows follow the last one.
    const next = ['d', 'e', 'f'].map((id, i) => spent('Shop 1', `-${i + 4}`, { entryReference: id }));
    await whileRefusing({ on: 'insert', table: 'appuser_transaction_category', when: `new.transaction_key = ${await keyOf('c') + 2}` }, async () => {
      expect(await sync({ current: { booked: next } })).toMatchObject({ transactionsCategorized: 2, transactionsCreated: 3 });
    });
    const categorized = await db.em().find(AppuserTransactionCategory, {}, { filters: false });
    expect(categorized.map((each) => each.transactionKey.transactionKey)).not.toContain(await keyOf('e'));
    expect(categorized).toHaveLength(5);
  });

  it('stores a row listed again in one batch, or in a later one, once', async () => {
    const { sync } = await setup('enable_banking');
    const many = Array.from({ length: SYNC_BATCH_ROWS }, (_, i) => spent('Shop 1', `-${i + 1}`, { entryReference: `m-${i}` }));
    const again = spent('Shop 1', '-1', { entryReference: 'm-0' });
    expect(await sync({ current: { booked: [again, ...many, again] } })).toMatchObject({ transactionsCreated: SYNC_BATCH_ROWS, transactionsFailed: 0 });
    expect(Object.keys(await amounts())).toHaveLength(SYNC_BATCH_ROWS);
  });

  describe('a row whose ids move within a sync', () => {
    /** Ordinary rows that fill the batch up, so what follows them is in the next one. */
    const filling = Array.from({ length: SYNC_BATCH_ROWS }, (_, i) => spent(`Filler ${i}`, `-${i + 100}`, { entryReference: `filler-${i}`, transactionId: `filler-${i}` }));
    const placed = [['in one batch', []], ['across a batch border', filling]] as const;
    /** As SimpleFIN's rows are mapped: its bare id, and one of its own column with a prefix. */
    const bar = (transactionId: string, day: string, internalTransactionId = `simplefin:${transactionId}`) => spent('Coffee Bar', '-3.50', { bookingDate: day, internalTransactionId, transactionId });
    const barRows = async () => (await db.em().find(Transaction, { bankMerchantName: 'Coffee Bar' }, { filters: false, orderBy: { transactionKey: 'asc' }, populate: ['transactionStatusKey'] }));
    const barIds = async () => (await barRows()).map((row) => [row.nordigenInternalTransactionId, row.externalTransactionId, row.transactionStatusKey?.name]);

    it.each(placed.flatMap(([where, between]) => [[where, 'the same day', '2026-03-18', between], [where, 'three days apart', '2026-03-15', between]] as const))('keeps a posted row beside the pending still listed (%s, %s)', async (_where, _apart, day, between) => {
      const { sync } = await setup('nordigen');
      const pending = [bar('12', day)];
      await sync({ current: { booked: [], pending } });
      const both = { current: { booked: [...between, bar('20', '2026-03-18')], pending } };
      expect(await sync(both)).toMatchObject({ transactionsCreated: between.length + 1, transactionsFailed: 0, transactionsSkipped: 0 });
      expect(await barIds()).toEqual([['simplefin:12', '12', 'PENDING'], ['simplefin:20', '20', 'BOOKED']]);
      await sync(both);
      expect(await barIds()).toHaveLength(2);
    });

    it.each(placed)('keeps two rows when a row\'s ids move apart (%s)', async (_where, between) => {
      const { sync } = await setup('nordigen');
      const row = (internalTransactionId: string, transactionId: string) => bar(transactionId, '2026-03-10', internalTransactionId);
      await sync({ current: { booked: [row('i1', 'p0')] } });
      expect(await sync({ current: { booked: [row('i1', 'p1'), ...between, row('i2', 'p0')] } })).toMatchObject({ transactionsCreated: between.length + 1, transactionsSkipped: 0 });
      expect(await barIds()).toEqual([['i1', 'p1', 'BOOKED'], ['i2', 'p0', 'BOOKED']]);
    });

    it('finds the other row of a transaction_id once the first has moved off it', async () => {
      const { sync } = await setup('nordigen');
      const row = (internalTransactionId: string, transactionId: string) => bar(transactionId, '2026-03-10', internalTransactionId);
      await sync({ current: { booked: [row('i1', 'p1'), row('i2', 'p2')] } });
      await db.em().nativeUpdate(Transaction, { nordigenInternalTransactionId: 'i2' }, { externalTransactionId: 'p1' }, { filters: false });
      expect(await sync({ current: { booked: [row('i1', 'p3'), row('i4', 'p1')] } })).toMatchObject({ transactionsCreated: 0, transactionsSkipped: 0 });
      expect(await barIds()).toEqual([['i1', 'p3', 'BOOKED'], ['i4', 'p1', 'BOOKED']]);
    });

    it('sees the id a stored row took in this batch when it reserves another for its day', async () => {
      const { sync } = await setup('enable_banking');
      const row = (entryReference: string, bookingDate: string) => spent('Coffee Bar', '-3.50', { bookingDate, entryReference });
      await sync({ current: { booked: [row('old-1', '2026-03-10'), row('old-2', '2026-03-10')] } });
      // The bank lists the first one twice, so the day's other row is not spoken for by it.
      expect(await sync({ current: { booked: [row('new-1', '2026-03-10'), row('new-2', '2026-03-11'), row('new-1', '2026-03-10')] } })).toMatchObject({ transactionsCreated: 0 });
      expect((await barRows()).map((stored) => stored.enableBankingTransactionId)).toEqual(['new-1', 'new-2']);
    });
  });
});
