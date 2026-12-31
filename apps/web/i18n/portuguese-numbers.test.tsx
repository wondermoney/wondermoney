// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import {
  NextIntlClientProvider,
  useFormatter,
  useTranslations,
} from "next-intl";
import { afterEach, test } from "vitest";

import { getCurrencySymbol } from "@/lib/utils/currencySymbol";

afterEach(cleanup);

/** The spaces CLDR uses inside a number never break; read them as plain ones. */
const spaces = (text: string | null) =>
  (text ?? "").replace(/[\u00a0\u202f]/g, " ");

const format = (
  value: number,
  options?: Intl.NumberFormatOptions,
  locale = "pt",
) => spaces(new Intl.NumberFormat(locale, options).format(value));

test("Portuguese numbers are written as in Portugal, four digits without a separator", () => {
  assert.equal(format(1234.5), "1234,5");
  assert.equal(format(12345.67), "12 345,67");
  assert.equal(
    format(1234.5, { style: "currency", currency: "EUR" }),
    "1234,50 €",
  );
  assert.equal(
    format(12345.67, { style: "currency", currency: "EUR" }),
    "12 345,67 €",
  );
  assert.equal(
    format(0.1234, { style: "percent", maximumFractionDigits: 1 }),
    "12,3%",
  );
  assert.equal(
    format(12.345, { style: "percent", maximumFractionDigits: 1 }),
    "1234,5%",
  );
  assert.equal(getCurrencySymbol("EUR", "pt"), "€");
});

test("the other languages keep their own numbers", () => {
  assert.equal(format(1234.5, undefined, "en"), "1,234.5");
  assert.equal(format(1234.5, undefined, "de"), "1.234,5");
  assert.equal(format(12345.67, undefined, "fr"), "12 345,67");
});

test("the formatter is still the real one", () => {
  const formatter = new Intl.NumberFormat("pt");
  assert.ok(formatter instanceof Intl.NumberFormat);
  assert.deepEqual(Intl.NumberFormat.supportedLocalesOf(["pt", "de"]), [
    "pt",
    "de",
  ]);
});

test("zero is plural in Portugal, and the other languages keep their own rules", () => {
  const plural = (locale: string, value: number) =>
    new Intl.PluralRules(locale).select(value);
  assert.deepEqual(
    [0, 0.5, 1, 1.5, 2].map((value) => plural("pt", value)),
    ["other", "other", "one", "other", "other"],
  );
  assert.equal(plural("fr", 0), "one");
  assert.deepEqual(
    ["en", "es", "de", "it"].map((locale) => plural(locale, 0)),
    ["other", "other", "other", "other"],
  );
  assert.ok(new Intl.PluralRules("pt") instanceof Intl.PluralRules);
});

function Numbers() {
  const t = useTranslations();
  const { dateTime, number } = useFormatter();
  return (
    <>
      <p data-testid="plural">{t("rows", { count: 12345 })}</p>
      <p data-testid="zero">{t("rows", { count: 0 })}</p>
      <p data-testid="one">{t("rows", { count: 1 })}</p>
      <p data-testid="own-zero">{t("empty", { count: 0 })}</p>
      <p data-testid="argument">{t("total", { total: 1234.5 })}</p>
      <p data-testid="hook">{number(12345.67)}</p>
      <p data-testid="date">
        {dateTime(new Date("2026-12-31T12:00:00Z"), {
          day: "numeric",
          month: "short",
          timeZone: "UTC",
        })}
      </p>
    </>
  );
}

test("next-intl counts and writes them the same in messages and in its hook, and dates stay as they were", () => {
  render(
    <NextIntlClientProvider
      locale="pt"
      messages={{
        rows: "{count, plural, one {# linha} other {# linhas}}",
        empty:
          "{count, plural, =0 {Sem linhas} one {# linha} other {# linhas}}",
        total: "Total {total, number}",
      }}
    >
      <Numbers />
    </NextIntlClientProvider>,
  );
  const text = (id: string) => spaces(screen.getByTestId(id).textContent);
  assert.equal(text("plural"), "12 345 linhas");
  assert.equal(text("zero"), "0 linhas");
  assert.equal(text("one"), "1 linha");
  assert.equal(text("own-zero"), "Sem linhas");
  assert.equal(text("argument"), "Total 1234,5");
  assert.equal(text("hook"), "12 345,67");
  assert.equal(text("date"), "31 de dez.");
});
