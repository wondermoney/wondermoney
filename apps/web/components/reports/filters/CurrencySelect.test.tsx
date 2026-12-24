// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import messages from "../../../messages/en/reports.json";
import { CurrencySelect } from "./CurrencySelect";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(cleanup);

test("clears the currency without clearing other report filters", async () => {
  const onChange = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <CurrencySelect currencies={[{ key: "USD", name: "USD" }]} value="USD" onChange={onChange} />
    </NextIntlClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox"));
  await user.click(screen.getByRole("option", { name: "All currencies" }));
  assert.deepEqual(onChange.mock.calls, [[undefined]]);
});
