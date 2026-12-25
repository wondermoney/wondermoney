import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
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
    const storage = { ...ctx.storage, getObjectBuffer: (_bucket: string, key: string) => Promise.resolve(files.get(key) ?? Buffer.alloc(0)), getObjectSize: (_bucket: string, key: string) => Promise.resolve(files.get(key)?.length) };
    const service = () => new TransactionImportService(DI.em.fork(), { chunkSize: 2, enqueue: ctx.enqueue, storage });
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
    return { commit: async (id: string) => { await service().commit(scope, id); await runLastJob(); }, importAll, scope, service, stage, statuses };
  }

  const live = () => db.em().find(Transaction, { accountKey: household.account, deletedAt: null }, { filters: false, orderBy: { transactionKey: 'ASC' } });
  const texts = async () => (await live()).map((row) => row.descriptionDirty);
  const ids = async () => (await live()).map((row) => row.nordigenInternalTransactionId?.split(':')[0]);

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

    expect(await ctx.importAll(numbered(RENT, CAFE, CAFE, CAFE))).toMatchObject({ imported: 2, skipped: 2 });
    expect(await ctx.statuses(numbered(CAFE, CAFE, CAFE, RENT))).toEqual(['duplicate', 'duplicate', 'duplicate', 'duplicate']);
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

  /*
   * Exports of whole days from one account that grows, is renamed by the bank and loses rows, in any
   * of the ways a file numbers its rows, the way changing between files. Rows of one day and amount
   * are counted together: nothing in a file tells a renamed one from another payment.
   */
  describe('over any sequence of exports', () => {
    const DAYS = 8;
    const payment = fc.record({ amount: fc.constantFrom('-3.50', '-9.00', '-20.00', '50.00'), day: fc.integer({ max: DAYS, min: 1 }), text: fc.constantFrom('Cafe', 'Rent', 'Books') });
    const step = fc.record({
      added: fc.array(payment, { maxLength: 4 }),
      first: fc.integer({ max: DAYS, min: 1 }),
      last: fc.integer({ max: DAYS, min: 1 }),
      newestFirst: fc.boolean(),
      removed: fc.option(fc.nat(), { freq: 4 }),
      renamed: fc.option(fc.nat(), { freq: 4 }),
      shape: fc.constantFrom('restart', 'restart', 'from two', 'gaps', 'hash', 'own', 'none'),
    });
    interface Payment { amount: string; day: number; gone?: boolean; number: number; stored: boolean; text: string }
    const key = ({ amount, day }: Payment) => `${day}|${amount}`;
    const count = (payments: Payment[]) => payments.reduce((counts, one) => counts.set(key(one), (counts.get(key(one)) ?? 0) + 1), new Map<string, number>());

    async function play(steps: (typeof step extends fc.Arbitrary<infer Step> ? Step : never)[], check: (file: Payment[], csv: string, mapping: StatementMapping | undefined, ledger: Payment[]) => Promise<void>) {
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
          const [duplicates, fresh] = ['duplicate', 'new'].map((status) => count(file.filter((_, index) => items[index]!.status === status)));
          for (const [group, rows] of count(file)) {
            expect(duplicates!.get(group) ?? 0, `${group} taken as stored in ${csv}`).toBeLessThanOrEqual(stored.get(group) ?? 0);
            expect(fresh!.get(group) ?? 0, `${group} taken as new in ${csv}`).toBeLessThanOrEqual(rows - (storedHere.get(group) ?? 0));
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
