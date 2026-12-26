import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { DI } from '@app/database/di';
import { Appuser } from '@entity/Appuser';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetType } from '@entity/FinancialAssetType';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { FinancialTransactionType } from '@entity/FinancialTransactionType';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioImportRow } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { parseCsvRows } from '@service/account/csv-upload-boundary.service';

const { requestSuggestion } = vi.hoisted(() => ({ requestSuggestion: vi.fn() }));
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../portfolio-csv-column-mapping-openai', async (importOriginal) => ({ ...(await importOriginal<object>()), requestPortfolioColumnMappingSuggestion: requestSuggestion }));
vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));
vi.mock('../portfolio-snapshot.service', () => ({ default: { backfillSnapshotsForPortfolio: vi.fn() } }));
vi.mock('../asset-price.service', async (importOriginal) => {
  const original = (await importOriginal<{ default: object }>()).default;
  return { default: Object.assign(Object.create(original) as object, { ensureRecentAssetPrice: vi.fn() }) };
});

import portfolioCsvColumnMappingService from '../portfolio-csv-column-mapping.service';
import portfolioImportAssetResolutionService from '../portfolio-import-asset-resolution.service';
import portfolioImportFinalizeService from '../portfolio-import-finalize.service';
import portfolioImportSessionService from '../portfolio-import-session.service';

/*
 * A small number in a broker file's `ID` column may be the broker's own id of the trade, or may only
 * count the file's rows and start again in the next export. Whichever it is, and whether the trades
 * were stored under numbers or by what they say, an import adds every new trade and none twice.
 */
const HEADER = 'ID,Date,Type,Ticker,Quantity,Price,Currency';
const JAN = '2026-01-05,BUY,ACME,5,100,EUR';
const FEB = '2026-02-05,BUY,ACME,6,101,EUR';
const MAR = '2026-03-05,BUY,BETA,7,102,EUR';
const APR = '2026-04-07,BUY,BETA,8,103,EUR';
const withIds = (lines: string[], idOf: (index: number) => number | string) => [HEADER, ...lines.map((line, index) => `"${idOf(index)}",${line}`)].join('\n');
const numbered = (...lines: string[]) => withIds(lines, (index) => index + 1);
const from = (first: number, ...lines: string[]) => withIds(lines, (index) => index + first);

