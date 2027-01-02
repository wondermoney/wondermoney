import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

import { addAccount, addMerchant, addOwnership, addPartner, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { requireRow } from '@app/__tests__/__helpers__/require-row';
import { allRowCounts, dataFiles, emptyHousehold, exportBytes, householdRowCounts, linkToBank, linkToSimplefin, RICH_APP_PREFERENCES, richHousehold, type Scope, scopeOf } from '@app/__tests__/__helpers__/restore-fixtures';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { Appuser, SupportedLanguages } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { Budget } from '@entity/Budget';
import { Category } from '@entity/Category';
import { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { ExchangeRateOverride } from '@entity/ExchangeRateOverride';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetPriceOverride } from '@entity/FinancialAssetPriceOverride';
import { Goal } from '@entity/Goal';
import { RecurringSeries } from '@entity/RecurringSeries';
import { Rule } from '@entity/Rule';
import { Tenant } from '@entity/Tenant';
import { BankWait, FxStatus, ManualTransferRole, Transaction } from '@entity/Transaction';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionType } from '@entity/TransactionType';
import { Watchlist } from '@entity/Watchlist';
import { WeeklySpendingReview } from '@entity/WeeklySpendingReview';
import { recalculateAccount } from '@service/account/account-recalculation.service';
import { reconvertFx } from '@service/currency/fx-reconvert.service';
import { EXPORT_FORMAT_VERSION } from '@service/data-export/export-format';
import portfolioHoldingsService from '@service/portfolio/portfolio-holdings.service';
import { getRef } from '@utils/em-helpers';

import { resolveCatalogueAsset } from '../catalogue-asset';
import { restoreHousehold } from '../household-restore';
import { DATA_FILES, type DataFileName, REFERENCES } from '../restore-format';
import { type ParsedExport, readRestoreArchive } from '../restore-reader';

vi.mock('@service/market-data/registry', async (original) => ({ ...await original<object>(), isMarketDataEnabled: () => true }));

/*
 * Restoring an export into a household: everything comes back, references and all, into the
 * restoring household only, and only into one that is empty. A restore that cannot finish leaves
 * nothing behind.
 */
