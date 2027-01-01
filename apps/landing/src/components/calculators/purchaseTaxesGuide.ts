/**
 * The IMT, stamp duty and cash-at-closing guide's content for one locale
 * (PurchaseTaxesGuide.astro): the worked example's values and figures, the method's formulas with
 * the notes they link to, the IMT table and the assumptions. Every figure comes from
 * `computeHomePurchaseCash` on the example the calculator starts from, and the table, the rates
 * and the closing costs from the same module.
 */
import { Banknote, Building2, FileCheck2, Landmark, Receipt, Stamp } from "lucide-react";
import {
  HOME_PURCHASE_COSTS,
  HOME_PURCHASE_EXAMPLE,
  PURCHASE_TAXES_TABLES,
  STAMP_LOAN_BP,
  STAMP_PURCHASE_BP,
  YOUNG_LIMITS,
  computeHomePurchaseCash,
  imtBands,
  ownPermanentExemptionLimit,
} from "@/lib/calculators/purchaseTaxes";
import { formatMoney, formatPercent } from "@/lib/numberFormat";
import type { Lang } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import { call, number, operator, variable, type GuideFigure, type GuideFormulaLine, type GuideTerm } from "./guideBlocks";

/** Stable ids of the notes the formulas link to: the same in every locale. */
export const PURCHASE_TAXES_GUIDE_IDS = {
  base: "purchase-taxes-note-base",
  imt: "purchase-taxes-note-imt",
  stamp: "purchase-taxes-note-stamp",
  rounding: "purchase-taxes-note-rounding",
  commissions: "purchase-taxes-note-commissions",
  registration: "purchase-taxes-note-registration",
  total: "purchase-taxes-note-total",
  scope: "purchase-taxes-note-scope",
  young: "purchase-taxes-note-young",
  loan: "purchase-taxes-note-loan",
  charges: "purchase-taxes-note-charges",
  unsupported: "purchase-taxes-note-unsupported",
  islands: "purchase-taxes-note-islands",
  table: "purchase-taxes-table",
} as const;

