// @vitest-environment jsdom
/**
 * A table wider than its box says so, at any screen width, and one that fits
 * says nothing. jsdom lays nothing out, so the widths are set by hand.
 */
import assert from "node:assert/strict";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import { Table } from "@/components/ui/Table";
import { type ColumnDef } from "@/components/ui/Table/features";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const HINT = "Scroll horizontally to see all columns";
const widths = { client: 900, scroll: 900 };
let resized: (() => void) | undefined;
let observing = 0;

beforeEach(() => {
  observing = 0;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => widths.client);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(() => widths.scroll);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
        observing += 1;
      }
      observe() {}
      disconnect() {
        observing -= 1;
      }
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const columns: ColumnDef<{ name: string }>[] = [
  { accessorKey: "name", header: "Name" },
];

function renderTable(withScrollAffordance = true) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ "scroll-horizontally-hint": HINT }}>
      <Table
        columns={columns}
        data={[{ name: "Row" }]}
        withScrollAffordance={withScrollAffordance}
      />
    </NextIntlClientProvider>,
  );
}
const fade = () => screen.queryByTestId("table-scroll-fade");
const setWidths = (client: number, scroll: number) => {
  widths.client = client;
  widths.scroll = scroll;
};

test("a table that fits shows neither the hint nor the fade", () => {
  setWidths(900, 900);
  renderTable();
  assert.ok(screen.queryByText(HINT) === null);
  assert.ok(fade() === null);
});

test("a table wider than its box shows both, whatever the screen", () => {
  setWidths(900, 1300);
  renderTable();
  // No breakpoint hides it: a desktop table can be cut as well.
  assert.ok(!/hidden/u.test(screen.getByText(HINT).className));
  assert.ok(!/hidden/u.test(fade()!.className));
});

test("the hint follows the width as it changes", () => {
  setWidths(900, 900);
  const { unmount } = renderTable();
  setWidths(600, 900);
  act(() => resized!());
  assert.ok(screen.getByText(HINT));
  setWidths(900, 900);
  act(() => resized!());
  assert.ok(screen.queryByText(HINT) === null);
  unmount();
  assert.equal(observing, 0);
});

test("scrolled to the end, the fade no longer covers the last column", () => {
  setWidths(900, 1300);
  renderTable();
  const scroller = screen.getByRole("table").closest(".overflow-x-auto")!;
  scroller.scrollLeft = 400;
  fireEvent.scroll(scroller);
  assert.ok(fade() === null);
  assert.ok(screen.getByText(HINT));
  scroller.scrollLeft = 0;
  fireEvent.scroll(scroller);
  assert.ok(fade());
});

test("a table that asks for no hint gets none", () => {
  setWidths(900, 1300);
  renderTable(false);
  assert.ok(screen.queryByText(HINT) === null);
});