describe('a broker file whose ids are small numbers', () => {
  const db = useTestDatabase();
  let appuser: Appuser;
  let portfolio: Portfolio;
  let tenant: { tenantKey: number };

  beforeEach(async () => {
    requestSuggestion.mockReset();
    const em = db.em();
    for (const [name, key] of Object.entries(FINANCIAL_TRANSACTION_TYPES)) em.create(FinancialTransactionType, { financialTransactionTypeKey: key, name }, { partial: true });
    const stock = em.create(FinancialAssetType, { name: 'Stock' }, { partial: true });
    await em.flush();
    ({ appuser, portfolio, tenant } = await seedOwner());
    for (const symbol of ['ACME', 'BETA']) em.create(FinancialAsset, { currencyKey: portfolio.currencyKey, financialAssetTypeKey: stock, name: `${symbol} Corp`, symbol }, { partial: true });
    await em.flush();
  });

  async function seedOwner() {
    const em = db.em();
    const household = await seedHousehold(em);
    const owner = await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }, { filters: false, populate: ['currencyKey'] });
    const shares = em.create(Portfolio, { currencyKey: household.currency, name: 'Shares', portfolioOwnerAppuserKey: owner, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    return { appuser: owner, portfolio: shares, tenant: { tenantKey: household.tenant.tenantKey } };
  }

  async function open(csv: string) {
    const file = { getObjectSize: () => Promise.resolve(csv.length), getObjectText: () => Promise.resolve(csv), parseCsvRows };
    const session = await portfolioImportSessionService.createSession({ appuser, correlationId: `import-${Math.random()}`, portfolioId: portfolio.portfolioKey, s3Bucket: 'bucket', s3Key: 'key', tenant });
    session.status = PortfolioImportSessionStatus.NEEDS_COLUMN_MAPPING;
    await DI.em.flush();
    const importSessionId = session.portfolioImportSessionKey;
    const { columnMapping: suggestion } = await portfolioCsvColumnMappingService.suggestColumnMapping({ allowModel: true, appuser, importSessionId, tenant }, file);
    return { file, importSessionId, suggestion: suggestion! };
  }

  /** Imports the file with the suggested columns, the ids left unmapped when `byContent`. Returns how many trades it added. */
  async function importFile(csv: string, { byContent = false } = {}) {
    const { file, importSessionId, suggestion } = await open(csv);
    const { duplicateRows, invalidRows, readyRows } = await portfolioCsvColumnMappingService.confirmColumnMapping({
      ...suggestion,
      appuser,
      columnMapping: { ...suggestion.columnMapping, externalTransactionId: byContent ? undefined : 'ID' },
      importSessionId,
      tenant,
    }, { ...file, resolveImportSessionAssets: (input) => portfolioImportAssetResolutionService.resolveImportSessionAssets(input, { search: () => Promise.resolve([]) }) });
    expect(invalidRows).toBe(0);
    if (readyRows === 0) return 0;
    await DI.em.nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { status: PortfolioImportSessionStatus.IMPORTING });
    DI.em.clear();
    const result = await portfolioImportFinalizeService.finalizeImportSession({ importSessionId });
    DI.em.clear();
    expect(result).toMatchObject({ duplicateRows, failedRows: 0, importedRows: readyRows });
    return readyRows;
  }

  const trades = () => DI.em.fork().find(FinancialTransaction, { portfolioKey: portfolio }, { orderBy: { transactionKey: 'asc' } });
  const quantities = async () => (await trades()).map((trade) => trade.quantity).sort((a, b) => a - b);

  it.each([
    ['under their numbers', false],
    ['by what they say', true],
  ])('adds each trade once, those before stored %s', async (_how, byContent) => {
    expect(await importFile(numbered(JAN, FEB), { byContent })).toBe(2);
    expect(await importFile(numbered(JAN, FEB))).toBe(0);
    expect(await importFile(numbered(FEB, JAN), { byContent: true })).toBe(0);
    expect(await importFile(numbered(FEB, MAR))).toBe(1);
    expect(await importFile(numbered(APR, MAR, FEB), { byContent })).toBe(1);
    expect(await quantities()).toEqual([5, 6, 7, 8]);
  });

  it.each([
    ['under their numbers', false],
    ['by what they say', true],
  ])("follows a broker's own numbers, the first trades stored %s", async (_how, byContent) => {
    await importFile(numbered(JAN, FEB), { byContent });
    expect(await importFile(numbered(JAN, FEB, MAR))).toBe(1);
    expect(await importFile(from(2, FEB, MAR, APR))).toBe(1);
    expect(await quantities()).toEqual([5, 6, 7, 8]);
  });

  it.each<[string, (index: number) => number | string]>([
    ['1.0', (index) => `${index + 1}.0`],
    ['#1', (index) => `#${index + 1}`],
    ['1,000', (index) => `1,00${index}`],
    ['2', (index) => index + 2],
  ])('adds the trades of the next export, whose numbers start again at %s', async (_shape, idOf) => {
    await importFile(withIds([JAN, FEB], idOf));
    expect(await importFile(withIds([FEB, MAR, APR], idOf))).toBe(2);
    expect(await importFile(withIds([APR, MAR, FEB, JAN], idOf))).toBe(0);
  });

  it('counts equal trades', async () => {
    await importFile(numbered(JAN, FEB, FEB));
    expect(await importFile(numbered(FEB, FEB, FEB, MAR))).toBe(2);
    expect(await quantities()).toEqual([5, 6, 6, 6, 7]);
  });

  it('recognises one the person corrected since, also when its import row is gone', async () => {
    await importFile(numbered(JAN, FEB));
    await DI.em.nativeUpdate(FinancialTransaction, { portfolioKey: portfolio, quantity: 5 }, { quantity: 50 });
    expect(await importFile(numbered(FEB, JAN))).toBe(0);

    await DI.em.nativeDelete(PortfolioImportRow, {});
    expect(await importFile(numbered(JAN, FEB, MAR))).toBe(1);
  });

  it('keeps another asset and another household out', async () => {
    await importFile(numbered(JAN));
    expect(await importFile(numbered(JAN.replace('ACME', 'BETA'), JAN))).toBe(1);

    ({ appuser, portfolio, tenant } = await seedOwner());
    expect(await importFile(numbered(JAN))).toBe(1);
    expect(await importFile(numbered(FEB, JAN))).toBe(1);
  });

  it("keeps to the broker's own ids when a trade has changed or its asset has another name", async () => {
    const [first, second, third] = ['2026-01-05,BUY,ACME,5,100,EUR', '2026-01-06,BUY,ACME,6,101,EUR', '2026-01-07,BUY,BETA,7,40,EUR'] as const;
    await importFile(from(501, first, second, third));
    // 501 has changed, 503 has another asset name, and 504 is a new trade equal to 502.
    const renamed = third.replace('BETA', 'ACME');
    expect(await importFile(withIds(['2026-01-06,BUY,BETA,9,55,EUR', renamed, second], (index) => [501, 503, 504][index]!))).toBe(2);
    expect(await quantities()).toEqual([5, 6, 6, 7, 9]);
  });

  interface Trade { day: number; number: number; price: number; quantity: number; stored: boolean; ticker: string }
  const DAYS = 8;
  const trade = fc.record({ day: fc.integer({ max: DAYS, min: 1 }), quantity: fc.integer({ max: 3, min: 1 }), ticker: fc.constantFrom('ACME', 'BETA') });
  const range = { added: fc.array(trade, { maxLength: 4 }), first: fc.integer({ max: DAYS, min: 1 }), last: fc.integer({ max: DAYS, min: 1 }), newestFirst: fc.boolean() };
  const lineOf = ({ day, price, quantity, ticker }: Trade) => `2026-01-${String(day).padStart(2, '0')},BUY,${ticker},${quantity},${price},EUR`;

  function exportOf(ledger: Trade[], { added, first, last, newestFirst }: { added: Pick<Trade, 'day' | 'quantity' | 'ticker'>[]; first: number; last: number; newestFirst: boolean }) {
    for (const one of added) ledger.push({ ...one, number: ledger.length + 1, price: one.ticker === 'ACME' ? 100 : 40, stored: false });
    const file = ledger.filter(({ day }) => day >= Math.min(first, last) && day <= Math.max(first, last)).sort((a, b) => a.day - b.day || a.number - b.number);
    return newestFirst ? file.reverse() : file;
  }

  /**
   * The rule before small numbers were weak evidence, to measure against: a row is a stored trade
   * when one with its number has its day, quantity and price, each trade once. The rows it knows.
   */
  async function knownByNumber(rows: Trade[], idOf: (row: Trade, index: number) => number) {
    const stored = await trades();
    return new Set(rows.filter((row, index) => {
      const found = stored.findIndex((one) => one.externalTransactionId === String(idOf(row, index)) && one.transactionDate!.getUTCDate() === row.day && one.quantity === row.quantity && one.settlementUnitAmount === row.price);
      if (found !== -1) stored.splice(found, 1);
      return found !== -1;
    }));
  }

  /**
   * The cases the file cannot settle, which its numbers starting again would look like too: rows that share
   * nothing with what is stored under their numbers, two with no row agreeing, or one beside a new row that says what it did.
   */
  function looksRestarted(rows: Trade[], storedAs: Map<number, Trade[]>) {
    const isSame = (a: Trade, b: Trade) => a.day === b.day && a.quantity === b.quantity && a.price === b.price && a.ticker === b.ticker;
    const isOther = (a: Trade, b: Trade) => a.ticker !== b.ticker && (a.quantity !== b.quantity || a.price !== b.price);
    const pairs = rows.flatMap((row) => (storedAs.has(row.number) ? [[row, storedAs.get(row.number)!] as const] : []));
    const isUnlike = (a: Trade, b: Trade) => isOther(a, b) && a.day !== b.day;
    const isAgain = (row: Trade, one: Trade) => rows.some((other) => other.number !== row.number && isSame(other, one));
    return (pairs.filter(([row, was]) => was.every((one) => isUnlike(row, one))).length >= 2 && !pairs.some(([row, was]) => was.some((one) => isSame(row, one))))
      || pairs.some(([row, was]) => was.some((one) => isUnlike(row, one) && isAgain(row, one)))
      || pairs.filter(([row, was]) => was.some((one) => isOther(row, one) && isAgain(row, one))).length >= 2;
  }

  /* Exports of whole days with the broker's own ids, which stay when a trade is corrected or its asset renamed. */
  it("adds what the broker's own ids say, over any sequence of exports", async () => {
    const changed = fc.array(fc.record({ later: fc.integer({ max: 2, min: 0 }), price: fc.option(fc.integer({ max: 99, min: 50 })), renamed: fc.boolean(), which: fc.nat() }), { maxLength: 3 });
    await fc.assert(fc.asyncProperty(fc.array(fc.record({ ...range, changed }), { maxLength: 4, minLength: 2 }), async (steps) => {
      ({ appuser, portfolio, tenant } = await seedOwner());
      const ledger: Trade[] = [];
      const storedAs = new Map<number, Trade[]>();
      for (const step of steps) {
        for (const { later, price, renamed, which } of ledger.length > 0 ? step.changed : []) {
          const one = ledger[which % ledger.length]!;
          Object.assign(one, { day: one.day + later, price: price ?? one.price, ticker: renamed ? { ACME: 'BETA', BETA: 'ACME' }[one.ticker] : one.ticker });
        }
        const file = exportOf(ledger, step);
        if (file.length === 0) continue;
        if (looksRestarted(file, storedAs)) return;
        const known = await knownByNumber(file, ({ number }) => number);
        const csv = withIds(file.map(lineOf), (index) => file[index]!.number);
        expect(await importFile(csv), `added from ${csv}`).toBe(file.length - known.size);
        for (const one of file) if (!known.has(one)) storedAs.set(one.number, [...storedAs.get(one.number) ?? [], { ...one }]);
      }
    }), { numRuns: 40, seed: 1876 });
  }, 60_000);

  /* Exports of whole days from one account that grows, in any of the ways a file numbers its rows. */
  it('adds every new trade, and none again that its number tells, over any sequence of exports', async () => {
    const step = fc.record({ ...range, shape: fc.constantFrom('restart', 'restart', 'from two', 'gaps', 'own', 'none') });
    await fc.assert(fc.asyncProperty(fc.array(step, { maxLength: 4, minLength: 2 }), async (steps) => {
      ({ appuser, portfolio, tenant } = await seedOwner());
      const ledger: Trade[] = [];
      // Trades added again so far: each can answer for a later one like it.
      let copies = 0;
      for (const { shape, ...exported } of steps) {
        const file = exportOf(ledger, exported);
        if (file.length === 0) continue;
        const idOf = { 'from two': (_: Trade, index: number) => index + 2, 'gaps': (_: Trade, index: number) => index * 2 + 1, 'none': (_: Trade, index: number) => index + 1, 'own': ({ number }: Trade) => number, 'restart': (_: Trade, index: number) => index + 1 }[shape];
        const csv = withIds(file.map(lineOf), (index) => idOf(file[index]!, index));
        const known = await knownByNumber(file, idOf);
        const fresh = file.filter((one) => !one.stored).length;
        const untold = file.filter((one) => one.stored && shape !== 'none' && !known.has(one)).length;
        const count = await importFile(csv, { byContent: shape === 'none' });
        expect(count, `added from ${csv}`).toBeGreaterThanOrEqual(fresh - copies);
        expect(count, `added from ${csv}`).toBeLessThanOrEqual(fresh + untold);
        copies += Math.max(0, count - fresh);
        for (const one of file) one.stored = true;
      }
    }), { numRuns: 40, seed: 1876 });
  }, 60_000);
});
