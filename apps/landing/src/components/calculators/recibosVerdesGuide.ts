import { computeRecibosVerdes, RECIBOS_VERDES_2026, RECIBOS_VERDES_2027, RECIBOS_VERDES_EXAMPLE } from "@/lib/calculators/recibosVerdes";
import { formatMoney, toIntlLocale } from "@/lib/numberFormat";
import type { Lang } from "@/lib/routes";

export function monthLabel(locale: Lang, year: number, month: number) {
  return new Intl.DateTimeFormat(toIntlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
}
export function reportingLabel(locale: Lang, year: number, declarationMonth: number) {
  const reportYear = declarationMonth === 1 ? year - 1 : year;
  return `${monthLabel(locale, reportYear, declarationMonth === 1 ? 10 : declarationMonth - 3)} – ${monthLabel(locale, reportYear, declarationMonth === 1 ? 12 : declarationMonth - 1)}`;
}
export function recibosVerdesExampleValues(locale: Lang) {
  const calculation = computeRecibosVerdes(RECIBOS_VERDES_EXAMPLE);
  if (!calculation.ok) throw new Error("Invalid Recibos Verdes example");
  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
  return {
    receipts: money(RECIBOS_VERDES_EXAMPLE.services * 100), relevant: money(calculation.result.relevantCents),
    base: money(calculation.result.baseCents), monthly: money(calculation.result.monthlyCents), total: money(calculation.result.totalCents),
    ias: money(RECIBOS_VERDES_2027.iasCents), ias2026: money(RECIBOS_VERDES_2026.iasCents),
    cap: money(RECIBOS_VERDES_2027.iasCents * 12), cap2026: money(RECIBOS_VERDES_2026.iasCents * 12),
    iasFour: money(RECIBOS_VERDES_2027.iasCents * 4), iasFour2026: money(RECIBOS_VERDES_2026.iasCents * 4),
  };
}
