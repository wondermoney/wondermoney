// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  type Rule,
  type RuleAction,
  type RuleCondition,
  rulesKey,
} from "@/lib/api/rule/useRules";

import enCommon from "../../messages/en/common.json";
import enReports from "../../messages/en/reports.json";
import enRules from "../../messages/en/rules.json";
import enTransactions from "../../messages/en/transactions.json";
import ptCommon from "../../messages/pt/common.json";
import ptReports from "../../messages/pt/reports.json";
import ptRules from "../../messages/pt/rules.json";
import ptTransactions from "../../messages/pt/transactions.json";
import { RuleEditorDialog } from "./RuleEditorDialog";

const api = vi.hoisted(() => ({ patch: vi.fn(), post: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock("@/lib/api/api", () => ({ default: api }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api/account/useTransactionMerchants", () => ({
  default: () => ({ data: { transactionMerchants: [{ name: "Bakery" }] } }),
}));
vi.mock("@/lib/api/tag/useTags", () => ({
  MAX_TAGS_PER_TRANSACTION: 50,
  tagsKey: ["tags"],
  default: () => ({
    data: { tags: [{ tagKey: 1, name: "Work", color: "#94a3b8" }] },
    isLoading: false,
    isError: false,
  }),
  getTags: vi.fn(),
  useCreateTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("./useRuleLookups", () => ({
  useRuleLookups: () => ({
    categories: [],
    lookups: {
      account: (key: number) => ({ 1: "Checking", 2: "Savings", 3: "Shared to view" })[key],
      amount: String,
      category: () => undefined,
      tag: (key: number) => ({ 1: "Work" })[key],
      transactionType: String,
    },
    options: {
      accounts: [
        { value: "1", label: "Checking" },
        { value: "2", label: "Savings" },
        { value: "3", label: "Shared to view", readOnly: true },
      ],
      categories: [],
      currencies: [],
      transactionTypes: [],
    },
  }),
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  window.matchMedia ??= ((query: string) => ({
    addEventListener: () => {},
    matches: true,
    media: query,
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  for (const mock of [api.patch, api.post, toast.error, toast.success])
    mock.mockReset();
});
afterEach(cleanup);

const preview = { data: { matchCount: 1, changeCount: 1, transactions: [] } };

/** The API's answer when something the rule names was not found. */
const notFound = (path?: string, code = "rule_reference_not_found") => ({
  response: {
    status: 400,
    data: {
      code,
      message: `Validation error: Merchant not found at "${path}"`,
      ...(path === undefined ? {} : { details: { path } }),
    },
  },
});

const description: RuleCondition = {
  field: "description",
  operator: "contains",
  source: "cleaned",
  value: "BAKERY",
};
const setMerchant: RuleAction = { type: "set_merchant", merchantId: 9 };

const messagesOf = {
  en: { ...enCommon, ...enReports, ...enRules, ...enTransactions },
  pt: { ...ptCommon, ...ptReports, ...ptRules, ...ptTransactions },
};

function renderEditor({
  conditions = [description],
  actions = [{ type: "mark_reviewed" }, setMerchant],
  locale = "en",
  name = "Bread and cakes",
}: {
  conditions?: RuleCondition[];
  actions?: RuleAction[];
  locale?: "en" | "pt";
  /** What the name is changed to, so that there is something to save. */
  name?: string;
} = {}) {
  const rule: Rule = {
    ruleKey: 7,
    name: "Bread",
    active: true,
    match: "all",
    stopProcessing: false,
    position: 0,
    ownerAppuserKey: 1,
    conditions,
    actions,
  };
  const onOpenChange = vi.fn();
  const client = new QueryClient();
  client.setQueryData(rulesKey, { rules: [rule] });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale={locale} messages={messagesOf[locale]}>
        <RuleEditorDialog open onOpenChange={onOpenChange} rule={rule} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole("textbox", { name: /^(Name|Nome)$/ }), {
    target: { value: name },
  });
  return { client, onOpenChange, user: userEvent.setup() };
}

/** The condition or action row holding the control with this label. */
const rowOf = (label: string) =>
  within(screen.getByRole("combobox", { name: label }).closest("li")!);
const panel = () => within(screen.getByRole("region"));
const save = () => screen.getByRole("button", { name: "Save rule" });

const chooseMerchant = "Choose another merchant, or change the action.";

it("says beside the action what to change when saving does not find its merchant, and keeps the edits", async () => {
  api.post.mockResolvedValue(preview);
  api.patch.mockRejectedValue(notFound("body.actions[1].merchantId"));
  const { onOpenChange, user } = renderEditor();
  const name = screen.getByLabelText("Name");
  await user.clear(name);
  await user.type(name, "Bread and cakes");

  await user.click(save());

  expect(
    (await rowOf("Action 2").findByRole("alert")).textContent,
  ).toBe(chooseMerchant);
  expect(rowOf("Action 1").queryByRole("alert")).toBe(null);
  expect(toast.error).toHaveBeenCalledWith("The rule could not be saved.", {
    description: chooseMerchant,
  });
  expect(onOpenChange).not.toHaveBeenCalled();
  expect((name as HTMLInputElement).value).toBe("Bread and cakes");
  expect(document.body.textContent).not.toContain("Validation error");
});

it("says the same in the preview as beside the action, and stops once another merchant is chosen", async () => {
  api.post.mockImplementation((_url: string, draft: { actions: object[] }) =>
    draft.actions.some((action) => "merchantId" in action)
      ? Promise.reject(notFound("body.actions[1].merchantId"))
      : Promise.resolve(preview),
  );
  const { user } = renderEditor();

  expect(await panel().findByText(chooseMerchant)).toBeTruthy();
  expect(rowOf("Action 2").getByRole("alert").textContent).toBe(chooseMerchant);

  await user.click(screen.getByText("The merchant saved with this rule"));
  await user.click(await screen.findByRole("option", { name: "Bakery" }));

  expect(await panel().findByText("1 transaction matches")).toBeTruthy();
  expect(screen.queryByText(chooseMerchant)).toBe(null);
});

it("replaces an account that was not found with the one chosen next", async () => {
  const missing = 9;
  api.post.mockImplementation(
    (_url: string, draft: { conditions: { values?: number[] }[] }) =>
      draft.conditions[1]?.values?.includes(missing)
        ? Promise.reject(notFound("body.conditions[1].values"))
        : Promise.resolve(preview),
  );
  const { user } = renderEditor({
    conditions: [
      description,
      { field: "account", operator: "in", values: [1, missing] },
    ],
  });

  const message = "Choose another account, or change the condition.";
  expect(await panel().findByText(message)).toBeTruthy();
  expect(
    rowOf("Value for condition 2").getByRole("alert").textContent,
  ).toBe(message);

  await user.click(
    screen.getByRole("combobox", { name: "Value for condition 2" }),
  );
  await user.click(await screen.findByRole("option", { name: "Savings" }));

  await waitFor(() =>
    expect(api.post.mock.lastCall?.[1]).toMatchObject({
      conditions: [{ field: "description" }, { values: [1, 2] }],
    }),
  );
  // The open list covers the rest of the dialog for a screen reader.
  await user.keyboard("{Escape}");
  expect(await panel().findByText("1 transaction matches")).toBeTruthy();
});

it("keeps the message while another row changes, until a newer preview answers", async () => {
  api.post.mockResolvedValue(preview);
  api.patch.mockRejectedValue(notFound("body.actions[1].merchantId"));
  const { user } = renderEditor();
  await user.click(save());
  await rowOf("Action 2").findByRole("alert");

  await user.type(screen.getByLabelText("Value for condition 1"), "S");

  expect(rowOf("Action 2").getByRole("alert").textContent).toBe(chooseMerchant);
  await waitFor(() => expect(screen.queryByRole("alert")).toBe(null));
});

it("keeps the message when a preview of the same rule answers after the save", async () => {
  let answer: (value: unknown) => void = () => {};
  api.post.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  api.patch.mockRejectedValue(notFound("body.actions[1].merchantId"));
  const { user } = renderEditor();
  await user.click(save());
  await rowOf("Action 2").findByRole("alert");

  answer(preview);

  expect(await panel().findByText("1 transaction matches")).toBeTruthy();
  expect(rowOf("Action 2").getByRole("alert").textContent).toBe(chooseMerchant);
});

it("replaces a missing account when the rule was made incomplete first", async () => {
  api.post.mockImplementation(
    (_url: string, draft: { conditions: { values?: number[] }[] }) =>
      draft.conditions[0]?.values?.includes(9)
        ? Promise.reject(notFound("body.conditions[0].values"))
        : Promise.resolve(preview),
  );
  const { user } = renderEditor({
    conditions: [{ field: "account", operator: "in", values: [1, 9] }],
  });
  await rowOf("Value for condition 1").findByRole("alert");

  await user.click(screen.getByRole("button", { name: "Add condition" }));
  await user.click(
    screen.getByRole("combobox", { name: "Value for condition 1" }),
  );
  await user.click(await screen.findByRole("option", { name: "Savings" }));
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Remove condition 2" }));

  await waitFor(() =>
    expect(api.post.mock.lastCall?.[1]).toMatchObject({
      conditions: [{ values: [1, 2] }],
    }),
  );
});

it("does not mark a row that was corrected before the save answered", async () => {
  api.post.mockResolvedValue(preview);
  let refuse: (error: unknown) => void = () => {};
  api.patch.mockReturnValue(
    new Promise((_resolve, reject) => {
      refuse = reject;
    }),
  );
  const { user } = renderEditor();
  await user.click(save());

  await user.click(screen.getByText("The merchant saved with this rule"));
  await user.click(await screen.findByRole("option", { name: "Bakery" }));
  refuse(notFound("body.actions[1].merchantId"));

  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith("The rule could not be saved.", {
      description: undefined,
    }),
  );
  expect(screen.queryByRole("alert")).toBe(null);
});

it("offers an account the member can only view only where the rule already has it", async () => {
  api.post.mockResolvedValue(preview);
  const { user } = renderEditor({
    conditions: [
      { field: "account", operator: "in", values: [1] },
      { field: "account", operator: "not_in", values: [3] },
    ],
  });
  const offered = async (label: string) => {
    await user.click(screen.getByRole("combobox", { name: label }));
    const names = (await screen.findAllByRole("option")).map(
      (option) => option.textContent,
    );
    await user.keyboard("{Escape}");
    return names;
  };

  expect(await offered("Value for condition 1")).toEqual([
    "Checking",
    "Savings",
  ]);
  expect(await offered("Value for condition 2")).toEqual([
    "Checking",
    "Savings",
    "Shared to view",
  ]);
});

it.each<[string, Parameters<typeof renderEditor>[0], string, string]>([
  [
    "account",
    { conditions: [{ field: "account", operator: "in", values: [9] }] },
    "body.conditions[0].values",
    "Value for condition 1",
  ],
  [
    "category",
    { actions: [{ type: "set_category", categoryId: 9 }] },
    "body.actions[0].categoryId",
    "Value for action 1",
  ],
  [
    "merchant",
    { actions: [setMerchant] },
    "body.actions[0].merchantId",
    "The merchant saved with this rule",
  ],
  [
    "tag",
    { actions: [{ type: "add_tags", tagIds: [9] }] },
    "body.actions[0].tagIds",
    enTransactions.transactionTags["picker-label"],
  ],
])("links the message to the %s control", async (_what, rule, path, label) => {
  api.post.mockRejectedValue(notFound(path));
  renderEditor(rule);

  const message = await screen.findByRole("alert");
  const control = screen
    .getAllByRole("combobox")
    .find(
      (element) =>
        (element.getAttribute("aria-label") ?? element.textContent) === label,
    )!;
  expect(control.getAttribute("aria-invalid")).toBe("true");
  expect(control.getAttribute("aria-describedby")).toBe(message.id);
});

it("says what to do when the rule was deleted while it was being edited, refreshes the list and keeps the edits", async () => {
  api.post.mockResolvedValue(preview);
  api.patch.mockRejectedValue({
    response: {
      status: 404,
      data: { code: "not_found", message: "Rule not found" },
    },
  });
  const { client, onOpenChange, user } = renderEditor();
  const name = screen.getByLabelText<HTMLInputElement>("Name");
  await user.type(name, " and pies");

  await user.click(save());

  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith("The rule could not be saved.", {
      description:
        "This rule no longer exists. To keep your changes, create a new rule.",
    }),
  );
  expect(client.getQueryState(rulesKey)?.isInvalidated).toBe(true);
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(name.value).toBe("Bread and cakes and pies");
});

it("replaces a tag that was not found with the one chosen next", async () => {
  api.post.mockImplementation(
    (_url: string, draft: { actions: { tagIds?: number[] }[] }) =>
      draft.actions[0]?.tagIds?.includes(9)
        ? Promise.reject(notFound("body.actions[0].tagIds"))
        : Promise.resolve(preview),
  );
  const { user } = renderEditor({ actions: [{ type: "add_tags", tagIds: [9] }] });
  expect(
    await panel().findByText("Choose another tag, or change the action."),
  ).toBeTruthy();

  await user.click(screen.getByRole("combobox", {
      name: enTransactions.transactionTags["picker-label"],
    }));
  await user.click(await screen.findByRole("option", { name: /Work/ }));

  await waitFor(() =>
    expect(api.post.mock.lastCall?.[1]).toMatchObject({
      actions: [{ type: "add_tags", tagIds: [1] }],
    }),
  );
});

it("says it in the person's language", async () => {
  api.post.mockRejectedValue(notFound("body.actions[0].categoryId"));
  renderEditor({
    actions: [{ type: "set_category", categoryId: 9 }],
    locale: "pt",
  });

  expect(
    await panel().findByText("Escolhe outra categoria ou altera a ação."),
  ).toBeTruthy();
});

it.each<[string, string | undefined]>([
  ["no path", undefined],
  ["a path it does not know", "body.name"],
  ["a row the rule does not have", "body.actions[5].merchantId"],
  ["an action of another type", "body.actions[0].merchantId"],
  ["another property of the action", "body.actions[1].categoryId"],
  ["a condition that names nothing", "body.conditions[0].values"],
])("gives one general message for %s", async (_label, path) => {
  api.post.mockResolvedValue(preview);
  api.patch.mockRejectedValue(notFound(path));
  const { user } = renderEditor();

  await user.click(save());

  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith("The rule could not be saved.", {
      description:
        "Something in this rule wasn't found. Check its conditions and actions.",
    }),
  );
  expect(screen.queryByRole("alert")).toBe(null);
});

it("says how many rules a household can have when it has them all, with the number the server sends", async () => {
  api.post.mockResolvedValue(preview);
  api.patch.mockRejectedValue({
    response: {
      status: 400,
      data: {
        code: "rule_limit_reached",
        details: { max: "321" },
        message: "A household can have at most 321 rules",
      },
    },
  });
  const { onOpenChange, user } = renderEditor();

  await user.click(save());

  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith("The rule could not be saved.", {
      description:
        "A household can have up to 321 rules. Delete one to add another.",
    }),
  );
  expect(onOpenChange).not.toHaveBeenCalled();
});

it("shows only its own words when an older server sends no code for it", async () => {
  const older = notFound(undefined, "bad_request");
  api.post.mockRejectedValue(older);
  api.patch.mockRejectedValue(older);
  const { user } = renderEditor();

  expect(
    await panel().findByText("The preview is not available right now."),
  ).toBeTruthy();
  await user.click(save());

  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith("The rule could not be saved.", {
      description: undefined,
    }),
  );
  expect(document.body.textContent).not.toContain("Validation error");
});

it("sends only what was changed, and after an unanswered save what was put back", async () => {
  api.post.mockResolvedValue(preview);
  api.patch.mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue({ data: { rule: {} } });
  const { user } = renderEditor();
  await user.click(save());
  await waitFor(() => expect(save()).toHaveProperty("disabled", false));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Bread" } });
  await user.click(screen.getByRole("switch", { name: "Active" }));
  await user.click(save());
  await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(2));
  expect(api.patch.mock.calls).toEqual([
    ["/v1/rule/7", { name: "Bread and cakes" }],
    ["/v1/rule/7", { name: "Bread", active: false }],
  ]);
});

it("closes without a request when nothing was changed", async () => {
  api.post.mockResolvedValue(preview);
  const { onOpenChange, user } = renderEditor({ name: "Bread" });
  await user.click(save());
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(api.patch).not.toHaveBeenCalled();
});
