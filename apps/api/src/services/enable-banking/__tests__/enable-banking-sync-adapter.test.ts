import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { decryptForConnection } = vi.hoisted(() => ({ decryptForConnection: vi.fn(() => ({ applicationId: 'app-1', privateKeyPem: 'pem' })) }));
vi.mock('../enable-banking-credential.service', () => ({ enableBankingCredentialService: { decryptForConnection } }));
vi.mock('../enable-banking-client.service', () => ({ createEnableBankingClient: vi.fn() }));

import type { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { SyncDeadlineReachedError, TransactionPageLimitError } from '@service/bank-sync/sync-window';

import type { EnableBankingClient } from '../enable-banking-client.service';
import { createEnableBankingSyncAdapter } from '../enable-banking-sync-adapter';

interface FakeAccount { accountId: string; accountName?: string; accountNumber?: string; currencyKey?: { code: string }; holderName?: string }

const connection = { aspspCountry: 'PT', aspspName: 'Caixa Geral de Depósitos', enableBankingCredentialKey: {} } as unknown as EnableBankingConnection;

function client(overrides: Partial<{ balances: unknown; transactionPages: unknown[] }> = {}) {
  const getAccountTransactions = vi.fn();
  const pages = overrides.transactionPages ?? [{ transactions: [] }];
  for (const [index, page] of pages.entries()) {
    if (index === pages.length - 1) getAccountTransactions.mockResolvedValueOnce(page);
    else getAccountTransactions.mockResolvedValueOnce(page);
  }
  return {
    getAccountBalances: vi.fn().mockResolvedValue(overrides.balances ?? { balances: [] }),
    getAccountTransactions,
  };
}

function em(accounts: FakeAccount[]) {
  const find = vi.fn().mockResolvedValue(accounts);
  return { find };
}

beforeEach(() => vi.clearAllMocks());

describe('createEnableBankingSyncAdapter', () => {
  describe('account discovery (requisition.getRequisitionById)', () => {
    it('lists account ids from already-persisted Account rows, not a live provider call', async () => {
      const testEm = em([{ accountId: 'acc-1' }, { accountId: 'acc-2' }]);
      const adapter = createEnableBankingSyncAdapter(connection, { client: client() as unknown as EnableBankingClient, em: testEm });

      const result = await adapter.requisition.getRequisitionById('ignored');

      expect(result.accounts).toEqual(['acc-1', 'acc-2']);
      expect(result.institution_id).toBe('enable_banking:pt:caixa-geral-de-depositos');
    });

    it('filters out accounts with no accountId', async () => {
      const testEm = em([{ accountId: 'acc-1' }, { accountId: undefined as unknown as string }]);
      const adapter = createEnableBankingSyncAdapter(connection, { client: client() as unknown as EnableBankingClient, em: testEm });

      const result = await adapter.requisition.getRequisitionById('ignored');

      expect(result.accounts).toEqual(['acc-1']);
    });

    it('memoizes the accounts query across calls', async () => {
      const testEm = em([{ accountId: 'acc-1' }]);
      const adapter = createEnableBankingSyncAdapter(connection, { client: client() as unknown as EnableBankingClient, em: testEm });

      await adapter.requisition.getRequisitionById('ignored');
      await adapter.account('acc-1').getDetails();
      await adapter.account('acc-1').getMetadata();

      expect(testEm.find).toHaveBeenCalledTimes(1);
    });
  });

  describe('account details / metadata (sourced from persisted Account rows)', () => {
    it('reads currency, name, ownerName, iban, and a stable institution id off the matching Account', async () => {
      const testEm = em([{ accountId: 'acc-1', accountName: 'Current Account', accountNumber: 'PT50000000000000000000000', currencyKey: { code: 'EUR' }, holderName: 'Jane Doe' }]);
      const adapter = createEnableBankingSyncAdapter(connection, { client: client() as unknown as EnableBankingClient, em: testEm });

      const details = await adapter.account('acc-1').getDetails();
      const metadata = await adapter.account('acc-1').getMetadata();

      expect(details).toEqual({ account: { currency: 'EUR', name: 'Current Account', ownerName: 'Jane Doe' } });
      expect(metadata).toEqual({ iban: 'PT50000000000000000000000', institution_id: 'enable_banking:pt:caixa-geral-de-depositos' });
    });

    it('returns undefined fields rather than throwing when no matching Account row exists yet', async () => {
      const testEm = em([]);
      const adapter = createEnableBankingSyncAdapter(connection, { client: client() as unknown as EnableBankingClient, em: testEm });

      const details = await adapter.account('missing').getDetails();

      expect(details.account?.currency).toBeUndefined();
      expect(details.account?.name).toBeUndefined();
    });
  });

  describe('balances (balance_type ISO 20022 → Berlin-Group camelCase)', () => {
    it('maps every documented Enable Banking balance_type the preference list recognizes', async () => {
      const raw = {
        balances: [
          { balance_amount: { amount: '10.00' }, balance_type: 'CLBD' },
          { balance_amount: { amount: '20.00' }, balance_type: 'ITBD' },
          { balance_amount: { amount: '30.00' }, balance_type: 'OPBD' },
          { balance_amount: { amount: '40.00' }, balance_type: 'XPCD' },
          { balance_amount: { amount: '50.00' }, balance_type: 'ITAV' },
          { balance_amount: { amount: '60.00' }, balance_type: 'FWAV' },
        ],
      };
      const testEm = em([{ accountId: 'acc-1' }]);
      const adapter = createEnableBankingSyncAdapter(connection, { client: client({ balances: raw }) as unknown as EnableBankingClient, em: testEm });

      const result = await adapter.account('acc-1').getBalances();

      expect(result.balances).toEqual([
        { balanceAmount: { amount: '10.00' }, balanceType: 'closingBooked' },
        { balanceAmount: { amount: '20.00' }, balanceType: 'interimBooked' },
        { balanceAmount: { amount: '30.00' }, balanceType: 'openingBooked' },
        { balanceAmount: { amount: '40.00' }, balanceType: 'expected' },
        { balanceAmount: { amount: '50.00' }, balanceType: 'interimAvailable' },
        { balanceAmount: { amount: '60.00' }, balanceType: 'forwardAvailable' },
      ]);
    });

    it('passes through an unmapped/unknown balance_type unchanged (relies on the existing "first usable" fallback)', async () => {
      const raw = { balances: [{ balance_amount: { amount: '5.00' }, balance_type: 'CLAV' }] };
      const testEm = em([{ accountId: 'acc-1' }]);
      const adapter = createEnableBankingSyncAdapter(connection, { client: client({ balances: raw }) as unknown as EnableBankingClient, em: testEm });

      const result = await adapter.account('acc-1').getBalances();

      expect(result.balances).toEqual([{ balanceAmount: { amount: '5.00' }, balanceType: 'CLAV' }]);
    });

    it('returns an empty balances array when the provider returns none', async () => {
      const testEm = em([{ accountId: 'acc-1' }]);
      const adapter = createEnableBankingSyncAdapter(connection, { client: client({ balances: {} }) as unknown as EnableBankingClient, em: testEm });

      const result = await adapter.account('acc-1').getBalances();

      expect(result.balances).toEqual([]);
    });
  });

  describe('transactions (flat status → booked/pending split; field renames)', () => {
    it('splits booked and pending, renames fields, maps credit/debit indicator, and joins remittance_information', async () => {
      const raw = {
        transactions: [
          {
            booking_date: '2026-01-01',
            credit_debit_indicator: 'CRDT',
            creditor: { name: 'Acme Corp' },
            debtor: { name: 'Jane Doe' },
            entry_reference: 'entry-1',
            remittance_information: ['Invoice', '1234'],
            status: 'BOOK',
            transaction_amount: { amount: '100.00', currency: 'EUR' },
            transaction_id: 'tx-1',
            value_date: '2026-01-01',
          },
          {
            booking_date: '2026-01-02',
            credit_debit_indicator: 'DBTR',
            entry_reference: 'entry-2',
            status: 'PEND',
            transaction_amount: { amount: '15.50', currency: 'EUR' },
          },
        ],
      };
      const testEm = em([{ accountId: 'acc-1' }]);
      const adapter = createEnableBankingSyncAdapter(connection, { client: client({ transactionPages: [raw] }) as unknown as EnableBankingClient, em: testEm });

      const result = await adapter.account('acc-1').getTransactions({ dateFrom: '2026-01-01', dateTo: '2026-01-31' });

      expect(result.transactions?.booked).toEqual([expect.objectContaining({
        bookingDate: '2026-01-01',
        creditDebitIndicator: 'credit',
        creditorName: 'Acme Corp',
        debtorName: 'Jane Doe',
        entryReference: 'entry-1',
        remittanceInformationUnstructured: 'Invoice 1234',
        transactionAmount: { amount: '100.00', currency: 'EUR' },
        transactionId: 'tx-1',
        valueDate: '2026-01-01',
      })]);
      expect(result.transactions?.pending).toEqual([expect.objectContaining({
        bookingDate: '2026-01-02',
        creditDebitIndicator: 'debit',
        creditorName: undefined,
        debtorName: undefined,
        entryReference: 'entry-2',
        remittanceInformationUnstructured: undefined,
        transactionAmount: { amount: '-15.50', currency: 'EUR' },
        transactionId: undefined,
        valueDate: undefined,
      })]);
    });

    // Enable Banking's `transaction_amount.amount` carries no sign; `credit_debit_indicator`
    // (CRDT | DBIT) is the direction. The sync stores outflows negative, as every aggregate expects.
    it.each([
      ['DBIT', '12.50', '-12.50', 'debit'],
      ['DBTR', '3', '-3', 'debit'],
      ['CRDT', '100.00', '100.00', 'credit'],
      // The indicator wins over any sign a bank might send, so a value is never negated twice.
      ['DBIT', '-12.50', '-12.50', 'debit'],
      ['CRDT', '-5.00', '5.00', 'credit'],
    ])('signs a %s amount of %s as %s', async (indicator, amount, signed, direction) => {
      const raw = { transactions: [{ credit_debit_indicator: indicator, status: 'BOOK', transaction_amount: { amount, currency: 'EUR' }, transaction_id: 'tx-1' }] };
      const adapter = createEnableBankingSyncAdapter(connection, { client: client({ transactionPages: [raw] }) as unknown as EnableBankingClient, em: em([]) });

      const [row] = (await adapter.account('acc-1').getTransactions({})).transactions?.booked ?? [];

      expect(row?.transactionAmount).toEqual({ amount: signed, currency: 'EUR' });
      expect(row?.creditDebitIndicator).toBe(direction);
    });

    it('leaves the amount as sent when the direction is unknown', async () => {
      const raw = { transactions: [{ status: 'BOOK', transaction_amount: { amount: '7.00', currency: 'EUR' }, transaction_id: 'tx-1' }] };
      const adapter = createEnableBankingSyncAdapter(connection, { client: client({ transactionPages: [raw] }) as unknown as EnableBankingClient, em: em([]) });

      const [row] = (await adapter.account('acc-1').getTransactions({})).transactions?.booked ?? [];

      expect(row?.transactionAmount?.amount).toBe('7.00');
    });

    it('exhausts continuation_key pagination internally and returns one complete, already-split result', async () => {
      const page1 = { continuation_key: 'cursor-1', transactions: [{ status: 'BOOK', transaction_id: 'tx-1' }] };
      const page2 = { continuation_key: 'cursor-2', transactions: [{ status: 'PEND', transaction_id: 'tx-2' }] };
      const page3 = { transactions: [{ status: 'BOOK', transaction_id: 'tx-3' }] };
      const testEm = em([{ accountId: 'acc-1' }]);
      const testClient = client({ transactionPages: [page1, page2, page3] });
      const adapter = createEnableBankingSyncAdapter(connection, { client: testClient as unknown as EnableBankingClient, em: testEm });

      const result = await adapter.account('acc-1').getTransactions({});

      expect(testClient.getAccountTransactions).toHaveBeenCalledTimes(3);
      expect(testClient.getAccountTransactions).toHaveBeenNthCalledWith(1, 'acc-1', { continuationKey: undefined, dateFrom: undefined, dateTo: undefined });
      expect(testClient.getAccountTransactions).toHaveBeenNthCalledWith(2, 'acc-1', { continuationKey: 'cursor-1', dateFrom: undefined, dateTo: undefined });
      expect(testClient.getAccountTransactions).toHaveBeenNthCalledWith(3, 'acc-1', { continuationKey: 'cursor-2', dateFrom: undefined, dateTo: undefined });
      expect(result.transactions?.booked?.map((row) => row.transactionId)).toEqual(['tx-1', 'tx-3']);
      expect(result.transactions?.pending?.map((row) => row.transactionId)).toEqual(['tx-2']);
    });

    it('throws rather than looping forever if continuation_key never terminates', async () => {
      const testEm = em([{ accountId: 'acc-1' }]);
      const infiniteClient = { getAccountBalances: vi.fn(), getAccountTransactions: vi.fn().mockResolvedValue({ continuation_key: 'always-more', transactions: [] }) };
      const adapter = createEnableBankingSyncAdapter(connection, { client: infiniteClient as unknown as EnableBankingClient, em: testEm });

      await expect(adapter.account('acc-1').getTransactions({})).rejects.toThrow(/did not terminate/);
    });

    it('names a pagination that does not terminate as the page limit, which a catch-up retries over the short window', async () => {
      const infiniteClient = { getAccountBalances: vi.fn(), getAccountTransactions: vi.fn().mockResolvedValue({ continuation_key: 'always-more', transactions: [] }) };
      const adapter = createEnableBankingSyncAdapter(connection, { client: infiniteClient as unknown as EnableBankingClient, em: em([{ accountId: 'acc-1' }]) });

      await expect(adapter.account('acc-1').getTransactions({})).rejects.toBeInstanceOf(TransactionPageLimitError);
    });

    describe('when the run reaches its deadline between pages', () => {
      afterEach(() => vi.useRealTimers());

      it('stops paging and drops the pages it read', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-05T12:00:00Z'));
        const deadlineAt = Date.now() + 1_000;
        const getAccountTransactions = vi.fn(() => {
          // Each page takes the bank a second.
          vi.setSystemTime(Date.now() + 1_000);
          return Promise.resolve({ continuation_key: 'more', transactions: [{ status: 'BOOK', transaction_id: `tx-${getAccountTransactions.mock.calls.length}` }] });
        });
        const adapter = createEnableBankingSyncAdapter(connection, { client: { getAccountBalances: vi.fn(), getAccountTransactions } as unknown as EnableBankingClient, em: em([{ accountId: 'acc-1' }]) });

        await expect(adapter.account('acc-1').getTransactions({ dateFrom: '2026-11-01', deadlineAt })).rejects.toBeInstanceOf(SyncDeadlineReachedError);
        expect(getAccountTransactions).toHaveBeenCalledTimes(1);
      });

      it('reads every page while the deadline has not passed', async () => {
        const testClient = client({ transactionPages: [{ continuation_key: 'cursor-1', transactions: [{ status: 'BOOK', transaction_id: 'tx-1' }] }, { transactions: [{ status: 'BOOK', transaction_id: 'tx-2' }] }] });
        const adapter = createEnableBankingSyncAdapter(connection, { client: testClient as unknown as EnableBankingClient, em: em([{ accountId: 'acc-1' }]) });

        const result = await adapter.account('acc-1').getTransactions({ deadlineAt: Date.now() + 60_000 });

        expect(result.transactions?.booked?.map((row) => row.transactionId)).toEqual(['tx-1', 'tx-2']);
      });
    });

    // Enable Banking's TransactionStatus (https://enablebanking.com/docs/api/reference/#transactionstatus):
    // BOOK | CNCL | HOLD | OTHR | PDNG | RJCT | SCHD. Only BOOK has settled; RJCT/CNCL never will.
    describe('status (TransactionStatus)', () => {
      const rowWith = (status: string | undefined) => ({ credit_debit_indicator: 'DBIT', status, transaction_amount: { amount: '4.20', currency: 'EUR' }, transaction_id: `tx-${status ?? 'none'}` });
      async function classify(status: string | undefined) {
        const adapter = createEnableBankingSyncAdapter(connection, { client: client({ transactionPages: [{ transactions: [rowWith(status)] }] }) as unknown as EnableBankingClient, em: em([]) });
        const { transactions } = await adapter.account('acc-1').getTransactions({});
        if (transactions?.booked?.length) return 'booked';
        if (transactions?.pending?.length) return 'pending';
        if (transactions?.voided?.length) return 'voided';
        return 'dropped';
      }

      it.each([
        ['BOOK', 'booked'],
        ['PDNG', 'pending'],
        ['PEND', 'pending'],
        ['HOLD', 'pending'],
        ['SCHD', 'pending'],
        ['OTHR', 'pending'],
        [undefined, 'pending'],
        ['RJCT', 'voided'],
        ['CNCL', 'voided'],
      ])('treats a %s row as %s', async (status, expected) => {
        expect(await classify(status)).toBe(expected);
      });

      it('keeps the provider status on a voided row so the sync can say why it retracted it', async () => {
        const adapter = createEnableBankingSyncAdapter(connection, { client: client({ transactionPages: [{ transactions: [rowWith('RJCT')] }] }) as unknown as EnableBankingClient, em: em([]) });
        const { transactions } = await adapter.account('acc-1').getTransactions({});
        expect(transactions?.voided?.[0]).toMatchObject({ providerStatus: 'RJCT', transactionAmount: { amount: '-4.20', currency: 'EUR' }, transactionId: 'tx-RJCT' });
      });

      it('passes transaction_date through for a pending row that has no booking or value date yet', async () => {
        const raw = { transactions: [{ credit_debit_indicator: 'DBIT', status: 'PDNG', transaction_amount: { amount: '4.20', currency: 'EUR' }, transaction_date: '2026-03-05', transaction_id: 'tx-1' }] };
        const adapter = createEnableBankingSyncAdapter(connection, { client: client({ transactionPages: [raw] }) as unknown as EnableBankingClient, em: em([]) });
        const { transactions } = await adapter.account('acc-1').getTransactions({});
        expect(transactions?.pending?.[0]?.transactionDate).toBe('2026-03-05');
      });
    });

    // Enable Banking's `transaction_date` is, "for card transaction: date of the transaction"; a card
    // account's `booking_date` is the day the bank put the row on its books, which some banks move
    // to the day the rows are read (https://enablebanking.com/docs/api/reference/#transaction).
    describe('a credit-card account\'s rows', () => {
      const cardPage = {
        transactions: [
          {
            booking_date: '2026-11-28',
            credit_debit_indicator: 'DBIT',
            creditor: { name: 'Example Grocer' },
            entry_reference: 'card-entry-1',
            merchant_category_code: '5411',
            remittance_information: ['COMPRA 0000 EXAMPLE GROCER'],
            status: 'BOOK',
            transaction_amount: { amount: '42.10', currency: 'EUR' },
            transaction_date: '2026-11-03',
            value_date: '2026-12-10',
          },
          {
            booking_date: '2026-11-28',
            credit_debit_indicator: 'CRDT',
            debtor: { name: 'Example Shop' },
            entry_reference: 'card-entry-2',
            remittance_information: ['DEVOLUCAO EXAMPLE SHOP'],
            status: 'BOOK',
            transaction_amount: { amount: '15.00', currency: 'EUR' },
            transaction_date: '2026-11-12',
          },
          {
            credit_debit_indicator: 'DBIT',
            creditor: { name: 'Example Fuel' },
            merchant_category_code: '5541',
            status: 'PDNG',
            transaction_amount: { amount: '60.00', currency: 'EUR' },
            transaction_date: '2026-11-27',
            transaction_id: 'card-hold-1',
          },
        ],
      };

      async function cardRows() {
        const adapter = createEnableBankingSyncAdapter(connection, { client: client({ transactionPages: [cardPage] }) as unknown as EnableBankingClient, em: em([{ accountId: 'card-1' }]) });
        const { transactions } = await adapter.account('card-1').getTransactions({});
        return { booked: transactions?.booked ?? [], pending: transactions?.pending ?? [] };
      }

      // The sync dates a card row by `transaction_date`, and an id-less row's identity is hashed from
      // the booking and value dates, so all three must arrive as sent, on booked rows as on pending ones.
      it('passes every date through as sent, booked or pending', async () => {
        const { booked, pending } = await cardRows();

        expect([...booked, ...pending].map((row) => [row.bookingDate, row.valueDate, row.transactionDate])).toEqual([
          ['2026-11-28', '2026-12-10', '2026-11-03'],
          ['2026-11-28', undefined, '2026-11-12'],
          [undefined, undefined, '2026-11-27'],
        ]);
      });
    });

    it('produces a stable transactionId identity for dedup (Enable Banking transaction_id passthrough)', async () => {
      const raw = { transactions: [{ status: 'BOOK', transaction_id: 'unique-tx-id' }] };
      const testEm = em([{ accountId: 'acc-1' }]);
      const adapter = createEnableBankingSyncAdapter(connection, { client: client({ transactionPages: [raw] }) as unknown as EnableBankingClient, em: testEm });

      const result = await adapter.account('acc-1').getTransactions({});

      expect(result.transactions?.booked?.[0]?.transactionId).toBe('unique-tx-id');
    });
  });

  it('builds the low-level client from the connection credential when none is injected', async () => {
    const { createEnableBankingClient } = await import('../enable-banking-client.service');
    vi.mocked(createEnableBankingClient).mockReturnValue(client() as unknown as EnableBankingClient);
    const testEm = em([{ accountId: 'acc-1' }]);

    createEnableBankingSyncAdapter(connection, { em: testEm });

    expect(decryptForConnection).toHaveBeenCalledWith(connection);
    expect(createEnableBankingClient).toHaveBeenCalledWith({ applicationId: 'app-1', privateKeyPem: 'pem' });
  });
});
