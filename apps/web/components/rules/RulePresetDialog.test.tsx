// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import enCommon from "../../messages/en/common.json";
import enPresets from "../../messages/en/rule-presets.json";
import { RulePresetDialog } from "./RulePresetDialog";

const state = vi.hoisted(() => ({ install: vi.fn(), refetch: vi.fn(), cached: true, loaded: false }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

vi.mock("@/lib/api/rule/useRulePresets", () => ({
  useInstallRulePreset: () => ({ mutateAsync: state.install, isPending: false }),
  useRulePresetPreview: () => ({
    data: state.cached ? { rules: [{ actions: [], conditions: [], name: "Groceries", status: "new" }] } : undefined,
    isError: !state.loaded,
    isLoading: false,
    isSuccess: state.loaded,
    refetch: state.refetch,
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  state.cached = true;
  state.loaded = false;
});

function renderPreview() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={{ ...enCommon, ...enPresets }}>
        <RulePresetDialog code="pt-PT" onOpenChange={vi.fn()} open presets={[]} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

test("cannot install from cached rules when their refresh has failed", async () => {
  renderPreview();
  assert.ok(screen.getByText(enPresets.rulePresets.dialog.error));
  const install = screen.getByRole<HTMLButtonElement>("button", { name: /Add 1 rule|Nothing to add/ });
  assert.equal(install.disabled, true);
  await userEvent.click(install);
  assert.equal(state.install.mock.calls.length, 0);
});

test("can retry a failed initial rule preview without closing the dialog", async () => {
  state.cached = false;
  renderPreview();
  await userEvent.click(screen.getByRole("button", { name: enCommon["try-again"] }));
  assert.equal(state.refetch.mock.calls.length, 1);
  assert.ok(screen.getByRole("dialog"));
});

test.each<[string, { code?: string; details?: { max: string } }, string | undefined]>([
  ["past the household's limit", { code: "rule_limit_reached", details: { max: "200" } }, "A household can have up to 200 rules. Delete some, then try again."],
  ["for another reason", { code: "not_found" }, undefined],
  ["by a server that sends no code", {}, undefined],
])("adding the rules refused %s never shows the API's text", async (_label, data, description) => {
  state.loaded = true;
  state.install.mockRejectedValue(
    Object.assign(new Error("refused"), { response: { data: { ...data, message: "Raw API text" }, status: 400 } }),
  );
  renderPreview();

  await userEvent.click(screen.getByRole("button", { name: "Add 1 rule" }));

  assert.deepEqual(toast.error.mock.calls, [[enPresets.rulePresets["install-error"], { description }]]);
  assert.ok(screen.getByRole("dialog"));
});

test("a viewer's refused rules are left to the notifier, which explains it", async () => {
  state.loaded = true;
  state.install.mockRejectedValue(
    Object.assign(new Error("refused"), { response: { data: { code: "household_read_only", message: "Raw API text" }, status: 403 } }),
  );
  renderPreview();

  await userEvent.click(screen.getByRole("button", { name: "Add 1 rule" }));

  assert.equal(state.install.mock.calls.length, 1);
  assert.deepEqual(toast.error.mock.calls, []);
});