export function buildPurchaseTaxesGuide(locale: Lang) {
  const t = getTranslations(locale);
  const tool = (key: string) => t(`tools.purchaseTaxes.${key}`);
  const guide = (key: string, values?: Record<string, string>) => t(`tools.purchaseTaxes.guide.${key}`, values);
  const ids = PURCHASE_TAXES_GUIDE_IDS;

  const example = computeHomePurchaseCash(HOME_PURCHASE_EXAMPLE);
  if (!example.ok) throw new Error("Invalid purchase taxes worked example");
  const result = example.result;
  const { price, downPayment, year } = HOME_PURCHASE_EXAMPLE;
  const {
    imt, stampPurchase, stampLoan, registration, mortgageRegistration, dossier, appraisalFee,
    otherCharges, stampOnCommissions, totalFinanced, beyondFinanced, totalCash, beyondCash,
  } = result;
  const money = (value: number, decimals = 0) => formatMoney(locale, value, { decimals });
  const young = YOUNG_LIMITS("mainland", year);
  const commissions = dossier + appraisalFee + otherCharges;
  const taxes = imt + stampPurchase + stampLoan;
  const values = {
    price: money(price),
    downPayment: money(downPayment),
    loan: money(result.loan),
    imt: money(imt, 2),
    stampPurchase: money(stampPurchase, 2),
    stampLoan: money(stampLoan, 2),
    taxes: money(taxes, 2),
    registration: money(registration, 2),
    mortgageRegistration: money(mortgageRegistration, 2),
    commissions: money(commissions, 2),
    stampOnCommissions: money(stampOnCommissions, 2),
    totalFinanced: money(totalFinanced, 2),
    beyondFinanced: money(beyondFinanced, 2),
    totalCash: money(totalCash, 2),
    beyondCash: money(beyondCash, 2),
    year: String(year),
    date: PURCHASE_TAXES_TABLES[year].reviewedOn,
    chargesDate: HOME_PURCHASE_COSTS.reviewedOn,
    cgdDate: HOME_PURCHASE_COSTS.inForce.cgd,
    millenniumDate: HOME_PURCHASE_COSTS.inForce.millenniumBcp,
    exempt: money(ownPermanentExemptionLimit("mainland", year)),
    youngFull: money(young.full),
    youngPartial: money(young.partial),
    // The published emoluments and charge defaults, as the prose quotes them.
    registrationDefault: money(HOME_PURCHASE_COSTS.registration.purchase),
    mortgageRegistrationDefault: money(HOME_PURCHASE_COSTS.registration.mortgage),
    registrationBothDefault: money(
      HOME_PURCHASE_COSTS.registration.purchase + HOME_PURCHASE_COSTS.registration.mortgage,
    ),
    dossierDefault: money(HOME_PURCHASE_COSTS.bankCharges.dossier),
    appraisalDefault: money(HOME_PURCHASE_COSTS.bankCharges.appraisal),
    otherChargesDefault: money(HOME_PURCHASE_COSTS.bankCharges.other),
    millenniumAppraisalDefault: money(HOME_PURCHASE_COSTS.millenniumAppraisal),
  };

  const rate = (bp: number) => formatPercent(locale, bp / 100, { decimals: bp % 100 ? 1 : 0 });
  const rows = imtBands("ownPermanent", "mainland", year).map((band) => ({
    limit: Number.isFinite(band.upTo) ? money(band.upTo) : guide("tableAbove"),
    rate: rate(band.rateBp),
    deduct: band.deductCents ? money(band.deductCents / 100, 2) : "-",
  }));

  // Each part of the deed-day bill, its share of the bill, and the bill.
  const share = (value: number) => Math.round((value / totalFinanced) * 1000) / 10;
  const expenses: GuideFigure[] = [
    { label: tool("result.downPayment"), value: money(downPayment, 2), amount: downPayment, icon: Banknote },
    { label: tool("result.imt"), value: values.imt, amount: imt, icon: Landmark },
    { label: tool("result.stampPurchase"), value: values.stampPurchase, amount: stampPurchase, icon: Stamp },
    { label: tool("result.stampLoan"), value: values.stampLoan, amount: stampLoan, icon: Stamp },
    { label: tool("result.registration"), value: values.registration, amount: registration, icon: FileCheck2 },
    { label: tool("result.mortgageRegistration"), value: values.mortgageRegistration, amount: mortgageRegistration, icon: FileCheck2 },
    { label: guide("labels.bankCharges"), value: values.commissions, amount: commissions, icon: Building2 },
    { label: tool("result.stampOnCommissions"), value: values.stampOnCommissions, amount: stampOnCommissions, icon: Stamp },
  ].map(({ amount, ...figure }) => ({ ...figure, share: share(amount), shareLabel: formatPercent(locale, share(amount)) }));
  expenses.push({ label: tool("result.total"), value: values.totalFinanced, icon: Receipt });

  const base = () => variable(tool("result.reference"), ids.base);
  const formulas: GuideFormulaLine[] = [
    {
      result: base(),
      expression: [call("max", [variable(tool("fields.price"), ids.base)], [variable(guide("labels.vpt"), ids.base)])],
    },
    {
      result: variable(tool("result.imt"), ids.imt),
      expression: [
        base(),
        operator("×"),
        variable(guide("tableRate"), ids.table),
        operator("−"),
        variable(guide("tableDeduct"), ids.table),
      ],
    },
    {
      result: variable(guide("labels.stampPurchase"), ids.stamp),
      expression: [base(), operator("×"), number(rate(STAMP_PURCHASE_BP))],
    },
    {
      result: variable(guide("labels.stampLoan"), ids.loan),
      expression: [variable(tool("fields.loan"), ids.loan), operator("×"), number(rate(STAMP_LOAN_BP))],
    },
    {
      result: variable(guide("labels.registrationTotal"), ids.registration),
      expression: [
        variable(tool("result.registration"), ids.registration),
        operator("+"),
        variable(tool("result.mortgageRegistration"), ids.registration),
      ],
    },
    {
      result: variable(guide("labels.commissions"), ids.commissions),
      expression: [
        variable(tool("result.dossier"), ids.commissions),
        operator("+"),
        variable(tool("result.appraisalFee"), ids.commissions),
        operator("+"),
        variable(tool("result.otherCharges"), ids.commissions),
      ],
    },
    {
      result: variable(guide("labels.stampOnCommissions"), ids.stamp),
      expression: [variable(guide("labels.commissions"), ids.commissions), operator("×"), number(rate(HOME_PURCHASE_COSTS.stampOnCommissionsBp))],
    },
    {
      result: variable(tool("result.total"), ids.total),
      expression: [
        variable(tool("result.downPayment"), ids.total),
        operator("+"),
        variable(tool("result.imt"), ids.imt),
        operator("+"),
        variable(guide("labels.stampPurchase"), ids.stamp),
        operator("+"),
        variable(guide("labels.stampLoan"), ids.loan),
        operator("+"),
        variable(guide("labels.registrationTotal"), ids.registration),
        operator("+"),
        variable(guide("labels.commissions"), ids.commissions),
        operator("+"),
        variable(guide("labels.stampOnCommissions"), ids.stamp),
      ],
    },
  ];

  const note = (key: keyof typeof ids, textKey: string): GuideTerm => ({
    term: guide(`terms.${key}`),
    body: guide(textKey, values),
    id: ids[key],
  });
  const notes: GuideTerm[] = [
    note("base", "methodBase"),
    note("imt", "methodImt"),
    note("stamp", "methodStamp"),
    note("registration", "methodRegistration"),
    note("commissions", "methodCommissions"),
    note("rounding", "methodRounding"),
    note("total", "methodTotal"),
  ];
  const assumptions: GuideTerm[] = [
    note("scope", "assumptionScope"),
    note("young", "assumptionYoung"),
    note("loan", "assumptionLoan"),
    note("charges", "assumptionCharges"),
    { term: guide("assumptionNotIncludedTerm"), body: guide("assumptionNotIncludedBody"), id: ids.charges + "-not-included" },
    note("islands", "assumptionIslands"),
    { term: guide("assumptionUnsupportedTerm"), body: guide("assumptionUnsupportedBody"), id: ids.unsupported },
  ];

  return { values, rows, expenses, formulas, notes, assumptions };
}
