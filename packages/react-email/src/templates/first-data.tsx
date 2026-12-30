import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import { formatLongDate, INTL_LOCALE } from "../format";
import type { EmailDate, TransactionalEmailLanguage } from "../types";

/** The one email about a person's first bank sync or import: what arrived, and one next step. */
export interface FirstDataEmailProps {
  /** Where the transactions arrived: bank or cash accounts, or investment portfolios. */
  arrivedIn: "accounts" | "portfolios";
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  /** What the button opens, which its words name: the new transactions (the default), or the portfolio they are in. */
  ctaShows?: "portfolio" | "transactions";
  /** Absolute link for the button. */
  ctaUrl: string;
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** How many accounts or portfolios (`arrivedIn`) the transactions are in. */
  places: number;
  /**
   * True when replies reach someone who reads them (the server has a support inbox, which the API
   * sets as the reply-to); adds the sentence inviting a reply.
   */
  replyEnabled?: boolean;
  /** Absolute link to the notification settings. */
  settingsUrl: string;
  /** The date of the oldest transaction that arrived. */
  since: EmailDate;
  /** How many transactions arrived. */
  transactions: number;
  /** Absolute link to the unsubscribe page for tips to get started only (its token is also sent as List-Unsubscribe). */
  unsubscribeUrl: string;
}

interface Arrival {
  brand: string;
  /** The number of accounts or portfolios. */
  places: number;
  since: string;
  /** The number of transactions, and as it is written in the language. */
  transactions: number;
  written: string;
}

interface KindCopy {
  arrived: (arrival: Arrival) => string;
  nextStep: string;
  preheader: string;
  subject: string;
}

interface LanguageCopy {
  accounts: KindCopy;
  cta: string;
  ctaPortfolio: string;
  footer: (brand: string) => string;
  heading: string;
  once: string;
  portfolios: KindCopy;
  reply: string;
  unsubscribe: string;
}

const count = (value: number, one: string, other: string, written = String(value)) => `${written} ${value === 1 ? one : other}`;

/** French needs its own sentence for a single transaction: "la plus ancienne" has nothing to compare. */
const frenchArrival = (brand: string, transactions: number, written: string, places: string, since: string) =>
  transactions === 1
    ? `1 transaction a été ajoutée dans ${brand}. Elle date du ${since}.`
    : `${written} transactions de ${places} ont été ajoutées dans ${brand}. La plus ancienne date du ${since}.`;

