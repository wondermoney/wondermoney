// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import de from "../../messages/de/common.json";
import en from "../../messages/en/common.json";
import es from "../../messages/es/common.json";
import fr from "../../messages/fr/common.json";
import itMessages from "../../messages/it/common.json";
import pt from "../../messages/pt/common.json";
import AssignMoneyDialog from "./AssignMoneyDialog";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: api }));

/** What the household can assign, by the currency asked for; its main currency is USD. */
let pool: Record<
  string,
  {
    availableToAssign: number;
    exchangeRateMissing?: boolean;
    isComplete: boolean;
  }
>;
let client: QueryClient;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.get.mockImplementation(
    async (_path: string, config?: { params?: { currency?: string } }) => ({
      data: {
        unconvertedAccounts: 0,
        ...pool[config?.params?.currency ?? "USD"],
      },
    }),
  );
  api.post.mockResolvedValue({ data: {} });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const open = (currencyCode: string, locale = "en", messages: typeof en = en) =>
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale={locale}
        messages={messages}
        timeZone="UTC"
      >
        <AssignMoneyDialog
          currencyCode={currencyCode}
          goalKey={3}
          isOpen
          onOpenChange={() => {}}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
const text = () => document.body.textContent?.replace(/\s+/g, " ");

it("offers and takes what is available in the goal's currency, not the main one", async () => {
  pool = {
    EUR: { availableToAssign: 892.85, isComplete: true },
    USD: { availableToAssign: 1000, isComplete: true },
  };
  open("EUR");
  await waitFor(() => expect(text()).toContain("€892.85"));
  expect(text()).not.toContain("1,000");
  expect(text()).not.toContain("exchange rate");

  await userEvent.type(screen.getByRole("textbox"), "892.86");
  await userEvent.click(screen.getByRole("button", { name: en.submit }));
  await screen.findByText(
    en.goals["assign-money-insufficient"].replace("{amount}", "€892.85"),
  );
  expect(api.post).not.toHaveBeenCalled();

  await userEvent.clear(screen.getByRole("textbox"));
  await userEvent.type(screen.getByRole("textbox"), "892.85");
  await userEvent.click(screen.getByRole("button", { name: en.submit }));
  await waitFor(() =>
    expect(api.post.mock.calls).toEqual([
      [
        "/v1/goals/3/assign",
        { amount: 892.85, currency: "EUR" },
        expect.anything(),
      ],
    ]),
  );
});

it("does not blame an exchange rate for an account without a balance", async () => {
  pool = {
    EUR: {
      availableToAssign: 1000,
      exchangeRateMissing: false,
      isComplete: false,
    },
  };
  open("EUR");
  await waitFor(() => expect(text()).toContain("€1,000.00"));
  expect(text()).not.toContain("exchange rate");
});

it.each([
  ["en", en],
  ["pt", pt as unknown as typeof en],
  ["es", es as unknown as typeof en],
  ["fr", fr as unknown as typeof en],
  ["de", de as unknown as typeof en],
  ["it", itMessages as unknown as typeof en],
] as const)(
  "says in %s that an exchange rate is missing",
  async (locale, messages) => {
    pool = {
      KWD: {
        availableToAssign: 0,
        exchangeRateMissing: true,
        isComplete: false,
      },
    };
    open("KWD", locale, messages);
    expect(
      await screen.findByText(
        messages.goals["assign-money-no-rate"].replace("{currency}", "KWD"),
      ),
    ).toBeTruthy();
  },
);
