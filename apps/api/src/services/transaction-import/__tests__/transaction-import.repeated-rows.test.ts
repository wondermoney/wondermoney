import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
// Follow-up jobs after a commit; they have no bearing on the stored rows.
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { columnName, handWrittenXlsx } from '@app/__tests__/__helpers__/xlsx-fixtures';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { AccountFinancialInstitution } from '@entity/AccountFinancialInstitution';
import { Transaction } from '@entity/Transaction';
import { TransactionImportRow } from '@entity/TransactionImportRow';
import { TransactionType } from '@entity/TransactionType';
import { transactionCreationService } from '@service/transaction/transaction-creation.service';
import { deleteTransactions } from '@service/transaction/transaction-deletion.service';

import { TransactionImportService } from '../transaction-import.service';

import { ynabStorage } from './ynab-import-helpers';

/*
 * Rows of a bank's own statement format with the same date and amount, which share one id made of
 * the two. Whatever the account already holds of them (none, one, all; as an older version stored
 * them; edited or deleted since) and however the file comes back (longer, shorter, in another
 * order), an import adds exactly the rows that are missing.
 */
type Line = [description: string, amount?: number, day?: number];

const date = (day: number) => new Date(Date.UTC(2026, 8, day));
const dashed = (day: number) => `${String(day).padStart(2, '0')}-09-2026`;
const filler = (rows: number) => Array.from({ length: rows }, () => ['x']);

const LAYOUTS: Record<string, (lines: Line[]) => unknown[][]> = {
  activobank: (lines) => [...filler(8), ...lines.map(([text, amount = -1.2, day = 1]) => [date(day), date(day), text, amount, 100])],
  bankinter: (lines) => [...filler(8), ...lines.map(([text, amount = -1.2, day = 1]) => [dashed(day), date(day), text, '-', amount, 'EUR', 100, '-', '-']), ...filler(2)],
  bcp: (lines) => [...filler(13), ...lines.map(([text, amount = -1.2, day = 1]) => [date(day), date(day), text, amount, 'Débito', 100]), ...filler(1)],
  bpi: (lines) => [...filler(13), ...lines.map(([text, amount = -1.2, day = 1]) => [dashed(day), '', text, amount, 100]), ...filler(3)],
  montepio: (lines) => [...filler(9), ...lines.map(([text, amount = -1.2, day = 1]) => [date(day), date(day), text, String(amount).replace('.', ','), '100,00'])],
};

function xlsx(rows: unknown[][]): Buffer {
  const cell = (value: unknown, address: string) => {
    if (value instanceof Date) return `<c r="${address}" t="d"><v>${value.toISOString()}</v></c>`;
    return typeof value === 'number' ? `<c r="${address}"><v>${value}</v></c>` : `<c r="${address}" t="inlineStr"><is><t>${String(value)}</t></is></c>`;
  };
  return handWrittenXlsx({ cells: {}, sheetData: rows.map((cells, row) => `<row r="${row + 1}">${cells.map((value, column) => cell(value, `${columnName(column)}${row + 1}`)).join('')}</row>`).join('') });
}

const CAFE: Line = ['CAFE CENTRAL'];
const BAKERY: Line = ['PADARIA DO BAIRRO'];
const KIOSK: Line = ['QUIOSQUE NORTE'];

