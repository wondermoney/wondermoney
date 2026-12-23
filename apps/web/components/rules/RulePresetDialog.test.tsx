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

const state = vi.hoisted(() => ({ install: vi.fn(), refetch: vi.fn(), cached: true }));

vi.mock("@/lib/api/rule/useRulePresets", () => ({
  useInstallRulePreset: () => ({ mutateAsync: state.install, isPending: false }),
  useRulePresetPreview: () => ({
    data: state.cached ? { rules: [{ name: "Groceries", status: "new" }] } : undefined,
    isError: true,
    isLoading: false,
    isSuccess: false,
    refetch: state.refetch,
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  state.cached = true;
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
