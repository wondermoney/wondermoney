import { numberToPlainDecimal } from "@wondermoney/shared/decimal";

/** Convert a magnitude to cents or basis points, rounding half up from
 * its decimal digits. Multiplying 10.075 by 100 first would yield 1007.4999… */
export function roundedHundredths(value: number): number {
  const [whole, fraction = ""] = numberToPlainDecimal(value).split(".");
  const units = Number(whole) * 100 + Number(fraction.slice(0, 2).padEnd(2, "0"));
  return (fraction[2] ?? "0") >= "5" ? units + 1 : units;
}
