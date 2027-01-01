// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { Tag } from "@/lib/api/tag/useTags";

import enCommon from "../../messages/en/common.json";
import enTransactions from "../../messages/en/transactions.json";
import Tags from "./Tags";

const state = vi.hoisted(() => ({
  tags: [] as Tag[],
  create: vi.fn(),
  edit: vi.fn(),
  remove: vi.fn(),
  invalidate: vi.fn(),
  list: vi.fn(),
}));

const household = vi.hoisted(() => ({
  access: "writer" as "writer" | "viewer" | "loading",
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: household.access === "viewer",
    canWrite: household.access === "writer",
    checking: household.access === "loading",
  }),
}));
afterEach(() => {
  household.access = "writer";
});

vi.mock("@/lib/api/api", () => ({ default: { get: state.list } }));

vi.mock("@/lib/api/tag/useTags", () => ({
  DEFAULT_TAG_COLOR: "#94a3b8",
  MAX_TAGS_PER_TRANSACTION: 50,
  tagsKey: ["tags"],
  default: () => ({
    data: { tags: state.tags },
    isLoading: false,
    isError: false,
    refetch: () => {},
  }),
  getTags: vi.fn(),
  invalidateTags: state.invalidate,
  useCreateTag: () => ({ mutateAsync: state.create, isPending: false }),
  useEditTag: () => ({ mutateAsync: state.edit, isPending: false }),
  useDeleteTag: () => ({ mutateAsync: state.remove, isPending: false }),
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
});

afterEach(() => {
  cleanup();
  for (const mock of [
    state.create,
    state.edit,
    state.remove,
    state.invalidate,
    state.list,
  ])
    mock.mockReset();
});

const m = enTransactions.transactionTags;

/** What the transaction list answers for each tag: the rows this person may see. */
function counts(byTag: Record<string, number>) {
  state.list.mockImplementation(
    async (_path: string, { params }: { params: { tagKeys: string } }) => ({
      data: { transactions: [], total: byTag[params.tagKeys] ?? 0 },
    }),
  );
}

function renderTags(tags: Tag[]) {
  state.tags = tags;
  if (!state.list.getMockImplementation()) counts({});
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale="en"
        messages={{ ...enCommon, ...enTransactions }}
      >
        <Tags />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const trip: Tag = { tagKey: 1, name: "Trip", color: "#ef4444" };
const work: Tag = { tagKey: 2, name: "Work", color: "#94a3b8" };

test("renames a tag, sending only the field that changed", async () => {
  state.edit.mockResolvedValue({ ...trip, name: "Porto trip" });
  const user = userEvent.setup();
  renderTags([trip, work]);

  await user.click(screen.getByRole("button", { name: "Edit Trip" }));
  const [name] = screen.getAllByLabelText(m.name);
  await user.clear(name);
  await user.type(name, "Porto trip");
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => assert.equal(state.edit.mock.calls.length, 1));
  assert.deepEqual(state.edit.mock.calls[0][0], {
    tagKey: 1,
    name: "Porto trip",
  });
  assert.equal(state.invalidate.mock.calls.length, 1);
});

test("refuses a rename onto another tag's name before asking the API", async () => {
  const user = userEvent.setup();
  renderTags([trip, work]);

  await user.click(screen.getByRole("button", { name: "Edit Trip" }));
  const [name] = screen.getAllByLabelText(m.name);
  await user.clear(name);
  await user.type(name, "work ");
  await user.click(screen.getByRole("button", { name: "Save" }));

  screen.getByText(m.errors["name-taken"]);
  assert.equal(state.edit.mock.calls.length, 0);
});

test("deletes a tag only after confirming", async () => {
  state.remove.mockResolvedValue(undefined);
  const user = userEvent.setup();
  renderTags([trip, work]);

  await user.click(screen.getByRole("button", { name: "Delete Work" }));
  screen.getByText(m["delete-description"]);
  assert.equal(state.remove.mock.calls.length, 0);
  await user.click(screen.getByRole("button", { name: m.delete }));

  await waitFor(() => assert.deepEqual(state.remove.mock.calls[0], [2]));
});

test("says how many of the person's transactions have the tag before deleting it", async () => {
  counts({ "1": 12, "2": 1 });
  const user = userEvent.setup();
  renderTags([trip, work]);

  await user.click(screen.getByRole("button", { name: "Delete Trip" }));
  await screen.findByText("12 of your transactions have this tag.");
  screen.getByText(m["delete-description"]);
  const [path, { params, timeout }] = state.list.mock.calls[0];
  assert.equal(path, "/v1/account/transaction");
  assert.equal(params.tagKeys, "1");
  assert.equal(params.includeHidden, true);
  assert.equal(params.limit, 1);
  // A server that never answers does not hold the delete button for good.
  assert.equal(timeout, 4000);

  // Never the count of the tag asked about before.
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  let answer = (_: unknown) => {};
  state.list.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  await user.click(screen.getByRole("button", { name: "Delete Work" }));
  assert.equal(screen.queryByText(/of your transactions/), null);
  const confirm = screen.getByRole<HTMLButtonElement>("button", { name: m.delete });
  assert.equal(confirm.disabled, true);
  answer({ data: { transactions: [], total: 1 } });
  await screen.findByText("1 of your transactions has this tag.");
  assert.equal(confirm.disabled, false);
});

test("says when none has it, and still deletes when the count fails", async () => {
  state.remove.mockResolvedValue(undefined);
  const user = userEvent.setup();
  renderTags([trip, work]);

  await user.click(screen.getByRole("button", { name: "Delete Trip" }));
  await screen.findByText("None of your transactions has this tag.");
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  state.list.mockRejectedValue(new Error("down"));
  await user.click(screen.getByRole("button", { name: "Delete Work" }));
  const confirm = screen.getByRole<HTMLButtonElement>("button", { name: m.delete });
  await waitFor(() => assert.equal(confirm.disabled, false));
  assert.equal(screen.queryByText(/of your transactions/), null);
  await user.click(confirm);
  await waitFor(() => assert.deepEqual(state.remove.mock.calls[0], [2]));
});

test("adds a tag with the default colour", async () => {
  state.create.mockResolvedValue({
    tagKey: 3,
    name: "Gifts",
    color: "#94a3b8",
  });
  const user = userEvent.setup();
  renderTags([]);

  screen.getByText(m["empty-settings"]);
  await user.type(screen.getByLabelText(m.name), "Gifts");
  await user.click(screen.getByRole("button", { name: m.add }));

  await waitFor(() =>
    assert.deepEqual(state.create.mock.calls[0][0], {
      name: "Gifts",
      color: "#94a3b8",
    }),
  );
});

test.each(["viewer", "loading"] as const)("lists the tags and changes none while the reader is: %s", (access) => {
  household.access = access;
  renderTags([trip, work]);
  screen.getByText("Trip");
  assert.equal(screen.queryByRole("button"), null);
  assert.equal(screen.queryByRole("textbox"), null);
});
