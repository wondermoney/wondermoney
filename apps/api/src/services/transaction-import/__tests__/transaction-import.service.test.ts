import assert from 'node:assert/strict';

import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { requireRow } from '@app/__tests__/__helpers__/require-row';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
// Follow-up jobs after a commit; they have no bearing on the stored rows.
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import type { transactionImport } from '@wondermoney/shared';

import { addAccount, addPartner, addShare, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { pgBossJob } from '@app/__tests__/__helpers__/pgboss-job';
import { handWrittenXlsx, STATEMENT_CELLS } from '@app/__tests__/__helpers__/xlsx-fixtures';
import { DI } from '@app/database/di';
import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { handleTransactionImportJob } from '@app/jobs/transaction-import.worker';
import { Account } from '@entity/Account';
import { AccountShare, AccountShareAccess } from '@entity/AccountShare';
import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { NordigenRequisition, NordigenRequisitionStatus } from '@entity/NordigenRequisition';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionImportRow } from '@entity/TransactionImportRow';
import { TransactionImportSession } from '@entity/TransactionImportSession';
import { TransactionType } from '@entity/TransactionType';
import type { StatementMapping } from '@service/account/account-statement-mapping.schema';
import { getBalanceSeries } from '@service/account/balance-series.service';
import { SpreadsheetBusyError } from '@service/account/csv-upload-boundary.service';
import type { Enqueue } from '@service/queue/enqueue';
import { recalculateChainFromAccountBalance } from '@service/transaction/balance-chain.service';
import { transactionCreationService } from '@service/transaction/transaction-creation.service';
import { deleteTransactions } from '@service/transaction/transaction-deletion.service';
import { ConflictError, ForbiddenError, NotFoundError } from '@utils/errors';
import logger from '@utils/logger';

import { previewImportFile } from '../import-preview.service';
import { statementImportAdapter } from '../statement-import-adapter';
import { sweepTransactionImportSessions } from '../transaction-import-sweep';
import { ACCOUNT_ACCESS_ERROR, type TransactionImportDeps, TransactionImportService, type TransactionImportStorage } from '../transaction-import.service';

/*
 * A person importing a bank statement in stages: the file is read into rows, the rows are
 * reviewed (new, duplicate, unreadable) and decided, and only the commit writes transactions. The
 * commit writes in chunks, each in its own database transaction, so one that stops part way
 * resumes without writing a row twice. A session is its starter's alone: another household, and
 * their own partner, never reach it.
 */
