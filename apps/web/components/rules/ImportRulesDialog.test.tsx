// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import enCommon from "../../messages/en/common.json";
import enHousehold from "../../messages/en/household.json";
import enRules from "../../messages/en/rules.json";
import ptCommon from "../../messages/pt/common.json";
import ptHousehold from "../../messages/pt/household.json";
import ptRules from "../../messages/pt/rules.json";
import { ImportRulesDialog } from "./ImportRulesDialog";

const state = vi.hoisted(() => ({ importRules: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

vi.mock("@/lib/api/rule/useRules", async (importOriginal) => {
  const actual = await importOriginal<object>();
  return {
    ...actual,
    importRules: state.importRules,
    useImportRules: () => ({ isPending: false, mutateAsync: state.importRules }),
  };
});

const file = { format: "wondermoney-rules", rules: [], version: 1 };

const plan = {
  categoriesToCreate: [] as string[],
  creates: [{ active: true, name: "Spotify" }],
  dryRun: true,
  duplicates: [{ name: "Netflix" }],
  imported: 0,
  mode: "append" as const,
  removed: 0,
  unresolved: [
    { kind: "category" as const, reference: "Missing", ruleName: "Missing rule" },
  ],
};

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

afterEach(() => {
  cleanup();
  state.importRules.mockReset();
  toast.error.mockReset();
});

const messages = {
  en: { ...enCommon, ...enHousehold, ...enRules },
  pt: { ...ptCommon, ...ptHousehold, ...ptRules },
};

function renderDialog(
  onImported = vi.fn(),
  locale: "en" | "pt" = "en",
  ruleCount = 0,
) {
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale={locale} messages={messages[locale]}>
        <ImportRulesDialog
          open
          onOpenChange={onOpenChange}
          onImported={onImported}
          ruleCount={ruleCount}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { onImported, onOpenChange };
}

/** An answer the API refused with, as axios throws it. */
const refusal = (code?: string, details?: Record<string, string>, status = 400) =>
  Object.assign(new Error("refused"), {
    response: { data: { code, details, message: "Raw API text" }, status },
  });

async function chooseFile(
  user: ReturnType<typeof userEvent.setup>,
  name = "rules.json",
  label = enRules.rules.import["file-label"],
) {
  await user.upload(
    screen.getByLabelText(label),
    new File([JSON.stringify(file)], name, {
      type: "application/json",
    }),
  );
}

test("a chosen file is checked and its summary shown before anything is written", async () => {
  state.importRules.mockResolvedValue(plan);
  const user = userEvent.setup();
  renderDialog();

  await chooseFile(user);

  await screen.findByText("1 rule will be created");
  screen.getByText("1 rule already exists and will be skipped");
  screen.getByText("1 reference was not found");
  screen.getByText("Category: Missing — Missing rule");
  assert.deepEqual(state.importRules.mock.calls[0]?.[0], {
    createCategories: false,
    dryRun: true,
    file,
    mode: "append",
  });
  assert.equal(
    state.importRules.mock.calls.filter(
      ([request]) => request.dryRun === false,
    ).length,
    0,
  );
});

test("confirming imports with the dry run's choices", async () => {
  state.importRules
    .mockResolvedValueOnce(plan)
    .mockResolvedValueOnce({ ...plan, dryRun: false, imported: 1 });
  const user = userEvent.setup();
  const { onImported } = renderDialog();

  await chooseFile(user);
  await screen.findByText("1 rule will be created");
  await user.click(screen.getByRole("button", { name: "Import 1 rule" }));

  await waitFor(() => assert.equal(state.importRules.mock.calls.length, 2));
  assert.deepEqual(state.importRules.mock.calls[1]?.[0], {
    confirm: false,
    createCategories: false,
    dryRun: false,
    file,
    mode: "append",
  });
  assert.equal(onImported.mock.calls.length, 1);
});

test("replace mode says how many rules it removes and confirms the replacement", async () => {
  state.importRules
    .mockResolvedValueOnce({ ...plan, removed: 0 })
    .mockResolvedValueOnce({ ...plan, removed: 3 })
    .mockResolvedValueOnce({
      ...plan,
      dryRun: false,
      imported: 1,
      mode: "replace",
      removed: 3,
    });
  const user = userEvent.setup();
  renderDialog();

  await chooseFile(user);
  await screen.findByText("1 rule will be created");
  await user.click(
    screen.getByRole("combobox", {
      name: enRules.rules.import["mode-label"],
    }),
  );
  await user.click(
    await screen.findByRole("option", {
      name: enRules.rules.import["mode-replace"],
    }),
  );

  await screen.findByText("This removes the 3 rules already here.");
  await user.click(
    screen.getByRole("button", { name: "Replace with 1 rule" }),
  );

  await waitFor(() => assert.equal(state.importRules.mock.calls.length, 3));
  assert.deepEqual(state.importRules.mock.calls[2]?.[0], {
    confirm: true,
    createCategories: false,
    dryRun: false,
    file,
    mode: "replace",
  });
});

test("creating the missing categories re-checks the file with them", async () => {
  state.importRules
    .mockResolvedValueOnce({
      ...plan,
      categoriesToCreate: ["Brand new"],
      creates: [],
      unresolved: [
        { kind: "category", reference: "Brand new", ruleName: "New" },
      ],
    })
    .mockResolvedValueOnce({
      ...plan,
      categoriesToCreate: ["Brand new"],
      creates: [{ active: true, name: "New" }],
      unresolved: [],
    });
  const user = userEvent.setup();
  renderDialog();

  await chooseFile(user);
  const checkbox = await screen.findByRole("checkbox", {
    name: "Create the missing categories: Brand new",
  });
  await user.click(checkbox);

  await waitFor(() => assert.equal(state.importRules.mock.calls.length, 2));
  assert.equal(state.importRules.mock.calls[1]?.[0].createCategories, true);
  await screen.findByText("1 rule will be created");
});

test.each(["not json", "[]", "null", '"text"'])(
  "a file holding %s is refused before it is sent",
  async (content) => {
  const user = userEvent.setup();
  renderDialog();

  await user.upload(
    screen.getByLabelText(enRules.rules.import["file-label"]),
    new File([content], "rules.json", { type: "application/json" }),
  );

  await screen.findByText(enRules.rules.import["file-invalid"]);
  assert.equal(state.importRules.mock.calls.length, 0);
  },
);

test("asks for category creation again when a different rules file is selected", async () => {
  state.importRules.mockResolvedValue({ ...plan, categoriesToCreate: ["New category"] });
  const user = userEvent.setup();
  renderDialog();

  await chooseFile(user);
  const checkboxName = { name: "Create the missing categories: New category" };
  await user.click(await screen.findByRole("checkbox", checkboxName));
  await waitFor(() => assert.equal(state.importRules.mock.calls[1]?.[0].createCategories, true));

  await chooseFile(user, "other-rules.json");
  assert.equal((await screen.findByRole("checkbox", checkboxName)).getAttribute("aria-checked"), "false");
  assert.equal(state.importRules.mock.lastCall?.[0].createCategories, false);
});

test("keeps the approved review open and fixed while the import commits", async () => {
  let finish = () => {};
  state.importRules.mockResolvedValueOnce(plan).mockImplementationOnce(
    () => new Promise((resolve) => {
      finish = () => resolve({ ...plan, dryRun: false, imported: 1 });
    }),
  );
  const user = userEvent.setup();
  const { onImported, onOpenChange } = renderDialog();
  await chooseFile(user);
  await screen.findByText("1 rule will be created");
  const confirm = screen.getByRole("button", { name: "Import 1 rule" });
  await user.click(confirm);
  await user.keyboard("{Escape}");
  assert.deepEqual(onOpenChange.mock.calls, []);
  assert.equal(screen.getByLabelText<HTMLInputElement>(enRules.rules.import["file-label"]).disabled, true);
  await user.click(confirm);
  assert.equal(state.importRules.mock.calls.length, 2);

  await act(async () => finish());
  assert.equal(onImported.mock.calls.length, 1);
  assert.deepEqual(onOpenChange.mock.calls, [[false]]);
});

test("only previews and imports the latest selected file", async () => {
  state.importRules.mockResolvedValue(plan);
  const user = userEvent.setup();
  renderDialog();
  await chooseFile(user);
  await screen.findByText("1 rule will be created");

  const reads: FileReader[] = [];
  const read = vi
    .spyOn(FileReader.prototype, "readAsText")
    .mockImplementation(function (this: FileReader) {
      reads.push(this);
    });
  const input = screen.getByLabelText(enRules.rules.import["file-label"]);
  try {
    fireEvent.change(input, {
      target: { files: [new File([""], "second.json")] },
    });
    assert.equal(Boolean(screen.queryByText("1 rule will be created")), false);
    assert.equal(
      screen.getByRole<HTMLButtonElement>("button", { name: "Import 0 rules" })
        .disabled,
      true,
    );
    fireEvent.change(input, {
      target: { files: [new File([""], "third.json")] },
    });

    const newest = { ...file, source: "third" };
    Object.defineProperty(reads[1]!, "result", {
      value: JSON.stringify(newest),
    });
    await act(async () => {
      reads[1]!.dispatchEvent(new Event("load"));
    });
    await screen.findByText("1 rule will be created");

    Object.defineProperty(reads[0]!, "result", {
      value: JSON.stringify({ ...file, source: "second" }),
    });
    await act(async () => {
      reads[0]!.dispatchEvent(new Event("load"));
    });
    await user.click(screen.getByRole("button", { name: "Import 1 rule" }));
    await waitFor(() =>
      assert.deepEqual(state.importRules.mock.calls.at(-1)?.[0], {
        confirm: false,
        createCategories: false,
        dryRun: false,
        file: newest,
        mode: "append",
      }),
    );
  } finally {
    read.mockRestore();
  }
});

const enImport = enRules.rules.import;
const ptImport = ptRules.rules.import;

test.each<
  [string, ReturnType<typeof refusal>, { en: string; pt: string }]
>([
  ["not a rules export", refusal("rule_file_invalid"), { en: enImport["file-invalid"], pt: ptImport["file-invalid"] }],
  ["too large", refusal("rule_file_too_large"), { en: enImport["file-too-large"], pt: ptImport["file-too-large"] }],
  ["from another version", refusal("rule_file_version_unsupported"), { en: enImport["file-version"], pt: ptImport["file-version"] }],
  [
    "with too many rules",
    refusal("rule_file_too_many_rules", { max: "1000" }),
    {
      en: "The file has more than 1,000 rules. Choose one with fewer.",
      pt: "O ficheiro tem mais de 1.000 regras. Escolhe um com menos.",
    },
  ],
  [
    "with an invalid rule",
    refusal("rule_file_rule_invalid", { position: "3" }),
    {
      en: "Rule 3 in the file isn't valid. Correct or remove it, then choose the file again.",
      pt: "A regra 3 do ficheiro não é válida. Corrige-a ou remove-a e escolhe o ficheiro de novo.",
    },
  ],
  ["on the demo", refusal("demo_read_only", undefined, 403), { en: enCommon["demo-read-only-description"], pt: ptCommon["demo-read-only-description"] }],
  ["from a viewer", refusal("household_read_only", undefined, 403), { en: enHousehold.household.readOnly.description, pt: ptHousehold.household.readOnly.description }],
  ["for a reason this app does not know", refusal("something_new"), { en: enImport["review-error"], pt: ptImport["review-error"] }],
  ["by a server that sends no code", refusal(), { en: enImport["review-error"], pt: ptImport["review-error"] }],
])("says what to do about a file refused %s, never in the API's words", async (_label, error, expected) => {
  for (const locale of ["en", "pt"] as const) {
    state.importRules.mockRejectedValueOnce(error);
    const user = userEvent.setup();
    renderDialog(undefined, locale);

    await chooseFile(user, "rules.json", messages[locale].rules.import["file-label"]);

    assert.equal((await screen.findByRole("alert")).textContent, expected[locale]);
    cleanup();
  }
});

test.each<[string, ReturnType<typeof refusal>, string | undefined]>([
  ["past the household's limit", refusal("rule_limit_reached", { max: "200" }), "A household can have up to 200 rules. Delete some, or choose a file with fewer."],
  ["without a code", refusal(), undefined],
])("an import refused %s says so without the API's text", async (_label, error, description) => {
  state.importRules.mockResolvedValue(plan).mockResolvedValueOnce(plan).mockRejectedValueOnce(error);
  const user = userEvent.setup();
  const { onOpenChange } = renderDialog();
  await chooseFile(user);
  await screen.findByText("1 rule will be created");

  await user.click(screen.getByRole("button", { name: "Import 1 rule" }));

  await waitFor(() => assert.deepEqual(toast.error.mock.calls, [[enImport.error, { description }]]));
  assert.deepEqual(onOpenChange.mock.calls, []);
});

async function chooseReplace(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("combobox", { name: enImport["mode-label"] }));
  await user.click(await screen.findByRole("option", { name: enImport["mode-replace"] }));
}

test("a replacement refused at the limit only suggests a file with fewer rules", async () => {
  state.importRules
    .mockResolvedValue(plan)
    .mockResolvedValueOnce(plan)
    .mockResolvedValueOnce({ ...plan, removed: 3 })
    .mockRejectedValueOnce(refusal("rule_limit_reached", { max: "200" }));
  const user = userEvent.setup();
  renderDialog();
  await chooseFile(user);
  await screen.findByText("1 rule will be created");
  await chooseReplace(user);

  await user.click(await screen.findByRole("button", { name: "Replace with 1 rule" }));

  await waitFor(() =>
    assert.deepEqual(toast.error.mock.calls, [
      [enImport.error, { description: "A household can have up to 200 rules. Choose a file with fewer." }],
    ]),
  );
});

test("a viewer's refused import is left to the notifier, which explains it", async () => {
  state.importRules
    .mockResolvedValue(plan)
    .mockResolvedValueOnce(plan)
    .mockRejectedValueOnce(refusal("household_read_only", undefined, 403));
  const user = userEvent.setup();
  const { onOpenChange } = renderDialog();
  await chooseFile(user);
  const confirm = await screen.findByRole<HTMLButtonElement>("button", { name: "Import 1 rule" });

  await user.click(confirm);

  await waitFor(() => assert.equal(state.importRules.mock.calls.length >= 2 && !confirm.disabled, true));
  assert.deepEqual(toast.error.mock.calls, []);
  assert.deepEqual(onOpenChange.mock.calls, []);
});

const creating = (count: number) => ({
  ...plan,
  creates: Array.from({ length: count }, (_, index) => ({ active: true, name: `Rule ${index}` })),
});

test("the review says when the file takes the household past its limit, and offers no import", async () => {
  state.importRules.mockResolvedValue(creating(2));
  const user = userEvent.setup();
  renderDialog(undefined, "en", 199);

  await chooseFile(user);

  assert.equal(
    (await screen.findByRole("alert")).textContent,
    "A household can have up to 200 rules. Delete some, or choose a file with fewer.",
  );
  assert.equal(screen.getByRole<HTMLButtonElement>("button", { name: "Import 2 rules" }).disabled, true);

  // Replacing drops the rules already here, so the same file fits.
  await chooseReplace(user);
  const replace = await screen.findByRole<HTMLButtonElement>("button", { name: "Replace with 2 rules" });
  await waitFor(() => assert.equal(replace.disabled, false));
  assert.equal(screen.queryByText(/A household can have up to/), null);
});

test("the review lets an import reach the limit exactly", async () => {
  state.importRules.mockResolvedValue(creating(1));
  const user = userEvent.setup();
  renderDialog(undefined, "en", 199);

  await chooseFile(user);

  const confirm = await screen.findByRole<HTMLButtonElement>("button", { name: "Import 1 rule" });
  assert.equal(confirm.disabled, false);
  assert.equal(screen.queryByRole("alert"), null);
});

test("the review of a replacement past the limit only suggests a file with fewer rules", async () => {
  state.importRules.mockResolvedValue(creating(201));
  const user = userEvent.setup();
  renderDialog();
  await chooseFile(user);
  await screen.findByText("201 rules will be created");

  await chooseReplace(user);

  await screen.findByText("A household can have up to 200 rules. Choose a file with fewer.");
  assert.equal(screen.getByRole<HTMLButtonElement>("button", { name: "Replace with 201 rules" }).disabled, true);
});
