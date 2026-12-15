// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import PortfolioTransactionsTable from "./PortfolioTransactionsTable";

vi.mock("@/components/ui/Table", () => ({
  Table: ({ data, serverTotal }: { data: unknown[]; serverTotal?: number }) => (
    <p>{`${data.length} of ${serverTotal}`}</p>
  ),
}));
vi.mock("@/lib/privacy/useFormatQuantity", () => ({
  useFormatQuantity: () => String,
}));
vi.mock("@/lib/utils/useFormatCurrency", () => ({
  useFormatCurrency: () => String,
}));
vi.mock("../FinancialAssetLogo", () => ({ FinancialAssetLogo: () => null }));
vi.mock("./PortfolioTransactionEditModal", () => ({ default: () => null }));
vi.mock("./PortfolioTransactionDeleteModal", () => ({ default: () => null }));
vi.mock("../ui/dialog-responsive", () => ({
  DrawerDialog: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("../ui/sheet", () => {
  const Part = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    Sheet: Part,
    SheetContent: Part,
    SheetFooter: Part,
    SheetHeader: Part,
    SheetTitle: Part,
    SheetTrigger: Part,
  };
});
vi.mock("../ui/combobox-multi", () => ({
  ComboBoxMulti: ({
    options,
    onSelect,
  }: {
    options: { value: string; label: string }[];
    onSelect: (values: { value: string; label: string }[]) => void;
  }) => (
    <div>
      {options.map((option) => (
        <button key={option.value} onClick={() => onSelect([option])}>
          {option.label}
        </button>
      ))}
    </div>
  ),
}));
afterEach(cleanup);

test("keeps filtered server totals and selects sold assets by ID with exchange labels", async () => {
  const onTickerFilterChange = vi.fn();
  const onTypeFilterChange = vi.fn();
  const onPortfolioFilterChange = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PortfolioTransactionsTable
        transactions={[]}
        serverTotal={120}
        typeFilter={["BUY"]}
        onTickerFilterChange={onTickerFilterChange}
        onTypeFilterChange={onTypeFilterChange}
        onPortfolioFilterChange={onPortfolioFilterChange}
        tickerChoices={[
          { financialAssetKey: 8, symbol: "SAME", exchange: "XNAS" },
          { financialAssetKey: 9, symbol: "SAME", exchange: "XLON" },
        ]}
        portfolioChoices={[{ portfolioKey: 7, name: "Pension" }]}
      />
    </NextIntlClientProvider>,
  );
  assert.ok(screen.getByText("0 of 120"));
  assert.ok(screen.getAllByRole("button", { name: "SAME · XNAS" }).length);
  await userEvent.click(
    screen.getAllByRole("button", { name: "SAME · XLON" })[0]!,
  );
  assert.deepEqual(onTickerFilterChange.mock.calls[0], [["9"]]);
  await userEvent.click(
    screen.getAllByRole("button", { name: messages.offer })[0]!,
  );
  assert.deepEqual(onTypeFilterChange.mock.calls[0], [["OFFER"]]);
  await userEvent.click(screen.getAllByRole("button", { name: "Pension" })[0]!);
  assert.deepEqual(onPortfolioFilterChange.mock.calls[0], [["7"]]);
});
