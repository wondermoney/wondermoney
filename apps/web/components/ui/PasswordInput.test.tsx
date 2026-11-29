// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test } from "vitest";

import commonMessages from "../../messages/en/common.json";
import { PasswordInput } from "./PasswordInput";

afterEach(cleanup);

function renderField(props: Parameters<typeof PasswordInput>[0] = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <form onSubmit={() => assert.fail("the toggle must not submit")}>
        <PasswordInput aria-label="Password" defaultValue="hunter2" {...props} />
      </form>
    </NextIntlClientProvider>,
  );
}

test("starts masked and the eye reveals then masks the value again", () => {
  renderField();
  const input = screen.getByLabelText("Password") as HTMLInputElement;
  assert.equal(input.type, "password");

  fireEvent.click(screen.getByRole("button", { name: "Show password" }));
  assert.equal(input.type, "text");
  assert.equal(input.value, "hunter2");

  fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
  assert.equal(input.type, "password");
});

test("the toggle is a plain button, so pressing it never submits the form", () => {
  renderField();
  const toggle = screen.getByRole("button", { name: "Show password" });
  assert.equal(toggle.getAttribute("type"), "button");
});

test("a disabled field disables its toggle too", () => {
  renderField({ disabled: true });
  const toggle = screen.getByRole("button", { name: "Show password" });
  assert.equal((toggle as HTMLButtonElement).disabled, true);
});
