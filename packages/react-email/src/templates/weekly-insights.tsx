import { Column, Hr, Row, Section, Text } from "react-email";

import { LifecycleEmailLayout } from "../../emails/components/LifecycleEmail";
import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { frenchDay, INTL_LOCALE, labelled, toDate } from "../format";
import type { TransactionalEmailLanguage, WeeklyBudgetSummary, WeeklyInsightsProps } from "../types";
import { getWeeklyInsightsPreheader } from "../weekly-insights-preheader";

export type { WeeklyBudgetSummary, WeeklyInsightsProps } from "../types";
export { getWeeklyInsightsPreheader } from "../weekly-insights-preheader";

/** Italian elides the preposition before a day said with a vowel: "dall'1", "all'8", "dall'11". */
const itElided = (day: string) => ["1", "8", "11"].includes(day);
const itFrom = (day: string) => (itElided(day) ? `dall'${day}` : `dal ${day}`);
const itTo = (day: string) => (itElided(day) ? `all'${day}` : `al ${day}`);

export const COPY = {
  en: {
    subject: "Your weekly money summary",
    heading: "Your weekly money summary",
    intro: (weekDateRange: string) => `Completed week of ${weekDateRange}. The key points to see where the recorded activity was concentrated.`,
    ariaSummary: (weekDateRange: string) => `Financial summary for the week of ${weekDateRange}`,
    totalSpending: "Total spending",
    topCategory: "Top category",
    budgets: "Budgets",
    budgetStatus: { over: "Some categories are over plan", near: "Some categories are close to the set amount", within: "Within the planned amounts" },
    budgetCount: { within: (n: number) => `${n} within plan`, near: (n: number) => `${n} close to set`, over: (n: number) => `${n} over plan` },
    ctaLabel: "View summary",
    footer: (brand: string) => `You're receiving this because weekly insights are on in ${brand}.`,
    unsubscribe: "Unsubscribe from weekly insights",
    bodyParagraph: "In the full summary you can review the transactions included and see the detail of the categories and budgets shown.",
    bodyParagraphTotalOnly: "In the full summary you can review the transactions included.",
    dataContext: "Based on the transactions currently available.",
    comparison: "Compared to the previous week",
    above: (percent: string) => `${percent} above`,
    below: (percent: string) => `${percent} below`,
    noChange: "no change",
    weekRange: {
      sameMonth: (startDay: string, endDay: string, endMonth: string, endYear: string) => `${startDay} to ${endDay} ${endMonth} ${endYear}`,
      sameYear: (startDay: string, startMonth: string, endDay: string, endMonth: string, endYear: string) => `${startDay} ${startMonth} to ${endDay} ${endMonth} ${endYear}`,
      otherYear: (startDay: string, startMonth: string, startYear: string, endDay: string, endMonth: string, endYear: string) => `${startDay} ${startMonth} ${startYear} to ${endDay} ${endMonth} ${endYear}`,
    },
  },
  pt: {
    subject: "O resumo da tua semana financeira",
    heading: "O resumo da tua semana financeira",
    intro: (weekDateRange: string) => `Semana completa de ${weekDateRange}. Os principais pontos para perceberes onde se concentrou a atividade registada.`,
    ariaSummary: (weekDateRange: string) => `Resumo financeiro da semana de ${weekDateRange}`,
    totalSpending: "Total de gastos",
    topCategory: "Categoria com maior valor",
    budgets: "Orçamentos",
    budgetStatus: { over: "Há categorias acima do valor planeado", near: "Há categorias perto do valor definido", within: "Dentro dos valores planeados" },
    budgetCount: { within: (n: number) => `${n} dentro do planeado`, near: (n: number) => `${n} perto do definido`, over: (n: number) => `${n} acima do planeado` },
    ctaLabel: "Ver resumo",
    footer: (brand: string) => `Recebeste este email porque o resumo semanal está ativo no ${brand}.`,
    unsubscribe: "Deixar de receber o resumo semanal",
    bodyParagraph: "No resumo completo podes rever as transações incluídas e consultar o detalhe das categorias e dos orçamentos apresentados.",
    bodyParagraphTotalOnly: "No resumo completo podes rever as transações incluídas.",
    dataContext: "Com base nas transações atualmente disponíveis.",
    comparison: "Comparação com a semana anterior",
    above: (percent: string) => `${percent} acima`,
    below: (percent: string) => `${percent} abaixo`,
    noChange: "sem alteração",
    weekRange: {
      sameMonth: (startDay: string, endDay: string, endMonth: string, endYear: string) => `${startDay} a ${endDay} de ${endMonth} de ${endYear}`,
      sameYear: (startDay: string, startMonth: string, endDay: string, endMonth: string, endYear: string) => `${startDay} de ${startMonth} a ${endDay} de ${endMonth} de ${endYear}`,
      otherYear: (startDay: string, startMonth: string, startYear: string, endDay: string, endMonth: string, endYear: string) => `${startDay} de ${startMonth} de ${startYear} a ${endDay} de ${endMonth} de ${endYear}`,
    },
  },
  es: {
    subject: "Tu resumen financiero semanal",
    heading: "Tu resumen financiero semanal",
    intro: (weekDateRange: string) => `Semana completa del ${weekDateRange}. Los puntos clave para ver dónde se concentró la actividad registrada.`,
    ariaSummary: (weekDateRange: string) => `Resumen financiero de la semana del ${weekDateRange}`,
    totalSpending: "Gasto total",
    topCategory: "Categoría principal",
    budgets: "Presupuestos",
    budgetStatus: { over: "Hay categorías por encima de lo planificado", near: "Hay categorías cerca del importe fijado", within: "Dentro de los importes planificados" },
    budgetCount: { within: (n: number) => `${n} dentro de lo planificado`, near: (n: number) => `${n} cerca del límite`, over: (n: number) => `${n} por encima de lo planificado` },
    ctaLabel: "Ver resumen",
    footer: (brand: string) => `Recibes este correo porque el resumen semanal está activado en ${brand}.`,
    unsubscribe: "Dejar de recibir el resumen semanal",
    bodyParagraph: "En el resumen completo puedes revisar las transacciones incluidas y ver el detalle de las categorías y los presupuestos que aparecen.",
    bodyParagraphTotalOnly: "En el resumen completo puedes revisar las transacciones incluidas.",
    dataContext: "Según las transacciones disponibles actualmente.",
    comparison: "Comparado con la semana anterior",
    above: (percent: string) => `${percent} por encima`,
    below: (percent: string) => `${percent} por debajo`,
    noChange: "sin cambios",
    // The intro supplies "del": "Semana completa del 6 al 12 de julio de 2026".
    weekRange: {
      sameMonth: (startDay: string, endDay: string, endMonth: string, endYear: string) => `${startDay} al ${endDay} de ${endMonth} de ${endYear}`,
      sameYear: (startDay: string, startMonth: string, endDay: string, endMonth: string, endYear: string) => `${startDay} de ${startMonth} al ${endDay} de ${endMonth} de ${endYear}`,
      otherYear: (startDay: string, startMonth: string, startYear: string, endDay: string, endMonth: string, endYear: string) => `${startDay} de ${startMonth} de ${startYear} al ${endDay} de ${endMonth} de ${endYear}`,
    },
  },
  it: {
    subject: "Il riepilogo finanziario della tua settimana",
    heading: "Il riepilogo finanziario della tua settimana",
    intro: (weekDateRange: string) => `Settimana conclusa: ${weekDateRange}. I punti principali per capire dove si è concentrata l'attività registrata.`,
    ariaSummary: (weekDateRange: string) => `Riepilogo finanziario della settimana ${weekDateRange}`,
    totalSpending: "Spese totali",
    topCategory: "Categoria principale",
    budgets: "Budget",
    budgetStatus: { over: "Alcune categorie sono oltre il previsto", near: "Alcune categorie sono vicine all'importo impostato", within: "Entro gli importi previsti" },
    budgetCount: { within: (n: number) => `${n} entro il previsto`, near: (n: number) => `${n} vicine al limite`, over: (n: number) => `${n} oltre il previsto` },
    ctaLabel: "Vedi il riepilogo",
    footer: (brand: string) => `Ricevi questa email perché il riepilogo settimanale è attivo su ${brand}.`,
    unsubscribe: "Annulla l'iscrizione al riepilogo settimanale",
    bodyParagraph: "Nel riepilogo completo puoi controllare le transazioni incluse e vedere il dettaglio delle categorie e dei budget mostrati.",
    bodyParagraphTotalOnly: "Nel riepilogo completo puoi controllare le transazioni incluse.",
    dataContext: "In base alle transazioni attualmente disponibili.",
    comparison: "Rispetto alla settimana precedente",
    above: (percent: string) => `${percent} sopra`,
    below: (percent: string) => `${percent} sotto`,
    noChange: "nessuna variazione",
    // "Settimana conclusa: dal 6 al 12 luglio 2026": the range carries its own prepositions.
    weekRange: {
      sameMonth: (startDay: string, endDay: string, endMonth: string, endYear: string) => `${itFrom(startDay)} ${itTo(endDay)} ${endMonth} ${endYear}`,
      sameYear: (startDay: string, startMonth: string, endDay: string, endMonth: string, endYear: string) => `${itFrom(startDay)} ${startMonth} ${itTo(endDay)} ${endMonth} ${endYear}`,
      otherYear: (startDay: string, startMonth: string, startYear: string, endDay: string, endMonth: string, endYear: string) => `${itFrom(startDay)} ${startMonth} ${startYear} ${itTo(endDay)} ${endMonth} ${endYear}`,
    },
  },
  fr: {
    subject: "Le résumé de votre semaine",
    heading: "Le résumé de votre semaine",
    intro: (weekDateRange: string) => `Voici où est parti votre argent, ${weekDateRange}.`,
    ariaSummary: (weekDateRange: string) => `Résumé financier de la semaine ${weekDateRange}`,
    totalSpending: "Total des dépenses",
    topCategory: "Principal poste de dépenses",
    budgets: "Budgets",
    budgetStatus: { over: "Des catégories dépassent le montant prévu", near: "Des catégories approchent du montant fixé", within: "Montants prévus respectés" },
    budgetCount: { within: (n: number) => `${n} dans le budget`, near: (n: number) => `${n} près de la limite`, over: (n: number) => `${n} en dépassement` },
    ctaLabel: "Voir le résumé",
    footer: (brand: string) => `Vous recevez cet e-mail car le résumé de la semaine est activé dans ${brand}.`,
    unsubscribe: "Se désabonner du résumé de la semaine",
    bodyParagraph: "Dans le résumé complet, vous pouvez vérifier les transactions prises en compte et voir le détail des catégories et des budgets affichés.",
    bodyParagraphTotalOnly: "Dans le résumé complet, vous pouvez vérifier les transactions prises en compte.",
    dataContext: "D’après les transactions disponibles à ce jour.",
    comparison: "Par rapport à la semaine précédente",
    above: (percent: string) => `${percent} de plus`,
    below: (percent: string) => `${percent} de moins`,
    noChange: "aucun changement",
    weekRange: {
      sameMonth: (startDay: string, endDay: string, endMonth: string, endYear: string) => `du ${frenchDay(startDay)} au ${endDay} ${endMonth} ${endYear}`,
      sameYear: (startDay: string, startMonth: string, endDay: string, endMonth: string, endYear: string) => `du ${frenchDay(startDay)} ${startMonth} au ${frenchDay(endDay)} ${endMonth} ${endYear}`,
      otherYear: (startDay: string, startMonth: string, startYear: string, endDay: string, endMonth: string, endYear: string) => `du ${frenchDay(startDay)} ${startMonth} ${startYear} au ${frenchDay(endDay)} ${endMonth} ${endYear}`,
    },
  },
  de: {
    subject: "Ihr Wochenrückblick",
    heading: "Ihr Wochenrückblick",
    intro: (weekDateRange: string) => `Das Wichtigste zu Ihren Ausgaben in der Woche ${weekDateRange}.`,
    ariaSummary: (weekDateRange: string) => `Finanzübersicht für die Woche ${weekDateRange}`,
    totalSpending: "Ausgaben insgesamt",
    topCategory: "Größte Kategorie",
    budgets: "Budgets",
    budgetStatus: { over: "Einige Kategorien liegen über dem Budget", near: "Einige Kategorien haben ihr Budget fast ausgeschöpft", within: "Innerhalb der geplanten Beträge" },
    budgetCount: { within: (n: number) => `${n} im Budget`, near: (n: number) => `${n} fast ausgeschöpft`, over: (n: number) => `${n} überschritten` },
    ctaLabel: "Übersicht ansehen",
    footer: (brand: string) => `Sie erhalten diese E-Mail, weil der Wochenrückblick in ${brand} eingeschaltet ist.`,
    unsubscribe: "Wochenrückblick abbestellen",
    bodyParagraph: "In der vollständigen Übersicht können Sie die enthaltenen Transaktionen prüfen und Details zu den gezeigten Kategorien und Budgets sehen.",
    bodyParagraphTotalOnly: "In der vollständigen Übersicht können Sie die enthaltenen Transaktionen prüfen.",
    dataContext: "Auf Grundlage der derzeit verfügbaren Transaktionen.",
    comparison: "Im Vergleich zur Vorwoche",
    above: (percent: string) => `${percent} mehr`,
    below: (percent: string) => `${percent} weniger`,
    noChange: "unverändert",
    weekRange: {
      sameMonth: (startDay: string, endDay: string, endMonth: string, endYear: string) => `vom ${startDay}. bis ${endDay}. ${endMonth} ${endYear}`,
      sameYear: (startDay: string, startMonth: string, endDay: string, endMonth: string, endYear: string) => `vom ${startDay}. ${startMonth} bis ${endDay}. ${endMonth} ${endYear}`,
      otherYear: (startDay: string, startMonth: string, startYear: string, endDay: string, endMonth: string, endYear: string) => `vom ${startDay}. ${startMonth} ${startYear} bis ${endDay}. ${endMonth} ${endYear}`,
    },
  },
} as const satisfies Record<TransactionalEmailLanguage, unknown>;

