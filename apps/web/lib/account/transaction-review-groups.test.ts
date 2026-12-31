import assert from "node:assert/strict";

import { test } from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";

import {
  getTransactionDisplayName,
  getTransactionReviewBuckets,
  groupTransactionsByMerchant,
} from "./transaction-review-groups";

function merchant(name: string): Transaction["transactionMerchantKey"] {
  return {
    transactionMerchantKey: 1,
    name,
    website: null,
    logoUrl: null,
    resolvedLogoUrl: null,
  };
}

function transaction(
  overrides: Partial<Transaction> & Pick<Transaction, "transactionKey">,
): Transaction {
  const { transactionKey, ...rest } = overrides;

  return {
    transactionKey,
    transactionDate: "2026-06-01T00:00:00.000Z",
    accountKey: {
      accountKey: 1,
      accountName: "Main account",
      currencyKey: { code: "EUR" },
    },
    settlementAmount: -12,
    settlementCurrencyKey: { code: "EUR" },
    appuserSettlementAmount: -12,
    appuserCurrencyKey: { code: "EUR" },
    balance: 100,
    appuserCurrencyBalance: 100,
    appuserTransactionCategories: [],
    transactionMerchantKey: undefined,
    description: "Fallback description",
    descriptionDirty: "Fallback description dirty",
    hidden: false,
    reviewed: false,
    ...rest,
  };
}

const t = (key: string) => key;

test("review buckets split unreviewed transactions by category presence", () => {
  const uncategorized = transaction({ transactionKey: 1 });
  const suggested = transaction({
    transactionKey: 2,
    appuserTransactionCategories: [
      {
        categoryKey: 9,
        name: "Groceries",
        isSystemCategory: true,
        bgColor: "#ffffff",
        textColor: "#000000",
      },
    ],
  });
  const alreadyReviewed = transaction({ transactionKey: 3, reviewed: true });

  const buckets = getTransactionReviewBuckets([
    uncategorized,
    suggested,
    alreadyReviewed,
  ]);

  assert.deepEqual(
    buckets.needsCategory.map((item) => item.transactionKey),
    [1],
  );
  assert.deepEqual(
    buckets.suggestedCategory.map((item) => item.transactionKey),
    [2],
  );
  assert.equal(buckets.totalUnreviewed, 2);
});

test("display name prefers merchant name over dirty description", () => {
  assert.equal(
    getTransactionDisplayName(
      transaction({
        transactionKey: 1,
        transactionMerchantKey: merchant("Continente"),
        descriptionDirty: "CONTINENTE 123",
      }), t,
    ),
    "Continente",
  );
});

test("display name falls back to dirty description and then description", () => {
  assert.equal(
    getTransactionDisplayName(
      transaction({ transactionKey: 1, descriptionDirty: "Dirty value" }), t,
    ),
    "Dirty value",
  );
  assert.equal(
    getTransactionDisplayName(
      transaction({
        transactionKey: 2,
        description: "Clean value",
        descriptionDirty: "",
      }), t,
    ),
    "Clean value",
  );
});

test("display name trims whitespace and falls back to the next candidate", () => {
  assert.equal(
    getTransactionDisplayName(
      transaction({
        transactionKey: 1,
        transactionMerchantKey: merchant("   "),
        descriptionDirty: " Dirty value ",
      }), t,
    ),
    "Dirty value",
  );
  assert.equal(
    getTransactionDisplayName(
      transaction({
        transactionKey: 2,
        transactionMerchantKey: merchant("   "),
        descriptionDirty: "   ",
        description: " Clean value ",
      }), t,
    ),
    "Clean value",
  );
});

test("display name falls back to transaction key when merchant and descriptions are missing", () => {
  assert.equal(
    getTransactionDisplayName(
      transaction({
        transactionKey: 42,
        transactionMerchantKey: undefined,
        descriptionDirty: "",
        description: "",
      }), t,
    ),
    "#42",
  );
});

test("a transfer with no text is named as one instead of by its key", () => {
  assert.equal(
    getTransactionDisplayName(
      transaction({
        transactionKey: 42,
        description: "",
        descriptionDirty: "",
        transactionTypeKey: { name: "TRANSFER_IN" },
      }),
      t,
    ),
    "transferEdit.incoming",
  );
});

