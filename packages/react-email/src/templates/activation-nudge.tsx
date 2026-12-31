import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { TransactionalEmailLanguage } from "../types";

/** The first of two reminders, about an hour after sign-up, to an account that has not added a financial account yet. */
export interface ActivationNudgeEmailProps {
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  /** Absolute link that starts connecting a bank in the web app. */
  connectUrl: string;
  /** Absolute link for the button: the app's home, which offers the three ways in. */
  ctaUrl: string;
  firstName?: string;
  /** Absolute link that starts a statement import; omitted when the server cannot import files, which drops that step. */
  importUrl?: string;
  language: TransactionalEmailLanguage;
  /** Absolute link that starts adding an account by hand. */
  manualUrl: string;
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
  connect: Step;
  cta: string;
  footer: (brand: string) => string;
  free: (brand: string) => string;
  heading: string;
  import: Step;
  intro: (brand: string) => string;
  manual: Step;
  preheader: string;
  reply: string;
  subject: (brand: string) => string;
  unsubscribe: string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: (brand) => `Add your first account to ${brand}`,
    preheader: "Three ways to start. Pick whichever suits you.",
    heading: "Just your first account to go",
    intro: (brand) => `Add your first account to ${brand} to see what comes in and what goes out. If you started with a calculator or guide, you can compare your plan with a month of spending.`,
    connect: { label: "Connect your bank", detail: "Transactions arrive on their own, every day." },
    import: { label: "Import a statement", detail: "A CSV or PDF from your bank's website." },
    manual: { label: "Add an account by hand", detail: "For cash, or a bank that isn't supported yet." },
    free: (brand) => `${brand} is free, with no ads and no paid plan, and it's built with the feedback of the people who use it.`,
    reply: "Stuck, or missing something? Reply to this email: we read every message.",
    cta: "Add your first account",
    footer: (brand) => `You're receiving this because you created a ${brand} account and haven't added an account to it yet.`,
    unsubscribe: "Unsubscribe from tips to get started",
  },
  pt: {
    subject: (brand) => `Adiciona a tua primeira conta ao ${brand}`,
    preheader: "Três formas de começar. Escolhe a que te der mais jeito.",
    heading: "Falta só a tua primeira conta",
    intro: (brand) => `Adiciona a tua primeira conta ao ${brand} para veres quanto entra e quanto sai. Se começaste com uma calculadora ou um guia, podes comparar o teu plano com os gastos de um mês.`,
    connect: { label: "Liga o teu banco", detail: "Os movimentos chegam sozinhos, todos os dias." },
    import: { label: "Importa um extrato", detail: "Um CSV ou PDF do site do teu banco." },
    manual: { label: "Cria uma conta à mão", detail: "Para dinheiro, ou um banco que ainda não é suportado." },
    free: (brand) => `O ${brand} é gratuito, sem anúncios nem planos pagos, e é feito com as sugestões de quem o usa.`,
    reply: "Ficaste com dúvidas, ou falta alguma coisa? Responde a este email: lemos todas as mensagens.",
    cta: "Adicionar a primeira conta",
    footer: (brand) => `Recebes este email porque criaste uma conta ${brand} e ainda não lhe adicionaste nenhuma conta.`,
    unsubscribe: "Deixar de receber dicas para começar",
  },
  es: {
    subject: (brand) => `Añade tu primera cuenta a ${brand}`,
    preheader: "Tres formas de empezar. Elige la que mejor te venga.",
    heading: "Solo falta tu primera cuenta",
    intro: (brand) => `Añade tu primera cuenta a ${brand} para ver cuánto entra y cuánto sale. Si empezaste con una calculadora o una guía, puedes comparar tu plan con los gastos de un mes.`,
    connect: { label: "Conecta tu banco", detail: "Los movimientos llegan solos, cada día." },
    import: { label: "Importa un extracto", detail: "Un CSV o PDF de la web de tu banco." },
    manual: { label: "Añade una cuenta a mano", detail: "Para el efectivo, o un banco que todavía no es compatible." },
    free: (brand) => `${brand} es gratuito, sin anuncios ni planes de pago, y se hace con las sugerencias de quienes lo usan.`,
    reply: "¿Te has atascado o echas algo en falta? Responde a este correo: leemos todos los mensajes.",
    cta: "Añadir tu primera cuenta",
    footer: (brand) => `Recibes este correo porque creaste una cuenta de ${brand} y todavía no le has añadido ninguna cuenta.`,
    unsubscribe: "Dejar de recibir consejos para empezar",
  },
  it: {
    subject: (brand) => `Aggiungi il tuo primo conto a ${brand}`,
    preheader: "Tre modi per iniziare. Scegli quello che preferisci.",
    heading: "Manca solo il tuo primo conto",
    intro: (brand) => `Aggiungi il tuo primo conto a ${brand} per vedere le entrate e le uscite. Se hai iniziato con un calcolatore o una guida, puoi confrontare il tuo piano con le spese di un mese.`,
    connect: { label: "Collega la tua banca", detail: "I movimenti arrivano da soli, ogni giorno." },
    import: { label: "Importa un estratto conto", detail: "Un CSV o un PDF dal sito della tua banca." },
    manual: { label: "Aggiungi un conto a mano", detail: "Per i contanti, o una banca non ancora supportata." },
    free: (brand) => `${brand} è gratuito, senza pubblicità né piani a pagamento, e cresce con i suggerimenti di chi lo usa.`,
    reply: "Qualcosa non è chiaro o ti manca qualcosa? Rispondi a questa email: leggiamo ogni messaggio.",
    cta: "Aggiungi il tuo primo conto",
    footer: (brand) => `Ricevi questa email perché hai creato un account ${brand} e non hai ancora aggiunto nessun conto.`,
    unsubscribe: "Annulla l'iscrizione ai consigli per iniziare",
  },
  fr: {
    subject: (brand) => `Ajoutez votre premier compte dans ${brand}`,
    preheader: "Trois façons de commencer. Choisissez la méthode qui vous convient.",
    heading: "Il ne manque que votre premier compte",
    intro: (brand) => `Ajoutez votre premier compte dans ${brand} pour voir vos rentrées et sorties d’argent. Si vous avez commencé avec un calculateur ou un guide, vous pouvez comparer votre plan aux dépenses d’un mois.`,
    connect: { label: "Connecter votre banque", detail: "Les transactions arrivent automatiquement, chaque jour." },
    import: { label: "Importer un relevé", detail: "Un fichier CSV ou PDF téléchargé sur le site de votre banque." },
    manual: { label: "Ajouter un compte à la main", detail: "Pour les espèces, ou une banque qui n’est pas encore prise en charge." },
    free: (brand) => `${brand} est gratuit, sans publicité ni formule payante, et se construit avec les retours des personnes qui l’utilisent.`,
    reply: "Un problème, ou une fonction qui vous manque ? Répondez à cet e-mail : nous lisons chaque message.",
    cta: "Ajouter votre premier compte",
    footer: (brand) => `Vous recevez cet e-mail car vous avez créé un compte ${brand} et n’y avez pas encore ajouté de compte.`,
    unsubscribe: "Se désabonner des conseils de prise en main",
  },
  de: {
    subject: (brand) => `Fügen Sie Ihr erstes Konto zu ${brand} hinzu`,
    preheader: "Drei Wege für den Einstieg. Wählen Sie, was Ihnen am besten passt.",
    heading: "Es fehlt nur noch Ihr erstes Konto",
    intro: (brand) => `Fügen Sie Ihr erstes Konto zu ${brand} hinzu, um Ihre Einnahmen und Ausgaben zu sehen. Falls Sie mit einem Rechner oder Ratgeber begonnen haben, können Sie Ihren Plan mit den Ausgaben eines Monats vergleichen.`,
    connect: { label: "Bank verbinden", detail: "Neue Transaktionen werden jeden Tag automatisch abgerufen." },
    import: { label: "Kontoauszug importieren", detail: "Eine CSV- oder PDF-Datei von der Website Ihrer Bank." },
    manual: { label: "Konto manuell hinzufügen", detail: "Für Bargeld oder eine Bank, die noch nicht unterstützt wird." },
    free: (brand) => `${brand} ist kostenlos, ohne Werbung und ohne Bezahlversion, und entsteht mit dem Feedback der Menschen, die es nutzen.`,
    reply: "Kommen Sie nicht weiter, oder fehlt Ihnen etwas? Antworten Sie auf diese E-Mail: Wir lesen jede Nachricht.",
    cta: "Erstes Konto hinzufügen",
    footer: (brand) => `Sie erhalten diese E-Mail, weil Sie sich bei ${brand} registriert und noch kein Konto hinzugefügt haben.`,
    unsubscribe: "Tipps für den Einstieg abbestellen",
  },
};

