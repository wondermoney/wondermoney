import { TransactionalEmailLayout } from "../../emails/components/TransactionalEmail";
import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import type { CreditCardDueReminderEmailProps, TransactionalEmailLanguage } from "../types";

export type { CreditCardDueReminderEmailProps } from "../types";

interface LanguageCopy {
  cta: string;
  footer: (brand: string) => string;
  heading: string;
  intro: (account: string, amount: string, period: string, date: string) => string;
  preheader: (amount: string, date: string) => string;
  unsubscribe: string;
  /** What the email calls a card that has no name. */
  unnamedCard: string;
  subject: (account: string, days: number) => string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: (account, days) =>
      days <= 0 ? `Your ${account} payment is due today`
        : days === 1 ? `Your ${account} payment is due tomorrow` : `Your ${account} payment is due in ${days} days`,
    preheader: (amount, date) => `${amount} is due by ${date}.`,
    heading: "Your card payment is due soon",
    intro: (account, amount, period, date) =>
      `Your ${account} statement for ${period} is closed with ${amount} still to pay. The payment is due by ${date}. Paying before then avoids interest and late fees.`,
    cta: "View statement",
    unsubscribe: "Unsubscribe from card payment reminders",
    unnamedCard: "card",
    footer: (brand) => `You're receiving this because you set a statement cycle on a card in ${brand}.`,
  },
  pt: {
    subject: (account, days) =>
      days <= 0 ? `O pagamento do ${account} vence hoje`
        : days === 1 ? `O pagamento do ${account} vence amanhã` : `O pagamento do ${account} vence dentro de ${days} dias`,
    preheader: (amount, date) => `${amount} vence até ${date}.`,
    heading: "O pagamento do teu cartão está a chegar",
    intro: (account, amount, period, date) =>
      `O extrato do ${account} de ${period} fechou com ${amount} por pagar. O pagamento vence até ${date}. Pagar antes dessa data evita juros e comissões de atraso.`,
    cta: "Ver extrato",
    unsubscribe: "Deixar de receber lembretes de pagamento do cartão",
    unnamedCard: "cartão",
    footer: (brand) => `Recebes este email porque definiste um ciclo de extrato num cartão no ${brand}.`,
  },
  es: {
    subject: (account, days) =>
      days <= 0 ? `El pago de ${account} vence hoy`
        : days === 1 ? `El pago de ${account} vence mañana` : `El pago de ${account} vence dentro de ${days} días`,
    preheader: (amount, date) => `${amount} vence el ${date}.`,
    heading: "El pago de tu tarjeta vence pronto",
    intro: (account, amount, period, date) => `El extracto de ${account} de ${period} está cerrado y quedan ${amount} por pagar. El pago vence el ${date}. Pagar antes puede evitar intereses y recargos por demora.`,
    cta: "Ver extracto",
    unsubscribe: "Dejar de recibir recordatorios de pago de la tarjeta",
    unnamedCard: "tarjeta",
    footer: (brand) => `Recibes este correo porque configuraste un ciclo de extracto para una tarjeta en ${brand}.`,
  },
  it: {
    subject: (account, days) =>
      days <= 0 ? `Il pagamento di ${account} scade oggi`
        : days === 1 ? `Il pagamento di ${account} scade domani` : `Il pagamento di ${account} scade tra ${days} giorni`,
    preheader: (amount, date) => `${amount} da pagare entro il ${date}.`,
    heading: "Il pagamento della tua carta scade a breve",
    intro: (account, amount, period, date) =>
      `L'estratto conto di ${account} per ${period} si è chiuso con ${amount} ancora da pagare. Il pagamento scade il ${date}. Pagare prima di quella data ti evita interessi e penali di ritardo.`,
    cta: "Vedi l'estratto conto",
    unsubscribe: "Annulla l'iscrizione ai promemoria di pagamento della carta",
    unnamedCard: "carta",
    footer: (brand) => `Ricevi questa email perché hai impostato un ciclo di estratto conto per una carta su ${brand}.`,
  },
  fr: {
    subject: (account, days) =>
      days <= 0 ? `Relevé à payer aujourd’hui pour ${account}`
        : days === 1 ? `Relevé à payer demain pour ${account}` : `Relevé à payer dans ${days} jours pour ${account}`,
    preheader: (amount, date) => `${amount} à payer au plus tard le ${date}.`,
    heading: "Votre relevé de carte est bientôt à payer",
    intro: (account, amount, period, date) =>
      `Le relevé pour ${account} (${period}) est clos, et il reste ${amount} à payer. Le paiement est à effectuer au plus tard le ${date}. Payer dans les délais vous évite des intérêts et des frais de retard.`,
    cta: "Voir le relevé",
    unsubscribe: "Se désabonner des rappels de relevé de carte à payer",
    unnamedCard: "votre carte",
    footer: (brand) => `Vous recevez cet e-mail car vous avez indiqué les dates de relevé d’une carte dans ${brand}.`,
  },
  de: {
    subject: (account, days) =>
      days <= 0 ? `Kartenabrechnung heute fällig: ${account}`
        : days === 1 ? `Kartenabrechnung morgen fällig: ${account}` : `Kartenabrechnung in ${days} Tagen fällig: ${account}`,
    preheader: (amount, date) => `Bis zum ${date} sind ${amount} zu zahlen.`,
    heading: "Ihre Kartenabrechnung ist bald fällig",
    intro: (account, amount, period, date) =>
      `${account}: Die Kartenabrechnung für ${period} ist abgeschlossen, offen sind noch ${amount}. Die Zahlung ist bis zum ${date} fällig. Wenn Sie rechtzeitig zahlen, vermeiden Sie Zinsen und Mahngebühren.`,
    cta: "Abrechnung ansehen",
    unsubscribe: "Erinnerungen an Kartenabrechnungen abbestellen",
    unnamedCard: "Ihre Karte",
    footer: (brand) => `Sie erhalten diese E-Mail, weil Sie für eine Karte in ${brand} einen Abrechnungszeitraum festgelegt haben.`,
  },
};

const accountNameOf = (props: Pick<CreditCardDueReminderEmailProps, "accountName" | "language">) =>
  props.accountName?.trim() || COPY[props.language].unnamedCard;

export const getCreditCardDueReminderSubject = (props: CreditCardDueReminderEmailProps) =>
  COPY[props.language].subject(accountNameOf(props), props.daysUntilDue);
export const getCreditCardDueReminderPreheader = (props: CreditCardDueReminderEmailProps) =>
  COPY[props.language].preheader(props.amountDue, props.dueDate);

/**
 * A credit-card statement is due in a few days and still has a balance. Notification mail (card
 * payment reminders): its unsubscribe turns off that kind only, and the API sends the same link
 * as `List-Unsubscribe`.
 */
export default function CreditCardDueReminderEmail(props: CreditCardDueReminderEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);

  return (
    <TransactionalEmailLayout
      language={props.language}
      preview={t.preheader(props.amountDue, props.dueDate)}
      firstName={props.firstName}
      heading={t.heading}
      intro={t.intro(accountNameOf(props), props.amountDue, props.periodLabel, props.dueDate)}
      ctaLabel={t.cta}
      ctaUrl={campaignUrl(props.statementUrl, "card_payment_reminder")}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    />
  );
}
