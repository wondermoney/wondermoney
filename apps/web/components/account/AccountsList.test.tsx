// @vitest-environment jsdom
import assert from "node:assert/strict";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import type { Account } from "@/lib/api/account/useAccounts";
import type { HouseholdMember } from "@/lib/api/household/types";

import commonMessages from "../../messages/en/common.json";
import householdMessages from "../../messages/en/household.json";
import AccountsList from "./AccountsList";

const reorder = vi.hoisted(() => ({ mutateAsync: vi.fn() }));
const household = vi.hoisted(() => ({ members: [] as HouseholdMember[] }));

vi.mock("@/lib/household/useHouseholdMembers", () => ({
  useHouseholdMembers: () => ({
    members: household.members.length > 1 ? household.members : [],
    viewerAppuserKey: null,
  }),
}));

vi.mock("@/lib/api/account/useAccounts", () => ({
  useReorderAccounts: () => ({
    isPending: false,
    mutateAsync: reorder.mutateAsync,
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => "/accounts",
  useRouter: () => ({ push: () => {}, replace: navigation.replace }),
}));
const navigation = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => navigation.params,
}));
const editSheet = vi.hoisted(() => ({
  accountName: undefined as string | undefined,
}));
vi.mock("./AccountEditSheet", () => ({
  default: ({ accountName }: { accountName: string }) => {
    editSheet.accountName = accountName;
    return null;
  },
}));
vi.mock("./AccountDeleteModal", () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  household.members = [];
  editSheet.accountName = undefined;
  navigation.params = new URLSearchParams();
  navigation.replace.mockReset();
});

const account = (fields: Partial<Account>): Account => ({
  accountKey: 1,
  accountName: "Current",
  accountFinancialInstitutionKey: null,
  balance: 1000,
  currencyKey: { code: "EUR" },
  appuserCurrencyBalance: 1000,
  accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
  refreshedAt: null,
  source: "manual",
  csvImportFormat: "generic",
  isPrivate: false,
  isOwnedByViewer: true,
  ownerFirstName: null,
  myAccess: "owner",
  availableBalance: null,
  appuserCurrencyAvailableBalance: null,
  syncStatus: null,
  fxStatus: "exact",
  fxRateDate: null,
  ...fields,
});

function renderList(accounts: Account[], reordering = false) {
  return render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...commonMessages, ...householdMessages }}
    >
      <AccountsList accounts={accounts} reordering={reordering} />
    </NextIntlClientProvider>,
  );
}

test("an account in a currency with no rate shows its own balance, marked not converted, and the total says why it is missing", () => {
  const { container } = renderList([
    account({}),
    account({
      accountKey: 2,
      accountName: "Yen savings",
      balance: 10000,
      currencyKey: { code: "JPY" as Account["currencyKey"]["code"] },
      appuserCurrencyBalance: null,
      fxStatus: "missing",
    }),
  ]);

  const text = container.textContent ?? "";
  assert.match(text, /¥10,000/);
  assert.ok(screen.getByRole("button", { name: /^Not converted\./ }));
  assert.match(text, /Unavailable — some balances are missing/);

  fireEvent.click(
    screen.getByRole("button", { name: "Not every amount could be converted" }),
  );
  assert.match(
    screen.getByRole("note").textContent ?? "",
    /No exchange rate yet for JPY\./,
  );
});

test("an account converted at an old rate is marked estimated and still counts in the total", () => {
  const { container } = renderList([
    account({}),
    account({
      accountKey: 2,
      accountName: "Dollar account",
      balance: 100,
      currencyKey: { code: "USD" },
      appuserCurrencyBalance: 90,
      fxStatus: "provisional",
      fxRateDate: "2026-01-15",
    }),
  ]);

  assert.match(
    screen
      .getByRole("button", { name: /^Estimated\./ })
      .getAttribute("aria-label") ?? "",
    /Jan 15, 2026/,
  );
  assert.match(container.textContent ?? "", /€1,090\.00/);
});

test("accounts converted exactly are not marked", () => {
  renderList([account({})]);

  assert.equal(
    screen.queryByRole("button", { name: /Not converted|Estimated/ }),
    null,
  );
  assert.equal(
    screen.queryByRole("button", {
      name: "Not every amount could be converted",
    }),
    null,
  );
});

