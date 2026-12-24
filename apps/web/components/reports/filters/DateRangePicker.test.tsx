// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test } from "vitest";

import commonEn from "../../../messages/en/common.json";
import reportsEn from "../../../messages/en/reports.json";
import commonEs from "../../../messages/es/common.json";
import reportsEs from "../../../messages/es/reports.json";
import commonPt from "../../../messages/pt/common.json";
import reportsPt from "../../../messages/pt/reports.json";
import { DateRangePicker } from "./DateRangePicker";

afterEach(cleanup);

const MESSAGES = {
  en: { ...commonEn, ...reportsEn },
  es: { ...commonEs, ...reportsEs },
  pt: { ...commonPt, ...reportsPt },
};

/** 3 February to 12 April 2026, which is no preset. */
function renderPicker(locale: keyof typeof MESSAGES) {
  render(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]}>
      <DateRangePicker
        value={{
          from: new Date(2026, 1, 3),
          to: new Date(2026, 3, 12, 23, 59, 59, 999),
        }}
        onChange={() => {}}
      />
    </NextIntlClientProvider>,
  );
  return screen.getByRole("button");
}

for (const [locale, from, to] of [
  ["en", /Feb 3, 2026/, /Apr 12, 2026/],
  ["pt", /3 de fev\. de 2026/, /12 de abr\. de 2026/],
  ["es", /3 feb 2026/, /12 abr 2026/],
] as const) {
  test(`a custom range is shown and named in the reader's language: ${locale}`, () => {
    const trigger = renderPicker(locale);

    for (const text of [
      trigger.textContent ?? "",
      trigger.getAttribute("aria-label") ?? "",
    ]) {
      assert.match(text, from);
      assert.match(text, to);
    }
    assert.ok(
      trigger
        .getAttribute("aria-label")
        ?.startsWith(MESSAGES[locale].reports.filters.dateRange),
    );
  });
}

test("the calendar inside is in the reader's language", async () => {
  await userEvent.click(renderPicker("pt"));

  const months = screen
    .getAllByRole("grid")
    .map((grid) => grid.getAttribute("aria-label"));
  assert.deepEqual(months, ["fevereiro 2026", "março 2026"]);
});
