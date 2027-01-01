import {
  isPortfolioTaxYear,
  type PortfolioTaxReviewFile,
} from "@wondermoney/shared/portfolio-tax-review";

import type { RealizedGainsResponse } from "@/lib/api/portfolio/useRealizedGains";

/** Use the same scoped/year-filtered rows as the existing report and CSV, including warnings. */
export function portfolioTaxReviewFile(
  report: RealizedGainsResponse,
): PortfolioTaxReviewFile {
  if (!isPortfolioTaxYear(report.year)) {
    throw new Error("Select one income year the estimator covers");
  }
  return {
    format: "wondermoney-portfolio-tax-review",
    version: 1,
    year: report.year,
    reportCurrency: report.currencyCode,
    sales: report.disposals.map((sale) => {
      if (sale.costBasis === null) throw new Error("A sale has an unknown cost basis");
      return {
        transactionKey: sale.transactionKey,
        portfolioKey: sale.portfolioKey,
        portfolioName: sale.portfolioName,
        symbol: sale.symbol,
        date: sale.date,
        holdingPeriodStart: sale.holdingPeriodStart,
        quantity: sale.quantity,
        costBasis: sale.costBasis,
        proceeds: sale.proceeds,
        currencyCode: sale.currencyCode,
        feeConversionIncomplete: sale.feeConversionIncomplete ?? false,
      };
    }),
  };
}

export function portfolioTaxEstimatorUrl(locale: string) {
  const slugs: Record<string, string> = {
    en: "portugal-shares-etf-capital-gains-calculator",
    pt: "simulador-imposto-mais-valias-acoes-etfs",
    es: "calculadora-plusvalias-acciones-etf-portugal",
    it: "calcolatore-plusvalenze-azioni-etf-portogallo",
    fr: "calculateur-plus-values-actions-etf-portugal",
    de: "aktien-etf-veraeusserungsgewinn-rechner-portugal",
  };
  const lang = locale in slugs ? locale : "en";
  return `https://wonder.money/${lang}/tools/${slugs[lang]}#portfolio-review`;
}
