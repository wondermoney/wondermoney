import assert from "node:assert/strict";

import { createTranslator } from "next-intl";
import { expect, test } from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";

import de from "../../messages/de/common.json";
import en from "../../messages/en/common.json";
import es from "../../messages/es/common.json";
import fr from "../../messages/fr/common.json";
import it from "../../messages/it/common.json";
import pt from "../../messages/pt/common.json";
import { transactionTitle } from "./transaction-title";

const messages = { de, en, es, fr, it, pt };
type Fields = Partial<Parameters<typeof transactionTitle>[0]>;

function title(fields: Fields, locale: keyof typeof messages = "en") {
  const t = createTranslator({ locale, messages: messages[locale] });
  return transactionTitle(
    { description: "", ...fields },
    t as unknown as Parameters<typeof transactionTitle>[1],
  );
}
const incoming = { transactionTypeKey: { name: "TRANSFER_IN" } };
const outgoing = { transactionTypeKey: { name: "TRANSFER_OUT" } };
const destination = { type: "account" as const, key: 8, name: "Savings pot" };
const merchant = (name: string) =>
  ({ name }) as Transaction["transactionMerchantKey"];

test.each([
  ["en", "Incoming transfer", "Outgoing transfer", "Transfer to Savings pot"],
  ["pt", "Transferência recebida", "Transferência enviada", "Transferência para Savings pot"],
  ["es", "Transferencia recibida", "Transferencia enviada", "Transferencia a Savings pot"],
  ["it", "Trasferimento in entrata", "Trasferimento in uscita", "Trasferimento a Savings pot"],
  ["fr", "Virement reçu", "Virement émis", "Virement vers Savings pot"],
  ["de", "Eingehende Umbuchung", "Ausgehende Umbuchung", "Umbuchung zu Savings pot"],
] as const)("%s says what a transfer without text is", (locale, into, out, to) => {
  expect(title(incoming, locale)).toBe(into);
  expect(title(outgoing, locale)).toBe(out);
  expect(title({ ...outgoing, transferDestination: destination }, locale)).toBe(to);
});

test("no account is named when the API sends none, as for a member who cannot see it", () => {
  assert.equal(title({ ...outgoing, transferDestination: null }), "Outgoing transfer");
});

test("an account with no name of its own is an unnamed account", () => {
  assert.equal(
    title({ ...outgoing, transferDestination: { ...destination, name: "" } }),
    "Transfer to Unnamed account",
  );
});

test("the merchant always wins, then the description", () => {
  const row = { ...outgoing, transferDestination: destination, description: "July savings" };
  assert.equal(title({ ...row, transactionMerchantKey: merchant("My bank") }), "My bank");
  assert.equal(title({ ...row, transactionMerchantKey: merchant(" ") }), "July savings");
  assert.equal(title({ ...incoming, description: "From Ana" }), "From Ana");
});

test("another row without text has no title", () => {
  assert.equal(title({ transactionTypeKey: { name: "PAYMENT" } }), null);
  assert.equal(title({}), null);
});
