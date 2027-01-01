import { EntityManager } from '@mikro-orm/core';
import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@utils/restarted-numbers', { spy: true });
// Follow-up jobs after a commit; they have no bearing on the stored rows.
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import type { Account } from '@entity/Account';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import type { StatementMapping } from '@service/account/account-statement-mapping.schema';
import { restartEvidence } from '@utils/restarted-numbers';

import { TransactionImportService } from '../transaction-import.service';

import { ynabStorage } from './ynab-import-helpers';

/*
 * A small number in a statement's id column may be the bank's own id, or may only count the file's
 * rows and start again in the next export. Whichever it is, and whether the account's transactions
 * were stored under numbers or by what they say, an import loses no new row unseen and stores none twice.
 */
type Line = [day: string, description: string, amount: string];

const RENT: Line = ['2026-03-02', 'Rent', '-800.00'];
const CAFE: Line = ['2026-03-05', 'Cafe Central', '-3.50'];
const SALARY: Line = ['2026-03-28', 'Salary', '1500.00'];
const APRIL_RENT: Line = ['2026-04-02', 'Rent', '-800.00'];
const BOOKS: Line = ['2026-04-07', 'Bookshop', '-24.90'];
const TRAIN: Line = ['2026-04-19', 'Train tickets', '-41.20'];

/** The columns without the id: as a person maps them, or a file that has none. */
const BY_CONTENT: StatementMapping = { columns: { amount: 3, date: 1, description: 2 }, dateFormat: 'YMD', decimalSeparator: '.', headerRowIndex: 0, invertAmounts: false };

const withIds = (lines: Line[], idOf: (index: number) => number | string) => ['id,date,description,amount', ...lines.map((line, index) => [`"${idOf(index)}"`, ...line].join(','))].join('\n');
const from = (first: number, ...lines: Line[]) => withIds(lines, (index) => index + first);
const numbered = (...lines: Line[]) => withIds(lines, (index) => index + 1);
/** The CSV of a WonderMoney data export (`csv/transactions.csv`), whose ids count from 1 in every export. */
const exported = (...lines: Line[]) => ['id,date,account,description,merchant,category,tags,amount,currency,original_amount,original_currency,type,status,notes,hidden', ...lines.map(([day, text, amount], index) => `${index + 1},${day},Current,${text},,,,${amount},EUR,,,PAYMENT,BOOKED,,no`)].join('\n');

