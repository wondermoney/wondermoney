import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
// Follow-up jobs after a commit; they have no bearing on the stored rows.
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { columnName, handWrittenXlsx } from '@app/__tests__/__helpers__/xlsx-fixtures';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { AccountFinancialInstitution } from '@entity/AccountFinancialInstitution';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import { detectStatement, toStatementPreview } from '@service/account/account-statement-detection.service';

import { TransactionImportService } from '../transaction-import.service';

import { ynabStorage } from './ynab-import-helpers';

/*
 * The end of a BPI, BCP or Bankinter statement, from the spreadsheet itself to the stored
 * transactions. Invented rows: what these banks write below the transactions is not known here.
 */
type Line = [day: number, description: string, amount: number, balance: number];

const dashed = (day: number) => `${String(day).padStart(2, '0')}-09-2026`;
const date = (day: number) => new Date(Date.UTC(2026, 8, day));

const BANKS = {
  bankinter: { footer: 2, header: ['Data', 'Data valor', 'Descrição', '', 'Valor', 'Moeda', 'Saldo'], row: ([day, text, amount, balance]: Line) => [dashed(day), date(day), text, null, amount, 'EUR', balance], start: 8 },
  bcp: { footer: 1, header: ['Data', 'Data valor', 'Descrição', 'Valor', 'Tipo', 'Saldo'], row: ([day, text, amount, balance]: Line) => [date(day), date(day), text, amount, amount < 0 ? 'Débito' : 'Crédito', balance], start: 13 },
  bpi: { footer: 3, header: ['Data', 'Data valor', 'Descrição', 'Valor', 'Saldo'], row: ([day, text, amount, balance]: Line) => [dashed(day), null, text, amount, balance], start: 13 },
};
type Bank = keyof typeof BANKS;

const LINES: Line[] = [[1, 'SALARIO', 1000, 1500], [2, 'RENDA', -600, 900], [3, 'CAFE', -1.2, 898.8], [4, 'PADARIA', -3.1, 895.7], [5, 'LIVRARIA', -20, 875.7]];
/** Dated like the last payment, and of its amount; the balance does not follow. */
const CLOSING: Line = [5, 'FECHO', -20, 875.7];

/** The bank's file: its header, the lines, and `blanks` empty rows inside the sheet's range. */
function file(bank: Bank, lines: Line[], blanks: number, last: unknown[][] = []): Buffer {
  const { header, row, start } = BANKS[bank];
  const rows: unknown[][] = [...Array.from({ length: start - 1 }, () => []), header, ...lines.map((line) => row(line)), ...last, ...Array.from({ length: blanks }, () => [])];
  const cell = (value: unknown, address: string) => {
    if (value === null || value === '') return `<c r="${address}"/>`;
    if (value instanceof Date) return `<c r="${address}" t="d"><v>${value.toISOString()}</v></c>`;
    return typeof value === 'number' ? `<c r="${address}"><v>${value}</v></c>` : `<c r="${address}" t="inlineStr"><is><t>${String(value)}</t></is></c>`;
  };
  return handWrittenXlsx({ cells: {}, dimension: `A1:${columnName(header.length - 1)}${rows.length}`, sheetData: rows.map((cells, at) => `<row r="${at + 1}">${cells.map((value, column) => cell(value, `${columnName(column)}${at + 1}`)).join('')}</row>`).join('') });
}

