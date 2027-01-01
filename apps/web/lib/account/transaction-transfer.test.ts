import assert from "node:assert/strict";

import { test } from "vitest";

import {
  buildTransferEdit,
  decodeTransferDestination,
  encodeTransferDestination,
  transferDestinationName,
  transferRefusalKey,
} from "./transaction-transfer";

const payment = {
  amount: -250,
  transactionType: "PAYMENT",
  transferDestination: null,
};

test("marking an outgoing payment as a transfer sends TRANSFER_OUT and its destination", () => {
  assert.deepEqual(
    buildTransferEdit(payment, {
      transfer: true,
      destination: { type: "portfolio", key: 7 },
    }),
    {
      transactionType: "TRANSFER_OUT",
      transferDestination: { type: "portfolio", key: 7 },
    },
  );
});

test("marking a deposit as a transfer sends TRANSFER_IN and no destination", () => {
  assert.deepEqual(
    buildTransferEdit(
      { amount: 100, transactionType: "DEPOSIT", transferDestination: null },
      { transfer: true, destination: { type: "account", key: 3 } },
    ),
    { transactionType: "TRANSFER_IN" },
  );
});

test("undoing a transfer goes back to the type of its direction", () => {
  assert.deepEqual(
    buildTransferEdit(
      {
        amount: -250,
        transactionType: "TRANSFER_OUT",
        transferDestination: { type: "goal", key: 2 },
      },
      { transfer: false, destination: null },
    ),
    { transactionType: "PAYMENT" },
  );
});

test("an unchanged row sends nothing; a new destination alone is sent alone", () => {
  const transfer = {
    amount: -250,
    transactionType: "TRANSFER_OUT",
    transferDestination: { type: "account" as const, key: 4 },
  };
  assert.deepEqual(
    buildTransferEdit(transfer, {
      transfer: true,
      destination: { type: "account", key: 4 },
    }),
    {},
  );
  assert.deepEqual(
    buildTransferEdit(transfer, { transfer: true, destination: null }),
    { transferDestination: null },
  );
  assert.deepEqual(
    buildTransferEdit(payment, { transfer: false, destination: null }),
    {},
  );
});

test("destinations round-trip through a select value", () => {
  assert.deepEqual(
    decodeTransferDestination(
      encodeTransferDestination({ type: "goal", key: 9 }),
    ),
    { type: "goal", key: 9 },
  );
  assert.equal(encodeTransferDestination(null), "none");
  assert.equal(decodeTransferDestination("none"), null);
  assert.equal(decodeTransferDestination("broker:1"), null);
});

test("an account destination with no name shows the unnamed label, never an empty one", () => {
  assert.equal(
    transferDestinationName(
      { type: "account", key: 3, name: "" },
      "Unnamed account",
    ),
    "Unnamed account",
  );
  assert.equal(
    transferDestinationName(
      { type: "account", key: 3, name: "  " },
      "Unnamed account",
    ),
    "Unnamed account",
  );
  assert.equal(
    transferDestinationName(
      { type: "account", key: 3, name: "Example Bank" },
      "Unnamed account",
    ),
    "Example Bank",
  );
  assert.equal(
    transferDestinationName(
      { type: "goal", key: 4, name: "Holiday" },
      "Unnamed account",
    ),
    "Holiday",
  );
});

test("a refused destination has its own message, and any other error none", () => {
  const refusal = (code?: string) => ({ response: { data: { code } } });
  for (const [code, key] of [
    ["transfer_already_linked", "alreadyLinked"],
    ["transfer_destination_not_manual", "notManual"],
    ["transfer_destination_not_found", "notFound"],
    ["transfer_match_review", "ambiguous"],
    ["not_found", null],
    ["a_code_from_a_newer_server", null],
    [undefined, null],
  ] as const) {
    assert.equal(transferRefusalKey(refusal(code)), key);
  }
  assert.equal(transferRefusalKey(new Error("Network Error")), null);
});
