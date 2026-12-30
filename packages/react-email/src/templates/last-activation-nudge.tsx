import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { TransactionalEmailLanguage } from "../types";
import { COPY as FIRST_ACCOUNT_COPY } from "./activation-nudge";
import { COPY as FIRST_TRANSACTIONS_COPY } from "./first-transactions-nudge";

/**
 * The second and last activation reminder, about three days after sign-up, to someone whose
 * data still has not arrived. A way in with no link is left out.
 */
export interface LastActivationNudgeEmailProps {
  /** Absolute link that starts adding a transaction to the account they already have. */
  addUrl?: string;
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  /** Absolute link that starts connecting a bank. */
  connectUrl?: string;
  /** Absolute link for the button: where the import starts when there is one, else where they can start. */
  ctaUrl: string;
  firstName?: string;
  /** Absolute link that starts a statement import, which the email then leads with; omitted when no link can start one (a server that cannot import files). */
  importUrl?: string;
  language: TransactionalEmailLanguage;
  /** Absolute link that starts adding an account by hand. */
  manualUrl?: string;
  /**
   * True when replies reach someone who reads them (the server has a support inbox, which the API
   * sets as the reply-to); adds the question of what stopped them.
   */
  replyEnabled?: boolean;
  /** Absolute link to the notification settings. */
  settingsUrl: string;
  /** Absolute link to the unsubscribe page for tips to get started only (its token is also sent as List-Unsubscribe). */
  unsubscribeUrl: string;
}

/** What the email says when it leads with a statement import, and when the server takes no files. */
interface LeadCopy {
  cta: string;
  heading: string;
  intro: (brand: string) => string;
  preheader: string;
}

interface LanguageCopy {
  footer: (brand: string) => string;
  last: string;
  noImport: LeadCopy;
  reply: string;
  subject: (brand: string) => string;
  withImport: LeadCopy;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: (brand) => `Your transactions aren't in ${brand} yet`,
    withImport: {
      preheader: "A statement from your bank is enough to start.",
      heading: "Start with a bank statement",
      intro: (brand) => `None of your transactions are in ${brand} yet. You don't need to connect your bank to start: download a statement from its website and import it.`,
      cta: "Import a statement",
    },
    noImport: {
      preheader: "A few are enough to see where your money goes.",
      heading: "Bring in your first transactions",
      intro: (brand) => `None of your transactions are in ${brand} yet. Once a few are in, you'll see where your money goes.`,
      cta: "Get started",
    },
    last: "This is the last reminder we'll send about it.",
    reply: "What stopped you? Reply to this email and tell us: we read every message.",
    footer: (brand) => `You're receiving this because you created a ${brand} account and none of your transactions are in it yet.`,
  },
  pt: {
    subject: (brand) => `As tuas transações ainda não estão no ${brand}`,
    withImport: {
      preheader: "Um extrato do teu banco chega para começar.",
      heading: "Começa com um extrato bancário",
      intro: (brand) => `Ainda não há transações tuas no ${brand}. Não precisas de ligar o teu banco para começar: descarrega um extrato do site dele e importa-o.`,
      cta: "Importar um extrato",
    },
    noImport: {
      preheader: "Bastam algumas para veres para onde vai o teu dinheiro.",
      heading: "Traz as tuas primeiras transações",
      intro: (brand) => `Ainda não há transações tuas no ${brand}. Assim que houver algumas, vês para onde vai o teu dinheiro.`,
      cta: "Começar",
    },
    last: "É o último lembrete que te enviamos sobre isto.",
    reply: "O que te impediu de avançar? Responde a este email e conta-nos: lemos todas as mensagens.",
    footer: (brand) => `Recebes este email porque criaste uma conta ${brand} e ainda não tens lá transações tuas.`,
  },
  es: {
    subject: (brand) => `Tus transacciones todavía no están en ${brand}`,
    withImport: {
      preheader: "Un extracto de tu banco basta para empezar.",
      heading: "Empieza con un extracto bancario",
      intro: (brand) => `Todavía no hay transacciones tuyas en ${brand}. No necesitas conectar tu banco para empezar: descarga un extracto de su web e impórtalo.`,
      cta: "Importar un extracto",
    },
    noImport: {
      preheader: "Bastan unas pocas para ver adónde va tu dinero.",
      heading: "Trae tus primeras transacciones",
      intro: (brand) => `Todavía no hay transacciones tuyas en ${brand}. En cuanto haya unas pocas, verás adónde va tu dinero.`,
      cta: "Empezar",
    },
    last: "Es el último recordatorio que te enviaremos sobre esto.",
    reply: "¿Qué te ha frenado? Responde a este correo y cuéntanoslo: leemos todos los mensajes.",
    footer: (brand) => `Recibes este correo porque creaste una cuenta de ${brand} y todavía no tiene transacciones tuyas.`,
  },
  it: {
    subject: (brand) => `Le tue transazioni non sono ancora su ${brand}`,
    withImport: {
      preheader: "Per iniziare basta un estratto conto della tua banca.",
      heading: "Inizia con un estratto conto",
      intro: (brand) => `Su ${brand} non ci sono ancora transazioni tue. Per iniziare non serve collegare la banca: scarica un estratto conto dal suo sito e importalo.`,
      cta: "Importa un estratto conto",
    },
    noImport: {
      preheader: "Ne bastano poche per vedere dove vanno i tuoi soldi.",
      heading: "Porta qui le tue prime transazioni",
      intro: (brand) => `Su ${brand} non ci sono ancora transazioni tue. Appena ce ne sarà qualcuna, vedrai dove vanno i tuoi soldi.`,
      cta: "Inizia",
    },
    last: "È l'ultimo promemoria che ti invieremo su questo.",
    reply: "Che cosa ti ha fermato? Rispondi a questa email e raccontacelo: leggiamo ogni messaggio.",
    footer: (brand) => `Ricevi questa email perché hai creato un account ${brand} e non contiene ancora transazioni tue.`,
  },
  fr: {
    subject: (brand) => `Vos transactions ne sont pas encore dans ${brand}`,
    withImport: {
      preheader: "Un relevé de votre banque suffit pour commencer.",
      heading: "Commencez avec un relevé bancaire",
      intro: (brand) => `${brand} ne contient encore aucune de vos transactions. Pas besoin de connecter votre banque pour commencer : téléchargez un relevé sur son site et importez-le.`,
      cta: "Importer un relevé",
    },
    noImport: {
      preheader: "Quelques-unes suffisent pour voir où part votre argent.",
      heading: "Ajoutez vos premières transactions",
      intro: (brand) => `${brand} ne contient encore aucune de vos transactions. Dès les premières, vous verrez où part votre argent.`,
      cta: "Commencer",
    },
    last: "C’est le dernier rappel que nous vous enverrons à ce sujet.",
    reply: "Qu’est-ce qui vous a posé problème ? Répondez à cet e-mail pour nous le dire : nous lisons chaque message.",
    footer: (brand) => `Vous recevez cet e-mail car vous avez créé un compte ${brand} qui ne contient encore aucune de vos transactions.`,
  },
  de: {
    subject: (brand) => `Ihre Transaktionen sind noch nicht in ${brand}`,
    withImport: {
      preheader: "Ein Kontoauszug Ihrer Bank genügt für den Anfang.",
      heading: "Beginnen Sie mit einem Kontoauszug",
      intro: (brand) => `In ${brand} sind noch keine Ihrer Transaktionen. Für den Anfang müssen Sie Ihre Bank nicht verbinden: Laden Sie einen Kontoauszug von der Website Ihrer Bank herunter und importieren Sie ihn.`,
      cta: "Kontoauszug importieren",
    },
    noImport: {
      preheader: "Schon wenige zeigen, wohin Ihr Geld fließt.",
      heading: "Fügen Sie Ihre ersten Transaktionen hinzu",
      intro: (brand) => `In ${brand} sind noch keine Ihrer Transaktionen. Schon nach den ersten sehen Sie, wohin Ihr Geld fließt.`,
      cta: "Jetzt beginnen",
    },
    last: "Das ist unsere letzte Erinnerung dazu.",
    reply: "Was hat Sie aufgehalten? Antworten Sie auf diese E-Mail und schreiben Sie es uns: Wir lesen jede Nachricht.",
    footer: (brand) => `Sie erhalten diese E-Mail, weil Sie sich bei ${brand} registriert haben und dort noch keine Ihrer Transaktionen sind.`,
  },
};

