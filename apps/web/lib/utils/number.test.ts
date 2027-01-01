import { describe, expect, it } from "vitest";

import {
  amountExpressionResult,
  formatLocaleNumberInput,
  formatWireDecimalInput,
  parseAmountInput,
  parseLocaleNumber,
  zLocaleNumber,
  zOptionalLocaleNumber,
} from "./number";

const INVALID = "Invalid amount";

describe("parseLocaleNumber", () => {
  it.each([
    ["1.234,56", "pt", 1234.56],
    ["1.234,56", "es", 1234.56],
    ["1.234,56", "en", 1234.56],
    ["1,234.56", "en", 1234.56],
    ["1,234.56", "pt", 1234.56],
    ["1 234,56", "pt", 1234.56],
    // Intl groups French thousands with a narrow no-break space.
    ["1\u202f234,56 €", "fr", 1234.56],
    ["12.50", "fr", 12.5],
    ["1.234,56\u00a0€", "de", 1234.56],
    ["1.000", "de", 1000],
    ["12,50", "de", 12.5],
    ["1.000", "pt", 1000],
    ["1.000", "es", 1000],
    ["1.000", "en", 1],
    ["1,000", "en", 1000],
    ["1,000", "pt", 1],
    ["0,5", "en", 0.5],
    ["12,50", "pt", 12.5],
    ["-12,30", "es", -12.3],
    ["(12,30)", "pt", -12.3],
    ["€ 1.234,56", "pt", 1234.56],
  ])("%s in %s is %s", (input, locale, expected) => {
    expect(parseLocaleNumber(input, locale)).toBe(expected);
  });

  it.each(["", "abc", "1.2.3", "12,", "1,234,56"])(
    "rejects %j instead of guessing",
    (input) => {
      expect(parseLocaleNumber(input, "pt")).toBeNull();
    },
  );
});

describe("formatLocaleNumberInput", () => {
  it("preserves all digits of a small number when reopening a field", () => {
    expect(formatLocaleNumberInput(0.000000123456789012345, "pt")).toBe(
      "0,000000123456789012345",
    );
  });

  it("writes a stored number back with the locale's decimal separator", () => {
    expect(formatLocaleNumberInput(1.234, "pt")).toBe("1,234");
    expect(formatLocaleNumberInput(1.234, "es")).toBe("1,234");
    expect(formatLocaleNumberInput(1.234, "en")).toBe("1.234");
    expect(formatLocaleNumberInput(-1234.5, "pt")).toBe("-1234,5");
    expect(formatLocaleNumberInput(1000, "pt")).toBe("1000");
  });

  it("round-trips through parseLocaleNumber in every locale", () => {
    for (const locale of ["en", "pt", "es", "it", "fr", "de"]) {
      for (const value of [1.234, 1234.567, 0.5, -12.3, 1000, 0.00012345]) {
        expect(
          parseLocaleNumber(formatLocaleNumberInput(value, locale), locale),
        ).toBe(value);
      }
    }
  });

  it("leaves text and blanks as they are", () => {
    expect(formatLocaleNumberInput("1.234,5", "pt")).toBe("1.234,5");
    expect(formatLocaleNumberInput(undefined, "pt")).toBe("");
    expect(formatLocaleNumberInput(null, "pt")).toBe("");
  });
});

describe("formatWireDecimalInput", () => {
  it("writes an API decimal string with the locale's decimal separator", () => {
    expect(formatWireDecimalInput("1.234", "pt")).toBe("1,234");
    expect(formatWireDecimalInput("1.234", "en")).toBe("1.234");
    expect(formatWireDecimalInput("-0.00012345", "es")).toBe("-0,00012345");
    expect(formatWireDecimalInput("12345678901234567890.5", "pt")).toBe(
      "12345678901234567890,5",
    );
    expect(formatWireDecimalInput(2.5, "pt")).toBe("2,5");
    expect(formatWireDecimalInput(null, "pt")).toBe("");
  });

  it("is read back as the same figure", () => {
    for (const locale of ["en", "pt", "es", "it", "fr", "de"]) {
      expect(parseLocaleNumber(formatWireDecimalInput("1.234", locale), locale)).toBe(1.234);
      expect(parseLocaleNumber(formatWireDecimalInput("1000", locale), locale)).toBe(1000);
    }
  });
});

