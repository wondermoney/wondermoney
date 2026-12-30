// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test } from "vitest";

import {
  setStoredPrivacyMode,
  WithPrivacyMode,
} from "@/lib/privacy/privacy-test-utils";
import {
  getAmountClassName,
  getDeltaClassName,
  getThresholdClassName,
} from "@/lib/utils/formatCurrency";

import { Amount, type AmountProps } from "./Amount";

afterEach(cleanup);

function renderAmount(props: AmountProps, locale = "en") {
  const { container } = render(
    <NextIntlClientProvider locale={locale} messages={{}}>
      <Amount {...props} />
    </NextIntlClientProvider>,
  );
  return container.firstElementChild as HTMLElement;
}

test("a missing value renders as an em-dash, never as a zero", () => {
  for (const value of [null, undefined, Number.NaN]) {
    const element = renderAmount({ value });
    assert.equal(element.textContent, "—");
    assert.ok(!/0/.test(element.textContent ?? ""));
    cleanup();
  }
});

test("a real zero still renders as a measurement", () => {
  assert.match(renderAmount({ value: 0 }).textContent ?? "", /0/);
});

test("the currency symbol sits where the reader's locale puts it", () => {
  const en =
    renderAmount({ value: 11250.5, currency: "EUR" }, "en").textContent ?? "";
  cleanup();
  const pt =
    renderAmount({ value: 11250.5, currency: "EUR" }, "pt").textContent ?? "";

  assert.ok(
    en.indexOf("€") < en.search(/\d/),
    `en should prefix the symbol: ${en}`,
  );
  assert.ok(
    pt.indexOf("€") > pt.search(/\d/),
    `pt should suffix the symbol: ${pt}`,
  );
});

test("the currency symbol is rendered as a separately styled, muted part", () => {
  const element = renderAmount({ value: 10, currency: "EUR" });
  const symbol = [...element.querySelectorAll("span")].find(
    (span) => span.textContent === "€",
  );
  assert.ok(symbol, "the symbol has its own element");
  assert.ok(symbol.classList.contains("text-muted-foreground"));
});

test("a threshold amount is marked only once it goes negative", () => {
  assert.ok(
    renderAmount({ value: -5, tone: "threshold" }).classList.contains(
      "text-destructive-text",
    ),
  );
  cleanup();
  assert.ok(
    !renderAmount({ value: 5, tone: "threshold" }).classList.contains(
      "text-destructive-text",
    ),
  );
});

test("a level is never coloured by its sign", () => {
  const negative = renderAmount({ value: -5 });
  assert.ok(!negative.classList.contains("text-destructive-text"));
  assert.ok(!negative.classList.contains("text-success-text"));
  assert.ok(getAmountClassName().split(" ").includes("text-foreground"));
});

test("a delta is coloured by its direction", () => {
  assert.ok(getDeltaClassName(-1).includes("text-destructive-text"));
  assert.ok(getDeltaClassName(1).includes("text-success-text"));
  assert.ok(!/destructive|success/.test(getDeltaClassName(0)));
});

test("a delta can take its direction from another value, as spending does", () => {
  // Spending fell by €50: the figure is negative, but that is good news.
  const element = renderAmount({ value: -50, tone: "delta", toneValue: 50 });
  assert.ok(element.classList.contains("text-success-text"));
  assert.ok(!element.classList.contains("text-destructive-text"));
  assert.match(element.textContent ?? "", /−/);
});

test("a threshold marks only the breach, with the accessible destructive text token", () => {
  assert.ok(
    getThresholdClassName(-0.01).split(" ").includes("text-destructive-text"),
  );
  assert.ok(!getThresholdClassName(0).includes("destructive"));
  assert.ok(!getThresholdClassName(100).includes("destructive"));
});

test("a negative amount carries a true minus sign in every locale", () => {
  for (const locale of ["en", "pt", "es", "it", "fr", "de"]) {
    const text = renderAmount({ value: -221.67 }, locale).textContent ?? "";
    assert.ok(text.includes("−"), `${locale}: ${text}`);
    assert.ok(!text.includes("-"), `${locale}: ${text}`);
    cleanup();
  }
});

test("a zero carries no sign, even a negated zero or one that rounds to zero", () => {
  for (const value of [-0, -0.001]) {
    const text = renderAmount({ value, currency: "EUR" }).textContent ?? "";
    assert.ok(!/[-−]/.test(text), `zero should be unsigned: ${text}`);
    cleanup();
  }
});

