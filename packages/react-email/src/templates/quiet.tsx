import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import { INTL_LOCALE } from "../format";
import type { TransactionalEmailLanguage } from "../types";

/** What arrived in the accounts of someone who has not used the app for some weeks. */
export interface QuietEmailProps {
  /** How many of the person's own accounts the new transactions are in. */
  accounts: number;
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  /** Absolute link for the button, to the new transactions. */
  ctaUrl: string;
  firstName?: string;
  language: TransactionalEmailLanguage;
  /**
   * True when replies reach someone who reads them (the server has a support inbox, which the API
   * sets as the reply-to); adds the sentence inviting a reply.
   */
  replyEnabled?: boolean;
  /** Absolute link to the notification settings. */
  settingsUrl: string;
  /** How many transactions arrived since the person last used the app. */
  transactions: number;
  /** Absolute link to the unsubscribe page for tips to get started only (its token is also sent as List-Unsubscribe). */
  unsubscribeUrl: string;
}

interface News {
  accounts: number;
  brand: string;
  transactions: number;
  /** The number of transactions as it is written in the language. */
  written: string;
}

interface LanguageCopy {
  cta: string;
  footer: (brand: string) => string;
  heading: string;
  news: (news: News) => string;
  nextStep: string;
  preheader: string;
  reply: string;
  seldom: string;
  subject: string;
  unsubscribe: string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: "What's new in your accounts",
    preheader: "New transactions have arrived since your last visit.",
    heading: "While you were away",
    news: ({ accounts, brand, transactions, written }) =>
      `Since you last used ${brand}, ${written} new ${transactions === 1 ? "transaction has" : "transactions have"} arrived in ${accounts} of your accounts.`,
    nextStep: "Take a quick look and correct any category that seems wrong: your reports and budgets follow those categories.",
    seldom: "We send this email at most once every six months. To stop it, use the unsubscribe link below or your notification settings.",
    reply: "Is something not working for you? Reply to this email: we read every message.",
    cta: "See your transactions",
    footer: (brand) => `You're receiving this because you haven't used ${brand} for a few weeks.`,
    unsubscribe: "Unsubscribe from tips to get started",
  },
  pt: {
    subject: "O que há de novo nas tuas contas",
    preheader: "Chegaram transações novas desde a tua última visita.",
    heading: "Enquanto estiveste fora",
    news: ({ accounts, brand, transactions, written }) =>
      `Desde a última vez que usaste o ${brand}, ${transactions === 1 ? `chegou ${written} transação nova` : `chegaram ${written} transações novas`} a ${accounts} das tuas contas.`,
    nextStep: "Dá uma vista de olhos e corrige alguma categoria que te pareça errada: os teus relatórios e orçamentos seguem essas categorias.",
    seldom: "Enviamos este email, no máximo, uma vez a cada seis meses. Para deixares de o receber, usa a ligação abaixo ou as tuas definições de notificações.",
    reply: "Há alguma coisa que não esteja a funcionar para ti? Responde a este email: lemos todas as mensagens.",
    cta: "Ver as transações",
    footer: (brand) => `Recebes este email porque não usas o ${brand} há algumas semanas.`,
    unsubscribe: "Deixar de receber dicas para começar",
  },
  es: {
    subject: "Novedades en tus cuentas",
    preheader: "Han llegado transacciones nuevas desde tu última visita.",
    heading: "Mientras no estabas",
    news: ({ accounts, brand, transactions, written }) =>
      `Desde la última vez que usaste ${brand}, ${transactions === 1 ? `ha llegado ${written} transacción nueva` : `han llegado ${written} transacciones nuevas`} a ${accounts} de tus cuentas.`,
    nextStep: "Échales un vistazo y corrige cualquier categoría que te parezca incorrecta: tus informes y presupuestos siguen esas categorías.",
    seldom: "Enviamos este correo como máximo una vez cada seis meses. Para dejar de recibirlo, usa el enlace de abajo o tus ajustes de notificaciones.",
    reply: "¿Hay algo que no te funcione? Responde a este correo: leemos todos los mensajes.",
    cta: "Ver las transacciones",
    footer: (brand) => `Recibes este correo porque llevas unas semanas sin usar ${brand}.`,
    unsubscribe: "Dejar de recibir consejos para empezar",
  },
  it: {
    subject: "Le novità nei tuoi conti",
    preheader: "Sono arrivate nuove transazioni dalla tua ultima visita.",
    heading: "Mentre non c'eri",
    news: ({ accounts, brand, transactions, written }) =>
      `Dall'ultima volta che hai usato ${brand}, ${transactions === 1 ? `è arrivata ${written} nuova transazione` : `sono arrivate ${written} nuove transazioni`} in ${accounts} dei tuoi conti.`,
    nextStep: "Dai un'occhiata e correggi le categorie che ti sembrano sbagliate: report e budget seguono quelle categorie.",
    seldom: "Inviamo questa email al massimo una volta ogni sei mesi. Per non riceverla più, usa il link qui sotto o le tue impostazioni di notifica.",
    reply: "C'è qualcosa che non funziona per te? Rispondi a questa email: leggiamo ogni messaggio.",
    cta: "Vedi le transazioni",
    footer: (brand) => `Ricevi questa email perché non usi ${brand} da qualche settimana.`,
    unsubscribe: "Annulla l'iscrizione ai consigli per iniziare",
  },
  fr: {
    subject: "Du nouveau dans vos comptes",
    preheader: "De nouvelles transactions sont arrivées depuis votre dernière visite.",
    heading: "Pendant votre absence",
    news: ({ accounts, brand, transactions, written }) =>
      `Depuis votre dernière visite sur ${brand}, ${written} ${transactions === 1 ? "nouvelle transaction est arrivée" : "nouvelles transactions sont arrivées"} dans ${accounts === 1 ? "l’un" : accounts} de vos comptes.`,
    nextStep: "Jetez-y un œil et corrigez les catégories qui vous semblent incorrectes : vos rapports et vos budgets en dépendent.",
    seldom: "Nous envoyons cet e-mail au plus une fois tous les six mois. Pour ne plus le recevoir, utilisez le lien de désabonnement ci-dessous ou les réglages des notifications.",
    reply: "Quelque chose ne va pas ? Répondez à cet e-mail : nous lisons chaque message.",
    cta: "Voir vos transactions",
    footer: (brand) => `Vous recevez cet e-mail car vous n’avez pas utilisé ${brand} depuis quelques semaines.`,
    unsubscribe: "Se désabonner des conseils de prise en main",
  },
  de: {
    subject: "Neues in Ihren Konten",
    preheader: "Seit Ihrem letzten Besuch sind neue Transaktionen angekommen.",
    heading: "Während Ihrer Abwesenheit",
    news: ({ accounts, brand, transactions, written }) =>
      `Seit Ihrem letzten Besuch in ${brand} ${transactions === 1 ? "ist" : "sind"} ${written} ${transactions === 1 ? "neue Transaktion" : "neue Transaktionen"} in ${accounts === 1 ? "einem" : accounts} Ihrer Konten angekommen.`,
    nextStep: "Sehen Sie kurz nach und korrigieren Sie Kategorien, die nicht stimmen: Ihre Berichte und Budgets richten sich danach.",
    seldom: "Wir senden diese E-Mail höchstens einmal in sechs Monaten. Sie können sie mit dem Link unten oder in Ihren Benachrichtigungseinstellungen abbestellen.",
    reply: "Funktioniert etwas nicht? Antworten Sie auf diese E-Mail: Wir lesen jede Nachricht.",
    cta: "Transaktionen ansehen",
    footer: (brand) => `Sie erhalten diese E-Mail, weil Sie ${brand} seit einigen Wochen nicht genutzt haben.`,
    unsubscribe: "Tipps für den Einstieg abbestellen",
  },
};

export const getQuietSubject = (props: Pick<QuietEmailProps, "language">) => COPY[props.language].subject;
export const getQuietPreheader = (props: Pick<QuietEmailProps, "language">) => COPY[props.language].preheader;

/**
 * Sent to someone with data who has not used the app for three to five weeks, at most once in six
 * months: how many transactions are new in how many of their own accounts, and one button to them.
 * Never an amount, a balance, or the name of an account or merchant. Notification mail (tips to
 * get started): its unsubscribe turns off that kind only. The sentence inviting a reply appears
 * only when the server has an inbox that reads replies (`replyEnabled`).
 */
export default function QuietEmail(props: QuietEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const news = t.news({
    accounts: props.accounts,
    brand,
    transactions: props.transactions,
    written: new Intl.NumberFormat(INTL_LOCALE[props.language]).format(props.transactions),
  });

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={t.preheader}
      firstName={props.firstName}
      heading={t.heading}
      body={[news, t.nextStep, ...(props.replyEnabled ? [t.reply] : []), t.seldom]}
      ctaLabel={t.cta}
      ctaUrl={campaignUrl(props.ctaUrl, "while_away")}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    />
  );
}
