import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import { formatLongDate } from "../format";
import type { EmailDate, TransactionalEmailLanguage } from "../types";

/**
 * The activation nudge for someone whose Enable Banking key waits for activation: the first
 * of two reminders, about an hour after sign-up, to an account that has not added a financial account yet and
 * generated a bank key it has not activated.
 */
export interface BankKeyWaitingNudgeEmailProps {
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  /** Absolute link for the button: the web app's bank key setup, where they left off. */
  ctaUrl: string;
  firstName?: string;
  /** Absolute link that starts a statement import, which needs no key; omitted when the server cannot import files, which drops that offer. */
  importUrl?: string;
  /** When the waiting key lapses unless it is activated (a `Date` or an ISO string). */
  keyExpiresAt: EmailDate;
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
  activate: Step;
  alternative: string;
  computer: string;
  cta: string;
  footer: (brand: string) => string;
  heading: string;
  intro: string;
  lapses: (date: string) => string;
  noKey: string;
  paste: (brand: string) => Step;
  preheader: string;
  reply: string;
  subject: string;
  unsubscribe: string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: "Your bank key is waiting for activation",
    preheader: "One step at Enable Banking, then your bank connects.",
    heading: "Finish connecting your bank",
    intro: "You created an Enable Banking key to connect your bank, and it's waiting for activation. Two steps are left:",
    activate: { label: "Activate the application", detail: "If you haven't created it yet, the setup has every value to copy. Then, in Enable Banking's Control Panel, choose \"Activate by linking accounts\" and link one of your own bank accounts." },
    paste: (brand) => ({ label: "Paste the application ID", detail: `Back in ${brand}; then you choose your bank.` }),
    lapses: (date) => `The key waits until ${date}. After that, you start again with a new certificate.`,
    computer: "It's easiest on a computer, with Enable Banking and the setup side by side.",
    noKey: "You can also start without the key: import a statement now and connect your bank later.",
    reply: "Stuck, or missing something? Reply to this email: we read every message.",
    cta: "Continue the setup",
    alternative: "Or import a statement",
    footer: (brand) => `You're receiving this because you created a ${brand} account and haven't connected your bank to it yet.`,
    unsubscribe: "Unsubscribe from tips to get started",
  },
  pt: {
    subject: "A tua chave bancária está à espera de ativação",
    preheader: "Um passo na Enable Banking e o teu banco fica ligado.",
    heading: "Termina a ligação ao teu banco",
    intro: "Criaste uma chave da Enable Banking para ligar o teu banco, e ela está à espera de ativação. Faltam dois passos:",
    activate: { label: "Ativa a aplicação", detail: "Se ainda não a criaste, a configuração tem todos os valores para copiar. Depois, no Painel de Controlo da Enable Banking, escolhe \"Activate by linking accounts\" e liga uma das tuas contas bancárias." },
    paste: (brand) => ({ label: "Cola o ID da aplicação", detail: `De volta ao ${brand}; depois escolhes o teu banco.` }),
    lapses: (date) => `A chave espera até ${date}. Depois disso, recomeças com um novo certificado.`,
    computer: "É mais fácil num computador, com a Enable Banking e a configuração lado a lado.",
    noKey: "Também podes começar sem a chave: importa um extrato agora e liga o teu banco mais tarde.",
    reply: "Ficaste com dúvidas, ou falta alguma coisa? Responde a este email: lemos todas as mensagens.",
    cta: "Continuar a configuração",
    alternative: "Ou importar um extrato",
    footer: (brand) => `Recebes este email porque criaste uma conta ${brand} e ainda não lhe ligaste o teu banco.`,
    unsubscribe: "Deixar de receber dicas para começar",
  },
  es: {
    subject: "Tu clave bancaria está esperando la activación",
    preheader: "Un paso en Enable Banking y tu banco queda conectado.",
    heading: "Termina de conectar tu banco",
    intro: "Creaste una clave de Enable Banking para conectar tu banco, y está esperando la activación. Faltan dos pasos:",
    activate: { label: "Activa la aplicación", detail: "Si todavía no la has creado, la configuración tiene todos los valores para copiar. Después, en el Panel de Control de Enable Banking, elige \"Activate by linking accounts\" y vincula una de tus cuentas bancarias." },
    paste: (brand) => ({ label: "Pega el ID de la aplicación", detail: `De vuelta en ${brand}; después eliges tu banco.` }),
    lapses: (date) => `La clave espera hasta el ${date}. Después, empiezas de nuevo con un certificado nuevo.`,
    computer: "Es más fácil en un ordenador, con Enable Banking y la configuración una al lado de la otra.",
    noKey: "También puedes empezar sin la clave: importa un extracto ahora y conecta tu banco más tarde.",
    reply: "¿Te has atascado o echas algo en falta? Responde a este correo: leemos todos los mensajes.",
    cta: "Continuar la configuración",
    alternative: "O importar un extracto",
    footer: (brand) => `Recibes este correo porque creaste una cuenta de ${brand} y todavía no le has conectado tu banco.`,
    unsubscribe: "Dejar de recibir consejos para empezar",
  },
  it: {
    subject: "La tua chiave bancaria è in attesa di attivazione",
    preheader: "Un passaggio su Enable Banking e la tua banca è collegata.",
    heading: "Completa il collegamento della tua banca",
    intro: "Hai creato una chiave Enable Banking per collegare la tua banca, ed è in attesa di attivazione. Mancano due passaggi:",
    activate: { label: "Attiva l'applicazione", detail: "Se non l'hai ancora creata, la configurazione ha tutti i valori da copiare. Poi, nel pannello di controllo di Enable Banking, scegli \"Activate by linking accounts\" e collega uno dei tuoi conti bancari." },
    paste: (brand) => ({ label: "Incolla l'ID dell'applicazione", detail: `Di nuovo su ${brand}; poi scegli la tua banca.` }),
    lapses: (date) => `La chiave resta in attesa fino al ${date}. Dopo, ricominci con un nuovo certificato.`,
    computer: "È più semplice da un computer, con Enable Banking e la configurazione affiancati.",
    noKey: "Puoi anche iniziare senza la chiave: importa subito un estratto conto e collega la tua banca più tardi.",
    reply: "Qualcosa non è chiaro o ti manca qualcosa? Rispondi a questa email: leggiamo ogni messaggio.",
    cta: "Continua la configurazione",
    alternative: "Oppure importa un estratto conto",
    footer: (brand) => `Ricevi questa email perché hai creato un account ${brand} e non hai ancora collegato la tua banca.`,
    unsubscribe: "Annulla l'iscrizione ai consigli per iniziare",
  },
  fr: {
    subject: "Votre clé Enable Banking attend d’être activée",
    preheader: "Une étape chez Enable Banking, puis votre banque se connecte.",
    heading: "Terminez la connexion de votre banque",
    intro: "Vous avez créé une clé Enable Banking pour connecter votre banque, et elle attend d’être activée. Il reste deux étapes :",
    activate: { label: "Activer votre application Enable Banking", detail: "Si vous ne l’avez pas encore créée, la page de configuration affiche toutes les valeurs à copier. Ensuite, dans le panneau de contrôle d’Enable Banking, choisissez « Activate by linking accounts » et associez l’un de vos propres comptes bancaires." },
    paste: (brand) => ({ label: "Coller l’identifiant de l’application Enable Banking", detail: `Dans ${brand}. Vous choisissez ensuite votre banque.` }),
    lapses: (date) => `La clé reste en attente jusqu’au ${date}. Ensuite, il faudra recommencer avec un nouveau certificat.`,
    computer: "C’est plus simple sur un ordinateur, avec Enable Banking et la configuration côte à côte.",
    noKey: "Vous pouvez aussi commencer sans la clé : importez un relevé dès maintenant et connectez votre banque plus tard.",
    reply: "Un problème, ou une fonction qui vous manque ? Répondez à cet e-mail : nous lisons chaque message.",
    cta: "Continuer la configuration",
    alternative: "Ou importer un relevé",
    footer: (brand) => `Vous recevez cet e-mail car vous avez créé un compte ${brand} et n’y avez pas encore connecté votre banque.`,
    unsubscribe: "Se désabonner des conseils de prise en main",
  },
  de: {
    subject: "Ihr Enable-Banking-Schlüssel ist noch nicht aktiviert",
    preheader: "Es fehlt ein Schritt bei Enable Banking, dann können Sie Ihre Bank verbinden.",
    heading: "Schließen Sie die Bankanbindung ab",
    intro: "Sie haben einen Enable-Banking-Schlüssel erstellt, um Ihre Bank zu verbinden. Er wartet noch auf die Aktivierung. Es fehlen zwei Schritte:",
    activate: { label: "Anwendung aktivieren", detail: "Falls Sie die Anwendung noch nicht erstellt haben, finden Sie in der Einrichtung alle Werte zum Kopieren. Wählen Sie danach im „Control Panel“ von Enable Banking „Activate by linking accounts“ und verknüpfen Sie eines Ihrer eigenen Bankkonten." },
    paste: (brand) => ({ label: "ID der Anwendung einfügen", detail: `Das machen Sie wieder in ${brand}. Danach wählen Sie Ihre Bank aus.` }),
    lapses: (date) => `Sie können den Schlüssel bis zum ${date} aktivieren. Danach beginnen Sie mit einem neuen Zertifikat von vorn.`,
    computer: "Am einfachsten geht es am Computer, mit Enable Banking und der Einrichtung nebeneinander.",
    noKey: "Sie können auch ohne Schlüssel beginnen: Importieren Sie jetzt einen Kontoauszug und verbinden Sie Ihre Bank später.",
    reply: "Kommen Sie nicht weiter, oder fehlt Ihnen etwas? Antworten Sie auf diese E-Mail: Wir lesen jede Nachricht.",
    cta: "Einrichtung fortsetzen",
    alternative: "Oder einen Kontoauszug importieren",
    footer: (brand) => `Sie erhalten diese E-Mail, weil Sie sich bei ${brand} registriert und Ihre Bank noch nicht verbunden haben.`,
    unsubscribe: "Tipps für den Einstieg abbestellen",
  },
};