describe('rows of a bank statement with the same date and amount', () => {
  const db = useTestDatabase();
  let household: Household;

  beforeEach(async () => {
    const em = db.em();
    household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
    await em.flush();
    await useBank('activobank');
  });

  const ownerScope = () => ({ appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey });

  async function useBank(name: string, account: Account = household.account) {
    const em = db.em();
    const institution = (await em.findOne(AccountFinancialInstitution, { name })) ?? em.create(AccountFinancialInstitution, { displayName: name, id: name, name }, { partial: true });
    (await em.findOneOrFail(Account, { accountKey: account.accountKey })).accountFinancialInstitutionKey = institution;
    await em.flush();
  }

  function setup(chunkSize?: number) {
    const ctx = ynabStorage();
    const files = new Map<string, Buffer>();
    const storage = { ...ctx.storage, getObjectBuffer: (_bucket: string, key: string) => Promise.resolve(files.get(key) ?? Buffer.alloc(0)), getObjectSize: (_bucket: string, key: string) => Promise.resolve(files.get(key)?.length) };
    const service = () => new TransactionImportService(DI.em.fork(), { chunkSize, enqueue: ctx.enqueue, storage });
    const runLastJob = () => {
      const job = ctx.sent.at(-1)!;
      return service().run(job.data.correlationId, `job-${ctx.sent.length}`, job.data.mode);
    };
    const stage = async (lines: Line[], { account = household.account, autoCommit = false, bank = 'activobank' } = {}) => {
      const key = `account-${account.accountKey}-bank-${files.size + 1}.csv`;
      files.set(key, xlsx(LAYOUTS[bank]!(lines)));
      const { id } = await service().create(ownerScope(), { accountId: account.accountKey, autoCommit, format: 'statement', key });
      await runLastJob();
      return { id, view: () => service().get(ownerScope(), id, { pageSize: 200 }) };
    };
    const commit = async (id: string) => {
      await service().commit(ownerScope(), id);
      await runLastJob();
    };
    const statuses = async (lines: Line[], options?: Parameters<typeof stage>[1]) => (await (await stage(lines, options)).view()).rows.items.map((row) => row.status);
    const importAll = async (lines: Line[], options?: Parameters<typeof stage>[1]) => {
      const { id, view } = await stage(lines, options);
      await commit(id);
      return (await view()).session.counts;
    };
    return { commit, importAll, service, stage, statuses };
  }

  const live = (account: Account = household.account) => db.em().find(Transaction, { accountKey: account, deletedAt: null }, { filters: false, orderBy: { transactionKey: 'ASC' }, populate: ['accountKey'] });
  const texts = async () => (await live()).map((row) => row.descriptionDirty ?? row.description).sort();

  /** What an older version left: the first of equal rows, under the id they all share. */
  async function importedByOlderVersion(ctx: ReturnType<typeof setup>, line: Line) {
    await ctx.importAll([line]);
    const stored = (await live()).at(-1)!;
    expect(stored.nordigenInternalTransactionId).toBe(Buffer.from(`${stored.transactionDate!.getTime()}--1.2`).toString('base64'));
    return stored;
  }

  /** A payment of -1.20 on the same day that no file import described. */
  async function unlike(ctx: ReturnType<typeof setup>, fields: { description?: string; descriptionDirty?: string; enableBankingTransactionId?: string }) {
    const stored = await importedByOlderVersion(ctx, CAFE);
    await db.em().nativeUpdate(Transaction, { transactionKey: stored.transactionKey }, { description: 'Mine', descriptionDirty: null, nordigenInternalTransactionId: null, transactionMerchantKey: null, ...fields });
  }

  describe.each(Object.keys(LAYOUTS))('%s', (bank) => {
    beforeEach(() => useBank(bank));

    it('imports every one, and none again whatever the order they come back in', async () => {
      const ctx = setup();
      const [first] = (await (await ctx.stage([CAFE, CAFE, BAKERY], { bank })).view()).rows.items;
      expect(first?.normalized?.amount).toBe(-1.2);

      expect(await ctx.importAll([CAFE, CAFE, BAKERY], { bank })).toMatchObject({ imported: 3, skipped: 0 });
      expect(await ctx.statuses([CAFE, CAFE, BAKERY], { bank })).toEqual(['duplicate', 'duplicate', 'duplicate']);
      expect(await ctx.statuses([BAKERY, CAFE, CAFE], { bank })).toEqual(['duplicate', 'duplicate', 'duplicate']);
    });

    it('adds only the rows an older version skipped', async () => {
      const ctx = setup();
      const stored = await (async () => { await ctx.importAll([BAKERY], { bank }); return (await live())[0]!; })();

      const session = await ctx.stage([CAFE, CAFE, BAKERY], { bank });
      expect((await session.view()).rows.items.map((row) => [row.status, row.matchedTransaction?.id])).toEqual([['new', undefined], ['new', undefined], ['duplicate', stored.transactionKey]]);
      await ctx.commit(session.id);
      expect(await texts()).toEqual(['CAFE CENTRAL', 'CAFE CENTRAL', 'PADARIA DO BAIRRO']);
      expect(await ctx.statuses([CAFE, BAKERY, CAFE], { bank })).toEqual(['duplicate', 'duplicate', 'duplicate']);
    });
  });

  it('keeps today\'s id for the first row, and adds one more when the file grows by one more like it', async () => {
    const ctx = setup();
    await importedByOlderVersion(ctx, CAFE);

    expect(await ctx.importAll([CAFE, CAFE, CAFE])).toMatchObject({ imported: 2, skipped: 1 });
    expect(await ctx.importAll([KIOSK, CAFE, CAFE, CAFE, CAFE])).toMatchObject({ imported: 2, skipped: 3 });
    expect(await texts()).toEqual(['CAFE CENTRAL', 'CAFE CENTRAL', 'CAFE CENTRAL', 'CAFE CENTRAL', 'QUIOSQUE NORTE']);
  });

  it('recognises each row of a shorter file', async () => {
    const ctx = setup();
    await ctx.importAll([CAFE, BAKERY, CAFE, CAFE]);

    for (const line of [CAFE, BAKERY]) expect(await ctx.statuses([line])).toEqual(['duplicate']);
    // Only the last of the coffees is left, under an id a file with one coffee does not make.
    const coffees = (await live()).filter((row) => row.descriptionDirty === 'CAFE CENTRAL');
    await deleteTransactions(db.em(), ownerScope(), coffees.slice(0, 2));
    expect(await ctx.statuses([CAFE])).toEqual(['duplicate']);
  });

  it('counts the copies a person made an older version import anyway', async () => {
    const ctx = setup();
    const stored = await importedByOlderVersion(ctx, CAFE);
    const forced = await addTransaction(db.em(), household, { amount: -1.2, date: stored.transactionDate!, status: 'BOOKED' });
    await db.em().nativeUpdate(Transaction, { transactionKey: forced.transactionKey }, { descriptionDirty: 'PADARIA DO BAIRRO', internalTransactionId: stored.internalTransactionId });

    expect(await ctx.statuses([BAKERY, KIOSK, CAFE])).toEqual(['duplicate', 'new', 'duplicate']);
  });

  it('recognises a row whose amount and description the person changed', async () => {
    const ctx = setup();
    await ctx.importAll([CAFE, BAKERY]);
    await db.em().nativeUpdate(Transaction, { accountKey: household.account }, { description: 'Mine', editedSettlementAmount: -7, settlementAmount: -7, transactionMerchantKey: null, uneditedSettlementAmount: -1.2 });

    expect(await ctx.statuses([BAKERY, KIOSK, CAFE])).toEqual(['duplicate', 'new', 'duplicate']);
  });

  // The apps send an entry's amount without a sign (its type says which way it goes) and its day as a
  // date with no time, the date and amount a file's own row has.
  it.each([
    ['a payment', 'PAYMENT', ['duplicate', 'new']],
    ['a deposit', 'DEPOSIT', ['new', 'duplicate']],
  ] as const)('takes %s typed by hand for the row going the same way, not for a refund of that day', async (_kind, typeName, expected) => {
    const ctx = setup();
    const type = await db.em().findOneOrFail(TransactionType, { name: typeName });
    await transactionCreationService.createTransaction({
      accountId: household.account.accountKey, appuserKey: household.appuser.appuserKey, enteredByHand: true, settlementAmount: 20, settlementCurrencyId: household.currency.currencyKey,
      transactionDate: date(1), transactionMerchantName: 'Loja', transactionTypeId: type.transactionTypeKey,
    });

    expect(await ctx.statuses([['LOJA', -20], ['LOJA', 20]])).toEqual(expected);
  });

  describe('a payment of 20 typed by hand at Padaria do Bairro', () => {
    /** `olderId`: as entries were stored before their id had the sign of their type. */
    async function type({ olderId = false } = {}) {
      const { transactionTypeKey } = await db.em().findOneOrFail(TransactionType, { name: 'PAYMENT' });
      const typed = await transactionCreationService.createTransaction({
        accountId: household.account.accountKey, appuserKey: household.appuser.appuserKey, enteredByHand: true, settlementAmount: 20, settlementCurrencyId: household.currency.currencyKey,
        transactionDate: date(1), transactionMerchantName: 'Padaria do Bairro', transactionTypeId: transactionTypeKey,
      });
      if (olderId) await db.em().nativeUpdate(Transaction, { transactionKey: typed.transactionKey }, { internalTransactionId: Buffer.from(`${date(1).getTime()}-20`).toString('base64') });
    }
    const amounts = async () => (await live()).map((row) => row.settlementAmount).sort((a, b) => a! - b!);

    it('is not a payment at another merchant, which a one-step import adds', async () => {
      const ctx = setup();
      await type();
      expect(await ctx.statuses([['FARMACIA CENTRAL', -20]])).toEqual(['possible_duplicate']);
      expect(await ctx.statuses([['FARMACIA CENTRAL', -20], ['PADARIA DO BAIRRO', -20]])).toEqual(['new', 'duplicate']);

      await ctx.stage([['FARMACIA CENTRAL', -20]], { autoCommit: true });
      expect(await amounts()).toEqual([-20, -20]);
    });

    it('is the payment at the same merchant, or one whose merchant the file does not name', async () => {
      const ctx = setup();
      await type();
      expect(await ctx.statuses([['COMPRA 4412 PADARIA BAIRRO', -20]])).toEqual(['duplicate']);
      expect(await ctx.statuses([['COMPRA 4412', -20]])).toEqual(['duplicate']);

      await ctx.stage([['PADARIA DO BAIRRO', -20]], { autoCommit: true });
      expect(await amounts()).toEqual([-20]);
    });

    it('each of two typed entries answers for the row of its own merchant', async () => {
      const ctx = setup();
      await type();
      await addTransaction(db.em(), household, { amount: -20, date: date(1), status: 'BOOKED' }).then(({ transactionKey }) => db.em().nativeUpdate(Transaction, { transactionKey }, { description: 'Quiosque Norte', internalTransactionId: Buffer.from(`${date(1).getTime()}--20`).toString('base64') }));
      expect(await ctx.statuses([['QUIOSQUE NORTE', -20], ['FARMACIA CENTRAL', -20]])).toEqual(['duplicate', 'possible_duplicate']);
    });

    it('typed before the upgrade, does not swallow a refund of that day', async () => {
      const ctx = setup();
      await type({ olderId: true });
      expect(await ctx.statuses([['PADARIA DO BAIRRO', 20]])).toEqual(['new']);

      await ctx.stage([['PADARIA DO BAIRRO', 20]], { autoCommit: true });
      expect(await amounts()).toEqual([-20, 20]);
    });
  });

  it('counts an entry typed by hand, its date changed since, for one row', async () => {
    const ctx = setup();
    const typed = await importedByOlderVersion(ctx, CAFE);
    await db.em().nativeUpdate(Transaction, { transactionKey: typed.transactionKey }, { description: 'Padaria do Bairro', descriptionDirty: null, nordigenInternalTransactionId: null, transactionDate: date(20), transactionMerchantKey: null });

    expect(await ctx.statuses([KIOSK])).toEqual(['duplicate']);
    expect(await ctx.statuses([CAFE, BAKERY])).toEqual(['new', 'duplicate']);
    // Nothing says which of these it is: one is shown for the person to decide.
    expect(await ctx.statuses([CAFE, KIOSK])).toEqual(['possible_duplicate', 'new']);
  });

  it('counts a payment the bank sync stored under the same date and amount, whose description is the sync\'s own', async () => {
    const ctx = setup();
    const synced = await importedByOlderVersion(ctx, CAFE);
    await db.em().nativeUpdate(Transaction, { transactionKey: synced.transactionKey }, { descriptionDirty: 'POS 4412', enableBankingTransactionId: 'eb-1', nordigenInternalTransactionId: null });

    expect(await ctx.statuses([CAFE])).toEqual(['duplicate']);
    expect(await ctx.statuses([BAKERY, CAFE])).toEqual(['new', 'duplicate']);
  });

  it('offers a row stored with another description as a possible duplicate, and stores it when chosen', async () => {
    const ctx = setup();
    const stored = await importedByOlderVersion(ctx, CAFE);
    const session = await ctx.stage([BAKERY]);
    expect((await session.view()).rows.items).toMatchObject([{ decision: 'skip', matchedTransaction: { id: stored.transactionKey }, status: 'possible_duplicate' }]);

    await ctx.service().decide(ownerScope(), session.id, { decision: 'import', status: 'possible_duplicate' });
    await ctx.commit(session.id);
    expect(await texts()).toEqual(['CAFE CENTRAL', 'PADARIA DO BAIRRO']);
    expect(await ctx.statuses([BAKERY, CAFE])).toEqual(['duplicate', 'duplicate']);
  });

  it('offers a deleted row again, once, and leaves the ones like it alone', async () => {
    const ctx = setup();
    await ctx.importAll([CAFE, CAFE, BAKERY]);
    await deleteTransactions(db.em(), ownerScope(), (await live()).slice(0, 1));

    expect(await ctx.importAll([BAKERY, CAFE, CAFE])).toMatchObject({ failed: 0, imported: 1, skipped: 2 });
    expect(await texts()).toEqual(['CAFE CENTRAL', 'CAFE CENTRAL', 'PADARIA DO BAIRRO']);
    expect(await ctx.statuses([CAFE, CAFE, BAKERY])).toEqual(['duplicate', 'duplicate', 'duplicate']);
  });

  it('writes them all when the commit takes them in several chunks', async () => {
    const ctx = setup(1);
    expect(await ctx.importAll([CAFE, CAFE, BAKERY, CAFE])).toMatchObject({ failed: 0, imported: 4, skipped: 0 });
  });

  it('settles again at the commit, when another import stored some of them since the review', async () => {
    const ctx = setup(1);
    const waiting = await ctx.stage([CAFE, BAKERY, CAFE]);
    await ctx.importAll([BAKERY, KIOSK]);

    await ctx.commit(waiting.id);
    expect((await waiting.view()).session.counts).toMatchObject({ failed: 0, imported: 2, skipped: 1 });
    expect(await texts()).toEqual(['CAFE CENTRAL', 'CAFE CENTRAL', 'PADARIA DO BAIRRO', 'QUIOSQUE NORTE']);
  });

  it('imports them in a one-step import, and adds nothing the second time', async () => {
    const ctx = setup();
    await ctx.stage([CAFE, CAFE, BAKERY], { autoCommit: true });
    await ctx.stage([BAKERY, CAFE, CAFE], { autoCommit: true });
    expect(await texts()).toEqual(['CAFE CENTRAL', 'CAFE CENTRAL', 'PADARIA DO BAIRRO']);
  });

  it('in a one-step import, which no one reviews, skips a row the bank has since described otherwise', async () => {
    const ctx = setup();
    await ctx.stage([['COMPRA 4412 CAFE CENTRAL']], { autoCommit: true });
    const again = await ctx.stage([['CAFE CENTRAL LISBOA PT']], { autoCommit: true });

    expect(await texts()).toEqual(['COMPRA 4412 CAFE CENTRAL']);
    expect((await again.view()).session.counts).toMatchObject({ imported: 0, skipped: 1 });
  });

  it.each([
    ['typed by hand', {}],
    ['stored by the bank sync', { descriptionDirty: 'POS 4412', enableBankingTransactionId: 'eb-1' }],
  ])('in a one-step import, counts a payment %s for one row when nothing says which', async (_how, stored) => {
    const ctx = setup();
    await unlike(ctx, stored);

    await ctx.stage([CAFE, KIOSK], { autoCommit: true });
    expect(await live()).toHaveLength(2);
  });

  describe.each([['chunk by chunk', false], ['row by row, once the database refused the chunk', true]])('rows the person included, written %s', (_how, refuse) => {
    /** Import every row, whatever its status, in chunks of one, or in one chunk the database refuses for another row in it. */
    async function includeAll(ctx: ReturnType<typeof setup>, lines: Line[]) {
      const session = await ctx.stage(refuse ? [...lines, ['REFUSED', -66.6]] : lines);
      for (const status of ['duplicate', 'possible_duplicate'] as const) await ctx.service().decide(ownerScope(), session.id, { decision: 'import', status });
      const connection = db.em().getConnection();
      if (refuse) {
        await connection.execute(`create or replace function wm_test_refuse_row() returns trigger language plpgsql as $$ begin
          if new.settlement_amount = -66.6 then raise exception 'refused' using errcode = '23514'; end if;
          return new; end $$`);
        await connection.execute('create trigger wm_test_refuse_row before insert on "transaction" for each row execute function wm_test_refuse_row()');
      }
      try {
        await ctx.commit(session.id);
      } finally {
        if (refuse) await connection.execute('drop trigger wm_test_refuse_row on "transaction"');
      }
      return (await session.view()).rows.items.slice(0, lines.length).map((row) => row.status);
    }

    it.each([
      ['the first may be the hand-typed one', [CAFE, KIOSK]],
      ['the second may be the hand-typed one', [KIOSK, ['MINE CAFE CENTRAL PORTO']]],
    ] as [string, Line[]][])('imports both beside a hand-typed payment: %s', async (_which, lines) => {
      const ctx = setup(refuse ? undefined : 1);
      await unlike(ctx, { description: 'Mine own typed words' });
      expect(await ctx.statuses(lines)).toContain('possible_duplicate');

      expect(await includeAll(ctx, lines)).toEqual(['imported', 'imported']);
      expect(await live()).toHaveLength(3);
    });

    it('imports both of two alike beside the one stored', async () => {
      const ctx = setup(refuse ? undefined : 1);
      await importedByOlderVersion(ctx, CAFE);

      expect(await includeAll(ctx, [CAFE, CAFE])).toEqual(['imported', 'imported']);
      expect(await texts()).toEqual(['CAFE CENTRAL', 'CAFE CENTRAL', 'CAFE CENTRAL']);
    });
  });

  it('skips an included possible duplicate only once another import stored that very row', async () => {
    const ctx = setup(1);
    await importedByOlderVersion(ctx, CAFE);
    const session = await ctx.stage([BAKERY]);
    await ctx.service().decide(ownerScope(), session.id, { decision: 'import', status: 'possible_duplicate' });
    await ctx.importAll([CAFE, BAKERY]);

    await ctx.commit(session.id);
    expect((await session.view()).session.counts).toMatchObject({ imported: 0, skipped: 1 });
    expect(await texts()).toEqual(['CAFE CENTRAL', 'PADARIA DO BAIRRO']);
  });

  describe.each([['one by one', 1], ['in one chunk', undefined]])('rows written %s after someone typed other payments of that amount for the day', (_how, chunkSize) => {
    it.each([
      ['one', [BAKERY, KIOSK], ['skipped', 'imported']],
      ['two', [BAKERY, KIOSK, CAFE], ['skipped', 'imported', 'imported']],
    ] as [string, Line[], string[]][])('stores every row the review showed as new, with %s typed since', async (_count, lines, expected) => {
      const ctx = setup(chunkSize);
      const stored = await importedByOlderVersion(ctx, BAKERY);
      const session = await ctx.stage(lines);
      expect((await session.view()).rows.items.map((row) => row.status)).toEqual(['duplicate', ...lines.slice(1).map(() => 'new')]);
      for (const _new of lines.slice(1)) {
        const typed = await addTransaction(db.em(), household, { amount: -1.2, date: stored.transactionDate!, status: 'BOOKED' });
        await db.em().nativeUpdate(Transaction, { transactionKey: typed.transactionKey }, { description: 'Mercearia', internalTransactionId: stored.internalTransactionId });
      }

      await ctx.commit(session.id);
      expect((await session.view()).rows.items.map((row) => row.status)).toEqual(expected);
      expect(await live()).toHaveLength(1 + 2 * (lines.length - 1));
      // Each has an id of its own, so the file adds nothing the next time.
      expect(await ctx.statuses(lines)).toEqual(lines.map(() => 'duplicate'));
    });
  });

  it('looks only at the account the file goes to', async () => {
    const ctx = setup();
    await ctx.importAll([CAFE, BAKERY]);
    const other = await addAccount(db.em(), household, { name: 'Savings' });
    await useBank('activobank', other);
    expect(await ctx.statuses([BAKERY, CAFE], { account: other })).toEqual(['new', 'new']);

    const importer = household;
    household = await seedHousehold(db.em());
    await useBank('activobank');
    expect(household.tenant.tenantKey).not.toBe(importer.tenant.tenantKey);
    expect(await ctx.statuses([BAKERY, CAFE])).toEqual(['new', 'new']);
  });

  it('still reads a review staged before rows carried both ids', async () => {
    const ctx = setup();
    const session = await ctx.stage([CAFE]);
    const em = db.em();
    for (const row of await em.find(TransactionImportRow, {})) {
      const { sharedIdentity: _none, ...normalized } = row.normalized!;
      row.normalized = normalized;
    }
    await em.flush();
    await ctx.commit(session.id);
    expect(await ctx.statuses([CAFE, BAKERY])).toEqual(['duplicate', 'new']);
  });
});