export function getWeeklyInsightsSubject(language: TransactionalEmailLanguage = "pt") {
  return COPY[language].subject;
}

export const subject = getWeeklyInsightsSubject();

interface InsightRowProps {
  label: string;
  value: string;
  detail?: string;
  valueMono?: boolean;
}

function InsightRow({ label, value, detail, valueMono = true }: InsightRowProps) {
  return (
    <Row>
      <Column style={{ verticalAlign: "top" }}>
        <Text className="m-0 font-sans text-[12px] leading-[18px] text-[#6b7280]">{label}</Text>
        {detail ? (
          <Text className="m-0 mt-[4px] font-sans text-[11px] leading-[17px] text-[#4b5563]">{detail}</Text>
        ) : null}
      </Column>
      <Column align="right" style={{ verticalAlign: "top", width: "170px" }}>
        <Text className={`m-0 ${valueMono ? "font-mono" : "font-sans"} text-[16px] font-semibold leading-[22px] text-[#111111]`}>{value}</Text>
      </Column>
    </Row>
  );
}

function getBudgetStatusCopy(summary: WeeklyBudgetSummary, language: TransactionalEmailLanguage) {
  const t = COPY[language].budgetStatus;
  if (summary.status === "over") return t.over;
  if (summary.status === "near") return t.near;
  return t.within;
}

