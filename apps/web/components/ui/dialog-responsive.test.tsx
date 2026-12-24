// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, test, vi } from "vitest";

import { DrawerDialog } from "./dialog-responsive";

afterEach(cleanup);

function setViewport(isDesktop: boolean) {
  window.matchMedia = ((media: string) => ({
    addEventListener() {},
    matches: isDesktop,
    media,
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
}

function renderOpen(dismissible: boolean | undefined) {
  const onOpenChange = vi.fn();
  render(
    <DrawerDialog
      dismissible={dismissible}
      onOpenChange={onOpenChange}
      open
      title="Add"
    >
      <p>Form</p>
    </DrawerDialog>,
  );
  return onOpenChange;
}

for (const [name, isDesktop] of [
  ["dialog", true],
  ["drawer", false],
] as const) {
  test(`the ${name} closes on Escape unless it is not dismissible`, async () => {
    setViewport(isDesktop);
    const user = userEvent.setup();

    const kept = renderOpen(false);
    await user.keyboard("{Escape}");
    assert.equal(kept.mock.calls.length, 0);
    cleanup();

    const closed = renderOpen(undefined);
    await user.keyboard("{Escape}");
    assert.deepEqual(closed.mock.calls, [[false]]);
  });
}

test("a drawer that is not dismissible does not follow a swipe", async () => {
  setViewport(false);
  Element.prototype.setPointerCapture ??= () => {};
  const isMovedBySwipe = async (dismissible: boolean) => {
    renderOpen(dismissible);
    // The drawer ignores swipes for its first half second.
    await new Promise((resolve) => setTimeout(resolve, 550));
    const text = screen.getByText("Form");
    const pointer = (type: string, pageY: number) => {
      const event = new MouseEvent(type, { bubbles: true });
      Object.defineProperties(event, {
        pageX: { value: 0 },
        pageY: { value: pageY },
        pointerId: { value: 1 },
      });
      fireEvent(text, event);
    };
    pointer("pointerdown", 100);
    pointer("pointermove", 180);
    const moved = screen
      .getByRole("dialog")
      .classList.contains("vaul-dragging");
    cleanup();
    return moved;
  };

  assert.equal(await isMovedBySwipe(true), true);
  assert.equal(await isMovedBySwipe(false), false);
});
