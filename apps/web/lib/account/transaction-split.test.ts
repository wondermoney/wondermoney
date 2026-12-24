import assert from "node:assert/strict";

import { describe, test } from "vitest";

import {
  amountToUnits,
  decimalToUnits,
  fillRemainder,
  formatUnitsForInput,
  parseSplitLineAmount,
  rescaleSplitRequest,
  type SplitDraftLine,
  splitEvenly,
  summarizeSplit,
  toSplitRequest,
  unitsToDecimal,
} from "./transaction-split";

const line = (
  amount: string,
  categoryKey: string | null = "1",
  notes = "",
): SplitDraftLine => ({ id: amount, amount, categoryKey, notes });

const units = (decimal: string) => decimalToUnits(decimal)!;

describe("units", () => {
  test("round-trip four decimals without float error", () => {
    assert.equal(units("-12.5"), -125000n);
    assert.equal(unitsToDecimal(-125000n), "-12.5");
    assert.equal(unitsToDecimal(units("0.0001")), "0.0001");
    assert.equal(decimalToUnits("1.00001"), null);
    assert.equal(amountToUnits(0.1 + 0.2), 3000n);
    assert.equal(amountToUnits(-100), -1000000n);
  });

  test("an input value is the magnitude in the reader's format", () => {
    assert.equal(formatUnitsForInput(units("-1234.5"), "pt-PT"), "1234,5");
    assert.equal(formatUnitsForInput(units("-1234.5"), "en"), "1234.5");
  });
});

describe("parseSplitLineAmount", () => {
  const total = units("-100");

  test("takes the transaction's sign from a typed magnitude", () => {
    assert.deepEqual(parseSplitLineAmount("60", total, "en", "EUR"), {
      units: units("-60"),
      error: null,
    });
    assert.deepEqual(parseSplitLineAmount("40", units("100"), "en", "EUR"), {
      units: units("40"),
      error: null,
    });
  });

  test("reads the number in the reader's locale", () => {
    assert.equal(
      parseSplitLineAmount("1.234,56", units("-2000"), "pt-PT", "EUR").units,
      units("-1234.56"),
    );
    assert.equal(
      parseSplitLineAmount("12,5", total, "pt-PT", "EUR").units,
      units("-12.5"),
    );
    // "1.000" is a thousand to a pt reader and one to an en reader.
    assert.equal(
      parseSplitLineAmount("1.000", units("-5000"), "pt-PT", "EUR").units,
      units("-1000"),
    );
    assert.equal(
      parseSplitLineAmount("1.000", units("-5000"), "en", "EUR").units,
      units("-1"),
    );
  });

  test("works a percentage out to the cent", () => {
    assert.equal(parseSplitLineAmount("25%", total, "en", "EUR").units, units("-25"));
    assert.equal(
      parseSplitLineAmount("33,3 %", units("-10"), "pt-PT", "EUR").units,
      units("-3.33"),
    );
  });

  test("evaluates a typed expression, in the reader's locale", () => {
    assert.equal(
      parseSplitLineAmount("25+35", total, "en", "EUR").units,
      units("-60"),
    );
    assert.equal(
      parseSplitLineAmount("25,00+35,00", total, "pt-PT", "EUR").units,
      units("-60"),
    );
    assert.equal(parseSplitLineAmount("1/0", total, "en", "EUR").error, "invalid");
    assert.equal(parseSplitLineAmount("2+", total, "en", "EUR").error, "invalid");
  });

  test("blank is not an error yet; garbage, zero and five decimals are", () => {
    assert.deepEqual(parseSplitLineAmount("  ", total, "en", "EUR"), {
      units: null,
      error: null,
    });
    assert.equal(parseSplitLineAmount("abc", total, "en", "EUR").error, "invalid");
    assert.equal(parseSplitLineAmount("0", total, "en", "EUR").error, "zero");
    assert.equal(parseSplitLineAmount("0%", total, "en", "EUR").error, "zero");
    assert.equal(
      parseSplitLineAmount("1.00001", total, "en", "EUR").error,
      "too-precise",
    );
  });
});