test("merchant grouping keeps unknown merchants separate by description", () => {
  const groups = groupTransactionsByMerchant([
    transaction({
      transactionKey: 1,
      transactionMerchantKey: merchant("Spotify"),
      settlementAmount: -7.99,
    }),
    transaction({
      transactionKey: 2,
      transactionMerchantKey: merchant("Spotify"),
      settlementAmount: -7.99,
    }),
    transaction({
      transactionKey: 3,
      transactionMerchantKey: undefined,
      descriptionDirty: "UNKNOWN A",
      settlementAmount: -5,
    }),
  ], t);

  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.label, "Spotify");
  assert.equal(groups[0]?.transactions.length, 2);
  assert.equal(groups[0]?.totalSettlementAmount, -15.98);
});

test("merchant grouping is case-insensitive and sorts larger groups first", () => {
  const groups = groupTransactionsByMerchant([
    transaction({
      transactionKey: 1,
      transactionMerchantKey: merchant("spotify"),
      settlementAmount: -7.99,
    }),
    transaction({
      transactionKey: 2,
      transactionMerchantKey: merchant("Spotify"),
      settlementAmount: -7.99,
    }),
    transaction({
      transactionKey: 3,
      transactionMerchantKey: merchant("Netflix"),
      settlementAmount: -12.99,
    }),
  ], t);

  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.label, "spotify");
  assert.equal(groups[0]?.transactions.length, 2);
  assert.equal(groups[1]?.label, "Netflix");
  assert.equal(groups[1]?.transactions.length, 1);
});

test("merchant grouping splits the same merchant across settlement currencies", () => {
  const groups = groupTransactionsByMerchant([
    transaction({
      transactionKey: 1,
      transactionMerchantKey: merchant("Spotify"),
      settlementAmount: -7.99,
      settlementCurrencyKey: { code: "EUR" },
    }),
    transaction({
      transactionKey: 2,
      transactionMerchantKey: merchant("spotify"),
      settlementAmount: -9.99,
      settlementCurrencyKey: { code: "USD" },
    }),
  ], t);

  assert.equal(groups.length, 2);
  assert.deepEqual(
    groups.map((group) => group.settlementCurrencyCode),
    ["EUR", "USD"],
  );
  assert.deepEqual(
    groups.map((group) => group.totalSettlementAmount),
    [-7.99, -9.99],
  );
});

test("needs-category bucket orders low-confidence (ambiguous) before none/other", () => {
  const buckets = getTransactionReviewBuckets([
    transaction({ transactionKey: 1, categorizationConfidence: "none" }),
    transaction({ transactionKey: 2, categorizationConfidence: "low" }),
    transaction({ transactionKey: 3, categorizationConfidence: null }),
  ]);
  assert.deepEqual(
    buckets.needsCategory.map((entry) => entry.transactionKey),
    [2, 1, 3],
  );
});

test("confirmed transfer legs do not ask for income or expense categories", () => {
  const payment = transaction({ transactionKey: 1 });
  const outgoing = transaction({
    transactionKey: 2,
    transactionTypeKey: { name: "TRANSFER_OUT" },
  });
  const incoming = transaction({
    transactionKey: 3,
    transactionTypeKey: { name: "TRANSFER_IN" },
  });
  const buckets = getTransactionReviewBuckets([payment, outgoing, incoming]);
  assert.deepEqual(
    buckets.needsCategory.map((row) => row.transactionKey),
    [1],
  );
  assert.equal(buckets.totalUnreviewed, 1);
});

test("an entry with a possible match is answered first, even once reviewed, and counted once", () => {
  const matchSuggestion = {
    transactionKey: 90,
    description: "CARD 1234",
    merchantName: null,
    pending: false,
    settlementAmount: -12,
    settlementCurrencyKey: { code: "EUR" },
    transactionDate: "2026-06-02T00:00:00.000Z",
  };
  const buckets = getTransactionReviewBuckets([
    transaction({ transactionKey: 1, matchSuggestion, reviewed: true }),
    transaction({ transactionKey: 2, matchSuggestion }),
    transaction({ transactionKey: 3 }),
    transaction({ transactionKey: 4, reviewed: true }),
  ]);

  assert.deepEqual(
    buckets.possibleMatches.map((row) => row.transactionKey),
    [1, 2],
  );
  assert.deepEqual(
    buckets.needsCategory.map((row) => row.transactionKey),
    [3],
  );
  assert.equal(buckets.totalUnreviewed, 3);
});