export const getActivationNudgeSubject = (props: Pick<ActivationNudgeEmailProps, "brandName" | "language">) =>
  COPY[props.language].subject(resolveBrandName(props.brandName));
export const getActivationNudgePreheader = (props: Pick<ActivationNudgeEmailProps, "language">) => COPY[props.language].preheader;

/**
 * The first reminder, about an hour after sign-up, to an account whose household has no financial account
 * yet: the three ways to add one, each linking to where it starts in the web app. Notification mail
 * (tips to get started): its unsubscribe turns off that kind only. The sentence inviting a reply
 * appears only when the server has an inbox that reads replies (`replyEnabled`).
 */
export default function ActivationNudgeEmail(props: ActivationNudgeEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const steps = [
    { ...t.connect, href: campaignUrl(props.connectUrl, "activation_first_account") },
    ...(props.importUrl ? [{ ...t.import, href: campaignUrl(props.importUrl, "activation_first_account") }] : []),
    { ...t.manual, href: campaignUrl(props.manualUrl, "activation_first_account") },
  ];
  const body = [t.intro(brand), t.free(brand), ...(props.replyEnabled ? [t.reply] : [])];

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={t.preheader}
      firstName={props.firstName}
      heading={t.heading}
      body={body}
      steps={steps}
      ctaLabel={t.cta}
      ctaUrl={campaignUrl(props.ctaUrl, "activation_first_account")}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    />
  );
}
