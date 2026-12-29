import assert from "node:assert/strict";

import { test } from "vitest";

import { normalizeAccountsResponse } from "../useAccounts";

const requiredAccountFields = (accountKey: number) => ({
  accountKey,
  currencyKey: { code: "EUR" },
  accountOwnerAppuserKey: { currencyKey: { code: "USD" } },
});

test("normalizes omitted legacy fields and derives source when omitted", () => {
  const response = normalizeAccountsResponse({
    accounts: [
      requiredAccountFields(1),
      {
        ...requiredAccountFields(2),
        refreshedAt: "2026-07-17T10:00:00.000Z",
      },
    ],
  });

  assert.deepEqual(response.accounts[0], {
    ...requiredAccountFields(1),
    accountName: null,
    accountFinancialInstitutionKey: null,
    balance: null,
    appuserCurrencyBalance: null,
    refreshedAt: null,
    balanceDerivedAt: null,
    bankUnavailableSince: null,
    source: "manual",
    accountType: null,
    csvImportFormat: "generic",
    isPrivate: false,
    isOwnedByViewer: false,
    ownerFirstName: null,
    myAccess: "write",
    closed: false,
    isJoint: false,
    ownerAppuserKey: null,
    attribution: { appuserKey: null, displayName: null },
    availableBalance: null,
    appuserCurrencyAvailableBalance: null,
    expectedBalance: null,
    syncStatus: null,
    fxStatus: null,
    fxRateDate: null,
    creditCard: null,
  });
  assert.equal(response.accounts[1].source, "open_banking");
});

test("reads when a balance was derived, and drops an unreadable date", () => {
  const response = normalizeAccountsResponse({
    accounts: [
      { ...requiredAccountFields(1), balanceDerivedAt: "2026-11-20T08:00:00.000Z" },
      { ...requiredAccountFields(2), balanceDerivedAt: "not a date" },
      { ...requiredAccountFields(3), balanceDerivedAt: null },
    ],
  });

  assert.deepEqual(
    response.accounts.map((account) => account.balanceDerivedAt),
    ["2026-11-20T08:00:00.000Z", null, null],
  );
});

test("reads the expected balance, and none it can't show in full or from an older API", () => {
  const entry = {
    amount: -20,
    description: "Lunch",
    merchantName: null,
    transactionDate: "2026-12-28T00:00:00.000Z",
    transactionKey: 31,
  };
  const expected = { balance: 80, appuserCurrencyBalance: 88, entries: [entry] };
  const read = (expectedBalance: unknown) =>
    normalizeAccountsResponse({
      accounts: [{ ...requiredAccountFields(1), expectedBalance }],
    }).accounts[0].expectedBalance;

  assert.deepEqual(read(expected), expected);
  assert.deepEqual(read({ ...expected, appuserCurrencyBalance: null }), {
    ...expected,
    appuserCurrencyBalance: null,
  });
  for (const none of [
    undefined,
    null,
    { ...expected, balance: null },
    { ...expected, entries: [] },
    { ...expected, entries: [entry, { ...entry, amount: "-5" }] },
  ])
    assert.equal(read(none), null);
});

test("reads since when the bank no longer gives access, and reads an older API's silence as none", () => {
  const response = normalizeAccountsResponse({
    accounts: [
      { ...requiredAccountFields(1), bankUnavailableSince: "2026-12-01T06:00:00.000Z" },
      { ...requiredAccountFields(2), bankUnavailableSince: "not a date" },
      { ...requiredAccountFields(3), bankUnavailableSince: null },
      requiredAccountFields(4),
    ],
  });

  assert.deepEqual(
    response.accounts.map((account) => account.bankUnavailableSince),
    ["2026-12-01T06:00:00.000Z", null, null, null],
  );
});

test("reads the caller's access, and derives it for an API that does not send it", () => {
  const response = normalizeAccountsResponse({
    accounts: [
      { ...requiredAccountFields(1), myAccess: "read" },
      { ...requiredAccountFields(2), myAccess: "write" },
      { ...requiredAccountFields(3), isOwnedByViewer: true },
      { ...requiredAccountFields(4) },
      { ...requiredAccountFields(5), myAccess: "admin" },
    ],
  });

  assert.deepEqual(
    response.accounts.map((account) => account.myAccess),
    ["read", "write", "owner", "write", "write"],
  );
});