/** German too: "die älteste" has nothing to compare, and the verb follows the number. */
const germanArrival = (brand: string, transactions: number, written: string, places: string, since: string) =>
  transactions === 1
    ? `1 Transaktion vom ${since} ist in ${brand} angekommen.`
    : `${written} Transaktionen aus ${places} sind in ${brand} angekommen. Die älteste ist vom ${since}.`;

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    accounts: {
      subject: "Your first transactions are in",
      preheader: "See what arrived, and check the categories.",
      arrived: ({ brand, places, since, transactions, written }) =>
        `${count(transactions, "transaction", "transactions", written)} from ${count(places, "account", "accounts")} arrived in ${brand}, going back to ${since}.`,
      nextStep: "The next step is to look through them and correct any category that seems wrong: your reports and budgets follow those categories.",
    },
    portfolios: {
      subject: "Your first investment transactions are in",
      preheader: "See what arrived, and check that nothing is missing.",
      arrived: ({ brand, places, since, transactions, written }) =>
        `${count(transactions, "transaction", "transactions", written)} in ${count(places, "portfolio", "portfolios")} arrived in ${brand}, going back to ${since}.`,
      nextStep: "The next step is to check that nothing is missing: your holdings and returns are worked out from them.",
    },
    heading: "Your transactions have arrived",
    once: "We only send this email once.",
    reply: "Does something look wrong? Reply to this email: we read every message.",
    cta: "See your transactions",
    ctaPortfolio: "See your portfolio",
    footer: (brand) => `You're receiving this because your first bank sync or import in ${brand} brought in transactions.`,
    unsubscribe: "Unsubscribe from tips to get started",
  },
  pt: {
    accounts: {
      subject: "As tuas primeiras transações já chegaram",
      preheader: "Vê o que chegou e confirma as categorias.",
      arrived: ({ brand, places, since, transactions, written }) =>
        `${transactions === 1 ? "Chegou" : "Chegaram"} ao ${brand} ${count(transactions, "transação", "transações", written)} de ${count(places, "conta", "contas")}, desde ${since}.`,
      nextStep: "O próximo passo é percorrê-las e corrigir alguma categoria que te pareça errada: os teus relatórios e orçamentos seguem essas categorias.",
    },
    portfolios: {
      subject: "As tuas primeiras transações de investimento já chegaram",
      preheader: "Vê o que chegou e confirma que não falta nada.",
      arrived: ({ brand, places, since, transactions, written }) =>
        `${transactions === 1 ? "Chegou" : "Chegaram"} ao ${brand} ${count(transactions, "transação", "transações", written)} de ${count(places, "carteira", "carteiras")}, desde ${since}.`,
      nextStep: "O próximo passo é confirmar que não falta nada: as tuas posições e a rentabilidade são calculadas a partir delas.",
    },
    heading: "As tuas transações chegaram",
    once: "Só enviamos este email uma vez.",
    reply: "Alguma coisa não parece certa? Responde a este email: lemos todas as mensagens.",
    cta: "Ver as transações",
    ctaPortfolio: "Ver a carteira",
    footer: (brand) => `Recebes este email porque a tua primeira sincronização bancária ou importação no ${brand} trouxe transações.`,
    unsubscribe: "Deixar de receber dicas para começar",
  },
  es: {
    accounts: {
      subject: "Tus primeras transacciones ya han llegado",
      preheader: "Mira lo que ha llegado y revisa las categorías.",
      arrived: ({ brand, places, since, transactions, written }) =>
        `${transactions === 1 ? "Ha llegado" : "Han llegado"} a ${brand} ${count(transactions, "transacción", "transacciones", written)} de ${count(places, "cuenta", "cuentas")}, desde el ${since}.`,
      nextStep: "El siguiente paso es echarles un vistazo y corregir cualquier categoría que te parezca incorrecta: tus informes y presupuestos siguen esas categorías.",
    },
    portfolios: {
      subject: "Tus primeras transacciones de inversión ya han llegado",
      preheader: "Mira lo que ha llegado y comprueba que no falta nada.",
      arrived: ({ brand, places, since, transactions, written }) =>
        `${transactions === 1 ? "Ha llegado" : "Han llegado"} a ${brand} ${count(transactions, "transacción", "transacciones", written)} de ${count(places, "cartera", "carteras")}, desde el ${since}.`,
      nextStep: "El siguiente paso es comprobar que no falta nada: tus posiciones y tu rentabilidad se calculan a partir de ellas.",
    },
    heading: "Tus transacciones han llegado",
    once: "Solo enviamos este correo una vez.",
    reply: "¿Hay algo que no cuadra? Responde a este correo: leemos todos los mensajes.",
    cta: "Ver las transacciones",
    ctaPortfolio: "Ver la cartera",
    footer: (brand) => `Recibes este correo porque tu primera sincronización bancaria o importación en ${brand} trajo transacciones.`,
    unsubscribe: "Dejar de recibir consejos para empezar",
  },
  it: {
    // The date stands on its own: "dal 7" but "dall'8" would make the article follow the day.
    accounts: {
      subject: "Le tue prime transazioni sono arrivate",
      preheader: "Guarda cosa è arrivato e controlla le categorie.",
      arrived: ({ brand, places, since, transactions, written }) =>
        `Su ${brand} ${transactions === 1 ? "è arrivata" : "sono arrivate"} ${count(transactions, "transazione", "transazioni", written)} da ${count(places, "conto", "conti")}. La prima transazione: ${since}.`,
      nextStep: "Il prossimo passo è scorrerle e correggere le categorie che ti sembrano sbagliate: report e budget seguono quelle categorie.",
    },
    portfolios: {
      subject: "Le tue prime transazioni di investimento sono arrivate",
      preheader: "Guarda cosa è arrivato e controlla che non manchi nulla.",
      arrived: ({ brand, places, since, transactions, written }) =>
        `Su ${brand} ${transactions === 1 ? "è arrivata" : "sono arrivate"} ${count(transactions, "transazione", "transazioni", written)} in ${count(places, "portafoglio", "portafogli")}. La prima transazione: ${since}.`,
      nextStep: "Il prossimo passo è controllare che non manchi nulla: posizioni e rendimenti si calcolano a partire da queste transazioni.",
    },
    heading: "Le tue transazioni sono arrivate",
    once: "Inviamo questa email una sola volta.",
    reply: "Qualcosa non torna? Rispondi a questa email: leggiamo ogni messaggio.",
    cta: "Vedi le transazioni",
    ctaPortfolio: "Vedi il portafoglio",
    footer: (brand) => `Ricevi questa email perché la tua prima sincronizzazione bancaria o importazione su ${brand} ha portato delle transazioni.`,
    unsubscribe: "Annulla l'iscrizione ai consigli per iniziare",
  },
  fr: {
    accounts: {
      subject: "Vos premières transactions sont arrivées",
      preheader: "Parcourez vos transactions et vérifiez leurs catégories.",
      arrived: ({ brand, places, since, transactions, written }) =>
        frenchArrival(brand, transactions, written, count(places, "compte", "comptes"), since),
      nextStep: "Prochaine étape : parcourez-les et corrigez les catégories qui vous semblent incorrectes. Vos rapports et vos budgets en dépendent.",
    },
    portfolios: {
      subject: "Vos premières transactions d’investissement sont arrivées",
      preheader: "Parcourez vos transactions et vérifiez qu’il ne manque rien.",
      arrived: ({ brand, places, since, transactions, written }) =>
        frenchArrival(brand, transactions, written, count(places, "portefeuille", "portefeuilles"), since),
      nextStep: "Prochaine étape : vérifiez qu’il ne manque rien. Vos positions et vos rendements sont calculés à partir de ces transactions.",
    },
    heading: "Vos transactions sont arrivées",
    once: "Nous n’envoyons cet e-mail qu’une seule fois.",
    reply: "Quelque chose vous semble incorrect ? Répondez à cet e-mail : nous lisons chaque message.",
    cta: "Voir vos transactions",
    ctaPortfolio: "Voir votre portefeuille",
    footer: (brand) => `Vous recevez cet e-mail car votre première synchronisation bancaire ou votre premier import dans ${brand} a apporté des transactions.`,
    unsubscribe: "Se désabonner des conseils de prise en main",
  },
  de: {
    accounts: {
      subject: "Ihre ersten Transaktionen sind da",
      preheader: "Sehen Sie nach, was angekommen ist, und prüfen Sie die Kategorien.",
      arrived: ({ brand, places, since, transactions, written }) =>
        germanArrival(brand, transactions, written, count(places, "Konto", "Konten"), since),
      nextStep: "Gehen Sie als Nächstes die Transaktionen durch und korrigieren Sie Kategorien, die nicht stimmen: Ihre Berichte und Budgets richten sich danach.",
    },
    portfolios: {
      subject: "Die ersten Transaktionen in Ihrem Portfolio sind da",
      preheader: "Sehen Sie nach, was angekommen ist und ob etwas fehlt.",
      arrived: ({ brand, places, since, transactions, written }) =>
        germanArrival(brand, transactions, written, count(places, "Portfolio", "Portfolios"), since),
      nextStep: "Prüfen Sie als Nächstes, ob etwas fehlt: Ihre Positionen und Renditen werden aus diesen Transaktionen berechnet.",
    },
    heading: "Ihre Transaktionen sind da",
    once: "Wir senden diese E-Mail nur einmal.",
    reply: "Stimmt etwas nicht? Antworten Sie auf diese E-Mail: Wir lesen jede Nachricht.",
    cta: "Transaktionen ansehen",
    ctaPortfolio: "Portfolio ansehen",
    footer: (brand) => `Sie erhalten diese E-Mail, weil mit Ihrer ersten Banksynchronisierung oder Ihrem ersten Import in ${brand} Transaktionen angekommen sind.`,
    unsubscribe: "Tipps für den Einstieg abbestellen",
  },
};

