// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";

import { Colon, PercentSign } from "./Marks";

const written = (locale: string) =>
  render(
    <NextIntlClientProvider locale={locale} messages={{}}>
      Solde
      <Colon /> 75
      <PercentSign />
    </NextIntlClientProvider>,
  ).container.textContent;

describe("the marks after a label or a figure", () => {
  it("sets no-break spaces before them in French", () => {
    expect(written("fr")).toBe("Solde\u202f: 75\u00a0%");
  });

  it("sets one before the percent sign only in German", () => {
    expect(written("de")).toBe("Solde: 75\u00a0%");
  });

  it.each(["en", "pt", "es", "it"])("closes them up in %s", (locale) => {
    expect(written(locale)).toBe("Solde: 75%");
  });
});
