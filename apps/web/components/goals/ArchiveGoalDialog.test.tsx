// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { afterEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import ArchiveGoalDialog from "./ArchiveGoalDialog";

const state = vi.hoisted(() => ({ archive: vi.fn(), push: vi.fn(), toastError: vi.fn() }));
vi.mock("@/lib/api/goals/useDeleteGoal", () => ({
  default: () => ({ mutateAsync: state.archive, isPending: false }),
}));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock("sonner", () => ({ toast: { error: state.toastError, success: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function ArchiveConfirmation() {
  const [open, setOpen] = useState(true);
  return <ArchiveGoalDialog availableAmount={0} goalKey={1} isOpen={open} onMoveMoneyOut={() => {}} onOpenChange={setOpen} />;
}

test.each([
  [6.0068, "EUR", "Move the remaining €6.00 before archiving this goal."],
  [0.0068, "EUR", "Less than €0.01 is left in this goal. Move it out before archiving."],
  [0.67, "JPY", "Less than ¥1 is left in this goal. Move it out before archiving."],
])("names what %s %s leaves to move out first, as the goal's page does", (availableAmount, currencyCode, text) => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ArchiveGoalDialog availableAmount={availableAmount} currencyCode={currencyCode} goalKey={1} isOpen onMoveMoneyOut={() => {}} onOpenChange={() => {}} />
    </NextIntlClientProvider>,
  );
  assert.ok(screen.getByText(text));
  assert.equal(screen.queryByRole("button", { name: messages.goals.archive }), null);
});

test("keeps a failed archive confirmation open so the same goal can be retried", async () => {
  state.archive.mockRejectedValueOnce(new Error("Service unavailable")).mockResolvedValueOnce(undefined);
  render(<NextIntlClientProvider locale="en" messages={messages}><ArchiveConfirmation /></NextIntlClientProvider>);
  const user = userEvent.setup();
  const archive = () => screen.getByRole("button", { name: messages.goals.archive });

  await user.click(archive());
  await waitFor(() => assert.equal(state.toastError.mock.calls.length, 1));
  assert.equal(state.push.mock.calls.length, 0);
  await user.click(archive());
  await waitFor(() => assert.deepEqual(state.push.mock.calls, [["/goals"]]));
  assert.equal(state.archive.mock.calls.length, 2);
});