describe('a statement whose ids are small numbers', () => {
  const db = useTestDatabase();
  let household: Household;

  beforeEach(async () => {
    const em = db.em();
    household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
    await em.flush();
  });

  function setup(of: Household = household) {
    const scope = { appuserKey: of.appuser.appuserKey, tenantKey: of.tenant.tenantKey };
    const ctx = ynabStorage();
    const files = new Map<string, Buffer>();
    const hooks: { onChunk?: (index: number) => Promise<void> } = {};
    const storage = { ...ctx.storage, getObjectBuffer: (_bucket: string, key: string) => Promise.resolve(files.get(key) ?? Buffer.alloc(0)), getObjectSize: (_bucket: string, key: string) => Promise.resolve(files.get(key)?.length) };
    const service = () => new TransactionImportService(DI.em.fork(), { chunkSize: 2, enqueue: ctx.enqueue, onChunk: (index) => hooks.onChunk?.(index), storage });
    const runLastJob = () => {
      const job = ctx.sent.at(-1)!;
      return service().run(job.data.correlationId, `job-${ctx.sent.length}`, job.data.mode);
    };
    const stage = async (csv: string, { account = of.account, autoCommit = false, mapping }: { account?: Account; autoCommit?: boolean; mapping?: StatementMapping } = {}) => {
      const key = `account-${account.accountKey}-bank-${files.size + 1}.csv`;
      files.set(key, Buffer.from(csv));
      const { id } = await service().create(scope, { accountId: account.accountKey, autoCommit, format: 'statement', key, ...(mapping ? { options: { mapping } } : {}) });
      await runLastJob();
      return { id, view: () => service().get(scope, id, { pageSize: 200 }) };
    };
    const statuses = async (csv: string, options?: Parameters<typeof stage>[1]) => (await (await stage(csv, options)).view()).rows.items.map((row) => row.status);
    const importAll = async (csv: string, options?: Parameters<typeof stage>[1]) => {
      const { id, view } = await stage(csv, options);
      if (!options?.autoCommit) {
        await service().commit(scope, id);
        await runLastJob();
      }
      return (await view()).session.counts;
    };
    return { commit: async (id: string) => { await service().commit(scope, id); await runLastJob(); }, hooks, importAll, scope, service, stage, statuses };
  }

  const live = () => db.em().find(Transaction, { accountKey: household.account, deletedAt: null }, { filters: false, orderBy: { transactionKey: 'ASC' } });
  const texts = async () => (await live()).map((row) => row.descriptionDirty);
  const ids = async () => (await live()).map((row) => row.nordigenInternalTransactionId?.split(':')[0]);

  it('finds an earlier import that used the category instead of Beschreibung', async () => {
    const ctx = setup();
    const csv = 'Datum;Beschreibung;Kategorie;Betrag\n2026-03-15;Bus;Nahverkehr;-3.75\n2026-03-18;Lohn;Einkommen;2040';
    await ctx.importAll(csv, { mapping: { ...BY_CONTENT, columns: { amount: 3, date: 0, description: 2 } } });
    expect(await ctx.statuses(csv)).toEqual(['possible_duplicate', 'possible_duplicate']);
  });

  it('keeps the previous count when an expense and an equal refund had the same sign', async () => {
    const ctx = setup();
    const csv = 'Date;Type;Description;Amount\n2026-03-15;Expense;Bus;3.75\n2026-03-15;Income;Bus;3.75';
    await ctx.importAll(csv, { mapping: { ...BY_CONTENT, columns: { amount: 3, date: 0, description: 2 } } });
    expect(await ctx.statuses(csv)).toEqual(['possible_duplicate', 'duplicate']);
  });

  it('gives an exact match first claim on its transaction before checking the previous sign', async () => {
    const ctx = setup();
    const csv = 'Date;Type;Description;Amount\n2026-03-15;Expense;Bus;3.75\n2026-03-15;Income;Bus;3.75';
    await ctx.importAll(csv);
    expect(await ctx.statuses(csv)).toEqual(['duplicate', 'duplicate']);
  });

  it('offers an earlier unsigned import as a possible duplicate and leaves it alone', async () => {
    const ctx = setup();
    const csv = 'Date;Type;Description;Amount\n2026-03-15;Expense;Bus;3.75\n2026-03-18;Income;Pay;2040';
    await ctx.importAll(csv, { mapping: { ...BY_CONTENT, columns: { amount: 3, date: 0, description: 2 } } });
    expect(await ctx.statuses(csv)).toEqual(['possible_duplicate', 'duplicate']);
    await ctx.importAll(csv, { autoCommit: true });
    expect(await texts()).toEqual(['Bus', 'Pay']);
  });

  it.each<[string, (index: number) => number | string]>([
    ['from 1', (index) => index + 1],
    ['as decimals', (index) => `${index + 1}.0`],
    ['with a dot', (index) => `${index + 1}.`],
    ['with a sign', (index) => `#${index + 1}`],
    ['with thousands', (index) => `1,00${index}`],
    ['from 2', (index) => index + 2],
    ['with gaps', (index) => index * 3 + 1],
  ])('imports the next export, whose numbers start again %s', async (_shape, idOf) => {
    const ctx = setup();
    await ctx.importAll(withIds([RENT, CAFE, SALARY], idOf));
    expect(await ids()).toEqual(['ref', 'ref', 'ref']);

    expect(await ctx.statuses(withIds([APRIL_RENT, BOOKS, TRAIN], idOf))).toEqual(['new', 'new', 'new']);
    expect(await ctx.importAll(withIds([APRIL_RENT, BOOKS, TRAIN], idOf))).toMatchObject({ imported: 3 });
    expect(await ctx.statuses(withIds([APRIL_RENT, BOOKS, TRAIN], idOf))).toEqual(['duplicate', 'duplicate', 'duplicate']);
  });

  it.each([
    ['under their numbers', undefined],
    ['by what they say', BY_CONTENT],
  ])('recognises rows stored %s, whatever numbers they have next', async (_how, mapping) => {
    const ctx = setup();
    await ctx.importAll(numbered(RENT, CAFE, SALARY), { mapping });

    for (const next of [undefined, BY_CONTENT]) {
      expect(await ctx.statuses(numbered(RENT, CAFE, SALARY), { mapping: next })).toEqual(['duplicate', 'duplicate', 'duplicate']);
      expect(await ctx.statuses(numbered(CAFE, SALARY, APRIL_RENT, BOOKS), { mapping: next })).toEqual(['duplicate', 'duplicate', 'new', 'new']);
    }
    expect(await ctx.importAll(numbered(BOOKS, APRIL_RENT, SALARY, CAFE), { autoCommit: true })).toMatchObject({ imported: 2, skipped: 2 });
  });

  it.each([
    ['under their numbers', undefined],
    ['by what they say', BY_CONTENT],
  ])('adds only the new rows of a later export with the bank\'s own numbers in one step, the rest stored %s', async (_how, mapping) => {
    const ctx = setup();
    await ctx.importAll(numbered(RENT, CAFE, SALARY), { autoCommit: true, mapping });

    expect(await ctx.importAll(from(2, CAFE, SALARY, APRIL_RENT, BOOKS), { autoCommit: true })).toMatchObject({ imported: 2, skipped: 2 });
    expect(await texts()).toEqual(['Rent', 'Cafe Central', 'Salary', 'Rent', 'Bookshop']);
  });

  it('shows a renamed or moved row of a whole history as a possible duplicate, and does not store it again in one step', async () => {
    const ctx = setup();
    await ctx.importAll(numbered(RENT, CAFE, SALARY));
    const renamed = numbered(RENT, ['2026-03-05', 'CAFE CENTRAL LDA', '-3.50'], ['2026-04-01', 'Salary', '1500.00'], BOOKS);

    expect(await ctx.statuses(renamed)).toEqual(['duplicate', 'possible_duplicate', 'possible_duplicate', 'new']);
    expect(await ctx.importAll(renamed, { autoCommit: true })).toMatchObject({ imported: 1, skipped: 3 });
  });

  it('keeps the new rows of a WonderMoney export, which numbers its rows again each time', async () => {
    const ctx = setup();
    await ctx.importAll(exported(RENT, CAFE, SALARY));

    // The cafe was deleted and the books added since.
    expect(await ctx.statuses(exported(RENT, SALARY, BOOKS))).toEqual(['duplicate', 'duplicate', 'new']);
    expect(await ctx.importAll(exported(RENT, SALARY, BOOKS), { autoCommit: true })).toMatchObject({ imported: 1, skipped: 2 });
  });

  it('counts equal rows', async () => {
    const ctx = setup();
    await ctx.importAll(numbered(CAFE, CAFE));

    // The rent under the first cafe's number is the cafe changed whole, or a new row that moved it down: the person decides.
    const { id, view } = await ctx.stage(numbered(RENT, CAFE, CAFE, CAFE));
    expect((await view()).rows.items.map((row) => row.status)).toEqual(['possible_duplicate', 'duplicate', 'possible_duplicate', 'new']);
    await ctx.service().decide(ctx.scope, id, { decision: 'import', rowIds: [(await view()).rows.items[0]!.id] });
    await ctx.commit(id);
    expect((await view()).session.counts).toMatchObject({ imported: 2, skipped: 2 });
    expect(await ctx.statuses(numbered(CAFE, CAFE, CAFE, RENT))).toEqual(['duplicate', 'duplicate', 'possible_duplicate', 'duplicate']);
  });

  it('writes a row the person included although it repeats another', async () => {
    const ctx = setup();
    await ctx.importAll(numbered(RENT, CAFE));
    const { id, view } = await ctx.stage(from(7, CAFE, BOOKS));
    expect((await view()).rows.items.map((row) => row.status)).toEqual(['possible_duplicate', 'new']);
    await ctx.service().decide(ctx.scope, id, { decision: 'import', status: 'possible_duplicate' });
    await ctx.commit(id);
    expect((await view()).session.counts).toMatchObject({ imported: 2, skipped: 0 });
  });

  it('recognises a row whose amount and description the person changed', async () => {
    const ctx = setup();
    await ctx.importAll(numbered(RENT, CAFE));
    await db.em().nativeUpdate(Transaction, { accountKey: household.account, descriptionDirty: 'Cafe Central' }, { description: 'Mine', editedSettlementAmount: -7, settlementAmount: -7, transactionMerchantKey: null, uneditedSettlementAmount: -3.5 });

    expect(await ctx.statuses(numbered(CAFE, BOOKS))).toEqual(['duplicate', 'new']);
  });

  it('stores a payment once when two reviews of it, under other numbers, are both confirmed', async () => {
    const ctx = setup();
    await ctx.importAll(numbered(RENT, CAFE));
    const [first, second] = [await ctx.stage(numbered(BOOKS, TRAIN)), await ctx.stage(numbered(TRAIN, BOOKS))];
    await ctx.commit(first.id);
    await ctx.commit(second.id);
    expect(await texts()).toEqual(['Rent', 'Cafe Central', 'Bookshop', 'Train tickets']);
  });

  it('keeps another account and another household out', async () => {
    await setup().importAll(numbered(RENT, CAFE));
    const em = db.em();
    const savings = await addAccount(em, household, { name: 'Savings' });
    const others = await seedHousehold(em);

    for (const mapping of [undefined, BY_CONTENT]) {
      expect(await setup().statuses(numbered(CAFE, RENT), { account: savings, mapping })).toEqual(['new', 'new']);
      expect(await setup(others).statuses(numbered(CAFE, RENT), { mapping })).toEqual(['new', 'new']);
    }
  });

  it('goes by a long id or a code alone, as before', async () => {
    for (const idOf of [(index: number) => 2_026_000_100 + index, (index: number) => `TX${index}`]) {
      household = await seedHousehold(db.em());
      const ctx = setup();
      await ctx.importAll(withIds([RENT, CAFE], idOf));
      expect(await ctx.statuses(withIds([TRAIN, ['2026-05-06', 'Another name', '-9.50'], BOOKS], idOf))).toEqual(['duplicate', 'duplicate', 'new']);
    }
  });

  it('goes by the ids alone when one of them is no count of rows, as before', async () => {
    const idOf = (index: number) => [7, 8, 2_000_000][index]!;
    const ctx = setup();
    await ctx.importAll(withIds([RENT, CAFE, SALARY], idOf));
    expect(await ctx.statuses(withIds([TRAIN, BOOKS, SALARY], idOf))).toEqual(['duplicate', 'duplicate', 'duplicate']);
  });

  describe("with the bank's own ids", () => {
    const day = (date: number, text: string, amount: string): Line => [`2026-03-${String(date).padStart(2, '0')}`, text, amount];
    const [rent, cafe, pending] = [day(2, 'Rent', '-800.00'), day(5, 'Cafe', '-3.50'), day(6, 'HOTEL PENDING', '-100.00')];

    it.each<[string, Line]>([
      ['date and amount', day(8, 'HOTEL PENDING', '-120.00')],
      ['amount and name', day(6, 'GRAND HOTEL', '-120.00')],
      ['date, amount and name', day(8, 'GRAND HOTEL', '-120.00')],
    ])('takes a payment booked with another %s for the pending one', async (_what, booked) => {
      const ctx = setup();
      await ctx.importAll(from(501, rent, cafe, pending));
      const next = from(501, rent, cafe, booked, BOOKS);

      expect(await ctx.statuses(next)).toEqual(['duplicate', 'duplicate', 'possible_duplicate', 'new']);
      // Alone in the file, too.
      expect(await ctx.statuses(from(503, booked, BOOKS))).toEqual(['possible_duplicate', 'new']);
      expect(await ctx.importAll(next, { autoCommit: true })).toMatchObject({ imported: 1, skipped: 3 });
    });

    it('keeps an equal payment beside a changed one in one step', async () => {
      const ctx = setup();
      await ctx.importAll(from(501, pending, cafe), { autoCommit: true });
      const next = withIds([day(9, 'HOTEL PENDING', '-120.00'), cafe], (index) => [501, 505][index]!);
      expect(await ctx.statuses(next)).toEqual(['possible_duplicate', 'possible_duplicate']);
      expect(await ctx.importAll(next, { autoCommit: true })).toMatchObject({ imported: 1, skipped: 1 });
    });

    const booked = day(8, 'Hotel Lisboa', '-120.00');
    it.each<[string, Line[], string[]]>([
      ['two payments were changed whole', [day(7, 'Cafe Central', '-4.00'), booked, day(9, 'Books', '-24.90')], ['possible_duplicate', 'possible_duplicate', 'new']],
      ['one was changed whole beside a new one like it was', [cafe, booked, pending], ['duplicate', 'possible_duplicate', 'possible_duplicate']],
      ['it is alone with the new one', [booked, pending], ['possible_duplicate', 'possible_duplicate']],
      ['two were changed on their day beside new ones like they were', [day(5, 'Cafe Central', '-4.00'), day(6, 'Hotel Lisboa', '-120.00'), cafe, pending], ['possible_duplicate', 'possible_duplicate', 'possible_duplicate', 'possible_duplicate']],
    ])('shows what may be stored as possible, and loses no new row, when %s', async (_when, lines, expected) => {
      const ctx = setup();
      await ctx.importAll(from(502, cafe, pending), { autoCommit: true });
      const next = from(lines[0] === booked ? 503 : 502, ...lines);
      const fresh = lines.length - 2 + Number(lines[0] === booked);

      const { id, view } = await ctx.stage(next);
      expect((await view()).rows.items.map((row) => row.status)).toEqual(expected);
      // The person includes the rows under a free number: they are stored under it.
      await ctx.service().decide(ctx.scope, id, { decision: 'import', rowIds: (await view()).rows.items.slice(-fresh).map((row) => row.id) });
      await ctx.commit(id);
      expect((await view()).rows.items.map((row) => row.status === 'imported')).toEqual(lines.map((_, index) => index >= lines.length - fresh));
      expect(await ctx.statuses(from(504, ...lines.slice(-fresh)))).toEqual(lines.slice(-fresh).map(() => 'duplicate'));
    });

    it('in one step, where nobody sees what is possible, leaves out and lists a row equal to a stored one', async () => {
      const ctx = setup();
      await ctx.importAll(from(502, cafe, pending), { autoCommit: true });
      const { view } = await ctx.stage(from(503, booked, pending), { autoCommit: true });
      const { rows, session } = await view();
      expect(session.counts).toMatchObject({ imported: 1, skipped: 1 });
      expect(rows.items.map((row) => row.status)).toEqual(['imported', 'skipped']);
      expect(await texts()).toEqual(['Cafe', 'HOTEL PENDING', 'Hotel Lisboa']);
    });

    it('stores a payment once from two open reviews, pending in one and booked in the other', async () => {
      const ctx = setup();
      const [first, second] = [await ctx.stage(from(501, rent, cafe, pending)), await ctx.stage(from(501, rent, cafe, day(8, 'GRAND HOTEL', '-120.00'), BOOKS))];
      await ctx.commit(first.id);
      await ctx.commit(second.id);
      expect(await texts()).toEqual(['Rent', 'Cafe', 'HOTEL PENDING', 'Bookshop']);
    });
  });

  it('stores each payment once from two open reviews that number them differently', async () => {
    const ctx = setup();
    const [first, second] = [await ctx.stage(numbered(BOOKS, TRAIN, RENT)), await ctx.stage(numbered(CAFE, TRAIN, BOOKS, RENT))];
    await ctx.commit(first.id);
    await ctx.commit(second.id);
    expect((await texts()).sort()).toEqual(['Bookshop', 'Cafe Central', 'Rent', 'Train tickets']);
  });

  it('decides for the whole file, read once for all chunks, when another review stored its numbers since', async () => {
    const ctx = setup();
    const [first, second] = [await ctx.stage(numbered(RENT, CAFE, SALARY, APRIL_RENT, BOOKS)), await ctx.stage(numbered(TRAIN, BOOKS, ['2026-05-02', 'Rent', '-800.00'], ['2026-05-03', 'Fuel', '-60.00'], SALARY))];
    await ctx.commit(first.id);
    const find = vi.spyOn(EntityManager.prototype, 'find');
    await ctx.commit(second.id);
    const reads = find.mock.calls.filter(([, where]) => JSON.stringify((where as { normalized?: unknown }).normalized) === '{"sharedIdentity":{"basis":"line"}}').length;
    find.mockRestore();
    expect(reads).toBe(1);
    expect((await second.view()).rows.items.map((row) => row.status)).toEqual(['imported', 'skipped', 'imported', 'imported', 'skipped']);
  });

  /* Under other numbers, that did not start again: each chunk finds its payments stored since the review. */
  async function twoReviews(ctx: ReturnType<typeof setup>) {
    const lines = Array.from({ length: 10 }, (_, index): Line => [`2026-03-${String(index + 1).padStart(2, '0')}`, `Shop ${index}`, `-${index + 1}.00`]);
    const [first, second] = [await ctx.stage(withIds(lines, (index) => 20_001 + index)), await ctx.stage(withIds(lines, (index) => 40_000 - index))];
    await ctx.commit(first.id);
    vi.mocked(restartEvidence).mockClear();
    return second;
  }

  it('decides once for all chunks that the numbers did not start again', async () => {
    const ctx = setup();
    await ctx.commit((await twoReviews(ctx)).id);
    expect(restartEvidence).toHaveBeenCalledTimes(1);
  });

  it.each<[string, number, (others: Household) => Household]>([
    ['again once another transaction is in the account', 2, () => household],
    ['no more when one is in another household', 1, (others) => others],
  ])('decides %s', async (_when, times, ownerOf) => {
    const ctx = setup();
    const second = await twoReviews(ctx);
    const owner = ownerOf(await seedHousehold(db.em()));
    ctx.hooks.onChunk = async (index) => {
      if (index !== 2) return;
      const em = db.em();
      em.create(Transaction, { accountKey: owner.account, descriptionDirty: 'Synced', nordigenInternalTransactionId: 'sync-1', settlementAmount: -5, settlementCurrencyKey: owner.currency, transactionDate: new Date('2026-03-04T00:00:00Z') }, { partial: true });
      await em.flush();
    };
    await ctx.commit(second.id);
    expect(restartEvidence).toHaveBeenCalledTimes(times);
  });

  it.each([['a word', 'TOTAL', '-54.90'], ['a word and no amount', 'SALDO', ''], ['a dash', '-', '-54.90'], ['a code and no amount', 'T-2026-04', '']])('reads the rows as without it when a summary row has %s for its id', async (_what, id, amount) => {
    const ctx = setup();
    const withSummary = (...lines: Line[]) => `${numbered(...lines)}\n${id},${lines.at(-1)![0]},Total,${amount}`;
    // The summary row is listed, left out unless the person includes it.
    const summary = amount === '' ? [] : ['new, skip'];
    const read = async (...lines: Line[]) => (await (await ctx.stage(withSummary(...lines))).view()).rows.items.map(({ decision, status }) => `${status}, ${decision}`);
    expect(await read(RENT, CAFE, SALARY)).toEqual(['new, import', 'new, import', 'new, import', ...summary]);
    expect(await ctx.importAll(withSummary(RENT, CAFE, SALARY), { autoCommit: true })).toMatchObject({ imported: 3, skipped: summary.length });
    expect(await read(APRIL_RENT, BOOKS, TRAIN)).toEqual(['new, import', 'new, import', 'new, import', ...summary]);
    expect(await read(CAFE, SALARY, APRIL_RENT)).toEqual(['duplicate, skip', 'duplicate, skip', 'new, import', ...summary]);
    expect(await ctx.importAll(withSummary(APRIL_RENT, BOOKS, TRAIN), { autoCommit: true })).toMatchObject({ imported: 3, skipped: summary.length });
    expect(await texts()).toEqual(['Rent', 'Cafe Central', 'Salary', 'Rent', 'Bookshop', 'Train tickets']);
  });

  it('writes a summary row the person included, and knows it afterwards', async () => {
    const ctx = setup();
    const file = `${numbered(RENT, CAFE)}\nTOTAL,2026-03-05,Total,-803.50`;
    const { id, view } = await ctx.stage(file);
    await ctx.service().decide(ctx.scope, id, { decision: 'import', rowIds: [(await view()).rows.items[2]!.id] });
    await ctx.commit(id);
    expect(await texts()).toEqual(['Rent', 'Cafe Central', 'Total']);
    expect(await ctx.statuses(file)).toEqual(['duplicate', 'duplicate', 'duplicate']);
  });

  it('shows the new row of a short file that numbers its rows again as new', async () => {
    const ctx = setup();
    await ctx.importAll(numbered(CAFE, ['2026-03-06', 'Rent', '-800.00']));
    expect(await ctx.statuses(numbered(['2026-03-09', 'Gym', '-30.00'], CAFE, ['2026-03-06', 'Rent', '-800.00']))).toEqual(['new', 'duplicate', 'duplicate']);
  });

  /*
   * The rule before small numbers were weak evidence, to measure against: a row is stored when a
   * transaction has its id, which is its number, else what it says. A row it does not know is a
   * possible duplicate in the review when a transaction has its amount within three days.
   */
  const isKnownById = (id: string, stored: Transaction[]) => stored.some((row) => row.nordigenInternalTransactionId === id || row.internalTransactionId === id);
  const isLikeStored = ([day, , amount]: Line, stored: Transaction[]) => stored.some((row) => (row.uneditedSettlementAmount ?? row.settlementAmount) === Number(amount) && Math.abs(row.transactionDate!.getTime() - Date.parse(day)) <= 3 * 86_400_000);

  interface Payment { amount: string; day: number; gone?: boolean; number: number; stored: boolean; text: string }
  const lineOf = ({ amount, day, text }: Payment): Line => [`2026-03-${String(day).padStart(2, '0')}`, text, amount];
  const DAYS = 8;
  const payment = fc.record({ amount: fc.constantFrom('-3.50', '-9.00', '-20.00', '50.00'), day: fc.integer({ max: DAYS, min: 1 }), text: fc.constantFrom('Cafe', 'Rent', 'Books') });
  type Step<Value> = Value extends fc.Arbitrary<infer One> ? One : never;

  /* Exports of whole days with the bank's own ids, which stay while it books payments, changing their date, amount and name. */
  describe("over any exports with the bank's own ids", () => {
    const bankStep = fc.record({
      added: fc.array(payment, { maxLength: 4 }),
      changed: fc.array(fc.record({ amount: fc.option(fc.integer({ max: 9999, min: 1000 })), later: fc.integer({ max: 3, min: 0 }), name: fc.option(fc.constantFrom('Hotel', 'Cafe', 'Booked')), which: fc.nat() }), { maxLength: 3 }),
      first: fc.integer({ max: DAYS, min: 1 }),
      last: fc.integer({ max: DAYS + 6, min: 1 }),
      newestFirst: fc.boolean(),
      synced: fc.option(payment, { freq: 3 }),
    });
    const account = fc.record({ firstId: fc.constantFrom(1, 501, 1_048_573), steps: fc.array(bankStep, { maxLength: 5, minLength: 2 }) });

    /** Each export's rows, as the account was then. */
    function exportsOf({ firstId, steps }: Step<typeof account>) {
      const ledger: Payment[] = [];
      return steps.map(({ added, changed, first, last, newestFirst, synced }) => {
        for (const { amount, later, name, which } of ledger.length > 0 ? changed : []) {
          const index = which % ledger.length;
          const old = ledger[index]!;
          ledger[index] = { ...old, amount: amount === null ? old.amount : `-${(amount / 100).toFixed(2)}`, day: old.day + later, text: name ?? old.text };
        }
        for (const one of added) ledger.push({ ...one, number: firstId + ledger.length, stored: false });
        const rows = ledger.filter(({ day }) => day >= Math.min(first, last) && day <= Math.max(first, last)).sort((a, b) => a.day - b.day || a.number - b.number);
        if (newestFirst) rows.reverse();
        return { csv: withIds(rows.map(lineOf), (index) => rows[index]!.number), rows, synced };
      }).filter(({ rows }) => rows.length > 0);
    }

    /**
     * The cases the file cannot settle, which its numbers starting again would look like too: three or more
     * rows that share nothing with what is stored under their numbers and none that agrees, or three
     * renamed and priced anew beside new rows that say what they did. What reached the account after the
     * review or in one step (`unseen`) is not shown as possible, so there two rows do, or one beside such a new row.
     */
    function looksRestarted(rows: Payment[], stored: Map<number, Payment>, { unseen = false } = {}) {
      const pairs = rows.flatMap((row) => (stored.has(row.number) ? [[row, stored.get(row.number)!] as const] : []));
      const isSame = (a: Payment, b: Payment) => a.day === b.day && a.amount === b.amount && a.text === b.text;
      const isOther = (a: Payment, b: Payment) => a.amount !== b.amount && a.text !== b.text;
      const agreeing = pairs.filter(([a, b]) => isSame(a, b)).length;
      const isAgain = (one: Payment) => rows.some((row) => row.number !== one.number && isSame(row, one));
      const enough = unseen ? 2 : 3;
      return (agreeing === 0 && pairs.filter(([a, b]) => a.day !== b.day && isOther(a, b)).length >= enough)
        || pairs.filter(([a, b]) => isOther(a, b) && isAgain(b)).length >= enough
        || (unseen && pairs.some(([a, b]) => a.day !== b.day && isOther(a, b) && isAgain(b)))
        || pairs.some(([a, b]) => Math.abs(a.day - b.day) > 14);
    }

    async function sync({ amount, day, text }: Step<typeof payment>, index: number) {
      const em = db.em();
      em.create(Transaction, { accountKey: household.account, descriptionDirty: text, enableBankingTransactionId: `sync-${index}`, nordigenInternalTransactionId: `sync-${index}`, settlementAmount: Number(amount), settlementCurrencyKey: household.currency, transactionDate: new Date(`2026-03-0${day}T00:00:00Z`) }, { partial: true });
      await em.flush();
    }

    it('in one step, imports just the rows whose id is not stored', async () => {
      await fc.assert(fc.asyncProperty(account, async (one) => {
        household = await seedHousehold(db.em());
        const ctx = setup();
        const storedAs = new Map<number, Payment>();
        for (const [index, { csv, rows, synced }] of exportsOf(one).entries()) {
          if (synced) await sync(synced, index);
          if (looksRestarted(rows, storedAs, { unseen: true })) return;
          const before = await live();
          const { view } = await ctx.stage(csv, { autoCommit: true });
          const imported = (await view()).rows.items.map((row) => row.status === 'imported');
          expect(imported, `added from ${csv}`).toEqual(rows.map(({ number }) => !isKnownById(`ref:${number}`, before)));
          for (const row of rows) if (!storedAs.has(row.number)) storedAs.set(row.number, row);
        }
      }), { numRuns: 40, seed: 1876 });
    }, 60_000);

    it.each([['one at a time', 1], ['two open at once', 2]])('in reviews confirmed as proposed, %s, stores no payment twice and leaves out only what is like another', async (_how, open) => {
      await fc.assert(fc.asyncProperty(account, async (one) => {
        household = await seedHousehold(db.em());
        const ctx = setup();
        const storedAs = new Map<number, Payment>();
        const files = exportsOf(one);
        for (let start = 0; start < files.length; start += open) {
          const staged = [];
          for (const [index, file] of files.slice(start, start + open).entries()) {
            if (looksRestarted(file.rows, storedAs)) return;
            if (file.synced) await sync(file.synced, start + index);
            staged.push({ ...file, ...await ctx.stage(file.csv) });
          }
          for (const { csv, id, rows, view } of staged) {
            if (looksRestarted(rows, storedAs, { unseen: open > 1 })) return;
            const before = await live();
            const proposed = (await view()).rows.items;
            if (proposed.some((row) => row.decision === 'import')) await ctx.commit(id);
            const { items } = (await view()).rows;
            const isImported = (index: number) => items[index]!.status === 'imported';
            const isKnown = ({ number }: Payment) => isKnownById(`ref:${number}`, before);
            const again = rows.filter((row, index) => isImported(index) && isKnown(row));
            const leftOut = rows.filter((row, index) => !isImported(index) && !isKnown(row) && (proposed[index]!.status !== 'possible_duplicate' || !isLikeStored(lineOf(row), before)));
            expect({ again, leftOut }, `added from ${csv}`).toEqual({ again: [], leftOut: [] });
            for (const [index, row] of rows.entries()) if (isImported(index)) storedAs.set(row.number, row);
          }
        }
      }), { numRuns: 40, seed: 1876 });
    }, 60_000);
  });

  /*
   * Exports of whole days from one account that grows, is renamed by the bank and loses rows, in any
   * of the ways a file numbers its rows, the way changing between files. Rows of one day and amount
   * are counted together: nothing in a file tells a renamed one from another payment.
   */
  describe('over any sequence of exports', () => {
    const step = fc.record({
      added: fc.array(payment, { maxLength: 4 }),
      first: fc.integer({ max: DAYS, min: 1 }),
      last: fc.integer({ max: DAYS, min: 1 }),
      newestFirst: fc.boolean(),
      removed: fc.option(fc.nat(), { freq: 4 }),
      renamed: fc.option(fc.nat(), { freq: 4 }),
      shape: fc.constantFrom('restart', 'restart', 'from two', 'gaps', 'hash', 'own', 'none'),
    });
    const key = ({ amount, day }: Payment) => `${day}|${amount}`;
    const count = (payments: Payment[]) => payments.reduce((counts, one) => counts.set(key(one), (counts.get(key(one)) ?? 0) + 1), new Map<string, number>());

    async function play(steps: Step<typeof step>[], check: (file: Payment[], csv: string, mapping: StatementMapping | undefined, ledger: Payment[]) => Promise<void>) {
      const ledger: Payment[] = [];
      for (const { added, first, last, newestFirst, removed, renamed, shape } of steps) {
        for (const one of added) ledger.push({ ...one, number: ledger.length + 1, stored: false });
        if (ledger.length > 0 && removed !== null) ledger[removed % ledger.length]!.gone = true;
        if (ledger.length > 0 && renamed !== null) ledger[renamed % ledger.length]!.text += ' Lda';
        const file = ledger.filter(({ day, gone }) => !gone && day >= Math.min(first, last) && day <= Math.max(first, last)).sort((a, b) => a.day - b.day || a.number - b.number);
        if (newestFirst) file.reverse();
        if (file.length === 0) continue;
        const idOf = { 'from two': (index: number) => index + 2, 'gaps': (index: number) => index * 2 + 1, 'hash': (index: number) => `#${index + 1}`, 'none': (index: number) => index + 1, 'own': (index: number) => file[index]!.number, 'restart': (index: number) => index + 1 }[shape];
        await check(file, withIds(file.map(({ amount, day, text }): Line => [`2026-03-0${day}`, text, amount]), idOf), shape === 'none' ? BY_CONTENT : undefined, ledger);
      }
    }

    it('shows every new row as new or possible, and every stored one as a duplicate or possible', async () => {
      await fc.assert(fc.asyncProperty(fc.array(step, { maxLength: 4, minLength: 2 }), async (steps) => {
        household = await seedHousehold(db.em());
        const ctx = setup();
        await play(steps, async (file, csv, mapping, ledger) => {
          const { id, view } = await ctx.stage(csv, { mapping });
          const { items } = (await view()).rows;
          const stored = count(ledger.filter((one) => one.stored));
          const storedHere = count(file.filter((one) => one.stored));
          // As before, one under a number no transaction has is new when another row takes the transaction it is.
          const held = new Set((await live()).map((row) => row.nordigenInternalTransactionId));
          const unknown = count(file.filter((one, index) => one.stored && mapping === undefined && !held.has(`ref:${csv.split('\n')[index + 1]!.split('"')[1]!}`)));
          const [duplicates, fresh] = ['duplicate', 'new'].map((status) => count(file.filter((_, index) => items[index]!.status === status)));
          for (const [group, rows] of count(file)) {
            expect(duplicates!.get(group) ?? 0, `${group} taken as stored in ${csv}`).toBeLessThanOrEqual(stored.get(group) ?? 0);
            expect(fresh!.get(group) ?? 0, `${group} taken as new in ${csv}`).toBeLessThanOrEqual(rows - (storedHere.get(group) ?? 0) + (unknown.get(group) ?? 0));
          }
          // The person includes the new rows, and only those.
          const wanted = file.flatMap((one, index) => (one.stored ? [] : [items[index]!.id]));
          await ctx.service().decide(ctx.scope, id, { decision: 'skip', rowIds: items.map((row) => row.id) });
          if (wanted.length > 0) await ctx.service().decide(ctx.scope, id, { decision: 'import', rowIds: wanted });
          await ctx.commit(id);
          expect((await view()).session.counts.imported, `added from ${csv}`).toBe(wanted.length);
          for (const one of file) one.stored = true;
        });
      }), { numRuns: 40, seed: 1876 });
    }, 60_000);

    const groupOf = (row: Transaction) => `${row.transactionDate!.getUTCDate()}|${row.settlementAmount!.toFixed(2)}`;

    it('in one step, leaves out no new row whose number is free, and stores none again whose number is stored', async () => {
      await fc.assert(fc.asyncProperty(fc.array(step, { maxLength: 4, minLength: 2 }), async (steps) => {
        household = await seedHousehold(db.em());
        const ctx = setup();
        // Rows stored again so far: each can answer for a later one like it.
        const copies = new Map<string, number>();
        // Days and amounts of which a number's payment got another name while its name came under another number:
        // renamed or renumbered, one is new and nothing says which, so only how many were added counts.
        const unclear = new Set<string>();
        const storedAs = new Map<Payment, { id: string; text: string }>();
        await play(steps, async (file, csv, mapping, ledger) => {
          const before = await live();
          const held = new Set(before.map((row) => row.nordigenInternalTransactionId));
          const idOf = new Map(file.map((one, index) => [one, mapping ? '' : `ref:${csv.split('\n')[index + 1]!.split('"')[1]!}`]));
          await ctx.importAll(csv, { autoCommit: true, mapping });
          const known = new Set(before.map((row) => row.transactionKey));
          const added = (await live()).filter((row) => !known.has(row.transactionKey)).reduce((counts, row) => {
            const group = groupOf(row);
            return counts.set(group, (counts.get(group) ?? 0) + 1);
          }, new Map<string, number>());

          // Renamed by the bank and under another number: only the person can tell.
          const isRenamed = (one: Payment) => storedAs.get(one)!.text !== one.text && (idOf.get(one) === '' || storedAs.get(one)!.id !== idOf.get(one));
          // Under a number no transaction has, which may be another payment like it: as before, it is taken in.
          const isUnknown = (one: Payment) => idOf.get(one) !== '' && !held.has(idOf.get(one));
          const untold = count(file.filter((one) => one.stored && (isRenamed(one) || isUnknown(one))));
          const fresh = count(file.filter((one) => !one.stored));
          // As before, a number held by another payment can leave a row out; so can one the bank dropped.
          const takenNumber = count(file.filter((one) => !one.stored && held.has(idOf.get(one))));
          const dropped = count(ledger.filter((one) => one.stored && !file.includes(one)));
          for (const group of count(file).keys()) {
            if (unclear.has(group)) continue;
            const of = (counts: Map<string, number>) => counts.get(group) ?? 0;
            expect(of(added), `${group} stored again from ${csv}`).toBeLessThanOrEqual(of(fresh) + of(untold));
            expect(of(added), `${group} left out of ${csv}`).toBeGreaterThanOrEqual(of(fresh) - of(takenNumber) - of(dropped) - of(copies));
            copies.set(group, of(copies) + Math.max(0, of(added) - of(fresh)));
          }
          for (const one of file) {
            const holder = before.find((row) => row.nordigenInternalTransactionId === idOf.get(one));
            if (holder && groupOf(holder) === key(one) && holder.descriptionDirty !== one.text) unclear.add(key(one));
          }
          const missed = new Map([...count(file)].map(([group]) => [group, (fresh.get(group) ?? 0) - (added.get(group) ?? 0)]));
          for (const one of file) {
            const left = missed.get(key(one))!;
            if (!one.stored && left > 0 && held.has(idOf.get(one))) {
              missed.set(key(one), left - 1);
              continue;
            }
            if (!one.stored) storedAs.set(one, { id: held.has(idOf.get(one)) ? '' : idOf.get(one)!, text: one.text });
            one.stored = true;
          }
        });
      }), { numRuns: 40, seed: 1876 });
    }, 60_000);
  });
});