describe.each(Object.keys(BANKS) as Bank[])('the end of a %s statement', (bank) => {
  const db = useTestDatabase();
  const { footer } = BANKS[bank];
  let household: Household;

  beforeEach(async () => {
    const em = db.em();
    household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
    const institution = em.create(AccountFinancialInstitution, { displayName: bank, id: bank, name: bank }, { partial: true });
    (await em.findOneOrFail(Account, { accountKey: household.account.accountKey })).accountFinancialInstitutionKey = institution;
    await em.flush();
  });

  function setup() {
    const scope = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const ctx = ynabStorage();
    const files = new Map<string, Buffer>();
    const storage = { ...ctx.storage, getObjectBuffer: (_bucket: string, key: string) => Promise.resolve(files.get(key) ?? Buffer.alloc(0)), getObjectSize: (_bucket: string, key: string) => Promise.resolve(files.get(key)?.length) };
    const service = () => new TransactionImportService(DI.em.fork(), { enqueue: ctx.enqueue, storage });
    const runLastJob = () => {
      const job = ctx.sent.at(-1)!;
      return service().run(job.data.correlationId, `job-${ctx.sent.length}`, job.data.mode);
    };
    const stage = async (buffer: Buffer, autoCommit = false) => {
      const key = `account-${household.account.accountKey}-footer-${files.size + 1}.csv`;
      files.set(key, buffer);
      const { id } = await service().create(scope, { accountId: household.account.accountKey, autoCommit, format: 'statement', key });
      await runLastJob();
      const view = () => service().get(scope, id, { pageSize: 200 });
      const outcomes = async () => (await view()).rows.items.map(({ decision, normalized, status }) => `${normalized?.description}: ${status}, ${decision}`);
      return { id, outcomes, view };
    };
    const commit = async (id: string) => { await service().commit(scope, id); await runLastJob(); };
    return { commit, scope, service, stage };
  }

  const stored = async () => (await db.em().find(Transaction, { accountKey: household.account, deletedAt: null }, { filters: false, orderBy: { transactionKey: 'ASC' } })).map((row) => row.descriptionDirty);
  const texts = LINES.map(([, text]) => text);

  it('imports every transaction whatever the length of the footer, and knows them all afterwards', async () => {
    const ctx = setup();
    const first = await ctx.stage(file(bank, LINES, footer));
    await ctx.commit(first.id);
    expect(await stored()).toEqual(texts);

    for (let blanks = footer; blanks >= 0; blanks--) {
      expect(await (await ctx.stage(file(bank, LINES, blanks))).outcomes()).toEqual(texts.map((text) => `${text}: duplicate, skip`));
      expect(toStatementPreview(await detectStatement({ bankName: bank, buffer: file(bank, LINES, blanks) }), 'EUR')).toMatchObject({ source: 'bank', totalRows: LINES.length });
    }
  });

  it('lists a dated closing balance without including it, and stores it only when the person does', async () => {
    const ctx = setup();
    const statement = file(bank, [...LINES, CLOSING], footer - 1);
    expect(toStatementPreview(await detectStatement({ bankName: bank, buffer: statement }), 'EUR')).toMatchObject({ source: 'bank', totalRows: LINES.length });

    const { id, outcomes, view } = await ctx.stage(statement);
    expect(await outcomes()).toEqual([...texts.map((text) => `${text}: new, import`), 'FECHO: new, skip']);
    await ctx.commit(id);
    expect(await stored()).toEqual(texts);

    const again = await ctx.stage(statement);
    expect((await again.outcomes()).slice(0, -1)).toEqual(texts.map((text) => `${text}: duplicate, skip`));
    await ctx.service().decide(ctx.scope, again.id, { decision: 'import', rowIds: [(await again.view()).rows.items.at(-1)!.id] });
    await ctx.commit(again.id);
    expect(await stored()).toEqual([...texts, 'FECHO']);
    expect(await (await ctx.stage(statement)).outcomes()).toEqual([...texts, 'FECHO'].map((text) => `${text}: duplicate, skip`));
    expect((await view()).session.counts).toMatchObject({ imported: LINES.length, skipped: 1 });
  });

  it('leaves the closing balance out of a one-step import', async () => {
    await setup().stage(file(bank, [...LINES, CLOSING], footer - 1), true);
    expect(await stored()).toEqual(texts);
  });

  it('succeeds in one step, with no unreadable row, over a dated last row that has no description or no currency', async () => {
    const ctx = setup();
    const cells: unknown[] = BANKS[bank].row(CLOSING);
    const without = (column: number) => cells.map((cell, at) => (at === column ? null : cell));
    for (const last of [without(2), ...(bank === 'bankinter' ? [without(5)] : [])]) {
      const statement = file(bank, LINES, footer - 1, [last]);
      for (const imported of [await ctx.stage(statement, true), await ctx.stage(statement, true)]) {
        const { rows, session } = await imported.view();
        expect(session).toMatchObject({ counts: { failed: 0, invalid: 0 }, status: 'succeeded' });
        expect(rows.total).toBe(LINES.length);
      }
    }
    expect(await stored()).toEqual(texts);
  });

  it('matches a payment typed by hand to its own row, not to a closing balance of the same amount', async () => {
    const em = db.em();
    const ctx = setup();
    const { id } = await ctx.stage(file(bank, LINES, footer));
    await ctx.commit(id);
    // As a bank sync or a person would have stored it: no file described it.
    await em.nativeUpdate(Transaction, { descriptionDirty: 'LIVRARIA' }, { description: 'Mine', descriptionDirty: null, transactionMerchantKey: null });
    const [last, closing] = (await (await ctx.stage(file(bank, [...LINES, CLOSING], footer - 1))).view()).rows.items.slice(-2);
    expect(last).toMatchObject({ decision: 'skip', status: 'duplicate' });
    expect(closing).toMatchObject({ decision: 'skip' });
  });

  it('reads a file with no row above the last ones by its columns, losing none', async () => {
    const lines = LINES.slice(0, 1);
    const detection = await detectStatement({ bankName: bank, buffer: file(bank, lines, footer - 1) });
    expect(detection).toMatchObject({ applied: { rows: [{ amount: 1000, description: 'SALARIO' }] }, source: 'columns' });
    expect(toStatementPreview(await detectStatement({ bankName: bank, buffer: file(bank, lines, footer) }), 'EUR')).toMatchObject({ source: 'bank', totalRows: 1 });
    expect(await detectStatement({ bankName: bank, buffer: file(bank, [], footer) })).toMatchObject({ source: 'none' });
  });
});
