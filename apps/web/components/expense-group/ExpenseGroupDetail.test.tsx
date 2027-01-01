// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, beforeEach, test, vi } from "vitest";

import type {
  CurrencyBalances,
  ExpenseGroup,
  GroupSettlement,
} from "@/lib/api/expense-group/types";

import enCommon from "../../messages/en/common.json";
import enExpenseGroups from "../../messages/en/expense-groups.json";
import enTransactions from "../../messages/en/transactions.json";
import { ExpenseGroupDetail } from "./ExpenseGroupDetail";

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...props }: { href: string; children: never }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
const viewer = vi.hoisted(() => ({ value: false }));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: viewer.value,
    canWrite: !viewer.value,
  }),
}));

afterEach(cleanup);

beforeAll(() => {
  // Radix Select asks for pointer capture and scrolls the options, which jsdom lacks.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
  // DrawerDialog picks a dialog on wide screens.
  window.matchMedia ??= (query: string) =>
    ({
      addEventListener() {},
      matches: true,
      media: query,
      removeEventListener() {},
    }) as unknown as MediaQueryList;
});

const trip: ExpenseGroup = {
  expenseGroupKey: 4,
  name: "Lisbon trip",
  currencyCode: "EUR",
  archived: false,
  createdAt: "2026-11-01T00:00:00.000Z",
  members: [
    {
      expenseGroupMemberKey: 1,
      name: "Ana",
      email: null,
      appuserKey: 10,
      isHouseholdMember: true,
      isYou: true,
      position: 0,
    },
  ],
  yourBalances: [],
};

let group: ExpenseGroup;
let settlements: GroupSettlement[];
let balances: CurrencyBalances[];
let expenses: unknown[];

beforeEach(() => {
  vi.clearAllMocks();
  viewer.value = false;
  group = trip;
  settlements = [];
  balances = [];
  expenses = [];
  apiMock.get.mockImplementation(async (url: string) => {
    switch (url) {
      case "/v1/expense-groups/4":
        return { data: { group } };
      case "/v1/expense-groups/4/balances":
        return { data: { currencies: balances } };
      case "/v1/expense-groups/4/shares":
        return { data: { expenses } };
      case "/v1/expense-groups/4/settlements":
        return { data: { settlements } };
      case "/v1/account/currencies":
        return {
          data: {
            currencies: [
              { currencyKey: 1, code: "EUR", description: "Euro" },
              { currencyKey: 2, code: "USD", description: "US dollar" },
            ],
          },
        };
      case "/v1/category":
        return {
          data: {
            categories: [
              {
                categoryKey: 3,
                name: "WELLNESS",
                isSystemCategory: true,
                bgColor: "#99f6e4",
                childCategory: [],
              },
            ],
          },
        };
      case "/v1/household":
        return {
          data: {
            members: [
              {
                appuserKey: 11,
                emailAddress: "rui@example.com",
                firstName: "Rui",
                lastName: "Costa Lima",
                role: "member",
              },
            ],
          },
        };
      default:
        throw new Error(`unexpected GET ${url}`);
    }
  });
});

function renderDetail() {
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
        <ExpenseGroupDetail groupId={4} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

test("a reduced settlement shows the recorded and applied amounts", async () => {
  group = {
    ...trip,
    members: [
      ...trip.members,
      {
        ...trip.members[0]!,
        expenseGroupMemberKey: 2,
        name: "Sam",
        isYou: false,
      },
    ],
  };
  settlements = [
    {
      amount: 20,
      appliedAmount: 12.5,
      createdAt: trip.createdAt,
      currencyCode: "EUR",
      expenseGroupKey: 4,
      expenseGroupSettlementKey: 3,
      fromMemberKey: 2,
      isLinked: true,
      notes: null,
      settledOn: "2026-11-03",
      toMemberKey: 1,
      transaction: null,
    },
  ];
  renderDetail();

  const row = (await screen.findByText("Sam to Ana")).closest("li");
  assert.match(row?.textContent ?? "", /Recorded €20\.00/);
  assert.match(row?.textContent ?? "", /€12\.50/);
});

test("a writer renames the group, and the page shows the saved name", async () => {
  const user = userEvent.setup();
  apiMock.patch.mockImplementation(async (_url: string, body: object) => {
    group = { ...group, ...body };
    return { data: { group } };
  });
  renderDetail();

  await screen.findByRole("heading", { name: "Lisbon trip" });
  await user.click(screen.getByRole("button", { name: enCommon.actions }));
  await user.click(screen.getByRole("menuitem", { name: "Edit group" }));

  const dialog = await screen.findByRole("dialog", { name: "Edit group" });
  const name = screen.getByRole("textbox", {
    name: "Name",
  }) as HTMLInputElement;
  assert.ok(dialog.contains(name));
  await user.clear(name);
  await user.type(name, "Porto trip");
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() =>
    assert.deepEqual(apiMock.patch.mock.calls[0], [
      "/v1/expense-groups/4",
      { name: "Porto trip" },
    ]),
  );
  // The group is fetched again, as after every group write.
  await screen.findByRole("heading", { name: "Porto trip" });
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
});

const inUse = Object.assign(new Error("in use"), {
  isAxiosError: true,
  response: { status: 409, data: { code: "expense_group_member_in_use" } },
});

