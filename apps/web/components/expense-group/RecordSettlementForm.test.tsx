// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, beforeEach, test, vi } from "vitest";

import type {
  ExpenseGroup,
  ExpenseGroupMember,
  SettlementSuggestion,
} from "@/lib/api/expense-group/types";
import { formatDateInputValue } from "@/lib/loans/calendar-day";

import enCommon from "../../messages/en/common.json";
import enExpenseGroups from "../../messages/en/expense-groups.json";
import enTransactions from "../../messages/en/transactions.json";
import {
  RecordSettlementForm,
  type SettlementPrefill,
} from "./RecordSettlementForm";

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

afterEach(cleanup);

const member = (
  expenseGroupMemberKey: number,
  name: string,
  overrides: Partial<ExpenseGroupMember> = {},
): ExpenseGroupMember => ({
  expenseGroupMemberKey,
  name,
  email: null,
  appuserKey: null,
  isHouseholdMember: false,
  isYou: false,
  position: expenseGroupMemberKey,
  ...overrides,
});

const ana = member(1, "Ana", {
  appuserKey: 10,
  isHouseholdMember: true,
  isYou: true,
});
const rui = member(2, "Rui", { appuserKey: 11, isHouseholdMember: true });
const sam = member(3, "Sam");

const trip: ExpenseGroup = {
  expenseGroupKey: 4,
  name: "Lisbon trip",
  currencyCode: "EUR",
  archived: false,
  createdAt: "2026-11-01T00:00:00.000Z",
  members: [ana, rui, sam],
  yourBalances: [],
};

const transfer: SettlementSuggestion = {
  transactionKey: 55,
  description: "Transfer from Sam",
  merchantName: null,
  transactionDate: "2026-11-03T00:00:00.000Z",
  settlementAmount: 40,
  currencyCode: "EUR",
  accountKey: 1,
  accountName: "Current account",
  remainingAmount: 40,
};

let suggestions: SettlementSuggestion[];

beforeEach(() => {
  vi.clearAllMocks();
  suggestions = [transfer];
  apiMock.get.mockImplementation(async (url: string) => {
    if (url === "/v1/account/currencies") {
      return {
        data: {
          currencies: [
            { code: "JPY", currencyKey: 88, description: "Yen" },
            { currencyKey: 1, code: "EUR", description: "Euro" },
            { currencyKey: 2, code: "USD", description: "US dollar" },
          ],
        },
      };
    }
    if (url === "/v1/expense-groups/4/settlements/suggestions") {
      return { data: { suggestions } };
    }
    throw new Error(`unexpected GET ${url}`);
  });
});

