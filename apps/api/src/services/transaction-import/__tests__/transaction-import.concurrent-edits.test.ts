import assert from 'node:assert/strict';

import { RequestContext } from '@mikro-orm/core';
import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { updateTransaction } from '@app/controller/account/transactions';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import { recalculateAccount } from '@service/account/account-recalculation.service';
import { transactionCreationService } from '@service/transaction/transaction-creation.service';
import { deleteTransactions } from '@service/transaction/transaction-deletion.service';

import { TransactionImportService } from '../transaction-import.service';

/*
 * An import stores its rows chunk by chunk and gives them balances only when it settles. A person
 * can change the account's other transactions in between. Whatever they change, the account must
 * end as if they had changed it just before the import.
 */
describe('changing an account while an import has rows still to settle', () => {
  const db = useTestDatabase();
  let household: Household;
  let typeKey: number;

  beforeEach(async () => {
    // The root EM, as in the API, so each `RequestContext` below is its own fork.
    DI.em = db.orm.em;
    const em = db.em();
    household = await seedHousehold(em);
    const [type] = ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT'].map((name) => em.create(TransactionType, { displayName: name, name }, { partial: true }));
    await em.flush();
    assert.ok(type);
    typeKey = type.transactionTypeKey;
  });

  interface Rows { account: Account; first: number; second: number }
  const day = (date: number) => new Date(Date.UTC(2026, 8, date));
  const line = (date: number) => `0${date}-09-2026;0${date}-09-2026;LOJA ${date};20,00;;0,00`;
  const scope = () => ({ appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey });

  const enter = (account: Account, date: number, amount: number) => RequestContext.create(DI.em, async () => (await transactionCreationService.createTransaction({
    accountId: account.accountKey,
    appuserKey: household.appuser.appuserKey,
    settlementAmount: amount,
    settlementCurrencyId: household.currency.currencyKey,
    transactionDate: day(date),
    transactionMerchantName: 'Cafe',
    transactionTypeId: typeKey,
  })).transactionKey);

  const patch = (transactionKey: number, body: Record<string, unknown>) => RequestContext.create(DI.em, async () => {
    const user = await DI.em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }, { populate: ['currencyKey'] });
    const tenant = await DI.em.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey });
    const next = vi.fn();
    await updateTransaction({ body, householdRole: HouseholdRole.OWNER, params: { transactionId: String(transactionKey) }, query: {}, tenant, user } as unknown as Request, { json: vi.fn() } as unknown as Response, next);
    expect(next).not.toHaveBeenCalled();
  });

  const remove = async (keys: number[]) => {
    const em = db.em();
    await deleteTransactions(em, scope(), await em.find(Transaction, { transactionKey: { $in: keys } }, { populate: ['accountKey'] }));
  };

  /** Import `dates` into the account, running `during` once the rows are stored and not yet settled. */
  async function importLines(account: Account, dates: number[], during: () => Promise<void> = () => Promise.resolve()) {
    const text = ['Movimentos da conta', '', 'Data mov.;Data valor;Descrição;Débito;Crédito;Saldo', ...dates.map(line)].join('\r\n');
    const sent: { correlationId: string; mode: 'commit' | 'parse' }[] = [];
    const service = (onChunk?: (index: number) => Promise<void>) => new TransactionImportService(DI.em.fork(), {
      enqueue: {
        send: (_queue, data) => Promise.resolve(`job-${sent.push(data as (typeof sent)[number])}`),
        sendAfter: () => Promise.resolve(null),
      },
      onChunk,
      storage: {
        getAccountCsvBucketName: () => 'csv',
        getObjectBuffer: () => Promise.resolve(Buffer.from(text, 'latin1')),
        getObjectSize: () => Promise.resolve(text.length),
        presignAccountUpload: () => Promise.reject(new Error('not used')),
      },
    });
    const run = (onChunk?: (index: number) => Promise<void>) => {
      const job = sent.at(-1);
      if (!job) throw new Error('no job queued');
      return service(onChunk).run(job.correlationId, `job-${sent.length}`, job.mode);
    };
    const created = await service().create(scope(), { accountId: account.accountKey, format: 'statement', key: `account-${account.accountKey}-generic-1.csv` });
    await run();
    await service().commit(scope(), created.id);
    let stored = 0;
    await run(async (index) => {
      if (index !== 1) return;
      stored = await db.em().count(Transaction, { accountKey: account, balance: null });
      await during();
    });
    expect(stored).toBe(dates.length);
  }

  async function openAccount(openingBalance: null | number): Promise<Account> {
    const account = await addAccount(db.em(), household, { appuserCurrencyBalance: 1000, balance: 1000 });
    await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { openingBalance });
    return account;
  }

  const stored = async (account: Account) => ({
    account: (await db.em().findOneOrFail(Account, { accountKey: account.accountKey })).balance,
    rows: (await db.em().find(Transaction, { accountKey: account, deletedAt: null }, { orderBy: { transactionDate: 'ASC', transactionKey: 'ASC' } })).map((row) => row.balance),
  });

  const changes: { change: (rows: Rows) => Promise<unknown>; name: string }[] = [
    { change: ({ first }) => remove([first]), name: 'deleting a transaction' },
    { change: ({ first, second }) => remove([first, second]), name: 'deleting every other transaction' },
    { change: ({ first }) => patch(first, { updatedAmount: -5 }), name: 'editing an amount' },
    { change: ({ first }) => patch(first, { transactionDate: '2026-09-08' }), name: 'moving a date' },
    { change: ({ account }) => recalculateAccount(db.em(), account.accountKey), name: 'recalculating' },
  ];

  it.each([null, 1000].flatMap((openingBalance) => changes.map((entry) => ({ ...entry, openingBalance }))))('$name ends as if done before the import (opening balance $openingBalance)', async ({ change, openingBalance }) => {
    const play = async (when: 'before' | 'during') => {
      const account = await openAccount(openingBalance);
      const rows = { account, first: await enter(account, 3, -10), second: await enter(account, 7, -40) };
      if (when === 'before') await change(rows);
      await importLines(account, [1, 9], async () => { if (when === 'during') await change(rows); });
      return stored(account);
    };

    expect(await play('during')).toEqual(await play('before'));
  });

  it.each([
    { change: (key: number) => patch(key, { updatedAmount: -5 }), expected: { account: 945, rows: [990, 950, 945] }, name: 'editing the amount of' },
    { change: (key: number) => remove([key]), expected: { account: 950, rows: [990, 950] }, name: 'deleting' },
  ])('$name a row the import has just stored counts it once', async ({ change, expected }) => {
    const account = await openAccount(1000);
    await enter(account, 3, -10);
    await enter(account, 7, -40);
    await importLines(account, [9], async () => {
      const row = await db.em().findOneOrFail(Transaction, { accountKey: account, transactionDate: day(9) });
      await change(row.transactionKey);
    });

    expect(await stored(account)).toEqual(expected);
  });

  it('keeps the balance of an account whose only rows are still to settle when one is edited', async () => {
    const account = await openAccount(null);
    let during: null | number | undefined;
    await importLines(account, [5], async () => {
      const row = await db.em().findOneOrFail(Transaction, { accountKey: account });
      await patch(row.transactionKey, { updatedAmount: -5 });
      during = (await stored(account)).account;
    });

    expect(during).toBe(1000);
    // The first import into an account that already states its balance ends on that balance.
    expect(await stored(account)).toEqual({ account: 1000, rows: [1000] });
  });
});
