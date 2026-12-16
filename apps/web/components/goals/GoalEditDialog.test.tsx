// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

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

test("renames a goal while keeping a deadline that has passed", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const user = userEvent.setup();
  render(
    <NextIntlClientProvider
      locale="en"
      messages={commonMessages}
      timeZone="UTC"
    >
      <GoalEditDialog
        goal={{
          goalKey: 3,
          name: "Old name",
          status: "active",
          targetAmount: 100,
          targetDate: "2020-04-14T00:00:00.000Z",
        }}
        isOpen
        onOpenChange={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
  const name = screen.getByDisplayValue("Old name");
  await user.clear(name);
  await user.type(name, "New name");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(update.mock.calls[0]?.[0]).toMatchObject({ name: "New name" });
    expect(update.mock.calls[0]?.[0]).not.toHaveProperty("targetDate");
  });
});