test("a line typed as a sum takes the decimals of the currency, a plain one stays as typed", () => {
  const line = (text: string, currency: string) =>
    parseSplitLineAmount(text, units("100"), "en", currency).units;
  assert.equal(line("100/3", "EUR"), units("33.33"));
  assert.equal(line("100/3", "JPY"), units("33"));
  assert.equal(line("100/3", "KWD"), units("33.333"));
  assert.equal(line("300/3", "JPY"), units("100"));
  assert.equal(line("33.3", "JPY"), units("33.3"));
});

describe("summarizeSplit", () => {
  const total = units("-100");

  test("lines that add up exactly can be saved", () => {
    const summary = summarizeSplit(
      [line("33.33"), line("33.33"), line("33.34")],
      total,
      "en", "EUR");
    assert.equal(summary.remainingUnits, 0n);
    assert.equal(summary.problem, null);
  });

  test("reports what is left to assign, signed like the total", () => {
    const summary = summarizeSplit([line("60"), line("")], total, "en", "EUR");
    assert.equal(summary.remainingUnits, units("-40"));
    assert.equal(summary.problem, "line-errors");

    const short = summarizeSplit([line("60"), line("30")], total, "en", "EUR");
    assert.equal(short.remainingUnits, units("-10"));
    assert.equal(short.problem, "unassigned");
  });

  test("lines over the total are over-assigned", () => {
    const summary = summarizeSplit([line("100"), line("40")], total, "en", "EUR");
    assert.equal(summary.remainingUnits, units("40"));
    assert.equal(summary.problem, "over-assigned");
  });

  test("a split needs two lines", () => {
    assert.equal(
      summarizeSplit([line("100")], total, "en", "EUR").problem,
      "too-few-lines",
    );
  });

  test("an unreadable line blocks saving even when the rest add up", () => {
    const summary = summarizeSplit([line("100"), line("x")], total, "en", "EUR");
    assert.equal(summary.problem, "line-errors");
  });
});

describe("splitEvenly", () => {
  test("shares out whole cents, leftovers on the first lines", () => {
    assert.deepEqual(splitEvenly(units("-100"), 3, "EUR").map(unitsToDecimal), [
      "-33.34",
      "-33.33",
      "-33.33",
    ]);
    assert.deepEqual(splitEvenly(units("10"), 4, "EUR").map(unitsToDecimal), [
      "2.5",
      "2.5",
      "2.5",
      "2.5",
    ]);
  });

  test("always adds up exactly, including below a cent", () => {
    for (const [total, count] of [
      ["-100.0005", 3],
      ["0.07", 3],
      ["-1234.56", 7],
    ] as const) {
      const lines = splitEvenly(units(total), count, "EUR");
      assert.equal(lines.length, count);
      assert.equal(
        lines.reduce((sum, value) => sum + value, 0n),
        units(total),
      );
    }
  });
});

describe("fillRemainder", () => {
  const total = units("-100");

  test("adds what is left to the line", () => {
    assert.equal(fillRemainder(units("-60"), units("-40"), total), total);
    assert.equal(fillRemainder(null, units("-40"), total), units("-40"));
  });

  test("takes an over-assignment back off the line", () => {
    assert.equal(
      fillRemainder(units("-100"), units("40"), total),
      units("-60"),
    );
  });

  test("refuses to leave the line at zero or with the wrong sign", () => {
    assert.equal(fillRemainder(units("-40"), units("40"), total), null);
    assert.equal(fillRemainder(units("-10"), units("40"), total), null);
  });
});

test("toSplitRequest sends exact decimals, ids and trimmed notes", () => {
  const lines = [line("60", "7", " Food "), line("40", null)];
  const summary = summarizeSplit(lines, units("-100"), "en", "EUR");
  assert.deepEqual(toSplitRequest(lines, summary), [
    { amount: "-60", categoryId: 7, notes: "Food" },
    { amount: "-40", categoryId: null, notes: null },
  ]);
});