export const getFirstDataSubject = (props: Pick<FirstDataEmailProps, "arrivedIn" | "language">) => COPY[props.language][props.arrivedIn].subject;
export const getFirstDataPreheader = (props: Pick<FirstDataEmailProps, "arrivedIn" | "language">) => COPY[props.language][props.arrivedIn].preheader;

/**
 * Sent once, after a person's first bank sync or import that brought transactions, when they are no
 * longer in the app: how many arrived, in how many accounts (or portfolios) and since when, and one
 * button to them. Never an amount or a balance. Notification mail (tips to get started): its
 * unsubscribe turns off that kind only. The sentence inviting a reply appears only when the server
 * has an inbox that reads replies (`replyEnabled`).
 */
export default function FirstDataEmail(props: FirstDataEmailProps) {
  const t = COPY[props.language];
  const kind = t[props.arrivedIn];
  const brand = resolveBrandName(props.brandName);
  const arrived = kind.arrived({
    brand,
    places: props.places,
    since: formatLongDate(props.since, props.language),
    transactions: props.transactions,
    written: new Intl.NumberFormat(INTL_LOCALE[props.language]).format(props.transactions),
  });

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={kind.preheader}
      firstName={props.firstName}
      heading={t.heading}
      body={[arrived, kind.nextStep, props.replyEnabled ? `${t.once} ${t.reply}` : t.once]}
      ctaLabel={props.ctaShows === "portfolio" ? t.ctaPortfolio : t.cta}
      ctaUrl={campaignUrl(props.ctaUrl, "first_data")}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    />
  );
}