test("the reader is asked to leave as themselves, and stays on the group's page", async () => {
  const user = userEvent.setup();
  apiMock.delete.mockResolvedValue({ data: {} });
  renderDetail();

  await user.click(await screen.findByRole("button", { name: "Leave group" }));
  const dialog = await screen.findByRole("alertdialog", {
    name: "Leave this group?",
  });
  assert.match(
    dialog.textContent ?? "",
    /You cannot leave while you have shared expenses or settlements in it\./,
  );
  await user.click(within(dialog).getByRole("button", { name: "Leave group" }));

  await waitFor(() =>
    assert.deepEqual(toastMock.success.mock.calls, [["You left the group"]]),
  );
  assert.equal(
    apiMock.delete.mock.calls[0]![0],
    "/v1/expense-groups/4/members/1",
  );
  screen.getByRole("heading", { name: "Lisbon trip" });
});

test("a refusal to let the reader leave talks to them", async () => {
  const user = userEvent.setup();
  apiMock.delete.mockRejectedValue(inUse);
  renderDetail();

  await user.click(await screen.findByRole("button", { name: "Leave group" }));
  const dialog = await screen.findByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: "Leave group" }));

  await waitFor(() => assert.equal(toastMock.error.mock.calls.length, 1));
  assert.equal(
    toastMock.error.mock.calls[0]![0],
    "You have shared expenses or settlements in the group, so you cannot leave.",
  );
});

test("the question keeps its words while it closes", async () => {
  const user = userEvent.setup();
  // jsdom runs no animations: name one, so the closing dialog stays on the page as in a browser.
  const styleOf = window.getComputedStyle.bind(window);
  const styles = vi
    .spyOn(window, "getComputedStyle")
    .mockImplementation((element, pseudo) => {
      return new Proxy(styleOf(element, pseudo), {
        get: (target, key) => {
          if (key === "animationName") {
            return element.getAttribute("data-state") === "closed"
              ? "fade-out"
              : "none";
          }
          const value = Reflect.get(target, key, target) as unknown;
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    });

  try {
    renderDetail();
    await user.click(
      await screen.findByRole("button", { name: "Leave group" }),
    );
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    const closing = document.querySelector('[role="alertdialog"]');
    assert.equal(closing?.getAttribute("data-state"), "closed");
    assert.match(closing?.textContent ?? "", /^Leave this group\?/);
    assert.match(closing?.textContent ?? "", /Leave group$/);
  } finally {
    styles.mockRestore();
  }
});

test("a household member is offered and added by their full name", async () => {
  const user = userEvent.setup();
  apiMock.post.mockResolvedValue({ data: {} });
  renderDetail();

  await user.click(await screen.findByRole("button", { name: "Add person" }));
  await user.click(await screen.findByRole("combobox", { name: "Add person" }));
  await user.click(await screen.findByRole("option", { name: "Rui Costa Lima" }));
  await user.click(screen.getByRole("button", { name: "Add person" }));

  await waitFor(() =>
    assert.deepEqual(apiMock.post.mock.calls[0]!.slice(0, 2), [
      "/v1/expense-groups/4/members",
      { name: "Rui Costa Lima", householdMemberId: 11 },
    ]),
  );
});

test("a household viewer gets no edit action", async () => {
  viewer.value = true;
  renderDetail();

  await screen.findByRole("heading", { name: "Lisbon trip" });
  assert.equal(screen.queryByRole("button", { name: enCommon.actions }), null);
});

test.each([
  [2, false],
  [0.4, true],
])(
  "everyone is settled up only when they are (owed %d yen, no payments)",
  async (balance, settled) => {
    const zero = {
      paid: 0,
      share: 0,
      settlementsPaid: 0,
      settlementsReceived: 0,
    };
    balances = [
      {
        currencyCode: "JPY",
        members: [
          { ...zero, memberKey: 1, balance },
          { ...zero, memberKey: 2, balance: -0.3 },
        ],
        payments: [],
      },
    ];
    renderDetail();

    await screen.findByText(settled ? "Everyone is settled up." : "Is owed");
    assert.equal(
      screen.queryAllByText("Everyone is settled up.").length,
      settled ? 1 : 0,
    );
    assert.equal(
      screen.queryAllByText("Suggested payments").length,
      settled ? 1 : 0,
    );
  },
);

test("an expense in a built-in main category shows that category's tile", async () => {
  expenses = [
    {
      expenseGroupExpenseKey: 1,
      categoryKey: 3,
      currencyCode: "EUR",
      paidByMemberKey: 1,
      shares: [],
      transaction: { description: "Pharmacy", settlementAmount: -20 },
    },
  ];
  renderDetail();

  const row = (await screen.findByText("Pharmacy")).closest("li")!;
  await waitFor(() => assert.ok(row.querySelector(".category-tile")));
});

test("a person's edit sends only what was changed, and a value put back after an unanswered save", async () => {
  const user = userEvent.setup();
  const sam = { ...trip.members[0]!, appuserKey: null, email: "sam@example.com", expenseGroupMemberKey: 2, isHouseholdMember: false, isYou: false, name: "Sam" };
  group = { ...trip, members: [...trip.members, sam] };
  apiMock.patch.mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue({ data: { member: sam } });
  renderDetail();
  const rename = async () => user.click(await screen.findByRole("button", { name: "Rename Sam" }));
  const save = () => user.click(screen.getByRole("button", { name: "Save" }));
  const name = () => screen.getByRole("textbox", { name: enExpenseGroups.expenseGroups.create["person-name"] });

  await rename();
  await save();
  assert.equal(apiMock.patch.mock.calls.length, 0);

  await rename();
  await user.type(name(), "my");
  await save();
  await user.type(name(), "{Backspace}{Backspace}");
  await save();
  await waitFor(() => assert.equal(apiMock.patch.mock.calls.length, 2));
  assert.deepEqual(apiMock.patch.mock.calls, [
    ["/v1/expense-groups/4/members/2", { name: "Sammy" }],
    ["/v1/expense-groups/4/members/2", { name: "Sam" }],
  ]);
});
