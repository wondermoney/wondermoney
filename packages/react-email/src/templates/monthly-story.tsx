import { Column, Hr, Row, Section, Text } from "react-email";

import { emailStyles } from "../components/email-styles";
import { LifecycleEmailLayout } from "../../emails/components/LifecycleEmail";
import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { ComparisonBar, DeltaPillRow, MetricsPanel, StatusPanel } from "../components/LifecycleVisuals";
import { labelled } from "../format";
import type { MonthlyStoryDataSufficientProps, MonthlyStoryInsufficientDataProps, MonthlyStoryProps, TransactionalEmailLanguage } from "../types";

export type { MonthlyStoryCategoryDelta, MonthlyStoryDataSufficientProps, MonthlyStoryInsufficientDataProps, MonthlyStoryMetric, MonthlyStoryProps, MonthlyStoryRecurringChange } from "../types";

export const COPY = {
  en: {
    heading: "Your money story this month",
    insufficientHeading: "Building your money story",
    insufficientBody: (monthsNeeded: number) => `We need ${monthsNeeded} more month${monthsNeeded === 1 ? "" : "s"} of history before we can compare this month to your usual. Once we have it, your story will start showing up here.`,
    monthHeading: "Your month in numbers",
    monthLine: ({ formattedIncome, formattedSpending, monthLabel }: { formattedIncome: string; formattedSpending: string; monthLabel: string }) => `${formattedIncome} came in and ${formattedSpending} went out in ${monthLabel}.`,
    monthComparedLater: "Once there are three earlier months to compare with, this email also shows what changed from your usual.",
    monthIncome: "Income",
    monthSpending: "Spending",
    monthTopCategories: "Your biggest categories",
    zeroActivityBody: "We didn't find any transactions for this month, so there's nothing to compare yet. If this looks wrong, check that your accounts are still connected.",
    income: "Income vs. usual",
    spending: "Spending vs. usual",
    usual: "Usual",
    previousValue: (formattedBaseline: string) => `was ${formattedBaseline}`,
    metricsSummary: "Your numbers",
    categoryChanges: "What changed the most",
    recurringChanges: "Recurring payments",
    recurringNew: "New",
    budgetPressure: "Budget pressure",
    budgetPressureState: {
      near: { detail: "You're close to your budget limits this month.", status: "Close to budget" },
      over: { detail: "You went over budget in one or more categories this month.", status: "Over budget" },
    },
    savingsRate: "Savings rate",
    netWorth: "Net worth",
    ctaLabel: "See your reports",
    footer: (brand: string) => `You're receiving this because the monthly money story is on in ${brand}.`,
    unsubscribe: "Unsubscribe from the monthly story",
    dataContext: "Based on the transactions currently available.",
  },
  pt: {
    heading: "A tua história financeira deste mês",
    insufficientHeading: "A construir a tua história financeira",
    insufficientBody: (monthsNeeded: number) => `Precisamos de mais ${monthsNeeded} ${monthsNeeded === 1 ? "mês" : "meses"} de histórico antes de podermos comparar este mês com o teu habitual. Assim que tivermos, a tua história vai começar a aparecer aqui.`,
    monthHeading: "O teu mês em números",
    monthLine: ({ formattedIncome, formattedSpending, monthLabel }: { formattedIncome: string; formattedSpending: string; monthLabel: string }) => `Em ${monthLabel} entraram ${formattedIncome} e saíram ${formattedSpending}.`,
    monthComparedLater: "Quando houver três meses anteriores para comparar, este email mostra também o que mudou face ao teu habitual.",
    monthIncome: "Rendimento",
    monthSpending: "Gastos",
    monthTopCategories: "As tuas maiores categorias",
    zeroActivityBody: "Não encontrámos transações para este mês, por isso ainda não há nada para comparar. Se isto não fizer sentido, confirma se as tuas contas continuam ligadas.",
    income: "Rendimento vs. habitual",
    spending: "Gastos vs. habitual",
    usual: "Habitual",
    previousValue: (formattedBaseline: string) => `era ${formattedBaseline}`,
    metricsSummary: "Os teus números",
    categoryChanges: "O que mais mudou",
    recurringChanges: "Pagamentos recorrentes",
    recurringNew: "Novo",
    budgetPressure: "Pressão no orçamento",
    budgetPressureState: {
      near: { detail: "Estás perto dos limites do orçamento este mês.", status: "Perto do orçamento" },
      over: { detail: "Ultrapassaste o orçamento numa ou mais categorias este mês.", status: "Acima do orçamento" },
    },
    savingsRate: "Taxa de poupança",
    netWorth: "Património",
    ctaLabel: "Ver os teus relatórios",
    footer: (brand: string) => `Recebeste este email porque a história financeira mensal está ativa no ${brand}.`,
    unsubscribe: "Deixar de receber a história financeira mensal",
    dataContext: "Com base nas transações atualmente disponíveis.",
  },
  es: {
    heading: "Tu resumen financiero del mes",
    insufficientHeading: "Preparando tu resumen financiero",
    insufficientBody: (monthsNeeded: number) => `Necesitamos ${monthsNeeded} ${monthsNeeded === 1 ? "mes" : "meses"} más de historial antes de poder comparar este mes con lo habitual. Cuando lo tengamos, tu resumen empezará a aparecer aquí.`,
    monthHeading: "Tu mes en cifras",
    monthLine: ({ formattedIncome, formattedSpending, monthLabel }: { formattedIncome: string; formattedSpending: string; monthLabel: string }) => `En ${monthLabel} entraron ${formattedIncome} y salieron ${formattedSpending}.`,
    monthComparedLater: "Cuando haya tres meses anteriores con los que comparar, este correo también mostrará qué cambió respecto a lo habitual.",
    monthIncome: "Ingresos",
    monthSpending: "Gastos",
    monthTopCategories: "Tus mayores categorías",
    zeroActivityBody: "No encontramos transacciones de este mes, así que todavía no hay nada que comparar. Si no te parece correcto, comprueba que tus cuentas siguen conectadas.",
    income: "Ingresos vs. lo habitual",
    spending: "Gastos vs. lo habitual",
    usual: "Habitual",
    previousValue: (formattedBaseline: string) => `antes ${formattedBaseline}`,
    metricsSummary: "Tus cifras",
    categoryChanges: "Lo que más cambió",
    recurringChanges: "Pagos recurrentes",
    recurringNew: "Nuevo",
    budgetPressure: "Presión sobre el presupuesto",
    budgetPressureState: {
      near: { detail: "Estás cerca de los límites de tu presupuesto este mes.", status: "Cerca del presupuesto" },
      over: { detail: "Superaste el presupuesto en una o más categorías este mes.", status: "Por encima del presupuesto" },
    },
    savingsRate: "Tasa de ahorro",
    netWorth: "Patrimonio neto",
    ctaLabel: "Ver tus informes",
    footer: (brand: string) => `Recibes este correo porque el resumen mensual está activado en ${brand}.`,
    unsubscribe: "Dejar de recibir el resumen mensual",
    dataContext: "Según las transacciones disponibles actualmente.",
  },
  it: {
    heading: "La tua storia finanziaria del mese",
    insufficientHeading: "Stiamo preparando la tua storia finanziaria",
    insufficientBody: (monthsNeeded: number) => `Ci servono ancora ${monthsNeeded} ${monthsNeeded === 1 ? "mese" : "mesi"} di storico prima di poter confrontare questo mese con il tuo solito andamento. Quando avremo abbastanza dati, la tua storia inizierà ad apparire qui.`,
    monthHeading: "Il tuo mese in numeri",
    monthLine: ({ formattedIncome, formattedSpending, monthLabel }: { formattedIncome: string; formattedSpending: string; monthLabel: string }) => `Nel mese di ${monthLabel} sono entrati ${formattedIncome} e usciti ${formattedSpending}.`,
    monthComparedLater: "Quando ci saranno tre mesi precedenti con cui fare il confronto, questa email mostrerà anche cosa è cambiato rispetto al solito.",
    monthIncome: "Entrate",
    monthSpending: "Spese",
    monthTopCategories: "Le tue categorie principali",
    zeroActivityBody: "Non abbiamo trovato transazioni per questo mese, quindi non c'è ancora nulla da confrontare. Se ti sembra strano, verifica che i tuoi conti siano ancora collegati.",
    income: "Entrate rispetto al solito",
    spending: "Spese rispetto al solito",
    usual: "Di solito",
    previousValue: (formattedBaseline: string) => `prima ${formattedBaseline}`,
    metricsSummary: "I tuoi numeri",
    categoryChanges: "Cosa è cambiato di più",
    recurringChanges: "Pagamenti ricorrenti",
    recurringNew: "Nuovo",
    budgetPressure: "Pressione sul budget",
    budgetPressureState: {
      near: { detail: "Questo mese il tuo budget è vicino ai limiti.", status: "Vicino al budget" },
      over: { detail: "Questo mese hai superato il budget in una o più categorie.", status: "Oltre il budget" },
    },
    savingsRate: "Tasso di risparmio",
    netWorth: "Patrimonio netto",
    ctaLabel: "Vedi i tuoi report",
    footer: (brand: string) => `Ricevi questa email perché la storia finanziaria mensile è attiva su ${brand}.`,
    unsubscribe: "Annulla l'iscrizione alla storia finanziaria mensile",
    dataContext: "In base alle transazioni attualmente disponibili.",
  },
  fr: {
    heading: "Votre résumé du mois",
    insufficientHeading: "Votre résumé du mois se prépare",
    insufficientBody: (monthsNeeded: number) => `Il nous faut encore ${monthsNeeded} mois d’historique pour comparer ce mois à vos habitudes. Votre résumé apparaîtra ici ensuite.`,
    monthHeading: "Votre mois en chiffres",
    monthLine: ({ formattedIncome, formattedSpending, monthLabel }: { formattedIncome: string; formattedSpending: string; monthLabel: string }) => `En ${monthLabel} : ${formattedIncome} de revenus et ${formattedSpending} de dépenses.`,
    monthComparedLater: "Dès que nous aurons trois mois antérieurs pour comparer, cet e-mail montrera aussi ce qui a changé par rapport à vos habitudes.",
    monthIncome: "Revenus",
    monthSpending: "Dépenses",
    monthTopCategories: "Vos principales catégories",
    zeroActivityBody: "Nous n’avons trouvé aucune transaction pour ce mois : il n’y a encore rien à comparer. Si cela vous semble anormal, vérifiez que vos comptes sont toujours connectés.",
    income: "Revenus, comparés à votre moyenne",
    spending: "Dépenses, comparées à votre moyenne",
    usual: "D’habitude",
    previousValue: (formattedBaseline: string) => `contre ${formattedBaseline} en moyenne`,
    metricsSummary: "Vos chiffres",
    categoryChanges: "Ce qui a le plus changé",
    recurringChanges: "Paiements récurrents",
    recurringNew: "Nouveau",
    budgetPressure: "État du budget",
    budgetPressureState: {
      near: { detail: "Vos dépenses du mois ont presque atteint les limites de votre budget.", status: "Près de la limite" },
      over: { detail: "Vous avez dépassé le budget du mois dans une ou plusieurs catégories.", status: "Budget dépassé" },
    },
    savingsRate: "Taux d’épargne",
    netWorth: "Patrimoine net",
    ctaLabel: "Voir vos rapports",
    footer: (brand: string) => `Vous recevez cet e-mail car le résumé du mois est activé dans ${brand}.`,
    unsubscribe: "Se désabonner du résumé du mois",
    dataContext: "D’après les transactions disponibles à ce jour.",
  },
  de: {
    heading: "Ihr Monatsrückblick",
    insufficientHeading: "Ihr Monatsrückblick entsteht",
    insufficientBody: (monthsNeeded: number) => `Wir brauchen noch ${monthsNeeded} ${monthsNeeded === 1 ? "weiteren Monat" : "weitere Monate"}, um diesen Monat mit Ihren üblichen Werten zu vergleichen. Danach erscheint Ihr Rückblick hier.`,
    monthHeading: "Ihr Monat in Zahlen",
    monthLine: ({ formattedIncome, formattedSpending, monthLabel }: { formattedIncome: string; formattedSpending: string; monthLabel: string }) => `Im ${monthLabel} hatten Sie ${formattedIncome} Einnahmen und ${formattedSpending} Ausgaben.`,
    monthComparedLater: "Sobald drei frühere Monate zum Vergleich vorliegen, zeigt diese E-Mail auch, was anders war als üblich.",
    monthIncome: "Einnahmen",
    monthSpending: "Ausgaben",
    monthTopCategories: "Ihre größten Kategorien",
    zeroActivityBody: "Für diesen Monat haben wir keine Transaktionen gefunden, deshalb gibt es noch nichts zu vergleichen. Falls das nicht stimmen kann, prüfen Sie, ob Ihre Konten noch verbunden sind.",
    income: "Einnahmen im Vergleich zum Üblichen",
    spending: "Ausgaben im Vergleich zum Üblichen",
    usual: "Üblich",
    previousValue: (formattedBaseline: string) => `üblich: ${formattedBaseline}`,
    metricsSummary: "Ihre Zahlen",
    categoryChanges: "Was sich am meisten geändert hat",
    recurringChanges: "Wiederkehrende Zahlungen",
    recurringNew: "Neu",
    budgetPressure: "Budgetstand",
    budgetPressureState: {
      near: { detail: "Ihre Budgets für diesen Monat sind fast ausgeschöpft.", status: "Fast ausgeschöpft" },
      over: { detail: "In mindestens einer Kategorie ist das Budget für diesen Monat überschritten.", status: "Überschritten" },
    },
    savingsRate: "Sparquote",
    netWorth: "Nettovermögen",
    ctaLabel: "Berichte ansehen",
    footer: (brand: string) => `Sie erhalten diese E-Mail, weil der Monatsrückblick in ${brand} eingeschaltet ist.`,
    unsubscribe: "Monatsrückblick abbestellen",
    dataContext: "Auf Grundlage der derzeit verfügbaren Transaktionen.",
  },
} as const satisfies Record<TransactionalEmailLanguage, unknown>;