export const getBankKeyWaitingNudgeSubject = (props: Pick<BankKeyWaitingNudgeEmailProps, "language">) => COPY[props.language].subject;
export const getBankKeyWaitingNudgePreheader = (props: Pick<BankKeyWaitingNudgeEmailProps, "language">) => COPY[props.language].preheader;

/**
 * The activation nudge's variant for a waiting Enable Banking key, sent instead of the
 * first-account one: what is left to do (activate the application at Enable Banking, paste its ID),
 * the day the key lapses, and one button to the web setup, where they left off. Where the server imports
 * files, it also offers a statement import, which needs no key. Notification mail (tips to get started): its unsubscribe turns off that kind only. The sentence inviting a reply appears
 * only when the server has an inbox that reads replies (`replyEnabled`).
 */
export default function BankKeyWaitingNudgeEmail(props: BankKeyWaitingNudgeEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const steps = [t.activate, t.paste(brand)];
  const lapses = t.lapses(formatLongDate(props.keyExpiresAt, props.language));
  const body = [t.intro, `${lapses} ${t.computer}`, ...(props.importUrl ? [t.noKey] : []), ...(props.replyEnabled ? [t.reply] : [])];

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={t.preheader}
      firstName={props.firstName}
      heading={t.heading}
      body={body}
      steps={steps}
      ctaLabel={t.cta}
      ctaUrl={campaignUrl(props.ctaUrl, "activation_bank_key_waiting")}
      alternative={props.importUrl ? { label: t.alternative, href: campaignUrl(props.importUrl, "activation_bank_key_waiting") } : undefined}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    />
  );
}