test("reorder mode moves an account with the arrow buttons and saves the new order", async () => {
  reorder.mutateAsync.mockReset();
  reorder.mutateAsync.mockResolvedValue(undefined);
  renderList(
    [
      account({ accountKey: 1, accountName: "Alpha" }),
      account({ accountKey: 2, accountName: "Beta" }),
      account({ accountKey: 3, accountName: "Gamma" }),
    ],
    true,
  );

  assert.match(screen.getByText(/Drag an account/).textContent ?? "", /order/);
  assert.ok(screen.getByRole("button", { name: "Drag to reorder Beta" }));

  fireEvent.click(screen.getByRole("button", { name: "Move Beta up" }));

  await waitFor(() =>
    assert.deepEqual(reorder.mutateAsync.mock.calls[0], [[2, 1, 3]]),
  );
  assert.deepEqual(
    screen
      .getAllByRole("button", { name: /^Drag to reorder/ })
      .map((node) => node.getAttribute("aria-label")),
    ["Drag to reorder Beta", "Drag to reorder Alpha", "Drag to reorder Gamma"],
  );
});

test("reorder mode cannot move the first account up or the last one down", () => {
  renderList(
    [
      account({ accountKey: 1, accountName: "Alpha" }),
      account({ accountKey: 2, accountName: "Beta" }),
    ],
    true,
  );

  assert.equal(
    screen
      .getByRole("button", { name: "Move Alpha up" })
      .hasAttribute("disabled"),
    true,
  );
  assert.equal(
    screen
      .getByRole("button", { name: "Move Beta down" })
      .hasAttribute("disabled"),
    true,
  );
});

test("an account with no name shows the Unknown label, and its edit form starts empty rather than with that label", async () => {
  const user = userEvent.setup();
  renderList([account({ accountName: null })]);
  assert.ok(screen.getAllByText(commonMessages.unknown).length > 0);

  await user.click(screen.getByRole("button", { name: "Open menu" }));
  await user.click(await screen.findByRole("menuitem", { name: "Edit" }));

  await waitFor(() => assert.equal(editSheet.accountName, ""));
});

test("an account's edit form starts from its own name", async () => {
  const user = userEvent.setup();
  renderList([account({ accountName: "Everyday" })]);

  await user.click(screen.getByRole("button", { name: "Open menu" }));
  await user.click(await screen.findByRole("menuitem", { name: "Edit" }));

  await waitFor(() => assert.equal(editSheet.accountName, "Everyday"));
});

test("a link naming an account opens its edit sheet, where its sharing is, and leaves the URL", async () => {
  navigation.params = new URLSearchParams("edit=2");
  renderList([
    account({ accountKey: 1, accountName: "Everyday" }),
    account({ accountKey: 2, accountName: "Joint current account" }),
  ]);

  await waitFor(() =>
    assert.equal(editSheet.accountName, "Joint current account"),
  );
  assert.deepEqual(navigation.replace.mock.calls, [["/accounts"]]);
});

test("a link naming an account the list does not hold opens nothing", () => {
  navigation.params = new URLSearchParams("edit=99");
  renderList([account({ accountKey: 1, accountName: "Everyday" })]);

  assert.equal(editSheet.accountName, undefined);
  assert.equal(navigation.replace.mock.calls.length, 0);
});

test("an account shared to view only has no edit, recalculate or delete menu, and says so", () => {
  renderList([
    account({ accountKey: 1, accountName: "Mine", myAccess: "owner" }),
    account({
      accountKey: 2,
      accountName: "Joint",
      isOwnedByViewer: false,
      ownerFirstName: "Ana",
      myAccess: "read",
    }),
  ]);

  // One menu, on the account the person may change.
  assert.equal(screen.getAllByRole("button", { name: "Open menu" }).length, 1);
  assert.ok(screen.getByLabelText("View only"));
});

const twoMembers: HouseholdMember[] = [
  {
    appuserKey: 1,
    emailAddress: "ana@example.com",
    firstName: "Ana Sousa",
    role: "owner",
  },
  {
    appuserKey: 2,
    emailAddress: "rui@example.com",
    firstName: "Rui",
    role: "member",
  },
];

const badges = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>("[data-member]")].map(
    (badge) => ({
      member: badge.dataset.member,
      text: badge.textContent,
    }),
  );

test("in a household of two, each account shows whose it is: initials for a member, the Shared mark for a joint account", () => {
  household.members = twoMembers;
  const { container } = renderList([
    account({
      accountKey: 1,
      accountName: "Ana's current",
      attribution: { appuserKey: 1, displayName: "Ana Sousa" },
    }),
    account({
      accountKey: 2,
      accountName: "Joint",
      isJoint: true,
      attribution: { appuserKey: null, displayName: null },
    }),
  ]);

  assert.deepEqual(badges(container), [
    { member: "1", text: "AS" },
    { member: "shared", text: "" },
  ]);
  assert.ok(screen.getByRole("img", { name: "Ana Sousa" }));
  assert.ok(
    screen.getByRole("img", {
      name: householdMessages.household.attribution.shared,
    }),
  );
});

