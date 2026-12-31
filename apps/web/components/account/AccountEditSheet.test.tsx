// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import type {
  AccountOwnershipMember,
  AccountOwnershipResponse,
} from "@/lib/api/account/useAccountOwnership";
import type {
  AccountShareMember,
  AccountSharesResponse,
} from "@/lib/api/account/useAccountShares";
import type { HouseholdMember } from "@/lib/api/household/types";

import commonMessages from "../../messages/en/common.json";
import householdMessages from "../../messages/en/household.json";
import ptCommonMessages from "../../messages/pt/common.json";
import ptHouseholdMessages from "../../messages/pt/household.json";
import AccountEditSheet from "./AccountEditSheet";

const api = vi.hoisted(() => ({
  shares: undefined as AccountSharesResponse | undefined,
  ownership: undefined as AccountOwnershipResponse | undefined,
  editAccount: vi.fn(),
  updateCard: vi.fn(),
  invalidate: vi.fn(),
  updateShares: vi.fn(),
  updateOwnership: vi.fn(),
  toastError: vi.fn(),
  householdMembers: [] as HouseholdMember[],
}));

vi.mock("sonner", () => ({
  toast: { error: api.toastError, success: () => {} },
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: api.invalidate }),
}));
vi.mock("@/lib/api/account/useEditAccount", () => ({
  default: () => ({ mutateAsync: api.editAccount }),
}));
vi.mock("@/lib/api/account/useUpdateCreditCard", () => ({
  default: () => ({ mutateAsync: api.updateCard }),
}));
vi.mock("@/lib/household/useHouseholdMembers", () => ({
  useHouseholdMembers: () => ({
    members: api.householdMembers.length > 1 ? api.householdMembers : [],
    viewerAppuserKey: api.householdMembers[0]?.appuserKey ?? null,
  }),
}));
vi.mock("@/lib/api/account/useAccountShares", () => ({
  default: () => ({
    data: api.shares,
    isLoading: false,
    isError: api.shares === undefined,
  }),
  useUpdateAccountShares: () => ({ mutateAsync: api.updateShares }),
}));
vi.mock("@/lib/api/account/useAccountOwnership", () => ({
  default: () => ({
    data: api.ownership,
    isLoading: false,
    isError: api.ownership === undefined,
  }),
  useUpdateAccountOwnership: () => ({ mutateAsync: api.updateOwnership }),
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});
beforeEach(() => {
  api.editAccount.mockReset().mockResolvedValue(undefined);
  api.updateCard.mockReset().mockResolvedValue(undefined);
  api.toastError.mockClear(); api.invalidate.mockClear();
  api.updateShares.mockReset().mockResolvedValue(undefined);
  api.updateOwnership.mockReset().mockResolvedValue(undefined);
  api.ownership = undefined;
  api.householdMembers = [];
});
afterEach(cleanup);

const member = (
  appuserKey: number,
  firstName: string,
  role: AccountShareMember["role"],
  overrides: Partial<AccountShareMember> = {},
): AccountShareMember => ({
  appuserKey,
  firstName,
  lastName: null,
  role,
  isAccountOwner: false,
  share: null,
  access: "hidden",
  ...overrides,
});

const ana = member(3, "Ana", "owner", {
  isAccountOwner: true,
  access: "owner",
});
const rui = member(4, "Rui", "member");
const eva = member(5, "Eva", "viewer");

function shares(
  overrides: Partial<AccountSharesResponse> = {},
): AccountSharesResponse {
  return {
    accountKey: 7,
    isPrivate: false,
    canManage: true,
    members: [ana, { ...rui, access: "write" }, { ...eva, access: "read" }],
    ...overrides,
  };
}

function renderSheet(
  creditCard: Parameters<typeof AccountEditSheet>[0]["creditCard"] = null,
  accountName = "Everyday card",
  locale: "en" | "pt" = "en",
  cardChangesDates = false,
) {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={
        locale === "pt"
          ? { ...ptCommonMessages, ...ptHouseholdMessages }
          : { ...commonMessages, ...householdMessages }
      }
    >
      <AccountEditSheet
        accountKey={7}
        accountName={accountName}
        creditCard={creditCard}
        cardChangesDates={cardChangesDates}
        isOpen
        onOpenChange={() => {}}
      />
    </NextIntlClientProvider>,
  );
}

