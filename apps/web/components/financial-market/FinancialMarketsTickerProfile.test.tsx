// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import messages from "../../messages/de/common.json";
import enMessages from "../../messages/en/common.json";
import FinancialMarketsTickerProfile from "./FinancialMarketsTickerProfile";

let company: Record<string, unknown> | null;
vi.mock("@/lib/api/financial-markets/useTickerInfo", () => ({
  default: () => ({ data: { companyInformation: company } }),
}));

afterEach(cleanup);

const renderProfile = () =>
  render(
    <NextIntlClientProvider locale="de" messages={messages} timeZone="UTC">
      <FinancialMarketsTickerProfile ticker="ACME" />
    </NextIntlClientProvider>,
  );

it("lists the facts it has, in the app's language", () => {
  company = {
    employees: 21367,
    industry: "Example Goods",
    sector: null,
    website: "https://www.example.test/",
  };
  renderProfile();

  expect(
    screen.getByRole("heading", { name: messages["about-the-company"] }),
  ).toBeTruthy();
  expect(screen.getByText("21.367")).toBeTruthy();
  expect(screen.getByText("example.test")).toBeTruthy();
  // No row for what isn't known.
  expect(screen.queryByText(messages.sector)).toBeNull();
});

it("gives the number of employees in full in English", () => {
  company = { employees: 21367 };
  render(
    <NextIntlClientProvider locale="en" messages={enMessages} timeZone="UTC">
      <FinancialMarketsTickerProfile ticker="ACME" />
    </NextIntlClientProvider>,
  );
  expect(screen.getByText("21,367")).toBeTruthy();
});

it.each([
  ["an unknown company", null],
  [
    "a company without a profile",
    { employees: null, industry: "", sector: null, website: null },
  ],
])("is left out for %s", (_name, information) => {
  company = information;
  expect(renderProfile().container.textContent).toBe("");
});
