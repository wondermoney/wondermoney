// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import commonMessages from "../../messages/en/common.json";
import AccountsTransactionsEmptyState from "./AccountsTransactionsEmptyState";
import { FirstTransactionsActions } from "./FirstTransactionsActions";

/*
 * An empty transactions page that says a statement can be imported offers the import beside
 * adding by hand, when the server takes statement files.
 */

const h = vi.hoisted(() => ({ importAvailable: true }));

vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: { accounts: [], currencyCode: "EUR" },
    isPending: false,
  }),
}));
vi.mock("@/components/account/StatementImportFlow", () => ({
  useStatementImportAvailable: () => h.importAvailable,
}));

afterEach(() => {
  cleanup();
  h.importAvailable = true;
});

function renderIntl(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      {node}
    </NextIntlClientProvider>,
  );
}

test("the empty transactions page offers importing a statement beside adding the first transaction", async () => {
  const onImport = vi.fn();
  const onAddTransaction = vi.fn();
  renderIntl(
    <AccountsTransactionsEmptyState
      onAddAccount={() => {}}
      onAddTransaction={onAddTransaction}
      onImport={onImport}
    />,
  );

  await userEvent.click(
    screen.getByRole("button", { name: "Import a statement" }),
  );
  assert.equal(onImport.mock.calls.length, 1);
  await userEvent.click(
    screen.getByRole("button", { name: "Add your first transaction" }),
  );
  assert.equal(onAddTransaction.mock.calls.length, 1);
});

test("a server that takes no statement files offers no import", () => {
  h.importAvailable = false;
  renderIntl(
    <AccountsTransactionsEmptyState
      onAddAccount={() => {}}
      onAddTransaction={() => {}}
      onImport={() => {}}
    />,
  );

  assert.equal(
    screen.queryByRole("button", { name: "Import a statement" }),
    null,
  );
  screen.getByRole("button", { name: "Add your first transaction" });
});

test("with no account yet, the page asks for one first", () => {
  renderIntl(
    <AccountsTransactionsEmptyState
      onAddAccount={() => {}}
      onAddTransaction={() => {}}
      onImport={() => {}}
      noAccounts
    />,
  );

  const action = screen.getByRole("button", { name: "Add Your First Account" });
  const preview = screen.getByRole("table");
  assert.ok(
    action.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
  const headers = screen
    .getAllByRole("columnheader")
    .map((header) => header.textContent);
  const rows = [...preview.querySelectorAll("tbody tr")];
  assert.ok(rows.length > 0);
  for (const row of rows) {
    // When columns stack, every value keeps the label of its desktop column.
    const labels = [...row.querySelectorAll("td")].map(
      (cell) => cell.querySelector('[aria-hidden="true"]')?.textContent,
    );
    assert.deepEqual(labels, headers);
  }
  assert.equal(
    screen.queryByRole("button", { name: "Import a statement" }),
    null,
  );
});

test("an account's first transactions: add one, or import a statement", async () => {
  const onAdd = vi.fn();
  const onImport = vi.fn();
  renderIntl(<FirstTransactionsActions onAdd={onAdd} onImport={onImport} />);

  await userEvent.click(
    screen.getByRole("button", { name: "Add transaction" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Import a statement" }),
  );
  assert.equal(onAdd.mock.calls.length, 1);
  assert.equal(onImport.mock.calls.length, 1);
});