const accessFor = (name: string) =>
  screen.getByRole("combobox", {
    name: `Access for ${name}`,
  });

const chooseAccess = async (
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  optionLabel: string,
) => {
  await user.click(accessFor(name));
  await user.click(screen.getByRole("option", { name: optionLabel }));
};

const save = () =>
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

describe("the account name in the edit sheet", () => {
  beforeEach(() => {
    api.shares = shares();
  });

  test("a long name shows the limit in the language of the current route", async () => {
    const name = "x".repeat(101);
    const english = renderSheet(null, name);
    save();
    expect(await screen.findByText("Use 100 characters or fewer.")).toBeTruthy();

    // Changing language replaces the [locale] route, remounting its forms.
    english.unmount();
    renderSheet(null, name, "pt");
    expect(screen.queryByText("Use 100 characters or fewer.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ptCommonMessages.save }));
    expect(await screen.findByText("Usa até 100 caracteres.")).toBeTruthy();
    expect(api.editAccount).not.toHaveBeenCalled();
  });

  test("an account with no name opens with an empty name, and saving asks for one instead of sending it", async () => {
    renderSheet(null, "");
    expect(screen.getByRole("textbox", { name: /Name/ })).toHaveProperty("value", "");

    save();

    expect(await screen.findByText(commonMessages["account-name-required"])).toBeTruthy();
    expect(api.editAccount).not.toHaveBeenCalled();
  });

  test("a name of only spaces is refused, and a name is saved without its surrounding spaces", async () => {
    const user = userEvent.setup();
    renderSheet();
    const name = screen.getByRole("textbox", { name: /Name/ });

    await user.clear(name);
    await user.type(name, "   ");
    save();
    expect(await screen.findByText(commonMessages["account-name-required"])).toBeTruthy();
    expect(api.editAccount).not.toHaveBeenCalled();

    await user.clear(name);
    await user.type(name, "  Holiday fund ");
    save();
    await waitFor(() => expect(api.editAccount).toHaveBeenCalled());
    expect(api.editAccount.mock.calls[0][0]).toMatchObject({ accountName: "Holiday fund" });
  });
});

describe("credit card settings in the account edit sheet", () => {
  const card = {
    statementCloseDay: 25,
    paymentDueDay: 10,
    creditLimit: 1500,
    minimumPaymentPercent: 5,
  };

  beforeEach(() => {
    api.shares = shares();
  });

  test("offers a card toggle and asks for the cycle once it is on", () => {
    renderSheet(null);

    const toggle = screen.getByRole("switch", { name: "Credit card account" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByLabelText("Statement closes on")).toBeNull();

    fireEvent.click(toggle);

    expect(screen.getByLabelText("Statement closes on")).toBeTruthy();
    expect(screen.getByLabelText("Payment due on")).toBeTruthy();
    expect(screen.getByLabelText("Credit limit")).toBeTruthy();
  });

  test.each([
    ["bank-connected", true],
    ["manual", false],
  ])("says whether the dates change when a %s account becomes a card", (_kind, changes) => {
    renderSheet(null, "Everyday card", "en", changes);
    const note = commonMessages["credit-card-account-dates"];
    expect(screen.queryByText(note)).toBeNull();

    fireEvent.click(screen.getByRole("switch", { name: "Credit card account" }));

    expect(screen.queryByText(note) !== null).toBe(changes);
  });

  test("prefills the cycle of an account that is already a card and locks the toggle", () => {
    renderSheet({
      statementCloseDay: 25,
      paymentDueDay: 10,
      creditLimit: 1500,
      minimumPaymentPercent: 5,
    });

    const toggle = screen.getByRole("switch", { name: "Credit card account" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByLabelText("Statement closes on") as HTMLInputElement).value,
    ).toBe("25");
    expect(
      (screen.getByLabelText("Payment due on") as HTMLInputElement).value,
    ).toBe("10");
    expect(
      (screen.getByLabelText("Credit limit") as HTMLInputElement).value,
    ).toBe("1500");
  });

  test("does not rewrite unchanged card settings when renaming the account", async () => {
    renderSheet(card);
    fireEvent.change(screen.getByRole("textbox", { name: /Name/ }), {
      target: { value: "New name" },
    });
    save();
    await waitFor(() =>
      expect(api.editAccount).toHaveBeenCalledWith({
        accountKey: 7,
        accountName: "New name",
      }),
    );
    expect(api.updateCard).not.toHaveBeenCalled();
  });

  test.each([
    ["Credit limit", "2000", false],
    ["Statement closes on", "3", true],
    ["Payment due on", "4", true],
  ])(
    "a new %s refreshes the card's installments: %s, %s",
    async (label, value, refreshed) => {
      renderSheet(card);
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
      save();
      await waitFor(() => expect(api.invalidate).toHaveBeenCalled());
      expect(api.updateCard).toHaveBeenCalledTimes(1);
      const roots = api.invalidate.mock.calls.map(
        ([filter]) => filter.queryKey[0],
      );
      expect(roots.includes("installment-plans")).toBe(refreshed);
    },
  );

  test("reports a refused card update and keeps the entered value for a retry", async () => {
    api.updateCard.mockRejectedValueOnce(new Error("Offline"));
    renderSheet(card);
    fireEvent.change(screen.getByLabelText("Credit limit"), {
      target: { value: "2000" },
    });
    save();
    await waitFor(() =>
      expect(api.toastError).toHaveBeenCalledWith(
        commonMessages["account-update-error"],
      ),
    );
    expect(screen.getByLabelText("Credit limit")).toHaveProperty(
      "value",
      "2000",
    );
    expect(api.editAccount).not.toHaveBeenCalled();
  });

  test("reads fractional card values in the viewer’s locale", async () => {
    renderSheet(card, "Cartão", "pt");
    fireEvent.change(
      screen.getByLabelText(ptCommonMessages["credit-card-limit"]),
      { target: { value: "2.345,67" } },
    );
    fireEvent.change(
      screen.getByLabelText(ptCommonMessages["credit-card-minimum-payment"]),
      { target: { value: "2,5" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: ptCommonMessages.save }),
    );
    await waitFor(() =>
      expect(api.updateCard).toHaveBeenCalledWith({
        accountKey: 7,
        statementCloseDay: 25,
        paymentDueDay: 10,
        creditLimit: 2345.67,
        minimumPaymentPercent: 2.5,
      }),
    );
  });
});

describe("sharing in the account edit sheet", () => {
  test("lists the account owner as Owner and every other member with their access", () => {
    api.shares = shares();
    renderSheet();

    const sharing = screen.getByRole("region", { name: "Sharing" });
    expect(within(sharing).getByText("Ana")).toBeTruthy();
    expect(within(sharing).getByText("Owner")).toBeTruthy();
    expect(
      screen.queryByRole("combobox", { name: "Access for Ana" }),
    ).toBeNull();
    // A shared account starts with everyone at the most they can have.
    expect(accessFor("Rui").textContent).toBe("Can edit");
    expect(accessFor("Eva").textContent).toBe("Can view");
    expect(
      within(sharing).getByText(/People who join your household later/),
    ).toBeTruthy();
  });

  test("offers a viewer only Hidden and Can view", async () => {
    const user = userEvent.setup();
    api.shares = shares();
    renderSheet();

    const optionsOf = async (name: string) => {
      await user.click(accessFor(name));
      const labels = screen
        .getAllByRole("option")
        .map((option) => option.textContent);
      await user.keyboard("{Escape}");
      return labels;
    };
    expect(await optionsOf("Eva")).toEqual(["Hidden", "Can view"]);
    expect(await optionsOf("Rui")).toEqual(["Hidden", "Can view", "Can edit"]);
  });

  test("everyone back at their maximum shares the account with the household", async () => {
    const user = userEvent.setup();
    api.shares = shares({
      isPrivate: true,
      members: [ana, { ...rui, share: "read", access: "read" }, eva],
    });
    renderSheet();

    await chooseAccess(user, "Rui", "Can edit");
    await chooseAccess(user, "Eva", "Can view");
    save();

    await waitFor(() =>
      expect(api.updateShares).toHaveBeenCalledWith({
        isPrivate: false,
        shares: [],
      }),
    );
    expect(api.editAccount).not.toHaveBeenCalled();
  });

  test("a member below their maximum makes the account private, with each visible member's share", async () => {
    const user = userEvent.setup();
    api.shares = shares();
    renderSheet();

    await chooseAccess(user, "Rui", "Can view");
    await chooseAccess(user, "Eva", "Hidden");
    save();

    await waitFor(() =>
      expect(api.updateShares).toHaveBeenCalledWith({
        isPrivate: true,
        shares: [{ appuserKey: 4, access: "read" }],
      }),
    );
  });

  test("saving without touching the sharing sends no sharing change", async () => {
    api.shares = shares();
    renderSheet();

    save();

    await waitFor(() => expect(api.invalidate).toHaveBeenCalled());
    expect(api.updateShares).not.toHaveBeenCalled();
  });

  test("someone who cannot manage the sharing sees it without the controls", async () => {
    api.shares = shares({
      canManage: false,
      isPrivate: true,
      members: [
        ana,
        { ...rui, share: "write", access: "write" },
        { ...eva, access: "hidden" },
      ],
    });
    renderSheet();

    const sharing = screen.getByRole("region", { name: "Sharing" });
    expect(within(sharing).queryAllByRole("combobox")).toHaveLength(0);
    expect(within(sharing).getByText("Can edit")).toBeTruthy();
    expect(within(sharing).getByText("Hidden")).toBeTruthy();
    expect(
      within(sharing).getByText(
        "Only the account's owner or the household owner can change who has access.",
      ),
    ).toBeTruthy();

    save();
    await waitFor(() => expect(api.invalidate).toHaveBeenCalled());
    expect(api.updateShares).not.toHaveBeenCalled();
  });

  test("with nobody else in the household, a private switch stands in for the list", async () => {
    api.shares = shares({ members: [ana] });
    renderSheet();

    expect(
      screen.getByText(
        "There's nobody else in your household to share this account with yet.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Private account" }));
    save();

    await waitFor(() =>
      expect(api.updateShares).toHaveBeenCalledWith({
        isPrivate: true,
        shares: [],
      }),
    );
  });
});

const householdMember = (
  appuserKey: number,
  firstName: string,
): HouseholdMember => ({
  appuserKey,
  emailAddress: `member${appuserKey}@example.com`,
  firstName,
  role: appuserKey === 3 ? "owner" : "member",
});

const jointLabel = householdMessages.household.attribution.jointAccount;

const ownershipSheet = ({
  accountName = "Everyday card",
  isOwner,
  isJoint = false,
}: {
  accountName?: string;
  isOwner: boolean;
  isJoint?: boolean;
}) => (
  <NextIntlClientProvider
    locale="en"
    messages={{ ...commonMessages, ...householdMessages }}
  >
    <AccountEditSheet
      accountKey={7}
      accountName={accountName}
      isOpen
      isOwner={isOwner}
      isJoint={isJoint}
      onOpenChange={() => {}}
    />
  </NextIntlClientProvider>
);

function renderOwnership(account: Parameters<typeof ownershipSheet>[0]) {
  return render(ownershipSheet(account));
}

describe("the joint account switch", () => {
  beforeEach(() => {
    api.shares = shares();
    api.householdMembers = [householdMember(3, "Ana"), householdMember(4, "Rui")];
  });

  test("the owner of a multi-member household can mark the account joint, and saving sends it", async () => {
    renderOwnership({ isOwner: true });

    const toggle = screen.getByRole("switch", { name: jointLabel });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    save();

    await waitFor(() => expect(api.editAccount).toHaveBeenCalled());
    expect(api.editAccount.mock.calls[0][0]).toMatchObject({
      accountKey: 7,
      isJoint: true,
    });
  });

  test("a rename leaves the joint setting alone, and saving with nothing changed edits nothing", async () => {
    renderOwnership({ isOwner: true, isJoint: true });

    expect(
      screen.getByRole("switch", { name: jointLabel }).getAttribute("aria-checked"),
    ).toBe("true");
    save();
    await waitFor(() => expect(api.invalidate).toHaveBeenCalled());
    expect(api.editAccount).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole("textbox", { name: /Name/ }), {
      target: { value: "Bills" },
    });
    save();
    await waitFor(() => expect(api.editAccount).toHaveBeenCalled());
    expect(api.editAccount.mock.calls).toEqual([
      [{ accountKey: 7, accountName: "Bills" }],
    ]);
  });

  test("a change read again while the sheet is open is not sent back as it was", async () => {
    const view = renderOwnership({ isOwner: true });
    view.rerender(ownershipSheet({ isOwner: true, isJoint: true }));
    fireEvent.change(screen.getByRole("textbox", { name: /Name/ }), {
      target: { value: "Bills" },
    });
    save();
    await waitFor(() => expect(api.editAccount).toHaveBeenCalledTimes(1));
    expect(api.editAccount.mock.calls[0]).toEqual([
      { accountKey: 7, accountName: "Bills" },
    ]);

    view.unmount();
    api.editAccount.mockClear();
    const renamed = renderOwnership({ isOwner: true });
    renamed.rerender(ownershipSheet({ isOwner: true, accountName: "Renamed" }));
    fireEvent.click(screen.getByRole("switch", { name: jointLabel }));
    save();
    await waitFor(() => expect(api.editAccount).toHaveBeenCalledTimes(1));
    expect(api.editAccount.mock.calls[0]).toEqual([
      { accountKey: 7, isJoint: true },
    ]);
  });

  test("a joint setting already saved can be taken back after a later step failed", async () => {
    api.updateShares.mockRejectedValueOnce(new Error("offline"));
    const user = userEvent.setup();
    renderOwnership({ isOwner: true });
    fireEvent.click(screen.getByRole("switch", { name: jointLabel }));
    await chooseAccess(user, "Rui", "Can view");
    save();
    await waitFor(() => expect(api.toastError).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("switch", { name: jointLabel }));
    save();
    await waitFor(() => expect(api.editAccount).toHaveBeenCalledTimes(2));
    expect(api.editAccount.mock.calls).toEqual([
      [{ accountKey: 7, isJoint: true }],
      [{ accountKey: 7, isJoint: false }],
    ]);
  });

  test("someone who does not own the account does not get the switch", () => {
    renderOwnership({ isOwner: false });

    expect(screen.queryByRole("switch", { name: jointLabel })).toBeNull();
  });

  test("a household of one has no switch, even for the owner", () => {
    api.householdMembers = [householdMember(3, "Ana")];
    renderOwnership({ isOwner: true });

    expect(screen.queryByRole("switch", { name: jointLabel })).toBeNull();
  });
});

const ownedBy = (
  appuserKey: number,
  firstName: string,
  overrides: Partial<AccountOwnershipMember> = {},
): AccountOwnershipMember => ({
  appuserKey,
  canSee: true,
  displayName: firstName,
  firstName,
  isAccountOwner: appuserKey === 3,
  lastName: null,
  percent: 0,
  role: appuserKey === 3 ? "owner" : "member",
  ...overrides,
});

function ownership(
  overrides: Partial<AccountOwnershipResponse> = {},
): AccountOwnershipResponse {
  return {
    accountKey: 7,
    canManage: true,
    formerMembersPercent: 0,
    isJoint: false,
    isSplit: false,
    members: [ownedBy(3, "Ana"), ownedBy(4, "Rui")],
    ...overrides,
  };
}

const shareFor = (name: string) =>
  screen.getByRole("textbox", { name: `Share for ${name}, in percent` }) as HTMLInputElement;

describe("ownership in the account edit sheet", () => {
  beforeEach(() => {
    api.shares = shares();
    api.householdMembers = [householdMember(3, "Ana"), householdMember(4, "Rui")];
  });

  test("splits the account between members and saves the percentages", async () => {
    api.ownership = ownership();
    renderOwnership({ isOwner: true });

    const region = screen.getByRole("region", { name: "Ownership" });
    fireEvent.click(within(region).getByRole("switch", { name: "Split between members" }));
    expect(shareFor("Ana").value).toBe("100");
    fireEvent.change(shareFor("Ana"), { target: { value: "60" } });
    fireEvent.change(shareFor("Rui"), { target: { value: "40" } });
    expect(within(region).getByRole("status").textContent).toBe("Total: 100% of 100%");
    save();

    await waitFor(() =>
      expect(api.updateOwnership).toHaveBeenCalledWith([
        { appuserKey: 3, percent: 60 },
        { appuserKey: 4, percent: 40 },
      ]),
    );
  });

  test("refuses to save shares that do not add up to 100%", async () => {
    api.ownership = ownership({
      isSplit: true,
      members: [ownedBy(3, "Ana", { percent: 50 }), ownedBy(4, "Rui", { percent: 50 })],
    });
    renderOwnership({ isOwner: true });

    fireEvent.change(shareFor("Rui"), { target: { value: "40" } });
    expect(screen.getByRole("status").textContent).toBe("Total: 90% of 100%");
    save();

    await waitFor(() => expect(api.toastError).toHaveBeenCalledWith("The shares must add up to 100%."));
    expect(api.updateOwnership).not.toHaveBeenCalled();
    expect(api.editAccount).not.toHaveBeenCalled();
  });

  test("switching the split off stops splitting the account", async () => {
    api.ownership = ownership({
      isSplit: true,
      members: [ownedBy(3, "Ana", { percent: 50 }), ownedBy(4, "Rui", { percent: 50 })],
    });
    renderOwnership({ isOwner: true });

    fireEvent.click(screen.getByRole("switch", { name: "Split between members" }));
    save();

    await waitFor(() => expect(api.updateOwnership).toHaveBeenCalledWith([]));
  });

  test("saving without touching it sends no ownership change", async () => {
    api.ownership = ownership();
    renderOwnership({ isOwner: true });

    save();

    await waitFor(() => expect(api.invalidate).toHaveBeenCalled());
    expect(api.updateOwnership).not.toHaveBeenCalled();
  });

  test("someone who cannot change it sees the shares without the controls", () => {
    api.ownership = ownership({
      canManage: false,
      formerMembersPercent: 10,
      isSplit: true,
      members: [ownedBy(3, "Ana", { percent: 60 }), ownedBy(4, "Rui", { percent: 30 })],
    });
    renderOwnership({ isOwner: false });

    const region = screen.getByRole("region", { name: "Ownership" });
    expect(within(region).queryByRole("switch")).toBeNull();
    expect(within(region).queryAllByRole("textbox")).toHaveLength(0);
    expect(within(region).getByText("60%")).toBeTruthy();
    expect(within(region).getByText(/10% belongs to people who have left/)).toBeTruthy();
  });

  test("a household of one has no ownership section", () => {
    api.householdMembers = [householdMember(3, "Ana")];
    api.ownership = ownership();
    renderOwnership({ isOwner: true });

    expect(screen.queryByRole("region", { name: "Ownership" })).toBeNull();
  });
});
