import { Column, Hr, Row, Section, Text } from "react-email";

import { LifecycleEmailLayout } from "../../emails/components/LifecycleEmail";
import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import type { BudgetThresholdAlertProps, BudgetThresholdItem, TransactionalEmailLanguage } from "../types";

export type { BudgetThresholdAlertProps, BudgetThresholdItem } from "../types";

export const COPY = {
  en: {
    subject: {
      empty: "An update on your budgets",
      over: "Some categories are over plan",
      atLimit: "Some categories hit their set amount",
      near: "Some categories are close to their set amount",
    },
    preheader: {
      empty: "Review the amounts and transactions included in your budgets.",
      over: "Some categories are over the amount planned for this month.",
      atLimit: "Some categories reached the amount set for this month.",
      near: "Some categories are close to the amount set for this month.",
    },
    status: {
      near: { suffix: "close to set", secondaryLabel: "Still available", ariaState: "close to the set amount" },
      at_limit: { suffix: "set amount reached", secondaryLabel: "Available", ariaState: "set amount reached" },
      over: { suffix: "over plan", secondaryLabel: "Over plan", ariaState: "over the planned amount" },
    },
    usedOverPlanned: "Used / planned",
    ariaOf: "of",
    ariaCategoriesIncluded: (count: number) => `${count} categories included`,
    heading: "Categories to review in your budgets",
    intro: (periodLabel: string) => `This is the aggregated summary for ${periodLabel}. It shows the categories that reached 80% or 100% of their set amount.`,
    ctaLabel: "View budgets",
    footer: (brand: string) => `You're receiving this because budget alerts are on in ${brand}.`,
    unsubscribe: "Unsubscribe from budget alerts",
    bodyParagraphs: [
      "The amounts are based on the transactions currently available. Review the transactions included in each category to confirm the summary matches what you expected.",
      "Categories from different budgets may appear together in this email to avoid several notifications on the same day.",
    ],
  },
  pt: {
    subject: {
      empty: "Atualização dos teus orçamentos",
      over: "Há categorias acima do valor planeado",
      atLimit: "Há categorias que atingiram o valor definido",
      near: "Há categorias perto do valor definido",
    },
    preheader: {
      empty: "Revê os valores e movimentos incluídos nos teus orçamentos.",
      over: "Algumas categorias estão acima do valor planeado para este mês.",
      atLimit: "Algumas categorias atingiram o valor definido para este mês.",
      near: "Algumas categorias estão perto do valor definido para este mês.",
    },
    status: {
      near: { suffix: "perto do definido", secondaryLabel: "Ainda disponível", ariaState: "perto do valor definido" },
      at_limit: { suffix: "valor definido atingido", secondaryLabel: "Disponível", ariaState: "valor definido atingido" },
      over: { suffix: "acima do planeado", secondaryLabel: "Acima do planeado", ariaState: "acima do valor planeado" },
    },
    usedOverPlanned: "Utilizado / definido",
    ariaOf: "de",
    ariaCategoriesIncluded: (count: number) => `${count} categorias incluídas`,
    heading: "Categorias a rever nos teus orçamentos",
    intro: (periodLabel: string) => `Este é o resumo agregado de ${periodLabel}. Mostra as categorias que chegaram a 80% ou 100% do valor definido.`,
    ctaLabel: "Ver orçamentos",
    footer: (brand: string) => `Recebeste este email porque os alertas de orçamento estão ativos no ${brand}.`,
    unsubscribe: "Deixar de receber alertas de orçamento",
    bodyParagraphs: [
      "Os valores baseiam-se nas transações atualmente disponíveis. Revê os movimentos incluídos em cada categoria para confirmares se o resumo corresponde ao que esperavas.",
      "Categorias de diferentes orçamentos podem aparecer juntas neste email para evitar várias notificações no mesmo dia.",
    ],
  },
  es: {
    subject: {
      empty: "Novedades sobre tus presupuestos",
      over: "Hay categorías por encima de lo planificado",
      atLimit: "Hay categorías que alcanzaron el importe fijado",
      near: "Hay categorías cerca del importe fijado",
    },
    preheader: {
      empty: "Revisa los importes y las transacciones incluidos en tus presupuestos.",
      over: "Algunas categorías superan el importe planificado para este mes.",
      atLimit: "Algunas categorías alcanzaron el importe fijado para este mes.",
      near: "Algunas categorías están cerca del importe fijado para este mes.",
    },
    status: {
      near: { suffix: "cerca del límite", secondaryLabel: "Aún disponible", ariaState: "cerca del importe fijado" },
      at_limit: { suffix: "importe fijado alcanzado", secondaryLabel: "Disponible", ariaState: "importe fijado alcanzado" },
      over: { suffix: "por encima de lo planificado", secondaryLabel: "Excedido", ariaState: "por encima del importe planificado" },
    },
    usedOverPlanned: "Usado / planificado",
    ariaOf: "de",
    ariaCategoriesIncluded: (count: number) => `${count} categorías incluidas`,
    heading: "Categorías para revisar en tus presupuestos",
    intro: (periodLabel: string) => `Este es el resumen agregado de ${periodLabel}. Muestra las categorías que llegaron al 80% o al 100% del importe fijado.`,
    ctaLabel: "Ver presupuestos",
    footer: (brand: string) => `Recibes este correo porque las alertas de presupuesto están activadas en ${brand}.`,
    unsubscribe: "Dejar de recibir alertas de presupuesto",
    bodyParagraphs: [
      "Los importes se basan en las transacciones disponibles actualmente. Revisa las transacciones incluidas en cada categoría para confirmar que el resumen coincide con lo que esperabas.",
      "Este correo puede reunir categorías de distintos presupuestos para evitar varias notificaciones el mismo día.",
    ],
  },
  it: {
    subject: {
      empty: "Aggiornamento sui tuoi budget",
      over: "Alcune categorie sono oltre il previsto",
      atLimit: "Alcune categorie hanno raggiunto l'importo impostato",
      near: "Alcune categorie sono vicine all'importo impostato",
    },
    preheader: {
      empty: "Controlla gli importi e le transazioni inclusi nei tuoi budget.",
      over: "Alcune categorie hanno superato l'importo previsto per questo mese.",
      atLimit: "Alcune categorie hanno raggiunto l'importo impostato per questo mese.",
      near: "Alcune categorie sono vicine all'importo impostato per questo mese.",
    },
    status: {
      near: { suffix: "vicino al limite", secondaryLabel: "Ancora disponibile", ariaState: "vicino all'importo impostato" },
      at_limit: { suffix: "importo impostato raggiunto", secondaryLabel: "Disponibile", ariaState: "importo impostato raggiunto" },
      over: { suffix: "oltre il previsto", secondaryLabel: "Oltre il previsto", ariaState: "oltre l'importo previsto" },
    },
    usedOverPlanned: "Speso / previsto",
    ariaOf: "di",
    ariaCategoriesIncluded: (count: number) => `${count} categorie incluse`,
    heading: "Categorie da controllare nei tuoi budget",
    intro: (periodLabel: string) => `Questo è il riepilogo aggregato di ${periodLabel}. Mostra le categorie che hanno raggiunto l'80% o il 100% dell'importo impostato.`,
    ctaLabel: "Vedi i budget",
    footer: (brand: string) => `Ricevi questa email perché gli avvisi sui budget sono attivi su ${brand}.`,
    unsubscribe: "Annulla l'iscrizione agli avvisi sul budget",
    bodyParagraphs: [
      "Gli importi si basano sulle transazioni attualmente disponibili. Controlla le transazioni incluse in ogni categoria per verificare che il riepilogo corrisponda a quanto ti aspettavi.",
      "Questa email può riunire categorie di budget diversi per evitare più notifiche nello stesso giorno.",
    ],
  },
  fr: {
    subject: {
      empty: "Du nouveau sur vos budgets",
      over: "Des catégories dépassent le montant prévu",
      atLimit: "Des catégories ont atteint le montant fixé",
      near: "Des catégories approchent du montant fixé",
    },
    preheader: {
      empty: "Vérifiez les montants et les transactions pris en compte dans vos budgets.",
      over: "Certaines catégories dépassent le montant prévu pour ce mois-ci.",
      atLimit: "Certaines catégories ont atteint le montant fixé pour ce mois-ci.",
      near: "Certaines catégories approchent du montant fixé pour ce mois-ci.",
    },
    status: {
      near: { suffix: "près de la limite", secondaryLabel: "Encore disponible", ariaState: "près du montant fixé" },
      at_limit: { suffix: "montant fixé atteint", secondaryLabel: "Disponible", ariaState: "montant fixé atteint" },
      over: { suffix: "budget dépassé", secondaryLabel: "Dépassement", ariaState: "montant prévu dépassé" },
    },
    usedOverPlanned: "Dépensé / prévu",
    ariaOf: "sur",
    ariaCategoriesIncluded: (count: number) => `${count} ${count < 2 ? "catégorie incluse" : "catégories incluses"}`,
    heading: "Catégories à vérifier dans vos budgets",
    intro: (periodLabel: string) => `Voici le résumé pour ${periodLabel}. Il montre les catégories qui ont atteint 80 % ou 100 % du montant fixé.`,
    ctaLabel: "Voir les budgets",
    footer: (brand: string) => `Vous recevez cet e-mail car les alertes de budget sont activées dans ${brand}.`,
    unsubscribe: "Se désabonner des alertes de budget",
    bodyParagraphs: [
      "Les montants reposent sur les transactions disponibles à ce jour. Vérifiez les transactions prises en compte dans chaque catégorie pour confirmer que le résumé correspond à vos attentes.",
      "Cet e-mail peut réunir des catégories de plusieurs budgets, pour éviter plusieurs notifications le même jour.",
    ],
  },
  de: {
    subject: {
      empty: "Neues zu Ihren Budgets",
      over: "Einige Kategorien liegen über dem Budget",
      atLimit: "Einige Kategorien haben ihr Budget ausgeschöpft",
      near: "Einige Kategorien haben ihr Budget fast ausgeschöpft",
    },
    preheader: {
      empty: "Prüfen Sie die Beträge und Transaktionen in Ihren Budgets.",
      over: "Einige Kategorien liegen über dem für diesen Monat geplanten Betrag.",
      atLimit: "Einige Kategorien haben den für diesen Monat geplanten Betrag erreicht.",
      near: "Einige Kategorien haben den für diesen Monat geplanten Betrag fast erreicht.",
    },
    status: {
      near: { suffix: "fast ausgeschöpft", secondaryLabel: "Noch übrig", ariaState: "Budget fast ausgeschöpft" },
      at_limit: { suffix: "ausgeschöpft", secondaryLabel: "Übrig", ariaState: "Budget ausgeschöpft" },
      over: { suffix: "über dem Budget", secondaryLabel: "Überschreitung", ariaState: "über dem Budget" },
    },
    usedOverPlanned: "Ausgegeben / geplant",
    ariaOf: "von",
    ariaCategoriesIncluded: (count: number) => `${count} ${count === 1 ? "Kategorie" : "Kategorien"} enthalten`,
    heading: "Kategorien, die Sie prüfen sollten",
    intro: (periodLabel: string) => `Hier ist die Übersicht für ${periodLabel}. Sie zeigt die Kategorien, die 80\u00a0% oder 100\u00a0% des geplanten Betrags erreicht haben.`,
    ctaLabel: "Budgets ansehen",
    footer: (brand: string) => `Sie erhalten diese E-Mail, weil Budgetwarnungen in ${brand} eingeschaltet sind.`,
    unsubscribe: "Budgetwarnungen abbestellen",
    bodyParagraphs: [
      "Die Beträge beruhen auf den derzeit verfügbaren Transaktionen. Prüfen Sie die Transaktionen in jeder Kategorie, um sicherzugehen, dass die Übersicht stimmt.",
      "Diese E-Mail kann Kategorien aus mehreren Budgets enthalten, damit Sie nicht mehrere Benachrichtigungen am selben Tag erhalten.",
    ],
  },
} as const satisfies Record<TransactionalEmailLanguage, unknown>;

