// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, test, vi } from "vitest";

import { AppToaster } from "./sonner-options";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

for (const width of [390, 700, 1280]) {
  test(`toasts use the theme's surface and stay clear of a sheet footer at ${width}px`, async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(min-width: 768px)" && width >= 768,
      addEventListener() {},
      removeEventListener() {},
    }));
    render(<AppToaster />);
    for (const kind of ["success", "error", "info"] as const) {
      const text = `${kind} at ${width}px`;
      toast[kind](text);
      const message = await screen.findByText(text);
      const stack = message.closest<HTMLElement>("[data-sonner-toaster]");
      assert.ok(stack);
      assert.equal(stack.dataset.yPosition, width < 768 ? "top" : "bottom");
      // Under the 56px header of a full-height form, which holds its Save button.
      if (width < 768) {
        for (const offset of ["--offset-top", "--mobile-offset-top"]) {
          assert.equal(
            stack.style.getPropertyValue(offset),
            "calc(env(safe-area-inset-top, 0px) + 64px)",
          );
        }
      }
      assert.equal(stack.style.getPropertyValue("--normal-bg"), "var(--popover)");
      assert.equal(stack.style.getPropertyValue("--normal-text"), "var(--popover-foreground)");
    }
  });
}
