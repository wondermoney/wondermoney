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
  sharesReadAgain: true,
  sharesFailed: false,
  ownership: undefined as AccountOwnershipResponse | undefined,
  editAccount: vi.fn(),
  updateCard: vi.fn(),
  invalidate: vi.fn(),
  updateShares: vi.fn(),
  updateOwnership: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  toastDismiss: vi.fn(),
  onOpenChange: vi.fn(),
  householdMembers: [] as HouseholdMember[],
}));

vi.mock("sonner", () => ({
  toast: {
    error: api.toastError,
    success: api.toastSuccess,
    warning: api.toastWarning,
    dismiss: api.toastDismiss,
  },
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
    isError: api.sharesFailed || api.shares === undefined,
    isFetchedAfterMount: api.sharesReadAgain,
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
  api.toastError.mockClear();
  api.toastSuccess.mockClear();
  api.toastWarning.mockClear();
  api.toastDismiss.mockClear();
  api.onOpenChange.mockClear();
  api.invalidate.mockReset();
  api.updateShares.mockReset().mockResolvedValue(undefined);
  api.updateOwnership.mockReset().mockResolvedValue(undefined);
  api.ownership = undefined;
  api.householdMembers = [];
});
afterEach(() => {
  cleanup();
  api.sharesReadAgain = true;
  api.sharesFailed = false;
});

const answered = (status: number) =>
  Object.assign(new Error(String(status)), { response: { status } });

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

const everyone = [
  { appuserKey: 4, access: "write" },
  { appuserKey: 5, access: "read" },
];
const namesEveryone = (isPrivate: boolean) =>
  shares({
    isPrivate,
    members: [
      ana,
      { ...rui, share: "write", access: "write" },
      { ...eva, share: "read", access: "read" },
    ],
  });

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

const wholeHousehold = () =>
  screen.queryByRole("switch", { name: "Share with the whole household" });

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
    api.updateCard.mockRejectedValueOnce(answered(422));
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
      within(sharing).getByText(
        "People who join your household later can see and edit it too.",
      ),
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

  test("the choice waits for the newest list, which the name does not", () => {
    api.shares = namesEveryone(false);
    api.sharesReadAgain = false;
    const sheet = () => ownershipSheet({ isOwner: true });
    const view = renderOwnership({ isOwner: true });
    const isDisabled = (element: HTMLElement) =>
      (element as HTMLButtonElement | HTMLInputElement).disabled;
    expect(isDisabled(wholeHousehold()!)).toBe(true);
    expect(isDisabled(screen.getByRole("textbox", { name: /^Name/ }))).toBe(false);

    // It could not be read: the list from before stays, and can be changed.
    api.sharesReadAgain = true;
    api.sharesFailed = true;
    view.rerender(sheet());
    expect(screen.queryByText(/Sharing could not be loaded/)).toBeNull();
    expect(accessFor("Rui").textContent).toBe("Can edit");
    expect(isDisabled(wholeHousehold()!)).toBe(false);
  });

  test("a private account on which everyone gets their maximum stays private until it is shared with the whole household", async () => {
    const user = userEvent.setup();
    api.shares = shares({
      isPrivate: true,
      members: [ana, { ...rui, share: "read", access: "read" }, eva],
    });
    // The answer to a save is the new list, which the sheet then shows.
    api.updateShares.mockImplementationOnce(async () => {
      api.shares = namesEveryone(true);
    });
    renderSheet();

    await chooseAccess(user, "Rui", "Can edit");
    expect(wholeHousehold()).toBeNull();
    await chooseAccess(user, "Eva", "Can view");
    expect(wholeHousehold()?.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/won't see it until someone shares it/)).toBeTruthy();
    save();
    await waitFor(() =>
      expect(api.updateShares).toHaveBeenLastCalledWith({
        isPrivate: true,
        shares: everyone,
      }),
    );
    await waitFor(() => expect(api.toastSuccess).toHaveBeenCalled());

    await user.click(wholeHousehold()!);
    expect(screen.getByText(/later can see and edit it too/)).toBeTruthy();
    save();
    await waitFor(() =>
      expect(api.updateShares).toHaveBeenLastCalledWith({
        isPrivate: false,
        shares: [],
      }),
    );
    expect(api.editAccount).not.toHaveBeenCalled();
  });

  test.each([
    ["a private account that names everyone is shared", true, { isPrivate: false, shares: [] }],
    ["a shared account is made private, keeping everyone on it,", false, { isPrivate: true, shares: everyone }],
  ])("%s in one save, and not before the choice is used", async (_what, isPrivate, sent) => {
    const user = userEvent.setup();
    api.shares = namesEveryone(isPrivate);
    renderSheet();
    expect(wholeHousehold()?.getAttribute("aria-checked")).toBe(String(!isPrivate));
    await user.click(wholeHousehold()!);
    await user.click(wholeHousehold()!);
    save();
    await waitFor(() => expect(api.toastSuccess).toHaveBeenCalledTimes(1));
    expect(api.updateShares).not.toHaveBeenCalled();

    await user.click(wholeHousehold()!);
    save();
    await waitFor(() => expect(api.updateShares.mock.calls).toEqual([[sent]]));
  });

  test("a member lowered and raised again leaves a shared account shared", async () => {
    const user = userEvent.setup();
    api.shares = shares();
    renderSheet();
    await chooseAccess(user, "Rui", "Can view");
    expect(wholeHousehold()).toBeNull();
    await chooseAccess(user, "Rui", "Can edit");
    expect(wholeHousehold()?.getAttribute("aria-checked")).toBe("true");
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
    expect(wholeHousehold()).toBeNull();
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
  creditCard = null,
  isOwner,
  isJoint = false,
}: {
  accountName?: string;
  creditCard?: Parameters<typeof AccountEditSheet>[0]["creditCard"];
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
      creditCard={creditCard}
      isOpen
      isOwner={isOwner}
      isJoint={isJoint}
      onOpenChange={api.onOpenChange}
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
    api.updateShares.mockRejectedValueOnce(answered(400));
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

describe("after a save without an answer", () => {
  const card = {
    statementCloseDay: 25,
    paymentDueDay: 10,
    creditLimit: 1500,
    minimumPaymentPercent: 5,
  };
  const noAnswer = new Error("Network Error");
  const nameField = () => screen.getByRole("textbox", { name: /^Name/ });
  const rename = (value: string) =>
    fireEvent.change(nameField(), { target: { value } });
  const saveUnanswered = async (times = 1) => {
    save();
    await waitFor(() =>
      expect(api.toastWarning).toHaveBeenCalledTimes(times),
    );
  };
  const saveAnswered = async () => {
    save();
    await waitFor(() => expect(api.onOpenChange).toHaveBeenCalledWith(false));
  };

  beforeEach(() => {
    api.shares = shares();
    api.householdMembers = [householdMember(3, "Ana"), householdMember(4, "Rui")];
  });

  test.each([
    ["a dropped connection", noAnswer],
    ["a server error", answered(502)],
  ])(
    "%s stays open and says that saving again is fine, never that it was saved",
    async (_what, error) => {
      api.editAccount.mockRejectedValueOnce(error);
      renderOwnership({ isOwner: true });
      rename("Bills");
      await saveUnanswered();

      expect(api.toastWarning).toHaveBeenCalledWith(
        commonMessages.saveUnconfirmed.title,
        {
          description: commonMessages.saveUnconfirmed.repeatable,
          id: "account-save-unconfirmed-7",
        },
      );
      expect(api.toastError).not.toHaveBeenCalled();
      expect(api.toastSuccess).not.toHaveBeenCalled();
      expect(api.onOpenChange).not.toHaveBeenCalled();
      expect(nameField()).toHaveProperty("value", "Bills");

      // An answered save takes the message away, so the two never stand together.
      expect(api.toastDismiss).not.toHaveBeenCalled();
      await saveAnswered();
      expect(api.toastDismiss).toHaveBeenCalledWith("account-save-unconfirmed-7");
    },
  );

  test("the form can be used again while the figures are still being read", async () => {
    api.invalidate.mockReturnValue(new Promise(() => {}));
    api.editAccount.mockRejectedValueOnce(noAnswer);
    renderOwnership({ isOwner: true });
    rename("Bills");
    await saveUnanswered();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
  });

  test("a name and a joint setting that were taken back are sent", async () => {
    api.editAccount.mockRejectedValueOnce(noAnswer);
    renderOwnership({ isOwner: true });
    rename("Bills");
    fireEvent.click(screen.getByRole("switch", { name: jointLabel }));
    await saveUnanswered();

    rename("Everyday card");
    fireEvent.click(screen.getByRole("switch", { name: jointLabel }));
    await saveAnswered();

    expect(api.editAccount).toHaveBeenLastCalledWith({
      accountKey: 7,
      accountName: "Everyday card",
      isJoint: false,
    });
    expect(api.toastSuccess).toHaveBeenCalledTimes(1);
  });

  test("a refusal does not settle it: the name is sent until a save of it is answered", async () => {
    api.editAccount
      .mockRejectedValueOnce(noAnswer)
      .mockRejectedValueOnce(answered(422));
    renderOwnership({ isOwner: true });
    rename("Bills");
    await saveUnanswered();
    rename("Everyday card");
    save();
    await waitFor(() => expect(api.toastError).toHaveBeenCalledTimes(1));
    expect(api.onOpenChange).not.toHaveBeenCalled();
    await saveAnswered();
    expect(api.editAccount).toHaveBeenCalledTimes(3);
  });

  test("only what got no answer is sent again", async () => {
    api.updateCard.mockRejectedValueOnce(noAnswer);
    renderOwnership({ creditCard: card, isOwner: true });
    fireEvent.change(screen.getByLabelText("Credit limit"), {
      target: { value: "2000" },
    });
    await saveUnanswered();
    fireEvent.change(screen.getByLabelText("Credit limit"), {
      target: { value: "1500" },
    });
    await saveAnswered();

    expect(api.updateCard).toHaveBeenLastCalledWith({ accountKey: 7, ...card });
    expect(api.editAccount).not.toHaveBeenCalled();
    expect(api.updateShares).not.toHaveBeenCalled();
  });

  test("an account that may have become a card stays one, as no save turns it back", async () => {
    api.updateCard.mockRejectedValueOnce(noAnswer);
    renderOwnership({ isOwner: true });
    const toggle = screen.getByRole("switch", { name: "Credit card account" });
    fireEvent.click(toggle);
    await saveUnanswered();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    expect(toggle).toHaveProperty("disabled", true);
    await saveAnswered();
    expect(api.updateCard).toHaveBeenCalledTimes(2);
  });

  test("sharing that was taken back is sent, and only for the people named", async () => {
    const user = userEvent.setup();
    api.updateShares.mockRejectedValueOnce(noAnswer);
    renderOwnership({ isOwner: true });
    await chooseAccess(user, "Rui", "Hidden");
    await saveUnanswered();
    await chooseAccess(user, "Rui", "Can edit");
    await saveAnswered();
    expect(api.updateShares).toHaveBeenCalledTimes(2);
    expect(api.updateShares).toHaveBeenLastCalledWith({
      isPrivate: true,
      shares: everyone,
    });
  });

  test("a private account stays private when its sharing is taken back, though every member has all they can get", async () => {
    const user = userEvent.setup();
    const privateTo = (access: "read" | "write") =>
      shares({
        isPrivate: true,
        members: [
          ana,
          { ...rui, share: access, access },
          { ...eva, share: "read", access: "read" },
        ],
      });
    api.shares = privateTo("write");
    api.updateShares.mockRejectedValueOnce(noAnswer);
    const view = renderOwnership({ isOwner: true });
    await chooseAccess(user, "Rui", "Can view");
    await saveUnanswered();
    // Read again meanwhile: the save had arrived after all.
    api.shares = privateTo("read");
    view.rerender(ownershipSheet({ isOwner: true }));
    await chooseAccess(user, "Rui", "Can edit");
    await saveAnswered();
    expect(api.updateShares).toHaveBeenLastCalledWith({
      isPrivate: true,
      shares: [
        { appuserKey: 4, access: "write" },
        { appuserKey: 5, access: "read" },
      ],
    });
  });

  const ruiCan = (access: "read" | "write") => ({ ...rui, share: access, access });
  const evaCanView: AccountShareMember = { ...eva, share: "read", access: "read" };
  test.each<
    [
      string,
      Partial<AccountSharesResponse>,
      AccountShareMember[],
      AccountShareMember[],
    ]
  >([
    [
      "private, with a member who has left",
      { isPrivate: true, members: [ana, ruiCan("write"), evaCanView] },
      [ana, ruiCan("write")],
      [ana, ruiCan("read")],
    ],
    [
      "shared with the household",
      { isPrivate: false },
      [ana, ruiCan("write"), evaCanView],
      [ana, ruiCan("read"), evaCanView],
    ],
    [
      "private, with less for a member",
      { isPrivate: true, members: [ana, ruiCan("read"), evaCanView] },
      [ana, ruiCan("write"), evaCanView],
      [ana, ruiCan("read"), evaCanView],
    ],
    [
      "the same, and a member leaves after the save",
      { isPrivate: true, members: [ana, ruiCan("write"), evaCanView] },
      [ana, ruiCan("write"), evaCanView],
      [ana, ruiCan("read")],
    ],
  ])(
    "a private account stays private when the list first shown was an old one: %s",
    async (_what, old, now, afterwards) => {
      const user = userEvent.setup();
      api.shares = shares(old);
      api.updateShares.mockRejectedValueOnce(noAnswer);
      const view = renderOwnership({ isOwner: true });
      const read = (members: AccountShareMember[]) => {
        api.shares = shares({ isPrivate: true, members });
        view.rerender(ownershipSheet({ isOwner: true }));
      };
      read(now);
      expect(accessFor("Rui").textContent).toBe("Can edit");
      await chooseAccess(user, "Rui", "Can view");
      await saveUnanswered();
      read(afterwards);
      await chooseAccess(user, "Rui", "Can edit");
      await saveAnswered();
      expect(api.updateShares).toHaveBeenCalledTimes(2);
      expect(api.updateShares).toHaveBeenLastCalledWith({
        isPrivate: true,
        shares: afterwards.slice(1).map(({ appuserKey, role }) => ({
          appuserKey,
          access: role === "viewer" ? "read" : "write",
        })),
      });
    },
  );

  test.each([[true], [false]])(
    "the choice to share with the whole household is taken back: private before, %s",
    async (isPrivate) => {
      const user = userEvent.setup();
      api.shares = namesEveryone(isPrivate);
      api.updateShares.mockRejectedValueOnce(noAnswer);
      const view = renderOwnership({ isOwner: true });
      await user.click(wholeHousehold()!);
      await saveUnanswered();
      // Read again meanwhile: the save had arrived after all.
      api.shares = namesEveryone(!isPrivate);
      view.rerender(ownershipSheet({ isOwner: true }));
      await user.click(wholeHousehold()!);
      await saveAnswered();
      expect(api.updateShares).toHaveBeenCalledTimes(2);
      expect(api.updateShares).toHaveBeenLastCalledWith(
        isPrivate
          ? { isPrivate: true, shares: everyone }
          : { isPrivate: false, shares: [] },
      );
    },
  );

  const evaHidden: AccountShareMember = { ...eva, share: null, access: "hidden" };
  test.each<[string, AccountShareMember[], AccountShareMember[], string[], unknown[]]>([
    [
      "someone else gave a member access",
      [ana, ruiCan("write"), evaHidden],
      [ana, ruiCan("write"), evaCanView],
      ["Can edit"],
      [
        { appuserKey: 4, access: "write" },
        { appuserKey: 5, access: "read" },
      ],
    ],
    [
      "the member it was about has left",
      [ana, ruiCan("write"), evaCanView],
      [ana, evaCanView],
      [],
      [{ appuserKey: 5, access: "read" }],
    ],
    [
      "the member it was about becomes a viewer",
      [ana, ruiCan("write"), evaCanView],
      [ana, { ...ruiCan("read"), role: "viewer" }, evaCanView],
      [],
      [
        { appuserKey: 4, access: "read" },
        { appuserKey: 5, access: "read" },
      ],
    ],
  ])(
    "a private account stays private when meanwhile %s",
    async (_what, before, afterwards, undo, sent) => {
      const user = userEvent.setup();
      api.shares = shares({ isPrivate: true, members: before });
      api.updateShares.mockRejectedValueOnce(noAnswer);
      const view = renderOwnership({ isOwner: true });
      await chooseAccess(user, "Rui", "Can view");
      await saveUnanswered();
      api.shares = shares({ isPrivate: true, members: afterwards });
      view.rerender(ownershipSheet({ isOwner: true }));
      for (const choice of undo) await chooseAccess(user, "Rui", choice);
      await saveAnswered();
      expect(api.updateShares).toHaveBeenLastCalledWith({
        isPrivate: true,
        shares: sent,
      });
    },
  );

  test("a shared account stays private after a save without an answer, until it is shared again", async () => {
    const user = userEvent.setup();
    api.shares = namesEveryone(false);
    api.updateShares.mockRejectedValue(noAnswer);
    const view = renderOwnership({ isOwner: true });
    await chooseAccess(user, "Rui", "Can view");
    await saveUnanswered();
    api.shares = shares({
      isPrivate: true,
      members: [ana, ruiCan("read"), evaCanView],
    });
    view.rerender(ownershipSheet({ isOwner: true }));
    await chooseAccess(user, "Rui", "Can edit");
    expect(wholeHousehold()!.getAttribute("aria-checked")).toBe("false");
    await saveUnanswered(2);
    expect(api.updateShares).toHaveBeenLastCalledWith({
      isPrivate: true,
      shares: everyone,
    });
    await user.click(wholeHousehold()!);
    api.updateShares.mockResolvedValue(undefined);
    await saveAnswered();
    expect(api.updateShares).toHaveBeenLastCalledWith({
      isPrivate: false,
      shares: [],
    });
  });

  test("a shared account isn't shared again because the member hidden from it leaves", async () => {
    const user = userEvent.setup();
    api.shares = namesEveryone(false);
    api.updateShares.mockRejectedValueOnce(noAnswer);
    const view = renderOwnership({ isOwner: true });
    await chooseAccess(user, "Rui", "Hidden");
    await saveUnanswered();
    api.shares = shares({ isPrivate: false, members: [ana, evaCanView] });
    view.rerender(ownershipSheet({ isOwner: true }));
    expect(wholeHousehold()!.getAttribute("aria-checked")).toBe("false");
    await saveAnswered();
    expect(api.updateShares).toHaveBeenLastCalledWith({
      isPrivate: true,
      shares: [{ appuserKey: 5, access: "read" }],
    });
  });

  test("a card that keeps failing holds back neither the name nor the sharing", async () => {
    const user = userEvent.setup();
    api.updateCard.mockRejectedValue(answered(500));
    renderOwnership({ creditCard: card, isOwner: true });
    fireEvent.change(screen.getByLabelText("Credit limit"), {
      target: { value: "2000" },
    });
    await saveUnanswered();
    rename("Bills");
    await chooseAccess(user, "Rui", "Can view");
    await saveUnanswered(2);
    expect(api.editAccount).toHaveBeenCalledWith({
      accountKey: 7,
      accountName: "Bills",
    });
    expect(api.updateShares).toHaveBeenCalledTimes(1);
    expect(api.updateCard).toHaveBeenCalledTimes(2);
    expect(api.toastSuccess).not.toHaveBeenCalled();
    expect(api.onOpenChange).not.toHaveBeenCalled();
  });

  test("what was answered is not sent again after the card failed, and a split is undone at once", async () => {
    const user = userEvent.setup();
    api.ownership = ownership();
    api.updateCard.mockRejectedValue(answered(500));
    const view = renderOwnership({ creditCard: card, isOwner: true });
    fireEvent.change(screen.getByLabelText("Credit limit"), {
      target: { value: "2000" },
    });
    await saveUnanswered();
    await chooseAccess(user, "Rui", "Can view");
    const split = screen.getByRole("switch", { name: "Split between members" });
    fireEvent.click(split);
    fireEvent.change(shareFor("Ana"), { target: { value: "50" } });
    fireEvent.change(shareFor("Rui"), { target: { value: "50" } });
    await saveUnanswered(2);
    expect(api.updateShares).toHaveBeenCalledTimes(1);
    expect(api.updateOwnership).toHaveBeenCalledTimes(1);
    // The card is tried first: the sharing can take away the right to change it.
    expect(api.updateCard.mock.invocationCallOrder[1]).toBeLessThan(
      api.updateShares.mock.invocationCallOrder[0]!,
    );

    // The split is stored, and someone else has hidden the account from Rui since.
    api.shares = shares({ isPrivate: true, members: [ana, rui, evaCanView] });
    api.ownership = ownership({
      isSplit: true,
      members: [ownedBy(3, "Ana", { percent: 50 }), ownedBy(4, "Rui", { percent: 50 })],
    });
    view.rerender(ownershipSheet({ creditCard: card, isOwner: true }));
    expect(accessFor("Rui").textContent).toBe("Hidden");
    await saveUnanswered(3);
    expect(api.updateShares).toHaveBeenCalledTimes(1);
    expect(api.updateOwnership).toHaveBeenCalledTimes(1);
    fireEvent.click(split);
    expect(split.getAttribute("aria-checked")).toBe("false");
  });

  test("a split someone else made is shown, and not removed by taking back a change", async () => {
    api.ownership = ownership();
    api.updateOwnership.mockRejectedValueOnce(noAnswer);
    const view = renderOwnership({ isOwner: true });
    // The list first shown was an old one.
    api.ownership = ownership({
      isSplit: true,
      members: [ownedBy(3, "Ana", { percent: 50 }), ownedBy(4, "Rui", { percent: 50 })],
    });
    view.rerender(ownershipSheet({ isOwner: true }));
    fireEvent.change(shareFor("Ana"), { target: { value: "60" } });
    fireEvent.change(shareFor("Rui"), { target: { value: "40" } });
    await saveUnanswered();
    fireEvent.change(shareFor("Ana"), { target: { value: "50" } });
    fireEvent.change(shareFor("Rui"), { target: { value: "50" } });
    await saveAnswered();
    expect(api.updateOwnership).toHaveBeenLastCalledWith([
      { appuserKey: 3, percent: 50 },
      { appuserKey: 4, percent: 50 },
    ]);
  });

  test("a split that was taken back is sent", async () => {
    api.ownership = ownership();
    api.updateOwnership.mockRejectedValueOnce(noAnswer);
    renderOwnership({ isOwner: true });
    const split = screen.getByRole("switch", { name: "Split between members" });
    fireEvent.click(split);
    await saveUnanswered();
    fireEvent.click(split);
    await saveAnswered();
    expect(api.updateOwnership).toHaveBeenCalledTimes(2);
    expect(api.updateOwnership).toHaveBeenLastCalledWith([]);
  });
});

test.each([
  ["shared", false],
  ["private", true],
])(
  "a member of a %s account, already saved with less, gets it back after the ownership was refused",
  async (_what, isPrivate) => {
    const user = userEvent.setup();
    const ruiCan = (access: "read" | "write") =>
      shares({
        isPrivate: isPrivate || access === "read",
        members: [
          ana,
          { ...rui, share: access, access },
          { ...eva, share: "read", access: "read" },
        ],
      });
    api.shares = ruiCan("write");
    // The answer to a save is the new list, which the sheet then shows.
    api.updateShares.mockImplementationOnce(async () => {
      api.shares = ruiCan("read");
    });
    api.householdMembers = [householdMember(3, "Ana"), householdMember(4, "Rui")];
    api.ownership = ownership();
    api.updateOwnership.mockRejectedValueOnce(answered(403));
    renderOwnership({ isOwner: true });
    await chooseAccess(user, "Rui", "Can view");
    const split = screen.getByRole("switch", { name: "Split between members" });
    fireEvent.click(split);
    save();
    await waitFor(() => expect(api.updateOwnership).toHaveBeenCalledTimes(1));

    await chooseAccess(user, "Rui", "Can edit");
    fireEvent.click(split);
    save();
    await waitFor(() => expect(api.updateShares).toHaveBeenCalledTimes(2));
    // Private as saved, until it is shared with the whole household.
    expect(api.updateShares).toHaveBeenLastCalledWith({
      isPrivate: true,
      shares: [
        { appuserKey: 4, access: "write" },
        { appuserKey: 5, access: "read" },
      ],
    });
  },
);

test("a choice put back before saving does not override a newer list", async () => {
  const user = userEvent.setup();
  const list = (ruiCan: Partial<AccountShareMember>) =>
    shares({
      isPrivate: true,
      members: [
        ana,
        { ...rui, ...ruiCan },
        { ...eva, share: "read", access: "read" },
      ],
    });
  api.shares = list({ share: "write", access: "write" });
  api.householdMembers = [householdMember(3, "Ana"), householdMember(4, "Rui")];
  api.ownership = ownership();
  const view = renderOwnership({ isOwner: true });
  await chooseAccess(user, "Rui", "Can view");
  await chooseAccess(user, "Rui", "Can edit");
  const split = screen.getByRole("switch", { name: "Split between members" });
  fireEvent.click(split);
  fireEvent.click(split);

  // Someone else hid the account from Rui and split it meanwhile.
  api.shares = list({});
  api.ownership = ownership({
    isSplit: true,
    members: [ownedBy(3, "Ana", { percent: 50 }), ownedBy(4, "Rui", { percent: 50 })],
  });
  view.rerender(ownershipSheet({ isOwner: true }));
  expect(accessFor("Rui").textContent).toBe("Hidden");
  expect(split.getAttribute("aria-checked")).toBe("true");
  fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), {
    target: { value: "Bills" },
  });
  save();
  await waitFor(() => expect(api.onOpenChange).toHaveBeenCalledWith(false));
  expect(api.editAccount).toHaveBeenCalledTimes(1);
  expect(api.updateShares).not.toHaveBeenCalled();
  expect(api.updateOwnership).not.toHaveBeenCalled();
});

test("shares typed and put back before saving do not override newer ones", async () => {
  const split = (ana: number, rui: number) =>
    ownership({
      isSplit: true,
      members: [ownedBy(3, "Ana", { percent: ana }), ownedBy(4, "Rui", { percent: rui })],
    });
  api.shares = shares();
  api.householdMembers = [householdMember(3, "Ana"), householdMember(4, "Rui")];
  api.ownership = split(50, 50);
  const view = renderOwnership({ isOwner: true });
  fireEvent.change(shareFor("Ana"), { target: { value: "60" } });
  fireEvent.change(shareFor("Ana"), { target: { value: "50.0" } });
  expect(shareFor("Ana").value).toBe("50.0");

  api.ownership = split(70, 30);
  view.rerender(ownershipSheet({ isOwner: true }));
  expect(shareFor("Ana").value).toBe("70");
  fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), {
    target: { value: "Bills" },
  });
  save();
  await waitFor(() => expect(api.onOpenChange).toHaveBeenCalledWith(false));
  expect(api.updateOwnership).not.toHaveBeenCalled();
});

test("a member two people lowered and one put back doesn't share a private account", async () => {
  const user = userEvent.setup();
  const list = (access: "read" | "write") =>
    shares({
      isPrivate: true,
      members: [
        ana,
        { ...rui, share: access, access },
        { ...eva, share: "read", access: "read" },
      ],
    });
  api.shares = list("write");
  const view = renderOwnership({ isOwner: true });
  await chooseAccess(user, "Rui", "Can view");
  // Someone else did the same and saved it first.
  api.shares = list("read");
  view.rerender(ownershipSheet({ isOwner: true }));
  await chooseAccess(user, "Rui", "Can edit");
  expect(wholeHousehold()!.getAttribute("aria-checked")).toBe("false");
  save();
  await waitFor(() => expect(api.onOpenChange).toHaveBeenCalledWith(false));
  expect(api.updateShares.mock.calls).toEqual([
    [
      {
        isPrivate: true,
        shares: [
          { appuserKey: 4, access: "write" },
          { appuserKey: 5, access: "read" },
        ],
      },
    ],
  ]);
});
