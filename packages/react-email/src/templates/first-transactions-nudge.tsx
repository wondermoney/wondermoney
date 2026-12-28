import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { TransactionalEmailLanguage } from "../types";

/**
 * The activation nudge for a household whose accounts are all added by hand and still empty: the
 * first of two reminders, about an hour after sign-up, with the ways to put the first transactions in.
 */
export interface FirstTransactionsNudgeEmailProps {
  /** Absolute link that opens the empty account and starts adding a transaction there. */
  addUrl: string;
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  /** Absolute link for the button: the empty account's page, which offers every way in. */
  ctaUrl: string;
  firstName?: string;
  /** Absolute link that opens the empty account and starts a statement import there; omitted when the server cannot import files, which drops that step. */
  importUrl?: string;
  language: TransactionalEmailLanguage;
  /**
   * True when replies reach someone who reads them (the server has a support inbox, which the API
   * sets as the reply-to); adds the sentence inviting a reply.
   */
  replyEnabled?: boolean;
  /** Absolute link to the notification settings. */
  settingsUrl: string;
  /** Absolute link to the unsubscribe page for tips to get started only (its token is also sent as List-Unsubscribe). */
  unsubscribeUrl: string;
}

interface Step {
  detail: string;
  label: string;
}

interface LanguageCopy {
  add: Step;
  cta: string;
  footer: (brand: string) => string;
  heading: string;
  import: Step;
  intro: (brand: string) => string;
  preheader: string;
  reply: string;
  subject: string;
  unsubscribe: string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: "Your account is waiting for its first transactions",
    preheader: "A few transactions, and you'll see where your money goes.",
    heading: "Add your first transactions",
    intro: (brand) => `You have an account in ${brand} with no transactions yet. Once a few are in, your spending, budgets and reports take shape. Pick whichever way suits you:`,
    import: { label: "Import a statement", detail: "A CSV or PDF from your bank's website brings in many at once." },
    add: { label: "Add a transaction", detail: "Type one in by hand, in a few seconds." },
    reply: "Stuck, or missing something? Reply to this email: we read every message.",
    cta: "Open your account",
    footer: (brand) => `You're receiving this because you created a ${brand} account and haven't added a transaction to it yet.`,
    unsubscribe: "Unsubscribe from tips to get started",
  },
  pt: {
    subject: "A tua conta está à espera das primeiras transações",
    preheader: "Com algumas transações, vês para onde vai o teu dinheiro.",
    heading: "Adiciona as tuas primeiras transações",
    intro: (brand) => `Tens uma conta no ${brand} ainda sem transações. Assim que tiver algumas, os teus gastos, orçamentos e relatórios ganham forma. Escolhe a forma que te der mais jeito:`,
    import: { label: "Importa um extrato", detail: "Um CSV ou PDF do site do teu banco traz muitas de uma vez." },
    add: { label: "Adiciona uma transação", detail: "Escreve-a à mão, em poucos segundos." },
    reply: "Ficaste com dúvidas, ou falta alguma coisa? Responde a este email: lemos todas as mensagens.",
    cta: "Abrir a conta",
    footer: (brand) => `Recebes este email porque criaste uma conta ${brand} e ainda não lhe adicionaste nenhuma transação.`,
    unsubscribe: "Deixar de receber dicas para começar",
  },
  es: {
    subject: "Tu cuenta está esperando sus primeras transacciones",
    preheader: "Con unas pocas transacciones, verás adónde va tu dinero.",
    heading: "Añade tus primeras transacciones",
    intro: (brand) => `Tienes una cuenta en ${brand} que todavía no tiene transacciones. En cuanto tenga unas pocas, tus gastos, presupuestos e informes toman forma. Elige la forma que mejor te venga:`,
    import: { label: "Importa un extracto", detail: "Un CSV o PDF de la web de tu banco trae muchas de una vez." },
    add: { label: "Añade una transacción", detail: "Escríbela a mano, en pocos segundos." },
    reply: "¿Te has atascado o echas algo en falta? Responde a este correo: leemos todos los mensajes.",
    cta: "Abrir la cuenta",
    footer: (brand) => `Recibes este correo porque creaste una cuenta de ${brand} y todavía no le has añadido ninguna transacción.`,
    unsubscribe: "Dejar de recibir consejos para empezar",
  },
  it: {
    subject: "Il tuo conto aspetta le prime transazioni",
    preheader: "Con qualche transazione, vedrai dove vanno i tuoi soldi.",
    heading: "Aggiungi le tue prime transazioni",
    intro: (brand) => `Hai un conto su ${brand} che non ha ancora transazioni. Appena ne aggiungi qualcuna, spese, budget e report prendono forma. Scegli il modo che preferisci:`,
    import: { label: "Importa un estratto conto", detail: "Un CSV o un PDF dal sito della tua banca ne porta molte in una volta." },
    add: { label: "Aggiungi una transazione", detail: "Scrivila a mano, in pochi secondi." },
    reply: "Qualcosa non è chiaro o ti manca qualcosa? Rispondi a questa email: leggiamo ogni messaggio.",
    cta: "Apri il conto",
    footer: (brand) => `Ricevi questa email perché hai creato un account ${brand} e non hai ancora aggiunto nessuna transazione.`,
    unsubscribe: "Annulla l'iscrizione ai consigli per iniziare",
  },
  fr: {
    subject: "Votre compte attend ses premières transactions",
    preheader: "Quelques transactions, et vous verrez où part votre argent.",
    heading: "Ajoutez vos premières transactions",
    intro: (brand) => `Votre compte dans ${brand} ne contient encore aucune transaction. Avec les premières, vos dépenses, vos budgets et vos rapports prennent forme. Choisissez la méthode qui vous convient :`,
    import: { label: "Importer un relevé", detail: "Un fichier CSV ou PDF de votre banque, pour en ajouter beaucoup d’un coup." },
    add: { label: "Ajouter une transaction", detail: "À la main, en quelques secondes." },
    reply: "Un problème, ou une fonction qui vous manque ? Répondez à cet e-mail : nous lisons chaque message.",
    cta: "Ouvrir votre compte",
    footer: (brand) => `Vous recevez cet e-mail car vous avez créé un compte ${brand} et n’y avez pas encore ajouté de transaction.`,
    unsubscribe: "Se désabonner des conseils de prise en main",
  },
};

