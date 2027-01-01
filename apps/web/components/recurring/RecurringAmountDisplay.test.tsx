// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test } from "vitest";

import { RecurringAmountDisplay } from "./RecurringAmountDisplay";

afterEach(cleanup);

const shown = (amount: number, currencyCode?: string) =>
  render(
    <NextIntlClientProvider locale="en-US" messages={{}} onError={() => {}}>
      <RecurringAmountDisplay
        amountType="fixed"
        currencyCode={currencyCode}
        expectedAmount={amount}
      />
    </NextIntlClientProvider>,
  ).container.querySelector("[aria-hidden]")?.textContent;

test("shows two decimals when the currency is not known", () => {
  expect(shown(46.2)).toBe("46.20");
  expect(shown(35)).toBe("35.00");
  expect(shown(46.2, "EUR")).toBe("€46.20");
  expect(shown(900, "JPY")).toBe("¥900");
});