const leadCopy = ({ importUrl, language }: Pick<LastActivationNudgeEmailProps, "importUrl" | "language">): LeadCopy =>
  importUrl ? COPY[language].withImport : COPY[language].noImport;

export const getLastActivationNudgeSubject = (props: Pick<LastActivationNudgeEmailProps, "brandName" | "language">) =>
  COPY[props.language].subject(resolveBrandName(props.brandName));
export const getLastActivationNudgePreheader = (props: Pick<LastActivationNudgeEmailProps, "importUrl" | "language">) => leadCopy(props).preheader;

/**
 * Leads with importing a statement where the server can import files, then the other ways in, which
 * the first reminder's templates name (their copy is used as it is), and says that it is the last
 * reminder. Notification mail (tips to get started): its unsubscribe turns off that kind only. It
 * asks what stopped them only when the server has an inbox that reads replies (`replyEnabled`).
 */
export default function LastActivationNudgeEmail(props: LastActivationNudgeEmailProps) {
  const t = COPY[props.language];
  const lead = leadCopy(props);
  const firstAccount = FIRST_ACCOUNT_COPY[props.language];
  const firstTransactions = FIRST_TRANSACTIONS_COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const steps = [
    { ...firstTransactions.import, url: props.importUrl },
    { ...firstTransactions.add, url: props.addUrl },
    { ...firstAccount.connect, url: props.connectUrl },
    { ...firstAccount.manual, url: props.manualUrl },
  ].flatMap(({ detail, label, url }) => (url ? [{ detail, href: campaignUrl(url, "activation_last_reminder"), label }] : []));

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={lead.preheader}
      firstName={props.firstName}
      heading={lead.heading}
      body={[lead.intro(brand), props.replyEnabled ? `${t.last} ${t.reply}` : t.last]}
      steps={steps}
      ctaLabel={lead.cta}
      ctaUrl={campaignUrl(props.ctaUrl, "activation_last_reminder")}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: firstAccount.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    />
  );
}