export function getMonthlyStorySubject(props: Pick<MonthlyStoryProps, "language" | "monthLabel" | "status"> & { month?: MonthlyStoryInsufficientDataProps["month"] }) {
  const t = COPY[props.language];
  if (props.status === "sufficient") return labelled(props.language, t.heading, props.monthLabel);
  return props.month ? labelled(props.language, t.monthHeading, props.monthLabel) : t.insufficientHeading;
}

export function getMonthlyStoryPreheader(props: MonthlyStoryProps) {
  const t = COPY[props.language];
  if (props.status === "insufficient") {
    if (props.month) return t.monthLine({ ...props.month, monthLabel: props.monthLabel });
    return props.reason === "zero_activity" ? t.zeroActivityBody : t.insufficientBody(props.monthsNeeded);
  }
  return props.narrativeSentences[0] ?? t.heading;
}

function widthPercent(baseline: number, subject: number): [number, number] {
  const max = Math.max(baseline, subject, 1);
  return [Math.round((baseline / max) * 100), Math.round((subject / max) * 100)];
}

/**
 * Parses a pre-formatted money string (e.g. `formatMoney` output) back into a
 * plain number, honoring the thousands/decimal separator convention of the
 * given language. `en` uses `,` for thousands and `.` for decimals (e.g.
 * `"1,200.50"`); every other language uses `.` or a space for thousands and `,` for decimals (e.g.
 * `"1.200,50 €"`, and es-ES and it-IT leave four-digit amounts ungrouped: `"1200,50 €"`) —
 * a locale-blind digit strip mis-parses either one.
 */
