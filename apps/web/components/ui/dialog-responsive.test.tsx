// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import deCommon from "../../messages/de/common.json";
import enCommon from "../../messages/en/common.json";
import esCommon from "../../messages/es/common.json";
import frCommon from "../../messages/fr/common.json";
import itCommon from "../../messages/it/common.json";
import ptCommon from "../../messages/pt/common.json";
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
    <NextIntlClientProvider locale="en" messages={enCommon}>
      <DrawerDialog
        dismissible={dismissible}
        onOpenChange={onOpenChange}
        open
        title="Add"
      >
        <p>Form</p>
      </DrawerDialog>
    </NextIntlClientProvider>,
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

for (const [name, isDesktop] of [
  ["dialog", true],
  ["drawer", false],
] as const) {
  test(`a ${name} with several pages opens each at its top, with focus on its title`, () => {
    setViewport(isDesktop);
    const dialog = (page: string | undefined, description = "") => (
      <NextIntlClientProvider locale="en" messages={enCommon}>
        <DrawerDialog
          description={description}
          open
          page={page}
          title={`Page ${page}`}
        >
          <button type="button">{`Action ${page}`}</button>
        </DrawerDialog>
      </NextIntlClientProvider>
    );
    const { rerender } = render(dialog(undefined));
    const title = () => screen.getByRole("heading");
    const content = () =>
      screen.getByRole("button", { name: /Action/ }).parentElement!;

    // Opening is not a change of page: focus stays where the dialog puts it.
    rerender(dialog("one"));
    assert.ok(document.activeElement !== title());

    for (const page of ["two", "one"]) {
      content().scrollTop = 300;
      rerender(dialog(page));
      assert.equal(content().scrollTop, 0);
      assert.ok(
        document.activeElement === title(),
        `focus on the title of ${page}`,
      );
      assert.equal(title().textContent, `Page ${page}`);
    }

    // Anything else that changes on the page leaves the person where they are.
    const action = screen.getByRole("button", { name: "Action one" });
    action.focus();
    content().scrollTop = 300;
    rerender(dialog("one", "Saved"));
    assert.equal(content().scrollTop, 300);
    assert.ok(document.activeElement === action);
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

for (const [locale, messages] of [
  ["pt", ptCommon],
  ["es", esCommon],
  ["it", itCommon],
  ["fr", frCommon],
  ["de", deCommon],
] as const) {
  test(`the close buttons are in ${locale}, on a dialog and on a drawer`, () => {
    // A dialog has the footer's button and the X in its corner; a drawer has only the first.
    for (const [isDesktop, count] of [
      [true, 2],
      [false, 1],
    ] as const) {
      setViewport(isDesktop);
      render(
        <NextIntlClientProvider locale={locale} messages={messages}>
          <DrawerDialog closable open title="Link repayments">
            <p>Repayments</p>
          </DrawerDialog>
        </NextIntlClientProvider>,
      );

      assert.equal(
        screen.getAllByRole("button", { name: messages.close }).length,
        count,
      );
      assert.equal(screen.queryByText("Close"), null);
      cleanup();
    }
  });
}

test("the mobile form bar keeps Cancel and the linked submit available above the scroll area", async () => {
  setViewport(false);
  const close = vi.fn();
  const submit = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={enCommon}>
      <DrawerDialog
        open
        title="New account"
        mobileForm="single-action"
        description="Enter a starting balance."
        onOpenChange={close}
        footer={
          <button form="new-account" type="submit">
            Save
          </button>
        }
      >
        <form
          id="new-account"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <input aria-label="Name" />
        </form>
      </DrawerDialog>
    </NextIntlClientProvider>,
  );
  const title = screen.getByRole("heading", { name: "New account" });
  const save = screen.getByRole("button", { name: "Save" });
  assert.ok(title.parentElement?.contains(save));
  assert.equal(
    title.parentElement?.contains(screen.getByRole("textbox")),
    false,
  );
  fireEvent.click(save);
  assert.equal(submit.mock.calls.length, 1);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  assert.deepEqual(close.mock.calls, [[false]]);
});

test("a full-height form marks its header, so that messages start under it", () => {
  setViewport(false);
  const form = (mobileForm?: "single-action") => (
    <NextIntlClientProvider locale="en" messages={enCommon}>
      <DrawerDialog footer={<button>Save</button>} mobileForm={mobileForm} open title="Add">
        <p>Form</p>
      </DrawerDialog>
    </NextIntlClientProvider>
  );
  const { unmount } = render(form("single-action"));
  // As `globals.css` looks for it.
  const header = document.querySelector('[data-state="open"] [data-form-header]');
  assert.ok(header?.contains(screen.getByRole("button", { name: "Save" })));
  unmount();

  render(form());
  assert.equal(document.querySelector("[data-form-header]"), null);
});

test("messages start under a full-height form's header, however tall it gets", () => {
  setViewport(false);
  const heights = new Map<string, number>();
  const observers = new Set<() => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly notify: () => void) {}
      observe() {
        observers.add(this.notify);
        this.notify();
      }
      disconnect() {
        observers.delete(this.notify);
      }
    },
  );
  const offsetHeight = vi
    .spyOn(HTMLElement.prototype, "offsetHeight", "get")
    .mockImplementation(function (this: HTMLElement) {
      const title = this.querySelector("h2")?.textContent ?? "";
      return this.matches("[data-form-header]") ? (heights.get(title) ?? 56) : 0;
    });
  // `globals.css` adds the gap to this height.
  const height = () =>
    document.documentElement.style.getPropertyValue("--form-header-height");
  const resize = (title: string, to: number) => {
    heights.set(title, to);
    for (const notify of observers) notify();
  };
  const forms = (...titles: string[]) => (
    <NextIntlClientProvider locale="en" messages={enCommon}>
      {titles.map((title) => (
        <DrawerDialog key={title} mobileForm="single-action" open title={title}>
          <p>Form</p>
        </DrawerDialog>
      ))}
    </NextIntlClientProvider>
  );
  try {
    const { rerender, unmount } = render(forms("Edit loan"));
    assert.equal(height(), "56px");
    // The title wraps, or the browser's text gets larger.
    resize("Edit loan", 104);
    assert.equal(height(), "104px");

    // A second form on top of it, and back.
    heights.set("Add account", 80);
    rerender(forms("Edit loan", "Add account"));
    assert.equal(height(), "80px");
    resize("Edit loan", 128);
    assert.equal(height(), "80px");
    rerender(forms("Edit loan"));
    assert.equal(height(), "128px");

    unmount();
    assert.equal(height(), "");
    assert.equal(observers.size, 0);
  } finally {
    offsetHeight.mockRestore();
    vi.unstubAllGlobals();
  }
});
