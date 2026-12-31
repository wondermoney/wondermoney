// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, describe, test, vi } from "vitest";

import commonMessages from "../../../../../../messages/en/common.json";
import BudgetLayout from "../layout";

/*
 * A budget's account picker offers adding an account by hand. That account opens on its own
 * page, which offers its first transactions; when the account list cannot tell which account is
 * new, the person stays on the budget with the dialog's toast.
 */

type Created = { accountKey: number } | null;

const h = vi.hoisted(() => ({
  push: vi.fn(),
  params: { budgetId: "4", year: "2026", month: "1" } as {
    budgetId: string;
    year: string;
    month?: string;
  },
  periodStartDay: undefined as number | undefined,
  viewer: false,
  householdLoading: false,
  offline: null as null | {
    isOpen: boolean;
    onSuccess?: (account: Created) => void | Promise<void>;
  },
}));

vi.mock("next/navigation", () => ({
  useParams: () => h.params,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { children: unknown }) => children,
  usePathname: () => "/budgets/4/2026/1",
  useRouter: () => ({ push: h.push, refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: h.viewer,
    canWrite: !h.viewer && !h.householdLoading,
  }),
}));
vi.mock("@/lib/account/useBankConnectionResult", () => ({
  useBankConnectionResult: () => null,
}));
vi.mock("@/lib/api/budget/useBudget", () => ({
  default: () => ({
    data: {
      budget: {
        name: "Household budget",
        description: "Everything we share",
        isPrivate: false,
        periodStartDay: h.periodStartDay,
      },
    },
    isLoading: false,
  }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [] }, isLoading: false }),
}));
vi.mock("@/lib/api/budget/useBudgetAccounts", () => ({
  default: () => ({ data: { accounts: [] }, isLoading: false }),
}));
vi.mock("@/lib/api/budget/useEditBudget", () => ({
  default: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/lib/api/budget/useEditBudgetTemplateAccounts", () => ({
  default: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/components/budget/PersonalBudgetLabel", () => ({
  PersonalBudgetLabel: () => null,
}));
vi.mock("@/components/onboarding/BudgetsMonthlyViewOnboarding", () => ({
  BudgetsMonthlyViewOnboarding: () => null,
}));
vi.mock("@/components/onboarding/BudgetsYearlyViewOnboarding", () => ({
  BudgetsYearlyViewOnboarding: () => null,
}));
// The picker's own "add an account by hand" action.
vi.mock("@/components/budget/BudgetAccountSelectModal", () => ({
  default: ({
    onAddOfflineAccountClick,
  }: {
    onAddOfflineAccountClick: () => void;
  }) => (
    <button type="button" onClick={onAddOfflineAccountClick}>
      Manual account
    </button>
  ),
}));
vi.mock("@/components/account/AccountCreateSyncModal", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountCreateOfflineModal", () => ({
  default: (props: {
    isOpen: boolean;
    onSuccess?: (account: Created) => void | Promise<void>;
  }) => {
    h.offline = props;
    return null;
  },
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  h.push.mockReset();
  h.offline = null;
  h.params = { budgetId: "4", year: "2026", month: "1" };
  h.periodStartDay = undefined;
  h.viewer = false;
  h.householdLoading = false;
});

function renderLayout() {
  return render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <BudgetLayout>
        <div />
      </BudgetLayout>
    </NextIntlClientProvider>,
  );
}

async function addManualAccount() {
  renderLayout();
  await userEvent.click(screen.getByRole("button", { name: "Manual account" }));
  assert.equal(h.offline?.isOpen, true);
}

test("budget account picker: an account added by hand opens on its own page", async () => {
  await addManualAccount();

  await act(() => h.offline!.onSuccess!({ accountKey: 13 }));
  assert.deepEqual(h.push.mock.calls, [["/accounts/13"]]);
});

test("budget account picker: an account the list cannot single out leaves the budget as it is", async () => {
  await addManualAccount();

  await act(() => h.offline!.onSuccess!(null));
  assert.deepEqual(h.push.mock.calls, []);
});

test("the budget's own page opens its settings, with the description it shows", async () => {
  renderLayout();
  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));

  const sheet = await screen.findByRole("dialog", { name: "Edit budget" });
  assert.equal(
    within(sheet).getByRole<HTMLTextAreaElement>("textbox", {
      name: "Description",
    }).value,
    "Everything we share",
  );
});

test.each([
  ["a household viewer", { viewer: true }],
  ["anyone while the household loads", { householdLoading: true }],
])("%s is not offered the budget's settings", (_who, access) => {
  Object.assign(h, access);
  renderLayout();

  assert.ok(screen.getByText("Everything we share"));
  assert.equal(screen.queryByRole("button", { name: "Actions" }), null);
});

/*
 * Landing on the year page, the switch back to Month opens the current budget month: with a
 * budget whose months start on the 25th, December from 25 November on. Coming from a month page,
 * it opens that month.
 */
describe("budget year page: the month the switch to Month opens", () => {
  function onYearPage(year: string, periodStartDay: number, today: string) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(today));
    h.params = { budgetId: "4", year };
    h.periodStartDay = periodStartDay;
  }

  async function switchToMonth() {
    await userEvent.click(screen.getByRole("tab", { name: "Month" }));
    return h.push.mock.calls.at(-1)?.[0];
  }

  test("from the budget's start day on, the next budget month", async () => {
    onYearPage("2026", 25, "2026-11-25T12:00:00Z");
    renderLayout();
    assert.equal(await switchToMonth(), "/budgets/4/2026/12");
  });

  test("before the budget's start day, the calendar month", async () => {
    onYearPage("2026", 25, "2026-11-24T12:00:00Z");
    renderLayout();
    assert.equal(await switchToMonth(), "/budgets/4/2026/11");
  });

  test("on a past year, today's calendar month of that year", async () => {
    onYearPage("2025", 25, "2026-11-25T12:00:00Z");
    renderLayout();
    assert.equal(await switchToMonth(), "/budgets/4/2025/11");
  });

  test("coming from a month page, the month it showed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T12:00:00Z"));
    h.periodStartDay = 25;
    h.params = { budgetId: "4", year: "2026", month: "3" };
    const view = renderLayout();
    h.params = { budgetId: "4", year: "2026" };
    view.rerender(
      <NextIntlClientProvider locale="en" messages={commonMessages}>
        <BudgetLayout>
          <div />
        </BudgetLayout>
      </NextIntlClientProvider>,
    );
    assert.equal(await switchToMonth(), "/budgets/4/2026/3");
  });
});
