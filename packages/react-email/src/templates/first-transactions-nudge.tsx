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
  alternative: string;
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
    subject: "Start with one transaction",
    preheader: "Your account is already selected. No bank connection needed.",
    heading: "What did you last pay for?",
    intro: (brand) => `Add a recent expense to the account you created in ${brand}. Enter the amount, check the date and save.`,
    import: { label: "Import a statement", detail: "A CSV or PDF from your bank's website brings in many at once." },
    add: { label: "Add a transaction", detail: "Type one in by hand, in a few seconds." },
    reply: "Stuck, or missing something? Reply to this email: we read every message.",
    cta: "Add my first transaction",
    alternative: "Or import a statement from your files",
    footer: (brand) => `You're receiving this because you created a ${brand} account and haven't added a transaction to it yet.`,
    unsubscribe: "Unsubscribe from tips to get started",
  },
  pt: {
    subject: "Começa com uma transação",
    preheader: "A conta já está selecionada. Não precisas de ligar o banco.",
    heading: "Qual foi a tua última despesa?",
    intro: (brand) => `Adiciona uma despesa recente à conta que criaste no ${brand}. Introduz o valor, confirma a data e guarda.`,
    import: { label: "Importa um extrato", detail: "Um CSV ou PDF do site do teu banco traz muitas de uma vez." },
    add: { label: "Adiciona uma transação", detail: "Escreve-a à mão, em poucos segundos." },
    reply: "Ficaste com dúvidas, ou falta alguma coisa? Responde a este email: lemos todas as mensagens.",
    cta: "Adicionar a primeira transação",
    alternative: "Ou importar um extrato dos teus ficheiros",
    footer: (brand) => `Recebes este email porque criaste uma conta ${brand} e ainda não lhe adicionaste nenhuma transação.`,
    unsubscribe: "Deixar de receber dicas para começar",
  },
  es: {
    subject: "Empieza con una transacción",
    preheader: "Tu cuenta ya está seleccionada. No necesitas conectar el banco.",
    heading: "¿Cuál fue tu último gasto?",
    intro: (brand) => `Añade un gasto reciente a la cuenta que creaste en ${brand}. Introduce el importe, comprueba la fecha y guarda la transacción.`,
    import: { label: "Importa un extracto", detail: "Un CSV o PDF de la web de tu banco trae muchas de una vez." },
    add: { label: "Añade una transacción", detail: "Escríbela a mano, en pocos segundos." },
    reply: "¿Te has atascado o echas algo en falta? Responde a este correo: leemos todos los mensajes.",
    cta: "Añadir mi primera transacción",
    alternative: "O importar un extracto de tus archivos",
    footer: (brand) => `Recibes este correo porque creaste una cuenta de ${brand} y todavía no le has añadido ninguna transacción.`,
    unsubscribe: "Dejar de recibir consejos para empezar",
  },
  it: {
    subject: "Inizia con una transazione",
    preheader: "Il conto è già selezionato. Non serve collegare la banca.",
    heading: "Qual è stata la tua ultima spesa?",
    intro: (brand) => `Aggiungi una spesa recente al conto che hai creato su ${brand}. Inserisci l’importo, controlla la data e salva.`,
    import: { label: "Importa un estratto conto", detail: "Un CSV o un PDF dal sito della tua banca ne porta molte in una volta." },
    add: { label: "Aggiungi una transazione", detail: "Scrivila a mano, in pochi secondi." },
    reply: "Qualcosa non è chiaro o ti manca qualcosa? Rispondi a questa email: leggiamo ogni messaggio.",
    cta: "Aggiungi la prima transazione",
    alternative: "Oppure importa un estratto conto dai tuoi file",
    footer: (brand) => `Ricevi questa email perché hai creato un account ${brand} e non hai ancora aggiunto nessuna transazione.`,
    unsubscribe: "Annulla l'iscrizione ai consigli per iniziare",
  },
  fr: {
    subject: "Commencez par une transaction",
    preheader: "Votre compte est déjà sélectionné. Vous pouvez commencer sans connecter votre banque.",
    heading: "Quelle était votre dernière dépense ?",
    intro: (brand) => `Ajoutez une dépense récente au compte que vous avez créé dans ${brand}. Saisissez le montant, vérifiez la date et enregistrez la transaction.`,
    import: { label: "Importer un relevé", detail: "Un fichier CSV ou PDF de votre banque, pour en ajouter beaucoup d’un coup." },
    add: { label: "Ajouter une transaction", detail: "À la main, en quelques secondes." },
    reply: "Un problème, ou une fonction qui vous manque ? Répondez à cet e-mail : nous lisons chaque message.",
    cta: "Ajouter ma première transaction",
    alternative: "Ou importer un relevé depuis vos fichiers",
    footer: (brand) => `Vous recevez cet e-mail car vous avez créé un compte ${brand} et n’y avez pas encore ajouté de transaction.`,
    unsubscribe: "Se désabonner des conseils de prise en main",
  },
  de: {
    subject: "Beginnen Sie mit einer Transaktion",
    preheader: "Ihr Konto ist schon ausgewählt. Eine Bankanbindung ist nicht nötig.",
    heading: "Wofür haben Sie zuletzt bezahlt?",
    intro: (brand) => `Fügen Sie dem Konto, das Sie in ${brand} erstellt haben, eine aktuelle Ausgabe hinzu. Geben Sie den Betrag ein, prüfen Sie das Datum und speichern Sie.`,
    import: { label: "Kontoauszug importieren", detail: "Mit einer CSV- oder PDF-Datei von der Website Ihrer Bank fügen Sie viele Transaktionen auf einmal hinzu." },
    add: { label: "Transaktion hinzufügen", detail: "In wenigen Sekunden von Hand eingegeben." },
    reply: "Kommen Sie nicht weiter, oder fehlt Ihnen etwas? Antworten Sie auf diese E-Mail: Wir lesen jede Nachricht.",
    cta: "Erste Transaktion hinzufügen",
    alternative: "Oder einen Kontoauszug aus Ihren Dateien importieren",
    footer: (brand) => `Sie erhalten diese E-Mail, weil Sie ein Konto in ${brand} erstellt und noch keine Transaktion hinzugefügt haben.`,
    unsubscribe: "Tipps für den Einstieg abbestellen",
  },
};

export const getFirstTransactionsNudgeSubject = (props: Pick<FirstTransactionsNudgeEmailProps, "language">) => COPY[props.language].subject;
export const getFirstTransactionsNudgePreheader = (props: Pick<FirstTransactionsNudgeEmailProps, "language">) => COPY[props.language].preheader;

/**
 * The activation nudge's variant for accounts added by hand that hold no transaction yet, sent
 * instead of the first-account one. The button starts a transaction on that account. The optional
 * alternative opens the same account's import. Notification mail (tips to get started): its unsubscribe turns off that kind only. The
 * sentence inviting a reply appears only when the server has an inbox that reads replies
 * (`replyEnabled`).
 */
export default function FirstTransactionsNudgeEmail(props: FirstTransactionsNudgeEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const body = [t.intro(brand), ...(props.replyEnabled ? [t.reply] : [])];

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={t.preheader}
      firstName={props.firstName}
      heading={t.heading}
      body={body}
      alternative={props.importUrl ? { label: t.alternative, href: campaignUrl(props.importUrl, "activation_first_transactions") } : undefined}
      ctaLabel={t.cta}
      ctaUrl={campaignUrl(props.addUrl, "activation_first_transactions")}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    />
  );
}