function getBudgetCountDetail(summary: WeeklyBudgetSummary, language: TransactionalEmailLanguage) {
  const t = COPY[language].budgetCount;
  const parts: string[] = [];
  if (summary.withinPlanCount !== undefined) parts.push(t.within(summary.withinPlanCount));
  if (summary.nearCount !== undefined) parts.push(t.near(summary.nearCount));
  if (summary.overCount !== undefined) parts.push(t.over(summary.overCount));
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/** The week's first and last day in the reader's language, read in `week.timeZone`; `week.end` is exclusive. */
export function formatWeekRange(week: WeeklyInsightsProps["week"], language: TransactionalEmailLanguage): string {
  const locale = INTL_LOCALE[language];
  const start = toDate(week.start, "week.start");
  const lastDay = new Date(toDate(week.end, "week.end").getTime() - 1);
  const options = { day: { day: "numeric" }, month: { month: "long" }, year: { year: "numeric" } } as const satisfies Record<string, Intl.DateTimeFormatOptions>;
  const part = (date: Date, option: keyof typeof options) => new Intl.DateTimeFormat(locale, { ...options[option], timeZone: week.timeZone }).format(date);
  const range = COPY[language].weekRange;
  const [startDay, startMonth, startYear] = [part(start, "day"), part(start, "month"), part(start, "year")];
  const [endDay, endMonth, endYear] = [part(lastDay, "day"), part(lastDay, "month"), part(lastDay, "year")];
  if (startMonth === endMonth && startYear === endYear) return range.sameMonth(startDay, endDay, endMonth, endYear);
  if (startYear === endYear) return range.sameYear(startDay, startMonth, endDay, endMonth, endYear);
  return range.otherYear(startDay, startMonth, startYear, endDay, endMonth, endYear);
}

/** "Compared to the previous week: 12.5% below", or nothing without a previous week. */
function comparisonDetailFor(changePercent: number | undefined, language: TransactionalEmailLanguage): string | undefined {
  if (changePercent === undefined || !Number.isFinite(changePercent)) return undefined;
  const t = COPY[language];
  const percent = new Intl.NumberFormat(INTL_LOCALE[language], { maximumFractionDigits: 2, minimumFractionDigits: 0, style: "percent" }).format(Math.abs(changePercent) / 100);
  const value = changePercent === 0 ? t.noChange : changePercent > 0 ? t.above(percent) : t.below(percent);
  return labelled(language, t.comparison, value);
}

export default function WeeklyInsights({
  language = "pt",
  appLocale = language,
  firstName,
  week,
  formattedTotalSpending,
  previousWeekChangePercent,
  topCategoryDisplay,
  formattedTopCategoryAmount,
  budgetSummary,
  ctaUrl,
  settingsUrl,
  privacyUrl,
  unsubscribeUrl,
  brandName,
}: WeeklyInsightsProps) {
  const t = COPY[language];
  const brand = resolveBrandName(brandName);
  const preheader = getWeeklyInsightsPreheader(budgetSummary, language, Boolean(topCategoryDisplay));
  const weekDateRange = formatWeekRange(week, language);
  const comparisonDetail = comparisonDetailFor(previousWeekChangePercent, language);
  const trackedCtaUrl = campaignUrl(ctaUrl, "weekly_insights", `/${appLocale}`);
  return (
    <LifecycleEmailLayout
      language={language}
      preview={preheader}
      firstName={firstName}
      heading={t.heading}
      intro={t.intro(weekDateRange)}
      visual={
        <Section aria-label={t.ariaSummary(weekDateRange)}>
          <InsightRow
            label={t.totalSpending}
            value={formattedTotalSpending}
            detail={comparisonDetail}
          />
          {topCategoryDisplay && formattedTopCategoryAmount ? (
            <>
              <Hr className="my-[16px] border-[#e5e7eb]" />
              <InsightRow
                label={t.topCategory}
                value={formattedTopCategoryAmount}
                detail={topCategoryDisplay}
              />
            </>
          ) : null}
          {budgetSummary ? (
            <>
              <Hr className="my-[16px] border-[#e5e7eb]" />
              <InsightRow
                label={t.budgets}
                value={getBudgetStatusCopy(budgetSummary, language)}
                detail={getBudgetCountDetail(budgetSummary, language)}
                valueMono={false}
              />
            </>
          ) : null}
        </Section>
      }
      ctaLabel={t.ctaLabel}
      ctaUrl={trackedCtaUrl}
      footer={{ kind: "notification", privacyUrl, reason: t.footer(brand), settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl }}
      brandName={brand}
    >
      <p className="m-0">{t.dataContext}</p>
      <p className="m-0 mt-[12px]">{topCategoryDisplay || budgetSummary ? t.bodyParagraph : t.bodyParagraphTotalOnly}</p>
    </LifecycleEmailLayout>
  );
}