export function getBudgetThresholdSubject(
  items: readonly Pick<BudgetThresholdItem, "state">[],
  language: TransactionalEmailLanguage = "pt",
) {
  const t = COPY[language].subject;
  if (items.length === 0) return t.empty;
  if (items.some((item) => item.state === "over")) return t.over;
  if (items.some((item) => item.state === "at_limit")) return t.atLimit;
  return t.near;
}

export function getBudgetThresholdPreheader(
  items: readonly Pick<BudgetThresholdItem, "state">[],
  language: TransactionalEmailLanguage = "pt",
) {
  const t = COPY[language].preheader;
  if (items.length === 0) return t.empty;
  if (items.some((item) => item.state === "over")) return t.over;
  if (items.some((item) => item.state === "at_limit")) return t.atLimit;
  return t.near;
}

export const subject = getBudgetThresholdSubject([{ state: "over" }]);
export const preheader = getBudgetThresholdPreheader([{ state: "over" }]);

function getItemStatusCopy(item: BudgetThresholdItem, language: TransactionalEmailLanguage) {
  const status = COPY[language].status[item.state];
  return {
    status: `${item.formattedPercentageUsed} · ${status.suffix}`,
    secondaryLabel: status.secondaryLabel,
    ariaState: status.ariaState,
  };
}

