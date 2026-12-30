import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { BankRecoveryEmailProps, TransactionalEmailLanguage } from "../types";

export type { BankRecoveryEmailProps } from "../types";

interface LanguageCopy {
  body: [(brand: string) => string, string];
  cta: string;
  footer: (brand: string) => string;
  heading: string;
  reply: string;
  step1DetailFallback: string;
  step1DetailWithBank: (bank: string) => string;
  step1Label: string;
  step2Detail: string;
  step2Label: string;
  subject: string;
  unsubscribe: string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    body: [
      (brand) => `Your bank is connected, but its first sync failed or brought only part of your data, so your accounts may be incomplete in ${brand}.`,
      "The button opens your accounts, where you can connect the bank again if something is missing.",
    ],
    cta: "View your accounts",
    heading: "Let's bring in your bank data",
    step1DetailFallback: "Your bank is connected",
    step1DetailWithBank: (bank) => `Connected to ${bank}`,
    step1Label: "First sync incomplete",
    step2Detail: "See what came in and what is missing",
    step2Label: "Check your accounts",
    subject: "Your bank's first sync is incomplete",
    unsubscribe: "Unsubscribe from account recovery emails",
    reply: "If it still doesn't work, just reply and we'll help.",
    footer: (brand) => `You're receiving this because the first sync of a bank you connected in ${brand} didn't complete.`,
  },
  pt: {
    body: [
      (brand) => `O teu banco está ligado, mas a primeira sincronização falhou ou trouxe só parte dos dados, por isso as tuas contas podem estar incompletas no ${brand}.`,
      "O botão abre as tuas contas, onde podes voltar a ligar o banco se faltar alguma coisa.",
    ],
    cta: "Ver as tuas contas",
    heading: "Vamos trazer os dados do teu banco",
    step1DetailFallback: "O teu banco está ligado",
    step1DetailWithBank: (bank) => `Banco ligado: ${bank}`,
    step1Label: "Primeira sincronização incompleta",
    step2Detail: "Vê o que chegou e o que falta",
    step2Label: "Verifica as tuas contas",
    subject: "A primeira sincronização do teu banco está incompleta",
    unsubscribe: "Deixar de receber emails de recuperação de conta",
    reply: "Se continuar a falhar, responde a este email e ajudamos.",
    footer: (brand) => `Recebes este email porque a primeira sincronização de um banco que ligaste no ${brand} não ficou completa.`,
  },
  es: {
    body: [
      (brand) => `Tu banco está conectado, pero la primera sincronización falló o trajo solo parte de los datos, así que tus cuentas pueden estar incompletas en ${brand}.`,
      "El botón abre tus cuentas, donde puedes volver a conectar el banco si falta algo.",
    ],
    cta: "Ver tus cuentas",
    heading: "Vamos a traer los datos de tu banco",
    step1DetailFallback: "Tu banco está conectado",
    step1DetailWithBank: (bank) => `Banco conectado: ${bank}`,
    step1Label: "Primera sincronización incompleta",
    step2Detail: "Mira qué ha llegado y qué falta",
    step2Label: "Revisa tus cuentas",
    subject: "La primera sincronización de tu banco está incompleta",
    unsubscribe: "Dejar de recibir correos de recuperación de cuenta",
    reply: "Si sigue sin funcionar, responde a este correo y te ayudamos.",
    footer: (brand) => `Recibes este correo porque la primera sincronización de un banco que conectaste en ${brand} no se completó.`,
  },
  it: {
    body: [
      (brand) => `La tua banca è collegata, ma la prima sincronizzazione non è riuscita o ha portato solo una parte dei dati, quindi i tuoi conti in ${brand} potrebbero essere incompleti.`,
      "Il pulsante apre i tuoi conti, dove puoi collegare di nuovo la banca se manca qualcosa.",
    ],
    cta: "Vedi i tuoi conti",
    heading: "Recuperiamo i dati della tua banca",
    step1DetailFallback: "La tua banca è collegata",
    step1DetailWithBank: (bank) => `Banca collegata: ${bank}`,
    step1Label: "Prima sincronizzazione incompleta",
    step2Detail: "Guarda cosa è arrivato e cosa manca",
    step2Label: "Controlla i tuoi conti",
    subject: "La prima sincronizzazione della tua banca è incompleta",
    unsubscribe: "Annulla l'iscrizione alle email per il ripristino dei conti",
    reply: "Se ancora non funziona, rispondi a questa email e ti aiutiamo.",
    footer: (brand) => `Ricevi questa email perché la prima sincronizzazione di una banca che hai collegato a ${brand} non è stata completata.`,
  },
  fr: {
    body: [
      (brand) => `Votre banque est connectée, mais sa première synchronisation a échoué ou n’a importé qu’une partie de vos données. Vos comptes sont donc peut-être incomplets dans ${brand}.`,
      "Le bouton ouvre vos comptes. S’il manque quelque chose, vous pouvez y reconnecter la banque.",
    ],
    cta: "Voir vos comptes",
    heading: "Complétons vos comptes",
    step1DetailFallback: "Votre banque est connectée",
    step1DetailWithBank: (bank) => `Connexion établie avec ${bank}`,
    step1Label: "Première synchronisation incomplète",
    step2Detail: "Voyez ce qui a été importé et ce qui manque",
    step2Label: "Vérifier vos comptes",
    subject: "La première synchronisation de votre banque est incomplète",
    unsubscribe: "Se désabonner des e-mails sur les synchronisations incomplètes",
    reply: "Si cela ne marche toujours pas, répondez à cet e-mail et nous vous aiderons.",
    footer: (brand) => `Vous recevez cet e-mail car la première synchronisation d’une banque connectée dans ${brand} ne s’est pas terminée.`,
  },
  de: {
    body: [
      (brand) => `Ihre Bank ist verbunden, aber die erste Synchronisierung ist fehlgeschlagen oder hat nur einen Teil Ihrer Daten abgerufen. Ihre Konten in ${brand} sind deshalb möglicherweise unvollständig.`,
      "Die Schaltfläche öffnet Ihre Konten. Falls etwas fehlt, können Sie die Bank dort neu verbinden.",
    ],
    cta: "Konten ansehen",
    heading: "Prüfen Sie, ob Ihre Konten vollständig sind",
    step1DetailFallback: "Ihre Bank ist verbunden",
    step1DetailWithBank: (bank) => `Mit ${bank} verbunden`,
    step1Label: "Erste Synchronisierung unvollständig",
    step2Detail: "Sehen Sie nach, was angekommen ist und was fehlt",
    step2Label: "Konten prüfen",
    subject: "Die erste Synchronisierung Ihrer Bank ist unvollständig",
    unsubscribe: "Hilfe bei Import und Synchronisierung abbestellen",
    reply: "Falls es dann immer noch nicht klappt, antworten Sie auf diese E-Mail, wir helfen Ihnen gern.",
    footer: (brand) => `Sie erhalten diese E-Mail, weil die erste Synchronisierung einer Bank, die Sie in ${brand} verbunden haben, nicht vollständig war.`,
  },
};