function renderForm(prefill: SettlementPrefill | null = null) {
  const onDone = vi.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider
        locale="en"
        messages={{ ...enCommon, ...enTransactions, ...enExpenseGroups }}
      >
        <RecordSettlementForm
          group={trip}
          prefill={prefill}
          onDone={onDone}
          onCancel={() => {}}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { onDone };
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

const select = (name: string) => screen.getByRole("combobox", { name });
const pickOption = async (
  user: ReturnType<typeof userEvent.setup>,
  field: string,
  optionLabel: string | RegExp,
) => {
  await user.click(select(field));
  await user.click(await screen.findByRole("option", { name: optionLabel }));
};
const amountField = () =>
  screen.getByRole("textbox", { name: "Amount" }) as HTMLInputElement;
const submit = () => screen.getByRole("button", { name: "Record settlement" });

test.each(["-20", "1000000%"])(
  "does not turn %s into a positive payment",
  async (input) => {
    const user = userEvent.setup();
    renderForm({
      fromMemberKey: 3,
      toMemberKey: 1,
      amount: 20,
      currencyCode: "EUR",
    });
    await user.clear(amountField());
    await user.type(amountField(), input);
    await user.click(submit());

    assert.ok(
      screen.getByText(
        enExpenseGroups.expenseGroups.settlement["amount-invalid"],
      ),
    );
    assert.equal(apiMock.post.mock.calls.length, 0);
  },
);

test("hides transactions from the previous currency while new suggestions load", async () => {
  const user = userEvent.setup();
  renderForm({
    fromMemberKey: 3,
    toMemberKey: 1,
    amount: 20,
    currencyCode: "EUR",
  });
  await screen.findByRole("button", { name: /Transfer from Sam/ });
  type SuggestionResponse = { data: { suggestions: SettlementSuggestion[] } };
  let resolve!: (value: SuggestionResponse) => void;
  const promise = new Promise<SuggestionResponse>((complete) => {
    resolve = complete;
  });
  apiMock.get.mockReturnValueOnce(promise);

  await pickOption(user, "Currency", /^USD /);
  assert.equal(
    screen.queryByRole("button", { name: /Transfer from Sam/ }),
    null,
  );

  resolve({
    data: {
      suggestions: [
        {
          ...transfer,
          description: "Dollar payment",
          currencyCode: "USD",
          transactionKey: 56,
        },
      ],
    },
  });
  assert.ok(await screen.findByRole("button", { name: /Dollar payment/ }));
});

test("records a suggested payment, prefilled, linked to the money that came in", async () => {
  const user = userEvent.setup();
  apiMock.post.mockResolvedValue({ data: { settlement: {} } });
  const { onDone } = renderForm({
    fromMemberKey: 3,
    toMemberKey: 1,
    amount: 25,
    currencyCode: "EUR",
  });

  assert.equal(select("From").textContent, "Sam");
  assert.equal(select("To").textContent, "Ana");
  assert.equal(amountField().value, "25");
  assert.equal(select("Currency").textContent, "EUR");
  assert.equal(
    (screen.getByLabelText("Date") as HTMLInputElement).value,
    formatDateInputValue(new Date()),
  );

  // Sam is outside the household and Ana in it: the transaction can be linked.
  const candidate = await screen.findByRole("button", {
    name: /Transfer from Sam/,
  });
  await waitFor(() =>
    assert.deepEqual(apiMock.get.mock.calls.at(-1), [
      "/v1/expense-groups/4/settlements/suggestions",
      {
        params: {
          fromMemberId: 3,
          toMemberId: 1,
          currencyCode: "EUR",
          search: undefined,
          limit: 20,
        },
      },
    ]),
  );
  await user.click(candidate);
  assert.equal(candidate.getAttribute("aria-pressed"), "true");
  await user.type(screen.getByLabelText("Notes (optional)"), "Dinner");

  await user.click(submit());

  await waitFor(() => assert.equal(apiMock.post.mock.calls.length, 1));
  assert.deepEqual(apiMock.post.mock.calls[0]!.slice(0, 2), [
    "/v1/expense-groups/4/settlements",
    {
      fromMemberId: 3,
      toMemberId: 1,
      amount: 25,
      settledOn: formatDateInputValue(new Date()),
      currencyCode: "EUR",
      notes: "Dinner",
      transactionId: 55,
    },
  ]);
  await waitFor(() => assert.equal(onDone.mock.calls.length, 1));
  assert.deepEqual(toastMock.success.mock.calls[0], ["Settlement recorded"]);
});

test("a blank form defaults to the group's currency, and links nothing between household members", async () => {
  const user = userEvent.setup();
  apiMock.post.mockResolvedValue({ data: { settlement: {} } });
  renderForm();

  assert.equal(select("From").textContent, "Ana");
  assert.equal(select("To").textContent, "Rui");
  assert.equal(select("Currency").textContent, "EUR");
  // Ana and Rui are both of the household: no money crossed its edge.
  assert.equal(
    screen.queryByText("Link a transaction (optional)") === null,
    true,
  );

  await user.type(amountField(), "12.5");
  await user.click(submit());

  await waitFor(() => assert.equal(apiMock.post.mock.calls.length, 1));
  assert.deepEqual(apiMock.post.mock.calls[0]![1], {
    fromMemberId: 1,
    toMemberId: 2,
    amount: 12.5,
    settledOn: formatDateInputValue(new Date()),
    currencyCode: "EUR",
    notes: null,
    transactionId: null,
  });
  // No suggestions were asked for.
  assert.equal(
    apiMock.get.mock.calls.some(([url]) =>
      String(url).includes("/suggestions"),
    ),
    false,
  );
});

test("a sum is recorded in the decimals of the currency picked after it", async () => {
  const user = userEvent.setup();
  apiMock.post.mockResolvedValue({ data: { settlement: {} } });
  renderForm();

  await user.type(amountField(), "100/3");
  await pickOption(user, "Currency", /^JPY /);
  assert.equal(amountField().value, "33");
  await user.click(submit());

  await waitFor(() => assert.equal(apiMock.post.mock.calls.length, 1));
  const body = apiMock.post.mock.calls[0]![1] as Record<string, unknown>;
  assert.equal(body.amount, 33);
  assert.equal(body.currencyCode, "JPY");
});

test("blocks a payment above the linked transaction's remaining amount", async () => {
  const user = userEvent.setup();
  suggestions = [{ ...transfer, remainingAmount: 25 }];
  apiMock.post.mockResolvedValue({ data: { settlement: {} } });
  renderForm({
    fromMemberKey: 3,
    toMemberKey: 1,
    amount: 40,
    currencyCode: "EUR",
  });

  await user.click(await screen.findByRole("button", { name: /Transfer from Sam/ }));
  await user.click(submit());
  assert.equal(apiMock.post.mock.calls.length, 0);
  assert.ok(screen.getByText(enExpenseGroups.expenseGroups.errors["amount-exceeded"]));

  await user.clear(amountField());
  await user.type(amountField(), "25");
  await user.click(submit());
  await waitFor(() => assert.equal(apiMock.post.mock.calls.length, 1));
  assert.equal(apiMock.post.mock.calls[0]![1].amount, 25);
});

test("choosing another person drops the linked transaction", async () => {
  const user = userEvent.setup();
  renderForm({
    fromMemberKey: 3,
    toMemberKey: 1,
    amount: 25,
    currencyCode: "EUR",
  });

  const candidate = await screen.findByRole("button", {
    name: /Transfer from Sam/,
  });
  await user.click(candidate);
  await pickOption(user, "To", "Rui");
  // Sam to Rui still crosses the edge; the list is asked again for them, nothing chosen.
  await waitFor(() =>
    assert.equal(
      screen
        .getByRole("button", { name: /Transfer from Sam/ })
        .getAttribute("aria-pressed"),
      "false",
    ),
  );
});

test("the same person on both sides, or no amount, is not sent", async () => {
  const user = userEvent.setup();
  renderForm();

  await pickOption(user, "To", "Ana");
  await user.click(submit());

  assert.ok(screen.getByText("Choose two different people."));
  assert.ok(screen.getByText(/Enter an amount above zero/));
  assert.equal(apiMock.post.mock.calls.length, 0);
});

test("a refusal from the API is said in the form", async () => {
  const user = userEvent.setup();
  apiMock.post.mockRejectedValue({
    response: { status: 400, data: { code: "expense_group_amount_exceeded" } },
  });
  const { onDone } = renderForm({
    fromMemberKey: 3,
    toMemberKey: 1,
    amount: 25,
    currencyCode: "EUR",
  });
  await user.click(
    await screen.findByRole("button", { name: /Transfer from Sam/ }),
  );
  await user.click(submit());

  const alert = await screen.findByRole("alert");
  assert.equal(
    alert.textContent,
    "That is more than what is left to link on the transaction.",
  );
  assert.equal(onDone.mock.calls.length, 0);
});
