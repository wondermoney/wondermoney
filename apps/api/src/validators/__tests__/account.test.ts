import { describe, expect, it } from 'vitest';

import { acceptTransactionOCRImportRequestSchema, createOfflineAccountRequestSchema, createTransactionRequestSchema, getAccountsForecastRequestSchema, getCreditCardStatementDetailRequestSchema, getTransactionMerchantsRequestSchema, transactionOCRModelOutputSchema, updateAccountRequestSchema } from '../account';

describe('credit card statement date', () => {
  it('accepts a calendar day and rejects impossible dates before lookup', () => {
    const parse = (statementDate: string) => getCreditCardStatementDetailRequestSchema.safeParse({ params: { accountId: '4', statementDate } });
    expect(parse('2028-02-29').success).toBe(true);
    for (const date of ['2026-02-29', '2026-04-31', '2026-13-01']) {
      expect(parse(date).success).toBe(false);
    }
  });
});

describe('getAccountsForecastRequestSchema', () => {
  it('accepts a single decimal day count and defaults to 30 days when omitted', () => {
    expect(getAccountsForecastRequestSchema.parse({ query: {} }).query.days).toBe(30);
    expect(getAccountsForecastRequestSchema.parse({ query: { days: '90' } }).query.days).toBe(90);
    for (const days of ['3e1', '0x1e', ['30'], '29', '91']) {
      expect(getAccountsForecastRequestSchema.safeParse({ query: { days } }).success).toBe(false);
    }
  });
});

describe('createOfflineAccountRequestSchema', () => {
  const baseBody = { currencyId: 1, currentBalance: 100, name: 'Cash' };

  it('accepts a request without accountTypeId, leaving it undefined', () => {
    const parsed = createOfflineAccountRequestSchema.parse({ body: baseBody });

    expect(parsed.body.accountTypeId).toBeUndefined();
  });

  it('accepts and coerces a numeric-string accountTypeId', () => {
    const parsed = createOfflineAccountRequestSchema.parse({
      body: { ...baseBody, accountTypeId: '3' },
    });

    expect(parsed.body.accountTypeId).toBe(3);
  });

  it('accepts a numeric accountTypeId', () => {
    const parsed = createOfflineAccountRequestSchema.parse({
      body: { ...baseBody, accountTypeId: 3 },
    });

    expect(parsed.body.accountTypeId).toBe(3);
  });

  it('rejects a non-positive-integer accountTypeId', () => {
    expect(() =>
      createOfflineAccountRequestSchema.parse({
        body: { ...baseBody, accountTypeId: 0 },
      }),
    ).toThrow();

    expect(() =>
      createOfflineAccountRequestSchema.parse({
        body: { ...baseBody, accountTypeId: -1 },
      }),
    ).toThrow();

    expect(() =>
      createOfflineAccountRequestSchema.parse({
        body: { ...baseBody, accountTypeId: 'not-a-number' },
      }),
    ).toThrow();
  });

  it('accepts signed decimal opening balances and rejects ambiguous or out-of-range values', () => {
    const parse = (currentBalance: unknown) => createOfflineAccountRequestSchema.safeParse({ body: { ...baseBody, currentBalance } });
    expect(parse(' -25.50 ').data?.body.currentBalance).toBe(-25.5);
    expect(parse(0).data?.body.currentBalance).toBe(0);
    for (const value of ['', ' ', '0x10', -1_000_000_000_000]) {
      expect(parse(value).success).toBe(false);
    }
  });
});

describe('account names', () => {
  it.each(['', '   '])('refuses a blank name on create and on rename (%j)', (name) => {
    expect(createOfflineAccountRequestSchema.safeParse({ body: { currencyId: 1, currentBalance: 0, name } }).success).toBe(false);
    expect(updateAccountRequestSchema.safeParse({ body: { accountName: name }, params: { accountId: 1 } }).success).toBe(false);
  });

  it('saves a name without its surrounding spaces', () => {
    expect(createOfflineAccountRequestSchema.parse({ body: { currencyId: 1, currentBalance: 0, name: '  Cash  ' } }).body.name).toBe('Cash');
    expect(updateAccountRequestSchema.parse({ body: { accountName: ' Savings ' }, params: { accountId: 1 } }).body.accountName).toBe('Savings');
  });
});

describe('getTransactionMerchantsRequestSchema', () => {
  it('defaults and trims merchant search params', () => {
    const parsed = getTransactionMerchantsRequestSchema.parse({
      query: { search: '  Café   Central  ' },
    });

    expect(parsed.query).toEqual({
      limit: 20,
      search: 'Café   Central',
    });
  });

  it('bounds the merchant search limit at fifty', () => {
    expect(() =>
      getTransactionMerchantsRequestSchema.parse({
        query: { limit: '51' },
      }),
    ).toThrow();

    expect(
      getTransactionMerchantsRequestSchema.parse({
        query: { limit: '50' },
      }).query.limit,
    ).toBe(50);
  });
});