export const getFirstTransactionsNudgeSubject = (props: Pick<FirstTransactionsNudgeEmailProps, "language">) => COPY[props.language].subject;
export const getFirstTransactionsNudgePreheader = (props: Pick<FirstTransactionsNudgeEmailProps, "language">) => COPY[props.language].preheader;

/**
 * The activation nudge's variant for accounts added by hand that hold no transaction yet, sent
 * instead of the first-account one: import a statement (only when the server can import files) or
 * add a transaction, each opening the empty account's page where that starts, and one button to
 * that page. Notification mail (tips to get started): its unsubscribe turns off that kind only. The
 * sentence inviting a reply appears only when the server has an inbox that reads replies
 * (`replyEnabled`).
 */
export default function FirstTransactionsNudgeEmail(props: FirstTransactionsNudgeEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const steps = [
    ...(props.importUrl ? [{ ...t.import, href: campaignUrl(props.importUrl, "activation_first_transactions") }] : []),
    { ...t.add, href: campaignUrl(props.addUrl, "activation_first_transactions") },
  ];
  const body = [t.intro(brand), ...(props.replyEnabled ? [t.reply] : [])];

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={t.preheader}
      firstName={props.firstName}
      heading={t.heading}
      body={body}
      steps={steps}
      ctaLabel={t.cta}
      ctaUrl={campaignUrl(props.ctaUrl, "activation_first_transactions")}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    />
  );
}