describe('household restore', () => {
  const db = useTestDatabase();

  async function parsedExportOf(scope: Scope, password?: string): Promise<ParsedExport> {
    const bytes = await exportBytes(db.em(), scope, password ? { password } : {});
    return readRestoreArchive(bytes, password ? { password } : {});
  }

  const restore = (target: Scope, parsed: ParsedExport, options: Partial<Parameters<typeof restoreHousehold>[3]> = {}) =>
    restoreHousehold(db.em(), target, parsed, { dryRun: false, ...options });

  type Files = Record<string, Record<string, unknown>[]>;

  /**
   * An export's data files with export-local ids replaced by what they point at, and the rows of
   * each file sorted, so two exports of the same data compare equal whatever ids they used. The
   * parts that name a person (members) are left out: the restoring member is someone else.
   */
  function canonical(files: Files) {
    const refs = new Map<string, Map<string, string>>();
    for (const { field, file, target } of REFERENCES) refs.set(file, (refs.get(file) ?? new Map<string, string>()).set(field, target));
    const byId = (file: string, id: unknown) => files[file]?.find((row) => row['id'] === id);
    // What a referenced row is, by its own values (not its references, which may loop).
    const shallow = (file: string, id: unknown) => {
      const row = byId(file, id);
      if (!row) return `${file}:missing`;
      return `${file}:${JSON.stringify(Object.entries(row).filter(([key]) => key !== 'id' && !refs.get(file)?.has(key)).sort(([a], [b]) => a.localeCompare(b)))}`;
    };
    const ruleRefs: Record<string, string> = { account: 'accounts', category: 'categories', categoryId: 'categories', merchantId: 'merchants', tagIds: 'tags' };
    const resolveRule = (items: Record<string, unknown>[]) => items.map((item) => {
      const out = { ...item };
      for (const key of ['categoryId', 'merchantId', 'tagIds'] as const) {
        const file = ruleRefs[key];
        if (file && key in out) out[key] = Array.isArray(out[key]) ? out[key].map((id) => shallow(file, id)) : shallow(file, out[key]);
      }
      const field = out['field'];
      const target = typeof field === 'string' ? ruleRefs[field] : undefined;
      if (target && Array.isArray(out['values'])) out['values'] = out['values'].map((id) => (typeof id === 'number' ? shallow(target, id) : id));
      return out;
    });
    const out: Record<string, string[]> = {};
    for (const [file, rows] of Object.entries(files)) {
      if (file === 'members') continue;
      out[file] = rows.map((row) => {
        const resolved: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(row)) {
          if (key === 'id' || key.endsWith('MemberId') || key === 'memberId') continue;
          const target = refs.get(file)?.get(key);
          if (target) resolved[key] = Array.isArray(value) ? value.map((id) => shallow(target, id)).sort() : value === null ? null : shallow(target, value);
          else if (file === 'rules' && (key === 'actions' || key === 'conditions')) resolved[key] = resolveRule(value as Record<string, unknown>[]);
          else resolved[key] = value;
        }
        return JSON.stringify(Object.entries(resolved).sort(([a], [b]) => a.localeCompare(b)));
      }).sort();
    }
    return out;
  }

  describe('crypto wallets', () => {
    it('restores only public addresses, whatever an edited export holds, ready to sync again', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      const address = requireRow(parsed.rows['crypto-wallet-addresses']);
      // A private key slipped into the file by hand: it must not reach the database.
      parsed.rows['crypto-wallet-addresses'].push({ ...address, address: 'ab'.repeat(32), id: 99 });
      parsed.rows['crypto-wallet-tokens'].push({ addressId: 99, balance: '1', contractAddress: null, decimals: 18, name: null, symbol: 'ETH', tracked: true });
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), parsed);

      const connection = db.em().getConnection();
      const addresses = await connection.execute<{ address: string; sync_status: string }[]>('select address, sync_status from crypto_wallet_address where tenant_key = ?', [target.tenant.tenantKey]);
      expect(addresses).toEqual([{ address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', sync_status: 'pending' }]);
      const tokens = await connection.execute<{ symbol: string; tracked: boolean }[]>('select symbol, tracked from crypto_wallet_token where tenant_key = ? order by symbol', [target.tenant.tenantKey]);
      expect(tokens).toEqual([{ symbol: 'ETH', tracked: true }, { symbol: 'USDC', tracked: false }]);
    });
  });

  describe('round trip', () => {
    it('preserves the bank merchant independently from the merchant chosen by a person', async () => {
      const em = db.em();
      const owner = await seedHousehold(em);
      const merchant = em.create(TransactionMerchant, { name: 'Family groceries', normalizedName: 'family groceries', tenantKey: owner.tenant }, { partial: true });
      const row = await addTransaction(em, owner, { amount: -12, date: new Date('2026-07-12T12:00:00Z'), merchant, status: 'BOOKED' });
      row.bankMerchantName = 'BANK SHOP 4321';
      await em.flush();
      const parsed = await parsedExportOf(scopeOf(owner));
      expect(parsed.rows.transactions[0]).toMatchObject({ bankMerchantName: 'BANK SHOP 4321' });
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), parsed);

      const exportedAgain = await parsedExportOf(scopeOf(target));
      expect(exportedAgain.rows.transactions[0]).toMatchObject({ bankMerchantName: 'BANK SHOP 4321' });
      expect(exportedAgain.rows.merchants).toContainEqual(expect.objectContaining({ name: 'Family groceries' }));
    });

    it('keeps both dates of a transaction a person dated, and puts either back', async () => {
      const em = db.em();
      const owner = await seedHousehold(em);
      const row = await addTransaction(em, owner, { amount: -12, date: new Date('2026-07-10T00:00:00Z'), enableBankingTransactionId: 'b', status: 'BOOKED' });
      row.bankTransactionDate = new Date('2026-07-12T00:00:00Z');
      await addTransaction(em, owner, { amount: -5, date: new Date('2026-07-01T00:00:00Z'), enableBankingTransactionId: 'c', status: 'BOOKED' });
      const parsed = await parsedExportOf(scopeOf(owner));
      expect(parsed.rows.transactions.map((exported) => [exported.date, exported.bankDate])).toEqual([['2026-07-10T00:00:00.000Z', '2026-07-12T00:00:00.000Z'], ['2026-07-01T00:00:00.000Z', null]]);

      const target = await emptyHousehold(db.em());
      await restore(scopeOf(target), parsed);
      const stored = async (household: Pick<Household, 'tenant'>) => (await db.em().find(Transaction, { tenantKey: household.tenant }, { filters: false, orderBy: { transactionKey: 'asc' } }))
        .map((transaction) => [transaction.transactionDate?.toISOString().slice(0, 10), transaction.bankTransactionDate?.toISOString().slice(0, 10) ?? null]);
      expect(await stored(target)).toEqual([['2026-07-10', '2026-07-12'], ['2026-07-01', null]]);

      // A version from before a person could choose a date wrote one.
      const older = await emptyHousehold(db.em());
      const transactions = parsed.rows.transactions.map(({ bankDate: _bankDate, ...rest }) => DATA_FILES.transactions.parse(rest));
      await restore(scopeOf(older), { ...parsed, manifest: { ...parsed.manifest, formatVersion: '1.27' }, rows: { ...parsed.rows, transactions } });
      expect(await stored(older)).toEqual([['2026-07-10', null], ['2026-07-01', null]]);
    });

    it('restores an entry that waited for the bank into the balances, ending on the exported one, and keeps a person\'s answer', async () => {
      const em = db.em();
      const owner = await seedHousehold(em);
      const { account } = owner;
      await linkToBank(em, owner, account.accountKey);
      Object.assign(account, { appuserCurrencyBalance: 1000, balance: 1000 });
      await addTransaction(em, owner, { amount: -100, appuserCurrencyBalance: 1040, date: new Date('2026-07-01T00:00:00Z'), enableBankingTransactionId: 'a', status: 'BOOKED' });
      const waiting = await addTransaction(em, owner, { amount: -20, date: new Date('2026-07-02T00:00:00Z'), status: 'BOOKED' });
      const answered = await addTransaction(em, owner, { amount: -40, appuserCurrencyBalance: 1000, date: new Date('2026-07-03T00:00:00Z'), status: 'BOOKED' });
      Object.assign(waiting, { bankWait: BankWait.UNANSWERED });
      Object.assign(answered, { bankWait: BankWait.IN_BALANCE });
      await em.flush();
      const parsed = await parsedExportOf(scopeOf(owner));
      expect(parsed.rows.transactions.map((row) => [row.bankWait, row.balance])).toEqual([[null, '1040'], ['unanswered', null], ['in_balance', '1000']]);
      const stored = async (household: Pick<Household, 'tenant'>) => {
        const rows = await db.em().find(Transaction, { tenantKey: household.tenant }, { filters: false, orderBy: { transactionDate: 'asc' }, populate: ['accountKey'] });
        const restored = rows[0]?.accountKey;
        return { account: [restored?.openingBalance, restored?.balance], rows: rows.map((row) => [row.bankWait ?? null, row.balance ?? null, row.appuserCurrencyBalance ?? null]) };
      };

      const target = await emptyHousehold(db.em());
      await restore(scopeOf(target), parsed);
      expect(await stored(target)).toEqual({ account: [1160, 1000], rows: [[null, 1060, 1060], [null, 1040, 1040], ['in_balance', 1000, 1000]] });

      // Every entry of an export from before was one of the balance.
      const older = await emptyHousehold(db.em());
      const transactions = parsed.rows.transactions.map(({ bankWait: _bankWait, ...rest }, index) => DATA_FILES.transactions.parse({ ...rest, balance: [1060, 1040, 1000][index]?.toFixed(4) }));
      await restore(scopeOf(older), { ...parsed, manifest: { ...parsed.manifest, formatVersion: '1.28' }, rows: { ...parsed.rows, transactions } });
      expect(await stored(older)).toEqual({ account: [1160, 1000], rows: [[null, 1060, 1060], [null, 1040, 1040], [null, 1000, 1000]] });
    });

    it('gives back the same export, file for file, from a fresh household', async () => {
      const { owner } = await richHousehold(db.em());
      const source = await exportBytes(db.em(), scopeOf(owner));
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), await readRestoreArchive(source));

      const again = await exportBytes(db.em(), scopeOf(target));
      const before = canonical(dataFiles(source));
      const after = canonical(dataFiles(again));
      for (const file of Object.keys(before)) expect({ file, rows: after[file] }).toEqual({ file, rows: before[file] });
      // Every file has something in it, so the comparison above covers every entity.
      for (const [file, rows] of Object.entries(before)) expect({ file, rows: rows.length }).not.toEqual({ file, rows: 0 });
    });

    it('keeps recurring detection scores and the detector version through a backup', async () => {
      const em = db.em();
      const { owner } = await richHousehold(em);
      await em.nativeUpdate(RecurringSeries, { tenantKey: owner.tenant }, { cadenceConfidence: 97.5, confidenceScore: 93, detectionVersion: 3 });
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      expect(await db.em().find(RecurringSeries, { tenantKey: target.tenant })).toMatchObject([
        { cadenceConfidence: 97.5, confidenceScore: 93, detectionVersion: 3 },
      ]);
    });

    it('restores a password-protected export with its password', async () => {
      const { owner } = await richHousehold(db.em());
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), await parsedExportOf(scopeOf(owner), 'a long enough backup password'));

      expect(dataFiles(await exportBytes(db.em(), scopeOf(target)))['transactions']).toHaveLength(6);
    });

    it('matches the source balances and holdings', async () => {
      const { owner } = await richHousehold(db.em());
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      const balances = async (tenantKey: number) => db.em().getConnection().execute<{ appuser_currency_balance: null | string; balance: string; name: string }[]>(
        'select account_name as name, balance::text, appuser_currency_balance::text from account where tenant_key = ? order by account_name', [tenantKey]);
      const [source, restored] = [await balances(owner.tenant.tenantKey), await balances(target.tenant.tenantKey)];
      expect(restored.map(({ balance, name }) => ({ balance, name }))).toEqual(source.map(({ balance, name }) => ({ balance, name })));
      // In the member's own currency the converted balance is the balance; a dollar account waits for the FX job.
      expect(requireRow(restored, (row) => row.name === 'Savings').appuser_currency_balance).toBe(requireRow(source, (row) => row.name === 'Savings').appuser_currency_balance);
      expect(requireRow(restored, (row) => row.name === 'Dollar account').appuser_currency_balance).toBeNull();

      const holdings = async (scope: Scope) => {
        const appuser = await db.em().findOneOrFail(Appuser, { appuserKey: scope.appuserKey }, { filters: false, populate: ['currencyKey'] });
        const [portfolio] = await db.em().getConnection().execute<{ portfolio_key: number }[]>('select portfolio_key from portfolio where tenant_key = ?', [scope.tenantKey]);
        assert.ok(portfolio);
        return (await portfolioHoldingsService.getPortfolioHoldings(appuser, portfolio.portfolio_key, scope.tenantKey)).map((holding) => ({ quantity: holding.quantity, symbol: holding.financialAssetSymbol }));
      };
      expect(await holdings(scopeOf(target))).toEqual(await holdings(scopeOf(owner)));
    });
  });

  it('converts a restored dollar trade at the latest rate, rounded half to even as the API rounds it', async () => {
    const { owner } = await richHousehold(db.em());
    const em = db.em();
    const [usd, eur] = await Promise.all([em.findOneOrFail(Currency, { code: 'USD' }), em.findOneOrFail(Currency, { code: 'EUR' })]);
    // $450.75 at 1.003 is exactly 452.10225: half to even is 452.1022, a tie taken away from zero 452.1023.
    em.create(ExchangeRate, { date: new Date('2026-03-01T00:00:00Z'), fromCurrency: usd, rate: 1.003, toCurrency: eur }, { partial: true });
    await em.flush();
    const target = await emptyHousehold(db.em());

    await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

    const [trade] = await db.em().getConnection().execute<{ amount: string }[]>(
      'select appuser_settlement_amount::text as amount from financial_transaction where tenant_key = ? and settlement_amount = 450.75', [target.tenant.tenantKey]);
    expect(trade?.amount).toBe('452.1022');
  });

  /*
   * Exports from before every merchant had a household mark such a merchant `global`. A restore
   * gives it to the restoring household as its own, matched by name like any other merchant, so an
   * export naming any payee can neither link to another household's merchant nor learn whether
   * one exists.
   */
  describe("an older export's merchants with no household", () => {
    const merchantsOf = async (tenantKey: number) => db.em().getConnection().execute<{ name: string; tenant_key: null | number; transaction_merchant_key: number }[]>(
      `select m.transaction_merchant_key, m.name, m.tenant_key from transaction_merchant m
       where m.tenant_key = ? or m.transaction_merchant_key in (select transaction_merchant_key from "transaction" where tenant_key = ?)
       order by m.name`, [tenantKey, tenantKey]);

    it("restores them as the household's own, never linking to another household's merchant of the name", async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      const exported = requireRow(parsed.rows.merchants, (row) => row.name === 'Global Mart');
      exported.global = true;
      // An edited export naming a payee only another household knows.
      const neighbour = await seedHousehold(db.em());
      const payee = await addMerchant(db.em(), neighbour, 'Jane Neighbour');
      await addTransaction(db.em(), neighbour, { amount: -5, date: new Date('2026-02-04T10:00:00Z'), merchant: payee, status: 'BOOKED' });
      parsed.rows.merchants.push({ ...exported, id: 999, name: 'Jane Neighbour' });
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), parsed);

      const restored = await merchantsOf(target.tenant.tenantKey);
      expect(restored.every((row) => row.tenant_key === target.tenant.tenantKey)).toBe(true);
      expect(restored.map((row) => row.name)).toEqual(expect.arrayContaining(['Global Mart', 'Jane Neighbour']));
      expect(await merchantsOf(neighbour.tenant.tenantKey)).toEqual([{ name: 'Jane Neighbour', tenant_key: neighbour.tenant.tenantKey, transaction_merchant_key: payee.transactionMerchantKey }]);
    });

    it("reuses the household's own merchant of the name", async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      const own = await addMerchant(em, household, 'GLOBAL MART');
      // Archived, the account no longer counts as data: the household may restore.
      household.account.deletedAt = new Date();
      await em.flush();
      const { owner } = await richHousehold(em);
      const parsed = await parsedExportOf(scopeOf(owner));
      requireRow(parsed.rows.merchants, (row) => row.name === 'Global Mart').global = true;

      await restore(scopeOf(household), parsed);

      const named = (await merchantsOf(household.tenant.tenantKey)).filter((row) => row.name.toLowerCase() === 'global mart');
      expect(named).toEqual([{ name: 'GLOBAL MART', tenant_key: household.tenant.tenantKey, transaction_merchant_key: own.transactionMerchantKey }]);
    });
  });

  describe('the target household', () => {
    it('writes only into the restoring household, as the restoring member', async () => {
      const { owner } = await richHousehold(db.em());
      const neighbour = await seedHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      const target = await emptyHousehold(db.em());
      const before = { neighbour: await householdRowCounts(db.em(), neighbour.tenant.tenantKey), source: await householdRowCounts(db.em(), owner.tenant.tenantKey) };

      await restore(scopeOf(target), parsed);

      expect(await householdRowCounts(db.em(), neighbour.tenant.tenantKey)).toEqual(before.neighbour);
      expect(await householdRowCounts(db.em(), owner.tenant.tenantKey)).toEqual(before.source);
      const restored = await householdRowCounts(db.em(), target.tenant.tenantKey);
      expect(restored['transaction']).toBe(6);
      expect(restored['account']).toBe(3);
      // Rows with a member point at the restoring member, never at the source household's people.
      const connection = db.em().getConnection();
      const strangers = await connection.execute<{ n: number }[]>(
        `select count(*)::int as n from (
           select appuser_key from "transaction" where tenant_key = ? union all
           select account_owner_appuser_key from account where tenant_key = ? union all
           select atc.appuser_key from appuser_transaction_category atc join "transaction" t using (transaction_key) where t.tenant_key = ? union all
           select owner_appuser_key from loan where tenant_key = ? union all
           select owner_appuser_key from manual_asset where tenant_key = ? union all
           select portfolio_owner_appuser_key from portfolio where tenant_key = ?
         ) members where appuser_key is not null and appuser_key <> ?`,
        [target.tenant.tenantKey, target.tenant.tenantKey, target.tenant.tenantKey, target.tenant.tenantKey, target.tenant.tenantKey, target.tenant.tenantKey, target.appuser.appuserKey],
      );
      expect(requireRow(strangers).n).toBe(0);
      expect(restored['manual_asset']).toBe(3);
      expect(restored['manual_asset_valuation']).toBe(4);
      expect(restored['crypto_wallet_address']).toBe(1);
      expect(restored['crypto_wallet_token']).toBe(2);
      // The expense group comes back whole: its people (the household's one is the restoring member),
      // the shared expense with one line per person, and the settlement.
      expect([restored['expense_group'], restored['expense_group_member'], restored['expense_group_expense'], restored['expense_group_settlement']]).toEqual([1, 2, 1, 1]);
      const shares = await connection.execute<{ amount: string; appuser_key: null | number }[]>(
        'select s.amount::text as amount, m.appuser_key from transaction_split s join expense_group_member m on m.expense_group_member_key = s.expense_group_member_key where s.tenant_key = ? and s.deleted_at is null order by s.position',
        [target.tenant.tenantKey],
      );
      expect(shares.map((share) => [Number(share.amount), share.appuser_key])).toEqual([[-6, target.appuser.appuserKey], [-6, null]]);
      // References stay inside the household: every restored transaction's account is the household's.
      const crossed = await connection.execute<{ n: number }[]>(
        'select count(*)::int as n from "transaction" t join account a on a.account_key = t.account_key where t.tenant_key = ? and a.tenant_key <> ?',
        [target.tenant.tenantKey, target.tenant.tenantKey],
      );
      expect(requireRow(crossed).n).toBe(0);
    });

    it('restores the watchlist of someone whose list in another household holds the same symbol', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      const target = await emptyHousehold(db.em());
      const elsewhere = await emptyHousehold(db.em());
      const em = db.em();
      em.create(Watchlist, { appuserKey: getRef(em, Appuser, target.appuser.appuserKey), symbol: 'MSFT', tenantKey: getRef(em, Tenant, elsewhere.tenant.tenantKey) }, { partial: true });
      await em.flush();

      const { summary } = await restore(scopeOf(target), parsed);

      expect(summary.counts.watchlist).toBe(1);
      const lists = await db.em().find(Watchlist, { appuserKey: { appuserKey: target.appuser.appuserKey } }, { orderBy: { watchlistKey: 'asc' } });
      expect(lists.map((row) => [row.tenantKey.tenantKey, row.symbol])).toEqual([[elsewhere.tenant.tenantKey, 'MSFT'], [target.tenant.tenantKey, 'MSFT']]);
    });

    it('refuses a household that already has data, and writes nothing', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      const target = await emptyHousehold(db.em());
      await db.em().getConnection().execute('insert into goal (created_at, updated_at, appuser_key, currency_key, name, target_amount, tenant_key) select now(), now(), ?, currency_key, ?, 1, ? from appuser where appuser_key = ?', [target.appuser.appuserKey, 'Existing goal', target.tenant.tenantKey, target.appuser.appuserKey]);
      const before = await allRowCounts(db.em());

      await expect(restore(scopeOf(target), parsed)).rejects.toMatchObject({ code: 'household_not_empty' });

      expect(await allRowCounts(db.em())).toEqual(before);
    });

    it('refuses a household whose only data is a manual asset', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      const target = await emptyHousehold(db.em());
      await db.em().getConnection().execute("insert into manual_asset (created_at, updated_at, owner_appuser_key, currency_key, name, kind, is_private, tenant_key) select now(), now(), ?, currency_key, ?, 'property', false, ? from appuser where appuser_key = ?", [target.appuser.appuserKey, 'Existing home', target.tenant.tenantKey, target.appuser.appuserKey]);

      await expect(restore(scopeOf(target), parsed)).rejects.toMatchObject({ code: 'household_not_empty' });
    });

    it('cannot run twice into the same household', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), parsed);
      const after = await householdRowCounts(db.em(), target.tenant.tenantKey);

      await expect(restore(scopeOf(target), parsed)).rejects.toMatchObject({ code: 'household_not_empty' });
      expect(await householdRowCounts(db.em(), target.tenant.tenantKey)).toEqual(after);
    });

    it('leaves the household empty when a row fails part-way through', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      // Two repayments of one loan by one transaction: valid rows, refused by the database late in the restore.
      parsed.rows['loan-repayments'].push({ ...requireRow(parsed.rows['loan-repayments']) });
      const target = await emptyHousehold(db.em());
      const before = await allRowCounts(db.em());

      await expect(restore(scopeOf(target), parsed)).rejects.toThrow();

      expect(await allRowCounts(db.em())).toEqual(before);
      expect(Object.values(await householdRowCounts(db.em(), target.tenant.tenantKey)).every((count) => count === 0)).toBe(true);
    });
  });

  describe('manual assets', () => {
    it('restores each asset with its valuations, growth rule, privacy and archive date', async () => {
      const { owner } = await richHousehold(db.em());
      const target = await emptyHousehold(db.em());

      const { summary } = await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      expect(summary.counts).toEqual(expect.objectContaining({ 'crypto-wallet-addresses': 1, 'crypto-wallet-tokens': 2, 'manual-asset-valuations': 4, 'manual-assets': 3 }));
      const assets = await db.em().getConnection().execute<Record<string, unknown>[]>(
        `select a.name, a.kind, a.is_private, c.code as currency, a.purchase_price::text as purchase_price, to_char(a.purchase_date, 'YYYY-MM-DD') as purchase_date,
           a.growth_annual_rate_percent::text as growth, to_char(a.growth_start_date, 'YYYY-MM-DD') as growth_start, a.notes, (a.archived_at is not null) as archived,
           (select string_agg(to_char(v.valuation_date, 'YYYY-MM-DD') || '=' || v.value::text, ',' order by v.valuation_date) from manual_asset_valuation v where v.manual_asset_key = a.manual_asset_key and v.tenant_key = a.tenant_key) as valuations
         from manual_asset a join currency c on c.currency_key = a.currency_key where a.tenant_key = ? order by a.name`, [target.tenant.tenantKey]);
      expect(assets).toEqual([
        { archived: false, currency: 'USD', growth: null, growth_start: null, is_private: false, kind: 'crypto_wallet', name: 'Cold wallet', notes: null, purchase_date: null, purchase_price: null, valuations: '2026-06-02=4500.0000' },
        { archived: false, currency: 'USD', growth: '2.5000', growth_start: '2026-01-01', is_private: false, kind: 'property', name: 'Home', notes: 'Top floor', purchase_date: '2020-03-01', purchase_price: '180000.5000', valuations: '2020-03-01=180000.5000,2026-05-10=240000.0000' },
        { archived: true, currency: 'EUR', growth: null, growth_start: null, is_private: true, kind: 'vehicle', name: 'Old car', notes: null, purchase_date: null, purchase_price: null, valuations: '2025-01-15=7000.0000' },
      ]);
    });

    it('restores an export made before manual assets existed', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      parsed.rows['manual-assets'] = [];
      parsed.rows['manual-asset-valuations'] = [];
      parsed.rows['crypto-wallet-addresses'] = [];
      parsed.rows['crypto-wallet-tokens'] = [];
      for (const loan of parsed.rows.loans) delete loan.securedAssetId;
      const target = await emptyHousehold(db.em());

      const { summary } = await restore(scopeOf(target), parsed);

      expect(summary.counts).toEqual(expect.objectContaining({ loans: 1, 'manual-assets': 0, transactions: 6 }));
    });

    it('restores the day each budget\'s months start on, and the 1st for an export made before it existed', async () => {
      expect(DATA_FILES.budgets.parse({ currency: 'EUR', description: null, id: 1, memberId: 1, name: 'Old', numAdults: 1, numDependents: 0 })).toMatchObject({ periodStartDay: 1 });

      const { owner } = await richHousehold(db.em());
      const target = await emptyHousehold(db.em());
      await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      const budgets = await db.em().getConnection().execute<{ period_start_day: number }[]>('select period_start_day from budget where tenant_key = ?', [target.tenant.tenantKey]);
      expect(budgets).toEqual([{ period_start_day: 25 }]);
    });

    it('restores a one-time budget income with its month and the third decimal its currency has', async () => {
      const { owner } = await richHousehold(db.em());
      await db.em().getConnection().execute('update budget_template_income set amount = 1850.505, one_time_month = 202612 where budget_key in (select budget_key from budget where tenant_key = ?)', [owner.tenant.tenantKey]);
      const target = await emptyHousehold(db.em());
      await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      const incomes = await db.em().getConnection().execute<{ amount: number; one_time_month: number }[]>('select amount, one_time_month from budget_template_income where budget_key in (select budget_key from budget where tenant_key = ?)', [target.tenant.tenantKey]);
      expect(incomes).toEqual([{ amount: 1850.505, one_time_month: 202612 }]);
    });

    it('restores a personal budget as the restoring member\'s own, a household one as the household\'s, and an older export\'s as household budgets', async () => {
      expect(DATA_FILES.budgets.parse({ currency: 'EUR', description: null, id: 1, memberId: 1, name: 'Old', numAdults: 1, numDependents: 0 })).toMatchObject({ ownerMemberId: null });

      const { owner } = await richHousehold(db.em());
      const em = db.em();
      em.create(Budget, { appuserKey: owner.appuser, currencyKey: owner.currency, name: 'Mine', numAdults: 1, numDependents: 0, ownerAppuserKey: owner.appuser, tenantKey: owner.tenant }, { partial: true });
      await em.flush();
      const target = await emptyHousehold(db.em());
      await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      const budgets = await db.em().getConnection().execute<{ name: string; owner_appuser_key: null | number }[]>('select name, owner_appuser_key from budget where tenant_key = ? order by name', [target.tenant.tenantKey]);
      expect(budgets).toEqual([{ name: 'Home', owner_appuser_key: null }, { name: 'Mine', owner_appuser_key: target.appuser.appuserKey }]);
    });

    it('restores which budget counts goals: none from an older export, and the first household one from a file that marks more', async () => {
      expect(DATA_FILES.budgets.parse({ currency: 'EUR', description: null, id: 1, memberId: 1, name: 'Old', numAdults: 1, numDependents: 0 })).toMatchObject({ countsGoals: false });

      const { owner } = await richHousehold(db.em());
      const em = db.em();
      for (const [name, countsGoals, isPersonal] of [['Chosen', true, false], ['Another', false, false], ['Mine', false, true]] as const) {
        em.create(Budget, { appuserKey: owner.appuser, countsGoals, currencyKey: owner.currency, name, numAdults: 1, numDependents: 0, ownerAppuserKey: isPersonal ? owner.appuser : null, tenantKey: owner.tenant }, { partial: true });
        await em.flush();
      }
      const counting = async (target: Pick<Household, 'tenant'>) => (await db.em().getConnection().execute<{ name: string }[]>('select name from budget where tenant_key = ? and counts_goals', [target.tenant.tenantKey])).map(({ name }) => name);

      const target = await emptyHousehold(db.em());
      await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));
      expect(await counting(target)).toEqual(['Chosen']);

      const edited = await parsedExportOf(scopeOf(owner));
      for (const budget of edited.rows.budgets) budget.countsGoals = budget.name !== 'Home';
      edited.rows.budgets.reverse();
      const another = await emptyHousehold(db.em());
      await restore(scopeOf(another), edited);
      expect(await counting(another)).toEqual(['Another']);
    });

    it('restores the asset each loan is secured against', async () => {
      const { owner } = await richHousehold(db.em());
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      const loans = await db.em().getConnection().execute<Record<string, unknown>[]>(
        'select l.name, a.name as asset, a.tenant_key = l.tenant_key as same_household from loan l left join manual_asset a on a.manual_asset_key = l.secured_asset_key where l.tenant_key = ?', [target.tenant.tenantKey]);
      expect(loans).toEqual([{ asset: 'Old car', name: 'Car loan', same_household: true }]);
    });
  });

  describe('installment plans and card cycles', () => {
    const planRows = (tenantKey: number) => db.em().getConnection().execute<Record<string, unknown>[]>(
      `select p.description, p.installment_count, p.total_amount::text as total, to_char(p.purchase_date, 'YYYY-MM-DD') as purchase_date, a.account_name as card, c.name as category,
         (select string_agg(i.installment_number || '=' || i.amount::text || '@' || to_char(i.scheduled_date, 'YYYY-MM-DD') || '/' || coalesce(to_char(i.statement_date, 'YYYY-MM-DD'), '-') || '/' || coalesce(to_char(i.due_date, 'YYYY-MM-DD'), '-'), ',' order by i.installment_number)
          from installment i where i.installment_plan_key = p.installment_plan_key and i.tenant_key = p.tenant_key) as schedule,
         (select string_agg(t.description || '#' || t.installment_number, ',') from "transaction" t where t.installment_plan_key = p.installment_plan_key and t.account_key = p.account_key) as paid_by,
         (select string_agg(t.description, ',') from "transaction" t where t.installment_unlinked_plan_key = p.installment_plan_key and t.account_key = p.account_key) as unlinked_by_hand
       from installment_plan p join account a on a.account_key = p.account_key and a.tenant_key = p.tenant_key left join category c on c.category_key = p.category_key
       where p.tenant_key = ?`, [tenantKey]);

    it('restores each plan on its card with its schedule and the transactions that paid it', async () => {
      const { owner } = await richHousehold(db.em());
      const target = await emptyHousehold(db.em());

      const { summary } = await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      expect(summary.counts).toEqual(expect.objectContaining({ 'credit-cards': 1, 'installment-plans': 1, installments: 3 }));
      const restored = await planRows(target.tenant.tenantKey);
      expect(restored).toEqual(await planRows(owner.tenant.tenantKey));
      expect(restored).toEqual([expect.objectContaining({ card: 'Current account', category: 'Home', description: 'Sofa', installment_count: 3, paid_by: expect.stringMatching(/#2$/u), unlinked_by_hand: expect.any(String) })]);
      const [card] = await db.em().getConnection().execute<Record<string, unknown>[]>(
        'select a.account_name, d.statement_close_day, d.payment_due_day, d.credit_limit::text as credit_limit, d.minimum_payment_percent::text as minimum from credit_card_detail d join account a using (account_key) where d.tenant_key = ?', [target.tenant.tenantKey]);
      expect(card).toEqual({ account_name: 'Current account', credit_limit: '1500.0000', minimum: '5.00', payment_due_day: 10, statement_close_day: 25 });
    });

    it('draws a schedule that is not whole again from the plan and the restored card cycle', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      parsed.rows.installments = parsed.rows.installments.slice(0, 1);
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), parsed);

      // The same schedule the app draws for the plan on that card.
      expect(requireRow(await planRows(target.tenant.tenantKey))['schedule']).toBe(requireRow(await planRows(owner.tenant.tenantKey))['schedule']);
    });

    it.each([
      { amounts: ['33.0000', '33.0000', '34.0000'], currency: 'JPY', total: '100.0000' },
      { amounts: ['33.3300', '33.3300', '33.3400'], currency: 'EUR', total: '100.0000' },
      { amounts: ['33.3330', '33.3330', '33.3340'], currency: 'KWD', total: '100.0000' },
      // Yen plans of an export made when every currency was split in hundredths.
      { amounts: ['33.0000', '33.0000', '34.5100'], currency: 'JPY', total: '100.5100' },
      { amounts: ['0.6600', '0.6600', '0.6800'], currency: 'JPY', total: '2.0000' },
    ])('draws a missing $currency schedule of $total in its currency, and restores one that is there as stored', async ({ amounts, currency, total }) => {
      const { owner } = await richHousehold(db.em());
      await currencyFor(db.em(), currency);
      const parsed = await parsedExportOf(scopeOf(owner));
      const [plan] = parsed.rows['installment-plans'];
      assert.ok(plan);
      requireRow(parsed.rows.accounts, (row) => row.id === plan.accountId).currency = currency;
      plan.totalAmount = total;
      const stored = ['33.3300', '33.3300', '33.8500'];
      const scheduleAmounts = async (tenantKey: number) => String(requireRow(await planRows(tenantKey))['schedule']).split(',').map((row) => /=([\d.]+)@/u.exec(row)?.[1]);

      const whole = await emptyHousehold(db.em());
      parsed.rows.installments.forEach((row, index) => { row.amount = requireRow(stored, index); });
      await restore(scopeOf(whole), parsed);
      await expect(scheduleAmounts(whole.tenant.tenantKey)).resolves.toEqual(stored);

      const missing = await emptyHousehold(db.em());
      parsed.rows.installments = [];
      await restore(scopeOf(missing), parsed);
      await expect(scheduleAmounts(missing.tenant.tenantKey)).resolves.toEqual(amounts);
    });
  });

  describe('the opening balance', () => {
    /**
     * An account linked when the bank said 1234.56, which it holds again now: 1200 before its oldest
     * row, then -42.10 and +76.66. A pending and an undated row are no part of its balance.
     */
    async function syncedAccount(options: { currency?: string; rows?: boolean } = {}) {
      const em = db.em();
      const owner = await seedHousehold(em);
      const currency = await currencyFor(em, options.currency ?? 'EUR');
      Object.assign(owner.account, { balance: 1234.56, currencyKey: currency, openingBalance: options.rows === false ? 900 : 1234.56, openingBalanceDate: new Date('2026-02-10T00:00:00Z') });
      if (options.rows !== false) {
        const booked = [[-42.1, 1157.9, '2026-02-01'], [76.66, 1234.56, '2026-02-03']] as const;
        for (const [amount, balance, day] of booked) {
          const row = await addTransaction(em, owner, { amount, currency, date: new Date(`${day}T00:00:00Z`), status: 'BOOKED' });
          Object.assign(row, { appuserCurrencyKey: owner.currency, balance, nordigenInternalTransactionId: `simplefin:${day}` });
          if (options.currency) row.appuserSettlementAmount = null;
        }
        await addTransaction(em, owner, { amount: -500, currency, date: new Date('2026-02-04T00:00:00Z'), status: 'PENDING' });
        const undated = await addTransaction(em, owner, { amount: -300, currency, date: new Date('2026-02-05T00:00:00Z'), status: 'BOOKED' });
        undated.transactionDate = null as unknown as undefined;
      }
      await em.flush();
      await linkToSimplefin(em, owner, owner.account.accountKey);
      return owner;
    }

    async function restored(tenantKey: number) {
      const connection = db.em().getConnection();
      const [account] = await connection.execute<{ balance: string; key: number; opening: string }[]>('select account_key as key, balance::text, opening_balance::text as opening from account where tenant_key = ?', [tenantKey]);
      const rows = await connection.execute<{ balance: null | string }[]>('select balance::text from "transaction" where tenant_key = ? and balance is not null order by transaction_date', [tenantKey]);
      assert.ok(account);
      return { ...account, rows: rows.map((row) => row.balance) };
    }

    /** `parsed` as a server at `formatVersion` (before 1.19) wrote it: a SimpleFIN account not said to be linked. */
    function asBefore119(parsed: ParsedExport, formatVersion: string): ParsedExport {
      for (const account of parsed.rows.accounts) account.bankLinked = false;
      return { ...parsed, manifest: { ...parsed.manifest, formatVersion } };
    }

    const reconnect = { code: 'bank_linked_accounts', count: 1, values: ['Current account'] };

    it.each([
      ['says it was linked', (parsed: ParsedExport) => parsed, [reconnect]],
      ['is older, with a row only a sync writes', (parsed: ParsedExport) => {
        requireRow(parsed.rows.transactions).bankMerchantName = 'Corner Shop';
        return asBefore119(parsed, '1.18');
      }, [reconnect]],
      // Nothing in it tells the account from a manual one with imported rows: no reconnect warning.
      ['is older, and cannot tell', (parsed: ParsedExport) => asBefore119(parsed, '1.16'), []],
    ])('keeps a formerly bank-linked account at its balance when it is recalculated, when the export %s', async (_label, version, warnings) => {
      const owner = await syncedAccount();
      const parsed = version(await parsedExportOf(scopeOf(owner)));
      const target = await emptyHousehold(db.em());

      const { summary } = await restore(scopeOf(target), parsed);
      const before = await restored(target.tenant.tenantKey);
      await recalculateAccount(db.em(), before.key);

      expect(before).toMatchObject({ balance: '1234.5600', opening: '1200.0000', rows: ['1157.9000', '1234.5600'] });
      expect(await restored(target.tenant.tenantKey)).toEqual(before);
      expect(summary.warnings).toEqual(warnings);
    });

    it.each(['1.18', EXPORT_FORMAT_VERSION])("keeps a manual account's own when it holds imported rows and its balance has drifted (%s)", async (formatVersion) => {
      const em = db.em();
      const owner = await seedHousehold(em);
      Object.assign(owner.account, { balance: 1234.56, openingBalance: 1000, openingBalanceDate: new Date('2026-01-01T09:15:02.345Z') });
      const row = await addTransaction(em, owner, { amount: -42.1, date: new Date('2026-02-01T00:00:00Z'), status: 'BOOKED' });
      row.nordigenInternalTransactionId = 'statement-line-1';
      await em.flush();
      const parsed = await parsedExportOf(scopeOf(owner));
      // Before 1.19 an imported row was said to be the bank's.
      if (formatVersion === '1.18') requireRow(parsed.rows.transactions).bankSynced = true;
      const target = await emptyHousehold(db.em());

      const { summary } = await restore(scopeOf(target), { ...parsed, manifest: { ...parsed.manifest, formatVersion } });

      expect((await restored(target.tenant.tenantKey)).opening).toBe('1000.0000');
      expect(summary.warnings).toEqual([]);
    });

    it('keeps when a person stated it, unless it was worked out here, and no later than the restore', async () => {
      const at = new Date('2026-03-01T10:20:30.456Z');
      const statedAt = async (account: Partial<Account>, linked: boolean, change: (parsed: ParsedExport) => void = () => undefined) => {
        const em = db.em();
        const owner = await seedHousehold(em);
        Object.assign(owner.account, { balance: 500, openingBalance: 500, openingBalanceStatedAt: at, ...account });
        await em.flush();
        if (linked) await linkToSimplefin(em, owner, owner.account.accountKey);
        const parsed = await parsedExportOf(scopeOf(owner));
        change(parsed);
        const target = await emptyHousehold(db.em());
        await restore(scopeOf(target), parsed);
        return (await db.em().findOneOrFail(Account, { tenantKey: { tenantKey: target.tenant.tenantKey } }, { filters: false })).openingBalanceStatedAt ?? null;
      };

      expect(await statedAt({}, false)).toEqual(at);
      expect(await statedAt({}, true)).toBeNull();
      expect(await statedAt({ openingBalanceStatedAt: undefined }, false)).toBeNull();
      const claimed = await statedAt({}, false, (parsed) => { requireRow(parsed.rows.accounts).openingBalanceStatedAt = '2999-01-01T00:00:00.000Z'; });
      assert.ok(claimed);
      expect(claimed.getTime()).toBeLessThanOrEqual(Date.now());
    });

    it('keeps the balance of one with no transactions', async () => {
      const owner = await syncedAccount({ rows: false });
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));
      const before = await restored(target.tenant.tenantKey);
      await recalculateAccount(db.em(), before.key);

      expect(await restored(target.tenant.tenantKey)).toMatchObject({ balance: '1234.5600', opening: '1234.5600' });
    });

    it('keeps the row balances of one in another currency when the exchange-rate job converts it', async () => {
      const owner = await syncedAccount({ currency: 'USD' });
      const em = db.em();
      em.create(ExchangeRate, { date: new Date('2026-01-01T00:00:00Z'), fromCurrency: await currencyFor(em, 'USD'), rate: 0.9, toCurrency: await currencyFor(em, 'EUR') }, { partial: true });
      await em.flush();
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));
      const { accountsRebuilt } = await reconvertFx(db.em());

      expect(accountsRebuilt).toBeGreaterThan(0);
      expect(await restored(target.tenant.tenantKey)).toMatchObject({ balance: '1234.5600', rows: ['1157.9000', '1234.5600'] });
    });
  });

  it('opens an account so a purchase in another currency counts what it cost, or nothing while not converted', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const usd = await currencyFor(em, 'USD');
    // The bank said 961.75, after 42.50 USD that cost 38.25 EUR and 10 USD it gave no rate for.
    Object.assign(owner.account, { balance: 961.75, openingBalance: 961.75, openingBalanceDate: new Date('2026-02-10T00:00:00Z') });
    for (const [amount, converted, day] of [[-42.5, -38.25, '2026-02-01'], [-10, null, '2026-02-02']] as const) {
      const row = await addTransaction(em, owner, { amount, currency: usd, date: new Date(`${day}T00:00:00Z`), status: 'BOOKED' });
      Object.assign(row, { appuserCurrencyKey: owner.currency, appuserSettlementAmount: converted, balance: 961.75, fxStatus: converted === null ? FxStatus.MISSING : FxStatus.EXACT, nordigenInternalTransactionId: `simplefin:${day}` });
    }
    await em.flush();
    await linkToSimplefin(em, owner, owner.account.accountKey);
    const target = await emptyHousehold(db.em());

    await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

    const account = await db.em().findOneOrFail(Account, { tenantKey: { tenantKey: target.tenant.tenantKey } }, { filters: false });
    expect([account.balance, account.openingBalance]).toEqual([961.75, 1000]);
    for (let run = 0; run < 2; run += 1) await recalculateAccount(db.em(), account.accountKey);
    const after = await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
    expect([after.balance, after.openingBalance]).toEqual([961.75, 1000]);
  });

  it('restores a rate and a price to the last decimal the server stored', async () => {
    const { asset, owner } = await richHousehold(db.em());
    const em = db.em();
    const [usd, eur] = [await currencyFor(em, 'USD'), await currencyFor(em, 'EUR')];
    const values = [1 / 0.9166, 1 / 8_100_001.7, Number.MIN_VALUE];
    values.forEach((value, index) => {
      const date = new Date(Date.UTC(2026, 4, index + 1));
      em.create(ExchangeRateOverride, { date, fromCurrency: usd, rate: value, tenantKey: owner.tenant, toCurrency: eur }, { partial: true });
      em.create(FinancialAssetPriceOverride, { currencyKey: usd, date, financialAssetKey: asset, price: index === 0 ? 100 / 3 : value, tenantKey: owner.tenant }, { partial: true });
    });
    await em.flush();
    const target = await emptyHousehold(db.em());

    await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

    const stored = async (tenantKey: number) => db.em().getConnection().execute<{ value: string }[]>(
      `select date, rate::text as value from exchange_rate_override where tenant_key = ? union all
       select date, price::text from financial_asset_price_override where tenant_key = ? order by date, value`, [tenantKey, tenantKey]);
    const source = await stored(owner.tenant.tenantKey);
    expect(source.map((row) => row.value)).toContain('33.333333333333336');
    expect(await stored(target.tenant.tenantKey)).toEqual(source);
  });

  describe('exchange-rate and price overrides', () => {
    it('restores the household\'s rates as added by the restoring member, audited, and names the pairs to convert again', async () => {
      const { owner } = await richHousehold(db.em());
      const target = await emptyHousehold(db.em());

      const outcome = await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      expect(outcome.fxOverridePairs).toEqual([{ fromCurrency: 'USD', toCurrency: 'EUR' }]);
      const connection = db.em().getConnection();
      const rates = await connection.execute<Record<string, unknown>[]>(
        `select f.code as from_code, t.code as to_code, to_char(o.date at time zone 'UTC', 'YYYY-MM-DD') as date, o.rate::text as rate, o.created_by_appuser_key as member,
           (select count(*)::int from exchange_rate_override_audit_log l where l.exchange_rate_override_key = o.exchange_rate_override_key and l.tenant_key = o.tenant_key and l.action = 'created' and l.actor_appuser_key = o.created_by_appuser_key) as audits
         from exchange_rate_override o join currency f on f.currency_key = o.from_currency_key join currency t on t.currency_key = o.to_currency_key where o.tenant_key = ?`, [target.tenant.tenantKey]);
      expect(rates).toEqual([{ audits: 1, date: '2026-02-06', from_code: 'USD', member: target.appuser.appuserKey, rate: '0.9166', to_code: 'EUR' }]);
    });

    it('keeps a rate the household already set for the same day', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      const target = await emptyHousehold(db.em());
      await db.em().getConnection().execute(
        `insert into exchange_rate_override (created_at, updated_at, date, from_currency_key, to_currency_key, rate, tenant_key)
         select now(), now(), '2026-02-06T00:00:00Z', f.currency_key, t.currency_key, 0.5, ? from currency f, currency t where f.code = 'USD' and t.code = 'EUR'`, [target.tenant.tenantKey]);

      const { summary } = await restore(scopeOf(target), parsed);

      expect(summary.counts['exchange-rate-overrides']).toBe(0);
      const rates = await db.em().getConnection().execute<{ rate: string }[]>('select rate::text from exchange_rate_override where tenant_key = ?', [target.tenant.tenantKey]);
      expect(rates).toEqual([{ rate: '0.5' }]);
    });

    it('puts each price on the catalogue\'s asset in its currency, and leaves out and lists one it cannot', async () => {
      const { asset, owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      const price = requireRow(parsed.rows['price-overrides']);
      // The same asset priced in another currency, and an asset nobody knows.
      parsed.rows['price-overrides'].push({ ...price, currency: 'EUR', date: '2026-03-30' }, { ...price, asset: { ...price.asset, isin: null, symbol: 'GONE' } });
      const target = await emptyHousehold(db.em());

      const { summary } = await restore(scopeOf(target), parsed, { deps: { resolveAsset: () => Promise.resolve(null) } });

      expect(summary.counts['price-overrides']).toBe(1);
      expect(summary.warnings).toContainEqual({ code: 'price_overrides_skipped', count: 2, values: ['AAPL', 'GONE'] });
      // Only traded assets are reported as left out with their trades.
      expect(summary.warnings.map((warning) => warning.code)).not.toContain('assets_left_out');
      const prices = await db.em().getConnection().execute<Record<string, unknown>[]>(
        `select o.financial_asset_key as asset, c.code as currency, to_char(o.date at time zone 'UTC', 'YYYY-MM-DD') as date, o.price::text as price, o.note
         from financial_asset_price_override o join currency c on c.currency_key = o.currency_key where o.tenant_key = ?`, [target.tenant.tenantKey]);
      expect(prices).toEqual([{ asset: asset.financialAssetKey, currency: 'USD', date: '2026-03-31', note: 'broker quote', price: '158.4' }]);
    });
  });

  describe('older exports', () => {
    /** What the reader makes of `parsed` once the 1.8 files and fields are taken out, as in a 1.7 export. */
    function asVersion17(parsed: ParsedExport): ParsedExport {
      const newFiles: DataFileName[] = ['credit-cards', 'exchange-rate-overrides', 'installment-plans', 'installments', 'price-overrides'];
      const newFields: Partial<Record<DataFileName, string[]>> = {
        accounts: ['position'], 'budget-categories': ['adjustment', 'rolloverEnabled'], budgets: ['rolloverCarriesOverspend'], loans: ['amortizationMethod', 'firstPaymentDate'], portfolios: ['costBasisMethod'],
        transactions: ['bankDate', 'installmentNumber', 'installmentPlanId', 'installmentUnlinkedPlanId', 'statementDateOverride', 'transferExchangeRate'],
      };
      const rows: Record<DataFileName, Record<string, unknown>[]> = { ...parsed.rows };
      for (const name of newFiles) rows[name] = [];
      for (const [name, fields] of Object.entries(newFields) as [DataFileName, string[]][]) {
        rows[name] = rows[name].map((row) => DATA_FILES[name].parse(Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key)))));
      }
      rows.preferences = rows.preferences.map((row) => {
        const { bankSyncAlerts: _bank, creditCardDueReminders: _card, importReminders: _import, ...emailNotifications } = row['emailNotifications'] as Record<string, unknown>;
        return DATA_FILES.preferences.parse({ ...row, emailNotifications });
      });
      return { ...parsed, manifest: { ...parsed.manifest, formatVersion: '1.7' }, rows: rows as ParsedExport['rows'] };
    }

    it('restores a split account wholly the restoring member\'s, and an older export with no shares', async () => {
      const { dollars, owner } = await richHousehold(db.em());
      const partner = await addPartner(db.em(), owner);
      await addOwnership(db.em(), owner, dollars, [[owner.appuser, 6000], [partner, 4000]]);
      const target = await emptyHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));

      await restore(scopeOf(target), parsed);

      const ownership = await db.em().getConnection().execute<Record<string, unknown>[]>(
        `select a.account_name as name, o.appuser_key as member, o.basis_points as share from account_ownership o join account a using (account_key) where o.tenant_key = ?`,
        [target.tenant.tenantKey]);
      expect(ownership).toEqual([{ member: target.appuser.appuserKey, name: 'Dollar account', share: 10_000 }]);

      const older = await emptyHousehold(db.em());
      const rows = { ...parsed.rows, accounts: parsed.rows.accounts.map(({ ownership: _ownership, ...row }) => row) };
      await restore(scopeOf(older), { ...parsed, manifest: { ...parsed.manifest, formatVersion: '1.10' }, rows });
      const [count] = await db.em().getConnection().execute<Record<string, unknown>[]>(`select count(*)::int as n from account_ownership where tenant_key = ?`, [older.tenant.tenantKey]);
      expect(count).toEqual({ n: 0 });
    });

    it('refuses an export whose shares of an account do not add up to the whole', () => {
      const account = { accountNumber: null, balance: '1', bankLinked: false, closed: false, createdAt: null, currency: 'EUR', holderName: null, id: 1, institution: null, isPrivate: false, name: 'A', openingBalance: null, openingBalanceDate: null, ownerMemberId: 1, type: null };

      expect(DATA_FILES.accounts.safeParse({ ...account, ownership: [{ basisPoints: 6000, memberId: 1 }, { basisPoints: 3000, memberId: 2 }] }).success).toBe(false);
      expect(DATA_FILES.accounts.safeParse({ ...account, ownership: [{ basisPoints: 6000, memberId: 1 }, { basisPoints: 4000, memberId: null }] }).success).toBe(true);
    });

    it('restores a 1.9 export with no joint account and every transaction following its account', async () => {
      const { owner } = await richHousehold(db.em());
      const target = await emptyHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      const without = (rows: Record<string, unknown>[], fields: string[]) => rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key))));
      const rows = { ...parsed.rows, accounts: without(parsed.rows.accounts, ['isJoint']), transactions: without(parsed.rows.transactions, ['attributedMemberId', 'attributedToShared']) } as ParsedExport['rows'];

      await restore(scopeOf(target), { ...parsed, manifest: { ...parsed.manifest, formatVersion: '1.9' }, rows });

      const [counts] = await db.em().getConnection().execute<Record<string, unknown>[]>(
        `select (select count(*)::int from account where tenant_key = ? and is_joint) as joint,
           (select count(*)::int from "transaction" where tenant_key = ? and (attributed_appuser_key is not null or attributed_to_shared)) as attributed`,
        [target.tenant.tenantKey, target.tenant.tenantKey]);
      expect(counts).toEqual({ attributed: 0, joint: 0 });
    });

    it('restores a budget month\'s adjustment, and none from a 1.34 export or for a month without rollover', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      const lines = parsed.rows['budget-categories'];
      const adjustments = async (rows: Record<string, unknown>[]) => {
        const target = await emptyHousehold(db.em());
        const read = rows.map((row) => DATA_FILES['budget-categories'].parse(row));
        await restore(scopeOf(target), { ...parsed, rows: { ...parsed.rows, 'budget-categories': read } });
        const stored = await db.em().getConnection().execute<{ adjustment: null | string }[]>(
          `select btc.adjustment::float8 as adjustment from budget_template_category btc join budget b using (budget_key) where b.tenant_key = ?`, [target.tenant.tenantKey]);
        return stored.map((row) => row.adjustment);
      };

      expect(await adjustments(lines)).toEqual([-12.5]);
      expect(await adjustments(lines.map(({ adjustment: _adjustment, ...line }) => line))).toEqual([null]);
      expect(await adjustments(lines.map((line) => ({ ...line, rolloverEnabled: false })))).toEqual([null]);
    });

    it('restores a 1.7 export, giving every 1.8 field what the app gives a new row', async () => {
      const { owner } = await richHousehold(db.em());
      const target = await emptyHousehold(db.em());

      const { summary } = await restore(scopeOf(target), asVersion17(await parsedExportOf(scopeOf(owner))));

      expect(summary.counts).toEqual(expect.objectContaining({ accounts: 3, 'credit-cards': 0, 'installment-plans': 0, transactions: 6 }));
      const connection = db.em().getConnection();
      const [settings] = await connection.execute<Record<string, unknown>[]>(
        `select (select rollover_carries_overspend from budget where tenant_key = ?) as carries,
           (select bool_or(rollover_enabled) from budget_template_category btc join budget b using (budget_key) where b.tenant_key = ?) as rollover,
           (select count(btc.adjustment)::int from budget_template_category btc join budget b using (budget_key) where b.tenant_key = ?) as adjusted,
           (select amortization_method from loan where tenant_key = ?) as amortization, (select cost_basis_method from portfolio where tenant_key = ?) as cost_basis,
           (select count(*)::int from "transaction" where tenant_key = ? and (installment_plan_key is not null or installment_unlinked_plan_key is not null or statement_date_override is not null)) as linked,
           (select credit_card_due_reminders_enabled from email_notification_preference where appuser_key = ?) as reminders`,
        [target.tenant.tenantKey, target.tenant.tenantKey, target.tenant.tenantKey, target.tenant.tenantKey, target.tenant.tenantKey, target.tenant.tenantKey, target.appuser.appuserKey]);
      expect(settings).toEqual({ adjusted: 0, amortization: 'FRENCH', carries: true, cost_basis: 'FIFO', linked: 0, reminders: true, rollover: false });
    });
  });

  describe('dry run', () => {
    it('reports what a restore would write, and writes nothing', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      const target = await emptyHousehold(db.em());
      const before = await allRowCounts(db.em());

      const { summary } = await restore(scopeOf(target), parsed, { dryRun: true });

      expect(await allRowCounts(db.em())).toEqual(before);
      expect(summary.counts).toEqual(expect.objectContaining({ accounts: 3, loans: 1, 'portfolio-transactions': 2, rules: 2, transactions: 6 }));
      const real = await restore(scopeOf(target), parsed);
      expect(real.summary.counts).toEqual(summary.counts);
    });
  });

  describe('mapping', () => {
    it('brings formerly bank-linked accounts back as manual accounts, listed for reconnecting', async () => {
      const em = db.em();
      const owner = await seedHousehold(em);
      await addTransaction(em, owner, { amount: -5, date: new Date('2026-02-01T00:00:00Z'), enableBankingTransactionId: 'EB-1', status: 'BOOKED' });
      await linkToBank(em, owner, owner.account.accountKey);
      const target = await emptyHousehold(db.em());

      const { summary } = await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      expect(summary.warnings).toContainEqual({ code: 'bank_linked_accounts', count: 1, values: ['Current account'] });
      const [account] = await db.em().getConnection().execute<{ eb: null | number; nordigen: null | number }[]>('select enable_banking_connection_key as eb, nordigen_requisition_key as nordigen from account where tenant_key = ?', [target.tenant.tenantKey]);
      expect(account).toEqual({ eb: null, nordigen: null });
      const [transaction] = await db.em().getConnection().execute<{ id: null | string }[]>('select enable_banking_transaction_id as id from "transaction" where tenant_key = ?', [target.tenant.tenantKey]);
      assert.ok(transaction);
      expect(transaction.id).toBeNull();
    });

    it("folds the other member's rows into the restoring member, keeping their own categories", async () => {
      const em = db.em();
      const owner = await seedHousehold(em);
      const partner = await addPartner(em, owner);
      const mine = em.create(Category, { bgColor: '#000', name: 'Mine', tenantKey: owner.tenant, textColor: '#fff' }, { partial: true });
      const theirs = em.create(Category, { bgColor: '#000', name: 'Theirs', tenantKey: owner.tenant, textColor: '#fff' }, { partial: true });
      await em.flush();
      const both = await addTransaction(em, owner, { amount: -5, category: mine, date: new Date('2026-02-01T00:00:00Z'), status: 'BOOKED' });
      em.create(AppuserTransactionCategory, { appuserKey: partner, categoryKey: theirs, source: Source.USER, transactionKey: both }, { partial: true });
      await addTransaction(em, owner, { amount: -7, appuser: partner, category: theirs, date: new Date('2026-02-02T00:00:00Z'), status: 'BOOKED' });
      await em.flush();
      const target = await emptyHousehold(db.em());

      const { summary } = await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      expect(summary.warnings).toContainEqual(expect.objectContaining({ code: 'members_merged', count: 1 }));
      const rows = await db.em().getConnection().execute<{ appuser_key: number; category: string; description: string }[]>(
        `select atc.appuser_key, c.name as category, t.description from appuser_transaction_category atc
         join "transaction" t using (transaction_key) join category c using (category_key) where t.tenant_key = ? order by t.transaction_date`, [target.tenant.tenantKey]);
      expect(rows.map(({ appuser_key, category }) => ({ appuser_key, category }))).toEqual([
        { appuser_key: target.appuser.appuserKey, category: 'Mine' },
        { appuser_key: target.appuser.appuserKey, category: 'Theirs' },
      ]);
    });

    it('keeps who set a category, though the reason itself stays behind', async () => {
      const em = db.em();
      const owner = await seedHousehold(em);
      const category = em.create(Category, { bgColor: '#000', name: 'Pay', tenantKey: owner.tenant, textColor: '#fff' }, { partial: true });
      await em.flush();
      // A person's choice moves a guess's row to another category, so the source can still name the guesser.
      const cases = [
        { reason: 'user_edit', restored: 'user', source: Source.DETERMINISTIC },
        { reason: 'user_mapping', restored: 'user', source: Source.DETERMINISTIC },
        { reason: 'rule:7', restored: 'rule', source: Source.RULE },
        { reason: 'user_edit', restored: 'user', source: Source.OPENAI },
        { reason: 'stats_top_count', restored: 'deterministic', source: Source.DETERMINISTIC },
        { reason: 'ai_suggested', restored: 'openai', source: Source.OPENAI },
        { reason: null, restored: 'user', source: Source.USER },
        { reason: null, restored: 'deterministic', source: Source.DETERMINISTIC },
      ];
      for (const [index, { reason, source }] of cases.entries()) {
        const row = await addTransaction(em, owner, { amount: 5, date: new Date(Date.UTC(2026, 1, index + 1)), status: 'BOOKED' });
        row.categorizationReason = reason ?? undefined;
        em.create(AppuserTransactionCategory, { appuserKey: owner.appuser, categoryKey: category, source, transactionKey: row }, { partial: true });
      }
      await em.flush();
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      const rows = await db.em().getConnection().execute<{ reason: null | string; source: string }[]>(
        `select atc.source, t.categorization_reason as reason from appuser_transaction_category atc
         join "transaction" t using (transaction_key) where t.tenant_key = ? order by t.transaction_date`, [target.tenant.tenantKey]);
      expect(rows).toEqual(cases.map(({ restored }) => ({ reason: null, source: restored })));
    });

    it('applies the exported preferences to the restoring member', async () => {
      const { owner } = await richHousehold(db.em());
      const target = await emptyHousehold(db.em(), { currency: 'USD' });

      const { summary } = await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      expect(summary.warnings).toContainEqual({ code: 'currency_changed', count: 1, values: ['EUR'] });
      const appuser = await db.em().findOneOrFail(Appuser, { appuserKey: target.appuser.appuserKey }, { filters: false, populate: ['currencyKey'] });
      expect(appuser.currencyKey.code).toBe('EUR');
      const [preference] = await db.em().getConnection().execute<{ budget_alerts_enabled: boolean; weekly_insights_enabled: boolean }[]>('select budget_alerts_enabled, weekly_insights_enabled from email_notification_preference where appuser_key = ?', [target.appuser.appuserKey]);
      expect(preference).toEqual({ budget_alerts_enabled: false, weekly_insights_enabled: false });
    });

    it('forgets the last day of use only when it turns tips to get started off', async () => {
      const { owner } = await richHousehold(db.em());
      const dayAfterRestoring = async (growthEmails: boolean) => {
        const target = await emptyHousehold(db.em());
        await db.em().getConnection().execute('update appuser set last_used_on = ? where appuser_key = ?', ['2026-12-20', target.appuser.appuserKey]);
        const parsed = await parsedExportOf(scopeOf(owner));
        for (const row of parsed.rows.preferences) row.emailNotifications.growthEmails = growthEmails;
        await restore(scopeOf(target), parsed);
        const [row] = await db.em().getConnection().execute<{ day: null | string }[]>('select last_used_on::text as day from appuser where appuser_key = ?', [target.appuser.appuserKey]);
        return row?.day;
      };

      expect(await dayAfterRestoring(true)).toBe('2026-12-20');
      expect(await dayAfterRestoring(false)).toBeNull();
    });

    describe('app preferences', () => {
      const restorerOwn = { aiHidden: false, dashboardLayout: [{ hidden: true, id: 'budgets' }], onboardingGoals: ['save_more'], previewFeatures: false };
      const preferencesOf = async (appuserKey: number) => (await db.em().fork().findOneOrFail(Appuser, { appuserKey }, { filters: false })).preferences;

      /** An empty household whose restoring member already has a document, with a second member who has their own. */
      async function targetWithMembers() {
        const em = db.em();
        const target = await emptyHousehold(em);
        target.appuser.preferences = restorerOwn;
        const housemate = em.create(Appuser, {
          currencyKey: target.appuser.currencyKey, emailAddress: `housemate-${randomUUID()}@example.test`, externalUserId: randomUUID(), firstName: 'Housemate',
          preferences: { aiHidden: true, dashboardLayout: [{ hidden: true, id: 'portfolio' }], onboardingGoals: ['invest'], previewFeatures: true },
        }, { partial: true });
        em.create(AppuserTenant, { appuserKey: housemate, recordActive: true, tenantKey: target.tenant }, { partial: true });
        await em.flush();
        return { housemate, housemateOwn: { ...housemate.preferences }, target };
      }

      it('restores personal review history with new references and no previous account scope', async () => {
        const em = db.em();
        const { owner } = await richHousehold(em);
        const member = await em.findOneOrFail(AppuserTenant, { appuserKey: owner.appuser, tenantKey: owner.tenant });
        member.homeProgress = { revision: 1, seen: { at: '2025-12-28T12:00:00.000Z', from: '2025-12-01', to: '2025-12-28' } };
        const finishedAt = new Date('2026-01-05T12:00:00Z');
        const weekStart = '2025-12-29';
        const ref = 'a'.repeat(64);
        em.create(WeeklySpendingReview, { finishedAt, membership: member, ref, revision: 1, scope: 'b'.repeat(64), weekStart });
        await em.flush();

        const parsed = await parsedExportOf(scopeOf(owner));
        expect(parsed.rows.preferences[0]?.weeklyReviews).toEqual([{ finishedAt: finishedAt.toISOString(), reopenedAt: null, skippedAt: null, weekStart }]);
        const { target } = await targetWithMembers();
        await restore(scopeOf(target), parsed);

        const rows = await em.fork().find(WeeklySpendingReview, { membership: { tenantKey: target.tenant } }, { populate: ['membership'] });
        expect(rows).toHaveLength(1);
        expect(rows[0]?.membership.appuserKey.appuserKey).toBe(target.appuser.appuserKey);
        expect(rows[0]?.membership.homeProgress).toEqual(member.homeProgress);
        expect(rows[0]).toMatchObject({ finishedAt, scope: null, weekStart });
        expect(rows[0]?.ref).toMatch(/^[a-f0-9]{64}$/);
        expect(rows[0]?.ref).not.toBe(ref);
      });

      it("restores the exporter's home layout, goals and switches onto the restoring member alone", async () => {
        const { owner } = await richHousehold(db.em());
        const { housemate, housemateOwn, target } = await targetWithMembers();

        await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

        expect(await preferencesOf(target.appuser.appuserKey)).toEqual(RICH_APP_PREFERENCES);
        expect(await preferencesOf(housemate.appuserKey)).toEqual(housemateOwn);
      });

      it("never applies another member's document, whatever an edited export holds", async () => {
        const { owner } = await richHousehold(db.em());
        const partner = await addPartner(db.em(), owner);
        const parsed = await parsedExportOf(scopeOf(owner));
        const partnerId = requireRow(parsed.rows.members, (member) => !member.isExporter && member.firstName === partner.firstName).id;
        const exporterRow = requireRow(parsed.rows.preferences);
        const theirs = { aiHidden: true, dashboardLayout: [{ hidden: true, id: 'theirs' }], onboardingGoals: ['theirs'], previewFeatures: true };
        // Another member's row, first in the file: the exporter's own document is the one restored.
        parsed.rows.preferences = [{ ...exporterRow, appPreferences: theirs, memberId: partnerId }, exporterRow];
        const { housemate, housemateOwn, target } = await targetWithMembers();

        await restore(scopeOf(target), parsed);

        expect(await preferencesOf(target.appuser.appuserKey)).toEqual(RICH_APP_PREFERENCES);
        expect(await preferencesOf(housemate.appuserKey)).toEqual(housemateOwn);

        // With only the other member's row left, nobody's document changes.
        parsed.rows.preferences = [{ ...exporterRow, appPreferences: theirs, memberId: partnerId }];
        const again = await targetWithMembers();
        await restore(scopeOf(again.target), parsed);
        expect(await preferencesOf(again.target.appuser.appuserKey)).toEqual(restorerOwn);
        expect(await preferencesOf(again.housemate.appuserKey)).toEqual(again.housemateOwn);
      });

      it("keeps the restoring member's own document for an export without one", async () => {
        const { owner } = await richHousehold(db.em());
        const parsed = await parsedExportOf(scopeOf(owner));
        parsed.manifest.formatVersion = '1.17';
        for (const row of parsed.rows.preferences) delete row.appPreferences;
        const { target } = await targetWithMembers();

        await restore(scopeOf(target), parsed);

        expect(await preferencesOf(target.appuser.appuserKey)).toEqual(restorerOwn);
      });

      it('writes nothing to the document on a dry run', async () => {
        const { owner } = await richHousehold(db.em());
        const { target } = await targetWithMembers();

        await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)), { dryRun: true });

        expect(await preferencesOf(target.appuser.appuserKey)).toEqual(restorerOwn);
      });
    });

    it("applies none of another member's preferences when the exporter's own row is missing", async () => {
      const { owner } = await richHousehold(db.em());
      const partner = await addPartner(db.em(), owner);
      const parsed = await parsedExportOf(scopeOf(owner));
      const partnerId = requireRow(parsed.rows.members, (member) => !member.isExporter && member.firstName === partner.firstName).id;
      const exporterRow = requireRow(parsed.rows.preferences, (row) => row.memberId === parsed.manifest.exportedBy.memberId);
      // Only the other member's row is left, in a currency this server does not have: it is never read.
      parsed.rows.preferences = [{ ...exporterRow, currency: 'XQQ', language: 'ES', memberId: partnerId }];
      const target = await emptyHousehold(db.em(), { currency: 'USD' });

      const { summary } = await restore(scopeOf(target), parsed);

      expect(summary.warnings).not.toContainEqual(expect.objectContaining({ code: 'currency_changed' }));
      expect(summary.counts.preferences).toBeUndefined();
      const appuser = await db.em().fork().findOneOrFail(Appuser, { appuserKey: target.appuser.appuserKey }, { filters: false, populate: ['currencyKey'] });
      expect({ currency: appuser.currencyKey.code, language: appuser.language }).toEqual({ currency: 'USD', language: target.appuser.language });
      const preferences = await db.em().getConnection().execute('select 1 from email_notification_preference where appuser_key = ?', [target.appuser.appuserKey]);
      expect(preferences).toEqual([]);
    });

    describe('account language', () => {
      async function restoredLanguage(language: (parsed: ParsedExport) => void, owner?: { language: SupportedLanguages }) {
        const em = db.em();
        const source = await seedHousehold(em);
        if (owner) {
          em.assign(source.appuser, owner);
          await em.flush();
        }
        const parsed = await parsedExportOf(scopeOf(source));
        language(parsed);
        const target = await emptyHousehold(db.em());
        await restore(scopeOf(target), parsed);
        return (await db.em().findOneOrFail(Appuser, { appuserKey: target.appuser.appuserKey }, { filters: false })).language;
      }

      it('carries a Spanish account language across', async () => {
        expect(await restoredLanguage(() => undefined, { language: SupportedLanguages.ES })).toBe(SupportedLanguages.ES);
      });

      // Exports from before Spanish name EN or PT, in either case; the export shape is the same.
      it.each([['PT', SupportedLanguages.PT], ['pt', SupportedLanguages.PT], ['EN', SupportedLanguages.EN]])('restores the %s an older export names', async (exported, restored) => {
        const language = await restoredLanguage((parsed) => {
          parsed.manifest.formatVersion = '1.0';
          for (const row of parsed.rows.preferences) row.language = exported;
        });
        expect(language).toBe(restored);
      });

      it('keeps the member\'s own language for one this server does not have', async () => {
        const language = await restoredLanguage((parsed) => {
          for (const row of parsed.rows.preferences) row.language = 'NL';
        });
        expect(language).toBe(SupportedLanguages.EN);
      });
    });

    it('refuses an export in a currency this server does not have, before writing', async () => {
      const em = db.em();
      const owner = await seedHousehold(em);
      await addAccount(em, owner, { name: 'Unknown money' });
      const parsed = await parsedExportOf(scopeOf(owner));
      requireRow(parsed.rows.accounts, 1).currency = 'XQQ';
      const target = await emptyHousehold(db.em());
      const before = await allRowCounts(db.em());

      await expect(restore(scopeOf(target), parsed)).rejects.toMatchObject({ code: 'unknown_currency', detail: { values: ['XQQ'] } });
      expect(await allRowCounts(db.em())).toEqual(before);
    });

    it('finds assets by ISIN, asks the catalogue for missing ones, and leaves out trades of an asset nobody knows', async () => {
      const { asset, owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      // The same asset under a symbol this server does not use: found by its ISIN.
      requireRow(parsed.rows['portfolio-transactions']).asset.symbol = 'AAPL.US';
      // An asset nobody has: the catalogue is asked, says no, and its trade is left out.
      requireRow(parsed.rows['portfolio-transactions'], 1).asset = { currency: 'USD', exchange: null, isin: null, name: 'Delisted Co', symbol: 'GONE', type: 'Stock' };
      const asked: string[] = [];
      const target = await emptyHousehold(db.em());

      const { summary } = await restore(scopeOf(target), parsed, { deps: { resolveAsset: (missing) => { asked.push(missing.symbol); return Promise.resolve(null); } } });

      expect(asked).toEqual(['GONE']);
      expect(summary.warnings).toContainEqual({ code: 'assets_left_out', count: 1, values: ['GONE'] });
      expect(summary.counts['portfolio-transactions']).toBe(1);
      const rows = await db.em().getConnection().execute<{ financial_asset_key: number; symbol: string }[]>(
        'select fa.financial_asset_key, fa.symbol from financial_transaction ft join financial_asset fa using (financial_asset_key) where ft.tenant_key = ? order by ft.transaction_date', [target.tenant.tenantKey]);
      expect(rows).toEqual([{ financial_asset_key: asset.financialAssetKey, symbol: 'AAPL' }]);
    });

    it('keeps each holding on its own listing when another has the same ISIN', async () => {
      const { asset, owner } = await richHousehold(db.em());
      const em = db.em();
      const eur = await em.findOneOrFail(Currency, { code: 'EUR' });
      const second = em.create(FinancialAsset, { currencyKey: eur, financialAssetTypeKey: asset.financialAssetTypeKey, isin: asset.isin, name: 'Second listing', symbol: 'APC.XETRA' }, { partial: true });
      await em.flush();
      const connection = em.getConnection();
      await connection.execute("update financial_transaction set financial_asset_key = ? where tenant_key = ? and quantity = 1", [second.financialAssetKey, owner.tenant.tenantKey]);
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      const listings = (tenantKey: number) => connection.execute<{ symbol: string }[]>(
        'select fa.symbol, ft.quantity::text from financial_transaction ft join financial_asset fa using (financial_asset_key) where ft.tenant_key = ? order by ft.transaction_date, ft.quantity', [tenantKey]);
      const source = await listings(owner.tenant.tenantKey);
      expect(new Set(source.map((row) => row.symbol))).toEqual(new Set(['AAPL', 'APC.XETRA']));
      expect(await listings(target.tenant.tenantKey)).toEqual(source);
    });

    describe("a symbol this server has for another security, by its ISIN", () => {
      /** The export's AAPL trades, on a server where AAPL has another ISIN. */
      async function reused() {
        const { asset, owner } = await richHousehold(db.em());
        const parsed = await parsedExportOf(scopeOf(owner));
        const em = db.em();
        const catalogued = await em.findOneOrFail(FinancialAsset, { financialAssetKey: asset.financialAssetKey });
        catalogued.isin = 'US0000000002';
        await em.flush();
        return { asset: catalogued, parsed, target: await emptyHousehold(db.em()) };
      }
      const traded = (tenantKey: number) => db.em().getConnection().execute<{ symbol: string }[]>(
        'select distinct fa.symbol from financial_transaction ft join financial_asset fa using (financial_asset_key) where ft.tenant_key = ?', [tenantKey]);

      it('goes to the security with the ISIN', async () => {
        const { asset, parsed, target } = await reused();
        const em = db.em();
        em.create(FinancialAsset, { currencyKey: asset.currencyKey, financialAssetTypeKey: asset.financialAssetTypeKey, isin: 'US0378331005', name: 'Renamed', symbol: 'RENAMED' }, { partial: true });
        await em.flush();

        await restore(scopeOf(target), parsed);

        expect(await traded(target.tenant.tenantKey)).toEqual([{ symbol: 'RENAMED' }]);
      });

      it('is left out and listed when no security here has the ISIN, the market-data lookup included', async () => {
        const { parsed, target } = await reused();
        DI.em = db.orm.em.fork();

        const { summary } = await restore(scopeOf(target), parsed, { deps: { resolveAsset: resolveCatalogueAsset } });

        expect(await traded(target.tenant.tenantKey)).toEqual([]);
        expect(summary.warnings).toContainEqual({ code: 'assets_left_out', count: 1, values: ['AAPL'] });
      });
    });

    it('leaves out and lists a rule whose every account was deleted, rather than widening it', async () => {
      const em = db.em();
      const { dollars, owner } = await richHousehold(em);
      const rule = await em.findOneOrFail(Rule, { name: 'Groceries rule', tenantKey: owner.tenant });
      rule.conditions = [{ field: 'account', operator: 'in', values: [dollars.accountKey] }, { field: 'merchant', operator: 'contains', value: 'corner' }];
      dollars.deletedAt = new Date();
      await em.flush();
      const target = await emptyHousehold(db.em());

      const { summary } = await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      expect(summary.warnings).toContainEqual({ code: 'rules_skipped', count: 1, values: ['Groceries rule'] });
      expect((await db.em().find(Rule, { tenantKey: target.tenant })).map((row) => row.name)).toEqual(['Merchant rule']);
    });

    it('never adds to the shared asset catalogue from the file, so no other household sees anything new', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      // A made-up asset, described by the file (as anyone uploading a crafted export could).
      requireRow(parsed.rows['portfolio-transactions'], 1).asset = { currency: 'USD', exchange: null, isin: 'US0000000001', name: 'Planted Inc', symbol: 'PLANTED', type: 'Stock' };
      const target = await emptyHousehold(db.em());
      const bystander = await emptyHousehold(db.em());
      const catalogue = () => db.em().getConnection().execute<{ financial_asset_key: number; isin: null | string; name: string; symbol: string }[]>(
        'select financial_asset_key, isin, name, symbol from financial_asset order by financial_asset_key');
      const before = await catalogue();

      const checked = await restore(scopeOf(target), parsed, { deps: { resolveAsset: () => Promise.resolve(null) }, dryRun: true });
      const restored = await restore(scopeOf(target), parsed, { deps: { resolveAsset: () => Promise.resolve(null) } });

      // The check before restoring already says what is left out, so the person sees it first.
      expect(checked.summary.warnings).toContainEqual({ code: 'assets_left_out', count: 1, values: ['PLANTED'] });
      expect(restored.summary.warnings).toContainEqual({ code: 'assets_left_out', count: 1, values: ['PLANTED'] });
      expect(await catalogue()).toEqual(before);
      // What another household can pick from (the catalogue, by symbol or ISIN) has nothing new.
      const [seen] = await db.em().getConnection().execute<{ n: number }[]>(
        "select count(*)::int as n from financial_asset where symbol = 'PLANTED' or isin = 'US0000000001' or name = 'Planted Inc'");
      expect(seen?.n).toBe(0);
      expect(Object.values(await householdRowCounts(db.em(), bystander.tenant.tenantKey)).every((count) => count === 0)).toBe(true);
    });

    it('skips a rule this server cannot read, and says so', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      requireRow(parsed.rows.rules, 1).conditions = [{ field: 'weather', operator: 'is', value: 'sunny' }];
      const target = await emptyHousehold(db.em());

      const { summary } = await restore(scopeOf(target), parsed);

      expect(summary.counts.rules).toBe(1);
      expect(summary.warnings).toContainEqual({ code: 'rules_skipped', count: 1, values: ['Merchant rule'] });
    });

    it('restores a rule without a merchant name that has nothing left once normalized', async () => {
      const { owner } = await richHousehold(db.em());
      const parsed = await parsedExportOf(scopeOf(owner));
      const nameless = { merchantName: '\u0301 ', type: 'set_merchant' };
      const groceries = requireRow(parsed.rows.rules, (rule) => rule.name === 'Groceries rule');
      const kept = groceries.actions;
      groceries.actions = [...kept, nameless];
      requireRow(parsed.rows.rules, (rule) => rule.name === 'Merchant rule').actions = [nameless];
      const target = await emptyHousehold(db.em());

      const { summary } = await restore(scopeOf(target), parsed);

      // A rule with nothing else to do cannot be kept; it is named like any rule left out.
      expect(summary.counts.rules).toBe(1);
      expect(summary.warnings).toContainEqual({ code: 'rules_skipped', count: 1, values: ['Merchant rule'] });
      const [rule] = await db.em().getConnection().execute<{ actions: { type: string }[] }[]>("select actions from rule where tenant_key = ? and name = 'Groceries rule'", [target.tenant.tenantKey]);
      assert.ok(rule);
      expect(rule.actions.map((action) => action.type)).toEqual(kept.map((action) => action['type']));
    });

    it('keeps the added entry identifiable only for a complete manual transfer', async () => {
      const em = db.em();
      const { owner } = await richHousehold(em);
      const source = await em.findOneOrFail(Transaction, { tenantKey: owner.tenant, transferDestinationAccountKey: { $ne: null } }, { filters: false, populate: ['transferCounterpartKey'] });
      const incoming = source.transferCounterpartKey;
      assert.ok(incoming);
      incoming.transactionTypeKey = await em.findOne(TransactionType, { name: 'TRANSFER_IN' })
        ?? em.create(TransactionType, { displayName: 'Transfer in', name: 'TRANSFER_IN' }, { partial: true });
      source.manualTransferRole = ManualTransferRole.OUTGOING;
      incoming.manualTransferRole = ManualTransferRole.CREATED;
      await em.flush();
      const archive = await parsedExportOf(scopeOf(owner));
      const target = await emptyHousehold(db.em());
      await restore(scopeOf(target), archive);
      const restored = await db.em().findOneOrFail(Transaction, {
        manualTransferRole: ManualTransferRole.OUTGOING, tenantKey: target.tenant,
      }, { filters: false, populate: ['transferCounterpartKey'] });
      expect(restored.transferCounterpartKey?.manualTransferRole).toBe(ManualTransferRole.CREATED);

      // An older archive or a row whose counterpart was omitted confers no deletion rights.
      delete requireRow(archive.rows.transactions, (row) => row.manualTransferRole === ManualTransferRole.CREATED).manualTransferRole;
      const older = await emptyHousehold(db.em());
      await restore(scopeOf(older), archive);
      expect(await db.em().count(Transaction, { manualTransferRole: { $ne: null }, tenantKey: older.tenant }, { filters: false })).toBe(0);
    });

    it('re-points rules, transfers and goal links at the restored rows', async () => {
      const { owner } = await richHousehold(db.em());
      const target = await emptyHousehold(db.em());

      await restore(scopeOf(target), await parsedExportOf(scopeOf(owner)));

      const em: EntityManager = db.em();
      const connection = em.getConnection();
      const [rule] = await connection.execute<{ actions: { categoryId?: number; tagIds?: number[]; type: string }[]; conditions: { field: string; values?: number[] }[] }[]>("select actions, conditions from rule where tenant_key = ? and name = 'Groceries rule'", [target.tenant.tenantKey]);
      const [organic] = await connection.execute<{ category_key: number }[]>("select category_key from category where tenant_key = ? and name = 'Organic'", [target.tenant.tenantKey]);
      const [current] = await connection.execute<{ account_key: number }[]>("select account_key from account where tenant_key = ? and account_name = 'Current account'", [target.tenant.tenantKey]);
      assert.ok(rule);
      assert.ok(organic);
      expect(rule.actions[0]).toEqual({ categoryId: organic.category_key, type: 'set_category' });
      assert.ok(current);
      expect(rule.conditions[0]).toEqual({ field: 'account', operator: 'in', values: [current.account_key] });
      const pairs = await connection.execute<{ a: number; b: number }[]>(
        'select t.transaction_key as a, c.transfer_counterpart_key as b from "transaction" t join "transaction" c on c.transaction_key = t.transfer_counterpart_key where t.tenant_key = ?', [target.tenant.tenantKey]);
      expect(pairs).toHaveLength(2);
      for (const pair of pairs) expect(pair.b).toBe(pair.a);
      const goal = await em.findOneOrFail(Goal, { tenantKey: target.tenant }, { filters: false });
      const [destination] = await connection.execute<{ n: number }[]>('select count(*)::int as n from "transaction" where tenant_key = ? and transfer_destination_goal_key = ?', [target.tenant.tenantKey, goal.goalKey]);
      assert.ok(destination);
      expect(destination.n).toBe(1);
    });
  });
});