describe('transaction OCR model output schema', () => {
  it('accepts valid OCR output', () => {
    expect(
      transactionOCRModelOutputSchema.parse({
        settlementAmount: 12.34,
        settlementCurrency: 'EUR',
        transactionDate: '2026-06-04T12:00:00.000Z',
        transactionMerchantName: 'Coffee Shop',
      }),
    ).toEqual({
      settlementAmount: 12.34,
      settlementCurrency: 'EUR',
      transactionDate: '2026-06-04T12:00:00.000Z',
      transactionMerchantName: 'Coffee Shop',
    });
  });

  it('accepts the date-only transaction date a receipt prints, keeping its calendar day in every time zone', () => {
    const parsed = transactionOCRModelOutputSchema.parse({
      settlementAmount: 8.7,
      settlementCurrency: 'EUR',
      transactionDate: '2026-10-14',
      transactionMerchantName: 'CAFE LISBOA',
    });

    expect(parsed.transactionDate).toBe('2026-10-14T12:00:00.000Z');
  });

  it('accepts a transaction date and time printed without a time zone', () => {
    const parsed = transactionOCRModelOutputSchema.parse({
      settlementAmount: 8.7,
      settlementCurrency: 'EUR',
      transactionDate: '2026-10-14T13:05:00',
      transactionMerchantName: 'CAFE LISBOA',
    });

    expect(parsed.transactionDate.slice(0, 10)).toBe('2026-10-14');
  });

  it('rejects an impossible calendar date', () => {
    expect(() =>
      transactionOCRModelOutputSchema.parse({
        settlementAmount: 8.7,
        settlementCurrency: 'EUR',
        transactionDate: '2026-02-31',
        transactionMerchantName: 'CAFE LISBOA',
      }),
    ).toThrow();
  });

  const receiptWith = (settlementCurrency: string) =>
    transactionOCRModelOutputSchema.parse({ settlementAmount: 8.7, settlementCurrency, transactionDate: '2026-10-14', transactionMerchantName: 'CAFE LISBOA' });

  it.each([['USD', 'USD'], [' usd ', 'USD'], ['US$', 'USD'], ['us$', 'USD'], ['€', 'EUR'], ['£', 'GBP']])('reads the currency %j as %s', (written, code) => {
    expect(receiptWith(written).settlementCurrency).toBe(code);
  });

  // A bare $ or kr is several currencies: the person says which.
  it.each(['', '$', 'kr', 'unknown'])('leaves the currency out when the model answers %j, keeping the rest', (written) => {
    expect(receiptWith(written)).toMatchObject({ settlementAmount: 8.7, settlementCurrency: undefined });
  });

  it('rejects malformed OCR output', () => {
    expect(() =>
      transactionOCRModelOutputSchema.parse({
        extra: 'nope',
        settlementAmount: Number.NaN,
        settlementCurrency: 'eur',
        transactionDate: 'not-a-date',
        transactionMerchantName: { name: 'Coffee Shop' },
      }),
    ).toThrow();
  });
});

describe('transaction booking dates', () => {
  const parse = (transactionDate: unknown) => createTransactionRequestSchema.safeParse({
    body: { settlementAmount: 10, settlementCurrencyId: 1, transactionDate, transactionTypeId: 1 },
    params: { accountId: 1 },
  });

  it('rejects ISO dates and timestamps whose calendar day does not exist', () => {
    for (const date of ['2026-02-29', '2026-02-31T12:30:00+01:00']) {
      expect(parse(date).error?.issues[0]?.path).toEqual(['body', 'transactionDate']);
    }
  });

  it('keeps accepting valid leap days, offset timestamps and epoch milliseconds', () => {
    for (const date of ['2024-02-29', '2024-02-29T12:30:00+01:00', 1709211600000, '1709211600000']) {
      expect(parse(date).data?.body.transactionDate).toEqual(new Date(typeof date === 'string' && /^\d+$/.test(date) ? Number(date) : date));
    }
  });
});

describe('manual and receipt transaction exchange rates', () => {
  it.each([createTransactionRequestSchema, acceptTransactionOCRImportRequestSchema])('requires a positive rate when supplied', (schema) => {
    const body = { accountId: 1, settlementAmount: '10', settlementCurrencyId: 1, transactionDate: '2026-12-01', transactionTypeId: 1 };
    const params = { accountId: 1, transactionOCRImportId: 1 };
    for (const exchangeRate of ['0', '-1']) {
      expect(schema.safeParse({ body: { ...body, exchangeRate }, params }).error?.issues[0]?.path).toEqual(['body', 'exchangeRate']);
    }
    expect(schema.parse({ body: { ...body, exchangeRate: '0.95' }, params }).body.exchangeRate).toBe(0.95);
    expect(schema.parse({ body: { ...body, exchangeRate: '' }, params }).body.exchangeRate).toBeUndefined();
  });
});