test("privacy mode masks the figure, keeps the symbol and speaks 'hidden'", () => {
  setStoredPrivacyMode(true);
  try {
    const { container } = render(
      <NextIntlClientProvider
        locale="en"
        messages={{ "privacy-mode": { "hidden-amount": "Hidden amount" } }}
      >
        <WithPrivacyMode hidden>
          <Amount value={-11250.5} currency="EUR" tone="delta" signed />
        </WithPrivacyMode>
      </NextIntlClientProvider>,
    );
    const element = container.firstElementChild as HTMLElement;
    const text = element.textContent ?? "";

    assert.ok(!/\d/.test(text), `no digit may reach the DOM: ${text}`);
    assert.ok(!/[−-]/.test(text), `the sign is hidden too: ${text}`);
    assert.ok(
      !element.className.includes("destructive"),
      "a coloured mask would still give the sign away",
    );

    const visual = element.querySelector('[aria-hidden="true"]');
    assert.ok(visual?.textContent?.includes("€"));
    assert.ok(visual?.classList.contains("select-none"));
    assert.equal(
      element.querySelector(".sr-only")?.textContent,
      "Hidden amount",
    );
  } finally {
    setStoredPrivacyMode(false);
  }
});

test("a missing value is still an em-dash in privacy mode", () => {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={{}}>
      <WithPrivacyMode hidden>
        <Amount value={null} />
      </WithPrivacyMode>
    </NextIntlClientProvider>,
  );
  assert.equal(container.textContent, "—");
});

test("an amount shows the decimals its currency has", () => {
  const text = (props: AmountProps) => {
    const content = renderAmount(props).textContent ?? "";
    cleanup();
    return content.replace(/\s/gu, " ");
  };

  assert.equal(text({ value: 1250, currency: "JPY" }), "¥1,250");
  assert.equal(text({ value: 12.345, currency: "KWD" }), "KWD 12.345");
  assert.equal(text({ value: 12.3, currency: "KWD" }), "KWD 12.300");
  assert.equal(text({ value: 1250.5, currency: "EUR" }), "€1,250.50");
  // No currency to ask: two decimals.
  assert.equal(text({ value: 1250.5, currency: null }), "1,250.50");
});

test("an amount too small for its currency's decimals is an unsigned zero", () => {
  assert.equal(renderAmount({ value: -0.4, currency: "JPY" }).textContent, "¥0");
  cleanup();
  assert.match(
    renderAmount({ value: -0.004, currency: "KWD" }).textContent ?? "",
    /−.*0\.004/,
  );
});

test("a caller that asks for more or fewer decimals still gets them", () => {
  const digits = (maximumFractionDigits: number, currency: string) => {
    const content =
      renderAmount({ value: 1234.5678, currency, maximumFractionDigits })
        .textContent ?? "";
    cleanup();
    return content.replace(/\s/gu, " ");
  };

  assert.equal(digits(4, "EUR"), "€1,234.5678");
  assert.equal(digits(4, "JPY"), "¥1,234.5678");
  assert.equal(digits(0, "EUR"), "€1,235");
  assert.equal(digits(0, "KWD"), "KWD 1,235");
});

test("decimals follow ISO 4217, not what the runtime's Intl shows", () => {
  assert.match(
    renderAmount({ value: 1250.5, currency: "HUF" }).textContent ?? "",
    /1,250\.50/,
  );
});

test("the space between thousands stays visible: only the full-width one is tightened", () => {
  const group = (locale: string) => {
    const element = renderAmount({ value: 11250.5, currency: "EUR" }, locale);
    const tightened = element.querySelector(".tracking-\\[-0\\.35em\\]");
    const text = element.textContent ?? "";
    cleanup();
    return { text, tightened: tightened?.textContent ?? null };
  };

  assert.equal(group("pt").tightened, "\u00a0");
  // French separates thousands with U+202F, which is narrow already.
  assert.match(group("fr").text, /11\u202f250,50/);
  assert.equal(group("fr").tightened, null);
  // German separates them with a point, and sets a space before the euro sign.
  assert.match(group("de").text, /11\.250,50\u00a0€/);
  assert.equal(group("de").tightened, null);
});
