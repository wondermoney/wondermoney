/**
 * The official sources a calculator's guide lists, as label and URL pairs, so the guide and the
 * printable summary (CalculatorPrintSummary.tsx) print the same list. The URLs are the
 * calculators' own source constants; nothing here is a second copy of them.
 */
import { IRS_ANNUAL_SOURCE_URLS } from "@/lib/calculators/irsAnnual";
import { IRS_JOVEM_SOURCES } from "@/lib/calculators/irsJovem";
import { WITHHOLDING_TABLES_URL, WITHHOLDING_TABLE_SETS } from "@/lib/calculators/payroll";
import { EBF_46 } from "@/lib/calculators/propertyTax";
import {
  HOME_PURCHASE_COSTS,
  PURCHASE_TAXES_SOURCES,
  PURCHASE_TAX_YEARS,
  type PurchaseTaxYear,
} from "@/lib/calculators/purchaseTaxes";
import { RENT_UPDATE_LIMITS_2026 } from "@/lib/calculators/rentUpdate";
import { SAVINGS_CERTIFICATES_RULES } from "@/lib/calculators/savingsCertificates";
import type { Lang } from "@/lib/i18nLocale";
import { formatPercent } from "@/lib/numberFormat";
import type { Translate } from "@/lib/translations";

export interface CalculatorSource {
  readonly label: string;
  readonly url: string;
}

/** The CIRS articles and the IAS order the annual IRS settlement reads, in the guide's order. */
const IRS_ANNUAL_SOURCE_KEYS = [
  ["sourceArt13", IRS_ANNUAL_SOURCE_URLS.art13],
  ["sourceArt14", IRS_ANNUAL_SOURCE_URLS.art14],
  ["sourceArt25", IRS_ANNUAL_SOURCE_URLS.art25],
  ["sourceArt68", IRS_ANNUAL_SOURCE_URLS.art68],
  ["sourceArt68a", IRS_ANNUAL_SOURCE_URLS.art68a],
  ["sourceArt69", IRS_ANNUAL_SOURCE_URLS.art69],
  ["sourceArt59", IRS_ANNUAL_SOURCE_URLS.art59],
  ["sourceArt70", IRS_ANNUAL_SOURCE_URLS.art70],
  ["sourceArt78", IRS_ANNUAL_SOURCE_URLS.art78],
  ["sourceArt78a", IRS_ANNUAL_SOURCE_URLS.art78a],
  ["sourceArt78b", IRS_ANNUAL_SOURCE_URLS.art78b],
  ["sourceArt78c", IRS_ANNUAL_SOURCE_URLS.art78c],
  ["sourceArt78d", IRS_ANNUAL_SOURCE_URLS.art78d],
  ["sourceArt78e", IRS_ANNUAL_SOURCE_URLS.art78e],
  ["sourceArt78f", IRS_ANNUAL_SOURCE_URLS.art78f],
  ["sourceArt83a", IRS_ANNUAL_SOURCE_URLS.art83a],
  ["sourceArt84", IRS_ANNUAL_SOURCE_URLS.art84],
  ["sourceIas", IRS_ANNUAL_SOURCE_URLS.ias],
] as const;

export function irsAnnualSources(t: Translate): CalculatorSource[] {
  return IRS_ANNUAL_SOURCE_KEYS.map(([key, url]) => ({ label: t(`tools.irsAnnual.guide.${key}`), url }));
}

/** IRS Jovem's own sources: the annual settlement's articles or the monthly withholding's. */
export function irsJovemSources(mode: "annual" | "payroll"): CalculatorSource[] {
  const own: CalculatorSource[] =
    mode === "annual"
      ? [
          { label: "CIRS · 12.º-B", url: IRS_JOVEM_SOURCES.eligibility },
          { label: "CIRS · 22.º", url: IRS_JOVEM_SOURCES.progression },
        ]
      : [
          { label: "CIRS · 99.º-F", url: IRS_JOVEM_SOURCES.withholding },
          { label: "CIRS · 99.º-C", url: IRS_JOVEM_SOURCES.allowances },
          { label: "AT · 20274/2025", url: IRS_JOVEM_SOURCES.payrollInstructions },
        ];
  return [...own, { label: "AT · IRS Jovem", url: IRS_JOVEM_SOURCES.leaflet }, { label: "IAS · 2026", url: IRS_JOVEM_SOURCES.ias }];
}