/** The second paragraph asks for a reply only when replies reach someone (`replyEnabled`). */
const paragraphs = (language: TransactionalEmailLanguage, brand: string, replyEnabled = false) => {
  const t = COPY[language];
  const [first, second] = t.body;
  return [first(brand), replyEnabled ? `${second} ${t.reply}` : second];
};

export const getBankRecoverySubject = (props: Pick<BankRecoveryEmailProps, "language">) => COPY[props.language].subject;
/** The inbox preview is the first paragraph, as the email's own preview text. */
export const getBankRecoveryPreheader = (props: Pick<BankRecoveryEmailProps, "brandName" | "language">) =>
  paragraphs(props.language, resolveBrandName(props.brandName))[0] as string;

/**
 * The first sync of a bank the person connected failed or brought only part of the data; the button
 * opens their accounts. Not about someone who left the bank's page: nothing was connected then.
 * Notification mail (account recovery emails): its unsubscribe turns off that kind only.
 */
export default function BankRecoveryEmail(props: BankRecoveryEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const body = paragraphs(props.language, brand, props.replyEnabled);
  const bankName = props.bankName?.trim();

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={body[0] as string}
      firstName={props.firstName}
      heading={t.heading}
      body={body}
      steps={[
        { detail: bankName ? t.step1DetailWithBank(bankName) : t.step1DetailFallback, label: t.step1Label },
        { detail: t.step2Detail, label: t.step2Label },
      ]}
      ctaLabel={t.cta}
      ctaUrl={campaignUrl(props.recoveryUrl, "bank_recovery")}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    />
  );
}