describe("zLocaleNumber", () => {
  const schema = zLocaleNumber("pt", INVALID);

  it("parses the user's locale", () => {
    expect(schema.parse("1.234,56")).toBe(1234.56);
    expect(schema.parse("1.000")).toBe(1000);
    expect(zLocaleNumber("en", INVALID).parse("1.000")).toBe(1);
    expect(schema.parse(42.5)).toBe(42.5);
  });

  it("reports unreadable or blank input instead of saving another number", () => {
    for (const input of ["abc", "1.2.3", "", "   "]) {
      const result = schema.safeParse(input);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe(INVALID);
    }
    expect(schema.safeParse(Number.NaN).success).toBe(false);
  });

  it("reports a field nobody touched with the message, not Zod's own text", () => {
    for (const input of [undefined, null, Number.NaN]) {
      expect(schema.safeParse(input).error?.issues[0]?.message).toBe(INVALID);
    }
  });
});

describe("zOptionalLocaleNumber", () => {
  const schema = zOptionalLocaleNumber("es", INVALID);

  it("treats a blank field as no value", () => {
    expect(schema.parse("")).toBeUndefined();
    expect(schema.parse("  ")).toBeUndefined();
    expect(schema.parse(undefined)).toBeUndefined();
  });

  it("parses or rejects anything else", () => {
    expect(schema.parse("1.234,56")).toBe(1234.56);
    expect(schema.parse(3)).toBe(3);
    const result = schema.safeParse("12,,5");
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(INVALID);
  });
});

describe("parseAmountInput", () => {
  it("reads a plain number exactly as before", () => {
    expect(parseAmountInput("1.234,56", "pt", "EUR")).toBe(1234.56);
    expect(parseAmountInput("1.000", "pt", "EUR")).toBe(1000);
    expect(parseAmountInput("1.000", "en", "EUR")).toBe(1);
    expect(parseAmountInput("-12,50", "es", "EUR")).toBe(-12.5);
    expect(parseAmountInput("42", "en", "EUR")).toBe(42);
  });

  it("evaluates an expression in the reader's locale", () => {
    expect(parseAmountInput("12.40+3.15", "en", "EUR")).toBe(15.55);
    expect(parseAmountInput("12,40+3,15", "pt", "EUR")).toBe(15.55);
    expect(parseAmountInput("12,40+3,15", "es", "EUR")).toBe(15.55);
    expect(parseAmountInput("2+3*4", "en", "EUR")).toBe(14);
  });

  it("rejects what is neither a number nor a usable expression", () => {
    for (const input of ["", "abc", "1.2.3", "2+", "(2+3", "1/0"]) {
      expect(parseAmountInput(input, "en", "EUR")).toBeNull();
    }
  });
});

describe("a typed sum in the decimals of its currency", () => {
  it.each([
    ["EUR", 33.33],
    ["JPY", 33],
    ["KWD", 33.333],
    [null, 33.33],
    [undefined, 33.33],
  ])("shows and saves the same amount in %s", (currency, expected) => {
    expect(amountExpressionResult("100/3", "en", currency)).toBe(expected);
    expect(parseAmountInput("100/3", "en", currency)).toBe(expected);
    const schema = zLocaleNumber("en", INVALID, { expressions: { currency } });
    expect(schema.parse("100/3")).toBe(expected);
  });

  it("rounds the result only, never a step", () => {
    expect(parseAmountInput("10/3*3", "en", "JPY")).toBe(10);
  });

  it("keeps a plain number as typed, whatever the currency", () => {
    expect(parseAmountInput("12.345", "en", "JPY")).toBe(12.345);
    expect(amountExpressionResult("12.345", "en", "JPY")).toBeNull();
  });
});

describe("amountExpressionResult", () => {
  it("has no hint for a plain number", () => {
    expect(amountExpressionResult("12.50", "en", "EUR")).toBeNull();
    expect(amountExpressionResult("-12,50", "pt", "EUR")).toBeNull();
    expect(amountExpressionResult("", "en", "EUR")).toBeNull();
  });

  it("returns the result while the text is an expression", () => {
    expect(amountExpressionResult("12.40+3.15", "en", "EUR")).toBe(15.55);
    expect(amountExpressionResult("12,40+3,15", "pt", "EUR")).toBe(15.55);
    expect(amountExpressionResult("12,40+", "pt", "EUR")).toBeNull();
  });
});

describe("zLocaleNumber with expressions", () => {
  const schema = zLocaleNumber("pt", INVALID, {
    expressions: { currency: "EUR" },
  });

  it("accepts an expression and keeps plain numbers unchanged", () => {
    expect(schema.parse("12,40+3,15")).toBe(15.55);
    expect(schema.parse("1.000")).toBe(1000);
    expect(schema.parse("1.234,56")).toBe(1234.56);
  });

  it("still rejects what cannot be read", () => {
    for (const input of ["abc", "2+", "(2+3", "1/0"]) {
      const result = schema.safeParse(input);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe(INVALID);
    }
  });

  it("is opt-in: without the option an expression is still invalid", () => {
    expect(zLocaleNumber("pt", INVALID).safeParse("12,40+3,15").success).toBe(
      false,
    );
  });
});