function BudgetItemRow({ item, language }: { item: BudgetThresholdItem; language: TransactionalEmailLanguage }) {
  const t = COPY[language];
  const statusCopy = getItemStatusCopy(item, language);

  return (
    <Section
      aria-label={`${item.budgetName}, ${item.categoryName}: ${item.formattedPercentageUsed}, ${statusCopy.ariaState}. ${item.formattedSpent} ${t.ariaOf} ${item.formattedBudgeted}. ${statusCopy.secondaryLabel}: ${item.formattedRemainingOrOver}`}
    >
      <Row>
        <Column style={{ verticalAlign: "top" }}>
          <Text className="m-0 font-sans text-[14px] font-medium leading-[21px] text-[#111111]">
            {item.categoryName}
          </Text>
          <Text className="m-0 mt-[1px] font-sans text-[11px] leading-[17px] text-[#6b7280]">
            {item.budgetName}
          </Text>
        </Column>
        <Column align="right" style={{ verticalAlign: "top", width: "142px" }}>
          <Text
            className="m-0 font-sans text-[11px] font-medium leading-[17px]"
            style={{ color: item.state === "over" ? "#b42318" : "#6044b5" }}
          >
            {statusCopy.status}
          </Text>
        </Column>
      </Row>
      <Row className="mt-[8px]">
        <Column>
          <Text className="m-0 font-sans text-[10px] leading-[15px] text-[#6b7280]">
            {t.usedOverPlanned}
          </Text>
          <Text className="m-0 mt-[1px] font-mono text-[13px] font-semibold leading-[19px] text-[#111111]">
            {item.formattedSpent} / {item.formattedBudgeted}
          </Text>
        </Column>
        <Column align="right">
          <Text className="m-0 font-sans text-[10px] leading-[15px] text-[#6b7280]">
            {statusCopy.secondaryLabel}
          </Text>
          <Text className="m-0 mt-[1px] font-mono text-[13px] font-semibold leading-[19px] text-[#111111]">
            {item.formattedRemainingOrOver}
          </Text>
        </Column>
      </Row>
    </Section>
  );
}