test("reads whether an account is closed; an API that does not say reads as open", () => {
  const response = normalizeAccountsResponse({
    accounts: [
      { ...requiredAccountFields(1), closed: true },
      { ...requiredAccountFields(2), closed: false },
      requiredAccountFields(3),
    ],
  });

  assert.deepEqual(
    response.accounts.map((account) => account.closed),
    [true, false, false],
  );
});

test("reads whose an account is: its owner, whether it is joint, and its attribution", () => {
  const response = normalizeAccountsResponse({
    accounts: [
      {
        ...requiredAccountFields(1),
        isJoint: false,
        ownerAppuserKey: 7,
        attribution: { appuserKey: 7, displayName: "Ana" },
      },
      {
        ...requiredAccountFields(2),
        isJoint: true,
        ownerAppuserKey: 7,
        attribution: { appuserKey: null, displayName: null },
      },
    ],
  });

  const [own, joint] = response.accounts;
  assert.equal(own.isJoint, false);
  assert.equal(own.ownerAppuserKey, 7);
  assert.deepEqual(own.attribution, { appuserKey: 7, displayName: "Ana" });
  assert.equal(joint.isJoint, true);
  assert.deepEqual(joint.attribution, { appuserKey: null, displayName: null });
});

test("derives transitional source when legacy source is null", () => {
  const response = normalizeAccountsResponse({
    accounts: [
      { ...requiredAccountFields(1), source: null },
      {
        ...requiredAccountFields(2),
        refreshedAt: "2026-07-17T10:00:00.000Z",
        source: null,
      },
    ],
  });

  assert.equal(response.accounts[0].source, "manual");
  assert.equal(response.accounts[1].source, "open_banking");
});

test("normalizes explicit nulls and omitted institution fields", () => {
  const response = normalizeAccountsResponse({
    accounts: [
      {
        ...requiredAccountFields(1),
        accountName: null,
        accountFinancialInstitutionKey: {},
        balance: null,
        appuserCurrencyBalance: null,
        refreshedAt: null,
        source: null,
      },
    ],
  });

  assert.equal(response.accounts[0].accountName, null);
  assert.equal(response.accounts[0].balance, null);
  assert.equal(response.accounts[0].appuserCurrencyBalance, null);
  assert.equal(response.accounts[0].refreshedAt, null);
  assert.deepEqual(response.accounts[0].accountFinancialInstitutionKey, {
    displayName: null,
    logoUrl: null,
  });
});

test("preserves zero balances", () => {
  const response = normalizeAccountsResponse({
    accounts: [
      {
        ...requiredAccountFields(1),
        balance: 0,
        appuserCurrencyBalance: 0,
      },
    ],
  });

  assert.equal(response.accounts[0].balance, 0);
  assert.equal(response.accounts[0].appuserCurrencyBalance, 0);
});

test("canonical source overrides the transitional refreshedAt heuristic", () => {
  const response = normalizeAccountsResponse({
    accounts: [
      {
        ...requiredAccountFields(1),
        refreshedAt: "2026-07-17T10:00:00.000Z",
        source: "manual",
      },
      {
        ...requiredAccountFields(2),
        refreshedAt: null,
        source: "open_banking",
      },
    ],
  });

  assert.equal(response.accounts[0].source, "manual");
  assert.equal(response.accounts[1].source, "open_banking");
});

test("preserves a valid refreshedAt string exactly", () => {
  const refreshedAt = "Fri, 17 Jul 2026 10:00:00 GMT";
  const response = normalizeAccountsResponse({
    accounts: [{ ...requiredAccountFields(1), refreshedAt }],
  });

  assert.equal(response.accounts[0].refreshedAt, refreshedAt);
});

test("preserves server account order", () => {
  const response = normalizeAccountsResponse({
    accounts: [requiredAccountFields(3), requiredAccountFields(1)],
  });

  assert.deepEqual(
    response.accounts.map((account) => account.accountKey),
    [3, 1],
  );
});

