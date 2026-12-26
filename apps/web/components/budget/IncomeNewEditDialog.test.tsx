// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { afterEach, beforeAll, test, vi } from "vitest";

import enMessages from "../../messages/en/common.json";
import ptMessages from "../../messages/pt/common.json";
import IncomeNewEditDialog from "./IncomeNewEditDialog";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  window.matchMedia ??= ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

test("reopening a cancelled income dialog starts with a fresh form", async () => {
  function Wizard() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Open income</button>
        <IncomeNewEditDialog currency="EUR" open={open} setOpen={setOpen} />
      </>
    );
  }
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <Wizard />
    </NextIntlClientProvider>,
  );
  const user = userEvent.setup();
  await user.type(screen.getByPlaceholderText(enMessages.name), "Discarded draft");
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Open income" }));
  assert.equal(screen.getByPlaceholderText<HTMLInputElement>(enMessages.name).value, "");
});

/*
 * The dialog is portalled out of the DOM, but React still bubbles its submit
 * event up the component tree. On the budget wizard that meant saving an
 * income also submitted the wizard step around it, creating the budget
 * before the user pressed Continue — with the income they had not saved yet.
 */
test("saving the income dialog does not submit the form that renders it", async () => {
  const outerSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
  const onNewIncomeCreated = vi.fn();
  const user = userEvent.setup();

  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <form onSubmit={outerSubmit}>
        <IncomeNewEditDialog
          currency="EUR"
          open
          setOpen={() => {}}
          onNewIncomeCreated={onNewIncomeCreated}
        />
      </form>
    </NextIntlClientProvider>,
  );

  const name = screen.getByPlaceholderText(enMessages.name);
  await user.type(name, "Freelance");
  await user.click(
    screen.getByRole("button", { name: enMessages["add-income"] }),
  );

  await vi.waitFor(() => assert.equal(onNewIncomeCreated.mock.calls.length, 1));
  assert.equal(onNewIncomeCreated.mock.calls[0][0].name, "Freelance");
  assert.equal(outerSubmit.mock.calls.length, 0);
});

const renderDialog = (
  locale: "en" | "pt",
  onNewIncomeCreated: (income: { amount: number }) => void,
) =>
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "pt" ? ptMessages : enMessages}
    >
      <IncomeNewEditDialog
        currency="EUR"
        open
        setOpen={() => {}}
        onNewIncomeCreated={onNewIncomeCreated}
      />
    </NextIntlClientProvider>,
  );

test.each(["untranslated", "translated"])(
  "the recurrence picker opens and saves with a %s selected label",
  async (labelState) => {
    const onNewIncomeCreated = vi.fn();
    const user = userEvent.setup();
    renderDialog("en", onNewIncomeCreated);

    const trigger = screen.getByRole("combobox");
    if (labelState === "translated") {
      const annualLabel = within(trigger).getByText(enMessages.recurrency_annually);
      const originalText = annualLabel.firstChild;
      assert.ok(originalText instanceof Text);
      // Page translation replaces a text node with nested font elements.
      const translation = document.createElement("font");
      const translatedText = document.createElement("font");
      translatedText.textContent = "Annuellement";
      translation.append(translatedText);
      annualLabel.replaceChild(translation, originalText);
    }

    await user.click(trigger);
    await user.click(
      await screen.findByRole("option", { name: enMessages.recurrency_monthly }),
    );
    assert.equal(trigger.textContent, enMessages.recurrency_monthly);

    await user.type(screen.getByPlaceholderText(enMessages.name), "Salary");
    await user.click(
      screen.getByRole("button", { name: enMessages["add-income"] }),
    );
    await vi.waitFor(() => assert.equal(onNewIncomeCreated.mock.calls.length, 1));
    assert.equal(onNewIncomeCreated.mock.calls[0][0].recurrency, "MONTHLY");
  },
);

test.each([
  ["pt", "1.234,56", 1234.56],
  ["pt", "1.000", 1000],
  ["en", "1.000", 1],
  ["en", "1,234.56", 1234.56],
] as const)(
  "a %s reader typing %s saves %s",
  async (locale, typed, expected) => {
    const messages = locale === "pt" ? ptMessages : enMessages;
    const onNewIncomeCreated = vi.fn();
    const user = userEvent.setup();
    renderDialog(locale, onNewIncomeCreated);

    await user.type(screen.getByPlaceholderText(messages.name), "Salary");
    const amount = screen.getByLabelText(messages.amount, { exact: false });
    await user.clear(amount);
    await user.type(amount, typed);
    await user.click(
      screen.getByRole("button", { name: messages["add-income"] }),
    );

    await vi.waitFor(() =>
      assert.equal(onNewIncomeCreated.mock.calls.length, 1),
    );
    assert.equal(onNewIncomeCreated.mock.calls[0][0].amount, expected);
  },
);

test("an amount it cannot read is a form error, not a saved income", async () => {
  const onNewIncomeCreated = vi.fn();
  const user = userEvent.setup();
  renderDialog("pt", onNewIncomeCreated);

  await user.type(screen.getByPlaceholderText(ptMessages.name), "Salary");
  const amount = screen.getByLabelText(ptMessages.amount, { exact: false });
  await user.clear(amount);
  await user.type(amount, "1.2.3");
  await user.click(
    screen.getByRole("button", { name: ptMessages["add-income"] }),
  );

  await screen.findByText(ptMessages["invalid-amount"]);
  assert.equal(onNewIncomeCreated.mock.calls.length, 0);
});

test("a name of only spaces is not saved, and a name is saved without its surrounding spaces", async () => {
  const onNewIncomeCreated = vi.fn();
  const user = userEvent.setup();
  renderDialog("en", onNewIncomeCreated);

  const name = screen.getByPlaceholderText(enMessages.name);
  await user.type(name, "   ");
  await user.click(
    screen.getByRole("button", { name: enMessages["add-income"] }),
  );
  await vi.waitFor(() =>
    assert.equal(name.getAttribute("aria-invalid"), "true"),
  );
  assert.equal(onNewIncomeCreated.mock.calls.length, 0);

  await user.type(name, "Freelance  ");
  await user.click(
    screen.getByRole("button", { name: enMessages["add-income"] }),
  );
  await vi.waitFor(() => assert.equal(onNewIncomeCreated.mock.calls.length, 1));
  assert.equal(onNewIncomeCreated.mock.calls[0][0].name, "Freelance");
});

test("a missing name and a negative amount are named in the reader's language", async () => {
  const user = userEvent.setup();
  renderDialog("pt", vi.fn());

  const amount = screen.getByLabelText(ptMessages.amount, { exact: false });
  await user.clear(amount);
  await user.type(amount, "-5");
  await user.click(
    screen.getByRole("button", { name: ptMessages["add-income"] }),
  );

  await screen.findByText(ptMessages["invalid-name"]);
  await screen.findByText(ptMessages["invalid-amount"]);
});