function parseFormattedAmount(formatted: string, language: TransactionalEmailLanguage): number {
  const digitsAndSeparators = formatted.replace(/[^\d.,-]/g, "");
  const normalized = language !== "en" ? digitsAndSeparators.replaceAll(".", "").replace(",", ".") : digitsAndSeparators.replaceAll(",", "");
  return Number(normalized) || 0;
}

function metricDetail(metric: { detail?: string; formattedBaseline?: string }, previousValue: (formattedBaseline: string) => string): string | undefined {
  const parts = [metric.detail, metric.formattedBaseline ? previousValue(metric.formattedBaseline) : undefined].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

function SufficientBody({ language, appLocale = language, ...props }: MonthlyStoryDataSufficientProps) {
  const t = COPY[language];
  const brand = resolveBrandName(props.brandName);
  const trackedCtaUrl = campaignUrl(props.ctaUrl, "monthly_story", `/${appLocale}/reports`);
  const [incomeBaselineWidth, incomeSubjectWidth] = widthPercent(parseFormattedAmount(props.formattedIncomeBaseline, language), parseFormattedAmount(props.formattedIncomeSubject, language));
  const [spendingBaselineWidth, spendingSubjectWidth] = widthPercent(parseFormattedAmount(props.formattedSpendingBaseline, language), parseFormattedAmount(props.formattedSpendingSubject, language));

  return (
    <LifecycleEmailLayout
      language={language}
      preview={getMonthlyStoryPreheader({ language, ...props, status: "sufficient" })}
      firstName={props.firstName}
      heading={t.heading}
      intro={props.narrativeSentences.join(" ")}
      visual={
        <Section>
          <ComparisonBar title={t.income} rows={[{ formattedValue: props.formattedIncomeBaseline, label: t.usual, widthPercent: incomeBaselineWidth }, { formattedValue: props.formattedIncomeSubject, label: props.monthLabel, widthPercent: incomeSubjectWidth }]} />
          <Section className="mt-[16px]">
            <ComparisonBar title={t.spending} rows={[{ formattedValue: props.formattedSpendingBaseline, label: t.usual, widthPercent: spendingBaselineWidth }, { formattedValue: props.formattedSpendingSubject, label: props.monthLabel, widthPercent: spendingSubjectWidth }]} />
          </Section>
          {props.categoryDeltas.length > 0 ? (
            <Section className={`mt-[16px] ${emailStyles.panel}`}>
              <Text className="m-0 font-sans text-[12px] font-medium leading-[18px] text-[#374151]">{t.categoryChanges}</Text>
              <Hr className="my-[12px] border-[#f0f1f3]" />
              <DeltaPillRow deltas={props.categoryDeltas} />
            </Section>
          ) : null}
          {props.recurringChanges.length > 0 ? (
            <Section className={`mt-[16px] ${emailStyles.panel}`}>
              <Text className="m-0 font-sans text-[12px] font-medium leading-[18px] text-[#374151]">{t.recurringChanges}</Text>
              <Hr className="my-[12px] border-[#f0f1f3]" />
              {props.recurringChanges.map((change, index) => (
                <Row key={change.displayName} className={index < props.recurringChanges.length - 1 ? "mb-[8px]" : ""}>
                  <Column>
                    <Text className="m-0 font-sans text-[13px] leading-[20px] text-[#111111]">{change.displayName}</Text>
                  </Column>
                  <Column align="right">
                    <Text className="m-0 font-mono text-[12px] leading-[18px] text-[#6b7280]">
                      {change.kind === "new" ? `${t.recurringNew} · ${change.formattedNewAmount}` : `${change.formattedPreviousAmount} → ${change.formattedNewAmount}`}
                    </Text>
                  </Column>
                </Row>
              ))}
            </Section>
          ) : null}
          {props.budgetPressure ? (
            <Section className="mt-[16px]">
              <StatusPanel label={t.budgetPressure} status={t.budgetPressureState[props.budgetPressure].status} detail={t.budgetPressureState[props.budgetPressure].detail} />
            </Section>
          ) : null}
          {props.savingsRateMetric || props.netWorthMetric ? (
            <Section className="mt-[16px]">
              <MetricsPanel
                title={t.metricsSummary}
                metrics={[
                  props.savingsRateMetric ? { label: t.savingsRate, value: props.savingsRateMetric.formattedValue, detail: metricDetail(props.savingsRateMetric, t.previousValue), tone: props.savingsRateMetric.tone } : null,
                  props.netWorthMetric ? { label: t.netWorth, value: props.netWorthMetric.formattedValue, detail: metricDetail(props.netWorthMetric, t.previousValue), tone: props.netWorthMetric.tone } : null,
                ].filter((metric): metric is NonNullable<typeof metric> => metric != null)}
              />
            </Section>
          ) : null}
        </Section>
      }
      ctaLabel={t.ctaLabel}
      ctaUrl={trackedCtaUrl}
      footer={{ kind: "notification", privacyUrl: props.privacyUrl, reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    >
      <p className="m-0">{t.dataContext}</p>
    </LifecycleEmailLayout>
  );
}

function InsufficientBody({ language, appLocale = language, ...props }: MonthlyStoryInsufficientDataProps) {
  const t = COPY[language];
  const brand = resolveBrandName(props.brandName);
  const trackedCtaUrl = campaignUrl(props.ctaUrl, "monthly_story", `/${appLocale}/reports`);
  const opening = getMonthlyStoryPreheader({ language, ...props, status: "insufficient" });
  const { month } = props;

  return (
    <LifecycleEmailLayout
      language={language}
      preview={opening}
      firstName={props.firstName}
      heading={month ? t.monthHeading : t.insufficientHeading}
      intro={month ? `${opening} ${t.monthComparedLater}` : opening}
      visual={
        month ? (
          <Section>
            <MetricsPanel title={props.monthLabel} metrics={[{ label: t.monthIncome, value: month.formattedIncome }, { label: t.monthSpending, value: month.formattedSpending }]} />
            {month.topCategories.length > 0 ? (
              <Section className="mt-[16px]">
                <MetricsPanel title={t.monthTopCategories} metrics={month.topCategories.map((category) => ({ label: category.categoryName, value: category.formattedAmount }))} />
              </Section>
            ) : null}
          </Section>
        ) : undefined
      }
      ctaLabel={t.ctaLabel}
      ctaUrl={trackedCtaUrl}
      footer={{ kind: "notification", privacyUrl: props.privacyUrl, reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    >
      <p className="m-0">{t.dataContext}</p>
    </LifecycleEmailLayout>
  );
}

export default function MonthlyStory(props: MonthlyStoryProps) {
  return props.status === "sufficient" ? <SufficientBody {...props} /> : <InsufficientBody {...props} />;
}