export default function BudgetThresholdAlert({
  language = "pt",
  appLocale = language,
  firstName,
  periodLabel,
  items,
  ctaUrl,
  settingsUrl,
  privacyUrl,
  unsubscribeUrl,
  brandName,
}: BudgetThresholdAlertProps) {
  if (items.length === 0) {
    throw new Error("BudgetThresholdAlert requires at least one threshold item");
  }
  const t = COPY[language];
  const brand = resolveBrandName(brandName);

  const stateStrength: Record<BudgetThresholdItem["state"], number> = {
    over: 3,
    at_limit: 2,
    near: 1,
  };
  const orderedItems = [...items]
    .map((item, index) => ({ item, index }))
    .sort((left, right) =>
      stateStrength[right.item.state] === stateStrength[left.item.state]
        ? left.index - right.index
        : stateStrength[right.item.state] - stateStrength[left.item.state],
    )
    .map(({ item }) => item);
  const adaptivePreheader = getBudgetThresholdPreheader(items, language);
  const trackedCtaUrl = campaignUrl(ctaUrl, "budget_alert", `/${appLocale}/budgets`);

  return (
    <LifecycleEmailLayout
      language={language}
      preview={adaptivePreheader}
      firstName={firstName}
      heading={t.heading}
      intro={t.intro(periodLabel)}
      visual={
        <Section aria-label={t.ariaCategoriesIncluded(items.length)}>
          {orderedItems.map((item, index) => (
            <Section key={`${index}-${item.budgetName}-${item.categoryName}-${item.threshold}`}>
              {index > 0 ? <Hr className="my-[16px] border-[#e5e7eb]" /> : null}
              <BudgetItemRow item={item} language={language} />
            </Section>
          ))}
        </Section>
      }
      ctaLabel={t.ctaLabel}
      ctaUrl={trackedCtaUrl}
      footer={{ kind: "notification", privacyUrl, reason: t.footer(brand), settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl }}
      brandName={brand}
    >
      <p className="m-0">{t.bodyParagraphs[0]}</p>
      <p className="m-0 mt-[12px]">{t.bodyParagraphs[1]}</p>
    </LifecycleEmailLayout>
  );
}