test("rejects malformed response envelopes and required fields", () => {
  const malformedResponses = [
    undefined,
    null,
    {},
    { accounts: null },
    { accounts: [{ ...requiredAccountFields(1), accountKey: 0 }] },
    { accounts: [{ ...requiredAccountFields(1), accountKey: 1.5 }] },
    {
      accounts: [{ ...requiredAccountFields(1), currencyKey: { code: "eur" } }],
    },
    {
      accounts: [
        {
          ...requiredAccountFields(1),
          accountOwnerAppuserKey: { currencyKey: { code: "EURO" } },
        },
      ],
    },
  ];

  for (const response of malformedResponses) {
    assert.throws(
      () => normalizeAccountsResponse(response),
      /^Error: Invalid accounts response$/,
    );
  }
});

test("rejects malformed and non-finite balances", () => {
  for (const balance of ["0", Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () =>
        normalizeAccountsResponse({
          accounts: [{ ...requiredAccountFields(1), balance }],
        }),
      /^Error: Invalid accounts response$/,
    );
    assert.throws(
      () =>
        normalizeAccountsResponse({
          accounts: [
            { ...requiredAccountFields(1), appuserCurrencyBalance: balance },
          ],
        }),
      /^Error: Invalid accounts response$/,
    );
  }
});

test("rejects invalid refreshedAt values with a sanitized error", () => {
  for (const refreshedAt of ["", "   ", "not-a-date"]) {
    assert.throws(
      () =>
        normalizeAccountsResponse({
          accounts: [{ ...requiredAccountFields(1), refreshedAt }],
        }),
      /^Error: Invalid accounts response$/,
    );
  }
});

test("rejects present noncanonical sources instead of inferring", () => {
  for (const source of ["legacy-sync", "", { kind: "manual" }]) {
    assert.throws(
      () =>
        normalizeAccountsResponse({
          accounts: [
            {
              ...requiredAccountFields(1),
              refreshedAt: "2026-07-17T10:00:00.000Z",
              source,
            },
          ],
        }),
      /^Error: Invalid accounts response$/,
    );
  }
});

test("keeps the account's CSV import format, reading anything unknown as generic", () => {
  const response = normalizeAccountsResponse({
    accounts: [
      { ...requiredAccountFields(1), csvImportFormat: "bank" },
      { ...requiredAccountFields(2), csvImportFormat: "generic" },
      { ...requiredAccountFields(3), csvImportFormat: "something-new" },
    ],
  });

  assert.deepEqual(
    response.accounts.map((account) => account.csvImportFormat),
    ["bank", "generic", "generic"],
  );
});

test("reads how each balance was converted, and ignores a status it does not know", () => {
  const response = normalizeAccountsResponse({
    accounts: [
      { ...requiredAccountFields(1), fxStatus: "missing", fxRateDate: null },
      {
        ...requiredAccountFields(2),
        fxStatus: "provisional",
        fxRateDate: "2026-01-15",
      },
      { ...requiredAccountFields(3), fxStatus: "guessed" },
    ],
  });

  assert.deepEqual(
    response.accounts.map(({ fxStatus, fxRateDate }) => ({
      fxStatus,
      fxRateDate,
    })),
    [
      { fxStatus: "missing", fxRateDate: null },
      { fxStatus: "provisional", fxRateDate: "2026-01-15" },
      { fxStatus: null, fxRateDate: null },
    ],
  );
});

test("keeps the viewer-currency total balance and completeness when sent by the API", () => {
  const response = normalizeAccountsResponse({
    accounts: [requiredAccountFields(1)],
    currencyCode: "USD",
    totalBalance: 1750,
    completeness: {
      currencyCode: "USD",
      isComplete: false,
      unconvertedAccounts: 1,
      unconvertedCurrencies: ["JPY"],
    },
  });

  assert.equal(response.currencyCode, "USD");
  assert.equal(response.totalBalance, 1750);
  assert.deepEqual(response.completeness, {
    currencyCode: "USD",
    isComplete: false,
    unconvertedAccounts: 1,
    unconvertedCurrencies: ["JPY"],
  });
});

test("preserves null totalBalance and ignores malformed summary fields from older servers", () => {
  const response = normalizeAccountsResponse({
    accounts: [requiredAccountFields(1)],
    currencyCode: "bad",
    totalBalance: null,
    completeness: { currencyCode: "USD", isComplete: "yes" },
  });

  assert.equal(response.currencyCode, undefined);
  assert.equal(response.totalBalance, null);
  assert.equal(response.completeness, undefined);
});
