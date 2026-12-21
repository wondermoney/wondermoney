// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import enCommon from "../../messages/en/common.json";
import enRules from "../../messages/en/rules.json";
import { ApplyRulesDialog } from "./ApplyRulesDialog";

const state = vi.hoisted(() => ({
  count: 0,
  countError: false,
  apply: vi.fn(),
  operationError: false,
  operation: null as null | {
    status: string;
    progress: Record<string, unknown> | null;
  },
  toastSuccess: vi.fn(),
}));

vi.mock("@/lib/api/rule/useRules", async (importOriginal) => {
  const actual = await importOriginal<object>();
  const { useQuery } = await import("@tanstack/react-query");
  return {
    ...actual,
    useRuleApplicationCount: () =>
      useQuery({
        queryKey: ["count"],
        queryFn: () => {
          if (state.countError) throw new Error("Count unavailable");
          return state.count;
        },
      }),
    useApplyRules: () => ({ mutateAsync: state.apply, isPending: false }),
  };
});

vi.mock("@/lib/api/background-operation/useBackgroundOperation", async () => {
  const { useQuery } = await import("@tanstack/react-query");
  // Polls the test's state, as the real hook polls the API.
  return {
    useBackgroundOperation: (id?: string) =>
      useQuery({
        queryKey: ["operation", id],
        queryFn: () => {
          if (state.operationError) throw new Error("Status unavailable");
          return state.operation;
        },
        enabled: !!id,
        refetchInterval: 20,
      }),
  };
});

vi.mock("sonner", () => ({
  toast: { success: state.toastSuccess, error: vi.fn(), info: vi.fn() },
}));

afterEach(() => {
  cleanup();
  state.apply.mockReset();
  state.toastSuccess.mockReset();
  state.operation = null;
  state.countError = false;
  state.operationError = false;
});

function renderDialog(offer: boolean, cachedCount?: number) {
  const onClose = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  if (cachedCount !== undefined)
    queryClient.setQueryData(["count"], cachedCount);
  render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider
        locale="en"
        messages={{ ...enCommon, ...enRules }}
        timeZone="UTC"
      >
        <ApplyRulesDialog
          target={{ ruleKey: 7 }}
          ruleName="Netflix"
          offer={offer}
          onClose={onClose}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { onClose };
}

test("after saving, offers nothing when no existing transaction would change", async () => {
  state.count = 0;
  const { onClose } = renderDialog(true);

  await waitFor(() => assert.equal(onClose.mock.calls.length, 1));
  assert.equal(screen.queryByRole("alertdialog"), null);
});

test("requires a fresh count and lets the user retry a failed count", async () => {
  state.count = 2;
  state.countError = true;
  renderDialog(false, 99);

  await screen.findByText("Your transactions could not be checked right now.");
  assert.equal(
    screen.queryByRole("button", { name: "Apply to 99 transactions" }),
    null,
  );
  assert.equal(state.apply.mock.calls.length, 0);

  state.countError = false;
  await userEvent.click(
    screen.getByRole("button", { name: enCommon["try-again"] }),
  );
  assert.ok(
    await screen.findByRole("button", { name: "Apply to 2 transactions" }),
  );
});

test("retries reading the same rule run when its status request fails", async () => {
  state.count = 3;
  state.operationError = true;
  state.apply.mockResolvedValue("rule.apply:1");
  renderDialog(false);

  await userEvent.click(
    await screen.findByRole("button", { name: "Apply to 3 transactions" }),
  );
  assert.ok(await screen.findByText(enCommon["error-loading-data"]));
  const retry = screen.getByRole("button", { name: enCommon["try-again"] });
  state.operationError = false;
  state.operation = {
    status: "running",
    progress: { changed: 1, processed: 1, total: 3 },
  };
  await userEvent.click(retry);

  assert.ok(await screen.findByText("1 of 3 transactions checked"));
  assert.equal(state.apply.mock.calls.length, 1);
});

test("shows the count, applies on confirmation, follows the run and reports how many changed", async () => {
  state.count = 3;
  state.apply.mockResolvedValue("rule.apply:1");
  const { onClose } = renderDialog(true);

  await screen.findByText("3 existing transactions would change.");
  await userEvent.click(
    screen.getByRole("button", { name: "Apply to 3 transactions" }),
  );
  assert.deepEqual(state.apply.mock.calls[0], [{ ruleKey: 7 }]);

  state.operation = {
    status: "running",
    progress: { changed: 1, processed: 1, total: 2, cursor: 1, ruleKey: 7 },
  };
  await screen.findByText("1 of 2 transactions checked");

  state.operation = {
    status: "succeeded",
    progress: { changed: 3, processed: 2, total: 2, cursor: 2, ruleKey: 7 },
  };
  await waitFor(() => assert.equal(onClose.mock.calls.length, 1));
  assert.deepEqual(state.toastSuccess.mock.calls[0], [
    "Done: 3 transactions changed",
  ]);
});