/** The tax code, each given year's table and the price lists the cash-at-closing calculator reads. */
export function purchaseTaxesSources(
  t: Translate,
  years: readonly PurchaseTaxYear[] = PURCHASE_TAX_YEARS,
): CalculatorSource[] {
  const k = (key: string) => t(`tools.purchaseTaxes.guide.${key}`);
  return [
    { label: k("sourceImt"), url: PURCHASE_TAXES_SOURCES.cimt },
    ...(years.includes(2027)
      ? [
          { label: k("sourceLaw2027"), url: PURCHASE_TAXES_SOURCES.law2027 },
          { label: k("sourceIslands"), url: PURCHASE_TAXES_SOURCES.islands },
        ]
      : []),
    ...(years.includes(2026) ? [{ label: k("sourceCircular"), url: PURCHASE_TAXES_SOURCES.circular2026 }] : []),
    { label: k("sourceStamp"), url: PURCHASE_TAXES_SOURCES.stampDuty },
    { label: k("sourceRegistration"), url: HOME_PURCHASE_COSTS.sources.registration },
    { label: k("sourceCgd"), url: HOME_PURCHASE_COSTS.sources.cgd },
    { label: k("sourceMillennium"), url: HOME_PURCHASE_COSTS.sources.millenniumBcp },
    { label: k("sourceLtv"), url: HOME_PURCHASE_COSTS.sources.ltv },
  ];
}

/** The coefficients page, the NRAU, the Civil Code and the withholding and compensation rules. */
export function rentUpdateSources(t: Translate): CalculatorSource[] {
  const k = (key: string) => t(`tools.rentUpdate.guide.${key}`);
  return [
    { label: k("sourceCoefficients"), url: RENT_UPDATE_LIMITS_2026.coefficientsSourceUrl },
    {
      label: k("sourceNrau"),
      url: "https://www.pgdlisboa.pt/leis/lei_mostra_articulado.php?nid=691&tabela=leis&ficha=1&pagina=1&so_miolo=",
    },
    { label: k("sourceCivilCode"), url: "https://www.pgdlisboa.pt/leis/lei_mostra_articulado.php?nid=775&tabela=leis" },
    { label: k("sourceWithholding"), url: RENT_UPDATE_LIMITS_2026.withholdingSourceUrl },
    { label: k("sourceModerate"), url: RENT_UPDATE_LIMITS_2026.moderateRateSourceUrl },
    { label: k("sourceModerateRevocation"), url: RENT_UPDATE_LIMITS_2026.moderateRevocationSourceUrl },
    { label: k("sourceDispensation"), url: RENT_UPDATE_LIMITS_2026.dispensationSourceUrl },
    { label: k("sourceCompensation"), url: RENT_UPDATE_LIMITS_2026.compensationSourceUrl },
  ];
}

/** The Código do IMI articles and the EBF exemption the IMI calculator reads. */
export function propertyTaxSources(t: Translate): CalculatorSource[] {
  const k = (key: string) => t(`tools.propertyTax.guide.${key}`);
  const cimi = (page: string) =>
    `https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cimi/Pages/${page}.aspx`;
  return [
    { label: k("sourceRates"), url: cimi("cimi112") },
    { label: k("sourcePayment"), url: cimi("cimi120") },
    { label: k("sourceMinimum"), url: cimi("cimi113") },
    { label: k("sourceExemption"), url: cimi("cimi11a") },
    { label: k("sourceEbf"), url: EBF_46.source },
  ];
}

/** The withholding tables order and pages, the meal allowance and Social Security. */
export function netSalarySources(t: Translate): CalculatorSource[] {
  const k = (key: string) => t(`tools.netSalary.guide.${key}`);
  return [
    { label: k("sourceDespacho"), url: WITHHOLDING_TABLE_SETS.mainland.sourceUrl },
    { label: k("sourceRegional"), url: WITHHOLDING_TABLES_URL },
    { label: k("sourceMeal"), url: "https://www.portaldasfinancas.gov.pt/" },
    { label: k("sourceSocialSecurity"), url: "https://www.seg-social.pt/" },
  ];
}

/** The month a monthly figure applies to (`2026-11`), in the page's language. */
export function formatSourceMonth(lang: Lang, month: string): string {
  return new Intl.DateTimeFormat(lang, { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01`),
  );
}

/** IGCP's Série F ficha técnica, and its notice for the month the default base rate comes from. */
export function savingsCertificatesSources(t: Translate, lang: Lang): CalculatorSource[] {
  const k = (key: string, values?: Record<string, string>) => t(`tools.savingsCertificates.guide.${key}`, values);
  const { referenceBaseRate, rulesSource } = SAVINGS_CERTIFICATES_RULES;
  return [
    { label: k("sourceSheet"), url: rulesSource },
    {
      label: k("sourceIgcp", {
        referenceMonth: formatSourceMonth(lang, referenceBaseRate.month),
        referenceRate: formatPercent(lang, referenceBaseRate.rate, { decimals: 2 }),
      }),
      url: referenceBaseRate.source,
    },
  ];
}
