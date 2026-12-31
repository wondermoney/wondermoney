// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, test, vi } from "vitest";

import { MultiSelect } from "./MultiSelect";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(cleanup);

test("MultiSelect toggles options and clears selection", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();

  const { rerender } = render(
    <MultiSelect
      label="Accounts"
      placeholder="All accounts"
      searchPlaceholder="Search..."
      emptyText="No results"
      clearText="Reset"
      formatSelectedCount={(count) => `${count} selected`}
      options={[
        { value: "1", label: "Checking" },
        { value: "2", label: "Savings" },
        { value: "3", label: "Brokerage" },
      ]}
      selected={[]}
      onChange={onChange}
    />,
  );

  const trigger = screen.getByRole("combobox", { name: "Accounts" });
  assert.equal(trigger.textContent, "All accounts");

  await user.click(trigger);
  await user.click(screen.getByText("Checking"));
  assert.deepEqual(onChange.mock.calls, [[["1"]]]);

  rerender(
    <MultiSelect
      label="Accounts"
      placeholder="All accounts"
      searchPlaceholder="Search..."
      emptyText="No results"
      clearText="Reset"
      formatSelectedCount={(count) => `${count} selected`}
      options={[
        { value: "1", label: "Checking" },
        { value: "2", label: "Savings" },
        { value: "3", label: "Brokerage" },
      ]}
      selected={["1", "2", "3"]}
      onChange={onChange}
    />,
  );

  assert.equal(trigger.textContent, "3 selected");
  await user.click(screen.getByRole("button", { name: "Reset" }));
  assert.deepEqual(onChange.mock.calls.at(-1), [[]]);
});

test("MultiSelect search matches option labels, not their values", async () => {
  const user = userEvent.setup();

  render(
    <MultiSelect
      label="Accounts"
      placeholder="All accounts"
      searchPlaceholder="Search..."
      emptyText="No results"
      clearText="Reset"
      formatSelectedCount={(count) => `${count} selected`}
      options={[
        { value: "1", label: "Checking" },
        { value: "2", label: "Savings" },
        { value: "12", label: "Brokerage" },
      ]}
      selected={[]}
      onChange={() => {}}
    />,
  );

  await user.click(screen.getByRole("combobox", { name: "Accounts" }));
  await user.type(screen.getByPlaceholderText("Search..."), "sav");
  assert.deepEqual(
    screen.getAllByRole("option").map((option) => option.textContent),
    ["Savings"],
  );

  await user.clear(screen.getByPlaceholderText("Search..."));
  await user.type(screen.getByPlaceholderText("Search..."), "1");
  assert.equal(screen.getByText("No results").textContent, "No results");
});

test("MultiSelect finds an option by its keywords", async () => {
  const user = userEvent.setup();
  render(
    <MultiSelect
      label="Currencies"
      placeholder="All currencies"
      searchPlaceholder="Search..."
      emptyText="No results"
      clearText="Reset"
      formatSelectedCount={(count) => `${count} selected`}
      options={[
        { value: "CHF", label: "CHF (Franco suíço)", keywords: ["Swiss Franc"] },
        { value: "EUR", label: "EUR (Euro)" },
      ]}
      selected={[]}
      onChange={() => {}}
    />,
  );

  await user.click(screen.getByRole("combobox", { name: "Currencies" }));
  await user.type(screen.getByPlaceholderText("Search..."), "swiss");
  assert.deepEqual(
    screen.getAllByRole("option").map((option) => option.textContent),
    ["CHF (Franco suíço)"],
  );
});
