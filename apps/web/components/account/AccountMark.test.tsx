// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Briefcase } from "lucide-react";
import { afterEach, expect, test } from "vitest";

import { AccountMark } from "./AccountMark";

afterEach(cleanup);

test.each([
  ["CHECKING", "landmark"],
  [" savings ", "piggy-bank"],
  ["INVESTMENT", "chart-line"],
  ["MORTGAGE", "house"],
  ["CREDIT_CARD", "credit-card"],
  ["LOAN", "hand-coins"],
  ["OTHER", "landmark"],
])("matches the native icon for a manual %s account", (accountType, icon) => {
  const account = { accountType, accountFinancialInstitutionKey: null };
  const { container } = render(
    <AccountMark account={account} label="Everyday" />,
  );
  expect(container.querySelector(".lucide-" + icon)).toBeTruthy();
});

test("shows the institution logo and falls back to bank initials on error", () => {
  const account = {
    accountFinancialInstitutionKey: {
      displayName: "Caixa Geral",
      logoUrl: "/bank.png",
    },
  };
  render(<AccountMark account={account} label="Everyday" />);
  fireEvent.error(screen.getByRole("img", { name: "Caixa Geral" }));
  expect(screen.getByText("CG")).toBeTruthy();
});

test("preserves explicit icons for other row types", () => {
  const { container } = render(
    <AccountMark label="Investments" fallbackIcon={Briefcase} />,
  );
  expect(container.querySelector(".lucide-briefcase")).toBeTruthy();
});