describe('staged transaction import', () => {
  const db = useTestDatabase();
  let household: Household;

  beforeEach(async () => {
    const em = db.em();
    household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
    await em.flush();
  });

  const header = ['Movimentos da conta', '', 'Data mov.;Data valor;Descrição;Débito;Crédito;Saldo'];
  const lines = [
    '02-09-2026;02-09-2026;CONTINENTE MATOSINHOS;42,50;;957,50',
    '05-09-2026;05-09-2026;SALARIO ACME LDA;;1.500,00;2.457,50',
    '07-09-2026;07-09-2026;FARMACIA CENTRAL;12,30;;2.445,20',
    '09-09-2026;09-09-2026;CAFE BOAVISTA;2,10;;2.443,10',
    '11-09-2026;11-09-2026;LIVRARIA LELLO;25,00;;2.418,10',
  ];
  const statement = (rows: string[]) => [...header, ...rows].join('\r\n');

  function setup(extra: Partial<TransactionImportDeps> = {}) {
    const objects = new Map<string, Buffer>();
    const storage: TransactionImportStorage = {
      getAccountCsvBucketName: () => 'csv',
      getObjectBuffer: (_bucket, key) => {
        const object = objects.get(key);
        return object ? Promise.resolve(object) : Promise.reject(new Error('NoSuchKey'));
      },
      getObjectSize: (_bucket, key) => Promise.resolve(objects.get(key)?.length),
      presignAccountUpload: (accountKey) => Promise.resolve({ key: `account-${accountKey}-generic-upload.csv`, presignedUrl: 'https://files.example.test/upload' }),
    };
    const sent: { data: { correlationId: string; mode: 'commit' | 'parse' }; queue: string }[] = [];
    const enqueue: Enqueue = {
      send: (queue, data) => {
        sent.push({ data: data as (typeof sent)[number]['data'], queue });
        return Promise.resolve(`job-${sent.length}`);
      },
      sendAfter: () => Promise.resolve(null),
    };
    const service = (more: Partial<TransactionImportDeps> = {}, em = DI.em.fork()) => new TransactionImportService(em, { enqueue, storage, ...extra, ...more });
    /** Run the last job queued, as the worker would, with the job id pg-boss gave it. */
    const runLastJob = (jobId?: string, more: Partial<TransactionImportDeps> = {}) => {
      const index = sent.length - 1;
      const job = sent[index];
      if (!job) throw new Error('no job queued');
      return service(more).run(job.data.correlationId, jobId ?? `job-${index + 1}`, job.data.mode);
    };
    const upload = (account: Account, text: Buffer | string) => {
      const key = `account-${account.accountKey}-generic-${objects.size + 1}.csv`;
      objects.set(key, typeof text === 'string' ? Buffer.from(text, 'latin1') : text);
      return key;
    };
    return { enqueue, runLastJob, sent, service, upload };
  }

  const ownerScope = () => ({ appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey });

  async function storedTransactions(account: Account = household.account) {
    const rows = await db.em().find(Transaction, { accountKey: account }, { orderBy: { transactionDate: 'ASC' }, populate: ['transactionMerchantKey'] });
    return rows.map((row) => ({ amount: row.settlementAmount, balance: row.balance, date: row.transactionDate?.toISOString().slice(0, 10), merchant: row.transactionMerchantKey?.name }));
  }

  /** Start an import of `text` on the household's account and read it, as the parse job does. */
  async function staged(ctx: ReturnType<typeof setup>, text: Buffer | string, options?: { mapping?: StatementMapping }, fileName?: string) {
    const key = ctx.upload(household.account, text);
    const created = await ctx.service().create(ownerScope(), { accountId: household.account.accountKey, fileName, format: 'statement', key, ...(options ? { options } : {}) });
    await ctx.runLastJob();
    return ctx.service().get(ownerScope(), created.id, {});
  }

  async function commitAndRun(ctx: ReturnType<typeof setup>, id: string) {
    await ctx.service().commit(ownerScope(), id);
    return ctx.runLastJob();
  }

  it.each([true, false])('retries a busy statement reader and only ends the session on the final attempt (reader free then: %s)', async (free) => {
    const parse = vi.fn(statementImportAdapter.parse.bind(statementImportAdapter)).mockRejectedValueOnce(new SpreadsheetBusyError());
    if (!free) parse.mockRejectedValue(new SpreadsheetBusyError());
    const ctx = setup({ adapters: { statement: { format: 'statement', parse } } });
    const key = ctx.upload(household.account, statement(lines.slice(0, 2)));
    const created = await ctx.service().create(ownerScope(), { accountId: household.account.accountKey, format: 'statement', key });
    const run = (retryCount: number) => handleTransactionImportJob(
      pgBossJob({ correlationId: created.correlationId, mode: 'parse' }, { id: 'job-1', retryCount, retryLimit: 1 }),
      { createService: ctx.service, enqueue: ctx.enqueue },
    );
    const read = async () => (await ctx.service().get(ownerScope(), created.id, {})).session;

    await expect(run(0)).rejects.toBeInstanceOf(SpreadsheetBusyError);
    expect(await read()).toMatchObject({ errorCode: null, status: 'parsing' });
    await expect(run(1)).resolves.toBe(free);
    expect(await read()).toMatchObject(free ? { counts: { new: 2 }, status: 'ready' } : { errorCode: 'rate_limited', status: 'failed' });
  });

  it('stores the file as rows and writes no transaction before the commit', async () => {
    const ctx = setup();
    const view = await staged(ctx, statement(lines.slice(0, 2)));

    expect(view.session.status).toBe('ready');
    expect(view.session.counts).toMatchObject({ duplicate: 0, invalid: 0, new: 2 });
    expect(view.rows.items.map((row) => ({ amount: row.normalized?.amount, decision: row.decision, status: row.status }))).toEqual([
      { amount: -42.5, decision: 'import', status: 'new' },
      { amount: 1500, decision: 'import', status: 'new' },
    ]);
    expect(await storedTransactions()).toEqual([]);
  });

  it('commits the rows decided import, with the same amounts, merchants and running balances as a one-step import', async () => {
    const ctx = setup();
    const view = await staged(ctx, statement(lines.slice(0, 2)));
    await commitAndRun(ctx, view.session.id);

    // The account held 1000 before; the statement's rows are older, so the balance chain is
    // back-derived from it, as the one-step import does.
    expect(await storedTransactions()).toEqual([
      { amount: -42.5, balance: -500, date: '2026-09-02', merchant: 'CONTINENTE MATOSINHOS' },
      { amount: 1500, balance: 1000, date: '2026-09-05', merchant: 'SALARIO ACME LDA' },
    ]);
    const after = await ctx.service().get(ownerScope(), view.session.id, {});
    expect(after.session.status).toBe('succeeded');
    expect(after.session.counts).toMatchObject({ imported: 2, new: 0 });
  });

  it('records one import_committed for an import that wrote rows, with its format', async () => {
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    try {
      const ctx = setup();
      const view = await staged(ctx, statement(lines.slice(0, 2)));
      await commitAndRun(ctx, view.session.id);

      const events = await db.em().fork().find(AnalyticsOutbox, { eventName: 'import_committed' });
      expect(events.map((row) => ({ distinctId: row.distinctId, format: row.properties['format'], kind: row.properties['kind'], result: row.properties['result'] }))).toEqual([
        { distinctId: household.appuser.externalUserId, format: 'statement', kind: 'transactions', result: 'succeeded' },
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  describe('why an import did not finish', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
      warn = vi.spyOn(logger, 'warn');
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      warn.mockRestore();
    });
    /** `count` lines with a day that does not exist, among enough readable ones for the columns to be trusted. */
    const withUnreadable = (count: number) => statement([
      '02-09-2026;02-09-2026;PRIVATE FIRST SHOP;1,00;;1,00',
      ...Array.from({ length: count }, () => '31-02-2026;31-02-2026;PRIVATE BROKEN;5,00;;1,00'),
      ...Array.from({ length: count * 5 - 1 }, (_, index) => `02-09-2026;02-09-2026;PRIVATE SHOP ${index};${index + 2},00;;1,00`),
    ]);
    const committedEvents = async () => (await db.em().fork().find(AnalyticsOutbox, { eventName: 'import_committed' })).map((row) => ({ class: row.properties['failure_class'], failed: row.properties['failed_rows'], result: row.properties['result'] }));
    const warnings = (message: string) => (warn.mock.calls as unknown[][]).filter((call) => call[1] === message).map((call) => call[0]);

    it('sends how many rows failed as a range and mostly why, and nothing of the rows', async () => {
      const ctx = setup();
      const view = await staged(ctx, withUnreadable(2));
      expect(view.session.counts).toMatchObject({ invalid: 2, new: 10 });
      await commitAndRun(ctx, view.session.id);

      expect(await committedEvents()).toEqual([{ class: 'invalid_date', failed: '2_9', result: 'partial' }]);
      const logged = warnings('Import commit did not write every row');
      expect(logged).toEqual([expect.objectContaining({ failedRows: '2_9', failureClass: 'invalid_date', format: 'statement', outcome: 'partial' })]);
      expect(JSON.stringify(logged)).not.toContain('PRIVATE');
    });

    it('counts only the rows of its own import, not another household\'s', async () => {
      const ctx = setup();
      const other = await seedHousehold(db.em());
      const theirs = await ctx.service().create({ appuserKey: other.appuser.appuserKey, tenantKey: other.tenant.tenantKey }, { accountId: other.account.accountKey, format: 'statement', key: ctx.upload(other.account, withUnreadable(12)) });
      await ctx.runLastJob();
      const theirCounts = (await ctx.service().get({ appuserKey: other.appuser.appuserKey, tenantKey: other.tenant.tenantKey }, theirs.id, {})).session.counts;
      expect(theirCounts).toMatchObject({ invalid: 12 });

      const view = await staged(ctx, withUnreadable(1));
      await commitAndRun(ctx, view.session.id);
      expect(await committedEvents()).toEqual([{ class: 'invalid_date', failed: '1', result: 'partial' }]);
    });

    it('sends neither when every row was written', async () => {
      const ctx = setup();
      const view = await staged(ctx, statement(lines.slice(0, 2)));
      await commitAndRun(ctx, view.session.id);
      expect(await committedEvents()).toEqual([{ class: undefined, failed: undefined, result: 'succeeded' }]);
      expect(warnings('Import commit did not write every row')).toEqual([]);
    });

    it('logs the format and the class of a file it cannot read, not its text', async () => {
      const ctx = setup();
      const view = await staged(ctx, ['PRIVATE HEADER', ...Array.from({ length: 10_001 }, () => '02-09-2026;PRIVATE;1,00')].join('\n'));
      expect(view.session).toMatchObject({ errorCode: 'too_many_rows', status: 'failed' });
      const logged = warnings('Import file could not be read');
      expect(logged).toEqual([expect.objectContaining({ failureClass: 'too_many_rows', format: 'statement', kind: 'transactions' })]);
      expect(JSON.stringify(logged)).not.toContain('PRIVATE');
    });

    it('tells a file with too many columns from an unreadable one', async () => {
      const wide = Array.from({ length: 300 }, () => 'x').join(';');
      const view = await staged(setup(), [wide, wide].join('\n'));
      expect(view.session).toMatchObject({ errorCode: 'too_many_columns', status: 'failed' });
    });

    it('keeps a fixed sentence for a row the database refused, and its class when the commit resumes', async () => {
      const connection = db.em().getConnection();
      await connection.execute(`create or replace function wm_test_refuse_row() returns trigger language plpgsql as $$ begin
        if new.settlement_amount = -12.3 then raise exception 'PRIVATE row refused' using errcode = '23514', detail = 'PRIVATE detail'; end if;
        return new; end $$`);
      await connection.execute('create trigger wm_test_refuse_row before insert on "transaction" for each row execute function wm_test_refuse_row()');
      try {
        let stops = 1;
        const ctx = setup({
          chunkSize: 3,
          onChunk: (index) => {
            if (index === 1 && stops-- > 0) throw new Error('worker stopped');
          },
        });
        const view = await staged(ctx, statement(lines));
        await ctx.service().commit(ownerScope(), view.session.id);
        await expect(ctx.runLastJob()).rejects.toThrow('worker stopped');
        // Another job, with nothing in memory of the first, finishes it.
        await expect(ctx.runLastJob()).resolves.toBe(true);

        expect(await storedTransactions()).toHaveLength(4);
        const refused = (await ctx.service().get(ownerScope(), view.session.id, {})).rows.items.filter((row) => row.status === 'failed');
        expect(refused.map((row) => row.error)).toEqual(['This line breaks a rule for saved transactions']);
        expect(await committedEvents()).toEqual([{ class: 'constraint', failed: '1', result: 'partial' }]);
        expect(JSON.stringify(warn.mock.calls.map(([fields]: unknown[]) => { const { error } = fields as { error?: unknown }; return error instanceof Error ? [error.message, error.stack] : fields; }))).not.toContain('PRIVATE');
      } finally {
        await connection.execute('drop trigger wm_test_refuse_row on "transaction"');
      }
    });

    it('finishes the import when the log cannot be written', async () => {
      const ctx = setup();
      const view = await staged(ctx, withUnreadable(1));
      warn.mockImplementation(() => { throw new Error('log is gone'); });
      await expect(commitAndRun(ctx, view.session.id)).resolves.toBe(true);
      expect(await storedTransactions()).toHaveLength(5);
    });
  });

  it('marks rows already on the account as duplicates, skipped unless the person includes them', async () => {
    const ctx = setup();
    const first = await staged(ctx, statement(lines.slice(0, 2)));
    await commitAndRun(ctx, first.session.id);

    const second = await staged(ctx, statement(lines.slice(0, 3)));
    expect(second.session.counts).toMatchObject({ duplicate: 2, new: 1 });
    const duplicates = second.rows.items.filter((row) => row.status === 'duplicate');
    expect(duplicates.every((row) => row.decision === 'skip' && row.matchedTransaction !== null)).toBe(true);

    await commitAndRun(ctx, second.session.id);
    expect((await storedTransactions()).map((row) => row.merchant)).toEqual(['CONTINENTE MATOSINHOS', 'SALARIO ACME LDA', 'FARMACIA CENTRAL']);
    expect((await ctx.service().get(ownerScope(), second.session.id, {})).session.counts).toMatchObject({ imported: 1, skipped: 2 });
  });

  it('imports rows again after the person deleted them, and recognises them on the next import', async () => {
    const ctx = setup();
    const file = statement(lines.slice(0, 3));
    const first = await staged(ctx, file);
    await commitAndRun(ctx, first.session.id);
    const em = db.em();
    const removed = await em.find(Transaction, { accountKey: household.account, settlementAmount: { $in: [-42.5, -12.3] } }, { populate: ['accountKey'] });
    await deleteTransactions(em, ownerScope(), removed);

    const second = await staged(ctx, file);
    expect(second.session.counts).toMatchObject({ duplicate: 1, new: 2 });
    await commitAndRun(ctx, second.session.id);

    const done = await ctx.service().get(ownerScope(), second.session.id, {});
    expect(done.session).toMatchObject({ counts: { failed: 0, imported: 2, skipped: 1 }, status: 'succeeded' });
    const live = await db.em().find(Transaction, { accountKey: household.account, deletedAt: null }, { orderBy: { transactionDate: 'ASC' } });
    expect(live.map((row) => row.settlementAmount)).toEqual([-42.5, 1500, -12.3]);
    const third = await staged(ctx, file);
    expect(third.session.counts).toMatchObject({ duplicate: 3, new: 0 });
  });

  it('pairs a transfer again when its deleted half is imported again', async () => {
    const em = db.em();
    for (const name of ['TRANSFER_IN', 'TRANSFER_OUT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
    const savings = await addAccount(em, household, { name: 'Savings' });
    const ctx = setup();
    const importInto = async (account: Account, line: string) => {
      const created = await ctx.service().create(ownerScope(), { accountId: account.accountKey, format: 'statement', key: ctx.upload(account, statement([line])) });
      await ctx.runLastJob();
      await commitAndRun(ctx, created.id);
    };
    const types = async () => {
      const rows = await db.em().find(Transaction, { deletedAt: null }, { orderBy: { settlementAmount: 'ASC' }, populate: ['transactionTypeKey'] });
      return rows.map((row) => row.transactionTypeKey?.name);
    };
    const sent = '02-09-2026;02-09-2026;TRANSFERENCIA POUPANCA;500,00;;457,50';
    await importInto(household.account, sent);
    await importInto(savings, '02-09-2026;02-09-2026;TRANSFERENCIA RECEBIDA;;500,00;500,00');
    expect(await types()).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);

    const later = db.em();
    await deleteTransactions(later, ownerScope(), await later.find(Transaction, { accountKey: household.account }, { populate: ['accountKey'] }));
    await importInto(household.account, sent);
    expect(await types()).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
  });

  it.each([256, 600])('imports a line whose description has %i characters, and recognises it on the next import', async (length) => {
    const ctx = setup();
    const description = 'TRANSFERENCIA É '.padEnd(length, 'X');
    const file = statement([`02-09-2026;02-09-2026;${description};42,50;;957,50`]);
    const view = await staged(ctx, file);
    await commitAndRun(ctx, view.session.id);

    const done = await ctx.service().get(ownerScope(), view.session.id, {});
    expect(done.session).toMatchObject({ counts: { failed: 0, imported: 1 }, status: 'succeeded' });
    const [stored] = await db.em().find(Transaction, { accountKey: household.account });
    expect(stored?.descriptionDirty).toBe(description.slice(0, 255));

    const again = await staged(ctx, file);
    expect(again.session.counts).toMatchObject({ duplicate: 1, new: 0 });
  });

  it('lets the person skip or include rows in bulk, by row or by status', async () => {
    const ctx = setup();
    const view = await staged(ctx, statement(lines));
    const [first, second] = view.rows.items;

    await ctx.service().decide(ownerScope(), view.session.id, { decision: 'skip', status: 'new' });
    assert.ok(first);
    assert.ok(second);
    await ctx.service().decide(ownerScope(), view.session.id, { decision: 'import', rowIds: [first.id, second.id] });
    const decided = await ctx.service().get(ownerScope(), view.session.id, {});
    expect(decided.session.decisions).toEqual({ import: 2, skip: 3 });

    await commitAndRun(ctx, view.session.id);
    expect((await storedTransactions()).map((row) => row.merchant)).toEqual(['CONTINENTE MATOSINHOS', 'SALARIO ACME LDA']);
  });

  it('lists a line it cannot read as invalid, with the reason, and never imports it', async () => {
    const ctx = setup();
    // Columns found by name are trusted when at least four lines in five read.
    const view = await staged(ctx, statement([requireRow(lines), '31-02-2026;31-02-2026;BROKEN DATE;5,00;;952,50', ...lines.slice(1)]));
    expect(view.session.counts).toMatchObject({ invalid: 1, new: 5 });
    const invalid = view.rows.items.find((row) => row.status === 'invalid');
    expect(invalid).toMatchObject({ decision: null, error: 'Unreadable date', sourceRow: 5 });

    assert.ok(invalid);
    await ctx.service().decide(ownerScope(), view.session.id, { decision: 'import', rowIds: [invalid.id] });
    await commitAndRun(ctx, view.session.id);
    expect(await storedTransactions()).toHaveLength(5);
    expect((await ctx.service().get(ownerScope(), view.session.id, {})).session.counts).toMatchObject({ imported: 5, invalid: 1 });
  });

  it('previews an XLSX by its contents and refuses an ordinary ZIP containing a CSV', async () => {
    const spend = vi.fn();
    const preview = (buffer: Buffer) => previewImportFile(db.em(), { accountCurrency: 'EUR', buffer, model: { allowed: true, spend } });
    await expect(preview(handWrittenXlsx({ cells: STATEMENT_CELLS }))).resolves.toMatchObject({
      format: 'statement', sample: [{ amount: -2.4, date: '2026-01-02', description: 'Coffee' }], source: 'columns', totalRows: 1,
    });
    const archive = zipSync({ 'statement.csv': strToU8('Date,Description,Amount\n2026-01-02,Coffee,-2.4') });
    await expect(preview(Buffer.from(archive))).rejects.toThrow('Unsupported spreadsheet format');
    expect(spend).not.toHaveBeenCalled();
    expect(await storedTransactions()).toEqual([]);
  });

  it('stages a marked bank export as corrected, waits for confirmation and detects a repeat across encodings', async () => {
    const ctx = setup();
    const text = '\uFEFFDate\tDescription\tAmount\n03/04/2026\tCafé\t-1.234';
    const buffer = Buffer.from(text, 'utf16le');
    const mapping = { columns: { amount: 2, date: 0, description: 1 }, dateFormat: 'MDY' as const, decimalSeparator: ',' as const, headerRowIndex: 0, invertAmounts: false };
    const preview = await previewImportFile(db.em(), { accountCurrency: 'EUR', buffer, mapping });
    expect(preview.sample).toMatchObject([{ amount: -1234, date: '2026-03-04', description: 'Café' }]);
    const first = await staged(ctx, buffer, { mapping });
    expect(first.session).toMatchObject({ counts: { new: 1 }, status: 'ready' });
    expect(await storedTransactions()).toEqual([]);
    await commitAndRun(ctx, first.session.id);
    expect(await storedTransactions()).toMatchObject([{ amount: -1234, date: '2026-03-04' }]);
    expect((await staged(ctx, Buffer.from(text), { mapping })).session.counts).toMatchObject({ duplicate: 1, new: 0 });
  });

  it('reads the file with the columns the person confirmed in the preview', async () => {
    const ctx = setup();
    const view = await staged(ctx, ['c1;c2;c3', '02-09-2026;CONTINENTE MATOSINHOS;-42,50', '05-09-2026;SALARIO ACME LDA;1.500,00'].join('\n'), {
      mapping: { columns: { amount: 2, date: 0, description: 1 }, dateFormat: 'DMY', decimalSeparator: ',', headerRowIndex: 0, invertAmounts: false },
    });

    expect(view.session.status).toBe('ready');
    expect(view.rows.items.map((row) => ({ amount: row.normalized?.amount, date: row.normalized?.date.slice(0, 10), merchant: row.normalized?.merchant }))).toEqual([
      { amount: -42.5, date: '2026-09-02', merchant: 'CONTINENTE MATOSINHOS' },
      { amount: 1500, date: '2026-09-05', merchant: 'SALARIO ACME LDA' },
    ]);
  });

  it('ends the session as failed when the columns cannot be found', async () => {
    const ctx = setup();
    const view = await staged(ctx, ['a;b;c', 'foo;bar;baz'].join('\n'));

    expect(view.session).toMatchObject({ errorCode: 'columns_not_found', status: 'failed' });
    expect(view.session.counts).toMatchObject({ new: 0 });
  });

  it('pages and filters the rows by status', async () => {
    const ctx = setup();
    const view = await staged(ctx, statement(lines));
    const page = await ctx.service().get(ownerScope(), view.session.id, { page: 2, pageSize: 2, status: 'new' });
    expect(page.rows.total).toBe(5);
    expect(page.rows.items.map((row) => row.normalized?.merchant)).toEqual(['FARMACIA CENTRAL', 'CAFE BOAVISTA']);
  });

  describe('a commit that stops part way', () => {
    it('resumes when the job is handed back, writing every row once', async () => {
      let failures = 1;
      const ctx = setup({
        chunkSize: 2,
        onChunk: (index) => {
          if (index === 1 && failures-- > 0) throw new Error('worker stopped');
        },
      });
      const view = await staged(ctx, statement(lines));
      await ctx.service().commit(ownerScope(), view.session.id);

      await expect(ctx.runLastJob()).rejects.toThrow('worker stopped');
      // The first chunk is in; the rest wait.
      expect(await storedTransactions()).toHaveLength(2);
      expect((await ctx.service().get(ownerScope(), view.session.id, {})).session.status).toBe('importing');

      // pg-boss hands the same job back.
      await expect(ctx.runLastJob()).resolves.toBe(true);
      expect((await storedTransactions()).map((row) => row.merchant)).toEqual(['CONTINENTE MATOSINHOS', 'SALARIO ACME LDA', 'FARMACIA CENTRAL', 'CAFE BOAVISTA', 'LIVRARIA LELLO']);
      expect((await storedTransactions()).at(-1)?.balance).toBe(1000);
      expect((await ctx.service().get(ownerScope(), view.session.id, {})).session.status).toBe('succeeded');
    });

    it('can be retried by the person once its job has given up, and finishes without doubles', async () => {
      let failures = 1;
      const ctx = setup({
        chunkSize: 2,
        onChunk: (index) => {
          if (index === 2 && failures-- > 0) throw new Error('worker stopped');
        },
      });
      const view = await staged(ctx, statement(lines));
      await ctx.service().commit(ownerScope(), view.session.id);
      await expect(ctx.runLastJob()).rejects.toThrow('worker stopped');
      // The job has no retries left: its operation ends.
      const operation = await db.em().findOneOrFail(BackgroundOperation, { correlationId: requireRow(ctx.sent, -1).data.correlationId });
      await db.em().nativeUpdate(BackgroundOperation, { backgroundOperationKey: operation.backgroundOperationKey }, { finishedAt: new Date(), status: BackgroundOperationStatus.STALE });

      expect((await ctx.service().get(ownerScope(), view.session.id, {})).session.canRetry).toBe(true);
      await commitAndRun(ctx, view.session.id);
      expect(await storedTransactions()).toHaveLength(5);
      expect((await ctx.service().get(ownerScope(), view.session.id, {})).session.counts).toMatchObject({ imported: 5 });
    });

    it('never writes a row twice when the commit is asked for again or its job runs twice', async () => {
      const ctx = setup();
      const view = await staged(ctx, statement(lines.slice(0, 2)));
      await commitAndRun(ctx, view.session.id);

      await expect(ctx.runLastJob()).resolves.toBe(false);
      await expect(ctx.service().commit(ownerScope(), view.session.id)).rejects.toBeInstanceOf(ConflictError);
      expect(await storedTransactions()).toHaveLength(2);
    });
  });

  describe('a file with several accounts', () => {
    const twoAccounts: transactionImport.ImportAdapter = {
      format: 'statement',
      parse: () => Promise.resolve({
        rows: [
          { normalized: { amount: -10, date: '2026-09-01T00:00:00.000Z', description: 'Groceries', externalId: 'a-1', sourceAccountLabel: 'Checking' }, raw: {}, sourceRow: 2 },
          { normalized: { amount: -20, date: '2026-09-02T00:00:00.000Z', description: 'Fuel', externalId: 'b-1', sourceAccountLabel: 'Card' }, raw: {}, sourceRow: 3 },
        ],
        sourceAccounts: [{ label: 'Checking', rowCount: 1 }, { label: 'Card', rowCount: 1 }],
        warnings: [],
      }),
    };

    it('asks for a mapping before it can be committed, then checks duplicates on the mapped accounts', async () => {
      const ctx = setup({ adapters: { statement: twoAccounts } });
      const card = await addAccount(db.em(), household, { name: 'Card' });
      const synced = await addTransaction(db.em(), household, { account: card, amount: -20, date: new Date('2026-09-02'), status: 'BOOKED' });
      await db.em().nativeUpdate(Transaction, { transactionKey: synced.transactionKey }, { internalTransactionId: 'b-1', nordigenInternalTransactionId: 'b-1' });

      const view = await staged(ctx, 'ignored');
      expect(view.session.status).toBe('needs_mapping');
      expect(view.session.sourceAccounts.map((source) => source.label)).toEqual(['Checking', 'Card']);
      await expect(ctx.service().commit(ownerScope(), view.session.id)).rejects.toBeInstanceOf(ConflictError);

      await ctx.service().setAccountMapping(ownerScope(), view.session.id, { Card: card.accountKey, Checking: household.account.accountKey });
      const mapped = await ctx.service().get(ownerScope(), view.session.id, {});
      expect(mapped.session.status).toBe('ready');
      expect(mapped.rows.items.map((row) => ({ status: row.status, target: row.targetAccountId }))).toEqual([
        { status: 'new', target: household.account.accountKey },
        { status: 'duplicate', target: card.accountKey },
      ]);
    });

    it('maps only to accounts the person may write to', async () => {
      const ctx = setup({ adapters: { statement: twoAccounts } });
      const other = await seedHousehold(db.em());
      const partner = await addPartner(db.em(), household);
      const partnersPrivate = await addAccount(db.em(), household, { isPrivate: true, owner: partner });
      const partnersReadOnly = await addAccount(db.em(), household, { isPrivate: true, owner: partner });
      await addShare(db.em(), household, partnersReadOnly, household.appuser, 'read');
      const partnersShared = await addAccount(db.em(), household, { owner: partner });
      const view = await staged(ctx, 'ignored');

      await expect(ctx.service().setAccountMapping(ownerScope(), view.session.id, { Card: other.account.accountKey, Checking: household.account.accountKey })).rejects.toBeInstanceOf(NotFoundError);
      await expect(ctx.service().setAccountMapping(ownerScope(), view.session.id, { Card: partnersPrivate.accountKey, Checking: household.account.accountKey })).rejects.toBeInstanceOf(NotFoundError);
      await expect(ctx.service().setAccountMapping(ownerScope(), view.session.id, { Card: partnersReadOnly.accountKey, Checking: household.account.accountKey })).rejects.toBeInstanceOf(ForbiddenError);
      const mapped = await ctx.service().setAccountMapping(ownerScope(), view.session.id, { Card: partnersShared.accountKey, Checking: household.account.accountKey });
      expect(mapped.status).toBe('ready');
    });
  });

  describe('who can reach a session', () => {
    it('is the person who started it only: not another household, not their partner', async () => {
      const ctx = setup();
      const view = await staged(ctx, statement(lines.slice(0, 2)));
      const other = await seedHousehold(db.em());
      const partner = await addPartner(db.em(), household);
      const scopes = [
        { appuserKey: other.appuser.appuserKey, tenantKey: other.tenant.tenantKey },
        { appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey },
        // Their own id in the other household's tenant is not theirs either.
        { appuserKey: household.appuser.appuserKey, tenantKey: other.tenant.tenantKey },
      ];
      for (const scope of scopes) {
        await expect(ctx.service().get(scope, view.session.id, {})).rejects.toBeInstanceOf(NotFoundError);
        await expect(ctx.service().decide(scope, view.session.id, { decision: 'skip', status: 'new' })).rejects.toBeInstanceOf(NotFoundError);
        await expect(ctx.service().setAccountMapping(scope, view.session.id, {})).rejects.toBeInstanceOf(NotFoundError);
        await expect(ctx.service().parse(scope, view.session.id, {})).rejects.toBeInstanceOf(NotFoundError);
        await expect(ctx.service().commit(scope, view.session.id)).rejects.toBeInstanceOf(NotFoundError);
        await expect(ctx.service().cancel(scope, view.session.id)).rejects.toBeInstanceOf(NotFoundError);
      }
      expect((await ctx.service().get(ownerScope(), view.session.id, {})).session.decisions).toEqual({ import: 2, skip: 0 });
    });

    it('starts only on an account the person may write to', async () => {
      const ctx = setup();
      const other = await seedHousehold(db.em());
      const partner = await addPartner(db.em(), household);
      const partnersPrivate = await addAccount(db.em(), household, { isPrivate: true, owner: partner });
      const partnersReadOnly = await addAccount(db.em(), household, { isPrivate: true, owner: partner });
      await addShare(db.em(), household, partnersReadOnly, household.appuser, 'read');
      const partnersShared = await addAccount(db.em(), household, { owner: partner });
      for (const account of [other.account, partnersPrivate]) {
        const key = ctx.upload(account, statement(lines));
        await expect(ctx.service().create(ownerScope(), { accountId: account.accountKey, format: 'statement', key })).rejects.toBeInstanceOf(NotFoundError);
      }
      await expect(ctx.service().create(ownerScope(), { accountId: partnersReadOnly.accountKey, format: 'statement', key: ctx.upload(partnersReadOnly, statement(lines)) })).rejects.toBeInstanceOf(ForbiddenError);
      // A household viewer writes to no account, a shared one included.
      await expect(ctx.service().create({ ...ownerScope(), householdRole: HouseholdRole.VIEWER }, { accountId: partnersShared.accountKey, format: 'statement', key: ctx.upload(partnersShared, statement(lines)) })).rejects.toBeInstanceOf(ForbiddenError);

      const started = await ctx.service().create(ownerScope(), { accountId: partnersShared.accountKey, format: 'statement', key: ctx.upload(partnersShared, statement(lines)) });
      expect(started.accountId).toBe(partnersShared.accountKey);
    });

    it('records the member who imported as the one who set a row\'s type, on the account owner\'s row', async () => {
      const typed: transactionImport.ImportAdapter = {
        format: 'statement',
        parse: () => Promise.resolve({
          rows: [{ normalized: { amount: -10, date: '2026-09-01T00:00:00.000Z', description: 'Rent', externalId: 't-1', typeHint: 'PAYMENT', typeIsUserSet: true }, raw: {}, sourceRow: 2 }],
          sourceAccounts: [],
          warnings: [],
        }),
      };
      const ctx = setup({ adapters: { statement: typed } });
      const member = await addPartner(db.em(), household);
      const memberScope = { appuserKey: member.appuserKey, tenantKey: household.tenant.tenantKey };
      const created = await ctx.service().create(memberScope, { accountId: household.account.accountKey, format: 'statement', key: ctx.upload(household.account, 'ignored') });
      await ctx.runLastJob();
      await ctx.service().commit(memberScope, created.id);
      await ctx.runLastJob();

      const entries = await db.em().find(TransactionAuditLog, { source: 'transaction-import' }, { filters: false });
      expect(entries.map((entry) => ({ actor: entry.actorAppuserKey?.appuserKey, owner: entry.appuserKey.appuserKey }))).toEqual([{ actor: member.appuserKey, owner: household.appuser.appuserKey }]);
    });

    it('starts on no closed account', async () => {
      const ctx = setup();
      await db.em().nativeUpdate(Account, { accountKey: household.account.accountKey }, { closed: true });
      await expect(ctx.service().create(ownerScope(), { accountId: household.account.accountKey, format: 'statement', key: ctx.upload(household.account, statement(lines)) })).rejects.toBeInstanceOf(ConflictError);
    });

    it('commits only while the person may still write to the account', async () => {
      const ctx = setup();
      const partner = await addPartner(db.em(), household);
      const partnersPrivate = await addAccount(db.em(), household, { isPrivate: true, owner: partner });
      const share = await addShare(db.em(), household, partnersPrivate, household.appuser, 'write');
      const created = await ctx.service().create(ownerScope(), { accountId: partnersPrivate.accountKey, format: 'statement', key: ctx.upload(partnersPrivate, statement(lines.slice(0, 2))) });
      await ctx.runLastJob();
      expect((await ctx.service().get(ownerScope(), created.id, {})).session.canCommit).toBe(true);

      // The account's owner takes the write access back before the commit.
      await db.em().nativeUpdate(AccountShare, { accountShareKey: share.accountShareKey }, { access: AccountShareAccess.READ });

      await expect(ctx.service().commit(ownerScope(), created.id)).rejects.toBeInstanceOf(ForbiddenError);
      expect(await storedTransactions(partnersPrivate)).toEqual([]);
    });

    it('refuses a role lowered while a one-step import reads its file, before it writes a row', async () => {
      const member = await addPartner(db.em(), household);
      const memberScope = { appuserKey: member.appuserKey, tenantKey: household.tenant.tenantKey };
      // The member is made a viewer while the job is still reading the file.
      const lowersRole: transactionImport.ImportAdapter = {
        format: 'statement',
        parse: async () => {
          await DI.em.fork().nativeUpdate(AppuserTenant, { appuserKey: { appuserKey: member.appuserKey }, tenantKey: { tenantKey: household.tenant.tenantKey } }, { role: HouseholdRole.VIEWER });
          return { rows: [{ normalized: { amount: -10, date: '2026-09-01T00:00:00.000Z', description: 'Rent', externalId: 'r-1' }, raw: {}, sourceRow: 2 }], sourceAccounts: [], warnings: [] };
        },
      };
      const ctx = setup({ adapters: { statement: lowersRole } });
      const created = await ctx.service().create(memberScope, { accountId: household.account.accountKey, autoCommit: true, format: 'statement', key: ctx.upload(household.account, 'ignored') });

      await expect(ctx.runLastJob()).resolves.toBe(false);

      expect(await db.em().findOneOrFail(TransactionImportSession, { publicId: created.id }, { filters: false })).toMatchObject({ errorCode: ACCOUNT_ACCESS_ERROR, status: 'failed' });
      expect(await storedTransactions()).toEqual([]);
    });

    describe('when access goes while the commit is writing', () => {
      afterEach(() => { vi.unstubAllEnvs(); });

      /** A member imports into the household owner's private account, shared with them for writing. */
      async function sharedForWriting() {
        const member = await addPartner(db.em(), household);
        const account = await addAccount(db.em(), household, { balance: 1000, isPrivate: true });
        const share = await addShare(db.em(), household, account, member, 'write');
        return { account, member, scope: { appuserKey: member.appuserKey, tenantKey: household.tenant.tenantKey }, share };
      }
      const rowsOf = async (publicId: string) => {
        const session = await db.em().findOneOrFail(TransactionImportSession, { publicId }, { filters: false });
        const rows = await db.em().find(TransactionImportRow, { transactionImportSessionKey: { transactionImportSessionKey: session.transactionImportSessionKey } }, { filters: false });
        return { rows: rows.map((row) => row.status).sort(), session };
      };

      it.each([
        ['the share is taken back', async ({ share }: Awaited<ReturnType<typeof sharedForWriting>>) => { await DI.em.fork().nativeUpdate(AccountShare, { accountShareKey: share.accountShareKey }, { deletedAt: new Date() }) }],
        ['the share becomes view-only', async ({ share }: Awaited<ReturnType<typeof sharedForWriting>>) => { await DI.em.fork().nativeUpdate(AccountShare, { accountShareKey: share.accountShareKey }, { access: AccountShareAccess.READ }) }],
        ['the member is made a viewer', async ({ member }: Awaited<ReturnType<typeof sharedForWriting>>) => { await DI.em.fork().nativeUpdate(AppuserTenant, { appuserKey: { appuserKey: member.appuserKey }, tenantKey: { tenantKey: household.tenant.tenantKey } }, { role: HouseholdRole.VIEWER }) }],
        ['the account is closed', async ({ account }: Awaited<ReturnType<typeof sharedForWriting>>) => { await DI.em.fork().nativeUpdate(Account, { accountKey: account.accountKey }, { closed: true }) }],
      ])('stops at the next chunk when %s, keeping the chunks already written', async (_change, change) => {
        vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
        const shared = await sharedForWriting();
        const ctx = setup({
          chunkSize: 2,
          onChunk: async (index) => {
            if (index === 1) await change(shared);
          },
        });
        const created = await ctx.service().create(shared.scope, { accountId: shared.account.accountKey, format: 'statement', key: ctx.upload(shared.account, statement(lines)) });
        await ctx.runLastJob();
        await ctx.service().commit(shared.scope, created.id);

        await expect(ctx.runLastJob()).resolves.toBe(false);

        // The first chunk stays, settled into the account's balance chain; the rest is not written.
        const stored = await storedTransactions(shared.account);
        expect(stored.map((row) => row.merchant)).toEqual(['CONTINENTE MATOSINHOS', 'SALARIO ACME LDA']);
        expect(stored.map((row) => row.balance)).toEqual([-500, 1000]);
        const { rows, session } = await rowsOf(created.id);
        expect(session).toMatchObject({ errorCode: ACCOUNT_ACCESS_ERROR, status: 'partial' });
        expect(session.committedAt).toBeInstanceOf(Date);
        expect(rows).toEqual(['imported', 'imported', 'skipped', 'skipped', 'skipped']);
        const operation = await db.em().findOneOrFail(BackgroundOperation, { correlationId: session.correlationId }, { filters: false });
        expect(operation).toMatchObject({ errorCode: `transaction-import:${ACCOUNT_ACCESS_ERROR}`, status: BackgroundOperationStatus.PARTIAL });
        const [event] = await db.em().fork().find(AnalyticsOutbox, { eventName: 'import_committed' });
        expect(event?.properties).toMatchObject({ failed_rows: '0', failure_class: 'account_access', result: 'partial' });
      });

      it('settles the chunks an earlier job wrote when access went before the job was handed back', async () => {
        const shared = await sharedForWriting();
        let failures = 1;
        const ctx = setup({
          chunkSize: 2,
          onChunk: (index) => {
            if (index === 1 && failures-- > 0) throw new Error('worker stopped');
          },
        });
        const created = await ctx.service().create(shared.scope, { accountId: shared.account.accountKey, format: 'statement', key: ctx.upload(shared.account, statement(lines)) });
        await ctx.runLastJob();
        await ctx.service().commit(shared.scope, created.id);
        await expect(ctx.runLastJob()).rejects.toThrow('worker stopped');

        await DI.em.fork().nativeUpdate(AccountShare, { accountShareKey: shared.share.accountShareKey }, { access: AccountShareAccess.READ });
        await expect(ctx.runLastJob()).resolves.toBe(false);

        const stored = await storedTransactions(shared.account);
        expect(stored).toHaveLength(2);
        expect(stored.map((row) => row.balance)).toEqual([-500, 1000]);
        expect((await rowsOf(created.id)).session).toMatchObject({ errorCode: ACCOUNT_ACCESS_ERROR, status: 'partial' });
      });

      it('stores nothing when access goes before the first chunk', async () => {
        const shared = await sharedForWriting();
        const ctx = setup({
          chunkSize: 2,
          onChunk: async (index) => {
            if (index === 0) await DI.em.fork().nativeUpdate(AccountShare, { accountShareKey: shared.share.accountShareKey }, { access: AccountShareAccess.READ });
          },
        });
        const created = await ctx.service().create(shared.scope, { accountId: shared.account.accountKey, format: 'statement', key: ctx.upload(shared.account, statement(lines)) });
        await ctx.runLastJob();
        await ctx.service().commit(shared.scope, created.id);

        await expect(ctx.runLastJob()).resolves.toBe(false);

        expect(await storedTransactions(shared.account)).toEqual([]);
        const { rows, session } = await rowsOf(created.id);
        expect(session).toMatchObject({ errorCode: ACCOUNT_ACCESS_ERROR, status: 'failed' });
        expect(rows).toEqual([]);
      });
    });

    it('reads only a file uploaded for the account it imports into', async () => {
      const ctx = setup();
      const second = await addAccount(db.em(), household);
      const key = ctx.upload(second, statement(lines));
      await expect(ctx.service().create(ownerScope(), { accountId: household.account.accountKey, format: 'statement', key })).rejects.toThrow('Invalid file key');
    });
  });

  it('keeps which account a cancelled file repeated, and nothing of one that had anything new', async () => {
    const ctx = setup();
    const reached = async (id: string) => (await db.em().fork().findOneOrFail(TransactionImportSession, { publicId: id }, { filters: false })).reachedAccounts;
    const first = await staged(ctx, statement(lines.slice(0, 2)));
    await commitAndRun(ctx, first.session.id);
    const repeating = await staged(ctx, statement(lines.slice(0, 2)));
    const withNew = await staged(ctx, statement(lines.slice(0, 3)));

    await ctx.service().cancel(ownerScope(), repeating.session.id);
    await ctx.service().cancel(ownerScope(), withNew.session.id);

    expect(await reached(repeating.session.id)).toEqual({ [household.account.accountKey]: '2026-09-05' });
    expect(await reached(withNew.session.id)).toBeNull();
  });

  it('no longer finds a cancelled import once only the accounts it repeated are left', async () => {
    const ctx = setup();
    const view = await staged(ctx, statement(lines.slice(0, 2)));
    await ctx.service().cancel(ownerScope(), view.session.id);
    await db.em().nativeUpdate(TransactionImportSession, { publicId: view.session.id }, { detailsDeletedAt: new Date() }, { filters: false });

    await expect(ctx.service().get(ownerScope(), view.session.id, {})).rejects.toBeInstanceOf(NotFoundError);
  });

  it('cancels a session that is waiting for the person, and it can no longer be committed', async () => {
    const ctx = setup();
    const view = await staged(ctx, statement(lines.slice(0, 2)));
    await ctx.service().cancel(ownerScope(), view.session.id);
    await expect(ctx.service().commit(ownerScope(), view.session.id)).rejects.toBeInstanceOf(ConflictError);
    expect((await ctx.service().get(ownerScope(), view.session.id, {})).session.status).toBe('cancelled');
    expect(await storedTransactions()).toEqual([]);
  });

  describe('balances on an account that already holds transactions', () => {
    // The file's own balance column is not read: the chain comes from the account's stored rows.
    const older = '02-09-2026;02-09-2026;LOJA ALFA;10,00;;0,00';
    const middle = '05-09-2026;05-09-2026;LOJA BETA;20,00;;0,00';
    const newest = '09-09-2026;09-09-2026;LOJA GAMA;40,00;;0,00';
    const balances = async () => ({
      account: (await db.em().findOneOrFail(Account, { accountKey: household.account.accountKey })).balance,
      rows: (await db.em().find(Transaction, { accountKey: household.account }, { filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionDate: 'ASC' } })).map((row) => row.balance),
    });

    it('counts a transaction the person hid: its money still moved', async () => {
      const ctx = setup();
      await commitAndRun(ctx, (await staged(ctx, statement([older, middle]))).session.id);
      expect(await balances()).toEqual({ account: 1000, rows: [1020, 1000] });
      await db.em().nativeUpdate(Transaction, { accountKey: household.account, settlementAmount: -20 }, { hidden: true });

      await commitAndRun(ctx, (await staged(ctx, statement([newest]))).session.id);
      expect(await balances()).toEqual({ account: 960, rows: [1020, 1000, 960] });
    });

    it('keeps an entry typed before the import settles, and the balance the account had', async () => {
      const ctx = setup();
      await commitAndRun(ctx, (await staged(ctx, statement([newest]))).session.id);
      const { session } = await staged(ctx, statement([middle]));
      await ctx.service().commit(ownerScope(), session.id);
      const cardPayment = await db.em().findOneOrFail(TransactionType, { name: 'CARD_PAYMENT' });
      const typeEntry = async (index: number) => {
        if (index !== 1) return;
        await transactionCreationService.createTransaction({
          accountId: household.account.accountKey,
          appuserKey: household.appuser.appuserKey,
          settlementAmount: 10,
          settlementCurrencyId: household.currency.currencyKey,
          transactionDate: new Date('2026-09-07T00:00:00Z'),
          transactionMerchantName: 'Cafe',
          transactionTypeId: cardPayment.transactionTypeKey,
        });
      };
      await ctx.runLastJob(undefined, { onChunk: typeEntry });

      // The imported row is older than the rest, so it moves the opening balance and not the
      // account's: only the typed 10 does, as when either is done before the other.
      expect(await balances()).toEqual({ account: 990, rows: [1040, 1030, 990] });
    });

    it('ends as one import after the other when one settles while the other has rows still to settle', async () => {
      const inTurn = setup();
      const overlapping = setup();
      const importNow = async (ctx: ReturnType<typeof setup>, line: string) => commitAndRun(ctx, (await staged(ctx, statement([line]))).session.id);
      await importNow(inTurn, newest);
      await importNow(inTurn, older);
      await importNow(inTurn, middle);
      const expected = await balances();

      await db.em().nativeDelete(TransactionImportRow, {});
      await db.em().nativeDelete(TransactionAuditLog, {});
      await db.em().nativeDelete(Transaction, {});
      await db.em().nativeUpdate(Account, { accountKey: household.account.accountKey }, { balance: 1000, openingBalance: null });
      await importNow(overlapping, newest);
      const late = await staged(overlapping, statement([middle]));
      await overlapping.service().commit(ownerScope(), late.session.id);
      const lateJob = overlapping.sent.at(-1);
      if (!lateJob) throw new Error('no job queued');
      // After its only chunk, before it settles, the other import runs from start to end.
      const onChunk = async (index: number) => { if (index === 1) await importNow(overlapping, older); };
      await overlapping.service({ onChunk }).run(lateJob.data.correlationId, `job-${overlapping.sent.length}`, 'commit');

      expect(await balances()).toEqual(expected);
    });
  });

  describe('importing into an account a bank syncs', () => {
    /** The account linked to a bank that says it holds 1000, after -10 on the 1st and -40 on the 8th of September. */
    async function linkAccount(legacyBankHistoryThrough?: string) {
      const em = db.em();
      const connection = em.create(BankConnection, { appuserKey: household.appuser, externalId: 'session-import', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
      await em.flush();
      await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { appuserCurrencyBalance: 1000, balance: 1000, bankConnectionKey: connection, ...(legacyBankHistoryThrough ? { legacyBankHistoryThrough } : {}) });
      await addTransaction(em, household, { amount: -10, appuserCurrencyBalance: 1040, date: new Date('2026-09-01T00:00:00Z'), enableBankingTransactionId: 'bank-1', status: 'BOOKED' });
      await addTransaction(em, household, { amount: -40, appuserCurrencyBalance: 1000, date: new Date('2026-09-08T00:00:00Z'), enableBankingTransactionId: 'bank-2', status: 'BOOKED' });
    }
    const line = (day: string, debit: string) => `${day}-09-2026;${day}-09-2026;LOJA ${day};${debit};;0,00`;
    async function importLines(rows: string[]) {
      const ctx = setup();
      await commitAndRun(ctx, (await staged(ctx, statement(rows))).session.id);
      const account = await db.em().fork().findOneOrFail(Account, { accountKey: household.account.accountKey });
      const stored = await db.em().fork().find(Transaction, { accountKey: household.account }, { orderBy: { transactionDate: 'ASC', transactionKey: 'ASC' } });
      return { account: account.balance, appuser: account.appuserCurrencyBalance, opening: account.openingBalance, rows: stored.map((row) => [row.settlementAmount, row.balance, row.appuserCurrencyBalance]) };
    }

    it.each(['a GoCardless requisition', 'a consent that ended', 'a removed connection'])('counts every imported row on an account linked by %s, which no sync refreshes', async (link) => {
      await linkAccount();
      const em = db.em();
      if (link === 'a GoCardless requisition') {
        const requisition = em.create(NordigenRequisition, { appuserKey: household.appuser, internalReference: 'ref-import', requisitionId: 'requisition-import', status: NordigenRequisitionStatus.LN, tenantKey: household.tenant }, { partial: true });
        await em.flush();
        await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { bankConnectionKey: null, nordigenRequisitionKey: requisition });
        await em.nativeUpdate(Transaction, { accountKey: household.account }, { enableBankingTransactionId: null });
        await em.nativeUpdate(Transaction, { accountKey: household.account, settlementAmount: -10 }, { nordigenInternalTransactionId: 'gc-1' });
        await em.nativeUpdate(Transaction, { accountKey: household.account, settlementAmount: -40 }, { nordigenInternalTransactionId: 'gc-2' });
      } else {
        await em.nativeUpdate(BankConnection, { externalId: 'session-import' }, link === 'a removed connection' ? { deletedAt: new Date() } : { accessValidUntil: new Date(Date.now() - 1000) });
      }
      expect(await importLines([line('20', '100,00')])).toMatchObject({ account: 900 });
      expect(await importLines([line('15', '50,00')])).toMatchObject({ account: 850 });
      expect(await importLines([line('05', '20,00')])).toMatchObject({ account: 830 });
    });

    it('keeps the bank\'s balance and moves the older rows when a missing one is added', async () => {
      await linkAccount();
      const after = await importLines([line('05', '20,00')]);
      expect(after).toEqual({ account: 1000, appuser: 1000, opening: 1070, rows: [[-10, 1060, 1060], [-20, 1040, 1040], [-40, 1000, 1000]] });

      // What the next sync does with the same bank balance changes nothing.
      const em = db.em().fork();
      const { changed } = await recalculateChainFromAccountBalance(em, await em.findOneOrFail(Account, { accountKey: household.account.accountKey }));
      expect(changed).toBe(0);
    });

    it('draws the net worth history through the imported row up to the bank\'s balance', async () => {
      await linkAccount();
      await importLines([line('05', '20,00')]);
      const series = await getBalanceSeries(db.em(), { fromDate: new Date('2026-09-01T00:00:00Z'), now: new Date('2026-09-09T12:00:00Z'), scope: 'all-accounts', tenantKey: household.tenant.tenantKey, timeZone: 'UTC', viewerAppuserKey: household.appuser.appuserKey });
      expect(series.points.map((point) => point.balance)).toEqual([1060, 1060, 1060, 1060, 1040, 1040, 1040, 1000, 1000]);
    });

    it('keeps it for a row on the day of the last synced one', async () => {
      await linkAccount();
      expect(await importLines([line('08', '20,00')])).toMatchObject({ account: 1000, rows: [[-10, 1060, 1060], [-40, 1020, 1020], [-20, 1000, 1000]] });
    });

    it('moves the balance only by the rows newer than the last synced one', async () => {
      await linkAccount();
      expect(await importLines([line('05', '20,00'), line('10', '100,00')])).toMatchObject({ account: 900, rows: [[-10, 1060, 1060], [-20, 1040, 1040], [-40, 1000, 1000], [-100, 900, 900]] });
      // The last synced row is still the 8th's: a row between it and an imported one is newer too.
      expect(await importLines([line('09', '50,00')])).toMatchObject({ account: 850, rows: [[-10, 1060, 1060], [-20, 1040, 1040], [-40, 1000, 1000], [-50, 950, 950], [-100, 850, 850]] });
    });

    describe('after the bank gave its balance on the 12th', () => {
      const readAt = async (fields: { balanceDerivedAt?: Date; refreshedAt: Date }) => {
        await linkAccount();
        await db.em().nativeUpdate(Account, { accountKey: household.account.accountKey }, fields);
      };

      it('keeps that balance for a row of an earlier day the sync did not send, as the next sync will', async () => {
        await readAt({ refreshedAt: new Date('2026-09-12T09:00:00Z') });
        expect(await importLines([line('10', '100,00')])).toMatchObject({ account: 1000, appuser: 1000, rows: [[-10, 1140, 1140], [-40, 1100, 1100], [-100, 1000, 1000]] });

        const em = db.em().fork();
        const { changed } = await recalculateChainFromAccountBalance(em, await em.findOneOrFail(Account, { accountKey: household.account.accountKey }));
        expect(changed).toBe(0);
      });

      it('moves it by a row of that day or later, which the bank may not have counted', async () => {
        await readAt({ refreshedAt: new Date('2026-09-12T09:00:00Z') });
        expect(await importLines([line('10', '100,00'), line('12', '50,00')])).toMatchObject({ account: 950 });
      });

      it('moves it by every newer row when the balance was derived since, which counts only the stored rows', async () => {
        await readAt({ balanceDerivedAt: new Date('2026-09-14T09:00:00Z'), refreshedAt: new Date('2026-09-12T09:00:00Z') });
        expect(await importLines([line('10', '100,00')])).toMatchObject({ account: 900 });
      });
    });

    it('never shifts the balances recorded before a GoCardless account moved to Enable Banking', async () => {
      await linkAccount('2026-09-03');
      expect(await importLines([line('05', '20,00')])).toMatchObject({ account: 1000, rows: [[-10, 1040, 1040], [-20, 1040, 1040], [-40, 1000, 1000]] });
    });
  });

  describe('a request that checked the session before another one moved it', () => {
    /** Start `request` and hold it at its first write, so its check of the session is already made. */
    async function heldAtFirstWrite(ctx: ReturnType<typeof setup>, request: (service: TransactionImportService) => Promise<unknown>) {
      const reached = Promise.withResolvers<void>();
      const gate = Promise.withResolvers<void>();
      const em = DI.em.fork();
      const held = new Proxy(em, {
        get(target, property) {
          const value: unknown = Reflect.get(target, property, target);
          if (typeof value !== 'function') return value;
          const method = value.bind(target) as (...args: unknown[]) => unknown;
          if (!['flush', 'nativeDelete', 'nativeUpdate', 'transactional'].includes(String(property))) return method;
          return async (...args: unknown[]) => {
            reached.resolve();
            await gate.promise;
            return method(...args);
          };
        },
      });
      const outcome = request(ctx.service({}, held)).then(() => 'done' as const, (error: unknown) => error);
      await reached.promise;
      return () => {
        gate.resolve();
        return outcome;
      };
    }

    it.each<{ name: string; request: (service: TransactionImportService, id: string) => Promise<unknown> }>([
      { name: 'cancel', request: (service, id) => service.cancel(ownerScope(), id) },
      { name: 'read again', request: (service, id) => service.parse(ownerScope(), id, {}) },
      { name: 'choose accounts', request: (service, id) => service.setAccountMapping(ownerScope(), id, {}) },
      { name: 'choose categories', request: (service, id) => service.setCategoryMapping(ownerScope(), id, {}) },
      { name: 'skip rows', request: (service, id) => service.decide(ownerScope(), id, { decision: 'skip', status: 'new' }) },
    ])('$name is refused once a commit is writing, and the commit finishes with its balances', async ({ request }) => {
      const ctx = setup();
      const { session: { id } } = await staged(ctx, statement(lines.slice(0, 2)));
      const release = await heldAtFirstWrite(ctx, (service) => request(service, id));
      await ctx.service().commit(ownerScope(), id);
      let outcome: unknown;
      await ctx.runLastJob(undefined, { chunkSize: 1, onChunk: async (index) => { if (index === 1) outcome = await release(); } });

      expect(outcome).toBeInstanceOf(ConflictError);
      expect((await ctx.service().get(ownerScope(), id, {})).session).toMatchObject({ counts: { imported: 2 }, status: 'succeeded' });
      expect((await storedTransactions()).map(({ amount, balance }) => ({ amount, balance }))).toEqual([{ amount: -42.5, balance: -500 }, { amount: 1500, balance: 1000 }]);
      expect((await db.em().findOneOrFail(Account, { accountKey: household.account.accountKey })).balance).toBe(1000);
    });

    it.each<{ name: string; request: (service: TransactionImportService, id: string) => Promise<unknown> }>([
      { name: 'commit', request: (service, id) => service.commit(ownerScope(), id) },
      { name: 'read again', request: (service, id) => service.parse(ownerScope(), id, {}) },
    ])('$name does not reopen a session cancelled meanwhile', async ({ request }) => {
      const ctx = setup();
      const { session: { id } } = await staged(ctx, statement(lines.slice(0, 2)));
      const release = await heldAtFirstWrite(ctx, (service) => request(service, id));
      await ctx.service().cancel(ownerScope(), id);

      expect(await release()).toBeInstanceOf(ConflictError);
      expect((await ctx.service().get(ownerScope(), id, {})).session.status).toBe('cancelled');
    });
  });

  it('runs the one-step import through a session, reporting the counts the import dialogs read', async () => {
    const ctx = setup();
    const key = ctx.upload(household.account, statement(lines.slice(0, 2)));
    const created = await ctx.service().create(ownerScope(), { accountId: household.account.accountKey, autoCommit: true, format: 'statement', key });
    await expect(ctx.runLastJob()).resolves.toBe(true);

    expect(await storedTransactions()).toHaveLength(2);
    const operation = await db.em().findOneOrFail(BackgroundOperation, { correlationId: created.correlationId });
    expect(operation.status).toBe(BackgroundOperationStatus.SUCCEEDED);
    expect(operation.progress).toMatchObject({ failed: 0, imported: 2, skipped: 0, totalRows: 2 });
  });

  it('keeps a committed import\'s summary once the daily sweep has deleted its rows, and a later import does not remove it', async () => {
    let clock = new Date('2026-09-20T10:00:00Z');
    const ctx = setup({ now: () => clock });
    const view = await staged(ctx, statement(lines.slice(0, 3)), undefined, 'Extrato de março – Caixa 🏦.csv');
    await ctx.service().decide(ownerScope(), view.session.id, { decision: 'skip', rowIds: view.rows.items.slice(0, 1).map((row) => row.id) });
    await commitAndRun(ctx, view.session.id);
    const committed = await ctx.service().get(ownerScope(), view.session.id, {});
    expect(committed.session).toMatchObject({ committedAt: clock.toISOString(), detailsDeletedAt: null, fileName: 'Extrato de março – Caixa 🏦.csv', status: 'succeeded' });

    // Eight days on, the person starts another import, and the sweep runs.
    clock = new Date(clock.getTime() + 8 * 24 * 60 * 60 * 1000);
    await staged(ctx, statement(lines.slice(3)));
    expect((await ctx.service().get(ownerScope(), view.session.id, {})).rows.total).toBe(3);
    await sweepTransactionImportSessions({ em: db.em(), now: clock, storage: { deleteObject: () => Promise.resolve() } });

    const after = await ctx.service().get(ownerScope(), view.session.id, {});
    expect(after.session).toMatchObject({ committedAt: committed.session.committedAt, createdAt: committed.session.createdAt, detailsDeletedAt: clock.toISOString(), fileName: 'Extrato de março – Caixa 🏦.csv', status: 'succeeded' });
    expect(after.session.counts).toEqual(committed.session.counts);
    expect(after.session.counts).toMatchObject({ imported: 2, skipped: 1 });
    expect(after.rows).toMatchObject({ items: [], total: 0 });
    expect(await storedTransactions()).toHaveLength(2);
  });

  it('keeps the name the file had on the person\'s device, cleaned and capped, and none when it was not given', async () => {
    const ctx = setup();
    const named = await staged(ctx, statement(lines.slice(0, 1)), undefined, `C:\\Downloads\\${'Extrato '.repeat(60)}março.csv`);
    expect(named.session.fileName).toMatch(/^Extrato Extrato .*…\.csv$/u);
    expect(Array.from(named.session.fileName ?? '')).toHaveLength(255);
    const stored = await db.em().findOneOrFail(TransactionImportSession, { publicId: named.session.id }, { filters: false });
    expect(stored.fileName).toBe(named.session.fileName);

    // Sessions started before the name was kept, or by a client that does not send it.
    const unnamed = await staged(ctx, statement(lines.slice(1, 2)));
    expect(unnamed.session.fileName).toBeNull();
  });

  it('does not start on a deleted account', async () => {
    const ctx = setup();
    const em = db.em();
    const account = await em.findOneOrFail(Account, { accountKey: household.account.accountKey });
    account.deletedAt = new Date();
    await em.flush();
    const key = ctx.upload(household.account, statement(lines));
    await expect(ctx.service().create(ownerScope(), { accountId: household.account.accountKey, format: 'statement', key })).rejects.toBeInstanceOf(NotFoundError);
  });
});