test("a household of one shows no member badges", () => {
  household.members = [twoMembers[0]];
  const { container } = renderList([
    account({ attribution: { appuserKey: 1, displayName: "Ana Sousa" } }),
  ]);

  assert.deepEqual(badges(container), []);
});

test("names the bank account its bank no longer gives access to, and only that one", () => {
  const synced = {
    hasOpenIncident: false,
    lastError: null,
    lastSyncedAt: "2026-11-20T08:00:00.000Z",
    staleness: "stale" as const,
  };
  renderList([
    account({
      accountKey: 1,
      accountName: "Closed savings",
      bankUnavailableSince: "2026-12-01T06:00:00.000Z",
      refreshedAt: "2026-11-20T08:00:00.000Z",
      source: "open_banking",
      syncStatus: synced,
    }),
    account({
      accountKey: 2,
      accountName: "Everyday",
      bankUnavailableSince: null,
      refreshedAt: "2026-11-20T08:00:00.000Z",
      source: "open_banking",
      syncStatus: synced,
    }),
  ]);

  const flagged = screen.getAllByTestId("account-sync-bank-unavailable");
  assert.equal(flagged.length, 1);
  assert.match(flagged[0].textContent ?? "", /Not available at your bank/);
  const goneRow =
    screen.getByText("Closed savings").parentElement?.parentElement;
  assert.ok(goneRow?.contains(flagged[0]));
});

test("uses the API viewer-currency total in the footer for a mixed-currency household", () => {
  const { container } = render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...commonMessages, ...householdMessages }}
    >
      <AccountsList
        accounts={[
          account({
            accountKey: 1,
            accountName: "Owner EUR",
            balance: 1000,
            appuserCurrencyBalance: 1000,
            currencyKey: { code: "EUR" },
            accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
            isOwnedByViewer: false,
          }),
          account({
            accountKey: 2,
            accountName: "Partner USD",
            balance: 500,
            appuserCurrencyBalance: 500,
            currencyKey: { code: "USD" },
            accountOwnerAppuserKey: { currencyKey: { code: "USD" } },
            isOwnedByViewer: true,
          }),
        ]}
        currencyCode="USD"
        totalBalance={1750}
        completeness={{
          currencyCode: "USD",
          isComplete: true,
          unconvertedAccounts: 0,
          unconvertedCurrencies: [],
        }}
      />
    </NextIntlClientProvider>,
  );

  assert.match(container.textContent ?? "", /\$1,750\.00/);
  assert.doesNotMatch(
    container.textContent ?? "",
    /balances are in different currencies/,
  );
});

/*
 * Without the API's total (a standalone list, an older API) the footer sums the balances only
 * when they share one owner currency, and labels the sum with it, never with the first account's
 * currency when that is not the currency of the figure (#1537).
 */
test("without the API's total, a partner's accounts in one currency are summed and labelled in it", () => {
  const { container } = renderList([
    account({
      accountKey: 1,
      accountName: "Partner checking",
      balance: 300,
      appuserCurrencyBalance: 300,
      currencyKey: { code: "USD" },
      accountOwnerAppuserKey: { currencyKey: { code: "USD" } },
      isOwnedByViewer: false,
    }),
    account({
      accountKey: 2,
      accountName: "Partner savings",
      balance: 200,
      appuserCurrencyBalance: 200,
      currencyKey: { code: "USD" },
      accountOwnerAppuserKey: { currencyKey: { code: "USD" } },
      isOwnedByViewer: false,
    }),
  ]);

  assert.match(container.textContent ?? "", /\$500\.00/);
});

test("without the API's total, balances in two owners' currencies are not summed under the first's", () => {
  const { container } = renderList([
    account({
      accountKey: 1,
      accountName: "Partner EUR",
      accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
      isOwnedByViewer: false,
    }),
    account({
      accountKey: 2,
      accountName: "Mine USD",
      currencyKey: { code: "USD" },
      accountOwnerAppuserKey: { currencyKey: { code: "USD" } },
    }),
  ]);

  assert.match(
    container.textContent ?? "",
    new RegExp(commonMessages["total-balance-mixed-currencies"]),
  );
  assert.doesNotMatch(container.textContent ?? "", /€2,000\.00/);
});
