// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import enMessages from "../../messages/en/common.json";
import Stats from "./Stats";

// The figure as text; the real one draws it in a custom element's shadow root.
vi.mock("@number-flow/react", () => ({
  default: ({
    value,
    format,
    locales,
  }: {
    value: number;
    format?: Intl.NumberFormatOptions;
    locales?: string;
  }) => new Intl.NumberFormat(locales, format).format(value),
}));

afterEach(cleanup);

function valueOf(item: Parameters<typeof Stats>[0]["stats"][number]) {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <Stats stats={[item]} />
    </NextIntlClientProvider>,
  );
  return container.querySelector("dd")?.textContent?.trim();
}

test("an unavailable metric explains itself when it can", () => {
  const label = enMessages["portfolio-metric-unavailable"];
  assert.ok(
    valueOf({
      name: "YTD",
      value: null,
      unavailableValueLabel: label,
    })?.startsWith(label),
  );
});

test("an unavailable metric with no explanation shows an em-dash, not N/A or zero", () => {
  assert.ok(valueOf({ name: "YTD", value: null })?.startsWith("—"));
});

test("a money metric has its currency's own decimals, others their own format", () => {
  const shown = (value: number, currency: string) => {
    const text = valueOf({
      name: "Total",
      value,
      formatOptions: { style: "currency", currency },
    })?.replace(/\s/g, " ");
    cleanup();
    return text;
  };

  assert.ok(shown(1250.5, "HUF")?.startsWith("HUF 1,250.50"));
  assert.ok(shown(1250, "JPY")?.startsWith("¥1,250"));
  assert.ok(shown(1.234, "KWD")?.startsWith("KWD 1.234"));
  assert.ok(
    valueOf({
      name: "Return",
      value: 0.125,
      formatOptions: { style: "percent", maximumFractionDigits: 1 },
    })?.startsWith("12.5%"),
  );
});