describe("a currency's own decimals", () => {
  test("a percentage of a yen amount is whole yen, so the shown figures add up", () => {
    const total = units("-1010");
    const summary = summarizeSplit([line("33%"), line("677")], total, "en", "JPY");

    assert.equal(summary.lines[0]!.units, units("-333"));
    assert.equal(summary.remainingUnits, 0n);
    assert.equal(summary.problem, null);
  });

  test("a percentage of a dinar amount keeps three decimals", () => {
    const summary = summarizeSplit([line("33%"), line("6.774")], units("10.11"), "en", "KWD");

    assert.equal(summary.lines[0]!.units, units("3.336"));
    assert.equal(summary.problem, null);
  });

  test("an even split shares whole yen, and dinars to the fils", () => {
    assert.deepEqual(splitEvenly(units("-1000"), 3, "JPY").map(unitsToDecimal), ["-334", "-333", "-333"]);
    assert.deepEqual(splitEvenly(units("10"), 3, "KWD").map(unitsToDecimal), ["3.334", "3.333", "3.333"]);
  });

  test("an amount typed or saved earlier is never rounded", () => {
    const summary = summarizeSplit([line("333.3"), line("676.7")], units("-1010"), "en", "JPY");

    assert.deepEqual(
      summary.lines.map((entry) => unitsToDecimal(entry.units!)),
      ["-333.3", "-676.7"],
    );
    assert.equal(summary.problem, null);
  });
});

describe("percentages that make 100", () => {
  const shares = (total: string, currency: string, ...percents: string[]) =>
    summarizeSplit(percents.map((percent) => line(percent)), units(total), "en", currency)
      .lines.map((entry) => (entry.units === null ? null : unitsToDecimal(entry.units)));

  // A fixed seed, so a failure repeats.
  let seed = 1752;
  const random = (below: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * below);
  };
  /** 2 to 6 percentages with two decimals that make exactly 100. */
  const percentages = () => {
    const count = 2 + random(5);
    const cuts = new Set<number>([0, 10000]);
    while (cuts.size < count + 1) cuts.add(1 + random(9999));
    const sorted = [...cuts].sort((a, b) => a - b);
    return sorted.slice(1).map((cut, index) => cut - sorted[index]!);
  };

  test.each([
    ["JPY", 0],
    ["EUR", 2],
    ["KWD", 3],
  ])("always add up to the total in %s, each within one smallest amount", (currency, decimals) => {
    const step = 10n ** BigInt(4 - decimals);
    for (let run = 0; run < 500; run += 1) {
      // Large enough that no line rounds to nothing.
      const total = -BigInt(100000 + random(900000)) * step;
      const hundredths = percentages();
      const summary = summarizeSplit(
        hundredths.map((value) => line(`${(value / 100).toFixed(2)}%`)),
        total,
        "en",
        currency,
      );
      assert.equal(summary.problem, null, `${total}: ${hundredths}`);
      summary.lines.forEach((entry, index) => {
        const off = entry.units! * 10000n - total * BigInt(hundredths[index]!);
        assert.ok(off < step * 10000n && off > -step * 10000n);
        assert.equal(entry.units! % step, 0n);
      });
    }
  });

  test("the leftover goes to the largest fraction, the first line on a tie", () => {
    assert.deepEqual(shares("-1001", "JPY", "50%", "50%"), ["-501", "-500"]);
    assert.deepEqual(shares("10.01", "EUR", "50%", "50%"), ["5.01", "5"]);
    assert.deepEqual(shares("10.001", "KWD", "50%", "50%"), ["5.001", "5"]);
    // 33.1, 33.2 and 33.7 of 100 yen.
    assert.deepEqual(shares("100", "JPY", "33.1%", "33.2%", "33.7%"), ["33", "33", "34"]);
  });

  test("a total finer than its currency is still shared whole", () => {
    assert.equal(
      summarizeSplit([line("50%"), line("50%")], units("1001.5"), "en", "JPY").problem,
      null,
    );
  });

  test("another sum, or a typed amount among them, rounds each percentage alone", () => {
    assert.deepEqual(shares("-1001", "JPY", "50%", "49%"), ["-501", "-490"]);
    assert.deepEqual(shares("-1001", "JPY", "50%", "50%", "1"), ["-501", "-501", "-1"]);
  });
});

test("a split keeps its proportions over another amount, to the last decimal", () => {
  const amounts = (lines: string[], total: number) =>
    rescaleSplitRequest(lines.map((amount) => ({ amount })), total).map((entry) => entry.amount);
  assert.deepEqual(amounts(["-50", "-30"], -72), ["-45", "-27"]);
  assert.deepEqual(amounts(["-1", "-1", "-1"], -1), ["-0.3333", "-0.3333", "-0.3334"]);
  assert.deepEqual(amounts(["10", "20"], 27), ["9", "18"]);
});
