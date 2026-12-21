// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import type { Goal } from "@/lib/api/goals/types";

import commonMessages from "../../messages/en/common.json";
import GoalEditDialog from "./GoalEditDialog";

const { update } = vi.hoisted(() => ({
  update: vi.fn(async (_body: unknown) => undefined),
}));
vi.mock("@/lib/api/goals/useUpdateGoal", () => ({
  default: () => ({ isPending: false, mutateAsync: update }),
}));

afterEach(() => {
  cleanup();
  update.mockClear();
  vi.unstubAllGlobals();
});

const goal: Goal = {
  goalKey: 3,
  name: "Old name",
  status: "active",
  targetAmount: 100,
  targetDate: "2020-04-14T00:00:00.000Z",
};

function renderGoalEditor() {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const editor = (current: Goal) => (
    <NextIntlClientProvider
      locale="en"
      messages={commonMessages}
      timeZone="UTC"
    >
      <GoalEditDialog goal={current} isOpen onOpenChange={vi.fn()} />
    </NextIntlClientProvider>
  );
  const view = render(editor(goal));
  return (current: Goal) => view.rerender(editor(current));
}

test("keeps a draft on refresh and saves only the fields edited", async () => {
  const user = userEvent.setup();
  const refresh = renderGoalEditor();
  const name = screen.getByDisplayValue("Old name");
  await user.clear(name);
  await user.type(name, "My draft");
  refresh({
    ...goal,
    name: "Remote name",
    targetAmount: 200,
    targetDate: "2021-08-15",
  });

  expect(screen.getByDisplayValue("My draft")).toBe(name);
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(update).toHaveBeenCalledWith({ name: "My draft" }),
  );
});

test("renames a goal while keeping a deadline that has passed", async () => {
  const user = userEvent.setup();
  renderGoalEditor();
  const name = screen.getByDisplayValue("Old name");
  await user.clear(name);
  await user.type(name, "New name");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(update.mock.calls[0]?.[0]).toMatchObject({ name: "New name" });
    expect(update.mock.calls[0]?.[0]).not.toHaveProperty("targetDate");
  });
});

test("refuses a name containing only spaces before sending the edit", async () => {
  const user = userEvent.setup();
  renderGoalEditor();
  const name = screen.getByDisplayValue("Old name");
  await user.clear(name);
  await user.type(name, "   ");
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(update).not.toHaveBeenCalled();
  expect(screen.getByText(commonMessages["invalid-name"])).toBeTruthy();
});
